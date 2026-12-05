/**
 * 日志写入留痕（2026-12-05 · 卡 `日志写入口守不住第四条路…e50f0a18`）
 *
 * 病根：`check-log-write-locked` 只验「工具面有没有写口」。但 agent 拿到文件写权限后
 * `fs.writeFileSync` 直接改 `docs/执行日志/*.md`，根本不经过任何工具 —— 11-23 有 67 份日志
 * 在方寸关着时被同一秒重写，查不到谁干的。
 *
 * 这里做 A 件：**每次产品内写入都先记一行**（写前/写后 SHA256 前 8 位 + mtime + 调用者）。
 * B 件（守卫）在 `scripts/test/check-log-write-audit.cjs`：日志文件的 mtime 必须能在审计里找到，
 * 找不到 = 有写入没留痕。外部脚本绕不过这一层 —— 它不写审计行，mtime 就对不上。
 *
 * 边界：只加审计行，不改日志正文、不改写入口语义。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as crypto from 'node:crypto'
import { getDataDir } from '../data'

export const LOG_AUDIT_FILE = 'logs-write-audit.jsonl'

export function logAuditPath(): string {
  return path.join(getDataDir(), 'task-data', LOG_AUDIT_FILE)
}

function sha8(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8)
}

/**
 * 包一次日志文件写入：写前读哈希 → 执行写入 → 统计 mtime → 追加一行审计。
 * `caller`：`ui` = 主进程界面路径（默认）；测试/外部调用可传别的。
 */
export function withLogAudit<T>(filePath: string, write: () => T, caller = 'ui'): T {
  let before = ''
  try { if (fs.existsSync(filePath)) before = sha8(fs.readFileSync(filePath)) } catch { /* 读不到就留空 */ }
  const r = write()
  try {
    const buf = fs.readFileSync(filePath)
    const st = fs.statSync(filePath)
    const row = {
      at: new Date().toISOString(),
      file: path.basename(filePath),
      before,
      after: sha8(buf),
      bytes: buf.length,
      mtimeMs: st.mtimeMs,
      caller,
    }
    fs.mkdirSync(path.dirname(logAuditPath()), { recursive: true })
    fs.appendFileSync(logAuditPath(), JSON.stringify(row) + '\n', 'utf-8')
  } catch { /* 审计失败不能把写坏掉；守卫会报"没留痕" */ }
  return r
}
