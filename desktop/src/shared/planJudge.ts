/**
 * 规划判定器（2026-12-17 · 用户：“把黑箱的临时发挥变成可控的有边界可追溯可审视的工程系统”）
 *
 * 纯函数、确定性、不调模型：只从方寸自己的卡数据算三件事——
 *   · 该砍：没人碰 / 没判据 / 标题重复 / 驳回没判据（逐条带理由）
 *   · 候选：剩下带判据的卡，按“高优先 > 卡得久”排，摆出来给人挑，不替人决定
 *   · 怎么验：每条候选的判据原文
 * 外加收敛账：未结 / 新增 / 关闭 / 净减 / 回潮 / 拖最久。
 *
 * 口径与只读脚本一致（`scripts/plan.py`、`scripts/converge.py`）：
 *   - 未结 = 状态不是“完成”“已取消”；
 *   - 判据 = 正文里带 cmd / num / str / file 前缀的行；
 *   - 时间认 ISO 字符串，也认 10 位秒 / 13 位毫秒时间戳。
 *
 * 这里不写任何文件、不读盘：调用方（planning.ts）喂卡进来。
 */

import { isFrozenTask } from './frozen'

export interface PlanJudgeCard {
  id: string
  title: string
  status: string
  priority: string
  /** 标签（冻结判定只认保留标签 `冻结`；见 shared/frozen.ts） */
  tags?: string[]
  /** 原始更新时间（ISO 或时间戳字符串） */
  updated: string
  /** 原始创建时间 */
  created: string
  /** 正文里抽出来的判据行 */
  criteria: string[]
  /** 是否有驳回理由 */
  rejected: boolean
}

export interface PlanJudgeCut {
  id: string
  title: string
  priority: string
  reasons: string[]
  ageDays: number | null
  criteriaCount: number
}

export interface PlanJudgeCandidate {
  id: string
  title: string
  priority: string
  criteria: string[]
  updated: string
  ageDays: number | null
}

export interface PlanJudgeOldest {
  id: string
  title: string
  ageDays: number | null
}

export interface PlanJudgeResult {
  generatedAt: string
  /** 参与判定的未结卡数 */
  total: number
  staleDays: number
  cutCount: number
  cut: PlanJudgeCut[]
  cutByReason: { noTime: number; stale: number; noCriteria: number; duplicate: number }
  /** 候选总数（top 之外还有多少） */
  candidateTotal: number
  candidates: PlanJudgeCandidate[]
  oldest: PlanJudgeOldest[]
}

export interface ConvergenceResult {
  windowDays: number
  since: string
  open: number
  added: number
  closed: number
  /** 关闭 − 新增；负数 = 在后退 */
  net: number
  /** 被驳回重做（驳回理由非空 且 更新落在窗口内） */
  recurrence: number
  recurrenceIds: string[]
  oldest: PlanJudgeOldest[]
}

export const PLAN_DONE_STATUSES = ['完成', '已取消'] as const
const JUDGE_RE = /(cmd|num|str|file)\s*[:：]/
const PRIO_RANK: Record<string, number> = { 高: 0, 中: 1, 低: 2 }

/** 从卡正文里抽出判据行（原文，去首尾空白；同一行只算一次；最多 8 条） */
export function extractPlanCriteria(body: unknown): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of String(body || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || seen.has(line)) continue
    if (!JUDGE_RE.test(line)) continue
    seen.add(line)
    out.push(line)
    if (out.length >= 8) break
  }
  return out
}

/** 标题归一：去空白、连字符/破折号/冒号/括号，转小写（判重用） */
export function normalizePlanTitle(title: unknown): string {
  return String(title || '').replace(/[\s\-—_·:：()（）[\]【】]/g, '').toLowerCase()
}

/** 解析时间（ISO 字符串 / 10 位秒 / 13 位毫秒）；认不出返回 null */
export function parseJudgeTime(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const s = String(value).trim().replace(/^['"]|['"]$/g, '')
  if (!s) return null
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s)
    return n < 1e12 ? n * 1000 : n
  }
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

function ageDaysOf(ms: number | null, nowMs: number): number | null {
  if (ms === null) return null
  return Math.max(0, Math.floor((nowMs - ms) / 86400000))
}

function isOpenStatus(status: string): boolean {
  return !(PLAN_DONE_STATUSES as readonly string[]).includes(String(status || '').trim())
}

function isoOf(ms: number): string {
  return new Date(ms).toISOString()
}

export interface PlanJudgeOptions {
  /** 多少天没动算“没人碰”，默认 30 */
  staleDays?: number
  /** 注入时间（测试用），默认 now */
  now?: Date
  /** 候选最多列多少条，默认 10 */
  top?: number
}

/**
 * 判定器：该砍 / 候选 / 怎么验 / 拖最久。
 * 输入应只含未结卡（调用方先滤掉完成/已取消；这里再兜一层）。
 */
export function computePlanJudge(cards: readonly PlanJudgeCard[], opts: PlanJudgeOptions = {}): PlanJudgeResult {
  const nowMs = (opts.now ? opts.now.getTime() : Date.now())
  const staleDays = Math.max(1, Math.floor(opts.staleDays || 30))
  const top = Math.max(1, Math.floor(opts.top || 10))
  // 冻结卡留在看板/搜索里，但不算“可执行未结”：不进该砍/候选/拖最久。
  const open = cards.filter((c) => isOpenStatus(c.status) && !isFrozenTask(c))

  const titleCount = new Map<string, number>()
  for (const c of open) {
    const k = normalizePlanTitle(c.title)
    if (!k) continue
    titleCount.set(k, (titleCount.get(k) || 0) + 1)
  }

  const cut: PlanJudgeCut[] = []
  const keep: PlanJudgeCandidate[] = []
  const cutByReason = { noTime: 0, stale: 0, noCriteria: 0, duplicate: 0 }

  for (const c of open) {
    const updatedMs = parseJudgeTime(c.updated)
    const createdMs = parseJudgeTime(c.created)
    const ageDays = ageDaysOf(updatedMs, nowMs)
    const criteria = Array.isArray(c.criteria) ? c.criteria.filter((x) => String(x || '').trim()) : []
    const reasons: string[] = []
    if (updatedMs === null) { reasons.push('没有更新时间（不知道停在哪）'); cutByReason.noTime++ }
    else if (ageDays !== null && ageDays > staleDays) { reasons.push(ageDays + ' 天没人碰'); cutByReason.stale++ }
    if (criteria.length === 0) { reasons.push('没有判据（cmd/num/str/file 一条都没有）'); cutByReason.noCriteria++ }
    if (c.rejected && criteria.length === 0) reasons.push('驳回过、也没判据')
    const nk = normalizePlanTitle(c.title)
    if (nk && (titleCount.get(nk) || 0) > 1) { reasons.push('标题跟另一张重复'); cutByReason.duplicate++ }

    if (reasons.length) {
      cut.push({ id: c.id, title: c.title, priority: String(c.priority || ''), reasons, ageDays, criteriaCount: criteria.length })
    } else {
      keep.push({
        id: c.id, title: c.title, priority: String(c.priority || ''), criteria,
        updated: updatedMs !== null ? isoOf(updatedMs) : String(c.updated || ''),
        ageDays: ageDaysOf(updatedMs !== null ? updatedMs : createdMs, nowMs),
      })
    }
  }

  cut.sort((a, b) => {
    // 没有时间（ageDays=null）的排最后：不知道停了多久，不能冒充“最久”
    const aa = a.ageDays === null ? -1 : a.ageDays
    const bb = b.ageDays === null ? -1 : b.ageDays
    return bb - aa || String(a.id).localeCompare(String(b.id))
  })
  // 排序只负责把候选摆齐：高优先在前，其次卡得久的在前。做哪件由人点一句（plan.py 第一版的教训）。
  keep.sort((a, b) => {
    const pa = PRIO_RANK[a.priority] ?? 1.5
    const pb = PRIO_RANK[b.priority] ?? 1.5
    if (pa !== pb) return pa - pb
    const ta = parseJudgeTime(a.updated) ?? Number.MAX_SAFE_INTEGER
    const tb = parseJudgeTime(b.updated) ?? Number.MAX_SAFE_INTEGER
    return ta - tb || String(a.id).localeCompare(String(b.id))
  })

  const oldest = [...open].map((c) => {
    const ms = parseJudgeTime(c.updated) ?? parseJudgeTime(c.created)
    return { id: c.id, title: c.title, ageDays: ageDaysOf(ms, nowMs) }
  }).sort((a, b) => {
    const aa = a.ageDays === null ? -1 : a.ageDays
    const bb = b.ageDays === null ? -1 : b.ageDays
    return bb - aa
  }).slice(0, 5)

  return {
    generatedAt: isoOf(nowMs),
    total: open.length,
    staleDays,
    cutCount: cut.length,
    cut,
    cutByReason,
    candidateTotal: keep.length,
    candidates: keep.slice(0, top),
    oldest,
  }
}

export interface ConvergenceOptions {
  /** 窗口天数，默认 7 */
  windowDays?: number
  now?: Date
}

/**
 * 收敛账：未结 / 新增 / 关闭 / 净减 / 回潮 / 拖最久（与 scripts/converge.py 同口径）。
 * 输入需要包含窗口内已关闭的卡（调用方传全量卡，不只未结）。
 */
export function computeConvergence(cards: readonly PlanJudgeCard[], opts: ConvergenceOptions = {}): ConvergenceResult {
  const nowMs = (opts.now ? opts.now.getTime() : Date.now())
  const windowDays = Math.max(1, Math.floor(opts.windowDays || 7))
  const sinceMs = nowMs - windowDays * 86400000
  const inWindow = (ms: number | null) => ms !== null && ms >= sinceMs && ms <= nowMs

  let open = 0
  let added = 0
  let closed = 0
  let recurrence = 0
  const recurrenceIds: string[] = []
  const openRows: { id: string; title: string; updatedMs: number | null; createdMs: number | null }[] = []

  for (const c of cards) {
    // 冻结不是完成/取消，也不是“关闭”：四条账都不计它，免得解冻后假装净减。
    if (isFrozenTask(c)) continue
    const updatedMs = parseJudgeTime(c.updated)
    const createdMs = parseJudgeTime(c.created)
    const openNow = isOpenStatus(c.status)
    if (openNow) {
      open++
      openRows.push({ id: c.id, title: c.title, updatedMs, createdMs })
    } else if (inWindow(updatedMs)) {
      closed++
    }
    if (inWindow(createdMs)) added++
    if (c.rejected && inWindow(updatedMs)) { recurrence++; recurrenceIds.push(c.id) }
  }

  const oldest = openRows.map((r) => ({
    id: r.id, title: r.title,
    ageDays: ageDaysOf(r.updatedMs !== null ? r.updatedMs : r.createdMs, nowMs),
  })).sort((a, b) => {
    const aa = a.ageDays === null ? -1 : a.ageDays
    const bb = b.ageDays === null ? -1 : b.ageDays
    return bb - aa
  }).slice(0, 5)

  return {
    windowDays,
    since: isoOf(sinceMs),
    open,
    added,
    closed,
    net: closed - added,
    recurrence,
    recurrenceIds: recurrenceIds.slice(0, 20),
    oldest,
  }
}
