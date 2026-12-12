#!/usr/bin/env node
/**
 * 顶栏“刷新”必须真能刷新**当前页**（2026-12-12 · 用户原话）
 *
 * 病（用户 2026-12-12 报的第二类，不是延迟）：
 *   “有些东西根本不是延迟，而是不点其他页签再点回来永不刷新（点刷新也没用）。”
 *
 * 根因：`refreshAllData()` 只重读 App 自己那几份数据（任务/项目/日志/待办/想法/方针/阻塞/通知）；
 *   记忆 / 规划 / 成本 / 技能 / 插件 / 服务 / 日历 / 回收站这些页的数据是**各页 onMounted 自己拉**的，
 *   点顶栏“刷新”时它们一个都不会重读 —— 只有切走再回来（组件重挂）才刷新。
 *
 * 修法：刷新时 `viewEpoch++`，每个顶层视图挂 `:key="viewEpoch"`；键一变，当前页重挂重读。
 *
 * 这条守卫钉两件事：
 *   ① `refreshAllData` 里真的在 `viewEpoch.value++`（不是删了只留注释）；
 *   ② 模板里**每一个** `curView` 顶层视图都挂了 `:key="viewEpoch"` ——
 *      以后新增页面忘了挂，这条会红（少挂一个 = 那一页的刷新按钮又会变成假按钮）。
 *
 * 运行：node scripts/test/check-refresh-all.cjs
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const APP = path.join(ROOT, 'desktop', 'src', 'renderer', 'App.vue')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}

const src = fs.readFileSync(APP, 'utf8')
const scriptAt = src.indexOf('\n<script')
const template = scriptAt >= 0 ? src.slice(0, scriptAt) : src

check('★★ refreshAllData 里真的存在 viewEpoch.value++',
  /async function refreshAllData[\s\S]{0,2500}?viewEpoch\.value\+\+/.test(src))

// 匹配所有挂在 curView 上的顶层视图标签（含跨行属性）。
const RE_TAG = /<([A-Z][A-Za-z0-9]*)\b[^>]*?\bv-(?:else-)?if="curView\b[^>]*>/g
const tags = []
for (const m of template.matchAll(RE_TAG)) tags.push({ name: m[1], text: m[0] })

// 只认视图组件：*View 与 DecisionBoard（弹窗是 Modal/Preview，不在此列）
const views = tags.filter((t) => /View$/.test(t.name) || t.name === 'DecisionBoard')
check('★★ 扫到了顶层视图（否则本守卫是空转）', views.length >= 15, 'views=' + views.length)

const missing = views.filter((t) => !/:key="viewEpoch"/.test(t.text)).map((t) => t.name)
check('★★ 每个 curView 顶层视图都挂了 :key="viewEpoch"', missing.length === 0, missing.join(' / '))

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) { console.log('\n失败项：'); for (const f of failures) console.log(' -', f) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
