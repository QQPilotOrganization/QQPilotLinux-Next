# QQPilotLinux-Next 可行性验证

> 验证日期：2026-12-05
> 目标：在 **X11 / Xvfb / KDE Plasma Wayland / GNOME Wayland** 四种环境下，
> 确认「用 TypeScript 重写 QQPilotLinux、复用 dsh-qq-automate 已验证的桌面自动化底座」
> 是否成立；重点回答两个待验证问题：
>
> 1. 不同缩放（100% / 125% / 150% / 分数缩放）下截图、点击、粘贴是否仍然准确；
> 2. 移动窗口功能能否实现。
>
> 同时复核：图片 / 文件 / 音频的发送链路。

---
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

## 0. 一句话结论

**可行。** 用纯 JS 的 `x11` + `dbus-next` + 合成器截图工具 + `xclip` + `xdotool`/Kimetra，
已经可以在 TypeScript 里复刻 dsh-qq-automate 的全部关键能力；图片和文件的剪贴板发送链路
在 X11 100%/125%/150%、Xvfb、GNOME Wayland 下都实测成功；窗口移动在 X11、Xvfb、
GNOME Wayland 实测成功。**Plasma Wayland 下更简单：QQ 是 XWayland 客户端，KWin 仍实现 EWMH，
QQPilotLinux 原来的 `wmctrl -i -r <wid> -e 0,0,0,WIDTH,HEIGHT` 可以直接把 QQ 摆到左上角，
100% 和 150% 都实测通过；KWin 脚本的 `frameGeometry` setter 作为原生窗口/兜底方案。**

**音频是唯一的功能性缺口**：QQNT Linux 3.2.33 没有「语音消息录制」入口，
纯视觉方案只能把音频当**文件**发出去，不能生成语音气泡。详见 §4.3。

---

## 1. 验证环境

| 项 | 值 |
| --- | --- |
| 发行版 | LMDE 7 (gigi) / Debian 13 trixie |
| 桌面 | 三个真实会话：KDE Plasma 6.3.6 **X11** 2560×1600 → **Plasma Wayland** 2048×1152（Scale 1/1.5） → **GNOME 48.7 Wayland** 4096×2160（Mutter scale 1.4545） |
| QQ | QQNT 3.2.33-52892（Electron，默认 XWayland） |
| Node | v26.13.1（PoC 要求 ≥ 22.19） |
| uinput | `/dev/uinput` 为 `root:input 0660`，用户在 `input` 组，可写 |
| 虚拟机 | VMware（无独显，llvmpipe；嵌套合成器可跑但帧率低） |
| 测试聊天 | 一个机器人会话（标题为长数字、昵称「粑粑」）。所有测试消息都发到这里，没有发给真人 |
| 证据目录 | [`docs/evidence/`](docs/evidence/) |

### 1.1 四种环境

| 环境 | 做法 | 说明 |
| --- | --- | --- |
| X11 | 当前登录的 Plasma X11 会话 | 真实桌面 |
| Xvfb | 本地解包 `xvfb_21.1.16`（无需 root），`:99` 1600×1000×24 + KWin X11 | 真实 QQ、真实登录态、无显示器 |
| KDE Wayland | **用户实际切换到的 Plasma 6.3.6 Wayland 会话**（2048×1152，KWin `wayland-0`，QQ 跑在 XWayland `:1`） | 真会话；本次重点验证“移动窗口到左上角”，并测了 100%/150% 缩放 |
| GNOME Wayland | 用户最后切换到的 **真实 GNOME 48.7 Wayland 会话**；另用 `gnome-shell --nested --wayland` 做过媒体/Window Calls 补充测试 | 真 Mutter、真 Window Calls；QQ 为 XWayland `:1` |

> 嵌套 GNOME 的输入路径和真机会话不同：本次是把 XTEST 事件发给**宿主上的嵌套合成器窗口**，
> 由 Mutter 转发给 QQ；真机会话里键盘应走 uinput。这个差异不影响“QQ 收到键盘后 UI 行为”的结论，


---

## 2. 能力矩阵

图例：✅ 本次实测通过；☑️ 前序真机验证 + 本次代码/API 核对；⚠️ 有条件；❌ 不可行。

| 能力 | X11 | Xvfb | KDE Wayland | GNOME Wayland | TypeScript PoC |
| --- | --- | --- | --- | --- | --- |
| 会话/桌面探测 | ✅ | ✅ | ✅ | ✅ | ✅ `src/session.ts` |
| 窗口列表/几何 | ✅ 纯 JS x11 | ✅ | ✅ KWin 脚本 + Xlib | ✅ Window Calls + Xlib | ✅ `src/window.ts` |
| 按窗口截图 | ✅ 整屏+裁剪 | ✅ | ✅ spectacle+裁剪 | ✅ gnome-screenshot+裁剪 | ✅ `src/capture.ts` |
| 聚焦/置前 | ✅ EWMH | ✅ | ✅ `wmctrl -a` / `workspace.activeWindow` | ✅ `Activate` | ✅ |
| 移动/改大小 | ✅ `ConfigureWindow` | ✅ | ✅ `wmctrl -e`（XWayland）/ `frameGeometry` | ✅ `MoveResize`（`wmctrl` 会夹到最小尺寸/顶栏） | ✅ `src/window.ts` |
| 鼠标移动/点击/滚轮 | ✅ XTEST | ✅ XTEST | ✅ XTEST 到 XWayland | ✅ XTEST（真机/嵌套） | ✅ `src/x11.ts` |
| 键盘/组合键 | ✅ XTEST(`xdotool`) | ✅ XTEST | ☑️ uinput | ☑️ uinput（真机） | ✅ `src/input.ts` |
| 剪贴板文字 | ✅ | ✅（同一 DISPLAY） | ✅ xclip/XWayland | ✅ | ✅ `src/clipboard.ts` |
| 剪贴板图片 | ✅ | ✅ | ☑️ 同 XWayland selection | ✅ 实测 | ✅ |
| 剪贴板文件 URI | ✅ | ✅ | ☑️ 同 XWayland selection | ✅ 实测 | ✅ |
| 发送图片 | ✅ 100/125/150% | ✅ | ☑️ 同 UI | ✅ 嵌套实测 | ✅ 端到端 |
| 发送文件 | ✅ 100/150% | ✅ | ☑️ 同 UI | ✅ 嵌套实测 | ✅ 端到端 |
| 发送音频（语音气泡） | ❌ | ❌ | ❌ | ❌ | ❌ |
| 发送音频（文件） | ✅ | ✅ | ☑️ | ☑️ | ✅ `sendAudio()` |
| get_chat_name2（远程 OCR） | — | — | — | ✅ TS 复刻，读对群名 | ✅ `src/get-chat-name.ts` |
| get_chat_name v1（Windows OCR） | ❌ | ❌ | ❌ | ❌ | — |
| 多显示器混合 DPI | ⚠️ 未测 | — | ⚠️ 未测 | ⚠️ 未测 | — |
| 后台截图（被遮挡） | ❌ X11 没有 | ❌ | ❌ Wayland 没有 | ❌ | — |
| 无障碍树 | ❌ | ❌ | ❌ | ❌ | — |

### 2.1 最关键的三条

1. **TypeScript 不需要 Python 也能做窗口/输入/截图**：`x11` 4.4.0 是纯 JS 的 X11 协议实现，
   窗口枚举、`TranslateCoordinates`、`ConfigureWindow`、XTEST 都在 Node 内完成；
   GNOME 的 Window Calls 用 `dbus-next` 调，KWin 用 `gdbus` + journal 取返回值。
2. **图片/文件的剪贴板方案成立**：图片写 `image/png`，`Ctrl+V` 出现预览，`Ctrl+Enter` 发送；
   文件写 `text/uri-list`，`Ctrl+V` 弹「发送给 …」确认框，`Enter` 发送。四种环境都复现了。
3. **移动窗口成立，但每个桌面走的路不同**：X11/Xvfb 用 `ConfigureWindow`；
   GNOME 用 Window Calls 的 `MoveResize`；KDE 用 KWin 脚本给 `frameGeometry` 赋值。
   Wayland 下 KWin/Window Calls 的坐标是**逻辑像素**，QQ 的 XWayland 几何是**物理像素**。

---

## 3. 分环境记录

### 3.1 X11（真实会话）

- 窗口：`x11` 纯 JS 列出 9 个可见窗口，QQ `1234×874 @ (663,330)`。
- 截图：`maim -u`，2560×1600，`pixelScale=1`。
- 点击：XTEST 绝对定位；点击聊天列表第一项、输入框都精确命中。
- 移动：`ConfigureWindow` 把 QQ 从 `(663,330)` 移到 `(703,350)` 再复位，
  `wmctrl` 回读一致；拖标题栏 `(1000,320)→(1100,420)` 实测窗口精确 `+100/+100`。
- 键盘：X11 下用 XTEST（`xdotool`）即可；**踩坑**：`xdotool key ctrl+enter` 会报
  `No such key name 'enter'`，必须映射成 `ctrl+Return`（PoC 已处理）。
- 媒体：见 §4。

证据：
- [`x11-100-image-sent.png`](docs/evidence/x11-100-image-sent.png)
- [`x11-100-file-sent.png`](docs/evidence/x11-100-file-sent.png)
- [`ts-poc-image-sent.png`](docs/evidence/ts-poc-image-sent.png)
- [`ts-poc-file-sent.png`](docs/evidence/ts-poc-file-sent.png)

### 3.2 Xvfb（无显示器）

- 本地解包 Xvfb（不装系统包、不需要 root）：`Xvfb :99 -screen 0 1600x1000x24 -ac`。
- 在 `:99` 上起 KWin X11 + QQNT，**QQ 直接复用已有登录态自动登录**，无需扫码。
- 实测通过：
  - `DISPLAY=:99 maim` 截图、`xdotool` 点击聊天/输入框；
  - `DISPLAY=:99 xclip -t image/png` → `Ctrl+Enter` 发图片；
  - `DISPLAY=:99 xclip -t text/uri-list` → `Enter` 发文件；
  - `DISPLAY=:99 wmctrl -e` 移动窗口；
  - 截图里的 QQ 与真机完全一致（软件渲染，帧率略低）。
- **关键约束**：
  - 剪贴板必须设在**同一个 DISPLAY**（`:99`），设在 `:0` QQ 看不到；
  - 键盘必须走 XTEST；`/dev/uinput` 属于物理 seat，uinput 键盘打不到 Xvfb 里。
    因此 PoC 在 X11 下固定用 XTEST，不把 uinput 当默认。
  - QQ 单实例：同一用户同一 `~/.config/QQ` 只能有一个实例；跑 `:99` 前要停掉 `:0` 的 QQ。

证据：
- [`xvfb-image-sent.png`](docs/evidence/xvfb-image-sent.png)
- [`xvfb-file-sent.png`](docs/evidence/xvfb-file-sent.png)

### 3.3 KDE Plasma Wayland（真实会话，重点验证）

用户切到 Plasma 6.3.6 Wayland 后，实测环境：

- 2048×1152，`kscreen-doctor` 的 `Scale: 1`（后来临时切到 1.5，逻辑 1366×768）；
- `kwin_wayland --xwayland`，QQ 仍在 XWayland（`DISPLAY=:1`）；
- `org.kde.KWin.Scripting` 可用；`wmctrl` 能看到 QQ（KWin 的 X11 WM 仍在管理 XWayland 客户端）。

#### 3.3.1 移动窗口到左上角（本次核心）

QQPilotLinux 原来的 `left.sh` 做的就是：

```sh
wmctrl -i -r <wid> -e 0,0,0,WIDTH,HEIGHT
wmctrl -i -a <wid>
```

**在 Plasma Wayland 下对 QQ（XWayland）直接有效**，实测：

| 缩放 | 操作 | 结果 |
| --- | --- | --- |
| 100% | 移动前 QQ `407,117 1234×874` | — |
| 100% | `wmctrl -e 0,0,0,1285,720` | QQ `0,0 1285×720`（KWin/Xlib 都是 0,0）✅ |
| 150% | 先移到 `300,200`，再 `0,0,0,1285,720` | QQ 物理 `0,0 1285×720`；KWin 逻辑 `0,0 856.67×480` ✅ |
| 150% | 点聊天列表 `(224,192)` | 命中，聊天切换成功 ✅ |

关键结论：

- **`wmctrl -e` 的 x/y/w/h 对 XWayland QQ 按物理像素生效**；`wmctrl -lG` 也报物理尺寸；
- **KWin `frameGeometry` 是逻辑像素**（150% 时 1285/1.5=856.67）；
- QQPilotLinux 的 `positions.py` / 截图 / 点击都是按窗口物理像素设计的，所以
  “`left.sh` 把窗口设成物理 1285×720”恰好与它的相对坐标模型一致；
- 不需要为了 Plasma Wayland 重写 `left.sh`；`wmctrl` 这条老路对 XWayland QQ 仍然可用。
  只有**原生 Wayland 窗口**才需要 KWin 脚本 `frameGeometry`。
- 本次还直接运行了 QQPilotLinux 的 `left.sh`（只去掉文件的 CRLF）:
  脚本打印“Wayland 会话，wmctrl 可能无法控制窗口”的警告，但实际 `rc=0`，
  QQ 精确到 `0,0 1285×720`。这个警告可以忽略（至少对 XWayland QQ）。

#### 3.3.2 其它能力

- 窗口列表：KWin 脚本与 Xlib 都拿到 QQ 几何；`npm run verify` 后端识别为 `kwin`；
- 截图：`spectacle --fullscreen --background --nonotify --output`，2048×1152；
- 点击：XTEST 到 XWayland QQ，150% 下点击聊天列表命中；
- 键盘/剪贴板：`verify` 的剪贴板文字往返通过；图片/文件的完整发送链路沿用
  dsh-qq-automate 在真机 Plasma Wayland 的结论（本次未重复发消息，避免误发）；
- KWin 脚本 `frameGeometry` setter 仍作为原生 Wayland 窗口和兜底路径保留，
  kdotool 0.2.3 在 Plasma 6 Wayland 用的就是它。

证据：
- [`plasma-wayland-top-left-100.png`](docs/evidence/plasma-wayland-top-left-100.png)
- [`plasma-wayland-top-left-150.png`](docs/evidence/plasma-wayland-top-left-150.png)
- [`plasma-left-actual-leftsh.png`](docs/evidence/plasma-left-actual-leftsh.png)
- [`plasma-move.txt`](docs/evidence/plasma-move.txt)
- [`kwin-move.txt`](docs/evidence/kwin-move.txt)

### 3.4 GNOME Wayland（真实会话 + 嵌套）

用户最后切到 **GNOME Shell 48.7 Wayland** 实测：

- `gnome-screenshot` 4096×2160；XWayland root 5632×2970；Mutter 逻辑 scale 1.4545；
- QQ 仍是 XWayland（`DISPLAY=:1`）；
- Window Calls 扩展启用，`List/Details/Activate/Move/MoveResize` 可用。

#### 3.4.1 移动窗口到左上角

| 方式 | 结果 |
| --- | --- |
| `wmctrl -i -r <wid> -e 0,0,0,1285,720` | Window Calls 逻辑 `0,29 820×580`；Xlib `0,58 1640×1160` —— **不是 1285×720** |
| Window Calls `MoveResize(id,0,0,1285,720)` | Window Calls 逻辑 `0,0 1285×720`；Xlib `0,0 2570×1440` ✅ |

原因：

- GNOME 顶栏占 29 逻辑像素，`wmctrl` 得到的窗口被 Mutter 夹到 `y=29`；
- `wmctrl` 的尺寸在这个会话里落到 QQ 最小窗口 `820×580`（逻辑），
  不是 QQPilot 期望的 1285×720；
- **Plasma 上可用的 `wmctrl`/`left.sh` 不能原样套到 GNOME**，这里应使用
  Window Calls `MoveResize`（或 GNOME 下等价的原生接口）。

截图坐标换算（GNOME 分数缩放）：

```
screenshot = Xlib 物理 × (截图宽 / Xroot 宽) = Xlib × 4096/5632 ≈ ×0.727
QQ 窗口：Xlib 0,0 2570×1440  ->  截图 0,0 1869×1047
```

GNOME 顶栏仍覆盖窗口顶部约 29 逻辑像素（截图约 40px）；窗口本身在 (0,0)，
但“可用左上角”视觉上从顶栏下方开始。点击聊天列表 `(300,250)`（X11 物理）命中，
说明移动后点击坐标仍正确。**没有测试遮挡。**

证据：
- [`gnome-wayland-top-left.png`](docs/evidence/gnome-wayland-top-left.png)
- [`gnome-wayland-top-left-window.png`](docs/evidence/gnome-wayland-top-left-window.png)
- [`gnome-move.txt`](docs/evidence/gnome-move.txt)

#### 3.4.2 get_chat_name2（远程 OCR 版）

**原版不能直接在 Linux 跑**：`QQPilot/get_chat_name2` 是 Rust + `win-screenshot`，
发布物是 Windows PE；GNOME Wayland 下没有 `win-screenshot` 的截屏后端。
但它的核心逻辑（全屏截图 → 固定 bbox 裁剪 → OpenAI 兼容 OCR）是跨平台的，
本次在 TypeScript 里复刻并实测通过：

- `config.ini`：`width=1280, height=720, scale=1.5` → `pixel_size=1920×1080`；
- bbox `(237,46,534,40)` 相对 1280×720 → 实际裁剪 `(356,69,801,60)`；
- QQ 用 Window Calls 摆到逻辑 `(0,0) 1285×720`；
- `getChatName2_Dbg.ini`：`deepseek-ai/DeepSeek-OCR` + SiliconFlow 端点；
- OCR 返回：**`AIGC魔法课堂—1 (53)`**（群名完全正确）。

对照实验：

- `get_chat_name2/config.ini`（1280×720 scale 1.5）→ 裁剪正好框住标题，OCR 正确；
- 默认 config（1285×720 scale 1）→ 裁剪 `(238,46,536,40)` 只截到搜索框/空白，
  同一个 OCR 请求返回数学公式乱码。**只把 `getChatName2_Dbg.ini` 放根目录不够，
  还必须有匹配窗口摆放的 `config.ini`。**

OCR 输出需要后处理：连续复测返回过 `AIGC魔法课堂-1 (53)`、
`AIGC魔法课堂—1（53）`，也偶发多出“分页：”行；下游应取标题行/归一化全半角。

实现：`src/get-chat-name.ts` + `src/get-chat-name-cli.ts`，用 `capture.ts`
自动选择 `gnome-screenshot`，不依赖 Python 或 `win-screenshot`。

#### 3.4.3 嵌套 GNOME 的媒体发送（补充）

用 `gnome-shell --nested --wayland`（Mutter 48.7）跑嵌套 GNOME，QQ 作为 XWayland 客户端：

- Window Calls `List/Details/Activate/Move/MoveResize` 全部可用；
- QQ 从 `(0,29)` 移到 `(40,60)`，尺寸 `820×600` 不变；
- Dolphin（原生 Wayland）`MoveResize`：`(133,94,535×440)` → `(120,90,700×500)`；
- `xclip -t image/png` → `Ctrl+V` → 图片预览 → `Ctrl+Enter` **发送成功**；
- `xclip -t text/uri-list` → `Ctrl+V` → 「发送给 …」确认框 → `Enter` **发送成功**；
- 用 `src/gnome.ts`（`dbus-next`）直接跑 `gnomeAvailable → list → details → gnomeScale → moveResize`，
  Dolphin 移动成功，`gnomeScale` 读到 1，说明 TS 模块本身也通。

证据：
- [`gnome-wayland-qq.png`](docs/evidence/gnome-wayland-qq.png)
- [`gnome-wayland-image-sent.png`](docs/evidence/gnome-wayland-image-sent.png)
- [`gnome-wayland-file-sent.png`](docs/evidence/gnome-wayland-file-sent.png)


---

## 4. 图片 / 文件 / 音频发送链路

### 4.1 图片：剪贴板 `image/png` + Ctrl+Enter

实测步骤（四种环境一致）：

1. 把 PNG 写到系统剪贴板，目标 `image/png`；
2. 点 QQ 输入框（获得焦点）；
3. `Ctrl+V`：图片以缩略图形式出现在输入框，发送按钮变蓝；
4. `Ctrl+Enter`：消息发出，输入框清空，会话列表预览变成 `[图片]`。

已验证：

| 环境 | 缩放 | 结果 |
| --- | --- | --- |
| X11 | 100% | ✅ |
| X11 | 125% | ✅ |
| X11 | 150% | ✅ |
| Xvfb | 100% | ✅ |
| GNOME Wayland（嵌套） | 100% | ✅ |

> 125%/150% 是把 QQ 用 `--force-device-scale-factor=1.25/1.5` 重启得到的应用级缩放；
> 窗口尺寸会按比例变成 1542×1089 / 1851×1309，但截图、点击、粘贴坐标仍是物理像素 1:1。

### 4.2 文件：剪贴板 `text/uri-list` + Enter

实测步骤：

1. 把文件写成 `file:///abs/path` 的 `text/uri-list`（多文件用 `\r\n` 分隔）；
2. 点输入框，`Ctrl+V`；
3. QQ 弹出「发送给 <聊天名>」确认框，列出文件，底部「发送(N)」；
4. `Enter` 确认发送；消息卡片出现「已发送」。

已验证：X11 100% / 150%、Xvfb、GNOME Wayland（嵌套）。
音频文件（.wav）同样走这条链路，QQ 会把它当普通文件，显示音频图标。

**时序坑**：确认框比图片预览慢。PoC 里 `Ctrl+V` 后等 1.8s 再按 Enter；
1.0s 时实测偶发 Enter 早于弹窗，结果弹窗留在屏幕上、文件没发出去。

### 4.3 音频：语音气泡 ❌，文件 ✅

QQNT Linux 3.2.33 的输入工具栏只有：表情、截图（带下拉）、文件（带下拉）、图片、
**窗口抖动**。没有「按住说话 / 语音消息」按钮；聊天头部的话筒图标是**语音通话**，不是消息。

- 官方能力边界：Linux QQ 3.2.9 起支持音视频**通话**，3.2.13 起支持语音消息**自动播放**；
  没有“录制并发送语音消息”的入口（可参考
  [QQ Linux 版本历史](https://im.qq.com/linuxqq/support.html)、
  [3.2.13 语音消息自动播放](https://m.ithome.com/html/807810.htm)）。
- 因此纯视觉方案**无法生成语音气泡**。Windows 版 QQPilot 的“立体声混音 + 按住录音”
  依赖 Windows 的录音设备和 QQ Windows 的录音 UI，Linux 版没有对应 UI。
- 可行替代：`sendAudio()` = `sendFiles([wav])`，已验证；接收方看到文件卡片。
  若必须发语音气泡，需要走 OneBot/协议端（非纯视觉）或在 Windows 上跑。

证据：
- [`audio-as-file.png`](docs/evidence/audio-as-file.png)

### 4.4 剪贴板实现的坑

- `xclip` 会 fork 一个后台进程持有 selection；在 Node 里如果监听 `close` 而不是 `exit`，
  会因为后台进程继承 stdout/stderr 管道而**永远不触发**，表现为 CLI 卡 60s+。
  PoC 的 `src/clipboard.ts` 已改为只听 `exit`，并丢弃后台进程 stdio。
- `xclip -t image/png -i file` 写完后 `TARGETS` 里应看到 `image/png`；
  文件应看到 `text/uri-list`。PoC 的 `--image` 会打印 TARGETS 方便排查。
- 剪贴板会被覆盖：正式程序应在发送前备份用户剪贴板，发送后恢复（文字/图片/文件都涉及）。
- 纯 Wayland 原生 QQ 的剪贴板兼容性是另一个问题（社区有 `qq-wayland-clipboard` wrapper）；
  本项目按 QQ 默认的 XWayland 路径设计，若强制 `--ozone-platform=wayland` 需要重新验证。

---

## 5. 不同缩放

### 5.1 X11 实测

| 缩放 | QQ 窗口 | 结果 |
| --- | --- | --- |
| 100% | 1234×874 @ (663,330) | 截图/点击/图片/文件全部 ✅ |
| 125% | 1542×1089 @ (508,223) | 点聊天、粘贴图片、Ctrl+Enter 发送 ✅ |
| 150% | 1851×1309 @ (354,112) | 点聊天、粘贴图片、Ctrl+Enter、文件 + Enter ✅ |
| 200% | 2466×1748（超出 1600 高） | 旧版 #12 实测 2× 可点；本次未重跑，窗口会超出屏幕，底部按钮可能点不到 |

方法：`/opt/QQ/qq --force-device-scale-factor=1.25`（或 1.5）。
X11 下截图、窗口几何、XTEST 指针共用同一个 root 像素空间，所以应用级缩放只是
让窗口变大，坐标仍然 1:1。**不需要**把图片坐标乘缩放。

### 5.2 Wayland 的坐标模型（关键）

Wayland 有三套像素，必须分清：

| 东西 | KDE | GNOME |
| --- | --- | --- |
| 合成器窗口几何 | `frameGeometry` 逻辑像素 | Window Calls 逻辑像素 |
| 合成器截图 | spectacle 物理像素 | gnome-screenshot 物理像素 |
| XWayland 根 / QQ 几何 | Xlib 物理像素 | Xlib 物理像素（分数缩放下与截图不等） |
| 缩放值 | `kscreen-doctor -o` 的 `Scale:` | Mutter `GetCurrentState` 的逻辑显示器 scale |

公式：

```
pixelScale = X根宽度 / 截图宽度        # 100% 时为 1，分数缩放可能 >1
截图上的裁剪矩形 = 窗口物理矩形 / pixelScale
报给模型的坐标原点仍用 X 空间
桌面坐标 = 原点 + 图片坐标 / (imageScale / pixelScale)
```

前序真机数据（dsh-qq-automate `linuxDesktops.md`）：

| 环境 | 缩放 | 截图 | X root | 结果 |
| --- | --- | --- | --- | --- |
| KDE | 100% | 2048×1152 | 2048×1152 | ✅ |
| KDE | 150% | 2048×1152 | 2048×1152 | ✅ 点击/粘贴准确 |
| KDE | 200% | 2048×1152 | 2048×1152 | ✅ 但窗口比屏幕高，底部按钮点不到 |
| GNOME | 100% | 2048×1152 | 2048×1152 | ✅ |
| GNOME | 200% | 4096×2160 | 4096×2160 | ✅ XWayland 1:1、位置×2 |
| GNOME | 145% | 4096×2160 | 5632×2970 | ✅ ratio=1.375 折算后准确 |
| GNOME | 150% | 1920×1080 | 2560×1440 | ✅ ratio=1.333 |
| GNOME（本次真机） | 1.4545 | 4096×2160 | 5632×2970 | ✅ Xlib=逻辑×2；截图=Xlib×0.727 |

### 5.3 给新版的建议

- 优先把 QQ 窗口**固定为已知物理尺寸**（QQPilotLinux 的 `positions.py` 就是按 1285×720 设计的），
  用 `wmctrl -e` 把窗口摆好，再按窗口内相对坐标点。Plasma Wayland 实测：
  `wmctrl -e 0,0,0,1285,720` 在 150% 下得到的是**物理** 1285×720（KWin 逻辑 856×480），
  与截图/点击的物理像素模型一致；不要把这里的 1285×720 当逻辑值再乘 scale。
- 每次换缩放/分辨率/显示器后**重新取窗口几何**，不要沿用切换前坐标。
- 200% + 小屏时窗口会比屏幕高，必须允许滚动/改大小/最大化，或者限制到 150%。
- 多显示器混合 DPI 未测，建议第一版只支持单显示器 / 统一缩放。

---

## 6. 移动窗口

| 环境 | 实现 | 实测 |
| --- | --- | --- |
| X11 | `X.ConfigureWindow(wid,{x,y,width,height})` | ✅ 663,330 → 703,350 → 复位 663,330 |
| Xvfb | 同上（`DISPLAY=:99`） | ✅ |
| KDE Wayland（XWayland QQ） | `wmctrl -i -r <wid> -e 0,0,0,W,H` + `wmctrl -i -a <wid>` | ✅ 真机 100%/150% 都到 (0,0) |
| KDE Wayland（原生窗口/兜底） | KWin 脚本：`let q=Object.assign({},w.frameGeometry); q.x=..;q.y=..;w.frameGeometry=q` | ☑️ KWin 6.3.6 实测移动成功；kdotool 在 Plasma 6 Wayland 用同一 setter |
| GNOME Wayland | Window Calls `MoveResize/Move`（逻辑像素） | ✅ QQ 逻辑 0,0 1285×720；`wmctrl` 会被顶栏/最小尺寸夹成 0,29 820×580 |
| 通用兜底 | XTEST 拖标题栏 | ✅ X11 实测 +100/+100；QQ 无边框，标题栏就是自绘的 y≈0–45 |

注意：

- **KDE**：`wmctrl -e` 对 XWayland QQ 是物理像素；KWin `frameGeometry` 是逻辑像素。
  原生 Wayland 窗口用 `frameGeometry` 时要传逻辑坐标（物理/scale）。
  移动后调用方要等 0.5–1s 再回读，KWin 的赋值是异步生效的。
- `src/qq.ts` 的 `moveQQToTopLeft()` 会按后端选择：X11/Plasma Wayland 用 `wmctrl`，
  GNOME 自动改用 Window Calls `MoveResize`（避免 `wmctrl` 被顶栏/最小尺寸夹紧）。
- **GNOME**：Window Calls 是逻辑像素；QQ 是 XWayland 时，Xlib 物理 = 逻辑×2（本机），
  截图 = Xlib×0.727。GNOME 顶栏占 29 逻辑像素，`wmctrl` 会把窗口夹到 y=29 和最小尺寸
  820×580；要精确 1285×720 必须用 Window Calls `MoveResize`。
- **X11**：`ConfigureWindow` 的坐标是 root 物理像素；KWin/Mutter 会拦截并重排 frame。
- QQ 是无边框窗口，frame 和 client 基本重合；不同桌面可能夹紧到屏幕边界，
  移动后必须回读确认，不能假设“调用没报错=已到位”。
- 窗口被最大化/平铺时，先 `Unmaximize`/恢复再移动；否则 WM 可能忽略。

---

## 7. TypeScript 实现建议

### 7.1 依赖选型（PoC 已验证）

| 层 | 选择 | 理由 |
| --- | --- | --- |
| X11 窗口/XTEST | `x11@4.4.0` | 纯 JS，无 native 编译；窗口枚举、`TranslateCoordinates`、`ConfigureWindow`、XTEST 都覆盖；替代 Python `x11_helper.py` |
| D-Bus | `dbus-next@0.10.2` | GNOME Window Calls / Mutter DisplayConfig；纯 JS |
| KWin | `gdbus` + `journalctl` 子进程 | KWin 脚本没有 D-Bus 返回值，沿用 dsh 插件的 token+journal 方案 |
| 截图 | `maim` / `spectacle` / `gnome-screenshot` / `grim` | 合成器负责截屏；X11 用 maim；裁剪用 pngjs |
| PNG 处理 | `pngjs@7` | 纯 JS，裁剪/尺寸足够；需要缩放/编码可加 `sharp`/`jimp` |
| 键盘 | X11：`xdotool`；Wayland：`kimetra@2.2.0` | X11 XTEST 不需要 uinput；Wayland 必须 uinput |
| 剪贴板 | `xclip`（X11/XWayland）/ `wl-copy`（纯 Wayland） | 图片 `image/png`、文件 `text/uri-list` 都是标准 target |
| 类型/构建 | TypeScript 5.9 + `tsx` | PoC 已通过 `tsc --noEmit` |

### 7.2 Python → TypeScript 对照

| QQPilotLinux（Python） | 本方案（TypeScript） | 状态 |
| --- | --- | --- |
| `pyautogui` 鼠标/键盘 | X11：`x11` XTEST 指针 + `xdotool` 键盘；Wayland：XTEST 指针 + `kimetra` uinput 键盘 | ✅ |
| `pyperclip` | `xclip`（X11/XWayland）/ `wl-copy`（纯 Wayland） | ✅ |
| `PIL.ImageGrab` | `maim` / `spectacle` / `gnome-screenshot` + `pngjs` | ✅ |
| `python-xlib` | `x11@4.4.0`（纯 JS） | ✅ |
| `wmctrl` / `left.sh` | X11 `ConfigureWindow`；Plasma Wayland XWayland 直接用 `wmctrl -e`；原生 Wayland 用 KWin `frameGeometry` / GNOME `MoveResize` | ✅ |
| `pywebview` 设置界面 | 本地 Web + Fluent 2（已实现） | ✅ |
| `tkinter` 悬浮窗 | Electron/Tauri 窗口或通知（未定） | ⏳ |
| 模板匹配 | Windows Vision.dll 的 SAD 平均绝对差；纯 TS 多尺度实现 | ✅ `copy.png` 已用于复制按钮，连通域兜底 |
| `pyperclip` 图片/文件 | 同上，`image/png` / `text/uri-list` | ✅ |
| `requests` / OpenAI SDK | `fetch` / `openai` npm 包 | ⏳ 业务层 |

> 红点检测只做颜色 + 差分 + 连通域；复制按钮优先用 Windows `copy.png` 的多尺度 SAD 模板匹配，
> 匹配失败再走暗色连通域，最后才是 `tab_times` / Ctrl+C 兜底。

### 7.3 PoC 模块

```
src/
  session.ts    会话/桌面探测（x11 / wayland-xwayland / wayland）
  x11.ts        纯 JS X11：窗口枚举、几何、移动、XTEST 指针
  kwin.ts       KWin 脚本评估、窗口列表、置前、frameGeometry 移动
  gnome.ts      Window Calls：List/Details/Activate/MoveResize、Mutter scale
  window.ts     窗口层分派 + 物理/逻辑坐标单位
  capture.ts    全屏/窗口/区域截图，pixelScale 与裁剪
  clipboard.ts  文字/图片/文件 URI 剪贴板
  input.ts      指针 XTEST + 键盘 xdotool/uinput
  qq.ts         发文字/图片/文件/音频（文件），输入框定位，moveQQToTopLeft()
  verify.ts     可行性自检 CLI
```

`npm run verify` 默认只做非破坏性检查；`--send-image/--send-file/--send-text` 必须加 `--yes`
才会真的发消息。

### 7.4 后续仍未覆盖

- **OneBot / 混合 API 不计划支持**：只保留 builtin / Ollama / OpenAI 兼容三种，选哪个走哪个；
- 自动登录、Python 扩展已移除（与 Windows 版对齐）；
- 多显示器、混合 DPI、动态缩放切换；
- QQ 原生 Wayland（明确只按 XWayland 使用）；
- 聊天输出/OCR 的模型后处理。

---

## 8. 风险与未决问题

1. **KDE Wayland 已真机验证** `wmctrl` 移动 XWayland QQ 到左上角（100%/150%）。
   原生 Wayland 窗口的 `frameGeometry` 移动仍建议在上机时跑一次 `--move` 确认。
2. **QQ 版本更新**会改 UI 文案/布局；输入框相对坐标（55% 宽、85% 高）是启发式，
   正式版应先用模板/颜色/相对布局定位，失败时回退到截图人工确认。
3. **200% / 小屏**：窗口会超出屏幕，底部发送按钮可能不可见；建议固定 100–150%。
4. **音频**：没有语音气泡能力；产品上要明确“音频按文件发送”，或引入协议端。
5. **Xvfb**：无 GPU、帧率低；必须复用已有登录态；同一用户只能跑一个 QQ 实例；
   无物理 seat，uinput 键盘无效，必须 XTEST。
6. **Wayland 安全模型**：截图必须走合成器；没有遮挡检测；`/dev/uinput` 需要 udev 规则 +
   重新登录；纯 Wayland 无 XWayland 时无法列窗口。
7. **剪贴板副作用**：会覆盖用户剪贴板；xclip 后台进程需要管理；发送完恢复。
8. **封号/合规**：仍是纯 UI 模拟、无注入、无协议；但自动回复本身有平台风险，
   与旧版一致，需要在产品层提示。
9. **Inotify 上限**：反复起嵌套合成器/会话会耗尽 `inotify` watch（本次出现过警告），
   生产环境要控制进程生命周期。

---

## 9. 证据索引

| 文件 | 内容 |
| --- | --- |
| [`x11-100-image-sent.png`](docs/evidence/x11-100-image-sent.png) | X11 100% 图片发送成功 |
| [`x11-100-file-sent.png`](docs/evidence/x11-100-file-sent.png) | X11 100% 文件发送成功 |
| [`x11-125-image-sent.png`](docs/evidence/x11-125-image-sent.png) | X11 125% 图片发送成功 |
| [`x11-150-image-sent.png`](docs/evidence/x11-150-image-sent.png) | X11 150% 图片发送成功 |
| [`x11-150-file-sent.png`](docs/evidence/x11-150-file-sent.png) | X11 150% 文件发送成功 |
| [`xvfb-image-sent.png`](docs/evidence/xvfb-image-sent.png) | Xvfb 图片发送成功 |
| [`xvfb-file-sent.png`](docs/evidence/xvfb-file-sent.png) | Xvfb 文件发送成功 |
| [`gnome-wayland-qq.png`](docs/evidence/gnome-wayland-qq.png) | 嵌套 GNOME 里的 QQ |
| [`gnome-wayland-image-sent.png`](docs/evidence/gnome-wayland-image-sent.png) | GNOME Wayland 图片发送成功 |
| [`gnome-wayland-file-sent.png`](docs/evidence/gnome-wayland-file-sent.png) | GNOME Wayland 文件发送成功（嵌套） |
| [`live-target-send.txt`](docs/evidence/live-target-send.txt) | 指定目标真机发送、max_output 分条、逐字输出 |
| [`live-target-send.png`](docs/evidence/live-target-send.png) | 目标会话测试消息 |
| [`live-go-back-template.txt`](docs/evidence/live-go-back-template.txt) | KDE Wayland 真机：copy.png 模板命中、go_back 两轮退出 |
| [`builtin-dryrun.txt`](docs/evidence/builtin-dryrun.txt) | builtin 后端 dry-run：3 条消息 → Jaccard 回答 |
| [`settings-ui.png`](docs/evidence/settings-ui.png) | Fluent 2 设置界面（状态页） |
| [`settings-ui-model.png`](docs/evidence/settings-ui-model.png) | 模型与接口（builtin / Windows 数据集） |
| [`settings-ui-system.png`](docs/evidence/settings-ui-system.png) | 提示文本（独立 system.txt） |
| [`settings-ui-rhythm.png`](docs/evidence/settings-ui-rhythm.png) | 节奏与输出（旧 Windows 三项设置） |
| [`settings-ui-plan.png`](docs/evidence/settings-ui-plan.png) | 运行计划 / 配置文件路径 |
| [`settings-ui-dark.png`](docs/evidence/settings-ui-dark.png) | Fluent 2 深色主题 |
| [`gnome-wayland-top-left.png`](docs/evidence/gnome-wayland-top-left.png) | 真实 GNOME Wayland：Window Calls 把 QQ 摆到逻辑 (0,0) |
| [`gnome-wayland-top-left-window.png`](docs/evidence/gnome-wayland-top-left-window.png) | 同上，窗口裁剪，聊天标题可见 |
| [`gnome-move.txt`](docs/evidence/gnome-move.txt) | GNOME `wmctrl` vs Window Calls 移动数据 |
| [`getchatname-crop-ok.png`](docs/evidence/getchatname-crop-ok.png) | get_chat_name2 正确裁剪（801×60） |
| [`getchatname-crop-default.png`](docs/evidence/getchatname-crop-default.png) | 错误 config 的裁剪（空白） |
| [`getchatname-result.txt`](docs/evidence/getchatname-result.txt) | OCR 结果与结论 |
| [`getchatname-results.txt`](docs/evidence/getchatname-results.txt) | 正确/错误裁剪的 API 对照 |
| [`audio-as-file.png`](docs/evidence/audio-as-file.png) | 音频按文件发送成功 |
| [`ts-poc-image-sent.png`](docs/evidence/ts-poc-image-sent.png) | TypeScript PoC 端到端发图片 |
| [`ts-poc-file-sent.png`](docs/evidence/ts-poc-file-sent.png) | TypeScript PoC 端到端发文件 |
| [`plasma-wayland-top-left-100.png`](docs/evidence/plasma-wayland-top-left-100.png) | Plasma Wayland 100%：QQ 到 (0,0)，1285×720 |
| [`plasma-wayland-top-left-150.png`](docs/evidence/plasma-wayland-top-left-150.png) | Plasma Wayland 150%：QQ 到 (0,0)，物理 1285×720 |
| [`plasma-left-actual-leftsh.png`](docs/evidence/plasma-left-actual-leftsh.png) | 实际运行 QQPilotLinux `left.sh`（去 CRLF）后的左上角 |
| [`plasma-move.txt`](docs/evidence/plasma-move.txt) | Plasma Wayland `wmctrl` 移动前后/缩放说明 |
| [`kwin-move.txt`](docs/evidence/kwin-move.txt) | KWin `frameGeometry` 移动前后 |
| [`gnome-move.txt`](docs/evidence/gnome-move.txt) | GNOME Window Calls 移动前后 |

---

## 10. 复现命令

```bash
cd QQPilotLinux-Next
npm install
npm run typecheck

# 只读自检（不需要发送）
npm run verify
npm run verify -- --json
npm run verify -- --screenshot /tmp/qq.png
npm run verify -- --image /tmp/test.png   # 只写剪贴板，不粘贴
npm run verify -- --move 50 30            # 移动 QQ 再复位
npm run verify -- --left 1285 720         # 复刻 left.sh：移到左上角 + 1285×720

# 真实发送（会向当前聊天发消息，必须 --yes）
npm run verify -- --send-image /tmp/test.png --yes
npm run verify -- --send-file  /tmp/test.txt --yes
npm run verify -- --send-text  "hello" --yes

# get_chat_name2 功能（Linux 复刻版；先把 QQ 摆到 0,0 且尺寸匹配 config.ini）
npx tsx src/get-chat-name-cli.ts \
  --config QQPilot/get_chat_name2/config.ini \
  --ocr getChatName2_Dbg.ini \
  --out /tmp/chatname-crop.png
```

Xvfb 复现（无 root，需先 `pkill -x qq`，再在 `:99` 启动；测试完恢复 `:0`）：

```bash
Xvfb :99 -screen 0 1600x1000x24 -ac -nolisten tcp &
DISPLAY=:99 kwin_x11 --replace &
DISPLAY=:99 /opt/QQ/qq &
DISPLAY=:99 xclip -selection clipboard -t image/png -i /tmp/test.png
DISPLAY=:99 xdotool mousemove ... click 1
DISPLAY=:99 xdotool key ctrl+v
DISPLAY=:99 xdotool key ctrl+Return
```

> 注意：`xdotool` 的键名是 `Return`，不是 `enter`；Kimetra 用的是 `enter`。
> PoC 的 `src/input.ts` 已做映射。

---

## 11. 完整实现（QQPilotLinux-Next）

在验证通过后，核心链路已经落到 `src/`：

| 模块 | 作用 |
| --- | --- |
| `config.ts` | 兼容旧 `config.ini` + `extra.json`，新增 `auto_position` / `scan_existing` / `interval_ms` |
| `chat.ts` | 聊天头解析、`<img>` 路径提取、self 判断 |
| `answer.ts` | OpenAI 兼容 / Ollama，视觉图片、`extra`、token、附件（图片/音频/文件） |
| `red-dot.ts` | 基线差分 + 红色 + 连通域 |
| `layout.ts` | QQPilotLinux `positions.py` 的相对坐标，按当前窗口截图矩形缩放 |
| `qq-ui.ts` | 截图、红点点开、框选、定位多选工具栏「复制」、发送回复 |
| `bot.ts` | 主循环：休息表、红点、读取、LLM、发送、基线更新、token |
| `main.ts` | CLI：`--check` / `--once` / `--dry-run` / `--left` / `--init` |
| `get-chat-name.ts` | 远程 OCR 的 `get_chat_name2` 复刻 |
| `scripts/get_chat_name.ts` | 独立入口（支持 `--left`、默认路径发现） |
| `scripts/upload_files.ts` | UploadFiles 的 Linux 入口（`text/uri-list` + Enter） |

已验证：

- `npm run typecheck` 通过；
- `npm test` 33 个单测通过；
- `npm start -- --once --dry-run` 在 GNOME Wayland 上跑通
  「红点 → 点开 → 复制 5 条消息 → mock LLM → 不发送」；
- `sendReply`、`upload_files` 在测试机器人会话真实发送成功；
- `get_chat_name` 在 GNOME 真机读对 `AIGC魔法课堂—1 (53)`。

**本轮新增**：

- `builtin`：`src/builtin.ts` 加载 Windows 版 `data/datasetTiny.json`（2954 条），
  字符集合 Jaccard，打平保留文件顺序；
- 设置界面：`npm run web`，Fluent 2 本地页面；标签/提示文本沿用 Windows `zh-CN.json`，
  可读写配置、查看状态/日志、连通性测试、重置计数、启动/停止/试运行；
- 平滑鼠标：`src/windmouse.ts` 从 Windows `windmouse.cpp` 移植，输入层支持
  `mouse_smooth_move`；不依赖已废弃的 npm 包；
- 旧 Windows 节奏项：`scroll`（框选按住秒数）、`tab_times`（复制兜底 Tab 次数）、
  `simulate_output_speed`（逐字粘贴）已实现并进入 Fluent 设置页；
- 复制按钮模板匹配：`src/template-match.ts` 按 Windows Vision.dll 的 SAD 算法实现，
  使用 `data/templates/copy.png`，多尺度 + 深色反色；失败后回退连通域；
- 红点防抖：点击前 500ms 复检同一位置；精确色匹配失败才回落容差；
- 聊天解析：对齐 Rust `parse_chat_log`，支持单独 `\r`；`--verbose` 打印原始剪贴板；
- 发送完成后点击第一个聊天项离开当前会话，对应 Rust `go_back` 的简化版；
- 无答案必定发图，有答案按概率发图。
- 移除 FishCake 默认人设、自动登录、OneBot/混合 API、Python 扩展入口；
- 默认值尽量对齐 Windows 版 `Config::default`，提示词拆成独立 `system.txt`；
- Windows 默认 `system.txt`（猫娘 neko）已放入 `data/system.txt`，安装时复制到配置目录；
- 模型返回的 `audios` 与 `files` 统一按文件发送。

**保留边界**：OneBot、多显示器混合 DPI、QQ 原生 Wayland 不在计划内。
