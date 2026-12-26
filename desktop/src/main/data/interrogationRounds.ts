/**
 * 拷问系统 · 持久层 + 证据核验（2026-12-21 · 第一刀）
 *
 * 真实权威在 `shared/interrogationControl.ts`（纯状态机）；这一层只做 I/O：
 *   · 读写 `task-data/拷问/<project>.json`（旁路审计数据，不进卡正文、不进 git）；
 *   · 复用 `planningEvidence.verifyPlanningEvidenceKey` 核证据口；
 *   · 复用 `checks/runner.runCriterionSync` 真跑卡上判据；
 *   · 生成/接受/拒绝/阻塞回合，按基准（卡正文哈希 + repo HEAD + 证据清单哈希）判 stale。
 *
 * 三条口径：
 *   ① 没有 accepted 回合，进“待验收”就过不去；写不进记录 = 拒绝，不放行；
 *   ② 问题由方寸按证据缺口算出，答案由执行方提交并过证据核验；unknown/fail 都不是 pass；
 *   ③ 旧回合不覆盖：新基准建新回合，旧回合标 stale；历史整份保留。
 */
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'crypto'
import { atomicWrite, getDataDir, getTaskDir, parseRegistry } from './index'
import * as tasks from './tasks'
import { verifyPlanningEvidenceKey, verifyPlanningEvidenceKeyAsync } from './planningEvidence'
import { runCriterion, runCriterionSync } from '../checks/runner'
import { loadObservedForProject } from '../services/behaviorAuditStore'
import { extractObservedClaims } from '../../shared/interrogationControl'
import {
  applyAnswerSubmission,
  closureGateDecision,
  extractEvidencePlan,
  generateClosureQuestions,
  sameBase,
  staleRound,
} from '../../shared/interrogationControl'
import type {
  AnswerEvaluation,
  InterrogationAnswer,
  InterrogationBase,
  InterrogationEvidenceCheck,
  InterrogationGateResult,
  InterrogationQuestion,
  InterrogationRound,
  InterrogationVerificationPlan,
} from '../../shared/interrogationControl'

const ROUND_DIR = '拷问'

function safePart(raw: string): string {
  return String(raw || '').trim().replace(/[\\/:*?"<>|]/g, '_')
}

export function interrogationStorePath(project: string): string {
  return path.join(getTaskDir(), ROUND_DIR, `${safePart(project)}.json`)
}

export interface InterrogationStore {
  schema: 1
  project: string
  rounds: InterrogationRound[]
  updatedAt: string
}

export interface InterrogationStoreLoad {
  ok: boolean
  exists: boolean
  file: string
  store?: InterrogationStore
  error?: string
}

function sha256(text: string): string {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

function projectOfTask(task: any): string {
  const raw = task?.fm?.project ?? task?.fm?.['项目']
  return (Array.isArray(raw) ? String(raw[0] || '') : String(raw || '')).trim()
}

function repoRootOfProject(project: string): string {
  try {
    const row = parseRegistry().find((p: any) => String(p?.id || '') === String(project || ''))
    const raw = String((row as any)?.repo || '').trim()
    if (!raw) return ''
    return path.resolve(getDataDir(), raw)
  } catch { return '' }
}

/**
 * 读仓库 HEAD commit（2026-12-23 卡顿修复）：直接读 .git/HEAD + refs / packed-refs，
 * 不 spawn 同步 git。此前每次拷问闸（MCP 写卡都会走）都在主线程 execFileSync('git')，
 * Windows 上单次几十到几百毫秒，连续写卡就感觉方寸一卡一卡的。
 * 解析不出（worktree 异常 / 空仓）就返回空串，与原逻辑“git 失败返回空串”同口径。
 */
function repoHeadOf(project: string): string {
  const repo = repoRootOfProject(project)
  if (!repo) return ''
  const hex = /^[0-9a-f]{40}$/i
  try {
    const dotGit = path.join(repo, '.git')
    let gitDir = dotGit
    if (fs.statSync(dotGit).isFile()) {
      const line = fs.readFileSync(dotGit, 'utf8')
      const m = /^gitdir:\s*(.+)$/m.exec(line)
      if (!m) return ''
      gitDir = path.resolve(repo, m[1].trim())
    }
    const head = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim()
    if (hex.test(head)) return head.toLowerCase()
    const rm = /^ref:\s*(.+)$/.exec(head)
    if (!rm) return ''
    const ref = rm[1].trim()
    try {
      const v = fs.readFileSync(path.join(gitDir, ...ref.split('/')), 'utf8').trim()
      if (hex.test(v)) return v.toLowerCase()
    } catch { /* 可能在 packed-refs 里 */ }
    try {
      const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8')
      for (const raw of packed.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line || line.startsWith('#') || line.startsWith('^')) continue
        const parts = line.split(/\s+/)
        if (parts.length >= 2 && parts[1] === ref && hex.test(parts[0])) return parts[0].toLowerCase()
      }
    } catch { /* 没有 packed-refs */ }
  } catch { /* 读不到按空串（与原 git 失败同口径） */ }
  return ''
}

function fieldText(task: any): string {
  const raw = task?.fm?.['结果记录'] ?? task?.fm?.result_log ?? ''
  return Array.isArray(raw) ? raw.map(String).join('\n') : String(raw || '')
}

function baseOf(body: string, project: string, plan: InterrogationVerificationPlan): InterrogationBase {
  return {
    // 换行归一（LF/CRLF）：Python 写盘在 Windows 会转 CRLF，而 CLI 的最终正文是 LF；
    // 不归一会让同一张卡在 CLI 与 MCP 看到不同的 base，刚 accepted 的回合立刻变 stale。
    cardHash: sha256(String(body ?? '').replace(/\r\n?/g, '\n')),
    repoHead: repoHeadOf(project),
    evidenceHash: sha256(JSON.stringify({ keys: plan.evidenceKeys, criteria: plan.criteria })),
  }
}

export function readInterrogationStore(project: string): InterrogationStoreLoad {
  const pid = String(project || '').trim()
  const file = interrogationStorePath(pid)
  if (!pid) return { ok: false, exists: false, file, error: 'project 必填' }
  if (!fs.existsSync(file)) return { ok: true, exists: false, file }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!parsed || parsed.project !== pid || !Array.isArray(parsed.rounds)) {
      return { ok: false, exists: true, file, error: '拷问记录文件形状不对（不是有效 InterrogationStore）' }
    }
    return { ok: true, exists: true, file, store: parsed as InterrogationStore }
  } catch (e: any) {
    return { ok: false, exists: true, file, error: '拷问记录读不出：' + String((e && e.message) || e) }
  }
}

function writeInterrogationStore(project: string, store: InterrogationStore): { ok: boolean; file: string; error?: string } {
  const file = interrogationStorePath(project)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, JSON.stringify(store, null, 2) + '\n')
    return { ok: true, file }
  } catch (e: any) {
    return { ok: false, file, error: '拷问记录写不进：' + String((e && e.message) || e) }
  }
}

function latestRoundOf(rounds: InterrogationRound[], target: string, phase: 'closure'): InterrogationRound | null {
  for (let i = rounds.length - 1; i >= 0; i--) {
    const r = rounds[i]
    if (r && r.target === target && r.phase === phase) return r
  }
  return null
}

function roundIdOf(project: string, target: string, base: InterrogationBase): string {
  return 'iq-' + sha256([project, target, 'closure', base.cardHash, base.repoHead, base.evidenceHash].join('|')).slice(0, 16)
}

export interface InterrogationVerifyOptions {
  /**
   * 2026-12-23：true = 不在 Electron 主线程同步跑 cmd 判据（真 MCP 服务端走这个）。
   * cmd 标 unknown 并交给 interrogation_answer_submit 的异步路径去真跑 —— 主进程不冻结、窗口不 Responding=False、管道不掉。
   */
  swift?: boolean
}

/** 结果记录引了 commit 证据口 → 改动锚在提交里，不拿观察流缺失当假证据（2026-12-26）。 */
function isCommitAnchored(plan: InterrogationVerificationPlan): boolean {
  return (plan.evidenceKeys || []).some((k) => /^commit\s*[:：]/i.test(String(k || '').trim()))
}

/** 把证据口/判据逐条核过去；核不到就是 fail/unknown，绝不伪造 pass。 */
export function verifyInterrogationPlan(
  project: string,
  plan: InterrogationVerificationPlan,
  opts: InterrogationVerifyOptions = {},
): InterrogationEvidenceCheck[] {
  const checks: InterrogationEvidenceCheck[] = []
  for (const key of plan.evidenceKeys || []) {
    if (String(key).startsWith('cmd:')) continue // cmd 走 criteria 列表，由真跑器执行
    // swift（真 MCP 路径）：commit 证据要 spawn git，不在主线程同步等；标 unknown，
    // 由 interrogation_answer_submit 的异步路径（verifyPlanningEvidenceKeyAsync）真核。
    if (opts.swift && /^(?:record\s*[:：])?commit\s*[:：]/i.test(String(key).trim())) {
      checks.push({
        key: String(key),
        state: 'unknown',
        reason: 'commit 证据不在主线程同步跑 git（会冻结窗口/断管道）；请用 interrogation_answer_submit 提交它（异步真核）',
      })
      continue
    }
    let r: { ok: boolean; reason?: string }
    try { r = verifyPlanningEvidenceKey(project, key) } catch (e: any) { r = { ok: false, reason: String((e && e.message) || e) } }
    checks.push({ key: String(key), state: r.ok ? 'pass' : 'fail', reason: r.reason || (r.ok ? '证据口核到' : '证据口核不到') })
  }
  const root = repoRootOfProject(project) || getDataDir()
  for (const raw of plan.criteria || []) {
    const isCmd = /^cmd\s*[:：]/i.test(String(raw || ''))
    if (opts.swift && isCmd) {
      checks.push({
        key: 'criteria:' + String(raw),
        state: 'unknown',
        reason: '命令判据不在主线程同步执行（会冻结窗口/断管道）；请用 interrogation_answer_submit 提交 cmd: 证据（异步真跑）',
      })
      continue
    }
    let r: any
    try { r = runCriterionSync(raw, { root }) } catch (e: any) {
      r = { state: 'fail', detail: String((e && e.message) || e) }
    }
    const state: InterrogationEvidenceCheck['state'] = r && r.state === 'pass' ? 'pass' : (r && r.state === 'unknown' ? 'unknown' : 'fail')
    checks.push({
      key: 'criteria:' + String(raw),
      state,
      reason: String((r && r.detail) || state),
    })
  }
  return checks
}

function newRound(input: {
  project: string; target: string; base: InterrogationBase; questions: InterrogationQuestion[];
  checks: InterrogationEvidenceCheck[]; at: string; accepted: boolean;
}): InterrogationRound {
  const round: InterrogationRound = {
    schema: 1,
    id: roundIdOf(input.project, input.target, input.base),
    project: input.project,
    target: input.target,
    phase: 'closure',
    base: input.base,
    status: input.accepted ? 'accepted' : 'open',
    questions: input.questions,
    answers: [],
    verifications: input.checks,
    verdict: input.accepted ? 'accepted' : '',
    reason: '',
    noProgressStreak: 0,
    createdAt: input.at,
    updatedAt: input.at,
    provenance: { by: 'fangcun', generator: 'deterministic', secondaryOpinion: false },
  }
  return round
}

function saveRound(input: {
  project: string; round: InterrogationRound; at: string; initialLoad?: InterrogationStoreLoad;
}): { ok: boolean; file: string; store?: InterrogationStore; error?: string } {
  const loaded = input.initialLoad || readInterrogationStore(input.project)
  if (!loaded.ok) return { ok: false, file: loaded.file, error: loaded.error || '拷问记录读不出' }
  const store: InterrogationStore = loaded.store
    ? { ...loaded.store, rounds: loaded.store.rounds.slice() }
    : { schema: 1, project: input.project, rounds: [], updatedAt: input.at }
  // 同一 target/phase 的旧基准回合：新的基准出现后旧回合作废（stale），历史保留。
  const rounds = store.rounds.map((r) => {
    if (!r || r.id === input.round.id) return r
    if (r.target === input.round.target && r.phase === input.round.phase && r.status !== 'stale') {
      return staleRound(r, input.at, '基准变化，旧回合作废')
    }
    return r
  })
  const idx = rounds.findIndex((r) => r && r.id === input.round.id)
  if (idx >= 0) rounds[idx] = input.round
  else rounds.push(input.round)
  store.rounds = rounds
  store.updatedAt = input.at
  const w = writeInterrogationStore(input.project, store)
  return { ...w, store }
}

export interface ClosureInterrogationResult extends InterrogationGateResult {
  file?: string
  cardId?: string
  project?: string
  accepted?: boolean
}

/**
 * 进“待验收”前的拷问闸：会确保当前 base 的回合存在（必要时开新回合/自动接受），并返回闸门判定。
 * 任何读/写失败都 fail-closed（不会因为记录坏了就放行）。
 */
export function closureInterrogationGate(
  cardId: string,
  nextBody?: string,
  field?: string,
  verifyOpts: InterrogationVerifyOptions = {},
): ClosureInterrogationResult {
  const id = String(cardId || '').trim()
  const card = id ? tasks.readTask(id) : null
  if (!card) {
    return { required: true, ok: false, code: 'interrogation-no-card', error: `拷问闸：找不到卡 ${id || '(空)'}` }
  }
  const project = projectOfTask(card)
  if (!project) {
    return { required: true, ok: false, code: 'interrogation-no-project', error: '拷问闸：这张卡没有项目，无法落拷问记录；先补项目。' }
  }
  const body = nextBody !== undefined ? String(nextBody) : String((card as any).body || '')
  const fld = field !== undefined ? String(field) : fieldText(card)
  const plan = extractEvidencePlan(body, fld)
  const base = baseOf(body, project, plan)
  const loaded = readInterrogationStore(project)
  if (!loaded.ok) {
    return { required: true, ok: false, code: 'interrogation-store-error', error: loaded.error || '拷问记录读不出' }
  }
  const target = `card:${id}`
  const existing = latestRoundOf(loaded.store?.rounds || [], target, 'closure')
  const at = new Date().toISOString()

  if (existing && sameBase(existing.base, base) && existing.status !== 'stale') {
    if (existing.status === 'accepted' && existing.verdict === 'accepted') {
      const d = closureGateDecision(existing, base)
      return { ...d, required: true, file: loaded.file, cardId: id, project, accepted: d.ok }
    }
    if (existing.status === 'blocked') {
      const d = closureGateDecision(existing, base)
      return { ...d, required: true, file: loaded.file, cardId: id, project, accepted: false }
    }
    // 回合打开/被拒之后，观察流或证据可能才到：同基准下重算一次（例如原本缺的 tool/call
    // 观察记录到了）。证据够就不需要执行方再改一遍卡；不够就更新问题清单，继续拦。
    const rechecks = verifyInterrogationPlan(project, plan, verifyOpts)
    const reObservedRefs = loadObservedForProject(project)
    const reObserved = { available: reObservedRefs !== null, refs: reObservedRefs || [] }
    const reClaims = extractObservedClaims(body, fld)
    if (reObservedRefs === null && reClaims.length > 0) {
      rechecks.push({
        key: 'observed:unavailable',
        state: 'unknown',
        reason: '观察流没有本项目记录（未做 claim_vs_observed 对账；unknown 不等于已核）',
      })
    } else if (reObservedRefs !== null && reClaims.length > 0 && isCommitAnchored(plan)) {
      rechecks.push({
        key: 'observed:commit-anchored',
        state: 'unknown',
        reason: '结果记录引了 commit 证据口：旧会话观察流可能没覆盖，改由提交证据核（不拿观察缺失当假证据）',
      })
    }
    const requestioned = generateClosureQuestions({ cardId: id, body, field: fld, checks: rechecks, plan, observed: reObserved })
    const reBlocking = requestioned.filter((q) => q.blocking)
    const refreshed: InterrogationRound = reBlocking.length === 0
      ? { ...existing, questions: requestioned, verifications: rechecks, status: 'accepted', verdict: 'accepted', reason: '', updatedAt: at, noProgressStreak: 0 }
      : { ...existing, questions: requestioned, verifications: rechecks, updatedAt: at }
    const refreshedSaved = saveRound({ project, round: refreshed, at, initialLoad: loaded })
    if (!refreshedSaved.ok) {
      return { required: true, ok: false, code: 'interrogation-store-error', error: refreshedSaved.error || '拷问记录写不进' }
    }
    if (reBlocking.length === 0) {
      return { required: true, ok: true, code: '', error: '', round: refreshed, questions: [], file: loaded.file, cardId: id, project, accepted: true }
    }
    const d = closureGateDecision(refreshed, base)
    return { ...d, required: true, file: loaded.file, cardId: id, project, accepted: false }
  }

  const checks = verifyInterrogationPlan(project, plan, verifyOpts)
  // 行为观察流（2026-12-21 · 第二刀）：有本项目观察记录才做 claim_vs_observed 对账；
  // 没有观察流时记录 observed:unavailable（unknown，不冒充通过），仍由确定性证据闸把关。
  const observedRefs = loadObservedForProject(project)
  const observed = { available: observedRefs !== null, refs: observedRefs || [] }
  const claims = extractObservedClaims(body, fld)
  if (observedRefs === null && claims.length > 0) {
    checks.push({
      key: 'observed:unavailable',
      state: 'unknown',
      reason: '观察流没有本项目记录（未做 claim_vs_observed 对账；unknown 不等于已核）',
    })
  } else if (observedRefs !== null && claims.length > 0 && isCommitAnchored(plan)) {
    checks.push({
      key: 'observed:commit-anchored',
      state: 'unknown',
      reason: '结果记录引了 commit 证据口：旧会话观察流可能没覆盖，改由提交证据核（不拿观察缺失当假证据）',
    })
  }
  const questions = generateClosureQuestions({ cardId: id, body, field: fld, checks, plan, observed })
  const blocking = questions.filter((q) => q.blocking)
  const accepted = blocking.length === 0
  const round = newRound({ project, target, base, questions, checks, at, accepted })
  const saved = saveRound({ project, round, at, initialLoad: loaded })
  if (!saved.ok) {
    return { required: true, ok: false, code: 'interrogation-store-error', error: saved.error || '拷问记录写不进' }
  }
  if (accepted) {
    return { required: true, ok: true, code: '', error: '', round, questions: [], file: loaded.file, cardId: id, project, accepted: true }
  }
  const d = closureGateDecision(round, base)
  return { ...d, required: true, file: loaded.file, cardId: id, project, accepted: false }
}

export interface InterrogationStateResult {
  ok: boolean
  exists: boolean
  cardId: string
  project?: string
  file?: string
  accepted?: boolean
  stale?: boolean
  status?: string
  verdict?: string
  questions?: InterrogationQuestion[]
  blocking?: number
  round?: InterrogationRound | null
  error?: string
  fileMissing?: boolean
}

/** 只读状态（供插件工具 / 模型确认当前回合，不触发新回合）。 */
export function interrogationStateForCard(cardId: string): InterrogationStateResult {
  const id = String(cardId || '').trim()
  const card = id ? tasks.readTask(id) : null
  if (!card) return { ok: false, exists: false, cardId: id, error: `找不到卡 ${id || '(空)'}` }
  const project = projectOfTask(card)
  if (!project) return { ok: false, exists: false, cardId: id, error: '这张卡没有项目' }
  const body = String((card as any).body || '')
  const fld = fieldText(card)
  const plan = extractEvidencePlan(body, fld)
  const base = baseOf(body, project, plan)
  const loaded = readInterrogationStore(project)
  if (!loaded.ok) return { ok: false, exists: false, cardId: id, project, file: loaded.file, error: loaded.error || '拷问记录读不出' }
  const target = `card:${id}`
  const round = latestRoundOf(loaded.store?.rounds || [], target, 'closure')
  if (!round) {
    return {
      ok: true, exists: false, cardId: id, project, file: loaded.file, fileMissing: !loaded.exists,
      accepted: false, stale: false, questions: [], blocking: 0,
      status: 'none', verdict: '',
    }
  }
  const stale = !sameBase(round.base, base)
  const accepted = round.status === 'accepted' && round.verdict === 'accepted' && !stale
  const blocking = (round.questions || []).filter((q) => q.blocking).length
  return {
    ok: true, exists: true, cardId: id, project, file: loaded.file,
    accepted, stale, status: stale ? 'stale' : round.status, verdict: round.verdict,
    questions: round.questions || [], blocking, round,
  }
}

function answerEvidenceOk(project: string, keys: string[]): { checks: InterrogationEvidenceCheck[]; ok: boolean; reason: string } {
  const checks: InterrogationEvidenceCheck[] = []
  const root = repoRootOfProject(project) || getDataDir()
  for (const raw of keys || []) {
    const key = String(raw || '').trim()
    if (!key) continue
    if (/^criteria\s*[:：]/i.test(key)) {
      const r = runCriterionSync(key.replace(/^criteria\s*[:：]\s*/i, ''), { root })
      checks.push({ key, state: r.state === 'pass' ? 'pass' : (r.state === 'unknown' ? 'unknown' : 'fail'), reason: r.detail })
      continue
    }
    if (/^(cmd|str|num)\s*[:：]/i.test(key)) {
      const r = runCriterionSync(key, { root })
      checks.push({ key, state: r.state === 'pass' ? 'pass' : (r.state === 'unknown' ? 'unknown' : 'fail'), reason: r.detail })
      continue
    }
    const normalized = /^(file|card|decision|quote|user|commit|run)\s*[:：]/i.test(key) ? key : `file:${key}`
    let r: { ok: boolean; reason?: string }
    try { r = verifyPlanningEvidenceKey(project, normalized) } catch (e: any) { r = { ok: false, reason: String((e && e.message) || e) } }
    checks.push({ key, state: r.ok ? 'pass' : 'fail', reason: r.reason || (r.ok ? '证据口核到' : '证据口核不到') })
  }
  const bad = checks.find((c) => c.state !== 'pass')
  return { checks, ok: checks.length > 0 && !bad, reason: bad ? `${bad.key}：${bad.reason}` : (checks.length ? '' : '回答没有核得到的证据口') }
}

export interface InterrogationSubmitResult {
  ok: boolean
  accepted: boolean
  code: string
  error: string
  round?: InterrogationRound | null
  remaining?: InterrogationQuestion[]
  checks?: InterrogationEvidenceCheck[]
  file?: string
}

/** 提交回答与证据。先确保当前基准有回合；再核每条证据；全部 blocking 题过才 accepted。 */
export function submitInterrogationAnswers(cardId: string, rawAnswers: unknown): InterrogationSubmitResult {
  const id = String(cardId || '').trim()
  const card = id ? tasks.readTask(id) : null
  if (!card) return { ok: false, accepted: false, code: 'interrogation-no-card', error: `找不到卡 ${id || '(空)'}` }
  const project = projectOfTask(card)
  if (!project) return { ok: false, accepted: false, code: 'interrogation-no-project', error: '这张卡没有项目' }
  const gate = closureInterrogationGate(id)
  if (gate.ok) {
    return { ok: true, accepted: true, code: '', error: '', round: gate.round, remaining: [], file: gate.file }
  }
  const round = gate.round
  if (!round) return { ok: false, accepted: false, code: gate.code || 'interrogation-required', error: gate.error, file: gate.file }
  if (String(round.status) === 'blocked') {
    return { ok: false, accepted: false, code: 'interrogation-blocked', error: '拷问回合已阻塞：先改卡正文/补新证据，再重新触发回合（新基准会重新出题）。', round, remaining: round.questions || [], file: gate.file }
  }
  const list = Array.isArray(rawAnswers) ? rawAnswers : []
  const answers: InterrogationAnswer[] = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const o: any = raw
    const questionId = String(o.questionId ?? o.question_id ?? '').trim()
    const answer = String(o.answer ?? o.text ?? '').trim()
    const evidence = Array.isArray(o.evidence) ? o.evidence.map((x: any) => String(x || '').trim()).filter(Boolean) : []
    if (!questionId) continue
    answers.push({ questionId, answer, evidence, submittedBy: String(o.submitted_by || 'agent'), sessionId: String(o.session_id || '') })
  }
  const evaluations: AnswerEvaluation[] = []
  const answerChecks: InterrogationEvidenceCheck[] = []
  for (const q of (round.questions || []).filter((x) => x.blocking)) {
    const ans = answers.find((a) => a.questionId === q.id)
    if (q.kind === 'closure_unverified') {
      evaluations.push({ questionId: q.id, ok: false, reason: '未验证措辞不能靠回答消掉：先改结果记录，再重新触发回合' })
      continue
    }
    if (!ans || !ans.answer) {
      evaluations.push({ questionId: q.id, ok: false, reason: '没有回答这个 blocking 问题' })
      continue
    }
    if (ans.evidence.length === 0) {
      evaluations.push({ questionId: q.id, ok: false, reason: '回答没有附证据口' })
      continue
    }
    const v = answerEvidenceOk(project, ans.evidence)
    answerChecks.push(...v.checks)
    evaluations.push({ questionId: q.id, ok: v.ok, reason: v.ok ? '' : v.reason })
  }
  const at = new Date().toISOString()
  const next = applyAnswerSubmission(round, { answers, evaluations, checks: answerChecks, at })
  const saved = saveRound({ project, round: next, at })
  if (!saved.ok) {
    return { ok: false, accepted: false, code: 'interrogation-store-error', error: saved.error || '拷问记录写不进' }
  }
  const accepted = next.status === 'accepted' && next.verdict === 'accepted'
  const remaining = (next.questions || []).filter((q) => q.blocking)
  return {
    ok: accepted,
    accepted,
    code: accepted ? '' : (next.status === 'blocked' ? 'interrogation-blocked' : 'interrogation-rejected'),
    error: accepted ? '' : `拷问未通过：${next.reason || '证据核不到（unknown/fail 都不算通过）'}`,
    round: next,
    remaining,
    checks: answerChecks,
    file: saved.file,
  }
}

/**
 * 异步版提交回答（2026-12-23 · 主进程不响应修复）。
 *
 * 真 MCP 服务端走这条：gate 用 swift（不跑 cmd，避免冻结主线程）；
 * 回答里的 cmd/criteria 证据用异步 runCriterion 真跑（spawn 不阻塞事件循环）；
 * 证据核验结果、状态机与同步版完全同一套。
 */
async function answerEvidenceOkAsync(
  project: string,
  keys: string[],
): Promise<{ checks: InterrogationEvidenceCheck[]; ok: boolean; reason: string }> {
  const checks: InterrogationEvidenceCheck[] = []
  const root = repoRootOfProject(project) || getDataDir()
  for (const raw of keys || []) {
    const key = String(raw || '').trim()
    if (!key) continue
    if (/^criteria\s*[:：]/i.test(key)) {
      const r = await runCriterion(key.replace(/^criteria\s*[:：]\s*/i, ''), { root })
      checks.push({ key, state: r.state === 'pass' ? 'pass' : (r.state === 'unknown' ? 'unknown' : 'fail'), reason: r.detail })
      continue
    }
    if (/^(cmd|str|num)\s*[:：]/i.test(key)) {
      const r = await runCriterion(key, { root })
      checks.push({ key, state: r.state === 'pass' ? 'pass' : (r.state === 'unknown' ? 'unknown' : 'fail'), reason: r.detail })
      continue
    }
    const normalized = /^(file|card|decision|quote|user|commit|run)\s*[:：]/i.test(key) ? key : `file:${key}`
    let r: { ok: boolean; reason?: string }
    try { r = await verifyPlanningEvidenceKeyAsync(project, normalized) } catch (e: any) { r = { ok: false, reason: String((e && e.message) || e) } }
    checks.push({ key, state: r.ok ? 'pass' : 'fail', reason: r.reason || (r.ok ? '证据口核到' : '证据口核不到') })
  }
  const bad = checks.find((c) => c.state !== 'pass')
  return { checks, ok: checks.length > 0 && !bad, reason: bad ? `${bad.key}：${bad.reason}` : (checks.length ? '' : '回答没有核得到的证据口') }
}

export async function submitInterrogationAnswersAsync(cardId: string, rawAnswers: unknown): Promise<InterrogationSubmitResult> {
  const id = String(cardId || '').trim()
  const card = id ? tasks.readTask(id) : null
  if (!card) return { ok: false, accepted: false, code: 'interrogation-no-card', error: `找不到卡 ${id || '(空)'}` }
  const project = projectOfTask(card)
  if (!project) return { ok: false, accepted: false, code: 'interrogation-no-project', error: '这张卡没有项目' }
  // swift：先把回合建出来但不跑 cmd（主线程不冻结）；已被接受的回合直接返回
  const gate = closureInterrogationGate(id, undefined, undefined, { swift: true })
  if (gate.ok) {
    return { ok: true, accepted: true, code: '', error: '', round: gate.round, remaining: [], file: gate.file }
  }
  const round = gate.round
  if (!round) return { ok: false, accepted: false, code: gate.code || 'interrogation-required', error: gate.error, file: gate.file }
  if (String(round.status) === 'blocked') {
    return { ok: false, accepted: false, code: 'interrogation-blocked', error: '拷问回合已阻塞：先改卡正文/补新证据，再重新触发回合（新基准会重新出题）。', round, remaining: round.questions || [], file: gate.file }
  }
  const list = Array.isArray(rawAnswers) ? rawAnswers : []
  const answers: InterrogationAnswer[] = []
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue
    const o: any = raw
    const questionId = String(o.questionId ?? o.question_id ?? '').trim()
    const answer = String(o.answer ?? o.text ?? '').trim()
    const evidence = Array.isArray(o.evidence) ? o.evidence.map((x: any) => String(x || '').trim()).filter(Boolean) : []
    if (!questionId) continue
    answers.push({ questionId, answer, evidence, submittedBy: String(o.submitted_by || 'agent'), sessionId: String(o.session_id || '') })
  }
  const evaluations: AnswerEvaluation[] = []
  const answerChecks: InterrogationEvidenceCheck[] = []
  for (const q of (round.questions || []).filter((x) => x.blocking)) {
    const ans = answers.find((a) => a.questionId === q.id)
    if (q.kind === 'closure_unverified') {
      evaluations.push({ questionId: q.id, ok: false, reason: '未验证措辞不能靠回答消掉：先改结果记录，再重新触发回合' })
      continue
    }
    if (!ans || !ans.answer) {
      evaluations.push({ questionId: q.id, ok: false, reason: '没有回答这个 blocking 问题' })
      continue
    }
    if (ans.evidence.length === 0) {
      evaluations.push({ questionId: q.id, ok: false, reason: '回答没有附证据口' })
      continue
    }
    const v = await answerEvidenceOkAsync(project, ans.evidence)
    answerChecks.push(...v.checks)
    evaluations.push({ questionId: q.id, ok: v.ok, reason: v.ok ? '' : v.reason })
  }
  const at = new Date().toISOString()
  const next = applyAnswerSubmission(round, { answers, evaluations, checks: answerChecks, at })
  const saved = saveRound({ project, round: next, at })
  if (!saved.ok) {
    return { ok: false, accepted: false, code: 'interrogation-store-error', error: saved.error || '拷问记录写不进' }
  }
  const accepted = next.status === 'accepted' && next.verdict === 'accepted'
  const remaining = (next.questions || []).filter((q) => q.blocking)
  return {
    ok: accepted,
    accepted,
    code: accepted ? '' : (next.status === 'blocked' ? 'interrogation-blocked' : 'interrogation-rejected'),
    error: accepted ? '' : `拷问未通过：${next.reason || '证据核不到（unknown/fail 都不算通过）'}`,
    round: next,
    remaining,
    checks: answerChecks,
    file: saved.file,
  }
}

/** 给上下文包用的有上限摘要：待答/被拒/已核各最多 3 条，只给题干与 id。 */
export function interrogationBriefLines(project: string, cardIds?: string[]): string[] {
  const pid = String(project || '').trim()
  if (!pid) return []
  const loaded = readInterrogationStore(pid)
  if (!loaded.ok || !loaded.exists || !loaded.store) return []
  const wanted = Array.isArray(cardIds) && cardIds.length
    ? new Set(cardIds.map((x) => `card:${String(x)}`))
    : null
  const rounds = loaded.store.rounds
    .filter((r) => r && r.phase === 'closure' && String(r.status) !== 'stale' && (!wanted || wanted.has(String(r.target || ''))))
    .slice(-24)
  const open: string[] = []
  const accepted: string[] = []
  for (let i = rounds.length - 1; i >= 0 && (open.length < 3 || accepted.length < 3); i--) {
    const r = rounds[i]
    if (r.status === 'accepted') {
      if (accepted.length >= 3) continue
      const passed = (r.verifications || []).filter((c) => c.state === 'pass').length
      accepted.push(`- ${r.target} [已核 ${passed} 条证据]（${r.id}）`)
    } else if (r.status === 'open' || r.status === 'rejected' || r.status === 'blocked') {
      if (open.length >= 3) continue
      const first = (r.questions || []).find((q) => q.blocking)
      const q = first ? String(first.text || '').replace(/\s+/g, ' ').slice(0, 120) : (r.reason || '待答')
      open.push(`- ${r.target} [${r.status}] ${q}（${r.id}）`)
    }
  }
  if (!open.length && !accepted.length) return []
  const out: string[] = []
  if (open.length) {
    out.push('待答 / 被拒（先补证据再进待验收；问过的题别再重复问）：')
    out.push(...open)
  }
  if (accepted.length) {
    out.push('最近已核（同基准不必重问）：')
    out.push(...accepted)
  }
  return out
}
