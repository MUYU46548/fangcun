/**
 * Fangcun Desktop — IPC Bridge
 * Connects renderer (Vue) to main process (data layer)
 */

import { ipcMain, app, dialog, shell, BrowserWindow, clipboard } from 'electron'
import * as data from './data'
import * as tasks from './data/tasks'
// ⚠ `services` 通配导入已移除（2026-10-11）：它唯一的用处是 scanServices 的死通道，
//   那条通道删掉后这里就没有引用了。MCP 侧仍直接调 `services.scanServices()`。
import * as todosService from './services/todos'
import * as ideasService from './services/ideas'
import * as logsService from './services/logs'
import * as planAttachments from './services/planAttachments'
// 2026-12-05（卡 阻塞 v8）：挂旗 / 停摆 / 项目本周 —— 数据层在 services/blockFlags
import * as blockFlags from './services/blockFlags'
// 2026-12-09（卡 阻塞大改--阶段12…4998a755 待办第 1 条）：正文抽到的依赖的写回 / 撤销
import * as blockerWait from './services/blockerWait'
// 记忆层（2026-11-17）：界面读口。写口暂不开 —— 原文逐字录入靠 agent 落盘，
// 界面上「新建记忆」会诱导随手写摘要，那正好破坏这条记忆的价值。
import * as memoryService from './services/memory'
import * as notificationsService from './services/notifications'
import * as notifierService from './services/notifier'
import * as path from 'path'
import * as fs from 'fs'
import { registerLlmIpcHandlers } from './llm-ipc'
import { registerLicenseIpcHandlers } from './license-ipc'
// 使命草稿（2026-11-14 · 长 Loop P1-2）：从项目 README 抽一句话当建议，人点头才写
import { draftMissionFromReadme } from '../shared/missionDraft'
import { isPlanMemo } from '../shared/planMemo'
import { registerDecisionIpcHandlers } from './decision-ipc'
import { registerQuestionnaireIpcHandlers } from './questionnaire-ipc'
import { registerPlanningIpcHandlers } from './planning-ipc'
import { registerShapeIpcHandlers } from './shape-ipc'
import { registerQaIpcHandlers } from './qa-ipc'
import { registerPlanAnswerIpcHandlers } from './plan-answer-ipc'
import { runBackup } from './backup'
import * as launchpad from './launchpad'
import * as policies from './services/policies'
import * as rootInterrogation from './services/rootInterrogation'
// 拷问系统第二刀（2026-12-21）：卡详情只读显示当前拷问回合状态（不拦用户、不写盘）。
import { interrogationStateForCard } from './data/interrogationRounds'
import { applySmapFromTask } from './services/smapApply'
import { getAutoStartStatus, setAutoStart } from './services/autoStart'
import * as tripBoard from './services/tripBoard'
import * as ask from './services/ask'
import * as correct from './services/correct'
import * as contextPack from './services/contextPack'
import { cancelPendingDispatch, listPendingDispatches } from './services/dispatchPending'
// 2026-12-05（卡 `派单反馈两处收口…9193a800`）：队列文件消失 = 被取走 → 把那条日志标「进行中」。
import {
  notePrunedDispatch, observePendingTakeover, rejectedNames, startTakeoverWatch,
} from './services/dispatchTakeover'
import { configureDispatchSecretDir, ensureDispatchSecret, resolveDispatchSecretPath } from './services/dispatchSign'
import { buildDispatchHealth, writeDispatchSettings } from './services/dispatchConfig'
// 2026-12-08（卡 1207-1）：派单回执 —— 派完能查到结论（逐帧解 zstd 会话存档）
import * as receipts from './services/dispatchReceipt'
import * as brief from './services/brief'
import * as prefs from './services/prefs'
import * as projectTiers from './services/projectTiers'
import * as appLog from './services/appLog'
import * as gitLink from './services/gitLink'
import * as selfSync from './services/selfSync'
import * as repoDocs from './services/repoDocs'
import * as layerScan from './services/layerScan'
import * as competitors from './services/competitors'
// 全局搜索（2026-12-11）：四源只读搜索 —— 卡 / 日志 / 记忆 / 决策一次问完
import * as globalSearch from './services/globalSearch'
import { checkSkillsStatus, installSkills, installSkillsTo, autoCheckSkills, getSkillSyncStatus, listSkillsForUi, openSkillsDir, getHermesSkillsDirPath, resolveRevealTarget } from './services/skillInstaller'
import { importSkillFromPath, listImportedSkills, pickSkillFile, pickSkillFolder, removeImportedSkill } from './services/skillImport'
import { listServices, addManualService, removeManualService, openService, adoptUnregistered } from './services/portRegistry'
import { detectAgentTargets } from './services/agents'
import { listMcpEntries, detectMcpTargets, buildMcpSnippet, buildSelfInstallPrompt } from './services/mcpConnect'
import type { McpEntryId } from './services/mcpConnect'
// 唯一一处“方寸写别人配置文件”的能力（只写 Hermes 的 config.yaml），见 hermesLink.ts 顶部四条纪律
import { linkHermesMcp } from './services/hermesLink'
import { detectDshPlugin, probeDispatchConsumer } from './services/dshPlugin'
import { guardedHandle } from './guarded-ipc'
// 退出闸（2026-11-17 · 卡 p0-1）：「不同意并退出」要真退，必须置位与 close 钩子**同一个**状态
import { markQuitting } from './quitGate'
import { readSummaryAsync as readUsageSummaryAsync, taskToNeverReadInput } from './mcp/usage'
// MCP 写口闸 + 写侧留痕（2026-11-11 卡《MCP 写口无闸》）—— 设置页与清单都读这一层
import * as writeGate from './mcp/writeGate'
// 运行态识别（2026-11-11 卡 task-20261017-002）：客户端态 / 开发态必须一眼看得见
import { detectAppMode } from './services/appMode'
import { attachmentOpenPolicy } from '../shared/attachments'
import { resolveLinkPath } from '../shared/linkPath'
import { pickNeverRead } from '../shared/neverRead'
import { buildCleanupReport } from './services/cleanup'
import { checkMismatch } from './services/mismatch'
import { findArtifactForProject, prepareStableArtifactCopy } from './services/projectDiagram'
import { archForProject, scanProject } from './services/projectArch'
// 架构图生成（2026-11-22 · D4「全走 DSH」）：派给 DSH → 等草稿卡 → 证据审计 → 不过重派 → 仍不过降级扫描图
import { generateArchGraph } from './services/archAi'
import { dispatchArchToDsh } from './services/archDispatch'
import { listArchDrafts, findDraftBodyByNonce, markArchAdopted } from './services/archInbox'
import { extractDraftText } from '../shared/archPrompt'
import { buildArchGraph } from '../shared/archGraph'
import { normalizeArchMode } from '../shared/archModes'
import { evaluateArchGraph } from '../shared/archValidate'
import { renderArchHtml } from '../shared/archSvg'
import * as rice from './data/rice'

/**
 * 读一个仓库的 README（2026-11-14 · 长 Loop P1-2）。
 *
 * 只读**一个文件**，不 spawn git、不碰网络 —— 这是它和 `repoDocs.ts` 那套（要跑
 * `git log` 取最近动过 docs 的提交）的分界。起草使命只需要"这项目是什么"那句话。
 *
 * ⚠ 大小写四种都试：Windows 上 `README.MD` 很常见，而 Linux 上大小写敏感
 *   （`readme.md` 也存在）。不试全就报"没有 README"，那是冤枉。
 */
function readReadmeOf(repo: string): { md: string; sourceFile: string } | null {
  const dir = String(repo || '').trim()
  if (!dir) return null
  for (const name of ['README.md', 'Readme.md', 'readme.md', 'README.MD', 'README.markdown']) {
    try {
      const f = path.join(dir, name)
      if (fs.existsSync(f)) return { md: fs.readFileSync(f, 'utf-8'), sourceFile: name }
    } catch { /* 读不到就当没有，别因为一个坏文件炸掉整个 IPC */ }
  }
  return null
}

/**
 * 探「派单的消费方在不在场」，**永不抛**（2026-11-24 · 暮雨第 8 条）。
 *
 * 派单这条路的前半段（写文件 + 签名 + 闸门）是方寸自己的事，稳的；
 * 后半段靠 DSH 里的插件来取。探测只是个"说话准不准"的辅助信息，
 * 它失败**绝不能**把派单本身搞失败 —— 那会让好好的功能被一句诊断拖死。
 *
 * `checked:false` 是明确的一等结论（= 没核实到），不是异常值：
 * `shared/dispatchDelivery` 会据此说"没核实到"，而不是冒充"有人接"。
 */
async function safeProbeConsumer(): Promise<import('../shared/dispatchDelivery').DispatchConsumerProbe> {
  try {
    return await probeDispatchConsumer()
  } catch (e: any) {
    return {
      checked: false,
      running: false,
      pluginInstalled: false,
      evidence: '探测消费方时出错，没核实到 DSH 状态：' + (e?.message || String(e)),
    }
  }
}

export function registerIpcHandlers(): void {
  // Initialize paths
  data.initPaths()

  /**
   * 派单已被取走 → 把这条日志标「进行中」（2026-12-06）。
   *
   * 两条检测路径共用：① 渲染层 `dispatch:pending` 的快照对比（顺带喂卡面「排队中」角标）；
   * ② 主进程看门狗（窗口被 DSH 盖住时，渲染层定时器会被节流到 ~60 秒，看门狗不受影响）。
   *
   * ⚠ 只动 active：`setLogRunning(true)` 对 completed 日志会把它**重开**成 active（有 runningFrom 记忆），
   *   而"派单被取走"不该顺手改写生命周期 —— 那种重开必须由用户自己点。
   */
  function markTakenLogRunning(logId: string): void {
    const id = String(logId || '').trim()
    if (!id) return
    try {
      const cur = logsService.getLog(id)
      if (!cur || cur.status !== 'active' || cur.running === true) return
      logsService.setLogRunning(id, true)
    } catch { /* 标不上不许影响队列读取 */ }
  }

  // 2026-12-06 真机复测（暮雨：「DSH 开工后日志仍是待处理」）：
  // 观察器搬进主进程 —— 派单落盘即登记 file→logId，文件消失后 1~2 秒内翻状态；
  // 渲染层 8 秒轮询保留（负责角标，两边幂等）。
  startTakeoverWatch({
    dir: () => contextPack.dispatchDir(),
    rejected: () => rejectedNames(contextPack.dispatchDir()),
    markRunning: markTakenLogRunning,
  })

  // 派单签名密钥落点（2026-11-20）：只在 userData，不在数据根 ——
  // 插件按同一路径校验；agent 只写数据根时拿不到这把钥匙。
  try { configureDispatchSecretDir(app.getPath('userData')) } catch { /* 读不到就退回 APPDATA 探测 */ }
  
  // Register LLM handlers
  registerLlmIpcHandlers()
  // 许可协议闸（2026-11-18）：服务端记录 + 渲染层签字面
  registerLicenseIpcHandlers()
  // 决策卡（拍板记录，2026-10-12）——独立于 LLM 的本地 CRUD，与 Python CLI 同文件
  registerDecisionIpcHandlers()
  registerQuestionnaireIpcHandlers()
  registerPlanningIpcHandlers()
  registerShapeIpcHandlers()
  registerQaIpcHandlers()
  registerPlanAnswerIpcHandlers()

  // ── Startup self-check ────────────────────────────────────────────
  guardedHandle('selfCheck', () => {
    return data.startupSelfCheck()
  })

  // ── Tasks CRUD ────────────────────────────────────────────────────

  /**
   * Task → 渲染层视图对象。
   *
   * 用展开而不是手写字段列表：之前两处各写一份，都漏了 deadline/memo，
   * 直接后果是“截止日期筛选”永远拿不到值。新增字段不需要再来改这里。
   * 同时保留 fm 与 path，供需要完整 frontmatter / 文件路径的场景使用。
   */
  function flattenTask(t: data.Task) {
    return {
      ...t.fm,
      id: t.id,
      fm: t.fm,
      body: t.body,
      path: t.path,
      // 归档按路径判定 —— 完成/驳回的任务可能仍在活跃区，只看 status 会误判
      archived: tasks.isArchivedPath(t.path),
    }
  }

  guardedHandle('loadTasks', (_event, view = 'active') => {
    // 2026-11-26：规划备忘不是任务 —— 它只出现在「作战计划 → 规划备忘」，
    // 默认不进任务列表 / 看板 / 项目统计。数据仍在 task-data/（不新开存储），
    // MCP 侧照样能按 id 读；这里只做**界面展示层**的分家。
    return data.loadTasks(view).filter((t) => !isPlanMemo(t)).map(flattenTask)
  })

  // 解析失败的任务文件：以前是静默跳过（任务"人间蒸发"），现在交给界面显性提示
  guardedHandle('parseErrors', () => data.getParseErrors())

  // ── 全局搜索（2026-12-11）──────────────────────────────────────
  // 跨源只读：卡 / 日志 / 记忆 / 决策一次问完。不写任何文件；
  // 单源读坏写进 errors（“读不到” ≠ “没有”），不静默当 0。
  guardedHandle('globalSearch', (_event, q: string, opts?: any) =>
    globalSearch.searchAll(String(q || ''), opts || {}))

  // ── 记忆层（2026-11-17）────────────────────────────────────────
  // 只读为主：检索 / 读原文 / 概览。写走 agent 落盘（见 services/memory.ts 顶部注释）。
  guardedHandle('memorySearch', (_event, q: any) => {
    // ⚠ 这里**不要** defer 成异步：MCP 分发器整体 async 过一次，
    //   所有工具返回 Promise → e2e-mcp-context 39 条全红（本仓踩过）。
    const r = memoryService.searchMemory(q || {})
    const ov = memoryService.memoryOverview()
    // 2026-11-29：项目筛选/编辑的项目下拉都从**已登记项目**取，不再从记忆里出现过的字符串取
    //（否则「方寸」这种显示名会变成一个只有 1 条的幽灵项目）。
    return { ...r, overview: ov, projectCatalog: memoryService.memoryProjectCatalog() }
  })
  // 界面看详情不算 agent “真使用”，不写 usage；agent 的 memory_read 才计。
  guardedHandle('memoryRead', (_event, file: string) => memoryService.readMemory(file, undefined, '', { record: false }))
  guardedHandle('memoryOverview', () => memoryService.memoryOverview())
  // 开工简报预览（2026-12-02 · 卡 89ff0e4e）：只读，record:false —— 预览不许把使用强度刷上去
  guardedHandle('memoryBriefing', (_event, project: string, opts: any) =>
    memoryService.memoryBriefing(String(project || ''), opts?.limit, { record: false }))
  // 项目记忆（2026-12-11）：记忆页“项目记忆”子页签用。
  // 读只读；状态与正文只在用户点击时改 —— 这是人类界面 IPC，agent 没有这个入口，不能自批。
  guardedHandle('memoryProjectList', () => memoryService.listProjectMemories())
  guardedHandle('memoryProjectRead', (_event, project: string) =>
    memoryService.readProjectMemory(String(project || ''), 20000))
  guardedHandle('memoryProjectSetStatus', (_event, project: string, status: string) => {
    const r = memoryService.setProjectMemoryStatus(String(project || ''), String(status || ''))
    // 2026-12-13：通过 / 标过期后立刻收敛“项目记忆待通过”通知，不用等 60s 扫描。
    if (r && (r as any).ok) {
      try { notifierService.syncProjectMemoryDraftNotifications() } catch { /* 通知失败不影响状态写入 */ }
    }
    return r
  })
  guardedHandle('memoryProjectSave', (_event, project: string, body: string) =>
    memoryService.saveProjectMemory(String(project || ''), String(body || '')))
  // 2026-12-11：人类界面的“重新生成草稿”—— 只跑仓库里的生成器，失败如实返回。
  // 第三个参数 = 连“有效”页也重生成（只由用户在详情页二次确认后触发，生成后标回草稿）。
  guardedHandle('memoryProjectGenerate', async (_event, project: string, all: boolean, forceValid: boolean) => {
    const r = await memoryService.generateProjectMemory(String(project || ''), all === true, forceValid === true)
    // 生成后可能把有效页改回草稿：立刻同步，别让用户以为“没发生”。
    if (r && r.ok) {
      try { notifierService.syncProjectMemoryDraftNotifications() } catch { /* 通知失败不影响生成 */ }
    }
    return r
  })
  // 索引是派生数据：源文件改了之后重算（界面上的"刷新"走这条）
  guardedHandle('memoryRebuild', () => memoryService.rebuildIndex())
  // ── 记忆写入（2026-11-18 暮雨：“记忆页必须开放写，不然出问题用户想改都改不了”）──
  // 三件事都**只碰 `memory/`**（与读同一道 realpath 闸），且都不进 task-data/（台账红线）。
  guardedHandle('memoryCreate', (_event, input: any) => {
    const r = memoryService.createMemory(input || {})
    // 写完重建索引：索引是派生数据，不重建的话新条目在"按类型筛选"里要等下次
    if (r.ok) { try { memoryService.rebuildIndex() } catch { /* 索引失败不影响这条已经写进去 */ } }
    return r
  })
  guardedHandle('memoryUpdate', (_event, file: string, input: any) => {
    const r = memoryService.updateMemory(file, input || {})
    if (r.ok) { try { memoryService.rebuildIndex() } catch { /* 同上 */ } }
    return r
  })
  guardedHandle('memorySetStatus', (_event, file: string, status: string, reason?: string, rejectReason?: string) => {
    const r = memoryService.setMemoryStatus(file, status, reason || '', rejectReason || '')
    if (r.ok) {
      try { memoryService.rebuildIndex() } catch { /* 同上 */ }
      // 2026-11-25：批准/驳回后立刻同步通知 —— pending 归零就自动消解，不用用户手动点掉
      try { notifierService.syncMemoryPendingNotifications() } catch { /* 通知失败不影响审批 */ }
    }
    return r
  })
  // 记忆回收站（2026-11-29 · 暮雨：「眼不见但还能找回，不可检索」）：
  // 移进 `memory/.trash/` → walkMd 跳过点开头目录 → 检索/核心/简报自动看不到。
  guardedHandle('memoryTrashList', () => memoryService.listMemoryTrash())
  guardedHandle('memoryTrash', (_event, file: string) => {
    const r = memoryService.trashMemory(file)
    if (r.ok) { try { memoryService.rebuildIndex() } catch { /* 索引失败不影响已经移走 */ } }
    return r
  })
  guardedHandle('memoryTrashRestore', (_event, name: string) => {
    const r = memoryService.restoreMemoryFromTrash(name)
    if (r.ok) { try { memoryService.rebuildIndex() } catch { /* 同上 */ } }
    return r
  })
  guardedHandle('memoryTrashPurge', (_event, name: string) => memoryService.purgeMemoryFromTrash(name))
  // 导入 / 一键整理（2026-11-20 问卷 M5 A + M1 B）：两条都只落「待审批」
  guardedHandle('memoryImport', (_event, input: any) => {
    const r = memoryService.importMemories(input || {})
    // 导入产生待审批 → 主进程立即提醒（5s 快轮询只是兜底）
    if (r && r.imported > 0) {
      try { notifierService.syncMemoryPendingNotifications() } catch { /* 同上 */ }
    }
    return r
  })
  guardedHandle('memoryOrganize', (_event, input: any) => memoryService.organizeMemories(input || {}))
  guardedHandle('memoryPendingInbox', () => memoryService.memoryPendingInbox())
  guardedHandle('memoryReviewDue', () => memoryService.memoryReviewDue())
  guardedHandle('memoryReviewRenew', (_event, file: string) => memoryService.renewMemoryReview(String(file || '')))
  guardedHandle('memoryCleanupPlan', () => memoryService.memoryCleanupPlan())
  guardedHandle('memoryCleanupApply', (_event, group: string) => {
    const r = memoryService.applyMemoryCleanup(String(group || ''))
    if (r.ok) {
      try { notifierService.syncMemoryPendingNotifications() } catch { /* 通知失败不影响清理 */ }
    }
    return r
  })
  guardedHandle('memoryCleanupUndo', (_event, batchId: string) => memoryService.undoMemoryCleanup(String(batchId || '')))

  // 2026-11-20：记忆批量归类/改字段（只动 frontmatter 分类，不碰正文/状态）。
  guardedHandle('memoryBatchUpdate', (_event, files: any, patch: any) => {
    const r = memoryService.batchUpdateMemory(Array.isArray(files) ? files : [], patch || {})
    if (r.updated) { try { memoryService.rebuildIndex() } catch { /* 同上 */ } }
    return r
  })

  // 合并有根（P16.3）：候选只读；合并是用户点的，会撤销被并条目 —— 不删文件。
  guardedHandle('memoryMergeCandidates', () => memoryService.mergeCandidates())
  // 记忆巡检（2026-12-01）：弱相关 + 疑似复发。只读，不合并、不改状态。
  guardedHandle('memoryWatch', (_event, file?: string) => memoryService.memoryWatch(String(file || '')))
  guardedHandle('memoryMerge', (_event, input: any) => {
    // 兼容两种调用：旧 preload 直接传 ids[]；新调用传 { ids, manual?, note? }
    const ids = Array.isArray(input) ? input : (Array.isArray(input?.ids) ? input.ids : [])
    const opts = Array.isArray(input)
      ? {}
      : { manual: input?.manual === true, note: String(input?.note || '') }
    const r = memoryService.mergeMemories(ids.map((x: any) => String(x)), opts)
    if (r.ok) { try { memoryService.rebuildIndex() } catch { /* 同上 */ } }
    return r
  })

  // 有新记忆待审批 → 通知中心 + 系统通知。
  // 2026-11-25：改成**主进程 5s 快轮询**（notifier.startScanner）为主，这条 IPC 只作渲染层
  // 主动兜底；批准后由 memorySetStatus 立即消解，不再等下一次轮询、也不用手动点掉。
  guardedHandle('memoryNotifyPending', () => {
    const r = notifierService.syncMemoryPendingNotifications()
    return { ok: true, created: r.created, resolved: r.resolved, count: r.count }
  })

  guardedHandle('getTask', (_event, id: string) => {
    const task = tasks.readTask(id)
    return task ? flattenTask(task) : null
  })

  guardedHandle('newTask', (_event, fields: tasks.NewTaskFields) => {
    const task = tasks.createTask(fields)
    return { ok: true, id: task.id }
  })

  guardedHandle('editTask', (_event, id: string, fields: any) => {
    const task = tasks.updateTask(id, fields)
    return { ok: !!task, id }
  })

  // 任务卡历史版本（2026-10-18 卡 001；2026-10-31 收口）：
  // 与日志侧同款 —— 列表只给元数据，正文按需取，恢复只认列表里出现过的文件名。
  guardedHandle('tasks:versions', (_event, id: string) => {
    return tasks.listTaskVersions(String(id || ''))
  })
  guardedHandle('tasks:versionGet', (_event, id: string, file: string) => {
    return tasks.getTaskVersion(String(id || ''), String(file || ''))
  })
  guardedHandle('tasks:restoreVersion', (_event, id: string, file: string) => {
    return tasks.restoreTaskVersion(String(id || ''), String(file || ''))
  })

  guardedHandle('moveStatus', (_event, id: string, status: string) => {
    try {
      const task = tasks.moveStatus(id, status as any)
      if (!task) {
        return { ok: false, id, error: `任务不存在或无法读取: ${id}` }
      }
      return { ok: true, id }
    } catch (e: any) {
      return { ok: false, id, error: e.message }
    }
  })

  guardedHandle('deleteTask', (_event, id: string) => {
    return tasks.deleteTask(id)
  })

  guardedHandle('archiveTask', (_event, id: string) => {
    const task = tasks.archiveTask(id)
    return { ok: !!task, id }
  })

  guardedHandle('unarchiveTask', (_event, id: string) => {
    const task = tasks.unarchiveTask(id)
    return { ok: !!task, id }
  })

  // ── 已完成任务自动归档（2026-10-03 卡 task-20261003-012）────────────
  // 仿日志清理：设置保留天数（0 = 关闭），列出“已超期”的那批 + 一键归档。
  // 归档动作仍走既有 archiveTask（移动文件 + 失效缓存 + 记活动日志），且**逐条可追溯**。
  guardedHandle('tasks:overdue', (_event, days: number) => {
    const d = Number(days)
    if (!Number.isFinite(d) || d <= 0) return { ok: true, count: 0, items: [], days: d }
    const list = tasks.listOverdueCompleted(d)
    return {
      ok: true,
      days: d,
      count: list.length,
      items: list.map(t => ({
        id: t.id,
        title: String((t.fm as any)?.title ?? ''),
        updated: String((t.fm as any)?.updated ?? ''),
      })),
    }
  })

  guardedHandle('tasks:archiveOverdue', (_event, days: number) => {
    const d = Number(days)
    if (!Number.isFinite(d) || d <= 0) {
      return { ok: false, archived: [], failed: [], message: '保留天数为 0（功能关闭），不执行归档' }
    }
    const r = tasks.archiveOverdueCompleted(d)
    return { ok: true, ...r }
  })

  // ── 回收站（2026-09-26 卡 034）─────────────────────────────────────
  // 按**文件名**操作，不按 id：回收站里同一 id 可能有多份历史副本，用户要还原的是"那一份"。
  guardedHandle('trash:list', () => {
    return { ok: true, items: tasks.listTrash() }
  })

  guardedHandle('trash:restore', (_event, name: string) => {
    return tasks.restoreTrashItem(name)
  })

  guardedHandle('trash:purge', (_event, name: string) => {
    return tasks.purgeTrashItem(name)
  })

  // ── Projects ──────────────────────────────────────────────────────
  guardedHandle('loadProjects', () => {
    return data.parseRegistry()
  })

  // `scanProjectStatus` 通道已删（2026-10-11，卡 20261006-002 E 组死通道）：
  // 渲染层从不调（项目进度走 allProjectProgress）；MCP 侧直接调 `tasks.scanProjectStatus()`，不走 IPC。
  // 函数本体保留（内部 suggestCrossProject / 事件检测在用）。

  guardedHandle('findBlockers', () => {
    // 2026-09-23：getBlockerChains() 现在返回 BlockerSource[]，用 blockedTasks 替代旧 blockers
    return tasks.getBlockerChains().map(c => ({ id: c.id, title: c.title, blockers: (c as any).blockedTasks?.map((t: any) => t.id) || [] }))
  })

  // ── 阻塞 v8：挂旗 / 停摆 / 项目本周（2026-12-05 · 规划备忘 …a7a73999）──
  // 旗与「本周」落 task-data/flags.yaml；停摆是确定性扫描（不调模型、不自动改状态）。
  guardedHandle('blockers:overview', () => {
    try {
      const ov = blockFlags.blockersOverview()
      const cards = blockerWait.cardBlockerRows()
      return {
        ok: ov.ok && cards.ok,
        ...ov,
        ...(cards.error ? { error: [ov.error, cards.error].filter(Boolean).join('；') } : {}),
        cardBlockers: cards.rows,
      }
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e), flags: [], stale: { visible: [], rest: 0, total: 0 } }
    }
  })
  guardedHandle('flags:add', (_e, input?: any) => blockFlags.addFlag(input || {}))
  guardedHandle('flags:close', (_e, id?: string) => blockFlags.closeFlag(String(id || '')))
  guardedHandle('flags:setWeekly', (_e, input?: any) => blockFlags.setWeekly(String(input?.project || ''), String(input?.text || '')))
  // 2026-12-25（筹划 sh-20261223-20lqur）：卡面角标 / 卡详情 / 阻塞页共用同一份“在等谁”。
  guardedHandle('blockers:cards', () => blockerWait.cardWaitingMap())
  guardedHandle('blockers:card', (_e, id?: string) => blockerWait.cardWaiting(String(id || '')))
  guardedHandle('blockers:remove', (_e, input?: any) => blockerWait.removeBlocker(input || {}))

  // ── Plan System ─────────────────────────────────────────────────────
  guardedHandle('createPlan', (_event, fields: any) => {
    try {
      const result = tasks.createPlan(fields)
      return { ok: true, id: result.id }
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  guardedHandle('listPlans', () => {
    return tasks.listPlans()
  })

  guardedHandle('getPlan', (_event, id: string) => {
    return tasks.getPlan(id)
  })

  guardedHandle('decidePlanPoint', (_event, id: string, dpId: string, choice: string) => {
    return tasks.decidePlanPoint(id, dpId, choice)
  })

  // ── Timeout + Progress ──────────────────────────────────────────────
  // `findTimeoutTasks` 通道已删（2026-10-11，卡 20261006-002 E 组）：命名误导（只算“派活→现在”，
  // 与任务文件有没有变**毫无关系**）＋渲染层零调用。函数本体保留给内部 detectEvents 用。

  // “进行中但文件 N 小时没变”= **真**僵尸卡判据（2026-10-11，监控台 P0）。
  // ⚠ 别拿 findTimeoutTasks 当它用 —— 那个只算“派活 → 现在”，与文件有没有变**毫无关系**
  //   （点“进行中”会把 `更新` 刷成当下，agent 每小时回写一次在它眼里照样"超时"）。
  // 通知中心（services/notifier.ts）一直在用同一条判据，这里只是把它**接到界面上**。
  guardedHandle('stalledTasks', (_event, thresholdHours?: number) => {
    return tasks.findStalledTasks(thresholdHours)
  })

  // `getProjectProgress` 通道已删（2026-10-11）：渲染层用下面这条（一次全量，避免 N × 全扫）；
  // 函数本体保留 —— bench-load / e2e-task-fields 直接调它做基准与断言。

  // 一次扫描出全部项目进度：前端原先逐项目调用 = 项目数 × 全量扫描
  guardedHandle('allProjectProgress', () => {
    return tasks.getAllProjectProgress()
  })

  // ── Batch Ops ──────────────────────────────────────────────────────
  guardedHandle('batchEdit', (_event, ids: string[], fields: any) => {
    return tasks.batchEdit(ids, fields)
  })

  guardedHandle('batchArchive', (_event, ids: string[]) => {
    return tasks.batchArchive(ids)
  })

  guardedHandle('batchDelete', (_event, ids: string[]) => {
    return tasks.batchDelete(ids)
  })

  // ── Natural Query ───────────────────────────────────────────────────
  // ── Task metadata（新建/编辑表单的唯一字段来源） ────────────────────
  guardedHandle('taskFieldSpecs', () => data.TASK_FIELD_SPECS)

  guardedHandle('taskEnums', () => ({
    statuses: data.STATUSES,
    priorities: data.PRIORITIES,
  }))

  /** 取某任务的表单值（数组字段转逗号串）。id 为 null 时返回空表单。 */
  guardedHandle('taskFormValues', (_event, id: string | null) => {
    const task = id ? tasks.readTask(id) : null
    return data.taskToFormValues(task)
  })

  guardedHandle('naturalQuery', (_event, q: string, opts?: { includeArchive?: boolean }) => {
    return tasks.parseNaturalQuery(q, opts || {})
  })

  // ── Registry ──────────────────────────────────────────────────────
  // 原 regSave 是 `return { ok: true }` 的空实现：前端拿到成功、实际什么都没写，
  // 属于“假成功”，已移除。新建项目改走 registry:addProject（真写入 + 写前自校验）。
  guardedHandle('registry:addProject', (_event, fields: data.NewProjectFields) => {
    try {
      return data.addProjectToRegistry(fields || { id: '' })
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  /** 项目说明三字段（状态 / 路线图 / 说明）读写 —— 2026-10-22 · 06 单“13 行写回”。
   *  写回走文本块级替换 + 写前自校验，并回传改前旧值供撤销条反推回滚。 */
  guardedHandle('registry:readFields', (_event, id: string) => {
    try {
      return data.readProjectFields(String(id || ''))
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  // ── 项目路径编辑（2026-11-29）：repo / app 单独一组，白名单与校验都是路径规则
  guardedHandle('registry:readPaths', (_event, id: string) => {
    try {
      return data.readProjectPaths(String(id || ''))
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  guardedHandle('registry:updatePaths', (_event, id: string, patch: Record<string, string>) => {
    try {
      return data.updateProjectPaths(String(id || ''), (patch || {}) as any)
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  // 单行写法是刻意的：check-ipc-parity 按 `guardedHandle('name'` 同行扫描，拆行会被判成"未注册"。
  guardedHandle('registry:updateFields', (_event, id: string, patch: Record<string, string>) => {
    try {
      return data.updateProjectFields(String(id || ''), (patch || {}) as any)
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  // ── First run setup ───────────────────────────────────────────────
  guardedHandle('isFirstRun', () => {
    return data.isFirstRun()
  })

  guardedHandle('createFreshSetup', (_event, targetDir: string) => {
    try {
      data.createFreshSetup(targetDir)
      return { ok: true }
    } catch (e: any) {
      return { ok: false, error: String(e.message || e) }
    }
  })

  guardedHandle('importFromPythonTegula', (_event, targetDir: string, pythonDir: string) => {
    try {
      data.importFromPythonTegula(targetDir, pythonDir)
      return { ok: true }
    } catch (e: any) {
      return { ok: false, error: String(e.message || e) }
    }
  })

  /**
   * 目录选择。
   * 必须传父窗口：不传时 Windows 上对话框不置顶，用户点“浏览…”看不到任何变化，
   * 表现得就像按钮坏了。同时加 try/catch —— 对话框异常不应把 IPC 变成静默挂起。
   */
  guardedHandle('browseDirectory', async (event) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      const opts = {
        title: '选择目录',
        properties: ['openDirectory' as const, 'createDirectory' as const],
      }
      const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return result.canceled ? null : result.filePaths[0] ?? null
    } catch (e) {
      console.warn('[browseDirectory]', (e as Error).message)
      return null
    }
  })

  guardedHandle('browseFile', async (event) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender)
      const opts = {
        title: '选择程序',
        properties: ['openFile' as const],
        filters: [
          // 启动台支持的类型（2026-09-22）：bat/cmd 经 cmd.exe、ps1 经 powershell、
          // lnk 交系统 ShellExecute —— 示例配置里就有三个 .bat，此前选不到也跑不起来。
          { name: '可执行 / 脚本 / 快捷方式', extensions: ['exe', 'bat', 'cmd', 'ps1', 'lnk', 'com'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      }
      const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      return result.canceled ? null : result.filePaths[0] ?? null
    } catch (e) {
      console.warn('[browseFile]', (e as Error).message)
      return null
    }
  })

  // ── Activity Log ──────────────────────────────────────────────────
  guardedHandle('loadActivity', (_event, limit = 50) => {
    return data.readActivity(limit)
  })

  // ── Data directory info ───────────────────────────────────────────
  guardedHandle('getDataDir', () => {
    return data.getDataDir()
  })

  guardedHandle('setDataDir', (_event, newDir: string) => {
    try {
      data.setDataDir(newDir)
      return { ok: true, dir: data.getDataDir() }
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  /** 数据目录体检（只读）：判断目标能否迁入、里面已有多少数据 */
  guardedHandle('data:inspect', (_event, dir: string) => {
    try {
      return { ok: true, info: data.inspectDataDir(dir) }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  /**
   * 搬迁数据目录：备份 → 复制 → 切换指针。
   *
   * 关键纪律：
   *  - 用“复制”而非“移动”，源目录原样保留，出问题数据还在
   *  - 备份失败直接中止（没有回滚点的写操作不做）
   *  - 目标已有数据时必须显式 allowExisting，不静默覆盖
   */
  guardedHandle('data:migrate', async (
    _event,
    targetDir: string,
    opts?: { allowExisting?: boolean; skipBackup?: boolean }
  ) => {
    try {
      const from = data.getDataDir()
      const info = data.inspectDataDir(targetDir)

      if (info.isCurrent) return { ok: false, error: '目标就是当前数据目录' }
      if (info.insideCurrent) return { ok: false, error: '目标位于当前数据目录内部，不能迁入' }
      if (!info.empty && !opts?.allowExisting && info.exists) {
        return {
          ok: false,
          error: `目标目录已存在方寸数据（${info.taskCount} 个任务文件），需显式确认才能迁入`,
          needsConfirm: true,
          info,
        }
      }

      // ① 迁移前备份：拿不到回滚点就不动手
      let backupPath: string | null = null
      if (!opts?.skipBackup) {
        const r = await runBackup({ trigger: 'manual', localOnly: true })
        if (!r.ok) {
          return { ok: false, error: `迁移前备份失败，已中止：${r.errors[0] || '未知错误'}` }
        }
        backupPath = r.localPath
      }

      // ② 复制数据
      const migrated = data.migrateDataDir(targetDir, { allowExisting: !!opts?.allowExisting })
      if (!migrated.ok) {
        return { ok: false, error: migrated.errors.join('；'), backupPath, migrated }
      }

      // ③ 切换指针
      data.setDataDir(targetDir)

      return { ok: true, from, to: data.getDataDir(), backupPath, migrated }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  // ── Notes ── 已于 2026-10-06 整块删除（暮雨批：笔记功能可以删）───────────
  // 判据：preload 暴露 + 主进程注册，但**渲染层零调用** —— 界面里从来没有过笔记入口。
  // 通道、`services` 的笔记实现、`tasks` 的笔记导入导出一并删。
  // ⚠ `notes/` 数据目录**不动**：历史笔记文件仍在磁盘上（只是没有界面/通道了）。
  // ⚠ 别误伤：下面 `exportTasks` / `importTasks` 是“导出/导入任务 JSON”（设置页在用）。

  // ── Blocker chains ─────────────────────────────────────────────────
  guardedHandle('getBlockerChains', () => {
    return tasks.getBlockerChains()
  })

  // ── Git 联动（卡 20260925-017，2026-10-06）── 只读 ────────────────────
  // 回答两个问题：① 这张卡存续期间，它所属仓库有哪些提交（按创建~更新+7天的时间窗）；
  // ② 哪些提交信息里提到了本卡 ID（`fix: xxx (#task-20261005-005)` 那类）。
  // 铁律：只读 `git log` —— 不 checkout / 不 fetch / 不写任何仓库、不改任务数据（契约 ③）。
  // 读不到时**显式说明原因**（没归属项目 / 没登记 repo / 不是 git 仓库），不给假数据。
  // ── 实况回流：项目路线文档（2026-10-21 · W1-批次 2）── 只读
  // 读 registry 登记的 repo 里的 README / ROADMAP + 最近动过 docs/ 的提交，
  // **与手写字段并列显示**给用户看真假，绝不覆盖 registry 的手写值。
  // 一天一批（服务侧按 仓库+日期 缓存），不 fetch、不写仓库（铁律同 git:taskCommits）。
  guardedHandle('project:docs', async (_event: any, projectId: string) => {
    const pid = String(projectId || '').trim()
    if (!pid) return { ok: false, repo: '', readme: null, roadmap: null, docsCommits: [], readAt: new Date().toISOString(), cached: false, note: '没指定项目' }
    const proj: any = data.parseRegistry().find((p: any) => p.id === pid)
    if (!proj) return { ok: false, repo: '', readme: null, roadmap: null, docsCommits: [], readAt: new Date().toISOString(), cached: false, note: `registry 里没有项目“${pid}”` }
    // projectHints：让 repoDocs 能在 Hermes 里匹配同名 skill（如 `sitian-development`）。
    // 2026-11-16：那些 skill 里有 60+ 条铁律，不在仓库里 —— 不读就等于没看见项目的宪法。
    return repoDocs.readProjectDocs(String(proj.repo || ''), {
      projectHints: [String(proj.id || ''), String(proj.name || '')],
    })
  })

  // ── 方寸自仓启动同步状态（2026-10-21 · W1-1C）── 只读状态
  // “远端推一笔 → 重启就跟上”是自动的；这里**只报状态**，刻意不提供"立即同步"按钮
  // （用户零动作原则：自动就够，多一个按钮就多一处要维护的失败面）。
  guardedHandle('sync:selfStatus', () => selfSync.getSelfSyncStatus())

  guardedHandle('git:taskCommits', async (_event: any, taskId: string) => {
    try {
      const task = tasks.readTask(taskId)
      if (!task) return { ok: false, error: '任务不存在' }
      const pRaw = (task.fm as any).project
      const pid = Array.isArray(pRaw) ? String(pRaw[0] || '') : String(pRaw || '')
      if (!pid) return { ok: true, repo: '', commits: [], mentioned: [], note: '这张卡没有归属项目，定位不到仓库' }
      const proj: any = data.parseRegistry().find((p: any) => p.id === pid)
      const repo = String(proj?.repo || '')
      if (!repo) {
        return { ok: true, repo: '', commits: [], mentioned: [],
          note: `项目“${proj?.name || pid}”没登记工作目录，定位不到仓库` }
      }
      if (!(await gitLink.isGitRepo(repo))) {
        return { ok: true, repo, commits: [], mentioned: [],
          note: '这个工作目录不是 git 仓库（或本机此刻读不到 git）—— 方寸没法替它编提交记录' }
      }
      const since = gitLink.toIso((task.fm as any).created)
      const until = gitLink.toIso((task.fm as any).updated, 7)
      return {
        ok: true, repo, since, until,
        commits: await gitLink.repoCommitsBetween(repo, since, until),
        mentioned: await gitLink.commitsMentioning(repo, taskId),
      }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // ── Task Import/Export ────────────────────────────────────────────
  guardedHandle('exportTasks', () => {
    return tasks.exportTasks()
  })

  // 2026-12-13（审计：导出落盘没人验）：加系统保存框，用户自己选目录；取消不算失败。
  guardedHandle('exportTasksSave', async () => {
    const r = tasks.exportTasks()
    if (!r.ok || !Array.isArray(r.data)) return { ok: false, error: r.error || '导出失败' }
    const defaultPath = path.join(app.getPath('downloads'), `fangcun-tasks-${new Date().toISOString().slice(0, 10)}.json`)
    const opts = {
      title: '导出任务 JSON',
      defaultPath,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    }
    const win = BrowserWindow.getFocusedWindow()
    const picked = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    try {
      fs.writeFileSync(picked.filePath, JSON.stringify(r.data, null, 2), 'utf-8')
      return { ok: true, path: picked.filePath, count: r.count || r.data.length }
    } catch (e: any) {
      return { ok: false, error: '写入失败：' + (e?.message || e) }
    }
  })

  guardedHandle('importTasks', (_event, data: any[]) => {
    return tasks.importTasks(data)
  })

  // ── Roadmap + Suggestions ─────────────────────────────────────────
  guardedHandle('aggregateRoadmap', (_event, projectId?: string) => {
    return tasks.aggregateRoadmap(projectId)
  })

  guardedHandle('suggestActions', (_event, projectId: string) => {
    return tasks.suggestActions(projectId)
  })

  guardedHandle('suggestCrossProject', () => {
    return tasks.suggestCrossProject()
  })

  guardedHandle('copyTask', (_event, id: string) => {
    return tasks.copyTask(id)
  })

  guardedHandle('getRoadmapTrend', (_event, days?: number) => {
    return tasks.getRoadmapTrend(days)
  })

  guardedHandle('detectParallelOpportunities', () => {
    return tasks.detectParallelOpportunities()
  })

  guardedHandle('suggestMilestones', () => {
    return tasks.suggestMilestones()
  })

  guardedHandle('detectEvents', (_event, eventType: string) => {
    return tasks.detectEvents(eventType)
  })

  // ── Notifications（通知中心） ─────────────────────────────────────
  guardedHandle('notifications:list', (_event, filter?: { unreadOnly?: boolean }) => {
    return notificationsService.listNotifications(filter)
  })

  guardedHandle('notifications:unreadCount', () => {
    return notificationsService.getUnreadCount()
  })

  guardedHandle('notifications:markRead', (_event, id: string) => {
    return notificationsService.markRead(id)
  })

  guardedHandle('notifications:markAllRead', () => {
    return notificationsService.markAllRead()
  })

  guardedHandle('notifications:delete', (_event, id: string) => {
    return notificationsService.deleteNotification(id)
  })

  guardedHandle('notifications:clear', () => {
    return notificationsService.clearAll()
  })

  guardedHandle('notifications:scan', () => {
    return notifierService.scanOnce()
  })

  // ── 2026-10-01 P0-4：扫描器状态可见 ────────────────────────────────
  // 此前 getScannerStatus() 没有通道：“扫描器停摆”与“扫不到事件”在界面上长得
  // 一模一样，用户只能得出通知中心是坏的。面板页脚显示“上次扫描 / 运行中”。
  guardedHandle('notifications:scannerStatus', () => {
    return notifierService.getScannerStatus()
  })

  // ── 2026-10-01 P0-5：被静音的提醒要看得见、能恢复 ──────────────────────
  // 删过一条通知 = 静音（7 天 TTL）。此前 listMuted/unmuteAll 三个文件里零命中：
  // 点过 🗑 的提醒在 7 天内彻底消失且用户不知情。
  guardedHandle('notifications:listMuted', () => {
    return notificationsService.listMuted()
  })

  guardedHandle('notifications:unmuteAll', () => {
    return notificationsService.unmuteAll()
  })

  guardedHandle('cronCheck', () => {
    return tasks.cronCheck()
  })

  // ── Services / Workbench ──────────────────────────────────────────
  // `scanServices` 通道已删（2026-10-11，卡 20261006-002 E 组）：渲染层零调用；
  // MCP 侧直接调 `services.scanServices()` 函数。函数本体保留。

  // ── Launchpad ─────────────────────────────────────────────────────
  // ── Policies（方针区）──────────────────────────────────────────────
  guardedHandle('policy:get', (_event, projectId: string) => {
    try { return { ok: true, policy: policies.getPolicy(projectId) } }
    catch (e: any) { return { ok: false, error: e.message } }
  })

  /**
   * 从项目仓库的 README 起草「使命」（2026-11-14 · 长 Loop P1-2）。
   *
   * 存在的理由：14 个项目里 7 个的使命是空的，而它们**大多在 README 里写清了**
   * —— 病根是"方寸从没去读项目现实"。这里把 README 里那句话捞出来当草稿，
   * 人点一下才填进弹窗（**不自动保存**）。
   *
   * ⚠ 只读 README 一个文件：不 spawn git、不碰网络（与 `policy:drift` 那类要 spawn 的分开）。
   * ⚠ 审批：这是**读**操作，不违反契约③「方寸对项目 repo 只读」（读正是允许的）。
   */
  guardedHandle('policy:missionDraft', (_event, projectId: string) => {
    try {
      const proj = (data.parseRegistry() || []).find((p: any) => p.id === projectId)
      if (!proj) return { ok: false, error: '没有这个项目：' + projectId }
      const repo = String((proj as any).repo || '')
      const got = readReadmeOf(repo)
      const d = draftMissionFromReadme(projectId, got ? got.md : '', {
        sourceFile: got ? got.sourceFile : '',
        fallbackTitle: String((proj as any).name || ''),
      })
      return { ok: true, draft: d }
    } catch (e: any) { return { ok: false, error: e.message } }
  })

  guardedHandle('policy:save', (_event, p: any) => {
    try { return policies.savePolicy(p) }
    catch (e: any) { return { ok: false, error: e.message } }
  })

  /** 结构地图落地（2026-11-21）：界面「签字并应用」与 MCP `smap_apply` 共用同一份 service */
  guardedHandle('smap:apply', (_event, taskId: string) => {
    try { return applySmapFromTask(String(taskId || '')) }
    catch (e: any) { return { ok: false, error: e?.message || String(e) } }
  })

  /**
   * 结构地图「结构大改」批量判定（2026-11-08）：渲染层把 [{project, repo, since}] 传进来，
   * 主进程问 git（带 10 分钟缓存），返回每个项目的 stale + 理由。
   * 为什么批量：一次 IPC 走完，不在渲染层串 12 个往返。
   *
   * ⚠ 2026-11-17：这条通道此前用**同步** spawn git —— 16 个项目 × 5 次 ≈ **4.7 秒**，
   *   且在主进程里同步跑，事件循环整个冻住。暮雨报的「刷新要 5000ms 以上」「点记忆页
   *   几乎整个方寸卡死，狂点好几下才进去」都是它：冻住期间所有 IPC 只能排队。
   *   现在走 `structureDriftAllAsync`（异步 runGit + 并发 4），判定口径未变。
   *   别改回同步版 —— `e2e-structure-drift.cjs` 有断言钉住"产品路径不许同步 spawn git"。
   */
  guardedHandle('policy:driftAll', async (_event, items: any[]) => {
    try {
      const { structureDriftAllAsync } = require('./services/structureDrift')
      const rows = await structureDriftAllAsync(Array.isArray(items) ? items : [])
      return { ok: true, rows }
    } catch (e: any) { return { ok: false, error: e.message, rows: [] } }
  })

  guardedHandle('policy:text', (_event, projectId: string) => {
    try {
      const p = policies.getPolicy(projectId)
      return p ? { ok: true, text: policies.policyToText(p) } : { ok: false, error: '方针卡不存在' }
    } catch (e: any) { return { ok: false, error: e.message } }
  })

  // 根基拷问（2026-11-28）：只读生成 5 个带证据的问题，不写盘
  guardedHandle('interrogate:project', (_event, projectId: string) => {
    return rootInterrogation.interrogateProject(projectId)
  })

  // ── 在途一屏（Q2 · 立项契约 ② 验收线之①）──────────────────────────────
  // 只读聚合：读各 repo 的 `立项契约.md` + 任务卡 + 执行日志 + git 提交时间。
  // 方寸**不写任何项目仓库**；"打开 repo"只收 projectId（路径由主进程从 registry 取），不放任意路径。
  // 2026-10-11 用户：“每次进在途一屏都要卡一下”。真因是**逐项目同步 spawn git**
  //（8 个项目 × 2 条命令 = 0.5–3s 整段阻塞）。现在先并发预热缓存再走原来的同步聚合 ——
  // 命令/缓存键/TTL/失败语义一条没改，只是把等待从"串行阻塞"换成"并发等待"。
  guardedHandle('trip:board', async () => {
    try {
      await tripBoard.warmBoardGit()
      return { ok: true, ...tripBoard.buildTripBoard() }
    } catch (e: any) { return { ok: false, error: e.message } }
  })

  // ── 随问（2026-10-22 · 施工单包 03 任务一）：结构化查询，零 LLM ──────────
  // 成本红线写在这里：这条通道**永远不调模型**。模糊问题由界面明确告知"这条得靠 AI"，
  // 要不要花那个 token 由用户点头（AI 只进“模糊问答”“批次出单”两处）。
  guardedHandle('ask:presets', () => {
    return { presets: ask.ASK_PRESETS, projects: ask.askProjectOptions() }
  })

  guardedHandle('ask:query', async (_event, q: string) => {
    try {
      // 与 trip:board 同一条预热：逐项目**同步** spawn git 会把整段卡住 0.5–3s
      await tripBoard.warmBoardGit()
      return { ok: true, ...ask.answer(String(q || '')) }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // ── agent 上下文包（2026-10-22 · b 版落地物）：把项目现状拼成一段可粘贴的 Markdown ──
  guardedHandle('context:pack', (_event, projectId: string, opts?: any) => {
    try {
      return contextPack.buildContextPack(String(projectId || ''), opts || {})
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('context:packFile', (_event, projectId: string) => {
    try {
      return contextPack.writeContextPackFile(String(projectId || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // ── 发送给 DSH（2026-11-17 · 暮雨：「管子现在就做，它是其他一切的前提」）──────
  // ⚠ 文案口径：UI 上是「发送给 DSH」。暮雨 2026-11-17：「🧠 派给 DSH 按钮太丑了，
  //   改成『发送给DSH』都能让人看懂」。通道名 `context:dispatchDsh` 是内部标识，沿用旧名。
  // 只落一份派单文件；**不 spawn DSH、不碰 DSH 配置** —— 那是插件在自己的进程里做的。
  // 方寸连 DSH 装没装都只是只读探测（`services/dshPlugin.ts`），不能在主进程里去启动它。
  //
  // 2026-11-17 暮雨定案：「以后可以直接在 DSH 里派活**做规划**」→ 加 `kind` 参数。
  // 老调用方不传 = `work`，行为与 0.6.0 完全一致（零破坏）。
  guardedHandle('context:dispatchDsh', async (_event, projectId: string, kind?: string, opts?: any) => {
    try {
      // 2026-11-24（暮雨第 8 条）：先把"消费方在不在场"探出来，再写派单 ——
      // 探测不做，返回的话就只能说"已排队，不知道有没有人取"。
      const consumer = await safeProbeConsumer()
      return contextPack.dispatchToDsh(String(projectId || ''), kind, Date.now(), consumer, opts)
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // 带任务书的派单（2026-11-20 · D-150）：文档拆卡 / 出单改成 DSH 派单，
  // 不再调方寸自己的模型（llm:docToDrafts / llm:planBatch 已删）。
  // 任务书由界面固定生成，不是 agent 传的自由文本；冷却/清理与上面同一条链路。
  guardedHandle('context:dispatchMessage', async (_event, projectId: string, kind: string, message: string, logId?: string, opts?: any) => {
    try {
      const consumer = await safeProbeConsumer()
      // logId 只用于「派单成功后把这条日志标进行中」（2026-11-24 暮雨第 1 条）。
      // 老调用方不传 = 与之前逐字一致（零破坏）。
      // opts.allowDirty 只是旧参数（2026-12-02 起脏工作区在安全闸里一律放行，不再需要界面确认）。
      // 2026-12-08（卡 1207-1）：`opts.receipt` 带上「这一单为哪一阶段派的」——
      // 只有规划页的阶段派单会传；项目级派单不传，回执索引里那两格就是空。
      return contextPack.dispatchMessageToDsh(
        String(projectId || ''), kind, String(message || ''), Date.now(), consumer, String(logId || ''), opts,
        (opts && opts.receipt) || undefined,
      )
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // ── DSH 派单总闸（2026-11-21 · 卡 `…闸要下在-e4264e6c`）──────────────────
  // 真源 = `<数据根>/.dispatch-dsh/dispatch-settings.json`。设置页四项、写侧闸门、
  // 插件消费端、health.dispatch 全读这一份 —— 不许任何一处再自己算一个数。
  // 默认 `enabled:false`：没被用户显式打开之前，三个入口全置灰，任何路径都开不出会话。

  /**
   * 还在队列里、**没人取走**的派单（2026-12-03 · 暮雨：「日志本身也没有任何标记，
   * 鬼知道到底派出去没有？」）。
   *
   * 状态源 = `.dispatch-dsh/` 里的文件本身（消费方取走即删除），所以它不会过期、
   * 不需要另存一份 pending 表。读失败返回 ok:false + 空数组 —— 不假装"没有排队"。
   */
  guardedHandle('dispatch:pending', () => {
    try {
      const items = listPendingDispatches()
      // 2026-12-05（卡 `派单反馈两处收口…9193a800`）：每次读队列时对比上一次快照 ——
      // 上次还在、这次没了、且不是被拒收（rejected/）的派单 = 被 DSH 插件取走建会话了。
      // 这时才把对应日志从「待处理」标成「进行中」（12-03 定的"没人取不许标"仍然成立：
      // queued 那一刻不标，真被取走才标）。
      // ⚠ 这是唯一每隔几秒就在跑、又正好能看到队列变化的位置；首次调用只建快照、不标记。
      const taken = observePendingTakeover(
        items.map((i) => ({ file: i.file, logId: i.logId })),
        rejectedNames(contextPack.dispatchDir()),
      )
      for (const logId of taken) {
        // 2026-12-06：与主进程看门狗共用同一个守卫（只标 active，不重开已完成）
        markTakenLogRunning(logId)
      }
      return { ok: true, items }
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e), items: [] }
    }
  })

  /**
   * 撤回队列里一份还没被 DSH 取走的派单（2026-12-16 · 用户：“在队列里不能撤回，
   * 属于设计失误”）。
   *
   * 只删文件，不碰已在跑的 DSH 会话；成功时登记 `notePrunedDispatch`，否则
   * dispatch:pending 的观察器 / 主进程看门狗会把这次“方寸自己撤回”当成被取走，
   * 把对应日志误标“进行中”。
   */
  guardedHandle('dispatch:cancel', (_event, file?: string) => {
    try {
      const r = cancelPendingDispatch(String(file || ''))
      if (r.ok && r.file) notePrunedDispatch(r.file)
      return r
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) }
    }
  })

  guardedHandle('dispatch:settings', () => {
    try {
      return { ok: true, ...buildDispatchHealth() }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('dispatch:settingsSet', (_event, patch: Record<string, unknown>) => {
    try {
      return writeDispatchSettings(patch)
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  /**
   * 派单回执（2026-12-08 · 卡 `1207-1-派单回执…478e07a6`）。
   *
   * 「派完之后那个阶段到底做成什么样」—— 规划页每个阶段行据此显示
   * 「上次派单 MM-DD · 结论：…」。**只读**：只读 audit / 索引 / 会话存档，
   * 一个字节都不写会话目录（缓存写在 `.dispatch-dsh/receipts-cache.json`）。
   */
  guardedHandle('dispatch:receipts', async (_event, projectId?: string) => {
    try {
      const r = await receipts.receiptsOfProjectDetailed(String(projectId || ''))
      // `truncated` 必须带出去：界面要能说「只算了最近 N 单」，不许静默截断。
      return { ok: true, rows: r.rows, total: r.total, truncated: r.truncated }
    } catch (e: any) {
      // 读不到 ≠ 没派过：把原因带出去，界面据此写「读不到」，不写 0
      return { ok: false, error: e?.message || String(e), rows: [], total: 0, truncated: false }
    }
  })

  /**
   * “这条日志以前派过几次”（2026-12-14 · 用户报“重复派单没确认”）。
   *
   * 只读：读回执索引 + audit + 最近一次被接单的会话存档。不解历史会话（毫秒级）——
   * 它是“发送给 DSH”按钮按下前的**一问**，不能为了确认让按钮转几秒。
   * 读不到就把原因带出去：界面据此说“读不到，无法判断是不是重复”，不许静默当没派过。
   */
  guardedHandle('dispatch:logPrior', (_event, logId?: string) => {
    try {
      const r = receipts.priorOfLog(String(logId || ''))
      return { ok: true, count: r.count, last: r.last, lastAccepted: r.lastAccepted }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e), count: 0, last: null, lastAccepted: null }
    }
  })

  /**
   * 定位一次派单会话的存档（2026-12-14 · 重复派单的“去人工排查”出口）。
   *
   * DSH 没有会话深链（`app.asar/lib/main.js:27401` 只认 `dsh://open`），所以这里只能
   * 在资源管理器里指出 `~/.dsh/sessions/<workspace>/<sessionId>/session.v4.jsonl.zstd`，
   * 让用户带着会话 id 去 DSH 的会话列表里搜。**只定位，不开任何会话。**
   */
  guardedHandle('dispatch:revealSession', (_event, sessionId?: string) => {
    const sid = String(sessionId || '').trim()
    if (!sid) return { ok: false, error: '没有会话 id' }
    const f = receipts.findSessionFile(sid)
    if (!f) return { ok: false, error: '找不到这次会话的存档（可能已被清理）' }
    try {
      shell.showItemInFolder(f)
      return { ok: true, path: f }
    } catch (e: any) {
      return { ok: false, error: `定位失败：${e?.message || e}` }
    }
  })

  // ── 开工简报（2026-11-16 · 治病①「没有记忆」的入口）─────────────────────
  // 卡 `最高优先级ai-施工的五种病…` 的验收线：跑一轮新入口，agent 必须能答对
  // 「上次做到哪 / 这次先做什么 / 有哪些规矩别犯」，且输出 <= 8KB。
  // 口径真源是 `scripts/brief.py`（这里只跑它，不重算 —— 两份口径迟早分叉）。
  guardedHandle('brief:get', async (_event, projectId: string) => {
    try {
      return await brief.buildBrief(String(projectId || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('brief:write', async (_event, projectId: string) => {
    try {
      return await brief.writeBriefFile(String(projectId || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // ── 随纠（2026-10-22 · 施工单包 03 任务二）：一句话改项目方向，决策卡自动留痕 ──
  // 只认三种固定句式（不调模型、不猜）：见 services/correct.ts 头部。认不出就明说认不出。
  guardedHandle('correct:preview', (_event, text: string, projectId?: string) => {
    try {
      return correct.parseCorrection(String(text || ''), projectId ? String(projectId) : undefined)
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('correct:apply', (_event, text: string, projectId?: string) => {
    try {
      return correct.applyCorrection(String(text || ''), projectId ? String(projectId) : undefined)
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('correct:undo', (_event, args: any) => {
    try {
      return correct.undoCorrection(args || {})
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('trip:contractText', (_event, projectId: string) => {
    try {
      const repo = tripBoard.repoOfProject(projectId)
      if (!repo) return { ok: false, error: '该项目在 registry 里没有登记仓库路径' }
      const c = tripBoard.readContractFile(repo)
      if (c.exists) {
        return { ok: true, exists: true, text: fs.readFileSync(c.path, 'utf-8'), path: c.path, repo }
      }
      // 没有契约 → 给一份骨架（纯文本，落盘由用户自己做）
      return { ok: true, exists: false, text: tripBoard.contractTemplate(projectId), path: c.path, repo }
    } catch (e: any) { return { ok: false, error: e.message } }
  })

  // 移除项目登记（2026-10-05 用户：“项目页签里似乎没有添加和删除项目的入口”）。
  // **只动 registry.yaml 的那一段文本块** —— 任务卡 / 方针卡 / 项目仓库一个字节都不碰；
  // 删掉登记后该项目下的卡会变成“未归属项目”（卡还在）。写前自校验在 data 层。
  guardedHandle('registry:removeProject', (_event, id: string) => {
    try { return data.removeProjectFromRegistry(id) }
    catch (e: any) { return { ok: false, error: e.message } }
  })

  // 在项目文件夹里**创建**“立项契约.md”（2026-10-05 用户：让方寸直接写，弹窗确认即可）。
  // 只建不覆盖：文件已存在一律拒绝；只写固定文件名 + 固定模板，不接任意路径/内容。
  guardedHandle('trip:initContract', (_event, projectId: string) => {
    try { return tripBoard.initContractFile(projectId) }
    catch (e: any) { return { ok: false, error: e.message } }
  })

  guardedHandle('trip:openRepo', async (_event, projectId: string) => {
    try {
      const repo = tripBoard.repoOfProject(projectId)
      if (!repo) return { ok: false, error: '该项目在 registry 里没有登记仓库路径', repo: '' }
      if (!fs.existsSync(repo)) return { ok: false, error: `目录不存在：${repo}`, repo }
      const err = await shell.openPath(repo)
      return err ? { ok: false, error: err, repo } : { ok: true, repo }
    } catch (e: any) { return { ok: false, error: e.message, repo: '' } }
  })

  guardedHandle('launchpad:loadApps', () => {
    return launchpad.loadApps()
  })

  guardedHandle('launchpad:addApp', (_event, app: any) => {
    return launchpad.addApp(app)
  })

  guardedHandle('launchpad:updateApp', (_event, id: string, updates: any) => {
    return launchpad.updateApp(id, updates)
  })

  guardedHandle('launchpad:removeApp', (_event, id: string) => {
    return launchpad.removeApp(id)
  })

  guardedHandle('launchpad:launchApp', async (_event, appConfig: any) => {
    // 这一层兜住执行器的抛出：抛出去只会让渲染层拿到一个没有信息的 rejected promise，
    // 用户看到的是"点了没反应"。改成返回 {ok:false,message} —— 至少界面上有一句话。
    try {
      return await launchpad.launchApp(appConfig)
    } catch (e: any) {
      appLog.error('launchpad', '启动通道异常', e?.stack || e)
      return { ok: false, message: `启动失败: ${e?.message || e}` }
    }
  })

  guardedHandle('launchpad:openFolder', (_event, folderPath: string) => {
    return launchpad.openFolder(folderPath)
  })

  guardedHandle('launchpad:openUrl', (_event, url: string) => {
    return launchpad.openUrl(url)
  })

  guardedHandle('launchpad:getConfigPath', () => {
    return launchpad.getAppConfigPath()
  })

  // ── Todos ──────────────────────────────────────────────────────────
  guardedHandle('todos:list', (_event, filter?) => {
    return todosService.listTodos(filter)
  })

  guardedHandle('todos:create', (_event: any, title: string, priority?: string, due?: string, project?: string, fromLog?: string, dueTime?: string) => {
    try {
      const todo = todosService.createTodo(title, priority as any, due, project, fromLog, dueTime)
      return { ok: true, todo }
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  guardedHandle('todos:update', (_event: any, id: string, updates: any) => {
    try {
      const todo = todosService.updateTodo(id, updates)
      return { ok: !!todo, todo }
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  guardedHandle('todos:toggle', (_event: any, id: string) => {
    const todo = todosService.toggleTodo(id)
    return { ok: !!todo, todo }
  })

  guardedHandle('todos:delete', (_event: any, id: string) => {
    const ok = todosService.deleteTodo(id)
    return { ok }
  })

  // 待办数据健康度（2026-09-26 卡 033）：坏文件被隔离后要让界面看得见，
  // 否则用户只会看到"待办空了"而不知道发生过什么。
  guardedHandle('todos:health', () => {
    return todosService.todosHealth()
  })

  // ── 想法（2026-12-23 按用户签收的筹划重做）─────────────────────────────
  // 一级“想法”页：速记 + 列表；状态 刚记下 / 筹划中 / 有稿待签收 / 丢弃。
  // 发起筹划 → DSH 筹划面板；出稿自动回写；方寸签收。不自动立项、不建卡、不自动派活。
  guardedHandle('ideas:list', (_event, filter?: any) => {
    try {
      return ideasService.listIdeas(filter || undefined)
    } catch (e: any) {
      return []
    }
  })

  guardedHandle('ideas:summary', () => {
    try {
      return ideasService.ideasSummary()
    } catch {
      return { 刚记下: 0, 筹划中: 0, 有稿待签收: 0, 已签收: 0, 丢弃: 0 }
    }
  })

  guardedHandle('ideas:add', (_event, text: string, opts?: any) => {
    try {
      return ideasService.addIdea(String(text ?? ''), opts && typeof opts === 'object' ? opts : undefined)
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:updateText', (_event, id: string, text: string) => {
    try {
      return ideasService.updateIdeaText(String(id || ''), String(text ?? ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:setProject', (_event, id: string, project: string) => {
    try {
      return ideasService.setIdeaProject(String(id || ''), String(project || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:startShape', (_event, id: string) => {
    try {
      return ideasService.startIdeaShape(String(id || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:planResult', (_event, id: string, ok: boolean, error?: string) => {
    try {
      return ideasService.noteIdeaPlanResult(String(id || ''), !!ok, error === undefined ? '' : String(error))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:sign', (_event, id: string) => {
    try {
      return ideasService.signIdea(String(id || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:shape', (_event, id: string) => {
    try {
      return ideasService.readIdeaShape(String(id || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:discard', (_event, id: string) => {
    try {
      return ideasService.discardIdea(String(id || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:delete', (_event, id: string) => {
    try {
      return ideasService.deleteIdea(String(id || ''))
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:restore', (_event, idea: any) => {
    try {
      return ideasService.restoreIdea(idea)
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('ideas:health', () => {
    return ideasService.ideasHealth()
  })

  // ── Logs ────────────────────────────────────────────────────────────
  // 卡 037 右键菜单：置顶与改归属都不受“非 active 不可编辑”守卫限制（视图/归类属性）
  guardedHandle('logs:setPinned', (_event, id: string, pinned: boolean) => {
    return logsService.setLogPinned(String(id || ''), !!pinned)
  })
  guardedHandle('logs:setProject', (_event, id: string, project: string) => {
    return logsService.setLogProject(String(id || ''), String(project || ''))
  })
  guardedHandle('todos:setPinned', (_event, id: string, pinned: boolean) => {
    const t = todosService.setTodoPinned(String(id || ''), !!pinned)
    return t ? { ok: true, data: t } : { ok: false, error: '待办不存在' }
  })

  guardedHandle('logs:list', (_event, filter?) => {
    return logsService.listLogs(filter)
  })

  /** 反向索引：任务详情面板展示该任务的关联日志 */
  guardedHandle('logs:forTask', (_event, taskId: string) => {
    return logsService.logsForTask(taskId)
  })

  guardedHandle('logs:get', (_event, id: string) => {
    return logsService.getLog(id)
  })

  guardedHandle('logs:create', (_event, title: string, project: string, content: string, taskId?: string, extra?: { sessionId?: string; agentName?: string; prevAgentName?: string; logDate?: string; taskIds?: string[]; nextSteps?: string; continueFrom?: string; priority?: string; fromTodo?: string; fromShape?: string }) => {
    return logsService.createLog(title, project, content, taskId, extra)
  })

  guardedHandle('logs:update', (_event, id: string, updates: any) => {
    return logsService.updateLog(id, updates)
  })

  guardedHandle('logs:versions', (_event, id: string) => {
    return logsService.listLogVersions(String(id || ''))
  })
  // 逐版预览 / 恢复（2026-10-18 卡 001）：从"只能退一步"扩到"能挑版本"。
  guardedHandle('logs:versionGet', (_event, id: string, file: string) => {
    return logsService.getLogVersion(String(id || ''), String(file || ''))
  })
  guardedHandle('logs:restoreVersion', (_event, id: string, file: string) => {
    return logsService.restoreLogVersion(String(id || ''), String(file || ''))
  })

  guardedHandle('logs:complete', (_event, id: string, retainDays: number | null, note?: string) => {
    return logsService.completeLog(id, retainDays, note)
  })

  guardedHandle('logs:archive', (_event, id: string, note?: string) => {
    return logsService.archiveLog(id, note)
  })

  // 2026-09-28 用户第 2 条：“进行中”只能手动开关，且可撤销。
  // 这是 running 的**唯一写入路径**（创建/完成/归档只会关掉它）。
  guardedHandle('logs:setRunning', (_event, id: string, running: boolean) => {
    return logsService.setLogRunning(String(id || ''), !!running)
  })

  // 撤销完成 / 撤销归档，退回“待处理”。**不等于“进行中”** —— 要不要进行中由用户另外开。
  guardedHandle('logs:reopen', (_event, id: string) => {
    return logsService.reopenLog(id)
  })

  // 主日志 + 附属日志（2026-10-30 暮雨第 4 条）：绑定落盘，一键全进行中 / 全完成。
  guardedHandle('logs:setAttached', (_event, mainId: string, ids: any) => {
    return logsService.setLogAttached(String(mainId || ''), Array.isArray(ids) ? ids.map((x: any) => String(x || '')) : [])
  })
  guardedHandle('logs:groupRunning', (_event, mainId: string, running: boolean) => {
    return logsService.setLogGroupRunning(String(mainId || ''), !!running)
  })
  guardedHandle('logs:groupComplete', (_event, mainId: string, retainDays: number | null, note?: string) => {
    return logsService.completeLogGroup(String(mainId || ''), retainDays, note)
  })

  // 状态快照 / 还原（2026-10-30 暮雨第 5 条）：撤销要回到点之前那一格，
  // 而不是统一退回“待处理”（那会把用户手动标的“进行中”吃掉）。
  guardedHandle('logs:stateSnapshot', (_event, id: string) => {
    return logsService.logStateSnapshot(String(id || ''))
  })
  guardedHandle('logs:restoreState', (_event, id: string, snap: any) => {
    return logsService.restoreLogState(String(id || ''), snap)
  })

  guardedHandle('logs:destroy', (_event, id: string) => {
    return logsService.destroyLog(id)
  })

  guardedHandle('logs:inject', (_event, id: string) => {
    return logsService.injectLog(id)
  })

  // 多条日志 → 一份开工单（2026-10-29 暮雨第 6 条：“主日志带多条副日志一起灌入”）。
  // 与 MCP `inject_logs` 共用 services/logs.injectLogs —— 两处各拼一次必然分叉。
  guardedHandle('logs:injectMany', (_event, ids: any) => {
    return logsService.injectLogs(Array.isArray(ids) ? ids.map((x: any) => String(x || '')) : [])
  })

  // ── 附件（2026-10-01 用户第 1 条 → 卡 036）：日志 ↔ 文件的唯一入口 ──────
  // 选文件在这里做（要用 BrowserWindow 的模态对话框），复制/挂载逻辑全在 logs.ts，
  // 渲染层只管拿到更新后的 entry。文件**复制**进数据目录，源文件不动。
  //
  // 2026-10-25（暮雨第 4 / 7 条）加了两个入口，解决两件事：
  //   ① “新建日志时必须先创建才能挂附件”—— 现在可以先选文件（`logs:pickFiles` 只拿路径，
  //      不落盘），等日志存好再带着路径调 `logs:attachFiles(logId, sources)` 一次挂上；
  //   ② “附件能不能粘贴图片”—— 剪贴板里只有 blob 没有路径（Electron 44 起 `File.path`
  //      也已移除），所以另走 `logs:attachData`：字节进主进程，校验与写盘全在 logs.ts。
  guardedHandle('logs:pickFiles', async () => {
    const picked = await pickFilesForAttach('选择要关联到这条日志的文件（截图 / 分析报告）')
    if (picked.canceled || !picked.filePaths.length) return { ok: false, error: 'canceled', paths: [] }
    return { ok: true, paths: picked.filePaths }
  })

  guardedHandle('logs:attachFiles', async (_event, logId: string, sources?: string[]) => {
    // sources 有值 = 调用方已经选好了（新建态暂存的那批），不再弹第二次框
    let paths = (Array.isArray(sources) ? sources : []).map((s) => String(s || '')).filter(Boolean)
    if (!paths.length) {
      const picked = await pickFilesForAttach('选择要关联到这条日志的文件（截图 / 分析报告）')
      if (picked.canceled || !picked.filePaths.length) return { ok: false, error: 'canceled' }
      paths = picked.filePaths
    }
    const r = logsService.addAttachments(String(logId || ''), paths)
    if (r.ok) appLog.info('logs', `日志 ${logId} 新增附件 ${paths.length} 个`)
    return r
  })

  // 粘贴图片：只收 data URL（字节由渲染层从剪贴板读出来），校验/落盘在 logs.ts
  guardedHandle('logs:attachData', (_event, logId: string, items: any) => {
    const r = logsService.addAttachmentsFromData(String(logId || ''), Array.isArray(items) ? items : [])
    if (r.ok) appLog.info('logs', `日志 ${logId} 粘贴附件 ${r.added ?? 0} 个`)
    return r
  })

  // 解除关联（文件留在磁盘上，见 detachAttachment 注释）
  guardedHandle('logs:detachAttachment', (_event, logId: string, rel: string) =>
    logsService.detachAttachment(String(logId || ''), String(rel || '')))

  // ── 规划附件（2026-12-06 · 卡 51fab4c5）────────────────────────────
  // 与日志附件**分开**：日志是用户私人笔记本，规划附件混进去会污染日志。
  // 三条入口（选择 / 拖入 / 粘贴）全走这里；落盘与路径安全只在 services/planAttachments 一处判。
  guardedHandle('planAttachment:pick', async (_event, planId: string) => {
    const picked = await pickFilesForAttach('选择要放进这次规划的附件（截图 / 报告 / 参考文件）')
    if (picked.canceled || !picked.filePaths.length) return { ok: false, error: 'canceled', items: [] }
    const r = planAttachments.copyPlanAttachments(String(planId || ''), picked.filePaths)
    if (r.added) appLog.info('plan', `规划附件 ${planId} 新增 ${r.added} 个`)
    return r
  })
  guardedHandle('planAttachment:copy', (_event, planId: string, sources?: string[]) => {
    const r = planAttachments.copyPlanAttachments(String(planId || ''), Array.isArray(sources) ? sources : [])
    if (r.added) appLog.info('plan', `规划附件 ${planId} 新增 ${r.added} 个`)
    return r
  })
  guardedHandle('planAttachment:paste', (_event, planId: string, items: any) => {
    const r = planAttachments.copyPlanAttachmentData(String(planId || ''), Array.isArray(items) ? items : [])
    if (r.added) appLog.info('plan', `规划附件 ${planId} 粘贴 ${r.added} 个`)
    return r
  })
  guardedHandle('planAttachment:list', (_event, planId: string, rels?: string[]) => ({
    ok: true, items: planAttachments.listPlanAttachments(String(planId || ''), Array.isArray(rels) ? rels : undefined),
  }))
  guardedHandle('planAttachment:remove', (_event, planId: string, rel: string) =>
    planAttachments.removePlanAttachment(String(planId || ''), String(rel || '')))

  // 预览用 data URL；超大文件由 logs.ts 返回 tooLarge，界面改给“用系统程序打开”
  guardedHandle('logs:attachmentData', (_event, rel: string) =>
    logsService.readAttachmentData(String(rel || '')))

  guardedHandle('logs:openAttachment', async (_event, rel: string) => {
    const abs = logsService.resolveAttachment(String(rel || ''))
    if (!abs) return { ok: false, error: '附件不存在（或路径不在数据目录内，已拒绝）' }
    // 2026-10-30 暮雨报障：点附件里的安装包 → 方寸白屏成空壳。
    // 旧实现把任何附件都交给 shell.openPath；`.exe` 会被直接**运行安装程序**，
    // 覆盖到正在跑的方寸就白屏。现在可执行/安装文件一律**不运行**，只允许定位。
    const policy = attachmentOpenPolicy(String(rel || ''))
    if (!policy.run) {
      return { ok: false, needsReveal: true, ext: policy.ext, error: policy.reason, hint: policy.hint }
    }
    try {
      const err = await shell.openPath(abs)
      return err ? { ok: false, error: err } : { ok: true }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // 可执行附件只能“在文件夹中显示”，由用户确认来源后自己双击。
  guardedHandle('logs:revealAttachment', (_event, rel: string) => {
    const abs = logsService.resolveAttachment(String(rel || ''))
    if (!abs) return { ok: false, error: '附件不存在（或路径不在数据目录内，已拒绝）' }
    try {
      shell.showItemInFolder(abs)
      return { ok: true, path: abs }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('logs:cleanup', () => {
    return logsService.cleanupLogs()
  })

  // 按日期批量清理“已归档”日志（2026-10-13 暮雨第 2 条）：
  // 不是硬删 —— 移进 `<数据目录>/docs/执行日志/.trash/`，可恢复。
  // dryRun=true 只报命中条数（界面先预览再确认），绝不落盘。
  guardedHandle('logs:purgeArchived', (_event, beforeDate: string, opts?: { dryRun?: boolean }) => {
    return logsService.purgeArchivedBefore(String(beforeDate || ''), { dryRun: !!opts?.dryRun })
  })

  // ── 剪贴板 ──────────────────────────────────────────────────────────
  // 渲染层的 navigator.clipboard 在打包版(file://)或被拒时会**静默失败**：剪贴板里仍留着
  // 上一次的内容，用户以为复制成功（2026-09-25“日志复制失败，粘出来是旧的 0924 内容”的真因）。
  // 主进程的 clipboard 模块不受起源/焦点限制，渲染层统一优先走这条通道。
  guardedHandle('clipboard:writeText', (_event, text: string) => {
    try {
      clipboard.writeText(String(text ?? ''))
      return { ok: true }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  // ── UI 偏好 ─────────────────────────────────────────────────────────
  // 014：Agent 预设等用户资产以前只存 localStorage，而 localStorage 绑定 origin
  //（dev 的 localhost→127.0.0.1、打包版 file://）——换 origin 就清空。真身移到主进程 prefs.json。
  guardedHandle('prefs:get', () => prefs.getPrefs())
  guardedHandle('prefs:set', (_event, key: string, value: unknown) => prefs.setPref(key, value))

  // ── MCP 写口（2026-11-11 · 卡《MCP 写口无闸》）──────────────────────────
  // 三档：只读 / 读写 / 读写+破坏性。改档本身也留痕（谁、何时、从哪档到哪档）——
  // 闸只有“能看见 + 能收紧 + 有记录”三件齐全才算过关（卡上判据）。
  guardedHandle('mcp:writeMode', () => ({
    mode: writeGate.getWriteMode(),
    modes: writeGate.WRITE_MODES,
  }))
  guardedHandle('mcp:writeModeSet', (_event, mode: string) => {
    const r = writeGate.setWriteMode(mode as any, 'user')
    if (r.ok) appLog.info('mcp', `MCP 写入档位：${r.previous} → ${r.mode}`)
    return r
  })
  guardedHandle('mcp:writes', (_event, limit?: number) => {
    const n = Number(limit)
    return writeGate.listWrites(Number.isFinite(n) && n > 0 ? Math.min(500, Math.floor(n)) : 50)
  })

  // ── 运行态（2026-11-11 卡 task-20261017-002）──────────────────────────
  // 客户端态 / 开发态靠可读信号判（isPackaged / 应用路径 / 可执行文件 / 数据目录），
  // 设置页一眼看得见；MCP 的 initialize instructions 也会带同一句话给 agent。
  guardedHandle('app:mode', () => detectAppMode())

  // ── 项目梯度榜（2026-10-25）：只服务项目页的“梯度榜”摆法 ──────────────
  // 边界见 services/projectTiers.ts 顶部注释：不参与看板分组、不影响一屏、不动 registry。
  guardedHandle('projectTiers:get', () => projectTiers.readTiers())
  guardedHandle('projectTiers:set', (_event, tiers: unknown) => {
    const r = projectTiers.writeTiers(tiers)
    if (r.ok) appLog.info('projectTiers', `梯度榜已更新（${r.tiers.length} 档 / ${r.tiers.reduce((n, t) => n + t.items.length, 0)} 项）`)
    return r
  })

  // 一次写完多个偏好键 + 回读校验（2026-10-05）：见 prefs.setPrefs 的注释 ——
  // “提示保存了但实际没保存”的老路必须堵死，凡是用户点了保存的路径都要能回答"存住没有"。
  guardedHandle('prefs:setMany', (_event, patch: Record<string, unknown>) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return { ok: false, written: [], error: '参数必须是 { 键: 值 } 对象' }
    }
    return prefs.setPrefs(patch as any)
  })

  // ── Dispatch ── 已于 2026-10-06（卡 004）整条删除 ────────────────────
  // `dispatch:preview` / `dispatch:execute` 两个 handler + preload 的两条通道一起删。
  // 理由：桌面派活入口 9/20 就判死，渲染层零调用 —— 留着只会骗后来者（本次就骗了一次）。
  // 需要派工单时走“📐 复制为派工单”（纯文本，只复制不派发）。

  // ── Review ──────────────────────────────────────────────────────────
  // 拷问回合状态（2026-12-21 · 第二刀）：卡详情只读状态条用；纯读，不写盘、不拦用户改卡。
  guardedHandle('interrogation:state', (_event: any, id: string) => {
    try {
      const r = interrogationStateForCard(String(id || '').trim())
      return {
        ok: r.ok,
        exists: r.exists,
        cardId: r.cardId,
        accepted: r.accepted === true,
        stale: r.stale === true,
        status: r.status || '',
        verdict: r.verdict || '',
        blocking: r.blocking || 0,
        questions: (r.questions || []).filter((q) => q.blocking).slice(0, 5),
        error: r.error || '',
      }
    } catch (e: any) {
      return { ok: false, exists: false, accepted: false, error: String(e?.message || e) }
    }
  })

  guardedHandle('review:accept', (_event: any, id: string, reason?: string) => {
    try {
      const result = reviewTask(id, 'accept', reason)
      return result
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  guardedHandle('review:reject', (_event: any, id: string, reason: string) => {
    try {
      const result = reviewTask(id, 'reject', reason)
      return result
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  // 直接驳回（2026-10-30 暮雨第 2 条）：任何非终态卡都能退回，并留下可选理由。
  guardedHandle('review:rejectDirect', (_event: any, id: string, reason?: string) => {
    try {
      return rejectTaskDirect(id, reason)
    } catch (e: any) {
      return { ok: false, error: e.message }
    }
  })

  // ── File open (path whitelist) ─────────────────────────────────────
  guardedHandle('openFile', (_event: any, filePath: string) => {
    return validateAndOpenFile(filePath)
  })

  // ── 应用日志（诊断）────────────────────────────────────────────────
  // 之前任何失败都查不到原因（用户第 8 条）。这里把主进程日志目录、
  // 尾部内容与“打开日志目录”暴露给界面，并在渲染层出错时由前端主动回报。
  //
  // ⚠ 2026-09-22 事故：这段曾误缩进进 reviewTask() 函数体内、位于 return 之后，
  //   成了不可达死代码 —— 通道从未注册，界面上"运行中的主进程是旧代码"横幅
  //   常驻（实际是 0.2.2 出厂就缺通道，不是旧进程）。IPC 注册语句必须落在
  //   registerIpcHandlers() 的函数体顶层，e2e 已加注册断言守住（e2e-applog.cjs）。
  guardedHandle('applog:write', (_e: any, level: string, scope: string, message: string, detail?: unknown) => {
    const lv = (level === 'ERROR' || level === 'WARN' ? level : 'INFO') as 'INFO' | 'WARN' | 'ERROR'
    appLog.append(lv, 'renderer:' + (scope || 'unknown'), String(message ?? ''), detail)
    return { ok: true }
  })

  guardedHandle('applog:path', () => appLog.getLogFile())
  // `applog:dir` 通道已删（2026-10-11，卡 20261006-002 E 组）：与 applog:openDir 重复（后者本就回 dir）。
  guardedHandle('applog:tail', (_e: any, lines?: number) => appLog.tail(lines && lines > 0 ? lines : 300))
  // 2026-10-17 暮雨第 5 条：日志只增不减，没有任何清理机制。days<=0 = 全清（当天那份只截断）。
  guardedHandle('applog:purge', (_e: any, days?: number) => appLog.purgeOldLogs(Number.isFinite(Number(days)) ? Number(days) : 7))
  guardedHandle('applog:openDir', async () => {
    const dir = appLog.getLogDir()
    try {
      const err = await shell.openPath(dir)
      if (err) {
        appLog.warn('applog', `打开日志目录失败：${dir}`, err)
        // 把路径一起带回渲染层：界面上的"失败"否则完全无法定位
        return { ok: false, error: err, dir }
      }
      return { ok: true, dir }
    } catch (e: any) {
      appLog.error('applog', `打开日志目录异常：${dir}`, e?.stack || e)
      return { ok: false, error: e?.message || String(e), dir }
    }
  })

  // ── 真退出通道（2026-11-17 · 卡 p0-1「不同意并退出」永远退不掉）──────────
  //
  // 暮雨原话（`log_20261109134505_ev63qw`）：「『不同意并退出』永远退不掉」。
  // 真因：免责声明点「不同意」走渲染层 `window.close()`，而**主进程在 close 事件里
  //   `preventDefault()` 把它改成 `hide()`**（"关窗≠退出、常驻托盘"是设计，本身没错）。
  //   于是"不同意"= 窗口消失、进程还在托盘 —— 用户看到的就是"退不掉"。
  //
  // ⚠ 顺序不能反：必须先 markQuitting() 再 destroy/quit —— close 钩子判的就是那个闸。
  //   反了等于什么都没做（与"点了没反应"同一种形状）。
  // ⚠ 这条通道注册在 `main/ipc.ts` 而不是 `src/index.ts`：`check-ipc-parity` 的主进程
  //   注册扫描只认 `src/main/`。第一版写在 index.ts 里，守卫当场报「僵尸通道」——
  //   那不是误报，它抓的正是"preload 暴露了但某条路径没注册"。
  // 开机自启（2026-11-21）：默认关；只写当前用户启动项。开发态不写，如实说明。
  guardedHandle('app:getAutoStart', () => getAutoStartStatus())
  guardedHandle('app:setAutoStart', (_event, enabled: boolean) => setAutoStart(!!enabled))

  guardedHandle('app:quitForReal', async () => {
    try {
      markQuitting()
      const { BrowserWindow, app } = require('electron') as typeof import('electron')
      // 先销毁窗口：只发 quit 的话 close 钩子仍可能抢先把它 hide 掉
      try {
        for (const w of BrowserWindow.getAllWindows()) w.destroy()
      } catch { /* 已经没了就算了 */ }
      app.quit()
      return { ok: true }
    } catch (e: any) {
      return { ok: false, error: String(e?.message || e) }
    }
  })

  // 2026-12-24（卡 cf73a322）：剩余 51 条通道原先裸写在模块顶层，import 时就注册并执行
  // autoCheckSkills()；现在统一收回函数里，由这里调用，行为不变、只是位置对。
  registerExtraIpcHandlers()
}

// ── Dispatch helpers ─────────────────────────────────────────────────────
// 2026-10-06（卡 004）：buildDispatchPrompt / executeDispatch **已删**。
// 它们是 dispatch:preview / dispatch:execute 的唯一调用方，随通道一起退役。
// （executeDispatch 还会 moveStatus 到“进行中”—— 死代码里藏着状态变更，更该删。）

/**
 * 附件选择框（新建态与编辑态共用）。只负责"弹框 + 拿路径"，落盘在 `logs.ts`。
 * 抽出来是因为新建态要**先选后存**（暮雨第 4 条）：那时候还没有 logId，
 * 不能走"选完立刻挂"那条老路，但选文件这件事本身一模一样。
 */
async function pickFilesForAttach(title: string): Promise<Electron.OpenDialogReturnValue> {
  const opts: Electron.OpenDialogOptions = {
    title,
    properties: ['openFile', 'multiSelections'],
  }
  const win = BrowserWindow.getFocusedWindow()
  return win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
}

export function reviewTask(id: string, verdict: 'accept' | 'reject', reason?: string): { ok: boolean; error?: string } {
  const task = tasks.readTask(id)
  if (!task) return { ok: false, error: '任务不存在' }
  // 2026-10-25（暮雨第 1 条，第二次提）：“待审批”此前**没有任何正向出口** ——
  // 预览面板只给“待验收”开了裁决入口，AI 落的待审批卡只能用 forceCloseTask
  // 直接完成/驳回（跳过流程、不写结论）。后果是审批这件事在卡上无迹可查，
  // “AI 产出只落待审批、用户点头才转正”这条契约在界面上只剩半句。
  // 现在两种状态共用同一条裁决通道：
  //   待审批 accept → 待办（转正）｜reject → 驳回
  //   待验收 accept → 完成        ｜reject → 驳回
  const from = String(task.fm.status || '')
  const isApproval = from === '待审批'
  if (from !== '待验收' && !isApproval) {
    return { ok: false, error: `当前状态为“${from || '未知'}”，仅“待审批”“待验收”可裁决` }
  }
  // ⚠ 2026-10-27 修时区：原先 `new Date().toISOString()` 取的是 **UTC**，却直接当本地时间写进
  //   结果记录。暮雨看到“[2026-10-27 04:24] 审批通过”而那个点人根本不在电脑前，一度怀疑是幽灵 ——
  //   实际是当天中午 12:24。结果记录是**写给人看**的，必须是本地时间（无时区歧义）。
  const _d = new Date()
  const _p2 = (n: number) => String(n).padStart(2, '0')
  const ts = `${_d.getFullYear()}-${_p2(_d.getMonth() + 1)}-${_p2(_d.getDate())} ${_p2(_d.getHours())}:${_p2(_d.getMinutes())}`
  const passWord = isApproval ? '审批通过（转正“待办”）' : '验收通过'
  const failWord = isApproval ? '审批驳回' : '验收驳回'
  if (verdict === 'accept') {
    // 验收清单闸（2026-11-11 卡 011）：清单非空且有没打勾的项 → 拒绝完成。
    // 此前这个字段**没有任何读方**：填了跟没填一样，门控形同虚设。
    // 只对“待验收 → 完成”这一条判；待审批转正不看清单（审批不是验收）。
    if (!isApproval) {
      try {
        tasks.assertReviewChecklist(task.fm)
      } catch (e: any) {
        return { ok: false, error: String(e?.message || e) }
      }
    }
    tasks.moveStatus(id, isApproval ? '待办' : '完成')
    // 2026-09-25（用户第 7 条）：通过同样写结果记录 —— 此前只有驳回留痕，
    // “通过”这件事在卡上完全无迹可查（用户原话：验收裁决只能填驳回理由，那通过呢？）
    const note = (reason || '').trim()
    const line = note ? `[${ts}] ${passWord}：${note}` : `[${ts}] ${passWord}`
    const prev = String((task.fm as any).result_log || '')
    tasks.updateTask(id, { result_log: (prev + '\n' + line).trim() } as any)
    return { ok: true }
  } else {
    // 2026-10-30 暮雨第 2 条：**理由不再必填**。真实场景是"这张卡看都看不懂 / 整个就是错的"，
    // 逼他先写一段作文才能退回去，只会让人干脆点“归档”。留空也算一次驳回，
    // 但要在卡上明说“没写理由”；写得出来就原样留在独立的“驳回理由”字段里。
    const note = (reason || '').trim()
    tasks.moveStatus(id, '驳回')
    const logLine = note ? `[${ts}] ${failWord}：${note}` : `[${ts}] ${failWord}（没写理由）`
    const prevLog = String((task.fm as any).result_log || '')
    tasks.updateTask(id, {
      result_log: (prevLog + '\n' + logLine).trim(),
      reject_reason: note,
      reject_at: _d.toISOString(),
    } as any)
    return { ok: true }
  }
}

/**
 * 直接驳回（2026-10-30 暮雨第 2 条）：不限于“待审批 / 待验收”。
 *
 * 为什么单开一条而不是放宽 `reviewTask`：裁决通道有它的语义边界（审批/验收两种），
 * 而“这张卡看都看不懂 / 整个就是错的”可能发生在待办、进行中、草稿任何一步。
 * 这条只做一件事：把非终态卡置为“驳回”并留下（可选的）理由。
 * ⚠ 终态（完成 / 驳回）不许再“直接驳回”——那会让一张已签字的卡凭空变成退回，
 *   要改就走“退回返工”或撤销。
 */
export function rejectTaskDirect(id: string, reason?: string): { ok: boolean; error?: string } {
  const task = tasks.readTask(id)
  if (!task) return { ok: false, error: '任务不存在' }
  const from = String(task.fm.status || '')
  if (from === '完成' || from === '驳回') {
    return { ok: false, error: `“${from}”是终态，先“退回返工”再驳回` }
  }
  const note = String(reason || '').trim()
  const d = new Date()
  const p2 = (n: number) => String(n).padStart(2, '0')
  const ts = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
  tasks.moveStatus(id, '驳回')
  const prevLog = String((task.fm as any).result_log || '')
  const line = note ? `[${ts}] 驳回：${note}` : `[${ts}] 驳回（没写理由）`
  tasks.updateTask(id, {
    result_log: (prevLog + '\n' + line).trim(),
    reject_reason: note,
    reject_at: d.toISOString(),
  } as any)
  return { ok: true }
}


/**
 * 剩余 IPC 注册（2026-12-24 · 卡 cf73a322）：原先这 660 行裸写在模块顶层，
 * import 时就会注册 51 条通道并执行 autoCheckSkills()；现在收回函数，由 registerIpcHandlers() 末尾统一调用。
 */
function registerExtraIpcHandlers(): void {
  guardedHandle('skills:check', () => {
    return checkSkillsStatus()
  })

  guardedHandle('skills:install', () => {
    return installSkills()
  })

  // 装到指定可直装目标（卡 task-20261003-011）：'hermes' | 'dsh'。
  // 未知目标由 installSkillsTo 显式报错返回，不静默当 Hermes 处理。
  guardedHandle('skills:installTo', (_event, targetId: string) => {
    return installSkillsTo(String(targetId || 'hermes'))
  })

  // 技能安装专区（2026-09-26 卡 038）：面板数据源 + 打开目录
  // 此前 skills:check / skills:install 已存在，但渲染层从来没有入口 —— 功能在、界面不在。
  guardedHandle('skills:list', () => {
    return listSkillsForUi()
  })

  // 自动同步的留痕 + 手动补一次（2026-11-05 暮雨：“更新后到底会不会自动更新技能”）。
  // 为什么需要这两条：自动同步原来只在建窗时跑、结果只写应用日志 ——
  // 升级安装包后旧进程还在托盘（单实例锁把新实例顶掉），同步就没跑，而界面上**看不出来**。
  guardedHandle('skills:syncStatus', () => {
    return getSkillSyncStatus()
  })
  guardedHandle('skills:syncNow', () => {
    const s = autoCheckSkills('manual')
    appLog.info('skills', `手动同步完成（触发=${s.trigger}）：${s.targets.map((t) => `${t.name} 装${t.installed.length}/跳过${t.skipped.length}/错${t.errors.length}`).join('，')}`)
    return { ok: true, ...getSkillSyncStatus(), lastRun: s }
  })

  guardedHandle('skills:openDir', (_event, which: string) => {
    return openSkillsDir(which)
  })

  // ── 技能直接导入（2026-09-26 卡 005，用户参照 WorkBuddy）──────────────
  // 三件事：列出“外部导入”的技能 / 选包（文件或文件夹）+ 导入 / 移除。
  // 导入逻辑全在主进程（解压、校验、落位、防穿越），渲染层只传路径与一个"要不要覆盖"的布尔。
  guardedHandle('skills:imported', () => {
    return { ok: true, items: listImportedSkills() }
  })

  guardedHandle('skills:importPick', (_event, kind: string) => {
    return kind === 'folder' ? pickSkillFolder() : pickSkillFile()
  })

  guardedHandle('skills:import', (_event, srcPath: string, opts?: { overwrite?: boolean }) => {
    return importSkillFromPath(String(srcPath || ''), { overwrite: !!opts?.overwrite })
  })

  guardedHandle('skills:remove', (_event, name: string) => {
    return removeImportedSkill(String(name || ''))
  })

  // ── 服务 / 端口（2026-09-26 卡 006）────────────────────────────────
  // 用户选 A 档：只读监控 + 冲突预警。这里**没有**"结束占用进程"的通道，别顺手加。
  // 回收站卡片预览（2026-09-26：用户说卡片是"死卡"，得能先看内容再决定）
  guardedHandle('trash:read', (_event, name: string) => {
    return tasks.readTrashItem(String(name || ''))
  })

  // 装到别的 agent：目标检测 + 打开对方（只允许打开**检测到的那份清单**里的路径）
  guardedHandle('agents:list', () => {
    return detectAgentTargets(getHermesSkillsDirPath())
  })
  guardedHandle('agents:open', async (_event, id: string) => {
    const target = detectAgentTargets(getHermesSkillsDirPath()).find(t => t.id === String(id) && t.detected)
    if (!target || !target.openPath) return { ok: false, message: `检测不到这个 agent（${id}）` }
    if (target.mode === 'installable' && target.skillsDir) {
      shell.openPath(target.skillsDir)
      return { ok: true, message: `已打开 ${target.skillsDir}` }
    }
    const err = await shell.openPath(target.openPath)
    return err ? { ok: false, message: err } : { ok: true, message: `已打开 ${target.name}` }
  })

  // ── MCP 接入材料（2026-10-02 卡 002 · A 路线：只出材料 + 打开文件，不写入）──
  guardedHandle('mcp:info', () => {
    return { ok: true, entries: listMcpEntries(), targets: detectMcpTargets() }
  })
  guardedHandle('mcp:snippet', (_event, targetId: string, entryId: string) => {
    return buildMcpSnippet(String(targetId || ''), String(entryId || '') as McpEntryId)
  })
  // 打开目标配置文件：只允许打开 detectMcpTargets() 实测存在的 configPath（不猜、不建）
  guardedHandle('mcp:selfInstall', (_event, targetId: string, entryId: string) => {
    return buildSelfInstallPrompt(targetId, entryId as McpEntryId)
  })
  guardedHandle('mcp:openConfig', async (_event, targetId: string) => {
    const t = detectMcpTargets().find(x => x.id === String(targetId))
    if (!t) return { ok: false, message: `未知目标（${targetId}）` }
    if (!t.configPath) return { ok: false, message: `${t.name} 的配置文件本机未检测到，方寸不代建 —— 先按上面的步骤新建` }
    const err = await shell.openPath(t.configPath)
    return err ? { ok: false, message: err } : { ok: true, message: `已打开 ${t.configPath}` }
  })

  // ── 接入 Hermes（2026-11-06 暮雨：“Hermes 要接，而且应该通过方寸去接”）──
  // 这是方寸**唯一**会写别人配置文件的通道，目标写死在 hermesLink 里（只 Hermes）。
  // 界面点之前必须确认；这里再兜一层“配置在不在”—— 不在就不替它建。
  // 状态不单开通道：`mcp:info` 已经把 linked / linkedDetail 一起下发了（同一份 probe 判据）。
  guardedHandle('mcp:linkHermes', (_event, entryId: string) => {
    const id = String(entryId || 'A') as McpEntryId
    return linkHermesMcp(id)
  })
  // DSH 侧的方寸插件（2026-11-06：暮雨“依然未体现 DSH 插件相关”）——
  // 只读 DSH 的 profile / 管道状态，不写、不改任何 DSH 配置。
  guardedHandle('mcp:dshPlugin', () => ({ ok: true, ...detectDshPlugin(app.getVersion()) }))
  // 2026-11-21：诊断页的“主动修复”只有两件方寸**有资格**做的：
  //   ① 生成自己的派单密钥（落在方寸 userData，不碰 DSH）；
  //   ② 打开 DSH profile 目录（只打开资源管理器，不写）。
  // 插件升级 / 删旧桥这类要改 DSH 配置的动作，方寸仍然只给提示词，由用户或 DSH 自己动手。
  guardedHandle('dispatch:ensureSecret', () => {
    try {
      ensureDispatchSecret()
      return { ok: true, path: resolveDispatchSecretPath() }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })
  guardedHandle('mcp:dshProfileOpen', async () => {
    const s = detectDshPlugin(app.getVersion())
    if (!s.profileDir) return { ok: false, message: '读不到 DSH profile 目录' }
    try {
      const err = await shell.openPath(s.profileDir)
      return err ? { ok: false, message: err, dir: s.profileDir } : { ok: true, dir: s.profileDir, message: '已打开 DSH profile 目录' }
    } catch (e: any) {
      return { ok: false, message: e?.message || String(e), dir: s.profileDir }
    }
  })

  // ── “哪些待办其实没人碰过”的界面出口（2026-10-27 卡 20261025-006 第三件）──
  // 在此之前这件事**只在 MCP 侧存在**：`never_read` 是个 MCP 工具，主进程没有 IPC、
  // preload 没暴露、界面没有入口 —— 所以“agent 主动发现 / 哪些卡没人读”这句承诺
  // 在桌面端一直是空的（卡里写的“IPC 都通了”是错的，2026-10-27 实证）。
  // 口径三条（都写进界面，别只写在这里）：
  //   ① 只认 `mcp-usage.jsonl`（agent 经 MCP 读卡）；**你在界面点开一张卡不算被读过**；
  //   ② 完成 / 驳回不进清单（做完了没人读是正常的）；
  //   ③ 窗口内一条读卡记录都没有时，界面不许报“N 张没人碰过”—— 那是计量没开始。
  guardedHandle('usage:neverRead', async (_event, days?: number) => {
    // 空值要单独判：`Number('')` 和 `Number(null)` 都是 0，而 0 在这里是“不限时间”——
    // 直接 Number 会把"没传参"静默变成"不限时间"（卡 20261025-006 第一版就是这么写的）。
    const blank = days === undefined || days === null || String(days).trim() === ''
    const raw = blank ? 30 : Number(days)
    const win = Number.isFinite(raw) ? (raw > 0 ? Math.floor(raw) : 0) : 30
    const { stats, events } = await readUsageSummaryAsync(win)
    const tasks = data.loadTasks('active').map(taskToNeverReadInput)
    return { ok: true, ...pickNeverRead(tasks, stats, { days: win, windowEvents: events }) }
  })

  // ── 整理体检（2026-10-30，卡 20261025-006 剩下的“接进整理流程”）──────
  // 一次摊开两批**清理候选**：没人碰过 + 驳回后没人管。判据与口径全在
  // services/cleanup.ts（纯函数，e2e-cleanup 用真数据根跑）。
  guardedHandle('cleanup:scan', async (_event, days?: number) => {
    const blank = days === undefined || days === null || String(days).trim() === ''
    const raw = blank ? 30 : Number(days)
    const win = Number.isFinite(raw) ? (raw > 0 ? Math.floor(raw) : 0) : 30
    const { stats, events } = await readUsageSummaryAsync(win)
    const tasks = data.loadTasks('active').map((t) => ({
      ...taskToNeverReadInput(t),
      result_log: String((t.fm as any)?.result_log ?? ''),
      reject_reason: String((t.fm as any)?.reject_reason ?? ''),
    }))
    return { ok: true, ...buildCleanupReport(tasks, stats, { days: win, windowEvents: events }) }
  })

  // ── “对不上”检测（2026-10-27，REV-008 一期 R4“让对不上可见”）──
  // 三类：① 状态过期（registry 写的日期 vs 仓库最后提交）② 引用断裂（卡里的路径磁盘上没了）
  //      ③ 完成但没判据（自报完成，无从复核）。判定全在 `shared/mismatch.ts`（e2e-mismatch 用纯 Node 验）。
  // ⚠ 口径三条，界面必须一起写：**它只是对不上，不是做错了；不阻挡任何操作；取不到 git 的项目要单独列出**。
  // 项目结构图（2026-10-29 暮雨第 2 条）：方寸自己的内核出图 ——
  // 项目 → 在途 → 已完成 → 执行日志。**不是代码架构图**（不读源码、不猜依赖），
  // 那双眼睛归 archify（只导入它的产物）。判断全在 shared/projectDiagram.ts。
  guardedHandle('project:diagram', async (_event, projectId: string) => {
    const r = findArtifactForProject(String(projectId || ''))
    if (!r.ok || !r.hit) return r
    // 方寸**不重画**架构图：archify 的产物是它自己的 HTML，这里只负责用系统浏览器打开。
    // 2026-11-21（卡 ff9476ff）：打开的是**稳定副本**（注入 scrollbar-gutter + 钉死 reader 宽度）。
    // 仓库原件只读不改；副本生成失败才退回原图，并在返回值里如实标 `stabilized:false`。
    const stable = prepareStableArtifactCopy(r.hit.path)
    const target = stable.ok && stable.path ? stable.path : r.hit.path
    try {
      const err = await shell.openPath(target)
      if (err) return { ok: false, error: '打开失败：' + err }
      return {
        ok: true,
        path: target,
        source: r.hit.path,
        rel: r.hit.rel,
        project: r.project,
        stabilized: stable.ok === true,
        ...(stable.ok ? {} : { stableError: stable.error }),
      }
    } catch (e: any) {
      return { ok: false, error: '打开失败：' + (e?.message || e) }
    }
  })

  // ── 层厚度（2026-11-16 · 骨架继承试点第一批）────────────────────────
  // 由来：暮雨 2026-11-15「骨架补齐以后，规划会自己长出来」+ 2026-11-16
  // 「横比表和单项目报告都要，因为用户根本没空去数目录半小时」。
  //
  // 这两条只回答一件事：**层 → 文件数 → 行数 → 占比**，以及一句「号称是 A，
  // 但 88% 在 B」。不猜架构、不给建议、不写任何项目仓库（只读扫盘）。
  // 口径与踩过的五个假数坑写在 services/layerScan.ts 顶部。
  guardedHandle('layer:profile', (_event, projectId: string, opts?: any) => {
    const pid = String(projectId || '').trim()
    if (!pid) return { ok: false, missing: '没指定项目' }
    const proj: any = data.parseRegistry().find((p: any) => p.id === pid)
    if (!proj) return { ok: false, id: pid, missing: `registry 里没有项目「${pid}」` }
    return layerScan.profileProject(
      { id: String(proj.id || pid), name: String(proj.name || pid), repo: String(proj.repo || '') },
      { depth: Number(opts?.depth) || 3, force: opts?.force === true },
    )
  })

  // 横比：一次扫 registry 里全部项目。**慢是应该的**（十几个仓库的盘），
  // 所以按天缓存，界面上要显示"今天读过 / 刚读"（同 repoDocs 的既有口径）。
  guardedHandle('layer:board', (_event, opts?: any) => {
    const list = data.parseRegistry().map((p: any) => ({
      id: String(p.id || ''), name: String(p.name || ''), repo: String(p.repo || ''),
    })).filter((p: any) => p.id)
    return layerScan.profileAll(list, {
      depth: Number(opts?.depth) || 3,
      force: opts?.force === true,
    })
  })

  // spec 的**唯一真源**在 task-data/layer-specs/<id>.json。
  // 这条只读回来给界面显示"这个项目的分层是谁给的、有没有写坏"，
  // 写 spec 仍是用户的动作（跟问卷/决策同一条边界：agent 不替人定口径）。
  guardedHandle('layer:spec', (_event, projectId: string) => {
    const pid = String(projectId || '').trim()
    if (!pid) return { ok: false, error: '没指定项目' }
    const { spec, error } = layerScan.readSpec(pid)
    return {
      ok: !error,
      error,
      spec,
      path: layerScan.specPathFor(pid),
      exists: !!spec,
    }
  })

  // ── 竞品档案（2026-11-17）────────────────────────────────────────────
  // 由来：竞品能力 10-17 拍板、11-07 做完数据层 + CLI，但**桌面端一个界面都没有**。
  // 实测 `desktop/src` 下 0 个文件提到 competitor —— 没人知道有这功能，于是永远没数据。
  // 这三条把后半段接上（口径全在 services/competitors.ts 顶部，不在这里重写）。
  guardedHandle('competitor:overview', () => competitors.competitorOverview())
  guardedHandle('competitor:readReport', (_event, projectId: string, fileName: string) =>
    competitors.readReport(String(projectId || ''), String(fileName || '')))
  // 唯一会写盘的：生成采集任务单给 agent。写到数据根，**不写项目仓库**。
  guardedHandle('competitor:writeTask', (_event, projectId: string) =>
    competitors.writeTaskFile(String(projectId || '')))

  // ── 方寸自绘架构图（2026-10-30，卡 task-20261030-002）────────────────
  // 与上面那条的分工：archify 产物 = 打开别人画的；这两条 = 方寸**自己只读扫源码**出图。
  // 扫描纪律写在 services/projectArch.ts 顶部（只读 / 不联网 / 不写项目仓库）。
  guardedHandle('arch:get', (_event, projectId: string, opts?: any) => {
    const pid = String(projectId || '')
    const mode = normalizeArchMode(opts?.mode)
    // 2026-11-30（11-29 第 8 条「关掉窗口再进来就是找不到」）：生成结果连图一起落
    // `arch-last.json`，默认回放；只有明确要 `fresh:true` 才重新扫盘。
    // 回放必须带 generatedAt —— 旧图不能冒充"当前代码"。
    // 2026-12-02：缓存按「项目 + 图种」分开 —— 换模式不能回放到另一种图。
    const rec = readArchRec(pid, mode)
    if (opts?.fresh !== true && rec && rec.graph && Array.isArray(rec.graph.nodes)) {
      const review = rec.review || evaluateArchGraph(rec.graph)
      return {
        ok: true,
        graph: rec.graph,
        review,
        repo: rec.repo || '',
        project: rec.project || null,
        cached: true,
        generatedAt: rec.at || '',
        source: rec.source || 'scan',
        quality: rec.quality !== false,
        mode,
      }
    }
    // opts：strict = 驳回后重画；excluded = 人工剔掉的节点（2026-10-30 第 3 条）
    return archForProject(pid, {
      strict: opts?.strict === true,
      mode,
      excluded: Array.isArray(opts?.excluded) ? opts.excluded.map((x: any) => String(x || '')) : [],
    })
  })
  // 导出：用户点“导出 HTML”→ 选保存位置 → 才写盘（默认落在该仓库 docs/ 下，
  // 但**写这个动作是用户做的**，方寸不自动往项目仓库写）。
  /**
   * 「这张图在哪」—— 2026-12-07（暮雨：「架构图依然是废物功能，我还是不知道画完的图在哪里，
   * 什么都看不到。又浪费钱。每次点进去只叫我重新画。」）
   *
   * 病根三条，全在「图只活在内存里」：
   *   ① 生成完只落 `arch-last.json`（JSON，人打不开），**没有可双击的 HTML**；
   *   ② 「通过」是渲染层的一个 ref（`archApproved`），**关窗就丢**；
   *   ③ 而导出又要求先「通过」→ 于是「画完 → 关窗 → 再进来」永远只剩"请再画一次"。
   *
   * 这条通道补第 ①+②：把**当前这张图**直接写成独立 HTML，落到数据目录的
   * `docs/架构图/<项目>-<图种>.html`（数据目录内的固定位置，不写用户项目仓库）。
   * 不弹保存框（弹框=要用户再点一次，又要他记路径）；返回**绝对路径**给界面显示。
   *
   * 为什么落数据目录而不是项目仓库：`arch:export` 那条是"用户自己选位置导出到项目 docs"，
   * 是**交付**动作；这里的自动落盘是**回放/自证**动作，属于方寸自己的数据，不能污染别人仓库。
   */
  const archArtifactPath = (pid: string, mode?: any): string => {
    const root = path.join(data.getDataDir(), 'docs', '架构图')
    const safePid = String(pid || '').replace(/[\\/:*?"<>|]/g, '_')
    const safeMode = normalizeArchMode(mode)
    return path.join(root, `${safePid}-${safeMode}.html`)
  }
  guardedHandle('arch:saveArtifact', (_e, projectId: string, opts?: any) => {
    const pid = String(projectId || '')
    const mode = normalizeArchMode(opts?.mode)
    const rec = readArchRec(pid, mode)
    if (!rec || !rec.graph || !Array.isArray(rec.graph.nodes)) {
      return { ok: false, error: '现在没有可保存的图（还没成功生成过）' }
    }
    const review = rec.review || evaluateArchGraph(rec.graph)
    if (review && !review.ok) {
      return { ok: false, error: '这张图还有校验没过，先重画或剔除问题节点：' + review.text }
    }
    try {
      const abs = archArtifactPath(pid, mode)
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, renderArchHtml(rec.graph), 'utf8')
      // 把「图存在哪 + 什么时候画的」写回记录：下次开面板直接能说"再看这张 / 打开文件"。
      const all = readArchLast()
      const key = `${pid}::${mode}`
      if (all[key]) {
        all[key] = { ...all[key], artifact: abs, artifactAt: new Date().toISOString() }
        try {
          fs.mkdirSync(path.dirname(archLastPath()), { recursive: true })
          fs.writeFileSync(archLastPath(), JSON.stringify(all, null, 2), 'utf-8')
        } catch { /* 记录失败不影响文件已落盘 */ }
      }
      return { ok: true, path: abs }
    } catch (e: any) {
      return { ok: false, error: '写入失败：' + (e?.message || e) }
    }
  })

  /**
   * 打开已落盘的那张架构图。
   *
   * 只认**方寸自己算出来的那个路径**（`archArtifactPath`），不接渲染层传进来的任意路径 ——
   * 否则等于开了一条「渲染层给什么就开什么」的通用 shell.openPath，那是提权口子。
   */
  guardedHandle('arch:openArtifact', async (_e, projectId: string, opts?: any) => {
    const pid = String(projectId || '')
    const mode = normalizeArchMode(opts?.mode)
    const abs = archArtifactPath(pid, mode)
    if (!fs.existsSync(abs)) {
      return { ok: false, error: '这张图还没存成文件（先点「存成文件」）' }
    }
    try {
      const err = await shell.openPath(abs)
      return err ? { ok: false, error: err } : { ok: true, path: abs }
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) }
    }
  })

  guardedHandle('arch:export', async (_event, projectId: string, opts?: any) => {
    const pid = String(projectId || '')
    const mode = normalizeArchMode(opts?.mode)
    // 与 arch:get 同一口径：面板上看到哪张图，导出的就是哪张 ——
    // 否则"看的是 DSH 图、导出的是重新扫描的图"（用户在 11-29 已遇到重开丢失）。
    const rec = readArchRec(pid, mode)
    const cached = opts?.fresh !== true && rec && rec.graph && Array.isArray(rec.graph.nodes)
    const r: any = cached
      ? {
          ok: true,
          graph: rec.graph,
          review: rec.review || evaluateArchGraph(rec.graph),
          repo: rec.repo || '',
          project: rec.project || null,
        }
      : archForProject(pid, {
          strict: opts?.strict === true,
          mode,
          excluded: Array.isArray(opts?.excluded) ? opts.excluded.map((x: any) => String(x || '')) : [],
        })
    if (!r.ok || !r.graph) return { ok: false, error: r.error || '这张图生成失败' }
    // 校验没过不许导出（2026-10-30 第 3 条）：图是给人看的，不是把诊断一起塞进 HTML 就算完。
    if (r.review && !r.review.ok) {
      return { ok: false, error: '这张图还有校验没过，先按提示重画或剔除问题节点：' + r.review.text }
    }
    const safe = String((r.project && r.project.name) || '项目').replace(/[\\/:*?"<>|]/g, '_')
    const defDir = path.join(String(r.repo || ''), 'docs')
    const defaultPath = path.join(fs.existsSync(defDir) ? defDir : String(r.repo || ''), `方寸架构图-${safe}.html`)
    const win = BrowserWindow.getFocusedWindow()
    const picked = win
      ? await dialog.showSaveDialog(win, { title: '导出架构图 HTML', defaultPath, filters: [{ name: 'HTML', extensions: ['html'] }] })
      : await dialog.showSaveDialog({ title: '导出架构图 HTML', defaultPath, filters: [{ name: 'HTML', extensions: ['html'] }] })
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true }
    try {
      fs.writeFileSync(picked.filePath, renderArchHtml(r.graph), 'utf8')
      return { ok: true, path: picked.filePath }
    } catch (e: any) {
      return { ok: false, error: '写入失败：' + (e?.message || e) }
    }
  })


  // ── 方寸自绘架构图 · AI 生成（2026-11-02 重做，卡 task-20261030-002）──────────
  // 与 arch:get 的分工：`arch:get` 是"打开就看"的只读口，**绝不调模型**；
  // 这里才是"点一下才花钱"的口 —— 模型画图 → 逐条证据审计 → 不过按意见重画 → 仍不过降级扫描图。
  // ── 架构图生成：进度 / 取消 / 上次结果（2026-11-07，修 11-03 驳回的三条）──
  // 驳回原话：「生成失败，降级为扫描图。且生成过程可能耗时很长（没其他提示，挂着窗口干等），
  //            用户等不及会点关闭，是否有影响？」
  // 现在的答案：
  //   · 进度 → 事件推给界面（第几次 / 在干嘛），不是只转个圈；
  //   · 取消 → 每次调用前检查，取消后**不写任何图**；
  //   · 关窗 → 上次结果落 `arch-last.json`，重开面板能查到"上次怎么了"。
  const archCancelled = new Set<string>()
  const archLastPath = () => path.join(data.getDataDir(), 'arch-last.json')
  const readArchLast = (): Record<string, any> => {
    try { return JSON.parse(fs.readFileSync(archLastPath(), 'utf-8')) || {} } catch { return {} }
  }
  /**
   * 落「上次结果」——**不许拿失败记录盖掉一张好图**。
   *
   * 2026-12-07（暮雨：「架构图依然是废物功能，我还是不知道画完的图在哪里，什么都看不到。
   * 又浪费钱。每次点进去只叫我重新画」）：`arch:generate` 的 catch 分支会写一条
   * `{failKind:'call_failed'}`，而这条记录**没有 graph**。原来它是无条件覆盖的 ——
   * 一次调用失败，就把上一次已经生成、已经通过校验的图从回放里抹掉。
   * 盘上实测 `fangcun-base` / `memory-sanctuary` 两格都只剩失败记录、图没了。
   *
   * 所以：新记录**没有 graph**（失败 / 取消 / 只报了状态）时，保留旧记录的 graph，
   * 只更新「上次怎么了」那几个字段。有 graph 的正常覆盖。
   */
  const writeArchLast = (pid: string, rec: any, mode?: any): void => {
    try {
      const all = readArchLast()
      const key = `${pid}::${normalizeArchMode(mode)}`
      const prev = all[key]
      const hasNewGraph = rec && rec.graph && Array.isArray(rec.graph.nodes)
      const hasPrevGraph = prev && prev.graph && Array.isArray(prev.graph.nodes)
      all[key] = (!hasNewGraph && hasPrevGraph)
        ? { ...prev, ...rec, graph: prev.graph, review: prev.review, quality: prev.quality, usable: prev.usable, project: prev.project, repo: prev.repo }
        : rec
      fs.mkdirSync(path.dirname(archLastPath()), { recursive: true })
      fs.writeFileSync(archLastPath(), JSON.stringify(all, null, 2), 'utf-8')
    } catch { /* 落盘失败不该挡住本次结果 */ }
  }
  /** 按「项目 + 图种」取回放；旧格式（键只有项目 id）只对代码结构图生效 */
  const readArchRec = (pid: string, mode?: any): any => {
    const all = readArchLast()
    const hit = all[`${String(pid || '')}::${normalizeArchMode(mode)}`]
    if (hit) return hit
    return normalizeArchMode(mode) === 'code' ? all[String(pid || '')] : undefined
  }

  guardedHandle('arch:lastRun', (_e, projectId: string, mode?: string) => {
    const rec = readArchRec(String(projectId || ''), mode)
    return rec ? { ok: true, ...rec } : { ok: true, none: true }
  })

  guardedHandle('arch:cancel', (_e, projectId: string) => {
    archCancelled.add(String(projectId || ''))
    return { ok: true }
  })

  guardedHandle('arch:generate', async (event, projectId: string, feedback?: string, mode?: string) => {
    const pid = String(projectId || '')
    // 2026-12-02：生成 / 审计链路这一轮只对「代码结构」图成立（证据形状是 dir/import/IPC）。
    // 其他图种由本地只读扫描出图 —— 宁可明说“不支持”，也不拿代码图冒充系统图。
    if (normalizeArchMode(mode) !== 'code') {
      return { ok: false, error: '这个图种暂不支持让 DSH 画图（只有“代码结构”能派单）；换回代码结构，或直接用当前扫描图' }
    }
    archCancelled.delete(pid)
    const started = Date.now()
    try {
      const v = archForProject(pid)
      if (!v.ok || !v.facts) return { ok: false, error: v.error || '扫不出可用的扫描事实' }
      // 2026-12-02：先探消费方在不在场 —— 架构图派单也要说真话（DSH 没开时只能说“已排队”）。
      const consumer = await safeProbeConsumer()
      const push = (p: any) => {
        try { event.sender.send('arch:progress', { projectId: pid, ...p }) } catch { /* 窗口关了就算了 */ }
      }
      const r = await generateArchGraph(v.facts, {
        projectId: pid,
        // 驳回理由要真的带给 DSH；否则“重画”只是本地收紧，用户看不到新图
        initialFeedback: String(feedback || ''),
        // 生产路径：写签名派单文件 → DSH 会话按任务书建草稿卡 → 轮询收卡。
        // 方寸进程内**不**发模型请求（D-152）；这条链路就是「全走 DSH」的落地物。
        dispatch: (req) => dispatchArchToDsh(req, {
          consumer,
          onProgress: (p) => push(p),
          shouldAbort: () => archCancelled.has(pid),
        }),
        onProgress: push,
        shouldAbort: () => archCancelled.has(pid),
      })
      const review = r.review || evaluateArchGraph(r.graph)
      const rec = {
        at: new Date().toISOString(),
        source: r.source,
        cancelled: r.cancelled === true,
        failKind: r.failKind || '',
        reason: r.reason || '',
        attempts: r.attempts,
        model: r.model || '',
        sessionId: r.sessionId || '',
        nonce: r.nonce || '',
        ms: Date.now() - started,
        // 2026-11-30：连图一起落盘（重开面板回放），并把质量结论一起记住 ——
        // 「证据审计通过」不等于「图能用」，0 连接的图必须带 quality:false。
        graph: r.graph,
        review,
        quality: review.ok,
        usable: review.ok && r.usable !== false,
        project: v.project || null,
        repo: v.repo || '',
      }
      writeArchLast(pid, rec, 'code')
      return {
        ok: true,
        source: r.source,
        graph: r.graph,
        review,
        usable: rec.usable,
        reason: r.reason,
        attempts: r.attempts,
        issues: r.audit ? r.audit.issues : [],
        notes: r.audit ? r.audit.notes : [],
        usage: r.usage,
        model: r.model,
        failKind: r.failKind || '',
        cancelled: r.cancelled === true,
        repaired: r.repaired === true,
        sessionId: r.sessionId || '',
        nonce: r.nonce || '',
      }
    } catch (e: any) {
      writeArchLast(pid, { at: new Date().toISOString(), source: 'scan', failKind: 'call_failed', reason: String(e?.message || e), ms: Date.now() - started }, 'code')
      return { ok: false, error: e?.message || String(e) }
    } finally {
      archCancelled.delete(pid)
    }
  })

  // 草稿收件箱（2026-11-29）：窗口关掉也不丢单 —— 草稿卡在任务库里，回来一键收
  guardedHandle('arch:inbox', () => listArchDrafts())

  guardedHandle('arch:adopt', async (event, nonce: string, projectId: string) => {
    const n = String(nonce || '')
    const pid = String(projectId || '')
    const body = findDraftBodyByNonce(n)
    if (!body) return { ok: false, error: '找不到这张草稿卡（可能已被删除）' }
    const text = extractDraftText(body)
    if (!text) return { ok: false, error: '草稿卡正文里没有 JSON 代码块' }
    const v = archForProject(pid)
    if (!v.ok || !v.facts) return { ok: false, error: v.error || '扫不出可用的扫描事实' }
    const push = (p: any) => {
      try { event.sender.send('arch:progress', { projectId: pid, ...p }) } catch { /* 窗口关了就算了 */ }
    }
    const r = await generateArchGraph(v.facts, {
      projectId: pid,
      dispatch: async () => ({ ok: true, text }),
      onProgress: push,
    })
    const review = r.review || evaluateArchGraph(r.graph)
    // 收草稿同样落盘：下一次打开面板看到的就是这一张，不是重新扫出来的旧结构。
    writeArchLast(pid, {
      at: new Date().toISOString(), source: r.source, graph: r.graph, review,
      quality: review.ok, usable: review.ok && r.usable !== false,
      attempts: r.attempts, nonce: n, sessionId: r.sessionId || '',
      project: v.project || null, repo: v.repo || '', ms: 0,
    }, 'code')
    markArchAdopted(n)
    return {
      ok: true,
      source: r.source,
      graph: r.graph,
      review,
      usable: review.ok && r.usable !== false,
      reason: r.reason,
      attempts: r.attempts,
      issues: r.audit ? r.audit.issues : [],
      notes: r.audit ? r.audit.notes : [],
      failKind: r.failKind || '',
      nonce: n,
    }
  })

  guardedHandle('mismatch:check', async (_event, days?: number) => {
    // 空值单独判：Number('') 和 Number(null) 都是 0，而 0 在这里是"不算过期"——直接 Number 会把它静默变成 0
    const blank = days === undefined || days === null || String(days).trim() === ''
    const raw = blank ? 3 : Number(days)
    const win = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 3
    return await checkMismatch({ days: win })
  })

  // ── 需求矩阵（RICE · 2026-10-28）────────────────────────────────────
  // 页签只读/写池文件，**零网络**（格式闸红线）。分数与等级的算法在 `shared/rice.ts`，
  // 这里不重复实现任何口径 —— 界面拿到整池后自己算，主进程只负责数据与审计。
  guardedHandle('rice:get', () => rice.getRicePool())
  guardedHandle('rice:upsert', (_event, items: any[], meta?: any) => {
    return rice.upsertRiceItems(Array.isArray(items) ? items : [], {
      by: meta?.by, batch: meta?.batch,
    })
  })
  guardedHandle('rice:decide', (_event, items: any[], meta?: any) => {
    return rice.recordRiceDecisions(Array.isArray(items) ? items : [], { batch: meta?.batch })
  })
  guardedHandle('rice:setBudget', (_event, budget: number) => rice.setRiceBudget(Number(budget)))

  // 在资源管理器里显示某个技能的 SKILL.md（给 WorkBuddy 这类只能手动导入的 agent 用）
  // 路径裁决（白名单两个根）抽成纯函数 `resolveRevealTarget` —— e2e-skills 直接断言它。
  guardedHandle('skills:reveal', (_event, dirOrFile: string) => {
    const t = resolveRevealTarget(String(dirOrFile || ''))
    if (!t.ok || !t.skillMd) return { ok: false, message: t.message }
    try {
      shell.showItemInFolder(t.skillMd)
      return { ok: true, message: t.message }
    } catch (e: any) {
      return { ok: false, message: `显示失败：${e?.message || e}` }
    }
  })

  // ⚠ 2026-10-16（用户第 2 条）：`services:startApp` 通道已删。
  //   原设计是"启动一个启动台应用 + 观测它开了哪些端口"，但启动台被正名为**快捷入口**
  //   （用户原话：类似 steam 启动非 steam 游戏的入口，方寸本身不提供服务）——
  //   启动应用回“启动台”页走 `launchpad:launchApp`，本页（服务/端口）只管端口监控。
  //   实现本体 `startAppAndObserve` 保留在 `services/portRegistry.ts`（e2e-ports 仍在测），
  //   只是不再有 IPC 入口。

  guardedHandle('services:list', () => {
    return listServices()
  })

  guardedHandle('services:add', (_event, svc: { name: string; port: number; note?: string; project?: string }) => {
    return addManualService({
      name: String(svc?.name || ''),
      port: Number(svc?.port),
      note: svc?.note == null ? '' : String(svc.note),
      project: svc?.project == null ? '' : String(svc.project),
    })
  })

  guardedHandle('services:remove', (_event, port: number) => {
    return removeManualService(Number(port))
  })

  guardedHandle('services:open', (_event, port: number) => {
    return openService(Number(port))
  })

  guardedHandle('services:adopt', (_event, port: number, name?: string) => {
    return adoptUnregistered(Number(port), name == null ? undefined : String(name))
  })

  // 首次启动自动检测 skills
  autoCheckSkills()
}

/**
 * 链接解析的三个可信基准（2026-11-05 暮雨第 10 条）。
 * 判据与纯逻辑在 `shared/linkPath.ts`（e2e-linkpath 用真临时目录跑，含 `../` 越界反例）。
 */
function linkRoots(): string[] {
  const roots: string[] = []
  try { roots.push(data.getDataDir()) } catch { /* 数据根取不到就少一条基准 */ }
  try {
    for (const p of data.parseRegistry()) {
      const r = String(p?.repo || '').trim()
      if (r) roots.push(r)
    }
  } catch { /* registry 坏了不该连带打不开文件 */ }
  return roots.filter((r, i, a) => !!r && a.indexOf(r) === i)
}

/**
 * 打开一个文件 / 目录 / 链接目标。
 *
 * 2026-11-05 改法（第 10 条 + 10-30 白屏事故的合并修法）：
 * ① 相对路径按数据根 / 项目仓库解析（见 resolveLinkPath）；
 * ② 改用异步 `shell.openPath` —— 旧的 `execFileSync('cmd', ['/c','start', …])`
 *    在本机实测会 EBUSY，而且把主进程堵在那里；打不开还会**没有任何可见反馈**；
 * ③ 可执行 / 安装包**不直接运行**，只定位 —— 与附件同一套判据（shared/attachments），
 *    这正是 10-30 "点安装包 → 方寸白屏" 的那条教训，不能再从这条通道绕过去。
 */
async function validateAndOpenFile(filePath: string): Promise<{ ok: boolean; error?: string; path?: string; needsReveal?: boolean; hint?: string }> {
  const abs = resolveLinkPath(filePath, linkRoots())
  if (!abs) {
    return { ok: false, error: `找不到这个文件：${String(filePath || '').trim() || '(空路径)'}` }
  }
  let stat: fs.Stats
  try {
    stat = fs.statSync(abs)
  } catch (e: any) {
    return { ok: false, error: `读不到这个路径：${e?.message || e}`, path: abs }
  }
  if (!stat.isDirectory()) {
    const policy = attachmentOpenPolicy(abs)
    if (!policy.run) {
      try { shell.showItemInFolder(abs) } catch { /* 定位失败也得把原因回给用户 */ }
      return { ok: false, needsReveal: true, path: abs, error: policy.reason, hint: policy.hint }
    }
  }
  try {
    const err = await shell.openPath(abs)
    return err ? { ok: false, error: `系统打不开：${err}`, path: abs } : { ok: true, path: abs }
  } catch (e: any) {
    return { ok: false, error: `打开失败：${e?.message || e}`, path: abs }
  }

}
