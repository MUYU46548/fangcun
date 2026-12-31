#!/usr/bin/env node
/**
 * “剩下裸按钮必须有豁免理由”守卫（2026-12-31 · 卡 1231 第十八批）
 *
 * ## 为什么会有这条
 * UI 收尾口径：渲染层里的裸 `<button>` 要么按语义迁到 components/ui/Button.vue，
 * 要么确实不是动作按钮 / 基座套不上，就在 check-ui-freeze 的 ALLOW 里登记理由。
 * check-ui-freeze 只保证“被扫到的自定义类都登记了”，但一个**没有任何自定义类**的
 * 裸按钮（纯 Tailwind 或光秃秃）会从它的收集中漏过去。这里反过来扫模板：
 * 每一个裸 `<button>`（components/ui 基座自身除外）必须至少挂一个 ALLOW 里登记过的类。
 *
 * 判据：裸 <button> 的静态 class 里，至少有一个 token 是 check-ui-freeze 的 ALLOW key；
 * 否则红，报 file:line 与它的 class。
 *
 * 用法：node scripts/test/check-bare-button-reasons.cjs
 */
'use strict'
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const RENDERER = path.join(REPO, 'desktop', 'src', 'renderer')
const FREEZE = path.join(__dirname, 'check-ui-freeze.cjs')

function allowKeys() {
  const src = fs.readFileSync(FREEZE, 'utf-8')
  const a = src.indexOf('const ALLOW = {')
  const b = src.indexOf('\n}', a)
  const block = a >= 0 && b > a ? src.slice(a, b) : ''
  const keys = new Set()
  const re = /^\s*'([a-z][a-z0-9_-]*)'\s*:/gm
  let m
  while ((m = re.exec(block))) keys.add(m[1])
  return keys
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (e.name === 'ui' && path.basename(dir) === 'components') continue
      if (e.name === 'node_modules') continue
      walk(p, out)
    } else if (e.name.endsWith('.vue')) {
      out.push(p)
    }
  }
  return out
}

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length
}

const ALLOW = allowKeys()
const files = walk(RENDERER)
const failures = []
let total = 0
for (const f of files) {
  const raw = fs.readFileSync(f, 'utf-8').replace(/\r\n/g, '\n')
  const stripped = raw.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
  // 只扫根 <template> 段：script 里的注释会写着“<button>”字样，不能当按钮。
  const t0 = stripped.indexOf('<template>')
  const t1 = stripped.lastIndexOf('</template>')
  if (t0 < 0 || t1 <= t0) continue
  const tpl = stripped.slice(t0, t1)
  const tagRe = /<button\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g
  let m
  while ((m = tagRe.exec(tpl))) {
    total += 1
    const attrs = m[1]
    const cm = /(?:^|\s)class\s*=\s*"([^"]*)"/.exec(attrs) || /(?:^|\s)class\s*=\s*'([^']*)'/.exec(attrs)
    const cls = cm ? cm[1] : ''
    const toks = cls.split(/\s+/).filter(Boolean)
    const hasAllow = toks.some((c) => ALLOW.has(c))
    if (!hasAllow) {
      failures.push({
        file: path.relative(REPO, f).replace(/\\/g, '/'),
        line: lineOf(tpl, m.index),
        cls,
      })
    }
  }
}

console.log('== 裸 button 必须挂 ALLOW 登记类 ==')
console.log('')
if (failures.length) {
  for (const x of failures) console.log(`FAIL  ${x.file}:${x.line}  class=${JSON.stringify(x.cls)}`)
  console.log('')
  console.log(`RESULT ${total} / ${failures.length}`)
  process.exit(1)
}
console.log(`PASS  ${total} 个裸 <button> 全部挂着 check-ui-freeze ALLOW 里的登记类（${ALLOW.size} 条理由）`)
console.log(`RESULT 0 / 0`)
