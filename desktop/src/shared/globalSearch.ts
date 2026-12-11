/**
 * 全局搜索（跨源：卡 / 日志 / 记忆 / 决策）—— 纯函数，零依赖（2026-12-11）
 *
 * 为什么单独一层纯函数：口径必须能在纯 Node 里验（见 scripts/test/e2e-global-search.cjs）。
 * 取数在 services/globalSearch.ts（要碰磁盘），这里只管“命中与排序”，不碰 fs / electron。
 *
 * 三条硬口径（都是踩过同类坑之后定的）：
 *   ① **空查询返回空**，不许把“打开面板”当成“列出全库”。全库列表已有四个页签各管一摊，
 *      这里再造一份只会让人以为“方寸有两套数据”。
 *   ② **多词按 AND**：所有词都出现才算命中。用户一次输入两三个词是常态，
 *      OR 会把噪音灌满，还不如让他多打一个字。
 *   ③ **不引分词器**（零依赖红线）：中文按整串匹配 + 单字回退 ——“规划产物”命中“规划产物”，
 *      输入“规划”也命中，这就是要的效果；不为了“更聪明”拉一个分词库进来。
 */
export type SearchKind = 'task' | 'log' | 'memory' | 'decision'

/** 固定顺序：界面按这个顺序出分组，别让“哪个源先命中”决定排布 */
export const SEARCH_KINDS: SearchKind[] = ['task', 'log', 'memory', 'decision']

export const SEARCH_LABEL: Record<SearchKind, string> = {
  task: '卡',
  log: '日志',
  memory: '记忆',
  decision: '决策',
}

/** 取数层交进来的原始条目（text = 可搜的全部正文，title 单独给是为了加权） */
export interface SearchSource {
  kind: SearchKind
  id: string
  title: string
  text: string
  status?: string
  project?: string
  date?: string
}

export interface SearchHit {
  kind: SearchKind
  id: string
  title: string
  /** 命中处上下文（原始文本，不加高亮标记 —— 界面自己按 query 切，避免 HTML 注入） */
  snippet: string
  status: string
  project: string
  date: string
  score: number
}

export interface SearchGroup {
  kind: SearchKind
  label: string
  hits: SearchHit[]
  /** 这一组命中的总数（截断前）—— 界面上要说“共 N 条，只给前 M 条” */
  total: number
}

export interface SearchResult {
  query: string
  groups: SearchGroup[]
  /** 截断前四组命中的总条数 */
  total: number
  truncated: boolean
}

export const EMPTY_RESULT: SearchResult = { query: '', groups: [], total: 0, truncated: false }

/** 词上限：再多就是用户把整段话贴进来，那不是搜索 */
const MAX_TERMS = 8

export function splitTerms(q: string): string[] {
  const raw = String(q || '').trim().toLowerCase()
  if (!raw) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const w of raw.split(/\s+/)) {
    if (!w) continue
    if (seen.has(w)) continue
    seen.add(w)
    out.push(w)
    if (out.length >= MAX_TERMS) break
  }
  return out
}

/** “还在动”的状态给一点加成：搜到一个已完成的和一个进行中的，用户多半要找后者 */
const ACTIVE_BONUS: Record<string, number> = {
  进行中: 6,
  待验收: 6,
  待审批: 4,
  待办: 2,
}

/**
 * 打分。返回 0 = 不命中（**0 分条目不许出现在结果里**）。
 * 权重是经验值，不是科学：标题命中远重于正文，位置越靠前越相关，短标题更精确。
 */
export function scoreOf(src: SearchSource, terms: string[]): number {
  if (!terms.length) return 0
  const title = String(src.title || '')
  const body = String(src.text || '')
  const lowerTitle = title.toLowerCase()
  const lowerBody = body.toLowerCase()
  let score = 0
  for (const t of terms) {
    const inTitle = lowerTitle.indexOf(t)
    const inBody = lowerBody.indexOf(t)
    if (inTitle < 0 && inBody < 0) return 0 // AND：任一词没出现就不算命中
    if (inTitle >= 0) {
      score += 40
      if (inTitle === 0) score += 8
    }
    if (inBody >= 0) {
      score += 10
      // 越靠前越相关，但只给最多 4 分，避免“正文很长”把标题命中比下去
      const pos = body.length ? inBody / body.length : 0
      score += Math.max(0, 4 - Math.round(pos * 4))
    }
  }
  score += ACTIVE_BONUS[String(src.status || '')] || 0
  if (title.length > 0 && title.length <= 12) score += 4
  return score
}

/**
 * 命中处上下文。找不到任何词时退化为开头 60 字（调用方保证 score>0，正常不会走到）。
 * 换行压成空格：面板是单行结果，多行摘要会把行高撑坏。
 */
export function snippetOf(text: string, terms: string[], width = 90): string {
  const src = String(text || '').replace(/\s+/g, ' ').trim()
  if (!src) return ''
  const lower = src.toLowerCase()
  let at = -1
  for (const t of terms) {
    const i = lower.indexOf(t)
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  if (at < 0) return src.slice(0, 60) + (src.length > 60 ? '…' : '')
  const w = Math.max(20, width)
  const start = Math.max(0, at - Math.floor(w / 3))
  const end = Math.min(src.length, start + w)
  const head = start > 0 ? '…' : ''
  const tail = end < src.length ? '…' : ''
  return head + src.slice(start, end) + tail
}

export interface RankOptions {
  /** 每组最多给几条，默认 5 */
  perKind?: number
}

export function rankAndGroup(sources: SearchSource[], q: string, opts: RankOptions = {}): SearchResult {
  const terms = splitTerms(q)
  const query = String(q || '').trim()
  if (!terms.length) return { ...EMPTY_RESULT, query }
  const perKind = Math.max(1, Number(opts.perKind) || 5)

  const all: SearchHit[] = []
  for (const s of Array.isArray(sources) ? sources : []) {
    if (!s || !s.id) continue
    const score = scoreOf(s, terms)
    if (score <= 0) continue
    all.push({
      kind: s.kind,
      id: String(s.id),
      title: String(s.title || s.id),
      snippet: snippetOf(s.text, terms),
      status: String(s.status || ''),
      project: String(s.project || ''),
      date: String(s.date || ''),
      score,
    })
  }

  const groups: SearchGroup[] = []
  let truncated = false
  for (const kind of SEARCH_KINDS) {
    const mine = all.filter((h) => h.kind === kind)
    if (!mine.length) continue
    mine.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (a.date !== b.date) return a.date < b.date ? 1 : -1 // 新的在前
      return a.id < b.id ? -1 : 1
    })
    if (mine.length > perKind) truncated = true
    groups.push({ kind, label: SEARCH_LABEL[kind], hits: mine.slice(0, perKind), total: mine.length })
  }

  return { query, groups, total: all.length, truncated }
}
