/**
 * 方寸“规划答卷”落盘层（2026-12-28）。
 *
 * 三份数据都落在数据根 `task-data/` 下：
 *   · `规划答卷/<id>.json` —— 一份答卷（方寸主进程创建/签收/打回；DSH 插件写回答卷）
 *   · `项目配方/<project>.json` —— 项目级“运行 / 预览配方”（可编辑；配方回写需用户确认）
 *   · `项目标准/<project>.json` —— 项目级标准清单（答卷签收时沉淀；可改、可作废）
 *
 * 与 qa / 筹划同一套口径：读失败不装“没有”，写前备份由既有 atomicWrite 负责。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir, parseRegistry } from './index'
import {
  PLAN_ANSWER_VERSION,
  PLAN_RECIPE_BLANK,
  isPlanAnswerStatus,
  normalizePlanAnswerRecord,
  normalizePlanRecipe,
  normalizeProjectStandard,
  type PlanAnswerRecord,
  type PlanRecipe,
  type ProjectStandard,
} from '../../shared/planAnswer'

const ID_RE = /^[A-Za-z0-9._-]+$/
const MAX_QUESTION = 4000
const ANSWER_DIR = '规划答卷'
const RECIPE_DIR = '项目配方'
const STANDARD_DIR = '项目标准'

export function planAnswerDir(): string {
  return path.join(getTaskDir(), ANSWER_DIR)
}

export function planAnswerFile(id: string): string {
  return path.join(planAnswerDir(), `${String(id || '').trim()}.json`)
}

function repoOfProject(pid: string): string {
  try {
    const row = (parseRegistry(true) as any[]).find((p) => String(p?.id || '') === pid)
    return String(row?.repo || '').trim()
  } catch {
    return ''
  }
}

function insideDir(root: string, abs: string): boolean {
  const r = process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root)
  const a = process.platform === 'win32' ? path.resolve(abs).toLowerCase() : path.resolve(abs)
  return a === r || a.startsWith(r + path.sep)
}

/**
 * 读答卷证据图：只允许读项目仓库或 `task-data/规划答卷/` 下的图片（不是任意路径）。
 * 返回 data URL 给答卷页显示“真画面”证据；读不到就如实报错。
 */
export function readPlanAnswerImageDataUrl(projectRaw: string, pathRaw: string): {
  ok: boolean
  mime?: string
  dataUrl?: string
  error?: string
} {
  const pid = String(projectRaw || '').trim()
  if (!validProject(pid)) return { ok: false, error: `registry 里没有项目“${pid}”` }
  const raw = String(pathRaw || '').trim().replace(/\\/g, '/')
  if (!raw) return { ok: false, error: '图片路径是空的' }
  const roots: string[] = []
  const repo = repoOfProject(pid)
  if (repo) roots.push(path.resolve(repo))
  roots.push(path.resolve(planAnswerDir()))
  // 2026-12-29：答卷会话把截图存成 `task-data/规划答卷/_assets/x.png`（相对数据根），
  // 读图时也要按数据根解析一次；否则每次都报“找不到这张证据图”、页面上真截图全挂。
  const dataRoot = path.resolve(getTaskDir(), '..')
  let abs = ''
  if (path.isAbsolute(raw)) {
    abs = path.resolve(raw)
  } else {
    for (const root of [...roots, dataRoot]) {
      const cand = path.resolve(root, raw)
      if (insideDir(root, cand) && fs.existsSync(cand)) { abs = cand; break }
    }
  }
  if (!abs) return { ok: false, error: '找不到这张证据图：' + raw }
  if (!roots.some((root) => insideDir(root, abs))) {
    return { ok: false, error: '证据图只能来自项目仓库或规划答卷素材目录' }
  }
  const mimeByExt: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
  }
  const mime = mimeByExt[path.extname(abs).toLowerCase()]
  if (!mime) return { ok: false, error: '这不是图片文件：' + raw }
  try {
    const st = fs.statSync(abs)
    if (!st.isFile()) return { ok: false, error: '这不是文件：' + raw }
    if (st.size > 12 * 1024 * 1024) return { ok: false, error: '图片太大（超过 12MB）' }
    const b64 = fs.readFileSync(abs).toString('base64')
    return { ok: true, mime, dataUrl: `data:${mime};base64,${b64}` }
  } catch (e: any) {
    return { ok: false, error: '读证据图失败：' + String((e && e.message) || e) }
  }
}

function planRecipeDir(): string {
  return path.join(getTaskDir(), RECIPE_DIR)
}

export function planRecipeFile(project: string): string {
  return path.join(planRecipeDir(), `${String(project || '').trim()}.json`)
}

function planStandardDir(): string {
  return path.join(getTaskDir(), STANDARD_DIR)
}

export function planStandardFile(project: string): string {
  return path.join(planStandardDir(), `${String(project || '').trim()}.json`)
}

function validId(id: string): boolean {
  return !!id && ID_RE.test(id) && id.length <= 96
}

function validProject(pid: string): boolean {
  if (!validId(pid)) return false
  try {
    return (parseRegistry(true) as any[]).some((p) => String(p?.id || '') === pid)
  } catch {
    return false
  }
}

function nowIso(): string {
  return new Date().toISOString()
}

function dayStamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

export function newPlanAnswerId(): string {
  for (let i = 0; i < 12; i += 1) {
    const id = `pa-${dayStamp()}-${Math.random().toString(36).slice(2, 8)}`
    if (!fs.existsSync(planAnswerFile(id))) return id
  }
  return `pa-${dayStamp()}-${Date.now().toString(36)}`
}

function newStandardId(): string {
  return `std-${dayStamp()}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
}

function readJson(file: string): { ok: boolean; exists: boolean; raw?: any; error?: string } {
  try {
    if (!fs.existsSync(file)) return { ok: true, exists: false }
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'))
    if (!raw || typeof raw !== 'object') return { ok: false, exists: true, error: '文件不是对象，读不到这条记录' }
    return { ok: true, exists: true, raw }
  } catch (e: any) {
    return { ok: false, exists: true, error: '读文件失败：' + String((e && e.message) || e) }
  }
}

function writeJson(file: string, value: unknown): { ok: boolean; error?: string } {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, JSON.stringify(value, null, 2) + '\n')
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: '写文件失败：' + String((e && e.message) || e) }
  }
}

export function readPlanAnswerRecord(idRaw: string): {
  ok: boolean
  exists: boolean
  record?: PlanAnswerRecord
  error?: string
  path: string
} {
  const id = String(idRaw || '').trim()
  const file = planAnswerFile(id)
  if (!validId(id)) return { ok: false, exists: false, error: '规划答卷 ID 不合法', path: file }
  const r = readJson(file)
  if (!r.ok) return { ok: false, exists: true, error: r.error, path: file }
  if (!r.exists) return { ok: true, exists: false, path: file }
  return { ok: true, exists: true, record: normalizePlanAnswerRecord(r.raw, id), path: file }
}

export function writePlanAnswerRecord(rec: PlanAnswerRecord): { ok: boolean; error?: string; path?: string } {
  try {
    if (!validId(rec.id)) return { ok: false, error: '规划答卷 ID 不合法' }
    fs.mkdirSync(planAnswerDir(), { recursive: true })
    const file = planAnswerFile(rec.id)
    atomicWrite(file, JSON.stringify(rec, null, 2) + '\n')
    return { ok: true, path: file }
  } catch (e: any) {
    return { ok: false, error: '写规划答卷失败：' + String((e && e.message) || e) }
  }
}

export function listPlanAnswerRecords(project?: string): {
  ok: boolean
  records: PlanAnswerRecord[]
  error?: string
  dir?: string
} {
  const pid = String(project || '').trim()
  const dir = planAnswerDir()
  try {
    if (!fs.existsSync(dir)) return { ok: true, records: [], dir }
    const out: PlanAnswerRecord[] = []
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const id = name.slice(0, -5)
      if (!validId(id)) continue
      const r = readPlanAnswerRecord(id)
      if (r.ok && r.exists && r.record) {
        if (!pid || r.record.project === pid) out.push(r.record)
      }
    }
    out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return { ok: true, records: out, dir }
  } catch (e: any) {
    return { ok: false, records: [], error: '列规划答卷失败：' + String((e && e.message) || e), dir }
  }
}

/** 建一份答卷（status=asking），不在这里派单；派单在界面走 App 的总闸 + 费用确认。 */
export function createPlanAnswerRecord(
  project: string,
  question: string,
  opts: { fromBlockerFlag?: string; attachments?: string[] } = {},
): {
  ok: boolean
  record?: PlanAnswerRecord
  duplicate?: boolean
  error?: string
} {
  const pid = String(project || '').trim()
  const q = String(question ?? '').replace(/\r\n?/g, '\n').trim()
  const fromBlockerFlag = String(opts?.fromBlockerFlag || '').trim()
  const attachments = (Array.isArray(opts?.attachments) ? opts.attachments : [])
    .map((x: any) => String(x ?? '').trim()).filter(Boolean)
  if (!pid) return { ok: false, error: '缺项目 id' }
  if (!validProject(pid)) return { ok: false, error: `registry 里没有项目“${pid}”` }
  if (!q) return { ok: false, error: '问题是空的 —— 写一句再开规划' }
  if (q.length > MAX_QUESTION) return { ok: false, error: `问题太长了（${q.length} 字）—— 上限 ${MAX_QUESTION} 字` }

  const existing = listPlanAnswerRecords(pid).records
  const dup = existing.find((r) => (r.status === 'asking' || r.status === 'answered') && r.question === q)
  if (dup) {
    // 2026-12-29：从“等规划”阻塞再开同一问时，把阻塞出处补到旧记录上（不重复建记录）
    if (fromBlockerFlag && !dup.fromBlockerFlag) {
      dup.fromBlockerFlag = fromBlockerFlag
      dup.updatedAt = nowIso()
      writePlanAnswerRecord(dup)
    }
    return { ok: true, record: dup, duplicate: true }
  }

  const at = nowIso()
  const rec: PlanAnswerRecord = {
    version: PLAN_ANSWER_VERSION,
    id: newPlanAnswerId(),
    project: pid,
    question: q,
    status: 'asking',
    createdAt: at,
    updatedAt: at,
    dispatchedAt: '',
    answeredAt: '',
    signedAt: '',
    rejectedAt: '',
    rejectReason: '',
    sessionId: '',
    error: '',
    diagnosis: [],
    options: [],
    chosenOption: '',
    standards: [],
    steps: [],
    notes: '',
    recipeProposal: null,
    recipeAdopted: false,
    convertedTaskIds: [],
    fromBlockerFlag,
    lawSuggestions: [],
    attachments,
  }
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec, duplicate: false }
}

export function markPlanAnswerDispatched(idRaw: string): { ok: boolean; record?: PlanAnswerRecord; error?: string } {
  const r = readPlanAnswerRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷' }
  const rec = r.record
  rec.status = 'asking'
  rec.error = ''
  rec.dispatchedAt = nowIso()
  rec.updatedAt = rec.dispatchedAt
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/** 派单没发出去：把原因写给人看（不假装已经派了）。 */
export function failPlanAnswerDispatch(idRaw: string, error: string): { ok: boolean; record?: PlanAnswerRecord; error?: string } {
  const r = readPlanAnswerRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷' }
  const rec = r.record
  if (rec.status === 'answered' || rec.status === 'signed') return { ok: true, record: rec }
  rec.error = String(error || '').trim()
  rec.updatedAt = nowIso()
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

// ── 项目配方 ───────────────────────────────────────────────────────────────

export function readPlanRecipe(projectRaw: string): {
  ok: boolean
  exists: boolean
  recipe: PlanRecipe
  updatedAt?: string
  error?: string
} {
  const pid = String(projectRaw || '').trim()
  if (!validId(pid)) return { ok: false, exists: false, recipe: { ...PLAN_RECIPE_BLANK }, error: '项目 id 不合法' }
  const r = readJson(planRecipeFile(pid))
  if (!r.ok) return { ok: false, exists: true, recipe: { ...PLAN_RECIPE_BLANK }, error: r.error }
  if (!r.exists) return { ok: true, exists: false, recipe: { ...PLAN_RECIPE_BLANK } }
  const recipe = normalizePlanRecipe(r.raw && r.raw.recipe) || { ...PLAN_RECIPE_BLANK }
  return { ok: true, exists: true, recipe, updatedAt: String((r.raw && r.raw.updatedAt) || '') }
}

export function savePlanRecipe(
  projectRaw: string,
  inputRaw: any,
): { ok: boolean; recipe?: PlanRecipe; updatedAt?: string; error?: string } {
  const pid = String(projectRaw || '').trim()
  if (!validProject(pid)) return { ok: false, error: `registry 里没有项目“${pid}”` }
  const recipe = normalizePlanRecipe(inputRaw) || { ...PLAN_RECIPE_BLANK }
  const at = nowIso()
  const w = writeJson(planRecipeFile(pid), { version: 1, project: pid, recipe, updatedAt: at })
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, recipe, updatedAt: at }
}

// ── 项目标准清单 ───────────────────────────────────────────────────────────

export interface ProjectStandardsDoc {
  version: number
  project: string
  standards: ProjectStandard[]
  updatedAt?: string
}

function normalizeProjectStandardsDoc(raw: any, project: string): ProjectStandardsDoc {
  const r = raw && typeof raw === 'object' ? raw : {}
  const rows = (Array.isArray(r.standards) ? r.standards : [])
    .map((x: any, i: number) => normalizeProjectStandard(x, `std-legacy-${i + 1}`))
    .filter((x: ProjectStandard | null): x is ProjectStandard => !!x)
  return {
    version: Number(r.version) || 1,
    project: String(r.project || project || '').trim(),
    standards: rows,
    updatedAt: String(r.updatedAt || '').trim(),
  }
}

export function readPlanStandards(projectRaw: string): {
  ok: boolean
  exists: boolean
  standards: ProjectStandard[]
  updatedAt?: string
  error?: string
} {
  const pid = String(projectRaw || '').trim()
  if (!validId(pid)) return { ok: false, exists: false, standards: [], error: '项目 id 不合法' }
  const r = readJson(planStandardFile(pid))
  if (!r.ok) return { ok: false, exists: true, standards: [], error: r.error }
  if (!r.exists) return { ok: true, exists: false, standards: [] }
  const doc = normalizeProjectStandardsDoc(r.raw, pid)
  return { ok: true, exists: true, standards: doc.standards, updatedAt: doc.updatedAt }
}

export function addPlanStandard(
  projectRaw: string,
  textRaw: string,
  opts: { fromAnswer?: string; fromOption?: string; source?: string } = {},
): { ok: boolean; standard?: ProjectStandard; duplicate?: boolean; error?: string } {
  const pid = String(projectRaw || '').trim()
  const text = String(textRaw ?? '').replace(/\r\n?/g, '\n').trim()
  if (!validProject(pid)) return { ok: false, error: `registry 里没有项目“${pid}”` }
  if (!text) return { ok: false, error: '标准是空的' }
  const cur = readPlanStandards(pid)
  if (!cur.ok) return { ok: false, error: cur.error || '读不到项目标准清单' }
  const dup = cur.standards.find((s) => s.text.trim() === text)
  if (dup) return { ok: true, standard: dup, duplicate: true }
  const at = nowIso()
  const standard: ProjectStandard = {
    id: newStandardId(),
    text,
    active: true,
    fromAnswer: String(opts.fromAnswer || '').trim(),
    fromOption: String(opts.fromOption || '').trim(),
    source: String(opts.source || '').trim(),
    createdAt: at,
    updatedAt: at,
  }
  const doc: ProjectStandardsDoc = {
    version: 1,
    project: pid,
    standards: [...cur.standards, standard],
    updatedAt: at,
  }
  const w = writeJson(planStandardFile(pid), doc)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, standard, duplicate: false }
}

export function updatePlanStandard(
  projectRaw: string,
  sidRaw: string,
  textRaw: string,
): { ok: boolean; standard?: ProjectStandard; error?: string } {
  const pid = String(projectRaw || '').trim()
  const sid = String(sidRaw || '').trim()
  const text = String(textRaw ?? '').replace(/\r\n?/g, '\n').trim()
  if (!validId(pid)) return { ok: false, error: '项目 id 不合法' }
  if (!text) return { ok: false, error: '标准不能改成空的' }
  const cur = readPlanStandards(pid)
  if (!cur.ok) return { ok: false, error: cur.error || '读不到项目标准清单' }
  const idx = cur.standards.findIndex((s) => s.id === sid)
  if (idx < 0) return { ok: false, error: '没有这条项目标准' }
  const at = nowIso()
  const next = cur.standards.map((s) => (s.id === sid ? { ...s, text, updatedAt: at } : s))
  const w = writeJson(planStandardFile(pid), { version: 1, project: pid, standards: next, updatedAt: at })
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, standard: next[idx] }
}

export function setPlanStandardActive(
  projectRaw: string,
  sidRaw: string,
  active: boolean,
): { ok: boolean; standard?: ProjectStandard; error?: string } {
  const pid = String(projectRaw || '').trim()
  const sid = String(sidRaw || '').trim()
  if (!validId(pid)) return { ok: false, error: '项目 id 不合法' }
  const cur = readPlanStandards(pid)
  if (!cur.ok) return { ok: false, error: cur.error || '读不到项目标准清单' }
  const idx = cur.standards.findIndex((s) => s.id === sid)
  if (idx < 0) return { ok: false, error: '没有这条项目标准' }
  const at = nowIso()
  const next = cur.standards.map((s) => (s.id === sid ? { ...s, active: active === true, updatedAt: at } : s))
  const w = writeJson(planStandardFile(pid), { version: 1, project: pid, standards: next, updatedAt: at })
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, standard: next[idx] }
}

// ── 答卷签收 / 打回 / 采纳配方 ──────────────────────────────────────────────

export function signPlanAnswerRecord(idRaw: string): {
  ok: boolean
  record?: PlanAnswerRecord
  addedStandards?: number
  error?: string
} {
  const r = readPlanAnswerRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷（可能被删了）' }
  const rec = r.record
  if (rec.status === 'rejected') return { ok: false, error: '这份答卷已打回；要签收请重开一次规划' }
  if (rec.status === 'signed') return { ok: true, record: rec, addedStandards: 0 }
  if (rec.status !== 'answered') {
    return { ok: false, error: '还没有回答卷 —— 等 DSH 把答卷写回来，再来签收' }
  }
  let added = 0
  for (const s of rec.standards) {
    const a = addPlanStandard(rec.project, s.text, {
      fromAnswer: rec.id,
      fromOption: s.fromOption || rec.chosenOption,
      source: s.source,
    })
    if (!a.ok) return { ok: false, error: a.error || '标准写不进项目标准清单' }
    if (a.ok && !a.duplicate) added += 1
  }
  rec.status = 'signed'
  rec.signedAt = nowIso()
  rec.updatedAt = rec.signedAt
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec, addedStandards: added }
}

export function rejectPlanAnswerRecord(idRaw: string, reasonRaw?: string): {
  ok: boolean
  record?: PlanAnswerRecord
  error?: string
} {
  const r = readPlanAnswerRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷（可能被删了）' }
  const rec = r.record
  if (rec.status === 'rejected') return { ok: true, record: rec }
  if (rec.status === 'signed') return { ok: false, error: '已签收的答卷不能打回；要重答请再开一次规划' }
  if (rec.status !== 'answered') return { ok: false, error: '还没有回答卷可打回' }
  rec.status = 'rejected'
  rec.rejectedAt = nowIso()
  rec.rejectReason = String(reasonRaw ?? '').replace(/\r\n?/g, '\n').trim()
  rec.updatedAt = rec.rejectedAt
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec }
}

/** 用户点“采纳配方”：把答卷里的 recipeProposal 写进项目配方（只在这里写，DSH 不直接写）。 */
export function adoptPlanAnswerRecipe(idRaw: string): {
  ok: boolean
  record?: PlanAnswerRecord
  recipe?: PlanRecipe
  error?: string
} {
  const r = readPlanAnswerRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷（可能被删了）' }
  const rec = r.record
  const prop = rec.recipeProposal
  if (!prop || !Object.values(prop).some((x) => String(x || '').trim())) {
    return { ok: false, error: '这份答卷没有带回配方建议' }
  }
  const saved = savePlanRecipe(rec.project, prop)
  if (!saved.ok) return { ok: false, error: saved.error || '配方没写进去' }
  rec.recipeAdopted = true
  rec.updatedAt = nowIso()
  const w = writePlanAnswerRecord(rec)
  if (!w.ok) return { ok: false, error: w.error }
  return { ok: true, record: rec, recipe: saved.recipe }
}

export { PLAN_ANSWER_VERSION }
export type { PlanAnswerRecord, PlanRecipe, ProjectStandard }
export { isPlanAnswerStatus }
