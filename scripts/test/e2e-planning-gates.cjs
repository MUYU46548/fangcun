#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · gate_round / delivery 触发与回合（2026-12-19）
 *
 * 改这层必须证明：
 *   · 有开放门禁题 → nextAction=gate_round；gate 回合只能按题答 + 已核证据，不能改解读；
 *   · 门禁答完后开放题减少，证据可落到绑定行；核不到证据按拒收；
 *   · 已确认且有未处理回执 → nextAction=delivery；delivery 回合只落 learned 行 + 审查漏项；
 *   · 无回执 / 未确认 / 非 learned 改写 / 空交付都进不来；回执处理后回到 export；
 *   · 持久层 requestPlanningGate / recordPlanningReceipt 真落盘，旧会话缺字段读得出。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-gates.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const STUB = path.join(__dirname, 'electron-stub.cjs')
const C = require(path.join(REPO, 'desktop', 'dist', 'shared', 'planningControl.js'))

const T0 = '2026-12-19T00:00:00.000Z'
const T1 = '2026-12-19T00:01:00.000Z'
const T2 = '2026-12-19T00:02:00.000Z'
const PACK = { digest: 'pack-1', repoHead: '0f97f81' }
const KNOWN = ['file:a.ts:1', 'file:b.ts:2', 'file:demo.md:1']

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

function make(rows, opts = {}) {
  return C.createPlanningSession({
    id: opts.id || 's-gate',
    project: opts.project || 'demo',
    pack: opts.pack === undefined ? PACK : opts.pack,
    rows: rows || [],
    at: T0,
  })
}

function open(s, id, kind, context = { knownEvidence: KNOWN }) {
  return C.openPlanningRound(s, { id, kind, at: T1 }, context)
}

function submit(s, roundId, kind, baseRevision, extra = {}, context = { knownEvidence: KNOWN }) {
  return C.submitPlanningRound(s, {
    roundId,
    kind,
    baseRevision,
    status: 'ok',
    at: T1,
    ...extra,
  }, context)
}

try {
  // ── 1. 开放门禁题 → gate_round；用户问题优先 ────────────────────────────
  const sGate = make([{ id: 'f-guess', kind: 'fact', text: '缺证据的判断', evidence: [] }])
  const added = C.addGateDemand(sGate, {
    id: 'g-1', node: 'row', rowId: 'f-guess', question: '这条判断的依据文件在哪？', expected: 'file', at: T1,
  }, { knownEvidence: KNOWN })
  check('① 控制面可以加门禁题（挂行 + 节点 + 问题）', added.ok === true
    && C.openGateDemands(added.session).length === 1
    && added.session.gates[0].status === 'open', JSON.stringify(added.errors))
  check('①b 有开放门禁题时 nextAction=gate_round', C.nextPlanningAction(added.session, { knownEvidence: KNOWN }) === 'gate_round')
  check('①c 无证据的猜行、未走过 plan 回合时也先走 gate_round', added.nextAction === 'gate_round')

  const sWant = C.addGateDemand(make([{ id: 'w-1', kind: 'want', text: '先做哪个？', question: '先做哪个？' }]), {
    id: 'g-2', node: 'intake', question: '现状包该用哪一版？', at: T1,
  }, { knownEvidence: KNOWN })
  check('② 未答想要与门禁题同时在时，用户问题优先（ask_user）',
    C.nextPlanningAction(sWant.session, { knownEvidence: KNOWN }) === 'ask_user')
  const wantAnswered = C.answerOpenWant(sWant.session, 'w-1', '先做控制面', T1)
  check('②b 答完想要后 nextAction 变 gate_round',
    wantAnswered.ok === true && C.nextPlanningAction(wantAnswered.session, { knownEvidence: KNOWN }) === 'gate_round')

  // ── 2. 开 gate 回合；plan 回合开不了；答案带已核证据 ────────────────────
  const gateOpen = open(added.session, 'rg-1', 'gate', { knownEvidence: KNOWN })
  check('③ nextAction=gate_round 时可以开 gate 回合', gateOpen.ok === true
    && gateOpen.session.round && gateOpen.session.round.kind === 'gate'
    && gateOpen.nextAction === 'await_round', JSON.stringify(gateOpen.errors))
  const wrongKind = open(added.session, 'rp-wrong', 'plan', { knownEvidence: KNOWN })
  check('③b gate_round 时不能开 plan 回合', wrongKind.ok === false)

  const gateAnswered = submit(gateOpen.session, 'rg-1', 'gate', gateOpen.session.brief.revision, {
    gateAnswers: [{ demandId: 'g-1', answer: '在 file:a.ts 第 1 行', evidence: ['file:a.ts:1'] }],
  }, { knownEvidence: KNOWN })
  check('④ 合法 gate 答案被接受', gateAnswered.accepted === true
    && gateAnswered.session.gates[0].status === 'answered'
    && gateAnswered.session.gates[0].answer === '在 file:a.ts 第 1 行', JSON.stringify(gateAnswered.errors))
  check('④b gate 证据追加到绑定行（不改行文本）', gateAnswered.session.brief.rows[0].text === '缺证据的判断'
    && gateAnswered.session.brief.rows[0].evidence.includes('file:a.ts:1'))
  check('④c gate 答案让原本的猜行变为 valid',
    C.evaluatePlanningBrief(gateAnswered.session, { knownEvidence: KNOWN }).rows[0].state === 'valid')
  check('④d gate 接受后关回合、下一步回到 plan_round（还没走过 plan 回合）',
    !gateAnswered.session.round && gateAnswered.nextAction === 'plan_round')

  // ── 3. gate 回合拒收：改解读 / 无证据 / 核不到证据 / 空答案 ──────────────
  const sReject = C.addGateDemand(make([{ id: 'f-1', kind: 'fact', text: '原解读', evidence: ['file:a.ts:1'] }]), {
    id: 'g-x', node: 'row', rowId: 'f-1', question: '补一条证据？', at: T1,
  }, { knownEvidence: KNOWN }).session
  const rejectOpen = open(sReject, 'rg-x', 'gate', { knownEvidence: KNOWN }).session
  const withOps = submit(rejectOpen, 'rg-x', 'gate', rejectOpen.brief.revision, {
    ops: [{ id: 'f-1', text: '偷偷改解读' }],
    gateAnswers: [{ demandId: 'g-x', answer: 'A', evidence: ['file:b.ts:2'] }],
  }, { knownEvidence: KNOWN })
  check('⑤ gate 回合带 ops 拒收，不改行文本', withOps.accepted === false
    && withOps.session.brief.rows[0].text === '原解读'
    && /gate 回合不能改账本行/.test(withOps.errors.join(' ')), withOps.errors.join(' '))
  check('⑤b 拒收的 gate 回合关闭并累计无进展', !withOps.session.round && withOps.session.noProgressStreak === 1)

  const sUnknown = C.addGateDemand(make([]), {
    id: 'g-u', node: 'row', question: '哪个文件？', at: T1,
  }, { knownEvidence: KNOWN }).session
  const unknownOpen = open(sUnknown, 'rg-u', 'gate', { knownEvidence: KNOWN }).session
  const unknownAns = submit(unknownOpen, 'rg-u', 'gate', unknownOpen.brief.revision, {
    gateAnswers: [{ demandId: 'g-u', answer: '在 missing.ts', evidence: ['file:missing.ts:9'] }],
  }, { knownEvidence: KNOWN })
  check('⑥ 核不到的证据口按拒收（门禁题仍开放）', unknownAns.accepted === false
    && /证据口核不到/.test(unknownAns.errors.join(' '))
    && unknownAns.session.gates[0].status === 'open', unknownAns.errors.join(' '))

  const noEvidence = submit(
    open(C.addGateDemand(make([]), { id: 'g-e', node: 'export', question: '怎么核？', at: T1 }, { knownEvidence: KNOWN }).session, 'rg-e', 'gate', { knownEvidence: KNOWN }).session,
    'rg-e', 'gate', 1, { gateAnswers: [{ demandId: 'g-e', answer: '没给证据' }] }, { knownEvidence: KNOWN },
  )
  check('⑦ gate 答案没有证据口被拒', noEvidence.accepted === false && /没有证据口/.test(noEvidence.errors.join(' ')))

  const emptyAns = submit(
    open(C.addGateDemand(make([]), { id: 'g-0', node: 'export', question: '怎么核？', at: T1 }, { knownEvidence: KNOWN }).session, 'rg-0', 'gate', { knownEvidence: KNOWN }).session,
    'rg-0', 'gate', 1, { gateAnswers: [{ demandId: 'g-0', answer: '   ', evidence: ['file:a.ts:1'] }] }, { knownEvidence: KNOWN },
  )
  check('⑧ gate 空答案被拒', emptyAns.accepted === false && /回答为空/.test(emptyAns.errors.join(' ')))

  const badGate = C.addGateDemand(make([]), { id: 'g-bad', node: 'row', rowId: 'no-row', question: '？', at: T1 }, { knownEvidence: KNOWN })
  check('⑨ 门禁题挂不存在的行被拒', badGate.ok === false && /门禁题挂的行不存在/.test(badGate.errors.join(' ')))

  // ── 4. delivery 触发：只在已确认 + 有回执时 ─────────────────────────────
  const sDelivery = make([{ id: 'f-1', kind: 'fact', text: '原判断', evidence: ['file:a.ts:1'] }])
  const oPlan = open(sDelivery, 'rp-1', 'plan', { knownEvidence: KNOWN })
  const pAccepted = submit(oPlan.session, 'rp-1', 'plan', oPlan.session.brief.revision, {
    ops: [{ id: 'f-1', text: '有证据的新判断', evidence: ['file:a.ts:1', 'file:b.ts:2'] }],
  }, { knownEvidence: KNOWN })
  const confirmed = C.confirmPlanningSession(pAccepted.session, { knownEvidence: KNOWN }, T2)
  check('⑩ 已确认规划会话下一步是 export', confirmed.ok === true && confirmed.nextAction === 'export')

  const earlyReceipt = C.attachPlanningReceipt(pAccepted.session, { id: 'r-0', summary: '还没确认' }, { knownEvidence: KNOWN })
  check('⑪ 未确认的会话不收执行回执', earlyReceipt.ok === false && /还没确认导出/.test(earlyReceipt.errors.join(' ')))

  const receipt = C.attachPlanningReceipt(confirmed.session, {
    id: 'r-1', source: 'task-card', summary: '任务卡 S-01 已交付', evidence: ['file:a.ts:1'],
  }, { knownEvidence: KNOWN })
  check('⑫ 已确认会话收到回执后 nextAction=delivery', receipt.ok === true
    && receipt.nextAction === 'delivery' && receipt.session.lastReceipt.id === 'r-1'
    && !receipt.session.lastReceipt.processedAt, JSON.stringify(receipt.errors))

  const secondReceipt = C.attachPlanningReceipt(receipt.session, { id: 'r-2', summary: '第二张' }, { knownEvidence: KNOWN })
  check('⑫b 上一张回执没处理完不能再挂第二张', secondReceipt.ok === false)

  const deliveryOpen = open(receipt.session, 'rd-1', 'delivery', { knownEvidence: KNOWN })
  check('⑬ nextAction=delivery 时可以开 delivery 回合', deliveryOpen.ok === true
    && deliveryOpen.session.round && deliveryOpen.session.round.kind === 'delivery'
    && deliveryOpen.nextAction === 'await_round', JSON.stringify(deliveryOpen.errors))
  const deliveryWrong = open(receipt.session, 'rd-wrong', 'plan', { knownEvidence: KNOWN })
  check('⑬b delivery 时不能开 plan 回合', deliveryWrong.ok === false)

  const delivered = submit(deliveryOpen.session, 'rd-1', 'delivery', deliveryOpen.session.brief.revision, {
    learnedCandidates: [{ text: '学习行：验收证据要带文件行', evidence: ['file:b.ts:2'] }],
    reviewGaps: ['漏审：离线截图没归档'],
  }, { knownEvidence: KNOWN })
  const learnedRow = delivered.session.brief.rows.find((row) => row.kind === 'learned')
  check('⑭ 合法 delivery 被接受并写 learned 行', delivered.accepted === true
    && learnedRow && learnedRow.text === '学习行：验收证据要带文件行'
    && learnedRow.evidence.includes('receipt:r-1'), JSON.stringify(delivered.errors))
  check('⑭b learned 行带回执证据口与审查漏项', delivered.session.lastDelivery.reviewGaps[0] === '漏审：离线截图没归档'
    && delivered.session.lastDelivery.learnedRowIds.length === 1)
  check('⑭c 回执标记 processed、状态仍 committed、下一步 export',
    delivered.session.lastReceipt.processedAt === T1 && delivered.session.state === 'committed'
    && delivered.nextAction === 'export')
  check('⑭d delivery 不改普通行文本、不动已写 commit 版本',
    delivered.session.brief.rows.find((row) => row.id === 'f-1').text === '有证据的新判断'
    && delivered.session.commit.revision === 2)

  const reopenDelivery = open(delivered.session, 'rd-again', 'delivery', { knownEvidence: KNOWN })
  check('⑮ 回执处理完不能再开 delivery 回合', reopenDelivery.ok === false && reopenDelivery.nextAction === 'export')

  const receipt2 = C.attachPlanningReceipt(delivered.session, { id: 'r-2', summary: '第二张回执' }, { knownEvidence: KNOWN })
  const open2 = open(receipt2.session, 'rd-2', 'delivery', { knownEvidence: KNOWN }).session
  const badDelivery = submit(open2, 'rd-2', 'delivery', open2.brief.revision, {
    ops: [{ id: 'f-1', text: '偷改普通行' }],
    learnedCandidates: [{ text: '学习行 2' }],
  }, { knownEvidence: KNOWN })
  check('⑯ delivery 回合带 ops 拒收，回执仍待处理、普通行不变', badDelivery.accepted === false
    && /delivery 回合只能写 learned 行/.test(badDelivery.errors.join(' '))
    && badDelivery.session.brief.rows.find((row) => row.id === 'f-1').text === '有证据的新判断'
    && !badDelivery.session.lastReceipt.processedAt)
  const emptyDelivery = submit(open2, 'rd-2', 'delivery', open2.brief.revision, {}, { knownEvidence: KNOWN })
  check('⑰ 没有 learned 也没有漏项的 delivery 被拒', emptyDelivery.accepted === false
    && /没有 learned 行或审查漏项/.test(emptyDelivery.errors.join(' ')))
  const unknownLearned = submit(open2, 'rd-2', 'delivery', open2.brief.revision, {
    learnedCandidates: [{ text: '学习行', evidence: ['file:missing.ts:9'] }],
  }, { knownEvidence: KNOWN })
  check('⑰b learned 候选的证据口核不到被拒', unknownLearned.accepted === false
    && /learned 候选的证据口核不到/.test(unknownLearned.errors.join(' ')))

  // ── 5. 持久层：requestPlanningGate / recordPlanningReceipt 真落盘 ─────────
  const origResolve = Module._resolveFilename
  Module._resolveFilename = function (request, ...args) {
    if (request === 'electron') return STUB
    return origResolve.call(this, request, ...args)
  }
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-gates-'))
  const TASK = path.join(TMP, 'task-data')
  fs.mkdirSync(path.join(TASK, '现状包'), { recursive: true })
  fs.writeFileSync(path.join(TASK, '现状包', 'demo.md'), '# 现状包 · demo\n\n> 生成于 2026-12-19 14:00\n', 'utf8')
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const sessions = require(path.join(DIST, 'data', 'planningSessions.js'))

  try {
    const ensured = sessions.ensurePlanningControlSession('demo', T0)
    check('⑱ 持久层建会话带 gates=[] / lastReceipt=null / lastDelivery=null',
      ensured.ok === true && Array.isArray(ensured.session.gates) && ensured.session.gates.length === 0
      && ensured.session.lastReceipt === null && ensured.session.lastDelivery === null)

    const requested = sessions.requestPlanningGate('demo', {
      id: 'g-1', node: 'row', question: '这轮要补哪个文件？', expected: 'file', at: T1,
    }, { knownEvidence: KNOWN })
    check('⑲ requestPlanningGate 落盘并让 nextAction 变 gate_round',
      requested.ok === true && requested.nextAction === 'gate_round'
      && requested.session.gates.length === 1, JSON.stringify(requested.errors || requested.error))
    const diskAfterGate = JSON.parse(fs.readFileSync(sessions.planningSessionFilePath('demo'), 'utf8'))
    check('⑲b 磁盘上的会话有开放门禁题', diskAfterGate.gates.length === 1 && diskAfterGate.gates[0].id === 'g-1'
      && diskAfterGate.gates[0].status === 'open')

    const openedGate = sessions.openNextPlanningRound('demo', { roundId: 'rg-1', at: T1 }, { knownEvidence: KNOWN })
    check('⑳ openNextPlanningRound 按 gate_round 开 gate 回合',
      openedGate.ok === true && openedGate.opened === true && openedGate.round && openedGate.round.kind === 'gate',
      JSON.stringify(openedGate.error || ''))
    const submittedGate = sessions.submitPlanningControlRound('demo', {
      roundId: 'rg-1', kind: 'gate', baseRevision: 1, status: 'ok',
      gateAnswers: [{ demandId: 'g-1', answer: '先看 file:demo.md:1', evidence: ['file:demo.md:1'] }],
      at: T1,
    }, { knownEvidence: KNOWN })
    check('⑳b 持久层接收 gate 答案并让下一步回 plan_round', submittedGate.accepted === true
      && submittedGate.session.gates[0].status === 'answered' && submittedGate.nextAction === 'plan_round',
      JSON.stringify(submittedGate.errors))

    const openedPlan = sessions.openNextPlanningRound('demo', { roundId: 'rp-1', at: T1 }, { knownEvidence: KNOWN })
    const planSubmitted = sessions.submitPlanningControlRound('demo', {
      roundId: 'rp-1', kind: 'plan', baseRevision: 1, status: 'ok',
      ops: [{ id: 'f-1', kind: 'fact', text: '控制面真落盘', evidence: ['file:demo.md:1'] }],
    }, { knownEvidence: KNOWN })
    check('㉑ 持久层继续走 plan 回合到可确认', openedPlan.opened === true && planSubmitted.accepted === true
      && planSubmitted.nextAction === 'await_confirm', JSON.stringify(planSubmitted.errors))
    const beforeConfirm = sessions.readStoredPlanningSession('demo')
    const confirmed = C.confirmPlanningSession(beforeConfirm, { knownEvidence: KNOWN }, T2)
    fs.writeFileSync(sessions.planningSessionFilePath('demo'), JSON.stringify(confirmed.session, null, 2) + '\n', 'utf8')
    check('㉑b 会话已确认（测试直接写确认结果，不走模型口）', confirmed.ok === true && confirmed.nextAction === 'export')

    const recorded = sessions.recordPlanningReceipt('demo', {
      id: 'r-1', source: 'task-card', summary: '任务卡交付回执', evidence: ['file:demo.md:1'], at: T2,
    }, { knownEvidence: KNOWN })
    check('㉒ recordPlanningReceipt 落盘并让 nextAction 变 delivery',
      recorded.ok === true && recorded.nextAction === 'delivery'
      && recorded.session.lastReceipt.id === 'r-1', JSON.stringify(recorded.errors || recorded.error))
    const openedDelivery = sessions.openNextPlanningRound('demo', { roundId: 'rd-1', at: T2 }, { knownEvidence: KNOWN })
    check('㉒b openNextPlanningRound 按 delivery 开 delivery 回合',
      openedDelivery.opened === true && openedDelivery.round && openedDelivery.round.kind === 'delivery',
      JSON.stringify(openedDelivery.error || ''))
    const deliveredData = sessions.submitPlanningControlRound('demo', {
      roundId: 'rd-1', kind: 'delivery', baseRevision: 2, status: 'ok',
      learnedCandidates: [{ text: '持久层 learning', evidence: ['file:demo.md:1'] }],
      reviewGaps: ['持久层漏项'], at: T2,
    }, { knownEvidence: KNOWN })
    check('㉓ 持久层接收 delivery 并落 learned 行、回 export', deliveredData.accepted === true
      && deliveredData.nextAction === 'export'
      && deliveredData.session.brief.rows.some((row) => row.kind === 'learned'),
      JSON.stringify(deliveredData.errors))
    const finalDisk = JSON.parse(fs.readFileSync(sessions.planningSessionFilePath('demo'), 'utf8'))
    check('㉓b 磁盘会话含处理过的回执、learned 行与漏项',
      finalDisk.lastReceipt.processedAt === T2 && finalDisk.lastDelivery.reviewGaps[0] === '持久层漏项'
      && finalDisk.brief.rows.some((row) => row.kind === 'learned'))

    const tools = require(path.join(DIST, 'mcp', 'tools.js'))
    const submitTool = tools.MCP_TOOLS.find((tool) => tool.name === 'planning_round_submit')
    const props = (submitTool && submitTool.inputSchema && submitTool.inputSchema.properties) || {}
    check('㉔ MCP planning_round_submit 收 gate/delivery 与 gate_answers / learned_candidates / review_gaps',
      !!submitTool && ['plan', 'pack', 'gate', 'delivery'].every((kind) => props.kind && props.kind.enum.includes(kind))
      && !!props.gate_answers && !!props.learned_candidates && !!props.review_gaps)
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
    Module._resolveFilename = origResolve
  }
} catch (error) {
  fail++
  failures.push('exception: ' + (error && error.stack || error))
  console.error('FAIL  exception →', error && error.stack || error)
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((item) => console.log('  · ' + item))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
