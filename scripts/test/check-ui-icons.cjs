#!/usr/bin/env node
/**
 * check-ui-icons.cjs —— 界面里不再允许 emoji / 图标字符
 * （2026-12-29 问卷 1229-UI改善方向-小浣熊同色系 N3=A）
 *
 * 背景：用户选了“引入开源线性图标库替换按钮 / 导航 emoji”。lucide-vue-next 已落地；
 * 本守卫防止下一轮有人把 emoji 又写回界面（规矩写进闸门，不写进注释）。
 *
 * 口径（2026-12-30 扩到非控件 —— 用户：“非控件 emoji 清理要做”）：
 *   · 控件：`<button>` / `<Button>` / `<a>` / `<ContextMenuItem>` / `<ContextMenuCheckboxItem>` / `<TabsTrigger>`
 *     以及 role="button|menuitem|tab" 的元素（含其后代文本 / 插值 / 属性）。
 *   · 非控件可见内容：模板文本节点、插值 `{{ }}`、用户可见属性（title / placeholder /
 *     aria-label / aria-description / alt / label）—— 同样不许出现图标字符。
 *     注释（HTML 注释、JS 注释）不算内容，绝不误报。
 *   · 渲染层脚本（.vue 的 script/scriptSetup + 渲染层 .ts）：所有字符串字面量
 *     （含模板字符串片段）按 TS AST 扫描 —— toast / 标题 / 空态 / 手册文案都在这里。
 *   · 图标字符集：emoji 区、杂项符号、箭头、几何形状、全角加号
 *     （与 2026-12-29 批量替换所用口径一致；用户输入的内容正文不在范围）
 *
 * 反例自证：按钮 / 正文 / 脚本字符串里注入 1 处 emoji 必须红；换成 lucide 图标或普通文字后必须绿。
 */
const fs = require('fs')
const path = require('path')
const { createRequire } = require('module')

const ROOT = path.resolve(__dirname, '..', '..')
const requireDesktop = createRequire(path.join(ROOT, 'desktop', 'package.json'))
const { parse } = requireDesktop('@vue/compiler-sfc')
const ts = requireDesktop('typescript')
const RENDERER = path.join(ROOT, 'desktop', 'src', 'renderer')

const ICON_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{FE0F}\u{200D}\u{2713}\u{2717}\u{2715}\u{2190}-\u{21FF}\u{25A0}-\u{25FF}\u{FF0B}]/u
const CTRL = new Set(['button', 'Button', 'a', 'ContextMenuItem', 'ContextMenuCheckboxItem', 'TabsTrigger'])
const VISIBLE_ATTRS = new Set(['title', 'placeholder', 'aria-label', 'aria-description', 'alt', 'label'])

function roleCtrl(n) {
  if (CTRL.has(n.tag)) return true
  for (const p of n.props || []) {
    if (p.type === 6 && p.name === 'role' && p.value && /^(button|menuitem|tab)$/.test(p.value.content)) return true
  }
  return false
}

/** 一个 TS/JS 片段里的字符串字面量（含模板字符串片段）—— 注释不算 */
function scanJsStrings(src) {
  let sf
  try {
    sf = ts.createSourceFile('snippet.ts', src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  } catch {
    return []
  }
  const hits = []
  function visit(n) {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (ICON_RE.test(n.text)) hits.push(n.text.replace(/\s+/g, ' ').slice(0, 90))
    } else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      if (ICON_RE.test(n.text)) hits.push(n.text.replace(/\s+/g, ' ').slice(0, 90))
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return hits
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

/** 非控件可见内容（2026-12-30）：文本 / 插值 / 可见属性里的图标字符 */
function scanContent(raw, filename = 'fixture.vue') {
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
    if (!ctrl) {
      if (n.type === 2 && n.loc && ICON_RE.test(n.content)) {
        hits.push({ line: n.loc.start.line, kind: 'text', text: n.content.trim().slice(0, 80) })
      }
      if (n.type === 5 && n.loc) {
        const src = raw.slice(n.loc.start.offset, n.loc.end.offset).replace(/^\{\{/, '').replace(/\}\}$/, '')
        for (const s of scanJsStrings(src)) {
          if (ICON_RE.test(s)) hits.push({ line: n.loc.start.line, kind: 'interp', text: s })
        }
      }
      if (n.type === 1) {
        for (const p of n.props || []) {
          const base = String(p.name || '').replace(/^(:|v-bind:)/, '')
          if (!VISIBLE_ATTRS.has(base)) continue
          if (p.type === 6 && p.value && ICON_RE.test(p.value.content)) {
            hits.push({ line: p.loc.start.line, kind: 'attr', text: `${p.name}="${p.value.content.replace(/\s+/g, ' ').slice(0, 80)}"` })
          } else if (p.type === 7) {
            const src = p.exp && p.exp.content ? p.exp.content : (p.value && p.value.content) || ''
            for (const s of scanJsStrings(src)) {
              if (ICON_RE.test(s)) hits.push({ line: p.loc.start.line, kind: 'attr', text: `${p.name}="${s}"` })
            }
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

/** 渲染层脚本里的字符串字面量（.vue 的 script/scriptSetup，或 .ts） */
function scanScript(raw, filename = 'fixture.vue') {
  if (filename.endsWith('.ts')) return scanJsStrings(raw)
  let desc
  try {
    desc = parse(raw, { filename }).descriptor
  } catch (e) {
    return [String(e.message || e)]
  }
  const out = []
  for (const blk of [desc.script, desc.scriptSetup]) {
    if (blk && blk.content) out.push(...scanJsStrings(blk.content))
  }
  return out
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(vue|ts)$/.test(e.name)) out.push(p)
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
check('反例：按钮插值字符串里的 emoji 也必须被检出', antiInterp.length >= 1, JSON.stringify(antiInterp))
const antiGood = scanSource('<template><button><Check :size="14" aria-hidden="true" /> 通过</button></template>')
check('正例：换成 lucide 图标后必须不误报', antiGood.length === 0, JSON.stringify(antiGood))
const antiContent = scanContent('<template><p>✅ 用户内容正文里的 emoji 也要检出</p></template>')
check('反例：非控件正文里的 emoji 必须被检出', antiContent.length === 1, JSON.stringify(antiContent))
const antiContentInterp = scanContent('<template><p>{{ ok ? "✓ 通过" : "通过" }}</p></template>')
check('反例：非控件插值字符串里的图标字符必须被检出', antiContentInterp.length >= 1, JSON.stringify(antiContentInterp))
const antiContentAttr = scanContent('<template><p title="设置 → 派单">看这里</p></template>')
check('反例：可见属性（title）里的箭头必须被检出', antiContentAttr.length === 1, JSON.stringify(antiContentAttr))
const antiContentComment = scanContent('<template><!-- ⚠ 这是注释，不算界面 --><p>正常中文</p></template>')
check('正例：HTML 注释里的符号不误报', antiContentComment.length === 0, JSON.stringify(antiContentComment))
const antiAttrComment = scanContent('<template><p :class="cn( // ⚠ 注释 )">正常</p></template>')
check('正例：属性表达式里的 JS 注释不误报', antiAttrComment.length === 0, JSON.stringify(antiAttrComment))
const antiScript = scanScript('<script setup lang="ts">const x = "✓ 通过"</script>')
check('反例：脚本字符串里的图标字符必须被检出', antiScript.length === 1, JSON.stringify(antiScript))
const antiScriptComment = scanScript('<script setup lang="ts">// ⚠ 注释里允许\nconst x = "正常"</script>')
check('正例：脚本注释里的符号不误报', antiScriptComment.length === 0, JSON.stringify(antiScriptComment))
const antiScriptTpl = scanScript('<script setup lang="ts">const x = `已排队 → ${y}`</script>')
check('反例：模板字符串里的箭头必须被检出', antiScriptTpl.length === 1, JSON.stringify(antiScriptTpl))

// ── 真扫描 renderer/**/*.{vue,ts} ─────────────────────────────
const controlHits = []
const contentHits = []
const scriptHits = []
for (const f of walk(RENDERER)) {
  const raw = fs.readFileSync(f, 'utf8')
  const rel = f.replace(/\\/g, '/')
  if (f.endsWith('.vue')) {
    for (const hit of scanSource(raw, f)) controlHits.push({ ...hit, file: rel })
    for (const hit of scanContent(raw, f)) contentHits.push({ ...hit, file: rel })
  }
  for (const s of scanScript(raw, f)) scriptHits.push({ file: rel, text: s })
}
const fmt = (arr, n = 30) => arr
  .slice(0, n)
  .map((h) => `${h.file}${h.line ? ':' + h.line : ''} [${h.kind || 'script'}] ${h.text}`)
  .join('\n      ')

check('按钮 / 导航控件里没有 emoji / 图标字符', controlHits.length === 0,
  fmt(controlHits) + (controlHits.length > 30 ? `\n      …还有 ${controlHits.length - 30} 处` : ''))
check('非控件可见内容（文本 / 插值 / 可见属性）里没有 emoji / 图标字符', contentHits.length === 0,
  fmt(contentHits) + (contentHits.length > 30 ? `\n      …还有 ${contentHits.length - 30} 处` : ''))
check('渲染层脚本（.vue script / .ts 字符串）里没有 emoji / 图标字符', scriptHits.length === 0,
  fmt(scriptHits) + (scriptHits.length > 30 ? `\n      …还有 ${scriptHits.length - 30} 处` : ''))

console.log('')
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
