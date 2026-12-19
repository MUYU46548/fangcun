/**
 * 规划控制面状态机（第一刀，2026-12-18）
 *
 * 依据：docs/规划功能-v2.0-方寸控制面架构-改进方案-v0.2-20261218.md。
 *
 * 这一层只做确定性状态机，不读盘、不调模型、不发 IPC：
 *   · 谁可以开回合、开什么回合；
 *   · 回合事务怎么校验、怎么一次性落入账本；
 *   · 用户改行 / 用户确认 / 用户恢复如何推进；
 *   · 下一动作（nextAction）由方寸算，DSH 只执行。
 *
 * 它管的是“控制面”，不是整份活简报。账本行模型在 v0.1，证据口、版本和
 * 冲突处理沿用那一套；这里先把回合边界、状态流转和机器判据立起来。
 *
 * 关键不变量：
 *   1. 只有被本模块接受的回合、用户直接改行、用户确认，才能推进状态；
 *   2. 模型改解读必须带来上一版没有的证据口；
 *   3. 没有带新证据的回合不接受；连续两轮无进展后 blocked；
 *   4. 猜 / 红 / 依赖未答的想要都阻断确认；
 *   5. 用户改行永远优先；在途旧回合因 baseRevision 过期作废；
 *   6. 用户问题由方寸从账本计算，一个时刻只对外给一个。
 *
 * 时间戳默认取当前时间；测试里传 at 保持确定性。所有函数都返回新对象，不改输入。
 */

export type PlanningSessionState = 'active' | 'blocked' | 'committed' | 'archived'

export type PlanningRoundKind = 'pack' | 'plan' | 'gate' | 'delivery'

export type PlanningNextAction =
  | 'refresh_pack'
  | 'plan_round'
  | 'gate_round'
  | 'ask_user'
  | 'await_confirm'
  | 'export'
  | 'delivery'
  | 'blocked'
  | 'await_round'

export type BriefRowState = 'valid' | 'guess' | 'red' | 'waiting' | 'open'

export type PlanningGateNode = 'intake' | 'row' | 'export' | 'delivery'

export interface PlanningGateDemand {
  id: string
  node: PlanningGateNode
  /** 这道门禁题要补哪一行的证据（可选；不绑行就只记答案与证据） */
  rowId?: string
  question: string
  /** 期望的证据口类型（可选提示；不替代 knownEvidence 核验） */
  expected?: string
  status: 'open' | 'answered'
  createdAt: string
  answeredAt?: string
  answer?: string
  evidence?: string[]
}

export interface PlanningGateRequest {
  id?: string
  node: PlanningGateNode
  rowId?: string
  question: string
  expected?: string
  at?: string
}

export interface PlanningGateAnswer {
  demandId: string
  answer: string
  evidence?: string[]
}

export interface PlanningReceipt {
  id: string
  at: string
  source: string
  summary: string
  evidence: string[]
  receivedAt: string
  processedAt?: string
}

export interface PlanningReceiptInput {
  id: string
  at?: string
  source?: string
  summary: string
  evidence?: string[]
}

export interface PlanningLearnedCandidate {
  text: string
  evidence?: string[]
}

export interface PlanningDeliveryRecord {
  roundId: string
  receiptId: string
  at: string
  learnedRowIds: string[]
  reviewGaps: string[]
}

/** 已确认规划的导出台账：同一份已确认快照重复导出时原样返回，不重复建任务卡。 */
export interface PlanningExportRecord {
  at: string
  briefRevision: number
  taskIds: string[]
  rowIds: string[]
}

export interface PlanningPack {
  digest: string
  repoHead?: string
  generatedAt?: string
  path?: string
}

export interface BriefRow {
  id: string
  kind: string
  text: string
  /** 用户想确定的事，用大白话写；缺省时取 text */
  question?: string
  /** 用户对“想要什么”的回答；空或缺省 = 未答 */
  answer?: string
  /** 证据口 key，例如 file:README.md#L12、card:...、user:msg-... */
  evidence: string[]
  /** 依赖的行 id */
  dependsOn: string[]
  createdAt?: string
  updatedAt?: string
  revision?: number
  /** v0.1 行模型可选字段：用户原话 / 反证条件 / 各 kind 的 detail（2026-12-19 扩） */
  quotes?: string[]
  falsifier?: string
  detail?: Record<string, unknown>
  /** 旧版本整块快照；每次改行前把旧值收进来（不可编辑、不可删） */
  versions?: BriefRowVersion[]
  lifecycle?: BriefRowLifecycle
  provenance?: BriefRowProvenance
}

export type BriefRowLifecycle = 'active' | 'superseded' | 'withdrawn'

export interface BriefRowProvenance {
  by: 'user' | 'agent'
  at: string
  round?: string
}

export interface BriefRowVersion {
  revision?: number
  kind: string
  text: string
  question?: string
  answer?: string
  evidence: string[]
  dependsOn: string[]
  quotes?: string[]
  falsifier?: string
  detail?: Record<string, unknown>
  lifecycle?: BriefRowLifecycle
  provenance?: BriefRowProvenance
  at: string
  by: string
  reason?: string
}

export interface BriefOp {
  id: string
  kind?: string
  text?: string
  question?: string
  answer?: string
  evidence?: string[]
  dependsOn?: string[]
  quotes?: string[]
  falsifier?: string
  detail?: Record<string, unknown>
  lifecycle?: BriefRowLifecycle
  reason?: string
}

export interface PlanningRound {
  id: string
  kind: PlanningRoundKind
  baseRevision: number
  openedAt: string
  focus?: string
  status: 'open'
}

export interface PlanningRoundLog {
  id: string
  kind: PlanningRoundKind
  baseRevision: number
  openedAt: string
  submittedAt: string
  accepted: boolean
  status: 'accepted' | 'rejected'
  errors: string[]
  summary?: string
}

export interface PlanningCommit {
  revision: number
  at: string
  by: 'user'
}

export interface PlanningSession {
  schema: 1
  project: string
  id: string
  state: PlanningSessionState
  /** 规划范围双模式（2026-12-19 用户拍板保留旧双模式）：全项目 / 定向 */
  planningMode?: 'targeted' | 'full'
  /** 定向规划的范围说明（全项目为空） */
  planningFocus?: string
  brief: {
    revision: number
    rows: BriefRow[]
  }
  pack: PlanningPack | null
  round: PlanningRound | null
  rounds: PlanningRoundLog[]
  /** 四道门追加产生的门禁题；只追加，不覆盖历史 */
  gates: PlanningGateDemand[]
  /** 最近一次执行回执；processedAt 为空 = 还在等 delivery 回合 */
  lastReceipt: PlanningReceipt | null
  /** 最近一次 delivery 回合的落账结果（学习行 + 审查漏项） */
  lastDelivery: PlanningDeliveryRecord | null
  /** 已确认规划的导出台账（可选；旧会话没有这一格） */
  lastExport?: PlanningExportRecord | null
  /** 还没轮到 lastReceipt 的执行回执队列（可选；旧会话没有这一格） */
  receiptQueue?: PlanningReceipt[]
  /** 已入账或排队过的回执 id，避免同一张任务卡反复发回执（可选；旧会话没有） */
  handledReceiptIds?: string[]
  noProgressStreak: number
  blockedReason: string
  commit: PlanningCommit | null
  createdAt: string
  updatedAt: string
}

export interface PlanningEvaluationContext {
  /**
   * 方寸当前能核到的证据口集合。
   * 省略 = 这一层暂不核（测试或调用方还没接证据核验）；传数组/Set = 只认这些。
   */
  knownEvidence?: Iterable<string>
  /** 传 false 时空包也按过期处理；缺省只看 pack 有没有 */
  packCurrent?: boolean
}

export interface PlanningRowEvaluation {
  row: BriefRow
  state: BriefRowState
  reasons: string[]
  isOpenWant: boolean
}

export interface PlanningBriefEvaluation {
  rows: PlanningRowEvaluation[]
  openWants: PlanningRowEvaluation[]
  blocking: PlanningRowEvaluation[]
  canConfirm: boolean
}

export interface SelectedUserQuestion {
  rowId: string
  question: string
  text: string
}

export interface PlanningSeedRow {
  id: string
  kind: string
  text: string
  question?: string
  answer?: string
  evidence?: string[]
  dependsOn?: string[]
  quotes?: string[]
  falsifier?: string
  detail?: Record<string, unknown>
  lifecycle?: BriefRowLifecycle
  versions?: BriefRowVersion[]
  provenance?: BriefRowProvenance
}

export interface CreatePlanningSessionInput {
  id: string
  project: string
  pack?: PlanningPack | null
  rows?: PlanningSeedRow[]
  planningMode?: 'targeted' | 'full'
  planningFocus?: string
  at?: string
}

export interface OpenRoundRequest {
  id: string
  kind: PlanningRoundKind
  focus?: string
  at?: string
}

export interface OpenRoundOutcome {
  ok: boolean
  errors: string[]
  session: PlanningSession
  roundId?: string
  nextAction: PlanningNextAction
}

export interface RoundUserQuestionCandidate {
  rowId: string
  question?: string
}

export interface PlanningRoundSubmission {
  roundId: string
  kind: PlanningRoundKind
  baseRevision: number
  status: 'ok' | 'needs_user' | 'blocked' | 'failed'
  ops?: BriefOp[]
  userQuestionCandidates?: RoundUserQuestionCandidate[]
  gateAnswers?: PlanningGateAnswer[]
  learnedCandidates?: PlanningLearnedCandidate[]
  reviewGaps?: string[]
  pack?: PlanningPack
  summary?: string
  at?: string
}

export interface RoundSubmitOutcome {
  ok: boolean
  accepted: boolean
  errors: string[]
  session: PlanningSession
  nextAction: PlanningNextAction
}

export interface ControlActionOutcome {
  ok: boolean
  errors: string[]
  session: PlanningSession
  nextAction: PlanningNextAction
}

/* ───────────────────────────── 基础工具 ───────────────────────────── */

function isoAt(at?: string): string {
  return at || new Date().toISOString()
}

function normalizeList(input?: Iterable<string> | null): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  if (!input) return out
  for (const raw of input) {
    const key = String(raw === undefined || raw === null ? '' : raw).trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(key)
  }
  return out
}

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function knownSetOf(context: PlanningEvaluationContext): Set<string> | null {
  if (context.knownEvidence === undefined) return null
  return new Set(context.knownEvidence)
}

function isKnown(key: string, known: Set<string> | null): boolean {
  return known === null || known.has(key)
}

function isOpenWantState(row: BriefRow): boolean {
  return row.kind === 'want' && !String(row.answer || '').trim()
}

function hasAnswer(row: BriefRow): boolean {
  return String(row.answer || '').trim().length > 0
}

function cloneRow(row: BriefRow): BriefRow {
  return JSON.parse(JSON.stringify(row)) as BriefRow
}

function normalizeDetail(input: unknown): Record<string, unknown> | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  try {
    return JSON.parse(JSON.stringify(input)) as Record<string, unknown>
  } catch {
    return undefined
  }
}

function normalizeLifecycle(input: unknown): BriefRowLifecycle | undefined {
  if (input === undefined || input === null) return undefined
  const value = String(input).trim().toLowerCase()
  return value === 'active' || value === 'superseded' || value === 'withdrawn'
    ? value as BriefRowLifecycle
    : undefined
}

function sameDetail(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): boolean {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b)
}

function snapshotOfRow(row: BriefRow, at: string, by: string, reason?: string): BriefRowVersion {
  return {
    ...(row.revision !== undefined ? { revision: row.revision } : {}),
    kind: row.kind,
    text: row.text,
    ...(row.question !== undefined ? { question: row.question } : {}),
    ...(row.answer !== undefined ? { answer: row.answer } : {}),
    evidence: [...row.evidence],
    dependsOn: [...row.dependsOn],
    ...(row.quotes !== undefined ? { quotes: [...row.quotes] } : {}),
    ...(row.falsifier !== undefined ? { falsifier: row.falsifier } : {}),
    ...(row.detail !== undefined ? { detail: normalizeDetail(row.detail) } : {}),
    ...(row.lifecycle !== undefined ? { lifecycle: row.lifecycle } : {}),
    ...(row.provenance !== undefined ? { provenance: { ...row.provenance } } : {}),
    at,
    by,
    ...(reason ? { reason } : {}),
  }
}

function normalizePack(pack: PlanningPack): PlanningPack {
  return {
    digest: String(pack.digest || '').trim(),
    ...(pack.repoHead !== undefined ? { repoHead: String(pack.repoHead) } : {}),
    ...(pack.generatedAt !== undefined ? { generatedAt: String(pack.generatedAt) } : {}),
    ...(pack.path !== undefined ? { path: String(pack.path) } : {}),
  }
}

function hasAcceptedPlanRound(session: PlanningSession): boolean {
  return session.rounds.some((round) => round.accepted && round.kind === 'plan')
}

function gatesOf(session: PlanningSession): PlanningGateDemand[] {
  return Array.isArray(session.gates) ? session.gates : []
}

/** 对外可见的开放门禁题（控制面据此决定开 gate 回合） */
export function openGateDemands(session: PlanningSession): PlanningGateDemand[] {
  return gatesOf(session).filter((gate) => gate && gate.status === 'open')
}

/* ───────────────────────────── 创建 / 读取 ───────────────────────────── */

export function createPlanningSession(input: CreatePlanningSessionInput): PlanningSession {
  const at = isoAt(input.at)
  const rows: BriefRow[] = (input.rows || []).map((row) => {
    const next: BriefRow = {
      id: String(row.id),
      kind: String(row.kind),
      text: String(row.text),
      evidence: normalizeList(row.evidence),
      dependsOn: normalizeList(row.dependsOn),
      createdAt: at,
      updatedAt: at,
      revision: 1,
    }
    if (row.question !== undefined) next.question = String(row.question)
    if (row.answer !== undefined) next.answer = String(row.answer)
    if (row.quotes !== undefined) next.quotes = normalizeList(row.quotes)
    if (row.falsifier !== undefined) next.falsifier = String(row.falsifier)
    if (row.detail !== undefined) {
      const detail = normalizeDetail(row.detail)
      if (detail) next.detail = detail
    }
    const lifecycle = normalizeLifecycle(row.lifecycle)
    if (lifecycle) next.lifecycle = lifecycle
    if (row.versions !== undefined) next.versions = JSON.parse(JSON.stringify(row.versions)) as BriefRowVersion[]
    if (row.provenance !== undefined) next.provenance = { ...row.provenance }
    return next
  })
  const ids = new Set<string>()
  for (const row of rows) {
    if (!row.id) throw new Error('规划会话的行缺少 id')
    if (ids.has(row.id)) throw new Error(`规划会话的行 id 重复：${row.id}`)
    ids.add(row.id)
  }
  return {
    schema: 1,
    project: String(input.project),
    id: String(input.id),
    state: 'active',
    ...(input.planningMode ? { planningMode: input.planningMode } : {}),
    ...(input.planningFocus ? { planningFocus: String(input.planningFocus) } : {}),
    brief: { revision: 1, rows },
    pack: input.pack ? normalizePack(input.pack) : null,
    round: null,
    rounds: [],
    gates: [],
    lastReceipt: null,
    lastDelivery: null,
    noProgressStreak: 0,
    blockedReason: '',
    commit: null,
    createdAt: at,
    updatedAt: at,
  }
}

/**
 * 算账本行状态、阻塞和能否确认。
 * 规则：想要未答 = open；非想要无证据 = guess；证据核不到 = red；
 * 依赖到不存在的行或 non-valid 行 = waiting。open 的想要不因依赖降级。
 */
export function evaluatePlanningBrief(
  session: PlanningSession,
  context: PlanningEvaluationContext = {},
): PlanningBriefEvaluation {
  const known = knownSetOf(context)
  const base = new Map<string, { state: BriefRowState; reasons: string[] }>()
  for (const row of session.brief.rows) {
    const reasons: string[] = []
    let state: BriefRowState = 'valid'
    if (isOpenWantState(row)) {
      state = 'open'
      reasons.push('用户还没回答这个想要')
    } else {
      const unknown = row.evidence.filter((key) => !isKnown(key, known))
      if (row.evidence.length > 0 && unknown.length > 0) {
        state = 'red'
        reasons.push(`证据口核不到：${unknown.join('、')}`)
      } else if (row.evidence.length === 0 && !(row.kind === 'want' && hasAnswer(row))) {
        state = 'guess'
        reasons.push('没有证据')
      }
    }
    base.set(row.id, { state, reasons })
  }

  const rowIds = new Set(session.brief.rows.map((row) => row.id))
  let changed = true
  while (changed) {
    changed = false
    for (const row of session.brief.rows) {
      const current = base.get(row.id)!
      if (current.state === 'open') continue
      let reason = ''
      for (const dep of row.dependsOn) {
        if (!rowIds.has(dep)) {
          reason = `依赖的行不存在：${dep}`
          break
        }
        const depState = base.get(dep)!.state
        if (depState !== 'valid') {
          reason = `依赖未解：${dep}（${depState}）`
          break
        }
      }
      if (reason && current.state !== 'waiting') {
        base.set(row.id, { state: 'waiting', reasons: [...current.reasons, reason] })
        changed = true
      }
    }
  }

  const rows: PlanningRowEvaluation[] = session.brief.rows.map((row) => {
    const value = base.get(row.id)!
    return {
      row,
      state: value.state,
      reasons: [...value.reasons],
      isOpenWant: isOpenWantState(row),
    }
  })
  const openWants = rows.filter((row) => row.isOpenWant)
  const blocking = rows.filter((row) => row.isOpenWant || row.state !== 'valid')
  return {
    rows,
    openWants,
    blocking,
    canConfirm: openWants.length === 0 && blocking.length === 0,
  }
}

/**
 * 下一动作。优先级：状态 -> 在途回合 -> 现状包 -> 用户问题 -> 已走过的计划回合
 * -> 阻塞 -> 可确认。
 *
 * 触发顺序：阻塞 → 已确认（待处理回执走 delivery，否则 export）→ 在途回合 →
 * 现状包 → 用户问题 → 开放门禁题（gate_round）→ 计划回合 → 可确认。
 */
export function nextPlanningAction(
  session: PlanningSession,
  context: PlanningEvaluationContext = {},
): PlanningNextAction {
  if (session.state === 'blocked' || session.state === 'archived') return 'blocked'
  if (session.round) return 'await_round'
  if (session.state === 'committed') {
    if (!session.commit) return 'blocked'
    if (session.lastReceipt && !String(session.lastReceipt.processedAt || '').trim()) return 'delivery'
    return 'export'
  }
  if (!session.pack || context.packCurrent === false) return 'refresh_pack'

  const evaluation = evaluatePlanningBrief(session, context)
  if (evaluation.openWants.length > 0) return 'ask_user'
  if (openGateDemands(session).length > 0) return 'gate_round'
  if (!hasAcceptedPlanRound(session)) return 'plan_round'
  if (!evaluation.canConfirm) return 'plan_round'
  return 'await_confirm'
}

/** 一个时刻只对外给一个用户问题；其他未答的想要留在账本里等。 */
export function selectUserQuestion(
  session: PlanningSession,
  context: PlanningEvaluationContext = {},
): SelectedUserQuestion | null {
  if (nextPlanningAction(session, context) !== 'ask_user') return null
  const evaluation = evaluatePlanningBrief(session, context)
  const first = evaluation.openWants[0]
  if (!first) return null
  const question = String(first.row.question || first.row.text || '').trim()
  return { rowId: first.row.id, question, text: first.row.text }
}

/* ───────────────────────────── 门禁题 / 执行回执 ───────────────────────────── */

/**
 * 控制面增加一道门禁题（四道门之一需要模型按证据回答时）。
 * 这不是模型工具：模型只能看到 openGateDemands 并在 gate 回合里回答。
 */
export function addGateDemand(
  session: PlanningSession,
  request: PlanningGateRequest,
  context: PlanningEvaluationContext = {},
): ControlActionOutcome {
  const at = isoAt(request.at)
  const errors: string[] = []
  const node = String(request.node || '').trim() as PlanningGateNode
  if (!['intake', 'row', 'export', 'delivery'].includes(node)) errors.push(`门禁节点不合法：${String(request.node || '')}`)
  const question = String(request.question || '').trim()
  if (!question) errors.push('门禁题缺少问题')
  const rowId = String(request.rowId || '').trim()
  if (rowId && !session.brief.rows.some((row) => row.id === rowId)) errors.push(`门禁题挂的行不存在：${rowId}`)
  if (session.state !== 'active') errors.push('只有 active 会话能增加门禁题')
  const existing = gatesOf(session)
  let id = String(request.id || '').trim()
  if (id && existing.some((gate) => gate.id === id)) errors.push(`门禁题 id 重复：${id}`)
  if (!id) {
    let n = 1
    while (existing.some((gate) => gate.id === `gate-${n}`)) n++
    id = `gate-${n}`
  }
  if (errors.length > 0) {
    return { ok: false, errors, session, nextAction: nextPlanningAction(session, context) }
  }
  const gate: PlanningGateDemand = {
    id,
    node,
    question,
    ...(rowId ? { rowId } : {}),
    ...(request.expected !== undefined && String(request.expected).trim()
      ? { expected: String(request.expected).trim() } : {}),
    status: 'open',
    createdAt: at,
  }
  const next: PlanningSession = { ...session, gates: [...existing, gate], updatedAt: at }
  return { ok: true, errors: [], session: next, nextAction: nextPlanningAction(next, context) }
}

/**
 * 自动产生 row 门禁题（2026-12-19）：已走过一次已接受的 plan 回合后，
 * 账本里仍为“阻断红 / 猜”的行，各生一道给模型补证的门禁题。
 *
 * - 只为还没有 row 门禁题的行生成（每行最多一道，答案回来后再有缺口走下一 plan 回合）；
 * - 待答想要（open）不生成（先走用户问题）；waiting 行不单独生成（根因行会被生成）；
 * - 题目绑行、要求证据口；答案必须由方寸核过才算回答（状态机 gate 回合已有硬校验）。
 */
export function autoRowGateRequests(
  session: PlanningSession,
  context: PlanningEvaluationContext = {},
): PlanningGateRequest[] {
  if (session.state !== 'active') return []
  if (!hasAcceptedPlanRound(session)) return []
  const gates = gatesOf(session)
  const covered = new Set(
    gates.filter((gate) => gate && gate.node === 'row' && gate.rowId).map((gate) => String(gate.rowId)),
  )
  const evaluation = evaluatePlanningBrief(session, context)
  const out: PlanningGateRequest[] = []
  for (const item of evaluation.rows) {
    const row = item.row
    if (item.isOpenWant) continue
    if (item.state !== 'red' && item.state !== 'guess') continue
    if (covered.has(String(row.id))) continue
    const why = item.reasons.length ? item.reasons.join('；') : (item.state === 'red' ? '证据口核不到' : '没有证据')
    const stateText = item.state === 'red' ? '阻断红' : '猜'
    out.push({
      id: 'row-gate:' + String(row.id),
      node: 'row',
      rowId: String(row.id),
      question: `行 ${row.id}（${row.kind}）状态是${stateText}：${why}。请给出一到多个方寸能核到的证据口`
        + '（file:相对路径#L行 / card:卡id / decision:决策id / quote:用户原话片段 / commit:sha / run:回执id / criteria:file|str|num 判据），'
        + '并在 gate 回合里用 evidence 回答。',
      expected: 'file / card / decision / quote / commit / run / criteria',
    })
    covered.add(String(row.id))
  }
  return out
}

/**
 * 执行回执到达方寸：只挂在已确认会话上，下一次 nextAction 变成 delivery。
 * 一张待处理回执只能有一个；processedAt 由 delivery 回合写入。
 */
export function attachPlanningReceipt(
  session: PlanningSession,
  request: PlanningReceiptInput,
  context: PlanningEvaluationContext = {},
): ControlActionOutcome {
  const at = isoAt(request.at)
  const errors: string[] = []
  if (session.state !== 'committed' || !session.commit) errors.push('还没确认导出，不收执行回执')
  if (session.lastReceipt && !String(session.lastReceipt.processedAt || '').trim()) {
    errors.push('上一张回执还没走 delivery 回合')
  }
  const id = String(request.id || '').trim()
  if (!id) errors.push('回执缺少 id')
  const summary = String(request.summary || '').trim()
  if (!summary) errors.push('回执缺少摘要')
  if (errors.length > 0) {
    return { ok: false, errors, session, nextAction: nextPlanningAction(session, context) }
  }
  const receipt: PlanningReceipt = {
    id,
    at,
    source: String(request.source || 'execution').trim() || 'execution',
    summary,
    evidence: normalizeList(request.evidence),
    receivedAt: at,
  }
  const next: PlanningSession = { ...session, lastReceipt: receipt, updatedAt: at }
  return { ok: true, errors: [], session: next, nextAction: nextPlanningAction(next, context) }
}

/* ───────────────────────────── 开回合 ───────────────────────────── */

export function openPlanningRound(
  session: PlanningSession,
  request: OpenRoundRequest,
  context: PlanningEvaluationContext = {},
): OpenRoundOutcome {
  const errors: string[] = []
  const action = nextPlanningAction(session, context)
  const expected: PlanningRoundKind | null =
    action === 'plan_round' ? 'plan'
      : action === 'refresh_pack' ? 'pack'
        : action === 'gate_round' ? 'gate'
          : action === 'delivery' ? 'delivery'
            : null
  const requestId = String(request.id || '').trim()

  if (!requestId) errors.push('回合缺少 id')
  if (!expected) errors.push(`当前不能开回合（下一步：${action}）`)
  else if (request.kind !== expected) errors.push(`当前这一步只能开 ${expected} 回合，不能开 ${request.kind} 回合`)
  if (session.round) errors.push('已有一个没关闭的回合')
  if (session.rounds.some((round) => round.id === requestId)) errors.push(`回合 id 重复：${requestId}`)

  if (errors.length) {
    return { ok: false, errors, session, nextAction: nextPlanningAction(session, context) }
  }

  const at = isoAt(request.at)
  const round: PlanningRound = {
    id: requestId,
    kind: request.kind,
    baseRevision: session.brief.revision,
    openedAt: at,
    status: 'open',
    ...(request.focus !== undefined ? { focus: String(request.focus) } : {}),
  }
  const next: PlanningSession = { ...session, round, updatedAt: at }
  return { ok: true, errors: [], session: next, roundId: round.id, nextAction: nextPlanningAction(next, context) }
}

/* ───────────────────────────── 回合事务校验 ───────────────────────────── */

interface ApplyBriefOpsResult {
  rows: BriefRow[]
  errors: string[]
  freshVerifiedEvidence: boolean
}

/**
 * 把 agent 的 ops 应用到账本副本。
 *
 * 规则：
 *   · 改解读 / 改 kind / 改 answer / 改 question / 改 dependsOn 必须带新的证据口；
 *   · 只加证据（不改解读）允许，必须有新证据；
 *   · 新行允许暂时没有证据（会按 guess 算），但整个回合必须有新已核证据才算进展；
 *   · 任一 op 报错时整回合拒收，不能半写。
 */
function applyBriefOps(
  rowsInput: BriefRow[],
  ops: BriefOp[],
  at: string,
  context: PlanningEvaluationContext,
  actor: 'user' | 'agent' = 'agent',
  roundId?: string,
): ApplyBriefOpsResult {
  const rows = rowsInput.map(cloneRow)
  const index = new Map<string, number>()
  rows.forEach((row, i) => index.set(row.id, i))
  const known = knownSetOf(context)
  const errors: string[] = []
  let freshVerifiedEvidence = false

  for (const op of ops) {
    const id = String((op && op.id) || '').trim()
    if (!id) {
      errors.push('操作缺少行 id')
      continue
    }
    const pos = index.get(id)
    if (pos === undefined) {
      const kind = String(op.kind || '').trim()
      const text = op.text === undefined ? '' : String(op.text)
      if (!kind) {
        errors.push(`新行 ${id} 缺少 kind`)
        continue
      }
      if (!text.trim()) {
        errors.push(`新行 ${id} 缺少 text`)
        continue
      }
      if (op.lifecycle !== undefined && !normalizeLifecycle(op.lifecycle)) {
        errors.push(`新行 ${id} 的 lifecycle 只能是 active / superseded / withdrawn`)
        continue
      }
      const newRow: BriefRow = {
        id,
        kind,
        text,
        evidence: normalizeList(op.evidence),
        dependsOn: normalizeList(op.dependsOn),
        createdAt: at,
        updatedAt: at,
        revision: 1,
        versions: [],
        lifecycle: normalizeLifecycle(op.lifecycle) || 'active',
        provenance: { by: actor, at, ...(roundId ? { round: roundId } : {}) },
      }
      if (op.question !== undefined) newRow.question = String(op.question)
      if (op.answer !== undefined) newRow.answer = String(op.answer)
      if (op.quotes !== undefined) newRow.quotes = normalizeList(op.quotes)
      if (op.falsifier !== undefined) newRow.falsifier = String(op.falsifier)
      if (op.detail !== undefined) {
        const detail = normalizeDetail(op.detail)
        if (detail) newRow.detail = detail
      }
      for (const key of newRow.evidence) {
        if (isKnown(key, known)) freshVerifiedEvidence = true
      }
      rows.push(newRow)
      index.set(id, rows.length - 1)
      continue
    }

    const old = rows[pos]
    const nextKind = op.kind !== undefined ? String(op.kind).trim() : old.kind
    if (!nextKind) {
      errors.push(`行 ${id} 的 kind 不能为空`)
      continue
    }
    const oldEvidence = new Set(old.evidence)
    const nextEvidence = op.evidence !== undefined ? normalizeList(op.evidence) : old.evidence
    const addedEvidence = nextEvidence.filter((key) => !oldEvidence.has(key))
    const nextText = op.text !== undefined ? String(op.text) : old.text
    const nextQuestion = op.question !== undefined ? String(op.question) : old.question
    const nextAnswer = op.answer !== undefined ? String(op.answer) : old.answer
    const nextDepends = op.dependsOn !== undefined ? normalizeList(op.dependsOn) : old.dependsOn
    if (op.lifecycle !== undefined && !normalizeLifecycle(op.lifecycle)) {
      errors.push(`行 ${id} 的 lifecycle 只能是 active / superseded / withdrawn`)
      continue
    }
    const nextQuotes = op.quotes !== undefined ? normalizeList(op.quotes) : old.quotes
    const nextFalsifier = op.falsifier !== undefined ? String(op.falsifier) : old.falsifier
    const nextDetail = op.detail !== undefined ? normalizeDetail(op.detail) : old.detail
    const nextLifecycle = op.lifecycle !== undefined ? normalizeLifecycle(op.lifecycle) : old.lifecycle
    const meaningChanged =
      nextKind !== old.kind ||
      nextText !== old.text ||
      nextQuestion !== old.question ||
      nextAnswer !== old.answer ||
      !sameList(nextDepends, old.dependsOn) ||
      !sameList(nextQuotes || [], old.quotes || []) ||
      String(nextFalsifier ?? '') !== String(old.falsifier ?? '') ||
      !sameDetail(nextDetail, old.detail) ||
      String(nextLifecycle ?? '') !== String(old.lifecycle ?? '')
    const changed = meaningChanged || !sameList(nextEvidence, old.evidence)

    if (meaningChanged && addedEvidence.length === 0) {
      errors.push(`行 ${id} 改了内容但没有带新的证据口`)
      continue
    }
    if (!changed) continue

    const versions = Array.isArray(old.versions) ? old.versions.slice() : []
    versions.push(snapshotOfRow(old, at, actor, op.reason))
    rows[pos] = {
      ...old,
      kind: nextKind,
      text: nextText,
      ...(nextQuestion !== undefined ? { question: nextQuestion } : {}),
      ...(nextAnswer !== undefined ? { answer: nextAnswer } : {}),
      ...(nextQuotes !== undefined ? { quotes: nextQuotes } : {}),
      ...(nextFalsifier !== undefined ? { falsifier: nextFalsifier } : {}),
      ...(nextDetail !== undefined ? { detail: nextDetail } : {}),
      ...(nextLifecycle !== undefined ? { lifecycle: nextLifecycle } : {}),
      versions,
      provenance: { by: actor, at, ...(roundId ? { round: roundId } : {}) },
      evidence: nextEvidence,
      dependsOn: nextDepends,
      updatedAt: at,
      revision: (old.revision || 0) + 1,
    }
    for (const key of addedEvidence) {
      if (isKnown(key, known)) freshVerifiedEvidence = true
    }
  }

  return { rows, errors, freshVerifiedEvidence }
}

/* ───────────────────────────── 关闭回合 / 拒收 ───────────────────────────── */

function closeRound(
  session: PlanningSession,
  round: PlanningRound,
  at: string,
  accepted: boolean,
  errors: string[],
  summary?: string,
): PlanningSession {
  const record: PlanningRoundLog = {
    id: round.id,
    kind: round.kind,
    baseRevision: round.baseRevision,
    openedAt: round.openedAt,
    submittedAt: at,
    accepted,
    status: accepted ? 'accepted' : 'rejected',
    errors: [...errors],
    ...(summary ? { summary } : {}),
  }
  return {
    ...session,
    round: null,
    rounds: [...session.rounds, record],
    updatedAt: at,
  }
}

function bumpNoProgress(session: PlanningSession, at: string): PlanningSession {
  const noProgressStreak = session.noProgressStreak + 1
  const next: PlanningSession = { ...session, noProgressStreak, updatedAt: at }
  if (noProgressStreak >= 2) {
    next.state = 'blocked'
    next.blockedReason = '连续两轮没有进展'
  }
  return next
}

function roundSubmitOutcome(
  session: PlanningSession,
  accepted: boolean,
  errors: string[],
  context: PlanningEvaluationContext,
): RoundSubmitOutcome {
  return {
    ok: accepted,
    accepted,
    errors: [...errors],
    session,
    nextAction: nextPlanningAction(session, context),
  }
}

export function submitPlanningRound(
  session: PlanningSession,
  submission: PlanningRoundSubmission,
  context: PlanningEvaluationContext = {},
): RoundSubmitOutcome {
  const round = session.round
  const at = isoAt(submission.at)

  if (!round) return roundSubmitOutcome(session, false, ['没有打开的回合'], context)
  if (!submission.roundId || submission.roundId !== round.id) {
    return roundSubmitOutcome(session, false, ['回合 id 不匹配'], context)
  }

  if (submission.kind !== round.kind) {
    const closed = closeRound(session, round, at, false, [`提交的 kind（${submission.kind}）和打开的回合（${round.kind}）不一致`], submission.summary)
    return roundSubmitOutcome(closed, false, [`提交的 kind（${submission.kind}）和打开的回合（${round.kind}）不一致`], context)
  }

  if (submission.baseRevision !== round.baseRevision || submission.baseRevision !== session.brief.revision) {
    const message = '回合的基准版本已经过期（用户改过账本或账本已更新），这个回合作废'
    const closed = closeRound(session, round, at, false, [message], submission.summary)
    return roundSubmitOutcome(closed, false, [message], context)
  }

  const stateAllowed = round.kind === 'delivery' ? session.state === 'committed' : session.state === 'active'
  if (!stateAllowed) return roundSubmitOutcome(session, false, ['会话当前不能接回合'], context)
  if (round.kind === 'delivery') return submitDeliveryRound(session, round, submission, context, at)

  if (submission.status === 'failed') {
    const errors = [submission.summary || 'worker 报告本回合 failed']
    const closed = bumpNoProgress(closeRound(session, round, at, false, errors, submission.summary), at)
    return roundSubmitOutcome(closed, false, errors, context)
  }

  if (submission.status === 'blocked') {
    const reason = submission.summary || 'worker 报告本回合 blocked'
    const closed = closeRound(session, round, at, false, [reason], submission.summary)
    const next: PlanningSession = { ...closed, state: 'blocked', blockedReason: reason }
    return roundSubmitOutcome(next, false, [reason], context)
  }

  if (submission.status !== 'ok' && submission.status !== 'needs_user') {
    const errors = [`不认识的回合状态：${String(submission.status)}`]
    const closed = closeRound(session, round, at, false, errors, submission.summary)
    return roundSubmitOutcome(closed, false, errors, context)
  }

  const candidates = submission.userQuestionCandidates || []
  if (candidates.length > 1) {
    const errors = ['一个回合最多只收一个用户问题候选']
    const closed = closeRound(session, round, at, false, errors, submission.summary)
    return roundSubmitOutcome(closed, false, errors, context)
  }

  if (round.kind === 'pack') {
    if (submission.ops && submission.ops.length > 0) {
      const errors = ['pack 回合只换现状包，不改账本']
      const closed = closeRound(session, round, at, false, errors, submission.summary)
      return roundSubmitOutcome(closed, false, errors, context)
    }
    if (!submission.pack || !String(submission.pack.digest || '').trim()) {
      const errors = ['pack 回合缺少现状包 digest']
      const closed = bumpNoProgress(closeRound(session, round, at, false, errors, submission.summary), at)
      return roundSubmitOutcome(closed, false, errors, context)
    }
    const nextPack = normalizePack(submission.pack)
    const oldPack = session.pack
    const samePack = !!oldPack
      && oldPack.digest === nextPack.digest
      && String(oldPack.repoHead || '') === String(nextPack.repoHead || '')
    if (samePack) {
      const errors = ['现状包 digest 和上一个相同']
      const closed = bumpNoProgress(closeRound(session, round, at, false, errors, submission.summary), at)
      return roundSubmitOutcome(closed, false, errors, context)
    }
    const accepted = closeRound(session, round, at, true, [], submission.summary)
    const next: PlanningSession = {
      ...accepted,
      pack: nextPack,
      state: 'active',
      noProgressStreak: 0,
      blockedReason: '',
    }
    return roundSubmitOutcome(next, true, [], context)
  }

  if (round.kind === 'gate') {
    return submitGateRound(session, round, submission, context, at)
  }

  if (round.kind !== 'plan') {
    const errors = [`第一刀尚未实现 ${round.kind} 回合`]
    const closed = closeRound(session, round, at, false, errors, submission.summary)
    return roundSubmitOutcome(closed, false, errors, context)
  }

  const opsResult = applyBriefOps(session.brief.rows, submission.ops || [], at, context, 'agent', round.id)
  const rejectionErrors = [...opsResult.errors]

  if (rejectionErrors.length > 0) {
    const closed = bumpNoProgressIfNeeded(
      closeRound(session, round, at, false, rejectionErrors, submission.summary),
      !opsResult.freshVerifiedEvidence,
      at,
    )
    return roundSubmitOutcome(closed, false, rejectionErrors, context)
  }

  if (!opsResult.freshVerifiedEvidence) {
    const errors = ['这一回合没有带来新的已核证据，不算进展']
    const closed = bumpNoProgressIfNeeded(
      closeRound(session, round, at, false, errors, submission.summary),
      true,
      at,
    )
    return roundSubmitOutcome(closed, false, errors, context)
  }

  const accepted = closeRound(session, round, at, true, [], submission.summary)
  const next: PlanningSession = {
    ...accepted,
    brief: { revision: session.brief.revision + 1, rows: opsResult.rows },
    state: 'active',
    noProgressStreak: 0,
    blockedReason: '',
  }
  return roundSubmitOutcome(next, true, [], context)
}

/**
 * gate 回合：模型针对开放门禁题给出答案 + 已核证据。
 * 不改解读文本；若门禁题绑了行，只把已核证据追加进该行（并补 brief 修订）。
 */
function submitGateRound(
  session: PlanningSession,
  round: PlanningRound,
  submission: PlanningRoundSubmission,
  context: PlanningEvaluationContext,
  at: string,
): RoundSubmitOutcome {
  const errors: string[] = []
  if (submission.status !== 'ok') errors.push('gate 回合只能提交 ok 状态')
  if (submission.ops && submission.ops.length > 0) errors.push('gate 回合不能改账本行（不直接改解读）')
  if (submission.userQuestionCandidates && submission.userQuestionCandidates.length > 0) {
    errors.push('gate 回合不产生用户问题候选')
  }
  const answers = submission.gateAnswers || []
  if (answers.length === 0) errors.push('gate 回合缺少 gateAnswers')
  const gates = gatesOf(session)
  const known = knownSetOf(context)
  const accepted = new Map<string, { answer: string; evidence: string[] }>()

  for (const item of answers) {
    const demandId = String(item && item.demandId || '').trim()
    if (!demandId) {
      errors.push('gateAnswers 缺少 demandId')
      continue
    }
    if (accepted.has(demandId)) {
      errors.push(`gateAnswers 重复回答同一题：${demandId}`)
      continue
    }
    const demand = gates.find((gate) => gate.id === demandId)
    if (!demand) {
      errors.push(`找不到门禁题：${demandId}`)
      continue
    }
    if (demand.status !== 'open') {
      errors.push(`门禁题 ${demandId} 已经回答过`)
      continue
    }
    const answer = String(item.answer === undefined || item.answer === null ? '' : item.answer).trim()
    if (!answer) {
      errors.push(`门禁题 ${demandId} 的回答为空`)
      continue
    }
    const evidence = normalizeList(item.evidence)
    if (evidence.length === 0) {
      errors.push(`门禁题 ${demandId} 的回答没有证据口`)
      continue
    }
    const unknown = evidence.filter((key) => !isKnown(key, known))
    if (unknown.length > 0) {
      errors.push(`门禁题 ${demandId} 的证据口核不到：${unknown.join('、')}`)
      continue
    }
    accepted.set(demandId, { answer, evidence })
  }

  if (errors.length > 0) {
    const closed = bumpNoProgress(closeRound(session, round, at, false, errors, submission.summary), at)
    return roundSubmitOutcome(closed, false, errors, context)
  }

  let briefChanged = false
  const rows = session.brief.rows.map(cloneRow)
  const nextGates: PlanningGateDemand[] = gates.map((gate) => {
    const hit = accepted.get(gate.id)
    if (!hit) return gate
    if (gate.rowId) {
      const row = rows.find((item) => item.id === gate.rowId)
      if (row) {
        // 门禁答案绑行：保留本来就核得到的旧证据；把原来看不见/核不到的旧证据换成这次核到的证据。
        // （之前的旧证据若仍留成不可核 key，行会永远红，gate 回合就白答了。）
        const before = row.evidence.join('\n')
        const kept = row.evidence.filter((key) => isKnown(key, known))
        const merged = normalizeList([...kept, ...hit.evidence])
        if (merged.join('\n') !== before) {
          const versions = Array.isArray(row.versions) ? row.versions.slice() : []
          versions.push(snapshotOfRow(row, at, 'agent', 'gate-answer'))
          row.evidence = merged
          row.versions = versions
          row.provenance = { by: 'agent', at, round: round.id }
          row.updatedAt = at
          row.revision = (row.revision || 0) + 1
          briefChanged = true
        }
      }
    }
    return {
      ...gate,
      status: 'answered' as const,
      answeredAt: at,
      answer: hit.answer,
      evidence: hit.evidence,
    }
  })
  const closed = closeRound(session, round, at, true, [], submission.summary)
  const next: PlanningSession = {
    ...closed,
    gates: nextGates,
    brief: { revision: session.brief.revision + (briefChanged ? 1 : 0), rows },
    state: 'active',
    noProgressStreak: 0,
    blockedReason: '',
    updatedAt: at,
  }
  return roundSubmitOutcome(next, true, [], context)
}

/**
 * delivery 回合：执行回执到达后，只把 learned 行和审查漏项落账；
 * 不改普通行 / 不改 decision；处理完把回执标 processedAt，下一步回到 export。
 */
function submitDeliveryRound(
  session: PlanningSession,
  round: PlanningRound,
  submission: PlanningRoundSubmission,
  context: PlanningEvaluationContext,
  at: string,
): RoundSubmitOutcome {
  const errors: string[] = []
  const receipt = session.lastReceipt
  if (!receipt) errors.push('没有待处理的执行回执')
  if (receipt && String(receipt.processedAt || '').trim()) errors.push('最近一张执行回执已经处理过')
  if (submission.status !== 'ok') errors.push('delivery 回合只能提交 ok 状态')
  if (submission.ops && submission.ops.length > 0) errors.push('delivery 回合只能写 learned 行，不能改其他行')
  if (submission.gateAnswers && submission.gateAnswers.length > 0) errors.push('delivery 回合不收门禁答案')
  if (submission.userQuestionCandidates && submission.userQuestionCandidates.length > 0) {
    errors.push('delivery 回合不产生用户问题候选')
  }
  const candidates = submission.learnedCandidates || []
  const gaps = normalizeList(submission.reviewGaps)
  if (candidates.length === 0 && gaps.length === 0) errors.push('delivery 回合没有 learned 行或审查漏项')
  const known = knownSetOf(context)
  const learned: PlanningLearnedCandidate[] = []
  for (const item of candidates) {
    const text = String(item && item.text || '').trim()
    if (!text) {
      errors.push('learned 候选缺少 text')
      continue
    }
    const evidence = normalizeList(item && item.evidence)
    const unknown = evidence.filter((key) => !isKnown(key, known))
    if (unknown.length > 0) {
      errors.push(`learned 候选的证据口核不到：${unknown.join('、')}`)
      continue
    }
    learned.push({ text, evidence })
  }

  if (errors.length > 0 || !receipt) {
    const finalErrors = errors.length > 0 ? errors : ['没有待处理的执行回执']
    const closed = closeRound(session, round, at, false, finalErrors, submission.summary)
    return roundSubmitOutcome(closed, false, finalErrors, context)
  }

  const receiptKey = `receipt:${receipt.id}`
  const rows = session.brief.rows.map(cloneRow)
  const createdIds: string[] = []
  for (const item of learned) {
    const base = `learned-${receipt.id}-${createdIds.length + 1}`
    let id = base
    let n = 2
    while (rows.some((row) => row.id === id)) {
      id = `${base}-${n++}`
    }
    rows.push({
      id,
      kind: 'learned',
      text: item.text,
      evidence: normalizeList([...(item.evidence || []), receiptKey]),
      dependsOn: [],
      createdAt: at,
      updatedAt: at,
      revision: 1,
      versions: [],
      lifecycle: 'active',
      provenance: { by: 'agent', at, round: round.id },
    })
    createdIds.push(id)
  }
  const closed = closeRound(session, round, at, true, [], submission.summary)
  const next: PlanningSession = {
    ...closed,
    brief: { revision: session.brief.revision + (createdIds.length > 0 ? 1 : 0), rows },
    lastReceipt: { ...receipt, processedAt: at },
    lastDelivery: {
      roundId: round.id,
      receiptId: receipt.id,
      at,
      learnedRowIds: createdIds,
      reviewGaps: gaps,
    },
    state: 'committed',
    noProgressStreak: 0,
    blockedReason: '',
    updatedAt: at,
  }
  return roundSubmitOutcome(next, true, [], context)
}

/** 无新证据的拒收才累计“无进展”；其他校验拒收不朝 blocked 推。 */
function bumpNoProgressIfNeeded(session: PlanningSession, noProgress: boolean, at: string): PlanningSession {
  return noProgress ? bumpNoProgress(session, at) : session
}

/* ───────────────────────────── 用户动作 ───────────────────────────── */

interface ApplyUserEditResult {
  rows: BriefRow[]
  errors: string[]
  changed: boolean
}

function applyUserEditToRows(rowsInput: BriefRow[], op: BriefOp, at: string, roundId?: string): ApplyUserEditResult {
  const rows = rowsInput.map(cloneRow)
  const id = String(op.id || '').trim()
  if (!id) return { rows, errors: ['用户改行缺少 id'], changed: false }
  const index = rows.findIndex((row) => row.id === id)
  if (index === -1) {
    const kind = String(op.kind || '').trim()
    const text = op.text === undefined ? '' : String(op.text)
    if (!kind) return { rows, errors: [`新行 ${id} 缺少 kind`], changed: false }
    if (!text.trim()) return { rows, errors: [`新行 ${id} 缺少 text`], changed: false }
    if (op.lifecycle !== undefined && !normalizeLifecycle(op.lifecycle)) {
      return { rows, errors: [`新行 ${id} 的 lifecycle 只能是 active / superseded / withdrawn`], changed: false }
    }
    const newRow: BriefRow = {
      id,
      kind,
      text,
      evidence: normalizeList(op.evidence),
      dependsOn: normalizeList(op.dependsOn),
      createdAt: at,
      updatedAt: at,
      revision: 1,
      versions: [],
      lifecycle: normalizeLifecycle(op.lifecycle) || 'active',
      provenance: { by: 'user', at, ...(roundId ? { round: roundId } : {}) },
    }
    if (op.question !== undefined) newRow.question = String(op.question)
    if (op.answer !== undefined) newRow.answer = String(op.answer)
    if (op.quotes !== undefined) newRow.quotes = normalizeList(op.quotes)
    if (op.falsifier !== undefined) newRow.falsifier = String(op.falsifier)
    if (op.detail !== undefined) {
      const detail = normalizeDetail(op.detail)
      if (detail) newRow.detail = detail
    }
    rows.push(newRow)
    return { rows, errors: [], changed: true }
  }

  const old = rows[index]
  const nextKind = op.kind !== undefined ? String(op.kind).trim() : old.kind
  if (!nextKind) return { rows, errors: [`行 ${id} 的 kind 不能为空`], changed: false }
  if (op.lifecycle !== undefined && !normalizeLifecycle(op.lifecycle)) {
    return { rows, errors: [`行 ${id} 的 lifecycle 只能是 active / superseded / withdrawn`], changed: false }
  }
  const nextQuotes = op.quotes !== undefined ? normalizeList(op.quotes) : old.quotes
  const nextFalsifier = op.falsifier !== undefined ? String(op.falsifier) : old.falsifier
  const nextDetail = op.detail !== undefined ? normalizeDetail(op.detail) : old.detail
  const nextLifecycle = op.lifecycle !== undefined ? normalizeLifecycle(op.lifecycle) : old.lifecycle
  const next: BriefRow = {
    ...old,
    kind: nextKind,
    text: op.text !== undefined ? String(op.text) : old.text,
    ...(op.question !== undefined ? { question: String(op.question) } : {}),
    ...(op.answer !== undefined ? { answer: String(op.answer) } : {}),
    ...(nextQuotes !== undefined ? { quotes: nextQuotes } : {}),
    ...(nextFalsifier !== undefined ? { falsifier: nextFalsifier } : {}),
    ...(nextDetail !== undefined ? { detail: nextDetail } : {}),
    ...(nextLifecycle !== undefined ? { lifecycle: nextLifecycle } : {}),
    evidence: op.evidence !== undefined ? normalizeList(op.evidence) : old.evidence,
    dependsOn: op.dependsOn !== undefined ? normalizeList(op.dependsOn) : old.dependsOn,
  }
  const changed =
    next.kind !== old.kind ||
    next.text !== old.text ||
    next.question !== old.question ||
    next.answer !== old.answer ||
    !sameList(next.evidence, old.evidence) ||
    !sameList(next.dependsOn, old.dependsOn) ||
    !sameList(nextQuotes || [], old.quotes || []) ||
    String(nextFalsifier ?? '') !== String(old.falsifier ?? '') ||
    !sameDetail(nextDetail, old.detail) ||
    String(nextLifecycle ?? '') !== String(old.lifecycle ?? '')
  if (!changed) return { rows, errors: ['行没有变化'], changed: false }
  const versions = Array.isArray(old.versions) ? old.versions.slice() : []
  versions.push(snapshotOfRow(old, at, 'user', op.reason))
  next.versions = versions
  next.provenance = { by: 'user', at, ...(roundId ? { round: roundId } : {}) }
  next.updatedAt = at
  next.revision = (old.revision || 0) + 1
  rows[index] = next
  return { rows, errors: [], changed: true }
}

/** 用户直接改行：不受“必须带新证据”约束；用户优先。 */
export function applyUserBriefEdit(
  session: PlanningSession,
  op: BriefOp,
  at?: string,
): ControlActionOutcome {
  if (session.state === 'committed' || session.state === 'archived') {
    return {
      ok: false,
      errors: ['会话已确认或已归档，不能再由用户改行'],
      session,
      nextAction: nextPlanningAction(session),
    }
  }
  const stamp = isoAt(at)
  const result = applyUserEditToRows(session.brief.rows, op, stamp, session.round?.id)
  if (result.errors.length) {
    return { ok: false, errors: result.errors, session, nextAction: nextPlanningAction(session) }
  }
  const next: PlanningSession = {
    ...session,
    brief: { revision: session.brief.revision + 1, rows: result.rows },
    state: 'active',
    noProgressStreak: 0,
    blockedReason: '',
    updatedAt: stamp,
  }
  return { ok: true, errors: [], session: next, nextAction: nextPlanningAction(next) }
}

/** 用户回答一个还没答的“想要”。走用户直改，不吃模型证据规则。 */
export function answerOpenWant(
  session: PlanningSession,
  rowId: string,
  answer: string,
  at?: string,
): ControlActionOutcome {
  const id = String(rowId || '').trim()
  const row = session.brief.rows.find((item) => item.id === id)
  if (!row) {
    return { ok: false, errors: [`找不到行：${id || '(空)'}`], session, nextAction: nextPlanningAction(session) }
  }
  if (row.kind !== 'want') {
    return { ok: false, errors: [`行 ${id} 不是“想要”，不能按想要回答`], session, nextAction: nextPlanningAction(session) }
  }
  if (!String(answer || '').trim()) {
    return { ok: false, errors: ['回答不能为空'], session, nextAction: nextPlanningAction(session) }
  }
  return applyUserBriefEdit(session, { id, answer: String(answer) }, at)
}

export function resumePlanningSession(session: PlanningSession, at?: string): ControlActionOutcome {
  if (session.state !== 'blocked') {
    return { ok: false, errors: ['当前不在 blocked，不需要恢复'], session, nextAction: nextPlanningAction(session) }
  }
  const stamp = isoAt(at)
  const next: PlanningSession = {
    ...session,
    state: 'active',
    noProgressStreak: 0,
    blockedReason: '',
    updatedAt: stamp,
  }
  return { ok: true, errors: [], session: next, nextAction: nextPlanningAction(next) }
}

/**
 * 用户点“确认”。这是唯一能写 commit 的函数；agent 的回合提交里没有这个口。
 * 确认前会再算一次：必须走到 await_confirm（即没有在途回合、猜到/红/依赖未答都清零、
 * 没有未答的想要）。
 */
export function confirmPlanningSession(
  session: PlanningSession,
  context: PlanningEvaluationContext = {},
  at?: string,
): ControlActionOutcome {
  if (session.commit || session.state === 'committed') {
    return { ok: false, errors: ['这个会话已经确认过'], session, nextAction: nextPlanningAction(session, context) }
  }
  const action = nextPlanningAction(session, context)
  if (action !== 'await_confirm') {
    const evaluation = evaluatePlanningBrief(session, context)
    const reasons: string[] = [`当前不能确认（下一步：${action}）`]
    if (evaluation.openWants.length > 0) reasons.push(`还有 ${evaluation.openWants.length} 个想要未答`)
    if (evaluation.blocking.length > 0) reasons.push(`还有 ${evaluation.blocking.length} 行没有通过`)
    return { ok: false, errors: reasons, session, nextAction: action }
  }
  const stamp = isoAt(at)
  const next: PlanningSession = {
    ...session,
    state: 'committed',
    commit: { revision: session.brief.revision, at: stamp, by: 'user' },
    updatedAt: stamp,
  }
  return { ok: true, errors: [], session: next, nextAction: nextPlanningAction(next, context) }
}
