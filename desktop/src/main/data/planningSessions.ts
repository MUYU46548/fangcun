/**
 * 规划控制面的持久层（2026-12-18 · 第二刀 A-1）
 *
 * 第一刀的状态机在 `desktop/src/shared/planningControl.ts`，只算状态、不落盘。
 * 这里把一次 PlanningSession 写到 `task-data/规划会话/<project>.json`，并给
 * MCP 工具（以及 DSH 插件）四个稳定入口：
 *   · 读当前状态（planning_session_get）；
 *   · 需要时创建会话（ensure，由 open 内部调用）；
 *   · 按方寸的 nextAction 开下一个回合（planning_round_open）；
 *   · 校验并接收回合事务（planning_round_submit）。
 *
 * 边界：
 *   · 方寸是控制面：状态、是否开回合、接不接受事务都在这里算；插件不能自己拍板。
 *   · 不调模型、不写 UI、不带模型 key；所有具体模型工作都在 DSH 会话里。
 *   · 现状包用已有的 `task-data/现状包/<project>.md`；本层只取它的 sha256 做 digest，
 *     没有就返回 pack=null，让状态机停在 refresh_pack。
 *   · 当前版本还没有接“证据口真核验”（knownEvidence）；这一层不伪造通过，
 *     只是先让控制流与回合事务可以真实落盘。证据核验接上之前，这一步不算完整。
 */
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'crypto'
import { execFileSync } from 'child_process'
import { atomicWrite, getDataDir, getTaskDir, loadAllTasksRaw, parseRegistry } from './index'
import { collectPlanningKnownEvidence } from './planningEvidence'
import { addTaskStatusHook, createTask } from './tasks'
import {
  addGateDemand,
  answerOpenWant,
  autoRowGateRequests,
  attachPlanningReceipt,
  applyUserBriefEdit,
  confirmPlanningSession,
  createPlanningSession,
  evaluatePlanningBrief,
  nextPlanningAction,
  openPlanningRound,
  resumePlanningSession,
  selectUserQuestion,
  submitPlanningRound,
} from '../../shared/planningControl'
import type {
  BriefOp,
  PlanningEvaluationContext,
  PlanningGateRequest,
  PlanningNextAction,
  PlanningPack,
  PlanningReceipt,
  PlanningReceiptInput,
  PlanningRound,
  PlanningRoundSubmission,
  PlanningSession,
  PlanningSessionState,
  RoundSubmitOutcome,
  SelectedUserQuestion,
  BriefRow,
} from '../../shared/planningControl'

const SESSION_DIR = '规划会话'
const PACK_DIR = '现状包'

/** 文件名只换掉路径分隔符等危险字符；project id 本身原样写进 JSON。 */
function safePart(raw: string): string {
  return String(raw || '').trim().replace(/[\\/:*?"<>|]/g, '_')
}

/** 唯一真身文件。数据根变化时这里也跟着变（getTaskDir 每次读取）。 */
export function planningSessionFilePath(project: string): string {
  return path.join(getTaskDir(), SESSION_DIR, `${safePart(project)}.json`)
}

function packFileOf(project: string): string {
  return path.join(getTaskDir(), PACK_DIR, `${safePart(project)}.md`)
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function currentPack(project: string): PlanningPack | null {
  const file = packFileOf(project)
  try {
    if (!fs.existsSync(file)) return null
    const text = fs.readFileSync(file, 'utf8')
    const m = />\s*生成于\s*([0-9-]{10}\s+[0-9:]+)/.exec(text)
    // 现状包里的“代码事实”首行是生成时的仓库 HEAD（短 sha）；intake 门据此判断包是否过期。
    const headMatch = /最近\s*20\s*条提交[：:]\s*\n\s*-\s*([0-9a-fA-F]{7,40})/.exec(text)
    return {
      digest: `sha256:${sha256(text)}`,
      path: `task-data/${PACK_DIR}/${safePart(project)}.md`,
      ...(m ? { generatedAt: m[1].trim() } : {}),
      ...(headMatch ? { repoHead: headMatch[1].toLowerCase() } : {}),
    }
  } catch {
    return null
  }
}

function projectRepoRoot(project: string): string {
  try {
    const row = parseRegistry().find((item: any) => String((item && item.id) || '') === String(project || ''))
    const raw = String((row && row.repo) || '').trim()
    if (!raw) return ''
    return path.resolve(getDataDir(), raw)
  } catch {
    return ''
  }
}

function projectHead(project: string): string {
  const repo = projectRepoRoot(project)
  if (!repo) return ''
  try {
    return String(execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
    }) || '').trim().toLowerCase()
  } catch {
    return ''
  }
}

/** intake 门：会话里的现状包 digest 与盘上一致，且包里记的仓库 HEAD 没被新提交甩开。 */
function packCurrentOf(project: string, session: PlanningSession | null | undefined): boolean {
  const pack = currentPack(project)
  if (!session || !session.pack || !pack) return false
  if (String(session.pack.digest || '') !== String(pack.digest || '')) return false
  if (pack.repoHead) {
    const head = projectHead(project)
    if (head && !head.startsWith(String(pack.repoHead).toLowerCase())) return false
  }
  return true
}

export interface PlanningSessionLoadResult {
  ok: boolean
  exists: boolean
  file: string
  session?: PlanningSession
  error?: string
}

/** 只读。没有文件就是 exists=false；文件存在但读不出就是 ok=false（不把它当“没有”）。 */
export function readPlanningControlSession(project: string): PlanningSessionLoadResult {
  const pid = String(project || '').trim()
  const file = planningSessionFilePath(pid)
  if (!pid) return { ok: false, exists: false, file, error: 'project 必填（方寸项目 id）' }
  if (!fs.existsSync(file)) return { ok: true, exists: false, file }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!parsed || parsed.project !== pid || !parsed.brief || !Array.isArray(parsed.brief.rows)) {
      return { ok: false, exists: true, file, error: '规划会话文件形状不对（不是有效 PlanningSession）' }
    }
    // 2026-12-19（gate/delivery）：旧会话文件没有这三格；读出来补齐，下次写入时才持久化。
    if (!Array.isArray(parsed.gates)) parsed.gates = []
    if (parsed.lastReceipt === undefined) parsed.lastReceipt = null
    if (parsed.lastDelivery === undefined) parsed.lastDelivery = null
    return { ok: true, exists: true, file, session: parsed as PlanningSession }
  } catch (e: any) {
    return { ok: false, exists: true, file, error: '规划会话文件读不出：' + String((e && e.message) || e) }
  }
}

function writePlanningControlSession(project: string, session: PlanningSession): string {
  const file = planningSessionFilePath(project)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  atomicWrite(file, JSON.stringify(session, null, 2) + '\n')
  return file
}

export interface EnsurePlanningSessionResult {
  ok: boolean
  created: boolean
  file: string
  session?: PlanningSession
  error?: string
  packPresent?: boolean
}

/** 确保有会话：没有就用当前现状包建；有就原样返回。读不出/坏了就报错，不覆盖。 */
export function ensurePlanningControlSession(project: string, at?: string): EnsurePlanningSessionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, created: false, file: '', error: 'project 必填（方寸项目 id）' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok) return { ok: false, created: false, file: loaded.file, error: loaded.error }
  if (loaded.exists && loaded.session) {
    return { ok: true, created: false, file: loaded.file, session: loaded.session, packPresent: !!loaded.session.pack }
  }
  const pack = currentPack(pid)
  const session = createPlanningSession({
    id: `planning-${safePart(pid)}`,
    project: pid,
    pack,
    at: at || new Date().toISOString(),
  })
  try {
    const file = writePlanningControlSession(pid, session)
    return { ok: true, created: true, file, session, packPresent: !!pack }
  } catch (e: any) {
    return { ok: false, created: false, file: loaded.file, error: '落规划会话失败：' + String((e && e.message) || e) }
  }
}

export interface PlanningControlState {
  ok: boolean
  exists: boolean
  project: string
  file: string
  sessionState?: PlanningSessionState
  nextAction?: PlanningNextAction
  round?: PlanningRound | null
  briefRevision?: number
  canConfirm?: boolean
  openWants?: number
  openGates?: number
  pendingReceipt?: boolean
  blocking?: number
  selectedQuestion?: SelectedUserQuestion | null
  rowStates?: Array<{ id: string; state: string; reasons: string[]; isOpenWant: boolean }>
  session?: PlanningSession
  error?: string
}

function evidenceKeysOfSession(session: PlanningSession | null | undefined): string[] {
  if (!session) return []
  const keys: string[] = []
  for (const row of session.brief.rows || []) {
    if (Array.isArray(row.evidence)) keys.push(...row.evidence.map(String))
  }
  for (const gate of session.gates || []) {
    if (Array.isArray(gate.evidence)) keys.push(...gate.evidence.map(String))
  }
  if (session.lastReceipt) {
    if (Array.isArray(session.lastReceipt.evidence)) keys.push(...session.lastReceipt.evidence.map(String))
    if (session.lastReceipt.id) keys.push(`receipt:${session.lastReceipt.id}`)
  }
  return keys
}

function evidenceKeysOfSubmission(submission: PlanningRoundSubmission | null | undefined): string[] {
  if (!submission) return []
  const keys: string[] = []
  for (const op of submission.ops || []) {
    if (Array.isArray(op.evidence)) keys.push(...op.evidence.map(String))
  }
  for (const answer of submission.gateAnswers || []) {
    if (Array.isArray(answer.evidence)) keys.push(...answer.evidence.map(String))
  }
  for (const item of submission.learnedCandidates || []) {
    if (Array.isArray(item.evidence)) keys.push(...item.evidence.map(String))
  }
  return keys
}

/**
 * 方寸每次算 nextAction / 过门时，把当前能核到的证据口算成 knownEvidence。
 * 调用方若显式传了 knownEvidence（测试 / 受控调用），与自动核到的并集，不丢外部真源。
 */
function evidenceContextFor(
  project: string,
  session: PlanningSession | null | undefined,
  extraKeys: string[] = [],
  provided?: PlanningEvaluationContext,
): PlanningEvaluationContext {
  const keys = [...evidenceKeysOfSession(session), ...extraKeys]
  const auto = collectPlanningKnownEvidence(project, keys, { session: session || null })
  if (provided && provided.knownEvidence !== undefined) {
    for (const key of provided.knownEvidence) auto.add(String(key))
  }
  const packCurrent = provided && provided.packCurrent !== undefined
    ? provided.packCurrent
    : packCurrentOf(project, session)
  return { ...(provided || {}), knownEvidence: auto, packCurrent }
}

/** 自动给阻断红 / 猜行补 row 门禁题：只加缺失的，不重复生成；调用方负责落盘。 */
function applyAutoRowGates(
  session: PlanningSession,
  evalContext: PlanningEvaluationContext,
  at?: string,
): PlanningSession {
  const requests = autoRowGateRequests(session, evalContext)
  if (!requests.length) return session
  let current = session
  for (const request of requests) {
    const outcome = addGateDemand(current, { ...request, ...(at ? { at } : {}) }, evalContext)
    if (outcome.ok) current = outcome.session
  }
  return current
}

function stateOf(
  session: PlanningSession,
  project: string,
  file: string,
  context: PlanningEvaluationContext = {},
): PlanningControlState {
  const evalContext = evidenceContextFor(project, session, [], context)
  const evaluation = evaluatePlanningBrief(session, evalContext)
  return {
    ok: true,
    exists: true,
    project,
    file,
    sessionState: session.state,
    nextAction: nextPlanningAction(session, evalContext),
    round: session.round,
    briefRevision: session.brief.revision,
    canConfirm: evaluation.canConfirm,
    openWants: evaluation.openWants.length,
    openGates: Array.isArray(session.gates) ? session.gates.filter((gate) => gate.status === 'open').length : 0,
    pendingReceipt: !!(session.lastReceipt && !String(session.lastReceipt.processedAt || '').trim()),
    blocking: evaluation.blocking.length,
    selectedQuestion: selectUserQuestion(session, evalContext),
    rowStates: evaluation.rows.map((item) => ({
      id: item.row.id,
      state: item.state,
      reasons: item.reasons.slice(),
      isOpenWant: item.isOpenWant,
    })),
    session,
  }
}

/** 只读的当前状态；不创建会话。 */
export function getPlanningControlState(
  project: string,
  context: PlanningEvaluationContext = {},
): PlanningControlState {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, exists: false, project: '', file: '', error: 'project 必填（方寸项目 id）' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok) return { ok: false, exists: loaded.exists, project: pid, file: loaded.file, error: loaded.error }
  if (!loaded.exists || !loaded.session) return { ok: true, exists: false, project: pid, file: loaded.file }
  return stateOf(loaded.session, pid, loaded.file, context)
}

export interface OpenPlanningRoundResult {
  ok: boolean
  opened: boolean
  project: string
  file: string
  nextAction?: PlanningNextAction
  round?: PlanningRound | null
  selectedQuestion?: SelectedUserQuestion | null
  session?: PlanningSession
  error?: string
}

export interface OpenPlanningRoundOptions {
  /** 这一轮只想先解决什么（用户关注点/阻塞行/门禁题） */
  focus?: string
  /** 2026-12-19：用户拍板保留旧双模式 —— 定向 / 全项目；首次开会话时写进 PlanningSession，后续回合保留 */
  mode?: 'targeted' | 'full'
  /** 不传就生成唯一 id；测试与插件可以指定。 */
  roundId?: string
  at?: string
}

/**
 * 按方寸算出的 nextAction 开下一个回合。
 * 按 nextAction 开 plan / gate / delivery / pack 回合；没有现状包时开 pack 回合
 * 让 DSH 刷新包（方寸只读盘核对 digest），不在这里替 DSH 跑刷新脚本；
 * 需要用户回答、可以确认、blocked、已确认待导出等都不开。
 * 不代替用户回答、不代替用户确认，也不在方寸里偷偷跑模型。
 */
export function openNextPlanningRound(
  project: string,
  opts: OpenPlanningRoundOptions = {},
  context: PlanningEvaluationContext = {},
): OpenPlanningRoundResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, opened: false, project: '', file: '', error: 'project 必填（方寸项目 id）' }
  const reqMode = opts.mode === 'targeted' ? 'targeted' : opts.mode === 'full' ? 'full' : undefined
  const reqFocus = String(opts.focus || '').trim()
  if (reqMode === 'targeted' && !reqFocus) {
    return { ok: false, opened: false, project: pid, file: '', error: '定向规划需要写清只规划哪一块（focus 必填）' }
  }
  const ensured = ensurePlanningControlSession(pid, opts.at)
  if (!ensured.ok || !ensured.session) {
    return { ok: false, opened: false, project: pid, file: ensured.file || '', error: ensured.error || '建不了规划会话' }
  }
  let session = ensured.session
  let file = ensured.file
  // 双模式写在会话上，而不是只写在某一回合的 focus 上：后续回答 / 门禁 / delivery 回合都还知道这是定向还是全项目。
  let scopeChanged = false
  if (reqMode && (session.planningMode !== reqMode
    || (reqMode === 'targeted' && String(session.planningFocus || '') !== reqFocus))) {
    session = {
      ...session,
      planningMode: reqMode,
      planningFocus: reqMode === 'targeted' ? reqFocus : '',
    }
    scopeChanged = true
  }
  if (scopeChanged) {
    try {
      file = writePlanningControlSession(pid, session)
    } catch (e: any) {
      return {
        ok: false, opened: false, project: pid, file: ensured.file,
        error: '规划模式落盘失败：' + String((e && e.message) || e),
      }
    }
  }
  let evalContext = evidenceContextFor(pid, session, [], context)
  const gated = applyAutoRowGates(session, evalContext, opts.at ? String(opts.at) : undefined)
  if (gated !== session) {
    session = gated
    evalContext = evidenceContextFor(pid, session, [], context)
    try {
      file = writePlanningControlSession(pid, session)
    } catch (e: any) {
      return {
        ok: false, opened: false, project: pid, file: ensured.file,
        error: '自动门禁题落盘失败：' + String((e && e.message) || e),
      }
    }
  }
  const action = nextPlanningAction(session, evalContext)
  const common: OpenPlanningRoundResult = {
    ok: true,
    opened: false,
    project: pid,
    file,
    nextAction: action,
    round: session.round,
    selectedQuestion: selectUserQuestion(session, evalContext),
    session,
  }
  const openKind = action === 'plan_round' ? 'plan'
    : action === 'gate_round' ? 'gate'
      : action === 'delivery' ? 'delivery'
        : action === 'refresh_pack' ? 'pack'
          : null
  if (!openKind) {
    if (action === 'ask_user') common.error = '有用户问题要先回答，才开下一回合'
    else if (action === 'await_confirm') common.error = '已经到“确认”这一步，不再开模型回合'
    else if (action === 'await_round') common.error = '已有一个没关闭的回合'
    else if (action === 'export') common.error = '已经确认，进入导出，不再开模型回合'
    else if (action === 'blocked') common.error = session.blockedReason || '规划会话已被阻塞'
    return common
  }
  const rid = String(opts.roundId || '').trim()
    || `round-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const effectiveFocus = reqMode === 'full'
    ? ''
    : (reqFocus || (session.planningMode === 'targeted' ? String(session.planningFocus || '').trim() : ''))
  const outcome = openPlanningRound(session, {
    id: rid,
    kind: openKind,
    ...(effectiveFocus ? { focus: effectiveFocus } : {}),
    ...(opts.at ? { at: String(opts.at) } : {}),
  }, evalContext)
  if (!outcome.ok) {
    return { ...common, ok: false, opened: false, nextAction: outcome.nextAction, error: outcome.errors.join('；') }
  }
  const outFile = writePlanningControlSession(pid, outcome.session)
  return {
    ...common,
    opened: true,
    file: outFile,
    round: outcome.session.round,
    nextAction: outcome.nextAction,
    session: outcome.session,
  }
}

export interface SubmitPlanningRoundResult extends RoundSubmitOutcome {
  project: string
  file: string
  selectedQuestion?: SelectedUserQuestion | null
  canConfirm?: boolean
  error?: string
}

/** 校验并接收回合事务；只有状态机真的处理了才落盘（结构错误不改文件）。 */
export function submitPlanningControlRound(
  project: string,
  submission: PlanningRoundSubmission,
  context: PlanningEvaluationContext = {},
): SubmitPlanningRoundResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, accepted: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '', session: null as any, nextAction: 'blocked' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return {
      ok: false, accepted: false, errors: [loaded.error || '还没有这个项目的规划会话'],
      project: pid, file: loaded.file, session: null as any, nextAction: 'blocked',
    }
  }
  const before = loaded.session
  // pack 回合的 digest 由方寸读盘算，不信调用方/模型自己报的 pack（模型不能伪造“包已刷新”）。
  let effective = submission
  if (submission && submission.kind === 'pack') {
    effective = { ...submission }
    const pack = currentPack(pid)
    if (pack) effective.pack = pack
    else delete effective.pack
  }
  const evalContext = evidenceContextFor(pid, before, evidenceKeysOfSubmission(effective), context)
  const outcome = submitPlanningRound(before, effective, evalContext)
  let finalSession = outcome.session
  let finalEvalContext = evalContext
  if (finalSession !== before) {
    finalSession = promoteQueuedReceipts(pid, finalSession, evalContext)
    finalSession = applyAutoRowGates(
      finalSession,
      evalContext,
      submission && submission.at ? String(submission.at) : undefined,
    )
    finalEvalContext = evidenceContextFor(pid, finalSession, evidenceKeysOfSubmission(effective), context)
  }
  const finalNextAction = finalSession === before
    ? outcome.nextAction
    : nextPlanningAction(finalSession, finalEvalContext)
  let file = loaded.file
  if (finalSession !== before) {
    try {
      file = writePlanningControlSession(pid, finalSession)
    } catch (e: any) {
      return {
        ...outcome,
        ok: false,
        accepted: false,
        errors: [...outcome.errors, '落盘失败：' + String((e && e.message) || e)],
        project: pid,
        file,
      }
    }
  }
  const evaluation = evaluatePlanningBrief(finalSession, finalEvalContext)
  return {
    ...outcome,
    session: finalSession,
    nextAction: finalNextAction,
    project: pid,
    file,
    selectedQuestion: selectUserQuestion(finalSession, finalEvalContext),
    canConfirm: evaluation.canConfirm,
  }
}

export interface PlanningControlActionResult {
  ok: boolean
  errors: string[]
  project: string
  file: string
  nextAction?: PlanningNextAction
  session?: PlanningSession
  error?: string
}

interface PlanningControlOutcomeLike {
  ok: boolean
  errors: string[]
  session: PlanningSession
  nextAction: PlanningNextAction
}

/** 用户动作 / 控制面动作共用的落盘出口：拒绝不动文件，只有状态机接受才原子写。 */
function persistPlanningControlOutcome(
  pid: string,
  loaded: PlanningSessionLoadResult,
  outcome: PlanningControlOutcomeLike,
): PlanningControlActionResult {
  if (!outcome.ok) {
    return {
      ok: false,
      errors: outcome.errors.length ? outcome.errors : ['操作被拒绝'],
      project: pid,
      file: loaded.file,
      nextAction: outcome.nextAction,
      session: outcome.session,
    }
  }
  try {
    const file = writePlanningControlSession(pid, outcome.session)
    return {
      ok: true,
      errors: [],
      project: pid,
      file,
      nextAction: outcome.nextAction,
      session: outcome.session,
    }
  } catch (e: any) {
    return {
      ok: false,
      errors: ['落盘失败：' + String((e && e.message) || e)],
      project: pid,
      file: loaded.file,
      nextAction: outcome.nextAction,
      session: loaded.session,
    }
  }
}

/** 控制面加一道门禁题（不是模型工具）；有开放门禁题后 nextAction 变为 gate_round。 */
export function requestPlanningGate(
  project: string,
  request: PlanningGateRequest,
  context: PlanningEvaluationContext = {},
): PlanningControlActionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const evalContext = evidenceContextFor(pid, loaded.session, [], context)
  const outcome = addGateDemand(loaded.session, request, evalContext)
  if (!outcome.ok) {
    return {
      ok: false,
      errors: outcome.errors,
      project: pid,
      file: loaded.file,
      nextAction: outcome.nextAction,
      session: outcome.session,
    }
  }
  try {
    const file = writePlanningControlSession(pid, outcome.session)
    return {
      ok: true,
      errors: [],
      project: pid,
      file,
      nextAction: outcome.nextAction,
      session: outcome.session,
    }
  } catch (e: any) {
    return {
      ok: false,
      errors: ['落盘失败：' + String((e && e.message) || e)],
      project: pid,
      file: loaded.file,
      nextAction: outcome.nextAction,
      session: outcome.session,
    }
  }
}

/** 执行回执到达方寸（不是模型工具）；有未处理回执后已确认会话的 nextAction 变为 delivery。 */
export function recordPlanningReceipt(
  project: string,
  receipt: PlanningReceiptInput,
  context: PlanningEvaluationContext = {},
): PlanningControlActionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const evalContext = evidenceContextFor(
    pid,
    loaded.session,
    Array.isArray(receipt.evidence) ? receipt.evidence.map(String) : [],
    context,
  )
  const outcome = attachPlanningReceipt(loaded.session, receipt, evalContext)
  if (!outcome.ok) {
    return {
      ok: false,
      errors: outcome.errors,
      project: pid,
      file: loaded.file,
      nextAction: outcome.nextAction,
      session: loaded.session,
    }
  }
  try {
    const file = writePlanningControlSession(pid, outcome.session)
    return {
      ok: true,
      errors: [],
      project: pid,
      file,
      nextAction: outcome.nextAction,
      session: outcome.session,
    }
  } catch (e: any) {
    return {
      ok: false,
      errors: ['落盘失败：' + String((e && e.message) || e)],
      project: pid,
      file: loaded.file,
      nextAction: outcome.nextAction,
      session: loaded.session,
    }
  }
}

export interface PlanningReceiptIngestResult {
  ok: boolean
  added: number
  skipped?: boolean
  receiptId?: string
  errors: string[]
  project: string
  file: string
  nextAction?: PlanningNextAction
  session?: PlanningSession | null
}

const RECEIPT_TASK_STATUSES = new Set(['待验收', '完成'])

function markerValue(body: string, label: string): string {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp('\\[' + escaped + ':([^\\]]+)\\]').exec(String(body || ''))
  return match ? String(match[1] || '').trim() : ''
}

function taskStatusOf(task: any): string {
  return String((task && task.fm && task.fm.status) || (task && task.status) || '').trim()
}

/**
 * 导出的施工任务卡走到“待验收 / 完成” → 自动生成执行回执。
 * 由 tasks 的状态钩子调用（主进程启动时 installPlanningReceiptHook 挂上）；
 * 若上一张回执还没走 delivery，就先排队（receiptQueue），不丢、不覆盖。
 */
export function ingestPlanningReceiptFromTask(
  task: any,
  statusOverride?: string,
  opts: { at?: string } = {},
): PlanningReceiptIngestResult {
  const body = String((task && task.body) || '')
  const project = markerValue(body, '规划会话')
  const rowId = markerValue(body, '规划行')
  const taskId = String((task && task.id) || '').trim()
  if (!project) return { ok: false, added: 0, errors: ['这张任务卡没有 [规划会话:…] 标记'], project: '', file: '' }
  if (!rowId) return { ok: false, added: 0, errors: ['这张任务卡没有 [规划行:…] 标记'], project, file: '' }
  if (!taskId) return { ok: false, added: 0, errors: ['任务卡没有 id，不能生成回执'], project, file: '' }
  const status = String(statusOverride === undefined ? taskStatusOf(task) : statusOverride).trim()
  if (!RECEIPT_TASK_STATUSES.has(status)) {
    return { ok: false, added: 0, skipped: true, errors: ['任务状态不是待验收 / 完成：' + status], project, file: '' }
  }
  const loaded = readPlanningControlSession(project)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, added: 0, errors: [loaded.error || '还没有这个项目的规划会话'], project, file: loaded.file }
  }
  const session = loaded.session
  if (session.state !== 'committed' || !session.commit) {
    return { ok: false, added: 0, skipped: true, errors: ['规划会话还没确认，不收执行回执'], project, file: loaded.file, session }
  }
  const receiptId = 'task:' + taskId
  const handled = Array.isArray(session.handledReceiptIds) ? session.handledReceiptIds.map(String) : []
  const evalContext = evidenceContextFor(project, session, ['card:' + taskId])
  if (handled.includes(receiptId) || String(session.lastReceipt?.id || '') === receiptId
    || String(session.lastDelivery?.receiptId || '') === receiptId) {
    return {
      ok: true, added: 0, skipped: true, receiptId, errors: [], project, file: loaded.file,
      nextAction: nextPlanningAction(session, evalContext), session,
    }
  }
  const at = String(opts.at || new Date().toISOString())
  const title = String((task && task.fm && task.fm.title) || (task && task.title) || taskId).replace(/\s+/g, ' ').trim()
  const summary = ('任务卡 ' + taskId + ' 已' + status + '：' + title).slice(0, 200)
  const receiptInput: PlanningReceiptInput = {
    id: receiptId,
    at,
    source: 'task-card',
    summary,
    evidence: ['card:' + taskId],
  }
  const queueReceipt: PlanningReceipt = {
    id: receiptId, at, source: 'task-card', summary, evidence: ['card:' + taskId], receivedAt: at,
  }
  let next: PlanningSession = { ...session, handledReceiptIds: [...handled, receiptId] }
  const pending = !!(next.lastReceipt && !String(next.lastReceipt.processedAt || '').trim())
  const queue = Array.isArray(next.receiptQueue) ? next.receiptQueue.slice() : []
  if (pending) {
    queue.push(queueReceipt)
    next = { ...next, receiptQueue: queue }
  } else {
    const outcome = attachPlanningReceipt(next, receiptInput, evalContext)
    if (outcome.ok) {
      next = outcome.session
    } else {
      queue.push(queueReceipt)
      next = { ...next, receiptQueue: queue }
    }
  }
  try {
    const file = writePlanningControlSession(project, next)
    const nextEval = evidenceContextFor(project, next)
    return {
      ok: true, added: 1, receiptId, errors: [], project, file, session: next,
      nextAction: nextPlanningAction(next, nextEval),
    }
  } catch (e: any) {
    return {
      ok: false, added: 0, receiptId, errors: ['落盘失败：' + String((e && e.message) || e)],
      project, file: loaded.file, nextAction: nextPlanningAction(session, evalContext), session,
    }
  }
}

/**
 * 主进程启动时挂到任务状态变化上：只有带规划会话标记的导出卡走到
 * 待验收 / 完成时才生成回执；失败不影响任务写盘（监听器在 tasks 层有 try/catch）。
 */
export function installPlanningReceiptHook(): () => void {
  return addTaskStatusHook((task: any, nextStatus: string, previousStatus: string) => {
    if (String(nextStatus) === String(previousStatus)) return
    if (!RECEIPT_TASK_STATUSES.has(String(nextStatus || '').trim())) return
    ingestPlanningReceiptFromTask(task, String(nextStatus))
  })
}

function promoteQueuedReceipts(
  project: string,
  session: PlanningSession,
  context: PlanningEvaluationContext,
): PlanningSession {
  let current = session
  const queue = Array.isArray(current.receiptQueue) ? current.receiptQueue.slice() : []
  while (queue.length && !(current.lastReceipt && !String(current.lastReceipt.processedAt || '').trim())) {
    const nextReceipt = queue[0]
    const attach = attachPlanningReceipt(
      { ...current, receiptQueue: queue.slice(1) },
      {
        id: nextReceipt.id,
        at: nextReceipt.at,
        source: nextReceipt.source,
        summary: nextReceipt.summary,
        evidence: nextReceipt.evidence,
      },
      evidenceContextFor(project, current, nextReceipt.evidence || [], context),
    )
    if (!attach.ok) break
    current = attach.session
    queue.shift()
  }
  if (queue.length) return { ...current, receiptQueue: queue }
  if (current.receiptQueue) {
    const dropped = { ...current }
    delete dropped.receiptQueue
    return dropped
  }
  return current
}

export interface PlanningUserActionOptions {
  at?: string
}

/**
 * 用户动作：回答一个待答的“想要”（`ask_user` 停止点）。
 * 用户动作走用户优先，不吃模型“必须带新证据”的规则；由方寸 UI / DSH 插件在用户明确回答时调用。
 */
export function answerPlanningWant(
  project: string,
  rowId: string,
  answer: string,
  opts: PlanningUserActionOptions = {},
): PlanningControlActionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const evalContext = evidenceContextFor(pid, loaded.session, [])
  const outcome = answerOpenWant(
    loaded.session,
    String(rowId || ''),
    String(answer === undefined || answer === null ? '' : answer),
    opts.at,
  )
  const finalSession = outcome.ok
    ? applyAutoRowGates(outcome.session, evalContext, opts.at ? String(opts.at) : undefined)
    : outcome.session
  return persistPlanningControlOutcome(pid, loaded, {
    ...outcome,
    session: finalSession,
    nextAction: nextPlanningAction(finalSession, evalContext),
  })
}

/** 用户动作：直接改账本一行（用户优先；不要求模型改口的新证据规则）。 */
export function editPlanningBriefRow(
  project: string,
  op: BriefOp,
  opts: PlanningUserActionOptions = {},
): PlanningControlActionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const extraKeys = op && Array.isArray(op.evidence) ? op.evidence.map(String) : []
  const evalContext = evidenceContextFor(pid, loaded.session, extraKeys)
  const outcome = applyUserBriefEdit(loaded.session, (op || {}) as BriefOp, opts.at)
  return persistPlanningControlOutcome(pid, loaded, {
    ...outcome,
    nextAction: nextPlanningAction(outcome.session, evalContext),
  })
}

export interface PlanningConfirmOptions extends PlanningUserActionOptions {
  context?: PlanningEvaluationContext
}

/** 用户动作：点“确认”。这是唯一能写 commit 的入口；模型不能调。 */
export function confirmPlanningControlSession(
  project: string,
  opts: PlanningConfirmOptions = {},
): PlanningControlActionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const evalContext = evidenceContextFor(pid, loaded.session, [], opts.context)
  const outcome = confirmPlanningSession(loaded.session, evalContext, opts.at)
  return persistPlanningControlOutcome(pid, loaded, outcome)
}

/** 用户动作：把 blocked 会话恢复为 active。 */
export function resumePlanningControlSession(
  project: string,
  opts: PlanningUserActionOptions = {},
): PlanningControlActionResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const evalContext = evidenceContextFor(pid, loaded.session, [])
  const outcome = resumePlanningSession(loaded.session, opts.at)
  const finalSession = outcome.ok
    ? applyAutoRowGates(outcome.session, evalContext, opts.at ? String(opts.at) : undefined)
    : outcome.session
  return persistPlanningControlOutcome(pid, loaded, {
    ...outcome,
    session: finalSession,
    nextAction: nextPlanningAction(finalSession, evalContext),
  })
}

export interface PlanningExportOptions {
  at?: string
  context?: PlanningEvaluationContext
}

export interface PlanningExportResult {
  ok: boolean
  errors: string[]
  project: string
  file: string
  nextAction?: PlanningNextAction
  session?: PlanningSession
  taskIds?: string[]
  rowIds?: string[]
  titles?: string[]
  existed?: boolean
}

/**
 * 导出器（2026-12-19 · 第一版）：把已确认 PlanningSession 的 slice 行转成施工任务卡。
 *
 * 边界：只有 state=committed 且有 commit 才导出；有待处理回执（该走 delivery）不导出；
 * 没有任何 slice 行不导出空结果；重复调用返回 lastExport（幂等，不重复建卡）。
 * 建卡走 tasks.createTask，不另开建卡口；不写回旧规划文档、不改 decision / memory。
 */
export function exportPlanningControlSession(
  project: string,
  opts: PlanningExportOptions = {},
): PlanningExportResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, errors: ['project 必填（方寸项目 id）'], project: '', file: '' }
  const loaded = readPlanningControlSession(pid)
  if (!loaded.ok || !loaded.exists || !loaded.session) {
    return { ok: false, errors: [loaded.error || '还没有这个项目的规划会话'], project: pid, file: loaded.file }
  }
  const session = loaded.session
  const evalContext = evidenceContextFor(pid, session, [], opts.context)
  const action = nextPlanningAction(session, evalContext)
  if (session.state !== 'committed' || !session.commit) {
    return {
      ok: false,
      errors: ['还没确认（commit）不能导出；先由用户点确认'],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
    }
  }
  if (session.lastReceipt && !String(session.lastReceipt.processedAt || '').trim()) {
    return {
      ok: false,
      errors: ['已有执行回执待处理（delivery 回合），先把 delivery 处理完'],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
    }
  }
  if (action !== 'export') {
    return {
      ok: false,
      errors: ['当前下一步是 ' + action + '，不是 export，不能导出'],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
    }
  }
  const existing = session.lastExport
  if (existing && Array.isArray(existing.taskIds) && existing.taskIds.length) {
    return {
      ok: true,
      errors: [],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
      taskIds: [...existing.taskIds],
      rowIds: Array.isArray(existing.rowIds) ? [...existing.rowIds] : [],
      existed: true,
    }
  }
  const slices = session.brief.rows.filter((row) => String(row.kind || '') === 'slice')
  if (!slices.length) {
    return {
      ok: false,
      errors: ['规划账本没有 slice 行，不能导出为空；先在账本里落至少一条切片'],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
    }
  }
  const at = String(opts.at || new Date().toISOString())
  const created: Array<{ rowId: string; taskId: string; title: string }> = []
  try {
    for (const slice of slices) {
      const rawTitle = String(slice.text || slice.question || slice.id || '').trim().replace(/\s+/g, ' ')
      const title = ('施工：' + rawTitle).slice(0, 60)
      const lines: string[] = [
        '# ' + title,
        '',
        '> 来源：规划会话 `task-data/规划会话/' + safePart(pid) + '.json`（已确认 ' + session.commit.at
          + '，briefRevision ' + session.commit.revision + '）',
        '> [规划会话:' + pid + ']',
        '> [规划行:' + slice.id + ']',
        '',
        '## 这一刀只做什么',
        '',
        '- ' + (slice.text || ''),
      ]
      if (slice.question) lines.push('- 问题：' + slice.question)
      if (slice.answer) lines.push('- 用户回答：' + slice.answer)
      if (Array.isArray(slice.evidence) && slice.evidence.length) {
        lines.push('', '### 证据口', '', ...slice.evidence.map((key) => '- ' + key))
      }
      if (Array.isArray(slice.dependsOn) && slice.dependsOn.length) {
        lines.push('', '### 依赖行', '', ...slice.dependsOn.map((id) => '- ' + id))
      }
      lines.push(
        '',
        '## 开工先做',
        '',
        '- 先读上面的证据口；只做这一片，不做别的',
        '- 做完把命令输出 / 文件路径 / 截图写回本卡；推进到待验收就停手',
        '',
        '## 判据',
        '',
        '- 待补：来自规划账本行的证据口；导出不编判据',
        '',
        '## 不做什么',
        '',
        '- 不在本卡里改别的切片；不自动批准决定 / 记忆',
      )
      const task = createTask({
        title,
        project: pid,
        status: '待办',
        priority: '高',
        tags: ['施工', '规划会话'],
        body: lines.join('\n'),
      })
      created.push({ rowId: String(slice.id), taskId: String(task.id), title })
    }
  } catch (e: any) {
    return {
      ok: false,
      errors: ['建施工卡失败：' + String((e && e.message) || e)],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
      ...(created.length ? { taskIds: created.map((item) => item.taskId), rowIds: created.map((item) => item.rowId) } : {}),
    }
  }
  const lastExport = {
    at,
    briefRevision: session.brief.revision,
    taskIds: created.map((item) => item.taskId),
    rowIds: created.map((item) => item.rowId),
  }
  const nextSession: PlanningSession = { ...session, lastExport, updatedAt: at }
  try {
    const file = writePlanningControlSession(pid, nextSession)
    return {
      ok: true,
      errors: [],
      project: pid,
      file,
      nextAction: action,
      session: nextSession,
      taskIds: lastExport.taskIds,
      rowIds: lastExport.rowIds,
      titles: created.map((item) => item.title),
      existed: false,
    }
  } catch (e: any) {
    return {
      ok: false,
      errors: ['施工卡已建但导出台账落盘失败：' + String((e && e.message) || e)],
      project: pid,
      file: loaded.file,
      nextAction: action,
      session,
      taskIds: lastExport.taskIds,
      rowIds: lastExport.rowIds,
      titles: created.map((item) => item.title),
    }
  }
}

/** 给调试/测试读：当前已持久化的回合整体（null 表示没有会话）。 */
export function readStoredPlanningSession(project: string): PlanningSession | null {
  const loaded = readPlanningControlSession(project)
  return loaded.ok && loaded.exists ? loaded.session || null : null
}

/** 供测试/诊断使用：当前会话的账本行副本。 */
export function readStoredBriefRows(project: string): BriefRow[] {
  return readStoredPlanningSession(project)?.brief.rows || []
}

/** 给调试/测试用：当前会话的 nextAction（不创建）。 */
export function readStoredNextAction(project: string, context: PlanningEvaluationContext = {}): PlanningNextAction | null {
  const loaded = readPlanningControlSession(project)
  if (!loaded.ok || !loaded.exists || !loaded.session) return null
  const evalContext = evidenceContextFor(project, loaded.session, [], context)
  return nextPlanningAction(loaded.session, evalContext)
}
