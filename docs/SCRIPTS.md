# 脚本与 mockServer

这里介绍不启动自动回复主循环的两个独立入口，以及联调用的 mockServer。脚本源码在
`scripts/`，也提供对应的 shell 入口。

## get_chat_name（远程 OCR）

Windows 版的 `get_chat_name2` 用远程 Chat Completion API、Umi-OCR 或 RapidOCR DLL 读取当前
聊天名称。Linux 版使用 `src/get-chat-name.ts` 复刻其“全屏截图 → 固定 bbox 裁剪 → OCR”
逻辑，支持前两种 API，不加载 Windows RapidOCR DLL。

```bash
npm run get-chat-name -- \
  --config ../QQPilot/get_chat_name2/config.ini \
  --ocr ../getChatName2_Dbg.ini \
  --left 1285 720 \
  --out /tmp/chatname-crop.png \
  --output /tmp/chatname.txt
```

也可以直接运行 shell 入口：

```bash
./scripts/get_chat_name.sh --help
```

选项：

| 选项 | 说明 |
| --- | --- |
| `--config <path>` | 主配置，读取 `width` / `height` / `scale`；默认 `./config.ini`，否则找 `../QQPilot/get_chat_name2/config.ini` |
| `--ocr <path>` | OCR 配置，默认依次找 `./getChatName2_Dbg.ini`、`../getChatName2_Dbg.ini`、`./getChatName.ini` 等 |
| `--screenshot <path>` | 使用已有截图，不现场抓屏 |
| `--out <path>` | 保存实际裁剪出来的截图 |
| `--output <path>` / `-o` | 把识别出的聊天名称写入文件 |
| `--left [w] [h]` | 先把 QQ 摆到左上角，默认使用配置的 `width/height` |
| `--json` | 输出 JSON（包含 name、model、serverUrl、api、cropRect 等） |
| `--help` | 显示帮助 |

注意：

- QQ 需要在屏幕左上角 `(0,0)`，且窗口尺寸要与主配置的 `width/height` 匹配；`--left`
  会先尝试把 QQ 摆过去；
- 不需要预编译；脚本直接由 `tsx` 运行；
- `getChatName2_Dbg.ini` 只提供 OCR 模型，**还需要**匹配的 `config.ini`；
- 输出是 OCR/模型的原始结果，偶发全角/半角、换行或分页噪声，上层应取标题行并归一化；
- OCR 配置支持：

```ini
[general]
api = cc                 ; cc（默认）或 umiocr
serverUrl = https://example.com/v1/chat/completions
modelName = your-ocr-model
apiKey = sk-****         ; 写 !INENV! 时从 GET_CHAT_NAME_API_KEY 读取
ocrLanguage = ch         ; 仅 Umi-OCR 使用，可选
```

`api=cc` 时 `serverUrl` 需要填写完整的 Chat Completion 地址（脚本不会自动补
`/chat/completions`）；`api=umiocr` 时 `serverUrl` 可写 `http://localhost:1224`，脚本会请求
`/api/ocr`（已经带 `/api/ocr` 则不重复追加）。`ocrLanguage` 对应 Umi-OCR 的
`ocr.language`。

## UploadFiles

Windows `UploadFiles.exe` 的 Linux 等价版：把文件的 `file://` URI 列表放入
`text/uri-list` 剪贴板，在**当前打开的聊天**里 Ctrl+V，等待「发送给…」确认框后按 Enter。
它不会切换聊天，也不会确认聊天对象。

```bash
npm run upload-files -- /tmp/a.txt /tmp/b.pdf
npm run upload-files -- --dry-run /tmp/a.txt   # 只写剪贴板，不粘贴/发送
npm run upload-files -- --json /tmp/a.txt      # 输出 JSON
./scripts/upload_files.sh --help
./scripts/UploadFiles.sh --help                # 同名别名
```

它会覆盖当前剪贴板内容；发送多个文件时会一次放入确认框。Linux 版不点击 QQ 的“文件”图标，
也不依赖各桌面不同的文件选择对话框。

## mockServer

`mockServer/` 是从上游同步来的假 LLM / WebSocket 测试服务：

- `mockServer.py`：HTTP 假 LLM，只依赖 Python 标准库；
- `selftest.py`：离线自检；
- `ws_check.py`：QQPilot WebSocket 测试客户端，需要 `websockets`；
- `ws_selftest.py`：WebSocket 客户端的离线自检，需要 `websockets`。

### 启动假 LLM

在仓库根目录：

```bash
python3 mockServer/mockServer.py                 # 127.0.0.1:8000，mixed 模式
python3 mockServer/mockServer.py --port 9000
python3 mockServer/mockServer.py --mode b64
python3 mockServer/mockServer.py --mode url
python3 mockServer/mockServer.py --count 2
python3 mockServer/mockServer.py --delay 1.5
python3 mockServer/mockServer.py --media-dir /tmp/media
```

在设置页把“模型与接口”设为自定义，或直接改配置：

```ini
modelname = mock
server_url = http://127.0.0.1:8000/v1
forceollamaapi = False
remote_images = True
```

`server_url` 不要带 `/chat/completions`，程序会自己追加。`--mode url` 使用远程链接，
需要对应的 `remote_images` / `remote_audios` / `remote_files` 打开；`b64` / `mixed` 模式下
data URL 不受这些开关影响。Ollama 形状可把 `forceollamaapi = True`、`server_url` 设为
`http://127.0.0.1:8000`；注意 Ollama 模式不会解析响应里的附件。

```bash
python3 mockServer/selftest.py
python3 mockServer/selftest.py --quick
```

### 测试 WebSocket API

先设置 `server_url = websocket`、`accessibility_tree = True` 并启动机器人。客户端依赖
`websockets`，可以全局安装、用虚拟环境，或使用 `uv`：

```bash
python3 -m pip install websockets
# 或：uv run --with websockets mockServer/ws_check.py ...
```

在仓库根目录运行：

```bash
python3 mockServer/ws_check.py names
python3 mockServer/ws_check.py messages aaa
python3 mockServer/ws_check.py send aaa "你好" --image /tmp/a.png --file /tmp/a.txt
python3 mockServer/ws_check.py listen --seconds 30
```

设置了 `api_key` 时：

```bash
python3 mockServer/ws_check.py --api-key "$QQPILOT_LLM_API_KEY" names
python3 mockServer/ws_check.py --api-key 1234 listen --seconds 30
```

- 默认地址 `ws://127.0.0.1:8765`，可用 `--url ws://127.0.0.1:9000` 修改；
- `listen` 会先发送一条 `GetChatNames` 完成鉴权，再打印 `NewMessage` 推送；
- `messages` / `send` 的 `identifier` 是聊天名称（会话列表标题），不是内部 ID；
- 等待回复期间如果先收到 `NewMessage`，脚本会先打印推送再继续等待；连接和等待时间用
  `--timeout` 调整（当前默认 15 秒）；
- 未设置 `api_key` 时无需 `--api-key`；设置后每个请求都要带同一个值。

`ws_selftest.py` 不需要启动 QQ 或 QQPilot，它在本地起一个假的 QQPilot WebSocket 服务端，
检查客户端请求、回复解析、推送、附件编码和鉴权：

```bash
python3 mockServer/ws_selftest.py
```

上游的 [mockServer/README.md](../mockServer/README.md) 仍使用 Windows 的 `.venv` /
`x64` 路径示例；Linux 下把解释器换成 `python3`，路径改成实际路径即可。其余参数和接口
说明与上游文档一致。
