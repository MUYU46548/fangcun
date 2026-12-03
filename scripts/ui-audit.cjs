#!/usr/bin/env node
/**
 * 界面体检（2026-12-03 · 用户：「还是逃不掉每一个页面大改，我可能没空做」）
 *
 * 目的：把"每页人肉挑错"变成一张**可批量执行的表**。它只读，不改任何文件。
 *
 * 现在能扫的三类（都不需要浏览器，扫源码就够）：
 *   ① 字号档位：app.css + 各 .vue 的 scoped 样式里出现了哪些 font-size？每档多少处？
 *      —— 基线是「全站 ≤4 档、正文 ≥13」，超了就是"字号乱"的可量化证据。
 *   ② 写死颜色：`#fff` / 各种十六进制在哪些文件里出现几次？
 *      —— 这一项同时是**深色模式的前置**：写死的颜色越多，深色越做不成（半亮半暗）。
 *   ③ 语义色散落：danger/success/warning 这类颜色有没有令牌、还是每个文件自己写死一个红。
 *
 * 输出：docs/界面体检-<日期>.md（人读）+ 控制台摘要。
 * 用法：node scripts/ui-audit.cjs [--md docs/xxx.md]
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const RENDERER = path.join(ROOT, 'desktop', 'src', 'renderer')
const APP_CSS = path.join(RENDERER, 'styles', 'app.css')

/** 允许的字号档（基线：≤4 档；12/14/16/20 + 24 用于大数） */
const SCALE = [12, 14, 16, 20, 24]

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.statSync(p)
    if (st.isDirectory()) { if (name !== 'node_modules') walk(p, out) }
    else if (/\.(vue|css)$/.test(name)) out.push(p)
  }
  return out
}

function read(p) { try { return fs.readFileSync(p, 'utf-8') } catch { return '' } }

/** 只取 .vue 里的 <style> 块（模板里的内联 style 另算） */
function styleOfVue(text) {
  const out = []
  const re = /<style[^>]*>([\s\S]*?)<\/style>/g
  let m
  while ((m = re.exec(text))) out.push(m[1])
  return out.join('\n')
}

function rel(p) { return path.relative(ROOT, p).replace(/\\/g, '/') }

function main() {
  const files = walk(RENDERER)
  const sizeHits = []      // { file, size, line }
  const colorHits = []     // { file, hex, line }
  const varDefs = new Set()

  for (const p of files) {
    const raw = read(p)
    const isVue = p.endsWith('.vue')
    const css = isVue ? styleOfVue(raw) : raw
    if (!css) continue
    // 行号按原文件算（vue 里 style 块的行号有偏移，这里只用于"哪一块"，不追求精确行列）
    css.split('\n').forEach((line, i) => {
      let m
      const reSize = /font-size\s*:\s*([0-9.]+)px/g
      while ((m = reSize.exec(line))) sizeHits.push({ file: rel(p), size: Number(m[1]), line: i + 1 })
      const reVar = /(--[a-z0-9-]+)\s*:/g
      while ((m = reVar.exec(line))) varDefs.add(m[1])
      const reHex = /#[0-9a-fA-F]{3,8}\b/g
      while ((m = reHex.exec(line))) colorHits.push({ file: rel(p), hex: m[0].toLowerCase(), line: i + 1 })
    })
  }

  // ① 字号直方图
  const hist = new Map()
  for (const h of sizeHits) hist.set(h.size, (hist.get(h.size) || 0) + 1)
  const sizes = [...hist.entries()].sort((a, b) => a[0] - b[0])
  const offScale = sizes.filter(([s]) => !SCALE.includes(s))
  const below13 = sizes.filter(([s]) => s < 13)

  // ② 写死颜色（排除变量定义行上的色值 = 令牌本身）
  const tokenLine = /^\s*--[a-z0-9-]+\s*:/
  const hardColors = []
  for (const p of files) {
    const raw = read(p)
    const css = p.endsWith('.vue') ? styleOfVue(raw) : raw
    if (!css) continue
    for (const line of css.split('\n')) {
      if (tokenLine.test(line)) continue
      const m = line.match(/#[0-9a-fA-F]{3,8}\b/g)
      if (m) for (const h of m) hardColors.push({ file: rel(p), hex: h.toLowerCase() })
    }
  }
  const hardByFile = new Map()
  for (const h of hardColors) hardByFile.set(h.file, (hardByFile.get(h.file) || 0) + 1)
  const hardTop = [...hardByFile.entries()].sort((a, b) => b[1] - a[1])

  // ③ 语义色是否成令牌
  const semantic = ['--danger', '--success', '--warning', '--accent']
  const hasSemantic = semantic.filter((v) => varDefs.has(v))

  const today = new Date()
  const ymd = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`
  const mdPath = (process.argv.find((a) => a.startsWith('--md=')) || '').split('=')[1] || `docs/界面体检-${ymd}.md`

  const L = []
  L.push(`# 界面体检（${today.toISOString().slice(0, 10)}）`)
  L.push('')
  L.push('> 只读扫描：`node scripts/ui-audit.cjs` 生成。不是设计评审，是把"每页都要人肉挑错"变成一张表。')
  L.push('')
  L.push('## 一、字号')
  L.push('')
  L.push(`全站共 **${sizeHits.length}** 处 \`font-size\`，用了 **${sizes.length}** 个不同档位（基线上限 4 档）：`)
  L.push('')
  L.push('| 档位(px) | 处数 | 在允许的 4 档内 |')
  L.push('|---:|---:|---|')
  for (const [s, n] of sizes) L.push(`| ${s} | ${n} | ${SCALE.includes(s) ? '✓' : '✗'} |`)
  L.push('')
  if (offScale.length) {
    L.push(`**超出档位**：${offScale.map(([s, n]) => `${s}px(${n}处)`).join(' · ')}`)
    L.push('')
  }
  if (below13.length) {
    L.push(`**正文偏小**（<13px）：${below13.map(([s, n]) => `${s}px(${n}处)`).join(' · ')}`)
    L.push('')
  }
  L.push('## 二、写死的颜色（深色模式的前置账）')
  L.push('')
  L.push(`全站 **${hardColors.length}** 处硬编码色值（不含令牌定义行）。`)
  L.push('')
  L.push('| 文件 | 处数 |')
  L.push('|---|---:|')
  for (const [f, n] of hardTop.slice(0, 20)) L.push(`| \`${f}\` | ${n} |`)
  L.push('')
  L.push('**为什么这项决定深色模式能不能做**：写死的 `#fff` 在深色下就是一块块白斑；'
    + '《记忆圣所》当年几十个版本修不好，病根就是这类"局部白"没有令牌化，只能一处处试。')
  L.push('')
  L.push(`语义色令牌现状：${hasSemantic.length ? hasSemantic.join(' / ') : '（一个都没有）'}`)
  L.push('')
  L.push('## 三、下一步（按这张表批量做）')
  L.push('')
  L.push('1. 字号：把超档的档位按 `≤12.5→12 / 13–13.5→14 / 15–16→16 / 17–20→20 / 22–26→24` 归并，逐文件改、逐页出图。')
  L.push('2. 颜色：先把上表前 10 个文件的硬编码换成令牌（`--card` / `--ink` / `--muted` / `--border` / 语义色），')
  L.push('   再落 `[data-theme=\'dark\']` 一套值 —— 顺序不能反，反了就是白斑。')
  L.push('3. 每改完一个文件：`node scripts/test/check-themes.cjs` + 该页截图（浅色/深色各一张）。')
  L.push('')

  fs.mkdirSync(path.dirname(path.join(ROOT, mdPath)), { recursive: true })
  fs.writeFileSync(path.join(ROOT, mdPath), L.join('\n'), 'utf-8')

  console.log(`字号：${sizeHits.length} 处 / ${sizes.length} 档（超档 ${offScale.length} 个，<13px ${below13.length} 个）`)
  console.log(`写死颜色：${hardColors.length} 处，最重的 ${hardTop.slice(0, 3).map(([f, n]) => f + '=' + n).join(' / ')}`)
  console.log(`语义令牌：${hasSemantic.join(' / ') || '无'}`)
  console.log(`报告：${mdPath}`)
}

main()
