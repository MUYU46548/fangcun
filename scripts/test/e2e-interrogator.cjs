#!/usr/bin/env node
/**
 * L3 拷问官（确定性二次意见，2026-12-06 · P26）
 *
 * 用户要的不是“再一个评分器”，是**能指出具体缺陷、带证据的二次意见**。
 * 这一层不调模型：只查结论卡 / 结果记录 / 占位话 / 证据。
 *
 * 这一套钉四件事：
 *  ① 一坏一好必须一拒一过（盲测；两边都过 = 没牙）；
 *  ② 缺陷必须点名（占位话 / 没结果记录 / 没证据）；
 *  ③ 单次 >50k token → 直接拒，不许悄悄截断；
 *  ④ 产物只是“二次意见”，不冒充独立裁决。
 *
 * 运行：node scripts/test/e2e-interrogator.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'interrogator.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}
const { interrogate, INTERROGATOR_MAX_TOKENS } = require(ART)

const GOOD_VERDICT = [
  '## 结论卡',
  '- 结论：通过',
  '- 会错条件：如果没跑 e2e 就通过；如果证据指不回文件',
  '- 证据：desktop/src/main/mcp/tools.ts:1',
].join('\n')
const GOOD_TARGET = [
  '## 结果记录',
  '- cmd: node scripts/test/e2e-interrogator.cjs → 12 / 0',
  '- 文件：desktop/src/shared/interrogator.ts',
].join('\n')
const BAD_VERDICT = [
  '## 结论卡',
  '- 结论：通过',
  '- 会错条件：如果没跑测试；如果没有对照',
  '- 证据：我看了，没问题',
].join('\n')
const BAD_TARGET = '## 结果记录\n- TODO 待补\n- 应该没问题\n'

console.log('== ① 一坏一好：盲测必须分得清 ==')
const good = interrogate({ verdictBody: GOOD_VERDICT, targetBody: GOOD_TARGET })
const bad = interrogate({ verdictBody: BAD_VERDICT, targetBody: BAD_TARGET })
check('★★ 干净件 → pass:true', good.pass === true, JSON.stringify(good.findings))
check('★★ 缺陷件 → pass:false', bad.pass === false, JSON.stringify(bad.findings))
check('★★ 盲测：一拒一过（不是两边都过）', good.pass === true && bad.pass === false)
check('★★ 缺陷件点名“占位话”', bad.findings.some((f) => f.code === 'placeholder'), JSON.stringify(bad.findings))
check('★★ 缺陷件点名“结论卡没证据”', bad.findings.some((f) => f.code === 'verdict-no-evidence'), JSON.stringify(bad.findings))

console.log('\n== ② 结论 / 结果记录 / 预算 ==')
const rejected = interrogate({
  verdictBody: GOOD_VERDICT.replace('通过', '打回'),
  targetBody: GOOD_TARGET,
})
check('★★ 结论=打回 → 不过', rejected.pass === false && rejected.findings.some((f) => f.code === 'verdict-not-pass'))
const noResult = interrogate({ verdictBody: GOOD_VERDICT, targetBody: '## 方案\n- 做点事\n' })
check('★★ 没「## 结果记录」→ 不过', noResult.pass === false && noResult.findings.some((f) => f.code === 'no-result-record'))
const over = interrogate({ verdictBody: GOOD_VERDICT, targetBody: GOOD_TARGET, budgetTokens: 60_000 })
check('★★ 单次 >50k token → 拒（不悄悄截断）',
  over.pass === false && over.findings.some((f) => f.code === 'budget'), JSON.stringify(over.findings))
check('★ 阈值就是 50000', INTERROGATOR_MAX_TOKENS === 50_000, String(INTERROGATOR_MAX_TOKENS))

console.log('\n== ③ 产物口径：二次意见，不是独立裁决 ==')
check('★★ note 明说“二次意见 / 不冒充独立”',
  /二次意见/.test(good.note) && /独立/.test(good.note), good.note)
check('★ 通过时给出证据引用（不是空口）', good.evidence.length > 0, JSON.stringify(good.evidence))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail ? 1 : 0)
