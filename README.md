<div align="center">
<img alt="应用图标" src="src/web/public/FishCake.png" width="120">
<h1>QQPilotLinux-Next</h1>
<div>基于窗口自动化的 QQ 自动回复机器人（Linux / TypeScript）</div>
</div>

[Windows 版 QQPilot](https://github.com/QQPilotOrganization/QQPilot)

> 使用纯视觉 + 窗口自动化实现 QQ 消息自动回复，**不注入 QQ、不调用协议、不依赖 OneBot 或 Agent**。

QQPilotLinux-Next 是 Windows 版 QQPilot 的 Linux TypeScript 移植：复制聊天内容 → 解析消息 →
调用 LLM 生成回复 → 模拟输入并发送。全程**不注入进程、不 Hook、不调用 QQ 内部接口**。

底层使用纯 JS `x11`、合成器截图、XTEST/uinput、`xclip` 和 AT-SPI 无障碍树，已分别在
**X11 / Xvfb / KDE Plasma Wayland / GNOME Wayland** 上验证。也只计划支持这些桌面或协议。
完整验证数据、踩坑和坐标模型见 **[FEASIBILITY.md](FEASIBILITY.md)**。

## 核心优势

- **不注入 QQ**：不 Hook 进程、不注入 DLL、不调用协议，只通过截图、鼠标键盘和剪贴板操作界面；
- **部署简单**：直连 AI API 提供商或内置模型，不需要 Astrbot 等 Agent 或 OneBot 协议端；
- **端侧模型兼容**：没有工具调用和上下文注入，图片输入可选，可接 Ollama 等本地模型；
- **隐私**：支持完全本地运行，聊天内容和提示词不会离开设备；
- **灵活**：可对接任意 OpenAI 兼容 Chat Completion API，或通过 WebSocket API 交给外部 Agent；
- **Linux 原生**：X11、KDE Plasma Wayland、GNOME Wayland 均使用各自的窗口、截图和输入后端。

## 文档

- [安装与运行](docs/INSTALL.md)
- [配置要求](docs/REQUIREMENTS.md)
- [各配置项用法](docs/OPTIONS.md)
- [工作原理](docs/WORKING_PRINCIPLE.md)
- [WebSocket API](docs/WEBSOCKET_API.md)
- [Chat Completion 兼容接口](docs/CCAPI.md)
- [内置模型 TinyLangJaccard](docs/TINYLANGJACCARD.md)
- [脚本与 mockServer](docs/SCRIPTS.md)
- [开发者](docs/DEVELOPMENT.md)
- [扩展与插件](docs/EXTENSIONS.md)
- [能力与限制](docs/LIMITS.md)
- [与 Windows 上游同步记录](docs/UPSTREAM_SYNC.md)
- [可行性验证记录](FEASIBILITY.md)

## 快速开始

```bash
git clone https://github.com/QQPilotOrganization/QQPilotLinux-Next
cd QQPilotLinux-Next
npm install
npm start -- --init          # 生成 config.ini + system.txt
npm run web                  # 设置界面：http://127.0.0.1:3210
npm run check                # 检查会话、窗口层、输入后端和 QQ 窗口
npm start -- --once --dry-run  # 跑一轮但不发送
npm start                    # 持续自动回复
```

首次使用请先看[安装与运行](docs/INSTALL.md)：程序需要图形桌面、可写的 `/dev/uinput`（Wayland
下用于键盘），并需要提前登录 QQ、把 QQ 保持可见。各配置项、模型接口和常见问题见文档目录。

旧版 Linux 配置可以直接用（已移除的旧字段会被忽略）：

```bash
npm start -- --config ../QQPilotLinux/config.ini --check
```

## 与 Windows 版的主要差异

| 项目 | Windows 版 | QQPilotLinux-Next |
| --- | --- | --- |
| 无障碍树 | UI Automation（`xAccessable.dll`） | **AT-SPI**（D-Bus），按相同 DOM 类名读取；不可用时退回截图/模板 |
| 截图 | `ScreenCapture.dll` | `maim` / `spectacle` / `gnome-screenshot` / `grim` + `pngjs` |
| 窗口控制 | `Focus2` / `ScaleToINI` 等 | 纯 JS X11、KWin 脚本、GNOME Window Calls |
| 鼠标键盘 | C++ DLL | XTEST 指针 + X11 `xdotool` / Wayland `kimetra`（uinput） |
| 剪贴板 | Windows API | `xclip`；纯 Wayland 时可回退 `wl-copy` |
| 文件上传 | “文件”图标 + 文件选择框（`uploadFile.dll`） | `text/uri-list` 剪贴板 + 确认框 Enter |
| 音频 | 立体声混音 + 虚拟麦克风，可录成语音消息 | 不支持语音气泡；音频附件按文件发送 |
| 自动登录 | 有自动点击登录选项 | 已移除，需要提前登录 QQ |
| 独立工具 | `get_chat_name.exe`、`UploadFiles.exe`、RapidOCR DLL 等 | TypeScript 实现的 `get_chat_name` / `UploadFiles` 脚本 |
| 设置界面 | `option3.exe` | 本地 Web 界面（Fluent 2），只监听 `127.0.0.1` |
| 界面语言 | 中文 / 英文 | 当前只有中文 |
| 发布方式 | Windows 压缩包和 `.cmd` | 从源码用 Node.js + `tsx` 运行 |

Linux 特有的边界（原生 Wayland QQ、多显示器混合 DPI、GNOME 顶栏、音频等）见
[能力与限制](docs/LIMITS.md)。

## 🛡️ 免责声明

不要公开提及该项目求求你了我想活过VLC

本软件 **仅限技术学习与研究用途**，严禁用于：
- 自动骚扰、刷屏、诈骗等恶意行为
- 违反《QQ 软件许可协议》的操作
- 任何违法违规场景

使用者须自行承担因使用本软件引发的一切法律责任，作者概不负责。

如遇问题，欢迎提交 Issue。

本项目（不包括第三方库和数据集）采用 [MITNC-1.0](LICENSE)。

数据集改写自 [沐雪（中文角色扮演）训练集](https://modelscope.cn/datasets/Moemuu/Muice-Dataset)使用 CC-BY-NC-4.0 开源许可证协议进行公开。QQPilot永久免费。如果基于源码修改发布，修改为付费模式，需要向[原作者](https://modelscope.cn/profile/Moemuu)取得商业授权或者更换数据集。
