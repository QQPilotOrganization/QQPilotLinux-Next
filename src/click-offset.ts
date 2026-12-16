/**
 * 点击随机偏移（对齐 Windows QQPilot 的 `GUIOperation.random_offset`）。
 *
 *   · 普通点击：以目标点为中心，上下左右各最多偏移 max 像素；
 *   · 红点点击：只向左上偏移，最多 redDot 像素（红点在列表项角上，
 *     向左上偏仍落在同一项里）；
 *   · 模板匹配得到的坐标（如复制按钮）不偏移，避免点出小图标。
 *
 * 所有坐标都会被截断到 0 以上，与 Windows 版一致。
 */

export interface ClickOffsetSettings {
  enabled: boolean
  /** 普通点击的偏移像素上限（Windows `random_offset_max`）。 */
  max: number
  /** 红点点击的偏移像素上限（Windows `red_dot_offset`）。 */
  redDot: number
}

export type ClickMode = 'normal' | 'precise' | 'redDot'

export interface ClickPoint {
  x: number
  y: number
}

/** 对齐 Windows 的 `offset_max`：u8 范围，0 表示不偏移。 */
function offsetMax(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(255, Math.round(value)))
}

/** 单轴：在 `[value - minus, value + plus]` 里均匀取一个整数。 */
function offsetAxis(value: number, minus: number, plus: number, random: () => number): number {
  const span = minus + plus
  if (span <= 0) return value
  const delta = Math.min(span, Math.floor(random() * (span + 1)))
  return Math.max(0, value - minus + delta)
}

export function applyClickOffset(
  point: ClickPoint,
  settings: ClickOffsetSettings,
  mode: ClickMode = 'normal',
  random: () => number = Math.random
): ClickPoint {
  if (!settings.enabled || mode === 'precise') return { x: point.x, y: point.y }
  const max = offsetMax(settings.max)
  const redDot = offsetMax(settings.redDot)
  // 红点只往左上：x/y 都是 [-redDot, 0]。
  const minus = mode === 'redDot' ? redDot : max
  const plus = mode === 'redDot' ? 0 : max
  return {
    x: offsetAxis(point.x, minus, plus, random),
    y: offsetAxis(point.y, minus, plus, random)
  }
}
