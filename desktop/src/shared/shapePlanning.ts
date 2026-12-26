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

export const SHAPE_VERSION = 1

export const SHAPE_STATUSES = ['draft', 'talking', 'ready', 'signed', 'project', 'dispatched', 'accepted'] as const
export type ShapeStatus = typeof SHAPE_STATUSES[number]

export const SHAPE_STATUS_LABEL: Record<ShapeStatus, string> = {
  draft: '还没发起',
  talking: '已发起',
  ready: '待你签收',
  signed: '已签收',
  project: '已立项',
  dispatched: '已派单',
  accepted: '已验收',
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
  /** 用户验收通过的时间（ISO）；没验收为空 */
  acceptedAt?: string
  rounds: ShapeRound[]
  rejected: ShapeRejected[]
  open: string[]
  doc: ShapeDoc | null
  sheet: ShapeSheet | null
  sources?: ShapeSource[]
}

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
  docPath?: string
  /** 相对路径（如 task-data/筹划/<id>.md），给外部 AI / 人看 */
  docRelPath?: string
  projectName?: string
  projectRepo?: string
  /** 项目技术规范 / 其它项目级硬约束块（可空） */
  extraContext?: string
}

function promptCell(v: unknown): string {
  return String(v ?? '').replace(/\r\n?/g, '\n').replace(/\|/g, '\\|').replace(/\n/g, '<br>').trim()
}
function promptBlock(v: unknown): string {
  return String(v ?? '').replace(/\r\n?/g, '\n').trim()
}

/**
 * 按筹划开工的统一提示词（2026-12-23）。
 * DSH 派单与“复制开工提示词”兜底共用这一份 —— 不各写一套。
 * 复制版把说明全文内嵌，外部 AI（读不到本机路径）也能直接开工。
 */
export function buildShapeWorkPrompt(rec: ShapeRecord, opts: ShapeWorkPromptOptions = {}): string {
  const lines: string[] = []
  lines.push('【按筹划开工】这份活已经把想法问清楚、由用户签收了。')
  const project = String(rec.project || '').trim()
  if (project) {
    const name = String(opts.projectName || project)
    lines.push(`项目：${name}${name !== project ? `（${project}）` : ''}`)
    if (opts.projectRepo) lines.push(`项目仓库：${opts.projectRepo}`)
  } else {
    // 2026-12-25（筹划 sh-20261223-20lqur）：挂空也能派单，工作区用 DSH 默认工作区。
    lines.push('项目：未挂项目（使用 DSH 默认工作区）')
  }
  if (opts.docPath) lines.push(`先读筹划说明：${opts.docPath}${opts.docRelPath ? `（${opts.docRelPath}）` : ''}`)
  lines.push('下面附上筹划说明全文（外部 AI 读不到本机路径时按这份正文做）：')
  lines.push('', '--- 筹划说明 ---', '', `# ${rec.title || rec.id}`, '')
  if (rec.idea) lines.push('## 用户最初的一句话', '', promptBlock(rec.idea), '')
  if (rec.doc) {
    for (const s of SHAPE_DOC_SECTIONS) {
      lines.push(`## ${s.title}`, '', promptBlock(rec.doc[s.key]) || '（未写）', '')
    }
  } else {
    lines.push('## 说明', '', '（还没有出稿）', '')
  }
  if (Array.isArray(rec.open) && rec.open.length) {
    lines.push('## 还没定的', '', ...rec.open.map((x) => `- ${promptBlock(x)}`), '')
  }
  if (rec.sheet) {
    lines.push('## 一眼全', '')
    if (promptBlock(rec.sheet.flow)) lines.push('**主流程**', '', promptBlock(rec.sheet.flow), '')
    if (Array.isArray(rec.sheet.scope) && rec.sheet.scope.length) {
      lines.push('| 项 | 做 | 不做 | 留后 | 为什么 |', '|---|---|---|---|---|')
      for (const x of rec.sheet.scope) {
        lines.push(`| ${promptCell(x.item)} | ${promptCell(x.do)} | ${promptCell(x.dont)} | ${promptCell(x.later)} | ${promptCell(x.why)} |`)
      }
      lines.push('')
    }
    if (Array.isArray(rec.sheet.decisions) && rec.sheet.decisions.length) {
      lines.push('| 问题 | 选了什么 | 否了什么 | 为什么 |', '|---|---|---|---|')
      for (const x of rec.sheet.decisions) {
        lines.push(`| ${promptCell(x.question)} | ${promptCell(x.chosen)} | ${promptCell(x.rejected)} | ${promptCell(x.why)} |`)
      }
      lines.push('')
    }
  }
  if (Array.isArray(rec.rejected) && rec.rejected.length) {
    lines.push('## 已经否掉的（不再重复摆）', '')
    for (const x of rec.rejected) {
      lines.push(`- ${x.title || x.key}${x.reason ? `：${promptBlock(x.reason)}` : ''}`)
    }
    lines.push('')
  }
  lines.push('--- 说明结束 ---', '')
  const acceptance = String(rec.doc?.acceptance || '').trim()
  lines.push('按里面的“要做成什么 / 用户怎么用 / 必须守住的原则 / 验收标准”做。')
  if (acceptance) {
    lines.push('验收标准（照它算过，不要自己换标准）：', promptBlock(acceptance))
  }
  lines.push('用户签收过的这份说明是边界：不要在开工时擅自改方向或扩范围；有疑问先问用户；不要改 task-data/筹划/ 里用户签过的记录。')
  if (opts.extraContext && opts.extraContext.trim()) {
    lines.push('', opts.extraContext.trim())
  }
  return lines.join('\n').trimEnd() + '\n'
}
