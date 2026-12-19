#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · 导出回执 → delivery（2026-12-19）
 *
 * 钉住：导出的施工任务卡走到待验收 / 完成 → 自动生成回执（经 tasks 状态钩子）；
 * 上一张回执还没走 delivery 时新回执排队不覆盖；delivery 回合消费第一张后自动接上队列下一张；
 * 同一张卡重复发回执不会重复入账；没有规划标记的普通任务卡不产生回执。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-delivery.cjs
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-delivery-'))
const TASK = path.join(TMP, 'task-data')
const PACK_DIR = path.join(TASK, '现状包')
const SESSION_DIR = path.join(TASK, '规划会话')
fs.mkdirSync(PACK_DIR, { recursive: true })
fs.mkdirSync(SESSION_DIR, { recursive: true })
fs.writeFileSync(path.join(TMP, 'demo.md'), '# demo\n\nline one\nline two\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'demo.md'), '# 现状包 · demo\n\n> 生成于 2026-12-19 11:20\n\n- 回执夹具\n', 'utf8')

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
  const tasks = require(path.join(DIST, 'data', 'tasks.js'))
  const sessions = require(path.join(DIST, 'data', 'planningSessions.js'))

  const uninstall = sessions.installPlanningReceiptHook()

  // 建会话 → 落两片 → 用户确认 → 导出两张施工卡
  let r = call(tools, 'planning_round_open', { project: 'demo' })
  const round1 = r.json && r.json.round
  const submit = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: round1 && round1.id, kind: 'plan', base_revision: 1, status: 'ok',
    ops: [
      { id: 's-1', kind: 'slice', text: '切片一：能验收', evidence: ['file:demo.md#L1'] },
      { id: 's-2', kind: 'slice', text: '切片二：文档可读', evidence: ['file:demo.md#L1'] },
    ],
    summary: '落两片',
  })
  const confirm = call(tools, 'planning_user_confirm', { project: 'demo' })
  const exported = call(tools, 'planning_export', { project: 'demo', at: '2026-12-19T11:21:00.000Z' })
  const taskIds = (exported.json && exported.json.taskIds) || []
  check('① 准备：两片导出成两张施工任务卡',
    submit.json && submit.json.accepted === true && confirm.json && confirm.json.ok === true
      && exported.json && exported.json.ok === true && taskIds.length === 2, exported.raw.slice(0, 400))

  // 第一张卡走到待验收 → 自动回执 → delivery
  const t1 = tasks.moveStatus(String(taskIds[0]), '待验收')
  const afterFirst = call(tools, 'planning_session_get', { project: 'demo' })
  check('② 任务卡到待验收 → 自动挂上执行回执，nextAction 变 delivery',
    !!t1 && afterFirst.json && afterFirst.json.nextAction === 'delivery'
      && afterFirst.json.pendingReceipt === true
      && afterFirst.json.session.lastReceipt && afterFirst.json.session.lastReceipt.id === 'task:' + taskIds[0]
      && String(afterFirst.json.session.lastReceipt.processedAt || '') === '',
    afterFirst.raw.slice(0, 500))

  // 同一张卡再发一次回执：不重复入账
  const dup = sessions.ingestPlanningReceiptFromTask(tasks.readTask(String(taskIds[0])), '完成')
  check('③ 同一张卡再次触发不重复入账（skipped）',
    dup && dup.ok === true && dup.added === 0 && dup.skipped === true, JSON.stringify(dup))

  // 第二张卡在回执未处理时到待验收 → 排队，不覆盖第一张
  const t2 = tasks.moveStatus(String(taskIds[1]), '待验收')
  const beforeDelivery = call(tools, 'planning_session_get', { project: 'demo' })
  const queue1 = beforeDelivery.json && beforeDelivery.json.session.receiptQueue || []
  check('④ 第二张卡完成时上一张回执未处理 → 进队列不覆盖',
    !!t2 && beforeDelivery.json && beforeDelivery.json.nextAction === 'delivery'
      && queue1.length === 1 && queue1[0].id === 'task:' + taskIds[1]
      && beforeDelivery.json.session.lastReceipt.id === 'task:' + taskIds[0]
      && beforeDelivery.json.session.handledReceiptIds.length === 2,
    JSON.stringify({ queue: queue1.map((x) => x.id), last: beforeDelivery.json && beforeDelivery.json.session.lastReceipt.id }))

  // 开 delivery 回合 → 提交 learned / gaps → 第一张回执处理，第二张自动接上
  let st = call(tools, 'planning_session_get', { project: 'demo' })
  const base1 = st.json.briefRevision
  let dr = call(tools, 'planning_round_open', { project: 'demo' })
  const deliveryRound1 = dr.json && dr.json.round
  const dsubmit1 = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: deliveryRound1 && deliveryRound1.id, kind: 'delivery',
    base_revision: base1, status: 'ok',
    learned_candidates: [{ text: '这次执行暴露了回执队列', evidence: ['file:demo.md#L1'] }],
    review_gaps: ['队列换位时要看漏项'],
    at: '2026-12-19T11:22:00.000Z',
  })
  check('⑤ delivery 回合接受第一张回执，learned / 漏项落账',
    dr.json && dr.json.opened === true && deliveryRound1 && deliveryRound1.kind === 'delivery'
      && dsubmit1.json && dsubmit1.json.accepted === true, dsubmit1.raw.slice(0, 500))
  check('⑤b 第一张回执标记已处理，第二张自动接上且 nextAction 仍是 delivery',
    dsubmit1.json && dsubmit1.json.nextAction === 'delivery'
      && dsubmit1.json.session.lastDelivery && dsubmit1.json.session.lastDelivery.receiptId === 'task:' + taskIds[0]
      && dsubmit1.json.session.lastReceipt && dsubmit1.json.session.lastReceipt.id === 'task:' + taskIds[1]
      && String(dsubmit1.json.session.lastReceipt.processedAt || '') === ''
      && (Array.isArray(dsubmit1.json.session.receiptQueue) ? dsubmit1.json.session.receiptQueue.length : 0) === 0,
    dsubmit1.raw.slice(0, 700))

  // 处理第二张回执 → 回 export
  st = call(tools, 'planning_session_get', { project: 'demo' })
  const base2 = st.json.briefRevision
  dr = call(tools, 'planning_round_open', { project: 'demo' })
  const deliveryRound2 = dr.json && dr.json.round
  const dsubmit2 = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: deliveryRound2 && deliveryRound2.id, kind: 'delivery',
    base_revision: base2, status: 'ok',
    learned_candidates: [{ text: '第二张卡的回执也进来了', evidence: ['file:demo.md#L1'] }],
    review_gaps: ['没有更多漏项'],
    at: '2026-12-19T11:23:00.000Z',
  })
  check('⑥ 第二张 delivery 处理后 lastReceipt 已处理、nextAction 回 export',
    dr.json && dr.json.opened === true && deliveryRound2 && deliveryRound2.kind === 'delivery'
      && dsubmit2.json && dsubmit2.json.accepted === true
      && dsubmit2.json.nextAction === 'export'
      && String(dsubmit2.json.session.lastReceipt.processedAt || '') !== ''
      && dsubmit2.json.session.lastDelivery.receiptId === 'task:' + taskIds[1],
    dsubmit2.raw.slice(0, 700))
  const learnedRows = (dsubmit2.json && dsubmit2.json.session.brief.rows || []).filter((row) => row.kind === 'learned')
  check('⑥b 两条 delivery 学到的行都在账本里，未改决策 / 记忆',
    learnedRows.length === 2 && learnedRows.some((row) => /回执队列/.test(row.text))
      && learnedRows.some((row) => /第二张卡/.test(row.text)),
    JSON.stringify(learnedRows.map((r) => r.text)))

  // 普通任务卡（无规划标记）走到待验收 → 不产生回执
  const ordinary = tasks.readTask(String(taskIds[0]))
  const plainTask = tasks.createTask({
    title: '普通任务卡', project: 'demo', status: '待办', priority: '中', tags: ['普通'],
    body: '# 普通任务卡\n\n不带规划标记\n',
  })
  const beforePlain = call(tools, 'planning_session_get', { project: 'demo' })
  tasks.moveStatus(String(plainTask.id), '待验收')
  const afterPlain = call(tools, 'planning_session_get', { project: 'demo' })
  check('⑦ 没有 [规划会话:…] 标记的普通任务卡不产生回执',
    !!ordinary && beforePlain.json.session.lastReceipt.id === afterPlain.json.session.lastReceipt.id
      && afterPlain.json.nextAction === 'export',
    afterPlain.raw.slice(0, 300))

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
