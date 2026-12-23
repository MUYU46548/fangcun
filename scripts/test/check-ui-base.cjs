/**
 * UI 基座（shadcn-vue + Tailwind）接线守卫 —— 卡 task-20261011-004
 *
 * 起因：第 ① 步的验收线是“**产物 CSS 逐字节不变**”（零观感回归）。它靠两条硬约束成立，
 * 而这两条**都是能被后人无意改坏的**：
 *   ① `preflight: false` —— 一开就引入全局 line-height 与 `list-style:none`，全仓观感漂移；
 *   ② `content` 不扫 `App.vue` —— App.vue 里有 `.fixed`/`.hidden`/`.block` 这类与 Tailwind
 *      工具类**同名**的老类名，一扫就凭空多出 `.fixed{position:fixed}`，零 diff 当场破功。
 * 所以把"这层接线长什么样"钉成断言，而不是靠注释里的祈祷。
 *
 * 运行：node scripts/test/check-ui-base.cjs
 */
const path = require('path')
const fs = require('fs')

const DESKTOP = path.resolve(__dirname, '../../desktop')
const read = (p) => fs.readFileSync(path.join(DESKTOP, p), 'utf-8')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}

console.log('== UI 基座接线守卫（卡 20261011-004）==')

// ① Tailwind 配置存在且 preflight 关
let cfg = null
try { cfg = require(path.join(DESKTOP, 'tailwind.config.js')) } catch (e) { /* 下面断言会报 */ }
check('★ tailwind.config.js 存在且能被 require', !!cfg && typeof cfg === 'object')
check('★★ preflight 必须关（开了会全局改 line-height + 干掉 Markdown 列表符号）',
  !!cfg && cfg.corePlugins && cfg.corePlugins.preflight === false,
  cfg ? JSON.stringify(cfg.corePlugins) : 'no config')

// ② content 只能落在 `src/renderer/components/` 里，**绝不匹配 App.vue**（永久底线）
{
  const content = (cfg && cfg.content) || []
  const list = Array.isArray(content) ? content : (content.files || [])
  // ⚠ 判据不能写成"glob 里有没有 App.vue" —— 那条太字面，`./src/renderer/**/*.{vue,ts,js}`
  //   能绕过它却照样把 App.vue 全扫一遍（反例当场验过）。正解是**正向白名单**：
  //   每个 glob 都必须落在 `src/renderer/components/` 里面。
  //   ⚠ 2026-10-14（第 ④ 步）：名单从“只许 components/ui/”放宽到“只许 components/”——
  //     因为承载视图的组合组件 `components/DecisionBoard.vue` 也在 components/ 下。
  //     **放宽的是目录，不是底线**：App.vue 依然一个 glob 都不许碰到。
  const scopeBad = list.filter(
    (g) => !String(g).includes('src/renderer/components/') || /App\.vue/.test(String(g))
  )
  check('★★ content 只扫 src/renderer/components/ 下、且绝不匹配 App.vue（扫到 App.vue 的话，`.fixed`/`.hidden` 这类同名老类名会凭空生成工具类，零 diff 破功）',
    list.length > 0 && scopeBad.length === 0, JSON.stringify(list))

  // ★ 覆盖完整性：components/ 下**每个**源码文件都得被某个 glob 覆盖到。
  //   漏一个 = 那个组件用到的工具类不会被生成 → 界面**静默没样式**（CSS 不报错，最像"看起来没问题"）。
  const exts = new Set(['.vue', '.ts', '.js'])
  const globExts = new Set()
  for (const g of list) {
    const s = String(g)
    const brace = s.match(/\{([^}]*)\}/)
    if (brace) for (const e of brace[1].split(',')) globExts.add('.' + e.trim())
    else if (/\.[a-z]+$/.test(s)) globExts.add(s.slice(s.lastIndexOf('.')))
  }
  const compFiles = []
  const walkComp = (dir) => {
    let ents = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walkComp(p)
      else if (exts.has(path.extname(e.name))) compFiles.push(p)
    }
  }
  walkComp(path.join(DESKTOP, 'src', 'renderer', 'components'))
  const usesCompDir = list.some((g) => String(g).includes('src/renderer/components/'))
  const uncovered = compFiles.filter((f) => !usesCompDir || !globExts.has(path.extname(f)))
  check('★ components/ 下每个源码文件都被 content 覆盖（漏掉 = 类名不生成、界面静默没样式）',
    compFiles.length > 0 && uncovered.length === 0,
    `files=${compFiles.length} globExts=[${[...globExts]}] uncovered=${uncovered.map((f) => path.basename(f)).join(',')}`)
}

// ③ 入口 css 只出 utilities 层
{
  const css = read('src/renderer/tailwind.css')
  check('★ tailwind.css 只写 @tailwind utilities（不加 base / components）',
    /@tailwind\s+utilities/.test(css) && !/@tailwind\s+(base|components)/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')))
}

// ④ vite 内联 postcss + 配置绝对路径 + **不用 autoprefixer**
{
  const vcRaw = read('vite.config.ts')
  // ⚠ 必须先掏空注释再判：本仓在 vite.config.ts 里**特意写了**"为什么不用 autoprefixer"的长注释，
  //   不掏空就会把那段解释当成"用了它"（守卫被自己的文档绊倒）。
  const vc = vcRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  check('★ vite.config.ts 内联 postcss（不依赖就近发现）', /postcss:\s*\{/.test(vc))
  check('★ tailwind 配置走绝对路径（path.resolve(__dirname, ...)）',
    /tailwindcss\(\{\s*config:\s*path\.resolve\(/.test(vc.replace(/\s+/g, ' ')))
  check('★★ 不用 autoprefixer（实测只加 22 条 Electron 空转前缀，且直接破坏"零 diff"验收）',
    !/autoprefixer/i.test(vc))
}

// ⑤ 入口引了 tailwind.css；三件套依赖在位
{
  check('★ main.ts 引了 tailwind.css', /import\s+['"]\.\/tailwind\.css['"]/.test(read('src/renderer/main.ts')))
  const pkg = JSON.parse(read('package.json'))
  const deps = pkg.dependencies || {}
  const dev = pkg.devDependencies || {}
  const missing = ['class-variance-authority', 'clsx', 'tailwind-merge'].filter((d) => !deps[d])
  check('★ shadcn 三件套在 dependencies（cva / clsx / tailwind-merge）', missing.length === 0,
    'missing=' + JSON.stringify(missing))
  check('  tailwindcss 在 devDependencies', !!dev.tailwindcss, String(dev.tailwindcss))
}

// ⑥ 第 ② 步：`--ui-*` token 映射（2026-10-14）
//
// 为什么单独钉：这层最容易出的**不是**"少写一个变量"，而是
//   ① 复制色值而不是 `var()` 链 —— 主题一切就分叉（"主题改了、shadcn 忘了改"）；
//   ② `accent` 接错方向 —— 方寸 `--accent`(品牌主色) 与 shadcn `--ui-accent`(悬停面)
//      同名不同义，接错的表现是**白字压浅染底直接消失**（不是"好看不好看"）；
//   ③ 引用一个**根本不存在的**令牌名 —— CSS 不会报错，元素静默变黑（2026-10-13 踩过同款）。
{
  // 2026-10-30：样式外置后令牌在 styles/app.css 里 —— 两处拼起来读（断言没放宽）
  const app = read('src/renderer/App.vue') + '\n' + read('src/renderer/styles/app.css')
  const uiDecls = [...app.matchAll(/--(ui-[a-z0-9-]+)\s*:\s*([^;]+);/g)]
  const defined = new Set([...app.matchAll(/--([a-z0-9-]+)\s*:/g)].map((m) => m[1]))
  const map = {}
  for (const m of uiDecls) map[m[1]] = m[2].trim()

  check('★ 第 ② 步 `--ui-*` 映射块存在（≥ 20 个令牌）', uiDecls.length >= 20, 'n=' + uiDecls.length)

  // 每个 `var(--x)` 的 x 必须是 App.vue 里真实定义过的令牌（防"静默变黑"）
  const missing = []
  for (const [k, v] of Object.entries(map)) {
    for (const r of v.matchAll(/var\(\s*--([a-z0-9-]+)\s*\)/g)) {
      if (!defined.has(r[1])) missing.push(`${k} → --${r[1]}`)
    }
  }
  check('★★ `--ui-*` 引用的每个令牌都真实存在（引用不存在的名字 = 静默变黑）',
    missing.length === 0, missing.join('；'))

  // 方向被钉死：primary ← 方寸 --accent；accent ← 方寸 --tint
  check('★★ `--ui-primary` 指向方寸品牌主色 `--accent`（不是 shadcn 的 accent）',
    /^var\(\s*--accent\s*\)$/.test(map['ui-primary'] || ''), map['ui-primary'])
  check('★★ `--ui-accent` 指向悬停面 `--tint`（接错 = 白字压浅底消失）',
    /^var\(\s*--tint\s*\)$/.test(map['ui-accent'] || ''), map['ui-accent'])
  check('★ 本仓扩展 `--ui-success` / `--ui-warning`（shadcn 没有这两个语义色）',
    !!map['ui-success'] && !!map['ui-warning'],
    `success=${map['ui-success']} warning=${map['ui-warning']}`)

  // 只许一份：`data-theme` 块里复制 `--ui-*` = 主题一分叉就漏
  const themeBodies = [...app.matchAll(/:root\[data-theme='[a-z]+'\]\s*\{([\s\S]*?)\}/g)].map((m) => m[1])
  const copied = themeBodies.filter((b) => /--ui-[a-z0-9-]+\s*:/.test(b))
  check('★★ `--ui-*` 只在 `:root` 定义一次（主题块里复制色值 = 分叉源头）',
    themeBodies.length > 0 && copied.length === 0,
    `themeBlocks=${themeBodies.length} copied=${copied.length}`)
}

// ⑦ Tailwind 关着 preflight → 原生表单控件必须能继承字体
//
// 为什么单列一条：`preflight:false` 是本仓的**有意选择**（它会全局改 line-height、干掉列表符号），
// 代价是 `<button>` / `<input>` / `<select>` 的 **UA 默认外观全都还在** —— 系统 UI 字体 + 默认边框。
// 只写 background/border 而不写字体的组件，屏幕上表现为"这块字跟旁边不是一个字体"，
// 而 **所有断言照样全绿**。2026-10-14 加决策视图与右键菜单时连踩两次，都是截图目检才看出来的。
//
// ⚠ 2026-11-03 改口径：原来这条要求**每个组件文件**都出现 `font-[inherit]`。
//   但 app.css 早已补齐**全局兜底**（`button { font-family: inherit }` +
//   `:where(input…, textarea, select) { font-family: inherit }`），组件里再写一遍是重复。
//   实测 HEAD 上这条已有 8 个组件"假红"（AboutModal / CalAssignModal / … 都没写，但字体是对的）。
//   报假红的守卫等于没有守卫，所以改成盯**真正的保证**：全局兜底在不在。
//   组件里自己补 `font-[inherit]` 仍然允许（不影响判定）。
{
  const appCss = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'styles', 'app.css'), 'utf-8')
  const btnInherit = /(^|\n)button\s*\{[^}]*font-family:\s*inherit/.test(appCss)
  // 全局字段兜底是一个多行 `:where(input…, textarea, select) { … font-family: inherit … }`：
  // 先取这段选择器 + 规则体，再在体里找 font-family —— 不用单行正则硬拼换行。
  const fieldBlock = /:where\([^)]*input[\s\S]{0,300}?textarea[\s\S]{0,200}?select\)\s*\{([\s\S]{0,500}?)\}/.exec(appCss)
  const fieldInherit = !!fieldBlock && /font-family:\s*inherit/.test(fieldBlock[1])
  check('★★ 原生 button 继承字体（app.css 全局兜底；preflight 关着时 UA 字体不会自己跟过来）',
    btnInherit, 'app.css 缺 `button { font-family: inherit }`')
  check('★★ 原生 input / textarea / select 继承字体（app.css 全局兜底，不许只靠各组件自觉）',
    fieldInherit, 'app.css 缺 input/textarea/select 的 font-family: inherit')
}

// ── 同卡同貌（2026-10-27）：Card 组件与 App.vue 的 .card 必须逐值一致 ──────────
// 暮雨原话：“UI 统一依旧迟迟未做，决策仍为另一套带阴影的 UI 风格”。
// 真因不是"没统一"，而是**统一到两个不同的数值上**：新组件 Card 是 14px 圆角 + 独立阴影，
// 看板老卡 .card 是 9px + 0 1px 2px rgba(90,90,130,.05) —— 同一屏两种圆角两种阴影，
// 看上去就是两套 UI。这里钉住"两边必须相等"，改一边不改另一边就红。
{
  const cardVue = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'components', 'ui', 'Card.vue'), 'utf-8')
  const appVue = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'App.vue'), 'utf-8').replace(/\r\n/g, '\n')
    + '\n' + fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'styles', 'app.css'), 'utf-8').replace(/\r\n/g, '\n')
  // ⚠ 只在 `cn(...)` 之后找：文件头注释里也写着历史值（`rounded-[14px]`），
  //   直接全文匹配会先命中注释 —— 判据抓错对象，绿红都不可信。
  const classStr = cardVue.slice(cardVue.indexOf('cn('))
  const mR = /rounded-\[(\d+)px\]/.exec(classStr)
  // 2026-10-30：两边都改成读**外观令牌**（--el-1 贴地 / --el-2 浮起）。
  // 判据从"逐值相等"改成"两边读的是同一档" —— 逐值比对的意图没变，只是值搬进了令牌。
  // 2026-10-31：Tailwind 的 `shadow-[var(--el-1)]` 会被当成**阴影颜色**（计算值 none），
  // 所以组件改用显式 `.ui-elev-1`；判据跟着改成"类名 + 全局规则"两段都在。
  const mS = /\bui-elev-1\b/.exec(classStr)
  const mHover = /\.ui-elev-1:hover\s*\{[^}]*box-shadow:\s*var\(--el-2\)/.exec(appVue)
  const block2 = /\.card \{([\s\S]*?)\}/.exec(appVue)
  const oR = block2 ? /border-radius:\s*(\d+)px/.exec(block2[1]) : null
  const oS = block2 ? /box-shadow:\s*var\(--el-1\)/.exec(block2[1]) : null
  const oHover = block2 ? /\.card:hover\s*\{[^}]*box-shadow:\s*var\(--el-2\)/.exec(appVue) : null

  check('★ Card 组件写了圆角与贴地令牌（否则这条判据等于没测）',
    !!mR && !!mS, 'r=' + (mR && mR[1]) + ' s=' + !!mS)
  check('★ 老 .card 也解析到了圆角与贴地令牌（App.vue 里那个块还在）', !!oR && !!oS)
  check('★★ 新 Card 与老 .card 用了**同一档**贴地阴影（都是 --el-1，不许任何一边写死字面量）',
    !!mS && !!oS)
  check('★ 悬停档也统一（两边都是 --el-2）', !!mHover && !!oHover,
    'Card=' + !!mHover + ' .card=' + !!oHover)
  if (mR && oR) {
    check('★★ 新 Card 与老 .card **圆角相同**（同一屏两种圆角 = 看起来两套 UI）',
      mR[1] === oR[1], 'Card=' + mR[1] + 'px vs .card=' + oR[1] + 'px')
  }
}

// ── 按钮原生边框 + 外观高度（2026-10-30，暮雨第 4 条 · 第三次提；2026-10-31 补）────
// 症状：决策页的“编辑 / 删除 / 记下”看起来带一圈立体阴影，别的按钮都是平的。
// 真因不是"忘了去掉 box-shadow"，是 preflight 关着 → `<button>` 的 UA `border-style: outset`
// **一直都在**；Tailwind 的 `border` 只设宽度不设样式。于是每个按钮都被系统描了一圈"外凸"。
// 判据：Button.vue 的 cva 基类必须同时有 `border-0` + `border-solid` + `appearance-none`。
//
// 2026-10-31 用户：“外观只影响卡片，按钮从不变”—— 按钮也要跟着 --el-1/--el-2 走：
// flat 下令牌是 none（仍然扁平），shadow 下才有贴地/浮起。**不许写死阴影字面量**。
{
  const btnVue = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'components', 'ui', 'Button.vue'), 'utf-8')
  // 先剥行注释：cva(...) 里的注释会提到旧写法 `shadow-[var(--el-1)]`，不剥会把注释当代码判红
  const classStr = btnVue.slice(btnVue.indexOf('cva(')).replace(/\/\/[^\n]*/g, '')
  const appCss = read('src/renderer/styles/app.css')
  check('★★ Button 基类写了 `border-solid`（preflight 关着 → 不写就是 UA 的 outset，看起来像带阴影）',
    /\bborder-solid\b/.test(classStr), '')
  check('★★ Button 基类写了 `border-0` 兜底（primary/danger 没有 border 类，不兜底会留 2px 系统边）',
    /\bborder-0\b/.test(classStr), '')
  check('★ Button 基类写了 `appearance-none`（去掉系统按钮外观）', /\bappearance-none\b/.test(classStr), '')
  // 2026-11-02 改口径：按钮**不再**跟卡片共用高度档。
  // 暮雨：决策页那套是“按钮带高光和阴影”，而此前按钮读 --el-1，扁平档就是 none ——
  // 于是他切外观只看到卡片在变。现在按钮走 --btn-shadow（固有高光+轻投影），卡片仍走 --el-*。
  check('★★ Button 读按钮专用质感档（.ui-btn-elev → --btn-shadow），与卡片高度档分开',
    /\bui-btn-elev\b/.test(classStr) &&
    !/\bui-elev-1\b/.test(classStr) &&
    /\.ui-btn-elev\s*\{[^}]*box-shadow:\s*var\(--btn-shadow\)/.test(appCss) &&
    /--btn-shadow:\s*inset /.test(appCss), '')
  check('★★ 卡片仍读高度档、没被按钮改动带走（.ui-elev-1 → --el-1 / hover --el-2）',
    /\.ui-elev-1\s*\{[^}]*box-shadow:\s*var\(--el-1\)/.test(appCss) &&
    /\.ui-elev-1:hover\s*\{[^}]*box-shadow:\s*var\(--el-2\)/.test(appCss) &&
    /\bui-elev-1\b/.test(read('src/renderer/components/ui/Card.vue')), '')
  check('★ Button 的阴影只许读令牌，不许写死字面量（也不许再用 Tailwind 的 shadow-[…]）',
    !/\bshadow-\[/.test(classStr), '')
}

// ── ⑤ 表单控件基线外观（2026-10-27）──────────────────────────────────
// 为什么要有这条：全站此前**只有 `:focus` 有 :where 兜底，常态外观全靠各局部选择器补**，
// 于是每新增一块表单就漏一次 —— 模型通道那四个框、模型单价那三个框都裸奔过（浏览器默认样式）。
// 暮雨原话：“这个问题在整个项目里应该出现过三次以上了，说明没吸取教训”。
// 所以把"基线存在、且只含外观不含布局"钉成断言，而不是再靠人记得补。
const appSrc = (read('src/renderer/App.vue') + '\n' + read('src/renderer/styles/app.css')).replace(/\r\n/g, '\n')
const BASE_SEL = ":where(input:not([type='checkbox']):not([type='radio']):not([type='file'])"
/** 从源码里抠出基线规则体（用选择器前缀定位，取到第一个 `}`） */
function pickBaseRule(src) {
  const i = src.indexOf(BASE_SEL)
  if (i < 0) return ''
  const j = src.indexOf('}', i)
  return j < 0 ? '' : src.slice(i, j)
}
const baseRule = pickBaseRule(appSrc)
check('★ 存在表单控件基线外观规则（:where(input…, textarea, select)）', baseRule.length > 0, '')
check('★ 基线只含外观、不含布局（不许写 width / display / margin，否则会打乱各局部排版）',
  baseRule.length > 0 && !/(^|[;{\s])(width|display|margin)\s*:/.test(baseRule), '')
check('★ 基线把 checkbox / radio / file / range / color 全排除了（否则这些原生控件会被撑成圆角框）',
  ['checkbox', 'radio', 'file', 'range', 'color'].every((t) => baseRule.includes(t)), '')
check('★ 基线给了 font-family: inherit（preflight 关着，不给就各浏览器各长一样）',
  /font-family\s*:\s*inherit/.test(baseRule), '')
check('★ 基线含 textarea 与 select（不只是 input）',
  /textarea/.test(baseRule) && /select/.test(baseRule), '')
// 反例自证：旧的"只有 :focus 兜底"版本必须提取为空 —— 证明 pickBaseRule 真的在咬"基线"而不是"任何 input 规则"
check('反例：只有 :focus 兜底的旧版本 → 提取为空',
  pickBaseRule(":where(input:not([type='checkbox']):not([type='radio']), textarea):focus { color: red }") === '', '')
check('反例：基线里塞了 width 会被咬住',
  /(^|[;{\s])(width|display|margin)\s*:/.test(`${BASE_SEL}, textarea) { width: 100%; }`), '')

// ── ⑥ 全局外观：阴影 / 扁平两套（2026-10-30，卡 task-20261030-004）──────
// 判据三条：① 默认扁平（三档高度全 none）；② shadow 只换高度、不许顺手改配色；
// ③ 三档之外**不许再有写死的高度阴影**（否则"切回扁平"会留下散不掉的影子）。
{
  const css = appSrc.slice(appSrc.indexOf('<style>'))
  const rootIdx = css.indexOf(':root {')
  const rootBlock = rootIdx >= 0 ? css.slice(rootIdx, css.indexOf('}', rootIdx)) : ''
  check('★★ 默认扁平：--el-1/2/3 在 :root 里都是 none',
    ['--el-1', '--el-2', '--el-3'].every((k) => new RegExp(k + '\\s*:\\s*none').test(rootBlock)),
    rootBlock.slice(0, 200))
  check('★ 只留一个高度来源：--shadow 指向 --el-3（不是又写一遍字面量）',
    /--shadow\s*:\s*var\(--el-3\)/.test(rootBlock))
  const shIdx = css.indexOf(":root[data-appearance='shadow']")
  const shBlock = shIdx >= 0 ? css.slice(shIdx, css.indexOf('}', shIdx)) : ''
  check('★★ 有 shadow 外观块，且三档都有真实阴影',
    ['--el-1', '--el-2', '--el-3'].every((k) => new RegExp(k + '\\s*:\\s*0 ').test(shBlock)),
    shBlock.slice(0, 200))
  check('★★ shadow 块只换高度、不许改配色（--bg / --ink / --accent 一个都不许出现）',
    !/--(bg|ink|accent|muted|card)\s*:/.test(shBlock), shBlock.slice(0, 200))
  // 所有 box-shadow 值：只允许 none / --el-* / --shadow / --shadow-card / 选中环(0 0 0) / inset
  // 2026-10-31：新增 `--shadow-card`（页内卡片贴地档）。它是 --el-1 的别名，
  // 因为 `--shadow` 一直等于 el-3（弹层档），卡片借用它就会被 40~64px 的大黑影糊住。
  // ⚠ 允许它之前必须证明它**真会归零** —— 下面那条 `shadow-card 指回 el-1` 就是这条的护栏。
  const values = []
  const re = /box-shadow:\s*([^;]+);/g
  let m
  while ((m = re.exec(css))) values.push(m[1].trim())
  const bad = values.filter((v) => {
    if (v === 'none') return false
    // 2026-11-02：新增 --btn-shadow —— 按钮的高光+投影，与高度档正交（flat 下也要有质感）。
    // 它不是第二套高度档：卡片仍只读 --el-*，按钮才读它。
    if (/^var\(--(el-[123]|shadow|shadow-card|btn-shadow)\)$/.test(v)) return false
    if (/^0 0 0 /.test(v)) return false          // 选中/聚焦环：是状态，不是高度
    if (/^inset /.test(v)) return false          // 页签下划线等内阴影
    if (/^0 0 0 [^,]+, var\(--el-[123]\)$/.test(v)) return false // 环 + 高度组合
    return true
  })
  check('★★ 三档之外没有写死的高度阴影（切回扁平才能真的零阴影）', bad.length === 0,
    bad.slice(0, 4).join(' | '))
  // --shadow-card 不许自己长成一个字面量：它必须只是 --el-1 的别名（两处声明都要）
  const cardTok = (css.match(/--shadow-card:\s*([^;]+);/g) || []).map((s) => s.split(':')[1].replace(/;\s*$/, '').trim())
  check('★★ --shadow-card 只是 --el-1 的别名（不是第二套字面量，flat 下才会一起归零）',
    cardTok.length >= 1 && cardTok.every((v) => v === 'var(--el-1)'), cardTok.join(' | '))
  check('★ 外观档位只有两档（flat / shadow），默认 flat',
    /readUiPref<string>\('fc_appearance',\s*'flat'\)/.test(appSrc) &&
    /id:\s*'flat'/.test(appSrc) && /id:\s*'shadow'/.test(appSrc))
  check('★ 切外观会写到 <html data-appearance>（纯 CSS 生效，不靠组件重绘）',
    /dataset\.appearance\s*=/.test(appSrc))
}

// ── ⑦ 两条“静默失效”的 utility 陷阱（2026-11-12 实测各踩了一次）──────────────
//
// 为什么单列：这两类错**不报错、不红、界面只是“看起来有点不对”**，靠目检根本抓不住。
const srcDirs = [path.join(DESKTOP, 'src', 'renderer')]
//   ① `views/` 里写 utility —— content 只扫 `components/`（上面那条永久底线），
//      于是 `views/*.vue` 里的 `h-[30px]` **一个都不会生成**，写了等于没写。
//      实测现场：把 `.ba-done{height:30px}` 改写成元素上的 `h-[30px]`，按钮从 30 掉到 17（陷进去了）。
//   ② `text-[var(--x)]` 不带类型前缀 —— Tailwind 猜不出是长度还是颜色，生成 `color: 12px`（无效）；
//      更糟的是 tailwind-merge 把它认成“文字色”，把同组里变体的白字**合并掉** → 绿底深灰字。
//      实测现场：`plan-act-pass` 的 success 变体字色是 rgb(60,65,80) 而不是白。
{
  const walk = (dir, out = []) => {
    let ents = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
    for (const e of ents) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p, out)
      else if (e.name.endsWith('.vue')) out.push(p)
    }
    return out
  }
  const VIEWS = path.join(DESKTOP, 'src', 'renderer', 'views')
  // 只认“明显的任意值 utility”：`h-[…]` / `px-[…]` / `text-[…px]` / `rounded-[…]` 等。
  // 保守起见排除 Tailwind 里合法的动态变体（`font-[inherit]` 是本仓到处在用的，content 也不扫它，
  // 它靠 app.css 的 font-family:inherit 兜底 —— 这里点出来，避免下一个人以为它生效了）。
  const ARB = /\b(?:h|w|min-h|min-w|max-h|max-w|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|text|rounded|leading|tracking|z|top|left|right|bottom)-\[[^\]]+\]/g
  const bad = []
  for (const f of walk(VIEWS)) {
    const src = fs.readFileSync(f, 'utf-8')
    // 剥 HTML 注释与 // 行注释，免得把“说明里的例子”当成真用法
    const text = src.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
      .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n')
    for (const m of text.match(ARB) || []) {
      if (m.startsWith('font-')) continue
      bad.push(path.basename(f) + ' → ' + m)
    }
  }
  check('★★ views/ 里不写任意值 utility（content 只扫 components/，写了不会生成 = 静默失效）',
    bad.length === 0, bad.slice(0, 6).join(' | '))

  // ② 不带类型的 `text-[var(--…)]`：**只有当变量是尺寸时才错**（会被当成颜色生成，
  //    还是 tailwind-merge 的同一组，会把变体的文字色合并掉）。
  //    `text-[var(--ui-muted-foreground)]` 这类本来就是颜色，是合法写法 —— 别误伤。
  const hazards = []
  const SIZEISH = /^--(?:btn-fs|btn-h|btn-r|btn-px|fs|font-size|line-height)/i
  const scan = (dir) => {
    let ents = []
    try { ents = fs.readdirSync(dir) } catch { return }
    for (const name of ents) {
      const p = path.join(dir, name)
      let st = null
      try { st = fs.statSync(p) } catch { continue }
      if (st.isDirectory()) { scan(p); continue }
      if (!/\.(vue|ts|js)$/.test(name)) continue
      const text = fs.readFileSync(p, 'utf-8')
      // 剥注释（注释里写一遍也会被 Tailwind 扫到、生成废规则）
      const body = text.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ')
        .split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n')
      let m
      const re = /text-\[var\((--[a-z0-9-]+)\)\]/gi
      while ((m = re.exec(body))) {
        if (SIZEISH.test(m[1])) hazards.push(path.relative(DESKTOP, p) + ' → ' + m[0])
      }
    }
  }
  for (const d of srcDirs) scan(d)
  check('★★ 尺寸类的 text utility 必须带类型前缀（`text-[length:var(--btn-fs)]`）；裸写会被当成颜色',
    hazards.length === 0, [...new Set(hazards)].slice(0, 5).join(' | '))

  // ③ `success` 变体的真实使用者：.ok 手搓迁过去就得真写成 success，不许写一半
  //    （渲染层只在夹具真渲染出那一枚时才能量 → 这条是源码兜底）
  //    2026-12-05（阻塞 v8 · 规划备忘 …a7a73999）：阻塞页改成三层，旧的
  //    `.ba-done` / `.bq-done`（标完成 + 收益排队）**整块移除**——不再要求它们；
  //    改为钉「这一页的动作全部走 Button 基座，没有手搓裸 button」。
  {
    const B = path.join(DESKTOP, 'src', 'renderer', 'views', 'BlockersView.vue')
    const src = fs.existsSync(B) ? fs.readFileSync(B, 'utf-8') : ''
    check('★★ 阻塞 v8：动作全部走 Button 基座（不再有 .ba-done / .bq-done 手搓按钮）',
      (src.match(/<Button\b/g) || []).length >= 4
      && !/class="(ba-done|bq-done)"/.test(src),
      'Button=' + (src.match(/<Button\b/g) || []).length
      + ' ba=' + /class="ba-done"/.test(src) + ' bq=' + /class="bq-done"/.test(src))
    const V = path.join(DESKTOP, 'src', 'renderer', 'views', 'PlanView.vue')
    const psrc = fs.existsSync(V) ? fs.readFileSync(V, 'utf-8') : ''
    const I = path.join(DESKTOP, 'src', 'renderer', 'views', 'IdeasView.vue')
    const isrc = fs.existsSync(I) ? fs.readFileSync(I, 'utf-8') : ''
    check('★★ `.ok` 迁移：作战计划仍用 success；想法页主按钮为 primary（2026-12-23 重做）',
      /variant="success"[\s\S]{0,200}class="plan-act-pass"/.test(psrc)
      && /class="ideas-save"[\s\S]{0,200}variant="primary"/.test(isrc)
      && /class="idea-start"[\s\S]{0,200}variant="primary"/.test(isrc))
    check('★ 迁完之后视图里不再有 `<button class="ok`（共享变体只剩基座在用）',
      !/<button[^>]*class="[^"]*\bok\b/.test(psrc + isrc + src))
  }

  // ④ `bare` 变体的内距必须在 compoundVariants 里归零（2026-11-12 实测）
  //    为什么单列：cva 的拼接顺序是 `base → variant → size → compound`，**size 的 px 后写会赢**。
  //    把 `px-0` 写进 variant 字符串里看着“写了”，实际会被 `tool`/`sm` 的 px 盖掉 ——
  //    静音钮会从 24×24 变成一根胖条，而 css 里一切正常、看不出谁错了。
  {
    const src = read('src/renderer/components/ui/Button.vue')
    const hasBare = /bare:\s*'/.test(src)
    const bareInCompound = /variant:\s*'bare'[\s\S]{0,80}px-0/.test(src)
      || /compoundVariants[\s\S]{0,400}variant:\s*'bare'[\s\S]{0,120}px-0/.test(src)
    check('★★ `bare` 的内距归零写在 compoundVariants 里（写在 variant 里会被 size 的 px 盖掉）',
      hasBare && bareInCompound, `bare=${hasBare} 在compound=${bareInCompound}`)
    check('★ `bare` 是**透明**底，不是“白底去边框”（bg-transparent 显式写）',
      /bare:\s*'[^']*bg-transparent/.test(src))
    // ⑤ `inline` 档**不许写高度**（2026-11-12）：那一档存在的理由就是让高度由页面接管。
    //    判定按“该档的字符串里没有 h-/height 类”来，别写死像素 —— 写死像素的话每次都来改测试。
    const inlineM = /inline:\s*'([^']*)'/.exec(src)
    const inlineCls = inlineM ? inlineM[1] : ''
    check('★★ `inline` 档不写高度（高度交给页面：行内小控件 18~22 高，锁死会撑行）',
      !!inlineM && !/(^|\s)h-|height/.test(inlineCls), inlineCls || '(没解析到 inline 档)')
  }
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) { console.log('\n失败项：'); for (const f of failures) console.log(' -', f) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
