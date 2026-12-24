/**
 * “agent 上下文包”（2026-10-22 · 出单卡“规划上下文包 b 版核对补齐”的落地物）
 *
 * 缘起（10-16 进度汇报原话）：暮雨说的痛点是“AI 写代码没全局意识、天天乱改、忘记东西”——
 * 那不是"界面上立规划"（那个 10-16 已经做了：🗂 规划弹窗），而是**给 agent 的项目上下文包**：
 * 一次把该项目的契约 / 规划 / 已有决策 / 进度喂给本地助手。
 *
 * 所以这个模块只干一件事：**把散在六处的现状拼成一段能直接粘贴的 Markdown**。
 * 不总结、不评价、不生成新内容 —— 拼错了才是灾难（agent 会照着错的干）。
 *
 * 六处来源：
 *   ① 立项契约（各 repo 的 `立项契约.md`）
 *   ② 项目登记表三字段（状态 / 路线图 / 欠着）
 *   ③ 方针（`policies/<id>.md`：使命 / 目标 / 边界 / 结构地图）
 *   ④ 有效决策卡（不含已撤销 / 已合并）
 *   ⑤ 未完成的任务卡（按优先级）
 *   ⑥ 最近几条执行日志（只列 id；标题对 agent 没信息量，正文按 id 去读）
 *
 * **缺什么就说什么**：每一节都带 `missing` 说明（"这个项目没立契约"不是空着不提），
 * 因为"没写"和"写了但空"对 agent 是两回事。
 */
import * as fs from 'fs'
import * as path from 'path'
import { parseRegistry, loadAllTasksRaw, getDataDir } from '../data'
// 2026-12-06（卡 阻塞大改--阶段12…4998a755）：阻塞链取数（只含未完成的阻塞源）
import { getBlockerChains } from '../data/tasks'
// 2026-12-06：项目级「在等谁」在 task-data/flags.yaml；读失败必须说，不能假装"没有在等"
import { loadFlags } from './blockFlags'
// 2026-12-06：任务书里的「阻塞」段是纯逻辑（shared），取数在这里
import { buildBlockerBrief, extractDependencies, type InferredDependency } from '../../shared/blockerBrief'
import { isFrozenTask } from '../../shared/frozen'
import { loadDecisions } from '../data/decisions'
import { buildProjectAlias, decisionMatchesProject } from '../../shared/decisionScope'
import { getPolicy } from './policies'
import { readContractFile, repoOfProject } from './tripBoard'
import * as logs from './logs'
// 2026-12-05（抄 WorkBuddy 规划入口第 2 刀）：规划派单自动带硬证据包
import { buildPlanEvidence } from './planEvidence'
// 2026-12-06（P25 记忆不丢）：项目记忆进派单包；无记忆 / 读不到必须分开写。
import { memoryBriefing } from './memory'
// 2026-11-24：把「该 AI 干的活」从用户通知面板搬进派单任务书（见 §6b）
import * as notificationsSvc from './notifications'
import { ensureDispatchSecret, newDispatchNonce, signDispatch } from './dispatchSign'
import { DISPATCH_SETTINGS_DEFAULTS, checkDispatch, dispatchGateText } from '../../shared/dispatchGate'
import { appendDispatchAudit, lastDispatchAttemptMs, readDispatchAudit, readDispatchSettings } from './dispatchConfig'
// 2026-12-08（卡 1207-1 派单回执）：写派单那一刻记一行「这一单为哪一阶段派的」。
// 只落方寸自己的 receipts.jsonl —— 插件侧不知道这件事，跨仓契约不动。
import { appendReceiptIndex } from './dispatchReceipt'
import { describeDispatchDelivery, shouldMarkLogRunning } from '../../shared/dispatchDelivery'
// 2026-12-05：方寸自己清掉旧派单时要登记 —— 不然观察器会把它当成"被取走"（见 dispatchTakeover.ts）
// 2026-12-06：落盘那一刻就登记 file→logId —— 主进程看门狗据此在文件消失后 1~2 秒内翻状态，
// 不依赖某次轮询刚好看见它（插件秒级取走时，快照里可能从没出现过这份文件）。
import { notePrunedDispatch, noteDispatchedFile } from './dispatchTakeover'
import { renderProjectConfigForDispatch } from '../data/projectTemplates'
import { renderSpecForDispatch } from '../data/spec'
// 2026-12-23（硬骨头 1 · 输入层）：已定案旧题进输入包；要问新问题前用 input_gate 查重 / 查冲突。
import { oldAnswerBlock } from './inputGate'
// 开工前安全闸（2026-11-29 · 卡 真实项目开工前安全闸）：派工流程里自动跑，不再靠人记得
import { preflightProject, preflightDispatchBlockText, type PreflightResult } from './preflightProject'
// 写前快照（2026-11-29 · 同一张卡判据 #3）：非 git 项目/数据根不能被 agent 空手改
import { snapshotNonGitProject, snapshotDataRoot, type SnapshotResult } from './preflightSnapshot'
// 开工拷问（2026-11-28）：任务书第一屏就把 6 问摆出来；不写进卡 → 状态闸会拒。
import { INTERROGATION_BRIEF } from '../../shared/interrogation'
// 拷问系统第一刀（2026-12-21）：把待答/被拒/已核拷问回合带进上下文（有上限，不塞整本）。
import { interrogationBriefLines } from '../data/interrogationRounds'
import type { DispatchConsumerProbe, DispatchDelivery } from '../../shared/dispatchDelivery'
// 2026-11-24（暮雨第 2 条）：材料的新鲜度由一份纯判定管，别在包拼装里就地写 if
import { judgeFreshness, freshnessNote, STALE_DAYS } from '../../shared/contextFreshness'
// 2026-11-24（暮雨：「垃圾内容太多」）：瘦身口径也收成一处纯逻辑
import {
  dropStruckBlocks, fixNestedLabelLines, compactStructureMap, slimNote, clipAtPunct,
  HARD_RULES_HEADER, HARD_RULES_UNIVERSAL,
} from '../../shared/packSlim'

export interface ContextPack {
  ok: boolean
  error?: string
  projectId?: string
  projectName?: string
  /** 可直接粘贴的 Markdown */
  text?: string
  chars?: number
  /** 哪些来源是缺的（不许静默：缺了要让 agent / 人一眼看到） */
  missing?: string[]
  /** 每节各收了多少条，便于"这包是不是空的"一眼判断 */
  counts?: { tasks: number; decisions: number; logs: number }
  /** 这一包是给谁用的（2026-12-03）：full = 项目页/规划派单；continuation = 日志续作单；plan-chat = 规划对话 */
  mode?: ContextPackMode
}

/**
 * 上下文包的两种用途（2026-12-03 · 暮雨：「派出去本身就是上下文污染」）。
 *
 * `full`：项目页派单 / 旧规划派单 —— 项目全局现状（契约/方针/决策/卡清单/日志 id）。
 * `continuation`：**日志续作单** —— 这次只做那条日志的下一步，项目全局现状一律不出包。
 * `plan-chat`：**规划对话**（2026-12-20 瘦身）—— 项目全史按提示词里的清单自取；
 *   首条消息只带项目配置 + 硬证据包 + 最近日志 7 个 id，不再把整份上下文包再抄一遍。
 *
 * 为什么必须分：实测一份续作单 9278 字，其中 6321 字（68%）是契约/方针/决策/卡清单，
 * 与"字号 24 个档位，接着做"这一步毫无关系；真正承重的卡（带机器判据）反而一个字没进包。
 */
export type ContextPackMode = 'full' | 'continuation' | 'plan-chat'


const PRIO_RANK: Record<string, number> = { 高: 0, 中: 1, 低: 2 }
const prioRank = (p: unknown) => (String(p ?? '') in PRIO_RANK ? PRIO_RANK[String(p)] : 3)
const asList = (v: unknown): string[] => {
  if (v == null || v === '') return []
  return Array.isArray(v) ? v.map(String) : [String(v)]
}

/**
 * 去掉 Markdown frontmatter（`---\n...\n---`）。
 *
 * 为什么抽依赖前必须去掉：`阻塞:` 这类**字段**是权威值，不该被当成"正文里写着依赖"再抽一遍 ——
 * 那会同时出现"事实"和"推断"两套说法，正是这张卡要防的。
 */
function stripFrontmatter(text: string): string {
  const s = String(text || '')
  const m = /^\s*---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(s)
  return m ? s.slice(m[0].length) : s
}

/** 只留第一句（方案第一条），避免包里塞满长文 —— agent 要的是方向，正文它会自己读卡 */
function firstLine(s: string, max = 90): string {
  const one = String(s || '').replace(/\s+/g, ' ').trim()
  return one.length > max ? one.slice(0, max) + '…' : one
}

/**
 * 一个字段怎么落进包里。
 *
 * ⚠ 不能一律写成 `- **标签**：<整段>`：契约的“不要什么 / 选型定死”是多行长文本（含 Markdown 表格），
 * 塞进一行列表项后，第二行起没有任何缩进 —— 读起来像是"包自己说的话"，而不是契约原文。
 * 所以：短句一行；带换行的原文**原样成块**（表格能正常渲染），只是前面挂一条标签。
 */
function fieldBlock(label: string, v?: string): string[] {
  const t = String(v ?? '').trim()
  if (!t) return [`- **${label}**：（未填）`]
  if (!t.includes('\n') && t.length <= 100) return [`- **${label}**：${t}`]
  return [`- **${label}**：`, '', t, '']
}

/** 读一个文本文件；读不到给空串（节点新鲜度的判断不该因为一次读盘失败就炸掉整包） */
function safeReadText(p: string): string {
  try { return fs.readFileSync(p, 'utf-8') } catch { return '' }
}

function fmtDay(v: unknown): string {
  const s = String(v ?? '').trim()
  if (!s) return ''
  // ISO / 秒级时间戳 / YYYY-MM-DD 都收，只取日期段
  if (/^\d{9,10}$/.test(s)) {
    const d = new Date(Number(s) * 1000)
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : s
  }
  return s.slice(0, 10)
}

/** 生成时间戳（本地时区，不经过 toISOString —— 那会把东八区 13:40 写成 05:40） */
function stampNow(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

/** 卡正文按 `## 小节` 切开（按出现顺序；同名小节各占一条，调用方自己取最后一条） */
function sectionsOf(body: string): { name: string; text: string }[] {
  const src = String(body || '').replace(/\r\n?/g, '\n')
  const heads: { name: string; start: number; end: number }[] = []
  const re = /^##\s+(.+)$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) heads.push({ name: m[1].trim(), start: m.index, end: m.index + m[0].length })
  return heads.map((h, i) => ({
    name: h.name,
    text: src.slice(h.end, i + 1 < heads.length ? heads[i + 1].start : src.length).trim(),
  }))
}

/**
 * 原文截断。**不能用 `clipAtPunct`**：它会把换行压成空格，卡里的表格/代码块会被揉成一行 ——
 * 那对 agent 是语法残缺，比截断更坏。
 */
function cutBlock(text: string, cap: number): { text: string; cut: boolean } {
  const s = String(text || '').trim()
  if (s.length <= cap) return { text: s, cut: false }
  const head = s.slice(0, cap)
  // 尽量断在行尾：表格/代码块被切在半个字符或半行上，对模型是语法残缺
  const at = head.lastIndexOf('\n')
  const body = at > cap * 0.5 ? head.slice(0, at) : head
  return { text: body.trimEnd(), cut: true }
}

/** 按 id 取卡（同顺序返回；取不到的跳过 —— 调用方要明说"没关联卡"） */
function findCardsByIds(ids: unknown): any[] {
  const want = (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean)
  if (!want.length) return []
  let all: any[] = []
  try { all = loadAllTasksRaw('all') } catch { return [] }
  const byId = new Map<string, any>(all.map((t: any) => [String(t?.id || ''), t]))
  return want.map((id) => byId.get(id)).filter(Boolean)
}

/**
 * 按日志正文里写的卡名找卡（**只在唯一命中时返回**，模糊就不猜）。
 *
 * 为什么需要：日志的关联任务是手工填的，实测那条日志 `tasks: []` ——
 * 但正文里明明写着「卡：`界面规范（A+C）+ 深色模式前置` 进行中」。
 * 不认它，续作单就会变成"没关联卡，自己找"，agent 只好去搜，或者干脆按正文旧计划干。
 *
 * 三条边界：
 *   · 只按**标题**比，不读内容（读内容就成了猜）；
 *   · 命中 0 张或 ≥2 张 → 返回 null（重名时让 agent 自己核，不替它选）；
 *   · 只在**本项目**的卡里找（跨项目同名卡很常见）。
 */
function resolveCardByTitle(pid: string, hint: string): any | null {
  const h = String(hint || '').trim()
  if (h.length < 4) return null
  let all: any[] = []
  try { all = loadAllTasksRaw('active') } catch { return null }
  const norm = (s: unknown) => String(s || '').replace(/[\s　]/g, '')
  const nh = norm(h)
  if (!nh) return null
  const hits = all.filter((t: any) => {
    if (!asList(t?.fm?.project).includes(pid)) return false
    const nt = norm(t?.fm?.title)
    if (!nt) return false
    return nt === nh || nt.startsWith(nh + '：') || nt.startsWith(nh + ':') || nh.startsWith(nt)
  })
  return hits.length === 1 ? hits[0] : null
}

const CARD_BLOCK_CAPS: Record<string, number> = { 方案: 500, 验收线: 500, 范围外: 300, 开工拷问: 1100 }

/**
 * 「本卡」节（续作单的核心）。
 *
 * ⚠ 只摘**原文**，不摘要、不改写。卡上常有多轮修订（实测那张界面卡有两份开工拷问，
 * 第一份写着"不改字号"、第二份才是这轮的字号归并）—— 所以「开工拷问」取**最后一份**，
 * 并在节内明写"以最后一轮为准"；不这么做，agent 会照着第一轮的范围声明把真任务判成越界。
 */
function renderCardBlock(t: any): string[] {
  const fm: any = t?.fm || {}
  const id = String(t?.id || '')
  const title = String(fm.title || id)
  const meta = [
    id,
    String(fm.status || '未填状态'),
    fm.priority ? `优先级 ${String(fm.priority)}` : '',
  ].filter(Boolean).join(' · ')
  const out = [`- **${clipAtPunct(title, 60)}**（${meta}）`]
  const secs = sectionsOf(String(t?.body || ''))
  const lastNamed = (name: string): string => {
    for (let i = secs.length - 1; i >= 0; i--) {
      if (secs[i].name.replace(/\s+/g, '') === name) return secs[i].text
    }
    return ''
  }
  let iq = ''
  for (let i = secs.length - 1; i >= 0; i--) {
    if (secs[i].name.startsWith('开工拷问')) { iq = secs[i].text; break }
  }
  const plan = lastNamed('方案')
  const accept = lastNamed('验收线')
  const scope = lastNamed('范围外')
  // 卡上有两份开工拷问时（实测那张界面卡：第一份写着"不改字号"，第二份才是这轮的字号归并），
  // 前面的「范围外」很可能已经作废 —— 必须在标题下就交代清楚，否则 agent 先读到旧范围就停了。
  if (iq) {
    out.push('', '- ⚠ 卡上可能有多轮修订：下面各节**按原文顺序**排；最后一节「开工拷问」是最新的，'
      + '与前面各节冲突时以它为准。')
  }
  const blocks: [string, string][] = [
    ['方案', plan],
    ['验收线', accept],
    ['范围外', scope],
    ['开工拷问（卡上最后一轮 · 原文）', iq],
  ]
  let any = false
  for (const [label, text] of blocks) {
    if (!text) continue
    any = true
    const c = cutBlock(text, CARD_BLOCK_CAPS[label.startsWith('开工拷问') ? '开工拷问' : label] || 500)
    out.push('', `### ${label}`, '', c.text)
    if (c.cut) out.push('', `（截断 —— 全文用 \`fangcun_card id="${id}"\` 取）`)
  }
  if (!any) {
    out.push('', `- ⚠ 这张卡没有「方案 / 验收线 / 范围外 / 开工拷问」原文可摘（正文 ${String(t?.body || '').length} 字）`
      + ` —— 用 \`fangcun_card id="${id}"\` 读全文，**别按日志正文的旧计划开工**。`)
  } else if (iq && !plan && !accept && !scope) {
    out.push('', '- 这张卡没有「方案 / 验收线 / 范围外」三节 —— 这次的范围与判据看上面的开工拷问。')
  }
  out.push('', `- 全文：\`fangcun_card id="${id}"\``)
  return out
}


/**
 * 任务书里的「阻塞」段（2026-12-06 · 卡 `阻塞大改--阶段12…4998a755`）。
 *
 * 消费者是**派出去的 AI 会话**，不是用户：被挡时先解挡它的，只有外部/不可逆才出问卷。
 * 取数三处：卡上的 `阻塞:`（任务级）、`getBlockerChains()`（算先解哪个）、
 * `flags.yaml`（项目级「在等谁」）。段的拼法在 `shared/blockerBrief`（可单测）。
 *
 * ⚠ 读失败 ≠ 没有：flags.yaml 读不出来时在段首明说，不让 AI 以为"本项目没在等谁"。
 */
const BLOCKER_CLOSED = new Set(['完成', '驳回', '已取消'])
function blockerStatusRank(t: any): number {
  const s = String(t?.fm?.status || '')
  if (s === '进行中') return 0
  if (s === '待办') return 1
  if (s === '待验收') return 2
  return 3
}

function blockerBriefLines(pid: string, cards: any[]): string[] {
  let chains: any[] = []
  try { chains = getBlockerChains() as any[] } catch { chains = [] }
  let flags: any[] = []
  let flagsError = ''
  try {
    const f = loadFlags()
    flags = f.ok ? f.doc.flags : []
    if (!f.ok) flagsError = String(f.error || 'flags.yaml 读不出来')
  } catch (e: any) {
    flagsError = String(e?.message || e)
  }
  let projects: any[] = []
  try { projects = parseRegistry(true) as any[] } catch { projects = [] }
  let active: any[] = []
  try { active = loadAllTasksRaw('active') as any[] } catch { active = [] }

  const nextCardOf = (targetId: string) => {
    const rows = active.filter((t) => asList(t?.fm?.project).includes(String(targetId))
      && !BLOCKER_CLOSED.has(String(t?.fm?.status || ''))
      && !isFrozenTask(t))
    rows.sort((a, b) => blockerStatusRank(a) - blockerStatusRank(b)
      || prioRank(a?.fm?.priority) - prioRank(b?.fm?.priority))
    const t = rows[0]
    return t ? { id: String(t.id), title: String(t?.fm?.title || t.id), status: String(t?.fm?.status || '') } : null
  }

  /**
   * 方案 D（2026-12-08 · 卡 `阻塞方案-d…9cfccfa9`）：`阻塞:` 为空时，从**正文**抽依赖。
   *
   * 三条边界（与 `shared/blockerBrief` 的抽取器配套）：
   *   ① 只抽**这次任务书涉及的卡**（`cards`），不扫全库 —— 扫全库既慢又会把别项目的依赖带进来；
   *   ② 已经写了 `阻塞:` 的卡**跳过**：字段是权威，正文只做兜底（有权威就不许再叠推断）；
   *   ③ 抽取结果**不写回**任何文件 —— 只是让 AI 这回看得见。
   */
  const inferred: InferredDependency[] = []
  for (const t of (Array.isArray(cards) ? cards : [])) {
    if (!t) continue
    const id = String(t.id || '').trim()
    if (!id) continue
    // 权威字段非空 → 不抽（否则同一张卡会同时出现"事实"和"推断"两套说法）
    const bl = asList(t?.fm?.blockers)
    if (bl.length) continue
    // ⚠ 用 **frontmatter 之外的正文**：`阻塞:` 等字段不该被当正文抽
    let body = ''
    try { body = stripFrontmatter(String(t.body || '')) } catch { body = String(t.body || '') }
    if (!body.trim()) continue
    inferred.push(...extractDependencies(id, String(t?.fm?.title || id), body))
  }

  const brief = buildBlockerBrief({
    projectId: pid,
    cards: (Array.isArray(cards) ? cards : []).map((t) => ({
      id: String(t?.id || ''),
      title: String(t?.fm?.title || t?.id || ''),
      status: String(t?.fm?.status || ''),
      blockers: asList(t?.fm?.blockers),
    })),
    chains,
    flags,
    projects,
    nextCardOf,
    inferred,
  })
  const lines = brief.lines.slice()
  if (flagsError) lines.unshift(`- ⚠ 项目级旗读取失败：${flagsError}（不是「没有在等」）`)
  return lines
}

export function buildContextPack(
  projectId: string,
  opts: {
    maxTasks?: number
    maxLogs?: number
    mode?: ContextPackMode
    /** 续作单：日志关联的任务卡 id（`tasks: [id]`） */
    taskIds?: unknown
    /** 续作单：日志正文里写的卡名（「卡：`…`」），用于日志没关联任务时的唯一命中 */
    cardTitleHint?: unknown
  } = {},
): ContextPack {
  const pid = String(projectId || '').trim()
  if (!pid) return { ok: false, error: '要说清给哪个项目出上下文包' }

  const reg = (parseRegistry(true) as any[]).find((p) => String(p?.id) === pid)
  if (!reg) return { ok: false, error: `项目登记表里没有“${pid}”` }
  const name = String(reg.name || pid)
  const missing: string[] = []

  // 2026-12-03：日志续作单只带"这次要交的东西"；项目全量现状不出包（见 ContextPackMode 注释）。
  if (opts.mode === 'continuation') return buildContinuationPack(pid, reg, opts)
  // 2026-12-20（用户：提示词臃肿，最近日志只列标题无用）：规划对话不再把全量上下文包
  // 抄进首条消息 —— 模型有 fangcun_context / fangcun_tasks / fangcun_logs 可随时读，
  // 首条消息只留项目配置 + 硬证据包 + 最近日志 id（见 buildPlanChatPack）。
  if (opts.mode === 'plan-chat') return buildPlanChatPack(pid, reg)

  const stamp = stampNow()

  const out: string[] = []
  out.push(`# ${name} · agent 上下文包`, '')
  out.push(`> 生成：${stamp}　项目 id：\`${pid}\``)
  out.push('> 这一包只把现状拼在一起，**不评价、不建议**。要我干啥，看第 5 节和你自己的活儿。')
  out.push('')
  // 开工拷问放在第 1 节之前：agent 一进来先看到“动卡之前要答什么”，
  // 而不是先读一屏现状再往下翻。硬闸在主进程 MCP（进进行中/待验收时查卡正文）。
  out.push(INTERROGATION_BRIEF, '')
  try {
    const iqLines = interrogationBriefLines(pid)
    if (iqLines.length) out.push('## 0b. 拷问系统：待答 / 最近被拒 / 已核（只列上限内几条）', ...iqLines, '')
  } catch { /* 拷问记录读不到不挡上下文包 */ }

  // ── ① 立项契约 ────────────────────────────────────────────────
  const repo = repoOfProject(pid)
  const contract = readContractFile(repo)
  out.push('## 1. 这个项目的边界（立项契约）')
  if (contract.exists) {
    // 2026-11-24（暮雨：「垃圾内容太多」）：契约里的 `~~删除线~~` 是**作者自己划掉的**，
    // Markdown 语义就是"这段不再算数"。留着它等于把已被推翻的规定当现行规矩喂给 agent ——
    // 那不是多给信息，是**给错信息**（本仓的反面教材：一张卡把已被收回的发布说明当方向证据）。
    // 只删成对的 `~~…~~`；落单的 `~~` 原样留着（那是写坏了，不该被我顺手"修好"）。
    for (const [label, v] of [
      ['终态形态', contract.endState],
      ['验收线', contract.acceptLine],
      ['不要什么', contract.notWant],
      ['选型定死', contract.choice],
    ] as const) out.push(...fieldBlock(label, dropStruckBlocks(v).text))
    if (contract.placeholderFields.length) out.push(`- ⚠ 仍是模板占位（不是内容）：${contract.placeholderFields.join('、')}`)
    if (contract.unmatched.length) out.push(`- 另有标准附录：${contract.unmatched.join('、')}`)
    // 2026-11-24（暮雨第 2 条）：**契约原文逐字照搬，但它里面的"当前断点"早就不成立了**。
    // 实测这份契约写着「一屏视图不存在」「6 个项目在方寸零任务卡」—— 两件都做完了。
    // 模型不会怀疑上下文包，所以要么标出过期、要么它就会去建一个已经存在的东西。
    // ⚠ 时间锚只能从**原文**里找：`TripContract` 只暴露六个字段，断点那几行不在里面。
    const contractRaw = repo ? safeReadText(path.join(repo, '立项契约.md')) : ''
    const fresh = freshnessNote('这份契约', judgeFreshness(contractRaw))
    if (fresh) out.push(fresh)
  } else {
    out.push(`- （这个项目还没有立项契约${repo ? `：${repo}` : '（也没登记工作目录）'}）`)
    missing.push('立项契约')
  }
  out.push('')

  // ── ② 登记表三字段 ────────────────────────────────────────────
  // 2026-12-03：这一节是**手写**的，没有日期就等于没有保质期 —— 实测同一屏里
  // 「路线图：AI 规划跑通第一单」与「欠着：①AI 规划还是零单」同时出现，agent 照哪个都行。
  // 契约节有 freshnessNote、这一节零警告，是同一个包纪律只盖了一半；现在标题就写清新鲜度。
  const st = String(reg['状态'] || '').trim()
  const rm = String(reg['路线图'] || '').trim()
  const oweRaw = String(reg['说明'] || '').trim()
  // 「欠着」这个标签由拼包加，登记表里的值本身也常以「欠着：」开头 —— 不去掉就打成「欠着：欠着：」。
  const owe = oweRaw.replace(/^欠着[：:]\s*/, '')
  const regFresh = judgeFreshness([st, rm, owe].join('\n'))
  const regStamp = regFresh.hasAnchor
    ? (regFresh.stale
      ? `最后核实 ${regFresh.anchor}（${regFresh.ageDays} 天前，可能过期）`
      : `最后核实 ${regFresh.anchor}`)
    : '**没有最后核实日期，可能过期**'
  out.push(`## 2. 现在的状态（项目登记表 · 手写 · ${regStamp}）`)
  out.push(st ? `- **状态**：${st}` : '- **状态**：（未填）')
  out.push(rm ? `- **路线图**：${rm}` : '- **路线图**：（未填）')
  out.push(owe ? `- **欠着**：${owe}` : '- **欠着**：（未填）')
  if (!st || !rm || !owe) missing.push('登记表三字段（有未填的）')
  out.push('')

  // ── ③ 方针 ────────────────────────────────────────────────────
  out.push('## 3. 方针')
  const pol = getPolicy(pid)
  if (pol) {
    for (const [label, v] of [
      ['使命', pol.mission],
      ['目标', pol.goal],
      ['场景', pol.scenario],
      ['边界', pol.boundary],
    ] as const) out.push(...fieldBlock(label, v))
    if (pol.structureMap && pol.structureMap.trim()) {
      // 2026-11-24（暮雨：「垃圾内容太多」）：结构地图 1772 字里，
      // 模块表（1035）与规约层（170，含硬约束）是 agent 要的；
      // 「主数据流 / 桌面端数据流」两段描述（542 字）它有仓库可读，是重复劳动。
      // 判据在 `shared/packSlim.compactStructureMap`：**按有没有约束力决定去留，不按文体**。
      const mapCompact = compactStructureMap(pol.structureMap)
      out.push('', '### 结构地图', '', mapCompact.text)
      // 省了什么必须写在包里 —— 不许让 agent 以为它看到了完整那张图
      const mapNote = slimNote(mapCompact.omitted, `policies/${pid}.md`)
      if (mapNote) out.push(mapNote)
      // 2026-11-24（暮雨第 2 条）：结构地图是「一张写下来的现状」，最容易悄悄过期。
      // 判据与共享模块同一份（`shared/contextFreshness`），阈值沿用本仓既有的 90 天。
      const mapFresh = freshnessNote('这张结构地图', judgeFreshness(pol.structureMap))
      if (mapFresh) out.push(mapFresh)
    } else {
      out.push('- ⚠ 没有结构地图（烂地图比没地图危险 —— 别照着猜模块分布）')
    }
  } else {
    out.push('- （这个项目还没立方针）')
    missing.push('方针')
  }
  out.push('')

  // ── ④ 有效决策 ────────────────────────────────────────────────
  out.push('## 4. 已经拍板的事（决策卡 · 只列“有效”）')
  let decs: any[] = []
  try {
    const alias = buildProjectAlias(parseRegistry(true) as { id: string; name?: string }[])
    // ⚠ 2026-11-23：归属判定换成 decisionMatchesProject。
    //   老写法是 `!项目 || 项目 === pid` —— 于是
    //     · 写 `项目: 全局` 的（D-033 模型成本架构 / D-031 数据零外部依赖 / D-032 交付三铁律）
    //       **任何项目都拿不到**（「全局」既不是空串也不等于任何 pid）；
    //     · 写中文名的（`方寸` / `司天`）用 id 查不到。
    //   实测 fangcun-base：老口径 60 条 → 正确口径 71 条，漏 11 条**全是全局规矩**。
    decs = loadDecisions().filter((d) => String(d.状态 || '') === '有效'
      && decisionMatchesProject((d as any).项目, pid, alias))
  } catch {
    decs = []
  }
  /**
   * 决策**自足程度**（2026-11-24 · 暮雨：「垃圾内容太多」）。
   *
   * ## 为什么需要它
   *
   * 这个项目 74 条有效决策里，**41 条是"答题型"**：内容是
   * `K2：在B的基础上，已取消默认隐藏…` / `N2：全部默认开` 这种
   * 「题号 + 选项」的形态。它们都是真决定，但：
   *   · **脱离那道题就读不懂**（"全部默认开"—— 什么叫全部？开什么？）；
   *   · 对 agent 的约束力最弱：它们回答"甲方想要哪个选项"，
   *     而 agent 真正要守的是**"你不能做什么"**。
   *
   * 按日期倒序取 12 条，结果**全是最近三份问卷**，
   * 把 `D-032 交付三铁律` / `D-031 数据零外部依赖` / `D-152 全走DSH` 这些
   * **真正的规矩**全挤出去了 —— 这不是"少几条"，是**给错了方向**
   * （契约里还写着「BYOK 本阶段接」，而 D-152 早已改判"全走DSH"）。
   *
   * ## 判据
   *
   * 自足 = 这句话单独拿出来还看得懂。**只看形态，不看重要性** ——
   * "哪条更重要"是人的判断，我不该替用户打这个分。
   *
   * 所以排序是：**先按自足，再按日期**。同一天里，正着读得懂的排前面。
   */
  const isAnswerShaped = (d: any): boolean => {
    const c = String(d?.内容 || '').trim()
    // `K2：B. …` / `S1：A. …` / `N2：…`（题号 + 冒号，后接选项字母或直接是答案）
    if (/^[A-Z]\d*\s*[：:]\s*[A-D][.、]/.test(c)) return true
    // 只有题号没有内容（"N2：全部默认开" 这种仍算半自足，但排在自足之后）
    return false
  }
  /**
   * 硬规矩（2026-12-03 · 修 e2e-pack-slim 的真红）。
   *
   * 实测：`D-152 全走DSH，方寸无任何理由留自带模型调用` 明明写着"无任何理由"，
   * 却因为形态是 `D4：…`（题号 + 答案）被排进"不自足"那一档，
   * 再被 12-02 的成本页问卷答案（S1/S2/S3…）挤出 12 条上限 ——
   * 于是包里给了 12 条"选哪个选项"，**独独漏掉"模型走哪"这条硬口径**。
   *
   * 判据只认**带禁令/强制词**的那几条（"不许 / 禁止 / 只许 / 不得 / 一律 / 无任何理由"），
   * 不认"必须"（太多"必须做 X"的清单条目会再次淹没决策节）。硬规矩排在自足/日期之前。
   */
  const HARD_RULE_RE = /无任何理由|不许|禁止|只许|不得|一律|不要再/
  const isHardRule = (d: any): boolean => HARD_RULE_RE.test(String(d?.内容 || ''))
  decs.sort((a, b) => {
    const ha = isHardRule(a) ? 0 : 1
    const hb = isHardRule(b) ? 0 : 1
    if (ha !== hb) return ha - hb             // 硬规矩最先
    const sa = isAnswerShaped(a) ? 1 : 0
    const sb = isAnswerShaped(b) ? 1 : 0
    if (sa !== sb) return sa - sb                  // 自足的在前
    return String(b.日期 || '').localeCompare(String(a.日期 || ''))
  })
  // 2026-11-24（暮雨：「垃圾内容太多」）：
  // **别让一份问卷把决策节吃光**。
  //
  // 实测：74 条有效决策里，按日期倒序取 12 条，结果是 **11 条问卷答案**
  // （"K1：A. …" / "N2：全部默认开" 这类）。它们都是真的决定，但**离开了那道题就读不懂**，
  // 而且对 agent 的约束力最弱 —— 它们回答的是"甲方想要哪个选项"，不是"你不能做什么"。
  //
  // 更糟的是被挤掉的：**D-152「全走DSH，方寸无任何理由留自带模型调用」（11-20，排第 19）**
  // —— 而契约 §1 里还写着「LLM 智能层本阶段接（BYOK）」。两条互相矛盾，
  // 包里给了旧的那条、藏了新的那条。这不是"少几条"，是**给了错的方向**。
  //
  // 判据：**同一个出处（同一份问卷 / 同一个来源）最多占 3 条**。
  // 为什么是 3 而不是"每条都要有"：问卷一次能出十来个选项题，
  // 若每条都算，任何限定条数都会被一份新问卷淹没。
  // ⚠ 被挤掉的照旧明说"另有 N 条"，不假装那就是全部。
  const PER_SOURCE_CAP = 3
  /**
   * 把「出处」归到**它的来源**上。
   *
   * ⚠ 第一版直接拿 `出处` 原文当 key，结果**一条都没限住** —— 因为问卷落卡的出处带着题号：
   *     `问卷 方寸-通知默认策略-20261121 · N1`
   *     `问卷 方寸-通知默认策略-20261121 · N2`
   *   每条字符串都不同，于是"同一份问卷"看起来像五个不同来源。
   *
   * 所以取 `· <题号>` **之前**的部分。注意不能简单按 `-` 切 —— 卷名里本来就有 `-`。
   */
  const sourceGroupOf = (src: string): string => {
    const s = String(src || '').trim()
    if (!s) return ''
    const head = s.split('·')[0].trim()
    return head || s
  }
  const seenSource = new Map<string, number>()
  const kept: any[] = []
  for (const d of decs) {
    const src = String(d.出处 || '').trim()
    // 没有出处的**不参与限流**（那种条数很少，且往往是手写的老规矩，更该给 agent 看）
    if (!src) { kept.push(d); continue }
    const g = sourceGroupOf(src)
    const n = seenSource.get(g) || 0
    if (n >= PER_SOURCE_CAP) continue
    seenSource.set(g, n + 1)
    kept.push(d)
  }
  const shownDecs = kept.slice(0, 12)
  /**
   * 一条决策在包里最多占多少字（2026-11-24）。
   *
   * 实测真身：`L1` 那条是 **150+ 字的口述**（"我自己爱用git，一键无脑备份……
   * 顺便问卷功能没做输入保护，刚才我打的字全没了"）—— 它是**真实反馈**，
   * 但作为"现行规矩"它只有前半句有效，后半句是一次事故的具体抱怨。
   *
   * 关键：**截断必须让 agent 知道自己看到的是截断的**，否则它会以为那就是全文。
   * 所以尾部一定带 `…（全文见决策页 <id>）`。
   */
  const DEC_CHAR_CAP = 90
  if (shownDecs.length) {
    // 2026-11-24：**「最新」不等于「最要紧」** —— 这一行必须说清楚，
    // 否则 agent 会以为列出来的就是全部现行规矩，而没列的那些可以不管。
    // 2026-12-03：排序改成「硬规矩 → 自足 → 日期」之后，这一行不能再写"最近"——
    // 否则 agent 会以为列出来的就是最新的，而实际是"硬规矩在前"。
    out.push('- 下面是**部分**现行决策（硬规矩在前，其余按新到旧；**不是全部**，也不等于最要紧的都在这里）：')
    for (const d of shownDecs) {
      const src = String(d.出处 || '').trim()
      // 生效范围只在这条**不是**"本卷"时标出来：满屏都是「本卷」等于没有信息。
      const scope = String((d as any).生效范围 || '').trim()
      const scopeTag = scope && scope !== '本卷' ? `〔${scope}〕` : ''
      const rawContent = String(d.内容 || '').trim()
      const body = clipAtPunct(rawContent, DEC_CHAR_CAP)
      const idTag = rawContent.replace(/\s+/g, ' ').trim().length > DEC_CHAR_CAP
        ? `…（全文见决策页 ${String(d.id || '')}）`
        : ''
      out.push(`- ${fmtDay(d.日期)} · ${scopeTag}${body}${idTag}${src ? `（出处：${src}）` : ''}`)
    }
    if (kept.length > shownDecs.length || decs.length > kept.length) {
      const more = decs.length - shownDecs.length
      out.push(`- …… 另有 ${more} 条，去“决策”页看`
        + (decs.length > kept.length ? `（同一份问卷最多列 ${PER_SOURCE_CAP} 条）` : ''))
    }
  } else {
    out.push('- （没有记过有效决策 —— 这不等于"没有约定"，可能是没人记）')
    missing.push('有效决策卡')
  }
  out.push('')

  // ── ④b 旧答：题库里已经定过案的题（用前检索，别重问）─────────────
  out.push('## 4b. 旧答（已答过的问卷题 · 不要再问；来源：题库存档）')
  try {
    const oldBlock = oldAnswerBlock(pid, 8)
    if (oldBlock.total === 0) {
      out.push('- （题库里还没有已答 / 否决 / 你自判的旧题 —— 不是“没有历史”，是题库里没有已定案条目）')
    } else {
      out.push(...oldBlock.lines)
    }
    out.push('- 问新问题之前先查：`input_gate`（或插件 `fangcun_input_gate`）传 project + ask；同一道已答题会返回旧答且 `blocked=true`，不重问、不拿新答案覆盖旧答。')
  } catch (e: any) {
    out.push('- （旧答读不出：' + String((e && e.message) || e) + ' —— 不是“没有旧答”；先别重问）')
  }
  out.push('')

  // ── ⑤ 未完成的任务卡 ──────────────────────────────────────────
  const maxTasks = opts.maxTasks ?? 15
  const tasks = loadAllTasksRaw('active').filter((t: any) => asList(t?.fm?.project).includes(pid))
  const open = tasks
    .filter((t: any) => {
      const s = String(t?.fm?.status || '')
      return s !== '完成' && s !== '驳回' && !isFrozenTask(t)
    })
    .sort((a: any, b: any) => prioRank(a?.fm?.priority) - prioRank(b?.fm?.priority))
  out.push(`## 5. 还没做完的卡（${open.length} 张${tasks.length !== open.length ? `，另有 ${tasks.length - open.length} 张已完成` : ''}）`)
  if (open.length) {
    for (const t of open.slice(0, maxTasks)) {
      const fm: any = t?.fm || {}
      const meta = [
        String(fm.status || '未填状态'),
        fm.priority ? `优先级 ${String(fm.priority)}` : '优先级未设',
        fm.assignee ? `指派 ${String(fm.assignee)}` : '',
        fm.deadline ? `截止 ${String(fm.deadline)}` : '',
      ].filter(Boolean).join(' · ')
      // 2026-11-24（暮雨：「垃圾内容太多」）：**卡标题在包里要封顶**。
      // 实测真身里有 60+ 字的标题（"【UI 不统一·守卫漏了】6 个真花钱入口只有 2 个带 ¥ 角标
      // —— 因为守卫只读 ProjectsView.vue；同一按钮还有 26/28/28 三种高度"），
      // 一条就顶三行。标题的作用是**让 agent 认出这张卡**，不是把卡读完 —— 正文它会去读。
      const titleRaw = String(fm.title || t.id)
      const title = clipAtPunct(titleRaw, 46)
      out.push(`- **${title}**（${meta}）`)
      const plan = String(t?.body || '').split(/^##\s*方案\s*$/m)[1] || ''
      const step = plan.split(/\r?\n/).map((x) => x.trim()).find((x) => x.startsWith('-'))
      if (step) {
        const stepText = firstLine(step.replace(/^-\s*(\[[ xX]\]\s*)?/, ''))
        // 2026-11-24：**别把标题再说一遍**。实测真身：`[账本] 方寸：备份选型（0.3.4-B …）`
        // 下面紧跟一行 `备份选型（0.3.4-B 数据安全项，10-09 起无下文）` ——
        // 同一句话出现两次，agent 会以为那是"方案的第一步"。
        const dupTitle = stepText && (
          titleRaw.includes(stepText) || stepText.includes(titleRaw)
          || (stepText.length > 12 && titleRaw.slice(0, 12) === stepText.slice(0, 12))
        )
        if (!dupTitle) out.push(`  ${stepText}`)
      }
    }
    if (open.length > maxTasks) out.push(`- …… 另有 ${open.length - maxTasks} 张，去“看板”筛“${name}”看全`)
  } else {
    out.push('- （没有未完成的卡）')
    missing.push('未完成任务卡')
  }
  out.push('')

  // ── ⑤b 被驳回、还没人处理的卡（AI 自己捡；人永远不看返工台）──────────
  // 2026-11-26 用户：「人不用看返工台，永远不用」「AI 直接读驳回的卡开工（还要有限）」。
  // 以前驳回卡只进「体检」面板给用户看 —— 用户不做，等于丢失。
  const rejected = tasks.filter((t: any) => String(t?.fm?.status || '') === '驳回')
  if (rejected.length) {
    out.push(`## 5b. 被驳回的卡（${rejected.length} 张 · AI 自己捡，人永远不看返工台）`)
    out.push('**不设数量上限**：全部逐张处置（最老 / 最高优先级先来），不许因为多就只挑几张或跳过。')
    out.push('能重做的用 `fangcun_write` move 回「进行中」并直接开工；')
    out.push('判定方向已错（驳回理由里写「没必要做 / 方向错 / 大后期」）→ move 到「已取消」，并在卡正文补一句处置理由。不要等用户。')
    for (const t of rejected.slice(0, 3)) {
      const fm: any = t?.fm || {}
      const why = String(fm.reject_reason || fm['驳回理由'] || '未写理由')
      const at = String(fm.reject_at || fm['驳回时间'] || '').slice(0, 10)
      out.push(`- **${clipAtPunct(String(fm.title || t.id), 46)}**（${at || '时间不详'} 驳回：${clipAtPunct(why, 90)}）`)
    }
    out.push('')
  }

  // ── ⑤c 阻塞（2026-12-06 · 卡 阻塞大改--阶段12…4998a755）──────────
  // 消费者是 AI，不是用户：被挡时先解挡它的，只有外部/不可逆才出问卷。
  // 段恒存在（哪怕只有一行「没有」）—— 判据要求每单任务书恰好一段「阻塞」，
  // 缺了 agent 就不知道这段能力存在。
  out.push('## 5c. 阻塞（AI 先解挡它的；用户侧静默）')
  out.push(...blockerBriefLines(pid, open))
  out.push('')

  // ── ⑥ 最近执行日志 ────────────────────────────────────────────
  // 2026-12-20（用户原话：日志标题本就几乎全是无效信息，加进去没用；要写就写 5 条甚至 7 条 id）：
  // 只列 id（最多 7 条），让 agent 按 id 用 fangcun_log 读正文。旧版列 3 条标题，纯占位。
  const maxLogs = opts.maxLogs ?? 7
  let recent: any[] = []
  try {
    recent = logs.listLogs({ project: pid })
      .sort((a: any, b: any) => String(b.created || '').localeCompare(String(a.created || '')))
  } catch {
    recent = []
  }
  out.push(`## 6. 最近做了什么（执行日志 · 最近 ${Math.min(maxLogs, recent.length)} 条 / 共 ${recent.length} 条）`)
  if (recent.length) {
    out.push('只列 id（标题没信息量）；要摘要/正文用 `fangcun_log` 读：')
    for (const l of recent.slice(0, maxLogs)) out.push(`- ${String(l.id || '')}`)
  } else {
    out.push('- （这个项目还没有执行日志）')
    missing.push('执行日志')
  }
  out.push('')

  // ── ⑥b 方寸手上「该 AI 干、还挂着」的事（2026-11-24）────────────────
  //
  // 暮雨原话：「这种弹出来让人什么都做不了的通知有什么意义？本来就是 AI 自己的问题，
  // 要弹也是去弹给 AI 看」。
  //
  // 「卷批准了没落卡」「草案没提成」「技能副本落后」「有反问待重出题」这四类的下一步动作
  // 全在 agent 手里（它有 create_task / stage_plan_propose / qn_propose / 装技能），
  // 用户自己点不动。所以它们从**用户的通知面板**移到**派单任务书**里来 ——
  // 这一节就是那根管子：有过期未处理的 agent 活，就在这里点名，没有就一个字节都不加。
  //
  // 口径：只列 `owner==='agent'` 且**未读**的（已读 = 用户看过了/派过了），
  // 最多 8 条，超出只说还有几条 —— 任务书不该变成第二块通知墙。
  try {
    const agentOwned = notificationsSvc.listNotifications()
      .filter((n: any) => n.owner === 'agent' && !n.read)
      .slice(0, 8)
    if (agentOwned.length) {
      out.push('## 6b. 方寸手上挂着「该 AI 做、还没人做」的事')
      out.push('下面是方寸扫描到的、**下一步动作在 agent 手里**的活（用户点的通知里已不再打扰他）。')
      out.push('开工前先看一眼：与本次任务相关的顺手做掉；不相关的在交回时说一句“没做，因为…”。')
      for (const n of agentOwned) {
        out.push(`- 【${n.type}】${String(n.title || '')}${n.sourceId ? `（${String(n.sourceId)}）` : ''}`)
      }
      const total = notificationsSvc.listNotifications().filter((n: any) => n.owner === 'agent' && !n.read).length
      if (total > agentOwned.length) out.push(`- …… 另有 ${total - agentOwned.length} 条，到通知中心筛「该我做」看全`)
      out.push('')
    }
  } catch { /* 读不到通知不该让整份任务书挂掉 */ }

  // ── ⑥c 项目记忆（2026-12-06 · P25）────────────────────────────────
  // 病根：项目记忆只注入 DSH 的 `fangcun_context`，**派单包一条都不带** ——
  // 派出去的 agent 不知道这个项目踩过什么坑、哪版是好的，于是重问 / 重踩。
  //
  // 三条口径：
  //   ① 只带 ≤5 条 claim（完整证据在记忆库，按 id 自己取）；
  //   ② **无相关记忆**（库里没有这个项目的）与**读不到**（读失败）必须分开写 ——
  //      写成同一句会让 agent 以为项目没记忆，或反过来以为记忆坏了；
  //   ③ 只读（`record:false`）：预览拼包不该把使用强度刷上去、自我固化 top-N。
  out.push('## 6c. 项目记忆（这个项目专属；不是全局核心）')
  try {
    const brief = memoryBriefing(pid, 5, { record: false })
    const items = Array.isArray(brief?.items) ? brief.items.slice(0, 5) : []
    if (!items.length) out.push('- 无相关记忆（不是读不到）')
    else for (const it of items) out.push(`- ${String(it.claim || it.title || '')}（${String(it.id || '')}）`)
  } catch {
    out.push('- 读不到项目记忆（不是“无相关记忆”）')
  }
  out.push('')

  // ── ⑦ 干活时的硬约束 ────────────────────────────────────────────
  //
  // ⚠ 2026-11-24（暮雨：「上下文包有问题也要改，垃圾内容太多」）：
  //   这一节原来把契约的「不要什么」和方针的「边界」**原样再贴一遍** ——
  //   实测 909 / 1109 字（82%）与第 1 节逐行相同。
  //
  //   重复不只是费字，还会**制造两份可漂移的副本**：agent 在同一份包里读到
  //   同一批规矩的两个版本（一个带完整 REV 链、一个被截断），会以为其中一段是补充说明。
  //
  //   所以这一节只留**别处没有的**：一句指路 + 方寸自己的两条通用规矩。
  //   那句指路值得花 40 字 —— 没有它，agent 会看到一个只有两条的"硬约束"节，
  //   反推出"这项目没有别的规矩"。
  out.push('## 7. 干活时的硬约束')
  for (const h of HARD_RULES_UNIVERSAL) out.push(h)
  out.push(HARD_RULES_HEADER)
  out.push('')

  if (missing.length) {
    out.push('---', `⚠ 这一包缺了：${missing.join('、')}。**缺不等于没有**，别拿空白当结论 —— 要么去补，要么问人。`)
  }

  // 2026-11-24（暮雨：「垃圾内容太多」）：
  // `fixNestedLabelLines` 修的是拼包时的**结构塌陷**，不是排版洁癖 ——
  // 实测真身有过 `- 不做：- **运营期要用户手动喂的规划工具**（…）`：
  // 标签后面直接跟列表符，agent 会把它读成一个叫"不做："的条目，
  // 而不是"X 属于不做的那一类"。放在最后统一修，省得每个字段各修一遍。
  const text = fixNestedLabelLines(out.join('\n'))
  return {
    ok: true,
    mode: 'full',
    projectId: pid,
    projectName: name,
    text,
    chars: text.length,
    missing,
    counts: { tasks: open.length, decisions: decs.length, logs: recent.length },
  }
}

/**
 * 规划对话（2026-12-20 · 用户：提示词臃肿，无用内容太多）。
 *
 * 为什么单独一个包型：规划对话的模型手里有 fangcun_context / fangcun_memory_briefing /
 * fangcun_tasks / fangcun_logs / fangcun_qn_list，还能直接读 task-data 下的文件。
 * 实测首条消息 12422 字里 ~8.8k 是上下文包全文，模型随后又调了一遍同样的工具 ——
 * 同一批现状在首条消息与工具结果里出现两遍，只会稀释规则、烧 token。
 *
 * 所以这里只留：
 *   · 一句“项目全史按上面清单自取”的路由；
 *   · 最近执行日志的 id（最多 7 条；标题不塞，用户 2026-12-20 点名无用）。
 * 项目配置、硬证据包（未完成卡 / 驳回卡 / 基线 / 教训）由 dispatchToDsh 另拼在 head 里。
 */
function buildPlanChatPack(pid: string, reg: any): ContextPack {
  const name = String(reg?.name || pid)
  const missing: string[] = []
  const out: string[] = []
  out.push(`# ${name} · 规划对话上下文`, '')
  out.push(`> 生成：${stampNow()}　项目 id：\`${pid}\``)
  out.push('> 项目全史不塞首条消息：按上面清单调 `fangcun_context` / `fangcun_memory_briefing` / '
    + '`fangcun_tasks` / `fangcun_logs` / `fangcun_qn_list`，并读 task-data 下的文件。')
  out.push('> 下面只带最近执行日志的 id（正文用 `fangcun_log` 读）。')
  out.push('')
  // 2026-12-23（用户：立项契约/项目方针太孤例，规划系统要联动）：规划对话首包带两者的摘要 + 路径。
  const repo = repoOfProject(pid)
  const contract = readContractFile(repo)
  out.push('## 立项契约（用户所有 · 只读；Spec 在其 `## 技术规范（Spec）` 节，用 spec_get 读）')
  if (contract.exists) {
    out.push(`- 路径：\`${repo ? `${repo}/立项契约.md` : '立项契约.md'}\``)
    if (contract.endState) out.push(`- 终态：${contract.endState.slice(0, 100)}`)
    if (contract.acceptLine) out.push(`- 验收线：${contract.acceptLine.slice(0, 100)}`)
    if (contract.notWant) out.push(`- 不要什么：${contract.notWant.slice(0, 100)}`)
    if (contract.choice) out.push(`- 选型定死：${contract.choice.slice(0, 100)}`)
  } else {
    out.push(`- （这个项目还没有立项契约${repo ? `：${repo}` : '（也没登记工作目录）'}）`)
    missing.push('立项契约')
  }
  out.push('')
  out.push('## 项目方针（只读）')
  const pol = getPolicy(pid)
  if (pol) {
    out.push(`- 路径：\`policies/${pid}.md\``)
    if (pol.mission) out.push(`- 使命：${String(pol.mission).slice(0, 90)}`)
    if (pol.goal) out.push(`- 目标：${String(pol.goal).slice(0, 90)}`)
    if (pol.boundary) out.push(`- 边界：${String(pol.boundary).slice(0, 110)}`)
  } else {
    out.push('- （这个项目还没有方针卡）')
    missing.push('方针')
  }
  out.push('')
  let recent: any[] = []
  try {
    recent = logs.listLogs({ project: pid })
      .sort((a: any, b: any) => String(b.created || '').localeCompare(String(a.created || '')))
  } catch {
    recent = []
  }
  const maxLogs = 7
  out.push(`## 最近执行日志（共 ${recent.length} 条 · 最近 ${Math.min(maxLogs, recent.length)} 条 id；要正文用 \`fangcun_log\`）`)
  if (recent.length) {
    for (const l of recent.slice(0, maxLogs)) out.push(`- ${String(l.id || '')}`)
  } else {
    out.push('- （这个项目还没有执行日志）')
    missing.push('执行日志')
  }
  out.push('')
  // 2026-12-23（硬骨头 1）：规划对话也要带已定案旧答摘要，问新问题前先 input_gate 查重。
  out.push('## 旧答（已答过的问卷题 · 不要再问；来源：题库存档）')
  try {
    const oldBlock = oldAnswerBlock(pid, 8)
    if (oldBlock.total === 0) {
      out.push('- （题库里还没有已答 / 否决 / 你自判的旧题 —— 不是“没有历史”，是题库里没有已定案条目）')
    } else {
      out.push(...oldBlock.lines)
    }
    out.push('- 问新问题之前先查 `input_gate`（或插件 `fangcun_input_gate`）传 project + ask；同一道已答题会返回旧答且 `blocked=true`，不重问、不拿新答案覆盖旧答。')
  } catch (e: any) {
    out.push('- （旧答读不出：' + String((e && e.message) || e) + ' —— 不是“没有旧答”；先别重问）')
    missing.push('旧答')
  }
  out.push('')
  const text = fixNestedLabelLines(out.join('\n'))
  return {
    ok: true,
    mode: 'plan-chat',
    projectId: pid,
    projectName: name,
    text,
    chars: text.length,
    missing,
    counts: { tasks: 0, decisions: 0, logs: recent.length },
  }
}

/**
 * 续作单（2026-12-03 · 暮雨：「派出去本身就是上下文污染」）。
 *
 * 触发条件：这次派单是从**一条执行日志**发出去的（`logId` 非空）。
 * 这种派单的任务已经写死在日志的「下一步」里，agent 不需要（也不该）先读一遍项目全史再判断该干什么。
 *
 * 带什么：
 *   ① 开工拷问（硬闸，原样）；
 *   ② 本卡 —— 日志关联的卡（`tasks: [id]`），原文摘「方案 / 验收线 / 范围外 / 最后一轮开工拷问」；
 *      没有关联卡就**明说没有**，并指路（正文里的「卡：…」+ `fangcun_search`），绝不静默；
 *   ③ 硬约束（通用两条 + 契约/方针原文的路径）。
 * 不带什么：
 *   契约全文、方针全文、决策清单、未完成卡清单、日志标题 —— 那 6000 多字与"这一步"无关，
 *   而且它们会稀释真正的判据（实测 9278 字里 68% 是这些）。
 *
 * 为什么不摘要契约/方针：本模块的铁律是「不总结、不评价」——摘要本身就是新的失真源；
 * 所以只给**原文路径**，让 agent 自己读。
 */
function buildContinuationPack(
  pid: string,
  reg: any,
  opts: { taskIds?: unknown; cardTitleHint?: unknown },
): ContextPack {
  const name = String(reg?.name || pid)
  const missing: string[] = []
  const out: string[] = []

  out.push(`# ${name} · agent 上下文包（续作单）`, '')
  out.push(`> 生成：${stampNow()}　项目 id：\`${pid}\``)
  out.push('> **续作单**：只带这次要交的东西。项目全量现状（契约 / 方针 / 决策 / 未完成卡 / 日志）'
    + '**不在本包** —— 需要时自己读，别猜。')
  out.push('')
  out.push(INTERROGATION_BRIEF, '')

  out.push('## 本卡（这次要交的东西）')
  const ids = (Array.isArray(opts.taskIds) ? opts.taskIds : [])
    .map((x) => String(x || '').trim()).filter(Boolean)
  const cards = findCardsByIds(ids)
  // 日志没填关联任务时，按正文里的「卡：`…`」找一次；只在**唯一命中**时认（见 resolveCardByTitle）。
  let byTitle = false
  if (!cards.length) {
    const guess = resolveCardByTitle(pid, String(opts.cardTitleHint || ''))
    if (guess) { cards.push(guess); byTitle = true }
  }
  if (cards.length) {
    if (ids.length > cards.length) {
      out.push(`- ⚠ 日志关联了 ${ids.length} 张卡，其中 ${ids.length - cards.length} 张按 id 找不到（可能已归档/删除）`
        + ' —— 别猜，用 `fangcun_card` 核。')
    }
    if (byTitle) {
      out.push('- 这张卡是**按日志正文里写的卡名**找到的（日志本身没关联任务）—— 标题/状态对不上就停下问，别硬做。')
    }
    for (const c of cards) out.push(...renderCardBlock(c))
  } else {
    out.push('- ⚠ **这条日志没有关联任务卡**（日志可以关联任务，关联了派单才会把卡带上）。')
    out.push('- 日志正文里若写了「卡：…」，用 `fangcun_search` 按卡名找它（可能重名，找不准就问用户）；')
    out.push('  **别按日志正文里的旧计划开工** —— 那是上一棒自己的记录，不是这次的任务。')
    missing.push('日志关联的任务卡')
  }
  out.push('')
  if (ids.length) {
    try {
      const iqLines = interrogationBriefLines(pid, ids)
      if (iqLines.length) out.push('## 拷问系统：待答 / 最近被拒 / 已核（只列上限内几条）', ...iqLines, '')
    } catch { /* 读不到不挡续作单 */ }
  }

  // 2026-12-06（卡 阻塞大改--阶段12…4998a755）：续作单也带「阻塞」段 ——
  // 本卡被谁挡着、先解哪个、项目级在等谁。AI 被挡默认先解挡它的，不什么都问用户。
  out.push('## 阻塞（AI 先解挡它的；用户侧静默）')
  out.push(...blockerBriefLines(pid, cards))
  out.push('')

  out.push('## 干活时的硬约束')
  for (const h of HARD_RULES_UNIVERSAL) out.push(h)
  const repo = repoOfProject(pid)
  out.push(`- 本项目的具体边界（不要什么 / 方针边界）原文在 `
    + `\`${repo ? `${repo}/立项契约.md` : '立项契约.md'}\`、\`policies/${pid}.md\` —— **这里不重复，别以为没有**。`)
  out.push('')

  if (missing.length) {
    out.push('---', `⚠ 这一包缺了：${missing.join('、')}。**缺不等于没有**，别拿空白当结论 —— 要么去补，要么问人。`)
  }

  const text = fixNestedLabelLines(out.join('\n'))
  return {
    ok: true,
    mode: 'continuation',
    projectId: pid,
    projectName: name,
    text,
    chars: text.length,
    missing,
    counts: { tasks: cards.length, decisions: 0, logs: 0 },
  }
}

/**
 * 落到 `docs/context-pack-<id>.md`（给"要一份能提交/能贴进别处"的场景）。
 * 只写这一个文件，不碰任何项目仓库。
 */
export function writeContextPackFile(projectId: string): { ok: boolean; path?: string; error?: string; chars?: number } {
  const r = buildContextPack(projectId)
  if (!r.ok) return { ok: false, error: r.error }
  try {
    const { getDataDir } = require('../data') as { getDataDir: () => string }
    const dir = path.join(getDataDir(), 'docs')
    fs.mkdirSync(dir, { recursive: true })
    const p = path.join(dir, `context-pack-${String(r.projectId)}.md`)
    fs.writeFileSync(p, String(r.text), 'utf-8')
    return { ok: true, path: p, chars: r.chars }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** 「发送给 DSH」的派单目录（数据根下的 `.dispatch-dsh/`，不属于任何项目仓库）
 *
 * ⚠ 文案口径：UI 上是「发送给 DSH」（暮雨 2026-11-17：「🧠 派给 DSH 按钮太丑了，
 *   改成『发送给DSH』都能让人看懂」）。目录名与函数名 `dispatchDir` / `dispatchToDsh`
 *   是内部标识，沿用旧名，不跟着改。 */
export function dispatchDir(): string {
  const { getDataDir } = require('../data') as { getDataDir: () => string }
  return path.join(getDataDir(), '.dispatch-dsh')
}

export interface DispatchResult {
  ok: boolean
  error?: string
  /** 派单文件绝对路径 */
  path?: string
  projectId?: string
  chars?: number
  /** 上下文包里缺了哪几处（缺了要当场说，别让 agent 以为"这项目没这些规矩"） */
  missing?: string[]
  at?: string
  /** 派单用途（2026-11-17 暮雨：以后直接在 DSH 里派活做规划） */
  kind?: DispatchKind
  /** 冷却中：这次**没有写任何文件**（renderer 拿它区分"失败"与"等一会儿"） */
  cooling?: boolean
  /** 冷却还剩多少毫秒（拒绝时给出，renderer 拿它起倒计时） */
  leftMs?: number
  /** 本次生效的冷却时长（成功时给出。renderer 照它显示，不许自己另写一个数） */
  cooldownMs?: number
  /** 派单总闸没开（默认态）：这次没有写文件，也不是故障 —— 是用户还没启用 */
  disabled?: boolean
  /** 这次是闸门的哪一条拦下的：disabled / cooldown / daily-cap / concurrency */
  reason?: string
  /** 今天已成功开过的会话数 / 日上限（0 = 不限） */
  today?: number
  dailyCap?: number
  /** 今天还能开几个（-1 = 不限） */
  leftToday?: number
  enabled?: boolean
  /**
   * 这份派单**是不是真的会被消费**（2026-11-24 暮雨第 8 条）。
   *
   * 原话：「如果 DSH 未启动，方寸的 DSH 联动功能（各种派单类）是否会有智能的处理方式？
   * 还是卡着骗用户已成功？」
   *
   * 诚实回答（改之前）：**会骗**。方寸只负责把文件写进 `.dispatch-dsh/`，
   * 消费方是 DSH 里的插件；DSH 没开 = 没人来取 = 文件静静躺着。
   * 而界面弹的是绿色 `已发送给 DSH：「X」的上下文包……DSH 那边会冒出一个新会话`，
   * 用户以为派成功了，实际什么都不会发生。
   *
   * 现在成功路径带上这个信号，由渲染层把话说全：
   *   · `queued`      —— 文件已落盘，**但要等 DSH 打开后由插件消费**（不是"已经开工"）；
   *   · `sent`        —— 宿主明确回报已开（当前文件通道拿不到这个，保留值待真通道）；
   *   · `will-consume`—— 探测到消费方在场（DSH 在跑且插件装着），8 秒内会被取走。
   *
   * ⚠ 判据只认**能核实的东西**（DSH 进程 / 插件装没装）。探测不到就报 `queued`，
   *   绝不因为"探测不到"就说成功 —— 那正是这条要治的病。
   */
  delivery?: 'queued' | 'will-consume' | 'sent'
  /** 给界面直接显示的一句话（delivery 的人话版；UI 不许自己另编一套） */
  deliveryHint?: string
  /** 消费方是否在场（探到了 = 真的有人在取；没探到 / 没核实 = false） */
  consumerPresent?: boolean
  /** 这条派单是从哪条日志派出去的（空 = 从项目页派的，不涉及日志） */
  logId?: string
  /** 那条日志现在是不是「进行中」（2026-11-24 第 1 条：派单成功后自动标） */
  logRunning?: boolean
  /** 没标上 / 没动它的原因（有值 ≠ 派单失败；派单文件已经落盘了） */
  logRunningError?: string
  /**
   * 开工前安全闸的结果（2026-11-29；2026-12-02 起脏工作区不再拦）。
   * `ok:false + reason:'preflight'` = 这次**一个文件都没写**（detached HEAD / 快照失败这类
   * 真不能开工的情形）。脏工作区不会走到这里 —— 它会带着 `fileOverlap` 正常派出。
   */
  preflight?: PreflightResult
  /** 写前快照（非 git 项目 / 方寸数据根）：这次开工前已经把可回滚的包打好了 */
  preflightSnapshot?: SnapshotResult
  /**
   * 这次任务书里提到的文件，与工作区里**已有未提交改动**的交集（2026-11-29）。
   * 不是硬闸：只在任务书开头写清“这些文件别人正在改”，避免第二个人 `git add -A` 带走。
   * 空 = 没发现交集。
   */
  fileOverlap?: string[]
}

/**
 * 派单冷却（2026-11-20 · 暮雨；2026-11-21 改为**共享设置**驱动）。
 *
 * 暮雨原话：「规划类派活类任务的按钮有没有冷却机制？比如点一次倒计时 10s，
 *   防止用户狂点开一堆会话浪费钱。」
 *
 * **没有冷却时是什么样**：点一次 = 写一份派单文件；插件每 8 秒消费最新一份并
 * `agents.create` + `followup`，也就是真的开一个模型会话、烧一份上万字的上下文。
 * 连点 N 次就是 N 个会话 —— 钱是按会话烧的，手滑一次就翻倍。
 *
 * 2026-11-21 起冷却**不再是一个写死的 10 秒常量**：
 *   · 出厂总闸是关的（`dispatchEnabled:false`）；
 *   · 用户打开之后，冷却秒数 / 日上限 / 在途数从
 *     `<数据根>/.dispatch-dsh/dispatch-settings.json` 读；
 *   · 判据只有一条（`shared/dispatchGate.ts#checkDispatch`），插件消费端用同一套。
 *
 * ⚠ 这一层只是第二道闸。真正防滥用的是「默认关 + 签名」：
 *   文件在不在都不该等于"可以开会话"。
 */
export const DISPATCH_COOLDOWN_MS = DISPATCH_SETTINGS_DEFAULTS.cooldownSec * 1000

/**
 * 距离冷却结束还有多少毫秒（0 = 可以派）。**纯读**，不改状态。
 *
 * 从审计真身算，不靠内存 —— 重启后方寸与插件的答案才是同一个：
 * 内存里记"10 秒内派过"会在下一进程里凭空消失，而钱已经花过了。
 */
export function dispatchCooldownLeft(projectId: string, now: number = Date.now()): number {
  const pid = String(projectId || '').trim()
  if (!pid) return 0
  const gate = checkDispatch(pid, readDispatchSettings(), readDispatchAudit(), now)
  return gate.reason === 'cooldown' ? gate.leftMs : 0
}

/**
 * 把同一个项目**还没被插件消费**的旧派单删掉，只留这次写的那份。
 *
 * 为什么必须清：插件每 8 秒消费**最新一份**。如果 DSH 没开着，用户每 10 秒点一次
 * 就会堆一份；等 DSH 一开，插件会一份一份全开成会话 —— 那些都是旧点击的幽灵，
 * 用户早就不记得自己点过，但钱照烧。
 *
 * 只删**同一个项目**的：别的项目的派单是另一次操作，不动。
 * 删不掉就留着（Windows 上可能正被插件读着）—— 少删一份比删错一份强。
 */
function pruneStaleDispatches(dir: string, projectId: string, keepName: string): void {
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return }
  const prefix = `dispatch-${projectId}-`
  for (const name of names) {
    if (name === keepName || !name.startsWith(prefix)) continue
    // 文件名：dispatch-<项目 id>-<14 位时间戳>.md。用"剩余部分正好是时间戳"判定，
    // 不用正则抓 `.+-(\d{14})` —— 那会把 `a` 项目的文件当成 `a-b` 项目的（前缀包含）。
    if (!/^\d{14}\.md$/.test(name.slice(prefix.length))) continue
    try {
      fs.unlinkSync(path.join(dir, name))
      // 2026-12-05：这是**方寸自己**清掉的，不是 DSH 取走的 —— 登记一下，
      // 免得观察器把它当成"被取走"而把日志错标「进行中」（见 dispatchTakeover.ts）。
      notePrunedDispatch(name)
    } catch { /* 正被插件读着就下次再说 */ }
  }
}

/**
 * 派单用途。
 *
 * 暮雨 2026-11-17 定案：「规划功能几乎要全部重做……现在定死了 DSH 绑方寸，
 * **以后可以直接在 DSH 里派活做规划**。」
 *
 * 所以同一根管子上要跑两种活，而它们对模型的要求完全不同：
 *   · `work` 开工：**改代码/改卡**（0.6.0 只有这一种）；
 *   · `plan` 规划：**产出可机检的判据**，不许直接开干。
 *
 * ⚠ 缺省 `work`：老派单文件没有这个字段，行为必须与 0.6.0 完全一致。
 */
export const DISPATCH_KINDS = ['work', 'plan'] as const
export type DispatchKind = typeof DISPATCH_KINDS[number]

export function normalizeDispatchKind(raw: unknown): DispatchKind {
  const k = String(raw ?? '').trim().toLowerCase()
  return (DISPATCH_KINDS as readonly string[]).includes(k) ? (k as DispatchKind) : 'work'
}

/**
 * 把某个项目的上下文包**发送给 DSH**（2026-11-17）。
 *
 * ⚠ 文案口径：UI 上是「发送给 DSH」，不是「派给 DSH」。
 *   暮雨 2026-11-17：「🧠 派给 DSH 按钮太丑了，改成『发送给DSH』都能让人看懂」。
 *   函数名 `dispatchToDsh` 与 IPC 通道 `context:dispatchDsh` 是内部标识，沿用旧名。
 *
 * 暮雨原话：「管子现在就做，它是其他一切的前提。」
 *
 * ## 为什么是"写文件"而不是"直接调 DSH"
 *
 * 三方各有硬边界，只有文件能同时满足：
 *   ① 方寸**不 import DSH 的任何东西**（它连 DSH 有没有装都只是只读探测）；
 *   ② 插件**不 import 方寸代码**（`test/plugin.test.mjs ③` 钉着）；
 *   ③ 两边都不能把上万字的上下文包塞进命令行参数。
 *
 * 所以：**方寸写一份派单文件，插件看见就消费**。跨进程只经文件，谁也不用知道对方的内部。
 *
 * ## 为什么是"一次一份"，不是队列
 *
 * 队列要处理排序、去重、失败重试、堆积清理 —— 那是另一个子系统。
 * 而「发送给 DSH」是**人在界面上点一次的即时动作**，同时点两次的语义本来就是"最后一次算"。
 * 所以：**同名覆盖**，插件消费后**删掉**。简单到不会坏。
 *
 * ⚠ 不在这里调 `exec` / `spawn` 去戳 DSH —— 方寸不知道 DSH 在不在、是哪个 profile。
 *   那是插件的活（它在 DSH 进程里，天然知道）。
 *
 * @param kind `work`（默认，马上干活）或 `plan`（做规划，产出机检判据）。
 *             认不出的值回落 `work` —— 不许静默升级成 plan，那会让模型莫名被要求写判据。
 * @param now 模拟时刻（只给测试/回放用）。真实调用不传 = 现在。
 *            冷却判定与文件头 `at` 都用它，测试才不用真等 10 秒。
 */
export interface DispatchOptions {
  /**
   * 旧参数，保留只为兼容（2026-12-02 起**脏工作区一律放行**）。
   * 暮雨 2026-12-02：「真没提交我也得派活，让 AI 帮我检查再提交」——
   * 拦一下就只是多一次点击，真防护是任务书里的 fileOverlap 点名 + 提交前检查。
   * detached HEAD / 不是 git 仓库这两类仍照原判据处理，不因它放行。
   */
  allowDirty?: boolean
  /**
   * 只读任务（架构图生成 / 扫描这类**不写项目文件**的派单）。
   * 不检查工作区脏不脏，也不打写前快照 —— 它不改文件，脏工作区拦它没有意义
   * （2026-11-29 用户实测：架构图派单被 `.workbuddy/` `design/` 两个未提交改动拦死）。
   * 仍然只对登记了仓库路径的项目生效；没仓库的照旧跳过。
   */
  readOnly?: boolean
}

/**
 * 派单前的开工安全闸（2026-11-29；2026-12-02 改：脏工作区不再拦）。
 *
 * 只对 `work` 生效：`plan` 是只读规划，不该因为工作区脏而被拦。
 * 项目没登记仓库路径（纯记忆/台账类项目）→ 没东西可扫，跳过。
 *
 * 通过不了怎么办（三条路，别混）：
 *   · 脏工作区 → **不拦**（暮雨 2026-12-02：「真没提交我也得派活，让 AI 帮我检查再提交」）。
 *     仍然把脏文件带回去，任务书里点名“不要一起提交”；真防护在任务书与提交前检查，不靠弹窗。
 *   · detached / 不是 git → 不是 git 的项目**可以开工**，但必须先打写前快照；
 *   · 方寸自己的数据根 → 即使 git 干净，task-data / memory 也不在 git 里，先打数据快照。
 */
interface PreflightGate {
  block?: PreflightResult
  snapshot?: SnapshotResult
  /** 工作区已有未提交改动（现在总会填：脏不再拦，但任务书要能点名） */
  dirty?: string[]
  dirtyCount?: number
}

function samePath(a: string, b: string): boolean {
  try {
    return path.resolve(fs.realpathSync(a)).toLowerCase() === path.resolve(fs.realpathSync(b)).toLowerCase()
  } catch {
    return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  }
}

function preflightBeforeDispatch(projectId: string, kind: DispatchKind, opts?: DispatchOptions): PreflightGate {
  if (kind !== 'work') return {}
  // 只读派单（架构图等）不碰项目文件：工作区脏不脏与它无关，也不该打快照。
  if (opts?.readOnly) return {}
  const repo = repoOfProject(projectId)
  if (!repo) return {}

  const dataDir = getDataDir()
  // ① 数据根：git 不保护 task-data / memory，永远先打数据快照（干净也要打）
  if (samePath(repo, dataDir)) {
    // 2026-12-02：脏工作区不再拦（用户工作流：没提交也要派，让 AI 检查再提交）。
    // allowDirty 恒为 true；脏文件仍回传，任务书照旧点名“不要一起提交”。
    const pf = preflightProject(repo, { allowDirty: true })
    if (!pf.ok && pf.code !== 'not-git') return { block: pf }
    const snap = snapshotDataRoot(projectId, dataDir)
    if (!snap.ok) {
      return { block: { ...pf, ok: false, code: 'error', reason: `数据根写前快照失败：${snap.error || '未知原因'}` } }
    }
    return { snapshot: snap, dirty: pf.dirty, dirtyCount: pf.dirtyCount }
  }

  // ② 普通 git 项目：脏不拦（回传文件清单）；detached / 读不到仍按原判据
  const pf = preflightProject(repo, { allowDirty: true })
  if (pf.ok) return { dirty: pf.dirty, dirtyCount: pf.dirtyCount }
  if (pf.code !== 'not-git') return { block: pf }

  // ③ 非 git 项目：不空手开工 —— 先打整目录快照（排除 node_modules/.git 等重目录）
  const snap = snapshotNonGitProject(projectId, repo, dataDir)
  if (!snap.ok) {
    return {
      block: {
        ...pf,
        ok: false,
        code: 'error',
        reason: `${pf.reason || '不是 git 仓库'}；${snap.error || '写前快照失败，不能空手开工'}`,
      },
    }
  }
  return { snapshot: snap }
}

/**
 * 从 `git status --porcelain` 一行里取路径（含重命名两侧）。
 * 只用于“这次任务书提到了没有”的提示，不参与安全闸判定。
 */
function dirtyPaths(line: string): string[] {
  let p = String(line || '')
  // porcelain 是 "XY path"；但 `git()` 会 trim 整段输出，首行开头的状态空格可能被吃掉，
  // 所以不能死按 slice(3)（会把 `src/...` 切成 `rc/...`）。
  p = p.replace(/^\s*[A-Z?!]{1,2}\s+/, '').trim()
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1)
  if (p.includes(' -> ')) {
    return p.split(' -> ').map((x) => x.replace(/^"|"$/g, '').trim()).filter(Boolean)
  }
  return p ? [p] : []
}

/**
 * 任务书与“工作区已有未提交改动”的文件交集（2026-11-29）。
 *
 * 为什么只提示不拦：这是 P3「两张在办的卡文件集有交集时当场提示」的最小版 ——
 * 第二个 agent 开工时，工作区里已有的未提交改动通常就是第一个 agent 正在改的文件。
 * 拦死会误伤（同一批文件本来就要一起改）；只提示、写进任务书，让第二个 agent 知道
 * **不要 `git add -A` / `git stash` / `git checkout -- .`**。
 */
/**
 * 任务书里是否**点名**了这个路径（2026-12-01 · 用户第 5 条）。
 *
 * 旧实现是 `text.includes(norm)`：仓库根一个 0 字节的垃圾文件叫 `1`，
 * 于是任何任务书（里面总有“第 1 条 / 1.”）都会命中它，**每次派单**都顶一条
 * 「开工前现场：这些文件已经有未提交改动 - 1」——用户问“会不会成为每日噪音”，
 * 答案是会，而且它当时已经在响了。
 *
 * 现在两条：① 短于 3 个字符的路径不参与（`1` 这种不是证据）；
 * ② 匹配必须落在路径边界上（前后不能紧贴字母 / 数字 / `_ . -`），
 *    避免把 `a1.md` 当成 `1`、把 `xapp.ts` 当成 `app.ts`。
 */
function mentionsPath(text: string, norm: string): boolean {
  if (norm.length < 3) return false
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const before = '(^|[^A-Za-z0-9_.\\-])'
  const after = '(?=$|[^A-Za-z0-9_.\\-])'
  if (new RegExp(before + esc(norm) + after).test(text)) return true
  const base = norm.split('/').pop() || ''
  // 短名（`a.md`）只认完整路径；带扩展名的 6 字以上文件名才允许单说名字
  if (base.length < 6 || !base.includes('.')) return false
  return new RegExp(before + esc(base) + after).test(text)
}

function findDirtyOverlap(text: string, dirty: string[]): string[] {
  const out: string[] = []
  const generic = new Set(['readme.md', 'package.json', 'package-lock.json', 'agents.md', 'license', '.gitignore'])
  for (const line of dirty) {
    for (const raw of dirtyPaths(line)) {
      const norm = raw.replace(/\\/g, '/').replace(/^\.\//, '')
      const base = norm.split('/').pop() || ''
      if (!base || generic.has(base.toLowerCase())) continue
      if (mentionsPath(text, norm) && !out.includes(norm)) out.push(norm)
    }
  }
  return out.slice(0, 20)
}

export function dispatchToDsh(
  projectId: string,
  kindRaw?: unknown,
  now: number = Date.now(),
  consumer?: DispatchConsumerProbe | null,
  opts?: DispatchOptions,
): DispatchResult {
  return dispatchMessageToDsh(projectId, kindRaw, '', now, consumer, '', opts)
}

/**
 * 带一段「这次要做的事」的派单（2026-11-20 · D-150）。
 *
 * 为什么要有它：文档拆卡 / 出单不再调方寸自己的模型（问卷 D2 选 B：都改成 DSH 派单），
 * 但这两件事**不是**通用的“开工”或“做规划”——它们需要一句明确的任务书：
 *   · 文档拆卡：把下面这份文档拆成≤20 张待审批卡；
 *   · 出单：从台账+决策卡派生下一批 3-8 张待审批卡。
 * DSH 插件仍按 `kind=work` 开会话；`prefix` 会放在上下文包**前面**，agent 一进来先看到它。
 *
 * ⚠ 不是“自由文本派单口”：prefix 由界面固定生成（不是 agent 传入），
 *   冷却/旧派单清理/文件头格式与 `dispatchToDsh` 完全同一套。
 *
 * @param prefix 这次要做的事（Markdown）。空串 = 与 `dispatchToDsh` 逐字一致。
 */
/**
 * 派单成功后把**这一条**日志标为「进行中」（2026-11-24 · 暮雨第 1 条）。
 *
 * 暮雨原话：「建议方寸日志派活成功后日志自动标进行中（**未测试过绑定日志全组派活**）。」
 *
 * 后半句是提醒，不是需求：把"绑定的一整组"一起拉起来是**另一个决定**
 * （组里可能有几条是已经做完的，硬拉回来会毁掉它们的完成时间与保留期）。
 * 所以这里只动传进来的那一条；全组开关仍由用户在界面上点。
 *
 * 三种情况都返回结构化结果而不是抛：
 *   · 没传 logId（项目页派的单，不涉及日志）→ `{running:false}`，不是错误；
 *   · 日志不存在 / 已被销毁 → 记一条警告，派单照常成功；
 *   · 已经是进行中 → 幂等成功（重复派单不会出错）。
 *
 * ⚠ **绝不影响派单结果**：派单文件已经落盘了，那件事已经发生了。
 *   为了"标个状态"去报派单失败，会让用户以为没派出去 —— 那是更大的谎。
 *
 * 2026-12-03 追加（暮雨：「没开 DSH 居然也给我把日志标进行中，如果再过一个月 DSH 还没开呢？」）：
 * **没人会去取的时候不标「进行中」**。`delivery!=='will-consume'/'sent'` = DSH（或插件）不在场，
 * 这份文件只会躺在队列里；此时把日志标成"在跑"是拿状态撒谎 ——
 * 日志页会给它挂一枚「排队中 · 等 DSH」的角标（状态源是队列文件本身，取走即消失）。
 */
function markLogRunningAfterDispatch(
  logId?: string,
  delivery?: DispatchDelivery,
): { running: boolean; error?: string } {
  const id = String(logId || '').trim()
  if (!id) return { running: false }
  // 消费方不在场：只排队，不算开工。这里返回原因（UI 会显示在 toast 与日志卡片上）。
  // 判据单点在 `shared/dispatchDelivery#shouldMarkLogRunning`（能被机器判，见 e2e-dispatch-delivery）。
  if (!shouldMarkLogRunning(delivery)) {
    return {
      running: false,
      error: 'DSH 没开着（或插件没装）—— 这份派单只是排进队列，没人会去取，所以没标「进行中」',
    }
  }
  try {
    const cur = logs.getLog(id)
    if (!cur) return { running: false, error: `日志不存在（${id}），没标进行中` }
    // 只拉"待处理"这一格：已完成 / 已归档的日志不该被一次派单悄悄改写生命周期
    // （它们有自己的 runningFrom 记忆机制，走 setLogRunning 的常规入口才对）。
    if (cur.status !== 'active') {
      return { running: false, error: `日志是「${cur.status === 'completed' ? '已完成' : '已归档'}」，没自动改回进行中` }
    }
    if (cur.running === true) return { running: true }
    const r = logs.setLogRunning(id, true)
    return r.ok ? { running: true } : { running: false, error: r.error || '标记失败' }
  } catch (e: any) {
    return { running: false, error: String(e?.message || e) }
  }
}

export function dispatchMessageToDsh(
  projectId: string,
  kindRaw: unknown,
  prefix: string,
  now: number = Date.now(),
  /** 消费方探测结果（2026-11-24）：不传 = 没核实到，措辞退回最保守的那种 */
  consumer?: DispatchConsumerProbe | null,
  /**
   * 这条派单是从哪条执行日志派出去的（2026-11-24 暮雨第 1 条）。
   *
   * 原话：「建议方寸日志派活成功后日志自动标进行中（未测试过绑定日志全组派活）。」
   *
   * 为什么该自动标：日志的「进行中」是**手动开关**（2026-09-28 用户第 2 条定的：
   * 只能手动打、可撤销）。但"从日志页点了发送给 DSH"这件事**本身就是一次开工动作** ——
   * 用户已经用行为说明了"这条现在在跑"，再让他去点一下开关是把同一件事做两次。
   *
   * 三条边界（不做就越界成"替用户改状态"）：
   *   ① **只在派单真成功之后**才标（排队成 `ok:true` 就算成功 —— 文件已落盘会被消费）；
   *   ② **只动这条日志自己**，不碰它的附属日志（暮雨那句"未测试过绑定日志全组派活"
   *      就是在提醒这件事：全组一起拉起来是**另一个决定**，不能顺手替他做了）；
   *   ③ 失败不报给用户（杀不了派单），但要如实写进返回值，免得"标没标上"变成猜。
   */
  logId?: string,
  /** 2026-11-29：开工安全闸的放行开关（只有用户明确确认“要一起改”才传） */
  opts?: DispatchOptions,
  /**
   * 派单回执索引（2026-12-08 · 卡 1207-1）：这一单是**为哪一阶段**派的。
   *
   * 由来：`audit.jsonl` 里只有 at/project/kind/sessionId/file，**没有阶段**；
   * 实测 51 个派单会话里只有 2 张卡写过自己的 sessionId —— 所以「派完之后
   * 这个阶段到底做成什么样」在数据上根本没接上。这一项只落到方寸自己的
   * `receipts.jsonl`（插件不知道、也不需要知道），不动跨仓契约。
   */
  receipt?: { stageId?: string; planFile?: string },
): DispatchResult {
  const pid = String(projectId || '').trim()
  if (!pid) return { ok: false, error: '没给项目 id' }
  const kind = normalizeDispatchKind(kindRaw)
  const pre = String(prefix || '').trim()

  // ① 总闸：**先判，不建包、不写文件**。
  //    2026-11-21 改口径：出厂默认关（`enabled:false`），没被用户显式打开之前，
  //    任何路径都开不出会话。冷却 / 日上限 / 在途是打开之后的第二道闸。
  //    判据只有一条（shared/dispatchGate.ts），插件消费端用的是同一套。
  const settings = readDispatchSettings()
  const gate = checkDispatch(pid, settings, readDispatchAudit(), now, 0, lastDispatchAttemptMs(pid))
  if (!gate.ok) {
    // 拒单也留痕（audit.jsonl）：这是"到底是谁在开会话"的唯一凭据。
    // 只数 ok:true 的算额度，所以这些行不会消耗当天配额。
    appendDispatchAudit({
      ok: false,
      reason: gate.reason,
      stage: 'gui-gate',
      source: 'gui',
      project: pid,
      kind,
    })
    const error = dispatchGateText(gate)
    if (gate.reason === 'disabled') {
      return {
        ok: false,
        disabled: true,
        enabled: false,
        reason: 'disabled',
        error,
        projectId: pid,
        kind,
      }
    }
    if (gate.reason === 'cooldown') {
      return {
        ok: false,
        cooling: true,
        leftMs: gate.leftMs,
        enabled: true,
        reason: 'cooldown',
        error,
        projectId: pid,
        kind,
      }
    }
    return {
      ok: false,
      enabled: true,
      reason: gate.reason,
      today: gate.today,
      dailyCap: gate.dailyCap,
      leftToday: gate.leftToday,
      error,
      projectId: pid,
      kind,
    }
  }

  // ①b 开工前安全闸（2026-11-29；2026-12-02 起脏工作区不再拦）。
  //    detached HEAD / 快照失败仍**失败即停，一个文件都不写**；
  //    脏工作区带着文件清单继续走 —— 任务书里点名“不要一起提交”（见下面 fileOverlap）。
  const gateResult = preflightBeforeDispatch(pid, kind, opts)
  if (gateResult.block) {
    return {
      ok: false,
      reason: 'preflight',
      preflight: gateResult.block,
      error: preflightDispatchBlockText(gateResult.block),
      projectId: pid,
      kind,
      enabled: true,
    }
  }

  // 2026-12-03（暮雨：「派出去本身就是上下文污染」）：从执行日志派出的单子 = 续作单。
  // 只带本卡 + 硬约束；项目全史（契约/方针/决策/卡清单）不再拖进来。
  // 日志的关联任务（`tasks: [id]`）是"本卡"的唯一来源 —— 没有就由包自己明说"没关联卡"，不猜。
  let logEntry: any = null
  if (logId) {
    try { logEntry = logs.getLog(String(logId)) } catch { logEntry = null }
  }
  // 日志正文里常写着「卡：`名字` 进行中」—— 日志没填关联任务时，这是唯一的卡名线索。
  // 只认反引号包起来的名字（那是有意写的引用），不吃自由散文。
  const titleHint = (() => {
    const m = /卡[：:]\s*`([^`\n]{2,80})`/.exec(String((logEntry && logEntry.content) || ''))
    return m ? m[1].trim() : ''
  })()
  // 2026-12-20（用户：规划提示词臃肿）：`fc-plan mode: chat`（规划对话）不再把整份上下文包
  // 抄进首条消息；项目全史由模型按提示词清单调工具/读文件自取。旧规划派单（full/targeted）
  // 与上下文包全量模式不动。
  const planChat = kind === 'plan'
    && /<!--\s*fc-plan\s+v1[\s\S]*?^\s*mode:\s*chat\s*$/m.test(pre)
  // 2026-12-22：筹划（mode: shape）从一句话起家，还没有项目登记、也没有卡 / 问卷。
  // 它不读上下文包（更不读卡）—— 记录就是 task-data/筹划/<id>.json；正文只带标记，
  // 由 DSH 插件按筹划模式建会话。不先登记项目，也不把“没有项目”当失败。
  const shapeDispatch = kind === 'plan'
    && /<!--\s*fc-plan\s+v1[\s\S]*?^\s*mode:\s*shape\s*$/m.test(pre)
  // 2026-12-23：项目问答（mode: qa）—— 也不拼上下文包：答案只认真实产物（代码 / 仓库 /
  // 测试 / 会话），任务卡、日志、决定不是这条线的输入。问题本体在问答记录里，由插件读。
  const qaDispatch = kind === 'plan'
    && /<!--\s*fc-plan\s+v1[\s\S]*?^\s*mode:\s*qa\s*$/m.test(pre)
  const r = (shapeDispatch || qaDispatch)
    ? { ok: true, projectId: pid, projectName: '', text: pre, missing: [] as string[] }
    : buildContextPack(pid, logId
      ? {
        mode: 'continuation',
        taskIds: (logEntry && logEntry.taskIds) || [],
        cardTitleHint: titleHint,
      }
      : { mode: planChat ? 'plan-chat' : 'full' })
  if (!r.ok) return { ok: false, error: r.error || '上下文包没生成出来' }

  try {
    const dir = dispatchDir()
    fs.mkdirSync(dir, { recursive: true })
    const at = new Date(now).toISOString()
    // 文件名带时间戳 + 项目：插件按时间戳挑最新的一份，人能一眼看出是什么时候派的。
    // kind 不进文件名 —— 文件名要短；用途在头部，人和插件都读得到。
    const stamp = at.replace(/[-:T]/g, '').slice(0, 14)
    const p = path.join(dir, `dispatch-${String(r.projectId)}-${stamp}.md`)
    // 2026-12-05：规划派单 = 任务书 + 硬证据包 + 上下文包。证据包只在 plan 上，work 不塞。
    const evidence = kind === 'plan' && !shapeDispatch && !qaDispatch ? buildPlanEvidence(String(r.projectId)) : ''
    // 2026-12-15（卡 299b3560）：项目模板配置（工作规则 / 技能 / DSH 归属）随任务书下发；
    // 没有套过模板的项目返回空串，老行为逐字不变。
    const projectConfig = (shapeDispatch || qaDispatch) ? '' : renderProjectConfigForDispatch(String(r.projectId))
    // 2026-12-23：项目硬规范（Spec）随每一单下发；没有 Spec 也带警告块（不让模型自行加功能）。
    const projectSpec = (shapeDispatch || qaDispatch) ? '' : renderSpecForDispatch(String(r.projectId))
    const head = (shapeDispatch || qaDispatch) ? '' : [pre, projectSpec, projectConfig, evidence].filter(Boolean).join('\n\n')
    const baseText = (shapeDispatch || qaDispatch)
      ? String(r.text)
      : (head ? `${head}\n\n---\n\n${String(r.text)}` : String(r.text))
    // 2026-11-29：任务书里要改的文件，如果工作区里已有未提交改动（通常是另一个 agent 的活），
    // 在任务书开头点名，别让第二个人 `git add -A` 把别人的改动一起带走。
    const fileOverlap = gateResult.dirty && gateResult.dirty.length
      ? findDirtyOverlap(baseText, gateResult.dirty)
      : []
    const overlapNote = fileOverlap.length
      ? [
        '## ⚠ 开工前现场：这些文件已经有未提交改动',
        ...fileOverlap.map((f) => `- ${f}`),
        '',
        '如果其中正好是你这次要改的文件，先和用户确认分工；**不要** `git add -A` / `git stash` / `git checkout -- .` —— 那会带走别人的改动。',
        '',
        '---',
        '',
      ].join('\n')
      : ''
    const bodyText = overlapNote + baseText
    // 2026-11-20（父卡「派单防滥用」）：GUI 派单必须带签名 ——
    // 密钥只在 userData，agent 直接往数据根写文件没有签名，插件会拒收。
    // 签名覆盖 source/project/at/kind/nonce/chars/missing/body，改一个字都对不上。
    const source = 'gui'
    const nonce = newDispatchNonce()
    let secret = ''
    let sig = ''
    try {
      secret = ensureDispatchSecret()
      sig = signDispatch(secret, {
        source, project: String(r.projectId), at, kind, nonce,
        chars: bodyText.length, missing: r.missing || [], body: bodyText,
      })
    } catch (e: any) {
      return { ok: false, error: '派单签名失败（不会写无签名派单）：' + String(e?.message || e) }
    }
    const body = [
      `<!-- fangcun-dispatch v1`,
      `project: ${String(r.projectId)}`,
      `projectName: ${String(r.projectName || '')}`,
      `at: ${at}`,
      `kind: ${kind}`,
      `source: ${source}`,
      // 2026-12-03（暮雨：「日志本身也没有任何标记，鬼知道到底派出去没有？」）：
      // 把发起它的日志 id 写进队列文件 —— 日志页据此把「这张日志的派单还躺在队里」对上号。
      // 消费方拿走文件时删除它，所以"文件在 = 还没人接"是唯一不会撒谎的状态源。
      `logId: ${String(logId || '')}`,
      `nonce: ${nonce}`,
      `sig: ${sig}`,
      `chars: ${bodyText.length}`,
      `missing: ${(r.missing || []).join('|')}`,
      `-->`,
      '',
      bodyText,
    ].join('\n')
    fs.writeFileSync(p, body, 'utf-8')
    // 2026-12-08（卡 1207-1）：把「这一单为哪一阶段派的」记进方寸自己的回执索引。
    // **失败不抛**：记不到索引只是界面少一行回执，不能反过来让派单失败。
    // 落盘之后再记（先记后写会让写失败的记录永远等不到会话）。
    appendReceiptIndex({
      at,
      file: path.basename(p),
      project: String(r.projectId),
      kind,
      stageId: String((receipt && receipt.stageId) || ''),
      planFile: String((receipt && receipt.planFile) || ''),
      logId: String(logId || ''),
    })
    // 2026-12-06：登记给主进程看门狗（文件消失 = 被插件取走 → 标「进行中」）。
    // 必须在**落盘之后**登记：先登记后写盘，写失败会留下一条永远等不到的记录。
    noteDispatchedFile(path.basename(p), String(logId || ''))
    // 新的一落盘就清掉同项目的旧派单（同一项目同时只留一份"待消费"）。
    pruneStaleDispatches(dir, String(r.projectId), path.basename(p))
    // 2026-11-24（暮雨第 8 条）：**落地 ≠ 有人接**。
    // 判据在 shared/dispatchDelivery（探测结果由 IPC 层异步取好传进来；
    // 没传 = 没核实到，措辞退回最保守的那种，绝不因为"不知道"就说成功）。
    const verdict = describeDispatchDelivery(consumer, bodyText.length)
    // 2026-11-24（暮雨第 1 条）：从日志派出去的活，成功后自动把**这条**日志标进行中。
    // ⚠ 只动自己，不动 attached 全组；失败不影响派单结果，但要如实回传。
    // 2026-12-03：**没人会去取的时候不标**（见 markLogRunningAfterDispatch 头注释）。
    const logStatus = markLogRunningAfterDispatch(logId, verdict.delivery)
    return {
      ok: true,
      path: p,
      projectId: String(r.projectId),
      chars: bodyText.length,
      missing: r.missing || [],
      at,
      kind,
      delivery: verdict.delivery,
      deliveryHint: verdict.hint,
      consumerPresent: verdict.consumerPresent,
      logId: String(logId || ''),
      logRunning: logStatus.running,
      logRunningError: logStatus.error,
      enabled: true,
      reason: 'ok',
      today: gate.today,
      dailyCap: gate.dailyCap,
      leftToday: gate.leftToday,
      // 倒计时长度以**共享设置**为准：设置页改成 120 秒，这里立刻是 120 秒。
      cooldownMs: settings.cooldownSec * 1000,
      ...(gateResult.snapshot ? { preflightSnapshot: gateResult.snapshot } : {}),
      ...(fileOverlap.length ? { fileOverlap } : {}),
    }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}
