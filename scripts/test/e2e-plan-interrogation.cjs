#!/usr/bin/env node
/**
 * 方案拷问（2026-12-05 · 卡 `方案拷问闸plan-memo-进待审批前-d3b4dd11`）
 *
 * 由来：暮雨「连『确定没问题吗？』本来都不该我问，你应该自己问自己，或者方寸代替我拷问。」
 * 开工拷问管卡开工/交差，但 plan-memo 是**方案**：零拷问就能送进「待审批」端到用户面前。
 *
 * 这一套钉四件事：
 *  ① 六问解析/判定：缺一条精确点名、空话/太虚精确点名（不笼统报"未通过"）；
 *  ② 送审闸只认「plan-memo → 待审批」，普通卡进待审批、plan-memo 进其他状态都不拦；
 *  ③ MCP 三条入口都真接线：move_status / update_task / create_task（少一条就是绕道）；
 *  ④ 被拒时**文件状态不动**（不是先写再回滚）；missing 条数 == 实际缺的条数。
 *
 * 运行：node scripts/test/e2e-plan-interrogation.cjs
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

console.log('== 方案拷问 · 口径与接线 ==')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(SHARED), SHARED)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const {
  PLAN_INTERROGATION_KEYS,
  PLAN_INTERROGATION_BRIEF,
  parsePlanInterrogation,
  checkPlanInterrogation,
  planInterrogationGate,
  checkInterrogation,
} = require(SHARED)

const GOOD = {
  证据: 'desktop/src/shared/interrogation.ts:planInterrogationGate',
  会错条件: '如果规划备忘改走阶段卡路径，就不会带这六答；如果用户直接删掉这一节，下次送审才发现',
  更小替代: '没有：六问是用户点名的最小口径，再小就退化成「你确定吗」这种空问',
  失效条件: '2027-06-01 前 plan-memo 若全部改走阶段卡路径，就删掉这层闸',
  谁用: '用户看结论，AI 按这六答执行与自检',
  可逆: '数据在 task-data/*.md 的正文里；删掉这一节即可退回，不影响其他字段',
}
function memoBody(over = {}, opts = {}) {
  const a = { ...GOOD, ...over }
  const keys = opts.keys || PLAN_INTERROGATION_KEYS
  const lines = keys.filter((k) => a[k] !== undefined).map((k) => `- ${k}：${a[k]}`)
  return `## 现状\n- 一次规划\n\n## 方案拷问\n${lines.join('\n')}\n`
}

// ── ① 六问解析与判定 ───────────────────────────────────────────────────
check('★★ 六答齐全 → 过', checkPlanInterrogation(memoBody()).ok === true,
  JSON.stringify(checkPlanInterrogation(memoBody())))
check('★★ 没有「## 方案拷问」这一节 → 缺 6 条',
  checkPlanInterrogation('## 现状\n- 无\n').missing.length === 6)
check('★★ 缺两条 → missing 精确等于 2 条，且点名',
  (() => {
    const r = checkPlanInterrogation(memoBody({}, { keys: ['证据', '会错条件', '更小替代', '谁用'] }))
    return r.missing.length === 2 && r.missing.includes('失效条件') && r.missing.includes('可逆')
  })(),
  JSON.stringify(checkPlanInterrogation(memoBody({}, { keys: ['证据', '会错条件', '更小替代', '谁用'] })).missing))
check('★ 全角冒号也认', parsePlanInterrogation(memoBody())['证据'] === GOOD['证据'])
check('★ 标题带括号也认',
  parsePlanInterrogation('## 方案拷问（送审前）\n- 证据：a.ts\n').证据 === 'a.ts')
check('★★ 「会错条件」只写一句 → 太虚（要两个具体条件）',
  checkPlanInterrogation(memoBody({ 会错条件: '如果没人维护就会坏' })).weak.some((w) => w.key === '会错条件'))
check('★★ 「失效条件」没有次数/日期 → 太虚（不可机检）',
  checkPlanInterrogation(memoBody({ 失效条件: '以后不需要的时候删掉' })).weak.some((w) => w.key === '失效条件'))
check('★★ 「更小替代」不写有/没有 → 太虚',
  checkPlanInterrogation(memoBody({ 更小替代: '先这样吧，时间紧' })).weak.some((w) => w.key === '更小替代'))
check('★★ 「可逆」没写数据在哪/怎么退 → 太虚',
  checkPlanInterrogation(memoBody({ 可逆: '可以撤' })).weak.some((w) => w.key === '可逆'))
check('★★ 「谁用」空话「无」→ 空话',
  checkPlanInterrogation(memoBody({ 谁用: '无' })).weak.some((w) => w.key === '谁用'))
check('★★ 「证据」只写「用户要求」→ 太虚',
  checkPlanInterrogation(memoBody({ 证据: '用户要求' })).weak.some((w) => w.key === '证据'))
check('★ 拒绝文案点名缺哪条（不是一句"未通过"）',
  /缺「失效条件、可逆」/.test(checkPlanInterrogation(memoBody({}, { keys: ['证据', '会错条件', '更小替代', '谁用'] })).error),
  checkPlanInterrogation(memoBody({}, { keys: ['证据', '会错条件', '更小替代', '谁用'] })).error)

// ── ② 状态闸：只管 plan-memo → 待审批 ──────────────────────────────────
check('★★ plan-memo 进待审批缺答 → 拒',
  planInterrogationGate('待审批', '## 方案\n', true).ok === false)
check('★★ plan-memo 进待审批答全 → 过',
  planInterrogationGate('待审批', memoBody(), true).ok === true)
check('★★ 普通卡进待审批 → 不归它管（required=false）',
  planInterrogationGate('待审批', '## 方案\n', false).required === false
  && planInterrogationGate('待审批', '## 方案\n', false).ok === true)
check('★★ plan-memo 进待办/进行中 → 不归它管（只拦送审）',
  planInterrogationGate('待办', '', true).required === false
  && planInterrogationGate('进行中', '', true).required === false)
check('★★ 两套拷问互不吃串：开工五问不被六问满足',
  checkInterrogation(memoBody()).ok === false)
check('★★ 任务书 brief 含 6 个键', PLAN_INTERROGATION_KEYS.every((k) => PLAN_INTERROGATION_BRIEF.includes(k)))

// ── ③ MCP 真入口（临时数据目录，走 dist/main/mcp/tools.js）────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-iq-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\nreleased: []\n', 'utf-8')

function card(id, status, type, body) {
  const lines = [
    '---',
    `id: ${id}`,
    `标题: 夹具 ${id}`,
    '项目: [fangcun-base]',
    `状态: ${status}`,
  ]
  if (type) lines.push(`type: ${type}`)
  lines.push('创建: 1000', '更新: 1000', '---', body || '## 方案\n- [ ] 做点事\n')
  return lines.join('\n')
}
fs.writeFileSync(path.join(TD, 'memo-missing.md'), card('memo-missing', '待办', 'plan-memo', '## 现状\n- 一次规划\n'), 'utf-8')
fs.writeFileSync(path.join(TD, 'memo-good.md'), card('memo-good', '待办', 'plan-memo', memoBody()), 'utf-8')
fs.writeFileSync(path.join(TD, 'memo-live.md'), card('memo-live', '待审批', 'plan-memo', '## 现状\n- 已送审的旧备忘\n'), 'utf-8')
fs.writeFileSync(path.join(TD, 'plain.md'), card('plain', '待办', '', '## 方案\n- [ ] 普通卡\n'), 'utf-8')

const DRIVER = `
const GOOD = ${JSON.stringify(GOOD)}
const D = ${JSON.stringify(path.join(REPO, 'desktop'))}
const DATA_DIR = ${JSON.stringify(DATA)}
const fs = require('fs')
const path = require('path')
const tools = require(D + '/dist/main/mcp/tools.js')
const data = require(D + '/dist/main/data/index.js')
data.setDataDir(DATA_DIR)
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
const memoBody = (over) => {
  const a = Object.assign({}, GOOD, over || {})
  const keys = ['证据', '会错条件', '更小替代', '失效条件', '谁用', '可逆']
  return '## 现状\\n- 一次规划\\n\\n## 方案拷问\\n' + keys.map((k) => '- ' + k + '：' + a[k]).join('\\n') + '\\n'
}

// ① move_status：缺答 → 拒，且状态不动
const a = call('move_status', { id: 'memo-missing', status: '待审批' })
check('★★ 缺答的 plan-memo → move_status 待审批被拒', a.isError === true && a.body.code === 'plan-interrogation-required', JSON.stringify(a.body))
check('★★ 被拒后文件状态不动', statusOf('memo-missing') === '待办', statusOf('memo-missing'))
check('★★ 拒绝文案点名缺哪条', /缺「证据、会错条件、更小替代、失效条件、谁用、可逆」/.test(String(a.body.error)), String(a.body.error))
check('★★ missing 条数 == 实际缺的条数', Array.isArray(a.body.missing) && a.body.missing.length === 6, JSON.stringify(a.body.missing))

// ② 答全 → 放行
const b = call('move_status', { id: 'memo-good', status: '待审批' })
check('★★ 六答齐全 → 放行', b.isError === false && b.body.ok === true, JSON.stringify(b.body))
check('★★ 放行后状态真的变了', statusOf('memo-good') === '待审批', statusOf('memo-good'))

// ③ update_task 绕道：直接 fields.status=待审批
const c = call('update_task', { id: 'memo-missing', fields: { status: '待审批' } })
check('★★ update_task 直接改 status 也被拒（防绕道）', c.isError === true && c.body.code === 'plan-interrogation-required', JSON.stringify(c.body))
check('★★ update_task 被拒后状态不动', statusOf('memo-missing') === '待办', statusOf('memo-missing'))

// ④ create_task 绕道：直接建在「待审批」
const d = call('create_task', { title: '绕道建备忘', status: '待审批', type: 'plan-memo', body: '## 现状\\n- 无\\n', waiting_on: '无' })
check('★★ 直接建「待审批」的 plan-memo 也被拒', d.isError === true && d.body.code === 'plan-interrogation-required', JSON.stringify(d.body))
const e = call('create_task', { title: '合规建备忘', status: '待审批', type: 'plan-memo', body: memoBody(), waiting_on: '无' })
check('★★ 带六答直接建「待审批」的 plan-memo → 放行', e.isError === false && e.body.ok === true, JSON.stringify(e.body))

// ⑤ 普通卡进待审批不拦（闸不能变成"所有卡都要答六问"）
const f = call('move_status', { id: 'plain', status: '待审批' })
check('★★ 普通卡进待审批照样放行（不误伤）', f.isError === false && f.body.ok === true, JSON.stringify(f.body))

// ⑥ 已经躺在「待审批」的旧备忘：改正文不回头补作业
const g = call('update_task', { id: 'memo-live', fields: { status: '待审批', body: '## 现状\\n- 补一句正文\\n' } })
check('★★ 旧备忘（已在待审批）改正文不被闸拦', g.isError === false && g.body.ok === true, JSON.stringify(g.body))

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

// ── ④ 界面只标红、不弹框（人不写作业）───────────────────────────────
const tpSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'TaskPreview.vue'), 'utf8')
check('★★ 卡详情显示方案拷问状态（只读）',
  tpSrc.includes('checkPlanInterrogation') && tpSrc.includes('方案拷问：'))
const pvSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanView.vue'), 'utf8')
check('★★ 规划备忘列表标出缺项（不弹框）',
  pvSrc.includes('checkPlanInterrogation') && /data-plan-memo-iq/.test(pvSrc))

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('FAILURES:')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
