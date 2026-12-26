/**
 * 用量按项目分桶（2026-12-25 · 筹划 sh-20261223-20lqur）。
 *
 * 目的：挂空项目的筹划派单照走全局闸，用量记进“无项目”桶，花费照样能看到。
 * 口径：
 *   ① 先看这条用量来自哪个派单会话（note 里的 `session=<短名>` 对齐 audit.jsonl 的 sessionId）；
 *      派单会话直接归到该单的 project（空项目派单 = “无项目”桶）。
 *   ② 不是派单会话时，按 `card=<卡号>` 找卡的项目；找不到卡 / 卡没项目 = “无项目”桶。
 *   ③ 只读本机可见用量（ai-trace），不估金额、不补来源。
 */
import { getDataDir, loadAllTasksRaw, parseRegistry } from '../data'
import { readTrace, type TraceRecord } from '../llm/trace'
import { readDispatchAudit } from './dispatchConfig'
import { NO_PROJECT_ID } from '../../shared/blockerWait'

export interface UsageBucketRow {
  project: string
  name: string
  calls: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  external_calls: number
}

export interface UsageBucketsResult {
  ok: boolean
  rows: UsageBucketRow[]
  error?: string
}

function shortSessionOfFull(id: string): string {
  const s = String(id || '')
  if (!s) return ''
  if (s.startsWith('session-')) return s.slice(8, 16)
  const m = /^fangcun-dispatch-([^-]+)/.exec(s)
  if (m && m[1]) return m[1].slice(0, 8)
  return s.slice(0, 8)
}

function shortSessionOfNote(note: unknown): string {
  const m = /(?:^|\s)session=([^\s]+)/.exec(String(note || ''))
  return m ? String(m[1] || '') : ''
}

function projectIdOfTask(t: any): string {
  const p = t?.fm?.project ?? t?.project
  if (Array.isArray(p)) return String(p[0] || '').trim()
  return String(p || '').trim()
}

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : 0
}

export function collectUsageBuckets(opts: { trace?: TraceRecord[]; error?: string } = {}): UsageBucketsResult {
  let records: TraceRecord[]
  let traceError = ''
  if (Array.isArray(opts.trace)) {
    records = opts.trace
    traceError = String(opts.error || '')
  } else {
    try {
      const r = readTrace({ limit: -1 })
      records = Array.isArray(r.records) ? (r.records as TraceRecord[]) : []
      traceError = String(r.error || '')
    } catch (e: any) {
      records = []
      traceError = String(e?.message || e)
    }
  }
  if (traceError) return { ok: false, rows: [], error: traceError }

  let projects: { id: string; name?: string }[] = []
  try { projects = (parseRegistry(true) as any[]).map((p) => ({ id: String(p?.id || ''), name: String(p?.name || p?.id || '') })) }
  catch { projects = [] }
  const nameOf: Record<string, string> = {}
  for (const p of projects) nameOf[p.id] = String(p.name || p.id)

  const taskProject: Record<string, string> = {}
  try {
    for (const t of loadAllTasksRaw('all') as any[]) {
      const id = String(t?.id || '')
      if (!id) continue
      taskProject[id] = projectIdOfTask(t)
    }
  } catch { /* 读不到卡就只按派单审计归桶 */ }

  const sessionProject: Record<string, string> = {}
  try {
    for (const row of readDispatchAudit()) {
      if (!row || row.ok !== true) continue
      const sid = String(row.sessionId || '').trim()
      if (!sid) continue
      const short = shortSessionOfFull(sid)
      if (short) sessionProject[short] = String(row.project || '').trim() || NO_PROJECT_ID
    }
  } catch { /* 审计读不到时按卡归桶 */ }

  const buckets = new Map<string, UsageBucketRow>()
  const ensure = (project: string): UsageBucketRow => {
    const pid = String(project || '').trim() || NO_PROJECT_ID
    let row = buckets.get(pid)
    if (!row) {
      row = {
        project: pid,
        name: pid === NO_PROJECT_ID ? NO_PROJECT_ID : (nameOf[pid] || pid),
        calls: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        total_tokens: 0,
        external_calls: 0,
      }
      buckets.set(pid, row)
    }
    return row
  }

  for (const r of records) {
    if (!r) continue
    const short = shortSessionOfNote(r.note)
    let project = short && sessionProject[short] ? sessionProject[short] : ''
    if (!project) {
      const card = String(r.card || '').trim()
      project = (card && taskProject[card]) ? taskProject[card] : NO_PROJECT_ID
    }
    const row = ensure(project)
    row.calls += 1
    const prompt = num(r.prompt_tokens)
    const completion = num(r.completion_tokens)
    row.prompt_tokens += prompt
    row.completion_tokens += completion
    row.total_tokens += num(r.total_tokens) || (prompt + completion)
    if (String(r.origin || '') === 'external') row.external_calls += 1
  }
  // 无项目桶始终列出（哪怕 0），用户要能看到“记在这里”的桶确实存在。
  ensure(NO_PROJECT_ID)

  const rows = Array.from(buckets.values()).sort((a, b) => {
    if (a.project === NO_PROJECT_ID && b.project !== NO_PROJECT_ID) return 1
    if (b.project === NO_PROJECT_ID && a.project !== NO_PROJECT_ID) return -1
    return b.total_tokens - a.total_tokens || a.project.localeCompare(b.project)
  })
  return { ok: true, rows }
}

export function usageBucketsPathHint(): string {
  try { return getDataDir() } catch { return '' }
}
