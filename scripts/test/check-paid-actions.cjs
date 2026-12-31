#!/usr/bin/env node
/**
 * 付费动作“同一个真源”守卫（2026-12-31 · 卡 1231 机制病）
 *
 * 读 `scripts/ui-decisions.json`（机器可读口径），检查：
 *   ① 付费按钮不再各自手写 `data-cost` —— 全部走基座 Button 的 `cost` prop；
 *   ② `paidEntryFiles`（已有 ¥ 角标的 5 个付费入口文件）各自至少有 1 个 `<Button ... cost>`；
 *   ③ 直接调用 `dispatchMessageDsh / dispatchDsh / archGenerate` 的文件只能是共享 helper
 *      （App.vue / composables/useAsk.ts）或 `paidDirectDispatchFiles`（且那里的按钮必须有 cost）；
 *   ④ `noEmojiOnPaidButtons`：付费按钮里不出现 emoji；
 *   ⑤ `<Button class="…">` 上的自定义死类（写了类名但全仓没有一条 CSS）数 == 0。
 * 改坏 ui-decisions.json 里任一条 → 守卫红。
 */
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const RENDERER = path.join(ROOT, 'desktop', 'src', 'renderer')
const DECISIONS = path.join(ROOT, 'scripts', 'ui-decisions.json')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(vue|ts|css)$/.test(e.name)) out.push(p)
  }
  return out
}
function stripComments(s) {
  return String(s || '')
    .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
    .replace(/^\s*\/\/.*$/gm, ' ')
}
/** 找模板里的按钮开标签；引号里的 `>`（如 `:disabled="n > 0"`）不算标签结束。 */
function findButtonTags(t) {
  const out = []
  const re = /<(Button|button)\b/g
  let m
  while ((m = re.exec(t))) {
    let i = re.lastIndex
    let q = ''
    let closed = false
    for (; i < t.length; i++) {
      const c = t[i]
      if (q) {
        if (c === '\\') i++
        else if (c === q) q = ''
      } else if (c === '"' || c === "'") q = c
      else if (c === '>') { closed = true; break }
    }
    if (!closed) break
    out.push({ tag: m[1], attrs: t.slice(re.lastIndex, i) })
    re.lastIndex = i + 1
  }
  return out
}
const files = walk(RENDERER)
const vueFiles = files.filter((f) => f.endsWith('.vue'))
const codeFiles = files.filter((f) => /\.(vue|ts)$/.test(f))

// ① 读口径
let dec = null
try { dec = JSON.parse(fs.readFileSync(DECISIONS, 'utf-8')) } catch { dec = null }
check('scripts/ui-decisions.json 存在且可解析', !!dec && typeof dec === 'object')
check('口径 paidActionCostProp = true（付费按钮走基座 cost prop）', !!(dec && dec.paidActionCostProp === true))
check('口径 noEmojiOnPaidButtons = true（付费按钮不放装饰 emoji）', !!(dec && dec.noEmojiOnPaidButtons === true))
const paidEntryFiles = Array.isArray(dec && dec.paidEntryFiles) ? dec.paidEntryFiles : []
const paidDirectFiles = Array.isArray(dec && dec.paidDirectDispatchFiles) ? dec.paidDirectDispatchFiles : []
const helpers = Array.isArray(dec && dec.sharedDispatchHelpers) ? dec.sharedDispatchHelpers : []

// ② 手写 data-cost 归零（都走 Button 的 cost prop）
const rawDataCost = []
for (const f of vueFiles) {
  const t = stripComments(fs.readFileSync(f, 'utf-8'))
  // 只认作为属性出现的裸 data-cost（data-cost-view / data-cost-perm 等前缀不算）
  const re = /\sdata-cost(?=[\s=>])/g
  let m
  while ((m = re.exec(t))) rawDataCost.push(path.relative(RENDERER, f).replace(/\\/g, '/'))
}
check('裸 data-cost 属性已归零（付费标记统一走基座 Button cost prop）', rawDataCost.length === 0,
  [...new Set(rawDataCost)].join(', '))

// ③ paidEntryFiles 每个都有 <Button ... cost>
const costTagRe = /<Button\b[^>]*\bcost(?=[\s/>])[^>]*>/g
const missingCost = []
for (const rel of paidEntryFiles) {
  const p = path.join(RENDERER, rel)
  if (!fs.existsSync(p)) { missingCost.push(rel + '(缺文件)'); continue }
  const t = stripComments(fs.readFileSync(p, 'utf-8'))
  if (!costTagRe.test(t)) missingCost.push(rel)
  costTagRe.lastIndex = 0
}
check('所有 paidEntryFiles 的付费入口都有 <Button ... cost>', missingCost.length === 0, missingCost.join(', '))

// ④ 直接开 DSH 会话的调用点只能在 helper 或 paidDirectDispatchFiles；后者按钮必须有 cost
const directCallRe = /\b(dispatchMessageDsh|dispatchDsh|archGenerate)\s*\(/g
const directCallFiles = []
for (const f of codeFiles) {
  const t = stripComments(fs.readFileSync(f, 'utf-8'))
  if (directCallRe.test(t)) {
    directCallRe.lastIndex = 0
    directCallFiles.push(path.relative(RENDERER, f).replace(/\\/g, '/'))
  }
}
const allowed = new Set([...helpers, ...paidDirectFiles])
const rogueCallFiles = directCallFiles.filter((f) => !allowed.has(f))
check('会开 DSH 会话的调用点全部落在共享 helper / 登记文件里（无野入口）', rogueCallFiles.length === 0, rogueCallFiles.join(', '))
const directMissingCost = []
for (const rel of paidDirectFiles) {
  const p = path.join(RENDERER, rel)
  if (!fs.existsSync(p)) { directMissingCost.push(rel + '(缺文件)'); continue }
  const t = stripComments(fs.readFileSync(p, 'utf-8'))
  if (!costTagRe.test(t)) directMissingCost.push(rel)
  costTagRe.lastIndex = 0
}
check('直接派单的弹窗文件都有 <Button ... cost>', directMissingCost.length === 0, directMissingCost.join(', '))

// ⑤ 付费按钮无装饰 emoji
const emojiRe = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u
const emojiPaid = []
for (const f of vueFiles) {
  const t = stripComments(fs.readFileSync(f, 'utf-8'))
  const re = /<Button\b[^>]*\bcost(?=[\s/>])[^>]*>([\s\S]*?)<\/Button>/g
  let m
  while ((m = re.exec(t))) {
    const inner = m[1].replace(/<[^>]+>/g, '')
    if (emojiRe.test(inner)) emojiPaid.push(path.relative(RENDERER, f).replace(/\\/g, '/') + ' :: ' + inner.trim().slice(0, 30))
  }
}
check('付费按钮（带 cost）里没有装饰 emoji', emojiPaid.length === 0, emojiPaid.join(' | '))

// ⑥ 全渲染层：任何会开 DSH 会话 / 触发费用确认的按钮都必须走 <Button ... cost>
//    （处理链清单在 ui-decisions.json，别在每个页面各写一份）
const paidPatterns = Array.isArray(dec && dec.paidButtonHandlers)
  ? dec.paidButtonHandlers.map((s) => new RegExp(String(s)))
  : []
check('口径 paidButtonHandlers 非空（付费按钮处理链清单）', paidPatterns.length > 0)
const handlerHits = new Array(paidPatterns.length).fill(0)
const missingPaidCost = []
const rawPaidButton = []
for (const f of vueFiles) {
  const t = stripComments(fs.readFileSync(f, 'utf-8'))
  for (const { tag, attrs } of findButtonTags(t)) {
    let matched = -1
    for (let i = 0; i < paidPatterns.length; i++) {
      if (paidPatterns[i].test(attrs)) { matched = i; break }
    }
    if (matched < 0) continue
    handlerHits[matched]++
    const rel = path.relative(RENDERER, f).replace(/\\/g, '/')
    const brief = attrs.trim().replace(/\s+/g, ' ').slice(0, 70)
    if (tag === 'button') { rawPaidButton.push(rel + ' : ' + brief); continue }
    if (!/\bcost(?=[\s/>])/.test(attrs)) missingPaidCost.push(rel + ' : ' + brief)
  }
}
check('付费按钮都走基座 <Button ... cost>（全渲染层，无裸 button / 无漏标）',
  missingPaidCost.length === 0 && rawPaidButton.length === 0,
  [...missingPaidCost, ...rawPaidButton].join(' | '))
const dormantHandlers = paidPatterns.map((_, i) => i).filter((i) => handlerHits[i] === 0)
check('paidButtonHandlers 每条规则都还能命中按钮（防处理链改名后守卫失明）',
  dormantHandlers.length === 0,
  dormantHandlers.map((i) => dec.paidButtonHandlers[i]).join(', '))

// ⑦ <Button class="…"> 静态自定义死类 = 0
const cssDefined = new Set()
for (const f of files) {
  const t = fs.readFileSync(f, 'utf-8')
  const body = f.endsWith('.css') ? t : (() => { const i = t.indexOf('<style'); return i >= 0 ? t.slice(i) : '' })()
  if (!body) continue
  const re = /\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g
  let m
  while ((m = re.exec(body))) cssDefined.add(m[1])
}
const TW_HEAD = new Set(('p m px py pt pb pl pr mx my mt mb ml mr w h min max text bg border rounded flex grid gap space items justify self order col row overflow cursor font leading tracking opacity shadow transition duration ease absolute relative fixed sticky inset top left right bottom z block inline hidden table whitespace truncate underline antialiased shrink grow basis rotate scale translate divide ring outline object aspect select pointer list align break capitalize uppercase lowercase numeric italic sr-only appearance resize transform filter backdrop placeholder disabled hover focus active group peer first last odd even grid-cols grid-rows flex-col flex-row flex-wrap flex-nowrap space-x space-y').split(/\s+/).filter(Boolean))
const dead = []
for (const f of vueFiles) {
  const t = stripComments(fs.readFileSync(f, 'utf-8'))
  const re = /<Button\b([^>]*)>/g
  let m
  while ((m = re.exec(t))) {
    const attrs = m[1]
    const cm = /(?:^|\s)class="([^"]*)"/.exec(attrs)
    if (!cm) continue
    for (const c of cm[1].split(/\s+/).filter(Boolean)) {
      if (/[[\]:/!]/.test(c)) continue
      if (TW_HEAD.has(c.split('-')[0])) continue
      if (!cssDefined.has(c)) dead.push(path.relative(RENDERER, f).replace(/\\/g, '/') + ' : .' + c)
    }
  }
}
check('<Button class="…"> 上的自定义死类数 == 0', dead.length === 0, [...new Set(dead)].join(', '))

console.log('')
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
