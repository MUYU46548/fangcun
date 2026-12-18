#!/usr/bin/env node
/**
 * 规划控制面状态机 · 第一刀断言（2026-12-18 · 卡 8924cfdf）
 *
 * 只验纯状态机，不启 Electron、不连 DSH、不读项目数据：
 *   · 没开回合 / 没提交回合，状态不前进；
 *   · 无新证据改口、无进展回合、两轮无进展 blocked；
 *   · 红行 / 依赖未答 / 未答想要阻断确认；
 *   · 用户改行优先，在途回合 baseRevision 过期；
 *   · 确认只能通过用户入口，且硬条件必须全过；
 *   · 用户问题一次只给一个，同一回合最多收一个候选；
 *   · pack 过期不能开 plan 回合。
 *
 * 运行（仓库根）：cd desktop && npm run build，然后 node scripts/test/e2e-planning-control.cjs
 */
const path = require('path')

const REPO = path.resolve(__dirname, '../..')
const C = require(path.join(REPO, 'desktop', 'dist', 'shared', 'planningControl.js'))

const T0 = '2026-12-18T00:00:00.000Z'
const T1 = '2026-12-18T00:01:00.000Z'
const T2 = '2026-12-18T00:02:00.000Z'
const PACK = { digest: 'pack-1', repoHead: '50759ec' }
const KNOWN_A = ['file:a.ts:1']
const KNOWN_AB = ['file:a.ts:1', 'file:b.ts:2']
const KNOWN_OK = ['file:ok.ts:1']

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

function session(id, rows, opts = {}) {
  return C.createPlanningSession({
    id,
    project: 'demo',
    pack: opts.pack === undefined ? PACK : opts.pack,
    rows: rows || [],
    at: T0,
  })
}

function openPlan(s, id, context = { knownEvidence: KNOWN_A }) {
  return C.openPlanningRound(s, { id, kind: 'plan', at: T1 }, context)
}

function submitPlan(s, roundId, baseRevision, ops, context = { knownEvidence: KNOWN_A }, extra = {}) {
  return C.submitPlanningRound(s, {
    roundId,
    kind: 'plan',
    baseRevision,
    status: 'ok',
    ops: ops || [],
    at: T1,
    ...extra,
  }, context)
}

const baseRow = { id: 'f-1', kind: 'fact', text: '原判断', evidence: ['file:a.ts:1'] }

try {
  // ── 1. 开回合不推进账本；未提交不能确认 ─────────────────────────────────
  const s0 = session('s0', [{ ...baseRow, evidence: [...baseRow.evidence] }])
  const ev0 = C.evaluatePlanningBrief(s0, { knownEvidence: KNOWN_A })
  check('初始账本可以走到可确认状态（但还没有计划回合）', ev0.canConfirm === true)
  check('新会话第一步是 plan_round', C.nextPlanningAction(s0, { knownEvidence: KNOWN_A }) === 'plan_round')
  const o0 = openPlan(s0, 'r0')
  check('可以开 plan 回合', o0.ok === true && o0.roundId === 'r0' && o0.session.round && o0.session.round.id === 'r0')
  check('开回合不改 brief 修订', o0.session.brief.revision === 1)
  check('开回合后下一步 await_round', C.nextPlanningAction(o0.session, { knownEvidence: KNOWN_A }) === 'await_round')
  const c0 = C.confirmPlanningSession(o0.session, { knownEvidence: KNOWN_A }, T1)
  check('在途回合阻止确认', c0.ok === false && !c0.session.commit)
  check('原会话对象没有被改（开回合返回新对象）', s0.round === null && s0.brief.revision === 1)
  const o0b = C.openPlanningRound(o0.session, { id: 'r0b', kind: 'plan', at: T1 }, { knownEvidence: KNOWN_A })
  check('有在途回合时不能再开一个', o0b.ok === false)

  // ── 2. 无新证据改口：拒收，不改账本 ──────────────────────────────────────
  const sNoNew = session('s-nonew', [{ ...baseRow, evidence: [...baseRow.evidence] }])
  const oNoNew = openPlan(sNoNew, 'r-nonew')
  const noNew = submitPlan(oNoNew.session, 'r-nonew', oNoNew.session.brief.revision, [
    { id: 'f-1', text: '没有新证据的改口', evidence: ['file:a.ts:1'] },
  ], { knownEvidence: KNOWN_A })
  check('无新证据改口被拒收', noNew.accepted === false && noNew.session.brief.revision === 1)
  check('无新证据改口保留原行', noNew.session.brief.rows[0].text === '原判断')
  check('无新证据改口后回合关闭', noNew.session.round === null && noNew.session.rounds.length === 1)
  check('无证据改口的拒收记了无进展', noNew.session.noProgressStreak === 1)
  check('无证据改口的错误提到证据口', /新的证据口/.test(noNew.errors.join(' ')), noNew.errors.join(' '))

  // ── 3. 带新证据改口：接受、可确认；确认后 export ─────────────────────────
  const sFresh = session('s-fresh', [{ ...baseRow, evidence: [...baseRow.evidence] }])
  const oFresh = openPlan(sFresh, 'r-fresh', { knownEvidence: KNOWN_AB })
  const fresh = submitPlan(oFresh.session, 'r-fresh', oFresh.session.brief.revision, [
    { id: 'f-1', text: '有证据的新判断', evidence: ['file:a.ts:1', 'file:b.ts:2'] },
  ], { knownEvidence: KNOWN_AB })
  check('带新证据的改口被接受', fresh.accepted === true && fresh.session.brief.revision === 2)
  check('接受后新行文本/证据写入账本', fresh.session.brief.rows[0].text === '有证据的新判断'
    && fresh.session.brief.rows[0].evidence.includes('file:b.ts:2'))
  check('接受后记录 accepted 回合', fresh.session.rounds.length === 1 && fresh.session.rounds[0].accepted === true)
  check('接受后下一步 await_confirm', fresh.nextAction === 'await_confirm')
  check('提交回合不能写 commit（确认前为空）', fresh.session.commit === null)
  const confirmed = C.confirmPlanningSession(fresh.session, { knownEvidence: KNOWN_AB }, T2)
  check('用户确认写 commit', confirmed.ok === true && confirmed.session.state === 'committed'
    && confirmed.session.commit && confirmed.session.commit.revision === 2 && confirmed.session.commit.by === 'user')
  check('确认后下一步 export', confirmed.nextAction === 'export')
  const confirmedAgain = C.confirmPlanningSession(confirmed.session, { knownEvidence: KNOWN_AB }, T2)
  check('同一个会话不能确认两次', confirmedAgain.ok === false)

  // ── 4. 红行阻断确认 ─────────────────────────────────────────────────────
  const sRed = session('s-red', [
    { id: 'f-red', kind: 'fact', text: '引用了核不到的证据', evidence: ['file:missing.ts:9'] },
  ])
  const oRed = openPlan(sRed, 'r-red', { knownEvidence: KNOWN_OK })
  const redAccepted = submitPlan(oRed.session, 'r-red', oRed.session.brief.revision, [
    { id: 'f-ok', kind: 'fact', text: '有已核证据的新事实', evidence: ['file:ok.ts:1'] },
  ], { knownEvidence: KNOWN_OK })
  check('有进展的回合可以接受（即使账本里另有红行）', redAccepted.accepted === true)
  const redEval = C.evaluatePlanningBrief(redAccepted.session, { knownEvidence: KNOWN_OK })
  const redRow = redEval.rows.find((item) => item.row.id === 'f-red')
  check('核不到证据的行被算成 red', redRow && redRow.state === 'red', redRow && redRow.state)
  check('红行使下一步退回 plan_round', redAccepted.nextAction === 'plan_round')
  const redConfirm = C.confirmPlanningSession(redAccepted.session, { knownEvidence: KNOWN_OK }, T2)
  check('有红行时不能确认', redConfirm.ok === false && !redConfirm.session.commit)

  // ── 5. 依赖未答想要 / 用户一次只答一个 ───────────────────────────────────
  const sDep = session('s-dep', [
    { id: 'w-dep', kind: 'want', text: '要做什么？', question: '要做什么？' },
    { id: 'f-dep', kind: 'fact', text: '这条依赖想要的答案', evidence: ['file:a.ts:1'], dependsOn: ['w-dep'] },
  ])
  const depEval = C.evaluatePlanningBrief(sDep, { knownEvidence: KNOWN_A })
  const depRow = depEval.rows.find((item) => item.row.id === 'f-dep')
  check('依赖未答想要的行被算成 waiting', depRow && depRow.state === 'waiting', depRow && depRow.state)
  check('未答想要时只对外给一个问题', depEval.openWants.length === 1
    && C.selectUserQuestion(sDep, { knownEvidence: KNOWN_A })?.rowId === 'w-dep')
  const depConfirm = C.confirmPlanningSession(sDep, { knownEvidence: KNOWN_A }, T2)
  check('有未答想要时不能确认', depConfirm.ok === false)
  const answered = C.answerOpenWant(sDep, 'w-dep', '就做这个', T1)
  check('用户可以回答想要，不需要模型证据', answered.ok === true
    && answered.session.brief.rows.find((row) => row.id === 'w-dep')?.answer === '就做这个')
  const depAfter = C.evaluatePlanningBrief(answered.session, { knownEvidence: KNOWN_A })
  check('答完想要后依赖行解除 waiting', depAfter.rows.find((item) => item.row.id === 'f-dep')?.state === 'valid')
  check('答完想要后下一步 plan_round（还没走过计划回合）',
    C.nextPlanningAction(answered.session, { knownEvidence: KNOWN_A }) === 'plan_round')

  // ── 6. 多想要只给一个；一回合两个用户问题候选被拒 ────────────────────────
  const sTwo = session('s-two', [
    { id: 'w-a', kind: 'want', text: '问题 A' },
    { id: 'w-b', kind: 'want', text: '问题 B' },
  ])
  const twoEval = C.evaluatePlanningBrief(sTwo, { knownEvidence: KNOWN_A })
  check('两个未答想要都会留在账本里', twoEval.openWants.length === 2)
  check('对外只选第一个用户问题', C.selectUserQuestion(sTwo, { knownEvidence: KNOWN_A })?.rowId === 'w-a')
  const oBlockedByWant = openPlan(sTwo, 'r-two', { knownEvidence: KNOWN_A })
  check('ask_user 步骤不允许再开模型回合', oBlockedByWant.ok === false)
  const answeredOne = C.answerOpenWant(sTwo, 'w-a', '先做 A', T1)
  check('答掉一个想要后第二个才成为对外问题',
    C.selectUserQuestion(answeredOne.session, { knownEvidence: KNOWN_A })?.rowId === 'w-b')

  const sCand = session('s-cand', [{ ...baseRow, evidence: [...baseRow.evidence] }])
  const oCand = openPlan(sCand, 'r-cand', { knownEvidence: KNOWN_AB })
  const cand = submitPlan(oCand.session, 'r-cand', oCand.session.brief.revision, [
    { id: 'f-1', text: '新判断', evidence: ['file:a.ts:1', 'file:b.ts:2'] },
  ], { knownEvidence: KNOWN_AB }, {
    userQuestionCandidates: [{ rowId: 'w-a' }, { rowId: 'w-b' }],
  })
  check('一回合两个用户问题候选被拒', cand.accepted === false && cand.session.brief.revision === 1)
  check('两个候选的拒收提到最多一个', /最多只收一个/.test(cand.errors.join(' ')), cand.errors.join(' '))

  // ── 7. 用户改行优先：在途回合 baseRevision 过期 ──────────────────────────
  const sEdit = session('s-edit', [{ ...baseRow, evidence: [...baseRow.evidence] }])
  const oEdit = openPlan(sEdit, 'r-edit')
  const userEdit = C.applyUserBriefEdit(oEdit.session, {
    id: 'f-1', text: '用户直接改的判断', evidence: ['file:a.ts:1'],
  }, T1)
  check('用户可以直接改行，不需要新证据', userEdit.ok === true && userEdit.session.brief.revision === 2)
  check('用户改行不关闭在途回合', userEdit.session.round && userEdit.session.round.id === 'r-edit')
  const stale = submitPlan(userEdit.session, 'r-edit', 1, [
    { id: 'f-1', text: '模型改的判断', evidence: ['file:a.ts:1', 'file:b.ts:2'] },
  ], { knownEvidence: KNOWN_AB })
  check('在途回合 baseRevision 过期被拒', stale.accepted === false)
  check('用户改动没有被模型覆盖', stale.session.brief.rows[0].text === '用户直接改的判断')
  check('过期回合关闭并写明原因', stale.session.round === null && /过期/.test(stale.errors.join(' ')), stale.errors.join(' '))

  // ── 8. pack 先行 ────────────────────────────────────────────────────────
  const sPack = session('s-pack', [], { pack: null })
  check('没有 pack 时下一步 refresh_pack', C.nextPlanningAction(sPack) === 'refresh_pack')
  const oNoPack = openPlan(sPack, 'r-nopack')
  check('没有 pack 不允许开 plan 回合', oNoPack.ok === false)
  const oPack = C.openPlanningRound(sPack, { id: 'r-pack', kind: 'pack', at: T1 })
  check('没有 pack 可以开 pack 回合', oPack.ok === true)
  const packDone = C.submitPlanningRound(oPack.session, {
    roundId: 'r-pack', kind: 'pack', baseRevision: 1, status: 'ok', pack: PACK, at: T1,
  })
  check('pack 回合接受且下一步 plan_round', packDone.accepted === true && packDone.nextAction === 'plan_round')
  check('pack 回合不改 brief 修订', packDone.session.brief.revision === 1)

  // ── 9. 连续两轮无进展 → blocked；可用户恢复 ─────────────────────────────
  const sStall = session('s-stall', [])
  const oStall1 = openPlan(sStall, 'r-stall-1')
  const stall1 = submitPlan(oStall1.session, 'r-stall-1', oStall1.session.brief.revision, [])
  check('空回合没有进展被拒收', stall1.accepted === false && stall1.session.noProgressStreak === 1)
  check('一轮无进展后仍可继续', stall1.session.state === 'active' && stall1.nextAction === 'plan_round')
  const oStall2 = openPlan(stall1.session, 'r-stall-2')
  const stall2 = submitPlan(oStall2.session, 'r-stall-2', oStall2.session.brief.revision, [])
  check('连续两轮无进展进入 blocked', stall2.accepted === false && stall2.session.state === 'blocked'
    && stall2.session.noProgressStreak === 2)
  check('blocked 后下一步 blocked', stall2.nextAction === 'blocked')
  const oStall3 = openPlan(stall2.session, 'r-stall-3')
  check('blocked 后不能再开回合', oStall3.ok === false)
  const stallConfirm = C.confirmPlanningSession(stall2.session, { knownEvidence: KNOWN_A }, T2)
  check('blocked 时不能确认', stallConfirm.ok === false && !stallConfirm.session.commit)
  const resumed = C.resumePlanningSession(stall2.session, T2)
  check('用户可以恢复 blocked 会话', resumed.ok === true && resumed.session.state === 'active')

  // ── 10. 原子性：同一个行在同一回合第二次改口没有新证据，整回合不能半写 ──────
  const sAtomic = session('s-atomic', [{ ...baseRow, evidence: [...baseRow.evidence] }])
  const oAtomic = openPlan(sAtomic, 'r-atomic', { knownEvidence: KNOWN_AB })
  const atomic = submitPlan(oAtomic.session, 'r-atomic', oAtomic.session.brief.revision, [
    { id: 'f-1', text: '改口一', evidence: ['file:a.ts:1', 'file:b.ts:2'] },
    { id: 'f-1', text: '改口二', evidence: ['file:a.ts:1', 'file:b.ts:2'] },
  ], { knownEvidence: KNOWN_AB })
  check('同一回合第二次改口没有新证据：整回合不能半写', atomic.accepted === false
    && atomic.session.brief.rows[0].text === '原判断' && atomic.session.brief.rows.length === 1)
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
