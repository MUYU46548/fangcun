/**
 * 按钮样式守卫 —— “模板用了 class，但 CSS 里没有与祖先无关的规则”
 *
 * 背景（2026-09-22，用户两轮反馈）：
 *   `.ghost/.pri/.ok/.danger/.warning` 一度**只在特定祖先下**定义
 *   （`#bar button.ghost`、`.acts .pri`、`.lp-ctrls button.ghost` …）。
 *   待办 `.todos-ctrls`、日志 `.logs-ctrls`、日历 `.calhead` 里的按钮
 *   因此匹配不到任何规则 → 退化成 Chromium 默认样式（"按钮样式仍为默认"）。
 *   vite / tsc / e2e / IPC 对账 / 模板绑定检查**都抓不到**这类问题，故单列。
 *
 * 检查项：
 *   ① 模板里出现的每个按钮 class，样式表里至少要有一条**能命中它**的规则
 *      （完全不存在的 class → 默认样式，直接失败）
 *   ② 项目约定“可跨页签复用”的 5 个共享 class（ghost/pri/ok/danger/warning）
 *      必须有一条**与祖先无关**的全局规则（`.x` / `button.x` / `:where(button.x)`）
 *   ③ 无 class 的 `<button>` 必须落在已有裸按钮样式的区域（#bar），
 *      否则需要全局 `button:not([class])` 基座
 *
 * 运行：node scripts/test/check-button-styles.cjs [被测 App.vue 路径]
 */
const fs = require('fs')
const path = require('path')

const FILE = process.argv[2] || path.resolve(__dirname, '../../desktop/src/renderer/App.vue')

/** 共享按钮 class 约定：任何位置都必须有样式，不能依赖祖先 */
const SHARED = ['ghost', 'pri', 'ok', 'danger', 'warning', 'ask']

let pass = 0
let fail = 0
const failures = []

function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`PASS  ${name}`)
  } else {
    fail++
    failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
}

/** 扫描开标签，跳过属性值里的 > */
function scanTags(text, tagName) {
  const tags = []
  const re = new RegExp(`<${tagName}\\b`, 'gi')
  let m
  while ((m = re.exec(text))) {
    let i = m.index + m[0].length
    let quote = null
    while (i < text.length) {
      const ch = text[i]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '>') {
        break
      }
      i++
    }
    tags.push({ attrs: text.slice(m.index + m[0].length, i), index: m.index })
  }
  return tags
}

/** 取静态 class（忽略 :class / v-bind:class 动态绑定） */
function staticClass(attrs) {
  const m = attrs.match(/(?:^|\s)class\s*=\s*"([^"]*)"/) || attrs.match(/(?:^|\s)class\s*=\s*'([^']*)'/)
  if (!m) return null
  return m[1].split(/\s+/).filter(Boolean)
}

/** 父级链（用于判断裸按钮是否落在 #bar 等已有样式的区域）—— 简化：取前文最近的开标签 id */
function enclosingIds(text, index) {
  const before = text.slice(0, index)
  const ids = []
  const re = /<(\w+)\b([^>]*)>/g
  let m
  while ((m = re.exec(before))) {
    const idm = m[2].match(/(?:^|\s)id\s*=\s*"([^"]*)"/)
    if (idm) ids.push(idm[1])
  }
  return ids
}

/** 选择器里去掉伪类/伪元素与 :where()/:not() 外壳，返回“最后一段复合选择器” */
function lastCompound(selector) {
  let s = selector.replace(/:where\(([^)]*)\)/g, '$1').replace(/:not\(([^)]*)\)/g, '')
  s = s.replace(/::?[a-z-]+(\([^)]*\))?/g, '')
  const parts = s.trim().split(/\s+|>/).filter(Boolean)
  return parts[parts.length - 1] || ''
}

/** 选择器是否需要祖先（多段） */
function needsAncestor(selector) {
  const s = selector.replace(/:where\(([^)]*)\)/g, '$1').replace(/:not\(([^)]*)\)/g, '')
  const core = s.replace(/::?[a-z-]+(\([^)]*\))?/g, '')
  return /[\s>+]/.test(core.trim())
}

/** 找到与 pos 处开标签配对的同名闭合标签下标（考虑同名嵌套；找不到返回 -1） */
function matchTagClose(s, pos, tag) {
  const re = new RegExp(`<${tag}(?=[\\s>])|</${tag}>`, 'g')
  re.lastIndex = pos
  let depth = 0
  let m
  while ((m = re.exec(s))) {
    if (m[0].startsWith('</')) {
      depth--
      if (depth === 0) return m.index
    } else {
      depth++
    }
  }
  return -1
}

function main() {
  console.log('== 按钮样式守卫 ==')
  console.log('file:', FILE)
  if (!fs.existsSync(FILE)) {
    console.log('FAIL  文件不存在')
    process.exit(1)
  }
  const src = fs.readFileSync(FILE, 'utf-8')

  /**
   * ⚠ HTML 注释必须先"掏空"再数标签（2026-09-28 修）。
   *
   * 真事：模板里加了一条注释，文字是“用 `<template v-if>` 包住是为了…”——
   * 守卫当场报 `FAIL 无法切分 template / style 块`。产品完全正常，是守卫瞎了：
   * `matchTagClose` 只数 `<template>` / `</template>`，注释里那个开标签让深度永远回不到 0。
   * 修法：把注释**按原长度替换成空格**（所有下标保持不动）后专门用来配标签。
   * 顺带的好处：被注释掉的按钮不再计入 class 集合（此前会把"注释里的按钮"
   * 当成真实按钮去要求样式，属于同一类假阳性）。
   */
  const srcTags = src.replace(/<!--[\s\S]*?-->/g, m => ' '.repeat(m.length))

  // ⚠ 深度感知（2026-09-26 修）：Vue 模板里**合法地可以嵌套 template v-if**。
  // 旧写法 `indexOf('</template>')` 取的是**第一个**闭合标签 → 模板被截断在嵌套块处，
  // 表现为“模板中检出按钮 → 实际 4”这种荒谬数字（守卫自己坏了，产品其实是好的）。
  const tplStart = srcTags.indexOf('<template>')
  const tplEnd = tplStart < 0 ? -1 : matchTagClose(srcTags, tplStart, 'template')
  const styleStart = src.indexOf('<style')
  const styleEnd = src.lastIndexOf('</style>')
  if (tplStart < 0 || tplEnd < 0 || styleStart < 0 || styleEnd < 0) {
    console.log('FAIL  无法切分 template / style 块')
    process.exit(1)
  }
  const tpl = srcTags.slice(tplStart, tplEnd)
  // 2026-10-30：样式可能内联，也可能用 <style src="..."> 外置（App.vue 的全局样式已外置）。
  // 外置就顺着 src 把那份 CSS 读进来 —— 否则守卫会把"样式全在"误判成"一个选择器都没有"。
  const styleTag = src.slice(styleStart, styleEnd)
  const srcAttr = /<style[^>]*\bsrc\s*=\s*["']([^"']+)["']/.exec(styleTag)
  const style = srcAttr
    ? fs.readFileSync(path.resolve(path.dirname(FILE), srcAttr[1]), 'utf-8')
    : styleTag

  // 样式表选择器清单
  const selectors = []
  const body = style.replace(/\/\*[\s\S]*?\*\//g, '')
  const ruleRe = /([^{}]+)\{/g
  let rm
  while ((rm = ruleRe.exec(body))) {
    const head = rm[1].trim()
    if (!head || head.startsWith('@')) continue
    for (const sel of head.split(',')) {
      const t = sel.trim()
      if (t) selectors.push(t)
    }
  }
  check('样式规则已解析（≥50 条）', selectors.length >= 50, `实际 ${selectors.length}`)

  const buttons = scanTags(tpl, 'button')
  check('模板中检出按钮', buttons.length > 20, `实际 ${buttons.length}`)

  const classSet = new Set()
  let classless = 0
  for (const b of buttons) {
    const cls = staticClass(b.attrs)
    if (!cls || !cls.length) {
      classless++
      continue
    }
    for (const c of cls) classSet.add(c)
  }

  // ── 检查 ①：每个 class 至少能被一条规则命中（合并“同一条规则里的 class”）──
  const unstyled = []
  for (const c of classSet) {
    const hit = selectors.some(sel => {
      // 该选择器最后一段是否含 .c（且只是普通 class 选择）
      return new RegExp(`\\.${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(sel)
    })
    if (!hit) unstyled.push(c)
  }
  check('① 模板中所有按钮 class 都有对应样式规则', unstyled.length === 0,
    unstyled.length ? `无任何规则：${unstyled.join(', ')}` : '')

  // ── 检查 ②：共享 class 必须有“与祖先无关”的全局规则 ──
  const missingGlobal = []
  for (const c of SHARED) {
    const re = new RegExp(`\\.${c}(?![\\w-])`)
    const globalOk = selectors.some(sel => re.test(sel) && !needsAncestor(sel) && re.test(lastCompound(sel)))
    if (!globalOk) missingGlobal.push(c)
  }
  check('② 共享 class（ghost/pri/ok/danger/warning）均有全局兜底规则', missingGlobal.length === 0,
    missingGlobal.length ? `缺全局规则：${missingGlobal.join(', ')}（会随所在容器退化成默认样式）` : '')

  // ── 检查 ③：无 class 的按钮必须被裸按钮基座覆盖 ──
  const hasBase = selectors.some(sel => /button\s*:\s*not\(\[class\]\)|:where\(button\)\s*$/.test(sel))
    || selectors.some(sel => /^button$/.test(sel) && !needsAncestor(sel))
  let bareOutsideBar = 0
  for (const b of buttons) {
    const cls = staticClass(b.attrs)
    if (cls && cls.length) continue
    const ids = enclosingIds(tpl, b.index)
    if (ids.includes('bar')) continue // #bar button 已有样式
    bareOutsideBar++
  }
  check('③ 无 class 按钮已被全局基座覆盖（或都在 #bar 内）',
    bareOutsideBar === 0 || hasBase,
    bareOutsideBar && !hasBase ? `有 ${bareOutsideBar} 个无 class 按钮在 #bar 之外且无基座` : '')

  // ── 检查 ④：旋转动画不许挂在“按钮本体”上（2026-10-16 用户第 9 条）──
  //
  // 真事：顶栏同步按钮的 `#bar .navgroup .ico.syncing { animation: nav-spin … }`
  //   让**整个方块**（含边框、底色）跟着转 —— 用户原话“整个方块都在旋转，把我气笑了”。
  //   动画要挂的是**里面那个字符**（.ico-glyph），不是按钮。
  //
  // 判据：凡 @keyframes 体里出现 rotate() 的，其宿主选择器的**最后一段**
  //   若只由 class 组成、且其中至少一个 class 出现在模板的 `<button class="…">` 上
  //   → 宿主就是按钮本体 → 失败。
  //   （用“模板里 button 真用过的 class”当按钮语义来源，不硬编码白名单：
  //    所以 `.nc-ico` / `.ico-glyph` / `.bk-spin` 这些字符 span 不会误伤。）
  const rotNames = new Set()
  {
    const kfRe = /@keyframes\s+([\w-]+)\s*\{/g
    let kfm
    while ((kfm = kfRe.exec(body))) {
      let i = kfm.index + kfm[0].length
      let depth = 1
      while (i < body.length && depth > 0) {
        if (body[i] === '{') depth++
        else if (body[i] === '}') depth--
        i++
      }
      const inner = body.slice(kfm.index + kfm[0].length, Math.max(0, i - 1))
      if (/rotate\s*\(/.test(inner)) rotNames.add(kfm[1])
    }
  }
  const spinOnButton = []
  if (rotNames.size) {
    const flatRe = /([^{}]+)\{([^{}]*)\}/g
    let fm
    while ((fm = flatRe.exec(body))) {
      const head = fm[1].trim()
      if (!head || head.startsWith('@') || /^(from|to|[\d.]+%)$/.test(head)) continue
      let usesRot = false
      fm[2].replace(/(?:^|[;\s])(animation(?:-name)?)\s*:\s*([^;]+)/g, (_m, _p, val) => {
        if ([...rotNames].some(n => new RegExp(`(^|[\\s,])${n}(?![\\w-])`).test(val))) usesRot = true
        return ''
      })
      if (!usesRot) continue
      for (const sel of head.split(',')) {
        const t = sel.trim()
        const last = lastCompound(t)
        if (!/^(\.[\w-]+)+$/.test(last)) continue
        const cls = (last.match(/\.[\w-]+/g) || []).map(c => c.slice(1))
        if (cls.some(c => classSet.has(c))) spinOnButton.push(t)
      }
    }
  }
  check('④ 旋转动画挂在“字符”上、不挂在按钮本体上（否则整个方块打转）',
    spinOnButton.length === 0,
    spinOnButton.length ? `挂在按钮上：${spinOnButton.join(' | ')}（应改为挂到内部 span，如 .ico-glyph）` : '')

  // ── 检查 ⑤：views/*.vue 里的按钮 class 也必须有规则（2026-10-23 加）──
  //
  // 为什么必须加：8 个视图搬成组件之后（help / blockers / calendar / services / skills /
  //   roadmap / trash / todos / logs），约 900 行模板不再受本守卫覆盖。组件里把
  //   `.todo-del` 敲成 `.todo-delete`，**没有任何东西会红** —— 表现就是那个按钮退回
  //   Chromium 默认样式，正是本守卫最初要抓的那个病（“按钮样式仍为默认”）。
  //   样式只有一份（App.vue 的全局 <style>），所以判据仍用上面那套 selectors，
  //   只是把“模板来源”从 App.vue 扩到 views/。组件自带 <style> 的话，它的规则也算数。
  {
    // 2026-11-09：views/ 之外还有 components/ —— 问卷弹窗就在那里。
    // 旧守卫只扫 views/，于是 `class="ask"`（只有 color/border-color，没有几何）
    // 一路漏到用户眼前，退化成原生按钮。现在两处都扫，且**不只看“有没有规则”，
    // 还看那条规则有没有几何**：只有颜色没有高度/内边距/圆角，等于没有基座。
    const roots = ['views', 'components'].map((d) => path.resolve(__dirname, `../../desktop/src/renderer/${d}`))
    const files = []
    for (const dir of roots) {
      if (!fs.existsSync(dir)) continue
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.vue')).sort()) files.push({ dir, f })
    }
    const esc = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const hitSel = (c) => selectors.some(sel => new RegExp(`\\.${esc(c)}(?![\\w-])`).test(sel))
    const missing = []
    const noGeom = []
    let btnCount = 0
    for (const { dir, f: fn } of files) {
      const clean = fs.readFileSync(path.join(dir, fn), 'utf-8')
        .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
      const t0 = clean.indexOf('<template>')
      const t1 = t0 < 0 ? -1 : matchTagClose(clean, t0, 'template')
      if (t0 < 0 || t1 < 0) continue
      const tplV = clean.slice(t0, t1)
      // 组件自带 <style> 时，本地规则也认（scoped 亦然：class 名照样要对得上）
      const localSel = []
      const localBody = new Map()
      const s0 = clean.indexOf('<style')
      if (s0 >= 0) {
        const sb = clean.slice(s0, clean.lastIndexOf('</style>')).replace(/\/\*[\s\S]*?\*\//g, '')
        const rr = /([^{}]+)\{([^{}]*)\}/g
        let mm
        while ((mm = rr.exec(sb))) {
          const body = mm[2]
          for (const sel of mm[1].split(',')) {
            if (!sel.trim()) continue
            localSel.push(sel.trim())
            localBody.set(sel.trim(), (localBody.get(sel.trim()) || '') + body)
          }
        }
      }
      // 2026-12-27：Tailwind 的变体前缀（hover: / focus-visible: / focus-within: / sm: …）
      // 不是自定义类名；先剥掉前缀再按原子类认，否则新增的 focus-visible:ring-* 会被误报无样式。
      const isUtility = (c) => {
        const core = String(c).replace(/^(?:[a-z-]+:)+/, '')
        return /\[[^\]]*\]/.test(core)
          || /^(?:appearance-|outline|ring|flex|grid|block|inline|hidden|items-|justify-|gap-|p[trblxy]?-|m[trblxy]?-|w-|h-|min-|max-|text-|font-|leading-|tracking-|bg-|border|rounded|shadow|opacity-|cursor-|select-|whitespace-|overflow-|truncate|uppercase|underline|line-through|transition|duration-|space-|aspect-|z-|right-|top-|left-|bottom-|inset-|absolute|relative|fixed|sticky|static|col-|row-|order-|self-|place-|table)/.test(core)
      }
      const localGeom = (c) => {
        const local = localSel.filter(sel => new RegExp(`\\.${esc(c)}(?![\\w-])`).test(sel))
        if (!local.length) return false
        const body = local.map((s) => localBody.get(s) || '').join(';')
        return /(?:^|[;\s])(height|padding|display|border-radius|background)\s*:/.test(body)
      }
      const globalGeom = (c) => {
        const re = new RegExp(`([^{}]*\\.${esc(c)}(?![\\w-])[^{}]*)\\{([^{}]*)\\}`, 'g')
        let m2
        while ((m2 = re.exec(body))) {
          if (/(?:^|[;\s])(height|padding|display|border-radius|background)\s*:/.test(m2[2])) return true
        }
        return false
      }
      const buttons = scanTags(tplV, 'button')
      btnCount += buttons.length
      for (const b of buttons) {
        // `<Button variant="ghost">`（UI 基座组件）的几何在组件里，不在 class 上 —— 跳过。
        if (tplV.slice(b.index, b.index + 7) === '<Button') continue
        const cls = (staticClass(b.attrs) || []).filter((c) => !isUtility(c))
        if (!cls.length) continue
        // 基座只有两种：共享变体（全局有几何），或自定义 class 自己带几何（全局/局部都算）。
        // 只有颜色/边框色的“变体”不算 —— 那就是用户看到的原生按钮。
        if (cls.some((c) => SHARED.includes(c))) continue
        if (cls.some((c) => hitSel(c) && globalGeom(c))) continue
        if (cls.some((c) => localGeom(c))) continue
        const anyRule = cls.some((c) => hitSel(c) || localSel.some(sel => new RegExp(`\\.${esc(c)}(?![\\w-])`).test(sel)))
        if (anyRule) noGeom.push(`${fn} → ${cls.join(' ')}`)
        else missing.push(`${fn} → ${cls.join(' ')}`)
      }
    }
    check(`⑤ views/ + components/ 的按钮 class 都有样式规则`, missing.length === 0,
      missing.length ? `无任何规则：${missing.join(', ')}` : `组件里的按钮 ${btnCount} 个`)
    check('⑥ 非共享 class 的按钮规则必须带几何（只有颜色 = 原生按钮）', noGeom.length === 0,
      noGeom.length ? `只有颜色/边框色：${noGeom.join(', ')}` : '')
  }


  // ── 检查 ⑦：不可点 = 箭头（2026-11-21 · 卡 30980018）──────────────────────
  //
  // 用户原话：「光标放上去是“点击”，即白色手……明明项目里面是箭头，同一个软件里
  //              到底还有多少不统一的细节」。
  // 真因：日志卡整张 `cursor:pointer`，而 Button 基座写着 `disabled:pointer-events-none`
  //   → 置灰按钮不接指针 → 指针落到卡上 → 白手。**只改 CSS 的 cursor 抓不到这条**，
  //   因为按钮根本没参与 hit-testing，所以这里把"基座不许 pointer-events-none"也钉住。
  {
    const btnVuePath = path.resolve(__dirname, '../../desktop/src/renderer/components/ui/Button.vue')
    const btnVueRaw = fs.existsSync(btnVuePath) ? fs.readFileSync(btnVuePath, 'utf-8') : ''
    // 注释里也会出现这个类名（解释为什么删掉它），先剥注释再判，否则守卫自己假红。
    const btnVue = btnVueRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    check('⑦ 全局 disabled 按钮 cursor=default（不是 hand，也不是 not-allowed）',
      /button\[disabled\][^{]*\{[^}]*cursor:\s*default/.test(body) && !/cursor:\s*not-allowed/.test(body))
    check('⑦ 基座不再给置灰按钮 pointer-events:none（否则指针穿到可点父卡上显示白手）',
      btnVue.length > 0 && !/disabled:pointer-events-none/.test(btnVue))
    check('⑦ 基座显式 disabled:cursor-default + disabled:hover 复位（置灰不该亮起来）',
      /disabled:cursor-default/.test(btnVue) && /disabled:hover:brightness-100/.test(btnVue))
  }

  console.log(`\n通过 ${pass} / 失败 ${fail}`)
  if (fail) {
    console.log('\n失败项：')
    for (const f of failures) console.log(' -', f)
  }
  process.exit(fail ? 1 : 0)
}

main()
