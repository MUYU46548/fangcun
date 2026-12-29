#!/usr/bin/env node
/**
 * check-ui-icons.cjs —— 按钮 / 导航控件里不再允许 emoji / 图标字符
 * （2026-12-29 问卷 1229-UI改善方向-小浣熊同色系 N3=A）
 *
 * 背景：用户选了“引入开源线性图标库替换按钮 / 导航 emoji”。lucide-vue-next 已落地；
 * 本守卫防止下一轮有人把 emoji 又写回按钮（规矩写进闸门，不写进注释）。
 *
 * 口径（只查“控件”，不查内容正文）：
 *   · <button> / <Button> / <a> / <ContextMenuItem> / <ContextMenuCheckboxItem> / <TabsTrigger>
 *   · 以及 role="button|menuitem|tab" 的元素（含其后代文本 / 插值 / 属性）
 *   · 图标字符集：emoji 区、杂项符号、箭头、几何形状、全角加号
 *     （与 2026-12-29 批量替换所用口径一致；用户输入的内容正文不在范围）
 *
 * 反例自证：按钮里注入 1 处 emoji 必须红；换成 lucide 图标后必须绿。
 */
const fs = require('fs')
const path = require('path')
const { createRequire } = require('module')

const ROOT = path.resolve(__dirname, '..', '..')
const requireDesktop = createRequire(path.join(ROOT, 'desktop', 'package.json'))
const { parse } = requireDesktop('@vue/compiler-sfc')
const RENDERER = path.join(ROOT, 'desktop', 'src', 'renderer')

const ICON_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}\u{2713}\u{2717}\u{2715}\u{2190}-\u{21FF}\u{25A0}-\u{25FF}\u{FF0B}]/u
const CTRL = new Set(['button', 'Button', 'a', 'ContextMenuItem', 'ContextMenuCheckboxItem', 'TabsTrigger'])

function roleCtrl(n) {
  if (CTRL.has(n.tag)) return true
  for (const p of n.props || []) {
    if (p.type === 6 && p.name === 'role' && p.value && /^(button|menuitem|tab)$/.test(p.value.content)) return true
  }
  return false
}

/** 返回控件范围内命中的图标字符 [{ line, kind, text }]（无命中 = []；解析失败 = 一条 parse 错） */
function scanSource(raw, filename = 'fixture.vue') {
  let desc
  try {
    desc = parse(raw, { filename }).descriptor
  } catch (e) {
    return [{ line: 1, kind: 'parse', text: String(e.message || e) }]
  }
  if (!desc.template || !desc.template.ast) return []
  const hits = []
  function scan(n, inCtrl) {
    if (!n || typeof n !== 'object') return
    const ctrl = inCtrl || (n.type === 1 && roleCtrl(n))
    if (ctrl) {
      if (n.type === 2 && n.loc && ICON_RE.test(n.content)) {
        hits.push({ line: n.loc.start.line, kind: 'text', text: n.content.trim().slice(0, 80) })
      }
      if (n.type === 5 && n.loc) {
        const src = raw.slice(n.loc.start.offset, n.loc.end.offset)
        if (ICON_RE.test(src)) {
          hits.push({ line: n.loc.start.line, kind: 'interp', text: src.replace(/\s+/g, ' ').slice(0, 90) })
        }
      }
      if (n.type === 1) {
        for (const p of n.props || []) {
          if (!p.loc) continue
          const src = raw.slice(p.loc.start.offset, p.loc.end.offset)
          if (ICON_RE.test(src)) {
            hits.push({ line: p.loc.start.line, kind: 'attr', text: src.replace(/\s+/g, ' ').slice(0, 90) })
          }
        }
      }
    }
    if (n.children) for (const c of n.children) scan(c, ctrl)
    if (n.branches) for (const b of n.branches) scan(b, ctrl)
  }
  scan(desc.template.ast, false)
  return hits
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (e.name.endsWith('.vue')) out.push(p)
  }
  return out
}

let pass = 0
let fail = 0
function check(name, cond, detail) {
  if (cond) {
    pass++
    console.log(`PASS  ${name}`)
  } else {
    fail++
    console.log(`FAIL  ${name}`)
    if (detail) console.log(`      ${detail}`)
  }
}

// ── 反例自证（防“扫描器坏了却全绿”）────────────────────────────
const antiBad = scanSource('<template><button>✅ 通过</button></template>')
check('反例：按钮里的 emoji 必须被检出', antiBad.length === 1, JSON.stringify(antiBad))
const antiInterp = scanSource('<template><Button>{{ ok ? "✅ 通过" : "通过" }}</Button></template>')
check('反例：插值字符串里的 emoji 也必须被检出', antiInterp.length >= 1, JSON.stringify(antiInterp))
const antiGood = scanSource('<template><button><Check :size="14" aria-hidden="true" /> 通过</button></template>')
check('正例：换成 lucide 图标后必须不误报', antiGood.length === 0, JSON.stringify(antiGood))
const antiContent = scanSource('<template><p>✅ 用户内容正文允许</p></template>')
check('正例：非控件的正文不误报', antiContent.length === 0, JSON.stringify(antiContent))

// ── 真扫描 renderer/**/*.vue ──────────────────────────────────
const all = []
for (const f of walk(RENDERER)) {
  const raw = fs.readFileSync(f, 'utf8')
  for (const hit of scanSource(raw, f)) all.push({ ...hit, file: f.replace(/\\/g, '/') })
}
const detail = all
  .slice(0, 30)
  .map((h) => `${h.file}:${h.line} [${h.kind}] ${h.text}`)
  .join('\n      ')
check('按钮 / 导航控件里没有 emoji / 图标字符', all.length === 0, detail + (all.length > 30 ? `\n      …还有 ${all.length - 30} 处` : ''))

console.log('')
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
