#!/usr/bin/env node
/**
 * 推进条纯逻辑（2026-12-02 · 卡「方寸没有『做到哪一步』的单一视图」）
 *
 * 用户原话：「事实上整个方寸里现在没有任何一处能让我看做到哪一步了。」
 *
 * 这一套断言钉的不是"能算出一句话"，而是**这句话不许说假话**：
 *   ① 缺数据 → 说「读不到」，**绝不报 0**（报 0 会被读成"没有"）；
 *   ② 空状态算未完成（没填 ≠ 做完）；
 *   ③ 天数认不出就不算，绝不折算成 0（0 天 = "今天刚动过"，是假事实）；
 *   ④ 当前阶段 = 第一个不是「完成」的，按计划文件顺序（施工顺序）；
 *   ⑤ 全完成时不许编一个阶段出来。
 *
 * 真跑编译产物 `dist/shared/progressStrip.js`（界面用的同一份），不另写一套算。
 * 运行：node scripts/test/e2e-progress-strip.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'progressStrip.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}

if (!fs.existsSync(ART)) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）  → ' + ART)
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const { buildProgressStrip, nextActionOf } = require(ART)

const NOW = Date.parse('2026-12-02T12:00:00.000Z')
const plan = (stages) => ({ file: 'demo.md', title: '演示 · 作战计划', stages })
const task = (status, updated) => ({ status, updated })

console.log('== ① 当前阶段 = 第一个不是「完成」的（按计划顺序）==')
{
  const s = buildProgressStrip({
    plans: [plan([
      { id: 'P0', title: '格式', status: '完成' },
      { id: 'P1', title: '页签', status: '已冻结' },
      { id: 'P2', title: '记忆', status: '未完成' },
    ])],
    tasks: [task('待办', '2026-12-01T00:00:00.000Z')],
    now: NOW,
  })
  check('★★ 跳过已完成的，落在第一个非完成阶段',
    !!s.stage && s.stage.id === 'P1' && s.stage.status === '已冻结', JSON.stringify(s.stage))
  check('★ 阶段账三个数分开算（完成/已冻结/待做）',
    s.plans.done === 1 && s.plans.frozen === 1 && s.plans.open === 1 && s.plans.total === 3,
    JSON.stringify(s.plans))
  check('★ 条上带项目名与阶段号（人要能对上计划卡）',
    /演示/.test(s.text) && /P1/.test(s.text), s.text)
  check('★ 项目 id 从文件名来（点条要能跳到那一项目的计划页）',
    s.stage.projectId === 'demo' && s.stage.file === 'demo.md', JSON.stringify(s.stage))
}

console.log('\n== ② 缺数据不许报 0 ==')
{
  const none = buildProgressStrip({ plans: [], tasks: [], now: NOW })
  check('★★ 计划和任务都读不到 → 明说「读不到 / 还没有」，不是"未完成卡 0"',
    /还没有计划卡/.test(none.text) && !/未完成卡 0/.test(none.text), none.text)
  check('★★ 读失败要写「读不到」（不是当成没有）',
    /读不到计划/.test(buildProgressStrip({ plans: [], tasks: [task('待办')], plansError: 'EBUSY', now: NOW }).text))
  check('★★ 任务读失败也要说读不到（不是 0 张）',
    /读不到任务/.test(buildProgressStrip({ plans: [plan([{ id: 'P0', title: 'x', status: '已冻结' }])], tasks: [], tasksError: 'ECONNRESET', now: NOW }).text))
  check('★ missing 逐条点名（界面 tooltip 用它）',
    buildProgressStrip({ plans: [], tasks: [], now: NOW }).missing.length === 2)
  check('★ 都有数据时 missing 为空、ok=true',
    buildProgressStrip({ plans: [plan([{ id: 'P0', title: 'x', status: '完成' }])], tasks: [task('待办')], now: NOW }).ok === true)
}

console.log('\n== ③ 未完成卡的计数口径 ==')
{
  const s = buildProgressStrip({
    plans: [plan([{ id: 'P0', title: 'x', status: '完成' }])],
    tasks: [
      task('进行中', '2026-11-20T00:00:00.000Z'),
      task('待办', '2026-11-01T00:00:00.000Z'),
      task('', '2026-12-01T00:00:00.000Z'),          // 空状态 = 未完成（不是做完）
      task('完成', '2026-01-01T00:00:00.000Z'),      // 终态不计
      task('驳回', '2026-01-01T00:00:00.000Z'),
      task('已取消', '2026-01-01T00:00:00.000Z'),
    ],
    now: NOW,
  })
  check('★★ 终态（完成/驳回/已取消）不进未完成卡；空状态算未完成',
    s.cards.open === 3, JSON.stringify(s.cards))
  check('★ 其中「进行中」单独计数', s.cards.doing === 1, JSON.stringify(s.cards))
  check('★★ 最久天数按未完成卡的最大值算（已完成的旧卡不许把天数拉大）',
    s.cards.oldestDays === 31, String(s.cards.oldestDays))
}

console.log('\n== ④ 坏日期不许折算成 0 ==')
{
  const s = buildProgressStrip({
    plans: [plan([{ id: 'P0', title: 'x', status: '完成' }])],
    tasks: [task('待办', '不是日期'), task('待办', '')],
    now: NOW,
  })
  check('★★ 认不出日期 → oldestDays = null（不是 0）',
    s.cards.oldestDays === null && s.cards.open === 2, JSON.stringify(s.cards))
  check('★ 一条都认不出时不写「最久 0 天」', !/最久/.test(s.text), s.text)
  const sec = buildProgressStrip({
    plans: [plan([{ id: 'P0', title: 'x', status: '完成' }])],
    tasks: [task('待办', String(Math.floor((NOW - 2 * 86400000) / 1000)))],   // 秒级时间戳
    now: NOW,
  })
  check('★ 秒级数字时间戳也认（数据里两种都有）', sec.cards.oldestDays === 2, String(sec.cards.oldestDays))
}

console.log('\n== ⑤ 全完成时不许编阶段 ==')
{
  const s = buildProgressStrip({
    plans: [plan([{ id: 'P0', title: 'x', status: '完成' }, { id: 'P1', title: 'y', status: '完成' }])],
    tasks: [task('完成')],
    now: NOW,
  })
  check('★★ 全部完成 → stage=null（不硬指一张）', s.stage === null, JSON.stringify(s.stage))
  check('★★ 条上说「所有阶段都已完成」，不是空白也不是"未完成"',
    /所有阶段都已完成/.test(s.text), s.text)
  check('★ 没有当前阶段时 nextAction 为空串（不编一个假动作）', nextActionOf(s) === '', nextActionOf(s))
}

console.log('\n== ⑥ 下一步动作是人话（用户不知道"推进这一格"是什么）==')
{
  const st = (status) => nextActionOf(buildProgressStrip({
    plans: [plan([{ id: 'P0', title: 'x', status }])], tasks: [task('待办')], now: NOW,
  }))
  check('★ 已冻结 → 先跑验收再确认', /跑验收/.test(st('已冻结')), st('已冻结'))
  check('★ 未完成 → 重跑验收', /重跑验收/.test(st('未完成')), st('未完成'))
  check('★ 待裁决 → 通过或打回', /通过/.test(st('待裁决')), st('待裁决'))
  check('★★ 三句话里都不许出现「推进这一格」这种内部词',
    ['已冻结', '未完成', '待裁决'].every((x) => !/推进这一格/.test(st(x))))
}

console.log('\n== ⑦ 坏输入不抛（界面拿它直接渲染）==')
{
  let ok = true
  try {
    buildProgressStrip({ plans: null, tasks: 'oops', now: NaN })
    buildProgressStrip(undefined)
    buildProgressStrip({ plans: [null, { file: 'a.md', stages: [null, {}] }], tasks: [null, {}] })
  } catch (e) { ok = false; console.log('  抛了：' + (e && e.message)) }
  check('★★ null / 非数组 / 空元素一律不抛', ok)

  const REAL = path.join(REPO, 'task-data', 'plans', 'fangcun-base.md')
  check('★ 真实的计划卡还在（这条断言不是为假想数据写的）', fs.existsSync(REAL))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('\n失败项：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail ? 1 : 0)
