# 安装与运行

## 使用前提示

- 需要图形桌面，不支持无头服务器。
- 运行时会**占用鼠标和键盘**，并会改写系统剪贴板；推荐使用一台专用或闲置的机器。
- QQ 主窗口必须可见、未最小化，运行期间不要移动鼠标或操作 QQ 窗口。
- 对屏幕分辨率和 DPI 缩放敏感，推荐 100%–150%；QQ 窗口默认按 1285×720 摆放。
- 不注入 QQ、不调用协议；自动化步骤依赖 QQ 的界面布局和版本，升级 QQ 后可能需要重新验证。

系统依赖与硬件要求见[配置要求](REQUIREMENTS.md)。

## 步骤 1：准备系统依赖

确保 Node.js 为 **22.19 或更高版本**：

```bash
node -v
npm -v
```

按桌面环境安装截图、剪贴板、输入和无障碍依赖（Debian/Ubuntu 示例）：

```bash
sudo apt install xclip xdotool maim at-spi2-core libglib2.0-bin
# KDE Plasma Wayland
sudo apt install spectacle
# GNOME Wayland
sudo apt install gnome-screenshot
```

其他发行版的包名和 GNOME Window Calls 扩展见[配置要求](REQUIREMENTS.md)。

Wayland 下键盘输入要求当前用户可写 `/dev/uinput`：

```bash
echo 'KERNEL=="uinput", GROUP="input", MODE="0660"' | sudo tee /etc/udev/rules.d/99-qqpilot.rules
sudo usermod -aG input "$USER"
# 重新登录后生效
```

## 步骤 2：准备 QQ

1. 安装并登录要使用的 QQ 账号。Next 已移除自动登录，需要提前登录好。
2. 在 QQ 设置里把发送消息快捷键设为 **Ctrl+Enter**。
3. 把联系人面板宽度拖到**最窄**；程序按此布局使用相对坐标。
4. 建议使用浅色主题，保持窗口布局稳定。
5. 保持 QQ 主窗口可见；不要让其他窗口遮挡它。Wayland 下没有“后台截图”，
   被遮挡时无法可靠识别界面。
6. 使用默认的 XWayland 方式运行 QQ；QQ 原生 Wayland 不在支持范围内。

## 步骤 3：获取并安装

程序直接通过 `tsx` 运行 TypeScript，不需要预编译：

```bash
git clone https://github.com/QQPilotOrganization/QQPilotLinux-Next
cd QQPilotLinux-Next
npm install
```

如果用户主目录的 `~/.npm` 不可写，可以把 npm 缓存放到项目内：

```bash
npm install --cache .npm-cache
```

记得在提交前删除 `.npm-cache`。

## 步骤 4：初始化配置

```bash
npm start -- --init
```

会在当前目录生成 `config.ini` 和 `system.txt`（提示词单独存放）。如果文件已存在，
`--init` 会报错并退出，不会覆盖你的配置。

也可以通过设置界面配置：

```bash
npm run web
# 打开 http://127.0.0.1:3210
```

设置页只监听 `127.0.0.1`，不要直接暴露到公网。自定义配置路径时：

```bash
npm run web -- --config ../QQPilotLinux/config.ini
```

设置页包含运行状态/日志、基本、模型与接口、无障碍、图片与消息、节奏与输出、提示文本和
运行计划等分页；支持连通性测试（使用表单当前值，不保存）、重置计数器、启动/停止和试运行。
**机器人在运行时不能保存配置**，需要先停止；保存的是 `config.ini` 和 `system.txt`。

主要配置项：

```ini
[general]
name = 你的QQ昵称
server_url = ollama
modelname = qwen3.5:9b
api_key = sk-****
```

- `server_url` 可选 `builtin`、`ollama`、自定义 OpenAI 兼容 URL、`websocket`；
- 使用自定义 URL 且后端是 Ollama 的 `/api/chat` 协议时，勾选“强制使用OllamaAPI”
  （`forceollamaapi = True`），程序会在地址后追加 `/api/chat`；
- `api_key` 也用于 WebSocket 请求的 `authorization` 鉴权；开启 `api_key_in_env` 时
  从环境变量 `QQPILOT_LLM_API_KEY` 读取；
- 提示词保存在 `config.ini` 同目录的 `system.txt`，也可以在设置页“提示文本”中编辑；
- API 的额外请求字段可以放在同目录的 `extra.json`（JSON 对象），会合并进请求体并覆盖
  同名字段。

所有字段及默认值见[各配置项用法](OPTIONS.md)。

## 步骤 5：配置回复模型

### 内置模型（默认）

`server_url = builtin` 使用 Windows 版数据集 `data/datasetTiny.json`（2954 条问答）的
TinyLangJaccard 内置模型，不联网、不需要 API Key。详见[内置模型](TINYLANGJACCARD.md)。

### Ollama

安装 [Ollama](https://ollama.com/) 并拉取模型，然后设置 `server_url = ollama`、填写
`modelname`。也可以把 `server_url` 填成一个自定义地址并开启 `forceollamaapi`：

```bash
ollama pull qwen3.5:9b     # 主力模型示例
ollama pull minicpm-v4.7:1b  # 低配设备示例
```

```ini
server_url = ollama
modelname = qwen3.5:9b
```

### OpenAI 兼容接口

在“模型与接口”中选择“自定义”，填写类似 `https://example.com/v1` 的地址。程序会请求
`/chat/completions`（地址已经以 `/chat/completions` 结尾时保持不变），并按需要发送
`Authorization: Bearer <api_key>`。本地地址（`localhost` / `127.0.0.1` / `::1`）不发送
鉴权头，方便对接 mockServer 或本地代理。

### WebSocket 服务器模式

在“模型与接口”中选择“WebSocket”（`server_url = websocket`），并在“无障碍”页启用
`accessibility_tree`。该模式不调用 LLM，由外部客户端通过 WebSocket 调用
`GetChatNames` / `GetMessages` / `SendMessage`，程序也会主动推送 `NewMessage`。
协议与鉴权见 [WebSocket API](WEBSOCKET_API.md)。

## 步骤 6：检查环境并试跑

```bash
npm run check                  # 会话、窗口层、输入后端、QQ 窗口
npm start -- --check           # 同上，等价于 npm run check
```

`npm run check` 输出当前会话类型、窗口后端、输入后端和检测到的窗口。也可以运行
`npm run verify` 做非破坏性自检（不会默认发送消息）：

```bash
npm run verify
npm run verify -- --json
```

先跑一轮 dry-run，确认能读取消息、调用模型，但不真正发送：

```bash
npm start -- --once --dry-run
npm start -- --once --dry-run --verbose
```

日志写在配置目录的 `log.txt`，`--verbose` 会输出更详细的信息（包括剪贴板原文）。
调试截图可设置环境变量 `QQPILOT_DEBUG_SCREENSHOT=1`。

## 步骤 7：启动

```bash
npm start
```

程序会持续监听未读消息、自动回复。也可以用设置页顶部的“启动/停止”按钮。按 `Ctrl+C`
或点击停止后，程序会等待当前这一轮结束再退出。

常见 CLI 参数：

| 参数 | 说明 |
| --- | --- |
| `--config <path>` | 指定 `config.ini` 路径（默认 `./config.ini`） |
| `--once` | 只跑一轮 |
| `--dry-run` | 检测并调用模型，但不真的发送 |
| `--verbose` | 输出 debug 日志 |
| `--interval <ms>` | 覆盖循环间隔（最小 500ms） |
| `--scan-existing` / `--no-scan-existing` | 启动时处理/跳过已有的红点或未读 |
| `--no-position` | 启动时不自动把 QQ 摆到左上角 |
| `--left [w] [h]` | 只把 QQ 摆到左上角并退出 |
| `--remote` | WebSocket 模式尝试绑定 `0.0.0.0`（仅设置了 `api_key` 时生效） |
| `--check` | 打印会话/输入/窗口/QQ 状态后退出 |
| `--init` | 写一份默认 `config.ini` 和 `system.txt` 后退出 |
| `--check-update` | 检查 GitHub Release 后退出 |
| `--help` | 显示帮助 |

## 设置界面与重启

- `npm run web` 启动设置服务，浏览器打开 `http://127.0.0.1:3210`；
- 启动/停止按钮控制的是同一个进程里的机器人；设置项的保存按钮在运行中会被禁用；
- 修改配置后，停止再启动机器人即可应用；
- 更新代码或切换分支后，原来运行中的设置界面仍使用旧代码，需要重启 `npm run web`；
- 如果“检查更新 URL”始终显示为空，请更新到包含该字段修复的版本并重启设置界面。

## 检查更新

默认检查 `QQPilotLinux-Next` 的 GitHub Release：

```text
https://api.github.com/repos/QQPilotOrganization/QQPilotLinux-Next/releases/latest
```

- 配置项 `update_check_url`；留空则禁用检查；
- 设置页“运行计划”页可以修改并保存该 URL；
- 手动检查：`npm start -- --check-update`；
- 启动时会后台检查一次，只提示、不自动下载。

## 常见问题

**Wayland 下键盘报错 / 无法粘贴**

`/dev/uinput` 不可写。按上面的 udev 规则配置并重新登录（或临时 `sudo chmod 0666 /dev/uinput`）。

**GNOME 下找不到窗口、无法移动到左上角**

安装并启用 Window Calls 扩展；GNOME 顶栏会覆盖窗口顶部约 29 逻辑像素，
程序会自动使用 Window Calls 的 `MoveResize`，而不是 `wmctrl`。

**无障碍树不可用**

AT-SPI 读不到 QQ 时，普通自动回复会退回截图/模板模式；WebSocket 模式和
`accessibility_fast_mode` 需要无障碍树。确认 `at-spi2-core` 已安装、桌面辅助总线可用，
并确认 QQ 把界面暴露给辅助技术总线。

**快速模式读不到消息**

快速模式只读取无障碍树里当前可见的文本消息，不包含图片、语音和不可见的历史消息。
在设置页启用“快速模式”后，需要**停止 → 保存 → 重新启动**机器人。普通模式走框选复制，
能通过向上框选读到更早的消息。

**检查更新 URL 是空的 / 改不了**

更新到最新代码并重启 `npm run web`；`update_check_url` 留空表示禁用检查，填入上面的
默认地址即可恢复检查。

## 更新程序

```bash
git pull
npm install
```

然后重启机器人（以及正在运行的设置界面）。`config.ini` 中的新字段在保存设置后会自动
补全；也可以手动编辑。不要提交 `config.ini`、`system.txt`、`log.txt`、`tokencount.txt`
和 `Images/` 等本地运行文件。
