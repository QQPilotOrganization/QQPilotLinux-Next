# 扩展与插件

QQPilotLinux-Next 没有 Windows 版那种 Python 扩展或 DLL 注入机制；扩展通过两个协议接口
接入：

1. **Chat Completion 兼容接口**：把自己的服务填到 `server_url`，拦截、修改 QQPilot 发出的
   聊天请求，或在响应里返回文本/图片/音频/文件，详见 [CCAPI](CCAPI.md)；
2. **WebSocket API**：把 QQ 当作外部 Agent 的消息通道，客户端读取会话、取值、发送消息并
   接收 `NewMessage` 推送，详见 [WebSocket API](WEBSOCKET_API.md)。

## 通过 Chat Completion 中转

这是最接近 Windows 版“拦截请求”插件的做法：

```ini
server_url = https://your-proxy.example.com/v1
modelname = your-model
api_key = sk-****
```

代理收到的是标准的 Chat Completion 请求：

- `messages` 中混合了 `system` / `user` / `assistant` 消息；
- 用户消息可能带 `image_url`（视觉模型且能解析到本地图片时）；
- 响应可以返回附件字段 `images` / `audios` / `files`，QQPilot 会把它们发送到 QQ；
- `extra.json` 中的字段会合并进请求体，可以作为给插件传递额外参数的入口（例如
  `{"think": false}`）。

常见用途：

- 在请求前改写 system prompt 或注入上下文；
- 把请求转发到需要自定义鉴权/路由的后端模型；
- 在响应里附加 TTS 生成的音频、图片或文件；
- 记录、审计或限流。

示例：在本地起一个假 LLM，让模型回复带图片/音频/文件，再让 QQPilot 把这些附件发到 QQ：

```bash
python3 mockServer/mockServer.py
```

```ini
server_url = http://127.0.0.1:8000/v1
modelname = mock
remote_images = True
```

更多参数见[脚本与 mockServer](SCRIPTS.md#mockserver)。

## 通过 WebSocket 接入外部 Agent

把 `server_url` 设为 `websocket`，并启用 `accessibility_tree`，QQPilot 会进入 WebSocket
服务器模式（默认 `ws://127.0.0.1:8765`）：

- 外部客户端可以发送 `GetChatNames`、`GetMessages`、`SendMessage`；
- QQPilot 空闲时扫描未读会话，并把 `NewMessage` 推送给已鉴权客户端；
- 适合把 QQ 消息交给 DSH、机器人框架、自己的 Agent 或远程控制端；
- 设置 `api_key` 后所有请求都要带 `authorization`，`NewMessage` 推送也会带该字段；未设置时
  本机不鉴权，`--remote` 也不会真正监听 `0.0.0.0`。

适用于外部 Agent 的场景：

```ini
server_url = websocket
accessibility_tree = True
websocket_port = 8765
api_key = 足够长的随机字符串
```

```bash
npm start -- --remote   # 仅在设置了 api_key 时绑定 0.0.0.0，风险自负
```

注意 WebSocket 模式需要 AT-SPI 无障碍树可用，且 `GetChatNames` 只能列出会话列表里已经
实例化的会话；它不会为了查找会话而自动滚动会话列表。消息读取遵循当前快速模式/普通模式
配置，详见 [WebSocket API](WEBSOCKET_API.md)。

## 上游插件

Windows 版文档列出的第一方插件：

- [qqpilot-dsh-plugin](https://github.com/QQPilotOrganization/qqpilot-dsh-plugin)：把 QQ 消息
  接入 DeepSeek Harness（DSH）的桥接插件；
- [QQPilot-EasyAudio](https://github.com/QQPilotOrganization/QQPilot-EasyAudio)：Chat
  Completion 中转 + TTS 响应改写器（1.5.21+）；
- [QQPilotAdapterForMaiBot](https://github.com/QQPilotOrganization/QQPilotAdapterForMaiBot)：
  把 QQPilot 的 OpenAI ChatCompletion 请求接入 MaiBot 的第三方适配器。

这些插件面向 QQPilot 的 Chat Completion 或 WebSocket 接口；在 Linux 上接入前，请确认插件
使用的接口与启动方式（例如 WebSocket 端口、`api_key` 鉴权、是否需要远程 Windows 的
`get_chat_name`）。`get_chat_name` 在 Linux 上由 `scripts/get_chat_name.ts` / `.sh` 提供，
不是 Windows EXE。

## 方式边界

- 不支持 OneBot 11 协议端，也不需要额外装 AstrBot 等 Agent 才能使用；
- 不支持加载 Python 扩展、C++/Rust DLL 或注入 QQ；
- 扩展不应绕过登录、协议限制或平台规则；自动消息发送的账号风险由使用者承担；
- 如果插件需要获取“当前聊天名称”，请使用 `get_chat_name` 脚本或 WebSocket 的
  `GetChatNames`，不要依赖读取 QQ 内部进程。
