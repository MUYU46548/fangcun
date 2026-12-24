#!/usr/bin/env node
/**
 * 拷问闸不冻结主进程 e2e（2026-12-23 · 用户：方寸窗口 Responding=False + 命名管道消失）
 *
 * 钉住：
 *   ① 真 MCP 路径（ctx.asyncGate=true）move_status 遇 cmd 判据不跑 spawnSync —— 立刻返回问题（<300ms）；
 *   ② interrogation_answer_submit 走异步路径时，事件循环仍能跑定时器（窗口/管道不被冻）；
 *   ③ 异步路径仍真跑 cmd：通过则 accepted，失败则 rejected（不放水）；
 *   ④ 不带 asyncGate 的同步调用保持原口径（单测/内部调用不回归）。
 * 运行：node scripts/test/e2e-interrogation-async-gate.cjs（先 npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-async-gate-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: ' + JSON.stringify(REPO.replace(/\\/g, '/')) + '\nreleased: []\n', 'utf-8')

const IQ = [
  '## 开工拷问',
  '- 证据：desktop/src/main/mcp/tools.ts:1',
  '- 最小改动：只改分析逻辑；不改界面',
  '- 完成判据：cmd: node -e "process.exit(0)"',
  '- 反例：如果不核证据，坏例也能过',
  '- 替代方案：只加提示词不设闸，已实测无效',
  '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）',
  '- Spec: S-04',
].join('\n')

const CMD = 'cmd: node -e "setTimeout(()=>{}, 600)"'
function cardBody(result, acceptance) {
  return [
    '## 方案', '- [ ] 做点事',
    '\n## 验收线\n' + acceptance,
    '\n## 结果记录\n' + result,
    '\n' + IQ,
  ].join('\n')
}
function card(id, body) {
  return ['---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [fangcun-base]', '状态: 待办',
    '创建: 1000', '更新: 1000', '---', body].join('\n')
}
fs.writeFileSync(path.join(TD, 'slow-pass.md'), card('slow-pass', cardBody('- 改了什么：desktop/src/main/mcp/tools.ts', '- ' + CMD)), 'utf-8')
fs.writeFileSync(path.join(TD, 'slow-fail.md'), card('slow-fail', cardBody('- 改了什么：desktop/src/main/mcp/tools.ts', '- cmd: node -e "process.exit(1)"')), 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(__dirname, 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}
function parse(r) {
  const text = r && r.content && r.content[0] ? r.content[0].text : ''
  try { return JSON.parse(text) } catch { return { raw: text } }
}

;(async () => {
  try {
    const data = require(path.join(REPO, 'desktop', 'dist', 'main', 'data', 'index.js'))
    data.setDataDir(DATA)
    const tools = require(path.join(REPO, 'desktop', 'dist', 'main', 'mcp', 'tools.js'))
    const ctx = { client: 'async-test', asyncGate: true }

    // ① 真 MCP 路径 move_status：不跑 cmd（很快返回问题）
    const t0 = Date.now()
    const mv = tools.handleMCPToolCall('move_status', { id: 'slow-pass', status: '待验收' }, ctx)
    const mvBody = parse(mv && typeof mv.then === 'function' ? await mv : mv)
    const cost = Date.now() - t0
    check('★★ asyncGate 下 move_status 立刻返回（不等慢命令）', cost < 300, 'cost=' + cost + 'ms')
    check('★★ 返回 interrogation-required + 问题清单（cmd 待异步核验）',
      mvBody.ok === false && mvBody.code === 'interrogation-required' && Array.isArray(mvBody.questions) && mvBody.questions.length > 0,
      JSON.stringify({ code: mvBody.code, n: (mvBody.questions || []).length }))
    const q = (mvBody.questions || [])[0] || {}
    check('★★ 问题指明命令判据不在主线程同步执行', /主线程不|异步/.test(String(q.text || '')), String(q.text || ''))

    // ② 提交回答走异步路径：事件循环保持响应（定时器在命令跑完前就触发）
    let ticks = 0
    const timer = setInterval(() => { ticks++ }, 100)
    const t1 = Date.now()
    const subP = tools.handleMCPToolCall('interrogation_answer_submit', {
      id: 'slow-pass',
      answers: [{ questionId: q.id, answer: '已真跑通过', evidence: [CMD] }],
    }, ctx)
    check('★★ interrogation_answer_submit 在 asyncGate 下返回 Promise', subP && typeof subP.then === 'function')
    const sub = parse(await subP)
    const subCost = Date.now() - t1
    clearInterval(timer)
    check('★★ 异步提交期间事件循环在跑（定时器 tick ≥ 3，窗口未冻）', ticks >= 3, 'ticks=' + ticks + ' cost=' + subCost + 'ms')
    check('★★ cmd 真跑了（耗时 ≥ 500ms），通过后 accepted', sub.accepted === true && subCost >= 500, JSON.stringify({ accepted: sub.accepted, cost: subCost }))

    // ③ 失败命令：异步路径也拒绝（不放水）
    const mv2 = parse(await tools.handleMCPToolCall('move_status', { id: 'slow-fail', status: '待验收' }, ctx))
    const q2 = (mv2.questions || [])[0] || {}
    const sub2 = parse(await tools.handleMCPToolCall('interrogation_answer_submit', {
      id: 'slow-fail',
      answers: [{ questionId: q2.id, answer: '已跑', evidence: ['cmd: node -e "process.exit(1)"'] }],
    }, ctx))
    check('★★ 失败的 cmd 异步路径同样 rejected（不 accepted）', sub2.accepted === false && sub2.ok === false, JSON.stringify({ accepted: sub2.accepted, code: sub2.code }))

    // ④ 同步路径（不带 ctx）保持原口径：直接同步返回对象
    const syncRes = tools.handleMCPToolCall('move_status', { id: 'slow-pass', status: '待验收' })
    // 已 accepted 回合存在（同基准），同步路径应直接放行到 move 结果（非 Promise）
    check('★ 不带 asyncGate 的同步调用仍同步返回（不回归）', syncRes && typeof syncRes.then !== 'function')
  } catch (e) {
    fail++
    failures.push('exception: ' + (e && e.stack || e))
    console.error('FAIL  exception →', e && e.stack || e)
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
    Module._resolveFilename = origResolve
  }
  console.log('')
  if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
  console.log(`RESULT ${pass} / ${pass + fail}`)
  process.exit(fail === 0 ? 0 : 1)
})()
