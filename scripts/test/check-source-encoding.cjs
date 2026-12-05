#!/usr/bin/env node
/**
 * 源码编码闸（2026-12-05 · 暮雨：「同一个坑估计你还要踩 100 次」）
 *
 * 病根：用 PowerShell `Get-Content`/`Set-Content` 改源码时，PS 5.1 会按 ANSI 解码 UTF-8
 * 并在写回时加 BOM —— 中文变乱码、行尾被吞。已经发生三次（App.vue / package.json / lib/index.js）。
 * 人记不住，就让机器在构建前拦住：
 *
 *   ① 源码（ts/tsx/vue/css/md/cjs/py）不许有 **BOM**（.ps1 除外：PowerShell 脚本反而需要）；
 *   ② 不许出现 **U+FFFD / 连续 `锛?` 这类替换符**（乱码的特征）；
 *   ③ 只读，不改文件。
 *
 * 用法：node scripts/test/check-source-encoding.cjs
 * 退出码：0 = 干净；1 = 有坏文件（逐条点名）。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const SCAN = [
  path.join(ROOT, 'desktop', 'src'),
  path.join(ROOT, 'scripts'),
]
const EXT = new Set(['.ts', '.tsx', '.vue', '.css', '.md', '.cjs', '.mjs', '.js', '.py'])
const SKIP_DIR = new Set(['node_modules', 'dist', '.git', '__pycache__'])
/** 显式豁免：逐条写原因（不静默跳过） */
const WHITELIST = new Map([
  ['desktop/src/main/launchpad/executor.ts', '注释里**刻意**展示 GBK 乱码示例（教学用），不是坏文件'],
])

const bad = []
function walk(dir) {
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(p); continue }
    if (!EXT.has(path.extname(e.name).toLowerCase())) continue
    const rel = path.relative(ROOT, p).replace(/\\/g, '/')
    if (rel === 'scripts/test/check-source-encoding.cjs') continue // 自带乱码样例，别自咬
    if (WHITELIST.has(rel)) { console.log('SKIP  ' + rel + ' —— ' + WHITELIST.get(rel)); continue }
    let buf = null
    try { buf = fs.readFileSync(p) } catch { continue }
    if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) bad.push({ rel, why: 'BOM' })
    const text = buf.toString('utf8')
    const fffd = (text.match(/\ufffd/g) || []).length
    if (fffd) bad.push({ rel, why: `U+FFFD ×${fffd}（乱码）` })
    // 典型 GBK→UTF 乱码片段（只在少量出现时才报，避免误伤正常中文）
    const mojibake = (text.match(/锛\?|鈥|鍙|鐨|鏄|銆\?/g) || []).length
    if (mojibake >= 3) bad.push({ rel, why: `疑似 GBK 乱码片段 ×${mojibake}` })
  }
}
for (const d of SCAN) walk(d)

console.log('== 源码编码闸 ==')
if (!bad.length) {
  console.log('OK  没有 BOM / 替换符 / 乱码片段')
  process.exit(0)
}
for (const b of bad) console.log(`FAIL  ${b.rel}  → ${b.why}`)
console.log(`\n共 ${bad.length} 个文件。改法：用编辑工具按原文替换；数据文件不要用 Set-Content 重写。`)
process.exit(1)
