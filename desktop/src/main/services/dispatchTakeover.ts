/**
 * 派单被取走之后，把对应日志标「进行中」（2026-12-05 · 卡 `派单反馈两处收口…9193a800`）
 *
 * 由来：暮雨「本会话启动后日志没有自动变进行中」。
 *
 * 12-03 定的规则是对的：**没人取就不许标**（`shared/dispatchDelivery#shouldMarkLogRunning`）。
 * 但那条规则只在**派单那一刻**判一次：DSH 没开 → 排队 → 用户之后打开 DSH → 插件取走建会话。
 * 这中间没有任何一处回头把日志从「待处理」改成「进行中」，于是会话明明在跑，日志还躺着。
 *
 * 状态源用 `dispatchPending.ts` 已经写下的契约：**文件没了 = 被取走**（消费方取走即删）。
 * 这里只做一件事：对比上一次快照，找出"这次消失、带 logId、且不是被拒收"的日志 id。
 *
 * 三条边界：
 *   · **首次调用只建快照、不标记** —— 启动前就被取走的单不能当成"刚刚开工"；
 *   · `rejected/` 里同名的文件 = 被拒收（插件把坏单移走），**不算被取走**；
 *   · 没有 logId 的旧派单不猜（不知道是哪条日志）。
 *
 * ⚠ 已知边界：方寸关着时被取走 → 观察不到。这一版不解决（要解决得让插件落 ack，跨仓）。
 */

import fs from 'node:fs'
import path from 'node:path'

export interface PendingRow {
  file: string
  logId: string
}

/**
 * 被拒收的文件名集合（读 `rejected/` 子目录）。
 *
 * ⚠ 插件把被拒的单**改名**成 `<时间戳>-<原名>` 再移走（`dsh-fangcun/lib/index.js` 的 reject），
 * 所以两种名字都要收：原样名 + 去掉时间戳前缀后的原名。漏一种就会把"被拒收"误判成"被取走"。
 * 目录不存在 = 没有拒收记录，返回空集（常态，不是错误）。
 */
export function rejectedNames(dir: string): Set<string> {
  const out = new Set<string>()
  try {
    for (const n of fs.readdirSync(path.join(dir, 'rejected'))) {
      out.add(n)
      const m = /^\d+-(.+)$/.exec(n)
      if (m) out.add(m[1])
    }
  } catch { /* 没有 rejected/ = 没有拒收过 */ }
  return out
}

/**
 * 纯函数：这次消失的、带 logId 的、且没进 rejected/ 的派单 → 要标「进行中」的日志 id。
 * 同一日志出现多条（重复派单）只返回一次，避免重复写盘。
 */
export function consumedLogIds(
  prev: Map<string, string>,
  curr: PendingRow[],
  rejected: Set<string> = new Set(),
): string[] {
  const now = new Set(curr.map((x) => String(x.file)))
  // 被拒收的名字可能是 `<时间戳>-<原名>`（插件这么改名）。调用方若传的是原始目录名，
  // 这里也认一次 —— 只认原名会把"被拒收"误判成"被取走"，那就会把日志错标成进行中。
  const isRejected = (file: string): boolean => {
    if (rejected.has(file)) return true
    for (const r of rejected) if (r.endsWith('-' + file)) return true
    return false
  }
  const out: string[] = []
  for (const [file, logId] of prev) {
    if (now.has(file)) continue
    if (!logId) continue
    if (isRejected(file)) continue
    if (!out.includes(logId)) out.push(logId)
  }
  return out
}

/** 观察器状态：上一次看到的队列快照（`null` = 还没建过） */
let last: Map<string, string> | null = null

/**
 * 方寸自己清掉的旧派单（同项目再派一次时 `pruneStaleDispatches` 会删旧文件）。
 * 这些消失**不是被取走** —— 不记下来就会把日志错标成「进行中」
 * （正好是 12-03 那条"没人取不许标"要防的事）。
 */
const pruned = new Set<string>()

/** 派单侧删掉旧队列文件时登记一次（`contextPack.pruneStaleDispatches` 调用） */
export function notePrunedDispatch(file: string): void {
  const f = String(file || '').trim()
  if (f) pruned.add(f)
}

/**
 * 观察一次队列，返回本次"确认被取走"的日志 id。
 * 第一次调用只建快照并返回空数组（见文件头边界①）。
 */
export function observePendingTakeover(curr: PendingRow[], rejected: Set<string> = new Set()): string[] {
  const next = new Map(curr.map((x) => [String(x.file), String(x.logId || '')]))
  if (last === null) {
    last = next
    pruned.clear()
    return []
  }
  // 方寸自己清掉的旧文件：从快照里摘掉再对比，别当成"被取走"。
  for (const f of pruned) last.delete(f)
  pruned.clear()
  const taken = consumedLogIds(last, curr, rejected)
  last = next
  return taken
}

/** 测试 / 重载用：清掉观察器状态（生产路径没有调用方） */
export function resetTakeoverState(): void {
  last = null
  pruned.clear()
}
