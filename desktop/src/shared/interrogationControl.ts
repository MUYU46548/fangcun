/**
 * 拷问系统 · 纯控制面（2026-12-21 · 第一刀）
 *
 * 依据：docs/拷问系统-架构设计-v0.1-20261221.md、已批准问卷 `拷问系统第一刀-20261221`
 * （Q1=A 先卡待验收；Q2=A 独立会话不自动开；Q3=A 双闸）。
 *
 * 这一层只做确定性、可单测的事：
 *   · 从卡正文/结果记录提取“要核的证据口”与“要真跑的判据”；
 *   · 生成拷问问题（证据缺 / 核不到 / 决策冲突 / 待真机等未验证措辞）；
 *   · 定义 InterrogationRound 状态机与闸门判定。
 *
 * 不读盘、不调模型、不跑进程：证据核验与判据执行在 main/data/interrogationRounds.ts。
 * 硬口径：
 *   · 提问的人不是干活的人：问题由方寸从证据缺口算出来，不是执行方自己写；
 *   · unknown / fail 都不算 pass；
 *   · 没有 accepted 回合过不去；基准（卡正文/仓库 HEAD/证据）一变，旧回合 stale。
 */
import { checkClosure, parseResultRecord } from './interrogation'
import { normalizeCheckLine } from './checkSpec'

export type InterrogationPhase = 'closure'
export type InterrogationRoundStatus = 'open' | 'accepted' | 'rejected' | 'blocked' | 'stale'
export type InterrogationVerdict = 'accepted' | 'rejected' | 'needs_user' | ''
export type InterrogationQuestionKind =
  | 'evidence_missing'
  | 'verification_failed'
  | 'decision_conflict'
  | 'closure_unverified'
  | 'falsifier'
  | 'claim_vs_observed'
  | 'past_failure'
  | 'user_question'

export interface InterrogationBase {
  cardHash: string
  repoHead: string
  evidenceHash: string
}

export interface InterrogationQuestion {
  id: string
  kind: InterrogationQuestionKind
  text: string
  why: string
  expectedEvidence: string[]
  blocking: boolean
  source: string
}

export interface InterrogationEvidenceCheck {
  key: string
  state: 'pass' | 'fail' | 'unknown'
  reason: string
}

export interface InterrogationAnswer {
  questionId: string
  answer: string
  evidence: string[]
  submittedBy?: string
  sessionId?: string
  at?: string
}

export interface InterrogationRound {
  schema: 1
  id: string
  project: string
  target: string
  phase: InterrogationPhase
  base: InterrogationBase
  status: InterrogationRoundStatus
  questions: InterrogationQuestion[]
  answers: InterrogationAnswer[]
  verifications: InterrogationEvidenceCheck[]
  verdict: InterrogationVerdict
  reason: string
  noProgressStreak: number
  createdAt: string
  updatedAt: string
  provenance: { by: string; generator: string; secondaryOpinion: boolean }
}

export interface InterrogationVerificationPlan {
  /** 证据口 key（file:/card:/decision:/commit:/quote:/user:/run:） */
  evidenceKeys: string[]
  /** 卡上要真跑的判据原文（cmd:/str:/num:/file:） */
  criteria: string[]
}

export interface ObservedRef {
  kind?: string
  id?: string
}

export interface ObservedClaimsInput {
  /** 观察流是否有本项目记录（没有 = 不拿观察流下结论，只留给真证据核验） */
  available?: boolean
  refs?: ObservedRef[]
}

export interface ObservedClaim {
  kind: 'cmd' | 'file'
  claim: string
  source: string
}

export interface AnswerEvaluation {
  questionId: string
  ok: boolean
  reason: string
}

export interface InterrogationGateResult {
  required: boolean
  ok: boolean
  code: string
  error: string
  round?: InterrogationRound | null
  questions?: InterrogationQuestion[]
}

const UNVERIFIED_PHRASES: RegExp[] = [
  /待真机/g, /待复核/g, /待重启/g, /待补/g, /\bTODO\b/gi, /\bTBD\b/gi, /待定/g,
  /应该没问题/g, /差不多了/g, /大概没问题/g, /回头再说/g,
]

const CRITERIA_SECTIONS = new Set(['验收线', '验收标准', '判据', '完成判据', '完成标准'])

const PLACEHOLDER_VALUE = /^(无|没有|暂无|待补|待定|todo|tbd|n\/a|不知道|随便|看情况|按要求做|按需)[。.!！?？\s]*$/i

function normText(s: unknown): string {
  return String(s ?? '').replace(/\r\n?/g, '\n')
}

function uniqueStrings(list: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    const s = String(raw || '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/** 抽顶层 `##` 节（标题名 → 正文），保留重复标题最后一份。 */
function topSections(body: string): Array<{ name: string; text: string }> {
  const text = normText(body)
  const lines = text.split('\n')
  const out: Array<{ name: string; text: string }> = []
  let cur: { name: string; lines: string[] } | null = null
  const flush = () => {
    if (cur) out.push({ name: cur.name, text: cur.lines.join('\n') })
    cur = null
  }
  for (const line of lines) {
    const h = /^##\s+(.+?)\s*$/.exec(line)
    if (h) {
      flush()
      cur = { name: String(h[1] || '').trim(), lines: [] }
      continue
    }
    if (cur) cur.lines.push(line)
  }
  flush()
  return out
}

/** 结果记录里出现的“未验证措辞”。重复出现只报一次，保留原文。 */
export function findUnverifiedPhrases(text: string): string[] {
  const s = normText(text)
  const out: string[] = []
  const seen = new Set<string>()
  for (const re of UNVERIFIED_PHRASES) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    const fresh = new RegExp(re.source, re.flags)
    while ((m = fresh.exec(s)) !== null) {
      const hit = String(m[0] || '').trim()
      if (hit && !seen.has(hit)) { seen.add(hit); out.push(hit) }
    }
  }
  return out
}

/**
 * 从结果记录提取要核的证据口与要真跑的判据。
 *
 * - 证据口只从结果记录（`## 结果记录` 或 frontmatter 字段）里取，避免把方案里的参考路径
 *   当成“交付证据”；
 * - 判据只从卡上的验收/判据节取（`## 验收线` / `## 判据` / `## 完成判据` 等），
 *   不跑 `## 开工拷问` 里的完成判据行（那张卡来测自己的测试，跑它可能递归）。
 */
export function extractEvidencePlan(body: string, field?: string): InterrogationVerificationPlan {
  const text = normText(body)
  const resultText = parseResultRecord(text, field)
  const evidenceKeys: string[] = []
  // 2026-12-23 卡 406a2ff8：停止符补中文/英文括号、引号、反引号 ——
  // 否则 `file:README.md）触发…` / `card:x\`` 会把标点后的整句连进 key，产出假失败题。
  const keysRe = /\b(file|card|decision|quote|user|commit|run|criteria)\s*[:：]\s*([^\s，。；;、（）()\[\]【】\u300c\u300d\u300e\u300f“”‘’"'\`<>]+)/g
  let km: RegExpExecArray | null
  while ((km = keysRe.exec(resultText)) !== null) {
    const value = String(km[2] || '').trim()
    // 结果记录里拿 `quote:原文“…”` 这类占位举例讲测试时，它不是真的证据口（2026-12-26 卡 406a2ff8 实测）。
    if (!value || /^(原文|示例|样例|例子|占位|待补|待定|todo|tbd|xxx+|\.{2,}|…+)$/i.test(value)) continue
    evidenceKeys.push(`${km[1]}:${value}`)
  }
  // 扩展名要从长到短（tsx/ts、json/js）：短的放前面会把 `.json` 截成 `.js`、`.tsx` 截成 `.ts`，
  // 然后拿一个不存在的路径去核 → 真卡上已经把 `interrogation-sessions.json` 误判成 `.js`。
  const pathRe = /(?:[A-Za-z]:[\\/])?[A-Za-z0-9_\u4e00-\u9fa5.\-/\\]+\.(?:tsx|ts|json|js|cjs|mjs|py|md|vue|ya?ml|txt|html|css)(?::\d+)?/g
  let pm: RegExpExecArray | null
  while ((pm = pathRe.exec(resultText)) !== null) {
    const raw = String(pm[0] || '').trim()
    if (!raw || /^[A-Za-z]:[\\/]/.test(raw) || /^[\\/]/.test(raw) || raw.includes('..')) continue
    if (raw.includes('node_modules')) continue
    if (/^https?:/i.test(raw)) continue
    evidenceKeys.push(`file:${raw.replace(/\\/g, '/')}`)
  }
  const criteria: string[] = []
  for (const sec of topSections(text)) {
    if (!CRITERIA_SECTIONS.has(sec.name)) continue
    for (const rawLine of sec.text.split('\n')) {
      const line = normalizeCheckLine(rawLine)
      if (!/^(cmd|str|num|file)\s*[:：]/i.test(line)) continue
      criteria.push(line)
    }
  }
  return {
    evidenceKeys: uniqueStrings(evidenceKeys),
    criteria: uniqueStrings(criteria),
  }
}

function normalizedClaim(s: unknown): string {
  return String(s ?? '').replace(/\\/g, '/').replace(/`/g, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

function pathTokensOf(s: string): string[] {
  const out: string[] = []
  const re = /[A-Za-z0-9_\u4e00-\u9fa5.\-/\\]+\.(?:tsx|ts|json|js|cjs|mjs|py|md|vue|ya?ml|txt|html|css)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(String(s || ''))) !== null) {
    const p = String(m[0] || '').replace(/\\/g, '/').replace(/^\.\//, '').trim()
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

/**
 * 从结果记录里抽“可被观察流核对”的声称：声称跑了的命令、声称改了的文件。
 * 只在有观察流可用时使用；不把自述当事实。
 */
export function extractObservedClaims(body: string, field?: string): ObservedClaim[] {
  const text = parseResultRecord(normText(body), field)
  const claims: ObservedClaim[] = []
  let inFiles = false
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed) { inFiles = false; continue }
    const isBullet = /^[-*+]\s+/.test(trimmed)
    if (/(改了什么|改动|修改了|修改：|新增|删除了|删除：|改动文件)/.test(trimmed)) inFiles = true
    else if (isBullet && !/^\s{2,}/.test(rawLine)) inFiles = false
    const cmdMatch = /cmd\s*[:：]\s*(.+)/i.exec(trimmed)
    if (cmdMatch) {
      let c = String(cmdMatch[1] || '').trim()
      c = c.split(/\s*(?:→|->)\s*/)[0].trim()
      c = c.replace(/\s*(?:退出码|exit\s*code)\s*(?:为)?\s*0\s*$/i, '').trim()
      if (c) claims.push({ kind: 'cmd', claim: c, source: trimmed })
      continue
    }
    const runRe = /(?:node|python3?|npm|pnpm|npx|yarn)\s+[^\n，。；;]+/gi
    let rm: RegExpExecArray | null
    let hadCommand = false
    while ((rm = runRe.exec(trimmed)) !== null) {
      let c = String(rm[0] || '').trim().replace(/\s*(?:→|->)\s*.*$/, '').trim()
      if (c) { claims.push({ kind: 'cmd', claim: c, source: trimmed }); hadCommand = true }
    }
    if (inFiles && !hadCommand) {
      for (const p of pathTokensOf(trimmed)) claims.push({ kind: 'file', claim: p, source: trimmed })
    }
  }
  const seen = new Set<string>()
  return claims.filter((c) => {
    const key = c.kind + '|' + normalizedClaim(c.claim)
    if (!c.claim || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function observedCommandMatches(refs: ObservedRef[], claim: string): boolean {
  const want = normalizedClaim(claim)
  if (!want) return false
  const rawTokens = pathTokensOf(claim)
  const tokens = rawTokens.map(normalizedClaim).filter((x) => x.length >= 4)
  const cmdRefs = refs.filter((r) => String(r?.kind || '').toLowerCase() === 'cmd' && r?.id)
  if (!cmdRefs.length) return false
  for (const r of cmdRefs) {
    const got = normalizedClaim(r.id)
    if (!got) continue
    if (got === want || got.includes(want) || want.includes(got)) return true
    // 带脚本路径的命令：脚本路径是主身份，命令其余参数差异不当作另一条命令
    if (rawTokens.length > 0) {
      if (tokens.some((t) => got.includes(t))) return true
      continue
    }
    // 没写脚本路径的短命令（如 `npm run build`）：要求命令前缀一致
    if (want.length >= 8 && got.startsWith(want.slice(0, Math.min(12, want.length)))) return true
  }
  return false
}

function observedFileMatches(refs: ObservedRef[], claim: string): boolean {
  const want = normalizedClaim(claim)
  if (!want) return false
  for (const r of refs) {
    const kind = String(r?.kind || '').toLowerCase()
    const got = normalizedClaim(r?.id)
    if (!got) continue
    if (kind === 'file' && (got === want || got.endsWith(want) || want.endsWith(got))) return true
    if (kind === 'cmd' && got.includes(want)) return true
  }
  return false
}

/**
 * 生成进待验收前的确定性拷问问题。
 * `checks` 是 main 层对 evidenceKeys/criteria 的核验结果；这里只把它转成问题，不再猜。
 */
export function generateClosureQuestions(input: {
  cardId?: string
  body: string
  field?: string
  checks?: InterrogationEvidenceCheck[]
  plan?: InterrogationVerificationPlan
  observed?: ObservedClaimsInput
}): InterrogationQuestion[] {
  const body = normText(input.body)
  const field = input.field
  const plan = input.plan || extractEvidencePlan(body, field)
  const checks = Array.isArray(input.checks) ? input.checks : []
  const resultText = parseResultRecord(body, field)
  const questions: InterrogationQuestion[] = []
  const seenIds = new Set<string>()
  const add = (q: InterrogationQuestion) => {
    if (seenIds.has(q.id)) return
    seenIds.add(q.id)
    questions.push(q)
  }

  if (!resultText.trim()) {
    add({
      id: 'closure-missing', kind: 'evidence_missing',
      text: '这张卡没有“## 结果记录”：先写清改了什么、验证了什么（带可核证据口），再进待验收。',
      why: '没有结果记录就没有可核对的交付物。',
      expectedEvidence: ['file:', 'cmd:', 'run:'], blocking: true, source: 'closure-gate',
    })
  } else {
    const cl = checkClosure(body, field)
    if (!cl.ok) {
      add({
        id: 'closure-weak', kind: 'evidence_missing',
        text: cl.error.replace(/^收工闸未通过：/, '') + ' 补一条可核证据口或可跑判据后再试。',
        why: '结果记录只有空话/没有可查证据。',
        expectedEvidence: ['file:', 'cmd:', 'run:'], blocking: true, source: 'closure-gate',
      })
    }
    for (const phrase of findUnverifiedPhrases(resultText)) {
      add({
        id: `closure-unverified:${phrase}`,
        kind: 'closure_unverified',
        text: `结果记录里还有未验证措辞“${phrase}”：先把它验掉或从结果记录删掉，并补上真实验证（文件 / cmd 结果 / 观察流），不能把这种词当完成。`,
        why: '“待真机/待复核/TODO/应该没问题”不是验证。',
        expectedEvidence: ['cmd:', 'file:', 'run:'], blocking: true, source: 'closure-unverified',
      })
    }
  }

  // 范围/需求取舍：没引有效决策或用户原话，就先问“依据呢、和旧决定冲突吗”。
  const hasAuthority = plan.evidenceKeys.some((k) => /^(decision|quote|user):/i.test(k))
  if (!hasAuthority && /(需求|范围|功能|验收|目标).{0,6}(降级|缩水|砍掉|简化)|(降级|缩水|砍掉|简化).{0,6}(需求|范围|功能|验收|目标)|暂不|暂缓|跳过|豁免|不做了?/.test(resultText || body)) {
    add({
      id: 'decision-scope', kind: 'decision_conflict',
      text: '你声称做了范围/需求取舍（降级/砍掉/暂缓/跳过…），但没有引用有效决策或用户原话：依据是什么？和现行决定/契约冲突吗？给 decision:<id> 或 quote:<原话> 证据，或撤回这个取舍。',
      why: '需求降级必须能指回拍板，否则是悄悄改目标。',
      expectedEvidence: ['decision:', 'quote:', 'user:'], blocking: true, source: 'decision-scope',
    })
  }
  // 只看结果记录里的“声称”，不看验收线/方案里的要求原文：验收线可以合法地写“契约是废纸要拦”。
  if (/契约.{0,6}(废纸|不用|没看|无效|作废)|不用(看|管)契约|忽略契约/.test(resultText)) {
    add({
      id: 'decision-contract', kind: 'decision_conflict',
      text: '正文里有“契约不用看/废纸”的意思：契约是现行边界，必须先指出哪一条被哪次有效决策/用户原话改掉了；指不出来就按契约办。',
      why: '没有新拍板就绕开契约是方向错误。',
      expectedEvidence: ['decision:', 'quote:', 'user:'], blocking: true, source: 'decision-contract',
    })
  }

  if (plan.evidenceKeys.length === 0 && plan.criteria.length === 0) {
    add({
      id: 'evidence-missing',
      kind: 'evidence_missing',
      text: '结果记录里没有可核的证据口：给一条 file:<相对路径> / card:<id> / decision:<id> / commit:<sha>，或在卡上写一条 cmd:/file:/str:/num: 判据。',
      why: '没有可核证据口 = 只能听自述。',
      expectedEvidence: ['file:', 'cmd:', 'card:', 'commit:'], blocking: true, source: 'evidence-plan',
    })
  }

  // 观察流核对（只在“有本项目观察记录”时启用）：声称跑了命令/改了文件，但插件没看到对应工具调用。
  // 2026-12-26：结果记录引了 commit 证据口的卡不做这项对账 —— 旧会话的观察流本来就可能没覆盖
  // （而且旧记录以前会被 300 条窗口挤掉），“观察不到”不等于“证据不真实”；提交证据会另走真核。
  const commitAnchored = plan.evidenceKeys.some((k) => /^commit\s*[:：]/i.test(String(k || '').trim()))
  if (input.observed && input.observed.available === true && !commitAnchored) {
    const refs = Array.isArray(input.observed.refs) ? input.observed.refs : []
    const claims = extractObservedClaims(body, field)
    let n = 0
    for (const claim of claims) {
      const ok = claim.kind === 'cmd' ? observedCommandMatches(refs, claim.claim) : observedFileMatches(refs, claim.claim)
      if (ok) continue
      n += 1
      add({
        id: `claim-observed-${claim.kind}-${n}`,
        kind: 'claim_vs_observed',
        text: claim.kind === 'cmd'
          ? `结果记录声称跑了命令“${claim.claim}”，但插件观察流里没有对应的工具调用记录：不能只看自述。补做并让观察流水记到，或删掉这条声称。`
          : `结果记录声称动了文件“${claim.claim}”，但插件观察流里没有看到改这个文件的工具调用：补证据/重做并让观察流记录，或改写这条声称。`,
        why: '声称与实际观察到的工具调用对不上；观察流缺失不算通过。',
        expectedEvidence: claim.kind === 'cmd' ? ['cmd:', 'run:'] : ['file:', 'run:'],
        blocking: true,
        source: 'claim_vs_observed',
      })
    }
  }

  for (let i = 0; i < checks.length; i++) {
    const c = checks[i]
    if (!c || c.state === 'pass') continue
    // 观察流缺失不是“声称对不上”——它只记 unknown 供审计，不生成对不上问题；
    // 有观察流时对不上的 claim 由下面的 claim_vs_observed 单独出题。
    if (/^observed:/i.test(String(c.key || ''))) continue
    const isCriteria = /^criteria:/i.test(String(c.key || ''))
    const kind: InterrogationQuestionKind = c.state === 'fail' ? 'verification_failed' : 'evidence_missing'
    add({
      id: `check-${i}:${String(c.key || '').slice(0, 48)}`,
      kind,
      text: `证据/判据核验没通过：${c.key} —— ${c.reason || c.state}。补真实证据或修正判据。`,
      why: isCriteria ? '判据没通过就是没验过（unknown 也不算通过）。' : '证据口核不到，不能当成已经交付。',
      expectedEvidence: isCriteria ? ['cmd:', 'file:', 'str:', 'num:'] : [String(c.key || 'file:')],
      blocking: true,
      source: 'evidence-check',
    })
  }

  // 检查结果里若还有 unknown 占位之类的空话，保留为 blocking；没有 blocking 的时间留给 main 自动接受。
  return questions
}

/** 把一次回答提交记录进回合；所有 blocking 题都答且有可核证据才 accepted。 */
export function applyAnswerSubmission(
  round: InterrogationRound,
  input: {
    answers: InterrogationAnswer[]
    evaluations: AnswerEvaluation[]
    checks?: InterrogationEvidenceCheck[]
    at: string
  },
): InterrogationRound {
  const at = String(input.at || new Date().toISOString())
  const blocking = (round.questions || []).filter((q) => q.blocking)
  const evalById = new Map<string, AnswerEvaluation>()
  for (const e of input.evaluations || []) if (e && e.questionId) evalById.set(e.questionId, e)
  const answersById = new Map<string, InterrogationAnswer>()
  for (const a of input.answers || []) if (a && a.questionId) answersById.set(a.questionId, a)
  const unresolved: string[] = []
  for (const q of blocking) {
    if (q.kind === 'closure_unverified' || q.kind === 'claim_vs_observed') {
      unresolved.push(`${q.id}：${q.text}`)
      continue
    }
    const ev = evalById.get(q.id)
    const ans = answersById.get(q.id)
    if (!ans || !String(ans.answer || '').trim()) {
      unresolved.push(`${q.id}：没有回答（${q.text}）`)
      continue
    }
    if (!Array.isArray(ans.evidence) || ans.evidence.length === 0) {
      unresolved.push(`${q.id}：回答没有证据口（${q.text}）`)
      continue
    }
    if (!ev || ev.ok !== true) {
      unresolved.push(`${q.id}：${ev && ev.reason ? ev.reason : '证据核不到（unknown/fail 都不算通过）'}`)
    }
  }
  const mergedChecks = Array.isArray(round.verifications) ? round.verifications.slice() : []
  for (const c of input.checks || []) if (c) mergedChecks.push(c)
  const answers = Array.isArray(round.answers) ? round.answers.slice() : []
  for (const a of input.answers || []) if (a) answers.push({ ...a, at: a.at || at })
  if (unresolved.length === 0) {
    return {
      ...round,
      status: 'accepted',
      verdict: 'accepted',
      answers,
      verifications: mergedChecks,
      reason: '',
      noProgressStreak: 0,
      updatedAt: at,
    }
  }
  const streak = Number(round.noProgressStreak || 0) + 1
  return {
    ...round,
    status: streak >= 2 ? 'blocked' : 'rejected',
    verdict: 'rejected',
    answers,
    verifications: mergedChecks,
    reason: unresolved.slice(0, 6).join('；') + (unresolved.length > 6 ? `；…共 ${unresolved.length} 项` : ''),
    noProgressStreak: streak,
    updatedAt: at,
  }
}

export function acceptRound(round: InterrogationRound, at: string, checks?: InterrogationEvidenceCheck[]): InterrogationRound {
  const merged = Array.isArray(round.verifications) ? round.verifications.slice() : []
  for (const c of checks || []) if (c) merged.push(c)
  return { ...round, status: 'accepted', verdict: 'accepted', verifications: merged, reason: '', updatedAt: at }
}

export function staleRound(round: InterrogationRound, at: string, reason: string): InterrogationRound {
  return { ...round, status: 'stale', verdict: '', reason: String(reason || '基准已变化'), updatedAt: at }
}

export function sameBase(a: InterrogationBase | null | undefined, b: InterrogationBase | null | undefined): boolean {
  if (!a || !b) return false
  return String(a.cardHash || '') === String(b.cardHash || '')
    && String(a.repoHead || '') === String(b.repoHead || '')
    && String(a.evidenceHash || '') === String(b.evidenceHash || '')
}

function questionLines(questions: InterrogationQuestion[] | undefined): string {
  return (questions || []).filter((q) => q.blocking).map((q) => `- ${q.id}：${q.text}`).join('\n')
}

/** 闸门判定：只看回合状态与基准，不碰盘。 */
export function closureGateDecision(round: InterrogationRound | null | undefined, currentBase: InterrogationBase): InterrogationGateResult {
  if (!round) {
    return {
      required: true, ok: false, code: 'interrogation-required',
      error: '进“待验收”前必须过拷问回合：这张卡还没有拷问记录。先尝试 move_status 触发问题，再按问题补证据并提交。',
      questions: [],
    }
  }
  if (!sameBase(round.base, currentBase)) {
    return {
      required: true, ok: false, code: 'interrogation-stale',
      error: '拷问回合的基准已经变了（卡正文/仓库/证据变了）：旧回合作废，重新尝试 move_status 打开新回合。',
      round, questions: round.questions || [],
    }
  }
  if (round.status === 'accepted' && round.verdict === 'accepted') {
    return { required: true, ok: true, code: '', error: '', round, questions: [] }
  }
  if (round.status === 'blocked') {
    return {
      required: true, ok: false, code: 'interrogation-blocked',
      error: `拷问回合被阻塞：${round.reason || '连续两轮没有新证据'}。先改卡/补新证据，重新触发回合。`,
      round, questions: round.questions || [],
    }
  }
  const qs = round.questions || []
  const list = questionLines(qs)
  const code = round.status === 'rejected' ? 'interrogation-rejected' : 'interrogation-required'
  const err = round.status === 'rejected'
    ? `拷问未通过：${round.reason || '有 blocking 问题未答或证据核不到'}。待答问题：\n${list}\n请调 interrogation_answer_submit（id=卡 id，answers=[{question_id,answer,evidence:[...]}]）补证据；如果卡正文需要改，先 update 再重试。`
    : `进“待验收”前还有待答拷问（${qs.filter((q) => q.blocking).length} 题）：\n${list}\n用 interrogation_answer_submit 提交回答与证据；改过卡正文会开新基准并重新出题。`
  return { required: true, ok: false, code, error: err, round, questions: qs }
}

/** 拒绝空话/占位答案；给 main 做统一判定时用。 */
export function isPlaceholderAnswer(s: string): boolean {
  return PLACEHOLDER_VALUE.test(String(s || '').trim())
}
