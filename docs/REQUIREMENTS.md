# 配置要求

> ⚠️ 不支持无头模式：至少需要一台显示器和一个图形桌面会话。
> QQ 主窗口必须**可见且未最小化**，Wayland 下也不能被其他窗口遮挡。

## 平台与运行时

| 项目 | 要求 |
| --- | --- |
| 系统 | 64 位 Linux，图形桌面会话 |
| 已验证桌面 | X11、KDE Plasma Wayland、GNOME Wayland（另用 Xvfb 做过离线验证） |
| Node.js | **≥ 22.19**，需要 `npm` |
| QQ | QQNT Linux 3.2.x，按 XWayland 客户端使用；当前验证环境见 [FEASIBILITY.md](../FEASIBILITY.md) |
| 显示器 | 支持 1920×1080 及以上；建议 DPI 缩放 100%–150% |
| 无障碍树 | AT-SPI 会话总线（`at-spi2-core`）；只有 WebSocket 模式、快速模式等需要它 |
| 输入权限 | Wayland 下键盘输入要求当前用户可写 `/dev/uinput` |

当前只验证过 x86_64；32 位和 ARM64 未验证。多显示器混合 DPI、动态切换缩放、QQ 原生
Wayland 不在当前支持范围内。

## 参考硬件配置

与 Windows 版的要求基本一致，实际占用主要取决于 QQ（Electron）和所用模型：

### 最低要求

- 单核处理器，主频 1GHz 以上
- 1GB RAM（不含 QQ、Node.js 和本地模型的实际需求）
- 程序本体与依赖约 200MB 可用空间
- 1920×1080 显示器

### 推荐配置

- 4 核心，2GHz 以上
- 4GB RAM
- 12GB 可用空间（用于本地 Ollama 模型）
- 支持 CUDA 的 GPU（使用本地视觉模型时）
- 1920×1080 及以上显示器

## 系统依赖

`npm install` 会安装 `x11`、`dbus-next`、`kimetra`、`pngjs`、`ws` 等 Node 依赖。
以下桌面工具需要由系统提供：

| 用途 | 工具 | 适用环境 | 是否必需 |
| --- | --- | --- | --- |
| 截图 | `maim` | X11 | X11 必需 |
| 截图 | `spectacle` | KDE Plasma Wayland | KDE Wayland 必需 |
| 截图 | `gnome-screenshot` | GNOME Wayland | GNOME Wayland 必需 |
| 截图 | `grim` | wlroots Wayland | 使用 wlroots 时必需 |
| 剪贴板 | `xclip` | X11 / XWayland | 必需（QQ 默认跑在 XWayland） |
| 剪贴板回退 | `wl-clipboard`（`wl-copy` / `wl-paste`） | 纯 Wayland 且没有 `xclip` | 可选 |
| 键盘 / 点击 | `xdotool` | X11 | X11 必需 |
| 窗口脚本 / D-Bus | `gdbus`（`glib2` / `libglib2.0-bin`） | KDE Wayland | 使用 KWin 窗口层时必需 |
| 窗口几何 | GNOME 扩展 **Window Calls**（`window-calls@domandoman.xyz`） | GNOME Wayland | GNOME Wayland 推荐安装并启用 |
| 移动窗口 | `wmctrl` | X11 / KDE XWayland | 可选；没有时走窗口层后端 |
| 无障碍树 | `at-spi2-core` | 所有桌面 | 使用无障碍/WS 功能时必需 |
| mockServer | `python3` | 开发联调 | 可选 |
| mockServer WebSocket 客户端 | `websockets` | 开发联调 | 可选 |

GNOME 的 Window Calls 可从
[extensions.gnome.org](https://extensions.gnome.org/extension/4724/window-calls/) 安装，
并在扩展中启用。没有它时 GNOME Wayland 只能退回 XWayland 窗口层，移动窗口会被顶栏/
最小尺寸限制，效果不如原生 `MoveResize`。

### Debian / Ubuntu 安装示例

```bash
# 基础依赖
sudo apt install xclip xdotool maim at-spi2-core libglib2.0-bin

# KDE Plasma Wayland 截图
sudo apt install spectacle

# GNOME Wayland 截图（以及可选的 Window Calls 扩展）
sudo apt install gnome-screenshot

# wlroots 截图 / 纯 Wayland 剪贴板回退（可选）
sudo apt install grim wl-clipboard
```

### Fedora 安装示例

```bash
sudo dnf install xclip xdotool maim at-spi2-core glib2
sudo dnf install spectacle gnome-screenshot grim wl-clipboard
```

### Arch Linux 安装示例

```bash
sudo pacman -S xclip xdotool maim at-spi2-core glib2
sudo pacman -S spectacle gnome-screenshot grim wl-clipboard
```

不同发行版的包名可能略有差异；`npm run check` 会打印当前会话、窗口层和输入后端，
可用来确认依赖是否齐全。

## Wayland 键盘权限（uinput）

X11 下鼠标和键盘都走 XTEST；Wayland 下指针仍走 XTEST（目标是 XWayland 里的 QQ），
但键盘必须走 uinput。没有 `/dev/uinput` 写权限时，程序会明确报错。

```bash
echo 'KERNEL=="uinput", GROUP="input", MODE="0660"' | sudo tee /etc/udev/rules.d/99-qqpilot.rules
sudo usermod -aG input "$USER"
# 重新登录后生效
```

临时验证也可以执行 `sudo chmod 0666 /dev/uinput`，但这不会在重启后保留。

## QQ 侧准备

- 提前登录要使用的 QQ 账号；Next 已移除自动登录。
- QQ 设置里把**发送消息快捷键**设为 **Ctrl+Enter**（程序默认模拟 Ctrl+Enter）。
- 联系人面板宽度拖到**最窄**；窗口大小由 `config.ini` 的 `width` / `height`（默认
  1285×720）控制，程序启动时可自动摆到左上角。
- 建议使用浅色主题并保持界面稳定。QQ 界面布局、主题或版本变化可能导致模板匹配失败。
- QQ 保持在前台可见；运行期间不要用鼠标操作 QQ 窗口（程序会占用鼠标和键盘）。
- 需要无障碍树（AT-SPI）时，确保桌面会话中存在 AT-SPI 总线、QQ 已把界面暴露给它；
  如果读不到树，普通自动回复会退回截图/模板模式，但 WebSocket 模式和快速模式不可用。
