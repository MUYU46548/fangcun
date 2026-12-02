/**
 * 外部用量去重（2026-12-02）
 *
 * ## 背景（一次我差点改错的现场）
 *
 * 用户：「方寸的成本统计几乎是坏的，根本抓不准。」
 * 我先看到 DSH 的 `note` 里带 `session=… turn=N cache_read=…`，**假设**它是「会话累计值」，
 * 于是写了「按会话做差」的去重。随后在真数据上核对，发现**假设不成立**：
 *
 *     session=fangcun- turn=6  prompt_tokens=6,067,835
 *     session=fangcun- turn=7  prompt_tokens=1,897,416   ← 比上一轮小
 *
 * turn 之间**非单调**，所以它既不是「逐轮累计」，也没法证明是「增量」。
 * 硬做差会把真实用量算丢，硬相加又可能是重复 —— 两种都是在猜。
 *
 * ## 所以这一层只做「能证明的」
 *
 *  ① 记录里**明写** `mode=delta` → 原样（增量就是增量）；
 *  ② 记录里**明写** `mode=cumulative` → 按会话、按 turn 做差（含跨月、回退按 0）；
 *  ③ **没写 mode** → 看这一会话的 turn 序列是否单调递增：
 *       · 单调 → 才敢当累计做差；
 *       · 非单调（真数据就是这样）→ **一条都不改**，并置 `ambiguous`，
 *         由界面如实说「外部上报语义未声明，总量可能是重复计数」。
 *
 * 一句话：**宁可说"不知道"，也不编一个看起来更小的数。**
 */

export interface UsageRecordLike {
  ts?: string
  origin?: string
  trigger?: string
  note?: string
  mode?: string
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  cache_read_tokens?: number
  [k: string]: unknown
}

export interface DedupeInfo {
  /** 外部上报条数 */
  external: number
  /** 认得出会话号的会话数 */
  sessions: number
  /** 被改写成增量的条数 */
  rewritten: number
  /** 累计值回退的次数（按 0 算） */
  regressions: number
  /** 语义不明、因此**原样保留**的会话数（真数据里通常 > 0） */
  ambiguous: number
  /** 一句话（界面直接显示） */
  note: string
}

export interface DedupeResult<T extends UsageRecordLike> {
  records: T[]
  info: DedupeInfo
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function sessionOf(note: unknown): string {
  const m = /session=([^\s,;]+)/.exec(String(note || ''))
  return m ? m[1] : ''
}

function turnOf(note: unknown): number {
  const m = /turn=(\d+)/.exec(String(note || ''))
  return m ? Number(m[1]) : -1
}

function modeOf(r: UsageRecordLike): 'delta' | 'cumulative' | '' {
  const m = String(r?.mode || '').trim().toLowerCase()
  if (m === 'delta' || m === 'increment') return 'delta'
  if (m === 'cumulative' || m === 'total') return 'cumulative'
  const inNote = /mode=(delta|cumulative)/i.exec(String(r?.note || ''))
  if (inNote) return inNote[1].toLowerCase() === 'delta' ? 'delta' : 'cumulative'
  return ''
}

/** 这一会话按 turn 排序后，总量是否单调不减（容忍 0 次增长） */
function isMonotonic(rows: Array<{ turn: number; total: number }>): boolean {
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].total + 1e-6 < rows[i - 1].total) return false
  }
  return true
}

/**
 * 把「确定是累计值」的外部上报换成增量。永不抛；坏输入按 0。
 */
export function dedupeExternalUsage<T extends UsageRecordLike>(records: T[]): DedupeResult<T> {
  const list = Array.isArray(records) ? records : []
  const out = list.slice()
  const externalIdx: number[] = []
  for (let i = 0; i < out.length; i++) {
    if (String(out[i]?.origin || '') === 'external') externalIdx.push(i)
  }
  if (!externalIdx.length) {
    return { records: out, info: { external: 0, sessions: 0, rewritten: 0, regressions: 0, ambiguous: 0, note: '' } }
  }

  const bySession = new Map<string, Array<{ idx: number; turn: number; ts: string; mode: string; total: number }>>()
  let noSession = 0
  for (const idx of externalIdx) {
    const r = out[idx]
    const s = sessionOf(r.note)
    const t = turnOf(r.note)
    const mode = modeOf(r)
    if (!s || t < 0) { noSession++; continue } // 旧上报器：本来就是增量
    const arr = bySession.get(s) || []
    arr.push({ idx, turn: t, ts: String(r.ts || ''), mode, total: num(r.total_tokens) })
    bySession.set(s, arr)
  }

  let rewritten = 0
  let regressions = 0
  let ambiguous = 0
  for (const [, arr] of bySession) {
    const sorted = arr.slice().sort((a, b) => (a.turn - b.turn) || a.ts.localeCompare(b.ts))
    const explicit = sorted.some((x) => x.mode === 'cumulative')
    const explicitDelta = sorted.every((x) => x.mode === 'delta')
    if (explicitDelta) continue // 明写增量：原样
    // 没写 mode 且非单调 → 语义不明，一条都不改
    if (!explicit && !isMonotonic(sorted.map((x) => ({ turn: x.turn, total: x.total })))) {
      ambiguous++
      continue
    }
    let prev = { prompt: 0, completion: 0, total: 0, cache: 0 }
    for (const { idx } of sorted) {
      const r = out[idx]
      const cur = {
        prompt: num(r.prompt_tokens),
        completion: num(r.completion_tokens),
        total: num(r.total_tokens),
        cache: num(r.cache_read_tokens),
      }
      const delta = {
        prompt: cur.prompt - prev.prompt,
        completion: cur.completion - prev.completion,
        total: cur.total - prev.total,
        cache: cur.cache - prev.cache,
      }
      if (delta.prompt < 0 || delta.completion < 0 || delta.total < 0) regressions++
      const note = String(r.note || '')
      out[idx] = {
        ...r,
        prompt_tokens: Math.max(0, delta.prompt),
        completion_tokens: Math.max(0, delta.completion),
        total_tokens: Math.max(0, delta.total),
        ...(typeof r.cache_read_tokens === 'number' ? { cache_read_tokens: Math.max(0, delta.cache) } : {}),
        note: note ? `${note} · 去重: 累计→增量` : '去重: 累计→增量',
      } as T
      rewritten++
      prev = cur
    }
  }

  const parts: string[] = []
  if (rewritten) parts.push(`累计→增量 ${rewritten} 条 / ${bySession.size} 个会话`)
  if (ambiguous) parts.push(`${ambiguous} 个会话语义未声明（turn 间 token 非单调），原样计入 —— 总量可能重复计数`)
  if (noSession) parts.push(`${noSession} 条旧上报按增量原样计入`)
  if (regressions) parts.push(`${regressions} 次回退按 0 算`)
  const note = parts.length ? '外部上报：' + parts.join('；') : ''

  return {
    records: out,
    info: { external: externalIdx.length, sessions: bySession.size, rewritten, regressions, ambiguous, note },
  }
}
