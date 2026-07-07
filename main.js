const { app, BrowserWindow, ipcMain, screen } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const SETTINGS_PATH = path.join(os.homedir(), '.claude', 'settings.json');

let win = null;

/* ---------------- single instance ---------------- */
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
  }
});

/* ---------------- daily totals (persisted) ---------------- */
// 全局跨会话累计：每个会话记基线，只加增量，重启/跨天不重复计数
const DAILY_PATH = path.join(__dirname, 'daily.json');

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

let daily = { date: todayStr(), costUsd: 0, outputTokens: 0, sessions: {} };
try {
  const j = JSON.parse(fs.readFileSync(DAILY_PATH, 'utf8'));
  if (j && j.date) daily = j;
} catch { /* first run */ }

let dailySaveTimer = null;
function saveDaily() {
  clearTimeout(dailySaveTimer);
  dailySaveTimer = setTimeout(() => {
    try { fs.writeFileSync(DAILY_PATH, JSON.stringify(daily)); } catch { /* ignore */ }
  }, 1500);
}

function rolloverDaily() {
  const t = todayStr();
  if (daily.date === t) return;
  // 新的一天：累计清零，但保留会话基线，跨天会话只计当天新增
  const keep = {};
  const cutoff = Date.now() - 7 * 86400e3;
  for (const [id, b] of Object.entries(daily.sessions)) if ((b.t || 0) > cutoff) keep[id] = b;
  daily = { date: t, costUsd: 0, outputTokens: 0, sessions: keep };
  saveDaily();
}

function bumpDaily(id, costUsd, outputTokens) {
  rolloverDaily();
  const base = daily.sessions[id] || (daily.sessions[id] = { cost: 0, out: 0, t: 0 });
  if (costUsd != null && costUsd > base.cost) { daily.costUsd += costUsd - base.cost; base.cost = costUsd; }
  if (outputTokens > base.out) { daily.outputTokens += outputTokens - base.out; base.out = outputTokens; }
  base.t = Date.now();
  saveDaily();
}

/* ---------------- session state ---------------- */
// id -> { id, model, cwd, state, message, contextTokens, outputTokens, costUsd, spark[], last }
const sessions = new Map();
let activeId = null;

function getSession(id) {
  if (!sessions.has(id)) {
    sessions.set(id, {
      id, model: null, cwd: null, state: 'idle', message: '',
      contextTokens: 0, outputTokens: 0, costUsd: null, spark: [], last: 0,
    });
  }
  return sessions.get(id);
}

function snapshot(sound = null) {
  rolloverDaily();
  const active = activeId ? sessions.get(activeId) : null;
  return {
    active: active ? { ...active, spark: active.spark.slice(-24) } : null,
    daily: { date: daily.date, costUsd: daily.costUsd, outputTokens: daily.outputTokens },
    settingsModel: readSettingsModel(),
    sound,
  };
}

function push(sound = null) {
  if (win && !win.isDestroyed()) win.webContents.send('state', snapshot(sound));
}

/* ---------------- transcript parsing (token usage) ---------------- */
const transcriptCache = new Map(); // path -> { size, contextTokens, outputTokens }

function parseTranscript(p) {
  try {
    if (!p || !fs.existsSync(p)) return null;
    const size = fs.statSync(p).size;
    const cached = transcriptCache.get(p);
    if (cached && cached.size === size) return cached;

    const lines = fs.readFileSync(p, 'utf8').split('\n');
    let contextTokens = 0;
    const outputById = new Map(); // dedup streamed rewrites of the same message
    for (const line of lines) {
      if (!line.includes('"usage"')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const u = entry?.message?.usage;
      if (!u) continue;
      contextTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0)
        + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
      outputById.set(entry.message.id || String(outputById.size), u.output_tokens || 0);
    }
    let outputTokens = 0;
    for (const v of outputById.values()) outputTokens += v;
    const result = { size, contextTokens, outputTokens };
    transcriptCache.set(p, result);
    return result;
  } catch { return null; }
}

function refreshTokens(s, transcriptPath) {
  const t = parseTranscript(transcriptPath);
  if (!t) return;
  if (t.contextTokens !== s.contextTokens) {
    s.contextTokens = t.contextTokens;
    s.spark.push(t.contextTokens);
    if (s.spark.length > 48) s.spark.splice(0, s.spark.length - 48);
  }
  s.outputTokens = t.outputTokens;
}

/* ---------------- event handling ---------------- */
function handleEvent(event, data) {
  const id = data.session_id || 'unknown';
  const s = getSession(id);
  s.last = Date.now();
  if (data.cwd) s.cwd = data.cwd;
  let sound = null;

  switch (event) {
    case 'UserPromptSubmit':
      s.state = 'running';
      s.message = '';
      activeId = id;
      break;
    case 'Notification': {
      const msg = data.message || '';
      s.message = msg;
      if (/permission|approv|批准|权限/i.test(msg)) {
        s.state = 'waiting';
        sound = 'approval';
      } else if (/waiting for your input/i.test(msg)) {
        s.state = 'idle';
      }
      activeId = id;
      break;
    }
    case 'PostToolUse':
      // 工具执行完毕（含批准后的那次）：批准弹窗已过，回到运行态
      s.state = 'running';
      s.message = '';
      activeId = id;
      refreshTokens(s, data.transcript_path);
      bumpDaily(id, s.costUsd, s.outputTokens);
      break;
    case 'Stop':
      s.state = 'done';
      s.message = '';
      sound = 'complete';
      activeId = id;
      refreshTokens(s, data.transcript_path);
      bumpDaily(id, s.costUsd, s.outputTokens);
      break;
    case 'SessionEnd':
      sessions.delete(id);
      if (activeId === id) {
        activeId = null;
        let best = 0;
        for (const [k, v] of sessions) if (v.last > best) { best = v.last; activeId = k; }
      }
      push();
      return;
    case 'Status':
      if (data.model) {
        s.model = data.model.display_name || data.model.id;
        const oneM = /\[1m\]|-1m/.test(String(data.model.id || ''))
          || /\[1m\]/.test(readSettingsModel() || '');
        s.ctxLimit = oneM ? 1_000_000 : 200_000;
      }
      if (data.cost && data.cost.total_cost_usd != null) s.costUsd = data.cost.total_cost_usd;
      if (!activeId) activeId = id;
      refreshTokens(s, data.transcript_path);
      bumpDaily(id, s.costUsd, s.outputTokens);
      break;
  }
  push(sound);
}

/* ---------------- local HTTP server ---------------- */
function startServer() {
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/event') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 1e6) req.destroy(); });
      req.on('end', () => {
        try {
          const { event, data } = JSON.parse(body);
          handleEvent(event, data || {});
        } catch { /* ignore malformed */ }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      });
    } else if (req.method === 'GET' && req.url === '/shot') {
      // debug: capture the widget UI as png
      if (!win || win.isDestroyed()) { res.writeHead(503); res.end(); return; }
      win.webContents.capturePage().then((img) => {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end(img.toPNG());
      }).catch((e) => { res.writeHead(500); res.end(e.message); });
    } else if (req.method === 'GET' && req.url === '/state') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...snapshot(), lastSound }));
    } else {
      res.writeHead(404); res.end();
    }
  });
  server.listen(CONFIG.port, '127.0.0.1');
  server.on('error', (e) => console.error('server error:', e.message));
}

/* ---------------- settings.json model switch ---------------- */
function readSettingsModel() {
  try { return JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8')).model || null; }
  catch { return null; }
}

function writeSettingsModel(model) {
  const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
  const settings = JSON.parse(raw);
  settings.model = model;
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n');
  return true;
}

/* ---------------- window ---------------- */
function createWindow() {
  const { width: sw } = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: 400,
    height: 250,
    x: sw - 420,
    y: 20,
    frame: false,
    transparent: true,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // 被全屏窗口遮挡时也要即时渲染/放音
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('restore', () => win.setSkipTaskbar(true));
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

/* ---------------- IPC ---------------- */
// 声音诊断：渲染端每次尝试放音都会上报，通过 GET /state 可查（排查"没听到提示音"）
let lastSound = null;
ipcMain.on('sound-report', (_e, r) => { lastSound = { ...r, t: Date.now() }; });

ipcMain.handle('init', () => ({ config: CONFIG, state: snapshot() }));
ipcMain.handle('set-model', (_e, model) => {
  try { writeSettingsModel(model); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('toggle-pin', () => {
  const next = !win.isAlwaysOnTop();
  win.setAlwaysOnTop(next, 'screen-saver');
  return next;
});
ipcMain.on('minimize', () => {
  if (!win || win.isDestroyed()) return;
  // 平时 skipTaskbar 隐藏任务栏图标；最小化期间放回任务栏，否则无处恢复
  win.setSkipTaskbar(false);
  win.minimize();
});
ipcMain.on('quit', () => app.quit());

app.whenReady().then(() => {
  startServer();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
