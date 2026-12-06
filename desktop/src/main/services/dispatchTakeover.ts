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
  if (!f) return
  pruned.add(f)
  // 2026-12-06：主进程看门狗那边也要撤销登记 —— 否则它会把"自己清掉"当成"被取走"。
  forgetDispatchedFile(f)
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

// ── 主进程看门狗（2026-12-06 · 真机复测失败后加的）────────────────────────
/**
 * 为什么光有上面那套「上次快照 vs 这次队列」还不够：
 *
 *   2026-12-06 真机：从日志派单 → 切到 DSH 看它开工 → 回方寸，日志还是「待处理」。
 *   查下来两层原因：
 *     ① 当时跑的是 0.9.3，压根没有这段代码（安装版落后，不在本文件职责内）；
 *     ② 就算装了 0.9.7+，观察器也是**渲染层**每 8 秒调 `dispatch:pending` 时才跑 ——
 *        窗口被 DSH 盖住时 Chromium 把 `setInterval` 节流到 ~60 秒一次。
 *        而"派完单切去 DSH 看"恰恰是这条链路最常用的用法，等于每次都要慢一拍。
 *
 * 所以：把「文件没了 → 标进行中」搬到**主进程**（定时器不受窗口可见性节流），
 * 并且**在派单落盘那一刻就登记** `file → logId` —— 不再等某次轮询刚好看见它。
 * 否则插件在两次轮询之间把文件取走，这份单永远不会被观察到（快照里从没出现过它）。
 *
 * 三条边界：
 *   · 登记只认带 logId 的派单（项目页派的单不涉及日志）；
 *   · 被拒收（`rejected/`）与方寸自己 prune 掉的都不算被取走；
 *   · 只标 active 的日志（不做生命周期改写），6 小时还没消失的登记直接丢掉（防泄漏）。
 *
 * 渲染层那条 8 秒轮询保留：它同时负责卡面「排队中」角标，且两边都幂等。
 */

export interface TakeoverWatchDeps {
  /** 队列目录（每次 tick 现取，数据根可切换） */
  dir(): string
  /** 被插件拒收的文件名集合 */
  rejected(): Set<string>
  /** 把这条日志标「进行中」（调用方负责只标 active） */
  markRunning(logId: string): void
}

const watching = new Map<string, { logId: string; at: number }>()
let watchDeps: TakeoverWatchDeps | null = null
let watchTimer: ReturnType<typeof setInterval> | null = null
/** 登记多久还没消失就不再等（队列文件被手工挪走等边缘情况，防内存泄漏） */
const WATCH_MAX_MS = 6 * 60 * 60 * 1000

/** 派单落盘时登记（`contextPack.dispatchMessageToDsh` 唯一调用方） */
export function noteDispatchedFile(file: string, logId?: string): void {
  const f = String(file || '').trim()
  const id = String(logId || '').trim()
  if (!f || !id) return
  watching.set(f, { logId: id, at: Date.now() })
}

/** 方寸自己把这份文件清掉了（prune / 取消）——不再等它"消失" */
export function forgetDispatchedFile(file: string): void {
  const f = String(file || '').trim()
  if (f) watching.delete(f)
}

/** 当前还在等的数量（测试用） */
export function watchedDispatchCount(): number {
  return watching.size
}

/**
 * 查一次：文件没了、不是被拒收 → 调 markRunning。
 * 返回这次标了哪几条（测试直接调；生产由定时器调）。
 * ⚠ 同步、可重入：调用方（定时器）自己包 try。
 */
export function watchTickOnce(now: number = Date.now()): string[] {
  const deps = watchDeps
  if (!deps) return []
  let dir = ''
  try { dir = deps.dir() } catch { return [] }
  let rejected: Set<string> | null = null
  const marked: string[] = []
  for (const [file, st] of watching) {
    if (now - st.at > WATCH_MAX_MS) { watching.delete(file); continue }
    let exists = true
    try { exists = fs.existsSync(path.join(dir, file)) } catch { exists = true } // 读不到别动（宁可晚标，不许错标）
    if (exists) continue
    if (rejected === null) {
      try { rejected = deps.rejected() } catch { rejected = new Set() }
    }
    const isRejected = rejected.has(file) || [...rejected].some((r) => r.endsWith('-' + file))
    watching.delete(file)
    if (isRejected) continue
    try {
      deps.markRunning(st.logId)
      marked.push(st.logId)
    } catch { /* 标不上不阻塞其他单 */ }
  }
  return marked
}

/** 启动看门狗（`ipc.ts` 注册 IPC 时调一次；重复调用 = 换 deps 并重置节拍） */
export function startTakeoverWatch(deps: TakeoverWatchDeps, intervalMs = 1500): void {
  watchDeps = deps
  if (watchTimer) clearInterval(watchTimer)
  const ms = Math.max(50, Math.floor(intervalMs))
  watchTimer = setInterval(() => {
    try { watchTickOnce() } catch { /* 看门狗不许把主进程带崩 */ }
  }, ms)
  // 别让一个看门狗把进程钉住（测试/退出时能干净结束）
  try { (watchTimer as any).unref?.() } catch { /* 老 Node 没有就跳过 */ }
  try { watchTickOnce() } catch { /* noop */ }
}

/** 停掉看门狗（测试 / 退出用） */
export function stopTakeoverWatch(): void {
  if (watchTimer) { clearInterval(watchTimer); watchTimer = null }
  watchDeps = null
}

/** 测试用：状态全清（含正在等的登记） */
export function resetTakeoverWatch(): void {
  stopTakeoverWatch()
  watching.clear()
}

