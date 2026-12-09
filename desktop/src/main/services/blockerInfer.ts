/**
 * 「正文写着在等」的写回层（2026-12-09 · 卡 `阻塞大改--阶段12…4998a755` 待办第 1 条）
 *
 * 由来与口径（问卷 `1207-阻塞从哪来` 已批准，S1=amend 优先 D / S2=B）：
 *   抽到的依赖要能**写回**、要标「AI 推的」、要能**一键纠正**。
 *
 * ⚠ 真数据核对后的一处收窄（有证据，不是改需求）：
 *   `阻塞:` 是**任务 id 列表**；464 张卡里抽到 25 条，能解析成卡 id 的是 **0 条**。
 *   真实依赖全是「等裁决」「依赖 three@0.128.0」「等用户确认安装版本」——**外部 / 人等**，
 *   写进 `阻塞:` 只会造出"引用了不存在的卡"（Python `blockers_of` 会当链断裂报）。
 *   所以写回分两条路，且**都由人在阻塞页点一下**才写：
 *     · 能指回一张真卡 → 追加进那张卡的 `阻塞:`（`atomicWrite` 自带 .backup 轮转）；
 *     · 指不回卡、但认得出在等谁 → 挂一面 `waiting` 旗，`by: ai`（一键解旗即删）。
 *
 * 三条硬约束：
 *   ① 已写 `阻塞:` 的卡不抽（权威字段优先，不许两套说法）；
 *   ② 认不出在等谁 → **不写**，只说"去正文补一句"（不拿假目标污染 flags.yaml）；
 *   ③ 写回记录落 `task-data/blocker-inferred.json`（派生数据，可重建），
 *      撤销 = 解旗 / 从 `阻塞:` 摘掉这一条；**不碰**人手写的其它条目。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { getDataDir, loadAllTasksRaw, parseRegistry } from '../data'
import { updateTask } from '../data/tasks'
import {
  extractDependencies, inferredKey, resolveCardRef, suggestWaitTarget,
  type InferredDependency,
} from '../../shared/blockerBrief'
import { addFlag, closeFlag, loadFlags } from './blockFlags'

const TERMINAL = new Set(['完成', '驳回', '已取消'])

export interface InferredRow {
  /** 稳定键（写回 / 撤销都用它，界面不许自己拼） */
  key: string
  cardId: string
  cardTitle: string
  project: string
  /** 命中原句（逐字，不改写） */
  quote: string
  line: number
  sentence: number
  keyword: string
  /** 能指回某张卡时的 id（→ 写 `阻塞:`）；空 = 指不回 */
  blockerId: string
  blockerTitle: string
  /** 认出的「在等谁」（→ 挂旗）；空 = 认不出（只展示，不写） */
  target: string
  targetWhy: string
  /** new = 还没处理；promoted = 已经写回（可一键撤销） */
  state: 'new' | 'promoted'
  /** 写回方式与落点（撤销要知道往哪撤） */
  how: '' | 'flag' | 'blockers'
  ref: string
  promotedAt: string
}

interface Promotion {
  cardId: string
  quote: string
  line: number
  sentence: number
  keyword: string
  state: 'promoted' | 'dismissed'
  how: 'flag' | 'blockers' | ''
  ref: string
  at: string
}

interface PromotionsDoc {
  version: number
  items: Record<string, Promotion>
}

function promotionsPath(): string {
  return path.join(getDataDir(), 'task-data', 'blocker-inferred.json')
}

function loadPromotions(): { ok: boolean; doc: PromotionsDoc; error?: string } {
  const empty: PromotionsDoc = { version: 1, items: {} }
  const p = promotionsPath()
  if (!fs.existsSync(p)) return { ok: true, doc: empty }
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf-8'))
    const items: Record<string, Promotion> = {}
    const src = raw && typeof raw.items === 'object' && raw.items ? raw.items : {}
    for (const [k, v] of Object.entries(src as Record<string, any>)) {
      if (!v || typeof v !== 'object') continue
      const state = v.state === 'dismissed' ? 'dismissed' : 'promoted'
      items[k] = {
        cardId: String(v.cardId || ''),
        quote: String(v.quote || ''),
        line: Number(v.line) || 0,
        sentence: Number(v.sentence) || 0,
        keyword: String(v.keyword || ''),
        state,
        how: v.how === 'flag' || v.how === 'blockers' ? v.how : '',
        ref: String(v.ref || ''),
        at: String(v.at || ''),
      }
    }
    return { ok: true, doc: { version: 1, items } }
  } catch (e: any) {
    // 读坏了不能说"没有"：调用方会把这句话显示出来
    return { ok: false, doc: empty, error: `blocker-inferred.json 读不出来：${String(e?.message || e)}` }
  }
}

function savePromotions(doc: PromotionsDoc): { ok: boolean; error?: string } {
  const p = promotionsPath()
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    const tmp = p + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: doc.items }, null, 2) + '\n', 'utf-8')
    fs.renameSync(tmp, p)
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: `写不进去 blocker-inferred.json：${String(e?.message || e)}` }
  }
}

/** 卡的项目可能是数组（真 frontmatter 是数组） */
function projectIdOf(t: any): string {
  const p = t?.fm?.project ?? t?.project
  if (Array.isArray(p)) return String(p[0] || '').trim()
  return String(p || '').trim()
}

function blockersOf(t: any): string[] {
  const raw = t?.fm?.blockers ?? t?.blockers
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw.trim() ? [raw] : [])
  return list.map((x) => String(x ?? '').trim()).filter(Boolean)
}

/**
 * 扫一遍**未完成、且 `阻塞:` 为空**的卡，把正文里写着依赖的句子取出来。
 * 纯读盘，不写任何东西（写回在 promoteInferred）。
 */
function buildRows(opts?: { project?: string }): { ok: boolean; rows: InferredRow[]; error?: string } {
  const only = String(opts?.project || '').trim()
  let tasks: any[] = []
  try {
    tasks = loadAllTasksRaw('active') as any[]
  } catch (e: any) {
    return { ok: false, rows: [], error: `读不到任务卡：${String(e?.message || e)}` }
  }
  let projects: any[] = []
  try { projects = parseRegistry() as any[] } catch { projects = [] }
  const projRefs = projects.map((p) => ({ id: String(p?.id || ''), name: String(p?.name || '') }))
  const nameOf: Record<string, string> = {}
  for (const p of projects) nameOf[String(p?.id || '')] = String(p?.name || p?.id || '')

  const allCards = tasks.map((t) => ({ id: String(t?.id || ''), title: String(t?.fm?.title || t?.id || '') }))
  const statusOf: Record<string, string> = {}
  for (const t of tasks) statusOf[String(t?.id || '')] = String(t?.fm?.status || '')

  const promos = loadPromotions()
  if (!promos.ok) return { ok: false, rows: [], error: promos.error }

  const rows: InferredRow[] = []
  for (const t of tasks) {
    const id = String(t?.id || '')
    if (!id) continue
    const project = projectIdOf(t)
    if (only && project !== only) continue
    const status = String(t?.fm?.status || '')
    if (TERMINAL.has(status)) continue
    // ① 权威字段优先：写了 `阻塞:` 的卡不再抽（否则同一张卡两套说法）
    if (blockersOf(t).length) continue
    const title = String(t?.fm?.title || id)
    const deps: InferredDependency[] = extractDependencies(id, title, String(t?.body || ''))
    for (const dep of deps) {
      const key = inferredKey(dep)
      const promo = promos.doc.items[key]
      if (promo && promo.state === 'dismissed') continue

      const ref = resolveCardRef(dep.quote, allCards.filter((c) => c.id !== id))
      // 指的卡已经完成/取消 → 这条依赖已经解了，不展示（否则每次扫盘都提醒一件不存在的事）
      const refAlive = ref && !TERMINAL.has(statusOf[ref.id] || '') ? ref : null
      if (ref && !refAlive) continue

      const suggestion = sug(quote(dep), project, projRefs)
      rows.push({
        key,
        cardId: id,
        cardTitle: title,
        project,
        quote: dep.quote,
        line: dep.line,
        sentence: dep.sentence,
        keyword: dep.keyword,
        blockerId: refAlive ? refAlive.id : '',
        blockerTitle: refAlive ? refAlive.title : '',
        target: suggestion.target,
        targetWhy: suggestion.why,
        state: promo && promo.state === 'promoted' ? 'promoted' : 'new',
        how: promo && promo.state === 'promoted' ? (promo.how || '') : '',
        ref: promo && promo.state === 'promoted' ? promo.ref : '',
        promotedAt: promo && promo.state === 'promoted' ? promo.at : '',
      })
    }
  }
  // 有卡指向的排前面（能精确落 `阻塞:`），其次能挂旗的，最后认不出目标的
  const rank = (r: InferredRow) => (r.state === 'promoted' ? 3 : r.blockerId ? 0 : r.target ? 1 : 2)
  rows.sort((a, b) => rank(a) - rank(b) || a.cardId.localeCompare(b.cardId) || a.line - b.line)
  return { ok: true, rows }
}

const quote = (dep: InferredDependency) => String(dep.quote || '')
function sug(q: string, project: string, projects: { id: string; name: string }[]) {
  return suggestWaitTarget(q, { projects, projectId: project })
}

/** 阻塞页要的清单：还没处理的 + 已写回可撤销的；已忽略的不返回 */
export function listInferred(opts?: { project?: string }): {
  ok: boolean; rows: InferredRow[]; total: number; error?: string
} {
  const r = buildRows(opts)
  return { ok: r.ok, rows: r.rows, total: r.rows.length, error: r.error }
}

function findRow(key: string, project?: string): InferredRow | null {
  const want = String(key || '').trim()
  if (!want) return null
  const r = buildRows(project ? { project } : undefined)
  if (!r.ok) return null
  return r.rows.find((x) => x.key === want) || null
}

function record(doc: PromotionsDoc, row: InferredRow, patch: Partial<Promotion>): { ok: boolean; error?: string } {
  doc.items[row.key] = {
    cardId: row.cardId,
    quote: row.quote,
    line: row.line,
    sentence: row.sentence,
    keyword: row.keyword,
    state: 'promoted',
    how: '',
    ref: '',
    at: new Date().toISOString(),
    ...patch,
  }
  return savePromotions(doc)
}

/**
 * 写回一条：能指回卡 → 追加 `阻塞:`；能认出在等谁 → 挂 waiting 旗（by: ai）。
 * **两种都先写盘再记账**：写失败就不留"已推"记录，界面不会假绿。
 */
export function promoteInferred(input: { key?: string; project?: string }): {
  ok: boolean; how?: 'flag' | 'blockers'; ref?: string; error?: string
} {
  const row = findRow(String(input?.key || ''), input?.project)
  if (!row) return { ok: false, error: '这条已经处理过，或正文改过了（刷新再看）' }
  if (row.state === 'promoted') return { ok: false, error: '这条已经写回过了' }

  const promos = loadPromotions()
  if (!promos.ok) return { ok: false, error: promos.error }

  // ① 能指回一张真卡：追加进 `阻塞:`（不动已有条目；atomicWrite 自带 .backup）
  if (row.blockerId) {
    const task = (loadAllTasksRaw('active') as any[]).find((t) => String(t?.id || '') === row.cardId)
    if (!task) return { ok: false, error: `卡 ${row.cardId} 找不到了（已归档 / 被删）` }
    const cur = blockersOf(task)
    if (!cur.includes(row.blockerId)) {
      try {
        updateTask(row.cardId, { blockers: [...cur, row.blockerId] } as any)
      } catch (e: any) {
        return { ok: false, error: `写 ${row.cardId} 的阻塞失败：${String(e?.message || e)}` }
      }
      const back = (loadAllTasksRaw('active') as any[]).find((t) => String(t?.id || '') === row.cardId)
      if (!blockersOf(back).includes(row.blockerId)) {
        return { ok: false, error: '写回了但读不回来 —— 别再重复点，先去卡上核对' }
      }
    }
    const w = record(promos.doc, row, { how: 'blockers', ref: row.blockerId })
    if (!w.ok) return { ok: false, error: w.error }
    return { ok: true, how: 'blockers', ref: row.blockerId }
  }

  // ② 认得出在等谁：挂一面 waiting 旗（by: ai = 界面标「AI 推的」，解旗即删）
  if (row.target) {
    const note = `正文写着：${row.quote}（第 ${row.line} 行第 ${row.sentence} 句）`
    const r = addFlag({ subject: row.cardId, kind: 'waiting', target: row.target, note, by: 'ai' })
    if (!r.ok || !r.flag) return { ok: false, error: r.error || '挂旗失败' }
    const w = record(promos.doc, row, { how: 'flag', ref: r.flag.id })
    if (!w.ok) return { ok: false, error: w.error }
    return { ok: true, how: 'flag', ref: r.flag.id }
  }

  return { ok: false, error: '认不出在等谁 —— 去卡正文把那句写清楚（不拿假目标写进 flags.yaml）' }
}

/** 「不是」：记住忽略，不再出现在清单里（正文改了 → 行号/句子变了，会重新出现） */
export function dismissInferred(input: { key?: string; project?: string }): { ok: boolean; error?: string } {
  const row = findRow(String(input?.key || ''), input?.project)
  if (!row) return { ok: false, error: '这条已经处理过，或正文改过了（刷新再看）' }
  const promos = loadPromotions()
  if (!promos.ok) return { ok: false, error: promos.error }
  return record(promos.doc, row, { state: 'dismissed', how: '', ref: '' })
}

/** 撤销一次写回：解旗 / 从 `阻塞:` 摘掉这一条（只摘这一条，别的条目不动） */
export function undoInferred(input: { key?: string; project?: string }): { ok: boolean; error?: string } {
  const key = String(input?.key || '').trim()
  if (!key) return { ok: false, error: '要给 key' }
  const promos = loadPromotions()
  if (!promos.ok) return { ok: false, error: promos.error }
  const promo = promos.doc.items[key]
  if (!promo || promo.state !== 'promoted') return { ok: false, error: '这条没有写回过，没什么可撤的' }

  if (promo.how === 'flag' && promo.ref) {
    const cur = loadFlags()
    if (!cur.ok) return { ok: false, error: cur.error }
    const still = cur.doc.flags.find((f) => f.id === promo.ref && !f.closed)
    if (still) {
      const r = closeFlag(promo.ref)
      if (!r.ok) return { ok: false, error: r.error }
    }
  } else if (promo.how === 'blockers' && promo.ref) {
    const task = (loadAllTasksRaw('active') as any[]).find((t) => String(t?.id || '') === promo.cardId)
    if (task) {
      const next = blockersOf(task).filter((x) => x !== promo.ref)
      try {
        updateTask(promo.cardId, { blockers: next } as any)
      } catch (e: any) {
        return { ok: false, error: `撤 ${promo.cardId} 的阻塞失败：${String(e?.message || e)}` }
      }
    }
  }
  delete promos.doc.items[key]
  const w = savePromotions(promos.doc)
  return w.ok ? { ok: true } : { ok: false, error: w.error }
}
