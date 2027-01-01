## QQPilotLinux-Next WebSocket API

在“模型与接口”页把“服务器”选为 **WebSocket**（即配置 `server_url = websocket`）后启用；
默认监听 `ws://127.0.0.1:8765`，端口由 `config.ini` 的 `websocket_port` 设置。
WebSocket 模式需要同时启用 `accessibility_tree`（Linux 上由 AT-SPI 实现），否则程序会报错退出。
加 CLI 参数 `--remote` 会把服务器绑定到 `0.0.0.0`；只有设置了 `api_key` 时 `--remote` 才会生效，
未设置 `api_key` 时仍只监听 `127.0.0.1`（把带鉴权的服务器暴露到公网仍需要强密钥，风险自负）。

所有 API 都需要使用 `config.ini` 的 `api_key`（开启 `api_key_in_env` 时取
`QQPILOT_LLM_API_KEY`）的值作为 `authorization` 字段鉴权；没有设置 `api_key` 时不校验。
设置 `api_key` 时，新连接需要先发送一条带正确 `authorization` 的请求（例如 `GetChatNames`）
完成鉴权，之后才会收到 `NewMessage` 主动推送；未通过鉴权的请求返回 `{"ok":false,"why":"未验证"}`。
服务端主动推送的 `NewMessage` 也会带上 `authorization` 字段。

WebSocket 模式下程序不再调用 LLM 自动回复：空闲时每 2 秒扫描一次未读会话、读取消息、
退出会话，并把读取到的消息以 `NewMessage` 主动推送给所有已通过鉴权的客户端
（未设置 `api_key` 时为所有已连接客户端）。
收到 `SendMessage` / `GetMessages` 等需要操作 QQ 界面的请求时，会等当前这一轮推送结束
（退出会话）后再处理；格式错误或未知 `operation` 会直接返回 `ok:false`。

`identifier` / `chatName` 都是聊天名称（会话列表里的标题），不是内部 ID。

### 获取所有聊天名称

发送
```json
{
    "operation":"GetChatNames",
    "authorization":"api_key"
}
```
获得
```json
{
    "chatNames":["112341234345345","24345366"]
}
```

### 收取消息

QQPilot **主动**发送
```json
{
    "operation":"NewMessage",
    "authorization":"api_key",
    "chatName":"112341234345345",
    "messages":[{
        "time":"2026-07-12T10:54:54.1300132+08:00",
        "name":"（用户名）",
        "realName":"（真实用户名，开启尽力提供聊天内的用户名后才可用；否则与 name 相同）",
        "content":"你好",
        "ownByMySelf":false,
        "image":["一般是 base64"]
    }]
}
```

> 你每一次收到的 messages 可能与上一次的消息有重复。QQPilot 不做去重。

### 发送消息

发送
```json
{
    "operation":"SendMessage",
    "authorization":"api_key",
    "identifier":"112341234345345",
    "messages":[{
        "content":"你好",
        "image":["一般是 base64"],
        "audios": ["data:audio/wav;base64,UkK...."],
        "files": ["data:text/plain;base64,AAAA"]
    }]
}
```
- `image`（也接受 `images`）、`audios`、`files` 支持 data URL 或裸 base64，会先写临时文件再发送；
- **只有当前无障碍树里已实例化的聊天才能按名称打开**（不会为了查找而自动滚动整个会话列表）；
- 朝原本无障碍树中不可点击的聊天中发消息会失败。

返回
```json
{
    "ok":true
}
```

### 从一个聊天中获取消息

发送
```json
{
    "operation":"GetMessages",
    "authorization":"api_key",
    "identifier":"112341234345345"
}
```
返回
```json
{
    "ok":true,
    "messages":[{
        "time":"2026-07-12T10:54:54.1300132+08:00",
        "name":"（用户名）",
        "realName":"（用户名）",
        "content":"你好",
        "ownByMySelf":false,
        "image":[],
        "audios":[],
        "files":[]
    }]
}
```

**QQPilot 不做去重。**

### 出错了
```json
{
    "ok":false,
    "why":"未验证" / "不存在的群聊" / "未提取到消息" / ...
}
```

### Linux / AT-SPI 说明

- Windows 版的无障碍树来自 UI Automation；Linux 版使用 **AT-SPI**（`src/at-spi.ts`），
  要求在运行 QQ 的桌面会话中启用辅助技术总线（KDE/GNOME 默认都有 at-spi2）。
  QQ 未暴露会话列表、或 AT-SPI 不可用时，`GetChatNames` / `GetMessages` /
  `SendMessage` 会返回 `{ "ok": false, "why": "..." }`；
- 普通模式下读取消息仍走“拖选 + 复制”，复制按钮用无障碍树里的 `forward-ops`
  读取/触发；`accessibility_fast_mode = True` 时只从无障碍树读取可见文本消息，
  图片/语音等非文本消息会被忽略；
- WebSocket 模式不依赖 LLM 配置，也不需要 `modelname` / `api_key` / `server_url` 指向模型。
