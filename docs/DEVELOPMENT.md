# 开发者

QQPilotLinux-Next 是 Windows 版 QQPilot 的 TypeScript 重写。Windows 版由 C++ 工具和多个
Rust 项目组成；Linux 版统一为一个 Node.js/TypeScript 项目，桌面相关能力改用 Linux 的
X11、合成器、uinput 和 AT-SPI 接口。上游同步范围与差异见
[与 Windows 上游同步记录](UPSTREAM_SYNC.md)。

## 技术栈

- TypeScript 5.9 + ESM，运行时由 `tsx` 直接执行；
- Node.js `>= 22.19`；
- 纯 JS `x11`（窗口与 XTEST）、`dbus-next`（AT-SPI / GNOME）；
- `kimetra`（Wayland uinput 键盘）、`pngjs`（截图处理）、`ws`（WebSocket）；
- 系统工具：截图、剪贴板、窗口脚本和输入工具，见[配置要求](REQUIREMENTS.md)；
- 测试使用 Node 内置 `node:test`；
- 设置页是无打包步骤的原生 HTML/CSS/JS（Fluent 2 样式）。

Linux 版不加载 Windows DLL/PE，也不使用 C++/Rust 构建链。

## 目录结构

```text
src/
  main.ts              CLI 入口（检查、初始化、运行、摆放窗口、检查更新）
  bot.ts               自动回复主循环 / 状态 / 休息时间表
  config.ts            config.ini、system.txt、extra.json 的读写与默认值
  schedule.ts          休息时间表解析
  chat.ts              聊天文本解析（时间、用户名、图片标记）
  chat-actions.ts      LLM 模式与 WebSocket 模式共用的界面动作
  answer.ts            builtin / OpenAI 兼容 / Ollama 请求与附件处理
  builtin.ts           TinyLangJaccard 内置模型
  hallucination-guard.ts  解析 LLM 结构化复读
  at-spi.ts            Linux AT-SPI 无障碍树客户端
  accessibility.ts     QQ 无障碍语义、用户名缓存、框选起点
  websocket.ts         WebSocket 服务器模式
  session.ts           会话/桌面探测
  window.ts            窗口后端分派与坐标单位
  x11.ts               纯 JS X11 + XTEST
  kwin.ts              KDE KWin D-Bus 脚本
  gnome.ts             GNOME Window Calls / Mutter DisplayConfig
  capture.ts           合成器截图、裁剪、pixelScale
  input.ts             XTEST 指针 + xdotool/uinput 键盘
  clipboard.ts         文字 / 图片 / 文件 URI 剪贴板
  layout.ts            2240×1260 相对布局
  qq-ui.ts             截图、点击、框选、复制、发送回复
  qq.ts                QQ 高层动作（发送、摆到左上角）
  red-dot.ts           红点精确色、差分、连通域
  click-offset.ts      点击随机偏移
  template-match.ts    多尺度 SAD 模板匹配
  windmouse.ts         WindMouse 鼠标轨迹
  update.ts            GitHub Release 更新检查
  verify.ts            非破坏性自检 CLI
  get-chat-name.ts     远程 OCR 聊天名称实现
  get-chat-name-cli.ts 旧版 CLI 入口
  logger.ts            日志 / send_log 缓冲
  web/server.ts        设置界面 HTTP 服务
  web/public/          设置页 HTML/CSS/JS（index.html、app.js、style.css、fluent.css）
scripts/
  get_chat_name.ts / get_chat_name.sh
  upload_files.ts / upload_files.sh / UploadFiles.sh
test/                  node:test 单元测试
mockServer/            假 LLM、WebSocket 测试客户端（同步自上游）
data/
  system.txt           默认提示词
  datasetTiny.json     内置模型数据集
  templates/           copy.png、uploadImage.png、recording.png
```

`tmp/`、`log.txt`、`tokencount.txt`、`Images/`、`config.ini`、`system.txt` 和 Node 依赖通常
是本地运行产物，不应提交。

## 常用命令

```bash
npm install
npm run check                 # 环境自检（session / 窗口层 / 输入 / QQ）
npm start -- --check          # 同上
npm run verify                # 更完整的非破坏性自检
npm start                     # 运行自动回复
npm start -- --once --dry-run
npm run web                   # 设置界面 http://127.0.0.1:3210
npm test                      # node:test
npm run typecheck             # tsc --noEmit
npm run build                 # tsc 输出到 dist/
npm run get-chat-name -- --help
npm run upload-files -- --help
```

`npm start` 通过 `tsx` 直接执行 `src/main.ts`，不需要先构建。`npm run build` 主要用于类型
产物或部署；如果修改了代码，仍建议同时运行 `npm run typecheck` 和 `npm test`。

`npm run verify` 默认不发送消息；发送参数需要显式加 `--yes`，用法见
`src/verify.ts` 头部注释或 `npm run verify -- --help`。

## 测试与验证

- 单元测试覆盖：聊天解析、内置模型、OpenAI/Ollama 请求、配置、红点、布局、点击偏移、
  回复切分、WindMouse、模板匹配、更新检查、WebSocket（含鉴权）、设置页 API、AT-SPI
  语义等；
- 提交前运行：

  ```bash
  npm run typecheck && npm test
  ```

- 设置页前端不是 TypeScript；修改 `src/web/public/*.js` 后至少运行
  `node --check src/web/public/app.js`，并重启 `npm run web` 后在浏览器刷新验证；
- 真机验证记录、X11 / Xvfb / KDE Plasma Wayland / GNOME Wayland 的坐标模型和踩坑见
  [FEASIBILITY.md](../FEASIBILITY.md)。最近一次完整流程验证为 KDE Plasma Wayland 下的
  红点检测、模板复制、消息读取、内置回复和 `go_back`（dry-run），以及指定会话的真实
  文本/分条/逐字发送。

调试时：

```bash
npm start -- --verbose
QQPILOT_DEBUG_SCREENSHOT=1 npm start -- --once --dry-run
```

日志默认写在配置目录的 `log.txt`；`--verbose` 会打印更详细的信息。

## 设置界面与服务端

- `npm run web` 启动 `src/web/server.ts`，默认只监听 `127.0.0.1:3210`；
- API 包括 `/api/config`、`/api/status`、`/api/start`、`/api/stop`、`/api/test`、
  `/api/update`、`/api/log`、`/api/check`、`/api/tokens/reset`；
- 页面通过 `/api/config` 读写配置，通过 `/api/status` 和 `/api/log` 查看运行状态；
- 连通性测试 `/api/test` 会使用表单当前值，而不是只读已保存的配置；
- 机器人运行时不允许保存配置，需要先停止；
- 新增配置字段时需要同步更新：`BotConfig`、`DEFAULTS`、`loadConfig`、`saveConfig`、
  `src/web/server.ts` 中的字段映射/候选配置、`publicConfig()`，以及
  `src/web/public/app.js` 的 `collect()` / `applyConfig()`。`publicConfig()` 漏字段会让设置页
  显示为空并在保存时覆盖，项目里曾因此出现 `update_check_url` 看起来无法修改的问题；
- Web 服务没有打包步骤；修改 `web/server.ts` 需要重启进程，修改静态 JS/CSS 后刷新页面即可
  （但若运行的是旧进程，仍需要重启才能加载新的服务端代码）。

WebSocket 协议的实现和测试见 [WebSocket API](WEBSOCKET_API.md)；客户端联调命令见
[脚本与 mockServer](SCRIPTS.md)。

## 桌面适配层

| 层 | 模块 | 说明 |
| --- | --- | --- |
| 截图 | `capture.ts` | X11 用 `maim`，KDE 用 `spectacle`，GNOME 用 `gnome-screenshot`，wlroots 用 `grim`；裁剪用 `pngjs`，用 `pixelScale` 处理截图像素比 |
| 指针/键盘 | `input.ts` | 指针对 X11/XWayland 用 XTEST；键盘 X11 用 `xdotool`，Wayland 用 `kimetra`/uinput |
| 剪贴板 | `clipboard.ts` | 优先 `xclip`；没有 `xclip` 且是 Wayland 时回退 `wl-copy` / `wl-paste`；文件使用 `text/uri-list` |
| 窗口 | `window.ts`、`x11.ts`、`kwin.ts`、`gnome.ts` | X11 / XWayland、KWin 脚本、GNOME Window Calls；KWin/GNOME 坐标为逻辑像素，X11 为物理像素 |
| 无障碍 | `at-spi.ts`、`accessibility.ts` | AT-SPI 包装；按 QQ DOM class token 查会话、未读、复制按钮、消息、自身昵称；所有树访问延迟读取并缓存 |
| 页面动作 | `chat-actions.ts`、`qq-ui.ts`、`qq.ts` | 检测/打开会话、读取、发送、退出会话；LLM 和 WebSocket 共用 |

QQNT Linux 默认是 XWayland 客户端；XWayland 的窗口几何和 XTEST 指针与 X 坐标一致，所以
KDE/GNOME Wayland 下仍需要 XWayland（没有 XWayland 时无法列窗口/操作指针）。不要假设
`DISPLAY` 可用或 QQ 原生 Wayland 可用。

## 移植与同步约定

- 与 Windows 上游同步时，先看最近同步基点和提交列表，见
  [与 Windows 上游同步记录](UPSTREAM_SYNC.md)；
- Windows 的 UI Automation、DLL、文件名/路径、PowerShell 命令等需要替换为 Linux 实现；
- 文档按 Linux 实际行为编写，不直接照搬 Windows 的 DLL、文件对话框、音频或发布包说明；
- 本地运行产物和未提交的实验文件不要混入同步提交；
- 每次同步后至少运行 `npm run typecheck`、`npm test`；涉及界面动作时再加真机验证；
- bug 修复后补充对应单元测试（例如 `test/websocket-auth.test.ts`、
  `test/web-test-endpoint.test.ts`、`test/layout.test.ts` 等）。
