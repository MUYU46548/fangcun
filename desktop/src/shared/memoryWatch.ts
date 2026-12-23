/**
 * 记忆巡检（2026-12-01 · 11-29 第 7 条后半）
 *
 * 两个问题，两个纯函数，都不写盘、不合并：
 *
 *   ① **弱相关**：同一作用域 + 同一类型里，文案重合 18%–45% 的条目。
 *      45% 以上已经是「删重候选」（`memoryMerge.planMerges` 管）；18% 以下基本是
 *      同一类词的巧合。中间这段既不该自动合并，也不该消失在雷达外 ——
 *      它们常常是「同一件事的两次记录」，需要人看一眼再决定合不合。
 *
 *   ② **疑似复发**：新记录的「事故」和已有的「纪律 / 教训 / 事故」撞车时，
 *      提示「这条旧教训可能没被遵守」。这是“监督”的落点：
 *      不靠每天扫全库喊话，只在**新事故出现**、且旧条目确实相像时提示。
 *
 * 判据都是可解释的：给出重合比例与共同词，不做“模型觉得像”。
 */

import { overlapCoefficient } from './memoryMerge'
import { tokenize } from './memoryRank'

export interface WatchEntry {
  id: string
  file?: string
  kind: string
  claim: string
  /** `formatScope()` 的结果：world / topic:x / file:y / session:z */
  scope?: string
  project?: string
  tags?: string[]
  importance?: number
  status?: string
}

export interface WeakPair {
  a: { id: string; file?: string; claim: string }
  b: { id: string; file?: string; claim: string }
  scope: string
  kind: string
  overlap: number
  /** 共同词（最多 6 个，给“为什么像”一个可核对的理由） */
  shared: string[]
}

export interface RecurrenceHit {
  id: string
  file?: string
  kind: string
  claim: string
  overlap: number
  importance: number
  shared: string[]
}

export interface WeakPairOpts {
  /** 低于它不算（默认 0.18） */
  min?: number
  /** 到它就算“删重候选”，不再重复报（默认 0.45） */
  max?: number
  /** 最多几组（默认 8） */
  limit?: number
  /** 至少几个共同词（默认 3；只有一个“不要”不算） */
  minShared?: number
}

export interface RecurrenceOpts {
  /** 文案重合门槛（默认 0.2） */
  min?: number
  /** 标签命中几个才算（默认 2） */
  minTags?: number
  /** 最多几条（默认 3） */
  limit?: number
}

/** 太泛的二字词：撞上它们不代表同一件事 */
const COMMON = new Set([
  '这个', '那个', '就是', '不要', '可以', '没有', '一个', '什么', '自己', '现在',
  '还是', '已经', '因为', '所以', '但是', '如果', '不是', '不能', '必须', '需要',
  '时候', '问题', '东西', '事情', '一下', '一次', '然后', '而且', '或者', '以及',
])

function sharedWordsOfSets(A: ReadonlySet<string>, B: ReadonlySet<string>, limit = 6): string[] {
  const out: string[] = []
  for (const t of A) if (B.has(t) && t.length >= 2 && !COMMON.has(t)) out.push(t)
  out.sort((x, y) => y.length - x.length || x.localeCompare(y))
  return out.slice(0, limit)
}

function sharedWords(a: string, b: string, limit = 6): string[] {
  return sharedWordsOfSets(new Set(tokenize(a)), new Set(tokenize(b)), limit)
}

/** 候选对重合系数（与 `overlapCoefficient` 同口径）；直接用预建集合，少造几十万次 Set */
function overlapSets(A: ReadonlySet<string>, B: ReadonlySet<string>): number {
  if (A.size === 0 || B.size === 0) return 0
  let hit = 0
  for (const t of A) if (B.has(t)) hit++
  return hit / Math.min(A.size, B.size)
}

/** 弱相关：同作用域 + 同类型、重合在 [min, max) 之间且共同词足够多 */
export function weakPairs(entries: readonly WatchEntry[], opts: WeakPairOpts = {}): WeakPair[] {
  const min = Number.isFinite(Number(opts.min)) ? Number(opts.min) : 0.18
  const max = Number.isFinite(Number(opts.max)) ? Number(opts.max) : 0.45
  const limit = Number.isFinite(Number(opts.limit)) ? Number(opts.limit) : 8
  const minShared = Number.isFinite(Number(opts.minShared)) ? Number(opts.minShared) : 3
  const groups = new Map<string, Array<{ e: WatchEntry; toks: Set<string> }>>()
  for (const e of entries) {
    if (!e || !String(e.id || '').trim()) continue
    if (e.status && e.status !== '有效') continue
    const key = `${String(e.scope || 'world')}\u0000${String(e.kind || '')}`
    const item = { e, toks: new Set(tokenize(e.claim)) }
    const list = groups.get(key)
    if (list) list.push(item)
    else groups.set(key, [item])
  }
  const out: WeakPair[] = []
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]
        const b = list[j]
        const overlap = overlapSets(a.toks, b.toks)
        if (overlap < min || overlap >= max) continue
        const shared = sharedWordsOfSets(a.toks, b.toks)
        if (shared.length < minShared) continue
        out.push({
          a: { id: a.e.id, file: a.e.file, claim: a.e.claim },
          b: { id: b.e.id, file: b.e.file, claim: b.e.claim },
          scope: String(a.e.scope || 'world'),
          kind: String(a.e.kind || ''),
          overlap,
          shared,
        })
      }
    }
  }
  out.sort((x, y) => y.overlap - x.overlap)
  return out.slice(0, limit)
}

/**
 * 疑似复发：**只对「事故」**生效。旧条只认「纪律 / 教训 / 事故」——
 * 「决定 / 偏好 / 事实」不是“该遵守”的东西，拿它们报复发是错的口径。
 */
export function recurrenceOf(
  target: WatchEntry | null | undefined,
  entries: readonly WatchEntry[],
  opts: RecurrenceOpts = {}
): RecurrenceHit[] {
  if (!target || !String(target.id || '').trim()) return []
  if (String(target.kind || '') !== '事故') return []
  const min = Number.isFinite(Number(opts.min)) ? Number(opts.min) : 0.2
  const minTags = Number.isFinite(Number(opts.minTags)) ? Number(opts.minTags) : 2
  const limit = Number.isFinite(Number(opts.limit)) ? Number(opts.limit) : 3
  const targetTags = new Set((target.tags || []).map((t) => String(t || '').trim()).filter(Boolean))
  const out: RecurrenceHit[] = []
  for (const e of entries) {
    if (!e || e.id === target.id || e.file === target.file) continue
    if (e.status && e.status !== '有效') continue
    if (!['纪律', '教训', '事故'].includes(String(e.kind || ''))) continue
    const overlap = overlapCoefficient(target.claim, e.claim)
    const tagHits = (e.tags || []).filter((t) => targetTags.has(String(t || '').trim())).length
    if (overlap < min && tagHits < minTags) continue
    out.push({
      id: e.id,
      file: e.file,
      kind: String(e.kind || ''),
      claim: e.claim,
      overlap,
      importance: Number(e.importance || 0),
      shared: sharedWords(target.claim, e.claim),
    })
  }
  out.sort((x, y) => (y.importance - x.importance) || (y.overlap - x.overlap))
  return out.slice(0, limit)
}
