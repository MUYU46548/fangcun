#!/usr/bin/env node
/**
 * 拷问系统第一刀 · 待验收硬闸（2026-12-21）
 *
 * 钉住：没有 accepted 回合的卡进不了待验收；假路径/待真机会被点名为问题；
 * 补证据并通过 interrogation_answer_submit 核过后才放行；改卡正文后旧回合变 stale；
 * move_status 与 update_task 两条写路径都真正调了闸。
 * 运行：node scripts/test/e2e-interrogation-gate.cjs（先 npm run build）
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-gate-'))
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

function cardBody(result, acceptance = '- cmd: node -e "process.exit(0)"') {
  return [
    '## 方案', '- [ ] 做点事',
    acceptance ? '\n## 验收线\n' + acceptance : '',
    '\n## 结果记录\n' + result,
    '\n' + IQ,
  ].join('\n')
}
function card(id, body) {
  return ['---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [fangcun-base]', '状态: 待办',
    '创建: 1000', '更新: 1000', '---', body].join('\n')
}
const fixtures = {
  good: cardBody('- 改了什么：desktop/src/main/mcp/tools.ts'),
  bad: cardBody('- 改了什么：desktop/src/shared/no-such-file.ts'),
  cmdfail: cardBody('- 改了什么：desktop/src/main/mcp/tools.ts', '- cmd: node -e "process.exit(1)"'),
  unverified: cardBody('- 改了什么：desktop/src/main/mcp/tools.ts\n- 备注：待真机复测'),
  answer: cardBody('- 验证：7/0', ''),
  'answer-bad': cardBody('- 验证：7/0', ''),
  'update-bad': cardBody('- 改了什么：desktop/src/shared/no-such-file.ts'),
  stale: cardBody('- 改了什么：desktop/src/main/mcp/tools.ts'),
}
for (const [id, body] of Object.entries(fixtures)) {
  fs.writeFileSync(path.join(TD, id + '.md'), card(id, body), 'utf-8')
}

const DRIVER = `
const D = ${JSON.stringify(path.join(REPO, 'desktop'))}
const DATA_DIR = ${JSON.stringify(DATA)}
const fs = require('fs')
const path = require('path')
const tools = require(D + '/dist/main/mcp/tools.js')
const roundsMod = require(D + '/dist/main/data/interrogationRounds.js')
const data = require(D + '/dist/main/data/index.js')
data.setDataDir(DATA_DIR)
const out = []
const check = (name, cond, detail) => out.push({ name, pass: !!cond, detail: String(detail || '').slice(0, 500) })
const call = (name, args) => {
  const r = tools.handleMCPToolCall(name, args || {})
  const txt = r && r.content && r.content[0] && r.content[0].text
  let body = null
  try { body = JSON.parse(txt) } catch { body = { raw: txt } }
  return { isError: !!(r && r.isError), body }
}
const statusOf = (id) => {
  const t = fs.readFileSync(path.join(DATA_DIR, 'task-data', id + '.md'), 'utf8')
  const m = t.match(/^状态:\\s*(.+)$/m)
  return m ? m[1].trim() : '(none)'
}
const store = () => {
  const p = path.join(DATA_DIR, 'task-data', '拷问', 'fangcun-base.json')
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : { rounds: [] }
}
const latestRound = (id) => store().rounds.filter((r) => r.target === 'card:' + id).slice(-1)[0] || null
const goodBody = ${JSON.stringify(fixtures.good)}
function goodBodyWith(extraTestResult) {
  return goodBody.replace('- 改了什么：desktop/src/main/mcp/tools.ts', '- 改了什么：desktop/src/main/mcp/tools.ts\\n' + extraTestResult)
}
const bodyOf = ${JSON.stringify(cardBody.toString())}

// ① 还没试就查状态：没有回合，不假装 accepted
const s0 = call('interrogation_round_state', { id: 'good' })
check('★★ 没回合时 state 报 exists=false / accepted=false',
  s0.isError === false && s0.body.exists === false && s0.body.accepted === false, JSON.stringify(s0.body))

// ② 好例：真文件 + 真 cmd 判据 → 自动核过并放行
const g = call('move_status', { id: 'good', status: '待验收' })
check('★★ 好例（真文件 + cmd 退出码 0）→ 待验收放行', g.isError === false && g.body.ok === true, JSON.stringify(g.body))
check('★★ 放行后卡状态真的变成待验收', statusOf('good') === '待验收', statusOf('good'))
check('★★ 放行后确实落了 accepted 回合（不是不留痕）',
  JSON.stringify(latestRound('good') && latestRound('good').status) === JSON.stringify('accepted'), JSON.stringify(latestRound('good')))
check('★★ accepted 回合里存了判据真跑结果',
  (latestRound('good').verifications || []).some((c) => c.key.startsWith('criteria:cmd:') && c.state === 'pass'),
  JSON.stringify(latestRound('good').verifications || []))
const sGood = call('interrogation_round_state', { id: 'good' })
check('★★ state 回 accepted=true', sGood.isError === false && sGood.body.accepted === true, JSON.stringify(sGood.body))

// ③ 坏例：假路径被拒，状态不动，问题点名文件
const b = call('move_status', { id: 'bad', status: '待验收' })
const bQuestions = (b.body.questions || []).map((q) => q.text || '').join(' | ')
check('★★ 坏例（假路径）→ 被拒 interrogation-required', b.isError === true && b.body.code === 'interrogation-required', JSON.stringify(b.body))
check('★★ 坏例被拒后状态不动', statusOf('bad') === '待办', statusOf('bad'))
check('★★ 问题点名假路径（不是只给一句“没证据”）', bQuestions.includes('no-such-file.ts'), bQuestions)

// ③b cmd 判据退出码 1 → 真跑后拒（不是只看前缀）
const cf = call('move_status', { id: 'cmdfail', status: '待验收' })
const cfText = (cf.body.questions || []).map((q) => q.text || '').join(' | ')
check('★★ 验收线 cmd 退出码 1 → 被拒（判据真跑）',
  cf.isError === true && cf.body.code === 'interrogation-required' && /退出码 1|核验没通过/.test(cfText), JSON.stringify(cf.body))
check('★★ cmd 判据失败时状态不前进', statusOf('cmdfail') === '待办', statusOf('cmdfail'))

// ④ 待真机：先拒；改卡去掉“待真机”后重新开基准 → 放行
const u = call('move_status', { id: 'unverified', status: '待验收' })
check('★★ 结果记录含待真机 → 被拒', u.isError === true && u.body.code === 'interrogation-required', JSON.stringify(u.body))
check('★★ 问题点名 closure_unverified',
  (u.body.questions || []).some((q) => q.kind === 'closure_unverified'), JSON.stringify(u.body.questions || []))
const updBody = ${JSON.stringify(fixtures.unverified.replace('- 备注：待真机复测', '- 备注：已真机验证，cmd: node -e "process.exit(0)"'))}
const upd = call('update_task', { id: 'unverified', fields: { body: updBody } })
check('  前置：改卡正文成功（不触发状态闸）', upd.isError === false && upd.body.ok === true, JSON.stringify(upd.body))
const u2 = call('move_status', { id: 'unverified', status: '待验收' })
check('★★ 去掉待真机、重新开基准 → 待验收放行', u2.isError === false && u2.body.ok === true, JSON.stringify(u2.body))

// ⑤ 自述/计数不算证据 → 问 evidence-missing；提交真证据后放行
const a = call('move_status', { id: 'answer', status: '待验收' })
check('★★ 只有 7/0 没有证据口 → 被拒并问 evidence-missing',
  a.isError === true && (a.body.questions || []).some((q) => q.id === 'evidence-missing'), JSON.stringify(a.body))
const sA = call('interrogation_round_state', { id: 'answer' })
check('★★ state 能看到 open 回合与待答问题', sA.isError === false && sA.body.exists === true && sA.body.status === 'open' && sA.body.blocking >= 1, JSON.stringify(sA.body))
const ansOk = call('interrogation_answer_submit', { id: 'answer', answers: [
  { question_id: 'evidence-missing', answer: '改的是 tools.ts，真文件在案', evidence: ['file:desktop/src/main/mcp/tools.ts'] },
] })
check('★★ 回答带真证据 → accepted', ansOk.isError === false && ansOk.body.accepted === true, JSON.stringify(ansOk.body))
const a2 = call('move_status', { id: 'answer', status: '待验收' })
check('★★ accepted 后待验收放行', a2.isError === false && a2.body.ok === true, JSON.stringify(a2.body))

// ⑥ 假证据回答：先 rejected，再提交同一假证据 → blocked
const ab = call('move_status', { id: 'answer-bad', status: '待验收' })
check('  前置：answer-bad 被拒并开回合', ab.isError === true && ab.body.code === 'interrogation-required', JSON.stringify(ab.body))
const badAns1 = call('interrogation_answer_submit', { id: 'answer-bad', answers: [
  { question_id: 'evidence-missing', answer: '文件在', evidence: ['file:desktop/src/shared/no-such-file.ts'] },
] })
check('★★ 假证据回答 → rejected（不是 accepted）', badAns1.isError === true && badAns1.body.accepted === false && badAns1.body.code === 'interrogation-rejected', JSON.stringify(badAns1.body))
const badAns2 = call('interrogation_answer_submit', { id: 'answer-bad', answers: [
  { question_id: 'evidence-missing', answer: '文件还是在', evidence: ['file:desktop/src/shared/no-such-file.ts'] },
] })
check('★★ 连续两轮无进展 → blocked', badAns2.isError === true && badAns2.body.accepted === false && badAns2.body.code === 'interrogation-blocked', JSON.stringify(badAns2.body))
const goodAfterBlocked = call('interrogation_answer_submit', { id: 'answer-bad', answers: [
  { question_id: 'evidence-missing', answer: '这回真在', evidence: ['file:desktop/src/main/mcp/tools.ts'] },
] })
check('★★ blocked 后不能靠一次回答绕过（先改卡/开新基准）',
  goodAfterBlocked.isError === true && goodAfterBlocked.body.accepted === false && goodAfterBlocked.body.code === 'interrogation-blocked', JSON.stringify(goodAfterBlocked.body))

// ⑦ update_task 改 status 也被同一道闸拦
const ub = call('update_task', { id: 'update-bad', fields: { status: '待验收' } })
check('★★ update_task 直接改待验收 → 被同一道闸拒', ub.isError === true && ub.body.code === 'interrogation-required', JSON.stringify(ub.body))
check('★★ update_task 被拒后状态不动', statusOf('update-bad') === '待办', statusOf('update-bad'))

// ⑧ accepted 后改卡正文 → state 报 stale，旧回合不算数
const st1 = call('move_status', { id: 'stale', status: '待验收' })
check('  前置：stale 卡先过闸', st1.isError === false && st1.body.ok === true, JSON.stringify(st1.body))
const st2 = call('interrogation_answer_submit', { id: 'stale', answers: [] })
check('  前置：已 accepted 的卡提交空答案仍返回 accepted', st2.isError === false && st2.body.accepted === true, JSON.stringify(st2.body))
const stBody = ${JSON.stringify(fixtures.stale + '\n- 备注：后来补了一句说明')}
call('update_task', { id: 'stale', fields: { body: stBody } })
const sStale = call('interrogation_round_state', { id: 'stale' })
check('★★ 改卡正文 → state 报 stale=true / accepted=false',
  sStale.isError === false && sStale.body.stale === true && sStale.body.accepted === false, JSON.stringify(sStale.body))

console.log(JSON.stringify(out))
`
const driverPath = path.join(TMP, 'driver.js')
fs.writeFileSync(driverPath, DRIVER, 'utf-8')
const r = spawnSync(process.execPath, [driverPath], { encoding: 'utf-8', timeout: 120000 })
if (r.error) { console.error('spawn failed: ' + r.error.message); process.exit(1) }
let rows
try { rows = JSON.parse(String(r.stdout || '').trim()) } catch {
  console.error('驱动没有输出可解析 JSON：\nSTDOUT:\n' + r.stdout + '\nSTDERR:\n' + r.stderr); process.exit(1)
}
let pass = 0, fail = 0
for (const row of rows) {
  if (row.pass) { pass++; console.log('PASS  ' + row.name) }
  else { fail++; console.log('FAIL  ' + row.name + '  → ' + row.detail) }
}
// 源码接线守卫
const toolsSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'mcp', 'tools.ts'), 'utf8')
const gateCalls = (toolsSrc.match(/closureInterrogationGate\(/g) || []).length
if (gateCalls >= 2) { pass++; console.log('PASS  ★★ 源码：move_status 与 update_task 都调了 closureInterrogationGate') }
else { fail++; console.log('FAIL  ★★ 源码：closureInterrogationGate 调用数 < 2 → ' + gateCalls) }
if (/name: 'interrogation_answer_submit'/.test(toolsSrc) && /name: 'interrogation_round_state'/.test(toolsSrc)) { pass++; console.log('PASS  ★★ MCP 工具表里有拷问回合状态与提交回答口') }
else { fail++; console.log('FAIL  ★★ MCP 工具表缺拷问回合口') }
if (/待答/.test(fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'services', 'contextPack.ts'), 'utf8'))) { pass++; console.log('PASS  ★★ 上下文包带待答/被拒/已核拷问摘要') }
else { fail++; console.log('FAIL  ★★ 上下文包没接待答拷问摘要') }

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
