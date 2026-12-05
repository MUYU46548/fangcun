#!/usr/bin/env node
/**
 * 标记 / 取消「过期」· 2026-12-05 · 卡 `项目记忆缺的是产物事实…8b256e2d`
 *
 * 过期 = 旧版本结论（"上一版这样，现在不成立了"），不是撤销（撤销 = 这条本身错了/被驳回）。
 *   · 过期条目默认**不进**开工核心 / 项目简报 / 检索结果；
 *   · 但数据还在，检索带 `include_expired` 仍能翻到（要追溯时用）。
 *
 * 用法：
 *   node scripts/memory-expire.cjs <记忆 id | 文件名>            # 标过期
 *   node scripts/memory-expire.cjs <记忆 id | 文件名> --undo      # 取消过期
 *
 * 只改 frontmatter 的 `过期:` 一行；UTF-8 写回、无 BOM。改前打印路径，改完打印验证结果。
 */
const fs = require('fs')
const path = require('path')

const DATA = path.resolve(process.env.FC_DATA_DIR || path.resolve(__dirname, '..'))
const CLAIMS = path.join(DATA, 'memory', 'claims')
const args = process.argv.slice(2)
const undo = args.includes('--undo')
const key = String(args.find((a) => !a.startsWith('--')) || '').trim()

if (!key) {
  console.error('用法：node scripts/memory-expire.cjs <记忆 id | 文件名> [--undo]')
  process.exit(2)
}

let files = []
try { files = fs.readdirSync(CLAIMS).filter((n) => n.endsWith('.md')) } catch {
  console.error('读不到 memory/claims：' + CLAIMS)
  process.exit(2)
}
const hit = files.find((n) => n === key || n === key + '.md' || n.includes(key))
if (!hit) {
  console.error('没找到这条记忆：' + key)
  process.exit(1)
}
const p = path.join(CLAIMS, hit)
const text = fs.readFileSync(p, 'utf-8')
if (!text.startsWith('---')) {
  console.error('不是带 frontmatter 的记忆文件：' + hit)
  process.exit(1)
}
const end = text.indexOf('\n---', 3)
if (end < 0) {
  console.error('frontmatter 没闭合：' + hit)
  process.exit(1)
}
const fm = text.slice(3, end).split('\n')
const body = text.slice(end)

const idx = fm.findIndex((l) => /^过期\s*:/.test(l))
if (undo) {
  if (idx < 0) { console.log('本来就没标过期：' + hit); process.exit(0) }
} else if (idx >= 0 && /true|^\d{4}-/.test(String(fm[idx].split(':').slice(1).join(':')).trim())) {
  console.log('已经标过期：' + hit); process.exit(0)
}

const next = fm.filter((l) => !/^过期\s*:/.test(l))
if (!undo) {
  const at = next.findIndex((l) => /^状态\s*:/.test(l))
  next.splice(at >= 0 ? at + 1 : next.length, 0, '过期: true')
}
fs.writeFileSync(p, '---' + next.join('\n') + body, 'utf-8')
console.log((undo ? '已取消过期：' : '已标过期：') + path.relative(DATA, p).replace(/\\/g, '/'))
process.exit(0)
