/**
 * 方寸“规划答卷”——回答“这个项目一个问题”的记录（2026-12-28）。
 *
 * 一份答卷 = 选项目 → 写一句问题 → DSH 跑项目/截真画面/读代码 → 带证据答
 * “哪里怪（diagnosis）→ 改成什么样算好（options + 用户选定 → standards）→ 分几步改（steps）”。
 *
 * 状态：asking（已发起，等 DSH 写回答卷）→ answered（待签收）→ signed（已签收，标准进项目清单）
 *       rejected（已打回）。未签收前不能转任务卡；转卡绝不自动派活。
 *
 * 共用方：方寸主进程（创建/签收/打回/转卡/配方/标准）与 DSH 插件（写回答卷）。
 * 记录落在 `<数据根>/task-data/规划答卷/<id>.json`；读取一律 normalize，缺字段补空。
 */

export const PLAN_ANSWER_VERSION = 1

export const PLAN_ANSWER_STATUSES = ['asking', 'answered', 'signed', 'rejected'] as const
export type PlanAnswerStatus = typeof PLAN_ANSWER_STATUSES[number]

export const PLAN_ANSWER_STATUS_LABEL: Record<PlanAnswerStatus, string> = {
  asking: '等回答',
  answered: '待签收',
  signed: '已签收',
  rejected: '已打回',
}

export interface PlanAnswerEvidence {
  label: string
  /** 相对项目仓库的文件路径（图片证据可以是图片路径 / 数据根下答卷素材路径） */
  path: string
  /** 行号范围，例如 12-18 */
  lines: string
  /** 原文短句 */
  quote: string
  /** 画面位置等说明 */
  note: string
}

export interface PlanAnswerDiagnosis {
  issue: string
  evidence: PlanAnswerEvidence[]
}

/** 2–4 个“改成什么样算好”的具体样子。 */
export interface PlanAnswerOption {
  key: string
  title: string
  summary: string
  cost: string
  risk: string
  recommended: boolean
  /** 界面 / 画面类选项可选：文字示意 */
  sketchText: string
  /** 参考图 / 截图的路径 */
  image: string
}

/** 选定一个样子后落成的可看判据。 */
export interface PlanAnswerStandard {
  text: string
  fromOption: string
  source: string
}

export interface PlanAnswerStep {
  title: string
  detail: string
  criteria: string
}

/** 2026-12-29：规划给“项目约法”三件套（硬规范/立项契约/项目方针）的更新建议。 */
export type PlanLawDoc = 'spec' | 'contract' | 'policy'
export const PLAN_LAW_DOCS: Array<{ k: PlanLawDoc; label: string }> = [
  { k: 'spec', label: '项目硬规范' },
  { k: 'contract', label: '立项契约' },
  { k: 'policy', label: '项目方针' },
]
export function planLawDocLabel(doc: unknown): string {
  const k = asStr(doc).trim()
  return PLAN_LAW_DOCS.find((x) => x.k === k)?.label || (k || '未知文件')
}
export interface PlanAnswerLawSuggestion {
  id: string
  doc: PlanLawDoc
  /** 引用的原文 / 现状原句 */
  quote: string
  /** 建议改成 / 新增什么 */
  suggestion: string
  /** 出处（哪条证据 / 哪份答卷） */
  source: string
  /** pending / adopted / dismissed */
  status: string
  time: string
}

/** 项目级“运行 / 预览配方”：怎么启动、打开哪、怎么截真画面、视口多大。 */
export interface PlanRecipe {
  runCommand: string
  previewUrl: string
  screenshotCommand: string
  screenshotScript: string
  viewport: string
  notes: string
}

export interface ProjectStandard {
  id: string
  text: string
  active: boolean
  /** 出自哪份答卷 */
  fromAnswer: string
  /** 出自哪一项样子 */
  fromOption: string
  source: string
  createdAt: string
  updatedAt: string
}

export interface PlanAnswerRecord {
  version: number
  id: string
  project: string
  question: string
  status: PlanAnswerStatus
  createdAt: string
  updatedAt: string
  dispatchedAt: string
  answeredAt: string
  signedAt: string
  rejectedAt: string
  rejectReason: string
  sessionId: string
  error: string
  diagnosis: PlanAnswerDiagnosis[]
  options: PlanAnswerOption[]
  chosenOption: string
  standards: PlanAnswerStandard[]
  steps: PlanAnswerStep[]
  notes: string
  /** DSH 在缺配方时自摸一次带回的配方建议；用户点“采纳配方”才写进项目配方 */
  recipeProposal: PlanRecipe | null
  recipeAdopted: boolean
  /** 已从这份答卷转出的任务卡 id（幂等，防止重复转卡） */
  convertedTaskIds: string[]
  /** 2026-12-29：从哪条“等规划”阻塞旗开的（签收时自动解这条旗；空 = 不是从阻塞开的） */
  fromBlockerFlag: string
  /** 2026-12-29：对项目硬规范 / 立项契约 / 项目方针的更新建议（点采纳才落方寸约法台账） */
  lawSuggestions: PlanAnswerLawSuggestion[]
  /** 2026-12-29：从规划页附上的文件 / 截图绝对路径（规划答卷会话读它们取证） */
  attachments: string[]
}

export const PLAN_RECIPE_BLANK: PlanRecipe = {
  runCommand: '',
  previewUrl: '',
  screenshotCommand: '',
  screenshotScript: '',
  viewport: '',
  notes: '',
}

function asStr(v: unknown): string {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

function asObj(v: unknown): any {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
}

export function isPlanAnswerStatus(v: unknown): v is PlanAnswerStatus {
  return typeof v === 'string' && (PLAN_ANSWER_STATUSES as readonly string[]).includes(v)
}

export function planAnswerStatusLabel(v: unknown): string {
  return isPlanAnswerStatus(v) ? PLAN_ANSWER_STATUS_LABEL[v] : '读不到状态'
}

/** 规划答卷派单标记：插件按 `mode: answer` 开/续“规划答卷 · 项目”会话。 */
export function planAnswerDispatchMarker(id: string): string {
  return ['<!-- fc-plan v1', 'mode: answer', `id: ${String(id || '').trim()}`, '-->'].join('\n')
}

/** 2026-12-29：“等规划”阻塞的 target 写法 —— `规划:<项目 id>`（项目级与卡级同一类）。 */
export const PLAN_WAIT_PREFIX = '规划:'

export function planWaitTarget(projectId: string): string {
  return PLAN_WAIT_PREFIX + String(projectId || '').trim()
}

/** 从等待旗的 target 里认出“等规划”的项目 id；不是等规划返回空串。 */
export function planWaitProjectOf(target: unknown): string {
  const raw = String(target ?? '').trim()
  if (!raw.startsWith(PLAN_WAIT_PREFIX)) return ''
  return raw.slice(PLAN_WAIT_PREFIX.length).trim()
}

/** 2026-12-29：“在等谁”的通用类型（方寸任何页都能记）。 */
export type WaitKind = 'plan' | 'project' | 'external' | 'person'

export const WAIT_KIND_OPTIONS: Array<{ k: WaitKind; label: string; needName: boolean }> = [
  { k: 'plan', label: '等规划', needName: false },
  { k: 'project', label: '等别的项目', needName: true },
  { k: 'external', label: '等外部', needName: true },
  { k: 'person', label: '等人', needName: true },
]

/** 按类型拼 flags.yaml 的 target：等规划=规划:<项目 id>，其余=项目:/外部:/人:<输入>。 */
export function waitTargetFor(kind: WaitKind, name: string, projectId?: string): string {
  const n = String(name ?? '').trim()
  if (kind === 'plan') return planWaitTarget(String(projectId ?? ''))
  if (kind === 'project') return '项目:' + n
  if (kind === 'external') return '外部:' + n
  return '人:' + n
}

export function normalizePlanEvidence(raw: any): PlanAnswerEvidence | null {
  if (typeof raw === 'string') {
    const s = raw.trim()
    return s ? { label: '', path: s, lines: '', quote: '', note: '' } : null
  }
  const o = asObj(raw)
  const label = asStr(o.label).trim()
  let path = asStr(o.path).trim().replace(/\\/g, '/')
  let lines = asStr(o.lines).trim()
  // 允许把 `src/a.ts:12-18` 写在一个 path 里
  if (path && !lines) {
    const m = /^(.*?):(\d+(?:\s*[-–]\s*\d+)?)$/.exec(path)
    if (m) { path = m[1]; lines = m[2].replace(/\s+/g, '') }
  }
  const quote = asStr(o.quote).trim()
  const note = asStr(o.note).trim()
  if (!label && !path && !quote && !note) return null
  return { label, path, lines, quote, note }
}

export function normalizePlanDiagnosis(raw: any): PlanAnswerDiagnosis | null {
  const o = asObj(raw)
  const issue = asStr(o.issue).trim()
  const evidence = (Array.isArray(o.evidence) ? o.evidence : [])
    .map(normalizePlanEvidence).filter((x: PlanAnswerEvidence | null): x is PlanAnswerEvidence => !!x)
  if (!issue && !evidence.length) return null
  return { issue, evidence }
}

export function normalizePlanOption(raw: any, index = 0): PlanAnswerOption | null {
  const o = asObj(raw)
  const key = asStr(o.key).trim() || String.fromCharCode(65 + index)
  const title = asStr(o.title).trim()
  if (!title) return null
  return {
    key,
    title,
    summary: asStr(o.summary).trim(),
    cost: asStr(o.cost).trim(),
    risk: asStr(o.risk).trim(),
    recommended: o.recommended === true,
    sketchText: asStr(o.sketchText),
    image: asStr(o.image).trim().replace(/\\/g, '/'),
  }
}

export function normalizePlanStandard(raw: any): PlanAnswerStandard | null {
  if (typeof raw === 'string') {
    const s = raw.trim()
    return s ? { text: s, fromOption: '', source: '' } : null
  }
  const o = asObj(raw)
  const text = asStr(o.text).trim()
  if (!text) return null
  return {
    text,
    fromOption: asStr(o.fromOption).trim(),
    source: asStr(o.source).trim(),
  }
}

export function normalizePlanStep(raw: any): PlanAnswerStep | null {
  const o = asObj(raw)
  const title = asStr(o.title).trim()
  if (!title) return null
  return {
    title,
    detail: asStr(o.detail).trim(),
    criteria: asStr(o.criteria).trim(),
  }
}

export function normalizePlanRecipe(raw: any): PlanRecipe | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = asObj(raw)
  const rec: PlanRecipe = {
    runCommand: asStr(o.runCommand).trim(),
    previewUrl: asStr(o.previewUrl).trim(),
    screenshotCommand: asStr(o.screenshotCommand).trim(),
    screenshotScript: asStr(o.screenshotScript).trim(),
    viewport: asStr(o.viewport).trim(),
    notes: asStr(o.notes).trim(),
  }
  return Object.values(rec).some((s) => s) ? rec : null
}

/** 归一化一条约法更新建议；doc 认不出或 suggestion 为空 → 丢掉。 */
export function normalizePlanLawSuggestion(raw: any, index = 0): PlanAnswerLawSuggestion | null {
  const o = asObj(raw)
  const docRaw = asStr(o.doc).trim().toLowerCase()
  const doc = planLawDocLabel(docRaw) === '未知文件' ? '' : (docRaw as PlanLawDoc)
  const suggestion = asStr(o.suggestion).trim()
  if (!doc || !suggestion) return null
  const statusRaw = asStr(o.status).trim()
  const status = statusRaw === 'adopted' || statusRaw === 'dismissed' ? statusRaw : 'pending'
  return {
    id: asStr(o.id).trim() || `ls-${index + 1}`,
    doc,
    quote: asStr(o.quote).trim(),
    suggestion,
    source: asStr(o.source).trim(),
    status,
    time: asStr(o.time).trim(),
  }
}

export function normalizeProjectStandard(raw: any, fallbackId = ''): ProjectStandard | null {
  const o = asObj(raw)
  const text = asStr(o.text).trim()
  if (!text) return null
  const created = asStr(o.createdAt).trim()
  return {
    id: asStr(o.id).trim() || fallbackId,
    text,
    active: o.active !== false,
    fromAnswer: asStr(o.fromAnswer).trim(),
    fromOption: asStr(o.fromOption).trim(),
    source: asStr(o.source).trim(),
    createdAt: created,
    updatedAt: asStr(o.updatedAt).trim() || created,
  }
}

export function normalizePlanAnswerRecord(raw: any, fallbackId = ''): PlanAnswerRecord {
  const r = asObj(raw)
  const statusRaw = asStr(r.status).trim()
  const status: PlanAnswerStatus = isPlanAnswerStatus(statusRaw) ? statusRaw : 'asking'
  const created = asStr(r.createdAt).trim() || new Date().toISOString()
  const diagnosis = (Array.isArray(r.diagnosis) ? r.diagnosis : [])
    .map(normalizePlanDiagnosis).filter((x: PlanAnswerDiagnosis | null): x is PlanAnswerDiagnosis => !!x)
  const options = (Array.isArray(r.options) ? r.options : [])
    .map((o: any, i: number) => normalizePlanOption(o, i)).filter((x: PlanAnswerOption | null): x is PlanAnswerOption => !!x)
  const standards = (Array.isArray(r.standards) ? r.standards : [])
    .map(normalizePlanStandard).filter((x: PlanAnswerStandard | null): x is PlanAnswerStandard => !!x)
  const steps = (Array.isArray(r.steps) ? r.steps : [])
    .map(normalizePlanStep).filter((x: PlanAnswerStep | null): x is PlanAnswerStep => !!x)
  return {
    version: Number(r.version) || PLAN_ANSWER_VERSION,
    id: asStr(r.id).trim() || fallbackId,
    project: asStr(r.project).trim(),
    question: asStr(r.question).trim(),
    status,
    createdAt: created,
    updatedAt: asStr(r.updatedAt).trim() || created,
    dispatchedAt: asStr(r.dispatchedAt).trim(),
    answeredAt: asStr(r.answeredAt).trim(),
    signedAt: asStr(r.signedAt).trim(),
    rejectedAt: asStr(r.rejectedAt).trim(),
    rejectReason: asStr(r.rejectReason).trim(),
    sessionId: asStr(r.sessionId).trim(),
    error: asStr(r.error).trim(),
    diagnosis,
    options,
    chosenOption: asStr(r.chosenOption).trim(),
    standards,
    steps,
    notes: asStr(r.notes).trim(),
    recipeProposal: normalizePlanRecipe(r.recipeProposal),
    recipeAdopted: r.recipeAdopted === true,
    convertedTaskIds: (Array.isArray(r.convertedTaskIds) ? r.convertedTaskIds : [])
      .map((x: any) => asStr(x).trim()).filter(Boolean),
    fromBlockerFlag: asStr(r.fromBlockerFlag).trim(),
    lawSuggestions: (Array.isArray(r.lawSuggestions) ? r.lawSuggestions : [])
      .map((x: any, i: number) => normalizePlanLawSuggestion(x, i))
      .filter((x: PlanAnswerLawSuggestion | null): x is PlanAnswerLawSuggestion => !!x),
    attachments: (Array.isArray(r.attachments) ? r.attachments : [])
      .map((x: any) => asStr(x).trim()).filter(Boolean),
  }
}
