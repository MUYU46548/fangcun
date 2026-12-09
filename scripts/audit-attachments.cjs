#!/usr/bin/env node
/**
 * 日志附件只读审计（2026-12-09）
 *
 * 只做一件事：扫盘上的附件文件，跟活跃日志 frontmatter 的 attachments 清单对账，
 * 把「没有任何活跃日志引用」的附件（孤儿）列出来，并判定归属。
 *
 * 只读：不删、不移动、不改写任何文件。处置是人的决定，脚本只负责让它浮上来。
 *
 * 归属三档：
 *   - 已删除日志：附件目录的 logId 能在 .trash/ 里找到（删日志时附件目录留在原地）
 *   - 活跃日志清单外：目录 logId 属于活跃日志，但该文件没进 frontmatter 清单
 *   - 归属不明：以上都不是 —— 判据要求必须为 0
 *
 * 用法：
 *   node scripts/audit-attachments.cjs           # 人读清单
 *   node scripts/audit-attachments.cjs --json    # 机读
 *   node scripts/audit-attachments.cjs --check   # 归属不明 > 0 时非零退出（给守卫用）
 */
'use strict'
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const LOGDIR = path.join(ROOT, 'docs', '执行日志')
const ATTDIR = path.join(LOGDIR, '_attachments')
const TRASHDIR = path.join(LOGDIR, '.trash')

function listMd(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f => f.endsWith('.md')).map(f => path.join(dir, f))
}

/**
 * 取 frontmatter 的顶格字段所在行。
 *
 * 不能用「下一个 ---」当边界：`_content: |-` 块的正文里常有 Markdown 分隔线 `---`，
 * 会被误判成 frontmatter 结束，漏读后面的 attachments 字段（实测漏了 14 份日志）。
 * 这里改为全文找顶格 `key:`，且必须出现在第一个正文标题 `# ` 之前。
 */
function headerLines(file) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
  const title = lines.findIndex(l => /^#\s/.test(l))
  return title === -1 ? lines : lines.slice(0, title)
}

function norm(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

function parseAttachments(fmLines) {
  const out = []
  const line = fmLines.find(l => l.indexOf('attachments:') === 0)
  if (!line) return out
  const inline = line.replace(/^attachments:\s*/, '').trim()
  const re = /'([^']+)'|"([^"]+)"|([^\s,[\]]+)/g
  let m
  while ((m = re.exec(inline))) {
    const p = (m[1] || m[2] || m[3] || '').trim()
    if (p && p !== '[]') out.push(norm(p))
  }
  return out
}

function logId(file, fmLines) {
  const line = fmLines.find(l => l.indexOf('id:') === 0)
  if (line) return line.replace(/^id:\s*/, '').trim().replace(/^['"]|['"]$/g, '')
  return path.basename(file, '.md')
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) walk(full, out)
    else out.push(norm(path.relative(ROOT, full)))
  }
}

// 活跃日志的引用集合与 id 集合
const activeRefs = new Set()
const activeIds = new Set()
for (const f of listMd(LOGDIR)) {
  const fm = headerLines(f)
  activeIds.add(logId(f, fm))
  for (const a of parseAttachments(fm)) activeRefs.add(a)
}

// 已删除日志的 id 集合（只看 .trash 顶层，与日志删除流程一致）
const trashedIds = new Set()
for (const f of listMd(TRASHDIR)) trashedIds.add(logId(f, headerLines(f)))

// 盘上全部附件
const disk = []
if (fs.existsSync(ATTDIR)) walk(ATTDIR, disk)

// 对账
const orphans = []
for (const p of disk) {
  if (activeRefs.has(p)) continue
  const parts = p.split('/')
  const i = parts.indexOf('_attachments')
  const owner = i >= 0 && parts[i + 1] && parts[i + 1] !== '' ? parts[i + 1] : null
  let bucket
  if (owner && trashedIds.has(owner)) bucket = '已删除日志'
  else if (owner && activeIds.has(owner)) bucket = '活跃日志清单外'
  else bucket = '归属不明'
  orphans.push({ path: p, bytes: fs.statSync(path.join(ROOT, p)).size, owner, bucket })
}

const bytes = orphans.reduce((s, o) => s + o.bytes, 0)
const unknown = orphans.filter(o => o.bucket === '归属不明')
const byBucket = {}
for (const o of orphans) byBucket[o.bucket] = (byBucket[o.bucket] || 0) + 1

const report = {
  disk: disk.length,
  referenced: activeRefs.size,
  orphanCount: orphans.length,
  orphanBytes: bytes,
  byBucket,
  unknownCount: unknown.length,
  orphans
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`盘上附件 ${report.disk} · 活跃日志引用 ${report.referenced} · 无引用 ${report.orphanCount} 个 / ${(bytes / 1048576).toFixed(1)} MB`)
  for (const [k, v] of Object.entries(byBucket)) console.log(`  ${k}: ${v}`)
  if (unknown.length) {
    console.log('归属不明（需人工核）：')
    for (const o of unknown) console.log(`  ${o.path}`)
  } else {
    console.log('归属不明: 0')
  }
}

if (process.argv.includes('--check') && unknown.length) process.exit(1)
