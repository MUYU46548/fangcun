/**
 * Fangcun Desktop — 通知检测器
 *
 * 主进程轻量定时扫描（默认 60s），把这几类事件写入通知中心：
 *   todo-due（待办到期）/ task-deadline（任务截止）/ **task-review（待验收等你拍板）**
 *   / parse-error（解析失败）/ backup-failed（由 scheduler 事件写入，不在此扫描）
 *   / blocker-broken（阻塞链断裂）
 *
 * ⚠ 2026-11-05 删掉两条（暮雨：“没用的东西会冒出来”“我什么都做不了”）：
 *   · `task-timeout`：只看「派活 → 现在」，与文件有没有被回写无关 —— 与 task-stalled 各报一条，
 *     且 agent 一直在干也照报；
 *   · `task-stalled`：判据没错，但它把“干完了没关单 / 在忙别的 / 真没人做”三种原因
 *     压成一句“没人接手”，而三种情况下用户要做的事完全不同 —— 方寸也没有观测外部 agent 的能力。
 *     已挪进**整理体检**（services/cleanup.ts: pickStalled），你主动点开才看。
 * 留下的每一条都必须能回答“用户下一步能做什么”。
 *
 * **扫描范围是用户拍板的定稿，不自作主张加新类型**（2026-10-01 原话：
 * “先不急着改，先明确需求再改，我觉得按你这样改只会增加一堆噪音，很吵”）。
 * 新增的 blocker-broken / task-review 一律 `osNotify:false` —— 形态是
 * “角标红点 + 面板集中看”，不弹系统通知。
 *
 * 到点只弹一次：去重键含事件指纹（due 值），改期后是新事件。
 * 事件消失时自动消解对应未读通知（resolveNotifications）。
 */
import { BrowserWindow, Notification as OsNotification } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import * as appLog from './appLog'
import * as todos from './todos'
import * as notifications from './notifications'
import * as data from '../data'
import * as tasks from '../data/tasks'
// 问卷待答（2026-11-11）：卷是 agent 那边落盘的，用户不会自己知道
import * as questionnaires from '../data/questionnaires'
// 2026-11-28：「待答」的判定只有一份 —— 与问卷弹窗、顶栏角标共用 `shared/deckGroups`。
// 这里原来也自己写了一遍四个条件；哪天有人改口径漏一处，界面与通知就会各说各话。
import { isPendingDeck } from '../../shared/deckGroups'
// 计划草案（0.7.0 规划根基）：草案落盘后没人知道 = 决策链卡在“没人看见”
import * as planDrafts from '../data/planDrafts'
// 决策待审批（2026-12-09 · 卡 bc08cefc：用户「决策待批……永远不会通知我去看」）——
// 此前只有顶栏角标，通知中心一条都没有；窗口缩在托盘时角标等于不存在。
import * as decisionsStore from '../data/decisions'
// 结构地图「最后核实」日期（只读日期，不做 git 比对 —— 见 scanStructMap 的注释）
import * as policyStore from './policies'
// 日志保留期（只读：已完成 + retain_until 已过 → 提醒去点「清理超期」）
import * as logs from './logs'
// 技能副本漂移（与设置页同一个函数 `checkSkillsStatus`，不另写一套 md5 比对）
import * as skillInstaller from './skillInstaller'
import { detectAgentTargets } from './agents'
// 记忆待审批（2026-11-25）：通知必须由**主进程**发，不能再靠渲染层 10s 轮询 ——
// 窗口缩到托盘/后台时 Chromium 会把定时器节流到分钟级，用户看到的就是"很久才弹"。
import * as memoryService from './memory'
// 记忆缺口推送（2026-12-14 · 记忆三刀 C）：复核超期 / 项目记忆页缺页或过期，按项目推给用户。
// 只取“当前缺口”；推送在本文件（通知只许 notifier 发 —— `check-notify-types.cjs` 钉着）。
import { collectMemoryGaps } from './memoryGaps'
import { getPref } from './prefs'
// 本地/远程版本比大小（2026-12-06）：通知中心里的更新提醒是持久化的，装上新版后
// 旧那条不会自己消失，必须在推送与开机两处按版本号清掉。
import { isNewerVersion } from '../../shared/updateBoot'

let timer: NodeJS.Timeout | null = null
/** 记忆待审批专用快轮询（2026-11-25）。不复用 60s 主扫描：用户等的是"一分钟内"以内。 */
let memoryTimer: NodeJS.Timeout | null = null
/**
 * 记忆缺口（复核超期 / 项目记忆页三态）低频扫描（2026-12-14 · 记忆三刀 C）。
 *
 * 为什么单独一档 1 小时：这两类缺口不是分钟级变化，而 `scanEntries()` 要逐个读
 * `memory/` 下的文件；挂进 60s 主扫描等于每小时白读 60 遍。
 * 同一缺口由 `memoryGaps.syncMemoryGapNotifications()` 的指纹去重，只弹一次。
 */
let memoryGapTimer: NodeJS.Timeout | null = null
export const MEMORY_GAP_SCAN_MS = 60 * 60 * 1000
let running = false
let lastScanAt: string | null = null
/** 测试注入：跳过系统通知 */
let suppressOsNotify = false
/** 当前那条记忆待审批的系统通知句柄 —— 批准完要能主动关掉，不能只靠用户点掉 */
let memoryOsNotification: OsNotification | null = null
/** 当前那条决策待审批的系统通知句柄（同上；2026-12-09） */
let decisionOsNotification: OsNotification | null = null

/** 解析 due/deadline：兼容 MM-DD / YYYY-MM-DD / ISO；无效返回 null */
export function parseDueValue(v: unknown): Date | null {
  if (!v) return null
  const s = String(v).trim()
  let d: Date
  if (/^\d{1,2}-\d{1,2}$/.test(s)) {
    const now = new Date()
    d = new Date(now.getFullYear(), Number(s.split('-')[0]) - 1, Number(s.split('-')[1]))
    // MM-DD 无年份：若已过去超过 180 天，视为明年（跨年容错）
    if (d.getTime() < now.getTime() - 180 * 86400000) d.setFullYear(d.getFullYear() + 1)
  } else {
    d = new Date(s)
  }
  return isNaN(d.getTime()) ? null : d
}

/**
 * 2026-10-29（暮雨第 8 条“全部修完直到稳定”+ dsh-notify-tray 借鉴 #1“免打扰”）：
 * **窗口正看着方寸时不该弹系统通知** —— 面板里已经有红点，再弹一个系统气泡只是打断。
 * 判定来源可注入（`_setFocusProbe`），因为 e2e 里没有真 BrowserWindow。
 */
let focusProbe: (() => boolean) | null = null
export function _setFocusProbe(fn: (() => boolean) | null): void { focusProbe = fn }

function windowFocused(): boolean {
  if (focusProbe) { try { return !!focusProbe() } catch { return false } }
  try { return BrowserWindow.getAllWindows().some(w => !w.isDestroyed() && w.isFocused()) } catch { return false }
}

function osNotify(title: string, body: string, onClick?: () => void): void {
  if (suppressOsNotify) return
  if (windowFocused()) return   // 正看着方寸：留红点，不打断
  try {
    if (OsNotification.isSupported()) {
      const n = new OsNotification({ title, body })
      if (onClick) n.on('click', onClick)
      n.show()
    }
  } catch { /* 通知失败不影响主流程 */ }
}

/**
 * 点系统通知 → **回到具体对象**（借鉴 #2）。
 * 光把窗口拉到前台不够：通知说的是“任务逾期：X”，用户点了却只看到一屏卡片，
 * 还得自己找。这里把 type+sourceId 交给渲染层，由它切视图并打开那张卡/那条日志。
 */
export function focusSource(type: string, sourceId?: string): void {
  try {
    const win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed())
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    win.webContents.send('notify:focus', { type, sourceId: sourceId || '' })
  } catch (e: any) {
    appLog.warn('notifier', '聚焦通知来源失败：' + (e?.message || e))
  }
}

/** 测试用：直接调点击路径（真机上由系统通知的 click 事件触发） */
export const _focusForTest = focusSource

function push(input: notifications.PushInput): boolean {
  const r = notifications.pushNotification(input)
  if (r.created && input.osNotify !== false) {
    // 点通知 → 回到具体对象（任务卡 / 日志 / 待办）。没有 sourceId 的通知（如备份失败）只聚焦窗口。
    osNotify('方寸 · ' + input.title, input.body ?? '', () => focusSource(input.type, input.sourceId))
  }
  return r.created
}

/** 任务所属项目（`project` 可能是数组/单值）；没有就空串，按项目订阅时视为“全局” */
function projectOfTask(t: any): string {
  const p = t?.fm?.project ?? t?.project
  return (Array.isArray(p) ? String(p[0] || '') : String(p || '')).trim()
}

/**
 * 更新包下载完成 → 必须“看得见”（012，2026-09-25）。
 *
 * 为什么必须在主进程弹：方寸关窗只是**缩进托盘**，窗口不可见时渲染层的设置页文案、
 * toast 全都看不到。只改渲染层状态 = 用户永远不知道新版本已经下好了（原 bug 就是这样）。
 */
/**
 * 有新记忆待审批 → 进通知中心 + （窗口不在前台时）弹系统通知（2026-11-20）。
 *
 * 去重 key = 最新那条待审批文件的路径：同一批不重复弹；新的一条来了才再通知。
 * 点通知 → `notify:focus` type=memory-pending，渲染层切到记忆页并筛「待审批」。
 *
 * 2026-11-25 修「滞后 + 要手动点掉」：
 *  ① 通知改由主进程 5s 快轮询（`startScanner` 里的 memoryTimer），不再依赖渲染层 10s 轮询 ——
 *     窗口缩到托盘后 Chromium 会把渲染层定时器节流，用户看到的就是"很久才弹"；
 *  ② 批准完 pending 归零时**自动消解**通知中心那条，并 `close()` 掉系统通知，不用手动点。
 */
export function notifyMemoryPending(count: number, latestClaim: string, latestFile: string): boolean {
  if (!memoryNotifyEnabled()) {
    // 用户把「待审批提醒」关了：已有通知也不该继续挂着
    resolveMemoryPendingNotifications()
    return false
  }
  if (!Number.isFinite(Number(count)) || Number(count) <= 0) {
    resolveMemoryPendingNotifications()
    return false
  }
  const created = push({
    type: 'memory-pending',
    level: 'warning',
    title: `有 ${Number(count)} 条记忆待审批`,
    body: latestClaim ? `最新：${latestClaim}` : '打开记忆页处理',
    sourceId: 'memory',
    key: String(latestFile || `count-${Number(count)}`),
    // OS 气泡自己管：`push` 里的 osNotify 拿不到句柄，就没法在批准后主动关掉
    osNotify: false,
  })
  if (created) {
    showMemoryOsNotification(
      `方寸 · 有 ${Number(count)} 条记忆待审批`,
      latestClaim ? `最新：${latestClaim}` : '打开记忆页处理',
    )
  }
  return created
}

/** 设置页「待审批提醒」开关；读不到 prefs（纯 Node 测试/无 electron）时按开处理 */
function memoryNotifyEnabled(): boolean {
  try { return getPref('memoryNotify') !== false } catch { return true }
}

/** 弹记忆待审批的系统通知，并留句柄；旧的一条先关掉（同一时间只留一条） */
function showMemoryOsNotification(title: string, body: string): void {
  closeMemoryOsNotification()
  if (suppressOsNotify || windowFocused()) return
  try {
    if (!OsNotification.isSupported()) return
    const n = new OsNotification({ title, body })
    n.on('click', () => focusSource('memory-pending', 'memory'))
    n.show()
    memoryOsNotification = n
  } catch { /* 通知失败不影响主流程 */ }
}

function closeMemoryOsNotification(): void {
  try { memoryOsNotification?.close() } catch { /* 已经关掉/平台不支持 */ }
  memoryOsNotification = null
}

/** 消解记忆待审批通知：通知中心删条目 + 关系统气泡（用户不用手动点） */
export function resolveMemoryPendingNotifications(): number {
  closeMemoryOsNotification()
  try { return notifications.resolveNotifications('memory-pending') } catch { return 0 }
}

/**
 * 按**当前真实 pending 数**同步通知：有 → 推（同 key 幂等）；没有/关提醒 → 消解。
 * 主进程 5s 快轮询、MCP 写入后、界面审批后都走这一个入口，避免三处各算一套。
 */
export function syncMemoryPendingNotifications(): { created: boolean; resolved: number; count: number } {
  let ov: any = null
  try {
    ov = memoryService.memoryOverview()
  } catch (e: any) {
    // 读不到记忆库 ≠ 没有待审批：不推也不消解，留待下一拍（不制造假通知）
    appLog.warn('notifier', '记忆待审批扫描失败：' + (e?.message || e))
    return { created: false, resolved: 0, count: 0 }
  }
  const count = Number(ov?.pending) || 0
  if (count <= 0 || !memoryNotifyEnabled()) {
    return { created: false, resolved: resolveMemoryPendingNotifications(), count }
  }
  const latest = ov?.pendingLatest || null
  const created = notifyMemoryPending(count, latest?.claim || '', latest?.file || '')
  return { created, resolved: 0, count }
}

/* ─────── 决策待审批（2026-12-09 · 卡《决策待批永不通知…bc08cefc》）───────────
 * 用户 2026-12-02 原话：「决策待批实际上有三条，而且永远不会通知我去看……」
 * 那时只有顶栏页签角标（`App.vue#refreshDecPending`），**通知中心一条都没有**：
 * 窗口缩进托盘、或人在别的页签时，角标等于不存在，"攒着没人管"仍然成立。
 *
 * 与记忆待审批同一套口径（不另发明一套）：
 *   有 → 推一条（同 key 幂等，新的一条来了才再弹）；归零 / 用户关掉提醒 → **自动消解**；
 *   点了 → 回到决策页的「待审批」那一列。
 */

function decisionNotifyEnabled(): boolean {
  try { return getPref('decisionNotify') !== false } catch { return true }
}

/** 读待审批决策；**读不到返回 null**（≠ 没有待审批：不能因此把通知消解掉） */
function pendingDecisions(): any[] | null {
  try {
    const all = decisionsStore.loadDecisions() as any[]
    return all.filter((d) => String(d?.状态 ?? d?.status ?? '') === '待审批')
  } catch (e: any) {
    appLog.warn('notifier', '决策待审批扫描失败：' + (e?.message || e))
    return null
  }
}

export function notifyDecisionPending(count: number, latestContent: string, latestId: string, project = ''): boolean {
  if (!decisionNotifyEnabled()) {
    resolveDecisionPendingNotifications()
    return false
  }
  if (!Number.isFinite(Number(count)) || Number(count) <= 0) {
    resolveDecisionPendingNotifications()
    return false
  }
  const created = push({
    type: 'decision-pending',
    level: 'warning',
    title: `有 ${Number(count)} 条决策待审批`,
    body: latestContent ? `最新：${latestContent}` : '打开决策页「待审批」那一列处理',
    sourceId: latestId || 'decision',
    key: String(latestId || `count-${Number(count)}`),
    project: project || undefined,
    // OS 气泡自己管：`push` 里的 osNotify 拿不到句柄，就没法在批准后主动关掉
    osNotify: false,
  })
  if (created) {
    showDecisionOsNotification(
      `方寸 · 有 ${Number(count)} 条决策待审批`,
      latestContent ? `最新：${latestContent}` : '打开决策页处理',
    )
  }
  return created
}

/** 弹决策待审批的系统通知，并留句柄；旧的一条先关掉（同一时间只留一条） */
function showDecisionOsNotification(title: string, body: string): void {
  closeDecisionOsNotification()
  if (suppressOsNotify || windowFocused()) return
  try {
    if (!OsNotification.isSupported()) return
    const n = new OsNotification({ title, body })
    n.on('click', () => focusSource('decision-pending', 'decision'))
    n.show()
    decisionOsNotification = n
  } catch { /* 通知失败不影响主流程 */ }
}

function closeDecisionOsNotification(): void {
  try { decisionOsNotification?.close() } catch { /* 已经关掉/平台不支持 */ }
  decisionOsNotification = null
}

/** 消解决策待审批通知：通知中心删条目 + 关系统气泡（用户不用手动点） */
export function resolveDecisionPendingNotifications(): number {
  closeDecisionOsNotification()
  try { return notifications.resolveNotifications('decision-pending') } catch { return 0 }
}

/**
 * 按**当前真实待审批数**同步：有 → 推（同 key 幂等）；没有 / 关提醒 → 消解。
 * 主扫描、MCP 写入后、界面审批后、设置开关切换后都走这一个入口。
 */
export function syncDecisionPendingNotifications(): { created: boolean; resolved: number; count: number } {
  const list = pendingDecisions()
  // 读不到 ≠ 没有：不推也不消解，留待下一拍（不制造假通知、也不误清）
  if (list === null) return { created: false, resolved: 0, count: 0 }
  const count = list.length
  if (count <= 0 || !decisionNotifyEnabled()) {
    return { created: false, resolved: resolveDecisionPendingNotifications(), count }
  }
  // 最新一条 = 文件里最后追加的那条（与 `loadDecisions` 的顺序一致）
  const latest = list[list.length - 1]
  const created = notifyDecisionPending(
    count,
    String(latest?.内容 || '').replace(/\s+/g, ' ').slice(0, 60),
    String(latest?.id || ''),
    String(latest?.项目 || ''),
  )
  return { created, resolved: 0, count }
}

export function notifyUpdateReady(version: string): boolean {
  // 已经“下载完成”说明“发现新版本”那条过时了，先消解，避免同一个版本两条挂着。
  try { notifications.resolveNotifications('update-available') } catch { /* ignore */ }
  return push({
    type: 'update-downloaded',
    level: 'info',
    title: `新版本 ${version} 已下载完成`,
    body: '点“立即重启安装”升级；也可稍后在 设置 → 关于 里安装',
    sourceId: version,
    key: 'update-downloaded:' + version,
  })
}

/**
 * 发现新版本（2026-11-21 暮雨：检查更新检测到新版本时是否会主动通知）。
 *
 * 此前只在窗口开着时给一条 toast；窗口缩在托盘/用户没看设置页就等于没提示。
 * 这里进通知中心（带未读角标），并在系统托盘层弹一条系统通知 —— 与“下载完成”同一条口径。
 *
 * 2026-12-06 加版本闸（暮雨：“我的方寸版本比远程更新……通知却叫我去更新一个更旧的过时版本”）：
 * 传了当前版本时，**只有严格比本地新**才提示；否则一条都不落。
 */
export function notifyUpdateAvailable(version: string, currentVersion?: string): boolean {
  if (currentVersion && !isNewerVersion(version, currentVersion)) return false
  return push({
    type: 'update-available',
    level: 'info',
    title: `发现新版本 ${version}`,
    body: '到 设置 → 通用 → 版本与更新 点“下载”；不装也不影响当前使用',
    sourceId: version,
    key: 'update-available:' + version,
  })
}

/**
 * 清掉“比当前版本旧（或同版本）”的更新提醒（2026-12-06）。
 *
 * 现场：用户本地 0.9.10、GitHub 最新 0.9.7，通知中心却挂着“发现新版本 0.9.7”。
 * 根因不是版本比较写反，而是**旧提醒持久化**：09:22 本地还是 0.9.6 时那条是真提醒，
 * 13:09 装上 0.9.10 后它不会自己消失。只在“再推一条新通知”时清理不够 ——
 * 远程更旧时永远不会再推，僵尸就永远挂着。所以开机与“已是最新版本”两处都要清。
 *
 * @param currentVersion 当前 app 版本（app.getVersion()）
 * @returns 清掉的条数
 */
export function reconcileStaleUpdateNotifications(currentVersion: string): number {
  const current = String(currentVersion ?? '').trim()
  if (!current) return 0
  let removed = 0
  for (const n of notifications.listNotifications()) {
    if (n.type !== 'update-available' && n.type !== 'update-downloaded') continue
    const v = String(n.sourceId ?? '').trim()
    if (!v) continue
    // 只清“不比我新”的；比本地新的（例如远程又发了 0.9.11）留着，那是真提醒。
    if (isNewerVersion(v, current)) continue
    removed += notifications.resolveNotifications(n.type, n.sourceId)
  }
  return removed
}

/**
 * 待办的“到点”时间 = 到期日 + 可选到期时间（2026-11-03 修）。
 *
 * 真 bug：`due=2026-11-03` + `dueTime=20:52` 的待办，在 17:55 就弹“待办到期”。
 * 因为旧代码只 `parseDueValue(t.due)`，把“到期日”当成当天 00:00 —— **时间字段被完全忽略**。
 * 现在：有 dueTime 就拼到那一分钟；没有就保持老行为（当天 00:00，即“今天到期”的提醒）。
 *
 * 为什么要复用 `parseDueValue` 而不是 `shared/time.parseDueAt`：后者对 `MM-DD` 没有
 * “已过去 180 天视为明年”的跨年容错，换掉会改变存量数据的语义。这里只补时间，不动日期解析。
 */
export function dueAtOf(due: unknown, dueTime?: unknown): number {
  const s0 = String(due ?? '').trim()
  let base: Date | null
  // ⚠ `new Date('2026-11-03')` 按 **UTC** 解析 —— 在非东八区会把“当天 20:52”拼到前一天。
  //   纯日期一律按**本地**构造（与待办“到期日”的语义一致）。
  const ymd = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s0)
  if (ymd) base = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
  else base = parseDueValue(due)
  if (!base) return NaN
  const s = String(dueTime ?? '').trim().replace(/：/g, ':')
  const m = s.match(/^(\d{1,2}):(\d{1,2})(?::\d{1,2})?$/)
  if (!m) return base.getTime()
  const hh = Number(m[1]); const mm = Number(m[2])
  if (hh > 23 || mm > 59) return base.getTime()
  const at = new Date(base)
  at.setHours(hh, mm, 0, 0)
  return at.getTime()
}

/** 一次完整扫描。exported 供测试与手动触发。 */
export function scanOnce(now = new Date()): { scanned: boolean; newNotifications: number; resolved: number } {
  let created = 0
  let resolved = 0

  // ── 1. 待办到期（到点弹一次；完成/删除后自动消解） ──
  const todoList = todos.listTodos()
  const dueTodoIds = new Set<string>()
  for (const t of todoList) {
    if (t.done) continue
    // ⚠ 必须带 dueTime：只看到期日会把“今晚 20:52”的待办在凌晨/白天就报成到期（2026-11-03 修）
    const dueAt = dueAtOf(t.due, t.dueTime)
    if (Number.isFinite(dueAt) && dueAt <= now.getTime()) {
      dueTodoIds.add(t.id)
      if (push({
        type: 'todo-due', level: 'warning',
        title: `待办到期：${t.title}`,
        body: `优先级 ${t.priority}${t.due ? ` · 到期 ${String(t.due)}${t.dueTime ? ' ' + String(t.dueTime) : ''}` : ''}`,
        sourceId: t.id,
        // 指纹含时间：改期/改时间 = 新事件；没时间时保持老键（不制造一次性重复弹窗）
        key: `${String(t.due ?? '')}${t.dueTime ? ' ' + String(t.dueTime) : ''}`,
        project: String((t as any).project || ''),
      })) created++
    }
  }
  // 已完成或已删除的到期待办 → 消解
  for (const n of notifications.listNotifications()) {
    if (n.type === 'todo-due' && !dueTodoIds.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('todo-due', n.sourceId)
    }
  }

  // ── 2. 任务截止（deadline 已过且未到终态） ──
  const activeTasks = data.loadTasks('active')
  const overdueIds = new Set<string>()
  for (const t of activeTasks) {
    if (t.fm.status === '完成' || t.fm.status === '驳回') continue
    const dl = parseDueValue(t.fm.deadline)
    if (dl && dl.getTime() < now.getTime()) {
      overdueIds.add(t.id)
      if (push({
        type: 'task-deadline', level: 'warning',
        title: `任务逾期：${t.fm.title ?? t.id}`,
        body: `截止 ${String(t.fm.deadline ?? '')}，当前状态 ${t.fm.status ?? '未知'}`,
        sourceId: t.id, key: String(t.fm.deadline ?? ''),
        project: projectOfTask(t),
      })) created++
    }
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'task-deadline' && !overdueIds.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('task-deadline', n.sourceId)
    }
  }

  // ── 3. 待验收等你拍板（2026-11-05 暮雨：“有用的东西不提醒，没用的东西会冒出来”）──
  // 这是全站**唯一**既有动作又有时间性的通知：agent 交了活，你不点头整条链就停在那儿
  // （不归档、不 reject、下一格也推不动）。此前它一条通知都没有 —— 而“任务没动静”那种
  // 用户什么也做不了的提醒反倒有两份。
  // 与其它新增类型同规矩：`osNotify:false`，只进面板；点击直达那张卡（sourceId = 任务 id）。
  const reviewIds = new Set<string>()
  for (const t of activeTasks) {
    if (t.fm.status !== '待验收') continue
    reviewIds.add(t.id)
    if (push({
      type: 'task-review', level: 'warning', osNotify: false,
      title: `等你拍板：${t.fm.title ?? t.id}`,
      body: `状态“待验收” —— 觉得行就点“通过”（归档），不行就打回重做；不点它就一直停在这儿`,
      sourceId: t.id,
      key: 'review',
      project: projectOfTask(t),
    })) created++
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'task-review' && !reviewIds.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('task-review', n.sourceId)
    }
  }

  // ── 3b. 旧“任务超时未回写”清场（2026-11-05 删）──────────────────────
  // 它和 task-stalled（现也已停用）是同一件事的两种算法，而且更差：
  //   · 只看「派活时间 → 现在」，**完全不管文件有没有被回写** —— agent 一直在干也照报（误报）；
  //   · 于是同一张卡会同时出现“超时未回写”+“任务没动静”两条，点开是同一张卡。
  // 保留判据更准的那条（stalled 看的是"文件真没动"）。这里把历史残留一次性消解掉，
  // 否则面板里会永远挂着再也不会被刷新的旧条目（“僵尸通知”比不提醒更糟）。
  resolved += notifications.resolveNotifications('task-timeout')

  // ── 4. 解析失败（持续可见，事件存在即保持未读） ──
  const perrs = data.getParseErrors()
  const errPaths = new Set(perrs)
  for (const p of perrs) {
    if (push({
      type: 'parse-error', level: 'error', osNotify: false,
      title: '任务文件无法解析',
      body: p,
      sourceId: p, key: p,
    })) created++
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'parse-error' && !errPaths.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('parse-error', n.sourceId)
    }
  }

  // ── 5. 阻塞链断裂（B 类，2026-10-01 用户定稿）────────────────────────
  // 非终态任务的 `阻塞:` 指向一个活跃区与归档区都找不到的任务（已删 / 在 .trash 里）。
  // 数据异常但可恢复 → warning（不打"紧急"），且不弹系统通知。
  const broken = tasks.detectBrokenBlockers()
  const brokenPairs = new Set(broken.map(b => `${b.taskId}|${b.blockerId}`))
  for (const b of broken) {
    if (push({
      type: 'blocker-broken', level: 'warning', osNotify: false,
      title: `依赖的卡不见了：${b.taskTitle}`,
      body: `“${b.taskTitle}”依赖的 ${b.blockerId} 已经不在活跃区/归档区（可能被删除或进了回收站）。`
        + '这不是任务本身的状态，是依赖关系断了：把缺失的卡找回，或删掉这条依赖即可。',
      sourceId: b.taskId, key: b.blockerId,   // 每对“任务×缺失阻塞源”一条，避免互相挤掉
      project: b.project || '',
    })) created++
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'blocker-broken' && !brokenPairs.has(`${n.sourceId}|${n.key ?? ''}`)) {
      resolved += notifications.resolveNotifications('blocker-broken', n.sourceId)
    }
  }

  // ── 6. 已停用：进行中却没动静（原 C 类）────────────────────────────
  // 2026-11-05 暮雨：“这个任务没动静的消息有什么用吗？我又能做什么？我什么都做不了。”
  // 他说得对，而且比"没用"更严重 —— 它**宣称的判断超出了方寸能看见的范围**：
  // 方寸只知道"这个 .md 文件没被写"，而没被写至少三种原因（干完了没关单 / 在忙别的 / 真没人做），
  // 三种情况下你要做的事完全不同。压成一句"没人接手"就是替你下结论。
  // 何况方寸没有能力观测外部 agent 在不在干活（ai-trace 只记方寸自己发起的调用）。
  // → 判据原样搬进 `services/cleanup.ts: pickStalled`，由**整理体检**承载（你主动点开才看）。
  //   这里只负责把历史残留清掉：面板里不许留再也刷不新的僵尸通知。
  resolved += notifications.resolveNotifications('task-stalled')

  // ── 7. 问卷待你答（2026-11-11 暮雨：「新问卷完全无提示」，整站零联动）──────
  // 为什么必须在这里：卷是 **agent 在那边落盘的**（qn_propose），用户在看板时根本不会知道
  // 多了一卷；而卷没答完、没批准，依赖它的规划/派工单一步都走不了 —— 整条链卡在“没人知道”。
  // 口径：只提示「待答」（未批准 / 未作废 / 未被取代 / 未归档）；批准或作废后自动消解。
  // 去重靠 notifications 的 type+sourceId+key；key 里带题数，卷被扩题会再提示一次（那确实是新活）。
  const pendingDecks = new Set<string>()
  try {
    const decks = questionnaires.listDecks().decks
    for (const d of decks) {
      if (!isPendingDeck(d)) continue
      pendingDecks.add(d.deck)
      const allAnswered = Number(d.answered || 0) >= Number(d.total || 0)
      if (push({
        type: 'questionnaire-pending', level: allAnswered ? 'info' : 'warning',
        title: allAnswered
          ? `问卷答完了，等你批准：${d.title || d.deck}`
          : `问卷待你答：${d.title || d.deck}`,
        body: allAnswered
          ? `${d.total} 题答案已齐${d.project ? ' · ' + d.project : ''} —— 点开核对后批准；批准前依赖它的规划/派工单仍出不来`
          : `${d.total} 题${d.project ? ' · ' + d.project : ''} —— 答完并批准之前，依赖它的规划/派工单出不来`,
        sourceId: d.deck,
        key: `v1:${d.total}`,
        project: String((d as any).project || ''),
      })) created++
    }
  } catch (e: any) {
    // 读不到不该让整次扫描挂掉，但也不能静默：留一行日志
    appLog.warn('notifier', '问卷待答扫描失败：' + (e?.message || e))
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'questionnaire-pending' && !pendingDecks.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('questionnaire-pending', n.sourceId)
    }
  }

  // ── 7b. 记忆待审批（2026-11-25）────────────────────────────────────
  // 口径：**有就提醒，批完就消解**。主进程 5s 快轮询也走同一函数（见 startScanner）；
  // 这里兜底，保证即使快轮询没起来（测试/老进程），60s 主扫描也能把僵尸通知清掉。
  {
    const m = syncMemoryPendingNotifications()
    if (m.created) created++
    resolved += m.resolved
  }

  // ── 7c. 决策待审批（2026-12-09 · 卡 bc08cefc）──────────────────────
  // 决策不会一秒一变，够用主扫描 + 写入后即时同步两条路；不另开快轮询。
  {
    const d = syncDecisionPendingNotifications()
    if (d.created) created++
    resolved += d.resolved
  }

  // ── 8–13. 计划草案 · 结构地图 · 日志保留期 · 反问 · 已批准未落卡 · 技能漂移（实现见文件末尾）──
  {
    const a = scanPlanDrafts(); created += a.created; resolved += a.resolved
    const pm = scanProjectMemoryDrafts(); created += pm.created; resolved += pm.resolved
    const b = scanStructMap(); created += b.created; resolved += b.resolved
    const c = scanLogRetention(); created += c.created; resolved += c.resolved
    const d = scanDeckAskback(); created += d.created; resolved += d.resolved
    const e2 = scanDeckUndelivered(); created += e2.created; resolved += e2.resolved
    const f = scanSkillDrift(); created += f.created; resolved += f.resolved
  }

  notifications.prune()
  const expired = notifications.cleanupExpired(now)
  lastScanAt = new Date().toISOString()
  return { scanned: true, newNotifications: created, resolved: resolved + expired }
}

// ── 8. 计划草案等你提成（2026-11-11 · 0.7.0 规划根基）────────────────────
// 与问卷待答同一类：草案是 **agent 在那边落盘的**，用户不会知道多了一份；
// 而草案不提成阶段卡，它就永远只是一份文件 —— 决策链卡在“没人知道”这一步。
// 口径：只提示「有格三块齐全」的草案（缺块的那种提不了，提示了只会让人白点）。
// 去重：type+sourceId+key，key 带可提的格号 —— 草案又长出新格会再提示一次（那确实是新活）。
function scanPlanDrafts(): { created: number; resolved: number } {
  let created = 0
  const readyFiles = new Set<string>()
  try {
    for (const d of planDrafts.listDrafts().drafts) {
      const ready = d.stages.filter((s) => !s.missing.length)
      if (!ready.length) continue
      readyFiles.add(d.file)
      if (push({
        type: 'plan-draft', level: 'info', osNotify: false,
        // 2026-11-24：提成阶段卡是 agent 的活（它有 plan_submit / stage_plan_propose），
        // 用户在这一步只是“要不要提”，不是“去填”。归 agent，用派单带走。
        owner: 'agent',
        title: `草案等你提成：${d.file}`,
        body: `${ready.length} 格三块齐全（共 ${d.stages.length} 格）—— 到「项目页 → 作战计划」点“提成阶段卡”；提完它才是待裁决的卡`,
        sourceId: d.file,
        key: `v1:${ready.map((s) => s.id).join(',')}`,
      })) created++
    }
  } catch (e: any) {
    appLog.warn('notifier', '计划草案扫描失败：' + (e?.message || e))
  }
  let resolved = 0
  for (const n of notifications.listNotifications()) {
    if (n.type === 'plan-draft' && !readyFiles.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('plan-draft', n.sourceId)
    }
  }
  return { created, resolved }
}

// ── 9.5 项目记忆有草稿等你通过（2026-12-13）────────────────────────────────
// 用户原话：“项目记忆变草稿了也不提醒我”。生成器把有效页改回草稿后，
// 通过权在用户手里（agent 不能自批）；不提醒 = 这一页永远停在草稿。
// 口径：只认 status === 草稿；一页都没有就自动消解；读不到（ok:false）≠ 没有草稿，
// 不推也不消解，留待下一拍。
function scanProjectMemoryDrafts(): { created: number; resolved: number } {
  let list: any = null
  try {
    list = memoryService.listProjectMemories()
  } catch (e: any) {
    appLog.warn('notifier', '项目记忆草稿扫描失败：' + (e?.message || e))
    return { created: 0, resolved: 0 }
  }
  if (!list || list.ok === false) return { created: 0, resolved: 0 }
  const drafts = (Array.isArray(list.items) ? list.items : [])
    .filter((x: any) => String(x?.status || '') === '草稿')
    .map((x: any) => String(x?.project || ''))
    .filter(Boolean)
  let created = 0
  if (drafts.length) {
    const shown = drafts.slice(0, 5).join('、') + (drafts.length > 5 ? ' 等' : '')
    if (push({
      type: 'project-memory-draft', level: 'warning', owner: 'user',
      title: `有 ${drafts.length} 页项目记忆等你通过`,
      body: `草稿：${shown} —— 到“记忆 → 项目记忆”逐页点“通过”`,
      sourceId: 'project-memory',
      key: `v1:${drafts.slice().sort().join(',')}`,
    })) created++
  }
  let resolved = 0
  if (!drafts.length) {
    try { resolved += notifications.resolveNotifications('project-memory-draft') } catch { /* 通知库不可用不挡扫描 */ }
  }
  return { created, resolved }
}

/** 批准 / 重新生成后立刻同步一次（ipc 调用），别让通知挂到下一拍 */
export function syncProjectMemoryDraftNotifications(): { created: number; resolved: number } {
  return scanProjectMemoryDrafts()
}

// ── 9.6 记忆缺口：复核超期 / 项目记忆页缺页或过期（2026-12-14 · 记忆三刀 C）────
//
// 用户原话（2026-12-14）：“什么时候方寸记忆真有用了，模型能记住东西了，方寸能规划项目了，再说。”
// 这一节只做**可枚举**的两种缺，且只推给人（通知中心），不在会话里插话：
//   ① 有效记忆里 `复核` 超 180 天没核 → 按项目计数；
//   ② 项目记忆页 缺页 / 过期（>30 天没核实）。
// 页的“草稿”不在这里：2026-12-13 已有 `project-memory-draft` 聚合通知，同一件事不许两种通知。
//
// 同一缺口只弹一次：指纹 = 当前条数 / 页状态；状态没变 → 不重推（也不刷 updatedAt），
// 状态变了 → 先清这个项目的旧条目再推新的一条；缺口消失 → 自动消解。

/** 复核周期的文案值：从 memory 模块取同一常数，改一处两边一起变（别在文案里写死 180） */
const REVIEW_DAYS_LABEL = memoryService.REVIEW_DAYS

/** 这个 (type, 项目) 在面板里是否已经是同一状态（key 相同） */
function gapAlreadyShown(type: string, project: string, key: string): boolean {
  const rows = notifications.listNotifications().filter(
    (n) => n.type === type && n.sourceId === project,
  )
  return rows.length > 0 && rows.every((n) => String(n.key || '') === key)
}

/** 状态变了：清掉这个项目的旧条目，避免叠成两条 */
function clearGapOf(type: string, project: string): number {
  return notifications.resolveNotifications(type, project)
}

export function syncMemoryGapNotifications(now: number = Date.now()): {
  created: number
  resolved: number
  gaps: number
  error?: string
} {
  const scan = collectMemoryGaps(now)
  // 读不到 ≠ 没有缺口：不推也不消解，留待下一拍（与记忆待审批同一口径）
  if (scan.error) {
    appLog.warn('notifier', '记忆缺口扫描失败，本次不动通知：' + scan.error)
    return { created: 0, resolved: 0, gaps: 0, error: scan.error }
  }

  let created = 0
  let resolved = 0
  const reviewProjects = new Set<string>()
  const pageProjects = new Set<string>()

  // ① 复核超期（按项目一条，key 带条数：条数变了才再提醒）
  for (const g of scan.gaps) {
    if (g.kind !== 'review-overdue') continue
    reviewProjects.add(g.project)
    const key = `over:${g.count}`
    if (gapAlreadyShown('memory-review-overdue', g.project, key)) continue
    clearGapOf('memory-review-overdue', g.project)
    if (push({
      type: 'memory-review-overdue', level: 'warning', owner: 'user', osNotify: false,
      title: `${g.name}：${g.count} 条记忆超 ${REVIEW_DAYS_LABEL} 天没复核`,
      body: `${g.detail} —— 去记忆页确认还成立吗（改了“复核”日期就不再提醒）`,
      sourceId: g.project,
      key,
      project: g.project,
    })) created++
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'memory-review-overdue' && !reviewProjects.has(String(n.sourceId || ''))) {
      resolved += notifications.resolveNotifications(n.type, n.sourceId)
    }
  }

  // ② 项目记忆页：缺页 / 过期（草稿交给已有的 project-memory-draft）
  for (const g of scan.gaps) {
    if (g.kind !== 'page-missing' && g.kind !== 'page-stale') continue
    pageProjects.add(g.project)
    const key = g.kind === 'page-stale' ? 'page:stale' : 'page:missing'
    if (gapAlreadyShown('project-memory-gap', g.project, key)) continue
    clearGapOf('project-memory-gap', g.project)
    const title = g.kind === 'page-missing'
      ? `${g.name}：还没有项目记忆页`
      : `${g.name}：项目记忆页很久没核实`
    const body = g.kind === 'page-missing'
      ? '这是缺，不是“没有历史”。项目页 → 记忆 → 生成草稿，或让 agent 补'
      : `${g.detail} —— 30 天前的“现在到哪”基本不能信，去核对一遍`
    if (push({
      type: 'project-memory-gap', level: 'info', owner: 'user', osNotify: false,
      title,
      body,
      sourceId: g.project,
      key,
      project: g.project,
    })) created++
  }
  for (const n of notifications.listNotifications()) {
    if (n.type === 'project-memory-gap' && !pageProjects.has(String(n.sourceId || ''))) {
      resolved += notifications.resolveNotifications(n.type, n.sourceId)
    }
  }

  return { created, resolved, gaps: scan.gaps.length }
}

// ── 10. 日志过了保留期还没清（2026-11-11）─────────────────────────────────
// 「清理超期」这个按钮一直**要人主动去点**；过了 retain_until 还挂在“已完成”里的日志，
// 没人提醒就会一直占着面板。口径：只提「已完成 **且** retain_until 已过」。
// 聚合一条（逐条刷会淹掉通知中心），key 里带“命中条数 + 最早那条 id”：
// 又冒出新的一批 → key 变 → 再提醒一次；清干净了 → 自动消解。
function scanLogRetention(): { created: number; resolved: number } {
  let created = 0
  let pending = 0
  try {
    const now = new Date().toISOString()
    const due = logs.listLogs().filter((l: any) => l.status === 'completed' && l.retainUntil && now > l.retainUntil)
    pending = due.length
    if (due.length) {
      const first = due[0]
      if (push({
        type: 'log-retention', level: 'info', osNotify: false,
        title: `${due.length} 条已完成日志已过保留期`,
        body: `最早一条：《${String(first.title || first.id)}》（保留到 ${String(first.retainUntil).slice(0, 10)}）。`
          + '到日志页点「清理超期」把它们收进已归档（只改状态，不删文件）',
        sourceId: 'logs',
        key: `v1:${due.length}:${String(first.id)}`,
      })) created++
    }
  } catch (e: any) {
    appLog.warn('notifier', '日志保留期扫描失败：' + (e?.message || e))
  }
  let resolved = 0
  for (const n of notifications.listNotifications()) {
    if (n.type === 'log-retention' && !pending) resolved += notifications.resolveNotifications('log-retention', n.sourceId)
  }
  return { created, resolved }
}

// ── 11. 问卷里有“反问”（这题问错了，要重出题）（2026-11-11）────────────────
// 反问（`kind='askback'`）不是答案，是“这题问错了，真问题在别处”。没人处理它就永远搁在那儿，
// 而依赖这条答案的规划/派工单一动不动 —— 所以它必须冒出来。
function scanDeckAskback(): { created: number; resolved: number } {
  let created = 0
  const decks = new Set<string>()
  try {
    for (const fn of fs.readdirSync(questionnaires.questionnaireDir()).filter((f) => f.endsWith('.answers.json'))) {
      const deck = fn.replace(/\.answers\.json$/, '')
      let a: any = {}
      try { a = JSON.parse(fs.readFileSync(path.join(questionnaires.questionnaireDir(), fn), 'utf-8')) } catch { continue }
      if (!a || a.voidedAt || a.archivedAt) continue
      const back = Object.keys(a.answers || {}).filter((q) => a.answers[q] && a.answers[q].kind === 'askback')
      if (!back.length) continue
      decks.add(deck)
      if (push({
        type: 'deck-askback', level: 'warning', osNotify: false,
        // 2026-11-24：反问 = “这题问错了，要重出题”，重出题是 agent 的活（qn_propose 在它手里）。
        // 用户能做的是“把它交给 AI”，所以归 agent。
        owner: 'agent',
        title: `问卷有反问待处理：${deck}`,
        body: `${back.length} 题被反问（${back.slice(0, 3).join(' / ')}）—— 到问卷页把「打包成补代价」复制给 agent 重出这几题`,
        sourceId: deck, key: `v1:${back.join(',')}`,
      })) created++
    }
  } catch (e: any) {
    appLog.warn('notifier', '反问扫描失败：' + (e?.message || e))
  }
  let resolved = 0
  for (const n of notifications.listNotifications()) {
    if (n.type === 'deck-askback' && !decks.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('deck-askback', n.sourceId)
    }
  }
  return { created, resolved }
}

// ── 12. 已批准的卷还没落成卡（2026-11-11）───────────────────────────────
// 批准 = 决策卡进了台账；但**决策要变成活**得靠卡。批准完 3 天还一条卡都没引用它，
// 说明这卷答案躺在库里没人用 —— 这正是“问卷答了很多但项目没动”的那种形态。
// 3 天是为了别在刚批准时催人。
const DECK_IDLE_DAYS = 3
function scanDeckUndelivered(): { created: number; resolved: number } {
  let created = 0
  const idle = new Set<string>()
  try {
    const cutoff = Date.now() - DECK_IDLE_DAYS * 86400000
    for (const fn of fs.readdirSync(questionnaires.questionnaireDir()).filter((f) => f.endsWith('.answers.json'))) {
      const deck = fn.replace(/\.answers\.json$/, '')
      let a: any = {}
      try { a = JSON.parse(fs.readFileSync(path.join(questionnaires.questionnaireDir(), fn), 'utf-8')) } catch { continue }
      if (!a || !a.approvedAt || a.voidedAt || a.archivedAt) continue
      const at = new Date(String(a.approvedAt)).getTime()
      if (!Number.isFinite(at) || at > cutoff) continue
      const hasDelivery = Object.keys(a.deliveries || {}).length > 0
      if (hasDelivery) continue
      idle.add(deck)
      if (push({
        type: 'deck-undelivered', level: 'info', osNotify: false,
        // 2026-11-24 暮雨：“本来就是 AI 自己的问题，要弹也是去弹给 AI 看”。
        // 「卷批准了没落卡」的下一步动作是**派一单让 AI 去落卡**，用户自己点不动 ——
        // 归 agent，默认不打扰人，但下次派单会带进任务书（contextPack §6b）。
        owner: 'agent',
        title: `卷已批准 ${Math.floor((Date.now() - at) / 86400000)} 天，还没有施工单`,
        body: `《${deck}》的答案已进决策台账，但还没有一张施工单带着它的验收线 —— 决策要变成活，得去决策页开施工单`,
        sourceId: deck, key: `v1:${String(a.approvedAt).slice(0, 10)}`,
      })) created++
    }
  } catch (e: any) {
    appLog.warn('notifier', '已批准未落卡扫描失败：' + (e?.message || e))
  }
  let resolved = 0
  for (const n of notifications.listNotifications()) {
    if (n.type === 'deck-undelivered' && !idle.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('deck-undelivered', n.sourceId)
    }
  }
  return { created, resolved }
}

// ── 13. 技能副本跟真源不一致（2026-11-11）───────────────────────────────
// `check-skills` 早就能判，但它只在“人跑脚本 / 打开设置页”时跑。技能是**给别的 agent 读的规矩**，
// 副本落后 = 别的 agent 按旧规矩干活，比没有技能更糟。
// 口径与设置页同一个函数（`checkSkillsStatus`），不另写一套 md5 比对。
function scanSkillDrift(): { created: number; resolved: number } {
  let created = 0
  let drifted = 0
  try {
    const targets = detectAgentTargets(skillInstaller.getHermesSkillsDirPath())
      .filter((t) => t.detected && t.mode === 'installable')
    const rows: { id: string; name: string; which: string[] }[] = []
    for (const t of targets) {
      try {
        const st = skillInstaller.checkSkillsStatus(t.id)
        const bad = (st.skills || []).filter((s) => s.installed && s.outdated)
        if (bad.length) rows.push({ id: t.id, name: t.name, which: bad.map((s) => s.name) })
      } catch { /* 单个目标读不出来不影响别的目标 */ }
    }
    drifted = rows.reduce((n, r) => n + r.which.length, 0)
    if (rows.length) {
      if (push({
        type: 'skill-drift', level: 'info', osNotify: false,
        // 2026-11-24：“重新安装技能副本”是纯机械动作，agent 跑一条命令就能做 —— 归 agent。
        owner: 'agent',
        title: `${drifted} 个技能副本跟真源不一致`,
        body: rows.map((r) => `${r.name}：${r.which.slice(0, 4).join('、')}`).join('；')
          + ' —— 到设置页 → 技能，点“重新安装”让别的 agent 读到的是新规矩',
        sourceId: 'skills',
        key: `v1:${rows.map((r) => r.id + ':' + r.which.join(',')).join('|')}`,
      })) created++
    }
  } catch (e: any) {
    appLog.warn('notifier', '技能副本漂移扫描失败：' + (e?.message || e))
  }
  let resolved = 0
  if (!drifted) {
    for (const n of notifications.listNotifications()) {
      if (n.type === 'skill-drift') resolved += notifications.resolveNotifications('skill-drift', n.sourceId)
    }
  }
  return { created, resolved }
}

// ── 9. 结构地图久未核实（2026-11-11）──────────────────────────────────────
// ⚠ 判据只用**文件里写着的「最后核实」日期**，**不做 git 比对**：那要逐个仓库起 git，
//   60 秒一次的扫描里太贵（而且会让主进程卡顿）。
//   所以文案必须诚实地说“很久没核实”，绝不能说“结构已经变了” —— 那是另一件事（drift），
//   它由结构地图页按需算，不给到这里替你下结论。
const STRUCTMAP_STALE_DAYS = 90
function scanStructMap(): { created: number; resolved: number } {
  let created = 0
  const staleIds = new Set<string>()
  try {
    const projects = (data.parseRegistry() as any[]) || []
    for (const p of projects) {
      const id = String(p?.id || '')
      if (!id) continue
      const map = String(policyStore.getPolicy(id)?.structureMap || '')
      const m = /最后核实[：:]\s*(\d{4})-(\d{2})-(\d{2})/.exec(map)
      if (!m) continue                       // 没写日期 = 还没填，由结构地图页自己说，不在这里刷
      const day = `${m[1]}-${m[2]}-${m[3]}`
      const at = new Date(`${day}T00:00:00`).getTime()
      if (!Number.isFinite(at)) continue
      const age = Math.floor((Date.now() - at) / 86400000)
      if (age < STRUCTMAP_STALE_DAYS) continue
      staleIds.add(id)
      if (push({
        type: 'structmap-stale', level: 'info', osNotify: false,
        title: `结构地图 ${age} 天没核实：${String(p?.name || id)}`,
        body: `最后核实 ${day}。地图过期的风险是“读者以为它是对的”—— 动手前先读一眼，改了就更新日期`,
        sourceId: id, key: `v1:${day}`,
      })) created++
    }
  } catch (e: any) {
    appLog.warn('notifier', '结构地图核实日期扫描失败：' + (e?.message || e))
  }
  let resolved = 0
  for (const n of notifications.listNotifications()) {
    if (n.type === 'structmap-stale' && !staleIds.has(n.sourceId ?? '')) {
      resolved += notifications.resolveNotifications('structmap-stale', n.sourceId)
    }
  }
  return { created, resolved }
}


/** 备份失败事件入口（scheduler 调用） */
export function reportBackupFailure(failStreak: number, firstError: string): void {
  push({
    type: 'backup-failed', level: 'error',
    title: `备份连续失败 ${failStreak} 次`,
    body: firstError.slice(0, 200),
    sourceId: 'backup', key: String(failStreak),
  })
}

export function resolveBackupFailure(): void {
  notifications.resolveNotifications('backup-failed')
}

export function startScanner(intervalMs = 60000): void {
  if (!timer) {
    timer = setInterval(() => {
      if (running) return
      running = true
      try {
        scanOnce()
      } catch (e) {
        // P0-4（2026-10-01）：这里原本是 `catch {}` **静默吞异常** —— “扫描器停摆”和
        // “扫不到事件”在界面上长得一模一样，用户只能得出通知中心是坏的。落应用日志后
        // 照常继续（单次失败不致命），配合面板页脚的“上次扫描”相对时间即可判断是否停摆。
        appLog.error('notifier', '单次扫描失败（下次到点照常重试）', e)
      }
      running = false
    }, intervalMs)
    if (typeof timer.unref === 'function') timer.unref()
    // 启动后 5s 做首次扫描
    const first = setTimeout(() => {
      try { scanOnce() } catch (e) { appLog.error('notifier', '启动后首次扫描失败', e) }
    }, 5000)
    if (typeof first.unref === 'function') first.unref()
  }
  // 记忆待审批快轮询（2026-11-25）：5s 一拍，只读 memoryOverview，专门治"批次通知要等一分钟"。
  // 与主扫描分开：主扫描要跑任务/日志/问卷十几项，不能为了记忆把整轮提到 5s。
  if (!memoryTimer) {
    memoryTimer = setInterval(() => {
      try { syncMemoryPendingNotifications() } catch (e: any) {
        appLog.warn('notifier', '记忆待审批轮询失败：' + (e?.message || e))
      }
    }, 5000)
    if (typeof memoryTimer.unref === 'function') memoryTimer.unref()
  }
  // 记忆缺口（记忆三刀 C）：1 小时一拍 + 启动后 20s 先跑一次（当天就能看到，不用等满一小时）
  if (!memoryGapTimer) {
    const run = (): void => {
      try { syncMemoryGapNotifications() } catch (e: any) {
        appLog.warn('notifier', '记忆缺口扫描失败：' + (e?.message || e))
      }
    }
    memoryGapTimer = setInterval(run, MEMORY_GAP_SCAN_MS)
    if (typeof memoryGapTimer.unref === 'function') memoryGapTimer.unref()
    const first = setTimeout(run, 20000)
    if (typeof first.unref === 'function') first.unref()
  }
}

export function stopScanner(): void {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  if (memoryTimer) {
    clearInterval(memoryTimer)
    memoryTimer = null
  }
  if (memoryGapTimer) {
    clearInterval(memoryGapTimer)
    memoryGapTimer = null
  }
  closeMemoryOsNotification()
}

export function getScannerStatus(): { running: boolean; lastScanAt: string | null } {
  return { running: !!timer, lastScanAt }
}

/** 测试钩子 */
export function _setSuppressOsNotify(v: boolean): void { suppressOsNotify = v }
