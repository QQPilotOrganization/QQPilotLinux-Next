# scripts

对外的两个独立入口（不启动自动回复主循环）：

完整的参数、OCR 配置和 mockServer 联调说明见
[docs/SCRIPTS.md](../docs/SCRIPTS.md)。

## get_chat_name

远程 OCR 版 `get_chat_name2`。截图 → 固定 bbox 裁剪 → OpenAI 兼容 OCR。

```bash
npm run get-chat-name -- --config ../QQPilot/get_chat_name2/config.ini --ocr ../getChatName2_Dbg.ini --left 1285 720
./scripts/get_chat_name.sh --help
```

默认会依次找：

- config：`./config.ini` → `../QQPilot/get_chat_name2/config.ini`
- OCR：`./getChatName2_Dbg.ini` → `../getChatName2_Dbg.ini`

QQ 应在 `(0,0)`，窗口尺寸与 config 的 `width/height/scale` 匹配；`--left` 会先尝试摆窗口。
GNOME 下裁剪使用 `gnome-screenshot`，X11 使用 `maim`。

## upload_files

Windows `UploadFiles.exe` 的 Linux 等价版：文件 URI 剪贴板 → 输入框 Ctrl+V →
「发送给…」确认框 Enter。发送到**当前聊天**。

```bash
npm run upload-files -- /tmp/a.txt /tmp/b.pdf
npm run upload-files -- --dry-run /tmp/a.txt
./scripts/upload_files.sh --help
./scripts/UploadFiles.sh --help   # 同名别名
```
