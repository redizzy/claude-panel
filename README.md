# CC Dash — Claude Code 桌面仪表盘

一个小巧的置顶桌面挂件（赛博 HUD 风：八角切边霓虹面板、网格 + CRT 扫描线、翻牌滚动数字），实时显示 Claude Code 会话状态：

- **当前模型 / 上下文 tokens / 累计输出 tokens / 费用**，附霓虹走势迷你图和上下文负载条（≥80% 变红）
- **TODAY Σ 今日总量**：跨会话累计的输出 tokens + 美元（按会话记基线、只加增量，落盘 `daily.json`，挂件重启不丢、本地时间过零点自动清零）
- **三种任务状态**：运行中（青色，旋钮雷达扫描环旋转 + 均衡器跳动）· 等待批准（整块面板变红闪烁 + AUTH REQUIRED 横幅 + 门铃双音×2）· 已完成（绿色光晕，上行琶音）
- **旋钮切换默认模型**：拖动旋转 / 滚轮 / 点档位名，带咔哒声和阻尼回弹。写入 `~/.claude/settings.json` 的 `model` 字段，**新会话生效**（已开启的会话请用 `/model`）

## 启动

首次运行一次安装脚本，生成两个快捷方式（开始菜单 + 开机自启），直指 `electron.exe`，**启动不带任何终端窗口**：

```powershell
powershell -ExecutionPolicy Bypass -File D:\proj\p\scripts\install-shortcuts.ps1
```

之后：开机自动启动；手动启动按 `Win` 键搜 "CC Dash"（也可固定到任务栏）。已有实例时再启动只会聚焦旧窗口（单实例锁）。取消自启：删掉 `shell:startup` 里的 `CC Dash.lnk`。

开发调试仍可用 `npm start`。窗口默认出现在屏幕右上角，标题栏可拖动。按钮：置顶开关 / 静音 / 最小化 / 退出(最小化期间会临时出现任务栏图标用于恢复,恢复后自动隐藏)。

## 工作原理

```
Claude Code ──statusline──▶ hooks/statusline.js ──POST──▶ 127.0.0.1:45777 ──IPC──▶ 挂件 UI
            ──hooks────────▶ hooks/forward.js ────POST──▶      (Electron main)
```

- `~/.claude/settings.json` 里注册了 5 个 hook（UserPromptSubmit / Notification / PostToolUse / Stop / SessionEnd）和 statusLine 命令，全部指向本项目 `hooks/` 下的转发脚本。PostToolUse 负责"批准后回到运行态"——没有它，批准之后面板会一直停在 AUTH REQ 直到 Stop
- 声音诊断：`GET 127.0.0.1:45777/state` 返回的 `lastSound` 字段记录最近一次放音尝试（类型 / 是否静音 / AudioContext 状态），排查"没听到提示音"用
- 转发脚本失败静默、800ms 超时，**挂件没开时完全不影响 Claude Code**
- token 数据从会话 transcript（JSONL）解析：上下文 = 最后一条 assistant 消息的 input + cache + output；输出 = 各消息 output_tokens 去重累加
- 多会话时显示最近有动静的那个

## 自定义

**旋钮档位**在 `config.json` 里改（`label` 显示名 / `model` 写入 settings 的值），重启挂件生效。端口同理（改了要同步改两个 hooks 脚本里的 URL）。

## 卸载

删掉 `~/.claude/settings.json` 里的 `statusLine` 和 `hooks` 两个字段即可断开。装过快捷方式的话，再删掉开始菜单和 `shell:startup` 里的 `CC Dash.lnk`。

## Roadmap

- [ ] Codex 接入（notify 机制只有完成/批准两种事件，无实时 token）
- [ ] 系统托盘图标
