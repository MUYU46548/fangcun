/**
 * 决策双文件读口（2026-12-13）
 *
 * 现场：用户 2026-12-10 起把决定写在 `task-data/决定.md`（新格式 D-YYYYMMDD-NN），
 * 而方寸/CLI 只读 legacy `task-data/decisions.md` —— 于是 D-20261210-02
 * “已有入口全保留，只新增”从未进过开工上下文，agent 还敢提议撤入口。
 *
 * 判据：
 *   ① 统一读口能读到 决定.md 的新决定（项目/标题/备注/日期都对）；
 *   ② 与 legacy decisions.md 合并，同 id 新文件优先；
 *   ③ 人工决定只读：改状态/编辑/删除都显式拒绝，不静默写；
 *   ④ 写 legacy 时**绝不**把 决定.md 的条目抄进 decisions.md（不产生第二份）。
 *
 * 运行：node scripts/test/e2e-decisions-newfile.cjs
 */
const path = require('path')
const fs = require('fs')
const Module = require('module')
const { mkTmpPath } = require('./_tmp.cjs')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-dec-new-')
process.env.FC_TEST_USERDATA = TEST_ROOT
const TASK = path.join(TEST_ROOT, 'task-data')
fs.mkdirSync(TASK, { recursive: true })
fs.writeFileSync(path.join(TEST_ROOT, 'registry.yaml'), 'projects: []\n', 'utf-8')

const NEW_FILE = path.join(TASK, '决定.md')
const LEGACY = path.join(TASK, 'decisions.md')

fs.writeFileSync(NEW_FILE, [
  '# 决定',
  '',
  '## D-20261210-02 · 路线 D：改造方寸，已有入口全保留，只新增',
  '',
  '- **选**：修好它；所有现有入口保留，新的东西只做新增，不搬走、不替换。',
  '- **弃**：冻结一周（C）、推倒重写（B）。',
  '- **怎么验**：`cmd:` `python scripts/judge.py entries` —— 界面入口不减少。',
  '- **什么条件下改**：三批做完仍然很烂，且你判定方向错。',
  '- **出处**：用户“D 改进方寸。是方寸没做完，没做好，你应该修它。”',
  '',
  '## D-20261211-01 · 司天 469 个未提交改动：逐个确认后再提交',
  '',
  '- **项目**：sitian',
  '- **选**：逐个确认后再提交。',
  '- **弃**：`git add -A` 一键全提交。',
  '- **怎么验**：`str:` 提交前列出逐文件清单。',
  '- **什么条件下改**：用户明确说“全部丢”。',
  '- **出处**：卷 `1210-sitian` Q01=A',
  '',
].join('\n'), 'utf-8')

fs.writeFileSync(LEGACY, [
  '# 决策记录（决策卡）',
  '',
  '## D-495 Q02：A. 落成决定',
  '- 日期: 2026-12-10',
  '- 状态: 有效',
  '- 项目: fangcun-base',
  '- 出处: 问卷',
  '',
].join('\n'), 'utf-8')

const DIST = path.resolve(__dirname, '../../desktop/dist/main')
const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(TEST_ROOT)
const dec = require(path.join(DIST, 'data', 'decisions.js'))

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 决策双文件读口 e2e ==')
const list = dec.loadDecisions()
const byId = (id) => list.find((d) => d.id === id)

check('★★ 统一读口同时读到 legacy 与新文件（2 个新 + 1 个旧）',
  list.length === 3, JSON.stringify(list.map((d) => d.id)))
const d2 = byId('D-20261210-02')
check('★★ 新决定 D-20261210-02 读到了（这是“已有入口全保留”那条）',
  !!d2, JSON.stringify(list.map((d) => d.id)))
check('★ 标题 / 日期 / 项目 映射正确',
  d2 && d2.内容.includes('已有入口全保留') && d2.日期 === '2026-12-10' && d2.项目 === 'fangcun-base',
  d2 ? JSON.stringify({ 内容: d2.内容, 日期: d2.日期, 项目: d2.项目 }) : 'missing')
check('★ 选 / 弃 / 怎么验 / 什么条件下改 都进了备注，不是只剩标题',
  d2 && d2.备注.includes('选：') && d2.备注.includes('怎么验：') && d2.备注.includes('什么条件下改：')
    && d2.备注.includes('不搬走、不替换'),
  d2 ? d2.备注.slice(0, 120) : 'missing')
const s1 = byId('D-20261211-01')
check('★ 项目字段能覆盖默认值（司天那条是 sitian，不是 fangcun-base）',
  s1 && s1.项目 === 'sitian', s1 ? s1.项目 : 'missing')

// ── 人工决定只读：不许从界面/CLI 静默改写 ─────────────────────────────
const st = dec.setDecisionStatus('D-20261210-02', '已撤销')
check('★★ 新文件决定拒绝改状态（提示去原文件改）',
  st.ok === false && /决定\.md/.test(String(st.error || '')), JSON.stringify(st))
const up = dec.updateDecision('D-20261210-02', { 内容: '偷偷改掉' })
check('★★ 新文件决定拒绝编辑', up.ok === false && /决定\.md/.test(String(up.error || '')), JSON.stringify(up))
const del = dec.deleteDecision('D-20261210-02')
check('★★ 新文件决定拒绝删除', del.ok === false && /决定\.md/.test(String(del.error || '')), JSON.stringify(del))

// ── 写 legacy 时不许把新文件条目抄进去 ────────────────────────────────
const add = dec.addDecision({ 内容: '双文件读口测试：新增一条 legacy', 日期: '2026-12-13', 项目: 'fangcun-base' })
check('★ legacy 新增仍然可用', add.ok === true, JSON.stringify(add))
const legacyText = fs.readFileSync(LEGACY, 'utf-8')
check('★★ 写盘没有把 决定.md 的条目抄进 decisions.md（不产生第二份）',
  !legacyText.includes('D-20261210-02') && !legacyText.includes('D-20261211-01'),
  legacyText.slice(0, 200))
check('★ 新增的 legacy 条目确实落盘了', legacyText.includes('双文件读口测试：新增一条 legacy'))

const after = dec.loadDecisions()
check('★★ 再读一次：新决定还在，legacy 新增也在',
  !!after.find((d) => d.id === 'D-20261210-02') && !!after.find((d) => d.id === add.id),
  JSON.stringify(after.map((d) => d.id)))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
