#!/usr/bin/env node
/**
 * 规则段里的「该问的必须问」（2026-12-06 · P24）
 *
 * 由来：卡 91f13342 实测 500 条插件日志 / 14 个会话，问卷类调用 **0 次**。
 * 只加工具不够 —— 规则段里没有一条告诉模型“什么时候该停下来问”。
 *
 * 这一套钉四件事：
 *  ① `RULES_TEXT` 里真的有 `QN_RULE`（不是导出了却没人拼进去）；
 *  ② `QN_RULE` 含三条触发条件：≥2 件要拍板 / 不可逆 / 外部依赖；
 *  ③ 规则段总长 ≤3984 字（旧 3784 + 200，防它继续膨胀）；
 *  ④ 突变：把 `qnRule` 置空，规则段里就不该再有 `fangcun_qn_propose` —— 否则
 *     “加了”与“没加”在测试里长得一样。
 *
 * 运行：node scripts/test/e2e-rules-trigger.cjs
 */
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const REPO = path.resolve(__dirname, '..', '..')
const PROMPT = path.join(REPO, '..', 'dsh-fangcun', 'lib', 'prompt.js')
const TOOL = path.join(REPO, '..', 'dsh-fangcun', 'lib', 'tool.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

async function main() {
  console.log('== 规则段 · 该问的必须问 ==')
  if (!check('★★ 插件 prompt.js 在（同级仓 dsh-fangcun）', fs.existsSync(PROMPT), PROMPT)) {
    console.log(`\nRESULT ${pass} / ${fail}`)
    process.exit(1)
  }
  const m = await import(pathToFileURL(PROMPT).href)
  const { RULES_TEXT, QN_RULE, buildRulesText } = m

  check('★★ QN_RULE 存在且不是空话（>60 字）', typeof QN_RULE === 'string' && QN_RULE.length > 60,
    String(QN_RULE || '').slice(0, 80))
  check('★★ RULES_TEXT 真的拼进了 QN_RULE（不是导出了却没人用）',
    typeof RULES_TEXT === 'string' && RULES_TEXT.includes(QN_RULE))
  check('★★ 点名一等工具 fangcun_qn_propose', /fangcun_qn_propose/.test(QN_RULE), QN_RULE)
  check('★★ 触发条件 1：≥2 件要拍板', /≥2|2 件|两件/.test(QN_RULE), QN_RULE)
  check('★★ 触发条件 2：不可逆', /不可逆/.test(QN_RULE), QN_RULE)
  check('★★ 触发条件 3：外部依赖', /外部依赖|外部条件/.test(QN_RULE), QN_RULE)
  check('★★ 反面也写了：能自决的写依据 + 怎么退，不许拿“问你”当借口',
    /自决/.test(QN_RULE) && /依据/.test(QN_RULE) && /怎么退/.test(QN_RULE), QN_RULE)
  check('★★ 规则段总长 ≤3984 字（旧 3784 + 200）', RULES_TEXT.length <= 3984, String(RULES_TEXT.length))

  // 突变：置空后规则段里不该再有这个工具名
  check('★★ 突变：QN_RULE 置空 → 规则段里没有 fangcun_qn_propose',
    !buildRulesText('').includes('fangcun_qn_propose'))
  check('★ 突变对照：带 QN_RULE → 规则段里有 fangcun_qn_propose',
    buildRulesText(QN_RULE).includes('fangcun_qn_propose'))

  // 工具面与规则段是同一套：四个 qn 工具都在 TOOL_ROUTES
  const toolMod = await import(pathToFileURL(TOOL).href)
  for (const name of ['fangcun_qn_list', 'fangcun_qn_get', 'fangcun_qn_propose', 'fangcun_qn_bank_import']) {
    check(`★★ 工具面含 ${name}`, name in toolMod.TOOL_ROUTES, JSON.stringify(toolMod.TOOL_ROUTES))
  }
  check('★★ 公开工具名与规则段点名的名字对得上（fangcun_qn_propose）',
    RULES_TEXT.includes('fangcun_qn_propose'))

  console.log('')
  if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
  console.log(`RESULT ${pass} / ${pass + fail}`)
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : String(e))
  process.exit(1)
})
