#!/usr/bin/env node
/**
 * 规划 · 交付物切片 / 风险依赖层守卫（2026-12-15 · 卡 27d2327f）
 *
 * 用户 2026-12-15 拍板：
 *   · 推倒旧八节，交付物切片为主节；
 *   · 风险、依赖结构化放第一版（依据 → 传导路径 → 先处理哪条）；
 *   · 每片至少 1 条机检 + 1 条人检 + 需求编号；缺了不许批准。
 *
 * 只查不改。
 */
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8')
const dispatch = read('desktop/src/shared/planDispatch.ts')
const planning = read('desktop/src/main/data/planning.ts')
const parser = read('desktop/src/shared/planArtifact.ts')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

check('★ 规划任务书要求“## 交付物切片”为主节', /##\s*交付物切片/.test(dispatch))
check('★ 任务书要求每片写清机检 / 人检 / 需求编号 / 用户能做什么',
  /机检/.test(dispatch) && /人检/.test(dispatch) && /Q-001/.test(dispatch) && /用户能做什么/.test(dispatch))
check('★ 任务书要求“风险与依赖”结构化（依据 / 传导路径 / 先处理）',
  /##\s*风险与依赖/.test(dispatch) && /依据/.test(dispatch) && /传导路径/.test(dispatch) && /先处理/.test(dispatch))
check('★★ 任务书明确旧八节推倒', /推倒旧八节|不再要求/.test(dispatch))
check('★★ 主进程有 slices / risks 字段', /slices\s*:/.test(planning) && /risks\s*:/.test(planning))
check('★★ 批准闸调用 validatePlanArtifact（同一套口径）', /validatePlanArtifact\(/.test(planning))
check('★★ 解析器要求每片至少 1 条机检 + 1 条人检',
  /缺“机检”/.test(parser) && /缺“人检”/.test(parser) && /缺“需求”/.test(parser))
check('★★ 解析器拒绝写不出链条的传导路径', /写不出链条/.test(parser))
check('★★ 批准闸拒绝没有交付物切片 / 没有风险依赖', /没有切片/.test(planning) || /交付物切片/.test(planning))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
