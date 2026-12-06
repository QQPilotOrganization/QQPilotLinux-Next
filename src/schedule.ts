/** 休息时间表：`1,2,3` 表示本地时间 1/2/3 点休息。 */
export function parseSchedule(schedule: string): number[] {
  const hours = new Set<number>()
  for (const part of String(schedule ?? '').replace(/，/g, ',').split(',')) {
    const value = part.trim()
    if (value === '') continue
    const hour = Number(value)
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) hours.add(hour)
  }
  return [...hours].sort((a, b) => a - b)
}

export function inRestSchedule(schedule: string, now = new Date()): boolean {
  return parseSchedule(schedule).includes(now.getHours())
}
