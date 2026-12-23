#!/usr/bin/env node
/**
 * 作战计划页（0.6.0 P1）—— 数据层 + 接线断言
 *
 * P1 的判据写在计划卡里，这里是它的执行版：
 *   cmd  : 本脚本退出码 0
 *   str  : `PlanView.vue` 含三种动作分支，且每支都有写文件路径（不是假按钮）
 *   num  : 打回后重读文件，`打回理由:` 非空（反例：不写 → 精确红）
 *   file : 项目页摆法注册处**不再含** `plan`（H3：旧作战计划子页签移除），摆法总数 = 9
 *
 * 另外钉住两件最容易做错的事：
 *   ① **缺块不许通过**（界面禁用只是第一道，主进程也要拦）；
 *   ② 写裁决是**行级就地改**，不许把表格/缩进/修订记录洗一遍。
 *
 * 运行：node scripts/test/e2e-plan-tab.cjs
 */
const fs = require('fs')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist')
const PLANS = path.join(DIST, 'main', 'data', 'plans.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) } else {
    fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
  return !!cond
}

if (!fs.existsSync(PLANS)) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）  → ' + PLANS)
  console.log('RESULT 0 / 1')
  process.exit(1)
}

// ── 临时数据根（绝不动真实 task-data）────────────────────────────────────
const Module = require('module')
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}
const TMP = mkTmp('fc-plan-')
// setDataDir 要求目录里已经有 registry.yaml 或 task-data（防手滑指错盘）
fs.mkdirSync(path.join(TMP, 'task-data', 'plans'), { recursive: true })
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(TMP)

const plans = require(PLANS)
const PLAN_PATH = path.join(TMP, 'task-data', 'plans', 'demo.md')

const GOOD = `# 演示项目 · 作战计划

- 状态: 待裁决
- 版本: v1

---

## 阶段卡

### P0 · 齐全的一张

- 状态: 已冻结
- 做什么: 演示三块齐全。

- 技术方案:
  - 第一句方案
  - 第二句方案

- 照抄点:

| 抄哪块 | 落到哪 | 不抄什么 | 怎么算抄到位 |
|---|---|---|---|
| GitHub PR review | 三个动作 | 审批链 | num: 动作数恒为 3 |

- 判据:
  - cmd: \`node x.cjs\` 退出码 0
  - num: 动作数 = 3

### P1 · 缺判据的一张

- 状态: 待裁决
- 做什么: 少一块。

- 技术方案:
  - 有方案

- 照抄点:

| 抄哪块 | 落到哪 | 不抄什么 | 怎么算抄到位 |
|---|---|---|---|
| Linear | 卡片 | 评论 | num: ≤4 |

### P2 · 缺照抄点的一张

- 状态: 待裁决
- 做什么: 少表格。

- 技术方案:
  - 有方案

- 判据:
  - num: 数量 = 1

## 修订记录

- 2026-10-29 · v1 冻结
`

fs.writeFileSync(PLAN_PATH, GOOD, 'utf-8')

console.log('== ① 读取：三块解析与缺块点名 ==')

const doc = plans.readPlan('demo.md')
check('★ 读到 3 张阶段卡', doc && doc.stages.length === 3, String(doc && doc.stages.length))
const s0 = doc.stages.find((s) => s.id === 'P0')
const s1 = doc.stages.find((s) => s.id === 'P1')
const s2 = doc.stages.find((s) => s.id === 'P2')
check('★★ 三块齐全的那张：missing 为空', s0 && s0.missing.length === 0, JSON.stringify(s0 && s0.missing))
check('★★ 缺判据 → missing 里点名“判据”', s1 && s1.missing.includes('判据'), JSON.stringify(s1 && s1.missing))
check('★★ 缺照抄点 → missing 里点名“照抄点”', s2 && s2.missing.includes('照抄点'), JSON.stringify(s2 && s2.missing))
check('★ 表头/分隔线/数据行都解出来了（3 行）', s0 && s0.copyRows.length === 3, String(s0 && s0.copyRows.length))
check('★ 标题与修订记录都读到了', /演示项目/.test(doc.title) && doc.revision.length === 1,
  JSON.stringify({ title: doc.title, rev: doc.revision }))

console.log('\n== ② 通过：缺块必须被主进程拦下（不能只靠按钮禁用）==')

const badPass = plans.writePlanVerdict({ file: 'demo.md', stageId: 'P1', action: 'pass' })
check('★★ 缺判据的卡“通过”被拒，且说明缺什么',
  !badPass.ok && /缺/.test(String(badPass.error)), String(badPass.error))

const okPass = plans.writePlanVerdict({ file: 'demo.md', stageId: 'P0', action: 'pass' })
const afterPass = plans.readPlan('demo.md')
const p0After = afterPass.stages.find((s) => s.id === 'P0')
check('★ 齐全的卡能通过', okPass.ok === true, String(okPass.error))
check('★ 通过后状态写进文件（已冻结）', p0After.status === '已冻结', p0After.status)
check('★ 通过留了裁决行（含日期与“通过”）', /通过/.test(p0After.verdict) && /\d{4}-\d{2}-\d{2}/.test(p0After.verdict), p0After.verdict)
check('★ 修订记录多了一行（ADR supersede 的最小版）', afterPass.revision.length === 2,
  JSON.stringify(afterPass.revision))

console.log('\n== ③ 打回：必须真写进文件（空理由不许提交）==')

const emptyReject = plans.writePlanVerdict({ file: 'demo.md', stageId: 'P1', action: 'reject', text: '   ' })
check('★★ 空理由打回被拒（空着等于没打回）', !emptyReject.ok, String(emptyReject.error))

const rj = plans.writePlanVerdict({ file: 'demo.md', stageId: 'P1', action: 'reject', text: '判据里没有可执行的命令' })
const afterReject = plans.readPlan('demo.md')
const p1After = afterReject.stages.find((s) => s.id === 'P1')
const rawAfter = fs.readFileSync(PLAN_PATH, 'utf-8')
check('★★ 打回成功', rj.ok === true, String(rj.error))
check('★★ 重读文件：`打回理由:` 非空（判据 num 那条）',
  p1After.rejectReason === '判据里没有可执行的命令' && /打回理由:\s*\S/.test(rawAfter),
  p1After.rejectReason)
check('★ 打回理由同时进修订记录', afterReject.revision.some((l) => l.includes('打回')), JSON.stringify(afterReject.revision))
check('★ 打回把状态退回“待裁决”', p1After.status === '待裁决', p1After.status)

console.log('\n== ④ 改一句：留痕 + 退回未冻结 ==')

const am = plans.writePlanVerdict({ file: 'demo.md', stageId: 'P2', action: 'amend', text: '把照抄点补成四栏表' })
const afterAmend = plans.readPlan('demo.md')
const p2After = afterAmend.stages.find((s) => s.id === 'P2')
check('★ 改一句成功并留痕', am.ok && afterAmend.revision.some((l) => l.includes('改一句')), JSON.stringify(afterAmend.revision))
check('★★ 改一句后状态标“未冻结”', /未冻结/.test(p2After.status), p2After.status)

console.log('\n== ⑤ 行级就地改：表格/缩进/其它阶段不许被洗 ==')

const rawNow = fs.readFileSync(PLAN_PATH, 'utf-8')
check('★★ 表格列宽与竖线原样保留（没被重排）',
  rawNow.includes('| 抄哪块 | 落到哪 | 不抄什么 | 怎么算抄到位 |') &&
  rawNow.includes('| GitHub PR review | 三个动作 | 审批链 | num: 动作数恒为 3 |'))
check('★ 缩进列表原样保留', rawNow.includes('  - 第一句方案') && rawNow.includes('  - 第二句方案'))
check('★★ 没被改的 P0 段正文一字不动', rawNow.includes('- 做什么: 演示三块齐全。'))
check('★ 空行结构还在（不是被压缩成一段）', rawNow.includes('\n\n- 技术方案:'))

console.log('\n== ⑥ 接线：三个动作各自有写路径（源码守卫）==')

const view = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanView.vue'), 'utf-8')
check('★ PlanView 里有三个动作分支（pass / reject / amend）',
  /action === 'pass'/.test(view) && /action === 'reject'/.test(view) && /action === 'amend'/.test(view))
check('★★ 三个动作都真调 plansVerdict（不是只改本地状态）',
  /plansVerdict\(\{[\s\S]{0,120}file: doc\.file[\s\S]{0,80}action/.test(view))
check('★ 缺块时“通过”被禁用', /:disabled="busy \|\| s\.missing\.length > 0/.test(view))

const appVue = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf-8')
// 2026-11-03：项目页模板已搬进 views/ProjectsView.vue（视图刀），摆法分支去那儿找。
// 只数**项目页**那一组（别的视图也有一组 `{ v: ... }`，全篇数会把 23 当成 9）
const projBlock = (appVue.split("curView.value === 'projects'")[1] || '').split("curView.value === 'roadmap'")[0]
const optionCount = (projBlock.match(/\{ v: '[a-z]+', label:/g) || []).length
check('★★ 项目页不再注册 plan 子页签（H3：旧作战计划页签移除）',
  !/\{ v: 'plan', label:/.test(projBlock))
check('★★ 项目页摆法总数 = 9（H3 移除旧作战计划；2026-11-26 已含层厚度/竞品）', optionCount === 9, String(optionCount))
check('★ 旧规划归档入口在新规划页（不在项目页）；旧 PlanningView.vue 已物理删除', (() => {
  const planningHome = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanningHomeView.vue'), 'utf-8')
  return /open-legacy-plan/.test(planningHome) && /旧规划归档/.test(planningHome)
    && !fs.existsSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanningView.vue'))
})())
check('★ 规划页高级问卷动作由问卷页承接（规划页有 open-questions，旧页已删）', (() => {
  const planningHome = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanningHomeView.vue'), 'utf-8')
  return /open-questions/.test(planningHome)
    && !fs.existsSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanningView.vue'))
})())
check('★ 老 prefs 的 plan 有迁移（不会回到已移除页）',
  /fc_pv_view === 'plan'[\s\S]{0,140}pvView\.value = 'overview'/.test(appVue))
// ⚠ 2026-11-01（P5 DOM 实测抓到的真 bug）：white list 与 viewOptions 漂移会静默退回项目墙。
const pvViewsSrc = (appVue.match(/const PV_VIEWS: string\[\] = \[([^\]]*)\]/) || [])[1] || ''
check('★★ 摆法切换白名单不再含 plan（H3；PV_VIEWS）',
  !/'plan'/.test(pvViewsSrc), pvViewsSrc)
check('★ 白名单条数 = 摆法数（两处注册不许漂移）',
  (pvViewsSrc.match(/'[a-z]+'/g) || []).length === optionCount,
  `PV_VIEWS=${(pvViewsSrc.match(/'[a-z]+'/g) || []).length} options=${optionCount}`)

const ipc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'plan-ipc.ts'), 'utf-8')
// 2026-11-11：草案入口**明加**了两条（`plans:drafts` 只读 / `plans:proposeFromDraft` 提成），
// 原来“恒为 2”的断言随之变成误伤。判据改成**正向白名单**：只许这几个名字，多一个就红
// （与 e2e-stage-gate 里那条同口径 —— 两处都钉，防一边松了口另一边没跟上）。
const IPC_ALLOWED = ['plans:get', 'plans:verdict', 'plans:drafts', 'plans:proposeFromDraft',
  // 2026-11-26：定向规划的「规划备忘」—— 只读列表 + 改阅读状态（不借任务状态）。
  // 明加，不是偷偷开写口：写的是 `plan_memo_status` 一个字段，卡本身仍是 task-data/ 里的任务卡。
  'plans:memos', 'plans:memoStatus']
const ipcNames = (ipc.match(/guardedHandle\('([^']+)'/g) || []).map((s) => s.replace(/^guardedHandle\('/, '').replace(/'$/, ''))
check('★ 计划 IPC 只许这六个名字（草案入口 + 规划备忘是明加的；再多一个就是“偷偷加口”）',
  ipcNames.length === IPC_ALLOWED.length && IPC_ALLOWED.every((n) => ipcNames.includes(n)),
  JSON.stringify(ipcNames))

// ── 2026-12-06：判据"前缀对但机器读不懂" → 出卡那一刻就拒 ────────────────
// 用户原话：「恶心的作战计划功能每次都看不懂每次都点不掉」——
// 根因不是他不会点，而是卡上写进了一条执行器永远判不了的 str:/num:。
// 闸门必须在**出卡**这一步（点按钮的人不该替出题人擦屁股）。
{
  const badStage = plans.proposeStage({
    file: 'demo.md', stageId: 'P9', title: '判据读不懂的一张',
    approach: ['照抄点里写清楚'],
    copyRows: [['项', '来源', '原文'], ['---', '---', '---'], ['a', 'b', 'c']],
    criteria: ['str: 卡片含「三种动作」', 'num: 点它后调用 1 次'],
    deck: '不存在的卷',
  })
  check('★★ 读不懂的判据 → 出卡时就拒（不是写进去永远“未判定”）',
    badStage.ok === false && /机器读不懂/.test(String(badStage.error)), JSON.stringify(badStage))
  const goodStage = plans.proposeStage({
    file: 'demo.md', stageId: 'P10', title: '判据能读懂的一张',
    approach: ['照抄点里写清楚'],
    copyRows: [['项', '来源', '原文'], ['---', '---', '---'], ['a', 'b', 'c']],
    criteria: ["str: desktop/src/renderer/views/PlanView.vue 含 '交给 DSH 做这一格'", 'cmd: echo ok'],
    deck: '不存在的卷',
  })
  check('★ 能读懂的判据不再被格式闸拦（继续走卷闸，不是假放行）',
    /问卷|卷|deck/i.test(String(goodStage.error || '')) && !/机器读不懂/.test(String(goodStage.error || '')),
    JSON.stringify(goodStage))
}

console.log('\n== ⑦ 真卡回归：真实 fangcun-base.md 必须每张三块齐全 ==')
// 2026-10-31 实测踩过：真实卡里 `- 判据:` 与首条之间隔一个空行，
// 按"空行即结束"解析会把 8 张卡全判成**缺判据**（假红，界面上会禁止通过）。
// 这条用真文件钉住，防解析器再退回那种写法。
data.setDataDir(REPO)
const real = plans.readPlan('fangcun-base.md')
check('★★ 真卡能读出来（≥1 张）', !!real && real.stages.length >= 1, String(real && real.stages.length))
check('★★ 真卡每张都不缺块（三块齐全）',
  !!real && real.stages.every((s) => s.missing.length === 0),
  JSON.stringify((real ? real.stages : []).map((s) => s.id + ':' + (s.missing.join('/') || 'ok'))))
check('★ 真卡的判据不是空数组（空行没打断收集）',
  !!real && real.stages.every((s) => s.criteria.length > 0),
  JSON.stringify((real ? real.stages : []).map((s) => s.criteria.length)))

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) { console.log('\n失败项：'); for (const f of failures) console.log('  - ' + f) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
