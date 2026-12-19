#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · 全链路离线 e2e（2026-12-19）
 *
 * 一条线串起：现况包 intake → plan 回合（want + slice + 坏证据）→ 自动 row 门禁题
 * → 用户回答想要 → gate 回合补证 → 用户确认 → 导出施工卡 → 任务卡到待验收
 * → 自动执行回执 → delivery 回合 learned 行 / 漏项 → 再导出幂等。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-full-flow.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-full-flow-'))
const TASK = path.join(TMP, 'task-data')
const PACK_DIR = path.join(TASK, '现状包')
const SESSION_DIR = path.join(TASK, '规划会话')
fs.mkdirSync(PACK_DIR, { recursive: true })
fs.mkdirSync(SESSION_DIR, { recursive: true })
fs.writeFileSync(path.join(TMP, 'demo.md'), '# demo\n\nline one\nline two\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'demo.md'), '# 现状包 · demo\n\n> 生成于 2026-12-19 12:30\n\n- 全链路夹具\n', 'utf8')

function call(tools, name, args) {
  const out = tools.handleMCPToolCall(name, args)
  const raw = String(out && out.content && out.content[0] && out.content[0].text || '')
  let json = null
  try { json = JSON.parse(raw) } catch { /* leave null */ }
  return { out, raw, json }
}

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const tools = require(path.join(DIST, 'mcp', 'tools.js'))
  const sessions = require(path.join(DIST, 'data', 'planningSessions.js'))
  const tasks = require(path.join(DIST, 'data', 'tasks.js'))
  const uninstall = sessions.installPlanningReceiptHook()

  // 1. 开 plan 回合；坏证据行产生自动门禁题；open want 优先让 nextAction=ask_user
  let r = call(tools, 'planning_round_open', { project: 'demo', focus: '全链路走一遍' })
  let round = r.json && r.json.round
  const planSubmit = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: round && round.id, kind: 'plan', base_revision: 1, status: 'ok',
    ops: [
      { id: 'w-1', kind: 'want', text: '先定最小成品', question: '先定最小成品是哪个？' },
      { id: 's-1', kind: 'slice', text: '切片一：控制台显示下一步', evidence: ['file:demo.md#L1'] },
      { id: 'bad-1', kind: 'fact', text: '引用了不存在的文件', evidence: ['file:missing.md#L1'] },
    ],
    summary: '落 want / slice / 坏证据行',
    at: '2026-12-19T12:31:00.000Z',
  })
  check('① plan 回合被接受；有 open want 时 nextAction=ask_user',
    r.json && r.json.opened === true && planSubmit.json && planSubmit.json.accepted === true
      && planSubmit.json.nextAction === 'ask_user' && planSubmit.json.selectedQuestion
      && planSubmit.json.selectedQuestion.rowId === 'w-1',
    planSubmit.raw.slice(0, 400))
  const gatesAfterPlan = (planSubmit.json && planSubmit.json.session && planSubmit.json.session.gates) || []
  check('①b 坏证据行自动产生 row 门禁题（先排在用户问题后）',
    gatesAfterPlan.length === 1 && gatesAfterPlan[0].rowId === 'bad-1'
      && gatesAfterPlan[0].node === 'row' && gatesAfterPlan[0].status === 'open',
    JSON.stringify(gatesAfterPlan))

  // 2. 用户直接回答想要（走用户动作口）
  const answered = call(tools, 'planning_user_answer', {
    project: 'demo', row_id: 'w-1', answer: '先做控制台的最小下一步',
    at: '2026-12-19T12:32:00.000Z',
  })
  check('② 用户回答想要后，下一步转 gate_round（自动门禁题）',
    answered.json && answered.json.ok === true && answered.json.nextAction === 'gate_round',
    answered.raw.slice(0, 300))

  // 3. 开 gate 回合，补可核证据
  const openGate = call(tools, 'planning_round_open', { project: 'demo' })
  const gateRound = openGate.json && openGate.json.round
  check('③ gate 回合被打开（不是 plan 回合）',
    openGate.json && openGate.json.opened === true && gateRound && gateRound.kind === 'gate',
    openGate.raw.slice(0, 300))
  const gate = ((openGate.json && openGate.json.session && openGate.json.session.gates) || [])
    .find((g) => g.rowId === 'bad-1' && g.status === 'open')
  const gateSubmit = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: gateRound && gateRound.id, kind: 'gate',
    base_revision: gateRound && gateRound.baseRevision, status: 'ok',
    gate_answers: [{ demandId: gate && gate.id, answer: '补文件第 1 行证据', evidence: ['file:demo.md#L1'] }],
    summary: '补证',
    at: '2026-12-19T12:33:00.000Z',
  })
  check('③b gate 回答被接受，红行解除并进入 await_confirm',
    gateSubmit.json && gateSubmit.json.accepted === true && gateSubmit.json.canConfirm === true
      && gateSubmit.json.nextAction === 'await_confirm',
    gateSubmit.raw.slice(0, 400))

  // 4. 用户确认（只有用户能写 commit）
  const confirmed = call(tools, 'planning_user_confirm', { project: 'demo', at: '2026-12-19T12:34:00.000Z' })
  check('④ 用户确认后 state=committed、nextAction=export',
    confirmed.json && confirmed.json.ok === true && confirmed.json.session.state === 'committed'
      && confirmed.json.nextAction === 'export', confirmed.raw.slice(0, 300))

  // 5. 导出施工卡（只把 slice 行转卡）
  const exported = call(tools, 'planning_export', { project: 'demo', at: '2026-12-19T12:35:00.000Z' })
  const taskIds = (exported.json && exported.json.taskIds) || []
  check('⑤ 导出成功：一张 slice 施工卡，rowIds 只有 s-1',
    exported.json && exported.json.ok === true && taskIds.length === 1
      && exported.json.rowIds && exported.json.rowIds.join(',') === 's-1',
    exported.raw.slice(0, 400))

  // 6. 任务卡走到待验收 → 自动执行回执 → delivery
  const moved = tasks.moveStatus(String(taskIds[0]), '待验收')
  const afterMove = call(tools, 'planning_session_get', { project: 'demo' })
  check('⑥ 任务卡到待验收后自动生成执行回执，nextAction=delivery',
    !!moved && afterMove.json && afterMove.json.nextAction === 'delivery'
      && afterMove.json.pendingReceipt === true
      && afterMove.json.session.lastReceipt && afterMove.json.session.lastReceipt.id === 'task:' + taskIds[0],
    afterMove.raw.slice(0, 400))

  // 7. delivery 回合写 learned 行与漏项
  const openDelivery = call(tools, 'planning_round_open', { project: 'demo' })
  const deliveryRound = openDelivery.json && openDelivery.json.round
  const deliverySubmit = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: deliveryRound && deliveryRound.id, kind: 'delivery',
    base_revision: deliveryRound && deliveryRound.baseRevision, status: 'ok',
    learned_candidates: [{ text: '全链路打通：回执进 learned', evidence: ['file:demo.md#L2'] }],
    review_gaps: ['下一轮检查控制台提示'],
    summary: '处理执行回执',
    at: '2026-12-19T12:36:00.000Z',
  })
  const learnedRows = ((deliverySubmit.json && deliverySubmit.json.session && deliverySubmit.json.session.brief.rows) || [])
    .filter((row) => row.kind === 'learned')
  check('⑦ delivery 回合被接受，learned 行 / 漏项落账，回执已处理、nextAction 回 export',
    openDelivery.json && openDelivery.json.opened === true && deliveryRound && deliveryRound.kind === 'delivery'
      && deliverySubmit.json && deliverySubmit.json.accepted === true
      && deliverySubmit.json.nextAction === 'export'
      && learnedRows.length === 1 && learnedRows[0].text.includes('回执进 learned')
      && String(deliverySubmit.json.session.lastReceipt.processedAt || '') !== ''
      && deliverySubmit.json.session.lastDelivery.reviewGaps[0] === '下一轮检查控制台提示',
    deliverySubmit.raw.slice(0, 700))

  // 8. 再次导出幂等
  const again = call(tools, 'planning_export', { project: 'demo' })
  check('⑧ 再次导出幂等：沿用同一张施工卡',
    again.json && again.json.ok === true && again.json.existed === true
      && again.json.taskIds && again.json.taskIds.join(',') === taskIds.join(','),
    again.raw.slice(0, 300))

  if (typeof uninstall === 'function') uninstall()
} catch (error) {
  fail++
  failures.push('exception: ' + (error && error.stack || error))
  console.error('FAIL  exception →', error && error.stack || error)
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
Module._resolveFilename = origResolve

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((item) => console.log('  · ' + item))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
