<div align="center">
<img alt="示例截图" src="src/web/public/FishCake.png" width="120" >
 <h1> QQPilotLinux-Next</h1>
</div>

使用纯视觉 + 窗口自动化实现 QQ 消息自动回复，零 API 依赖、零注入、低封号风险。

QQPilotLinux 的 TypeScript 重写：纯视觉 + 窗口自动化，不注入 QQ、不调用协议。
底层用纯 JS `x11`、合成器截图、XTEST/uinput、xclip；已分别在 **X11 / Xvfb /
KDE Plasma Wayland / GNOME Wayland** 上验证。也只计划支持这些桌面或协议。



完整验证数据、踩坑和坐标模型见 **[FEASIBILITY.md](FEASIBILITY.md)**。



## 快速开始

```bash
git clone https://github.com/QQPilotOrganization/QQPilotLinux-Next
cd QQPilotLinux-Next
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
图片与消息、节奏与输出、无障碍、提示文本、运行计划；支持连通性测试、重置计数器、启动/停止/试运行。
只监听 `127.0.0.1`。

点击随机偏移沿用 Windows 版语义：`random_offset` 开关、`random_offset_max`（普通点击，
上下左右各最多偏移的像素）、`red_dot_offset`（红点只向左上偏移的像素）；模板匹配得到的
小目标（如复制按钮）不偏移。

`deserialized_structured_output_caused_by_illusions` 默认开启：LLM 回复如果以
`[time]` / `[username]` / `[content]` 这些结构化标记开头，只发送 `[content]` 段；
关闭后原样发送。

“模型与接口”的服务器可选 WebSocket，配合“无障碍”页的配置进入 WebSocket 服务器模式。
详见 [WebSocket API](docs/WEBSOCKET_API.md)。

自定义接口如果使用 Ollama 的 `/api/chat` 协议，勾选“强制使用OllamaAPI”
（配置 `forceollamaapi = True`）；程序会在填写的接口地址后追加 `/api/chat`，并读取
Ollama 响应里的 `message.content`。

常用参数：

```bash
npm start -- --config ../QQPilotLinux/config.ini
npm start -- --config ../QQPilotLinux/config.ini --scan-existing
npm start -- --config ../QQPilotLinux/config.ini --no-position
npm start -- --left 1285 720          # 只把 QQ 摆到左上角后退出
```

## 无障碍树（AT-SPI）与 WebSocket 模式

Windows 版用 UI Automation 读取 QQ 界面（无障碍树），Linux 上没有该接口；Next 改用
**AT-SPI**（Linux 辅助技术总线）实现对应能力，QQ Linux（Chromium/Qt 内核）打开无障碍时
会暴露与 Windows QQNT 相同的 DOM 类名（`recent-contact-item`、`ml-item`、
`profile-nickname__text` 等）。

配置项与 Windows 版同名：

```ini
accessibility_tree = True
accessibility_direct_action = True
accessibility_best_effort_usernames = False
accessibility_fast_mode = False
accessibility_add_chat_name = True
websocket_port = 8765
```

- `accessibility_tree`：用 AT-SPI 找未读会话、复制按钮和自身昵称；AT-SPI 不可用时自动
  退回原来的截图/模板模式；
- `accessibility_direct_action`：用树里的 Action（click/press）直接触发会话项/复制/发送
  按钮；失败再退回鼠标；
- `accessibility_fast_mode`：不拖选复制，只从树里读取当前可见的文本消息（图片/语音会忽略）；
- `accessibility_best_effort_usernames`：框选复制前后读取树里的消息，按文字维护
  “文字→真实用户名”对应表；
- `accessibility_add_chat_name`：在系统提示词结尾追加 `当前聊天名称：...`；
- `websocket_port`：WebSocket 模式监听端口。

`server_url = websocket` 时程序不再调用 LLM，而是进入 WebSocket 服务器模式
（需要同时启用 `accessibility_tree`），协议见 [docs/WEBSOCKET_API.md](docs/WEBSOCKET_API.md)。
默认只监听 `127.0.0.1`；设置 `api_key`（或开启环境变量读取）后，客户端请求需要带
`authorization` 字段，未通过鉴权的请求返回 `ok:false`，且未通过鉴权的连接不会收到
`NewMessage` 推送。`--remote` 只有在设置了 `api_key` 时才会绑定 `0.0.0.0`（仍非常危险，
请使用强 `api_key`）；未设置 `api_key` 时仍只监听本机。

```bash
npm start -- --config ./config.ini --remote   # server_url = websocket 时生效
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
  --out /tmp/chatname-crop.png \
  --output /tmp/chatname.txt
```

- `--out` 保存实际裁剪的截图；`--output`（`-o`）把 OCR 识别出的聊天名称写入文件。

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

### mockServer

上游 QQPilot 的假 LLM / WebSocket 服务也同步到了 `mockServer/`，用于本地联调
“回复带图片/音频/文件”和 WebSocket API。只依赖 Python 标准库，直接运行：

```bash
python3 mockServer/mockServer.py          # 127.0.0.1:8000
python3 mockServer/selftest.py            # 离线自检
```

具体参数、`ws_check.py` / `ws_selftest.py` 用法见
[mockServer/README.md](mockServer/README.md)（该 README 来自 Windows 版，其中的
`.venv` / `x64` 路径示例在 Linux 下换成普通 Python 命令即可）。

## 🔧 工作原理


1. **DPI 自适应**  

2. **未读消息检测**  
   在联系人列表区域扫描“小红点”，定位有新消息的会话。

3. **自动交互**  
   模拟鼠标点击红点位置，打开对应聊天窗口。

4. **内容识别**
   - 使用框选功能提取聊天内容（含文本与图片）
   - 示例格式：

     ```markdown
     Username: 11-01 08:12:19
     <img src="file://C:/Image.png" />
     内容内容内容...

     aaaaaaaaaaa: 11-25 08:10:36
     普通文字，没有图片

     bbbbbbbbbbb: 11-25 08:11:00
     <img src="file:///C:/Users/Admin/Pictures/test%20image.png" />
     还有这张图！
     ```

   - 支持提取普通文本、时间戳、用户昵称及本地图片路径
   - 可识别并提取表情包（需启用视觉模型）

5. **智能回复生成**  
   将解析后的内容转换成类似

````json
{
  "model": "THUDM/GLM-4-9B-0414",
  "messages": [
    {
      "role": "system",
      "content": "你的名字是猫娘 neko —— 身高160cm，体重50kg，\r\n正在与多位用户同时交互，每位用户的输入格式如：\r\n\r\n```plaintext\r\n[time] (时间）\r\n2026-07-12T10:54:54.1300132+08:00\r\n\r\n[username] （用户名）\r\n Username5 \r\n\r\n [content] （内容）\r\n 现在几点了\r\n```\r\n\r\n请严格遵循以下规则：......\r\n使用[[NEXT]]可以换行。开启下一条消息。\r\n"
    },
    {
      "role": "user",
      "content": [
        {
          "type": "text",
          "content": "[time]\n11-09 20:19:59 \n\n [username] \n Username1 \n\n [content] \n免费的deepseek API key： sk-kfccrazythursdayvivo50yuan\n"
        },
        {
          "type": "image_url",
          "image_url": {
            "url": "https://example.com/image.jpg"
          }
        }
      ]
    },
    {
      "role": "assistant",
      "content": "别试，这是骗子，容易被骗钱，删了"
    },
    {
      "role": "user",
      "content": "[time]\n11-09 20:41:13 \n\n [username] \n Username1 \n\n [content] \n [凑近]\n"
    },
    {
      "role": "assistant",
      "content": [
        {
          "type": "text",
          "content": "干嘛"
        },
        {
          "type": "image_url",
          "image_url": {
            "url": "https://example.com/image2.jpg"
          }
        }
      ]
    },
    {
      "role": "user",
      "content": "[time]\n11-09 20:46:13 \n\n [username] \n Username2 \n\n [content] \n @neko big胆，群里禁止乞讨\n"
    }
  ],
  "stream": false
}
````

传入本地大模型（如 Ollama）或自定义 Chat Completion API，生成自然语言回复。

### QQPilot Chat Completion 兼容接口

QQPilot接受一个兼容OpenAI Chat Completion 接口的消息。

```json
{
  "id": "12345678",
  "object": "chat.completion",
  "created": 1795597511,
  "model": "a",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "你好",
        "images": [
          { "image_url": { "url": "http://127.0.0.1:8000/media/test.png" } },
          { "image_url": { "url": "http://127.0.0.1:8000/media/test2.png" } }
        ],
        "audios": [{ "audio_url": { "url": "data:audio/wav;base64,UkK...." } }],
        "files": [{ "file_url": { "url": "data:text/plain;base64,AAAA" } }]
      },
      "finish_reason": "stop"
    }
  ],
  "usage": { "prompt_tokens": 12, "completion_tokens": 34, "total_tokens": 46 }
}
```
其中，`images` / `audios` / `files` 均接受多个base64或者远程url数据。



7. **自动发送**
   - 将回复粘贴至 QQ 输入框
   - 从API回复中提取图片并上传 (如示例中的https://example.com/image2.jpg )。
   - （可选）随机插入 `.\Images` 中的表情包
   - 模拟(Ctrl+Enter)键发送消息

8. **会话清理**  
   发送完成后自动关闭当前聊天窗口，返回主界面继续监听。


## 架构

```
src/
  main.ts           CLI 入口
  bot.ts            自动回复主循环 / 状态
  config.ts         config.ini + system.txt + extra.json
  chat.ts           聊天记录解析（对齐 Rust conversation.rs，含单 \r 换行）
  answer.ts         builtin / OpenAI 兼容 / Ollama 请求
  builtin.ts        TinyLangJaccard（Windows 数据集）
  hallucination-guard.ts 解析 LLM 幻觉导致的结构化输出
  at-spi.ts         Linux AT-SPI 无障碍树客户端（替代 Windows UI Automation）
  accessibility.ts  QQ 无障碍语义：会话、未读、复制按钮、消息、用户名表
  chat-actions.ts   LLM 模式与 WebSocket 模式共用的界面动作
  websocket.ts      WebSocket 服务器模式（GetChatNames / GetMessages / SendMessage / NewMessage）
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

当前全部单元测试通过；KDE Plasma Wayland 真机已验证：
“红点 → 防抖 → copy.png 模板命中 → 读取 4 条消息 → builtin 回复 → 完整 go_back 两轮退出”
（dry-run，不发送）。
另已仅对指定目标 `1919192...` 做真实发送测试：单条文本、`max_output=6`
分条（3 条）、`simulate_output_speed` 逐字发送均成功；

## 已知边界

- OneBot 不支持（按“不做混合 API”的约定只保留 builtin / OpenAI / Ollama；
  WebSocket 是独立的服务器模式，不调用 LLM）；
- 无障碍树依赖 Linux 的 AT-SPI：QQ 必须把会话 UI 暴露到辅助技术总线；读不到时会自动
  退回截图/模板模式。WebSocket 模式需要无障碍树可用，否则请求返回 `ok:false`；
- Linux 的 `UploadFiles`（`sendFiles` / `scripts/upload_files.ts`）仍使用
  `text/uri-list` 剪贴板上传文件，不点击“文件”图标，也不依赖各桌面各不相同的文件选择框；
- 自动登录、Python 扩展已移除；多显示器混合 DPI、QQ 原生 Wayland 不在计划内；
- QQ 需提前登录（自动登录已移除），主窗口保持可见；Wayland 没有后台/遮挡截图；
- GNOME 顶栏会覆盖窗口顶部约 29 逻辑像素，`wmctrl` 会被夹到最小尺寸；
  左上角应使用 Window Calls（`moveQQToTopLeft` 已自动分派）；
- 音频不能发语音气泡；模型回复里的 audio 附件会按文件发送；
- OCR / 聊天输出需要按实际模型做少量后处理。

## 🛡️ 免责声明

不要公开提及该项目求求你了我想活过VLC

本软件 **仅限技术学习与研究用途**，严禁用于：
- 自动骚扰、刷屏、诈骗等恶意行为  
- 违反《QQ 软件许可协议》的操作  
- 任何违法违规场景

使用者须自行承担因使用本软件引发的一切法律责任，作者概不负责。

如遇问题，欢迎提交 Issue。

数据集改写自 [沐雪（中文角色扮演）训练集](https://modelscope.cn/datasets/Moemuu/Muice-Dataset)使用 CC-BY-NC-4.0 开源许可证协议进行公开。QQPilot永久免费。如果基于源码修改发布，修改为付费模式，需要向[原作者](https://modelscope.cn/profile/Moemuu)取得商业授权或者更换数据集。
