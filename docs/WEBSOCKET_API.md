# QQPilotLinux-Next WebSocket API

对应 Windows 版 `documentation/websocketAPI.md`。在“模型与接口”页把“服务器”选为
**WebSocket**（`config.ini` 中 `server_url = websocket`）后启用：

- 默认监听 `ws://127.0.0.1:8765`，端口由 `websocket_port` 设置；
- 需要同时启用 `accessibility_tree = True`（Linux 上由 AT-SPI 实现），否则程序启动时报错退出；
- 模式不调用 LLM；`modelname` 不生效；
- 使用 `--remote` 才会尝试绑定 `0.0.0.0`，且**只有设置了 `api_key` 时**才会真正生效；
  未设置 `api_key` 时仍监听 `127.0.0.1`（即使有鉴权，暴露到公网也需要强密钥并自担风险）。

相关配置见[各配置项用法](OPTIONS.md)，客户端联调见
[脚本与 mockServer](SCRIPTS.md#测试-websocket-api)。

## 鉴权

在 `config.ini` 设置 `api_key`（或开启 `api_key_in_env`，从环境变量
`QQPILOT_LLM_API_KEY` 读取）后，每个请求都必须带相同的 `authorization` 字段：

- 未通过鉴权的请求返回 `{"ok":false,"why":"未验证"}`；
- 新连接需要先发送一条带正确 `authorization` 的请求（例如 `GetChatNames`）完成鉴权，
  之后才会收到 `NewMessage` 主动推送；
- `NewMessage` 推送也会携带 `authorization` 字段，客户端可以校验推送来源；
- 没有设置 `api_key` 时不校验，任何客户端请求都可以通过，连接也会收到所有推送；
- `api_key` 同时用于 LLM 请求（非本地自定义接口的 Bearer 头）；WebSocket 模式不调用 LLM。

## 运行方式

WebSocket 模式不再自动回复。空闲时每 2 秒扫描一次未读会话（遵循 `atdetect` 设置），
打开会话、读取消息、退出会话，并把读取到的消息以 `NewMessage` 主动推送给所有已鉴权的
客户端（未设置 `api_key` 时为所有已连接客户端）。消息读取走当前的无障碍树快速模式或
普通框选模式，因此快速模式只会推送可见文本消息。

收到 `SendMessage` / `GetMessages` 等需要操作 QQ 界面的请求时，会等当前这一轮扫描结束
（退出会话）后再按顺序处理；格式错误或未知 `operation` 会直接返回 `ok:false`。

`identifier` / `chatName` 都是**聊天名称**（会话列表里的标题），不是内部 ID。
`GetMessages` 和 `SendMessage` 会在操作完成后退出当前会话。

## 操作

| operation | 作用 | 请求字段 |
| --- | --- | --- |
| `GetChatNames` | 获取聊天名称列表 | `authorization`（可选，取决于鉴权） |
| `GetMessages` | 打开指定会话并读取消息 | `identifier` |
| `SendMessage` | 打开指定会话并发送消息 | `identifier`、`messages` |
| `NewMessage` | 服务端主动推送 | 服务端发出，客户端不需发送 |

### GetChatNames

发送：

```json
{
  "operation": "GetChatNames",
  "authorization": "api_key"
}
```

返回：

```json
{
  "chatNames": ["112341234345345", "24345366"]
}
```

**只有当前无障碍树里已实例化的会话才能列出**；不会为了查找而自动滚动会话列表。

### NewMessage（服务端推送）

QQPilot 主动发送：

```json
{
  "operation": "NewMessage",
  "authorization": "api_key",
  "chatName": "112341234345345",
  "messages": [{
    "time": "昨天 19:03",
    "name": "（用户名）",
    "realName": "（用户名）",
    "content": "你好",
    "ownByMySelf": false,
    "image": ["一般是 base64"]
  }]
}
```

- `realName` 是预留字段，目前与 `name` 相同；开启“尽力提供聊天内的用户名”后，`name` 会
  尽量替换成聊天内的真实用户名；
- `image` 是本地图片路径对应的 base64 列表；Linux QQ 复制结果通常是 `[图片]`，因此多见于
  空数组；
- 推送里的消息结构没有 `audios` / `files` 字段；
- **QQPilot 不做去重**：相邻两次推送的 `messages` 可能有重叠。

### SendMessage

发送：

```json
{
  "operation": "SendMessage",
  "authorization": "api_key",
  "identifier": "112341234345345",
  "messages": [{
    "content": "你好",
    "image": ["一般是 base64"],
    "audios": ["data:audio/wav;base64,UkK...."],
    "files": ["data:text/plain;base64,AAAA"]
  }]
}
```

- `image`（也接受 `images`）、`audios`、`files` 支持 data URL 或裸 base64；程序会先写入
  临时文件再发送，发送后清理；
- 内容按当前配置的 `simulate_output_speed` / `max_output` / 发送按钮设置发送；
- 只有无障碍树里已实例化的聊天才能按名称打开；原来树中不可点击的会话会失败；
- **发送完成后会退出当前会话**。

返回：

```json
{ "ok": true }
```

### GetMessages

发送：

```json
{
  "operation": "GetMessages",
  "authorization": "api_key",
  "identifier": "112341234345345"
}
```

返回：

```json
{
  "ok": true,
  "messages": [{
    "time": "昨天 19:03",
    "name": "（用户名）",
    "realName": "（用户名）",
    "content": "你好",
    "ownByMySelf": false,
    "image": [],
    "audios": [],
    "files": []
  }]
}
```

- 会先按名称打开会话，再读取消息，最后退出会话；
- 读取方式跟随当前配置：普通模式走框选复制，快速模式只读取无障碍树里可见的文本消息；
- `GetMessages` 返回的 `audios` / `files` 目前总是空数组；
- **QQPilot 不做去重**。

### 出错

```json
{
  "ok": false,
  "why": "未验证"
}
```

常见 `why`：`未验证`、`缺少 identifier`、`不存在的群聊`、`缺少 messages`、`messages 为空`、
`无障碍树快速模式没有读取到文本消息`、`未提取到消息`、`无效的 JSON`、`未知操作` 等。

## Linux / AT-SPI 说明

- Windows 版的无障碍树来自 UI Automation；Linux 版使用 **AT-SPI**（`src/at-spi.ts`）。
  需要在运行 QQ 的桌面会话中存在 AT-SPI 总线（KDE/GNOME 默认有 `at-spi2`），并且 QQ 已把
  会话 UI 暴露到辅助技术总线；
- AT-SPI 不可用、QQ 未暴露会话列表时，`GetChatNames` / `GetMessages` / `SendMessage`
  会返回 `{"ok":false,"why":"..."}`，服务会记录警告；
- 普通模式下复制按钮通过 `forward-ops` 读取/触发；快速模式只读取可见文本，图片/语音会被
  忽略；
- WebSocket 模式不需要 LLM 配置，但 `api_key` 仍可用于本 API 的鉴权；
- 应用层没有 TLS；需要跨公网使用时请放在受信任的反向代理/内网中，不要直接暴露明文端口。
