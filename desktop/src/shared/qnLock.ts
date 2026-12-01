/**
 * 需求锁定书（2026-12-01）
 *
 * 问卷解决“问清楚”，锁定书解决“问完以后拿什么当依据”。
 *
 * 一份已批准的问卷如果只散在 decision-log / 决策卡 / 验收线三处，下游 agent
 * 每次都要自己拼；拼错一处就把“用户选过的”读成“大概是这样”。
 * 这一层把**已答的题**收成一页，并**显式列出未决**：
 *   · 已锁定 = pick / amend —— 下游按这个做，不许再问；
 *   · 未决   = 反问 / 跳过 / 没答 —— **下游不许自行拍板**，要等重写或补答；
 *   · 你自判 = self —— 用户自己定，不进决策，也不许再问；
 *   · 已否决 / 已作废 —— 不是依据，单列防误读。
 *
 * 为什么分成四类而不是只导出“选了什么”：
 * “没问到的”比“问到的”更危险 —— 只导出已答，下游会把空白当成“没要求”。
 *
 * 纯函数、零依赖 —— 用例直接喂数据断言。
 */
import type { QAnsLike, QItemLike } from './qnPrompts'

export interface QLockInput {
  /** 卷名（文件名去后缀） */
  deck: string
  title: string
  project?: string
  approvedAt?: string
  boundary?: string
  questions: QItemLike[]
  answers: Record<string, QAnsLike>
  /** 生成时间；测试可传固定值 */
  generatedAt?: string
}

export interface QLockSummary {
  /** 已锁定（pick / amend） */
  locked: number
  /** 反问：必须等 agent 重写这题 */
  askbacks: { id: string; nav: string; text: string }[]
  /** 跳过 / 没答：下游不许自行拍板 */
  open: { id: string; nav: string }[]
  /** 你自判：不进决策，也不许再问 */
  self: { id: string; nav: string; text: string }[]
  /** 否决：这题不该问 */
  rejected: { id: string; nav: string }[]
  /** 作废：当时成立、现在不作数 */
  voided: { id: string; nav: string; why: string }[]
}

function navOf(q: QItemLike): string {
  const nav = String(q.nav || '').trim()
  if (nav) return nav
  const ask = String(q.ask || '').trim()
  return ask ? ask.slice(0, 24) : String(q.id || '')
}

/** 逐题归类 —— 界面和 MCP 共用这一份口径，别两处各写一套 */
export function summarizeLock(input: QLockInput): QLockSummary {
  const answers = input.answers || {}
  const out: QLockSummary = { locked: 0, askbacks: [], open: [], self: [], rejected: [], voided: [] }
  for (const q of input.questions || []) {
    const id = String(q.id || '')
    const a = answers[id]
    const nav = navOf(q)
    if (!a) { out.open.push({ id, nav }); continue }
    if (a.kind === 'pick' || a.kind === 'amend') { out.locked++; continue }
    if (a.kind === 'askback') { out.askbacks.push({ id, nav, text: String(a.text || '').trim() }); continue }
    if (a.kind === 'skip') { out.open.push({ id, nav }); continue }
    if (a.kind === 'self') { out.self.push({ id, nav, text: String(a.text || '').trim() }); continue }
    if (a.kind === 'reject') { out.rejected.push({ id, nav }); continue }
    if (a.kind === 'void') { out.voided.push({ id, nav, why: String(a.text || '').trim() }); continue }
    // 认不出的 kind 当未决处理：宁可多写一句“没定”，也不许假装锁定了
    out.open.push({ id, nav })
  }
  return out
}

function pickOf(q: QItemLike, a: QAnsLike): { k: string; t: string; d: string } | null {
  const k = String(a.k || '').trim().toUpperCase()
  if (!k) return null
  const o = (q.options || []).find((x) => String(x.k || '').toUpperCase() === k)
  return o ? { k: String(o.k || k), t: String(o.t || ''), d: String(o.d || '') } : { k, t: '', d: '' }
}

/** 锁定书正文。**只输出已批准卷**：调用方负责先判 approvedAt / 作废。 */
export function buildLockMarkdown(input: QLockInput): string {
  const s = summarizeLock(input)
  const questions = input.questions || []
  const answers = input.answers || {}
  const L: string[] = []
  const when = input.generatedAt || new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
  L.push(`# 需求锁定书 · ${String(input.title || input.deck || '问卷').trim()}`)
  L.push('')
  L.push('> 由方寸问卷批准后生成。**下游按「已锁定」执行；未决项不许自行拍板。**')
  L.push('')
  if (input.project) L.push(`- 项目：${input.project}`)
  L.push(`- 来源卷：\`task-data/questionnaires/${input.deck}.md\``)
  if (input.approvedAt) L.push(`- 批准时间：${input.approvedAt}`)
  L.push(`- 生成时间：${when}`)
  if (input.boundary) L.push(`- 使用边界：${input.boundary}`)
  L.push('')

  L.push(`## 已锁定（${s.locked} 条）`)
  L.push('')
  if (!s.locked) {
    L.push('（还没有锁定任何一条）')
    L.push('')
  }
  for (const q of questions) {
    const id = String(q.id || '')
    const a = answers[id]
    if (!a || (a.kind !== 'pick' && a.kind !== 'amend')) continue
    L.push(`### ${id} · ${navOf(q)}`)
    const ask = String(q.ask || '').trim()
    if (ask) L.push(`- 问题：${ask}`)
    if (a.kind === 'amend') {
      L.push(`- 选择（自述）：${String(a.text || '').trim()}`)
    } else {
      const o = pickOf(q, a)
      if (o) L.push(`- 选择：**${o.k}. ${o.t || '（选项已不在卷面）'}**${o.d ? ` —— ${o.d}` : ''}`)
      else L.push(`- 选择：${String(a.k || '').trim()}`)
    }
    L.push(`- 验收线：${String(q.line || '').trim() || '（未给 —— 下游要知道这一条没判据）'}`)
    if (String(q.src || '').trim()) L.push(`- 出处：${String(q.src).trim()}`)
    L.push('')
  }

  L.push(`## 未决（${s.askbacks.length + s.open.length} 条，下游不许自行拍板）`)
  L.push('')
  if (!s.askbacks.length && !s.open.length) {
    L.push('（没有未决项）')
    L.push('')
  }
  for (const x of s.askbacks) {
    L.push(`- **${x.id} · ${x.nav}**：反问${x.text ? `「${x.text}」` : '（未写原因）'} —— 等 agent 重写这题后再答`)
  }
  for (const x of s.open) L.push(`- **${x.id} · ${x.nav}**：还没答`)
  if (s.askbacks.length || s.open.length) L.push('')

  if (s.self.length) {
    L.push(`## 你自判（${s.self.length} 条，不进决策，也不许再问）`)
    L.push('')
    for (const x of s.self) L.push(`- **${x.id} · ${x.nav}**：${x.text || '（以后不再问这题）'}`)
    L.push('')
  }
  if (s.rejected.length) {
    L.push(`## 已否决（${s.rejected.length} 条，这题不该问）`)
    L.push('')
    for (const x of s.rejected) L.push(`- **${x.id} · ${x.nav}**`)
    L.push('')
  }
  if (s.voided.length) {
    L.push(`## 已作废（${s.voided.length} 条，当时成立、现在不作数）`)
    L.push('')
    for (const x of s.voided) L.push(`- **${x.id} · ${x.nav}**：${x.why || '（未写原因）'}`)
    L.push('')
  }
  return L.join('\n')
}
