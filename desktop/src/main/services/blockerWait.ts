/**
 * 阻塞重做的读写层（2026-12-25 · 筹划 sh-20261223-20lqur）。
 *
 * 三件事：
 *   ① 新建卡必答“在等谁”：解析 → 任务卡进 `阻塞` 字段 / 项目·外部·人进 waiting 旗；
 *   ② 卡面角标、卡详情、阻塞页主清单读同一份数据（卡 `阻塞` + flags.yaml）；
 *   ③ 人点“此项无效”：从 `阻塞` 摘掉这一条 / 解旗，并写 blocker-audit.jsonl 留痕。
 *
 * 旧数据一次性清理也在这里（带 done 标记，只跑一次，不备份）。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import yaml from 'js-yaml'
import { getDataDir, loadAllTasksRaw, parseRegistry, parseTask } from '../data'
import * as tasksData from '../data/tasks'
import { addFlag, closeFlag, flagsPath, loadFlags } from './blockFlags'
import {
  parseWaitingAnswer,
  waitingFieldValue,
  normalizeBlockerIds,
  WAITING_NONE,
  type WaitingParseResult,
} from '../../shared/blockerWait'
import { classifyBlockerTarget } from '../../shared/blockerBrief'

const CLOSED = new Set(['完成', '驳回', '已取消'])

export interface BlockerAuditEntry {
  at: string
  action: 'add' | 'remove'
  cardId: string
  kind: 'task' | 'flag'
  target: string
  source: string
  by: string
  flagId?: string
}

export function blockerAuditPath(): string {
  return path.join(getDataDir(), 'task-data', 'blocker-audit.jsonl')
}

export function appendBlockerAudit(e: Omit<BlockerAuditEntry, 'at'>): void {
  try {
    const p = blockerAuditPath()
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.appendFileSync(p, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n', 'utf-8')
  } catch { /* 留痕失败不影响主流程 */ }
}

export function readBlockerAudit(): BlockerAuditEntry[] {
  try {
    const text = fs.readFileSync(blockerAuditPath(), 'utf-8')
    const out: BlockerAuditEntry[] = []
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      if (!s) continue
      try {
        const row = JSON.parse(s)
        if (row && typeof row === 'object') out.push(row as BlockerAuditEntry)
      } catch { /* 坏行跳过 */ }
    }
    return out
  } catch { return [] }
}

function projectIdOf(t: any): string {
  const p = t?.fm?.project ?? t?.project
  if (Array.isArray(p)) return String(p[0] || '').trim()
  return String(p || '').trim()
}

function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x ?? '').trim()).filter(Boolean)
  if (typeof v === 'string' && v.trim()) return v.split(/[，,；;\s]+/).map((x) => x.trim()).filter(Boolean)
  return []
}

function activeTasks(): any[] {
  try { return loadAllTasksRaw('active') as any[] } catch { return [] }
}

function allTasks(): any[] {
  try { return loadAllTasksRaw('all') as any[] } catch { return [] }
}

function projects(): { id: string; name?: string }[] {
  try { return (parseRegistry(true) as any[]).map((p) => ({ id: String(p?.id || ''), name: String(p?.name || p?.id || '') })) }
  catch { return [] }
}

function taskRef(t: any): { id: string; title: string; status: string } {
  return {
    id: String(t?.id || ''),
    title: String(t?.fm?.title || t?.id || ''),
    status: String(t?.fm?.status || ''),
  }
}

/** 新建卡前校验“在等谁”；不通过就不建卡（工具层用这个，零写入） */
export function validateWaitingForCreate(raw: unknown): {
  ok: boolean
  parsed: WaitingParseResult
  error?: string
} {
  const parsed = parseWaitingAnswer(raw, {
    tasks: activeTasks().map(taskRef),
    projects: projects(),
  })
  return { ok: parsed.ok, parsed, error: parsed.error }
}

export interface CreateTaskWithWaitingFields {
  title: string
  status?: string
  project?: string
  priority?: string
  tags?: string[]
  body?: string
  clarify?: string
  type?: string
  attachments?: string[]
  waitingOn?: unknown
}

/** 新建卡 + 自动落“在等谁”（任务 → `阻塞`；项目/外部/人 → waiting 旗） */
export function createTaskWithWaiting(fields: CreateTaskWithWaitingFields): {
  ok: boolean
  task?: any
  flags?: any[]
  error?: string
  code?: string
} {
  const checked = validateWaitingForCreate(fields.waitingOn)
  if (!checked.ok) {
    return {
      ok: false,
      code: String(fields.waitingOn ?? '').trim() ? 'waiting-invalid' : 'waiting-required',
      error: checked.error || '新建卡必须回答“在等谁”',
    }
  }
  const parsed = checked.parsed
  const taskIds = parsed.entries.filter((e) => e.kind === 'task' && e.taskId).map((e) => String(e.taskId))
  const sourceText = `新建卡时答的在等谁：${parsed.raw}`
  const sourceMap: Record<string, string> = {}
  for (const id of taskIds) sourceMap[id] = sourceText
  let task: any
  try {
    task = tasksData.createTask({
      title: fields.title,
      status: fields.status as any,
      project: fields.project,
      priority: fields.priority,
      tags: fields.tags,
      body: fields.body,
      clarify: fields.clarify,
      type: fields.type,
      attachments: fields.attachments,
      blockers: taskIds,
      waitingOn: waitingFieldValue(parsed),
      blockerSources: Object.keys(sourceMap).length ? JSON.stringify(sourceMap) : undefined,
    })
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }

  const flags: any[] = []
  for (const e of parsed.entries) {
    if (e.kind === 'task') {
      appendBlockerAudit({ action: 'add', cardId: task.id, kind: 'task', target: String(e.taskId || ''), source: sourceText, by: 'ai' })
      continue
    }
    const r = addFlag({
      subject: task.id,
      kind: 'waiting',
      target: e.target,
      note: sourceText,
      by: 'ai',
      source: sourceText,
      allowDuplicate: true,
    })
    if (!r.ok || !r.flag) {
      return {
        ok: false,
        task,
        code: 'flag-failed',
        error: `卡已建好（${task.id}），但写等待旗失败：${r.error || '未知原因'} —— 请到卡上补或在阻塞页人工挂旗`,
      }
    }
    flags.push(r.flag)
    appendBlockerAudit({ action: 'add', cardId: task.id, kind: 'flag', target: String(e.target || ''), source: sourceText, by: 'ai', flagId: r.flag.id })
  }
  return { ok: true, task, flags }
}

export interface WaitingEntryView {
  key: string
  kind: 'task' | 'flag'
  blockerId?: string
  flagId?: string
  /** 显示用的“在等谁”（任务标题 / 项目名 / 外部事由 / 人名） */
  target: string
  /** 旗的原始 target（项目:X / 外部:X / 人:X） */
  targetRaw?: string
  targetKind: '任务' | '项目' | '外部' | '人'
  status?: string
  source: string
  by?: string
}

export interface CardWaitingView {
  cardId: string
  cardTitle: string
  cardStatus: string
  project: string
  waitingOn: string
  explicit: 'none' | 'waiting' | 'unfilled'
  entries: WaitingEntryView[]
}

function parseSourceMap(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const o = JSON.parse(raw)
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(o)) out[String(k)] = String(v ?? '')
    return out
  } catch { return {} }
}

function cardView(t: any, flagDoc: any[], byId: Map<string, any>, allProjects: { id: string; name?: string }[]): CardWaitingView {
  const id = String(t?.id || '')
  const waitingOn = String(t?.fm?.waiting_on ?? '').trim()
  const sources = parseSourceMap(t?.fm?.blocker_sources)
  const entries: WaitingEntryView[] = []

  for (const bid of normalizeBlockerIds(t?.fm?.blockers)) {
    const b = byId.get(bid)
    // 源卡已经完成 / 取消 / 找不到 → 不再算“在等”
    if (!b || CLOSED.has(String(b?.fm?.status || ''))) continue
    const source = sources[bid] || (waitingOn ? `新建卡时答的在等谁：${waitingOn}` : '卡上的阻塞字段')
    entries.push({
      key: `task:${id}:${bid}`,
      kind: 'task',
      blockerId: bid,
      target: String(b?.fm?.title || bid),
      targetKind: '任务',
      status: String(b?.fm?.status || ''),
      source,
    })
  }

  for (const f of flagDoc) {
    if (!f || f.closed) continue
    if (String(f.subject || '') !== id) continue
    const kind = String(f.kind || 'waiting')
    const ref = classifyBlockerTarget(f.target, allProjects)
    const source = String(f.source || '').trim() || String(f.note || '').trim()
      || (kind === 'parked' ? '人工挂旗（搁置）' : '人工挂旗')
    entries.push({
      key: `flag:${id}:${String(f.id || '')}`,
      kind: 'flag',
      flagId: String(f.id || ''),
      target: ref.name || String(f.target || '').trim() || (kind === 'parked' ? '搁置' : '（没写等谁）'),
      targetRaw: String(f.target || ''),
      targetKind: kind === 'parked' ? '外部' : ref.kind,
      source,
      by: String(f.by || ''),
    })
  }

  const explicit: CardWaitingView['explicit'] = entries.length
    ? 'waiting'
    : (waitingOn === WAITING_NONE ? 'none' : (waitingOn ? 'waiting' : 'unfilled'))
  return {
    cardId: id,
    cardTitle: String(t?.fm?.title || id),
    cardStatus: String(t?.fm?.status || ''),
    project: projectIdOf(t),
    waitingOn,
    explicit,
    entries,
  }
}

/** 所有卡（活跃 + 归档）的“在等谁”视图：卡面角标 / 卡详情 / 阻塞页共用同一份 */
export function cardWaitingMap(onlyCardId?: string): {
  ok: boolean
  cards: Record<string, CardWaitingView>
  error?: string
} {
  const f = loadFlags()
  if (!f.ok) return { ok: false, cards: {}, error: f.error || 'flags.yaml 读不出来' }
  const list = allTasks()
  const byId = new Map<string, any>()
  for (const t of list) byId.set(String(t?.id || ''), t)
  const projs = projects()
  const cards: Record<string, CardWaitingView> = {}
  const only = String(onlyCardId || '').trim()
  for (const t of list) {
    const id = String(t?.id || '')
    if (!id) continue
    if (only && id !== only) continue
    cards[id] = cardView(t, f.doc.flags, byId, projs)
  }
  return { ok: true, cards }
}

export function cardWaiting(cardId: string): { ok: boolean; card?: CardWaitingView; error?: string } {
  const id = String(cardId || '').trim()
  if (!id) return { ok: false, error: '缺卡 id' }
  const r = cardWaitingMap(id)
  if (!r.ok) return { ok: false, error: r.error }
  return { ok: true, card: r.cards[id] }
}

/** 阻塞页主清单的“任务卡级”行：只列活跃卡里还挂着未终态阻塞源的 */
export function cardBlockerRows(): {
  ok: boolean
  rows: Array<{
    cardId: string
    cardTitle: string
    cardStatus: string
    project: string
    blockerId: string
    blockerTitle: string
    blockerStatus: string
    source: string
  }>
  error?: string
} {
  const r = cardWaitingMap()
  if (!r.ok) return { ok: false, rows: [], error: r.error }
  const activeIds = new Set(activeTasks().map((t) => String(t?.id || '')))
  const rows: Array<{
    cardId: string
    cardTitle: string
    cardStatus: string
    project: string
    blockerId: string
    blockerTitle: string
    blockerStatus: string
    source: string
  }> = []
  for (const c of Object.values(r.cards)) {
    if (!activeIds.has(c.cardId)) continue
    for (const e of c.entries) {
      if (e.kind !== 'task' || !e.blockerId) continue
      rows.push({
        cardId: c.cardId,
        cardTitle: c.cardTitle,
        cardStatus: c.cardStatus,
        project: c.project,
        blockerId: e.blockerId,
        blockerTitle: e.target,
        blockerStatus: String(e.status || ''),
        source: e.source,
      })
    }
  }
  return { ok: true, rows }
}

/** 人点“此项无效”：摘掉一条卡阻塞 / 解掉一面旗，并留痕 */
export function removeBlocker(input: {
  kind?: string
  cardId?: string
  blockerId?: string
  flagId?: string
}): { ok: boolean; error?: string } {
  const kind = String(input?.kind || '').trim()
  if (kind === 'task') {
    const cardId = String(input?.cardId || '').trim()
    const blockerId = String(input?.blockerId || '').trim()
    if (!cardId || !blockerId) return { ok: false, error: '缺卡 id 或阻塞卡 id' }
    const t = tasksData.readTask(cardId)
    if (!t) return { ok: false, error: `找不到卡 ${cardId}` }
    const cur = normalizeBlockerIds(t.fm.blockers)
    if (!cur.includes(blockerId)) return { ok: false, error: '这条阻塞已经不在了（刷新再看）' }
    const next = cur.filter((x) => x !== blockerId)
    const sourceMap = parseSourceMap(t.fm.blocker_sources)
    const source = sourceMap[blockerId] || (String(t.fm.waiting_on || '').trim() ? `新建卡时答的在等谁：${String(t.fm.waiting_on || '').trim()}` : '卡上的阻塞字段')
    delete sourceMap[blockerId]
    const patch: any = { blockers: next }
    if (Object.keys(sourceMap).length) patch.blocker_sources = JSON.stringify(sourceMap)
    else patch.blocker_sources = ''
    const flagOpen = loadFlags()
    const hasFlag = flagOpen.ok && flagOpen.doc.flags.some((f) => !f.closed && String(f.subject || '') === cardId)
    if (!next.length && !hasFlag) patch.waiting_on = WAITING_NONE
    try {
      tasksData.updateTask(cardId, patch)
    } catch (e: any) {
      return { ok: false, error: `撤 ${cardId} 的阻塞失败：${String(e?.message || e)}` }
    }
    appendBlockerAudit({ action: 'remove', cardId, kind: 'task', target: blockerId, source, by: 'human' })
    return { ok: true }
  }
  if (kind === 'flag') {
    const flagId = String(input?.flagId || '').trim()
    if (!flagId) return { ok: false, error: '缺旗 id' }
    const cur = loadFlags()
    if (!cur.ok) return { ok: false, error: cur.error || 'flags.yaml 读不出来' }
    const flag = cur.doc.flags.find((f) => f.id === flagId && !f.closed)
    if (!flag) return { ok: false, error: '这条旗已经不在了（刷新再看）' }
    const r = closeFlag(flagId)
    if (!r.ok) return { ok: false, error: r.error || '解旗失败' }
    appendBlockerAudit({
      action: 'remove',
      cardId: String(flag.subject || ''),
      kind: 'flag',
      target: String(flag.target || ''),
      source: String(flag.source || flag.note || ''),
      by: 'human',
      flagId,
    })
    // 卡上若已没有任何等待，把显式答案改回“无”，详情不再显示“等待中”却空着
    const t = tasksData.readTask(String(flag.subject || ''))
    if (t) {
      const after = loadFlags()
      const hasFlag = after.ok && after.doc.flags.some((f) => !f.closed && String(f.subject || '') === String(flag.subject || ''))
      const hasBlock = normalizeBlockerIds(t.fm.blockers).length > 0
      if (!hasFlag && !hasBlock) {
        try { tasksData.updateTask(t.id, { waiting_on: WAITING_NONE } as any) } catch { /* 不连累解旗 */ }
      }
    }
    return { ok: true }
  }
  return { ok: false, error: 'kind 只能是 task / flag' }
}

/* ── 旧数据一次性清理（2026-12-25 · 筹划 sh-20261223-20lqur）────────────────
 * 用户拍板：旧旗 + 所有卡旧 `阻塞` 字段一次性清掉，不逐条确认、不备份。
 * 只跑一次（marker）；不调用 atomicWrite（它会 rotateBackup），直接写临时文件再改名。
 * ─────────────────────────────────────────────────────────────────────────── */

function cleanupMarkerPath(): string {
  return path.join(getDataDir(), 'task-data', '.blocker-rework-v1.done')
}

/** 从一张任务卡的 frontmatter 里删掉 `阻塞:` / `blockers:` 行（含多行列表） */
export function stripBlockerField(textRaw: string): { text: string; changed: boolean } {
  const text = String(textRaw || '').replace(/\r\n/g, '\n')
  const m = /^(---|===)\n([\s\S]*?)\n(---|===)\n([\s\S]*)$/.exec(text)
  if (!m) return { text: textRaw, changed: false }
  const lines = m[2].split('\n')
  const out: string[] = []
  let skip = false
  let changed = false
  for (const line of lines) {
    if (/^(阻塞|blockers)\s*:/.test(line)) {
      changed = true
      const rest = line.replace(/^(阻塞|blockers)\s*:/, '').trim()
      skip = !rest
      continue
    }
    if (skip) {
      if (/^\s+\S/.test(line) || /^\s*-\s/.test(line)) continue
      skip = false
    }
    out.push(line)
  }
  if (!changed) return { text: textRaw, changed: false }
  return { text: `${m[1]}\n${out.join('\n')}\n${m[3]}\n${m[4]}`, changed: true }
}

function isTaskCardText(text: string): boolean {
  const m = /^(---|===)\n([\s\S]*?)\n(---|===)\n/.exec(String(text || '').replace(/\r\n/g, '\n'))
  if (!m) return false
  return /^id\s*:/m.test(m[2]) && /^标题\s*:/m.test(m[2])
}

function walkTaskFiles(dir: string, out: string[]): void {
  let entries: fs.Dirent[] = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (e.name === '.backup') continue
    const full = path.join(dir, e.name)
    if (e.isDirectory()) { walkTaskFiles(full, out); continue }
    if (e.name.endsWith('.md')) out.push(full)
  }
}

function writeNoBackup(file: string, text: string): void {
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, text, 'utf-8')
  fs.renameSync(tmp, file)
}

export function runBlockerReworkCleanup(): {
  ok: boolean
  skipped?: boolean
  clearedFlags?: number
  clearedCards?: number
  removedBackups?: number
  removedInferred?: boolean
  error?: string
} {
  const marker = cleanupMarkerPath()
  if (fs.existsSync(marker)) return { ok: true, skipped: true }
  try {
    fs.mkdirSync(path.dirname(marker), { recursive: true })
    let clearedFlags = 0
    const fp = flagsPath()
    if (fs.existsSync(fp)) {
      const raw = yaml.load(fs.readFileSync(fp, 'utf-8')) as any
      const list = Array.isArray(raw?.flags) ? raw.flags : []
      clearedFlags = list.length
      const weekly = raw && typeof raw.weekly === 'object' && raw.weekly ? raw.weekly : {}
      const next = [
        '# 挂旗与项目本周（2026-12-25 阻塞重做：旧旗已一次性清空，不备份）',
        '# 旗是"等谁 / 为什么"的关系，不是卡的状态；closed 非空 = 已解。',
        yaml.dump({ version: 2, flags: [], weekly }, { lineWidth: 200, noRefs: true }),
      ].join('\n')
      writeNoBackup(fp, next)
    }
    let clearedCards = 0
    const files: string[] = []
    walkTaskFiles(path.join(getDataDir(), 'task-data'), files)
    for (const file of files) {
      let text = ''
      try { text = fs.readFileSync(file, 'utf-8') } catch { continue }
      if (!isTaskCardText(text)) continue
      // 只清非空的旧阻塞；空的 `阻塞: []` 不动（TS 写卡默认会带空列表，逐张改是纯噪音）。
      const parsed = parseTask(file)
      const bl = parsed && parsed.fm && Array.isArray(parsed.fm.blockers) ? parsed.fm.blockers.filter(Boolean) : []
      if (!bl.length) continue
      const r = stripBlockerField(text)
      if (!r.changed) continue
      writeNoBackup(file, r.text)
      clearedCards += 1
    }
    // 用户拍板“不备份”：连旧 .backup 里带 `阻塞:` 的历史版本也一并清掉，别让旧账从备份里冒出来。
    let removedBackups = 0
    const backupDirs: string[] = []
    const findBackupDirs = (dir: string): void => {
      let entries: fs.Dirent[] = []
      try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        if (!e.isDirectory()) continue
        const full = path.join(dir, e.name)
        if (e.name === '.backup') backupDirs.push(full)
        else findBackupDirs(full)
      }
    }
    findBackupDirs(path.join(getDataDir(), 'task-data'))
    for (const dir of backupDirs) {
      let names: string[] = []
      try { names = fs.readdirSync(dir) } catch { continue }
      for (const name of names) {
        const file = path.join(dir, name)
        let st: fs.Stats
        try { st = fs.statSync(file) } catch { continue }
        if (!st.isFile()) continue
        let text = ''
        try { text = fs.readFileSync(file, 'utf-8') } catch { continue }
        if (!isTaskCardText(text)) continue
        const parsed = parseTask(file)
        const bl = parsed && parsed.fm && Array.isArray(parsed.fm.blockers) ? parsed.fm.blockers.filter(Boolean) : []
        if (!bl.length) continue
        try { fs.unlinkSync(file); removedBackups += 1 } catch { /* 删不掉就留着，下次启动再试 */ }
      }
    }
    let removedInferred = false
    const inf = path.join(getDataDir(), 'task-data', 'blocker-inferred.json')
    if (fs.existsSync(inf)) {
      fs.unlinkSync(inf)
      removedInferred = true
    }
    fs.writeFileSync(marker, JSON.stringify({
      at: new Date().toISOString(),
      clearedFlags,
      clearedCards,
      removedBackups,
      removedInferred,
    }, null, 2) + '\n', 'utf-8')
    return { ok: true, clearedFlags, clearedCards, removedBackups, removedInferred }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}
