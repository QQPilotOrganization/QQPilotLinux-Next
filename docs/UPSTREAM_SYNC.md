# 与 Windows QQPilot 同步记录

上游仓库：`QQPilotOrganization/QQPilot`

最近一次同步基点：`6386f15`（2027-01-02）。

## 文档

README 与 `docs/` 的结构参考 Windows 版 `readme.md` 和 `documentation/`，内容只记录
Linux 实际支持的行为：

- [安装与运行](INSTALL.md)、[配置要求](REQUIREMENTS.md)、[各配置项用法](OPTIONS.md)；
- [工作原理](WORKING_PRINCIPLE.md)、[Chat Completion 兼容接口](CCAPI.md)、
  [能力与限制](LIMITS.md)、[内置模型](TINYLANGJACCARD.md)；
- [开发者](DEVELOPMENT.md)、[扩展与插件](EXTENSIONS.md)、[脚本与 mockServer](SCRIPTS.md)；
- 协议与同步记录保留在 [WebSocket API](WEBSOCKET_API.md) 和本文档。

Windows 版的 Windows/DLL、音频、自动登录、发布打包等说明没有照搬；以 Linux 实现为准。

自上次同步（`9778ccd`）以来，Windows 侧提交：

```text
6386f15 Limited Username Storage
20810d5 absolute path
361a161 xAccessable
e150e6e Chat Completion
fece45b hide dhash
7a96648 rename
61ebb70 ws api auth
176cf5c replace uploadfiles
dd863a9 create Bundle
3c0bbf2 autopack
1109107 Update documentation
7257780 translate
10d8655 remote ws
9905c7b localization
2fb74a6 websocket API
e61245d accessibility
2568585 get_chat_name2 add output to files
bac1764 fix spaces missing
91b8878 add comments
023a2cd dhash
a37356c Remove Android Link & add Linux Link
41129ce add bundle to gitignore
9c639c8 hallucination guard
a479aa8 remove guard_empty_text
33a1fa7 fix random_offset_round_trip() fail
b25088c LiberNT support
91382fe Update Documentation
233228b Option tabs
4b41288 remove default  None in api-key section
a9ae782 use rand crate
7e3f379 mouse random offset
48f0d7f remove diff
436484a Update Readme & DLC
3badb31 get_chat_name2 rapidOCR
e1b5199 Add License
f5de24a RapidOCR-json-Dll
3b3e8d2 get update
2d645d7 update document
617fdd1 Update DLC
5ab2264 Umi-OCR API support
9778ccd changed sending text method & add send log option & add upload image when answer is none
```

## 已同步到 Linux/TypeScript

- **max_output 分条发送**：不再直接截断回复；先按 `[[NEXT]]` 分段，再按 `max_output` 字符数切块，每块作为一条消息发送。
- **`upload_image_when_answer_is_none`**：回答为空且没有附件时，是否仍按图片概率发图。
- **`send_log`**：把本轮运行日志附加到回复文本中发出。
- **Umi-OCR**：`get_chat_name` 支持 `api=cc`（默认）和 `api=umiocr`，支持 `ocrLanguage`。
- **更完整的 `go_back`**：发送后反复点击首个聊天项，使用 upload/copy/recording 模板判断是否仍停留在会话。
- **红点防抖**：点击前等待并复检同一位置。
- **点击随机偏移**：`random_offset` / `random_offset_max` / `red_dot_offset`；普通点击在
  目标点附近随机偏移，红点只向左上偏移，模板匹配点击保持精确。Windows 新版改用
  `rand` crate 取随机数，TypeScript 侧对应使用 `Math.random`，范围语义一致。
- **解析 LLM 幻觉导致的结构化输出**：
  `deserialized_structured_output_caused_by_illusions` 默认开启；当回复开头是
  `[time]` / `[username]` / `[content]` 标记时只发送 `[content]` 段，重复的
  `[content]` 拼接发送；关闭后原样发送。内置模型回复不经过该解析。
- **模拟逐字输出保留空格**：`simulate_output_speed` 下空格改用真实空格键
  （QQ 会忽略剪贴板里只有一个空格时的粘贴），开头、结尾和连续空格都不丢失；
  中文、标点、制表符等仍走逐字粘贴。
- **无障碍树功能（`e61245d` accessibility）**：Windows 用 UI Automation，Linux 改用
  **AT-SPI**（`src/at-spi.ts`）实现同名语义：
  `accessibility_tree` 从树里读未读/复制按钮/自身昵称（AT-SPI 不可用时自动退回截图/模板）；
  `accessibility_direct_action` 用树里的 Action 直接触发会话项/复制/发送按钮；
  `accessibility_fast_mode` 只从树里读取可见文本消息；
  `accessibility_best_effort_usernames` 按消息文字维护“文字→真实用户名”对应表；
  `accessibility_add_chat_name` 把聊天名称追加到系统提示词结尾。
- **WebSocket API（`2fb74a6` 及后续接线）**：`server_url = websocket` 进入 WebSocket 服务器
  模式（`src/websocket.ts`），实现 `GetChatNames`、`GetMessages`、`SendMessage` 与
  `NewMessage` 主动推送，协议见 [WEBSOCKET_API.md](WEBSOCKET_API.md)。数据读写、打开会话和
  消息发送走上面的 AT-SPI 无障碍树；同样需要 `accessibility_tree = True`。
- **`--remote`**：WebSocket 模式可用 `--remote` 把服务器绑定到 `0.0.0.0`；仅在设置了
  `api_key` 时生效（否则只监听本机）。
- **WebSocket `api_key` 鉴权（`61ebb70`）**：设置 `api_key`（或环境变量读取）后，每个 API
  请求都要带 `authorization` 字段；未通过时返回 `{"ok":false,"why":"未验证"}`。连接首次
  通过鉴权后才会收到 `NewMessage` 主动推送，推送也带 `authorization` 字段；未设置
  `api_key` 时保持不鉴权。`--remote` 仅在设置了 `api_key` 时生效。
- **`forceollamaapi`**：补上此前遗漏的配置；自定义接口与 Web UI 勾选“强制使用OllamaAPI”
  后，向填写的地址追加 `/api/chat` 走 Ollama 协议。同时修复了 Ollama `/api/chat` 响应
  解析（读取顶层 `message.content`，token 用量取 `prompt_eval_count + eval_count`）。
- **配置项**：`accessibility_tree`、`accessibility_direct_action`、
  `accessibility_best_effort_usernames`、`accessibility_fast_mode`、
  `accessibility_add_chat_name`、`websocket_port`；默认值对齐上游
  （`True/True/False/False/True/8765`）。
- **`get_chat_name2 add output to files`**：`scripts/get_chat_name.ts` 新增
  `--output` / `-o <文件>`，把 OCR 识别出的聊天名称写入文件；原来的 `--out` 仍保存裁剪图。
- **用户名缓存上限（`6386f15`）**：无障碍树的“消息文字 → 真实用户名”对应表改为容量
  3000 的 FIFO 缓存：更新已有键不改变顺序，超出上限淘汰最早插入的键。
- **mockServer**：同步上游 `mockServer/` 的 8 个脚本/文档文件（README、mockServer.py、
  selftest/ws_selftest/ws_check 等）；`.venv/`、`x64/`、`__pycache__/` 等本地产物加入
  `.gitignore`，不入库。
- **WebSocket 临时文件绝对路径（`20810d5`）**：`saveWsFile` 使用 `path.resolve` 返回
  绝对路径（Linux 文件上传仍走剪贴板，不依赖 Windows 文件对话框）。
- **精确红点色**：优先 Windows 的 `RGB(247,76,48)`，失败才回落容差扫描。
- **Windows 模板**：`copy.png`、`uploadImage.png`、`recording.png` 放入 `data/templates/`。
- **设置页分栏（Option tabs）**：Next 设置页本来就是左侧导航分页，无需额外改动。
- **允许空输入（remove guard_empty_text）**：Next 的 ini 读写已支持空字符串，
  `name` / `modelname` / `api_key` 默认就是空值；`server_url` 为空时仍会明确报错，
  避免启动后没有可用模型后端。
- **`*.bundle` 加入 gitignore**：已同步。

## 更新检查

- 默认 URL：`https://api.github.com/repos/QQPilotOrganization/QQPilotLinux-Next/releases/latest`
- 配置项：`update_check_url`；留空则完全禁用。
- `npm start -- --check-update` 手动检查；bot 启动时也会后台检查一次。
- 只检查、不自动下载。当前 release 名称 `Test` 不是数字版本，因此不会误报更新。

## Linux 兼容修正（X11 实机验证时发现）

- QQ Linux 3.2.36 的“复制”结果消息头是 `YYYY-MM-DD HH:mm:ss`（Windows 常见为
  `MM-dd HH:mm:ss`），`chat.ts` 的解析器现在同时接受两种格式。
- Qt/Chromium 的 AT-SPI 树里，`forward-ops` 下每个操作项（ListItem）的 Name 为空，
  “复制”文字在子节点的 static 文本中；复制按钮查找改为按子节点文字匹配
  “复制”/“Copy”。
- AT-SPI 对会话项的 `click` 动作有时返回成功但并未真正切换会话；
  `openChatByTitle` / `invokeUnreadChat` 会校验当前聊天标题是否切换，失败则回退到
  该会话标题的坐标点击。
- 发送按钮 `.send-msg` 仅在输入框有文字时 `enabled`；`triggerSendButton` 按
  enabled 判断，AT-SPI 触发失败时仍回退 Ctrl+Enter。
- 框选终点对齐 Windows 的 `END_DRAGGING_ABSOLUTE_POSITION = (435, 0)`：抬到窗口
  顶部后，框选时 QQ 会自动向上滚动，能把更早的消息也选入。
- 框选起点改为从无障碍树里取最后一条可见消息行（`ml-item`）内的位置；消息较少的
  会话里固定起点会落到消息下方空白处，框选不会开始。读不到树时回退布局坐标。
- 已实机验证：框选 + AT-SPI 触发复制按钮 + 剪贴板解析、输入文字后通过 AT-SPI 发送
  按钮真实发送（DeepSleep 会话）。
- Linux 的 `UploadFiles`（`sendFiles` / `scripts/upload_files.ts`）继续用
  `text/uri-list` 剪贴板发送文件；不同桌面/QQ 版本的文件选择框差异大，不接入
  “文件”图标 + 文件选择框的流程（`176cf5c` 的 Windows `uploadFile.dll` 替换方案不适用）。

## 暂不同步

- Windows DLC/EXE/PE 二进制更新（`get_chat_name.exe` 等）不适用于 Linux；
  Linux 使用 `scripts/get_chat_name.ts`。
- Windows `get_chat_name2` 新增的 `api=dll`（随附 `RapidOCR-json.dll`）依赖 Windows DLL，
  Linux 版不加载；仍支持 `api=cc` 和 `api=umiocr`。
- Windows 无障碍树实现（`VisionQQ_C/xAccessable/xAccessable.*`、`qqpilot5/src/accessibility.rs`
  中的 UI Automation 调用）：Linux 没有 UI Automation，统一用 AT-SPI 实现，不移植 DLL。
- `dhash`（`VisionQQ_C/Vision/dhash.*`）目前只是 Windows Vision DLL 的导出，`qqpilot5`
  尚未调用；Next 暂不实现。
- `autopack`（`packRelease.py`）是 Windows 发布包打包脚本，Next 不适用。
- `176cf5c replace uploadfiles` / `7a96648 rename` / `20810d5 absolute path` 中与
  Windows 文件上传相关的部分（`uploadFile.dll`、`UploadFiles.exe` 替换、图片/文件/语音
  图标按钮的 UIA 触发）：依赖文件选择框；Linux 的文件上传仍走剪贴板 `text/uri-list`，
  不移植这些图标按钮，也不使用 DLL 上传路径。
  `dd863a9 create Bundle`（`bundle.cmd`）同样只是 Windows 批处理。
- `fece45b hide dhash` 只影响 Windows Vision DLL；`361a161 xAccessable` 只更新 Windows
  编译文档；`e150e6e Chat Completion` 只给 Windows readme 增加文档链接；Next 已把对应
  Chat Completion 说明放在 [CCAPI.md](CCAPI.md)，文档结构也按 Windows 版补齐。
- `translate` / `localization` 的翻译表更新：Next 设置页目前只有中文界面，没有 i18n 层。
- `Remove Android Link & add Linux Link` 是 Windows readme 里的仓库链接调整，Next 无需改动。
- `LiberNT support` 是 Windows 版 readme 的展示图和宣传文案，未加入 Linux 版。
- Windows 专用的自动登录等仍未接入。

## 配置新增

```ini
upload_image_when_answer_is_none = True
send_log = False
deserialized_structured_output_caused_by_illusions = True
accessibility_tree = True
accessibility_direct_action = True
accessibility_best_effort_usernames = False
accessibility_fast_mode = False
accessibility_add_chat_name = True
websocket_port = 8765
forceollamaapi = False
random_offset = True
random_offset_max = 10
red_dot_offset = 20
```

`max_output` 的含义变更为“每条消息最大字符数”，不再截断总回复。

`api_key` 现在同时用于 WebSocket 请求鉴权（上游 `61ebb70`）；未设置时不鉴权。
