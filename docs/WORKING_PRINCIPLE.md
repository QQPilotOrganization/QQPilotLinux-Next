# 工作原理

QQPilotLinux-Next 的流程与 Windows 版一致：

> 检测未读 → 打开会话 → 复制/读取聊天内容 → 解析消息 → 调用 LLM 生成回复 →
> 模拟输入发送 → 退出会话

全程不调用 QQ 内部接口、不 Hook 进程、不注入 DLL；只使用窗口截图、鼠标键盘、剪贴板和
可选的 AT-SPI 无障碍树。详细验证数据见[可行性验证](../FEASIBILITY.md)。

## 1. 启动准备

启动时程序会探测当前桌面环境，并选择对应的实现：

| 环境 | 窗口层 | 截图 | 指针 | 键盘 |
| --- | --- | --- | --- | --- |
| X11 | 纯 JS X11 | `maim` | XTEST | XTEST / `xdotool` |
| KDE Plasma Wayland | KWin 脚本 + XWayland 窗口几何 | `spectacle` | XTEST | `kimetra`（uinput） |
| GNOME Wayland | GNOME Window Calls（`MoveResize`） | `gnome-screenshot` | XTEST | `kimetra`（uinput） |
| XWayland 降级 | X11 窗口层 | 按会话类型选择 | XTEST | 按会话类型选择 |
| Xvfb | X11 | `maim` | XTEST | XTEST |

- QQNT Linux 默认是 XWayland 客户端，因此即使合成器是 Wayland，QQ 的窗口几何和指针操作
  仍使用 X 坐标空间；Wayland 下 XTEST 键盘无法送到客户端，所以键盘改走 uinput；
- 默认 `auto_position = True`，会把 QQ 摆到左上角并调整为 `width × height`；
- 启用 `accessibility_tree` 时会探测 AT-SPI，并尝试从 QQ 顶栏读取机器人自己的昵称；
  读不到时沿用 `config.ini` 的 `name`；
- 截图、输入或窗口层缺失时，`npm run check` 和 `log.txt` 会给出具体错误。

## 2. 未读消息检测

### 无障碍树模式

启用 `accessibility_tree` 且 AT-SPI 可用时，优先读取无障碍树：

1. 在会话列表里找未读项；`atdetect = True` 时只挑摘要里带“有人@我”的会话；
2. 有候选时先等待约 500ms 再复检，避免列表动画或瞬时红点误触；
3. 开 `accessibility_direct_action` 时用树里的 Action 打开会话；Action 返回成功但没有真正
   切换时，会校验当前聊天标题并回退到点击会话项；
4. 找不到未读就进入空闲等待。

### 截图模式

AT-SPI 不可用、未启用或读取失败时会退回纯视觉模式：

1. 截取 QQ 窗口，裁剪聊天列表区域（`atdetect = True` 时是左侧 @ 区域）；
2. 以启动时的画面为基线做差分，并结合 Windows 版的精确红色 `RGB(247,76,48)` 和连通域
   找“小红点”；
3. 点击前等待约 500ms 再次截图确认红点仍在同一位置；
4. 点击红点位置，等待会话打开；红点点击只向左上方向使用 `red_dot_offset` 偏移。

`scan_existing` 决定启动时是否处理已经存在的红点/未读；关闭时先建立基线，只处理之后新出现的。
`--scan-existing` / `--no-scan-existing` 可覆盖本次运行的行为。

## 3. 读取聊天内容

### 普通模式：框选 + 复制

1. 清空剪贴板，防止框选失败时读到上一轮的旧内容；
2. 截取当前 QQ 窗口，按 2240×1260 基准的相对布局计算坐标；
3. 从最后一条可见消息行内开始框选：
   - 无障碍树可用时，取最后一条可见 `ml-item` 行内的位置；
   - 读不到树时回退到布局坐标；
   - 终点固定在窗口顶部，用来触发 QQ 自动向上滚动，把更早的消息也选入；
   - 按住鼠标的时长由 `scroll` 控制；
4. 触发复制：
   - 无障碍树可用时，在 `forward-ops` 里找“复制”按钮并调用 Action；
   - 否则用 `copy.png` 做多尺度模板匹配，失败后走连通域点击；
   - 再失败时按 `tab_times` 次 Tab + Enter，最后尝试 Ctrl+C；
5. 读取剪贴板文本并解析。

聊天文本按 `用户名: 时间` 的消息头解析，支持 `YYYY-MM-DD HH:mm:ss`（Linux QQ 常见）和
`MM-dd HH:mm:ss`（Windows QQ 常见）两种时间格式。示例：

```text
Username: 11-01 08:12:19
普通文字

aaaaaaaaaaa: 11-25 08:10:36
[图片]
还有这张图
```

解析后每条消息包含用户名、时间、内容、是否为“自己发的”以及 `imagePaths`。`<img src="...">`
形式的图片路径会被提取；但 Linux QQ 的复制结果目前通常是 `[图片]` 占位符，拿不到本地图片
路径（见[能力与限制](LIMITS.md#入站图片和表情)）。

### 快速模式：AT-SPI 直接读取

`accessibility_fast_mode = True` 时不框选、不复制，直接读取无障碍树里当前可见的消息：

- 读取 `ml-item` 的发送者、内容、时间和是否自己发送；
- 只包含**当前可见的文本消息**；图片、语音、非文本消息和滚出可见区域的历史消息会被忽略；
- 不需要 `scroll` / `tab_times`，速度更快，但对“更多历史消息”和媒体内容无能为力；
- 修改该选项后需要停止、保存并重新启动机器人才会生效。

### 尽力提供真实用户名

`accessibility_best_effort_usernames = True` 时，框选复制前后各读取一次 AT-SPI 消息列表，
按文本内容把复制结果里的显示名匹配成树里的真实用户名：

- “文字 → 用户名”对应表保存在内存中，容量 3000，超出后淘汰最早插入的键；
- 只在本次运行中有效，不写入磁盘；
- 无法匹配的消息仍保留复制结果中的显示名。

### 读取后处理

- 机器人自己发出的消息会标记为 `ownByMyself`；无障碍模式下会优先用 QQ 顶栏的真实昵称；
  另外会记住最近 20 条机器人发送过的回复，用于纠正复制结果里被识别错的“自己”消息；
- 读取失败时默认重试两次，每次间隔约 1.2 秒；快速模式读不到文本会直接报错；
- 读取成功后，在无障碍模式且启用 `accessibility_add_chat_name` 时，会把当前聊天名称
  追加到系统提示词末尾。

## 4. 生成回复

- 每条消息转换成 `[time]`、`[username]`、`[content]` 包装的文本；自己发的消息作为
  `assistant`，其他人发的消息作为 `user`；
- `server_url` 选择内置 Jaccard、Ollama 或 OpenAI 兼容接口之一，不做多后端回退；
- 视觉模型可以接收用户消息里的图片；`maximagecount` 限制图片数量；
- 解析出的 token 用量会累加到 `tokencount.txt` 和设置页状态；
- 请求格式、附件和 token 细节见 [Chat Completion 兼容接口](CCAPI.md)；
- `deserialized_structured_output_caused_by_illusions = True` 时，若回复开头是
  `[time]` / `[username]` / `[content]`，只取 `[content]` 段发送。

## 5. 发送回复

1. 把 QQ 置前并点击输入框（无障碍可用时尝试直接触发发送按钮）；
2. 文本通过剪贴板写入并 `Ctrl+V` 粘贴；多行文本在行间按 Enter；
3. 如果开启 `simulate_output_speed`，逐字粘贴；空格用真实空格键，避免 QQ 忽略单空格粘贴；
4. 最后一步发送：
   - 无障碍模式优先触发 `.send-msg` 发送按钮；
   - 失败或未启用时模拟 `Ctrl+Enter`；
5. 按 `max_output` 把回复切成多条消息逐条发送，`sleep` 控制文字发送后的额外等待；
6. 处理模型附件：
   - 图片：写入 `image/png` 剪贴板，`Ctrl+V` 后 `Ctrl+Enter`；
   - 文件/音频：写入 `text/uri-list` 剪贴板，`Ctrl+V` 后在“发送给…”确认框按 Enter；
7. 如果 `withimage = True`，按 `sendimagepossibility` 从 `Images/` 随机发图；空回答的
   特殊规则见[各配置项用法](OPTIONS.md)；
8. 发送完成后点击第一个会话项，反复确认是否已离开会话，回到聊天列表。

因此 QQ 设置必须把发送快捷键设为 **Ctrl+Enter**；使用无障碍发送按钮时该快捷键仍然需要
作为回退路径。

## 6. 循环、休息时间表与更新检查

- 每轮处理完后如果没有消息，等待 `interval_ms` 后重试；
- `autofocusing = True` 时每轮开始都会把 QQ 置前；
- `rest_schedule` 命中本地时间的某个整点时暂停约 60 秒；
- 启动时会后台检查 GitHub Release，只提示、不自动下载；`update_check_url` 留空则禁用。

## 坐标与缩放

坐标布局以旧版 Linux 的 2240×1260 为基准，使用相对值再按当前 QQ 窗口的实际矩形缩放，
因此不写死 1285×720。不同窗口或合成器的坐标单位不同：

- X11 / XWayland 的窗口几何是 root 物理像素；
- KDE KWin 的 `frameGeometry` 和 GNOME Window Calls 使用逻辑像素；
- 合成器截图可能是物理像素，裁剪时用 `pixelScale` 换算。

Wayland 没有后台/遮挡截图能力；QQ 必须保持可见。GNOME 顶栏会覆盖顶部约 29 逻辑像素，
`wmctrl` 可能被夹到最小尺寸，此时应使用 Window Calls 的 `MoveResize`。更详细的坐标模型
和踩坑记录见 [FEASIBILITY.md](../FEASIBILITY.md)。
