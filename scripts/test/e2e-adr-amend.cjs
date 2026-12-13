/**
 * S-02 amended：部分推翻（2026-12-13）
 *
 * 照抄点：ADR 的 amended 不是“整条作废”，而是写明**被推翻的是哪一部分**；
 * 旧记录状态仍有效，两头都写指针，旧正文永不改写。
 *
 * 判据：
 *   ① A 被 B 修正“第 2 条”：A 状态仍=有效，A.被修正=B、A.被修正部分=第 2 条；
 *      B.修正=A、B.修正部分=第 2 条；A 正文一字不改；
 *   ② 文件里两头都有行（不是只在内存里）；
 *   ③ 链条 A←B←C 时，B 的出向（修正 A / 第 2 条）与入向（被修正 C / 第 3 条）各存一份，不互相覆盖；
 *   ④ 拒绝：自己、空部分、不存在、非有效、已被修正过、环、人工 决定.md；
 *   ⑤ 已取代不能裸设（与 supersede 的边界不混）。
 *
 * 运行：node scripts/test/e2e-adr-amend.cjs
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

const TEST_ROOT = mkTmpPath('fc-adr-amend-')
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

console.log('== S-02 amended 部分推翻 e2e ==')
const a = dec.addDecision({ 内容: '旧路线：先做卡，再补文档', 日期: '2026-12-01', 项目: 'fangcun-base' })
const b = dec.addDecision({ 内容: '新路线：先做文档，再补卡', 日期: '2026-12-13', 项目: 'fangcun-base' })
const c = dec.addDecision({ 内容: '更新：只改第二段', 日期: '2026-12-14', 项目: 'fangcun-base' })
check('三条决定写入', a.ok && b.ok && c.ok, JSON.stringify({ a, b, c }))

const part2 = '只推翻第 2 条'
const r1 = dec.amendDecision(a.id, b.id, part2)
check('★★ A 被 B 部分修正成功', r1.ok === true, JSON.stringify(r1))
let list = dec.loadDecisions()
let A = list.find((x) => x.id === a.id)
let B = list.find((x) => x.id === b.id)
check('★★ 旧记录状态仍是有效（不是已取代）', A.状态 === '有效', A.状态)
check('★★ 旧记录：被修正=B，被修正部分=第 2 条',
  A.被修正 === b.id && A.被修正部分 === part2,
  JSON.stringify({ 被修正: A.被修正, 被修正部分: A.被修正部分 }))
check('★★ 新记录：修正=A，修正部分=第 2 条',
  B.修正 === a.id && B.修正部分 === part2,
  JSON.stringify({ 修正: B.修正, 修正部分: B.修正部分 }))
check('★★ 旧正文一个字不改', A.内容 === '旧路线：先做卡，再补文档', A.内容)

const text = fs.readFileSync(path.join(TASK, 'decisions.md'), 'utf-8')
check('★★ 文件里两头都有行（不是只在内存）',
  text.includes(`- 被修正: ${b.id}`) && text.includes(`- 修正: ${a.id}`)
    && text.includes(`- 被修正部分: ${part2}`) && text.includes(`- 修正部分: ${part2}`),
  text.slice(0, 240))

// ── 链：B 再被 C 修正，出向/入向各存一份，不互相覆盖 ──────────────────
const part3 = '只推翻第 3 条'
const r2 = dec.amendDecision(b.id, c.id, part3)
check('★★ B 被 C 部分修正成功（链）', r2.ok === true, JSON.stringify(r2))
list = dec.loadDecisions()
A = list.find((x) => x.id === a.id)
B = list.find((x) => x.id === b.id)
const C = list.find((x) => x.id === c.id)
check('★★ B 的出向（修正 A / 第 2 条）没被入向覆盖',
  B.修正 === a.id && B.修正部分 === part2,
  JSON.stringify({ 修正: B.修正, 修正部分: B.修正部分 }))
check('★★ B 的入向（被修正 C / 第 3 条）单独存',
  B.被修正 === c.id && B.被修正部分 === part3,
  JSON.stringify({ 被修正: B.被修正, 被修正部分: B.被修正部分 }))
check('★★ C 修正 B / 第 3 条', C.修正 === b.id && C.修正部分 === part3, JSON.stringify({ 修正: C.修正, 修正部分: C.修正部分 }))
check('★ A 的指针没被链式修正改坏', A.被修正 === b.id && A.被修正部分 === part2, JSON.stringify({ 被修正: A.被修正, 被修正部分: A.被修正部分 }))

// ── 拒绝路径 ─────────────────────────────────────────────────────────
check('★ 拒绝自己修正自己', dec.amendDecision(a.id, a.id, '第 1 条').ok === false)
check('★ 拒绝空部分', dec.amendDecision(a.id, b.id, '  ').ok === false)
check('★ 拒绝不存在的 old', dec.amendDecision('D-999', b.id, '第 1 条').ok === false)
check('★ 拒绝不存在的 new', dec.amendDecision(a.id, 'D-999', '第 1 条').ok === false)
const again = dec.amendDecision(a.id, c.id, '第 4 条')
check('★★ 旧记录只能被修正一次（A 已指向 B）',
  again.ok === false && /已经被/.test(String(again.error || '')), JSON.stringify(again))

const d = dec.addDecision({ 内容: '已撤销的旧决定', 日期: '2026-12-02', 项目: 'fangcun-base' })
dec.setDecisionStatus(d.id, '已撤销')
const revokedOld = dec.amendDecision(d.id, b.id, '第 1 条')
check('★★ 拒绝非“有效”的旧记录', revokedOld.ok === false && /有效/.test(String(revokedOld.error || '')), JSON.stringify(revokedOld))

const e = dec.addDecision({ 内容: '有效的新决定', 日期: '2026-12-03', 项目: 'fangcun-base' })
const f = dec.addDecision({ 内容: '已撤销的修正方', 日期: '2026-12-04', 项目: 'fangcun-base' })
dec.setDecisionStatus(f.id, '已撤销')
const revokedNew = dec.amendDecision(e.id, f.id, '第 1 条')
check('★★ 拒绝非“有效”的修正方', revokedNew.ok === false && /修正方/.test(String(revokedNew.error || '')), JSON.stringify(revokedNew))

const g = dec.addDecision({ 内容: '将被整条取代的旧决定', 日期: '2026-12-05', 项目: 'fangcun-base' })
const h = dec.addDecision({ 内容: '整条取代方', 日期: '2026-12-06', 项目: 'fangcun-base' })
dec.supersedeDecision(g.id, h.id)
const supersededOld = dec.amendDecision(g.id, e.id, '第 1 条')
check('★★ 拒绝已取代的旧记录（整条作废不再部分修正）',
  supersededOld.ok === false && /有效/.test(String(supersededOld.error || '')), JSON.stringify(supersededOld))
const supersededNew = dec.amendDecision(e.id, g.id, '第 1 条')
check('★★ 拒绝已取代的修正方',
  supersededNew.ok === false && /修正方/.test(String(supersededNew.error || '')), JSON.stringify(supersededNew))

const j = dec.addDecision({ 内容: '环 A', 日期: '2026-12-07', 项目: 'fangcun-base' })
const k = dec.addDecision({ 内容: '环 B', 日期: '2026-12-08', 项目: 'fangcun-base' })
check('环 A 被 B 修正', dec.amendDecision(j.id, k.id, '第 1 条').ok === true)
const back = dec.amendDecision(k.id, j.id, '第 2 条')
check('★★ 拒绝反向修正成环',
  back.ok === false && /成环|已经被/.test(String(back.error || '')), JSON.stringify(back))

const bare = dec.setDecisionStatus(a.id, '已取代')
check('★★ 已取代不能裸设（必须走 supersedeDecision）',
  bare.ok === false && /supersedeDecision/.test(String(bare.error || '')), JSON.stringify(bare))

// ── 人工决定只读 ─────────────────────────────────────────────────────
fs.writeFileSync(path.join(TASK, '决定.md'), [
  '# 决定',
  '',
  '## D-20261210-02 · 人工决定不许从界面修正',
  '',
  '- **选**：只读。',
  '- **出处**：test',
  '',
].join('\n'), 'utf-8')
const humanOld = dec.amendDecision('D-20261210-02', e.id, '第 1 条')
check('★★ 人工 决定.md 条目只读（old）',
  humanOld.ok === false && /决定\.md/.test(String(humanOld.error || '')), JSON.stringify(humanOld))
const humanNew = dec.amendDecision(e.id, 'D-20261210-02', '第 1 条')
check('★★ 人工 决定.md 条目只读（new）',
  humanNew.ok === false && /决定\.md/.test(String(humanNew.error || '')), JSON.stringify(humanNew))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
