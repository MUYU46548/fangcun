/**
 * 方寸“筹划”——一条独立于任务卡 / 问卷 / 决定的记录（2026-12-22）。
 *
 * 规则（用户 2026-12-22 定）：
 *   · 新项目从零开始，没有卡也能筹划；筹划不读卡、不建卡，不用旧答 / 问卷当输入。
 *   · 想法的第一句原文是根；之后每一问的候选、选中、被否、理由（可空）都留在这条记录里。
 *   · 只有用户说 / 点了“行了”才出稿；出稿只是“待签收”，不是已签。
 *   · 签收之后才允许挂到项目（已有或新建）和“派给 DSH 开工”。
 *
 * 方寸主进程与 DSH 插件共用这一个 JSON 形状：
 *   `<数据根>/task-data/筹划/<id>.json`
 * 主进程写状态（签收 / 挂项目 / 已派单），插件写对话（回合 / 选项 / 被否 / 出稿）。
 */
import { normalizeCheckLine } from './checkSpec'

export const SHAPE_VERSION = 1

export const SHAPE_STATUSES = ['draft', 'talking', 'ready', 'signed', 'project', 'dispatched', 'accepted', 'rejected'] as const
export type ShapeStatus = typeof SHAPE_STATUSES[number]

export const SHAPE_STATUS_LABEL: Record<ShapeStatus, string> = {
  draft: '还没发起',
  talking: '已发起',
  ready: '待你签收',
  signed: '已签收',
  project: '已立项',
  dispatched: '已派单',
  accepted: '已验收',
  rejected: '已判否',
}

/** 说明文档的六节；“还没定的”单独用 record.open，避免两处各写一份。 */
export const SHAPE_DOC_SECTIONS = [
  { key: 'what', title: '要做成什么' },
  { key: 'problem', title: '解决什么问题' },
  { key: 'usage', title: '用户怎么用' },
  { key: 'principles', title: '必须守住的原则' },
  { key: 'tech', title: '技术选型' },
  { key: 'rules', title: '各环节规矩' },
  { key: 'acceptance', title: '验收标准' },
] as const
export type ShapeDocKey = typeof SHAPE_DOC_SECTIONS[number]['key']

export type ShapeAnswerKind = 'pick' | 'reject' | 'more' | 'skip' | 'free' | 'done'

export interface ShapeOption {
  key: string
  title: string
  summary?: string
  includes?: string
  excludes?: string
  cost?: string
  risk?: string
  /** 界面题的文本线框（等宽显示）；不是图片 */
  sketchText?: string
  recommended?: boolean
  /** high / medium / low / ''；由出选项的 AI 自己标，不替用户判断 */
  confidence?: string
}

export interface ShapeAnswer {
  kind: ShapeAnswerKind
  keys?: string[]
  text?: string
  reason?: string
  /** 每个被否选项各自的可选理由 */
  reasons?: Record<string, string>
  at?: string
}

export interface ShapeRound {
  id: string
  stage?: string
  question: string
  options: ShapeOption[]
  recommendation?: string
  allowMore?: boolean
  allowSkip?: boolean
  createdAt?: string
  answer?: ShapeAnswer | null
}

export interface ShapeRejected {
  key: string
  title: string
  reason?: string
  roundId?: string
  at?: string
}

export interface ShapeDoc {
  what: string
  problem: string
  usage: string
  principles: string
  tech: string
  rules: string
  acceptance: string
  /** 2026-12-30（卡 1229 筹划验收加机检 · B）：机检判据（只认 cmd / str / num / file 四类前缀；新稿至少 1 条） */
  acceptanceChecks?: string[]
  /** 2026-12-30（卡 1229 筹划验收加机检 · B）：人检条目（给人看的判断，可选） */
  acceptanceHuman?: string[]
}

export interface ShapeScopeRow {
  item: string
  do: string
  dont: string
  later: string
  why?: string
}

export interface ShapeDecisionRow {
  question: string
  chosen: string
  rejected?: string
  why?: string
}

export interface ShapeSheet {
  /** 一眼全的最上面：主流程，一行一步或几行文字都行 */
  flow: string
  scope: ShapeScopeRow[]
  decisions: ShapeDecisionRow[]
}

export interface ShapeSource {
  text: string
  /** 用户原话 / 用户选的 / 用户否的 / 证据 / AI 猜的 */
  kind: string
}

export interface ShapeRecord {
  version: number
  id: string
  title: string
  idea: string
  status: ShapeStatus
  createdAt: string
  updatedAt: string
  /** 与 registry.yaml 项目 id 的关联；没有立项时为空 */
  project?: string
  /** 当前筹划会话（DSH sessionId）；没有就为空 */
  sessionId?: string
  /** 2026-12-31（卡 1231）：DSH 筹划面板点“暂停筹划”的时间（ISO）；空 / 缺 = 没暂停。状态仍是 talking，只是附加标记 */
  pausedAt?: string
  /** 最近一次派单的执行方（DSH / 其他 AI）；旧记录可缺，界面从关联日志的 agentName 兜底 */
  dispatchAgent?: ShapeDispatchAgent
  /** 用户验收通过的时间（ISO）；没验收为空 */
  acceptedAt?: string
  /** 验收前的状态（signed / project / dispatched）；撤回验收时回到它。旧记录可缺，缺了按 dispatched */
  acceptedFrom?: ShapeStatus
  /** 用户手动判否（整条筹划链关张）的时间（ISO）；没判否为空 */
  rejectedAt?: string
  /** 开工简报（≤800 字；筹划会话出稿时写，签收时冻结；旧版筹划可缺） */
  brief?: string
  rounds: ShapeRound[]
  rejected: ShapeRejected[]
  open: string[]
  doc: ShapeDoc | null
  sheet: ShapeSheet | null
  sources?: ShapeSource[]
}

export type ShapeDispatchAgent = 'DSH' | '其他 AI'

export interface ShapeSummary {
  id: string
  title: string
  idea: string
  status: ShapeStatus
  project: string
  createdAt: string
  updatedAt: string
  rounds: number
  open: number
  hasDoc: boolean
  hasSheet: boolean
}

export function isShapeStatus(v: unknown): v is ShapeStatus {
  return typeof v === 'string' && (SHAPE_STATUSES as readonly string[]).includes(v)
}

export function shapeStatusLabel(v: unknown): string {
  return isShapeStatus(v) ? SHAPE_STATUS_LABEL[v] : '读不到状态'
}

/**
 * 2026-12-31（卡 1231）：筹划是不是暂停在“已发起”上（DSH 面板点了“暂停筹划”）。
 * 只是 talking 上的附加标记，不改状态机；有未答问题时 DSH 面板会停在暂停态等“继续筹划”。
 */
export function shapePaused(rec: ShapeRecord | null | undefined): boolean {
  if (!rec) return false
  const st = String(rec.status || '')
  return (st === 'talking' || st === 'draft') && !!String(rec.pausedAt ?? '').trim()
}

export function shapeHasArtifact(rec: ShapeRecord | null | undefined): boolean {
  if (!rec || !rec.doc || !rec.sheet) return false
  return Object.values(rec.doc).some((s) => String(s || '').trim().length > 0)
}

export function shapeAnswered(round: ShapeRound | null | undefined): boolean {
  return !!(round && round.answer && round.answer.kind)
}

export function shapeCurrentRound(rec: ShapeRecord | null | undefined): ShapeRound | null {
  if (!rec || !Array.isArray(rec.rounds)) return null
  for (let i = rec.rounds.length - 1; i >= 0; i -= 1) {
    if (!shapeAnswered(rec.rounds[i])) return rec.rounds[i]
  }
  return null
}

export interface ShapeWorkPromptOptions {
  projectName?: string
  projectRepo?: string
  /** 项目技术规范路径：默认只给路径，不内联全文（2026-12-27） */
  specPath?: string
  /** 可选接力附言（默认只带上一条日志的下一步；全文默认关） */
  relay?: ShapeWorkRelay | null
}

export interface ShapeWorkRelay {
  id?: string
  title?: string
  nextSteps?: string
  content?: string
  /** 附上一轮执行内容全文（默认 false） */
  includeFull?: boolean
  /** 下一步最多带多少字（默认 500） */
  nextStepsLimit?: number
}

export const SHAPE_BRIEF_MAX_CHARS = 800

/** 按“字”（Unicode 码点）截断，超长加省略号；总长度不超过 max。 */
export function clipShapeChars(v: unknown, max: number): string {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').trim()
  const chars = Array.from(s)
  const cap = Math.max(1, Math.floor(Number(max) || 1))
  if (chars.length <= cap) return s
  return chars.slice(0, Math.max(0, cap - 1)).join('') + '…'
}

/**
 * 自动日志里的占位“下一步”不是真的交接内容，不能带进下一轮任务书。
 * 与 2026-12-25 起 App.vue 的过滤口径一致（2026-12-27 收进 shared，主进程同用）。
 */
export function shapeUsableNextSteps(v: unknown): string {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').trim()
  if (!s) return ''
  if (s.startsWith('这一轮没做完的下一步写在这里')) return ''
  if (s.startsWith('等在 DSH 里把说明问完并写回')) return ''
  if (s.startsWith('其他 AI 做完后')) return ''
  return s
}

/**
 * 《开工简报》（2026-12-27 用户拍板）：
 * 签收时由筹划会话顺手产出（字段 `brief`，≤800 字），目标与交付物 / 硬边界 /
 * 已定技术约束各 3–5 条，与完整说明一起冻结。旧版筹划没有这个字段时，
 * 从签收稿里确定性地摘一段（不调模型、不改记录），保证提示词仍然能压进预算。
 */
export function shapeBriefForWork(rec: ShapeRecord | null | undefined): string {
  const given = String(rec?.brief ?? '').replace(/\r\n?/g, '\n').trim()
  if (given) return clipShapeChars(given, SHAPE_BRIEF_MAX_CHARS)
  const doc = rec?.doc
  if (!doc) return ''
  const lines: string[] = []
  const push = (label: string, value: unknown, max: number): void => {
    const v = String(value ?? '').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()
    if (v) lines.push(`- ${label}：${clipShapeChars(v, max)}`)
  }
  push('目标与交付物', doc.what || doc.problem, 260)
  push('硬边界', doc.principles || doc.rules, 200)
  push('已定技术约束', doc.tech || doc.rules, 200)
  return clipShapeChars(lines.join('\n'), SHAPE_BRIEF_MAX_CHARS)
}

/**
 * 按筹划开工的统一提示词（2026-12-23；2026-12-27 精简）。
 *
 * 只发四样（用户 2026-12-27 拍板）：
 *   1. 项目 / 仓库 / 一句任务；
 *   2. 开工简报（brief，≤800 字；旧版缺字段时从签收稿摘录）；
 *   3. 验收标准原文（一字不改，不 trim、不改写）；
 *   4. 可选接力附言（默认只带上一轮日志“下一步”≤500 字，全文默认关）。
 * 不再内联整份说明 / 一眼全 / 已否列表，不再重复验收标准；项目规范默认只给路径。
 * DSH 派单与“复制开工提示词”兜底共用这一份 —— 不各写一套。
 */
export function buildShapeWorkPrompt(rec: ShapeRecord, opts: ShapeWorkPromptOptions = {}): string {
  const lines: string[] = []
  lines.push('【按筹划开工】用户已签收这份筹划，按下面的开工简报和验收标准做。')
  const project = String(rec.project || '').trim()
  if (project) {
    const name = String(opts.projectName || project)
    lines.push(`项目：${name}${name !== project ? `（${project}）` : ''}`)
    lines.push(`仓库：${String(opts.projectRepo || '').trim() || '未登记仓库（用当前工作区）'}`)
  } else {
    // 2026-12-25（筹划 sh-20261223-20lqur）：挂空也能派单，工作区用 DSH 默认工作区。
    lines.push('项目：未挂项目（使用 DSH 默认工作区）')
  }
  const task = String(rec.title || rec.idea || rec.id || '').replace(/\s+/g, ' ').trim()
  lines.push(`任务：${task}`)
  const spec = String(opts.specPath || '').trim()
  lines.push(spec ? `规范：${spec}（先读；只做规范内的事）` : '规范：未建（不要自行新增功能 / 依赖）')
  const brief = shapeBriefForWork(rec)
  if (brief) lines.push('', '## 开工简报', '', brief)
  const acceptance = String(rec.doc && rec.doc.acceptance != null ? rec.doc.acceptance : '')
  lines.push('', '## 验收标准（原文，一字不改）', '', acceptance || '（签收稿没有写验收标准）')
  // 2026-12-30（卡 1229 筹划验收加机检 · B）：结构化验收 —— 机检判据（真跑四类）+ 人检条目。
  const checks = shapeDocCheckLines(rec.doc)
  const human = shapeDocHumanLines(rec.doc)
  if (checks.length || human.length) {
    lines.push('', '## 验收标准（机检 / 人检）', '')
    if (checks.length) lines.push(`机检判据（${checks.length} 条，真跑 cmd / str / num / file）：`, ...checks.map((x) => `- ${x}`))
    if (human.length) lines.push('', '人检条目：', ...human.map((x) => `- ${x}`))
  }
  lines.push('', '签收稿是边界：不要改方向、不要扩范围；不要改 task-data/筹划/ 里签过的记录；有疑问先问用户。')
  const relay = opts.relay
  if (relay && typeof relay === 'object') {
    const id = String(relay.id || '').trim()
    const title = String(relay.title || '').replace(/\s+/g, ' ').trim()
    const limit = Math.max(50, Math.min(2000, Number(relay.nextStepsLimit) || 500))
    const next = shapeUsableNextSteps(relay.nextSteps)
    const nextText = next ? clipShapeChars(next, limit) : ''
    const full = relay.includeFull === true ? String(relay.content ?? '').replace(/\r\n?/g, '\n') : ''
    if (nextText || full.trim()) {
      lines.push('', '## 上一轮接力')
      if (id) lines.push(`上一轮日志：${id}${title ? `（${title}）` : ''}`)
      if (nextText) lines.push('下一步：', '', nextText)
      if (full.trim()) lines.push('', '上一轮全文：', '', full.trimEnd())
      lines.push('', '接着上一轮继续；这一轮没做完，把下一步写回新日志。')
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}

const SHAPE_CHECK_PREFIX_RE = /^(cmd|str|num|file)\s*[:：]/i

/** 数组 / 多行文本 → 去列表前缀、去空、去重保序。 */
function shapeLineList(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(/\r?\n/) : [])
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const line = normalizeCheckLine(String(item ?? ''))
    if (!line || seen.has(line)) continue
    seen.add(line)
    out.push(line)
  }
  return out
}

/** 机检判据清洗：只留四类前缀（cmd / str / num / file）的行 —— 非判据行不冒充机检。 */
export function normalizeShapeCheckList(raw: unknown): string[] {
  return shapeLineList(raw).filter((line) => SHAPE_CHECK_PREFIX_RE.test(line))
}

/** 人检条目清洗：只去列表前缀 / 去空 / 去重，不要求四类前缀。 */
export function normalizeShapeHumanList(raw: unknown): string[] {
  return shapeLineList(raw)
}

/**
 * 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：从筹划说明的“验收标准”纯文本里抽出四类机检判据行。
 *
 * 口径：
 *   · 只认带四类前缀的行：`cmd:` / `str:` / `num:` / `file:`（允许列表前缀 `-` / `*` / `+`）；
 *   · 原文一条不改地交回，由 `main/checks/runner#runCriteria` 真跑（不在这里执行、不新建执行器）；
 *   · 普通散文（“机检：打开页面无报错”这种没前缀的句子）不当判据 —— 0 条 = 纯人检，不假绿；
 *   · 去重保序，去空行。
 */
export function shapeAcceptanceCriteria(acceptance: unknown): string[] {
  return normalizeShapeCheckList(String(acceptance ?? ''))
}

/**
 * 2026-12-30（卡 1229 筹划验收加机检 · B）：一份 doc 的机检判据 —— 新字段 `acceptanceChecks` 优先；
 * 旧记录（没有该字段）回退解析 `acceptance` 纯文本（旧记录无新字段仍可读 / 验收）。
 */
export function shapeDocCheckLines(doc: ShapeDoc | null | undefined): string[] {
  if (!doc) return []
  const explicit = normalizeShapeCheckList((doc as any).acceptanceChecks)
  if (explicit.length) return explicit
  return shapeAcceptanceCriteria((doc as any).acceptance)
}

/** 一份 doc 的人检条目（新字段 `acceptanceHuman`；旧记录没有就是空）。 */
export function shapeDocHumanLines(doc: ShapeDoc | null | undefined): string[] {
  if (!doc) return []
  return normalizeShapeHumanList((doc as any).acceptanceHuman)
}

/** 出稿 / 签收闸：这份说明有没有至少 1 条能机检的判据（新字段或旧文本抽出皆可）。 */
export function shapeHasMachineCheck(doc: ShapeDoc | null | undefined): boolean {
  return shapeDocCheckLines(doc).length > 0
}
