# 与 Windows QQPilot 同步记录

上游仓库：`QQPilotOrganization/QQPilot`

最近一次同步基点：`bac1764`（2026-12-27）。

自上次同步（`9778ccd`）以来，Windows 侧提交：

```text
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

## 暂不同步

- Windows DLC/EXE/PE 二进制更新（`get_chat_name.exe` 等）不适用于 Linux；
  Linux 使用 `scripts/get_chat_name.ts`。
- Windows `get_chat_name2` 新增的 `api=dll`（随附 `RapidOCR-json.dll`）依赖 Windows DLL，
  Linux 版不加载；仍支持 `api=cc` 和 `api=umiocr`。
- `dhash` / Websocket API：上游新增的 dHash 导出（`VisionQQ_C/Vision/dhash.*`）目前只存在于
  Windows Vision DLL，`qqpilot5` 尚未调用；`documentation/websocketAPI.md` 也标注该 API
  当前不可用。Next 没有 websocket / 聊天标识符功能，暂不移植。
- `Remove Android Link & add Linux Link` 是 Windows readme 里的仓库链接调整，Next 无需改动。
- `LiberNT support` 是 Windows 版 readme 的展示图和宣传文案，未加入 Linux 版。
- Windows 专用的 `forceollamaapi`、自动登录等仍未接入。

## 配置新增

```ini
upload_image_when_answer_is_none = True
send_log = False
deserialized_structured_output_caused_by_illusions = True
random_offset = True
random_offset_max = 10
red_dot_offset = 20
```

`max_output` 的含义变更为“每条消息最大字符数”，不再截断总回复。
