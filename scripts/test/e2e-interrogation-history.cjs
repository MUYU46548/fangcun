#!/usr/bin/env node
/**
 * 拷问系统第一刀 · 记录复用：同基准不重复出题、连续无进展 blocked、改基准旧回合 stale。
 * 运行：node scripts/test/e2e-interrogation-history.cjs（先 npm run build）
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-history-'))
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
const A = ['## 方案', '- [ ] x', '', '## 结果记录', '- 验证：7/0', '', IQ].join('\n')
const B = [
  '## 方案', '- [ ] x', '', '## 验收线', '- cmd: node -e "process.exit(0)"',
  '', '## 结果记录', '- 改了什么：desktop/src/main/mcp/tools.ts', '', IQ,
].join('\n')
const card = ['---', 'id: hist', '标题: 夹具 hist', '项目: [fangcun-base]', '状态: 待办',
  '创建: 1000', '更新: 1000', '---', A].join('\n')
fs.writeFileSync(path.join(TD, 'hist.md'), card, 'utf-8')

const DRIVER = `
const D = ${JSON.stringify(path.join(REPO, 'desktop'))}
const DATA_DIR = ${JSON.stringify(DATA)}
const fs = require('fs')
const path = require('path')
const tools = require(D + '/dist/main/mcp/tools.js')
const data = require(D + '/dist/main/data/index.js')
data.setDataDir(DATA_DIR)
const out = []
const check = (name, cond, detail) => out.push({ name, pass: !!cond, detail: String(detail || '').slice(0, 500) })
const call = (name, args) => {
  const r = tools.handleMCPToolCall(name, args || {})
  let body = null
  try { body = JSON.parse(r.content[0].text) } catch { body = { raw: r.content && r.content[0] && r.content[0].text } }
  return { isError: !!r.isError, body }
}
const statusOf = (id) => {
  const t = fs.readFileSync(path.join(DATA_DIR, 'task-data', id + '.md'), 'utf8')
  return ((t.match(/^状态:\\s*(.+)$/m) || [])[1] || '(none)').trim()
}
const store = () => JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'task-data', '拷问', 'fangcun-base.json'), 'utf8'))

const m1 = call('move_status', { id: 'hist', status: '待验收' })
const firstRound = store().rounds.filter((r) => r.target === 'card:hist').slice(-1)[0]
check('★★ 首轮被拒并开了 round', m1.isError === true && m1.body.code === 'interrogation-required' && firstRound && firstRound.status === 'open', JSON.stringify(m1.body))
const firstId = firstRound && firstRound.id
const firstQuestions = (firstRound && firstRound.questions || []).map((q) => q.id)
const m2 = call('move_status', { id: 'hist', status: '待验收' })
const afterRepeat = store().rounds.filter((r) => r.target === 'card:hist')
check('★★ 同基准再试 → 不新建回合（问过的题不重复生成）',
  afterRepeat.length === 1 && afterRepeat[0].id === firstId && m2.isError === true, JSON.stringify({ n: afterRepeat.length, id: firstId }))
check('★★ 第二次拿到的待答问题与第一次同一组',
  JSON.stringify(Array.from(new Set((m2.body.questions || []).map((q) => q.id)))) === JSON.stringify(Array.from(new Set(firstQuestions))),
  JSON.stringify({ first: firstQuestions, second: (m2.body.questions || []).map((q) => q.id) }))

const bad1 = call('interrogation_answer_submit', { id: 'hist', answers: [
  { question_id: 'evidence-missing', answer: '补了', evidence: ['file:desktop/src/shared/no-such-file.ts'] },
] })
const r1 = store().rounds.filter((r) => r.target === 'card:hist').slice(-1)[0]
check('★★ 假证据 → rejected，回合记录 noProgressStreak=1', bad1.body.accepted === false && r1.status === 'rejected' && r1.noProgressStreak === 1, JSON.stringify(r1))
const bad2 = call('interrogation_answer_submit', { id: 'hist', answers: [
  { question_id: 'evidence-missing', answer: '又补了', evidence: ['file:desktop/src/shared/no-such-file.ts'] },
] })
const r2 = store().rounds.filter((r) => r.target === 'card:hist').slice(-1)[0]
check('★★ 连续两轮无进展 → blocked', bad2.body.accepted === false && r2.status === 'blocked' && r2.noProgressStreak === 2, JSON.stringify(r2))
const lateGood = call('interrogation_answer_submit', { id: 'hist', answers: [
  { question_id: 'evidence-missing', answer: '这回真的在', evidence: ['file:desktop/src/main/mcp/tools.ts'] },
] })
check('★★ blocked 后不靠单次回答绕过', lateGood.body.accepted === false && lateGood.body.code === 'interrogation-blocked', JSON.stringify(lateGood.body))

const newBody = ${JSON.stringify(B)}
const upd = call('update_task', { id: 'hist', fields: { body: newBody } })
check('  前置：改卡正文（新基准）成功', upd.isError === false, JSON.stringify(upd.body))
const m3 = call('move_status', { id: 'hist', status: '待验收' })
const afterNewBase = store().rounds.filter((r) => r.target === 'card:hist')
const latest = afterNewBase.slice(-1)[0]
const old = afterNewBase.find((r) => r.id === firstId)
check('★★ 新基准 → 新回合 accepted，旧回合标 stale（历史不删）',
  m3.isError === false && latest.status === 'accepted' && old && old.status === 'stale' && afterNewBase.length >= 2,
  JSON.stringify({ status: m3.body.ok, latest: latest && latest.status, old: old && old.status, n: afterNewBase.length }))
check('★★ 放行后卡状态=待验收', statusOf('hist') === '待验收', statusOf('hist'))
const st = call('interrogation_round_state', { id: 'hist' })
check('★★ state 回 accepted=true / stale=false', st.body.accepted === true && st.body.stale === false, JSON.stringify(st.body))
const noop = call('interrogation_answer_submit', { id: 'hist', answers: [] })
check('★★ 已 accepted 的卡不必重复回答', noop.isError === false && noop.body.accepted === true, JSON.stringify(noop.body))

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
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
