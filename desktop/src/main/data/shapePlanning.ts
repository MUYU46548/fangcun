/**
 * 方寸“筹划”记录读写（2026-12-22）。
 *
 * 只读 / 只写 `task-data/筹划/` 下的独立 JSON，不碰任务卡、问卷、决定、立项契约。
 * DSH 插件的筹划对话也写同一份记录（回合 / 选项 / 被否 / 出稿），所以这里读的时候
 * 一律 normalize，缺字段就补空，不把“插件写了半句”读成“没有这份筹划”。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir, parseRegistry } from './index'
import { readSpec } from './spec'
import { getLog, listLogs, logsForShape, updateLog } from '../services/logs'
import {
  SHAPE_DOC_SECTIONS,
  SHAPE_VERSION,
  buildShapeWorkPrompt,
  shapeDocCheckLines,
  shapeDocHumanLines,
  shapeHasMachineCheck,
  shapeBriefForWork,
  shapeUsableNextSteps,
  isShapeStatus,
  type ShapeAnswer,
  type ShapeDecisionRow,
  type ShapeDispatchAgent,
  type ShapeDoc,
  type ShapeOption,
  type ShapeRecord,
  type ShapeRejected,
  type ShapeRound,
  type ShapeScopeRow,
  type ShapeSheet,
  type ShapeSource,
  type ShapeStatus,
  type ShapeSummary,
} from '../../shared/shapePlanning'

const ID_RE = /^[A-Za-z0-9._-]+$/

export function shapeDir(): string {
  return path.join(getTaskDir(), '筹划')
}

export function shapeFile(id: string): string {
  return path.join(shapeDir(), `${String(id || '').trim()}.json`)
}

export function shapeRelPath(id: string): string {
  return `task-data/筹划/${String(id || '').trim()}.json`
}

function validId(id: string): boolean {
  return !!id && ID_RE.test(id) && id.length <= 96
}

function nowIso(): string {
  return new Date().toISOString()
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.map((x) => asString(x).trim()).filter(Boolean)
}

function normalizeOption(raw: any): ShapeOption | null {
  if (!raw || typeof raw !== 'object') return null
  const key = asString(raw.key).trim()
  const title = asString(raw.title).trim()
  if (!key || !title) return null
  return {
    key,
    title,
    summary: asString(raw.summary),
    includes: asString(raw.includes),
    excludes: asString(raw.excludes),
    cost: asString(raw.cost),
    risk: asString(raw.risk),
    sketchText: asString(raw.sketchText),
    recommended: raw.recommended === true,
    confidence: asString(raw.confidence),
  }
}

function normalizeAnswer(raw: any): ShapeAnswer | null {
  if (!raw || typeof raw !== 'object') return null
  const kind = asString(raw.kind).trim()
  if (!kind) return null
  const reasonsRaw = raw.reasons && typeof raw.reasons === 'object' && !Array.isArray(raw.reasons)
    ? raw.reasons : {}
  const reasons: Record<string, string> = {}
  for (const [k, v] of Object.entries(reasonsRaw)) {
    const s = asString(v).trim()
    if (s) reasons[String(k)] = s
  }
  return {
    kind: kind as ShapeAnswer['kind'],
    keys: asStringArray(raw.keys),
    text: asString(raw.text),
    reason: asString(raw.reason),
    ...(Object.keys(reasons).length ? { reasons } : {}),
    at: asString(raw.at),
  }
}

function normalizeRound(raw: any, index: number): ShapeRound | null {
  if (!raw || typeof raw !== 'object') return null
  const question = asString(raw.question).trim()
  if (!question) return null
  const options = (Array.isArray(raw.options) ? raw.options : [])
    .map(normalizeOption).filter((x): x is ShapeOption => !!x)
  return {
    id: asString(raw.id).trim() || `q${index + 1}`,
    stage: asString(raw.stage),
    question,
    options,
    recommendation: asString(raw.recommendation),
    allowMore: raw.allowMore !== false,
    allowSkip: raw.allowSkip !== false,
    createdAt: asString(raw.createdAt),
    answer: normalizeAnswer(raw.answer),
  }
}

function normalizeRejected(raw: any): ShapeRejected | null {
  if (!raw || typeof raw !== 'object') return null
  const key = asString(raw.key).trim()
  if (!key) return null
  return {
    key,
    title: asString(raw.title),
    reason: asString(raw.reason),
    roundId: asString(raw.roundId),
    at: asString(raw.at),
  }
}

/** 说明里有没有任何内容（字符串非空或数组非空；新字段是数组，不能直接 .trim()）。 */
function docHasContent(doc: any): boolean {
  if (!doc || typeof doc !== 'object') return false
  return Object.values(doc).some((v) => (typeof v === 'string' ? v.trim().length > 0 : Array.isArray(v) && v.length > 0))
}

/** 2026-12-30（卡 1229 · B）：读数组字段（acceptanceChecks / acceptanceHuman）—— 去列表前缀、去空、去重。 */
function normalizeDocList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (item === undefined || item === null) continue
    const line = asString(item).replace(/^\s*[-*+]\s+/, '').trim()
    if (!line || seen.has(line)) continue
    seen.add(line)
    out.push(line)
  }
  return out
}

function normalizeDoc(raw: any): ShapeDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const doc: ShapeDoc = {
    what: asString(raw.what),
    problem: asString(raw.problem),
    usage: asString(raw.usage),
    principles: asString(raw.principles),
    tech: asString(raw.tech),
    rules: asString(raw.rules),
    acceptance: asString(raw.acceptance),
  }
  const checks = normalizeDocList(raw.acceptanceChecks)
  const human = normalizeDocList(raw.acceptanceHuman)
  if (checks !== undefined) doc.acceptanceChecks = checks
  if (human !== undefined) doc.acceptanceHuman = human
  return docHasContent(doc) ? doc : null
}

function normalizeScopeRow(raw: any): ShapeScopeRow | null {
  if (!raw || typeof raw !== 'object') return null
  const item = asString(raw.item).trim()
  if (!item) return null
  return {
    item,
    do: asString(raw.do),
    dont: asString(raw.dont),
    later: asString(raw.later),
    why: asString(raw.why),
  }
}

function normalizeDecisionRow(raw: any): ShapeDecisionRow | null {
  if (!raw || typeof raw !== 'object') return null
  const question = asString(raw.question).trim()
  if (!question) return null
  return {
    question,
    chosen: asString(raw.chosen),
    rejected: asString(raw.rejected),
    why: asString(raw.why),
  }
}

function normalizeSheet(raw: any): ShapeSheet | null {
  if (!raw || typeof raw !== 'object') return null
  const scope = (Array.isArray(raw.scope) ? raw.scope : [])
    .map(normalizeScopeRow).filter((x): x is ShapeScopeRow => !!x)
  const decisions = (Array.isArray(raw.decisions) ? raw.decisions : [])
    .map(normalizeDecisionRow).filter((x): x is ShapeDecisionRow => !!x)
  const flow = asString(raw.flow)
  if (!flow.trim() && !scope.length && !decisions.length) return null
  return { flow, scope, decisions }
}

function normalizeSource(raw: any): ShapeSource | null {
  if (!raw || typeof raw !== 'object') return null
  const text = asString(raw.text).trim()
  if (!text) return null
  return { text, kind: asString(raw.kind) }
}

export function normalizeShapeRecord(raw: any, fallbackId = ''): ShapeRecord {
  const id = asString(raw && raw.id).trim() || fallbackId
  const statusRaw = raw && raw.status
  const status: ShapeStatus = isShapeStatus(statusRaw) ? statusRaw : 'draft'
  const rounds = (Array.isArray(raw && raw.rounds) ? raw.rounds : [])
    .map((r: any, i: number) => normalizeRound(r, i)).filter((x: ShapeRound | null): x is ShapeRound => !!x)
  const rejected = (Array.isArray(raw && raw.rejected) ? raw.rejected : [])
    .map(normalizeRejected).filter((x: ShapeRejected | null): x is ShapeRejected => !!x)
  const sources = (Array.isArray(raw && raw.sources) ? raw.sources : [])
    .map(normalizeSource).filter((x: ShapeSource | null): x is ShapeSource => !!x)
  const created = asString(raw && raw.createdAt) || nowIso()
  const dispatchAgent = asString(raw && raw.dispatchAgent).trim()
  const pausedAt = asString(raw && raw.pausedAt).trim()
  const acceptedFromRaw = asString(raw && raw.acceptedFrom).trim()
  const acceptedFrom: ShapeStatus | null = acceptedFromRaw === 'signed' || acceptedFromRaw === 'project' || acceptedFromRaw === 'dispatched'
    ? acceptedFromRaw : null
  return {
    version: Number(raw && raw.version) || SHAPE_VERSION,
    id,
    title: asString(raw && raw.title).trim() || '未命名筹划',
    idea: asString(raw && raw.idea).trim(),
    status,
    createdAt: created,
    updatedAt: asString(raw && raw.updatedAt) || created,
    project: asString(raw && raw.project).trim(),
    sessionId: asString(raw && raw.sessionId).trim(),
    ...(pausedAt ? { pausedAt } : {}),
    ...(dispatchAgent === 'DSH' || dispatchAgent === '其他 AI'
      ? { dispatchAgent: dispatchAgent as ShapeDispatchAgent }
      : {}),
    ...(asString(raw && raw.acceptedAt).trim() ? { acceptedAt: asString(raw && raw.acceptedAt).trim() } : {}),
    ...(acceptedFrom ? { acceptedFrom } : {}),
    ...(asString(raw && raw.rejectedAt).trim() ? { rejectedAt: asString(raw && raw.rejectedAt).trim() } : {}),
    ...(asString(raw && raw.brief).trim() ? { brief: asString(raw && raw.brief).trim() } : {}),
    rounds,
    rejected,
    open: asStringArray(raw && raw.open),
    doc: normalizeDoc(raw && raw.doc),
    sheet: normalizeSheet(raw && raw.sheet),
    ...(sources.length ? { sources } : {}),
  }
}

function readShapeFileById(id: string): { ok: boolean; exists: boolean; record?: ShapeRecord; error?: string; path: string; relPath: string } {
  const file = shapeFile(id)
  const relPath = shapeRelPath(id)
  if (!validId(id)) return { ok: false, exists: false, error: '筹划 ID 不合法', path: file, relPath }
  try {
    if (!fs.existsSync(file)) return { ok: true, exists: false, path: file, relPath }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (!raw || typeof raw !== 'object') {
      return { ok: false, exists: true, error: '筹划文件不是对象，读不到这条记录', path: file, relPath }
    }
    return { ok: true, exists: true, record: normalizeShapeRecord(raw, id), path: file, relPath }
  } catch (e: any) {
    return {
      ok: false,
      exists: true,
      error: '读筹划记录失败：' + String((e && e.message) || e),
      path: file,
      relPath,
    }
  }
}

export function readShapeRecord(idRaw: string): {
  ok: boolean
  exists: boolean
  record?: ShapeRecord
  error?: string
  path: string
  relPath: string
} {
  const id = asString(idRaw).trim()
  return readShapeFileById(id)
}

function writeShapeRecord(rec: ShapeRecord): { ok: boolean; error?: string; path?: string; relPath?: string } {
  try {
    if (!validId(rec.id)) return { ok: false, error: '筹划 ID 不合法' }
    fs.mkdirSync(shapeDir(), { recursive: true })
    const file = shapeFile(rec.id)
    atomicWrite(file, JSON.stringify(rec, null, 2) + '\n')
    return { ok: true, path: file, relPath: shapeRelPath(rec.id) }
  } catch (e: any) {
    return { ok: false, error: '写筹划记录失败：' + String((e && e.message) || e) }
  }
}

function summaryOf(rec: ShapeRecord): ShapeSummary {
  return {
    id: rec.id,
    title: rec.title,
    idea: rec.idea,
    status: rec.status,
    project: rec.project || '',
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    rounds: rec.rounds.length,
    open: rec.open.length,
    hasDoc: !!docHasContent(rec.doc),
    hasSheet: !!rec.sheet,
  }
}

export function listShapeRecords(): { ok: boolean; records: ShapeSummary[]; error?: string; dir: string } {
  const dir = shapeDir()
  try {
    if (!fs.existsSync(dir)) return { ok: true, records: [], dir }
    const out: ShapeSummary[] = []
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (!validId(id)) continue
      const r = readShapeFileById(id)
      if (r.ok && r.exists && r.record) out.push(summaryOf(r.record))
    }
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    return { ok: true, records: out, dir }
  } catch (e: any) {
    return { ok: false, records: [], error: '列筹划记录失败：' + String((e && e.message) || e), dir }
  }
}

export function newShapeId(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const day = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
  for (let i = 0; i < 12; i += 1) {
    const rand = Math.random().toString(36).slice(2, 8)
    const id = `sh-${day}-${rand}`
    if (!fs.existsSync(shapeFile(id))) return id
  }
  return `sh-${day}-${Date.now().toString(36)}`
}

export function createShapeRecord(input: { idea?: string; title?: string; project?: string }): {
  ok: boolean
  record?: ShapeRecord
  error?: string
  relPath?: string
} {
  const idea = asString(input && input.idea).replace(/\r\n?/g, '\n').trim()
  if (!idea) return { ok: false, error: '先说一句你想做成什么样' }
  if (idea.length > 4000) return { ok: false, error: '第一句太长了（超过 4000 字）；先留一句就行，细节在会话里问' }
  const project = asString(input && input.project).trim()
  if (project) {
    let known: any[] = []
    try { known = parseRegistry(true) as any[] } catch { known = [] }
    if (!known.some((p) => String(p?.id || '') === project)) {
      return { ok: false, error: `registry 里没有项目“${project}”` }
    }
  }
  const id = newShapeId()
  const first = idea.replace(/\s+/g, ' ').trim()
  const title = asString(input && input.title).trim() || (first.length > 36 ? first.slice(0, 36) + '…' : first)
  const at = nowIso()
  const rec: ShapeRecord = normalizeShapeRecord({
    version: SHAPE_VERSION,
    id,
    title,
    idea,
    project,
    status: 'draft',
    createdAt: at,
    updatedAt: at,
    rounds: [],
    rejected: [],
    open: [],
    doc: null,
    sheet: null,
  }, id)
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec, relPath: shapeRelPath(id) }
}

export function signShapeRecord(idRaw: string): { ok: boolean; status?: ShapeStatus; error?: string; record?: ShapeRecord } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能被删了）' }
  const rec = r.record
  if (rec.status === 'draft' || rec.status === 'talking') {
    return { ok: false, error: '这间筹划还没出稿 —— 先在 DSH 里把话问完说过“行了”，再来签收' }
  }
  if (rec.status === 'rejected') {
    return { ok: false, error: '这份筹划已判否关张，不能再签收' }
  }
  if (!docHasContent(rec.doc) || !rec.sheet) {
    return { ok: false, error: '还没有可签收的说明和一眼全的表' }
  }
  // 2026-12-30（卡 1229 筹划验收加机检 · B）：带新字段的筹划，签收前必须至少有 1 条能机检的判据；
  // 旧记录没有 acceptanceChecks 字段，仍按原文可读 / 可签收（不拿新规卡旧数据）。
  if (rec.doc && Object.prototype.hasOwnProperty.call(rec.doc, 'acceptanceChecks') && !shapeHasMachineCheck(rec.doc)) {
    return { ok: false, error: '这份筹划的机检判据（acceptanceChecks）里没有一条是 cmd / str / num / file 四类 —— 先补齐再签收（旧筹划没有该字段不受影响）' }
  }
  if (rec.status === 'ready') {
    // 2026-12-29：发起筹划时已预选项目 → 签收即“已立项”（与事后挂项目同一状态）。
    rec.status = rec.project ? 'project' : 'signed'
    delete rec.pausedAt
    // 2026-12-27：开工简报随签收冻结；新版筹划由会话写好 brief，
    // 旧版缺字段时从签收稿确定性地摘一份（不调模型、不改用户原文）。
    if (!String(rec.brief || '').trim()) {
      const derived = shapeBriefForWork(rec)
      if (derived) rec.brief = derived
    }
    rec.updatedAt = nowIso()
    const w = writeShapeRecord(rec)
    if (!w.ok) return { ok: false, error: w.error }
  }
  return { ok: true, status: rec.status, record: rec }
}

/**
 * 2026-12-27（用户拍板）：判否 / 关张。
 * 只由用户手动点；不按 token、超时或后继数量自动判死。
 * 判否后整条筹划链关张：不再派单、不再接后继；链上日志原样留着（不改状态、不删日志）。
 */
export function rejectShapeRecord(idRaw: string): {
  ok: boolean
  error?: string
  record?: ShapeRecord
} {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能被删了）' }
  const rec = r.record
  if (rec.status === 'rejected') return { ok: true, record: rec }
  if (rec.status === 'accepted') {
    return { ok: false, error: '这份筹划已验收；要判否请先撤回验收' }
  }
  rec.status = 'rejected'
  rec.rejectedAt = nowIso()
  rec.updatedAt = rec.rejectedAt
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/**
 * 2026-12-27（用户 2026-12-26 第 1 条）：签收阶段不是只有“签”一条路。
 * 退回重谈 = ready → talking：说明和一眼全先保留，用户回 DSH 接着说；重新出稿后还要再签收。
 * 不删记录、不清会话、不改说明正文 —— 只改状态。
 */
export function rejectShapeSign(idRaw: string): { ok: boolean; status?: ShapeStatus; error?: string; record?: ShapeRecord } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能被删了）' }
  const rec = r.record
  if (rec.status !== 'ready') {
    return { ok: false, error: '只有待签收的筹划可以退回重谈' }
  }
  rec.status = 'talking'
  rec.updatedAt = nowIso()
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, status: rec.status, record: rec }
}

export function cancelledShapeDir(): string {
  return path.join(shapeDir(), '.cancelled')
}

export function cancelledShapeRelPath(id: string): string {
  return `task-data/筹划/.cancelled/${String(id || '').trim()}.json`
}

/**
 * 2026-12-27（用户 2026-12-26 第 1/2 条）：撤销整份筹划。
 * 破坏性动作（由界面二次确认），但记录不物理删除 —— 原样移到 `task-data/筹划/.cancelled/`，
 * 列表与 read 都不再看见它，需要找回时还能把那颗 JSON 放回 `task-data/筹划/`。
 */
export function cancelShapeRecord(idRaw: string): {
  ok: boolean
  error?: string
  path?: string
  relPath?: string
} {
  const id = asString(idRaw).trim()
  if (!validId(id)) return { ok: false, error: '筹划 ID 不合法' }
  const r = readShapeRecord(id)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能已经被撤销）' }
  try {
    const dir = cancelledShapeDir()
    fs.mkdirSync(dir, { recursive: true })
    const raw = JSON.parse(fs.readFileSync(r.path, 'utf-8'))
    if (!raw || typeof raw !== 'object') return { ok: false, error: '筹划文件不是对象，不能撤销' }
    const at = nowIso()
    raw.cancelledAt = at
    raw.updatedAt = at
    const dest = path.join(dir, `${id}.json`)
    atomicWrite(dest, JSON.stringify(raw, null, 2) + '\n')
    fs.unlinkSync(r.path)
    return { ok: true, path: dest, relPath: cancelledShapeRelPath(id) }
  } catch (e: any) {
    return { ok: false, error: '撤销筹划失败：' + String((e && e.message) || e) }
  }
}

export function linkShapeProject(idRaw: string, projectRaw: string): { ok: boolean; error?: string; record?: ShapeRecord } {
  const project = asString(projectRaw).trim()
  if (project && !/^[A-Za-z0-9._-]+$/.test(project)) return { ok: false, error: '项目 id 不合法' }
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划' }
  const rec = r.record
  if (rec.status === 'rejected') {
    return { ok: false, error: '这份筹划已判否关张，不能再挂项目' }
  }
  if (rec.status === 'draft' || rec.status === 'talking' || rec.status === 'ready') {
    return { ok: false, error: '先签收这份筹划，再挂到项目' }
  }
  rec.project = project
  if (!project) {
    // 2026-12-25（筹划 sh-20261223-20lqur）：挂到项目可清空；挂空后派单走 DSH 默认工作区。
    if (rec.status === 'project') rec.status = 'signed'
  } else if (rec.status === 'signed' || rec.status === 'project') {
    rec.status = 'project'
  }
  rec.updatedAt = nowIso()
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

export function markShapeDispatched(idRaw: string, sessionIdRaw?: string, dispatchAgentRaw?: string): { ok: boolean; error?: string; record?: ShapeRecord } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划' }
  const rec = r.record
  if (rec.status === 'rejected') {
    return { ok: false, error: '这份筹划已判否关张，不能再派单' }
  }
  if (rec.status === 'draft' || rec.status === 'talking' || rec.status === 'ready') {
    return { ok: false, error: '先签收这份筹划，再派出去开工' }
  }
  if (rec.status === 'accepted') {
    return { ok: false, error: '这份筹划已验收；要重派请先撤回验收' }
  }
  if (sessionIdRaw) rec.sessionId = asString(sessionIdRaw).trim()
  const dispatchAgent = asString(dispatchAgentRaw).trim()
  if (dispatchAgent === 'DSH' || dispatchAgent === '其他 AI') rec.dispatchAgent = dispatchAgent
  rec.status = 'dispatched'
  rec.updatedAt = nowIso()
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/**
 * 用户验收这份筹划（2026-12-25 问卷：以筹划验收为准；日志完成不会自动走到这里）。
 * 2026-12-28 用户纠偏：真实用户可能永不点“派给 DSH 开工” —— 已签收 / 已立项 / 已派单都能验收；
 * 记下验收前状态 acceptedFrom，撤回时回到原状态。未签收（draft / talking / ready）仍不能验收。
 */
export function acceptShapeRecord(idRaw: string): { ok: boolean; error?: string; record?: ShapeRecord } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能被删了）' }
  const rec = r.record
  if (rec.status === 'rejected') {
    return { ok: false, error: '这份筹划已判否关张，不能再验收' }
  }
  if (rec.status === 'accepted') return { ok: true, record: rec }
  if (rec.status !== 'signed' && rec.status !== 'project' && rec.status !== 'dispatched') {
    return { ok: false, error: '先签收这份筹划，再来验收' }
  }
  rec.acceptedFrom = rec.status
  rec.status = 'accepted'
  rec.acceptedAt = nowIso()
  rec.updatedAt = nowIso()
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/**
 * 撤回验收（误点/还要继续做）：accepted → 验收前的状态（acceptedFrom）。
 * 旧记录没有 acceptedFrom 时仍回 dispatched；立项被挂空 / 签收后又挂项目的按当前 project 修正。
 */
export function reopenShapeAcceptance(idRaw: string): { ok: boolean; error?: string; record?: ShapeRecord } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能被删了）' }
  const rec = r.record
  if (rec.status !== 'accepted') return { ok: false, error: '这份筹划还没验收' }
  let back: ShapeStatus = rec.acceptedFrom === 'signed' || rec.acceptedFrom === 'project' || rec.acceptedFrom === 'dispatched'
    ? rec.acceptedFrom : 'dispatched'
  if (back === 'project' && !String(rec.project || '').trim()) back = 'signed'
  if (back === 'signed' && String(rec.project || '').trim()) back = 'project'
  rec.status = back
  rec.acceptedAt = undefined
  rec.acceptedFrom = undefined
  rec.updatedAt = nowIso()
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/** 筹划会话已发起（派单文件已写入 / 插件已接手）；失败时留在 draft，允许重试。 */
export function markShapeTalking(idRaw: string, sessionIdRaw?: string): { ok: boolean; error?: string; record?: ShapeRecord } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划' }
  const rec = r.record
  if (rec.status === 'rejected') {
    return { ok: false, error: '这份筹划已判否关张，不能再发起对话' }
  }
  if (sessionIdRaw) rec.sessionId = asString(sessionIdRaw).trim()
  if (rec.status === 'draft') rec.status = 'talking'
  rec.updatedAt = nowIso()
  const w = writeShapeRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

function mdCell(v: unknown): string {
  return asString(v).replace(/\r\n?/g, '\n').replace(/\|/g, '\\|').replace(/\n/g, '<br>').trim()
}

function mdBlock(v: unknown): string {
  return asString(v).replace(/\r\n?/g, '\n').trim()
}

export function renderShapeMarkdown(rec: ShapeRecord): string {
  const lines: string[] = []
  lines.push(`# 筹划说明 · ${rec.title}`, '')
  lines.push(`> 状态：${rec.status} · 记于 ${rec.createdAt}`)
  if (rec.project) lines.push(`> 项目：${rec.project}`)
  lines.push('')
  lines.push('## 用户最初的一句话', '', rec.idea || '（未写）', '')
  if (rec.brief) lines.push('## 开工简报', '', mdBlock(rec.brief), '')
  if (rec.doc) {
    for (const s of SHAPE_DOC_SECTIONS) {
      lines.push(`## ${s.title}`, '', mdBlock(rec.doc[s.key]) || '（未写）', '')
      if (s.key === 'acceptance') {
        const checks = shapeDocCheckLines(rec.doc)
        const human = shapeDocHumanLines(rec.doc)
        if (checks.length) lines.push('### 机检判据', '', ...checks.map((x) => `- ${mdBlock(x)}`), '')
        if (human.length) lines.push('### 人检条目', '', ...human.map((x) => `- ${mdBlock(x)}`), '')
      }
    }
  } else {
    lines.push('## 说明', '', '（还没出稿）', '')
  }
  lines.push('## 还没定的', '')
  if (rec.open.length) lines.push(...rec.open.map((x) => `- ${mdBlock(x)}`))
  else lines.push('（没有未定项）')
  lines.push('')
  if (rec.sheet) {
    lines.push('## 一眼全', '')
    if (rec.sheet.flow) lines.push('**主流程**', '', mdBlock(rec.sheet.flow), '')
    if (rec.sheet.scope.length) {
      lines.push('| 项 | 做 | 不做 | 留后 | 为什么 |', '|---|---|---|---|---|')
      for (const x of rec.sheet.scope) {
        lines.push(`| ${mdCell(x.item)} | ${mdCell(x.do)} | ${mdCell(x.dont)} | ${mdCell(x.later)} | ${mdCell(x.why)} |`)
      }
      lines.push('')
    }
    if (rec.sheet.decisions.length) {
      lines.push('| 问题 | 选了什么 | 否了什么 | 为什么 |', '|---|---|---|---|')
      for (const x of rec.sheet.decisions) {
        lines.push(`| ${mdCell(x.question)} | ${mdCell(x.chosen)} | ${mdCell(x.rejected)} | ${mdCell(x.why)} |`)
      }
      lines.push('')
    }
  }
  if (rec.rejected.length) {
    lines.push('## 被否掉的选项（不再重复摆）', '')
    for (const x of rec.rejected) {
      lines.push(`- ${x.roundId ? `[${x.roundId}] ` : ''}${x.title || x.key}${x.reason ? ` —— ${x.reason}` : ''}`)
    }
    lines.push('')
  }
  if (rec.sources && rec.sources.length) {
    lines.push('## 来源', '')
    for (const x of rec.sources) lines.push(`- ${x.text}${x.kind ? `（${x.kind}）` : ''}`)
    lines.push('')
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

/**
 * 2026-12-27（用户拍板：在跑老链接管）：
 * 允许用户指定一条在跑链的当前尾节点，在方寸里给它盖上某份筹划的徽章（写 `from_shape`）。
 * 只从该节点往后算（前向闭包），不回看上游；只认链尾、只认还没有别家徽章的日志。
 * 不改日志状态、不删日志。
 */
export function adoptShapeLog(shapeIdRaw: string, logIdRaw: string): {
  ok: boolean
  error?: string
  already?: boolean
  record?: ShapeRecord
  log?: any
} {
  const shapeId = asString(shapeIdRaw).trim()
  const logId = asString(logIdRaw).trim()
  if (!shapeId || !logId) return { ok: false, error: '缺筹划 id 或日志 id' }
  const r = readShapeRecord(shapeId)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划（可能被删了）' }
  const rec = r.record
  if (rec.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再接管日志' }
  if (rec.status === 'draft' || rec.status === 'talking' || rec.status === 'ready') {
    return { ok: false, error: '先签收这份筹划，再接管在跑日志' }
  }
  if (rec.status === 'accepted') return { ok: false, error: '这份筹划已验收，不能再接管在跑日志' }
  const log = getLog(logId)
  if (!log) return { ok: false, error: '没有这条日志' }
  const existing = asString(log.fromShape).trim()
  if (existing) {
    if (existing === shapeId) return { ok: true, already: true, record: rec, log }
    return { ok: false, error: `这条日志已经属于另一份筹划（${existing}），不能抢` }
  }
  const all = listLogs()
  // 2026-12-27：不只认节点自己的 from_shape —— 没有徽章的继承节点也已经有归属。
  // 从所有徽章出发沿 continues_from 做前向闭包，算出每个节点的归属；别家筹划的
  // 继承链尾同样不许抢（否则会把别人的链截断）。
  const children = new Map<string, any[]>()
  for (const l of all) {
    const cf = String(l.continueFrom || '')
    if (!cf) continue
    const arr = children.get(cf) || []
    arr.push(l)
    children.set(cf, arr)
  }
  const owner = new Map<string, string>()
  const queue: any[] = []
  for (const l of all) {
    const fs = String(l.fromShape || '')
    if (!fs) continue
    owner.set(String(l.id), fs)
    queue.push(l)
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    const own = owner.get(String(cur.id)) || ''
    for (const childLog of children.get(String(cur.id)) || []) {
      const cid = String(childLog.id)
      if (owner.has(cid)) continue
      owner.set(cid, own)
      queue.push(childLog)
    }
  }
  const ownedBy = owner.get(logId) || ''
  if (ownedBy) {
    if (ownedBy === shapeId) return { ok: true, already: true, record: rec, log }
    return { ok: false, error: `这条日志已经在筹划 ${ownedBy} 的链里（含继承），不能抢` }
  }
  const child = all.find((l) => String(l.continueFrom || '') === logId)
  if (child) {
    return { ok: false, error: `这条日志后面还有续写（${child.id}），只能接管当前链尾` }
  }
  const upd = updateLog(logId, { fromShape: shapeId })
  if (!upd.ok) return { ok: false, error: upd.error || '给日志盖筹划徽章失败' }
  return { ok: true, record: rec, log: upd.data }
}

/**
 * 开工提示词（DSH 派单 / 复制给其他 AI 共用）。
 * 2026-12-27 精简：只发项目 / 仓库 / 一句任务、开工简报、验收原文、可选接力附言；
 * 不再内联整份说明 / 一眼全 / 已否列表，项目规范只给路径。
 */
export function shapeWorkPrompt(idRaw: string, opts: { includeFull?: boolean; relay?: boolean } = {}): {
  ok: boolean
  error?: string
  text?: string
  chars?: number
  relPath?: string
} {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划' }
  const rec = r.record
  if (!rec.doc || !rec.sheet) return { ok: false, error: '还没出稿，没有可开工的说明' }
  if (rec.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再派单' }
  if (rec.status === 'draft' || rec.status === 'talking' || rec.status === 'ready') {
    return { ok: false, error: '先签收这份筹划，再生成开工提示词' }
  }
  let projectName = rec.project || ''
  let projectRepo = ''
  if (rec.project) {
    try {
      for (const p of parseRegistry(true) as any[]) {
        if (String(p?.id || '') === rec.project) {
          projectName = String(p?.name || rec.project)
          projectRepo = String(p?.repo || '').trim()
          break
        }
      }
    } catch { /* 读不到 registry 就只给项目 id */ }
  }
  let specPath = ''
  if (rec.project) {
    try {
      const spec = readSpec(rec.project)
      if (spec.exists && spec.path) specPath = String(spec.path).replace(/\\/g, '/')
    } catch { /* 读不到规范路径就不带规范行 */ }
  }
  let relay: { id: string; title: string; nextSteps: string; content?: string; includeFull?: boolean } | null = null
  if (opts.relay !== false) {
    const list = logsForShape(rec.id)
    const tail = list.length ? list[list.length - 1] : null
    if (tail) {
      const next = shapeUsableNextSteps(tail.nextSteps)
      const includeFull = opts.includeFull === true
      const content = includeFull ? String(tail.content || '') : ''
      if (next || content.trim()) {
        relay = {
          id: String(tail.id || ''),
          title: String(tail.title || ''),
          nextSteps: next,
          includeFull,
          content,
        }
      }
    }
  }
  const text = buildShapeWorkPrompt(rec, {
    projectName,
    projectRepo,
    specPath,
    relay,
  })
  return { ok: true, text, chars: text.length, relPath: shapeRelPath(rec.id) }
}

export function exportShapeMarkdown(idRaw: string): { ok: boolean; error?: string; path?: string; relPath?: string } {
  const r = readShapeRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这条筹划' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这条筹划' }
  if (!r.record.doc || !r.record.sheet) return { ok: false, error: '还没出稿，没有可导出的说明' }
  try {
    fs.mkdirSync(shapeDir(), { recursive: true })
    const file = path.join(shapeDir(), `${r.record.id}.md`)
    atomicWrite(file, renderShapeMarkdown(r.record))
    return { ok: true, path: file, relPath: `task-data/筹划/${r.record.id}.md` }
  } catch (e: any) {
    return { ok: false, error: '导出说明失败：' + String((e && e.message) || e) }
  }
}
