#!/usr/bin/env node
/**
 * 旧规划 MCP 口退场闸（2026-12-23 · 卡 6a9f8c49 第三刀）
 *
 * planning_taskbook 是旧四模式弹窗 / 旧规划任务书链的只读 MCP 口；新规划走 mode: chat
 * 的 DSH 规划对话，插件 0.7.30+ 也不再取它。这里钉住：
 *   ① 工具表里已经没有 planning_taskbook；
 *   ② 调用它返回 Unknown tool（不是静默降级、不是又接回旧逻辑）；
 *   ③ 旧“生成规划文档”模式不再从 MCP 暴露任务书。
 * 运行：node scripts/test/e2e-plan-taskbook-mcp.cjs（需先 cd desktop && npm run build）
 */
const fs = require('fs')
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
  return !!cond
}

try {
  if (!check('编译产物在（先跑 cd desktop && npm run build）',
    fs.existsSync(path.join(DIST, 'mcp', 'tools.js')))) {
    throw new Error('dist/main/mcp/tools.js missing')
  }
  const tools = require(path.join(DIST, 'mcp', 'tools.js'))
  check('★★ MCP 工具表里已没有 planning_taskbook',
    Array.isArray(tools.MCP_TOOLS) && !tools.MCP_TOOLS.some((t) => t.name === 'planning_taskbook'))
  const r = tools.handleMCPToolCall('planning_taskbook', { project: 'demo' })
  const text = String(r && r.content && r.content[0] && r.content[0].text || '')
  check('★★ 调用 planning_taskbook 返回 Unknown tool（旧口退场，不是静默降级）',
    !!r && r.isError === true && /Unknown tool: planning_taskbook/.test(text), text.slice(0, 160))
  check('★ 工具表仍保留规划对话所需的读口（没有把整组规划工具删光）',
    ['project_charter', 'decision_list', 'qn_list', 'input_gate'].every(
      (n) => tools.MCP_TOOLS.some((t) => t.name === n)))
  const oldNames = ['planning_session_get', 'planning_round_open', 'planning_round_submit',
    'planning_user_answer', 'planning_user_edit', 'planning_user_confirm', 'planning_user_resume',
    'planning_export', 'plan_list', 'plan_get', 'plan_pending', 'gate_list']
  check('★★ 旧 v0.2 控制面 8 口 + 旧 plan/gate 4 口都已物理退场',
    oldNames.every((n) => !tools.MCP_TOOLS.some((t) => t.name === n)),
    oldNames.filter((n) => tools.MCP_TOOLS.some((t) => t.name === n)).join(','))
} catch (e) {
  fail++
  failures.push('exception: ' + (e && e.stack || e))
  console.error('FAIL  exception →', e && e.stack || e)
}

Module._resolveFilename = origResolve
console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
