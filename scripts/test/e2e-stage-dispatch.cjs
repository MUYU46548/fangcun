#!/usr/bin/env node
/**
 * 阶段卡 → 施工单（2026-12-06 · P23 · 问卷 `规划功能第一版-三处出口` S2=A）
 *
 * 钉四件事：
 *  ① 纯函数：任务书带 stageId / 标题 / 技术方案 / 照抄点 / **判据原文**；
 *  ② 硬边界：没判据不许生成（判据先于实现）；stageId 必须是 P<数字>；
 *  ③ 照抄点表格：有表头/没表头都能出，竖线要转义；
 *  ④ 接线：PlanView 只对「已冻结」给按钮并上抛事件；ProjectsView 接到 ctl；App 用 dispatchToDsh。
 *
 * 运行：node scripts/test/e2e-stage-dispatch.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'stageDispatch.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 阶段卡 → 施工单 ==')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}
const { buildStageTaskBook } = require(ART)

const base = {
  project: 'fangcun-base',
  projectName: 'fangcun-base',
  planFile: 'fangcun-base.md',
  stageId: 'P23',
  title: '已冻结阶段卡「交给 DSH 做这一格」',
  what: '只做这一格，不重排计划。',
  approach: ['新增 shared/stageDispatch.ts 纯函数', 'PlanView 加按钮并上抛事件'],
  copyRows: [
    ['项', '来源', '原文'],
    ['阶段卡三块', 'task-data/plans/fangcun-base.md:214', '### P0 · 标题 / - 判据'],
  ],
  criteria: ['cmd: node scripts/test/e2e-stage-dispatch.cjs 退出码 0', "str: PlanView.vue 含「交给 DSH 做这一格」"],
}

// ① 正常生成：三块齐全
{
  const t = buildStageTaskBook(base)
  check('★★ 含 stageId 与标题', t.includes('P23') && t.includes(base.title))
  check('★★ 含计划卡文件名（知道抄哪张卡）', t.includes('fangcun-base.md'))
  check('★★ 判据逐条原文都在（不是摘要）',
    base.criteria.every((c) => t.includes(c)), JSON.stringify(base.criteria))
  check('★ 技术方案逐条都在', base.approach.every((a) => t.includes(a)))
  check('★★ 照抄点原文在表里', t.includes('### P0 · 标题 / - 判据'))
  check('★ 说明只做这一格、不重排（防越界）', /只做这一格/.test(t) && /不要重排计划顺序/.test(t))
  check('★ 不设完成/驳回（签字是用户的）', /完成.*驳回.*用户的签字/.test(t))
}

// ①b 项目记忆 / 已拍板（2026-12-06 · P25）
{
  const withMem = buildStageTaskBook({
    ...base,
    memories: ['派单前先读契约（mem-ctx-1）', '别用字符串比版本（mem-2）'],
    decisions: ['D-378', 'D-374', 'D-372'],
  })
  check('★★ 项目记忆 claim 进单', /- 项目记忆：派单前先读契约（mem-ctx-1）/.test(withMem), withMem.slice(0, 300))
  check('★★ 已拍板带最近 2 条决策 id（多传的截掉）',
    /- 已拍板：D-378、D-374/.test(withMem) && !/- 已拍板：.*D-372/.test(withMem))
  const noMem = buildStageTaskBook({ ...base })
  check('★★ 没有记忆写「无相关记忆」（不是留空）', /- 项目记忆：无相关记忆/.test(noMem))
  check('★ 没有决策写「无相关决策」', /- 已拍板：无相关决策/.test(noMem))
  const failed = buildStageTaskBook({
    ...base, memoryUnavailable: true, decisionsUnavailable: true,
  })
  check('★★ 读失败写「读不到」，不许伪装成「无相关记忆」',
    /- 项目记忆：读不到（不是“无相关记忆”）/.test(failed)
    && /- 已拍板：读不到（不是“无相关决策”）/.test(failed), failed.slice(0, 300))
  const capped = buildStageTaskBook({
    ...base,
    memories: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'],
  })
  check('★ 记忆最多 5 条（第 6 条不许进）', capped.includes('- 项目记忆：m5') && !capped.includes('- 项目记忆：m6'))
}

// ② 硬边界
{
  let e1 = ''
  try { buildStageTaskBook({ ...base, criteria: [] }) } catch (e) { e1 = String(e.message || e) }
  check('★★ 没判据 → 直接拒（判据先于实现）', /没有判据/.test(e1), e1)
  let e2 = ''
  try { buildStageTaskBook({ ...base, stageId: '阶段一' }) } catch (e) { e2 = String(e.message || e) }
  check('★★ stageId 不是 P<数字> → 拒', /P8/.test(e2), e2)
  let e3 = ''
  try { buildStageTaskBook({ ...base, title: '  ' }) } catch (e) { e3 = String(e.message || e) }
  check('★ 标题为空 → 拒', /标题/.test(e3), e3)
}

// ③ 照抄点表格
{
  const noHeader = buildStageTaskBook({ ...base, copyRows: [['只一行', '备注', 'a|b']] })
  check('★ 没表头时补「项 / 来源 / 原文」', noHeader.includes('| 项 | 来源 | 原文 |'))
  check('★ 单元格里的竖线被转义（不把表格撑坏）', noHeader.includes('a\\|b'), noHeader.split('\n').filter((l) => l.includes('a')).join(' | '))
  const sep = buildStageTaskBook({
    ...base,
    copyRows: [['项', '来源', '原文'], ['---', '---', '---'], ['x', 'y', 'z']],
  })
  const sepLines = sep.split('\n').filter((l) => /^\|\s*---\s*\|\s*---\s*\|\s*---\s*\|$/.test(l))
  check('★★ 分隔行不会被当成数据行（表里只剩一条分隔线）', sepLines.length === 1, JSON.stringify(sepLines))
}

// ④ 接线（源码）
{
  const plan = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanView.vue'), 'utf8')
  check('★★ PlanView 上抛 dispatch-stage 事件', /'dispatch-stage'/.test(plan))
  check('★★ 按钮只在「已冻结」出现（canDispatchStage 口径）',
    /function canDispatchStage[\s\S]{0,200}=== '已冻结'/.test(plan) && /v-if="canDispatchStage\(s\)"/.test(plan))
  check('★ 按钮文案就在模板里', /交给 DSH 做这一格/.test(plan))
  const proj = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'ProjectsView.vue'), 'utf8')
  check('★★ ProjectsView 把事件接到 ctl.dispatchStage', /@dispatch-stage="ctl\.dispatchStage"/.test(proj))
  const app = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf8')
  check('★★ App 用 buildStageTaskBook 生成施工单', /buildStageTaskBook\(/.test(app))
  // 2026-12-08（卡 1207-1）：阶段单多带一个「回执」参数（第 4 个），
  // 用于把「这一单为哪一阶段派的」记进回执索引。判据改成「前三个参数一字不差 + 第 4 个可有可无」——
  // 既钉住"仍走同一条通道、没另开"，又不因为多带一个索引参数而假红。
  check('★★ 派单仍走 dispatchToDsh（不新开通道）',
    /async function dispatchStage[\s\S]{0,6000}dispatchToDsh\(\{ id: project, name: project \}, 'work', book[,)]/.test(app),
    (() => { const m = /async function dispatchStage[\s\S]{0,6000}dispatchToDsh\([^\n]*/.exec(app); return m ? m[0].slice(-80) : '(没找到)' })())
  check('★★ 阶段单真的取项目记忆与已拍板（不是只写在函数签名里）',
    /memoryBriefing\?\./.test(app) && /decisionList\?\./.test(app)
    && /memories,/.test(app) && /decisions,/.test(app))
  check('★ dispatchStage 已挂进项目页控制器（不然按钮点了没反应）', /dispatchStage,/.test(app))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
