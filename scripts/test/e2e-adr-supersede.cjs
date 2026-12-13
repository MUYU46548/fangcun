/**
 * S-02 ADR：取代关系（2026-12-13）
 *
 * 照抄点：ADR 五态 + supersedes / superseded by 两头都写 + 旧记录永不改写（只改状态与指针）。
 *
 * 判据：
 *   ① A→B：A 状态=已取代、被取代=B；B 取代=A；A 正文一个字不改；
 *   ② 文件里两头都有行（不是只在内存里）；
 *   ③ 拒绝：自己取代自己、旧记录已被取代、拿历史条目当新条目、成环、不存在；
 *   ④ 人工 `决定.md` 条目只读，不能从界面建立取代关系；
 *   ⑤ 已取代不能靠 setDecisionStatus 裸设（必须走 supersedeDecision 写两头）。
 *
 * 运行：node scripts/test/e2e-adr-supersede.cjs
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

const TEST_ROOT = mkTmpPath('fc-adr-')
process.env.FC_TEST_USERDATA = TEST_ROOT
const TASK = path.join(TEST_ROOT, 'task-data')
fs.mkdirSync(TASK, { recursive: true })
fs.writeFileSync(path.join(TEST_ROOT, 'registry.yaml'), 'projects: []\n', 'utf-8')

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

console.log('== S-02 ADR 取代关系 e2e ==')
const a = dec.addDecision({ 内容: '旧路线：先做卡', 日期: '2026-12-01', 项目: 'fangcun-base' })
const b = dec.addDecision({ 内容: '新路线：先做文档', 日期: '2026-12-13', 项目: 'fangcun-base' })
const c = dec.addDecision({ 内容: '更新路线：先做收敛', 日期: '2026-12-14', 项目: 'fangcun-base' })
check('三条决定写入', a.ok && b.ok && c.ok, JSON.stringify({ a, b, c }))

const r1 = dec.supersedeDecision(a.id, b.id)
check('★★ A→B 取代成功', r1.ok === true, JSON.stringify(r1))
let list = dec.loadDecisions()
let A = list.find((x) => x.id === a.id)
let B = list.find((x) => x.id === b.id)
check('★★ 旧记录：状态=已取代 + 被取代=B', A.状态 === '已取代' && A.被取代 === b.id,
  JSON.stringify({ 状态: A.状态, 被取代: A.被取代 }))
check('★★ 新记录：取代=A', B.取代 === a.id, String(B.取代))
check('★★ 旧正文一个字不改', A.内容 === '旧路线：先做卡', A.内容)

const text = fs.readFileSync(path.join(TASK, 'decisions.md'), 'utf-8')
check('★★ 文件里两头都有行（不是只在内存）',
  text.includes(`- 取代: ${a.id}`) && text.includes(`- 被取代: ${b.id}`), text.slice(0, 200))

// ── 拒绝路径 ─────────────────────────────────────────────────────────
check('★ 拒绝自己取代自己', dec.supersedeDecision(a.id, a.id).ok === false)
check('★ 拒绝不存在的 old', dec.supersedeDecision('D-999', b.id).ok === false)
check('★ 拒绝不存在的 new', dec.supersedeDecision(a.id, 'D-999').ok === false)
const again = dec.supersedeDecision(a.id, c.id)
check('★★ 旧记录只能被取代一次（A 已指向 B）', again.ok === false && /已经被/.test(String(again.error || '')), JSON.stringify(again))
const back = dec.supersedeDecision(b.id, a.id)
check('★★ 拒绝拿已取代的历史条目当新条目（会成环）',
  back.ok === false && /已被取代|成环/.test(String(back.error || '')), JSON.stringify(back))
const bare = dec.setDecisionStatus(a.id, '已取代')
check('★★ 已取代不能裸设（必须写两头）', bare.ok === false && /supersedeDecision/.test(String(bare.error || '')), JSON.stringify(bare))

// ── 链：B→C（B 还是有效的，可以继续被取代）──────────────────────────
const r2 = dec.supersedeDecision(b.id, c.id)
check('★★ B→C 成功（链式取代）', r2.ok === true, JSON.stringify(r2))
list = dec.loadDecisions()
B = list.find((x) => x.id === b.id)
const C = list.find((x) => x.id === c.id)
check('★★ 链条 A←B←C：B 被取代=C、C 取代=B',
  B.状态 === '已取代' && B.被取代 === c.id && C.取代 === b.id,
  JSON.stringify({ B: { 状态: B.状态, 被取代: B.被取代 }, C: C.取代 }))
check('★ A 的指针没被链式取代改坏', list.find((x) => x.id === a.id).被取代 === b.id)

// ── 人工决定只读 ─────────────────────────────────────────────────────
fs.writeFileSync(path.join(TASK, '决定.md'), [
  '# 决定',
  '',
  '## D-20261210-02 · 人工决定不许从界面取代',
  '',
  '- **选**：只读。',
  '- **出处**：test',
  '',
].join('\n'), 'utf-8')
const human = dec.supersedeDecision('D-20261210-02', c.id)
check('★★ 人工 决定.md 条目只读，不能从界面取代',
  human.ok === false && /决定\.md/.test(String(human.error || '')), JSON.stringify(human))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
