/**
 * 项目约法更新建议的采纳台账（2026-12-29）。
 *
 * 真源：规划答卷记录里的 `lawSuggestions`（DSH 写的建议）→ 用户点“采纳”才落这本台账
 * `task-data/项目约法/<project>.json`。
 *
 * ⚠ 边界（Spec OUT-01 / 方针只由人改）：方寸**不自动改** 立项契约 / 硬规范 / 项目方针 三份文件；
 *    采纳只把建议记进这本方寸台账（“已采纳，请落到文档”），文档仍由用户自己改。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir } from './index'
import {
  readPlanAnswerRecord,
  writePlanAnswerRecord,
} from './planAnswer'
import type { PlanAnswerRecord } from '../../shared/planAnswer'

const LAW_DIR = '项目约法'
const ID_RE = /^[A-Za-z0-9._-]+$/

export interface LawLedgerRow {
  id: string
  doc: string
  quote: string
  suggestion: string
  source: string
  fromAnswer: string
  adoptedAt: string
}

export interface LawLedger {
  version: 1
  project: string
  adopted: LawLedgerRow[]
}

export function lawLedgerFile(projectRaw: string): string {
  const pid = String(projectRaw || '').trim()
  return path.join(getTaskDir(), LAW_DIR, `${pid || 'unknown'}.json`)
}

export function readLawLedger(projectRaw: string): {
  ok: boolean
  exists: boolean
  adopted: LawLedgerRow[]
  path: string
  error?: string
} {
  const pid = String(projectRaw || '').trim()
  const file = lawLedgerFile(pid)
  if (!pid || !ID_RE.test(pid)) return { ok: false, exists: false, adopted: [], path: file, error: '项目 id 不合法' }
  try {
    if (!fs.existsSync(file)) return { ok: true, exists: false, adopted: [], path: file }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'))
    const list = raw && Array.isArray(raw.adopted) ? raw.adopted : []
    const adopted: LawLedgerRow[] = []
    for (const x of list) {
      if (!x || typeof x !== 'object') continue
      const suggestion = String(x.suggestion || '').trim()
      if (!suggestion) continue
      adopted.push({
        id: String(x.id || '').trim(),
        doc: String(x.doc || '').trim(),
        quote: String(x.quote || '').trim(),
        suggestion,
        source: String(x.source || '').trim(),
        fromAnswer: String(x.fromAnswer || '').trim(),
        adoptedAt: String(x.adoptedAt || '').trim(),
      })
    }
    return { ok: true, exists: true, adopted, path: file }
  } catch (e: any) {
    return { ok: false, exists: true, adopted: [], path: file, error: '读约法台账失败：' + String((e && e.message) || e) }
  }
}

function writeLawLedger(project: string, adopted: LawLedgerRow[]): { ok: boolean; error?: string } {
  try {
    const file = lawLedgerFile(project)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const doc: LawLedger = { version: 1, project, adopted }
    atomicWrite(file, JSON.stringify(doc, null, 2) + '\n')
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: '写约法台账失败：' + String((e && e.message) || e) }
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function findSuggestion(rec: PlanAnswerRecord, suggestionId: string) {
  const sid = String(suggestionId || '').trim()
  if (!sid) return null
  return (Array.isArray(rec.lawSuggestions) ? rec.lawSuggestions : []).find((s) => String(s.id || '') === sid) || null
}

/** 用户点“采纳”：建议记进方寸约法台账（幂等）；不自动改三份用户文档。 */
export function adoptPlanAnswerLawSuggestion(answerIdRaw: string, suggestionIdRaw: string): {
  ok: boolean
  record?: PlanAnswerRecord
  row?: LawLedgerRow
  error?: string
} {
  const r = readPlanAnswerRecord(String(answerIdRaw || '').trim())
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷（可能被删了）' }
  const rec = r.record
  const sug = findSuggestion(rec, String(suggestionIdRaw || ''))
  if (!sug) return { ok: false, error: '这份答卷里没有这条更新建议' }
  if (sug.status === 'dismissed') return { ok: false, error: '这条建议你已经忽略了，不能再采纳' }
  const pid = String(rec.project || '').trim()
  if (!pid) return { ok: false, error: '答卷没绑项目，没法记约法台账' }
  const rowId = `${rec.id}:${sug.id}`
  const cur = readLawLedger(pid)
  if (!cur.ok) return { ok: false, error: cur.error || '读不到约法台账' }
  const exists = cur.adopted.find((x) => x.id === rowId)
  const at = exists ? exists.adoptedAt : nowIso()
  const row: LawLedgerRow = {
    id: rowId,
    doc: sug.doc,
    quote: sug.quote,
    suggestion: sug.suggestion,
    source: sug.source,
    fromAnswer: rec.id,
    adoptedAt: at,
  }
  if (!exists) {
    const w = writeLawLedger(pid, [...cur.adopted, row])
    if (!w.ok) return { ok: false, error: w.error }
  }
  if (sug.status !== 'adopted') {
    sug.status = 'adopted'
    sug.time = at
    rec.updatedAt = nowIso()
    const w2 = writePlanAnswerRecord(rec)
    if (!w2.ok) return { ok: false, error: w2.error || '建议已进台账但答卷记录没更新' }
  }
  return { ok: true, record: rec, row }
}

/** 用户点“忽略”：建议标 dismissed（不删记录，不写台账）。 */
export function dismissPlanAnswerLawSuggestion(answerIdRaw: string, suggestionIdRaw: string): {
  ok: boolean
  record?: PlanAnswerRecord
  error?: string
} {
  const r = readPlanAnswerRecord(String(answerIdRaw || '').trim())
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷（可能被删了）' }
  const rec = r.record
  const sug = findSuggestion(rec, String(suggestionIdRaw || ''))
  if (!sug) return { ok: false, error: '这份答卷里没有这条更新建议' }
  if (sug.status === 'dismissed') return { ok: true, record: rec }
  if (sug.status === 'adopted') return { ok: false, error: '这条建议已经采纳，不能再忽略' }
  sug.status = 'dismissed'
  sug.time = nowIso()
  rec.updatedAt = nowIso()
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error || '答卷记录写不进去' }
  return { ok: true, record: rec }
}
