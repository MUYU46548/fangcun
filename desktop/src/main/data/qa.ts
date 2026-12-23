/**
 * 方寸“项目问答”落盘层（2026-12-23）。
 *
 * 一问题一文件：`<数据根>/qa/<id>.json`。
 * 共有方：方寸主进程（创建问题 / 标已看 / 关闭 / 重查）与 DSH 插件（写回答案 / 证据 / 状态）。
 * 两边各写各的字段，读取时一律 normalize；任何一边写坏了，另一边也不把整条记录丢掉。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getDataDir, parseRegistry } from './index'
import {
  QA_VERSION,
  isQaStatus,
  normalizeQaRecord,
  type QaEvidence,
  type QaRecord,
  type QaStatus,
} from '../../shared/qa'

const ID_RE = /^[A-Za-z0-9._-]+$/
const MAX_QUESTION = 4000

export function qaDir(): string {
  return path.join(getDataDir(), 'qa')
}

export function qaFile(id: string): string {
  return path.join(qaDir(), `${String(id || '').trim()}.json`)
}

function validId(id: string): boolean {
  return !!id && ID_RE.test(id) && id.length <= 96
}

function nowIso(): string {
  return new Date().toISOString()
}

export function newQaId(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const day = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
  for (let i = 0; i < 12; i += 1) {
    const rand = Math.random().toString(36).slice(2, 8)
    const id = `qa-${day}-${rand}`
    if (!fs.existsSync(qaFile(id))) return id
  }
  return `qa-${day}-${Date.now().toString(36)}`
}

export function readQaRecord(idRaw: string): {
  ok: boolean
  exists: boolean
  record?: QaRecord
  error?: string
  path: string
} {
  const id = String(idRaw || '').trim()
  const file = qaFile(id)
  if (!validId(id)) return { ok: false, exists: false, error: '问答 ID 不合法', path: file }
  try {
    if (!fs.existsSync(file)) return { ok: true, exists: false, path: file }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (!raw || typeof raw !== 'object') {
      return { ok: false, exists: true, error: '问答文件不是对象，读不到这条记录', path: file }
    }
    return { ok: true, exists: true, record: normalizeQaRecord(raw, id), path: file }
  } catch (e: any) {
    return {
      ok: false,
      exists: true,
      error: '读问答记录失败：' + String((e && e.message) || e),
      path: file,
    }
  }
}

function writeQaRecord(rec: QaRecord): { ok: boolean; error?: string; path?: string } {
  try {
    if (!validId(rec.id)) return { ok: false, error: '问答 ID 不合法' }
    fs.mkdirSync(qaDir(), { recursive: true })
    const file = qaFile(rec.id)
    atomicWrite(file, JSON.stringify(rec, null, 2) + '\n')
    return { ok: true, path: file }
  } catch (e: any) {
    return { ok: false, error: '写问答记录失败：' + String((e && e.message) || e) }
  }
}

/** 列出问答记录（可按项目筛）；默认按创建时间新的在前。 */
export function listQaRecords(project?: string): { ok: boolean; records: QaRecord[]; error?: string } {
  const pid = String(project || '').trim()
  try {
    if (!fs.existsSync(qaDir())) return { ok: true, records: [] }
    const out: QaRecord[] = []
    for (const name of fs.readdirSync(qaDir())) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (!validId(id)) continue
      const r = readQaRecord(id)
      if (r.ok && r.exists && r.record) {
        if (!pid || r.record.project === pid) out.push(r.record)
      }
    }
    out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return { ok: true, records: out }
  } catch (e: any) {
    return { ok: false, records: [], error: '列问答记录失败：' + String((e && e.message) || e) }
  }
}

function validProject(pid: string): boolean {
  try {
    return (parseRegistry(true) as any[]).some((p) => String(p?.id || '') === pid)
  } catch {
    return false
  }
}

/**
 * 记一个项目问题。只落盘为“在查”，不在这里派单（派单在 services/qa.ts 里走总闸）。
 */
export function createQaQuestion(project: string, question: string): {
  ok: boolean
  record?: QaRecord
  duplicate?: boolean
  error?: string
} {
  const pid = String(project || '').trim()
  const q = String(question ?? '').replace(/\r\n?/g, '\n').trim()
  if (!pid) return { ok: false, error: '缺项目 id' }
  if (!validProject(pid)) return { ok: false, error: `registry 里没有项目“${pid}”` }
  if (!q) return { ok: false, error: '问题是空的 —— 写一句再提交' }
  if (q.length > MAX_QUESTION) return { ok: false, error: `问题太长了（${q.length} 字）—— 上限 ${MAX_QUESTION} 字` }

  const existing = listQaRecords(pid).records
  const dup = existing.find((r) => !r.closed && r.status !== '有答案' && r.status !== '查不了' && r.question === q)
  if (dup) return { ok: true, record: dup, duplicate: true }

  const at = nowIso()
  const rec: QaRecord = {
    version: QA_VERSION,
    id: newQaId(),
    project: pid,
    question: q,
    status: '在查',
    answer: '',
    evidence: [],
    error: '',
    isNew: false,
    closed: false,
    createdAt: at,
    updatedAt: at,
    dispatchedAt: '',
    answeredAt: '',
    seenAt: '',
    sessionId: '',
  }
  const w = writeQaRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec, duplicate: false }
}

export function setQaDispatched(idRaw: string): { ok: boolean; record?: QaRecord; error?: string } {
  const r = readQaRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条问答' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条问答' }
  const rec = r.record
  rec.status = '在查'
  rec.error = ''
  rec.dispatchedAt = nowIso()
  rec.updatedAt = rec.dispatchedAt
  const w = writeQaRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/** 派单没发出去时落“没查完”，并且把原因写给人看（不假装已经查了）。 */
export function failQaDispatch(idRaw: string, error: string): { ok: boolean; record?: QaRecord; error?: string } {
  const r = readQaRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条问答' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条问答' }
  const rec = r.record
  rec.status = '没查完'
  rec.error = String(error || '').trim()
  rec.updatedAt = nowIso()
  const w = writeQaRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/** 重查：清掉旧答案与错误，回到“在查”，交给调用方重新派单。 */
export function resetQaForRequery(idRaw: string): { ok: boolean; record?: QaRecord; error?: string } {
  const r = readQaRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条问答' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条问答' }
  const rec = r.record
  rec.status = '在查'
  rec.answer = ''
  rec.evidence = []
  rec.error = ''
  rec.isNew = false
  rec.closed = false
  rec.answeredAt = ''
  rec.seenAt = ''
  rec.sessionId = ''
  rec.updatedAt = nowIso()
  const w = writeQaRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

export function markQaSeen(idRaw: string): { ok: boolean; record?: QaRecord; error?: string } {
  const r = readQaRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条问答' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条问答' }
  const rec = r.record
  if (!rec.isNew) return { ok: true, record: rec }
  rec.isNew = false
  rec.seenAt = nowIso()
  rec.updatedAt = rec.seenAt
  const w = writeQaRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

export function closeQa(idRaw: string): { ok: boolean; record?: QaRecord; error?: string } {
  const r = readQaRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条问答' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条问答' }
  const rec = r.record
  rec.closed = true
  rec.updatedAt = nowIso()
  const w = writeQaRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/** 进“问答”页要用的统计（只给界面用，不替代列表）。 */
export function qaSummary(project?: string): Record<QaStatus, number> {
  const out = { 在查: 0, 有答案: 0, 查不了: 0, 没查完: 0 } as Record<QaStatus, number>
  for (const r of listQaRecords(project).records) {
    if (!r.closed && isQaStatus(r.status)) out[r.status] += 1
  }
  return out
}

/** 测试 / 插件写入后回读用：把一条已经写好的问答按同一口径读出来。 */
export function reloadQaRecord(idRaw: string): { ok: boolean; record?: QaRecord; error?: string } {
  const r = readQaRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条问答' }
  return { ok: true, record: r.record }
}

export type { QaEvidence, QaRecord, QaStatus }
