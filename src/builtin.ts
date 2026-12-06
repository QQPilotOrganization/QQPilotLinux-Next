/**
 * 内置模型：字符集合 Jaccard 相似度问答。
 *
 * 对齐 Windows 版 `qqpilot5/src/tiny_lang_jaccard.rs` 和
 * QQPilotLinux `TinyLangJaccard.py`：
 *   · 数据集是 `{"问题": "答案"}` 的 JSON；
 *   · 相似度 = 字符集合交集 / 并集；
 *   · 打平时保留 JSON 中的先后顺序（严格大于才更新）。
 *
 * 默认使用 Windows 版本的 `data/datasetTiny.json`；可在配置里用
 * `dataset_path` 指向别的数据集。
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export class TinyLangJaccard {
  private readonly qaPairs = new Map<string, string>()
  private readonly questions: string[] = []

  private constructor(pairs: Array<[string, string]>) {
    for (const [question, answer] of pairs) {
      this.qaPairs.set(question, answer)
      this.questions.push(question)
    }
  }

  static load(file: string): TinyLangJaccard {
    const absolute = path.resolve(file)
    if (!fs.existsSync(absolute)) throw new Error(`内置模型数据集不存在：${absolute}`)
    const raw = JSON.parse(fs.readFileSync(absolute, 'utf8')) as unknown
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`内置模型数据集必须是 {"问题":"答案"} 对象：${absolute}`)
    }
    const pairs: Array<[string, string]> = []
    for (const [question, answer] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof answer !== 'string') throw new Error(`内置模型数据集答案不是字符串：${question}`)
      pairs.push([question, answer])
    }
    return new TinyLangJaccard(pairs)
  }

  get size(): number {
    return this.questions.length
  }

  /** 返回最相似问题的答案；空数据集返回 null。 */
  answer(question: string): string | null {
    if (this.questions.length === 0) return null
    let best = this.questions[0]!
    let bestSimilarity = -1
    for (const candidate of this.questions) {
      const similarity = jaccardSimilarity(question, candidate)
      if (similarity > bestSimilarity) {
        bestSimilarity = similarity
        best = candidate
      }
    }
    return this.qaPairs.get(best) ?? null
  }
}

export function jaccardSimilarity(left: string, right: string): number {
  if (left === '' && right === '') return 1
  if (left === '' || right === '') return 0
  const a = new Set([...left])
  const b = new Set([...right])
  let intersection = 0
  for (const value of a) if (b.has(value)) intersection += 1
  const union = a.size + b.size - intersection
  return union === 0 ? 0 : intersection / union
}

/** 默认数据集位置：项目内 data/datasetTiny.json（Windows 版本）。 */
export function defaultDatasetPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(here, '..', 'data', 'datasetTiny.json'),
    path.resolve(process.cwd(), 'data', 'datasetTiny.json'),
    path.resolve(process.cwd(), 'datasetTiny.json')
  ]
  return candidates.find((file) => fs.existsSync(file)) ?? candidates[0]!
}
