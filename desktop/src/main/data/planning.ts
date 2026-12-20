/**
 * 规划总览（2026-12-11 · 新规划流程的方寸侧只读面）
 *
 * 背景：2026-12-10 的 50 题把规划定成
 *   现状包（真实产物）→ 出题 → 用户答 → 决定 / 已排除 → 跑判据。
 * 但这条链此前只有 Python 脚本，方寸界面上看不到，用户以为“规划功能已经能用”，
 * 实际打开项目页只有旧的“作战计划”（阶段卡）。这一层只回答三件事：
 *   ① 这个项目有没有现状包；② 有几卷题待答/已答；③ 有几条决定、跑绿了没有。
 *
 * 边界：
 *   · **只读**：不生成现状包、不出题、不改决定 —— 那些是 agent 的活；
 *   · **不产阶段卡**：返回结构里没有 stage；
 *   · 项目仓库只读：这里只读方寸数据根 `task-data/`，不碰项目 repo。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getDataDir, getTaskDir, loadTasks, readProjectPaths } from './index'
// 执行链（2026-12-15 · 卡 7703adbd）：批准后的“当前施工卡”走同一条建卡路径，不另开写口。
import { createTask } from './tasks'
import { planningSessionFilePath } from './planningSessions'
// 需求入口（2026-12-15 · 卡 72c9db7d）：规划与问卷都要指回需求，不再悬空。
import { readRequirements } from './requirements'
import { readResourceCalendar } from './resourceCalendar'
import { readAcceptance, type AcceptanceEntry } from './acceptance'
import { listDecks, lockPathOf, readDeckText } from './questionnaires'
import { listLogs } from '../services/logs'
import { readProjectConfig } from './projectTemplates'
import {
  extractPlanNextSteps, parsePlanArtifact, validatePlanArtifact,
  type PlanRiskEntry, type PlanSlice,
} from '../../shared/planArtifact'
import {
  computePlanJudge, computeConvergence, extractPlanCriteria,
  type PlanJudgeCard, type PlanJudgeResult, type ConvergenceResult,
} from '../../shared/planJudge'
import { isFrozenTask } from '../../shared/frozen'

/**
 * 旧规划审批链 / 旧 roundQa 退场闸（2026-12-19）：
 * 项目一旦有新的 PlanningSession，新控制面就是唯一规划权威；旧文档 / 旧审批 / 旧 roundQa
 * 只能只读保留，旧写入口一律拒绝（不双写、不再让旧链生成施工卡）。
 */
function oldPlanningChainRetired(project: string): { ok: false; error: string } | null {
  const pid = String(project || '').trim()
  if (!pid) return null
  try {
    if (!fs.existsSync(planningSessionFilePath(pid))) return null
  } catch {
    return null
  }
  return {
    ok: false,
    error: '旧规划审批链已退场：这个项目已有新规划会话（task-data/规划会话/' + pid + '.json）；'
      + '请到规划控制台用 DSH 规划回合 / 用户确认；旧规划文档只读保留，不再从旧链批准、编辑、否决、复核或建施工卡。',
  }
}

export interface PlanningJudge {
  kind: string
  body: string
}

export interface PlanningDecision {
  id: string
  title: string
  project: string
  judges: PlanningJudge[]
  source: string
  whenChange: string
  /** 决策日期（`- 日期: YYYY-MM-DD`）——动态时间线用 */
  date: string
  /** 最近一次判据状态：green / red / manual（没有可机检判据）/ unknown（有但还没跑） */
  state: 'green' | 'red' | 'manual' | 'unknown'
}

export interface PlanningDeckBrief {
  deck: string
  title: string
  total: number
  answered: number
  approved: boolean
  voided: boolean
  approvedAt: string
}

/** 顶部“规划”页的项目一览（只给计数，不塞明细） */
export interface PlanningSummary {
  project: string
  packExists: boolean
  packGeneratedAt: string
  pending: number
  answered: number
  decisions: number
  machine: number
  exclusions: number
}

export interface PlanningExclusion {
  date: string
  category: string
  what: string
  why: string
}

export interface PlanningSoft {
  exists: boolean
  path: string
  relPath: string
  reviewed: boolean
  reviewedAt: string
  /** 模型题是否已经被第二轮 asks 并进问卷（2026-12-16 流程接顺；旧数据缺 merged 按未并入算） */
  merged: boolean
  /** 旧文件缺 merged 字段（2026-12-16：不再兼容成已并入，必须补出卷） */
  mergedMissing: boolean
  /** 第二轮 ask.py 写出的本轮问卷卷名（2026-12-16） */
  mergedDeck: string
  mergedAt: string
  count: number
  error: string
}

/** 本轮问答是否走完：模型题复核 → 第二轮出卷 → 问卷提交批准。 */
export interface PlanningRoundQa {
  ready: boolean
  step: 'pack' | 'soft' | 'review' | 'issue' | 'answer' | 'submit' | 'reissue' | 'ready'
  reason: string
  mergedDeck: string
  approvedDeck: string
  openDecks: string[]
}

export interface PlanningPlan {
  exists: boolean
  path: string
  relPath: string
  generatedAt: string
  approved: boolean
  approvedAt: string
  /** 用户否决（2026-12-16）：否决后不能直接批准；编辑保存或让 DSH 重做后回到待批准。 */
  rejected: boolean
  rejectedAt: string
  rejectReason: string
  bytes: number
  excerpt: string
  sections: { key: string; title: string; chars: number; text: string }[]
  /**
   * “## 下一步”里逐行列出的动作（2026-12-15 · 卡 7703adbd 的“执行链”那一半）。
   * 批准后要能一眼看到现在干什么；拿不出下一步 = 这份规划还没有执行入口。
   */
  nextSteps: string[]
  /**
   * 成品验收（2026-12-13 · 规划定义改造第一刀）：
   * 规划文档必须先写清“用户拿到什么 + 怎么机检 + 谁来目检”，
   * 缺了它不许批准；源码文本判据只能当回归证据，不能冒充成品验收。
   */
  productAcceptance: {
    present: boolean
    machine: number
    human: number
    ok: boolean
  }
  /** 交付物切片（2026-12-15 · 卡 27d2327f）：主节；活动只能挂在切片下。 */
  slices: PlanSlice[]
  /** 风险 / 依赖结构化条目：依据 → 传导路径 → 先处理哪条。 */
  risks: PlanRiskEntry[]
  /** 结构校验结果（批准闸用同一套口径）。 */
  validation: { ok: boolean; errors: string[] }
}

/**
 * “当前施工卡”：规划产物批准后从“## 下一步”长出来的那张任务卡（2026-12-15）。
 *
 * 为什么要有：卡 `规划后施工交接批准计划后必须生成当前施工-9325211a` 记着用户原话
 * “方寸从没跑过规划后施工的阶段，到这里已经空白了，我不知道干什么”——
 * 批准完只剩一行“已批准”，等于没有执行入口。一张卡 + 项目级唯一，就够回答“现在做哪件”。
 */
export interface PlanningCurrentTask {
  exists: boolean
  id: string
  title: string
  status: string
  updated: string
}

function emptyProductAcceptance(): PlanningPlan['productAcceptance'] {
  return { present: false, machine: 0, human: 0, ok: false }
}

function emptyPlan(): PlanningPlan {
  return {
    exists: false, path: '', relPath: '', generatedAt: '', approved: false, approvedAt: '',
    rejected: false, rejectedAt: '', rejectReason: '',
    bytes: 0, excerpt: '', sections: [], nextSteps: [],
    productAcceptance: emptyProductAcceptance(),
    slices: [], risks: [], validation: { ok: false, errors: [] },
  }
}

/** 项目卡一览（任务页签用）：只给规划页需要的列，不给正文。 */
export interface PlanningCardRow {
  id: string
  title: string
  status: string
  priority: string
  assignee: string
  tags: string[]
  updated: string
  /** 卡正文里的 [切片:S-xx] 标记（验收页按切片挂施工卡）。 */
  sliceIds: string[]
}

export interface PlanningCards {
  total: number
  byStatus: Record<string, number>
  items: PlanningCardRow[]
}

/** 动态时间线（工作台第一块）：日志 / 卡 / 决定 / 问卷，只读、按时间倒序。 */
export interface PlanningActivityItem {
  kind: 'log' | 'card' | 'decision' | 'deck'
  id: string
  title: string
  at: string
  status: string
}

export interface PlanningActivity {
  total: number
  items: PlanningActivityItem[]
}

/** 资产（工作台第二块）：项目里真有文件可打开的东西；不存在也列出来，标“未生成”。 */
export interface PlanningAsset {
  kind: 'repo' | 'pack' | 'plan' | 'decisions' | 'exclusions' | 'memory' | 'lock' | 'legacy' | 'template' | 'resource' | 'acceptance' | 'projectConfig' | 'competitor'
  label: string
  path: string
  relPath: string
  exists: boolean
  bytes: number
  updated: string
}

export interface PlanningAssets {
  total: number
  items: PlanningAsset[]
}

/** 偏差（2026-12-15 · 闭环第一步）：切片验收不好 / 施工卡被驳回 → 建议重排的输入。 */
export interface PlanningDeviation {
  sliceId: string
  kind: 'acceptance' | 'card'
  reason: string
}

export interface PlanningOverview {
  ok: boolean
  error?: string
  project: string
  pack: {
    exists: boolean
    path: string
    relPath: string
    generatedAt: string
    bytes: number
    excerpt: string
  }
  /** 规划产物（`task-data/规划/<project>.md`）：目标/范围/里程碑/工作分解/依赖/风险/验收/下一步 */
  plan: PlanningPlan
  /** 当前施工卡（批准后从“## 下一步”长出来；项目级唯一） */
  current: PlanningCurrentTask
  /** 需求入口（`task-data/需求/<project>.md`）：成功标准 / 最小成品 / 未决问题 —— 计划与问卷的根 */
  requirements: {
    exists: boolean
    path: string
    relPath: string
    ready: boolean
    success: string
    missingSections: string[]
    questions: number
    /** 未决问题逐条（规划页问题池入口用；不放正文进详情，只给 id / 文本 / 状态） */
    questionItems: { id: string; text: string; status: string }[]
    duplicates: number
    issues: string[]
    /** 七节原文（开工访谈表单回填用）。 */
    sectionBodies: Record<string, string>
  }
  /** 资源日历（`task-data/资源日历/<project>.md`）：成员 + 可用时间 + 占用。 */
  resourceCalendar: {
    exists: boolean
    path: string
    relPath: string
    ready: boolean
    members: { name: string; role: string; availability: string; note: string }[]
    bookings: { when: string; member: string; what: string; load: string }[]
    issues: string[]
  }
  /** 验收页数据（`task-data/验收/<project>.md`）。 */
  acceptance: {
    exists: boolean
    path: string
    relPath: string
    entries: Record<string, { sliceId: string; verdict: string; evidence: string; at: string }>
    /** 任务卡验收（2026-12-20 新规划页）：按卡 id 记，不写回旧切片 */
    cardEntries: Record<string, AcceptanceEntry>
  }
  /** 偏差：验收不好 / 施工卡驳回；有偏差就可以让 DSH 提议重排（仍由用户批准）。 */
  deviations: PlanningDeviation[]
  /** 项目模板配置（`task-data/项目配置/<project>.md`）：工作规则 / 技能 / 连接器与专家归 DSH。 */
  projectConfig: {
    exists: boolean
    path: string
    relPath: string
    templateId: string
    templateName: string
    summary: string
    workRules: string[]
    skills: string[]
  }
  /** 模型补的软问题（`task-data/现状包/<project>.soft.json`）：未复核不许进卷（B1） */
  soft: PlanningSoft
  /** 本轮问答门槛：未齐不许派 artifact（生成规划文档） */
  roundQa: PlanningRoundQa
  /** 判定器（2026-12-17）：该砍 / 候选 / 怎么验 —— 确定性，不调模型、不问用户 */
  judge: PlanJudgeResult
  /** 收敛账（7 天窗口）：未结 / 新增 / 关闭 / 净减 / 回潮 / 拖最久 */
  convergence: ConvergenceResult
  decisions: {
    total: number
    machine: number
    green: number
    red: number
    manual: number
    latestAt: string
    items: PlanningDecision[]
  }
  exclusions: { total: number; items: PlanningExclusion[] }
  /** 项目卡（任务页签）：按项目过滤、未归档；不给正文。 */
  cards: PlanningCards
  /** 动态时间线（日志 / 卡 / 决定 / 问卷）。 */
  activity: PlanningActivity
  /** 资产（repo 文档 / 规划 / 决定 / 记忆 / 锁书）。 */
  assets: PlanningAssets
  /** 可点开的绝对路径（决定 / 已排除）；界面只做 `openFile`，不猜路径 */
  paths: { decisions: string; exclusions: string }
  questionnaires: {
    total: number
    pending: number
    answered: number
    decks: PlanningDeckBrief[]
  }
}

const JUDGE_RE = /`?(cmd|file|num|str):`?\s*([^`；;]+)/g

function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
}

/** 解析 `task-data/决定.md` 里属于这个项目的条目（旧条目没写项目 = fangcun-base） */
function parseDecisions(project: string): PlanningDecision[] {
  const file = path.join(getTaskDir(), '决定.md')
  const text = readText(file)
  if (!text) return []
  const out: PlanningDecision[] = []
  for (const block of text.split(/\n(?=## )/)) {
    const m = /^## (D-\d{8}-\d+)\s*·\s*(.+)$/m.exec(block)
    if (!m) continue
    const pm = /^-\s*\*\*项目\*\*[：:]\s*(\S+)/m.exec(block)
    const proj = pm ? pm[1].trim() : 'fangcun-base'
    if (project && proj !== project) continue
    const judges: PlanningJudge[] = []
    const jm = /^-\s*\*\*怎么验\*\*[：:]\s*(.+)$/m.exec(block)
    if (jm) {
      JUDGE_RE.lastIndex = 0
      let g: RegExpExecArray | null
      while ((g = JUDGE_RE.exec(jm[1]))) judges.push({ kind: g[1], body: g[2].trim() })
    }
    const source = (/^-\s*\*\*出处\*\*[：:]\s*(.+)$/m.exec(block) || [])[1] || ''
    const whenChange = (/^-\s*\*\*什么条件下改\*\*[：:]\s*(.+)$/m.exec(block) || [])[1] || ''
    const date = (/^-\s*日期[：:]\s*(.+)$/m.exec(block) || [])[1] || ''
    out.push({
      id: m[1], title: m[2].trim(), project: proj, judges,
      source: source.trim(), whenChange: whenChange.trim(), date: date.trim(),
      state: judges.some((j) => j.kind === 'cmd' || j.kind === 'file') ? 'unknown' : 'manual',
    })
  }
  return out
}

/** 从 `决定-兑现.jsonl` 取每条决定最近一次的结论（只读，不重跑） */
function latestLedger(): Map<string, { at: string; state: string }> {
  const out = new Map<string, { at: string; state: string }>()
  const file = path.join(getTaskDir(), '决定-兑现.jsonl')
  for (const line of readText(file).split('\n')) {
    const s = line.trim()
    if (!s) continue
    try {
      const r = JSON.parse(s)
      const id = String(r?.id || '')
      if (!id) continue
      const at = String(r?.at || '')
      const prev = out.get(id)
      if (!prev || at >= prev.at) out.set(id, { at, state: String(r?.state || '') })
    } catch { /* 坏行跳过：台账只用于展示，不能拖垮页面 */ }
  }
  return out
}

function readPack(project: string): PlanningOverview['pack'] {
  const file = path.join(getTaskDir(), '现状包', `${project}.md`)
  const relPath = `task-data/现状包/${project}.md`
  if (!fs.existsSync(file)) {
    return { exists: false, path: file, relPath, generatedAt: '', bytes: 0, excerpt: '' }
  }
  const text = readText(file)
  const gm = />\s*生成于\s*([0-9-]{10}\s+[0-9:]+)/.exec(text)
  const excerpt = text.split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith('>'))
    .slice(0, 3).join(' ').replace(/\s+/g, ' ').slice(0, 200)
  return {
    exists: true, path: file, relPath,
    generatedAt: gm ? gm[1].trim() : '',
    bytes: Buffer.byteLength(text, 'utf8'),
    excerpt,
  }
}

/** 规划产物：`task-data/规划/<project>.md`（用户批准后才算生效） */
function readPlan(project: string): PlanningPlan {
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  const relPath = `task-data/规划/${project}.md`
  if (!fs.existsSync(file)) {
    return { ...emptyPlan(), path: file, relPath }
  }
  const text = readText(file)
  const gm = />\s*生成于\s*([0-9-]{10}\s+[0-9:]+)/.exec(text)
  const am = /^>\s*批准[：:]\s*(.+)$/m.exec(text)
  const rm = /^>\s*否决[：:]\s*(.*)$/m.exec(text)
  const rejected = !!rm
  let rejectedAt = ''
  let rejectReason = ''
  if (rm) {
    const raw = String(rm[1] || '').trim()
    const sep = raw.indexOf(' · ')
    if (sep >= 0) {
      rejectedAt = raw.slice(0, sep).trim()
      rejectReason = raw.slice(sep + 3).trim()
    } else {
      rejectedAt = raw
    }
  }
  const sections: { key: string; title: string; chars: number; text: string }[] = []
  for (const block of text.split(/\n(?=## )/)) {
    const m = /^##\s+(.+)$/m.exec(block)
    if (!m) continue
    const title = m[1].trim()
    // 正文：去掉标题行，压掉连续空行；单节最多 1200 字（页面只看骨架，原文点“阅读规划”看全文）。
    const rawBody = block.replace(/^##\s+.+\r?\n?/, '').trim()
    const body = rawBody.replace(/\n{3,}/g, '\n\n').slice(0, 1200)
    sections.push({ key: title, title, chars: rawBody.length, text: body })
  }
  const excerpt = text.split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith('>'))
    .slice(0, 3).join(' ').replace(/\s+/g, ' ').slice(0, 200)
  // 2026-12-15（卡 27d2327f）：旧八节推倒 —— 验收看“交付物切片”：
  // 每片有机检 / 人检 / 需求编号；风险与依赖必须结构化（依据 → 传导路径 → 先处理）。
  const analysis = parsePlanArtifact(text)
  const structural = validatePlanArtifact({ text, requireRisks: true })
  const machine = analysis.slices.reduce((n, s) => n + s.machine.length, 0)
  const human = analysis.slices.reduce((n, s) => n + s.human.length, 0)
  const productAcceptance = {
    present: analysis.slices.length > 0,
    machine,
    human,
    ok: structural.ok,
  }
  return {
    exists: true, path: file, relPath,
    generatedAt: gm ? gm[1].trim() : '',
    approved: !!am && !rejected,
    approvedAt: am && !rejected ? am[1].trim() : '',
    rejected,
    rejectedAt,
    rejectReason,
    bytes: Buffer.byteLength(text, 'utf8'),
    excerpt,
    sections,
    nextSteps: extractPlanNextSteps(text),
    productAcceptance,
    slices: analysis.slices,
    risks: analysis.risks,
    validation: { ok: structural.ok, errors: structural.errors },
  }
}

/**
 * 从“## 下一步”抽可执行行（2026-12-15）。
 *
 * 只认这一节里逐行列出的条目（`- ` / `1. ` / `* `）：正文里随口提一句“下一步再说”不算。
 * 返回 1–5 条、每条 ≤120 字；抽不出来就空数组 —— 空数组会让“造施工卡”这条路明确拒绝，
 * 不会拿一份没有下一步的规划假装能开工。
 */
/** 规划产物的状态行（批准 / 否决）统一在这里剥掉：保存后回到“待批准”。 */
function stripPlanStatusLines(lines: string[]): string[] {
  return lines.filter((l) => !/^>\s*(批准|否决)[：:]/.test(l))
}

function planStamp(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 编辑页打开时读全文：只读，给 textarea 用，不改状态。 */
export function readPlanningArtifact(project: string): { ok: boolean; text?: string; error?: string } {
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  if (!fs.existsSync(file)) return { ok: false, error: '规划文件不存在' }
  try {
    return { ok: true, text: readText(file) }
  } catch (e: any) {
    return { ok: false, error: '读不到规划文件：' + String(e?.message || e) }
  }
}

/**
 * 用户点“编辑规划并保存”（2026-12-16）：
 * 规划是用户的项目文档，不是 agent 的只读输出 —— 允许直接改 Markdown。
 * 保存会把批准 / 否决状态行一起剥掉：改过的文档必须重新批准（或重新否决），
 * 绝不让旧的批准章继续给新内容背书。
 */
export function savePlanningArtifact(project: string, text: string): { ok: boolean; error?: string } {
  const retired = oldPlanningChainRetired(project)
  if (retired) return retired
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  if (!fs.existsSync(file)) return { ok: false, error: '规划文件不存在' }
  const raw = String(text ?? '').replace(/\r\n/g, '\n')
  if (!raw.trim()) return { ok: false, error: '规划内容为空，没保存' }
  const lines = stripPlanStatusLines(raw.split('\n'))
  try {
    atomicWrite(file, lines.join('\n'))
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: '保存失败：' + String(e?.message || e) }
  }
}

/** 用户点“否决规划”（2026-12-16）：必须写理由；已批准的也可否决（会撤下批准）。 */
export function rejectPlanningArtifact(project: string, reason: string): { ok: boolean; rejectedAt?: string; reason?: string; error?: string } {
  const retired = oldPlanningChainRetired(project)
  if (retired) return retired
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  if (!fs.existsSync(file)) return { ok: false, error: '规划文件不存在' }
  const why = String(reason || '').replace(/\s+/g, ' ').trim()
  if (!why) return { ok: false, error: '否决理由必填 — 下一份规划要知道哪里不行' }
  if (why.length > 400) return { ok: false, error: '否决理由太长（最多 400 字）' }
  const text = readText(file)
  const lines = stripPlanStatusLines(text.replace(/\r\n/g, '\n').split('\n'))
  let idx = lines.findIndex((l) => l.startsWith('# '))
  if (idx < 0) idx = 0
  const stamp = planStamp()
  lines.splice(idx + 1, 0, '', `> 否决：${stamp} · ${why}`)
  try {
    atomicWrite(file, lines.join('\n'))
    return { ok: true, rejectedAt: stamp, reason: why }
  } catch (e: any) {
    return { ok: false, error: '否决失败：' + String(e?.message || e) }
  }
}

/**
 * 用户点“撤回批准”（2026-12-16 · 设计缺陷：批准后看不到全文、也没法撤回）：
 * 只去掉 `> 批准：…` 状态行，规划正文 / 切片一字不动，回到“待批准”。
 * 已有当前施工卡时不许撤回 —— 否则那张卡会挂在一份未批准的规划下。
 */
export function withdrawPlanningApproval(project: string): { ok: boolean; withdrawnAt?: string; error?: string } {
  const retired = oldPlanningChainRetired(project)
  if (retired) return retired
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  if (!fs.existsSync(file)) return { ok: false, error: '规划文件不存在' }
  const plan = readPlan(project)
  if (!plan.approved) return { ok: false, error: '规划还没批准，没有可撤回的批准' }
  const cur = readCurrentBuild(project)
  if (cur.exists) {
    return { ok: false, error: `已有当前施工卡（${cur.title || cur.id}），不能直接撤回批准；先处理这张卡，再撤回` }
  }
  try {
    const text = readText(file).replace(/\r\n/g, '\n')
    const lines = text.split('\n').filter((l) => !/^>\s*批准[：:]/.test(l))
    atomicWrite(file, lines.join('\n'))
    return { ok: true, withdrawnAt: planStamp() }
  } catch (e: any) {
    return { ok: false, error: '撤回批准失败：' + String(e?.message || e) }
  }
}

/** 用户点“批准规划”：只写一行批准标记，不改规划正文 */
export function approvePlanningArtifact(project: string): { ok: boolean; approvedAt?: string; error?: string } {
  const retired = oldPlanningChainRetired(project)
  if (retired) return retired
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  if (!fs.existsSync(file)) return { ok: false, error: '规划文件不存在' }
  const plan = readPlan(project)
  // 已批准的旧文档不回头追认；新批准必须先过交付物切片 / 风险依赖闸。
  if (plan.approved) return { ok: true, approvedAt: plan.approvedAt }
  // 否决是用户的明确“不行”：先编辑保存（去掉否决行）或让 DSH 重做，再谈批准。
  if (plan.rejected) {
    return { ok: false, error: '规划已被否决：先修改保存或让 DSH 重做，再批准' }
  }
  // 2026-12-15（卡 72c9db7d）：没有需求就不许批准 —— 判据悬空时的“批准”是虚假确定性。
  const rq = readRequirements(project)
  if (!rq.exists) {
    return { ok: false, error: `还没有需求文件：task-data/需求/${project}.md —— 先写成功标准 / 最小成品（需求入口）；没有需求的计划不许批准` }
  }
  if (rq.issues.length || rq.missingSections.length) {
    return { ok: false, error: '需求文件机检没过：' + (rq.issues.length ? rq.issues.join('；') : '缺节 ' + rq.missingSections.join(' / ')) }
  }
  const text = readText(file)
  // 2026-12-15（卡 27d2327f）：逐切片机检 + 风险依赖结构化；不再是“全文出现一条 Q 编号”。
  const reqIds = rq.questions.map((q) => q.id).filter(Boolean)
  const check = validatePlanArtifact({ text, requirementIds: reqIds, requireRisks: true })
  if (!check.ok) {
    return {
      ok: false,
      error: '规划产物机检没过：' + check.errors.slice(0, 6).join('；') + (check.errors.length > 6 ? `；…共 ${check.errors.length} 条` : ''),
    }
  }
  // 2026-12-16（用户：流程断点）：模型题复核后的第二轮出卷没走完，不许先把计划盖章。
  const sf = readSoft(project)
  if (sf.exists && !sf.reviewed) {
    return {
      ok: false,
      error: '模型题还没复核：先到规划页点“标记模型题已复核”，再让 DSH 出卷、答完并提交问卷，最后批准规划',
    }
  }
  if (sf.exists && sf.reviewed && !sf.merged) {
    return {
      ok: false,
      error: (sf.mergedMissing
        ? '模型题是旧格式（soft.json 缺少 merged 标记），按还没并进问卷算：先点“让 DSH 出卷”，把问卷答完并提交批准，再批准规划'
        : '模型题已复核但还没并进问卷：先点“让 DSH 出卷”，把问卷答完并提交批准，再批准规划'),
    }
  }
  // 2026-12-16（用户：流程断点）：先问后决 —— 还有没提交批准的问卷，不许先把计划盖章。
  const openDecks = readDecks(project).decks
    .filter((d) => !d.approved && !d.voided && d.total > 0)
  if (openDecks.length) {
    return {
      ok: false,
      error: '还有 ' + openDecks.length + ' 卷问卷没提交批准：'
        + openDecks.map((d) => `${d.deck}（${d.answered}/${d.total}${d.total > 0 && d.answered >= d.total ? '，已答完但还没点提交' : ''}）`).join('、')
        + ' —— 先答完并在问卷页点“提交并批准”，再批准规划',
    }
  }
  // 2026-12-16（卡 1c244cc2）：本轮出卷记录对不上/被作废，不许拿旧卷冒充本轮已答完。
  if (sf.exists && sf.merged && sf.mergedDeck) {
    const round = readDecks(project).decks.find((d) => d.deck === sf.mergedDeck)
    if (!round || !round.approved || round.voided) {
      const why = !round ? '读不到' : (round.voided ? '已作废' : '还没提交批准')
      return {
        ok: false,
        error: `本轮问卷（${sf.mergedDeck}）${why} —— 先答完并提交批准本轮问卷，再批准规划`,
      }
    }
  }
  const old = /^>\s*批准[：:]\s*(.+)$/m.exec(text)
  if (old) return { ok: true, approvedAt: old[1].trim() }
  const stamp = planStamp()
  const lines = stripPlanStatusLines(text.replace(/\r\n/g, '\n').split('\n'))
  let idx = lines.findIndex((l) => l.startsWith('# '))
  if (idx < 0) idx = 0
  lines.splice(idx + 1, 0, '', `> 批准：${stamp}`)
  atomicWrite(file, lines.join('\n'))
  return { ok: true, approvedAt: stamp }
}

// ── 执行链：批准后的“当前施工卡”（2026-12-15 · 卡 7703adbd / 9325211a）────────

/** 卡正文里的来源标记 —— 方寸靠它认“当前施工卡”，不靠标题猜（人改标题也不会丢）。 */
function currentMarker(project: string): string {
  return `[规划产物:${project}]`
}

function isOpenTaskStatus(status: string): boolean {
  return ['待办', '进行中', '待验收'].includes(String(status || '').trim())
}

/**
 * 找出这个项目现有的“当前施工卡”：卡正文带来源标记且还没结。
 * 只读 `loadTasks('active')`（与看板同一份，mtime 缓存），不扫归档 / 回收站。
 */
export function readCurrentBuild(project: string): PlanningCurrentTask {
  const pid = String(project || '').trim()
  const empty: PlanningCurrentTask = { exists: false, id: '', title: '', status: '', updated: '' }
  if (!pid) return empty
  const marker = currentMarker(pid)
  const hits: PlanningCurrentTask[] = []
  try {
    for (const t of loadTasks('active')) {
      const projects = (() => {
        const raw = (t.fm as any).project
        return Array.isArray(raw) ? raw : [raw]
      })()
      if (!projects.some((x) => String(x || '').trim() === pid)) continue
      // 冻结卡不是“当前施工卡”：不能占住“项目只许一张在途施工卡”的位置。
      if (isFrozenTask(t)) continue
      if (String(t.body || '').indexOf(marker) < 0) continue
      const status = String((t.fm as any).status || '')
      if (!isOpenTaskStatus(status)) continue
      hits.push({
        exists: true,
        id: String(t.id || ''),
        title: String((t.fm as any).title || t.id || ''),
        status,
        updated: String((t.fm as any).updated || ''),
      })
    }
  } catch {
    return empty
  }
  if (!hits.length) return empty
  // 多张只可能是人手造的第二张：按更新时间给最新的那张，界面会提示“只该有一张”。
  hits.sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
  return hits[0]
}

/** “## 成品验收”里逐行按标签分组：机检 / 人检 / 不做。 */
function pickAcceptance(plan: PlanningPlan): { machine: string[]; human: string[]; notDo: string[] } {
  const pa = plan.sections.find((s) => /成品验收|成品规格/.test(s.title))
  const machine: string[] = []
  const human: string[] = []
  const notDo: string[] = []
  if (!pa) return { machine, human, notDo }
  for (const raw of String(pa.text || '').split('\n')) {
    const line = raw.trim().replace(/^[-*+]\s+/, '')
    if (!line) continue
    if (/^(机检|cmd\s*[:：]|num\s*[:：])/.test(line)) machine.push(line.replace(/^机检\s*[:：]\s*/, ''))
    else if (/^(人检|截图|录屏|人工)/.test(line)) human.push(line.replace(/^人检\s*[:：]\s*/, ''))
    else if (/^(不做|排除|不做：)/.test(line)) notDo.push(line.replace(/^(不做|排除)\s*[:：]\s*/, ''))
  }
  return { machine, human, notDo }
}

/**
 * 用户点“建当前施工卡”/ 批准规划后：从规划产物长出一张“当前施工”任务卡。
 *
 * 边界：
 *   · 只认**已批准**的规划产物（没批准 = 计划还没定，不许开工）；
 *   · “## 下一步”为空就拒绝，不拿空话建卡；
 *   · 项目级只许一张：已有未结的当前施工卡就原样返回（`existed: true`），不建第二张。
 */
export function createCurrentTask(rawProject: string): {
  ok: boolean
  id?: string
  title?: string
  existed?: boolean
  error?: string
} {
  const retired = oldPlanningChainRetired(rawProject)
  if (retired) return retired
  const project = String(rawProject || '').trim()
  if (!project) return { ok: false, error: '没有选中项目' }
  const plan = readPlan(project)
  if (!plan.exists) return { ok: false, error: `还没有规划产物：task-data/规划/${project}.md` }
  if (!plan.approved) return { ok: false, error: '规划产物还没批准 —— 批准前不许开工' }
  const steps = plan.nextSteps || []
  // 2026-12-15（卡 27d2327f）：没有切片不许立卡；活动只能挂在切片下。
  const slices = plan.slices || []
  if (!slices.length) {
    return { ok: false, error: '规划产物没有交付物切片 —— 没有切片不许立卡；先让 DSH 按“## 交付物切片”补切片' }
  }
  const existing = readCurrentBuild(project)
  if (existing.exists) return { ok: true, id: existing.id, title: existing.title, existed: true }

  const acc = pickAcceptance(plan)
  const notDoSection = plan.sections.find((s) => /^不做|范围外|排除/.test(s.title))
  const notDo = notDoSection
    ? notDoSection.text.split('\n').map((l) => l.trim().replace(/^[-*+]\s+/, '')).filter(Boolean)
    : acc.notDo
  // 2026-12-16（卡 6e59cfb7）：被验 = 用户验收通过；全被验时不能回头再拿第一片建卡。
  const slice = slices.find((s) => s.status !== '被验')
  if (!slice) {
    return { ok: false, error: '规划里的交付物切片都已经标为“被验”——没有可施工的切片；有新的切片再建当前施工卡' }
  }
  const first = `${slice.id} · ${slice.title}`
  const title = `施工：${first}`.slice(0, 60)
  const lines: string[] = [
    `# ${title}`,
    '',
    `> 来源：规划产物 \`${plan.relPath}\`（已批准 ${plan.approvedAt || '已记录'}）`,
    `> ${currentMarker(project)}   ← 方寸靠这个标记认“当前施工卡”，删了会再建一张`,
    `> [切片:${slice.id}]   ← 验收页靠这个标记把卡挂回切片`,
    '',
    '## 这一刀只做什么',
    '',
    `- 切片 ${slice.id} · ${slice.title}`,
    `- 用户能做什么 / 看到什么：${slice.what}`,
    `- 对应需求：${slice.requirement}`,
    ...(slice.activities.length ? ['', '### 活动（只能挂在这一片下）', '', ...slice.activities.map((s) => `- ${s}`)] : []),
    ...(steps.length ? ['', '### 规划产物写的下一步', '', ...steps.map((s) => `- ${s}`)] : []),
    '',
    '## 开工先做',
    '',
    `- 读规划产物 \`${plan.relPath}\`：先看“## 交付物切片”，再看“## 风险与依赖”`,
    '- 只做上面“这一刀”那件；做完把证据（命令输出 / 文件路径 / 截图）写回本卡',
    '- 推进到“待验收”就停手；“完成 / 驳回”是用户的签字',
    '',
    '## 判据',
    '',
    ...(slice.machine.length
      ? slice.machine.map((s) => `- 机检：${s}`)
      : (acc.machine.length ? acc.machine.map((s) => `- 机检：${s}`) : ['- 机检：待补 —— 这一片没有可机检的行为，先补再开工'])),
    ...(slice.human.length ? slice.human.map((s) => `- 人检：${s}`) : []),
    '',
    '## 不做什么',
    '',
    ...(notDo.length ? notDo.map((s) => `- ${s}`) : ['- 规划产物没写排除项；开工前先问清楚不该碰什么']),
  ]
  try {
    const task = createTask({
      title,
      project,
      status: '待办',
      priority: '高',
      tags: ['施工', '规划产物'],
      body: lines.join('\n'),
    })
    return { ok: true, id: task.id, title, existed: false }
  } catch (e: any) {
    return { ok: false, error: '建卡失败：' + (e?.message || e) }
  }
}

function readSoft(project: string): PlanningSoft {
  const file = path.join(getTaskDir(), '现状包', `${project}.soft.json`)
  const relPath = `task-data/现状包/${project}.soft.json`
  const empty: PlanningSoft = {
    exists: false, path: file, relPath, reviewed: false, reviewedAt: '',
    merged: false, mergedMissing: false, mergedDeck: '', mergedAt: '', count: 0, error: '',
  }
  if (!fs.existsSync(file)) return empty
  try {
    const data = JSON.parse(readText(file))
    const isArr = Array.isArray(data)
    const rows = isArr ? data : (data?.questions || data?.items || [])
    const obj = !isArr && data && typeof data === 'object' ? data : null
    const hasMerged = !!obj && Object.prototype.hasOwnProperty.call(obj, 'merged')
    return {
      exists: true, path: file, relPath,
      reviewed: !!obj && obj.reviewed === true,
      reviewedAt: obj ? String(obj.reviewedAt || '') : '',
      // 2026-12-16（卡 1c244cc2）：旧 soft.json 缺 merged 字段不再兼容成“已并入”，
      // 必须显示为“需补出卷”，否则历史项目会跳过“AI 问用户”这一步。
      merged: hasMerged ? obj.merged === true : false,
      mergedMissing: !hasMerged,
      mergedDeck: obj ? String(obj.mergedDeck || '') : '',
      mergedAt: obj ? String(obj.mergedAt || '') : '',
      count: Array.isArray(rows) ? rows.length : 0,
      error: '',
    }
  } catch (e: any) {
    return { ...empty, exists: true, error: e?.message || String(e) }
  }
}

/**
 * 本轮问答门槛（2026-12-16 · 卡 1c244cc2）。
 * 口径固定为：现状包 + 模型题复核 + 第二轮出卷（merged）+ 本轮问卷提交批准（无未提交卷）。
 * 任一环没走完都不许派 artifact；已批准规划的主下一步由界面优先显示施工态，不受旧问卷态影响。
 */
function evaluateRoundQa(packExists: boolean, soft: PlanningSoft, questionnaires: PlanningOverview['questionnaires']): PlanningRoundQa {
  const decks = questionnaires.decks || []
  const open = decks.filter((d) => !d.approved && !d.voided && Number(d.total || 0) > 0)
  const base: PlanningRoundQa = {
    ready: false, step: 'pack', reason: '', mergedDeck: soft.mergedDeck || '',
    approvedDeck: '', openDecks: open.map((d) => d.deck),
  }
  if (!packExists) {
    return { ...base, step: 'pack', reason: '还没有现状包：先让 DSH 出题（刷新现状包并写模型题），复核后再出卷、答完问卷并提交批准，才能生成规划文档' }
  }
  if (!soft.exists) {
    return { ...base, step: 'soft', reason: '还没有模型题：先让 DSH 出题并写模型题，复核后再出卷、答完问卷并提交批准，才能生成规划文档' }
  }
  if (!soft.reviewed) {
    return { ...base, step: 'review', reason: '模型题还没复核：先到规划页点“标记模型题已复核”，再让 DSH 出卷、答完问卷并提交批准，才能生成规划文档' }
  }
  if (!soft.merged) {
    const lead = soft.mergedMissing
      ? '旧 soft.json 缺少 merged 标记，按未并入算：'
      : '模型题已复核但还没出卷：'
    return { ...base, step: 'issue', reason: lead + '先点“让 DSH 出卷”，答完问卷并提交批准后再生成规划文档' }
  }
  if (open.length) {
    const allAnswered = open.every((d) => Number(d.answered || 0) >= Number(d.total || 0))
    const list = open.map((d) => `${d.deck}（${d.answered}/${d.total}${Number(d.total || 0) > 0 && Number(d.answered || 0) >= Number(d.total || 0) ? '，已答完但还没点提交' : ''}）`).join('、')
    return {
      ...base,
      step: allAnswered ? 'submit' : 'answer',
      reason: `还有 ${open.length} 卷问卷没提交批准：${list} —— 先答完并在问卷页点“提交并批准”，再生成规划文档`,
    }
  }
  const approved = decks.filter((d) => d.approved && !d.voided && Number(d.total || 0) > 0)
  let hit = ''
  if (soft.mergedDeck) {
    hit = approved.find((d) => d.deck === soft.mergedDeck)?.deck || ''
  } else {
    hit = approved[0]?.deck || ''
  }
  if (!hit) {
    return { ...base, step: 'reissue', reason: '本轮还没有已提交批准的问卷：先让 DSH 出卷，在问卷页答完并点“提交并批准”，再生成规划文档' }
  }
  return { ...base, ready: true, step: 'ready', reason: '', approvedDeck: hit }
}

/** 用户点“标记模型题已复核”：只改 soft.json 的 reviewed，不改题目内容 */
export function approveSoftQuestions(project: string): { ok: boolean; reviewedAt?: string; error?: string } {
  const retired = oldPlanningChainRetired(project)
  if (retired) return retired
  const file = path.join(getTaskDir(), '现状包', `${project}.soft.json`)
  if (!fs.existsSync(file)) return { ok: false, error: '模型题文件不存在' }
  let data: any
  try { data = JSON.parse(readText(file)) } catch (e: any) { return { ok: false, error: '模型题 JSON 读不了：' + (e?.message || e) } }
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  const out = Array.isArray(data)
    ? { reviewed: true, reviewedAt: stamp, merged: false, questions: data }
    : { ...data, reviewed: true, reviewedAt: stamp, merged: false }
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + '\n', 'utf8')
  return { ok: true, reviewedAt: stamp }
}

function countExclusions(): number {
  return readExclusions().length
}

/** 已排除：一行一条 `- 日期 · [类别] 内容 —— 为什么排除 · 依据`；E4 要能搜、能看理由 */
function readExclusions(): PlanningExclusion[] {
  const text = readText(path.join(getTaskDir(), '已排除.md'))
  const out: PlanningExclusion[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const m = /^-\s+(\d{4}-\d{2}-\d{2})\s*·\s*\[([^\]]+)\]\s*(.+)$/.exec(line)
    if (!m) continue
    const rest = m[3].trim()
    const at = rest.indexOf(' —— ')
    out.push({
      date: m[1],
      category: m[2].trim(),
      what: at >= 0 ? rest.slice(0, at).trim() : rest,
      why: at >= 0 ? rest.slice(at + 4).trim() : '',
    })
  }
  return out
}

function readDecks(project: string, allDecks?: any[]): PlanningOverview['questionnaires'] {
  try {
    const all = allDecks || (listDecks().decks || [])
    const decks: PlanningDeckBrief[] = all
      .filter((d: any) => String(d.project || '') === project)
      .filter((d: any) => !d.replacedBy && !d.archived)
      .map((d: any) => ({
        deck: String(d.deck || ''),
        title: String(d.title || ''),
        total: Number(d.total || 0),
        answered: Number(d.answered || 0),
        approved: !!d.approved,
        voided: !!d.voided,
        approvedAt: String(d.approvedAt || ''),
      }))
    const pending = decks.filter((d) => !d.approved && !d.voided && d.total > d.answered).length
    const answered = decks.filter((d) => d.approved || (d.total > 0 && d.answered >= d.total)).length
    return { total: decks.length, pending, answered, decks }
  } catch {
    return { total: 0, pending: 0, answered: 0, decks: [] }
  }
}

/**
 * 顶部“规划”页用：一次给所有项目的计数。
 * 复用同一份 `listDecks()` 与“已排除”读取，避免 17 次逐项目全量解析（2026-12-11）。
 */
export function getPlanningSummaries(rawProjects: string[]): { ok: boolean; items: Record<string, PlanningSummary>; error?: string } {
  const projects = (Array.isArray(rawProjects) ? rawProjects : []).map((x) => String(x || '').trim()).filter(Boolean)
  try {
    const allDecks = (listDecks().decks || []) as any[]
    const exclusions = countExclusions()
    const items: Record<string, PlanningSummary> = {}
    for (const project of projects) {
      const pack = readPack(project)
      const items0 = parseDecisions(project)
      const decks = readDecks(project, allDecks)
      items[project] = {
        project,
        packExists: pack.exists,
        packGeneratedAt: pack.generatedAt,
        pending: decks.pending,
        answered: decks.answered,
        decisions: items0.length,
        machine: items0.filter((d) => d.judges.some((j) => j.kind === 'cmd' || j.kind === 'file')).length,
        exclusions,
      }
    }
    return { ok: true, items }
  } catch (e: any) {
    return { ok: false, items: {}, error: e?.message || String(e) }
  }
}

/** 项目卡一览：用看板同一份 `loadTasks('active')`，只读、不触发任何写。 */
function readCards(project: string): PlanningCards {
  const out: PlanningCardRow[] = []
  try {
    for (const t of loadTasks('active')) {
      const raw = (t.fm as any).project
      const projects = Array.isArray(raw) ? raw : [raw]
      if (!projects.some((x) => String(x || '').trim() === project)) continue
      // 冻结卡不改原状态，但不算“未结/任务总数”——否则看板冻了，规划页仍把它当活卡。
      if (isFrozenTask(t)) continue
      const rawTags = (t.fm as any).tags
      out.push({
        id: String(t.id || ''),
        title: String((t.fm as any).title || t.id || ''),
        status: String((t.fm as any).status || ''),
        priority: String((t.fm as any).priority || ''),
        assignee: String((t.fm as any).assignee || ''),
        tags: Array.isArray(rawTags)
          ? rawTags.map((x: any) => String(x || '').trim()).filter(Boolean)
          : String(rawTags || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean),
        updated: String((t.fm as any).updated || ''),
        sliceIds: [...new Set((String(t.body || '').match(/\[切片:([^\]]+)\]/g) || [])
          .map((x) => x.replace(/^\[切片:/, '').replace(/\]$/, '').trim().toUpperCase())
          .filter(Boolean))],
      })
    }
  } catch {
    return { total: 0, byStatus: {}, items: [] }
  }
  out.sort((a, b) => String(b.updated).localeCompare(String(a.updated)))
  const byStatus: Record<string, number> = {}
  for (const r of out) {
    const s = r.status || '未标注'
    byStatus[s] = (byStatus[s] || 0) + 1
  }
  return { total: out.length, byStatus, items: out.slice(0, 300) }
}

/**
 * 判定器 / 收敛账的输入（2026-12-17）：与任务页签同一份 `loadTasks('active')`（含已完成/已取消，
 * 只是排除 archive），所以“未结”“净减”的数与看板同源。只取算判定要的列。
 */
function readJudgeCards(project: string): PlanJudgeCard[] {
  const out: PlanJudgeCard[] = []
  try {
    for (const t of loadTasks('active')) {
      const raw = (t.fm as any).project
      const projects = Array.isArray(raw) ? raw : [raw]
      if (!projects.some((x) => String(x || '').trim() === project)) continue
      const fm = t.fm as any
      out.push({
        id: String(t.id || ''),
        title: String(fm.title || t.id || ''),
        status: String(fm.status || ''),
        priority: String(fm.priority || ''),
        tags: Array.isArray(fm.tags)
          ? fm.tags.map((x: any) => String(x || '').trim()).filter(Boolean)
          : String(fm.tags || '').split(/[,，\s]+/).map((x: string) => x.trim()).filter(Boolean),
        updated: String(fm.updated ?? ''),
        created: String(fm.created ?? ''),
        criteria: extractPlanCriteria(t.body),
        rejected: Boolean(String(fm.reject_reason || '').trim()),
      })
    }
  } catch { /* 读不到卡就交空数组：判定器不拖垮总览 */ }
  return out
}

/** 动态：把项目卡 / 日志 / 决定 / 问卷的日期合成一条时间线；只取有日期的。 */
function readActivity(
  project: string,
  cards: PlanningCards,
  decisions: PlanningDecision[],
  decks: PlanningOverview['questionnaires']['decks'],
): PlanningActivity {
  const items: PlanningActivityItem[] = []
  for (const c of cards.items) {
    if (!c.updated) continue
    items.push({ kind: 'card', id: c.id, title: c.title, at: c.updated, status: c.status })
  }
  for (const d of decisions) {
    if (!d.date) continue
    items.push({ kind: 'decision', id: d.id, title: d.title, at: d.date, status: d.state })
  }
  for (const d of decks) {
    if (!d.approvedAt) continue
    items.push({ kind: 'deck', id: d.deck, title: d.title || d.deck, at: d.approvedAt, status: '已批准' })
  }
  try {
    for (const e of listLogs({ project })) {
      const at = String((e as any).logDate || (e as any).created || '')
      if (!at) continue
      items.push({
        kind: 'log', id: String((e as any).id || ''),
        title: String((e as any).title || (e as any).id || ''),
        at, status: String((e as any).status || ''),
      })
    }
  } catch { /* 日志读不到不拖垮动态；卡/决定/问卷照出 */ }
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return { total: items.length, items: items.slice(0, 40) }
}

function statAsset(kind: PlanningAsset['kind'], label: string, file: string, relPath: string): PlanningAsset {
  let exists = false
  let bytes = 0
  let updated = ''
  try {
    const st = fs.statSync(file)
    exists = st.isFile()
    bytes = st.size
    updated = st.mtime.toISOString().slice(0, 10)
  } catch { /* 不存在 = 列出来但标未生成 */ }
  return { kind, label, path: file, relPath, exists, bytes, updated }
}

/** 资产：已知会读/会写的项目文件，只列真实路径；不扫整棵仓库树。 */
function readAssets(project: string, decks: PlanningOverview['questionnaires']['decks']): PlanningAssets {
  const dataRoot = getDataDir()
  const taskDir = getTaskDir()
  const items: PlanningAsset[] = []
  const repo = String(readProjectPaths(project).paths?.repo || '').trim()
  if (repo) {
    for (const [label, rel] of [['README.md', 'README.md'], ['立项契约.md', '立项契约.md'], ['AGENTS.md', 'AGENTS.md']] as const) {
      items.push(statAsset('repo', label, path.join(repo, rel), 'repo/' + rel))
    }
  }
  items.push(statAsset('pack', '现状包', path.join(taskDir, '现状包', project + '.md'), 'task-data/现状包/' + project + '.md'))
  items.push(statAsset('plan', '规划产物', path.join(taskDir, '规划', project + '.md'), 'task-data/规划/' + project + '.md'))
  items.push(statAsset('resource', '资源日历', path.join(taskDir, '资源日历', project + '.md'), 'task-data/资源日历/' + project + '.md'))
  items.push(statAsset('acceptance', '验收记录', path.join(taskDir, '验收', project + '.md'), 'task-data/验收/' + project + '.md'))
  items.push(statAsset('decisions', '决定.md', path.join(taskDir, '决定.md'), 'task-data/决定.md'))
  items.push(statAsset('exclusions', '已排除.md', path.join(taskDir, '已排除.md'), 'task-data/已排除.md'))
  items.push(statAsset('memory', '项目记忆', path.join(dataRoot, 'memory', 'projects', project + '.md'), 'memory/projects/' + project + '.md'))
  // 2026-12-15（卡 299b3560）：项目模板 = 项目级配置，只列真存在的那一份。
  const cfg = readProjectConfig(project)
  if (cfg.exists) {
    items.push(statAsset('projectConfig', '项目模板配置', cfg.path, 'task-data/' + cfg.relPath))
  }
  // 2026-12-15（卡 299b3560）：竞品采集任务单 / 结果也进项目资料，调查结果不用人手工搬。
  try {
    const cdir = path.join(taskDir, 'competitors', project)
    if (fs.existsSync(cdir)) {
      for (const f of fs.readdirSync(cdir).filter((x) => /\.md$/i.test(x)).sort()) {
        const isTask = f.startsWith('采集任务单')
        items.push(statAsset(
          'competitor',
          (isTask ? '竞品采集任务单 · ' : '竞品采集结果 · ') + f,
          path.join(cdir, f),
          `task-data/competitors/${project}/${f}`,
        ))
      }
    }
  } catch { /* 竞品目录读不到不影响其他资料 */ }
  for (const d of decks) {
    if (!d.approved || !d.deck) continue
    const p = lockPathOf(d.deck)
    const rel = path.relative(dataRoot, p).replace(/\\/g, '/')
    const a = statAsset('lock', '锁定书 · ' + d.deck, p, rel)
    // 锁书只在真生成过时列出；否则几十卷已批准问卷会变成一墙“未生成”。
    if (a.exists) items.push(a)
  }
  return { total: items.length, items }
}

/**
 * 判定器 / 收敛账的单一入口（2026-12-17）：桌面总览与只读 CLI（`scripts/plan.py` / `converge.py`）
 * 都走这里，口径只有一份实现（`shared/planJudge.ts`），不再各算各的。
 */
export interface PlanningDigestOptions {
  /** 收敛账窗口（默认 7 天） */
  windowDays?: number
  /** 注入时间（测试用），默认现在 */
  now?: Date
}

export function getPlanningDigest(rawProject: string, opts: PlanningDigestOptions = {}): {
  judge: PlanJudgeResult
  convergence: ConvergenceResult
} {
  const project = String(rawProject || '').trim()
  const judgeCards = readJudgeCards(project)
  return {
    judge: computePlanJudge(judgeCards, { now: opts.now }),
    convergence: computeConvergence(judgeCards, { windowDays: opts.windowDays, now: opts.now }),
  }
}

export function getPlanningOverview(rawProject: string): PlanningOverview {
  const project = String(rawProject || '').trim()
  const empty: PlanningOverview = {
    ok: false, error: '没有选中项目', project,
    pack: { exists: false, path: '', relPath: '', generatedAt: '', bytes: 0, excerpt: '' },
    plan: emptyPlan(),
    current: { exists: false, id: '', title: '', status: '', updated: '' },
    requirements: { exists: false, path: '', relPath: '', ready: false, success: '', missingSections: [], questions: 0, questionItems: [], duplicates: 0, issues: [], sectionBodies: {} },
    resourceCalendar: { exists: false, path: '', relPath: '', ready: false, members: [], bookings: [], issues: [] },
    acceptance: { exists: false, path: '', relPath: '', entries: {}, cardEntries: {} },
    deviations: [],
    projectConfig: { exists: false, path: '', relPath: '', templateId: '', templateName: '', summary: '', workRules: [], skills: [] },
    soft: { exists: false, path: '', relPath: '', reviewed: false, reviewedAt: '', merged: false, mergedMissing: false, mergedDeck: '', mergedAt: '', count: 0, error: '' },
    roundQa: { ready: false, step: 'pack', reason: '', mergedDeck: '', approvedDeck: '', openDecks: [] },
    judge: computePlanJudge([]),
    convergence: computeConvergence([]),
    decisions: { total: 0, machine: 0, green: 0, red: 0, manual: 0, latestAt: '', items: [] },
    exclusions: { total: 0, items: [] },
    cards: { total: 0, byStatus: {}, items: [] },
    activity: { total: 0, items: [] },
    assets: { total: 0, items: [] },
    paths: { decisions: '', exclusions: '' },
    questionnaires: { total: 0, pending: 0, answered: 0, decks: [] },
  }
  if (!project) return empty
  try {
    const ledger = latestLedger()
    const items = parseDecisions(project)
    for (const d of items) {
      const hit = ledger.get(d.id)
      if (hit && ['green', 'red', 'manual'].includes(hit.state)) d.state = hit.state as PlanningDecision['state']
    }
    const machine = items.filter((d) => d.judges.some((j) => j.kind === 'cmd' || j.kind === 'file')).length
    const exclusions = readExclusions()
    const cards = readCards(project)
    const questionnaires = readDecks(project)
    const pack = readPack(project)
    const soft = readSoft(project)
    const roundQa = evaluateRoundQa(pack.exists, soft, questionnaires)
    const plan = readPlan(project)
    const digest = getPlanningDigest(project)
    const judge = digest.judge
    const convergence = digest.convergence
    const acc = readAcceptance(project)
    const cfg = readProjectConfig(project)
    const deviations: PlanningDeviation[] = []
    for (const s of plan.slices) {
      const hit = acc.entries[s.id]
      if (hit && hit.verdict === '不好') {
        deviations.push({
          sliceId: s.id, kind: 'acceptance',
          reason: '验收不好' + (hit.evidence ? '：' + hit.evidence : ''),
        })
      }
      for (const c of cards.items) {
        if ((c.sliceIds || []).includes(s.id) && c.status === '驳回') {
          deviations.push({
            sliceId: s.id, kind: 'card',
            reason: `施工卡被驳回：${c.title}`,
          })
        }
      }
    }
    return {
      ok: true,
      project,
      pack,
      plan,
      current: readCurrentBuild(project),
      requirements: (() => {
        const rq = readRequirements(project)
        const approvedDecks = questionnaires.decks.filter((d) => d.approved && !d.voided)
        const statusOf = (q: { id: string; status: string }): string => {
          const hitEx = exclusions.find((x) => (x.what + ' ' + x.why).indexOf(q.id) >= 0)
          if (hitEx) return `已排除：${hitEx.what}`
          const hitD = items.find((d) => (d.title + ' ' + d.source + ' ' + d.whenChange).indexOf(q.id) >= 0)
          if (hitD) return `已成决定：${hitD.id}`
          for (const d of approvedDecks) {
            try {
              if (readDeckText(d.deck).indexOf(q.id) >= 0) return `已答（卷 ${d.deck} 已批准）`
            } catch { /* 单卷读不到不影响其他来源 */ }
          }
          return q.status
        }
        const sectionBodies: Record<string, string> = {}
        for (const s of rq.sections) sectionBodies[s.title] = s.body
        return {
          exists: rq.exists,
          path: rq.path,
          relPath: rq.relPath,
          ready: rq.exists && rq.issues.length === 0 && rq.missingSections.length === 0 && !!rq.success,
          success: rq.success,
          missingSections: rq.missingSections,
          questions: rq.questions.length,
          questionItems: rq.questions.map((q) => ({ id: q.id, text: q.text, status: statusOf(q) })),
          duplicates: rq.duplicates.length,
          issues: rq.issues,
          sectionBodies,
        }
      })(),
      resourceCalendar: (() => {
        const rc = readResourceCalendar(project)
        return {
          exists: rc.exists,
          path: rc.path,
          relPath: rc.relPath,
          ready: rc.exists && rc.issues.length === 0 && rc.members.length > 0,
          members: rc.members,
          bookings: rc.bookings,
          issues: rc.issues,
        }
      })(),
      acceptance: { exists: acc.exists, path: acc.path, relPath: acc.relPath, entries: acc.entries, cardEntries: acc.cardEntries || {} },
      deviations,
      projectConfig: {
        exists: cfg.exists, path: cfg.path, relPath: cfg.relPath,
        templateId: cfg.templateId, templateName: cfg.templateName, summary: cfg.summary,
        workRules: cfg.workRules, skills: cfg.skills,
      },
      soft,
      roundQa,
      judge,
      convergence,
      decisions: {
        total: items.length,
        machine,
        green: items.filter((d) => d.state === 'green').length,
        red: items.filter((d) => d.state === 'red').length,
        manual: items.filter((d) => d.state === 'manual').length,
        latestAt: items.reduce((a, d) => {
          const at = ledger.get(d.id)?.at || ''
          return at > a ? at : a
        }, ''),
        items,
      },
      exclusions: { total: exclusions.length, items: exclusions },
      cards,
      activity: readActivity(project, cards, items, questionnaires.decks),
      assets: readAssets(project, questionnaires.decks),
      paths: {
        decisions: path.join(getTaskDir(), '决定.md'),
        exclusions: path.join(getTaskDir(), '已排除.md'),
      },
      questionnaires,
    }
  } catch (e: any) {
    return { ...empty, ok: false, error: e?.message || String(e) }
  }
}

/* ─────────────────────────────────────────────────────────────────────────
 * 新规划页的活器官读口（2026-12-20 · 卡 212dd88b）
 *
 * 旧 PlanningView 退场后，验收 / 判定器 / 资源日历 / 模板库 / 决定执行 / IBIS
 * 没有入口。这一读口只给“还活着、新流程要用的”数据：
 *   · 判定器：只要候选 / 怎么验 + 7 天收敛的 新增/关闭/回潮（不再给“该砍 / 净减”）；
 *   · 验收：任务卡验收（待验收卡 + 当前施工卡），不接旧计划切片；
 *   · 资源日历 / 项目配置 / 绿色决定 / 待验收卡；
 *   · IBIS 仍走既有 `ibis:list` 读口，不在这里重复。
 * 不返回旧规划产物 / 旧控制面 / 旧问卷门槛。
 * ───────────────────────────────────────────────────────────────────────── */

export interface PlanningOrgans {
  ok: boolean
  error?: string
  project: string
  judge: PlanJudgeResult
  convergence: ConvergenceResult
  resourceCalendar: PlanningOverview['resourceCalendar']
  acceptance: {
    exists: boolean
    path: string
    relPath: string
    sliceEntries: Record<string, AcceptanceEntry>
    cardEntries: Record<string, AcceptanceEntry>
  }
  projectConfig: PlanningOverview['projectConfig']
  /** 待验收卡 + 当前施工卡（验收页逐张点好 / 不好） */
  awaitingCards: {
    id: string
    title: string
    status: string
    priority: string
    updated: string
    result: string
    acceptance: AcceptanceEntry | null
  }[]
  current: PlanningCurrentTask
  decisions: {
    total: number
    green: number
    items: { id: string; title: string; state: string; date: string; source: string }[]
  }
}

/** 卡正文里给验收看的“产物 / 证据”：优先 `## 结果记录`，没有就退正文节选。 */
function resultExcerpt(body: string): string {
  const text = String(body || '').replace(/\r\n?/g, '\n')
  const head = /^##\s*结果记录[^\n]*$/m.exec(text)
  if (head) {
    const rest = text.slice(head.index + head[0].length)
    const next = /^##\s+/m.exec(rest)
    const sec = (next ? rest.slice(0, next.index) : rest).trim()
    if (sec) return sec.slice(0, 900)
  }
  return text.replace(/^#.*$/gm, '').trim().slice(0, 500)
}

export function getPlanningOrgans(rawProject: string): PlanningOrgans {
  const project = String(rawProject || '').trim()
  const empty: PlanningOrgans = {
    ok: false, error: '没有选中项目', project,
    judge: computePlanJudge([]),
    convergence: computeConvergence([]),
    resourceCalendar: { exists: false, path: '', relPath: '', ready: false, members: [], bookings: [], issues: [] },
    acceptance: { exists: false, path: '', relPath: '', sliceEntries: {}, cardEntries: {} },
    projectConfig: { exists: false, path: '', relPath: '', templateId: '', templateName: '', summary: '', workRules: [], skills: [] },
    awaitingCards: [],
    current: { exists: false, id: '', title: '', status: '', updated: '' },
    decisions: { total: 0, green: 0, items: [] },
  }
  if (!project) return empty
  try {
    const digest = getPlanningDigest(project)
    const rc = readResourceCalendar(project)
    const acc = readAcceptance(project)
    const cfg = readProjectConfig(project)
    const ledger = latestLedger()
    const items = parseDecisions(project)
    for (const d of items) {
      const hit = ledger.get(d.id)
      if (hit && ['green', 'red', 'manual'].includes(hit.state)) d.state = hit.state as PlanningDecision['state']
    }
    const cur = readCurrentBuild(project)
    const cardAccept = acc.cardEntries || {}
    const awaiting: PlanningOrgans['awaitingCards'] = []
    const seen = new Set<string>()
    try {
      for (const t of loadTasks('active')) {
        const raw = (t.fm as any).project
        const projects = Array.isArray(raw) ? raw : [raw]
        if (!projects.some((x) => String(x || '').trim() === project)) continue
        if (isFrozenTask(t)) continue
        const id = String(t.id || '')
        if (!id || seen.has(id)) continue
        const status = String((t.fm as any).status || '')
        const isCurrent = cur.exists && id === cur.id
        if (status !== '待验收' && !isCurrent) continue
        seen.add(id)
        awaiting.push({
          id,
          title: String((t.fm as any).title || id),
          status,
          priority: String((t.fm as any).priority || ''),
          updated: String((t.fm as any).updated || ''),
          result: resultExcerpt(String(t.body || '')),
          acceptance: cardAccept[id] || null,
        })
      }
    } catch { /* 任务读不到就只给空验收列表，不拖垮其他器官 */ }
    awaiting.sort((a, b) => {
      const rank = (s: string) => (s === '待验收' ? 0 : 1)
      const d = rank(a.status) - rank(b.status)
      return d !== 0 ? d : String(b.updated).localeCompare(String(a.updated))
    })
    return {
      ok: true,
      project,
      judge: digest.judge,
      convergence: digest.convergence,
      resourceCalendar: {
        exists: rc.exists,
        path: rc.path,
        relPath: rc.relPath,
        ready: rc.exists && rc.issues.length === 0 && rc.members.length > 0,
        members: rc.members,
        bookings: rc.bookings,
        issues: rc.issues,
      },
      acceptance: {
        exists: acc.exists,
        path: acc.path,
        relPath: acc.relPath,
        sliceEntries: acc.entries || {},
        cardEntries: cardAccept,
      },
      projectConfig: {
        exists: cfg.exists, path: cfg.path, relPath: cfg.relPath,
        templateId: cfg.templateId, templateName: cfg.templateName, summary: cfg.summary,
        workRules: cfg.workRules, skills: cfg.skills,
      },
      awaitingCards: awaiting,
      current: cur,
      decisions: {
        total: items.length,
        green: items.filter((d) => d.state === 'green').length,
        items: items.map((d) => ({
          id: d.id, title: d.title, state: d.state, date: d.date, source: d.source,
        })),
      },
    }
  } catch (e: any) {
    return { ...empty, ok: false, error: e?.message || String(e) }
  }
}
