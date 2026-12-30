#!/usr/bin/env node
/**
 * 界面令牌守卫（2026-12-03）
 *
 * 为什么有这条：深色模式做不成的唯一原因是**写死的颜色**（浅色 `#fff` 在深色下就是白斑）。
 * 《记忆圣所》当年几十个版本修不好，就是靠一处处试，而不是靠一条规则挡在入口。
 *
 * 硬规则（2026-12-30 扩展）：
 *   ① **渲染层不许再写 `background: #fff`** —— 一律用 `var(--card)`；
 *   ② **渲染层不许再写未令牌化的 `rgb()/rgba()` 字面量**（令牌定义行不算）——
 *      2026-12-30 把 63 处 rgba 换成语义令牌 / `color-mix(in srgb, var(--x) N%, transparent)`。
 * 反例自证：临时注入一条 `background:#fff`，本守卫必须变红。
 *
 * 用法：node scripts/test/check-ui-tokens.cjs
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const RENDERER = path.join(ROOT, 'desktop', 'src', 'renderer')
const APP_CSS = path.join(RENDERER, 'styles', 'app.css')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}   → ${detail}`) }
  return !!cond
}

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    if (fs.statSync(p).isDirectory()) { if (name !== 'node_modules') walk(p, out) }
    else if (/\.(vue|css)$/.test(name)) out.push(p)
  }
  return out
}
const read = (p) => { try { return fs.readFileSync(p, 'utf-8') } catch { return '' } }
const styleOfVue = (t) => (t.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n')

/** 找出裸的 background:#fff（变量定义行不算） */
function bareWhiteBg(text) {
  const out = []
  text.split('\n').forEach((line, i) => {
    if (/^\s*--[a-z0-9-]+\s*:/.test(line)) return
    if (/background(?:-color)?\s*:\s*#fff\b/i.test(line)) out.push(`L${i + 1}: ${line.trim()}`)
  })
  return out
}

/** 找出未令牌化的 rgb()/rgba() 字面量（去掉注释与 `--xxx:` 令牌定义行；同名函数可被单测） */
function bareRgb(text) {
  const stripped = String(text || '')
    .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const out = []
  stripped.split('\n').forEach((line, i) => {
    if (/^\s*--[a-z0-9-]+\s*:/.test(line)) return
    const t = line.trim()
    if (t.startsWith('//') || t.startsWith('*')) return
    if (/rgba?\(\s*[0-9]/.test(line)) out.push(`L${i + 1}: ${line.trim().slice(0, 120)}`)
  })
  return out
}

function main() {
  console.log('=== 一、浅色写死的背景 ===')
  const offenders = []
  for (const p of walk(RENDERER)) {
    const raw = read(p)
    const css = p.endsWith('.vue') ? styleOfVue(raw) : raw
    const hits = bareWhiteBg(css)
    if (hits.length) offenders.push({ file: path.relative(ROOT, p).replace(/\\/g, '/'), hits })
  }
  check('★★ 渲染层没有裸的 `background: #fff`（一律 var(--card)，否则深色下是白斑）',
    offenders.length === 0,
    offenders.map((o) => `${o.file} ×${o.hits.length}（${o.hits[0]}）`).join('；'))

  const rgbOffenders = []
  for (const p of walk(RENDERER)) {
    const hits = bareRgb(read(p))
    if (hits.length) rgbOffenders.push({ file: path.relative(ROOT, p).replace(/\\/g, '/'), hits })
  }
  check('★★ 渲染层没有未令牌化的 rgb()/rgba() 字面量（令牌定义行不算）',
    rgbOffenders.length === 0,
    rgbOffenders.map((o) => `${o.file} ×${o.hits.length}（${o.hits[0]}）`).join('；'))

  console.log('\n=== 二、反例自证（注入一条必须变红）===')
  {
    const probe = '.x { background:#fff; }'
    check('★ 反例：裸 #fff 会被抓到（守卫不是空转）', bareWhiteBg(probe).length === 1)
    check('★ 反例：var(--card) 不算违规', bareWhiteBg('.x { background: var(--card); }').length === 0)
    check('★ 反例：令牌定义行不算违规', bareWhiteBg('  --card: #ffffff;').length === 0)
    check('★ 反例：裸 rgba 会被抓到', bareRgb('.x { box-shadow: 0 0 0 2px rgba(0,0,0,.2); }').length === 1)
    check('★ 反例：color-mix(var(--ink) …) 不算违规',
      bareRgb('.x { background: color-mix(in srgb, var(--ink) 4%, transparent); }').length === 0)
    check('★ 反例：令牌定义行不算 rgba 违规',
      bareRgb('  --mask-bg: rgba(0,0,0,.55);').length === 0)
  }

  console.log('\n=== 三、报数（不判红，只看趋势）===')
  {
    const all = walk(RENDERER).map((p) => {
      const raw = read(p)
      const css = p.endsWith('.vue') ? styleOfVue(raw) : raw
      const n = (css.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length
      return { p, n }
    }).sort((a, b) => b.n - a.n)
    const total = all.reduce((s, x) => s + x.n, 0)
    console.log(`写死色值合计 ${total} 处（目标是 0）`)
    for (const x of all.slice(0, 5)) {
      console.log(`  ${path.relative(ROOT, x.p).replace(/\\/g, '/')} = ${x.n}`)
    }
    check('★ app.css 存在且可读', fs.existsSync(APP_CSS))
  }

  console.log(`\nRESULT ${pass} / ${fail}`)
  if (fail) {
    console.log('\n失败明细：')
    for (const f of failures) console.log('  - ' + f)
    process.exit(1)
  }
}

main()
