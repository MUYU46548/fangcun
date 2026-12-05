#!/usr/bin/env node
/**
 * 基线 / 产物对照（只读）· 2026-12-05 · 卡 `项目记忆缺的是产物事实…8b256e2d`
 *
 * 由来：司天「今天的图不如前几天」没人能机检。记忆里只有文字，没有"哪一版是好的"。
 *
 * 约定（不改记忆格式，写进 `## 证据` 即可）：
 *   产物: path=<文件路径> sha256=<64 位十六进制> [cmd=<复现命令>]
 * 例：
 *   产物: path=build/baseline/terrain.png sha256=3f2a… cmd=node scripts/render-world.cjs
 *
 * 只读：只算 sha256，不写任何文件。
 * 用法：node scripts/baseline-check.cjs [--project <id>] [--json]
 * 退出码：0 = 全部一致（或没有登记产物）；1 = 有 changed / missing；2 = 读不到。
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const ROOT = path.resolve(__dirname, '..')
const DATA = path.resolve(process.env.FC_DATA_DIR || ROOT)
const CLAIMS = path.join(DATA, 'memory', 'claims')

const args = process.argv.slice(2)
const json = args.includes('--json')
const pi = args.indexOf('--project')
const project = pi >= 0 ? String(args[pi + 1] || '') : ''

function frontmatter(text) {
  const t = String(text || '')
  if (!t.startsWith('---')) return {}
  const end = t.indexOf('\n---', 3)
  if (end < 0) return {}
  const out = {}
  for (const line of t.slice(3, end).split('\n')) {
    const m = /^([^\s:][^:]*):\s*(.*)$/.exec(line)
    if (m) out[m[1].trim()] = m[2].trim()
  }
  return out
}

const PRODUCT_RE = /产物\s*[:：]\s*path=([^\s]+)\s+sha256=([0-9a-fA-F]{64})(?:\s+cmd=(.+))?/g

function sha256(file) {
  try {
    const buf = fs.readFileSync(file)
    return crypto.createHash('sha256').update(buf).digest('hex')
  } catch { return '' }
}

function resolveFile(p) {
  const f = String(p || '').trim()
  if (!f) return ''
  if (/^[A-Za-z]:[\\/]/.test(f)) return f
  return path.join(DATA, f)
}

let files = []
try { files = fs.readdirSync(CLAIMS).filter((n) => n.endsWith('.md')) } catch {
  console.error('FAIL  读不到 memory/claims（数据根：' + DATA + '）')
  process.exit(2)
}

const rows = []
for (const name of files) {
  let text = ''
  try { text = fs.readFileSync(path.join(CLAIMS, name), 'utf-8') } catch { continue }
  const fm = frontmatter(text)
  if (project && String(fm['项目'] || '') !== project) continue
  const body = text.slice(text.indexOf('\n---') + 4)
  for (const m of body.matchAll(PRODUCT_RE)) {
    const file = resolveFile(m[1])
    const want = String(m[2] || '').toLowerCase()
    const got = sha256(file)
    const status = !got ? 'missing' : (got === want ? 'identical' : 'changed')
    rows.push({
      claim: name,
      project: String(fm['项目'] || ''),
      path: m[1],
      expect: want.slice(0, 12),
      actual: got ? got.slice(0, 12) : '',
      cmd: String(m[3] || '').trim(),
      status,
    })
  }
}

if (json) {
  console.log(JSON.stringify({ ok: !rows.some((r) => r.status !== 'identical'), total: rows.length, rows }, null, 2))
} else {
  console.log(`基线对照：${rows.length} 条登记`)
  for (const r of rows) {
    const mark = r.status === 'identical' ? '✓' : (r.status === 'changed' ? '✗ 变了' : '✗ 找不到')
    console.log(`  ${mark} ${r.path}（期望 ${r.expect} / 实际 ${r.actual || '—'}）${r.project ? ' · ' + r.project : ''}${r.cmd ? ' · 复现：' + r.cmd : ''}`)
  }
  if (!rows.length) console.log('  （没有 claim 登记「产物: path=… sha256=…」）')
}

process.exit(rows.some((r) => r.status !== 'identical') ? 1 : 0)
