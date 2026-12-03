/**
 * 主题可读性守卫 —— 2026-09-29（用户第 4 条：“多主题颜色外观…别把文字弄得看不见，
 * 注意文本和按钮对比度”）
 *
 * 存在的理由（一句话）：**没跑过的断言等于没有。** 主题是拿肉眼最容易放过去的改动 ——
 * 换个色板当场好看，但“白字压品牌色”“次要文字压底色”这类对比度只有量了才知道，
 * 2026-09-27 那轮就是全量实测后才发现默认主题有 5 处掉在 WCAG AA（4.5）以下。
 *
 * 这里对**每个主题**（默认 + data-theme 覆盖）逐对量：
 *   正文压底 · 正文压卡面 · 次要文字压底 · 次要文字压卡面 ·
 *   强调色压底 · 白字压强调色 · 正文压选中染色 · 正文压面板底 ·
 *   白字压 成功/警告/危险 · 徽章字压 --accent-soft
 * 并交叉核对：CSS 里的 data-theme 块 与 script 里的 THEME_LIST 必须一一对应
 * （多写一套没入口 / 少写一块点了没反应，都是这一条抓）。
 *
 * 用法：node scripts/test/check-themes.cjs
 * 退出码：任一失败 → 1
 */
const fs = require('fs')
const path = require('path')

const APP = path.resolve(__dirname, '..', '..', 'desktop', 'src', 'renderer', 'App.vue')
// 2026-10-30：全局样式已从 App.vue 外置到 styles/app.css（<style src>）——
// 令牌仍在同一份文件里，守卫只是把两处拼起来读；**断言一条没放宽**。
const APP_CSS = path.resolve(__dirname, '..', '..', 'desktop', 'src', 'renderer', 'styles', 'app.css')

let pass = 0
let fail = 0
const check = (name, cond, detail) => {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
}

// ── 颜色计算（WCAG 2.1 相对亮度 / 对比度） ─────────────────────────────
function lum(hex) {
  let h = String(hex).trim().replace('#', '')
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null
  const v = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
  const f = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  const [r, g, b] = v.map(f)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a, b) {
  const la = lum(a), lb = lum(b)
  if (la == null || lb == null) return null
  const hi = Math.max(la, lb), lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}
const AA = 4.5

// ── 解析令牌 ──────────────────────────────────────────────────────────
const src = fs.readFileSync(APP, 'utf-8') + '\n' + fs.readFileSync(APP_CSS, 'utf-8')

function parseBlock(re) {
  const m = src.match(re)
  if (!m) return null
  const tokens = {}
  const body = m[1]
  for (const tm of body.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    tokens[tm[1]] = tm[2]
  }
  return tokens
}

const base = parseBlock(/:root\s*\{([\s\S]*?)\}/)
check('解析到默认 :root 令牌', !!base && !!base.bg && !!base.accent, base ? '' : '没匹配到 :root')

const themeBlocks = {}
for (const m of src.matchAll(/:root\[data-theme='([a-z]+)'\]\s*\{([\s\S]*?)\}/g)) {
  const tokens = {}
  for (const tm of m[2].matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    tokens[tm[1]] = tm[2]
  }
  themeBlocks[m[1]] = tokens
}

const listMatch = src.match(/const THEME_LIST = \[([\s\S]*?)\]/)
const listIds = listMatch
  ? [...listMatch[1].matchAll(/\{\s*id:\s*'([a-z]+)'/g)].map(m => m[1])
  : []
check('解析到 THEME_LIST', listIds.length >= 2, JSON.stringify(listIds))

const cssIds = Object.keys(themeBlocks).sort()
const listNonDefault = listIds.filter(id => id !== 'default').sort()
check('CSS 的 data-theme 块 与 THEME_LIST 一一对应（多一块没入口 / 少一块点了没反应）',
  JSON.stringify(cssIds) === JSON.stringify(listNonDefault),
  `css=[${cssIds}] list=[${listNonDefault}]`)

// ── 逐主题量对比度 ────────────────────────────────────────────────────
// 2026-12-03（深色链）：实底上的字不再写死 '#ffffff'，而是读 `--on-solid`
// —— 浅色实底是深色 → 白字；深色实底是浅色 → 深字。量的是真配对，不是假配对。
// 徽章字同理读 `--badge-ink`（原来写死 #4a4368，深色下会糊在深底上）。
const DARK_IDS = (() => {
  const m = src.match(/const DARK_THEME_IDS: string\[\] = \[([^\]]*)\]/)
  return m ? [...m[1].matchAll(/'([a-z]+)'/g)].map(x => x[1]) : []
})()
const onSolid = (t) => t['on-solid'] || '#ffffff'

for (const id of ['default', ...listNonDefault]) {
  const t = Object.assign({}, base, id === 'default' ? {} : themeBlocks[id])
  const pairs = [
    ['正文压底 --ink/--bg', t.ink, t.bg],
    ['正文压卡 --ink/--card', t.ink, t.card || '#ffffff'],
    ['次要文字压底 --muted/--bg', t.muted, t.bg],
    ['次要文字压卡 --muted/--card', t.muted, t.card || '#ffffff'],
    ['强调色压底 --accent/--bg', t.accent, t.bg],
    ['实底上的字 --on-solid/--accent', onSolid(t), t.accent],
    ['正文压选中染 --ink/--tint', t.ink, t.tint],
    ['正文压面板底 --ink/--tint-3', t.ink, t['tint-3']],
    ['正文压次级描边上的字 --ink/--line-2', t.ink, t['line-2']],
    ['徽章字压 --accent-soft', t['badge-ink'] || '#4a4368', t['accent-soft']],
    // 决策三态徽章（2026-10-14 第 ④ 步第一单）：组件里的文字色，值来自 App.vue 的令牌 ——
    // 就是因为“色值散在组件里就没人量”才把它们提成令牌（同 2026-10-13 SVG 整体变黑那次教训）。
    ['决策徽章 有效（字/底）', t['badge-ok-fg'], t['badge-ok-bg']],
    ['决策徽章 已撤销（字/底）', t['badge-revoked-fg'], t['badge-revoked-bg']],
    ['决策徽章 已合并（字/底）', t['badge-merged-fg'], t['badge-merged-bg']],
    ['实底上的字 成功 --on-solid/--success', onSolid(t), t.success],
    ['实底上的字 警告 --on-solid/--warning', onSolid(t), t.warning],
    ['实底上的字 危险 --on-solid/--danger', onSolid(t), t.danger],
  ]
  const bad = []
  for (const [label, fg, bg] of pairs) {
    const c = contrast(fg, bg)
    if (c == null) bad.push(`${label}（色值解析失败 fg=${fg} bg=${bg}）`)
    else if (c < AA) bad.push(`${label} = ${c.toFixed(2)}`)
  }
  // ⚠ 对数写在名字里会漂（"13 对"改完忘了改），所以直接读 pairs.length
  check(`主题“${id}”全部 ${pairs.length} 对对比度 ≥ WCAG AA (4.5)`, bad.length === 0, bad.join('；'))
  if (bad.length === 0) {
    const min = Math.min(...pairs.map(([, fg, bg]) => contrast(fg, bg)))
    console.log(`      ↳ 最低 ${min.toFixed(2)}`)
  }
}

// ── 记忆待审批横幅的徽标（2026-11-28）──────────────────────────────────
// e2e 真跑量出来的：`.mem-top-badge` 11px 白字压 #b7791f = **3.64**（AA 要 4.5）。
// 它是写死色，主题循环覆盖不到；这里单独钉「白字 vs 徽标底色」。
{
  const block = (src.match(/\.mem-top-badge\s*\{([\s\S]*?)\}/) || [])[1] || ''
  const pick = (prop) => {
    const m = block.match(new RegExp('\\b' + prop + '\\s*:\\s*([^;]+)'))
    return m ? m[1].trim() : null
  }
  const fgRaw = pick('color')
  const bgRaw = pick('background')
  const dark = Object.assign({}, base, themeBlocks.dark || {})
  const bad = []
  for (const [name, t] of [['浅色', base], ['深色', dark]]) {
    const fg = resolveColor(fgRaw, t)
    const bg = resolveColor(bgRaw, t)
    const c = contrast(fg, bg)
    if (c == null) bad.push(`${name}：解析失败 fg=${fg} bg=${bg}`)
    else if (c < AA) bad.push(`${name}=${c.toFixed(2)}`)
  }
  check('★★ 记忆待审批徽标：实底上的字 ≥ 4.5（浅色 / 深色各量一次；2026-12-03 已令牌化）',
    !!fgRaw && !!bgRaw && bad.length === 0, bad.join('；') || `fg=${fgRaw} bg=${bgRaw}`)
}

// ── 散落在组件里的文字颜色（2026-10-06 卡 007）────────────────────────
//
// 为什么要单独量：`.card-date.dim` 当年写死 `#8b90a0`，在卡片底色上只有 **3.18**，
// 11px 小字远低于 AA —— 而它**不在主题令牌里**，所以 2026-09-29 那轮
//“六套主题全量调 AA”从它身上直接漏过去了（令牌全绿、这一个选择器没人管）。
//
// 这里把这类"组件里的文字色"拉进守卫：
//   · 写成 `var(--x)` → 跟当前主题取 --x 的值；
//   · 写成 `#hex`     → 就用这个写死值（正是要拦的形态）。
// 并且同时跟 `--card` 与 `--bg` 比，取较差的那个（它可能出现在卡片里，也可能出现在列表行里）。
const TEXT_COLOR_SELECTORS = [
  { sel: '.card-date.dim', label: '卡片日期灰字' },
]

function resolveColor(raw, t) {
  if (!raw) return null
  const vm = raw.match(/^var\(\s*--([a-z0-9-]+)\s*\)$/i)
  if (vm) return t[vm[1]] || null
  return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : null
}

function extractDeclColor(sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = src.match(new RegExp(esc + '\\s*\\{([^}]*)\\}'))
  if (!m) return { found: false }
  const cm = m[1].match(/(?:^|;)\s*color\s*:\s*([^;]+)/)
  return { found: true, color: cm ? cm[1].trim() : null }
}

for (const spec of TEXT_COLOR_SELECTORS) {
  const decl = extractDeclColor(spec.sel)
  check(`${spec.label}“${spec.sel}”能在 App.vue 定位到 color 声明`,
    decl.found && !!decl.color,
    decl.found ? '这条规则里没有 color 声明' : 'App.vue 里找不到这个选择器（改名了就把守卫一起改）')
  if (!decl.found || !decl.color) continue

  const bad = []
  for (const id of ['default', ...listNonDefault]) {
    const t = Object.assign({}, base, id === 'default' ? {} : themeBlocks[id])
    const fg = resolveColor(decl.color, t)
    if (!fg) { bad.push(`${id}：色值解析不了（${decl.color}）`); continue }
    for (const [bgName, bgVal] of [['卡面', t.card || '#ffffff'], ['底色', t.bg]]) {
      const c = contrast(fg, bgVal)
      if (c == null) { bad.push(`${id}/${bgName}：解析失败 fg=${fg} bg=${bgVal}`); continue }
      if (c < AA) bad.push(`${id}/${bgName}=${c.toFixed(2)}`)
    }
  }
  check(`★ ${spec.label}“${spec.sel}”六套主题下都 ≥ AA（写死的颜色会被当场量出来）`,
    bad.length === 0, bad.join('；'))
}

// ── 日志页的装饰面不许写死颜色（2026-10-31 用户：“有些元素不随主题切换，是写死了吗？”）──
// 判据：日志卡 / 附属日志框 / 分区头这三段是**纯装饰 + 语义色**，必须全走令牌。
// 只扫这三段而不是全文件 —— 红=错误、绿=完成这类语义色留在别处是刻意的，一刀切会误杀。
const cssOnly = fs.readFileSync(APP_CSS, 'utf-8')
function sliceBetween(start, end) {
  const a = cssOnly.indexOf(start)
  const b = end ? cssOnly.indexOf(end, a + 1) : cssOnly.length
  return a >= 0 && b > a ? cssOnly.slice(a, b) : ''
}
const THEMED_BLOCKS = [
  { label: '日志卡 / 附属框', start: '/* 日志卡（', end: '/* 绑定附属弹窗 */' },
  { label: '日志分区头', start: '/* 日志页“按状态分区”', end: '/* ── 日志接力' },
  { label: '进行中卡面', start: '/* “进行中”的卡面', end: '/* 列表首行' },
]
for (const blk of THEMED_BLOCKS) {
  const body = sliceBetween(blk.start, blk.end)
  check(`${blk.label}：切片找得到（改名了就把守卫一起改）`, body.length > 80, `length=${body.length}`)
  const hard = body.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) || []
  check(`★★ ${blk.label}不写死颜色（切主题必须跟着变）`, hard.length === 0, hard.join(','))
}

// ── 主题底色：浅色归浅色、深色归深色（2026-12-03 起两排都要，但**不许半吊子**：
//    浅色主题挂个深底 = 文字看不见，墨坊同款硬规矩；深色主题挂个浅底 = 白斑打回原形）──
for (const id of listNonDefault) {
  const t = Object.assign({}, base, themeBlocks[id])
  if (DARK_IDS.includes(id)) {
    check(`主题“${id}”是深色（bg 亮度 < 0.2）`,
      lum(t.bg) < 0.2, `bg=${t.bg} lum=${(lum(t.bg) || 0).toFixed(3)}`)
  } else {
    check(`主题“${id}”是浅色（bg 亮度 > 卡面亮度的 0.5）`,
      lum(t.bg) > 0.5, `bg=${t.bg} lum=${(lum(t.bg) || 0).toFixed(3)}`)
  }
}

console.log('')
console.log(`通过 ${pass} / 失败 ${fail}`)
process.exit(fail === 0 ? 0 : 1)
