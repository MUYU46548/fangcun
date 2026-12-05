#!/usr/bin/env node
/**
 * 规划团队（照 WorkBuddy 专家团）· 2026-12-05 · 暮雨「先抄别人的作业」
 *
 * 作业原文：WorkBuddy 安装版
 *   `resources/plugins/workbuddy-builtin/skills/expert-manager/references/team-spec.md`
 * 它做对的四件事：角色分开 / SOP 分 Phase / 信息经主理人中转 / 裁决角色必须给结论。
 *
 * 这套守卫钉：
 *  ① 团队角色与 SOP 完整（主理人 + 产品/架构/考古/风险；并行→串行→汇编）；
 *  ② 五条铁律在（主理人不代写、不直连、Phase 2 吃原文、裁决不回避、不跳步）；
 *  ③ 两份规划任务书（定向 / 全项目）都真的带上了这段，不是只写在 shared 里；
 *  ④ 汇编产物里仍有「方案拷问」六答（接住 12-05 的闸）。
 *
 * 运行：node scripts/test/e2e-plan-team.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const TEAM = path.join(REPO, 'desktop', 'dist', 'shared', 'planTeam.js')
const DISPATCH = path.join(REPO, 'desktop', 'dist', 'shared', 'planDispatch.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 规划团队（照 WorkBuddy 专家团）==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(TEAM) && fs.existsSync(DISPATCH), TEAM)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const { PLAN_TEAM_ROLES, PLAN_TEAM_SOP, PLAN_TEAM_RULES, buildPlanTeamBrief } = require(TEAM)
const D = require(DISPATCH)
const brief = buildPlanTeamBrief()

// ① 角色：主理人 + 四个专业角色（产品 / 架构 / 考古 / 风险）
{
  const ids = PLAN_TEAM_ROLES.map((r) => r.id)
  check('★★ 五个角色：主理人 + 产品 + 架构 + 考古 + 风险',
    ['lead', 'pm', 'arch', 'archaeologist', 'risk'].every((x) => ids.includes(x)), ids.join(','))
  check('★★ 每个角色都有"只回答什么"和"交出什么"（不是空头衔）',
    PLAN_TEAM_ROLES.every((r) => r.job.length >= 8 && r.deliver.length >= 8))
  check('★ 主理人明确"不代写成员产出"',
    /不代写|不代.{0,4}写/.test(PLAN_TEAM_ROLES.find((r) => r.id === 'lead').job))
}

// ② SOP：并行取证 → 串行裁决 → 汇编
{
  const phases = PLAN_TEAM_SOP.map((p) => p.mode + ':' + p.roles.join('+'))
  check('★★ SOP 三段：并行取证 / 串行裁决 / 主理人汇编',
    phases.length === 3
      && phases[0].startsWith('parallel:') && phases[0].includes('pm') && phases[0].includes('arch') && phases[0].includes('archaeologist')
      && phases[1].startsWith('serial:') && phases[1].includes('risk')
      && phases[2].startsWith('serial:') && phases[2].includes('lead'), phases.join(' | '))
}

// ③ 铁律五条
{
  check('★★ 五条协作铁律都在', PLAN_TEAM_RULES.length === 5, String(PLAN_TEAM_RULES.length))
  const all = PLAN_TEAM_RULES.join('\n')
  check('★★ 铁律含：不代写 / 不直连 / Phase 2 吃原文 / 裁决给结论 / 不跳步',
    /不代写|不许代写/.test(all) && /直连/.test(all) && /原文/.test(all)
      && /明确结论|不许"看情况/.test(all) && /不许跳|顺序不许跳/.test(all), all)
  check('★ 交给 DSH 的做法写清楚了（用 subagent，而不是 WorkBuddy 的 TeamCreate）',
    /subagent/.test(brief) && !/TeamCreate/.test(brief))
}

// ④ 任务书真的带上了
{
  const full = D.buildPlanTaskBook({ project: 'fangcun-base', projectName: '方寸', mode: 'full', today: '2026-12-05' })
  const targeted = D.buildPlanTaskBook({
    project: 'fangcun-base', projectName: '方寸', mode: 'targeted',
    focus: '只规划阻塞功能', today: '2026-12-05',
  })
  const withTarget = D.buildPlanTaskBook({
    project: 'fangcun-base', projectName: '方寸', mode: 'targeted',
    focus: '只规划阻塞功能', decision: '阻塞功能重做还是先补输入', better: '退化就红（对 v20261203a 基线）',
    today: '2026-12-05',
  })
  for (const [name, text] of [['全项目', full], ['定向', targeted]]) {
    check(`★★ ${name}任务书带「规划团队」段`, /## 规划团队（照 WorkBuddy 专家团/.test(text), '')
    check(`★★ ${name}任务书带四个专业角色`,
      ['产品经理', '架构师', '代码考古', '风险与 QA'].every((x) => text.includes(x)), '')
    check(`★ ${name}任务书保留六答（接住方案拷问闸）`, /## 方案拷问/.test(text), '')
    check(`★★ ${name}任务书带「这次规划的靶子」两问`, /## 这次规划的靶子/.test(text)
      && /替哪个决定服务/.test(text) && /什么算更好/.test(text), '')
  }
  check('★★ 用户填的两问原样进任务书', withTarget.includes('阻塞功能重做还是先补输入')
    && withTarget.includes('退化就红（对 v20261203a 基线）'), '')
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
