/**
 * QQ 窗口内的相对坐标。
 *
 * 数值来自 QQPilotLinux `positions.py`（原始基准 2240×1260），
 * 但这里不再假设窗口一定是 1285×720：按**当前窗口在截图上的实际矩形**
 * 等比缩放，因此 X11/Plasma 的物理像素、GNOME 分数缩放的截图像素都能用。
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** positions.py 的 DEFAULT_SIZE。 */
const BASE = { width: 2240, height: 1260 }

/** 绝对坐标（基于 2240×1260），用于换算成相对值。 */
const ABS = {
  chatList: [105, 154, 410, 1209],
  conversation: [421, 163, 2217, 897],
  sendButton: [2023, 1167, 2205, 1246],
  commentSection: [427, 1028, 429, 1030],
  exitConversation: [367, 228, 398, 261],
  sendImage: [663, 917, 707, 961],
  copyButton: [1698, 1028, 1750, 1073],
  copyButtonPossible: [640, 910, 1923, 1260],
  recordingAudioPossible: [579, 849, 996, 995],
  atPlace: [108, 160, 273, 1259],
  uploadImagePossible: [546, 885, 1330, 1073]
} as const

/**
 * 框选终点（对齐 Windows 的 `END_DRAGGING_ABSOLUTE_POSITION = (435, 0)`）。
 * 终点必须抬到窗口最顶部，框选时 QQ 才会自动向上滚动并选入更早的消息。
 */
const DRAG_END = { x: 435, y: 0 } as const

function rel(value: number, total: number): number {
  return value / total
}

function relRect(values: readonly [number, number, number, number]): Rect {
  return {
    x: rel(values[0], BASE.width),
    y: rel(values[1], BASE.height),
    width: rel(values[2] - values[0], BASE.width),
    height: rel(values[3] - values[1], BASE.height)
  }
}

export class QQLayout {
  constructor(public readonly window: Rect) {}

  private rect(relative: Rect): Rect {
    return {
      x: Math.round(this.window.x + relative.x * this.window.width),
      y: Math.round(this.window.y + relative.y * this.window.height),
      width: Math.max(1, Math.round(relative.width * this.window.width)),
      height: Math.max(1, Math.round(relative.height * this.window.height))
    }
  }

  get chatList(): Rect {
    return this.rect(relRect(ABS.chatList))
  }

  get conversation(): Rect {
    return this.rect(relRect(ABS.conversation))
  }

  get sendButton(): Rect {
    return this.rect(relRect(ABS.sendButton))
  }

  get sendImage(): Rect {
    return this.rect(relRect(ABS.sendImage))
  }

  get copyButton(): Rect {
    return this.rect(relRect(ABS.copyButton))
  }

  /** Windows `copy_button_possible`：复制按钮/多选工具栏的大致区域。 */
  get copyButtonPossible(): Rect {
    return this.rect(relRect(ABS.copyButtonPossible))
  }

  /** Windows `recording_audio_possible`（仅 remote_audios 时使用）。 */
  get recordingAudioPossible(): Rect {
    return this.rect(relRect(ABS.recordingAudioPossible))
  }

  get uploadImagePossible(): Rect {
    return this.rect(relRect(ABS.uploadImagePossible))
  }

  get atPlace(): Rect {
    return this.rect(relRect(ABS.atPlace))
  }

  get conversationCenter(): Point {
    const rect = this.conversation
    return { x: rect.x + Math.round(rect.width / 2), y: rect.y + Math.round(rect.height / 2) }
  }

  /**
   * 输入框点击点。旧版 commentSection 是 2×2 的左上角锚点，
   * 直接点它容易落在聊天区左边界；这里用输入框区域内的经验中心。
   */
  get inputPoint(): Point {
    return {
      x: Math.round(this.window.x + this.window.width * 0.55),
      y: Math.round(this.window.y + this.window.height * 0.87)
    }
  }

  /** 聊天列表第一个会话（用于发送后退出会话/回到列表）。 */
  get firstChat(): Point {
    const rect = this.chatList
    return {
      x: rect.x + Math.round(rect.width * 0.5),
      y: rect.y + Math.round(rect.height * 0.10)
    }
  }

  /** 框选起点：会话区右下角、最后一条消息内部（不要落到输入框/空白）。 */
  get dragStart(): Point {
    const rect = this.conversation
    return {
      x: rect.x + Math.round(rect.width - this.window.width * 0.10),
      y: rect.y + Math.round(rect.height - this.window.height * 0.05)
    }
  }

  /** 框选终点：窗口顶部偏左，让消息列表自动向上滚动以框选更早的消息。 */
  get dragEnd(): Point {
    return {
      x: Math.round(this.window.x + (DRAG_END.x / BASE.width) * this.window.width),
      y: this.window.y + Math.round((DRAG_END.y / BASE.height) * this.window.height)
    }
  }
}
