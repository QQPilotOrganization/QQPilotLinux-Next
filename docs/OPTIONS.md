# 各配置项用法

配置放在 `config.ini` 的 `[general]` 节。字段名、默认值和语义尽量对齐 Windows 版；
Windows 版中已移除的功能字段会被忽略，不影响旧配置读取。以下是当前 TypeScript 实现实际
使用的字段，默认值取自代码，旧的本地配置可能与默认值不同。

配置目录中还包含：

- `system.txt`：系统提示词。与 Windows 版一样不写在 `config.ini` 内；设置页保存时会写入
  同目录的 `system.txt`；
- `extra.json`：可选，JSON 对象，会合并进 LLM 请求体；
- `log.txt`、`tokencount.txt`、`Images/`：运行日志、token 计数和随机发送的图片目录。

## 基本

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `version` | `1.5.21` | 配置版本，显示在设置页；一般不用改 |
| `name` | 空字符串 | 机器人 QQ 昵称，用于判断消息是不是自己发的。留空表示不判断；启用无障碍树后会优先读取 QQ 顶栏的真实昵称 |
| `width` | `1285` | 目标 QQ 窗口宽度；配合 `auto_position` / `--left` 使用 |
| `height` | `720` | 目标 QQ 窗口高度 |
| `maximagecount` | `12` | 传给视觉模型的最大图片数（只有 `isvisionmodel = True` 时生效；`0` 表示不传图） |
| `dataset_path` | `data/datasetTiny.json` | 内置模型数据集路径。相对路径先按配置目录找，再按项目当前目录找 |

## 模型与接口

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `modelname` | `qwen3.5:0.8b` | 发给 LLM 的模型名称；内置模型和 WebSocket 模式不使用 |
| `isvisionmodel` | `True` | 模型是否是视觉模型。为 `False` 时不会把图片传给 API |
| `server_url` | `builtin` | `builtin`（内置 Jaccard）、`ollama`（本机 Ollama）、OpenAI 兼容 URL 或 `websocket` |
| `forceollamaapi` | `False` | 自定义接口强制使用 Ollama `/api/chat` 协议；仅在“自定义”服务器下使用，地址会自动追加 `/api/chat` |
| `api_key` | 空字符串 | LLM 的 API Key，同时用于 WebSocket 请求的 `authorization` 鉴权；WebSocket 模式下留空时不鉴权 |
| `api_key_in_env` | `False` | 为 `True` 时从环境变量 `QQPILOT_LLM_API_KEY` 读取 API Key（`config.ini` 中的 `api_key` 会被清空） |
| `remote_server_timeout` | `300` | 调用 LLM 的超时时间（秒）。使用本地模型或慢机器时建议保持较大值 |

### `server_url` 的地址规则

- `builtin`：使用本地 TinyLangJaccard，不发起 HTTP 请求；
- `ollama`：请求 `http://localhost:11434/api/chat`；
- `websocket`：进入 WebSocket 服务器模式，不调用 LLM；要求 `accessibility_tree = True`；
- 自定义 URL：
  - 已经以 `/chat/completions` 结尾：直接使用；
  - 以 `/v1` 结尾：追加 `/chat/completions`；
  - 其他地址：追加 `/chat/completions`；
  - `forceollamaapi = True` 时改用 Ollama 协议：追加 `/api/chat`（已经以 `/api/chat`
    结尾则不重复追加）；`server_url = ollama` 时仍使用本机 Ollama 地址。

自定义接口的示例：

```ini
# OpenAI 兼容
server_url = https://example.com/v1
modelname = your-model

# Ollama /api/chat 协议的自定义服务
server_url = http://example.com:11434
forceollamaapi = True
```

强制 Ollama 时，Next 会读取 Ollama 响应顶层的 `message.content`，token 用量取
`prompt_eval_count + eval_count`；该模式下不解析响应里的 `images` / `audios` / `files`
附件（与上游行为一致）。

### API Key 的发送规则

- 自定义接口使用 `Authorization: Bearer <api_key>`；地址包含 `localhost`、`127.0.0.1`
  或 `::1` 时不发送鉴权头（方便对接本地服务）；
- WebSocket 模式下，设置 `api_key` 后每个请求都要带 `"authorization"` 字段；未设置时
  不鉴权。`--remote` 只有在设置了 `api_key` 时才会真正监听 `0.0.0.0`；
- 环境变量只在 `api_key_in_env = True` 时生效，变量名为 `QQPILOT_LLM_API_KEY`。

### `extra.json`

在配置目录放一个 `extra.json`（JSON 对象），其字段会合并进 LLM 请求体并覆盖同名字段。
例如：

```json
{
  "think": false
}
```

文件不存在或不是合法 JSON 对象时会被忽略；不要在同一个文件里覆盖 `messages` 等必要字段，
除非你明确知道后端协议。

## 消息与图片

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `withimage` | `False` | 是否从配置目录的 `Images/` 随机发送图片 |
| `sendimagepossibility` | `86` | 发送回复后按此概率（0–100）从 `Images/` 选一张图片发送；`0` 表示不按概率发 |
| `upload_image_when_answer_is_none` | `True` | 没有生成文字、也没有模型附件时，若 `withimage` 和概率条件满足，是否仍强制发送一张 `Images/` 图片 |
| `atdetect` | `False` | 只处理被 @ 的会话。无障碍模式下按会话摘要中的“有人@我”判断，截图模式扫描专门的 @ 区域 |
| `remote_images` | `True` | 是否下载模型回复里的远程图片链接 |
| `remote_audios` | `False` | 是否下载模型回复里的远程音频链接 |
| `remote_files` | `False` | 是否下载模型回复里的远程文件链接 |
| `send_log` | `False` | 把自上次发送以来的运行日志附加到回复文本后发出 |
| `max_output` | `500` | **每条**消息的最大字符数；先按 `[[NEXT]]` 分段，再按此长度切块发送，不再整体截断回复 |
| `simulate_output_speed` | `False` | 逐字粘贴回复而不是整段粘贴（空格使用真实空格键） |
| `sleep` | `0` | 发送文字回复后额外等待的秒数 |
| `scroll` | `1` | 框选消息时按住鼠标的秒数；消息多时适当加大 |
| `tab_times` | `8` | 复制按钮检测失败后，点击消息区并按 Tab 的次数（再按 Enter 复制） |
| `deserialized_structured_output_caused_by_illusions` | `True` | 处理 LLM 复读出的结构化格式：仅当回复开头是 `[time]` / `[username]` / `[content]` 标记时，只取 `[content]` 段发送；关闭后原样发送 |

模型响应支持 `images` / `audios` / `files` 字段，详见
[Chat Completion 兼容接口](CCAPI.md)。其中：

- `data:` URL 在本地解码，不受 `remote_*` 开关影响；
- `http(s)` 链接需要对应 `remote_*` 开关打开；`file://` 和绝对路径按本地文件处理；
- 音频没有语音气泡能力，会和文件一样通过文件剪贴板发送；
- 图片通过 `image/png` 剪贴板发送，随后按 Ctrl+Enter 发出。

`Images/` 位于 `config.ini` 所在目录。没有生成答案时的处理顺序是：先发送模型返回的附件；
若最终既没有文字也没有附件、`withimage = True`、`sendimagepossibility > 0` 且
`upload_image_when_answer_is_none = True`，会直接从 `Images/` 里选一张发送，不再摇概率。

## 运行节奏

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `auto_position` | `True` | 启动时把 QQ 摆到左上角并设为 `width×height`；失败会记录警告并继续使用当前位置 |
| `scan_existing` | `False` | 启动时是否处理已经存在的红点/未读；关闭时只处理启动后新出现的未读 |
| `interval_ms` | `2000` | 没有处理消息时两轮之间的等待毫秒数（CLI `--interval` 最小 500ms） |
| `autofocusing` | `True` | 每轮开始时把 QQ 窗口置前 |
| `mouse_smooth_move` | `False` | 用 WindMouse 轨迹平滑移动鼠标，可能更接近人工操作 |
| `rest_schedule` | `None` | 休息时间表，例如 `1,2,3` 表示本地时间凌晨 1/2/3 点休息；`None` 或空字符串表示不休息 |
| `update_check_url` | GitHub Releases API | 检查更新的地址；留空完全禁用检查。可在设置页“运行计划”中修改 |
| `random_offset` | `True` | 是否在普通点击位置附近随机偏移 |
| `random_offset_max` | `10` | 普通点击上下左右各自的最大偏移像素 |
| `red_dot_offset` | `20` | 点击红点时只向左上方向偏移的最大像素 |

模板匹配得到的小目标（例如复制按钮）不会随机偏移。`--no-position`、`--scan-existing`、
`--no-scan-existing` 和 `--interval` 可以覆盖对应的命令行运行行为，但不会修改配置文件。

## 无障碍树（AT-SPI）

Linux 版用 AT-SPI 替代 Windows 的 UI Automation。字段名与 Windows 版相同：

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `accessibility_tree` | `True` | 启用 AT-SPI 读取未读会话、复制按钮、当前会话和自身昵称；读不到时自动退回截图/模板模式 |
| `accessibility_direct_action` | `True` | 用无障碍树的 Action（click/press）触发会话项、复制按钮和发送按钮；失败再回退鼠标 |
| `accessibility_best_effort_usernames` | `False` | 框选复制前后读取树里的消息，按文字维护“文字 → 真实用户名”对应表，尽量提供聊天内真实用户名 |
| `accessibility_fast_mode` | `False` | 不框选复制，只从树里读取当前可见的文本消息；图片、语音和不可见的历史消息会被忽略 |
| `accessibility_add_chat_name` | `True` | 在系统提示词末尾追加 `当前聊天名称：...` |
| `websocket_port` | `8765` | WebSocket 模式监听端口；默认只绑定 `127.0.0.1` |

注意：

- 修改无障碍相关选项后，需要停止机器人、保存并重新启动才会生效；
- 快速模式只提供可见文本消息，读取不到时会报“无障碍树快速模式没有读取到文本消息”；
  普通模式通过框选向上滚动，可读到更早的消息；
- 用户名对应表在运行期间缓存，容量 3000，超出后淘汰最早插入的键，不会写入磁盘；
- WebSocket 模式要求 `accessibility_tree = True`，否则程序启动报错退出；AT-SPI 不可用时
  请求会返回 `ok:false`。

## 提示词与模板

- **提示词**：`system.txt` 与 `config.ini` 放在同一目录。设置页“提示文本”编辑后会写到
  `system.txt`；`--init` 会复制默认提示词。
- **模板**：`data/templates/copy.png`、`uploadImage.png`、`recording.png` 来自 Windows 版，
  分别用于复制按钮匹配，以及判断会话是否仍打开的上传图片/录音区域检测；QQ 主题或布局
  变化后可能需要重新验证。
- **图片目录**：`Images/` 位于配置目录，支持 `.png`、`.jpg`/`.jpeg`、`.gif`、`.webp`。
