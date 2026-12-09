#!/usr/bin/env node
/**
 * 「丑不自知」闸（2026-12-07）
 *
 * 暮雨原话：「**凡是涉及视觉的东西永远丑而且不自知**」。
 *
 * 这句话不是在骂某一条 toast，是在说一个机制病：**没人给它截过图，丑了也没人知道**。
 * toast 从 2026-10 存在至今，整套 `--shots` 用例里**一条都没拍过它** ——
 * 于是它一直压在顶栏上盖住「← 返回 / ↻ 撤销」，14px 加粗、居中、五件事串成一句，没人发现。
 *
 * 这个闸检查两件事，都能机检：
 *   ① **覆盖**：`#toast` 必须在截图像例表里有一条（新组件不提截图用例 = 红）；
 *   ② **形态**：从 `app.css` 里把 `#toast` 的关键属性量出来，逐条对基线 ——
 *      不许回到"顶部居中压导航 / 整块加粗 / 不限宽"的老样子。
 *
 * 基线依据（ui-loop 技能）：
 *   · 正文 ≥ 13px（这里 13）；· 对比度 ≥ 4.5:1（另由 toast 三色单独量）；
 *   · 长文本左对齐、限宽，不许整段加粗；· 不许遮挡可点区域（顶部导航区）。
 */
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const css = fs.readFileSync(path.join(repo, 'desktop', 'src', 'renderer', 'styles', 'app.css'), 'utf8')
const e2e = fs.readFileSync(path.join(repo, 'scripts', 'test', 'e2e-renderer-web.cjs'), 'utf8')

let pass = 0
const fails = []
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name) }
  else { fails.push(name + (detail ? '  → ' + detail : '')); console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
}

/** 从 CSS 里抠出 #toast 基础规则块（第一条，不含 .success/.error/.info/.show） */
function toastBlock() {
  const m = css.match(/#toast\s*\{([\s\S]*?)\}/)
  return m ? m[1] : ''
}
const block = toastBlock()
const decl = (prop) => {
  const m = block.match(new RegExp('(?:^|;|\\s)' + prop + '\\s*:\\s*([^;]+);'))
  return m ? m[1].trim() : ''
}

// ── ① 覆盖：必须有截图像例 ────────────────────────────────────────
check('① 截图用例里有 toast（`toast-dispatch`）—— 没拍过就等于没人看过',
  /'toast-dispatch'/.test(e2e), '在 CASES_ALL 里找不到 toast-dispatch')
check('① 那个用例真的会往 #toast 里写文案（不是空拍一张）',
  /toastdispatch[\s\S]{0,1500}?(__fcTest\.showToast|getElementById\('toast'\))/.test(e2e),
  'toastdispatch 用例里没找到 #toast 操作')
// 2026-12-08：这条比上一条更硬 —— 用例必须走**真的 showToast**。
// 原来它 `tEl.className = 'success show'` 写死，于是永远拍不到"类型写错"的样子，
// 而 12-08 的 bug（传 'ok' → 没底色、字压按钮）正是那么漏掉的。
// ⚠ 扫之前先剥注释：解释"不许手写 className"的注释本身含这个串，
//   不剥就会因为"说明写得太清楚"而红（同类已经栽过三次）。
{
  const e2eCode = e2e
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  const seg = (() => {
    const i = e2eCode.indexOf("extra === 'toastdispatch'")
    return i < 0 ? '' : e2eCode.slice(i, i + 1500)
  })()
  check('① 截图用例走真的 showToast（不许手写 className 假装拍到了）',
    /__fcShowToast/.test(seg) && !/tEl\.className\s*=/.test(seg),
    seg ? 'toastdispatch 还在手写 className，拍的是产品里不存在的形态' : '找不到 toastdispatch 用例')
  const appSrc = fs.readFileSync(path.join(repo, 'desktop/src/renderer/App.vue'), 'utf-8')
  check('① 真的 showToast 被暴露出来（否则用例没法走真实路径）',
    /\(window as any\)\.__fcShowToast\s*=/.test(appSrc), 'App.vue 里没有把 showToast 挂到 window.__fcShowToast')
}

// ── ② 形态：逐条对基线 ──────────────────────────────────────────
// ⚠ 2026-12-09 用户拍板翻盘（截图第 10/11 条）：
//   「这个位置最近经常弹提示，很挡视野，很烦。以前是顶部中间横幅反而干净。」
// 所以「必须右下 / 不许居中」那两条**作废**，改成钉住新位置 —— 别让下一个人再按旧结论搬回去。
check('② #toast 在顶部居中（2026-12-09 用户拍板：顶部中间横幅最干净）',
  /top\s*:\s*16px/.test(block) && /left\s*:\s*50%/.test(block) && /translate\(-50%/.test(block),
  `top=${decl('top') || '(无)'} left=${decl('left') || '(无)'} —— 位置不对，用户会再说"很挡视野"`)
check('② #toast 不再贴右下角（那正是被点名"挡视野"的位置）',
  !/bottom\s*:\s*16px/.test(block) && !/right\s*:\s*16px/.test(block),
  `bottom=${decl('bottom') || '(无)'} right=${decl('right') || '(无)'}`)
check('② #toast 左对齐（长文本居中读起来会断行错乱）',
  /text-align\s*:\s*left/.test(block), `text-align=${decl('text-align') || '(无)'}`)
check('② #toast 有限宽（不许一条长带横贯全屏）',
  /max-width\s*:\s*min\(420px/.test(block), `max-width=${decl('max-width') || '(无)'}`)
check('② #toast 正文 ≥ 13px（基线）',
  (() => { const m = block.match(/font-size\s*:\s*(\d+)px/); return m && Number(m[1]) >= 13 })(),
  `font-size=${decl('font-size') || '(无)'}`)
check('② #toast 正文不许整块加粗（只有关键词加粗）',
  /font-weight\s*:\s*400/.test(block),
  `font-weight=${decl('font-weight') || '(无)'} —— 整段 600 会把回执变成一堵墙`)
check('② #toast 支持换行（主句 + 补充事实分两行）',
  /white-space\s*:\s*pre-line/.test(block), `white-space=${decl('white-space') || '(无)'}`)
check('② #toast 有效果等级的左色条（不只靠底色深浅）',
  /border-left-width\s*:\s*3px/.test(block) && /border-left-color/.test(css),
  '找不到 3px 左色条，三种等级会长得一样重')
check('② #toast 不许拦点击（pointer-events: none）',
  /pointer-events\s*:\s*none/.test(block), 'toast 挡住下面的按钮就麻烦了')

// ── ③ 对比度：三档都要 ≥ 4.5:1 ────────────────────────────────────
{
  const lum = (hex) => {
    const h = hex.replace('#', '')
    const v = [0, 2, 4].map((i) => {
      const c = parseInt(h.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    })
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
  }
  const ratio = (a, b) => {
    const l1 = lum(a), l2 = lum(b)
    return +((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2)
  }
  const rows = [
    ['success', '#365c31', '#e3f1de'],
    ['error', '#b3261e', '#fdf2f1'],
    ['info', '#705fab', '#f1eefb'],
  ]
  for (const [k, fg, bg] of rows) {
    const r = ratio(fg, bg)
    check(`③ #toast.${k} 对比度 ${r}:1 ≥ 4.5`, r >= 4.5, `${fg} on ${bg} = ${r}:1`)
  }
}

// ── ④ 没底色的 toast：调用方只许传有样式的三种类型 ──────────────────────
//
// 2026-12-08（暮雨贴图）：截图里「已派给DSH」的回执**一个绿色像素都没有** ——
// 文字直接压在「标为进行中 / 完成 / 彻底删除」上，糊成一团。
// 病根：`App.vue` 两处调用传了 `'ok'`，而 `app.css` 只有 `.success/.error/.info`，
// 于是 `#toast` 拿到一个没有任何规则命中的 class → 没背景、没边框、没色条。
// 「规矩写在注释里 ≠ 写在闸门里」：这里把两边都钉死。
{
  const appRaw = fs.readFileSync(path.join(repo, 'desktop/src/renderer/App.vue'), 'utf-8')
  // ⚠ 先剥注释再扫。解释"这里曾经传过 'ok'、为什么错"的注释是**该留下的证据**，
  //   守卫认名字不认注释的话，会因为"说明写得太清楚"而红（本仓已经栽过一次同类）。
  const app = appRaw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  // CSS 里到底定义了哪几档
  const cssTypes = [...css.matchAll(/#toast\.([a-z]+)\s*\{/g)].map((m) => m[1])
  check('④ CSS 定义了 toast 的等级样式（success / error / info）',
    ['success', 'error', 'info'].every((t) => cssTypes.includes(t)),
    '定义了：' + cssTypes.join(' / '))
  // 调用方传的类型必须都在 CSS 里有对应规则
  const calls = [...app.matchAll(/showToast\([^)]*?,\s*'([a-z]+)'\s*\)/g)].map((m) => m[1])
  const bad = [...new Set(calls)].filter((t) => !cssTypes.includes(t))
  check('④ 所有 showToast(..., \'类型\') 的写法都在 CSS 里有对应样式（不许出现无底色的 toast）',
    bad.length === 0, bad.length ? '没有样式的类型：' + bad.join('、') : '')
  check('④ 反例自证：没有 `\'ok\'` 这种历史写法残留',
    !/showToast\([^)]*?,\s*'ok'\s*\)/.test(app), '还有调用传 \'ok\'')
  // 运行时兜底：showToast 内部必须把非法值落回 info（这条查**源码**，注释剥不剥都该在）
  check('④ 运行时兜底：showToast 把不认识的类型落回 info（不原样塞进 class）',
    /TOAST_TYPES/.test(appRaw) && /includes\(String\(type\)\)\s*\?\s*type\s*:\s*'info'/.test(appRaw),
    'showToast 里没有类型收口')
}

console.log('')
if (fails.length) {
  console.log(`RESULT FAIL · ${pass} 过 / ${fails.length} 未过`)
  for (const f of fails) console.log('  · ' + f)
  process.exit(1)
}
console.log(`RESULT PASS · ${pass} / 0`)
