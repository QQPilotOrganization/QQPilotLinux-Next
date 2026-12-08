# QQPilotLinux-Next

QQPilotLinux 的 TypeScript 重写：纯视觉 + 窗口自动化，不注入 QQ、不调用协议。
底层用纯 JS `x11`、合成器截图、XTEST/uinput、xclip；已分别在 **X11 / Xvfb /
KDE Plasma Wayland / GNOME Wayland** 上验证。

完整验证数据、踩坑和坐标模型见 **[FEASIBILITY.md](FEASIBILITY.md)**。

## 已实现

- 自动回复主循环：截图 → 会话列表红点（基线差分 + 精确红色 + 500ms 防抖）→ 点开 →
  框选消息 → 模板匹配「复制」→ 解析 → LLM → 发送 → 回到聊天列表；
- 窗口层：X11 / KDE KWin / GNOME Window Calls / XWayland 降级；
- 截图：maim / spectacle / gnome-screenshot / grim；
- 输入：XTEST 指针 + X11 `xdotool` 键盘 / Wayland `kimetra`(uinput) 键盘；
- 剪贴板：文字 / `image/png` / `text/uri-list`；
- 媒体发送：图片 `Ctrl+Enter`、文件 `Ctrl+V` + `Enter` 确认、音频按文件；
- 缩放：按当前窗口截图矩形等比映射，不写死 1285×720；
- LLM：**内置 Jaccard（Windows 数据集）** / OpenAI 兼容 Chat Completion / Ollama（含视觉模型、图片附件）；
  不做混合 API 或多后端回退，选哪个就只走哪个；
- 配置：默认值对齐 Windows 版 `Config::default`；`system.txt` 与 Windows 一样独立存放；
  兼容旧 `config.ini`（忽略已移除字段），支持 `extra.json`；
- 提示词：与 Windows 一样独立为 `system.txt`（默认 `data/system.txt`，安装时复制到配置目录），
  `config.ini` 不再内联；
- 没有答案时必定发送图片；有答案时按 `sendimagepossibility` 概率发送；
- 更新检查：默认检查 `QQPilotLinux-Next` 的 GitHub Release，可用 `update_check_url` 留空禁用；
  只提示、不自动下载；
- 同步 Windows 上游 `3b3e8d2`：`max_output` 分条发送、`send_log`、空答案图片开关、Umi-OCR、完整 `go_back`；见 [UPSTREAM_SYNC.md](docs/UPSTREAM_SYNC.md)；
- 内置数据集：`data/datasetTiny.json`（Windows 版，2954 条；内容自带 neko 问答，
  如需其他人设直接替换该文件或改 `dataset_path`）；
- 设置界面：本地 Web 页面，读写配置、查看状态/日志、启动/停止、试运行；
- 平滑鼠标：从 Windows 版 C++ WindMouse 移植，非 npm 废弃包；
- 复制按钮：Windows `copy.png` 多尺度 SAD 模板匹配，失败回退连通域；
- 节奏与输出：框选消息时长、tab 按下次数、模拟输出速度（逐字粘贴）、休息时间表；
- token 累计、日志；
- 远程 OCR 的 `get_chat_name`（Linux 复刻）；
- `UploadFiles`（剪贴板文件 URI 版）；
- 单元测试（聊天解析、红点、布局、配置）。

## 快速开始

```bash
npm install
npm start -- --init                  # 生成 config.ini + system.txt
# 编辑 config.ini：server_url / modelname / api_key / name
# 提示词单独放在 system.txt（Windows 版默认已生成）
npm run check                        # 会话、窗口、输入、QQ 状态
npm start -- --check                 # 同上
npm start -- --once --dry-run        # 跑一轮，不发送
npm start                            # 持续自动回复
npm run web                          # 设置界面 http://127.0.0.1:3210
```

旧配置可以直接用（旧字段会被忽略）：

```bash
npm start -- --config ../QQPilotLinux/config.ini --check
```

## 设置界面

```bash
npm run web -- --config ../QQPilotLinux/config.ini
# 打开 http://127.0.0.1:3210
```

页面采用 **Fluent 2**（`fluent.css` + 语义 token），左导航分段，字段标签/提示文本尽量沿用
Windows 版 `zh-CN.json` 的 `option.*` 文案；应用图标沿用旧 Linux 版 `assets/FishCake.png`。包含：运行状态/日志、基本、模型与接口、
图片与消息、节奏与输出、提示文本、运行计划；支持连通性测试、重置计数器、启动/停止/试运行。
只监听 `127.0.0.1`。

常用参数：

```bash
npm start -- --config ../QQPilotLinux/config.ini
npm start -- --config ../QQPilotLinux/config.ini --scan-existing
npm start -- --config ../QQPilotLinux/config.ini --no-position
npm start -- --left 1285 720          # 只把 QQ 摆到左上角后退出
```

## scripts 入口

### get_chat_name（远程 OCR）

原版 `get_chat_name2` 是 Windows PE；这里用 `src/get-chat-name.ts` 复刻其
“全屏截图 → 固定 bbox 裁剪 → OpenAI 兼容 OCR”逻辑，GNOME 下自动用
`gnome-screenshot`。

```bash
npm run get-chat-name -- \
  --config ../QQPilot/get_chat_name2/config.ini \
  --ocr ../getChatName2_Dbg.ini \
  --left 1285 720 \
  --out /tmp/chatname-crop.png
```

- 需要 QQ 在 `(0,0)` 且窗口尺寸与 config 的 `width/height/scale` 匹配；
  `--left` 会先尝试摆窗口；
- `getChatName2_Dbg.ini` 只提供 OCR 模型，**还需要**匹配的 `config.ini`；
- 输出是模型原始结果，偶发全角/半角或“分页”噪声，上层应取标题行归一化；
- `getChatName.ini` 支持 `api=cc`（默认，Chat Completion）和 `api=umiocr`
  （本机 Umi-OCR，`serverUrl` 可写 `http://localhost:1224`，可选 `ocrLanguage`）。

也可直接运行 shell 入口：

```bash
./scripts/get_chat_name.sh --help
```

### UploadFiles

Windows `UploadFiles.exe` 的 Linux 等价版：把文件放到 `text/uri-list` 剪贴板，
在 **当前聊天** 里 Ctrl+V，等「发送给…」确认框后 Enter。

```bash
npm run upload-files -- /tmp/a.txt /tmp/b.pdf
npm run upload-files -- --dry-run /tmp/a.txt   # 只写剪贴板
./scripts/upload_files.sh --help
```

## 架构

```
src/
  main.ts           CLI 入口
  bot.ts            自动回复主循环 / 状态
  config.ts         config.ini + system.txt + extra.json
  chat.ts           聊天记录解析（对齐 Rust conversation.rs，含单 \r 换行）
  answer.ts         builtin / OpenAI 兼容 / Ollama 请求
  builtin.ts        TinyLangJaccard（Windows 数据集）
  windmouse.ts      WindMouse 轨迹（C++ 移植）
  template-match.ts Windows Vision.dll 风格的多尺度 SAD 模板匹配
  web/server.ts     设置界面 + 运行控制
  web/public/       设置页 HTML/CSS/JS（Fluent 2，fluent.css）
  data/system.txt   Windows 版默认提示词（安装时复制到配置目录）
  data/templates/    Windows copy.png 等模板
  layout.ts         窗口内相对坐标（2240×1260 基准，按实际截图缩放）
  qq-ui.ts          截图、点击、框选、复制、发送
  qq.ts             QQ 高层动作 / 左上角摆放
  red-dot.ts        红点差分/精确色/连通域
  capture.ts        合成器截图 + 裁剪 + pixelScale
  clipboard.ts      文字/图片/文件 URI
  input.ts          XTEST 指针 + xdotool/uinput 键盘
  session.ts        x11 / wayland-xwayland / wayland 探测
  window.ts         X11 / KWin / GNOME 窗口层分派
  x11.ts            纯 JS X11 + XTEST
  kwin.ts           KDE KWin 脚本
  gnome.ts          GNOME Window Calls
  get-chat-name.ts  远程 OCR 的 get_chat_name 复刻
scripts/
  get_chat_name.ts / .sh
  upload_files.ts  / .sh
test/               单元测试
```

## 测试

```bash
npm test
npm run typecheck
```

当前 33 个单元测试全过；KDE Plasma Wayland 真机已验证：
“红点 → 防抖 → copy.png 模板命中 → 读取 4 条消息 → builtin 回复 → 完整 go_back 两轮退出”
（dry-run，不发送）。
另已仅对指定目标 `1919192...` 做真实发送测试：单条文本、`max_output=6`
分条（3 条）、`simulate_output_speed` 逐字发送均成功；证据见
`docs/evidence/live-target-send.*`。

## 已知边界

- OneBot 不支持（按“不做混合 API”的约定只保留 builtin / OpenAI / Ollama）；
- 自动登录、Python 扩展已移除；多显示器混合 DPI、QQ 原生 Wayland 不在计划内；
- QQ 需提前登录（自动登录已移除），主窗口保持可见；Wayland 没有后台/遮挡截图；
- GNOME 顶栏会覆盖窗口顶部约 29 逻辑像素，`wmctrl` 会被夹到最小尺寸；
  左上角应使用 Window Calls（`moveQQToTopLeft` 已自动分派）；
- 音频不能发语音气泡；模型回复里的 audio 附件会按文件发送；
- OCR / 聊天输出需要按实际模型做少量后处理。
