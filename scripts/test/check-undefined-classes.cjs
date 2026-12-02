#!/usr/bin/env node
/**
 * 「写了类名但没有样式」守卫（2026-12-02）
 *
 * ## 它为什么存在
 *
 * 用户原话：「为什么每个项目的前端都是地狱？而且你好像根本不知道做得丑，从来不修。」
 *
 * 这句要拆开看：**"丑"不可自动判定，但"一坨没排版的裸文字"可以。**
 * 回收站里的记忆条目就是活标本 —— 模板写着 `class="ti-main" / "ti-title" / "ti-actions"`，
 * 而 `.ti-*` 在全部 CSS 里**一条都没有**（当时全仓搜过）。于是那一块没有任何排版：
 * 标题与元信息挤在同一行、按钮贴着文字，看起来像"界面坏了"，实际上只是样式不存在。
 *
 * 这类 bug 的共同特征：**行为测试全绿**（点击、还原、删除都能用），肉眼一眼丑。
 * 所以只能靠静态守卫抓：模板里用的类名，必须在 CSS 里真有对应规则。
 *
 * ## 口径（避开误报）
 *
 * ① 只看**本仓自造的类名前缀**（`ti- / trash- / mem- / plan- / pd- / pm- / pv- / qn- / log- / bk- / cost- / smap- / del- / imp- / lp- / cal- / agent- / skill-`）——
 *   Tailwind 原子类（`flex` / `text-sm` / `gap-2`）不在此列，`ui/` 基座类也不在此列；
 * ② 只认模板里的**静态** `class="…"`（`'ps-' + x` 这种动态拼接看不到，也不算它红）；
 * ③ 定义来源 = `styles/app.css` + 任何 `.vue` 的 `<style>` 块；
 * ④ 失败时逐条列出「文件:行 → 类名」，并允许 `ALLOW` 登记（每条必须写理由）；
 * ⑤ **登记只许变短**：登记了但代码里已经不用 / 已有样式 → 红。
 *
 * 运行：node scripts/test/check-undefined-classes.cjs
 */
'use strict'
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const RENDERER = path.join(REPO, 'desktop', 'src', 'renderer')
const CSS_FILES = [path.join(RENDERER, 'styles', 'app.css')]

/** 只查本仓自造的类名前缀（Tailwind / ui 基座不查） */
const PREFIXES = [
  'ti-', 'trash-', 'mem-', 'plan-', 'pd-', 'pm-', 'pv-', 'qn-', 'log-',
  'bk-', 'cost-', 'smap-', 'del-', 'imp-', 'lp-', 'cal-', 'agent-', 'skill-',
]

/**
 * 已登记：确实没有样式，但**是有意的**（每条必须写清为什么）。
 * 修好一条就删一条 —— 守卫会抓"登记了但已经不用了"。
 */
const ALLOW = [
  // 暂无。留空是目标：这个清单越短，界面越不可能"看着像坏了"。
]

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out) }
    else if (/\.(vue|css)$/.test(e.name)) out.push(p)
  }
  return out
}

/** 从 CSS 里收类选择器（`.foo` / `.foo.bar` / `.foo:hover` 都算定义了 .foo） */
function definedClasses(text, out) {
  const re = /\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g
  let m
  while ((m = re.exec(text))) out.add(m[1])
  return out
}

const files = walk(RENDERER)
const defined = new Set()
for (const f of files) {
  const t = fs.readFileSync(f, 'utf-8')
  if (f.endsWith('.css')) { definedClasses(t, defined); continue }
  // .vue：只取 <style> 块（模板里的 class 不能拿来当"已定义"）
  const sm = /<style[\s\S]*?>([\s\S]*?)<\/style>/g
  let s
  while ((s = sm.exec(t))) definedClasses(s[1], defined)
}
for (const f of CSS_FILES) definedClasses(fs.readFileSync(f, 'utf-8'), defined)

const used = []   // { file, line, cls }
for (const f of files) {
  if (!f.endsWith('.vue')) continue
  const lines = fs.readFileSync(f, 'utf-8').split(/\r?\n/)
  // 只扫模板段：<template> … </template>（最后一个，避开内部 <template v-if>）
  const text = lines.join('\n')
  const tplStart = text.indexOf('<template>')
  const tplEnd = text.lastIndexOf('</template>')
  if (tplStart < 0 || tplEnd < 0) continue
  const offsetLine = text.slice(0, tplStart).split(/\r?\n/).length
  const tpl = text.slice(tplStart, tplEnd)
  const re = /(?:^|\s):?class="([^"]*)"/g
  let m
  while ((m = re.exec(tpl))) {
    const value = m[1]
    // 含插值（{{ }} / :class 绑定）的那一段跳过 —— 动态类名静态判不了
    if (/[{}]/.test(value) && !/^[^{}]*$/.test(value)) {
      // 对象写法（:class="{ a: b }"）里抽出键名也算用；但值里有表达式就跳过
      continue
    }
    for (const cls of value.split(/\s+/)) {
      if (!cls) continue
      if (!PREFIXES.some((p) => cls.startsWith(p))) continue
      const line = offsetLine + tpl.slice(0, m.index).split(/\r?\n/).length - 1
      used.push({ file: path.relative(REPO, f), line, cls })
    }
  }
}

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}

console.log('== 「写了类名但没有样式」守卫 ==')
console.log('')

const allowSet = new Set(ALLOW.map((a) => a.cls))
const undefinedOnes = used.filter((u) => !defined.has(u.cls) && !allowSet.has(u.cls))

check('★ 扫到了模板里的静态类名（0 条 = 扫描器坏了，不是"没有"）', used.length > 0, 'used=' + used.length)
check('★★★ 没有「写了类名却没有样式」的元素（这类块看起来像界面坏了，行为测试却全绿）',
  undefinedOnes.length === 0,
  undefinedOnes.slice(0, 40).map((u) => `${u.file}:${u.line} → .${u.cls}`).join(' | ')
  + (undefinedOnes.length > 40 ? ` …共 ${undefinedOnes.length} 条` : ''))

// 登记只许变短：登记了但已经没人用 / 已经有样式 → 红
const staleAllow = ALLOW.filter((a) => !used.some((u) => u.cls === a.cls) || defined.has(a.cls))
check('★★ 登记只许变短（已不用 / 已有样式的条目必须删掉）', staleAllow.length === 0,
  staleAllow.map((a) => a.cls).join(' | '))

if (ALLOW.length) {
  console.log('')
  console.log('已登记的"无样式但有理由"（每次运行都打印，登记 ≠ 藏起来）：')
  for (const a of ALLOW) console.log(`  · .${a.cls} —— ${a.why}`)
}

console.log('')
console.log(`模板静态类名 ${used.length} 条 · 已定义 ${defined.size} 个选择器 · 无样式 ${undefinedOnes.length} 条`)
console.log(`RESULT ${pass} / ${fail}`)
if (fail) {
  console.log('')
  for (const f of failures) console.log('  ✗ ' + f)
  console.log('')
  console.log('修法（二选一）：给它写样式；或者把类名改成**已经存在**的那一套（前者是新增，后者是消分叉）。')
}
process.exit(fail ? 1 : 0)
