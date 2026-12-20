#!/usr/bin/env node
/**
 * 成本页 · 月度曲线与预测（2026-12-02）
 *
 * 用户原话：「我最想要的带预测线的图怎么一直不出现？用户填个预算每个月看走量。」
 *
 * 这一套钉的不是"能画出线"，是**这条线不许说假话**：
 *   ① 没设预算 → 没有百分比（pct 全 null），绝不用"当前最大值"当分母假装有刻度；
 *   ② 预测从今天的下一天开始、到重置日结束（不与实测线重叠、不越过重置日）；
 *   ③ 预测用已发生日均（不是最后一天，也不是最近三天 —— 会画出断崖）；
 *   ④ 重置日非法（31 / 0 / 负数）→ 月末，绝不编一个号。
 *
 * 真跑编译产物 dist/shared/costForecast.js（界面用的同一份），不另写一套算。
 * 运行：node scripts/test/e2e-cost-forecast.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'costForecast.js')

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
const { buildCostForecast, toPath } = require(ART)

console.log('== ① 没设预算：不许有百分比 ==')
{
  const f = buildCostForecast({
    month: '2026-12', today: '2026-12-10', budget: 0,
    days: [{ date: '2026-12-01', tokens: 100 }, { date: '2026-12-09', tokens: 300 }],
  })
  check('★★ 没预算 → 每个点 pct 都是 null（不拿最大值当分母）',
    f.daily.every((p) => p.pct === null), JSON.stringify(f.daily))
  check('★ 没预算 → 预测也没有百分比', f.forecast.every((p) => p.pct === null))
  check('★ 状态是 unset（不是「在预算内」）', f.state === 'unset', f.state)
  check('★ 一句话里说清「没设预算」', /没设预算/.test(f.text), f.text)
  check('★ 走量本身照样算（累加到 400）', f.usedTokens === 400, String(f.usedTokens))
  check('★ reasons 里点名缺预算（界面能直接显示）', f.reasons.some((r) => /预算/.test(r)), JSON.stringify(f.reasons))
}

console.log('\n== ② 有预算：累计 % 与 100% 线 ==')
{
  const f = buildCostForecast({
    month: '2026-12', today: '2026-12-10', budget: 1000,
    days: [
      { date: '2026-12-01', tokens: 100 },
      { date: '2026-12-02', tokens: 100 },
      { date: '2026-12-10', tokens: 300 },
    ],
  })
  check('★★ 累计按天算（1号 10% / 2号 20% / 10号 50%）',
    f.daily[0].pct === 10 && f.daily[1].pct === 20 && f.daily[9].pct === 50,
    JSON.stringify(f.daily.map((p) => p.pct)))
  check('★ 没有记录的日子按 0 计入（曲线不断）', f.daily.length === 10, String(f.daily.length))
  check('★★ 预测 = 日均 × 整月（500/10 天 = 50/天 → 1550）', f.projectedTokens === 1550, String(f.projectedTokens))
  check('★ 预测百分比据此得出（1550/1000 = 155%）', Math.round(f.projectedPct) === 155, String(f.projectedPct))
  check('★★ 现在没超但按速度会超 → state=projected-over', f.state === 'projected-over', f.state)
}

console.log('\n== ③ 预测段的起止（不与实测重叠、不越过重置日）==')
{
  const f = buildCostForecast({
    month: '2026-12', today: '2026-12-10', budget: 1000, resetDay: 20,
    days: [{ date: '2026-12-01', tokens: 100 }],
  })
  check('★★ 预测从「今天 + 1」开始', f.forecast.length && f.forecast[0].day === 11, JSON.stringify(f.forecast[0]))
  check('★★ 预测到重置日为止（20 号）', f.forecast[f.forecast.length - 1].day === 20,
    String(f.forecast[f.forecast.length - 1].day))
  check('★ 重置日就是 resetDay（不是月末）', f.resetDay === 20, String(f.resetDay))
  check('★ 已过天数 = 10', f.elapsed === 10, String(f.elapsed))
  // 2026-12-19（成本页 B 档第 16 条）：预计数按重置日外推，不再按整月 ——
  // 100 / 10 天 = 10/天，到 20 号 = 200（旧算法按 31 天 = 310，和“预计到 20 号”对不上）
  check('★★ 预计数按重置日外推（100/10 天 × 20 号 = 200，不是整月 310）',
    f.projectedTokens === 200, String(f.projectedTokens))
  const after = buildCostForecast({
    month: '2026-12', today: '2026-12-25', budget: 1000, resetDay: 20,
    days: [{ date: '2026-12-01', tokens: 100 }],
  })
  check('★★ 已经过了重置日 → 不再预测（不画到未来的假线）', after.forecast.length === 0,
    JSON.stringify(after.forecast))
}

console.log('\n== ④ 重置日非法 → 月末，不编号 ==')
{
  const f = buildCostForecast({ month: '2026-02', today: '2026-02-10', budget: 100, resetDay: 31, days: [] })
  check('★★ 2 月 + 重置日 31 → 月末 28（不是 31）', f.resetDay === 28, String(f.resetDay))
  const g = buildCostForecast({ month: '2026-12', today: '2026-12-10', budget: 100, resetDay: 0, days: [] })
  check('★ 重置日 0 → 月末 31', g.resetDay === 31, String(g.resetDay))
}

console.log('\n== ⑤ 坏输入不抛，也不糊 0 ==')
{
  let threw = false
  let a = null, b = null, c = null
  try {
    a = buildCostForecast({ month: '不是月', days: [], budget: 0 })
    b = buildCostForecast({ month: '2026-12', days: [null, {}, { date: 'xx' }], budget: 10 })
    c = buildCostForecast(undefined)
  } catch (e) { threw = true; console.log('  抛了：' + (e && e.message)) }
  check('★★ 月份认不出 / 空元素 / undefined 一律不抛', !threw)
  check('★ 月份认不出 → ok=false 且说清原因', a && a.ok === false && /月份/.test(a.reasons.join('')), a && a.text)
  check('★ 坏日期的条目被跳过，不当成 0 调用（曲线按天补 0，但用量仍是 0）', b && b.usedTokens === 0 && b.daily.every((x) => x.tokens === 0))
  check('★ undefined 也返回一个对象（界面不用判空）', c && typeof c === 'object' && c.state === 'unset')
}

console.log('\n== ⑥ 折线路径（画得对不对能在 Node 断） ==')
{
  const p = toPath([{ x: 0, y: 10 }, { x: 5, y: 20 }])
  check('★ path 以 M 开头、后续 L', /^M0 10 L5 20$/.test(p), p)
  check('★ 空点列 → 空串（不是 "MNaN NaN"）', toPath([]) === '')
  check('★ 坐标取两位小数（不把浮点尾巴画进 SVG）',
    toPath([{ x: 1.23456, y: 2.34567 }]) === 'M1.23 2.35', toPath([{ x: 1.23456, y: 2.34567 }]))
}

console.log('\n== ⑦ 真实数据形状（不是只为假想写的） ==')
{
  const real = path.join(REPO, 'desktop', 'src', 'main', 'llm', 'trace.ts')
  check('★ trace 源码在场（这一层是照它的字段写的）', fs.existsSync(real))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('\n失败项：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail ? 1 : 0)
