# Chat Completion 兼容接口

对应 Windows 版的 `documentation/CCAPI.md`（Chalcopyrite API v1.0）。QQPilotLinux-Next 在
“模型与接口”选择“自定义”时，会向填写的 URL 发送 Chat Completion 请求，并解析模型回复。
内置模型不经过 HTTP；选择 WebSocket 时进入的是另一个独立的服务器模式，见
[WebSocket API](WEBSOCKET_API.md)。

## 请求

URL 规则见[各配置项用法](OPTIONS.md#server_url-的地址规则)：自定义地址默认追加
`/chat/completions`；开启 `forceollamaapi` 时改为 Ollama 的 `/api/chat` 协议。

请求体结构：

```json
{
  "model": "config.ini 的 modelname",
  "messages": [
    {
      "role": "system",
      "content": "system.txt 的内容"
    },
    {
      "role": "user",
      "content": "[time]\n11-09 20:19:59 \n\n [username] \n Username1 \n\n [content] \n 你好\n"
    },
    {
      "role": "assistant",
      "content": "上一轮机器人发出的消息"
    },
    {
      "role": "user",
      "content": [
        {
          "type": "text",
          "text": "[time]...\n\n [username]\nUsername1\n\n [content]\n[图片]\n"
        },
        {
          "type": "image_url",
          "image_url": {
            "url": "data:image/jpeg;base64,..."
          }
        }
      ]
    }
  ],
  "stream": false
}
```

- `model` 就是 `config.ini` 的 `modelname`；
- `system` 消息来自 `system.txt`；启用无障碍树且 `accessibility_add_chat_name = True` 时，
  会在系统提示词末尾追加当前聊天名称；
- 本轮复制到的每条聊天消息会按“是不是自己发的”分别转换成 `user` / `assistant` 消息，
  `content` 的统一格式是 `[time] 时间`、`[username] 用户名`、`[content] 内容`。QQPilot
  不维护额外的跨轮会话存储，模型看到的就是本轮读取到的聊天内容；
- 只有 `user` 消息会附带图片，从最新消息向前最多取 `maximagecount` 张；`isvisionmodel = False`
  时不传图片。图片需要从复制结果的 `<img src="...">` 中解析出本地路径；Linux QQ 的复制
  结果通常只有 `[图片]` 标记，这一点见[能力与限制](LIMITS.md)；
- `stream` 固定为 `false`；
- `extra.json` 中的字段会合并进请求体并覆盖同名键，例如 `{"think": false}`；
- 非本地地址会带 `Authorization: Bearer <api_key>`；本地地址不发送该头；
  请求超时由 `remote_server_timeout`（秒）控制。

## 响应

支持 OpenAI 风格的响应：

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
        "content": "这是会发送到 QQ 的回复。",
        "images": [
          { "image_url": { "url": "http://127.0.0.1:8000/media/test.png" } },
          { "image_url": { "url": "data:image/png;base64,iVBOR..." } }
        ],
        "audios": [
          { "audio_url": { "url": "data:audio/wav;base64,UkK...." } }
        ],
        "files": [
          { "file_url": { "url": "data:text/plain;base64,AAAA" } }
        ]
      },
      "finish_reason": "stop"
    }
  ],
  "usage": { "prompt_tokens": 12, "completion_tokens": 34, "total_tokens": 46 }
}
```

- 只读取 `choices[0].message.content` 作为回复文本；`usage.total_tokens` 会累加到
  `tokencount.txt` 和设置页的 Token 用量；
- `images` / `audios` / `files` 均接受多个附件，元素可以是
  `{ "image_url": { "url": "..." } }`、`{ "audio_url": ... }`、`{ "file_url": ... }`
  或直接写 `url` / `path`；
- URL 可以是 `data:` URL、`file://`、绝对路径或远程 `http(s)` 链接。`data:` 在本地解码；
  远程链接分别受 `remote_images` / `remote_audios` / `remote_files` 控制；`file://` 和
  绝对路径按本地文件处理；
- 图片以 `image/png` 剪贴板粘贴后 Ctrl+Enter 发送；音频和文件都按文件发送（Linux 版没有
  语音气泡能力）；
- 回复里的 `[[NEXT]]` 会被当成分段标记，每段再按 `max_output` 切成多条消息发送。
  `deserialized_structured_output_caused_by_illusions = True` 时，若回复开头是
  `[time]` / `[username]` / `[content]`，只发送 `[content]` 段；`send_log = True` 时
  日志会附加到回复文本后面；
- 模型回复为空时是否仍从 `Images/` 发图由 `upload_image_when_answer_is_none` 等选项控制，
  见[各配置项用法](OPTIONS.md)。

## Ollama 模式

`server_url = ollama`，或自定义地址开启 `forceollamaapi = True` 时：

- 请求 `POST /api/chat`，消息中的图片使用平级 `images` 字段（纯 base64），而不是
  OpenAI 的 content parts；
- 响应读取顶层的 `message.content`；
- token 用量在 `usage` 缺失时取 `prompt_eval_count + eval_count`；
- 不解析响应里 `message` 上的 `images` / `audios` / `files` 附件。

Ollama 请求体示例：

```json
{
  "model": "qwen3.5:9b",
  "messages": [
    { "role": "system", "content": "system.txt" },
    { "role": "user", "content": "[time]...", "images": ["iVBORw0KGgo..."] },
    { "role": "assistant", "content": "上一轮回复" }
  ],
  "stream": false
}
```

## 发送到 QQ 的格式

- 先按 `[[NEXT]]` 拆分回复，再按 `max_output` 切分，每块作为一条消息发送；
- 文本通过剪贴板粘贴进输入框，按 Ctrl+Enter 发送；启用无障碍树时优先尝试 `.send-msg`
  按钮；
- 带换行的文本会在行间按 Enter，最后一行再发送；
- 发送完成后自动退出当前会话，返回聊天列表。

## mockServer

`mockServer/` 里有一个只依赖 Python 标准库的假 LLM 服务，可以模拟带图片/音频/文件附件的
回复，也可以用 WebSocket 客户端联调 WebSocket 模式。Linux 下的命令见
[脚本与 mockServer](SCRIPTS.md#mockserver)。
