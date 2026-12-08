# 与 Windows QQPilot 同步记录

上游仓库：`QQPilotOrganization/QQPilot`

本次同步的 Windows 提交：

```text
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
- **精确红点色**：优先 Windows 的 `RGB(247,76,48)`，失败才回落容差扫描。
- **Windows 模板**：`copy.png`、`uploadImage.png`、`recording.png` 放入 `data/templates/`。

## 暂不同步 / 留空

- 上游自动更新检查：`update.rs` 依赖 GitHub Release API；Linux 版暂无发布仓库，
  **更新检查 URL 留空、不接入**。
- Windows DLC/EXE/PE 二进制更新（`get_chat_name.exe` 等）不适用于 Linux；
  Linux 使用 `scripts/get_chat_name.ts`。
- Windows 专用的 `forceollamaapi`、自动登录等仍未接入。

## 配置新增

```ini
upload_image_when_answer_is_none = True
send_log = False
```

`max_output` 的含义变更为“每条消息最大字符数”，不再截断总回复。
