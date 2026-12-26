#!/usr/bin/env node
/**
 * 用户侧阻塞静默守卫（2026-12-06 · 卡 `阻塞大改--阶段12阻塞进-ai-任务书-4998a755`）
 *
 * 用户拍板（2026-12-06，本会话逐条答）：
 *   · 「不需要这种标签。」→ 看板不再显示「被卡 N / 挡 N」徽章（.pwc-blk / .pwc-blks）；
 *   · 项目页「N 个任务存在阻塞依赖」红条**直接删，不换成任何状态行**（规划备忘 effeef49）；
 *   · 用户侧不出现「AI 正在解 N 个」这类句子 —— 阻塞信息只进 AI 的任务书。
 *
 * 为什么要有这条守卫：这些字删掉以后，界面上"看起来什么都没坏"，
 * 下一次改样式/改看板的人很容易顺手加回来。规矩写在报告里 ≠ 写在闸门里（I10）。
 *
 * 运行：node scripts/test/check-blocker-silence.cjs
 * 退出码：0 = 干净；1 = 有回潮（逐条点名）。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const R = (...p) => path.join(ROOT, ...p)

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name); return }
  fail++; failures.push(name + (detail ? ' :: ' + detail : ''))
  console.log('FAIL  ' + name + (detail ? '  → ' + detail : ''))
}

function read(rel) {
  try { return fs.readFileSync(R(rel), 'utf-8') } catch { return '' }
}
const noHtmlComments = (s) => String(s || '').replace(/<!--[\s\S]*?-->/g, '')
const noCssComments = (s) => String(s || '').replace(/\/\*[\s\S]*?\*\//g, '')

// ① 项目页红条：模板与样式都不许回来
{
  const vue = noHtmlComments(read('desktop/src/renderer/views/ProjectsView.vue'))
  check('项目页没有「N 个任务存在阻塞依赖」红条', !vue.includes('个任务存在阻塞依赖'))
  check('项目页没有 .alertbar（删掉，不是换名）', !vue.includes('alertbar'))
  const css = noCssComments(read('desktop/src/renderer/styles/app.css'))
  check('样式表没有 .alertbar 规则（红条不留死样式）', !/\.alertbar\b/.test(css))
}

// ② 看板徽章：2026-12-25 起改为“标题旁阻塞数量角标，点开才见谁/出处/此项无效”；
//    旧的“被卡 N / 挡 N”仍然不许回来。
{
  const vue = noHtmlComments(read('desktop/src/renderer/views/BoardView.vue'))
  check('看板没有「被卡 N」徽章（.pwc-blk）', !vue.includes('pwc-blk'))
  check('看板没有「挡 N」徽章（.pwc-blks）', !vue.includes('pwc-blks'))
  check('看板有新的阻塞角标入口（BlockerBadge，点开才见详情）', vue.includes('BlockerBadge'))
  const css = noCssComments(read('desktop/src/renderer/styles/app.css'))
  check('样式表没有 .pwc-blk / .pwc-blks 规则', !/\.pwc-blk/.test(css))
  const badgeVue = read('desktop/src/renderer/components/BlockerBadge.vue')
  check('新阻塞角标有样式规则（.blk-badge，组件内 scoped）', /\.blk-badge\b/.test(badgeVue))
}

// ③ 用户侧不出现「AI 正在解 N 个」：扫渲染层所有 .vue，跳过 HTML 注释
//    （注释里可以写"不要加这句"；只有**会渲染的字**才算回潮。）
{
  const hits = []
  const walk = (dir) => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { if (!['node_modules', 'dist', '.git'].includes(e.name)) walk(p); continue }
      if (!e.name.endsWith('.vue')) continue
      const text = fs.readFileSync(p, 'utf-8').replace(/<!--[\s\S]*?-->/g, '')
      if (text.includes('AI 正在解')) hits.push(path.relative(ROOT, p).replace(/\\/g, '/'))
    }
  }
  walk(R('desktop/src/renderer'))
  check('渲染层没有会显示出来的「AI 正在解」', hits.length === 0, hits.join(', '))
}

// ④ 阻塞操作文案（2026-12-25 用户拍板）：文案中不得出现“不是”这个按钮——
//    一律写“此项无效”，悬停说明“判定此项为无效阻塞”。
{
  const tplOf = (rel) => {
    const s = noHtmlComments(read(rel))
    const m = /<template>([\s\S]*)<\/template>/.exec(s)
    return m ? m[1] : ''
  }
  const badge = tplOf('desktop/src/renderer/components/BlockerBadge.vue')
  const page = tplOf('desktop/src/renderer/views/BlockersView.vue')
  const preview = tplOf('desktop/src/renderer/components/TaskPreview.vue')
  check('阻塞角标弹层按钮写“此项无效”，悬停写“判定此项为无效阻塞”',
    badge.includes('此项无效') && badge.includes('判定此项为无效阻塞')
      && !/>不是</.test(badge) && !badge.includes('不是'))
  check('阻塞页按钮写“此项无效”，悬停写“判定此项为无效阻塞”（模板不再出现“不是”）',
    page.includes('此项无效') && page.includes('判定此项为无效阻塞')
      && !/>不是</.test(page) && !page.includes('不是'))
  check('卡详情按钮写“此项无效”，悬停写“判定此项为无效阻塞”',
    preview.includes('此项无效') && preview.includes('判定此项为无效阻塞')
      && !/>不是</.test(preview) && !preview.includes('不是这个'))
}

console.log(`\n== 用户侧阻塞静默 ==\n${pass} 通过 / ${fail} 失败`)
if (fail) {
  failures.forEach((f) => console.log('  FAILED: ' + f))
  process.exit(1)
}
