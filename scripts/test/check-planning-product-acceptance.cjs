#!/usr/bin/env node
/**
 * 规划 · 成品验收层守卫（2026-12-13）
 *
 * 只查不改：
 *   ① 规划任务书必须要求 `## 成品验收`，且写清 3 条机检 + 2 条人检 + 不做；
 *   ② 主进程批准闸必须读 `productAcceptance`，缺了拒绝批准；
 *   ③ 反向样例：没有成品验收的文本必须判失败。
 *
 * 运行：node scripts/test/check-planning-product-acceptance.cjs
 */
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8')
const dispatch = read('desktop/src/shared/planDispatch.ts')
const planning = read('desktop/src/main/data/planning.ts')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

function hasProductAcceptance(text) {
  return /##\s*成品验收/.test(text) && /机检/.test(text) && /人检/.test(text)
}

check('★ 规划任务书要求“## 成品验收”', /##\s*成品验收/.test(dispatch))
check('★ 任务书写清“3 条机检 + 2 条人检 + 不做”',
  /3\s*条机检/.test(dispatch) && /2\s*条人检/.test(dispatch) && /不做/.test(dispatch))
check('★★ 任务书明确“没有成品验收不算完成”', /没有成品验收|不算完成/.test(dispatch))
check('★★ 主进程有 productAcceptance 字段', /productAcceptance/.test(planning))
check('★★ 批准闸要求 machine >= 3 且 human >= 2',
  /machine\s*>=\s*3/.test(planning) && /human\s*>=\s*2/.test(planning))
check('★★ 缺成品验收时批准闸返回错误', /缺成品验收/.test(planning))

const good = '## 成品验收\n- 机检：启动\n- 机检：核心闭环\n- 机检：存档读回\n- 人检：截图\n- 人检：录屏'
const bad = '## 目标\n只有目标，没有成品验收'
check('反向样例：缺成品验收会被判失败', !hasProductAcceptance(bad))
check('正向样例：3 机检 + 2 人检会被判通过', hasProductAcceptance(good))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
