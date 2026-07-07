/* CC Dash renderer: cyber HUD — state display + rotary knob + sounds */
'use strict';

const $ = (id) => document.getElementById(id);
const els = {
  glow: $('glow'), frame: $('frame'), panel: $('panel'),
  eq: $('eq'), pill: $('pill'), proj: $('proj'), alert: $('alert'),
  model: $('model'), ctxOdo: $('ctx-odo'), outOdo: $('out-odo'), costOdo: $('cost-odo'),
  todayOdo: $('today-odo'),
  meterFill: $('meter-fill'), meterLabel: $('meter-label'),
  spark: $('spark'), toast: $('toast'), hint: $('hint'),
  knob: $('knob'), rotor: $('knob-rotor'), ticks: $('knob-ticks'), labels: $('knob-labels'),
};

const STATE_TEXT = {
  running: '⚡ RUNNING', waiting: '⚠ AUTH REQ', done: '✓ COMPLETE', idle: 'IDLE',
};
const SVG_NS = 'http://www.w3.org/2000/svg';

let config = null;
let muted = localStorage.getItem('muted') === '1';
let toastTimer = null;

/* ================= sounds (Web Audio, no assets) ================= */
let audioCtx = null;
const ac = () => (audioCtx ||= new AudioContext());

/* 每次尝试放音上报主进程（GET /state 的 lastSound 字段），并兜底恢复被挂起的 AudioContext */
function soundGate(type) {
  const c = muted ? audioCtx : ac();
  if (c && c.state === 'suspended') c.resume();
  try { window.api.soundReport({ type, muted, ctx: c ? c.state : 'none' }); } catch { /* ignore */ }
  return !muted;
}

function tone(freq, start, dur, { type = 'sine', gain = 0.12 } = {}) {
  const c = ac();
  const t0 = c.currentTime + start;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(c.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

/* 任务完成：柔和的上行大三和弦琶音 */
function soundComplete() {
  if (!soundGate('complete')) return;
  tone(523.25, 0.00, 0.35, { gain: 0.15 });
  tone(659.25, 0.09, 0.35, { gain: 0.15 });
  tone(783.99, 0.18, 0.40, { gain: 0.15 });
  tone(1046.5, 0.27, 0.80, { gain: 0.18 });
}

/* 等待批准：门铃式双音 ×2，更抓耳 */
function soundApproval() {
  if (!soundGate('approval')) return;
  tone(880.00, 0.00, 0.30, { type: 'triangle', gain: 0.13 });
  tone(698.46, 0.24, 0.45, { type: 'triangle', gain: 0.13 });
  tone(880.00, 0.75, 0.30, { type: 'triangle', gain: 0.13 });
  tone(698.46, 0.99, 0.50, { type: 'triangle', gain: 0.13 });
}

/* 旋钮咔哒 */
function soundClick() {
  if (muted) return;
  tone(2600, 0, 0.030, { type: 'square', gain: 0.025 });
  tone(170, 0, 0.050, { type: 'sine', gain: 0.07 });
}

/* ================= 翻牌数字 odometer ================= */
const DIGIT_STRIP = '0\n1\n2\n3\n4\n5\n6\n7\n8\n9';

function setOdometer(el, str) {
  if (el._str === str) return;
  el._str = str;
  const chars = [...str];
  while (el.children.length > chars.length) el.lastChild.remove();
  chars.forEach((ch, i) => {
    let cell = el.children[i];
    if (!cell) {
      cell = document.createElement('span');
      cell.className = 'odo-cell';
      el.appendChild(cell);
    }
    if (ch >= '0' && ch <= '9') {
      if (!cell._strip) {
        cell.textContent = '';
        const strip = document.createElement('span');
        strip.className = 'odo-strip';
        strip.textContent = DIGIT_STRIP;
        cell.appendChild(strip);
        cell._strip = strip;
      }
      cell._strip.style.transform = `translateY(-${+ch}em)`;
    } else {
      if (cell._strip) cell._strip = null;
      cell.textContent = ch;
    }
  });
}

/* ================= formatting ================= */
function fmtTokens(n) {
  if (n == null || n === 0) return '—';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1) + 'K';
  return String(n);
}

/* ================= sparkline ================= */
function drawSpark(points) {
  const cv = els.spark;
  const dpr = window.devicePixelRatio || 1;
  const w = 112, h = 30;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  g.clearRect(0, 0, w, h);
  if (!points || points.length < 2) return;

  const pts = points.slice(-24);
  const min = Math.min(...pts), max = Math.max(...pts);
  const range = max - min || 1;
  const px = (i) => 3 + (i / (pts.length - 1)) * (w - 12);
  const py = (v) => h - 5 - ((v - min) / range) * (h - 11);

  /* 面积淡填充 */
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(30,227,242,0.20)');
  grad.addColorStop(1, 'rgba(30,227,242,0)');
  g.beginPath();
  pts.forEach((v, i) => (i ? g.lineTo(px(i), py(v)) : g.moveTo(px(i), py(v))));
  g.lineTo(px(pts.length - 1), h); g.lineTo(px(0), h); g.closePath();
  g.fillStyle = grad; g.fill();

  /* 霓虹描线 */
  g.beginPath();
  g.lineWidth = 1.8; g.lineJoin = 'round'; g.lineCap = 'round';
  g.strokeStyle = '#1ee3f2';
  g.shadowColor = 'rgba(30,227,242,0.85)';
  g.shadowBlur = 5;
  pts.forEach((v, i) => (i ? g.lineTo(px(i), py(v)) : g.moveTo(px(i), py(v))));
  g.stroke();
  g.shadowBlur = 0;

  /* 末点：亮点 + 暗色环 */
  const lx = px(pts.length - 1), ly = py(pts[pts.length - 1]);
  g.beginPath(); g.arc(lx, ly, 5, 0, Math.PI * 2); g.fillStyle = '#050b0d'; g.fill();
  g.beginPath(); g.arc(lx, ly, 3, 0, Math.PI * 2); g.fillStyle = '#1ee3f2'; g.fill();
}

/* ================= state rendering ================= */
function setStateClass(state) {
  els.panel.className = 'hud state-' + state;
  els.glow.className = 'glow' + (state === 'waiting' ? ' waiting' : state === 'done' ? ' done' : '');
  els.frame.className = 'frame' + (state === 'waiting' ? ' waiting' : state === 'done' ? ' done' : '');
  els.eq.classList.toggle('on', state === 'running');
}

function render(snap) {
  const s = snap.active;
  const state = s ? s.state : 'offline';

  /* 今日全局累计（跨会话，无会话时也显示） */
  if (snap.daily) {
    const d = snap.daily;
    const tok = d.outputTokens ? fmtTokens(d.outputTokens) + '·' : '';
    setOdometer(els.todayOdo, d.costUsd || d.outputTokens
      ? `${tok}$${d.costUsd.toFixed(2)}` : '—');
  }

  setStateClass(state);
  els.pill.className = 'pill ' + state;
  els.pill.textContent = s ? (STATE_TEXT[state] || state.toUpperCase()) : 'OFFLINE';
  els.hint.classList.toggle('show', !s);

  if (s) {
    els.model.textContent = s.model || '—';
    els.proj.textContent = s.cwd ? '▸ ' + s.cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() : '';
    setOdometer(els.ctxOdo, fmtTokens(s.contextTokens));
    setOdometer(els.outOdo, fmtTokens(s.outputTokens));
    setOdometer(els.costOdo, s.costUsd != null ? '$' + s.costUsd.toFixed(2) : '—');
    drawSpark(s.spark);

    /* 上下文负载条 */
    const limit = s.ctxLimit || 200000;
    const pct = Math.min(100, Math.round((s.contextTokens / limit) * 100));
    els.meterFill.style.width = pct + '%';
    els.meterFill.classList.toggle('hot', pct >= 80);
    els.meterLabel.textContent = `LOAD ${pct}%`;

    /* 告警横幅：带上是哪个工具在等批准 */
    if (state === 'waiting') {
      const m = /to use (\w+)/.exec(s.message || '');
      els.alert.textContent = '⚠ AUTH REQUIRED' + (m ? ' ▸ ' + m[1].toUpperCase() : '');
    }
  }

  if (snap.sound === 'approval') soundApproval();
  else if (snap.sound === 'complete') soundComplete();

  if (snap.settingsModel != null) syncKnobToModel(snap.settingsModel);
}

/* ================= rotary knob ================= */
const ARC = 270; /* 总行程角度，档位均布在 -135°..+135° */
let knobIndex = 0;
let committedIndex = 0;

const posAngle = (i) => -ARC / 2 + (i * ARC) / (config.positions.length - 1);

function highlightPos(i) {
  els.labels.querySelectorAll('.knob-label').forEach((el) =>
    el.classList.toggle('active', +el.dataset.i === i));
  els.ticks.querySelectorAll('.knob-tick').forEach((el) =>
    el.classList.toggle('active', +el.dataset.i === i));
}

function buildKnob() {
  const n = config.positions.length;
  for (let i = 0; i < n; i++) {
    const a = (posAngle(i) * Math.PI) / 180;
    const sin = Math.sin(a), cos = Math.cos(a);

    const tick = document.createElementNS(SVG_NS, 'line');
    tick.setAttribute('x1', 44 * sin); tick.setAttribute('y1', -44 * cos);
    tick.setAttribute('x2', 50 * sin); tick.setAttribute('y2', -50 * cos);
    tick.setAttribute('class', 'knob-tick');
    tick.dataset.i = i;
    els.ticks.appendChild(tick);

    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', 58 * sin);
    label.setAttribute('y', -58 * cos + (cos < 0 ? 8 : -2));
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('class', 'knob-label');
    label.textContent = config.positions[i].label;
    label.dataset.i = i;
    label.addEventListener('click', () => { setKnob(i, true); commit(); });
    els.labels.appendChild(label);
  }
}

function setKnob(i, withClick = false) {
  i = Math.max(0, Math.min(config.positions.length - 1, i));
  if (withClick && i !== knobIndex) soundClick();
  knobIndex = i;
  els.rotor.style.transform = `rotate(${posAngle(i)}deg)`;
  highlightPos(i);
}

async function commit() {
  if (knobIndex === committedIndex) return;
  const pos = config.positions[knobIndex];
  const r = await window.api.setModel(pos.model);
  if (r.ok) {
    committedIndex = knobIndex;
    showToast(`MODEL ▸ ${pos.short}（新会话生效）`);
  } else {
    setKnob(committedIndex);
    showToast('切换失败: ' + r.error);
  }
}

function syncKnobToModel(model) {
  const i = config.positions.findIndex((p) => p.model === model);
  if (i >= 0 && i !== committedIndex) {
    committedIndex = i;
    setKnob(i);
  }
}

function knobPointerAngle(ev) {
  const rect = els.knob.getBoundingClientRect();
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const deg = (Math.atan2(ev.clientX - cx, -(ev.clientY - cy)) * 180) / Math.PI;
  return Math.max(-ARC / 2, Math.min(ARC / 2, deg));
}

function initKnobInteraction() {
  let dragging = false;

  els.knob.addEventListener('pointerdown', (ev) => {
    if (ev.target.classList.contains('knob-label')) return;
    dragging = true;
    els.knob.setPointerCapture(ev.pointerId);
    els.rotor.classList.add('dragging');
  });

  els.knob.addEventListener('pointermove', (ev) => {
    if (!dragging) return;
    const deg = knobPointerAngle(ev);
    els.rotor.style.transform = `rotate(${deg}deg)`;
    const step = ARC / (config.positions.length - 1);
    const near = Math.round((deg + ARC / 2) / step);
    if (near !== knobIndex) {
      knobIndex = near;
      soundClick();
      highlightPos(near);
    }
  });

  const finish = () => {
    if (!dragging) return;
    dragging = false;
    els.rotor.classList.remove('dragging');
    setKnob(knobIndex); /* 回弹吸附到档位 */
    commit();
  };
  els.knob.addEventListener('pointerup', finish);
  els.knob.addEventListener('pointercancel', finish);

  els.knob.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    setKnob(knobIndex + (ev.deltaY > 0 ? 1 : -1), true);
    clearTimeout(els.knob._wheelTimer);
    els.knob._wheelTimer = setTimeout(commit, 500);
  }, { passive: false });
}

/* ================= misc UI ================= */
function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600);
}

function applyMuteUI() {
  $('btn-mute').classList.toggle('off', muted);
  $('sound-waves').style.opacity = muted ? '0' : '1';
}

$('btn-min').addEventListener('click', () => window.api.minimize());
$('btn-quit').addEventListener('click', () => window.api.quit());
$('btn-mute').addEventListener('click', () => {
  muted = !muted;
  localStorage.setItem('muted', muted ? '1' : '0');
  applyMuteUI();
  if (!muted) soundClick();
});
$('btn-pin').addEventListener('click', async () => {
  const pinned = await window.api.togglePin();
  $('btn-pin').classList.toggle('pinned', pinned);
  showToast(pinned ? 'PIN ▸ ON' : 'PIN ▸ OFF');
});

/* ================= init ================= */
(async () => {
  const init = await window.api.init();
  config = init.config;
  buildKnob();
  initKnobInteraction();
  $('btn-pin').classList.add('pinned');
  applyMuteUI();

  const i = config.positions.findIndex((p) => p.model === init.state.settingsModel);
  committedIndex = i >= 0 ? i : config.positions.length - 1;
  setKnob(committedIndex);

  render(init.state);
  window.api.onState(render);
})();
