#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · 导出首版（2026-12-19 · 卡 b9ae5c7c）
 *
 * 钉住：未确认不能导出；无 slice 不能导出空结果；确认后导出把 slice 转成任务卡
 * （标记 [规划会话:<项目>] / [规划行:<行id>] / 证据口）；重复导出幂等不重复建卡。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-export.cjs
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-export-'))
const TASK = path.join(TMP, 'task-data')
const PACK_DIR = path.join(TASK, '现状包')
const SESSION_DIR = path.join(TASK, '规划会话')
fs.mkdirSync(PACK_DIR, { recursive: true })
fs.mkdirSync(SESSION_DIR, { recursive: true })
fs.writeFileSync(path.join(TMP, 'demo.md'), '# demo\n\nline one\nline two\n', 'utf8')
for (const pid of ['demo', 'noslice']) {
  fs.writeFileSync(path.join(PACK_DIR, pid + '.md'), '# 现状包 · ' + pid + '\n\n> 生成于 2026-12-19 10:30\n\n- 导出夹具\n', 'utf8')
}

function call(tools, name, args) {
  const out = tools.handleMCPToolCall(name, args)
  const raw = String(out && out.content && out.content[0] && out.content[0].text || '')
  let json = null
  try { json = JSON.parse(raw) } catch { /* leave null */ }
  return { out, raw, json }
}
function exportCards(data) {
  data.invalidateTaskCache()
  return data.loadAllTasksRaw('all').filter((t) => String(t.body || '').includes('[规划会话:demo]'))
}

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const tools = require(path.join(DIST, 'mcp', 'tools.js'))
  const wg = require(path.join(DIST, 'mcp', 'writeGate.js'))

  check('① planning_export 已登记（内部写口）',
    tools.MCP_TOOLS.some((tool) => tool.name === 'planning_export') && wg.tierOf('planning_export') === 'write')

  // 正常会话：先落 slice 行，再确认，再导出
  let r = call(tools, 'planning_round_open', { project: 'demo' })
  const round1 = r.json && r.json.round
  check('② demo 开 plan 回合', r.json && r.json.opened === true && round1 && round1.kind === 'plan', r.raw.slice(0, 300))
  const submit = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: round1 && round1.id, kind: 'plan', base_revision: 1, status: 'ok',
    ops: [
      { id: 's-1', kind: 'slice', text: '交付物切片一：看板能验收', evidence: ['file:demo.md#L1'] },
      { id: 's-2', kind: 'slice', text: '交付物切片二：文档能读', evidence: ['file:demo.md#L2'], dependsOn: ['s-1'] },
      { id: 'f-1', kind: 'fact', text: '有一条事实', evidence: ['file:demo.md#L1'] },
    ],
    summary: '落两条切片',
  })
  check('③ 带 slice 的回合被接受到 await_confirm', submit.json && submit.json.accepted === true
    && submit.json.nextAction === 'await_confirm' && submit.json.canConfirm === true, submit.raw.slice(0, 400))

  const early = call(tools, 'planning_export', { project: 'demo' })
  check('④ 用户确认前导出被拒，不建卡', early.json && early.json.ok === false
    && /不能导出|还没确认/.test(String((early.json.errors || []).join(' ')))
    && exportCards(data).length === 0, early.raw.slice(0, 300))

  const confirm = call(tools, 'planning_user_confirm', { project: 'demo', at: '2026-12-19T10:31:00.000Z' })
  check('⑤ 用户确认后进入 export', confirm.json && confirm.json.ok === true
    && confirm.json.session.state === 'committed' && confirm.json.nextAction === 'export', confirm.raw.slice(0, 300))

  const exported = call(tools, 'planning_export', { project: 'demo', at: '2026-12-19T10:32:00.000Z' })
  check('⑥ 确认后导出成功，两条 slice 各建一张卡',
    exported.json && exported.json.ok === true
      && Array.isArray(exported.json.taskIds) && exported.json.taskIds.length === 2
      && exported.json.rowIds && exported.json.rowIds.join(',') === 's-1,s-2'
      && exported.json.existed === false, exported.raw.slice(0, 500))

  const cards = exportCards(data)
  const card1 = cards.find((t) => String(t.body || '').includes('[规划行:s-1]'))
  const card2 = cards.find((t) => String(t.body || '').includes('[规划行:s-2]'))
  check('⑦ 任务卡真落在 task-data，带规划会话 / 规划行标记与证据口',
    cards.length === 2 && card1 && card2
      && String(card1.fm.project || '') === 'demo'
      && String(card1.fm.status || '') === '待办'
      && String(card1.body || '').includes('file:demo.md#L1')
      && String(card2.body || '').includes('- s-1'),
    JSON.stringify({ count: cards.length, c1: card1 && card1.id, c2: card2 && card2.id }))
  check('⑦b 卡标题是施工：<切片文本> 且两个 id 与导出回报一致',
    String(card1.fm.title || '').startsWith('施工：交付物切片一')
      && String(card2.fm.title || '').startsWith('施工：交付物切片二')
      && exported.json.taskIds.includes(card1.id) && exported.json.taskIds.includes(card2.id))

  const sessionDisk = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, 'demo.json'), 'utf8'))
  check('⑧ lastExport 落盘（taskIds / rowIds / briefRevision）',
    sessionDisk.lastExport && sessionDisk.lastExport.briefRevision === 2
      && sessionDisk.lastExport.taskIds.length === 2 && sessionDisk.lastExport.rowIds.join(',') === 's-1,s-2')

  const again = call(tools, 'planning_export', { project: 'demo' })
  check('⑨ 重复导出幂等：返回同一批 taskIds，不新增卡',
    again.json && again.json.ok === true && again.json.existed === true
      && again.json.taskIds.join(',') === exported.json.taskIds.join(',')
      && exportCards(data).length === 2, again.raw.slice(0, 300))

  // 没有 slice 的已确认会话：不能导出空结果
  let nr = call(tools, 'planning_round_open', { project: 'noslice' })
  const nround = nr.json && nr.json.round
  const nsubmit = call(tools, 'planning_round_submit', {
    project: 'noslice', round_id: nround && nround.id, kind: 'plan', base_revision: 1, status: 'ok',
    ops: [{ id: 'f-only', kind: 'fact', text: '只有事实', evidence: ['file:demo.md#L1'] }],
    summary: '只有事实没有切片',
  })
  const nconfirm = call(tools, 'planning_user_confirm', { project: 'noslice' })
  const nexport = call(tools, 'planning_export', { project: 'noslice' })
  check('⑩ 没有 slice 的已确认会话导出被拒（不产空结果、不建空卡）',
    nsubmit.json && nsubmit.json.accepted === true && nconfirm.json && nconfirm.json.ok === true
      && nexport.json && nexport.json.ok === false
      && /slice|切片/.test(String((nexport.json.errors || []).join(' ')))
      && !fs.readdirSync(TASK).some((name) => name.endsWith('.md') && fs.readFileSync(path.join(TASK, name), 'utf8').includes('[规划会话:noslice]')),
    nexport.raw.slice(0, 300))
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
