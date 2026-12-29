/**
 * 阻塞 v8 的数据层（2026-12-05 · 规划备忘 `规划定向-阻塞功能重做…a7a73999`）
 *
 * 挂旗（Jira Flag 照抄）+ 停摆巡检（GitHub stale 照抄）+ 项目本周（Linear 照抄）。
 * 纯口径在 `shared/blockFlags.ts`；这里只负责**读写**与**取数**，不重算规则。
 *
 * 存储：`<数据根>/task-data/flags.yaml`（用户数据，不入 git）
 *   flags:  [{ id, subject, kind: waiting|parked, note, target, since, by, closed }]
 *   weekly: { <projectId>: { text, at } }
 *
 * ⚠ 三条边界（规划第六节）：
 *   · 不做依赖图 / 自动关 / 自动改状态；
 *   · 「待验收 / 待审批」不算停摆（那是"等我"）；
 *   · 旗是"等谁 / 为什么"的关系，**不塞进卡状态** —— 塞进去会把"等我"混进"没动"。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import yaml from 'js-yaml'
import { getDataDir, loadAllTasksRaw } from '../data'
import {
  capStale, staleCandidates, weeklyText,
  type StaleRow,
} from '../../shared/blockFlags'

export type FlagKind = 'waiting' | 'parked'

export interface FlagRecord {
  id: string
  subject: string
  kind: FlagKind
  note: string
  target: string
  since: string
  by: string
  /** 出处（2026-12-25）：自动写回时记“新建卡时答的在等谁：…”；人工旗可空 */
  source: string
  closed: string
}

export interface FlagsDoc {
  flags: FlagRecord[]
  weekly: Record<string, { text: string; at: string }>
}

const FLAG_KINDS: FlagKind[] = ['waiting', 'parked']

export function flagsPath(): string {
  return path.join(getDataDir(), 'task-data', 'flags.yaml')
}

const str = (v: unknown): string => String(v ?? '').trim()

function normalizeFlag(raw: any): FlagRecord | null {
  if (!raw || typeof raw !== 'object') return null
  const subject = str(raw.subject)
  if (!subject) return null
  const kind: FlagKind = FLAG_KINDS.includes(raw.kind) ? raw.kind : 'parked'
  return {
    id: str(raw.id) || `flag-${subject}-${str(raw.since)}`,
    subject,
    kind,
    note: str(raw.note),
    target: str(raw.target),
    since: str(raw.since),
    by: str(raw.by) || 'human',
    source: str(raw.source),
    closed: str(raw.closed),
  }
}

/** 读 flags.yaml。**不抛**：读不到/写坏了要说原因，不能假装"没有旗" */
export function loadFlags(): { ok: boolean; doc: FlagsDoc; error?: string } {
  const empty: FlagsDoc = { flags: [], weekly: {} }
  const p = flagsPath()
  if (!fs.existsSync(p)) return { ok: true, doc: empty }
  try {
    const raw = yaml.load(fs.readFileSync(p, 'utf-8')) as any
    const list = Array.isArray(raw?.flags) ? raw.flags : []
    const weekly: FlagsDoc['weekly'] = {}
    if (raw && typeof raw.weekly === 'object' && raw.weekly) {
      for (const [k, v] of Object.entries(raw.weekly as any)) {
        if (!v || typeof v !== 'object') continue
        weekly[String(k)] = { text: str((v as any).text), at: str((v as any).at) }
      }
    }
    return { ok: true, doc: { flags: list.map(normalizeFlag).filter(Boolean) as FlagRecord[], weekly } }
  } catch (e: any) {
    return { ok: false, doc: empty, error: `flags.yaml 读不出来：${String(e?.message || e)}` }
  }
}

function writeFlags(doc: FlagsDoc): { ok: boolean; error?: string } {
  const p = flagsPath()
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true })
    const text = '# 挂旗与项目本周（Jira Flag / Linear 项目更新照抄）\n'
      + '# 旗是"等谁 / 为什么"的关系，不是卡的状态；closed 非空 = 已解。\n'
      + yaml.dump({ version: 1, flags: doc.flags, weekly: doc.weekly }, { lineWidth: 200, noRefs: true })
    const tmp = p + '.tmp'
    fs.writeFileSync(tmp, text, 'utf-8')
    fs.renameSync(tmp, p)
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: `flags.yaml 写不进去：${String(e?.message || e)}` }
  }
}

/** 同一 subject + kind 还没解 → 返回已有那条（不重复挂） */
export function addFlag(input: {
  subject?: string
  kind?: string
  note?: string
  target?: string
  by?: string
  source?: string
  /** 允许同一 subject+kind 同时挂多条（新建卡一次答了多个在等谁时用） */
  allowDuplicate?: boolean
}): { ok: boolean; flag?: FlagRecord; existed?: boolean; error?: string } {
  const subject = str(input?.subject)
  if (!subject) return { ok: false, error: '要给 subject（卡 id 或项目 id）' }
  const kind = str(input?.kind) as FlagKind
  if (kind && !FLAG_KINDS.includes(kind)) return { ok: false, error: `kind 只能是 ${FLAG_KINDS.join(' / ')}` }
  const target = str(input?.target)
  const cur = loadFlags()
  if (!cur.ok) return { ok: false, error: cur.error }
  if (!input?.allowDuplicate) {
    const same = cur.doc.flags.find((f) => {
      if (f.subject !== subject || f.kind !== (kind || 'parked') || f.closed) return false
      const ft = str(f.target)
      // 2026-12-29：双方都写了 target 且不同 → 各自成旗（例如等规划和等人都挂在同一 subject 上）；
      // 任一方没写 target 时沿用旧口径（同 subject+kind 去重）。
      if (!ft || !target) return true
      return ft === target
    })
    if (same) return { ok: true, flag: same, existed: true }
  }
  const now = new Date().toISOString()
  const flag: FlagRecord = {
    id: `flag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    subject,
    kind: kind || 'parked',
    note: str(input?.note),
    target,
    since: now,
    by: str(input?.by) || 'human',
    source: str(input?.source),
    closed: '',
  }
  const next = { ...cur.doc, flags: [...cur.doc.flags, flag] }
  const w = writeFlags(next)
  return w.ok ? { ok: true, flag } : { ok: false, error: w.error }
}

/** 解旗：closed 落时间；**不删记录**（留痕） */
export function closeFlag(id: string): { ok: boolean; error?: string } {
  const want = str(id)
  if (!want) return { ok: false, error: '要给旗 id' }
  const cur = loadFlags()
  if (!cur.ok) return { ok: false, error: cur.error }
  const i = cur.doc.flags.findIndex((f) => f.id === want && !f.closed)
  if (i < 0) return { ok: false, error: '没有这条还挂着的旗' }
  const now = new Date().toISOString()
  const flags = cur.doc.flags.slice()
  flags[i] = { ...flags[i], closed: now }
  const w = writeFlags({ ...cur.doc, flags })
  return w.ok ? { ok: true } : { ok: false, error: w.error }
}

/** 项目「本周」：空串 = 清掉，界面显示「本周未更新」 */
export function setWeekly(project: string, text: string): { ok: boolean; error?: string } {
  const pid = str(project)
  if (!pid) return { ok: false, error: '要给 project' }
  const cur = loadFlags()
  if (!cur.ok) return { ok: false, error: cur.error }
  const weekly = { ...cur.doc.weekly }
  const t = str(text)
  if (!t) delete weekly[pid]
  else weekly[pid] = { text: t, at: new Date().toISOString() }
  const w = writeFlags({ ...cur.doc, weekly })
  return w.ok ? { ok: true } : { ok: false, error: w.error }
}

export function weeklyOf(project: string): { text: string; at: string } {
  const pid = str(project)
  const row = loadFlags().doc.weekly[pid]
  return { text: weeklyText(row?.text), at: str(row?.at) }
}

/** 停摆巡检：确定性代码，不调模型 */
export function listStale(now: number = Date.now()): { ok: boolean; rows: StaleRow[]; total: number; error?: string } {
  try {
    const tasks = loadAllTasksRaw('active') as any[]
    const rows = staleCandidates(tasks, now)
    return { ok: true, rows, total: rows.length }
  } catch (e: any) {
    return { ok: false, rows: [], total: 0, error: String(e?.message || e) }
  }
}

/** 阻塞页一次要的全部：挂着的旗 + 停摆（限 5 行）+ 每周 */
export function blockersOverview(now: number = Date.now()) {
  const f = loadFlags()
  const stale = listStale(now)
  const capped = capStale(stale.rows)
  return {
    ok: f.ok && stale.ok,
    error: f.error || stale.error || '',
    flags: f.doc.flags.filter((x) => !x.closed),
    flagCount: f.doc.flags.length,
    closedCount: f.doc.flags.filter((x) => !!x.closed).length,
    weekly: f.doc.weekly,
    stale: { visible: capped.visible, rest: capped.rest, total: stale.total },
  }
}
