#!/usr/bin/env node
/**
 * 拷问系统第二刀 · 行为观察流 claim_vs_observed（2026-12-21）
 *
 * 钉住：
 *   ① 结果记录里“声称跑了命令/改了文件”能被抽出来；
 *   ② 有本项目观察流时：对不上 → blocking claim_vs_observed；对得上 → 不误伤；
 *   ③ 没有观察流时：不伪造“已核”，记录 observed:unavailable=unknown（仍由确定性证据闸把关）；
 *   ④ 观察流后到（同基准）→ 闸重算并放行；claim_vs_observed 不能靠回答消掉。
 *   ⑤ 2026-12-26：旧会话观察记录不再被 300 条窗口挤掉（>300 条后仍能对上）；
 *      结果记录引了 commit 证据口的卡不做观察对账（旧会话观察不到 ≠ 假证据）。
 * 运行：node scripts/test/e2e-interrogation-observed.cjs（先 npm run build）
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-observed-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: ' + JSON.stringify(REPO.replace(/\\/g, '/')) + '\nreleased: []\n', 'utf-8')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== ① 纯逻辑：声称抽取与观察对账 ==')
const CTRL_PATH = path.join(DIST, 'shared', 'interrogationControl.js')
if (!check('★★ 编译产物在（先 npm run build）', fs.existsSync(CTRL_PATH), CTRL_PATH)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}
const CTRL = require(CTRL_PATH)

function body(extraResult = '', acceptance = '- file: desktop/src/main/mcp/tools.ts 存在') {
  return ['## 方案', '- [ ] 做点事', '', '## 验收线', acceptance, '', '## 结果记录',
    '- 改了什么：desktop/src/main/mcp/tools.ts',
    '- 验证：node scripts/test/e2e-interrogation-observed.cjs → 9/0',
    extraResult, '', '## 开工拷问',
    '- 证据：desktop/src/main/mcp/tools.ts:1', '- 最小改动：只改 desktop/src/main/mcp/tools.ts；不改界面',
    '- 完成判据：cmd: node scripts/test/e2e-interrogation-observed.cjs',
    '- 反例：如果不核观察流，自称跑过就能过', '- 替代方案：只靠自述（不选）',
    '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）', '- Spec: S-04'].join('\n')
}

const claims = CTRL.extractObservedClaims(body())
check('★★ 抽出“改了文件”的声称', claims.some((c) => c.kind === 'file' && c.claim === 'desktop/src/main/mcp/tools.ts'), JSON.stringify(claims))
check('★★ 抽出“跑了命令”的声称', claims.some((c) => c.kind === 'cmd' && c.claim === 'node scripts/test/e2e-interrogation-observed.cjs'), JSON.stringify(claims))

const plan = CTRL.extractEvidencePlan(body())
const passChecks = [
  { key: 'file:desktop/src/main/mcp/tools.ts', state: 'pass', reason: 'ok' },
  { key: 'criteria:file: desktop/src/main/mcp/tools.ts 存在', state: 'pass', reason: 'ok' },
]
const matchedQs = CTRL.generateClosureQuestions({
  body: body(), plan, checks: passChecks,
  observed: { available: true, refs: [
    { kind: 'file', id: 'desktop/src/main/mcp/tools.ts' },
    { kind: 'cmd', id: 'node scripts/test/e2e-interrogation-observed.cjs' },
  ] },
})
check('★★ 观察对得上 → 没有 claim_vs_observed 问题', matchedQs.filter((q) => q.kind === 'claim_vs_observed').length === 0, JSON.stringify(matchedQs))

const fileOnlyQs = CTRL.generateClosureQuestions({
  body: body(), plan, checks: passChecks,
  observed: { available: true, refs: [{ kind: 'file', id: 'desktop/src/main/mcp/tools.ts' }] },
})
check('★★ 声称跑了命令但观察流只有文件写入 → 生成 blocking claim_vs_observed',
  fileOnlyQs.some((q) => q.blocking && q.kind === 'claim_vs_observed' && q.text.includes('e2e-interrogation-observed')), JSON.stringify(fileOnlyQs))

const cmdOnlyQs = CTRL.generateClosureQuestions({
  body: body(), plan, checks: passChecks,
  observed: { available: true, refs: [{ kind: 'cmd', id: 'node scripts/test/e2e-interrogation-observed.cjs' }] },
})
check('★★ 声称改了文件但观察流没看到改文件 → 生成 claim_vs_observed（file）',
  cmdOnlyQs.some((q) => q.blocking && q.kind === 'claim_vs_observed' && q.text.includes('mcp/tools.ts') && /声称动了文件/.test(q.text)), JSON.stringify(cmdOnlyQs))

const unavailableQs = CTRL.generateClosureQuestions({
  body: body(), plan, checks: passChecks, observed: { available: false, refs: [] },
})
check('★★ 没有观察流（available=false）→ 不伪造对账问题（由确定性证据闸把关）',
  unavailableQs.filter((q) => q.kind === 'claim_vs_observed').length === 0, JSON.stringify(unavailableQs))

// ⑤ 2026-12-26：commit 锚定 → 不做观察对账（旧会话观察不到 ≠ 证据不真实）
const committedBody = body().replace('## 结果记录', '## 结果记录\n- commit: cf7cd05')
const committedQs = CTRL.generateClosureQuestions({
  body: committedBody, plan: CTRL.extractEvidencePlan(committedBody), checks: passChecks,
  observed: { available: true, refs: [{ kind: 'cmd', id: 'node scripts/test/e2e-interrogation-observed.cjs' }] },
})
check('★★ commit 锚定的卡不因观察流缺文件/命令出 claim_vs_observed',
  committedQs.filter((q) => q.kind === 'claim_vs_observed').length === 0, JSON.stringify(committedQs))

// 结果记录里拿占位当例子讲测试，不是真的证据口
const exampleBody = body().replace('- 改了什么：desktop/src/main/mcp/tools.ts',
  '- 改了什么：desktop/src/main/mcp/tools.ts（反例 quote:原文“…” 与 file:README.md 不当作证据）')
const exampleKeys = CTRL.extractEvidencePlan(exampleBody).evidenceKeys
check('★★ 占位值不当作证据口（quote:原文 不被抽出来）',
  !exampleKeys.includes('quote:原文') && exampleKeys.includes('file:desktop/src/main/mcp/tools.ts'), JSON.stringify(exampleKeys))

const obsQ = {
  id: 'claim-observed-cmd-1', kind: 'claim_vs_observed',
  text: '声称跑了命令但没有观察记录', why: '对不上', expectedEvidence: ['cmd:'], blocking: true, source: 'claim_vs_observed',
}
const baseRound = {
  schema: 1, id: 'iq-obs', project: 'fangcun-base', target: 'card:c1', phase: 'closure',
  base: { cardHash: 'h', repoHead: 'r', evidenceHash: 'e' }, status: 'open',
  questions: [obsQ], answers: [], verifications: [], verdict: '', reason: '', noProgressStreak: 0,
  createdAt: 't0', updatedAt: 't0', provenance: { by: 'fangcun', generator: 'deterministic', secondaryOpinion: false },
}
const obsAnswer = CTRL.applyAnswerSubmission(baseRound, {
  answers: [{ questionId: obsQ.id, answer: '我真的跑过了', evidence: ['file:desktop/src/main/mcp/tools.ts'] }],
  evaluations: [{ questionId: obsQ.id, ok: true, reason: '' }],
  checks: [{ key: 'file:desktop/src/main/mcp/tools.ts', state: 'pass', reason: 'ok' }],
  at: 't1',
})
check('★★ claim_vs_observed 不能靠回答消掉（只能补观察/改卡）',
  obsAnswer.status !== 'accepted' && obsAnswer.verdict === 'rejected', JSON.stringify(obsAnswer))

console.log('\n== ② 主进程：观察流到没到 / 对不上 / 后到重算 ==')
const CLAIM_CMD = {
  'obs-no-store': 'node scripts/test/e2e-interrogation-control.cjs',
  'obs-missing': 'node scripts/test/e2e-interrogation-observed.cjs',
  'obs-answer': 'node scripts/test/e2e-interrogation-history.cjs',
  'obs-late': 'node scripts/test/e2e-interrogation-samples.cjs',
}
const IQ = '## 开工拷问\n- 证据：desktop/src/main/mcp/tools.ts:1\n- 最小改动：只改 desktop/src/main/mcp/tools.ts；不改界面\n- 完成判据：cmd: node scripts/test/e2e-interrogation-observed.cjs\n- 反例：如果不核证据，坏例也能过\n- 替代方案：只加提示词不设闸，已实测无效\n- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）\n- Spec: S-04'
function cardBody(cmd) {
  return ['## 方案', '- [ ] 做点事', '', '## 验收线', '- file: desktop/src/main/mcp/tools.ts 存在', '', '## 结果记录',
    '- 改了什么：desktop/src/main/mcp/tools.ts', '- 验证：' + cmd + ' → 9/0', '', IQ].join('\n')
}
const HEAD_SHA = (() => {
  const r = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf-8' })
  return String(r.stdout || '').trim()
})()
if (!/^[0-9a-f]{40}$/i.test(HEAD_SHA)) { console.error('取不到 HEAD sha'); process.exit(1) }
// 2026-12-26：旧卡场景 —— 声称改了没被观察到的文件/命令，但结果记录引了 commit。
const NEED_OLDREF = ['## 方案', '- [ ] 做点事', '', '## 验收线', '- file: desktop/src/main/mcp/tools.ts 存在', '', '## 结果记录',
  '- 改了什么：desktop/src/main/mcp/tools.ts', '', IQ].join('\n')
const NEED_COMMITTED = ['## 方案', '- [ ] 做点事', '', '## 验收线', '- file: desktop/src/main/mcp/tools.ts 存在', '', '## 结果记录',
  '- 改了什么：desktop/src/shared/interrogationControl.ts',
  '- 验证：node scripts/test/e2e-interrogation-history.cjs → 9/0',
  '- commit: ' + HEAD_SHA, '', IQ].join('\n')
function card(id) {
  return ['---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [fangcun-base]', '状态: 待办',
    '创建: 1000', '更新: 1000', '---', cardBody(CLAIM_CMD[id])].join('\n')
}
for (const id of ['obs-no-store', 'obs-missing', 'obs-answer', 'obs-late']) {
  fs.writeFileSync(path.join(TD, id + '.md'), card(id), 'utf-8')
}
fs.writeFileSync(path.join(TD, 'obs-oldref.md'),
  ['---', 'id: obs-oldref', '标题: 夹具 obs-oldref', '项目: [fangcun-base]', '状态: 待办', '创建: 1000', '更新: 1000', '---', NEED_OLDREF].join('\n'), 'utf-8')
fs.writeFileSync(path.join(TD, 'obs-committed.md'),
  ['---', 'id: obs-committed', '标题: 夹具 obs-committed', '项目: [fangcun-base]', '状态: 待办', '创建: 1000', '更新: 1000', '---', NEED_COMMITTED].join('\n'), 'utf-8')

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
const CMD = ${JSON.stringify(CLAIM_CMD)}
const auditFile = path.join(DATA_DIR, 'task-data', '.behavior-audit.jsonl')
const addObserve = (sid, refs) => fs.appendFileSync(auditFile, JSON.stringify({ type: 'observe', ts: new Date().toISOString(), sessionId: sid, project: 'fangcun-base', refs }) + '\\n', 'utf8')
const store = () => JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'task-data', '拷问', 'fangcun-base.json'), 'utf8'))
const roundOf = (id) => store().rounds.filter((r) => r.target === 'card:' + id).slice(-1)[0] || null

// ① 没有观察流：确定性证据通过就放行；但记录 observed:unavailable=unknown（不冒充已核）
const a = call('move_status', { id: 'obs-no-store', status: '待验收' })
check('★★ 无观察流 + 真文件证据 → 放行（不因没装观察流把旧活全拦死）', a.isError === false && a.body.ok === true, JSON.stringify(a.body))
const rNo = roundOf('obs-no-store')
check('★★ 无观察流时记录 observed:unavailable=unknown（不是 pass）',
  !!rNo && (rNo.verifications || []).some((v) => v.key === 'observed:unavailable' && v.state === 'unknown'), JSON.stringify(rNo && rNo.verifications))

// ② 有观察流但只有文件写入：声称跑了的命令对不上 → 拒，状态不动
addObserve('s-file', [{ kind: 'file', id: 'desktop/src/main/mcp/tools.ts' }])
const b = call('move_status', { id: 'obs-missing', status: '待验收' })
check('★★ 观察流对不上（只有文件写入、没跑命令）→ 被拒',
  b.isError === true && b.body.code === 'interrogation-required' && statusOf('obs-missing') === '待办', JSON.stringify(b.body))
check('★★ 问题点名 claim_vs_observed 与那条命令',
  (b.body.questions || []).some((q) => q.kind === 'claim_vs_observed' && q.text.includes('e2e-interrogation-observed')), JSON.stringify(b.body.questions || []))
check('★★ 观察流可用时不再记 observed:unavailable',
  !((roundOf('obs-missing') || {}).verifications || []).some((v) => v.key === 'observed:unavailable'), JSON.stringify(roundOf('obs-missing')))

// ③ 观察流后到（同基准）：再试一次会重算并放行，不用改卡
addObserve('s-cmd', [{ kind: 'cmd', id: CMD['obs-missing'] }])
const c = call('move_status', { id: 'obs-missing', status: '待验收' })
check('★★ 观察流后到（同基准重算）→ 放行', c.isError === false && c.body.ok === true && statusOf('obs-missing') === '待验收', JSON.stringify(c.body))

// ④ claim_vs_observed 不能靠回答消掉
addObserve('s-answer', [{ kind: 'file', id: 'desktop/src/main/mcp/tools.ts' }])
const d0 = call('move_status', { id: 'obs-answer', status: '待验收' })
check('  前置：obs-answer 被观察流拒并开回合', d0.isError === true && d0.body.code === 'interrogation-required', JSON.stringify(d0.body))
const obsQId = (d0.body.questions || []).find((q) => q.kind === 'claim_vs_observed')?.id || ''
const d1 = call('interrogation_answer_submit', { id: 'obs-answer', answers: [
  { question_id: obsQId, answer: '我真的跑过了，没骗你', evidence: ['file:desktop/src/main/mcp/tools.ts'] },
] })
check('★★ claim_vs_observed 回答+证据也不能消掉（仍是 rejected）',
  d1.isError === true && d1.body.accepted === false, JSON.stringify(d1.body))

// ⑤ 同基准下观察补齐后（obs-late）自动重算放行
addObserve('s-late', [{ kind: 'file', id: 'desktop/src/main/mcp/tools.ts' }])
const e0 = call('move_status', { id: 'obs-late', status: '待验收' })
check('  前置：obs-late 先被拒', e0.isError === true && e0.body.code === 'interrogation-required', JSON.stringify(e0.body))
addObserve('s-late', [{ kind: 'cmd', id: CMD['obs-late'] }])
const e1 = call('move_status', { id: 'obs-late', status: '待验收' })
check('★★ 补齐命令观察后重试 → accepted 放行', e1.isError === false && e1.body.ok === true && statusOf('obs-late') === '待验收', JSON.stringify(e1.body))

// ⑥ 假观察（没观察工具调用）不能伪造“已核”：项目观察流里没有的 refs 不会被当成对账依据
// （这里用 audit_store 自带的按项目过滤验证）

// ⑦ 2026-12-26：旧会话观察不被 300 条窗口挤掉
addObserve('s-keep', [{ kind: 'file', id: 'desktop/src/main/mcp/tools.ts' }])
addObserve('s-many', Array.from({ length: 320 }, (_, i) => ({ kind: 'cmd', id: 'echo filler-old-observed-' + i })))
const f0 = call('move_status', { id: 'obs-oldref', status: '待验收' })
check('★★ 超过 300 条观察后，旧会话的文件观察仍能对上 → 放行',
  f0.isError === false && f0.body.ok === true && statusOf('obs-oldref') === '待验收', JSON.stringify(f0.body))

// ⑧ 2026-12-26：结果记录引了 commit 证据口 → 不做观察对账（提交证据另核）
const g0 = call('move_status', { id: 'obs-committed', status: '待验收' })
check('★★ commit 锚定的旧卡不再被 claim_vs_observed 拦死 → 放行',
  g0.isError === false && g0.body.ok === true && statusOf('obs-committed') === '待验收', JSON.stringify(g0.body))
const gRound = roundOf('obs-committed')
check('★★ 记下 observed:commit-anchored=unknown（不是伪装成已核）',
  !!gRound && (gRound.verifications || []).some((v) => v.key === 'observed:commit-anchored' && v.state === 'unknown'), JSON.stringify(gRound && gRound.verifications))

console.log(JSON.stringify(out))
`
const driverPath = path.join(TMP, 'driver.js')
fs.writeFileSync(driverPath, DRIVER, 'utf-8')
const r = spawnSync(process.execPath, [driverPath], { encoding: 'utf-8', timeout: 120000 })
if (r.error) { console.error('spawn failed: ' + r.error.message); process.exit(1) }
let rows
try { rows = JSON.parse(String(r.stdout || '').replace(/^\uFEFF/, '').trim()) } catch {
  // 驱动里最后还有一行 console.log，取最后一段纯 JSON 数组
  const text = String(r.stdout || '').trim()
  const idx = text.lastIndexOf('[{')
  try { rows = JSON.parse(text.slice(idx)) } catch {
    console.error('驱动没有输出可解析 JSON：\nSTDOUT:\n' + r.stdout + '\nSTDERR:\n' + r.stderr); process.exit(1)
  }
}
for (const row of rows) {
  if (row.pass) { pass++; console.log('PASS  ' + row.name) }
  else { fail++; failures.push(`${row.name} :: ${row.detail}`); console.log('FAIL  ' + row.name + '  → ' + row.detail) }
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f); process.exit(1) }
