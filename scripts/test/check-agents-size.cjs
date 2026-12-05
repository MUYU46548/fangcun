#!/usr/bin/env node
/**
 * AGENTS.md 体积闸（2026-12-03）
 *
 * 为什么有它：工作区指令是**按字节预算注入**的，超了就被静默截断。
 * 本机实测：73,955 → 65,143（约 8.8 KB 整节消失），被截掉的是文件**尾部**——
 * 恰好是「开工流程（铁律）」「踩过的坑」「重要约束」这些最该被看见的节。
 * 被截断的规则等于不存在，而且**不会报错**，所以必须有个东西在它长胖时叫。
 *
 * 判据：超过 LIMIT 直接红，并按 `##` 切片点名最占地方的几节（谁该搬走）。
 * 2026-12-05（卡 `AGENTS.md 34KB → ≤8KB…a6923c7c`）：34.3KB → 7.4KB，上限同步压到 **8KB**。
 * 原上限 48KB 只治"被注入预算截断"，管不住"每天白烧 9k token"——这次两件事一起治。
 */
const fs = require('fs')
const path = require('path')

const LIMIT = 8 * 1024
const repo = path.resolve(__dirname, '..', '..')
const file = path.join(repo, 'AGENTS.md')

if (!fs.existsSync(file)) {
  console.log('RESULT FAIL · 找不到 AGENTS.md')
  process.exit(1)
}

const buf = fs.readFileSync(file)
const bytes = buf.length
const text = buf.toString('utf8')
const lines = text.split(/\r?\n/)

// 按 ## 切节，算每节字节数（粗算即可：用于点名，不用于判定）
const sections = []
let cur = { title: '(文件头)', start: 0 }
for (let i = 0; i < lines.length; i++) {
  if (/^##\s/.test(lines[i])) {
    sections.push(cur)
    cur = { title: lines[i].replace(/^##\s*/, '').trim(), start: i }
  }
}
sections.push(cur)
const sized = sections.map((s, i) => {
  const end = i + 1 < sections.length ? sections[i + 1].start : lines.length
  const body = lines.slice(s.start, end).join('\n')
  return { title: s.title, kb: Buffer.byteLength(body, 'utf8') / 1024 }
}).sort((a, b) => b.kb - a.kb)

const kb = (bytes / 1024).toFixed(1)
console.log(`AGENTS.md = ${bytes} 字节（${kb} KB）· 上限 ${(LIMIT / 1024) | 0} KB · 行数 ${lines.length}`)

if (bytes > LIMIT) {
  console.log('\n最大几节（该搬走的候选）：')
  for (const s of sized.slice(0, 8)) console.log(`  ${s.kb.toFixed(1).padStart(6)} KB  ${s.title}`)
  console.log(`\nFAIL  超了 ${((bytes - LIMIT) / 1024).toFixed(1)} KB —— 注入时会被**截断尾部**，最后几节等于不存在。`)
  console.log('      搬法：整节原文移到 docs/agent-notes/，主文件留一句指针 + 什么时候该读它。')
  process.exit(1)
}

console.log(`OK  余量 ${((LIMIT - bytes) / 1024).toFixed(1)} KB（不去截断就没问题）`)
console.log(`最大几节：` + sized.slice(0, 5).map((s) => `${s.title} ${s.kb.toFixed(1)}K`).join(' · '))
process.exit(0)
