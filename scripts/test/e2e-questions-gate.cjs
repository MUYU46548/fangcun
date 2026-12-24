#!/usr/bin/env node
/**
 * 问询记录闸（2026-12-06 · P24）
 *
 * 由来：卡 91f13342 实测 500 条插件日志 / 14 个会话，问卷类调用 **0 次**。
 * 病根不是“AI 不会问”，是“问”在写路径上没有代价：规划/方案卡可以一句不问就开工。
 *
 * 这一套钉四件事：
 *  ① `## 问询记录` 二选一：待问 + 已批准卷 / 自决 + 依据 + 怎么退；
 *  ② `mem-` id 认形状，还查 `memory/index.jsonl` 里真的存在；
 *  ③ 只拦**规划/方案卡**进「进行中」「待验收」，普通卡不受影响；
 *  ④ MCP 两条写路径（move_status / update_task）都真接线，被拒时文件状态不动。
 *
 * 运行：node scripts/test/e2e-questions-gate.cjs
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const SHARED = path.join(REPO, 'desktop', 'dist', 'shared', 'interrogation.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 问询记录 · 口径与接线 ==')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(SHARED), SHARED)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const {
  INQUIRY_HEADING,
  INQUIRY_KEYS,
  INQUIRY_BRIEF,
  parseInquiry,
  checkInquiry,
  inquiryGate,
  isPlanningCard,
} = require(SHARED)

const SELF_OK = '- 自决：依据 desktop/src/shared/interrogation.ts:120；怎么退：git revert 这一个提交'
const ASK_OK = '- 待问：3 条\n- 澄清：方寸-P24-问询闸-20261206'
const ASK_FIXTURE = '- 待问：3 条\n- 澄清：已批准卷'
const ASK_UNAPPROVED = '- 待问：3 条\n- 澄清：未批准卷'

function bodyOf(lines) {
  return '## 开工拷问\n- 证据：desktop/src/main/mcp/tools.ts:1\n\n## 问询记录\n' + lines.join('\n') + '\n'
}

// ── ① 解析与判定 ───────────────────────────────────────────────────────
check('★★ 常量名与标题（主进程/测试共用同一份）',
  INQUIRY_HEADING === '## 问询记录' && INQUIRY_BRIEF.includes('问询记录'))
check('★ 三个键：待问 / 澄清 / 自决',
  INQUIRY_KEYS.join(',') === '待问,澄清,自决')
check('★★ 没有「## 问询记录」这一节 → 缺三键',
  (() => {
    const r = checkInquiry('## 方案\n- 无\n')
    return r.ok === false && r.missing.length === 3
      && ['待问', '澄清', '自决'].every((k) => r.missing.includes(k))
  })())
check('★★ 缺节时 error 点名三个键',
  /待问/.test(checkInquiry('').error) && /澄清/.test(checkInquiry('').error) && /自决/.test(checkInquiry('').error),
  checkInquiry('').error)
check('★★ 自决 + 文件:行 + 怎么退 → 放', checkInquiry(bodyOf([SELF_OK])).ok === true,
  JSON.stringify(checkInquiry(bodyOf([SELF_OK]))))
check('★★ 自决只写「没问题」→ 拒（无依据）',
  checkInquiry(bodyOf(['- 自决：没问题'])).ok === false)
check('★★ 自决有依据但没有回退 → 拒',
  (() => {
    const r = checkInquiry(bodyOf(['- 自决：依据 desktop/src/shared/interrogation.ts:120']))
    return r.ok === false && r.weak.some((w) => w.key === '自决' && /怎么退/.test(w.why))
  })())
check('★★ 自决写「以后能退」但没说怎么退 → 拒',
  checkInquiry(bodyOf(['- 自决：依据 desktop/src/shared/interrogation.ts:120；以后能退'])).ok === false)
check('★★ 待问 + 已批准卷 → 放',
  checkInquiry(bodyOf([ASK_OK]), { deckApproved: (d) => d === '方寸-P24-问询闸-20261206' }).ok === true)
check('★★ 待问 + 未批准卷 → 拒，weak 点名澄清',
  (() => {
    const r = checkInquiry(bodyOf([ASK_OK]), { deckApproved: () => false })
    return r.ok === false && r.weak.some((w) => w.key === '澄清' && /还没批准/.test(w.why))
  })())
check('★★ 只有「待问」没有「澄清」→ missing 恰好 1 条且点名',
  (() => {
    const r = checkInquiry(bodyOf(['- 待问：2 条']))
    return !r.ok && r.missing.length === 1 && r.missing[0] === '澄清' && /澄清/.test(r.error)
  })())
check('★ 待问条数写 0 条 → 拒',
  checkInquiry(bodyOf(['- 待问：0 条', '- 澄清：d']), { deckApproved: () => true }).ok === false)
check('★ 全角冒号也认', parseInquiry(bodyOf([SELF_OK]))['自决'].includes('怎么退'))

// ── ② mem- 证据：认形状，也查存在 ──────────────────────────────────────
check('★★ 自决引用 mem- id 且库里存在 → 放',
  checkInquiry(bodyOf(['- 自决：依据 mem-20261124-06；怎么退：撤销这一条']), {
    memoryExists: (id) => id === 'mem-20261124-06',
  }).ok === true)
check('★★ 自决引用不存在的 mem- id → 拒（正则认形状不等于库里有）',
  (() => {
    const r = checkInquiry(bodyOf(['- 自决：依据 mem-20990101-99；怎么退：撤销']), {
      memoryExists: () => false,
    })
    return r.ok === false && r.weak.some((w) => w.key === '自决' && /mem-/.test(w.why))
  })())

// ── ③ 只拦规划/方案卡 ──────────────────────────────────────────────────
check('★★ 普通卡进「进行中」→ 不归它管',
  inquiryGate('进行中', '', false).required === false && inquiryGate('进行中', '', false).ok === true)
check('★★ 规划卡（type=plan）缺节进「进行中」→ 拒',
  inquiryGate('进行中', '## 开工拷问\n- 证据：x.ts\n', true).ok === false)
check('★★ 规划卡进「待验收」也要过（不能一路不问到底）',
  inquiryGate('待验收', '## 开工拷问\n- 证据：x.ts\n', true).required === true
  && inquiryGate('待验收', '## 开工拷问\n- 证据：x.ts\n', true).ok === false)
check('★ 规划卡停在「待办」→ 不归它管（还没开工）',
  inquiryGate('待办', '', true).required === false)
check('★★ isPlanningCard：plan-memo / plan / 标签「规划」「方案」都认',
  isPlanningCard({ type: 'plan-memo' }) && isPlanningCard({ type: 'plan' })
  && isPlanningCard({ tags: ['规划'] }) && isPlanningCard({ 标签: '方案' }))
check('★ isPlanningCard：普通任务卡不认（不误伤）',
  isPlanningCard({ type: 'task', tags: ['前端'] }) === false)

// ── ④ MCP 真入口（临时数据目录，走 dist/main/mcp/tools.js）─────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'questions-gate-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
const QDIR = path.join(TD, 'questionnaires')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.mkdirSync(QDIR, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\nreleased: []\n', 'utf-8')

const Q1 = [
  '## G1 形状', '做一件还是两件？',
  '- **A. 甲**——代价甲', '- **B. 乙**——代价乙',
  '【验收线】出现反例即违约', '',
]
fs.writeFileSync(path.join(QDIR, '已批准卷.md'), ['# 已批准卷', ...Q1].join('\n'), 'utf-8')
fs.writeFileSync(path.join(QDIR, '未批准卷.md'), ['# 未批准卷', ...Q1].join('\n'), 'utf-8')

const IQ = [
  '## 开工拷问',
  '- 证据：desktop/src/main/mcp/tools.ts:1',
  '- 最小改动：只改 desktop/src/shared/interrogation.ts，不改界面',
  '- 完成判据：cmd: node scripts/test/e2e-questions-gate.cjs',
  '- 反例：如果只查节存在，写一句没问题就能过',
  '- 替代方案：只加规则不设闸，已实测无效',
  '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）',
].join('\n')

function card(id, status, type, body) {
  return [
    '---',
    `id: ${id}`,
    `标题: 夹具 ${id}`,
    '项目: [fangcun-base]',
    `状态: ${status}`,
    `type: ${type}`,
    '创建: 1000',
    '更新: 1000',
    '---',
    body,
  ].join('\n')
}
fs.writeFileSync(path.join(TD, 'plan-missing.md'), card('plan-missing', '待办', 'plan', IQ), 'utf-8')
fs.writeFileSync(path.join(TD, 'plan-self.md'), card('plan-self', '待办', 'plan', IQ + '\n\n## 问询记录\n' + SELF_OK), 'utf-8')
fs.writeFileSync(path.join(TD, 'plan-ask.md'), card('plan-ask', '待办', 'plan', IQ + '\n\n## 问询记录\n' + ASK_FIXTURE), 'utf-8')
fs.writeFileSync(path.join(TD, 'plan-unapproved.md'), card('plan-unapproved', '待办', 'plan', IQ + '\n\n## 问询记录\n' + ASK_UNAPPROVED), 'utf-8')
fs.writeFileSync(path.join(TD, 'plain.md'), card('plain', '待办', 'task', IQ), 'utf-8')

const DRIVER = `
const D = ${JSON.stringify(path.join(REPO, 'desktop'))}
const DATA_DIR = ${JSON.stringify(DATA)}
const fs = require('fs')
const path = require('path')
const tools = require(D + '/dist/main/mcp/tools.js')
const data = require(D + '/dist/main/data/index.js')
const qn = require(D + '/dist/main/data/questionnaires.js')
data.setDataDir(DATA_DIR)
// 一批准一未批准：闸只认“用户答完并批准”
qn.writeAnswers('已批准卷', { answers: { G1: { kind: 'pick', k: 'A' } } })
qn.approveDeck('已批准卷')
qn.writeAnswers('未批准卷', { answers: { G1: { kind: 'pick', k: 'A' } } })
const out = []
const check = (name, cond, detail) => out.push({ name, pass: !!cond, detail: String(detail || '').slice(0, 300) })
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

// ① 缺问询记录 → move 进行中被拒，状态不动
const a = call('move_status', { id: 'plan-missing', status: '进行中' })
check('★★ 规划卡缺「问询记录」→ move_status 进行中被拒',
  a.isError === true && a.body.code === 'inquiry-required', JSON.stringify(a.body))
check('★★ 被拒后文件状态不动', statusOf('plan-missing') === '待办', statusOf('plan-missing'))
check('★★ 拒绝返回 missing/weak/hint（不是一句“未通过”）',
  Array.isArray(a.body.missing) && a.body.missing.length === 3 && !!a.body.hint, JSON.stringify(a.body))

// ② 自决 → 放
const b = call('move_status', { id: 'plan-self', status: '进行中' })
check('★★ 自决带依据 + 怎么退 → 放', b.isError === false && b.body.ok === true, JSON.stringify(b.body))
check('★★ 放行后状态真的变了', statusOf('plan-self') === '进行中', statusOf('plan-self'))

// ③ 待问 + 已批准卷 → 放
const c = call('move_status', { id: 'plan-ask', status: '进行中' })
check('★★ 待问 + 已批准卷 → 放', c.isError === false && c.body.ok === true, JSON.stringify(c.body))

// ④ 待问 + 未批准卷 → 拒
const d = call('move_status', { id: 'plan-unapproved', status: '进行中' })
check('★★ 待问 + 未批准卷 → 拒（未批准不算问过）',
  d.isError === true && d.body.code === 'inquiry-required'
  && (d.body.weak || []).some((w) => w.key === '澄清'), JSON.stringify(d.body))
check('★★ 未批准卷被拒后状态不动', statusOf('plan-unapproved') === '待办', statusOf('plan-unapproved'))

// ⑤ update_task 绕道：fields.status=进行中 也被拒
const e = call('update_task', { id: 'plan-missing', fields: { status: '进行中' } })
check('★★ update_task 直接改 status 也被拒（防绕道）',
  e.isError === true && e.body.code === 'inquiry-required', JSON.stringify(e.body))
check('★★ update_task 被拒后状态不动', statusOf('plan-missing') === '待办', statusOf('plan-missing'))

// ⑥ 普通卡不误伤
const f = call('move_status', { id: 'plain', status: '进行中' })
check('★★ 普通卡进进行中照样放行（闸不能变成所有卡都要答）',
  f.isError === false && f.body.ok === true, JSON.stringify(f.body))

console.log(JSON.stringify(out))
`
const run = spawnSync(process.execPath, ['-e', DRIVER], { encoding: 'utf8', timeout: 120000 })
if (run.error) {
  console.error('spawn failed:', run.error.message)
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
  process.exit(1)
}
let rows
try { rows = JSON.parse(String(run.stdout || '').trim()) } catch {
  console.error('驱动没有输出可解析 JSON：\nSTDOUT:\n' + run.stdout + '\nSTDERR:\n' + run.stderr)
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
  process.exit(1)
}
for (const r of rows) {
  if (r.pass) { pass++; console.log('PASS  ' + r.name) }
  else { fail++; failures.push(r.name + ' :: ' + r.detail); console.log('FAIL  ' + r.name + '  → ' + r.detail) }
}
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }

// ── ⑤ 源码里真有这个出口 ───────────────────────────────────────────────
const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'shared', 'interrogation.ts'), 'utf-8')
check('★★ 源码含 INQUIRY_HEADING（不是只在编译产物里）', src.includes('INQUIRY_HEADING'))
const toolsSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'mcp', 'tools.ts'), 'utf-8')
check('★★ MCP 两条写路径都接线了 inquiryGate',
  (toolsSrc.match(/inquiryGate\(/g) || []).length >= 2)

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail ? 1 : 0)
