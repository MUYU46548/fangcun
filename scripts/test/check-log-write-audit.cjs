#!/usr/bin/env node
/**
 * 日志写入留痕守卫（B 件）· 2026-12-05 · 卡 `日志写入口守不住第四条路…e50f0a18`
 *
 * 威胁模型：agent 拿到文件写权限后直接 `fs.writeFileSync` 改 `docs/执行日志/*.md`，
 * 不经过任何工具 —— 工具面守卫看不见。11-23 有 67 份日志在方寸关着时被同一秒重写。
 *
 * 本守卫只认一条：**日志文件的 mtime，必须能在审计（logs-write-audit.jsonl）或基线里找到**。
 *   有写入没留痕 → 红，点名文件。
 *
 * 用法：
 *   node scripts/test/check-log-write-audit.cjs            # 检查
 *   node scripts/test/check-log-write-audit.cjs --baseline # 一次性给存量日志补基线（上线时只跑一次）
 *
 * 退出码：0 = 全部有留痕；1 = 有写入没留痕；2 = 读不到目录。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(process.env.FC_DATA_DIR || path.resolve(__dirname, '..', '..'))
const LOGS = path.join(ROOT, 'docs', '执行日志')
const AUDIT = path.join(ROOT, 'task-data', 'logs-write-audit.jsonl')
const BASELINE = path.join(ROOT, 'task-data', 'logs-write-audit.baseline.json')
const TOLERANCE_MS = 3

const args = process.argv.slice(2)
const writeBaseline = args.includes('--baseline')

if (!fs.existsSync(LOGS)) {
  console.error('读不到日志目录：' + LOGS)
  process.exit(2)
}

let files = []
try {
  files = fs.readdirSync(LOGS).filter((n) => n.endsWith('.md'))
} catch (e) {
  console.error('读不到日志目录：' + LOGS)
  process.exit(2)
}

const audited = new Map()
try {
  for (const line of fs.readFileSync(AUDIT, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const r = JSON.parse(t)
      if (!r || !r.file || !Number.isFinite(Number(r.mtimeMs))) continue
      const list = audited.get(r.file) || []
      list.push(Number(r.mtimeMs))
      audited.set(r.file, list)
    } catch { /* 坏行跳过；坏行会让对应写入被当成"没留痕" */ }
  }
} catch { /* 没有审计文件 = 全是未留痕 */ }

let baseline = {}
try { baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf-8')) || {} } catch { baseline = {} }

const violations = []
const baseAdds = {}
for (const name of files) {
  let st
  try { st = fs.statSync(path.join(LOGS, name)) } catch { continue }
  const mtime = st.mtimeMs
  const hit = (audited.get(name) || []).some((m) => Math.abs(m - mtime) <= TOLERANCE_MS)
  const baseHit = Number.isFinite(Number(baseline[name])) && Math.abs(Number(baseline[name]) - mtime) <= TOLERANCE_MS
  if (hit || baseHit) continue
  if (writeBaseline) { baseAdds[name] = mtime; continue }
  violations.push(name)
}

if (writeBaseline) {
  const next = { ...baseline, ...baseAdds }
  fs.mkdirSync(path.dirname(BASELINE), { recursive: true })
  fs.writeFileSync(BASELINE, JSON.stringify(next, null, 2) + '\n', 'utf-8')
  console.log(`已补基线：${Object.keys(baseAdds).length} 份（基线只对补的那一刻有效；之后任何写入仍要审计行）`)
  process.exit(0)
}

console.log('== 日志写入留痕 ==')
console.log(`日志 ${files.length} 份 · 审计行覆盖 ${audited.size} 份 · 基线 ${Object.keys(baseline).length} 份`)
if (!violations.length) {
  console.log('OK  每一份的 mtime 都能查到审计行或基线')
  process.exit(0)
}
for (const v of violations.slice(0, 20)) console.log('FAIL  ' + v + ' —— 有写入没留痕（mtime 不在审计/基线里）')
if (violations.length > 20) console.log(`… 还有 ${violations.length - 20} 份`)
console.log(`\n共 ${violations.length} 份未留痕。若是产品写入，说明 withLogAudit 没接上；若是外部脚本，说明有人绕过了工具面。`)
process.exit(1)
