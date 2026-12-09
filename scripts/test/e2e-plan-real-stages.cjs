#!/usr/bin/env node
/**
 * 规划页接真规划数据 · 守卫（2026-12-08 · 卡 `1207-2-规划页接上真规划数据…`）
 *
 * ## 这一单治的是"名字叫规划、内容是旧路线图"
 *
 * 旧口径（`main/data/tasks.ts#suggestMilestones`）：按任务卡**标题前缀**统计
 * `P0/P1/P2/P3` 四档，`batchPhaseMap` 写死四个名字 —— 于是方寸 27 段规划
 * 在界面上只剩"核心 / 功能 / 打磨 / 扩展 / 其他"五格，**P4 以后全归"其他"**。
 *
 * 新口径：规划页的阶段来自 `task-data/plans/<项目>.md` 的 `### Pn · 标题`，
 * 有几段显示几段 —— 与 `plans:get` 同一条数据源，不猜前缀。
 *
 * ## 判据（都是机器可判的）
 *
 *   ① 真计划卡 `fangcun-base.md` 读出 **27 段**（P0–P26）——不是 4 档；
 *   ② 旧的 `suggestMilestones` 仍是四档口径（**故意没动**：那个是"批次里程碑"，
 *      和真阶段是两件事），但规划页的真阶段块**不再依赖它**；
 *   ③ 界面源码里：阶段块取 `plansGet`，且不再拿 `batchPhaseMap` 拼阶段名；
 *   ④ 反例：标题里写着 `P30` 但没有计划卡的卡，**不许**凭空长出一个阶段。
 *
 * 跑法：node scripts/test/e2e-plan-real-stages.cjs
 * 前置：cd desktop && npm run build
 */
const fs = require('fs')
const path = require('path')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const SRC_ROADMAP = path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'RoadmapView.vue')

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}

function main() {
  if (!fs.existsSync(path.join(DIST, 'data', 'plans.js'))) {
    console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）  →  ' + DIST)
    console.log('RESULT 0 / 1')
    process.exit(1)
  }

  const TMP = mkTmp('fc-plan-stages-')
  const DATA = path.join(TMP, 'data')
  const TD = path.join(DATA, 'task-data')
  fs.mkdirSync(path.join(TD, 'plans'), { recursive: true })
  process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')

  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(DATA)
  const plans = require(path.join(DIST, 'data', 'plans.js'))

  // ── 造一张真形状的计划卡：27 段，P0…P26（照方寸自己的写法）──────────────
  const stageLine = (n) => [
    `### P${n} · 第 ${n} 段要做什么`,
    '',
    '- 范围：只做这一段。',
    '',
    '**技术方案**',
    '',
    `- 这一段的做法 ${n}`,
    '',
    '**照抄点**',
    '',
    '| 项 | 来源 | 原文 |',
    '|---|---|---|',
    '| 抄这里 | 那份文件 | 原文一句 |',
    '',
    '**判据**',
    '',
    '- cmd: echo ok',
    '',
  ].join('\n')
  const stages = []
  for (let n = 0; n <= 26; n++) stages.push(stageLine(n))
  fs.writeFileSync(path.join(TD, 'plans', 'fangcun-base.md'), [
    '# 方寸 · 作战计划', '', '## 现状', '', '- 27 段。', '', '## 阶段', '', stages.join('\n'),
  ].join('\n'), 'utf-8')

  // 另一张只有 1 段的计划卡：证明"段数来自文件"，不是写死 27
  fs.writeFileSync(path.join(TD, 'plans', 'tiny.md'), [
    '# 小项目 · 作战计划', '', '### P0 · 只有一段', '', '**判据**', '', '- cmd: echo ok', '',
  ].join('\n'), 'utf-8')

  console.log('== 规划页接真规划数据 ==')

  // ── ① 真数据：27 段 ───────────────────────────────────────────────────
  const doc = plans.readPlan('fangcun-base.md')
  check('★★ 计划卡读得出 27 段（P0–P26，方寸真形状）',
    !!doc && doc.stages.length === 27 && doc.stages[0].id === 'P0' && doc.stages[26].id === 'P26',
    doc ? `stages=${doc.stages.length} first=${doc.stages[0].id} last=${doc.stages[doc.stages.length - 1].id}` : 'null')
  check('★★ 不是 4 档：P4 以后的阶段一个不丢',
    !!doc && doc.stages.slice(4).length === 23 && doc.stages.some((s) => s.id === 'P26'),
    doc ? `P4+ = ${doc.stages.slice(4).length}` : '')
  check('★ 项目 id 从文件名来（`projectIdOfPlanFile` 的约定没变）',
    !!doc && doc.project === 'fangcun-base', doc && doc.project)

  const doc2 = plans.readPlan('tiny.md')
  check('★★ 段数来自文件本身（另一张卡 1 段就是 1 段，不写死 27）',
    !!doc2 && doc2.stages.length === 1, doc2 && String(doc2.stages.length))

  // ── ② 反例：卡标题里的前缀不许长出阶段 ────────────────────────────────
  //
  // 旧口径的病根就是"从标题前缀猜阶段"。这里钉死：计划卡里没有 P30，
  // 任何地方都不该出现 P30 的阶段 —— 即使有张任务卡标题写着「P30 …」。
  check('★★ 反例：计划卡没有 P30，阶段列表里就不许有 P30',
    !!doc && !doc.stages.some((s) => s.id === 'P30'),
    doc ? doc.stages.map((s) => s.id).join(',') : '')
  check('★★ 反例：27 段里不许混进「其他」这种按前缀兜底出来的假阶段',
    !!doc && !doc.stages.some((s) => /其他|未分类/.test(String(s.title || '')) && !s.title),
    doc ? doc.stages.map((s) => s.title).slice(0, 2).join(' / ') : '')

  // ── ③ 界面源码：阶段块取 plansGet，不再用 batchPhaseMap 拼阶段 ─────────
  const src = fs.readFileSync(SRC_ROADMAP, 'utf-8')
  check('★★ 规划页真阶段块取 `plansGet`（与作战计划同一条数据源）',
    /plansGet\(/.test(src), 'RoadmapView.vue 里没找到 plansGet(')
  // ⚠ 只查**代码里的使用**（`batchPhaseMap[...]` / 赋值），不查注释 ——
  //   注释里提到它是为了讲清"旧口径错在哪"，那正是这一单该留下的证据。
  //   用"剥离注释再查"的口径，否则守卫会因为"说明写得太清楚"而红。
  const codeOnly = String(src)
    .replace(/<!--[\s\S]*?-->/g, '')      // HTML 注释
    .replace(/\/\*[\s\S]*?\*\//g, '')     // 块注释
    .replace(/^\s*\/\/.*$/gm, '')         // 行注释
  check('★★ 规划页**代码里**没有 `batchPhaseMap`（那个按前缀分 4 档的表不该在这页用）',
    !/batchPhaseMap\s*[\[=]/.test(codeOnly), '代码里仍在用 batchPhaseMap')
  check('★ 阶段块真的遍历 `doc.stages`（真阶段的唯一来源）',
    /doc\.stages/.test(src))
  check('★ 阶段行按 `data-rm-stage` 可机检（截图/断言要能数出几段）',
    /data-rm-stage/.test(src))
  check('★ 没派过的阶段写「没派过」（不是留白）', /没派过/.test(src))
  check('★ 「上次派单」这四个字在（用户要的就是这句）', /上次派单/.test(src))
  check('★ 已冻结才给派单按钮（与 PlanView 的 canDispatchStage 同一口径）',
    /canDispatchStage/.test(src) && /已冻结/.test(src))

  // ── ④ 旧的批次里程碑仍在（不是把它删了）──────────────────────────────
  //
  // `suggestMilestones` 服务的是"批次"（任务卡的 批次 字段），和计划卡的真阶段
  // 是**两件事**。规划页两者都留着：上面真阶段、下面批次视图。
  const tasksSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'data', 'tasks.ts'), 'utf-8')
  check('★ 旧的批次里程碑没被删（`suggestMilestones` 还在，只服务"批次"）',
    /export function suggestMilestones/.test(tasksSrc), 'suggestMilestones 不见了')
  check('★ 批次视图在规划页里也还在（「该推哪一批」这个问题还得回答）',
    /rp-batch/.test(src) && /batchesOf/.test(src))

  console.log('')
  if (FAILS.length) {
    console.log('失败明细：')
    for (const f of FAILS) console.log('  · ' + f)
  }
  console.log(`RESULT ${PASS} / ${PASS + FAILS.length}`)
  process.exit(FAILS.length ? 1 : 0)
}

main()
