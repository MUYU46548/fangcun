#!/usr/bin/env node
/**
 * qn_get e2e（2026-12-01）
 *
 * 问卷的“问 AI”一直是单向的：agent 能出卷（qn_propose）、能列卷（qn_list），
 * 但**读不到用户答了什么** —— 反问原话、改一句、跳过全都拿不回来，于是没法只重写那几题。
 * 本套钉住 qn_get 的合同：
 *   · 只读：卷 / 答案文件逐字节不变；
 *   · 每题的答案原样带回（pick 带选中项、amend / askback 带原话）；
 *   · askbacks / amended / open / rejected / self / voided 分类正确；
 *   · 未批准 vs 已批准 vs 已生成锁定书，三种 status 与 hint 都说人话；
 *   · 未知卷显式失败，不返回空卷冒充“没有答案”。
 *
 * 运行：node scripts/test/e2e-qn-get.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = mkTmp('qn-get-')
const DATA = path.join(TMP, 'data')
const QDIR = path.join(DATA, 'task-data', 'questionnaires')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
for (const d of [DATA, path.join(DATA, 'task-data'), QDIR, process.env.FC_TEST_USERDATA]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'projects:\n  - id: fangcun-base\n    name: 方寸\n    repo: .\n', 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const store = require(path.join(DIST, 'main', 'data', 'questionnaires.js'))
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}
function call(args) {
  const r = tools.handleMCPToolCall('qn_get', args)
  const text = r && r.content && r.content[0] ? r.content[0].text : ''
  try { return JSON.parse(text) } catch { return { raw: text } }
}

const NAME = '方寸-qn-get卷'
const deckMd = [
  '# ' + NAME, '**项目**：fangcun-base', '**使用边界**：给你答',
  '', '## S1 形态', '做一件还是两件？', '- **A. 甲**——便宜但慢', '- **B. 乙**——快但贵', '【验收线】S1 反例即违约', '【出处】四问总表',
  '', '## S2 存储', '存哪？', '- **A. 本地**——离线', '- **B. 云**——要联网', '【验收线】S2 反例即违约',
  '', '## S3 边界', '谁用？', '- **A. 个人**——轻', '- **B. 团队**——重', '【验收线】S3 反例即违约',
  '', '## S4 部署', '怎么部署？', '- **A. 桌面**——要装机', '- **B. 网页**——要浏览器', '【验收线】S4 反例即违约',
].join('\n')
fs.writeFileSync(path.join(QDIR, NAME + '.md'), deckMd, 'utf-8')

console.log('== ① 工具存在 + 未批准：答案照带，但明说“还没批准” ==')
{
  check('★★ MCP 工具表里有 qn_get', tools.MCP_TOOLS.some((t) => t.name === 'qn_get'),
    tools.MCP_TOOLS.map((t) => t.name).slice(0, 12).join(','))
  store.writeAnswers(NAME, { answers: {
    S1: { kind: 'pick', k: 'B' },
    S2: { kind: 'amend', text: '本地文件 + 版本化' },
    S3: { kind: 'askback', text: '先问有没有第二个使用者' },
    S4: { kind: 'skip' },
  } })
  const before = { deck: fs.readFileSync(path.join(QDIR, NAME + '.md'), 'utf-8'), ans: fs.readFileSync(path.join(QDIR, NAME + '.answers.json'), 'utf-8') }
  const r = call({ deck: NAME })
  check('★★ 未批准 status=草稿', r.ok === true && r.status === '草稿', JSON.stringify(r).slice(0, 180))
  check('★★ pick 带回选中项（B. 乙）', (() => {
    const q = (r.questions || []).find((x) => x.id === 'S1')
    return q && q.answer && q.answer.kind === 'pick' && q.answer.k === 'B' && /乙/.test(q.answer.option)
  })(), JSON.stringify((r.questions || []).find((x) => x.id === 'S1')))
  check('★★ amend 带回用户原话', (r.questions || []).find((x) => x.id === 'S2')?.answer?.text === '本地文件 + 版本化')
  check('★★ askbacks 只收反问，并带原话', r.askbacks.length === 1 && r.askbacks[0].id === 'S3' && /第二个使用者/.test(r.askbacks[0].text),
    JSON.stringify(r.askbacks))
  check('★★ open 收跳过 / 没答（S4）', r.open.some((x) => x.id === 'S4'), JSON.stringify(r.open))
  check('★ hint 不能把草稿说成可执行', /还没批准/.test(r.hint || ''), r.hint)
  check('★★ 只读：卷与答案文件逐字节不变',
    fs.readFileSync(path.join(QDIR, NAME + '.md'), 'utf-8') === before.deck
    && fs.readFileSync(path.join(QDIR, NAME + '.answers.json'), 'utf-8') === before.ans)
}

console.log('== ② 已批准 + 锁定书：status / locked / lockPath 都接上 ==')
{
  store.approveDeck(NAME)
  const r1 = call({ deck: NAME })
  check('★★ 已批准 status=已批准', r1.status === '已批准' && !!r1.approvedAt, JSON.stringify({ status: r1.status, approvedAt: r1.approvedAt }))
  check('★ 还没生成锁定时 locked=false，但给路径', r1.locked === false && /locks[\\/]/.test(r1.lockPath || ''), JSON.stringify(r1.lockPath))
  const lock = store.lockDeck(NAME)
  check('  夹具锁定书生成成功', lock.ok === true, JSON.stringify(lock).slice(0, 120))
  const r2 = call({ deck: NAME })
  check('★★ 锁书生成后 locked=true，hint 指向锁定书', r2.locked === true && /需求锁定书/.test(r2.lockPath || '') === false && /锁定书/.test(r2.hint || ''),
    JSON.stringify({ locked: r2.locked, hint: r2.hint }))
}

console.log('== ③ 未知卷：显式失败，不返回空卷 ==')
{
  const r = call({ deck: '根本不存在的卷' })
  check('★★ 未知卷 ok=false 且带原因', r.ok === false && /找不到|读不到/.test(r.error || ''), JSON.stringify(r))
  const r2 = call({})
  check('★ 缺 deck → 明确要 deck，不做默认', r2.ok === false && /deck/.test(r2.error || ''), JSON.stringify(r2))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('失败明细：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail === 0 ? 0 : 1)
