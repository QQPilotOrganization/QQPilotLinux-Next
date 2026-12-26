/**
 * 解析 LLM 幻觉导致的结构化输出（对齐 Windows `qqpilot5/src/hallucination_guard.rs`）。
 *
 * 只当回复（跳过开头空行）的第一行就是 `[time]` / `[username]` / `[content]`
 * 之一时才按结构化格式解析并只取 `[content]` 段；普通回复里提到这些标记
 * （例如示例代码）不会被误截取。
 */

type Field = 'time' | 'username' | 'content'

interface HeaderLine {
  key: Field
  after: string
}

function parseHeaderLine(line: string): HeaderLine | null {
  const trimmed = line.trimStart()
  if (!trimmed.startsWith('[')) return null
  const rest = trimmed.slice(1)
  const end = rest.indexOf(']')
  if (end === -1) return null
  const key = rest.slice(0, end).trim().toLowerCase()
  if (key !== 'time' && key !== 'username' && key !== 'content') return null
  return { key, after: rest.slice(end + 1) }
}

function flushSection(
  key: Field | null,
  buffer: { text: string },
  contents: string[]
): void {
  if (key === 'content') {
    const text = buffer.text.trim()
    if (text !== '') contents.push(text)
  }
  buffer.text = ''
}

function extractContents(input: string): string[] {
  const contents: string[] = []
  let currentKey: Field | null = null
  const buffer = { text: '' }
  for (const line of input.split(/\r\n|\n/)) {
    const header = parseHeaderLine(line)
    if (header !== null) {
      flushSection(currentKey, buffer, contents)
      currentKey = header.key
      const after = header.after.trimStart()
      if (after !== '') {
        buffer.text += `${after}\n`
      }
    } else if (currentKey !== null) {
      buffer.text += `${line}\n`
    }
  }
  flushSection(currentKey, buffer, contents)
  return contents
}

/** 跳过开头的空行后，第一行是不是已知的结构化字段。 */
function startsWithKnownMarker(input: string): boolean {
  const first = input.split(/\r\n|\n/).find((line) => line.trim() !== '')
  return first !== undefined && parseHeaderLine(first) !== null
}

/**
 * 业务上只取 content：
 *   · 开头不是已知标记：整段原样返回（只去掉首尾空白）；
 *   · 有 `[content]` 标记且内容非空：用标记里的内容（重复则拼接）；
 *   · 有已知标记但没解析出 content：整段原样返回，避免把回答整个丢掉。
 */
export function extractContent(input: string): string {
  if (!startsWithKnownMarker(input)) {
    return input.trim()
  }
  const sections = extractContents(input)
  if (sections.length > 0) {
    // 重复的 content 默认全部拼接，与 Windows 版一致。
    return sections.join('\n')
  }
  return input
}
