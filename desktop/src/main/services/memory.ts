/**
 * 记忆层（memory）· v2（2026-11-20）
 *
 * 暮雨：「记忆加个开关（默认开启）」+「人家是一条记忆就一两句话，加可信度召回比例等参数。
 * 方寸的记忆是一大坨，上下文压力太大而且不便于检索」。
 *
 * ## 两条层（v2）
 * - **claim**：`## 记忆` 下 1–2 句，≤120 字（硬上限 200）——检索 / 注入 / 列表只碰它；
 * - **evidence**：`## 证据` 下原文逐字（长文可放到 `memory/lessons|incidents/`，用 `证据` 指针）——
 *   只在 `memory_read` 时取。
 *
 * 这不是"不要原文"：原文一个字都不删，只是**不再默认塞进上下文**。
 *
 * ## 三条硬规矩
 * 1. 一个文件只讲一件事；claim 超 200 字直接拒。
 * 2. `## 证据` 不许为空；说不清来源的不收。
 * 3. 原文逐字，不摘要；claim 是索引句，不是对原文的改写。
 *
 * ## 索引与真相
 * `memory/index.jsonl` 是**派生数据**，源 md 才是真相；`core.md` 也是生成的，别手改。
 */
import * as fs from 'fs'
import * as path from 'path'
import { execFile } from 'child_process'
import { getDataDir, atomicWrite, loadTasks, parseRegistry } from '../data'
import { getPref, getPrefs } from './prefs'
import { readMemoryUsage, recordMemoryUsage } from './memoryUsage'
import { listLogs } from './logs'
import {
  MEMORY_BUDGETS, RankableMemory, rankMemories, renderCore, findDuplicate, similarity,
  clamp, numOr, confidenceOf, importanceOf, weightOf,
} from '../../shared/memoryRank'
import {
  type RejectReason, normalizeRejectReason, inferRejectReason,
  matchRejectRule, rejectRuleTable,
} from '../../shared/memoryGate'
import {
  buildCleanupPlan, obviousCleanupReason, cleanupRejectReason,
  type CleanupEntry, type CleanupPlan,
} from '../../shared/memoryCleanup'
import { activeScopes, filterByScopes, formatScope, scopeOfEntry } from '../../shared/memoryV3'
import { clusterEntries, mergeCluster, planMerges, type MergeEntry } from '../../shared/memoryMerge'
import {
  weakPairs, recurrenceOf,
  type WatchEntry, type WeakPair, type RecurrenceHit,
} from '../../shared/memoryWatch'

/** 记忆根目录（数据根下的 `memory/`，与 task-data/ 平级但**永不混用**） */
export function memoryDir(): string {
  return path.join(getDataDir(), 'memory')
}

export function indexPath(): string {
  return path.join(memoryDir(), 'index.jsonl')
}

/** 通用 / 全局 = 没有项目归属；跨项目 = 每个项目都算 */
export const MEMORY_PROJECT_CROSS = '跨项目'
export const MEMORY_PROJECT_GLOBAL_LABEL = '通用 / 全局'

export interface MemoryProjectOption { id: string; name: string }

/**
 * 已登记项目清单（id + 显示名）。
 *
 * 2026-11-29（暮雨：「记忆的项目筛选有问题……不能从既有项目选填，改完发现方寸只有一条记忆」）：
 * 记忆的「项目」字段此前是自由文本，谁都能写「方寸」这种**显示名** ——
 * 结果项目筛里多出一个幽灵项目、只挂 1 条，而真正的 id `fangcun-base` 一条没有。
 * 口径：**存项目 id，界面给人看名字**；写入口统一走 canonicalMemoryProject()。
 */
export function memoryProjectCatalog(): MemoryProjectOption[] {
  try {
    const out: MemoryProjectOption[] = []
    const seen = new Set<string>()
    for (const p of (parseRegistry(true) as any[])) {
      const id = String(p?.id ?? '').trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      out.push({ id, name: String(p?.name ?? p?.id ?? '').trim() })
    }
    return out.sort((a, b) => a.id.localeCompare(b.id))
  } catch {
    return []
  }
}

/**
 * 把用户填的「项目」归一成项目 id（显示名 → id）。
 * - 空 → 通用 / 全局（空串）；
 * - 已登记 id → 原样；
 * - 已登记显示名 → id，并给一句 note；
 * - 认不出 → **原样保留**（不拒收：未登记项目与测试夹具还要能写），标 unknown。
 */
export function canonicalMemoryProject(raw: string): { value: string; note?: string; unknown?: boolean } {
  const v = oneLine(raw)
  if (!v) return { value: '' }
  if (v === MEMORY_PROJECT_CROSS) return { value: v }
  const catalog = memoryProjectCatalog()
  if (catalog.some((p) => p.id === v)) return { value: v }
  const byName = catalog.find((p) => p.name === v)
  if (byName) {
    return {
      value: byName.id,
      note: `「${v}」是项目显示名，已按项目 id「${byName.id}」记`,
    }
  }
  return {
    value: v,
    unknown: true,
    note: `「${v}」不是已登记的项目 id；按项目筛会单独成一项。要归到某个项目，请从列表里选它的 id。`,
  }
}

/**
 * 台账索引（2026-11-23）。
 *
 * 由来：实测四份台账共 921 条（决策 155 / 日志 365 / 任务卡 384 / 方针 17），
 * 而记忆索引里指向台账的条数是 **0** —— 方寸的全部历史都在记忆外面。
 * 这不是格式问题，是**没接线**：`scripts/memory.py` 只扫 `memory/` 自己。
 *
 * 为什么单独一个文件、不并进 `index.jsonl`：
 *   前者是"人/agent 写的一两句 claim"，后者是"机器抽的台账指针"。
 *   混在一起会让「记忆有 N 条」这个数字同时代表两种东西 —— 本仓吃过这个亏。
 *
 * 内容由 `scripts/memory_ledgers.py --rebuild` 生成，**只存指针 + 摘要，不存正文**。
 */
export function ledgersIndexPath(): string {
  return path.join(memoryDir(), 'index-ledgers.jsonl')
}

export interface LedgerRow {
  src_kind: 'decision' | 'log' | 'card' | 'charter'
  id: string
  title: string
  summary: string
  project: string
  status: string
  time: string
  /** 相对数据根的源文件路径 —— 指针，不是副本 */
  srcPath: string
  anchor: string
  /** 摘要里命中的关键词（给调用方做"为什么这条被搜到"用） */
  matched?: string
}

/** v2 原子记忆目录（一条一个文件） */
export function claimsDir(): string {
  return path.join(memoryDir(), 'claims')
}

/** 类型取值域 —— 单一真源。界面筛选、MCP 工具、索引都按它走，不许各自再写一份 */
/**
 * 记忆类型（2026-11-24 加「事实」—— 问卷 B4=B / A2=A+B+C）。
 *
 * 为什么必须新开一类，而不是并进「教训」：
 * A2 要的第三类是「**机器会咬人的事实**」—— 环境/工具/路径层面的硬约束
 * （BOM 会写进数据文件、`.asar` 被索引器锁住、`strict:false` 下联合类型不收窄）。
 * 它与「教训」的区别是**没有责任人、没有过程、不会过去**：一条 2026-09 的
 * 「PowerShell 的 `-Encoding utf8` 会写 BOM」今天仍然成立，不该按事故半衰期衰减。
 *
 * 所以它还带两个专属语义：
 *   ① 半衰期 0（不衰减）—— 工具事实不会「过时」，只会被新的**取代**；
 *   ② `钉住` 优先级高 —— 它们是「开工就该知道」的那一档。
 */
export const MEMORY_TYPES = ['事故', '教训', '纪律', '决定', '偏好', '事实'] as const
export type MemoryType = (typeof MEMORY_TYPES)[number]

/** 状态取值域（`待审批` 是 agent 提案的中间态，默认检索不返回） */
export const MEMORY_STATUSES = ['有效', '已撤销', '待审批'] as const
export type MemoryStatus = (typeof MEMORY_STATUSES)[number]

export interface MemoryEntry extends RankableMemory {
  id: string
  claim: string
  type: string
  scope: string
  project: string
  time: string
  status: string
  impact: string
  /** 2026-12-05（项目记忆·过期标记）：旧版本结论 —— 默认不进简报/核心/检索，显式 `include_expired` 才返回 */
  expired: boolean
  /** 兼容 v1 的标题；v2 里等于 claim */
  title: string
  /** 兼容 v1 的摘要；v2 里等于 claim */
  summary: string
  /** 相对数据根的路径，如 `memory/claims/xxx.md` */
  file: string
  source: string
  /** `## 证据` 正文（可能为空；v1 legacy 为整篇） */
  evidence: string
  /** 长原文的指针（frontmatter `证据`） */
  evidencePath: string
  /** 证据文件里的锚点（frontmatter `证据锚点`） */
  evidenceAnchor: string
  review: string
  halfLife: number
  pinned: boolean
  weight: number
  supersedes: string
  supersededBy: string
  code: string
  tags: string[]
  /** 2 = v2；1 = legacy */
  format: number
  /** v3 作用域（world / topic:x / file:y / session:z）；v2 缺字段 = world */
  scopeV3: string
  legacy: boolean
  score?: number
  relevance?: number
  hits30d?: number
  /** 上次被召回（ISO）；R2=A：新鲜度锚 */
  lastAccessed?: string
  /** 上次审批/驳回的理由（frontmatter `审批备注`） */
  approvalNote?: string
  /** 上次审批/驳回的时间（ISO；2026-11-29 审批留痕） */
  approvalTime?: string
  /** 为什么值得记：不记会怎样（2026-12-26 新必填；旧条目为空） */
  why: string
  /** 驳回原因（七类之一；仅已撤销条目有） */
  rejectReason: string
  /** 待审批条目的批量通过安全项（无重复且证据/来源/why 齐） */
  safe?: boolean
  /** 为何不是安全项；safe=false 时非空 */
  unsafeReasons?: string[]
}

/**
 * 手写极简 frontmatter 解析（**不引 yaml**：零依赖是本仓红线）。
 *
 * ⚠ 解析不了的**原样留着**，绝不静默变空串 ——
 *   本仓栽过：英文键读中文 frontmatter，整列变空、退出码 0、没人发现。
 */
export function parseFrontmatter(text: string): { fm: Record<string, any>; body: string } {
  const m = [...String(text || '').matchAll(/^---\s*$/gm)]
  if (m.length < 2) return { fm: {}, body: String(text || '') }
  const fmText = String(text).slice(m[0].index! + m[0][0].length, m[1].index)
  const body = String(text).slice(m[1].index! + m[1][0].length)
  const fm: Record<string, any> = {}
  for (const raw of fmText.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '')
    if (!line || line.startsWith('#') || !line.includes(':')) continue
    const i = line.indexOf(':')
    const k = line.slice(0, i).trim()
    let v: any = line.slice(i + 1).trim()
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === "'" || v[0] === '"')) {
      v = v.slice(1, -1)
    }
    if (v.startsWith('[') && v.endsWith(']')) {
      v = v.slice(1, -1).split(',').map((x: string) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
    }
    fm[k] = v
  }
  return { fm, body }
}

/** 不参与检索/索引的文件：README 是规范，core 是生成的核心块，manual 是人工补充 */
const NON_ENTRY_FILES = new Set(['README.md', 'core.md', 'core.manual.md'])
/**
 * 扫描时跳过的目录：备份/回收站/证据层/**v1 原始素材**。
 *
 * ⚠ 2026-11-23 补：`YYYY-MM` 形式的目录是 **v1 原始素材库**（完整事故报告 / 决策原文），
 * 而 `claims/` 是从中提炼的 v2 原子记忆。两者**同编号但内容不同层级** ——
 * 原文长（2000+ 字），claim 短（一两句）。把它们都当"归档条目"扫会产生两个后果：
 *   ① id 撞车，`memoryCheck()` 报"id 重复"（实际是"原文 + 摘要"，不是重复）；
 *   ② 计数翻倍，「记忆有 N 条」这个数字同时代表两层，本仓吃过这个亏。
 * v1 素材的职责是**当证据被引用**（`证据: memory/2026-11/mem-xxx.md`），
 * 不是当独立条目参与检索。所以：扫描跳过，但证据路径照常可解析。
 */
const SKIP_DIRS = new Set(['.backup', '.git', 'node_modules', 'evidence'])
/** v1 原始素材目录名（`2026-11` 这类） */
const V1_RAW_DIR = /^\d{4}-\d{2}$/

/**
 * 递归收集 `memory/` 下的 md。
 *
 * ⚠ `skipV1Raw` 是给"扫条目"用的，不是全局规则：
 *   `memory/2026-11/` 里既有 v1 原始素材（不该当条目），**也可能有 v2 证据文件**
 *   （`格式: 证据`，`countEvidence()` 要数它）。
 *   所以证据计数必须用 `skipV1Raw=false` 再走一遍 —— 否则会凭空少算几条，
 *   而 `e2e-memory` 里那条"证据 14 篇"会红，且红得毫无线索（2026-11-23 实际踩到）。
 */
function walkMd(dir: string, out: string[], skipV1Raw = true): void {
  let names: fs.Dirent[] = []
  try {
    names = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return // 目录不存在 = 还没录过，这是常态不是错误
  }
  for (const d of names) {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) {
      if (SKIP_DIRS.has(d.name) || d.name.startsWith('.')) continue
      if (skipV1Raw && V1_RAW_DIR.test(d.name)) continue
      walkMd(p, out, skipV1Raw)
    } else if (d.name.endsWith('.md') && !NON_ENTRY_FILES.has(d.name)) {
      out.push(p)
    }
  }
}

/** 取 body 里 `## <name>` 那一节（到下一个 `##` 为止）；没有就空串 */
function section(body: string, name: string): string {
  const re = new RegExp(`^##\\s*${name}\\s*$`, 'm')
  const m = re.exec(String(body || ''))
  if (!m) return ''
  const rest = String(body).slice(m.index + m[0].length)
  const next = /^##\s+/m.exec(rest)
  return (next ? rest.slice(0, next.index) : rest).trim()
}

/**
 * 取 `## <name>` 到**正文结尾**。
 *
 * 证据是正文最后一节，里面可能自带 `## 定级` 这类标题（用户原文就是这样）；
 * 用 `section()` 会在第一个 `##` 处截断，读出来是空证据 —— 2026-11-20 迁移时
 * 当场抓到过一次（18 条 D 规则全中），所以证据单独走这个"取到尾"的口径。
 */
function lastSection(body: string, name: string): string {
  const re = new RegExp(`^##\\s*${name}\\s*$`, 'm')
  const m = re.exec(String(body || ''))
  if (!m) return ''
  return String(body).slice(m.index + m[0].length).trim()
}

function firstHeading(body: string): string {
  const m = /^#{1,6}\s+(.+)$/m.exec(String(body || ''))
  return m ? m[1].trim() : ''
}

/**
 * 标题 + 摘要（v1 兼容用）：**别把 Markdown 标题/引用当摘要**。
 *
 * 2026-11-19 实测：旧逻辑取「标题后第一行非空」，而多数事故正文第一行是
 * `## 定级` / `## 一句话` —— 于是检索结果里 80% 的摘要是「## 定级」。
 */
function titleAndSummary(body: string): { title: string; summary: string } {
  const lines = String(body || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  let title = ''
  let i = 0
  for (; i < lines.length; i++) {
    const m = lines[i].match(/^#{1,6}\s+(.+)$/)
    if (m) { title = m[1].trim(); i++; break }
  }
  const noise = (s: string) => /^#{1,6}\s/.test(s) || /^>/.test(s) || /^\|/.test(s)
    || /^```/.test(s) || /^---+$/.test(s)
  const clean = (s: string) => s.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '').trim()
  for (; i < lines.length; i++) {
    if (noise(lines[i])) continue
    const c = clean(lines[i])
    if (!c) continue
    return { title, summary: c.length > 120 ? c.slice(0, 120) : c }
  }
  return { title, summary: '' }
}

function oneLine(s: any): string {
  return String(s || '').replace(/\s*\r?\n\s*/g, ' ').trim()
}

function boolOf(v: any, def: boolean): boolean {
  if (v === true || v === 'true' || v === '是' || v === 1 || v === '1') return true
  if (v === false || v === 'false' || v === '否' || v === 0 || v === '0') return false
  return def
}

function inferImportance(impact: any): number {
  const s = String(impact || '').trim()
  if (s.startsWith('严重')) return 5
  if (s.startsWith('高')) return 4
  if (s.startsWith('中')) return 3
  if (s.startsWith('低')) return 2
  return 3
}

function importanceLabel(n: number): string {
  if (n >= 5) return '严重'
  if (n >= 4) return '高'
  if (n >= 3) return '中'
  return '低'
}

/** 默认半衰期：纪律/决定不衰减；事故/教训一年；偏好半年 */
function defaultHalfLife(type: string): number {
  // 「事实」不衰减（2026-11-24）：工具/环境约束不会因为时间过去而失效。
  // 要让它退场只有一条路 —— 被新的 claim 用 `取代` 顶掉。
  if (type === '纪律' || type === '决定' || type === '事实') return 0
  if (type === '偏好') return 180
  return 365
}

function isEvidenceFm(fm: Record<string, any>): boolean {
  return String(fm['格式'] || '') === '证据'
}

/**
 * 扫描缓存（2026-12-23 卡顿修复）：notifier 每 5s、界面每 10s 都调 memoryOverview →
 * scanEntries；此前每次都重读重解析 600+ 份 md（同步 IO 卡主进程）。
 * 按每个文件的 mtime/size/ctime 增量复用；目录/文件一变就对不上、自动重读。
 */
interface MemoryScanStamp { mtimeMs: number; size: number; ctimeMs: number }
let _scanFileCache = new Map<string, { stamp: MemoryScanStamp; entry: MemoryEntry | null }>()
let _evidenceFileCache = new Map<string, { stamp: MemoryScanStamp; isEvidence: boolean }>()

function fileStamp(p: string): MemoryScanStamp | null {
  try {
    const st = fs.statSync(p)
    return { mtimeMs: st.mtimeMs, size: st.size, ctimeMs: st.ctimeMs }
  } catch { return null }
}

function sameStamp(a: MemoryScanStamp | undefined, b: MemoryScanStamp | null): boolean {
  return !!a && !!b && a.mtimeMs === b.mtimeMs && a.size === b.size && a.ctimeMs === b.ctimeMs
}

/** 从磁盘扫真实文件（索引是派生数据，这是真相） */
export function scanEntries(): MemoryEntry[] {
  const root = memoryDir()
  const files: string[] = []
  walkMd(root, files)
  const dataRoot = getDataDir()
  const rows: MemoryEntry[] = []
  const nextCache = new Map<string, { stamp: MemoryScanStamp; entry: MemoryEntry | null }>()
  for (const p of files) {
    // 2026-12-11：`memory/projects/` 是“每项目一页项目记忆”，不是原子 claim。
    // 它不是一条一条的事实，不能进 claim 检索/索引；否则会被当成 v1 格式拖红体检。
    const relToMemory = path.relative(root, p).replace(/\\/g, '/')
    if (relToMemory.startsWith('projects/')) continue
    const stamp = fileStamp(p)
    const cached = stamp ? _scanFileCache.get(p) : undefined
    if (stamp && cached && sameStamp(cached.stamp, stamp)) {
      nextCache.set(p, cached)
      if (cached.entry) rows.push(cached.entry)
      continue
    }
    let text = ''
    try {
      text = fs.readFileSync(p, 'utf-8')
    } catch (e: any) {
      // 坏文件要出现，不能静默消失（读报错不缓存，下一拍再试）
      rows.push(blankEntry(path.relative(dataRoot, p).replace(/\\/g, '/'),
        `（读不到：${String(e?.message || e)}）`))
      continue
    }
    const { fm, body } = parseFrontmatter(text)
    if (isEvidenceFm(fm)) {
      // 证据层不参与检索/计数
      if (stamp) nextCache.set(p, { stamp, entry: null })
      continue
    }

    const claimSec = section(body, '记忆')
    const legacy = String(fm['格式'] || '') !== '2' && !claimSec
    const ts = titleAndSummary(body)
    const claim = oneLine(claimSec || ts.title || ts.summary)
    const evidence = lastSection(body, '证据') || (legacy ? body.trim() : '')
    const type = String(fm['类型'] || '')
    const importance = fm['重要度'] !== undefined ? importanceOf(fm['重要度']) : inferImportance(fm['影响'])
    const format = numOr(fm['格式'], legacy ? 1 : 2)
    const hit = {
      ...blankEntry(path.relative(dataRoot, p).replace(/\\/g, '/'), claim || ts.title),
      id: String(fm['id'] || path.basename(p, '.md')),
      type,
      claim: claim || path.basename(p, '.md'),
      title: claim || ts.title,
      summary: claim || ts.summary,
      scope: String(fm['适用范围'] || ''),
      project: String(fm['项目'] || ''),
      time: String(fm['时间'] || ''),
      status: String(fm['状态'] || '有效'),
      // 2026-12-05：`过期: true`（或日期）—— 旧版本结论，默认不进开工注入
      expired: boolOf(fm['过期'], false) || String(fm['过期'] || '').trim().toLowerCase() === 'true',
      impact: String(fm['影响'] || importanceLabel(importance)),
      source: String(fm['来源'] || ''),
      evidence,
      evidencePath: String(fm['证据'] || ''),
      evidenceAnchor: String(fm['证据锚点'] || ''),
      review: String(fm['复核'] || ''),
      confidence: confidenceOf(fm['可信度']),
      importance,
      halfLife: fm['半衰期'] !== undefined ? numOr(fm['半衰期'], defaultHalfLife(type)) : defaultHalfLife(type),
      pinned: boolOf(fm['钉住'], false),
      weight: weightOf(fm['召回权重']),
      supersedes: String(fm['取代'] || ''),
      supersededBy: String(fm['被取代'] || ''),
      code: String(fm['编号'] || ''),
      // 2026-11-29：检索行必须能带出「为什么被驳回」。否则 agent 按需查已撤销时，
      // 只看到一句 claim，会把它当成现行规矩 —— 这正是用户担心的。
      approvalNote: String(fm['审批备注'] || ''),
      // 2026-11-29 事故：0.8.16 及以前审批不写「审批时间」，只看空值会把“已审批”误判成“没批过”。
      // 读口对「有效 / 已撤销但没有时间」的旧条目给一句明确的话，而不是空串；
      // 新审批由 setMemoryStatus 写真实 ISO，不会落到这个分支。
      approvalTime: String(fm['审批时间'] || (
        (String(fm['状态'] || '') === '有效' || String(fm['状态'] || '') === '已撤销')
          ? '历史版本未记录' : ''
      )),
      why: String(fm['为什么值得记'] || fm['不记会怎样'] || '').trim(),
      rejectReason: String(fm['状态'] || '') === '已撤销'
        ? (normalizeRejectReason(fm['驳回原因']) || inferRejectReason(fm['审批备注'] || '', claim))
        : '',
      tags: Array.isArray(fm['tags']) ? fm['tags'].map((x: any) => String(x)) : [],
      format,
      scopeV3: formatScope(scopeOfEntry(fm)),
      legacy,
    }
    if (stamp) nextCache.set(p, { stamp, entry: hit })
    rows.push(hit)
  }
  _scanFileCache = nextCache
  // 时间倒序；认不出的排后面（**不当 0** —— 当 0 会显示成 1970）
  rows.sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
  return rows
}

function blankEntry(file: string, claim: string): MemoryEntry {
  return {
    id: '', type: '', claim, title: claim, summary: claim, scope: '', project: '',
    time: '', status: '', impact: '', file, source: '', evidence: '',
    expired: false,
    evidencePath: '', evidenceAnchor: '', review: '', confidence: 0.7, importance: 3,
    halfLife: 365, pinned: false, weight: 1, supersedes: '', supersededBy: '',
    code: '', tags: [], format: 1, scopeV3: 'world', legacy: true,
    why: '', rejectReason: '', approvalNote: '', approvalTime: '',
  }
}

/** 证据篇数（`格式: 证据` 的 md） */
function countEvidence(): number {
  const files: string[] = []
  // ⚠ skipV1Raw=false：证据文件可能住在 `2026-11/` 里（v1 素材恰好吃 `格式: 证据` 格式）。
  // 跳掉它会让证据数凭空少几条 —— 见 walkMd 的注释。
  walkMd(memoryDir(), files, false)
  let n = 0
  const nextCache = new Map<string, { stamp: MemoryScanStamp; isEvidence: boolean }>()
  for (const p of files) {
    const stamp = fileStamp(p)
    const cached = stamp ? _evidenceFileCache.get(p) : undefined
    if (stamp && cached && sameStamp(cached.stamp, stamp)) {
      nextCache.set(p, cached)
      if (cached.isEvidence) n++
      continue
    }
    try {
      const { fm } = parseFrontmatter(fs.readFileSync(p, 'utf-8'))
      const isEvidence = isEvidenceFm(fm)
      if (stamp) nextCache.set(p, { stamp, isEvidence })
      if (isEvidence) n++
    } catch { /* 读不到的不算，不假装 */ }
  }
  _evidenceFileCache = nextCache
  return n
}

/** 重建索引：jsonl，一行一条，**只存指针与摘要，不存原文**（防两份真相） */
export function rebuildIndex(rowsIn?: MemoryEntry[]): { count: number; path: string; core: { ok: boolean; chars: number; dropped: number } } {
  const rows = rowsIn || scanEntries()
  const lines = rows.map((r) => JSON.stringify({
    id: r.id,
    类型: r.type,
    记忆: r.claim,
    可信度: r.confidence,
    重要度: r.importance,
    项目: r.project,
    适用范围: r.scope,
    时间: r.time,
    状态: r.status,
    影响: r.impact,
    来源: r.source,
    为什么值得记: r.why,
    证据: r.evidencePath,
    证据锚点: r.evidenceAnchor,
    半衰期: r.halfLife,
    钉住: r.pinned,
    召回权重: r.weight,
    标题: r.title,
    摘要: r.claim,
    源文件: r.file,
    tags: r.tags,
    格式: r.format,
    legacy: r.legacy,
    驳回原因: r.rejectReason,
  }))
  fs.mkdirSync(memoryDir(), { recursive: true })
  atomicWrite(indexPath(), lines.join('\n') + (lines.length ? '\n' : ''))
  const core = generateCore(rows)
  return { count: rows.length, path: indexPath(), core: { ok: core.ok, chars: core.chars, dropped: core.dropped } }
}

export interface MemoryQuery {
  type?: string
  scope?: string
  project?: string
  /** 选了具体项目时，是否同时带上「跨项目」条目（开工简报默认就带） */
  includeCrossProject?: boolean
  q?: string
  /** v3 活跃作用域（world / topic:x / file:y / session:z）；空 = 不过滤 */
  scopes?: string[]
  /** 直接按状态筛（优先于下面两个 include 开关）：有效 / 待审批 / 已撤销 */
  status?: string
  /** true = 只要没有项目归属的（通用 / 全局） */
  global?: boolean
  /** 含已撤销；默认只看有效 */
  includeRevoked?: boolean
  /** 含「过期」的旧版本结论；默认不返回（搜索仍可按需看） */
  includeExpired?: boolean
  /** 含待审批（agent 提案）；默认不返回 */
  includePending?: boolean
  /** 排序：`recent` = 按记忆时间倒序（浏览用）；缺省按相关度/重要度/新鲜度加权 */
  sort?: 'recent' | 'relevance'
  limit?: number
  /** false = 这次检索不留 usage 痕迹（全局搜索等“只读扫描”用；默认 true） */
  record?: boolean
}

/**
 * 检索：过滤 → 打分 → 排序 → 预算裁剪。
 *
 * ⚠ 与 v1 的差别：v1 是"过滤后按时间切片"，v2 是"按相关度 × 可信度 × 重要度 ×
 * 新鲜度 × 使用强度 × 权重排序"。搜 `kill` 第一条必须是 D5，而不是 D1。
 */
/**
 * 使用强度 + 上次召回（R2=A：新鲜度锚=上次被召回）。
 * 只算 recall（search/read/briefing），core 注入留在 usage.jsonl 但不进这里（D3=B）。
 */
function withUsage<T extends { id: string }>(rows: T[], days = 30): Array<T & { hits30d?: number; lastAccessed?: string }> {
  let counts: Map<string, number> = new Map()
  let lastAt: Map<string, string> = new Map()
  try {
    const u = readMemoryUsage(days, Date.now(), { recallOnly: true })
    counts = u.counts
    lastAt = u.lastAt
  } catch { /* 没有计量就当没有 */ }
  return rows.map((r) => ({ ...r, hits30d: counts.get(r.id), lastAccessed: lastAt.get(r.id) }))
}

/** 待审批条目的“安全通过”判定：无重复且证据/来源/why 齐，且不命中驳回原因规则。 */
function pendingSafetyOf(row: MemoryEntry, all: MemoryEntry[]): { safe: boolean; unsafeReasons: string[] } {
  const reasons: string[] = []
  if (!String(row.why || '').trim()) reasons.push('缺“为什么值得记”')
  if (!String(row.evidence || '').trim()) reasons.push('缺证据')
  if (!String(row.source || '').trim()) reasons.push('缺来源')
  const ruleHit = matchRejectRule(row.claim)
  if (ruleHit) reasons.push(`命中驳回规则：${ruleHit.reason}`)
  const others = all.filter((r) => r.id !== row.id && r.id !== row.supersedes)
  const activeDup = findDuplicate(row.claim, others.filter((r) => r.status !== '已撤销'), MEMORY_BUDGETS.dedupe)
  if (activeDup) reasons.push(`与 ${activeDup.item.id} 相似 ${Math.round(activeDup.similarity * 100)}%`)
  const revokedDup = others
    .filter((r) => r.status === '已撤销')
    .map((r) => ({ r, s: similarity(row.claim, r.claim) }))
    .filter((x) => x.s >= 0.65)
    .sort((a, b) => b.s - a.s)[0]
  if (revokedDup) reasons.push(`与已驳回 ${revokedDup.r.id} 相似 ${Math.round(revokedDup.s * 100)}%`)
  return { safe: reasons.length === 0, unsafeReasons: reasons }
}

function attachPendingSafety(rows: MemoryEntry[], all: MemoryEntry[]): MemoryEntry[] {
  return rows.map((r) => {
    if (r.status !== '待审批') return r
    return { ...r, ...pendingSafetyOf(r, all) }
  })
}

export function searchMemory(q: MemoryQuery = {}): {
  rows: MemoryEntry[]
  total: number
  truncated: boolean
  dropped: number
  /** 被剪尾巴（最多 20 条）：id + 一句话 + 原因；浏览模式同样列 id */
  droppedRows: Array<{ id: string; claim: string; score: number; reason: 'limit' | 'budget' }>
  droppedMore: number
  chars: number
  legacy: number
} {
  const all = scanEntries()
  // 2026-11-29：项目参数先归一 —— 传显示名「方寸」与传 id「fangcun-base」必须命中同一批。
  const projectWanted = q.project ? canonicalMemoryProject(String(q.project)).value : ''
  let hit = all.filter((r) => {
    // 2026-11-20：显式 status 优先 —— 否则「看已撤销」会被 includeRevoked=false 先筛掉
    if (q.status) {
      if (r.status !== q.status) return false
    } else {
      if (!q.includeRevoked && r.status === '已撤销') return false
      // 2026-12-05：过期 = 旧版本结论；默认不返回，除非显式要
      if (!q.includeExpired && r.expired) return false
      if (!q.includePending && r.status === '待审批') return false
    }
    if (q.type && !String(r.type).includes(q.type)) return false
    if (q.scope && !String(r.scope).includes(q.scope) && q.scope !== r.project) return false
    if (projectWanted) {
      const cross = r.project === MEMORY_PROJECT_CROSS
      if (r.project !== projectWanted && !(q.includeCrossProject === true && cross)) return false
    }
    if (q.global === true && String(r.project || '').trim()) return false
    return true
  })
  // v3 作用域过滤（2026-11-25）：给了活跃作用域才过滤；world 恒中，其余精确。
  // 空数组 = 不过滤（不是"只留 world"）—— 没有上下文时退化为全库检索。
  const active = activeScopes(q.scopes || [])
  if (active.length) hit = filterByScopes(hit, active)
  // 2026-11-27（暮雨：找记忆不方便）：浏览时按**记忆时间倒序**，不跟重要度加权混排。
  // 只影响界面的「不搜索」浏览；MCP/agent 检索不传 sort，排序口径不变。
  if (q.sort === 'recent') {
    const at = (r: MemoryEntry) => {
      const t = Date.parse(String(r.time || ''))
      return Number.isFinite(t) ? t : 0
    }
    const sorted = hit.slice().sort((a, b) => at(b) - at(a))
    const limit = Math.max(1, Math.min(50, Number(q.limit) || 10))
    const rows = attachPendingSafety(sorted.slice(0, limit).map((r) => ({ ...r, score: 0, relevance: 0 })), all)
    const droppedCount = Math.max(0, sorted.length - rows.length)
    return {
      rows,
      total: sorted.length,
      truncated: droppedCount > 0,
      dropped: droppedCount,
      // 浏览模式的截断也列 id（最多 20 条）：页面要能说清"还有哪些没列出来"
      droppedRows: sorted.slice(rows.length, rows.length + 20).map((r) => ({
        id: r.id, claim: String(r.claim || '').slice(0, 80), score: 0, reason: 'limit' as const,
      })),
      droppedMore: Math.max(0, droppedCount - 20),
      chars: rows.reduce((n, r) => n + String(r.claim || '').length, 0),
      legacy: sorted.filter((r) => r.legacy).length,
    }
  }
  // 使用强度 + 上次召回（R2=A：新鲜度锚=上次被召回，不是发生时间）。
  // 只算 recall（search/read/briefing）；core 注入留在 usage.jsonl 但不进这里（D3=B）。
  const withHits = withUsage(hit)
  const ranked = rankMemories(withHits, {
    q: q.q,
    project: projectWanted || q.project,
    // 2026-12-02（卡 89ff0e4e）：条数与字数走用户预算，不再写死 10 条 / 3000 字
    limit: q.limit || searchLimit(),
    maxChars: searchBudget(),
    minScore: q.q ? MEMORY_BUDGETS.minScore : 0,
  })
  const rows = attachPendingSafety(
    ranked.rows.map((x) => ({ ...x.item, score: x.score, relevance: x.relevance })),
    all,
  )
  // 2026-12-26：宽泛搜索 / 按需检索不算真使用，不再写 usage.jsonl；
  // 真使用只认 memory_read、简报带入和明确引用。
  return {
    rows,
    total: ranked.total,
    truncated: ranked.truncated,
    dropped: ranked.dropped,
    /** 被剪尾巴（最多 20 条）：**列 id，不只报数** */
    droppedRows: droppedForOutput(ranked.droppedRows),
    droppedMore: ranked.droppedMore,
    chars: ranked.chars,
    legacy: hit.filter((r) => r.legacy).length,
  }
}

/** 固定核心块的**默认**上限（不是硬上限 —— 见 coreBudget() 的说明） */
export const MEMORY_CORE_BUDGET = MEMORY_BUDGETS.core
/** 核心只留用户钉住的这一档，最多 8 条（2026-12-26 筹划） */
export const MEMORY_CORE_LIMIT = 8

/**
 * 核心预算的**上下限**（用户可调，但别调成 0 或 100000）。
 *
 * ⚠ 2026-11-24 改（暮雨原话：「预算应该用户可调，不要写死代码」）：
 * 原来 `MEMORY_CORE_BUDGET = 800` 是个**硬上限**，generateCore() 超了就丢钉住条目。
 * 实测后果很难看：钉住 11 条时，**I5（沙盒只读）与 I10（「规矩写在报告里 ≠ 写在闸门里」）被挤出去**
 * —— I10 被挤掉，等于重演它自己描述的那个病。而系统给出的话术是「请减少钉住条目」，
 * 把设计的约束说成了用户的规定。那是错的：预算是**用户的旋钮**，不是系统的判决。
 */
export const CORE_BUDGET_MIN = 200
export const CORE_BUDGET_MAX = 4000

/**
 * 读当前 core 预算：prefs 的 `memoryCoreBudget`；键不存在用 3000。
 * 认不出 / 越界一律**钳到区间**，不抛错（预算是锦上添花，不能因为它让记忆读不出来）。
 */
export function coreBudget(): number {
  const r = coreBudgetSource()
  return r.value
}

/**
 * 预算 + **它可不可信**。
 *
 * ⚠ 2026-11-24 当场抓到的抖动手故：纯 Node / CLI 下 `getPref` 抛错（没有 electron），
 * 于是 `coreBudget()` 回落到 800 —— 而 `generateCore()` 会把这个 800 **写进 core.md**，
 * 把用户在设置页设的 4000 覆盖掉；下次真机读到 4000 又重排回来……
 * **来回抖**。所以"读不到偏好"与"用户真的设了 800"必须分开：
 * `trusted=false` 时**不许写盘**，只按默认算显示值。
 */
export function coreBudgetSource(): { value: number; trusted: boolean } {
  // ⚠ 判据不能是"getPref 抛没抛错" —— 2026-11-24 当场验过：纯 Node 下 getPrefs()
  //   **不抛**，它 catch 住读文件失败并静默返回 {}，于是 getPref 给 undefined，
  //   看起来跟"用户没设过这个键"一模一样。两者混在一起就会把用户设的 4000 写成 800。
  //   所以真正要问的是：**prefs 文件读到没有**。
  let trusted = true
  try {
    const all = getPrefs()
    // 读不到文件 → getPrefs 返回 {}；此时无法区分"没设过"与"读不到"，一律不信
    trusted = Object.keys(all).length > 0
  } catch {
    trusted = false
  }
  let v: any
  try {
    v = getPref('memoryCoreBudget')
  } catch {
    return { value: MEMORY_CORE_BUDGET, trusted: false }
  }
  if (v === undefined || v === null || v === '') {
    return { value: MEMORY_CORE_BUDGET, trusted }
  }
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return { value: MEMORY_CORE_BUDGET, trusted: false }
  return { value: Math.round(Math.min(CORE_BUDGET_MAX, Math.max(CORE_BUDGET_MIN, n))), trusted }
}

/**
 * 检索 / 开工简报的**条数与字数**预算（2026-12-02 · 卡 89ff0e4e）。
 *
 * 由来（暮雨 2026-11-21）：「记忆预算是否根本没留设置余地？这玩意业界通用做法是玩家自己调」；
 * 2026-11-25 决策 R4：「core 3000 / 简报 6000 / 检索 3000 字。**用户可调**」。
 * 此前这几个值全是 `MEMORY_BUDGETS` 里的常量 —— 用户把预算调大，检索照样被常量剪。
 *
 * 约定：
 *  · 每次调用**现读** prefs，保存后下一次调用生效（不用重启）；
 *  · 认不出 / 越界一律钳到区间，不抛错（预算是旋钮，不能因为它让记忆读不出来）；
 *  · 读不到 prefs 时退回**默认值**，且不写盘（这里没有写盘动作，所以不像 core 那样会抖）。
 */
export const SEARCH_LIMIT_MIN = 1
export const SEARCH_LIMIT_MAX = 50
export const SEARCH_BUDGET_MIN = 200
export const SEARCH_BUDGET_MAX = 20000
export const BRIEFING_LIMIT_MIN = 1
export const BRIEFING_LIMIT_MAX = 20
export const BRIEFING_BUDGET_MIN = 500
export const BRIEFING_BUDGET_MAX = 20000

/** 读一个整数偏好并钳区间；没设过 / 认不出 → 默认值（不是 0） */
function prefInt(key: string, def: number, lo: number, hi: number): number {
  try {
    const v = getPref(key)
    if (v === undefined || v === null || v === '') return def
    const n = Number(v)
    if (!Number.isFinite(n)) return def
    return Math.round(Math.min(hi, Math.max(lo, n)))
  } catch {
    return def
  }
}

/** `memory_search` 默认返回条数（prefs `memorySearchLimit`，默认 10，1–50） */
export function searchLimit(): number {
  return prefInt('memorySearchLimit', 10, SEARCH_LIMIT_MIN, SEARCH_LIMIT_MAX)
}

/** `memory_search` 字数上限（prefs `memorySearchBudget`，默认 3000，200–20000） */
export function searchBudget(): number {
  return prefInt('memorySearchBudget', MEMORY_BUDGETS.search, SEARCH_BUDGET_MIN, SEARCH_BUDGET_MAX)
}

/** `memory_briefing` 默认条数（prefs `memoryBriefingLimit`，默认 5，1–20） */
export function briefingLimit(): number {
  return prefInt('memoryBriefingLimit', 5, BRIEFING_LIMIT_MIN, BRIEFING_LIMIT_MAX)
}

/** `memory_briefing` 字数上限（prefs `memoryBriefingBudget`，默认 6000，500–20000） */
export function briefingBudget(): number {
  return prefInt('memoryBriefingBudget', MEMORY_BUDGETS.briefing, BRIEFING_BUDGET_MIN, BRIEFING_BUDGET_MAX)
}

/** 被剪尾巴 → 给 MCP / 界面看的扁平结构（claim 截到 80 字，只用来认领是哪条） */
function droppedForOutput<T extends { id: string; claim: string }>(
  rows: Array<{ item: T; score: number; reason: 'limit' | 'budget' }>,
): Array<{ id: string; claim: string; score: number; reason: 'limit' | 'budget' }> {
  return rows.map((x) => ({
    id: x.item.id,
    claim: String(x.item.claim || '').slice(0, 80),
    score: x.score,
    reason: x.reason,
  }))
}

/** 读台账索引（2026-11-23）。
 *
 * 只读一个派生文件，不扫四份台账 —— 否则每次 memory_search 都要读 900+ 个 md，
 * 那是秒级延迟，agent 会以为记忆坏了。
 *
 * ⚠ 文件不存在时返回 `{ ok: false, reason }` 而不是空数组：
 *   空数组会让调用方说"台账里没有这条"，而真相是"还没抽过"。
 *   本仓的老病之一就是这两种情况混着说。
 */
export function loadLedgerIndex(): { ok: boolean; rows: LedgerRow[]; reason?: string } {
  const p = ledgersIndexPath()
  if (!fs.existsSync(p)) {
    return { ok: false, rows: [], reason: '台账索引还没生成：跑 `python scripts/memory_ledgers.py --rebuild`' }
  }
  let text = ''
  try {
    text = fs.readFileSync(p, 'utf-8')
  } catch (e: any) {
    return { ok: false, rows: [], reason: '台账索引读不出来：' + String(e?.message || e) }
  }
  const rows: LedgerRow[] = []
  for (const line of text.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const r = JSON.parse(t)
      rows.push({
        src_kind: r['src_kind'],
        id: String(r['id'] || ''),
        title: String(r['标题'] || ''),
        summary: String(r['摘要'] || ''),
        project: String(r['项目'] || ''),
        status: String(r['状态'] || ''),
        time: String(r['时间'] || ''),
        srcPath: String(r['src_path'] || ''),
        anchor: String(r['src_anchor'] || ''),
      })
    } catch { /* 坏行跳过：一行坏了不该让整次检索失败 */ }
  }
  return { ok: true, rows }
}

/**
 * 在台账索引里搜（关键词 / 类型 / 项目），返回**指针**。
 *
 * 为什么单独一个函数、不并进 searchMemory：
 *   两者排序规则不同 —— claim 按"相关度×可信度×重要度×新鲜度"，台账只有"命不命中"。
 *   硬塞进同一套评分会让台账条目凭"可信度 1.0"把真 claim 挤下去。
 */
export function searchLedgers(q: {
  q?: string
  kind?: string
  project?: string
  limit?: number
} = {}): { ok: boolean; rows: LedgerRow[]; total: number; reason?: string } {
  const idx = loadLedgerIndex()
  if (!idx.ok) return { ok: false, rows: [], total: 0, reason: idx.reason }
  const kw = String(q.q || '').trim().toLowerCase()
  const kind = String(q.kind || '').trim()
  const proj = String(q.project || '').trim()
  let hit = idx.rows
  if (kind) hit = hit.filter((r) => r.src_kind === kind)
  if (proj) hit = hit.filter((r) => r.project === proj)
  if (kw) {
    hit = hit.filter((r) =>
      `${r.title} ${r.summary} ${r.id} ${r.project}`.toLowerCase().includes(kw))
    // 把命中的片段标出来，调用方才知道"为什么这条被搜到"
    hit = hit.map((r) => {
      const hay = `${r.title} ${r.summary}`.toLowerCase()
      const at = hay.indexOf(kw)
      return { ...r, matched: at >= 0 ? hay.slice(Math.max(0, at - 10), at + kw.length + 20).trim() : '' }
    })
  }
  const total = hit.length
  const limit = Math.max(1, Math.min(50, Number(q.limit) || 10))
  return { ok: true, rows: hit.slice(0, limit), total }
}

/**
 * 固定核心块 `memory/core.md`：**每个会话只注入这一小块**，不是动态 top-5。
 *
 * v2 起 core.md 由 `generateCore()` 从 `钉住: true` 的 claim 生成，不再手抄 ——
 * 手抄的那份（v1）会成为第二份真相，改一处另一处不会变。
 *
 * 返回的 `text` 是 body（不含 frontmatter）；`chars` 是 body 字符数。
 */
export function memoryCore(opts: { record?: boolean; rows?: MemoryEntry[] } = {}): {
  ok: boolean
  text: string
  chars: number
  budget: number
  truncated: boolean
  missing: boolean
  updatedAt: string
  pinnedCount: number
  coreLimit: number
  coreIds: string[]
  generated: boolean
  /** 钉住但**没装进注入块**的 id（预算不够 / 被截断）：不静默丢，要能看见剪了谁 */
  droppedIds: string[]
  droppedMore: number
} {
  const full = path.join(memoryDir(), 'core.md')
  const manual = path.join(memoryDir(), 'core.manual.md')
  // 预算被用户调过时**按新预算重新生成**（2026-11-24）。
  // 不这样做的话：调大预算 → core.md 还是旧的少几条，用户以为调了生效了，
  // 实际条数没变（守卫当场抓到：预算 4000 时仍只有 9 条）。预算不只管"截不截"，
  // 更管"装得下几条"，所以它变了就必须重排。
  if (fs.existsSync(full)) {
    try {
      const cur = parseFrontmatter(fs.readFileSync(full, 'utf-8'))
      const src = coreBudgetSource()
      const got = Number(cur.fm['预算'])
      // 只在**预算可信**时才重排：读不到偏好（CLI）时不动文件，否则会把用户设的值写回默认
      if (src.trusted && Number.isFinite(got) && got !== src.value) generateCore()
    } catch { /* core.md 坏了就按原样读，别在这里抛 */ }
  }
  const target = fs.existsSync(full) ? full : (fs.existsSync(manual) ? manual : full)
  if (!fs.existsSync(target)) {
    return {
      ok: true, text: '', chars: 0, budget: MEMORY_CORE_BUDGET, truncated: false,
      missing: true, updatedAt: '', pinnedCount: 0, coreLimit: MEMORY_CORE_LIMIT, coreIds: [], generated: false,
      droppedIds: [], droppedMore: 0,
    }
  }
  try {
    const raw = fs.readFileSync(target, 'utf-8')
    const { fm, body } = parseFrontmatter(raw)
    const text = String(body || '').trim()
    const budget = coreBudget()
    const truncated = text.length > budget
    // 记一次 core 注入（2026-11-24）：core 是**每轮都带**的，所以它覆盖到的条目
    // 使用强度天然最高 —— 这个信号对"哪条该留"很关键。
    // 2026-11-27（用户拍板 A）：只有**真注入**才记。概览/体检只是读一眼 core 多长，
    // 以前它们也走这里 → 5 秒/10 秒轮询把 core 刷成 95.5% 的"使用"，必须分开。
    // 2026-12-02：**默认改成不记** —— 插件每 60 秒刷新状态行时也会调 memory_core，
    // 那不是注入，却把 usage.jsonl 刷到 1.36 万行（core 占 95%），每次排名都要解析它。
    // 只有调用方**明确知道自己在注入**（args.record === true）才留痕。
    if (opts.record === true) {
      try {
        const ids = (String(text).match(/→\s*(mem-[\w-]+)/g) || [])
          .map((x) => x.replace(/^→\s*/, '').trim())
        recordMemoryUsage('core', ids, '')
      } catch { /* 静默 */ }
    }
    const allRows = opts.rows || scanEntries()
    const pinnedRows = allRows.filter((r) => r.status === '有效' && !r.expired && r.pinned)
    const pinnedCount = pinnedRows.length
    const injected = truncated ? text.slice(0, budget) : text
    // 钉住但正文里没有 → 被生成预算或读取预算剪掉。列 id（最多 20 条），不静默。
    const present = new Set(
      (String(injected).match(/→\s*(mem-[\w-]+)/g) || [])
        .map((x) => x.replace(/^→\s*/, '').trim()),
    )
    const missingIds = pinnedRows.filter((r) => r.id && !present.has(r.id)).map((r) => String(r.id))
    const coreIds = (String(injected).match(/→\s*(mem-[\w-]+)/g) || [])
      .map((x) => x.replace(/^→\s*/, '').trim())
    return {
      ok: true,
      text: injected,
      chars: text.length,
      budget,
      truncated,
      missing: false,
      updatedAt: String(fm['生成'] || fm['更新'] || ''),
      pinnedCount,
      coreLimit: MEMORY_CORE_LIMIT,
      coreIds,
      generated: target === full,
      droppedIds: missingIds.slice(0, 20),
      droppedMore: Math.max(0, missingIds.length - 20),
    }
  } catch {
    return {
      ok: false, text: '', chars: 0, budget: MEMORY_CORE_BUDGET, truncated: false,
      missing: true, updatedAt: '', pinnedCount: 0, coreLimit: MEMORY_CORE_LIMIT, coreIds: [], generated: false,
      droppedIds: [], droppedMore: 0,
    }
  }
}

/**
 * 生成 `core.md`：钉住的 claim 按重要度排序，≤ 用户预算（默认 3000）；`core.manual.md` 可选（算进预算）。
 *
 * 没有钉住条目、也没有人工补充块时**不写** —— 避免把用户手写的旧 core 覆盖成空。
 * 返回 `ok:false, missing:true` 让调用方知道"这次没生成"，不是"生成失败"。
 */
export function generateCore(rowsIn?: MemoryEntry[]): {
  ok: boolean
  missing: boolean
  chars: number
  dropped: number
  droppedIds: string[]
  droppedMore: number
} {
  const allRows = rowsIn || scanEntries()
  const pinnedAll = allRows.filter((r) => r.status === '有效' && !r.expired && r.pinned)
  const typeRank = (t: string) => ({ 事实: 0, 纪律: 1, 事故: 2, 决定: 3, 教训: 4, 偏好: 5 } as Record<string, number>)[t] ?? 9
  const rows = pinnedAll
    .filter((r) => !String(r.project || '').trim() || r.project === MEMORY_PROJECT_CROSS)
    .slice()
    .sort((a, b) => typeRank(a.type) - typeRank(b.type)
      || importanceOf(b.importance) - importanceOf(a.importance)
      || String(a.id || '').localeCompare(String(b.id || '')))
    .slice(0, MEMORY_CORE_LIMIT)
  const extraIds = pinnedAll
    .filter((r) => !rows.some((x) => x.id === r.id))
    .map((r) => String(r.id || ''))
    .filter(Boolean)
  const manualPath = path.join(memoryDir(), 'core.manual.md')
  let manual = ''
  try {
    if (fs.existsSync(manualPath)) {
      const { body } = parseFrontmatter(fs.readFileSync(manualPath, 'utf-8'))
      manual = String(body || '').trim().slice(0, 300)
    }
  } catch { /* 人工块读不到就不带，不影响生成 */ }
  if (!rows.length && !manual) {
    return { ok: false, missing: true, chars: 0, dropped: 0, droppedIds: [], droppedMore: 0 }
  }
  // 预留标题/说明约 80 字，正文按 720 排
  const src = coreBudgetSource()
  const budget = src.value
  const rendered = renderCore(rows, { budget: budget - 80, prefix: manual })
  const droppedIds = [...rendered.droppedIds, ...extraIds].filter(Boolean)
  const header = [
    '---',
    'id: core',
    '类型: 核心',
    `预算: ${budget}`,
    `生成: '${localIso(new Date())}'`,
    '---',
    `# 方寸记忆核心（固定注入，≤${MEMORY_CORE_LIMIT} 条 / ≤${budget} 字）`,
    '',
    '> 自动生成，勿手改。只收跨项目且钉住的 ≤8 条；改 `memory/claims/` 里的 `钉住` / `重要度` 或去记忆页取消钉住。完整原文用 memory_read。',
    '',
  ].join('\n')
  const text = header + rendered.text + '\n'
  // ⚠ 预算不可信（纯 Node / 无 electron 读不到 prefs）时**不写盘**：
  //   否则会把用户在设置页设的 4000 覆盖成默认 3000，下次真机又改回来 —— 来回抖。
  //   这时返回 ok:true 但不动文件，调用方读到的还是原来那份（它按原预算排的）。
  if (src.trusted) atomicWrite(path.join(memoryDir(), 'core.md'), text)
  return {
    ok: true, missing: false, chars: rendered.chars + 80, dropped: rendered.dropped + extraIds.length,
    droppedIds: droppedIds.slice(0, 20), droppedMore: Math.max(0, droppedIds.length - 20),
  }
}

export interface MemoryBriefingItem {
  id: string
  type: string
  impact: string
  project: string
  time: string
  title: string
  summary: string
  claim: string
  confidence: number
  importance: number
  score: number
  file: string
  legacy: boolean
  /** 复核日期（frontmatter `复核`）；未填 = 空串 */
  review: string
  /** 距复核日已过多少天（未填 / 认不出 = null，绝不当 0） */
  reviewAgeDays: number | null
  /** 是否已超过复核周期（默认 180 天）—— 见 REVIEW_DAYS */
  reviewOverdue: boolean
}

/** 复核周期（天）。规划 §3.3 写的是「>180 天在简报里标待复核」。 */
export const REVIEW_DAYS = 180

/**
 * 复核日期距今多少天；**认不出就返回 null，绝不当 0**。
 *
 * 为什么单独一个函数：本仓栽过「认不出的时间被当成 0 → 1970 年 → 晾了 20000 天」，
 * 那会让每一条老记忆都被标成"待复核"，提示等于噪音，人会顺手忽略它。
 * null 的语义是"不知道"，界面上要说"没有复核日期"，不是"刚刚复核过"。
 */
export function reviewAgeDays(review: string, now: number): number | null {
  const s = String(review || '').trim()
  if (!s) return null
  // 只认 YYYY-MM-DD / ISO8601；`2026-11-20` 当本地日 00:00
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (!m) return null
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  if (!Number.isFinite(t)) return null
  return Math.max(0, Math.floor((now - t) / 86400000))
}

/**
 * 开工简报：**这个项目**有效记忆里最该先看的几条（项目专属 + 跨项目）。
 *
 * 默认 5 条、上限 20；只给 claim/指针，正文用 memory_read 取。
 * 排序：本项目优先 → 重要度 → 新鲜度 → 时间（由 rankMemories 统一算）。
 */
export function memoryBriefing(project: string, limit?: number, opts: { record?: boolean } = {}): {
  project: string
  total: number
  returned: number
  truncated: boolean
  dropped: number
  /** 被剪尾巴（最多 20 条）：条数上限与字数预算分开标 */
  droppedRows: Array<{ id: string; claim: string; score: number; reason: 'limit' | 'budget' }>
  droppedMore: number
  /** 本次实际用的条数 / 字数预算（用户可调，界面上要对得上） */
  limit: number
  budget: number
  chars: number
  items: MemoryBriefingItem[]
} {
  // 2026-11-29：项目参数归一（传显示名「方寸」也能拿到 fangcun-base 的条目）
  const p = canonicalMemoryProject(String(project || '')).value
  const lim = clamp(Math.round(numOr(limit, briefingLimit())), 1, 20)
  const budget = briefingBudget()
  const all = withUsage(scanEntries().filter((r) => {
    if (r.status !== '有效') return false
    if (r.expired) return false
    const cross = r.project === MEMORY_PROJECT_CROSS || String(r.scope || '').includes(MEMORY_PROJECT_CROSS)
    return cross || (!!p && r.project === p)
  }))
  const ranked = rankMemories(all, {
    project: p,
    projectFirst: true,
    limit: lim,
    maxChars: budget,
    minScore: 0,
  })
  const briefingItems = ranked.rows
  // 界面上的「预览」不许把使用强度刷上去（record:false）：那会让 top-N 自我固化。
  if (opts.record !== false) {
    try { recordMemoryUsage('briefing', briefingItems.map((x) => x.item.id), '') } catch { /* 静默 */ }
  }
  const items = ranked.rows.map((x) => {
    const age = reviewAgeDays(x.item.review, Date.now())
    return {
      id: x.item.id,
      type: x.item.type,
      impact: x.item.impact,
      project: x.item.project,
      time: x.item.time,
      title: x.item.claim,
      summary: x.item.claim,
      claim: x.item.claim,
      confidence: x.item.confidence,
      importance: x.item.importance,
      score: x.score,
      file: x.item.file,
      legacy: x.item.legacy,
      review: String(x.item.review || ''),
      reviewAgeDays: age,
      reviewOverdue: age !== null && age > REVIEW_DAYS,
    }
  })
  return {
    project: p,
    total: ranked.total,
    returned: items.length,
    truncated: ranked.truncated,
    dropped: ranked.dropped,
    droppedRows: droppedForOutput(ranked.droppedRows),
    droppedMore: ranked.droppedMore,
    limit: lim,
    budget,
    chars: ranked.chars,
    items,
  }
}

/**
 * 每项目一页“项目记忆”（2026-12-11）。
 *
 * 与 `claims/` 的区别：
 * - claim 是**原子**的一条事实/教训/纪律，一条一个文件，靠检索召回；
 * - 项目记忆是**一页**项目级状态：是什么 / 现在到哪 / 已验证产物 / 不能碰 / 关键决定 /
 *   试过但失败 / 下一步 / 未收口风险。它回答“这个项目整体到哪了”，不是“这一轮该干什么”。
 *
 * 为什么不能只靠实时拼：实时拼只解决“这一轮”，不会积累；项目记忆是持久页，
 * 草稿由 agent 生成、用户改成“有效”后才算数。
 */
export function projectsMemoryDir(): string {
  return path.join(memoryDir(), 'projects')
}

export interface ProjectMemoryPage {
  ok: boolean
  project: string
  name: string
  status: string
  updated: string
  review: string
  reviewAgeDays: number | null
  stale: boolean
  missing: boolean
  file: string
  chars: number
  truncated: boolean
  text: string
  hint: string
  error?: string
}

/** 项目记忆超过多少天没核实就提示“可能过期”。比 claim 的 180 天短得多：
 *  项目状态比一条教训老得快；30 天前的“现在到哪”基本不能信。 */
export const PROJECT_MEMORY_STALE_DAYS = 30

/**
 * 读一个项目的项目记忆页。只读；缺页/草稿/过期三种状态分开说，不混成“没有记忆”。
 *
 * 为什么单独一个读口：`fangcun_context` 要把它放在第一屏；
 * 如果塞进 `memory_briefing`（一条条 claim）会把“一页项目记忆”拆成碎片，失去意义。
 */
export function readProjectMemory(project: string, maxChars = 6000): ProjectMemoryPage {
  const pid = String(project || '').trim()
  const base: ProjectMemoryPage = {
    ok: false, project: pid, name: '', status: '', updated: '', review: '',
    reviewAgeDays: null, stale: false, missing: false, file: '', chars: 0,
    truncated: false, text: '', hint: '',
  }
  if (!pid) return { ...base, error: '需要 project' }
  // 与 read_policy / policyPath 同一约束，防路径穿越
  if (!/^[\w-]+$/.test(pid)) {
    return { ...base, error: '项目 id 不合法（只允许字母 / 数字 / 下划线 / 连字符）' }
  }
  const rel = 'memory/projects/' + pid + '.md'
  const file = path.join(projectsMemoryDir(), pid + '.md')
  if (!fs.existsSync(file)) {
    return {
      ...base, ok: true, missing: true, file: rel,
      hint: '这个项目还没有项目记忆页。这是缺，不是“没有历史”；不要拿项目名替它编。'
        + ' 生成草稿：python scripts/gen-project-memory.py --project ' + pid,
    }
  }
  let raw = ''
  try {
    raw = fs.readFileSync(file, 'utf-8')
  } catch (e: any) {
    return { ...base, error: '读不到项目记忆：' + String((e && e.message) || e) }
  }
  const { fm, body } = parseFrontmatter(raw)
  const status = String(fm['状态'] || '未标注').trim()
  const review = String(fm['核实'] || '').trim()
  const updated = String(fm['更新'] || '').trim()
  const age = reviewAgeDays(review, Date.now())
  const stale = age !== null && age > PROJECT_MEMORY_STALE_DAYS
  const content = String(body || '').trim()
  const cap = clamp(Math.round(numOr(maxChars, 6000)), 500, 20000)
  const clipped = content.length > cap ? content.slice(0, cap).trimEnd() : content
  const hints: string[] = []
  if (status === '草稿') {
    hints.push('状态是“草稿”：agent 生成、用户还没批；可以当线索，不能当用户拍板的规矩。')
  } else if (status === '待审批') {
    hints.push('状态是“待审批”：还没有生效。')
  } else if (status === '过期') {
    hints.push('状态是“过期”：先核实现状，不要直接当现行事实。')
  } else if (status !== '有效') {
    hints.push('状态未标注：按草稿用。')
  }
  if (stale) hints.push(`最后核实 ${age} 天前（> ${PROJECT_MEMORY_STALE_DAYS} 天），可能过期。`)
  if (!review) hints.push('没有填“核实”日期：不知道多久没核对过。')
  return {
    ok: true, project: pid, name: String(fm['名称'] || ''), status, updated, review,
    reviewAgeDays: age, stale, missing: false, file: rel, chars: content.length,
    truncated: content.length > cap, text: clipped, hint: hints.join(' '),
  }
}

/** 项目记忆允许的状态（与 `readProjectMemory` 的提示口径一致） */
export const PROJECT_MEMORY_STATUSES = ['草稿', '有效', '过期'] as const

function localDate(): string {
  return new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

/** 行级改 frontmatter 一个标量；没有就在闭合 `---` 前插入（D9：不整段重写）。 */
function setFmScalar(raw: string, key: string, value: string): string {
  // ⚠ 只能用行内空格 `[ \t]*`，不能写 `\s*`：
  //   `核实:` 这种空值行后面紧跟换行 + 闭合 `---`，`\s*` 会跨行把 `---` 一起吃掉，
  //   文件就变成“没有 frontmatter 的正文”（2026-12-11 项目记忆 IPC e2e 抓到）。
  const re = new RegExp('^' + key + ':[ \\t]*.*$', 'm')
  if (re.test(raw)) return raw.replace(re, key + ': ' + value)
  return raw.replace(/^---\s*\r?\n([\s\S]*?)\r?\n---/m, (_m, fm) => '---\n' + fm + '\n' + key + ': ' + value + '\n---')
}

/** 项目记忆列表（记忆页“项目记忆”子页签用；只读）。 */
export function listProjectMemories(): {
  ok: boolean
  total: number
  missingDir: boolean
  items: Array<{
    project: string; name: string; status: string; updated: string; review: string
    reviewAgeDays: number | null; stale: boolean; chars: number; preview: string
  }>
} {
  const dir = projectsMemoryDir()
  if (!fs.existsSync(dir)) return { ok: true, total: 0, missingDir: true, items: [] }
  let files: string[] = []
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md') } catch {
    return { ok: false, total: 0, missingDir: false, items: [] }
  }
  const items = []
  for (const fn of files) {
    const id = fn.slice(0, -3)
    const p = readProjectMemory(id, 800)
    if (!p.ok || p.missing) continue
    items.push({
      project: p.project,
      name: p.name,
      status: p.status,
      updated: p.updated,
      review: p.review,
      reviewAgeDays: p.reviewAgeDays,
      stale: p.stale,
      chars: p.chars,
      preview: oneLine(p.text).replace(/#{1,6}\s*/g, '').replace(/\*\*/g, '').slice(0, 160),
    })
  }
  const rank = (s: string) => (s === '有效' ? 0 : s === '草稿' ? 1 : s === '过期' ? 2 : 3)
  items.sort((a, b) => rank(a.status) - rank(b.status) || String(a.project).localeCompare(String(b.project)))
  return { ok: true, total: items.length, missingDir: false, items }
}

/**
 * 用户在记忆页点“通过 / 标为过期”时改状态。
 *
 * ⚠ 这是**人类界面**的 IPC，不是 MCP：agent 没有这个入口，不能自批。
 * 通过时写 `核实: 今天`；标过期也写核实日（表示“这天核过，已过期”）。
 */
/**
 * 重新生成项目记忆草稿（人类界面按钮，不是 agent 写口）。
 *
 * ⚠ 只调项目自带的 `scripts/gen-project-memory.py`，默认 `--force` 只覆盖草稿；
 *   生成器永不覆盖 `状态: 有效` 的页。脚本不存在 / Python 不在 PATH 时如实报错，
 *   不假装生成成功（安装版数据根可能没有 scripts/，这时让用户去仓库跑）。
 */
/** 重新生成前把会被覆盖的项目记忆页复制到 `.backup/<时间戳>-pre-regen/`。
 *  生成器只认 `--force` / `--force-valid`，这里不判断状态：备份一份只多占几 KB，
 *  但“有效页被覆盖”是不可逆的，必须留下旧正文。 */
function backupProjectMemoryPages(root: string, project: string, all: boolean): string {
  const dir = path.join(root, 'memory', 'projects')
  if (!fs.existsSync(dir)) return ''
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
  const bak = path.join(dir, '.backup', stamp + '-pre-regen')
  const files = all
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md')
    : [project + '.md']
  let copied = 0
  try {
    for (const fn of files) {
      const src = path.join(dir, fn)
      if (!fs.existsSync(src)) continue
      fs.mkdirSync(bak, { recursive: true })
      fs.copyFileSync(src, path.join(bak, fn))
      copied++
    }
  } catch (e: any) {
    // 备份失败就不生成：宁可这次点不动，也不让用户签过的正文无备份消失。
    throw new Error('备份旧项目记忆页失败，未生成：' + String((e && e.message) || e))
  }
  return copied ? bak : ''
}

export function generateProjectMemory(project?: string, all = false, forceValid = false): Promise<{
  ok: boolean; code?: number; stdout?: string; stderr?: string; error?: string; backup?: string
}> {
  const pid = String(project || '').trim()
  if (!all && !/^[\w-]+$/.test(pid)) {
    return Promise.resolve({ ok: false, error: '项目 id 不合法' })
  }
  const root = getDataDir()
  // 源码运行：数据根里有 scripts/；安装版：生成器随 extraResources 进 resources/tools/。
  // 安装版数据根通常没有 scripts/，所以不能再只认第一种（用户点“重新生成”会永远报找不到）。
  const candidates = [path.join(root, 'scripts', 'gen-project-memory.py')]
  const resources = String((process as any).resourcesPath || '')
  if (resources) candidates.push(path.join(resources, 'tools', 'gen-project-memory.py'))
  const script = candidates.find((p) => fs.existsSync(p)) || ''
  if (!script) {
    return Promise.resolve({ ok: false, error: '找不到生成器：' + candidates.join(' / ') + '（源码版请确认 scripts/gen-project-memory.py 在；安装版请重装 0.9.23+）' })
  }
  let backup = ''
  try {
    backup = backupProjectMemoryPages(root, pid, all)
  } catch (e: any) {
    return Promise.resolve({ ok: false, error: String((e && e.message) || e) })
  }
  // 默认只覆盖草稿；forceValid 只在用户明确点“重新生成（有效页会标回草稿）”时传。
  const args = all ? ['--all', '--force'] : ['--project', pid, '--force']
  if (forceValid) args.push('--force-valid')
  // 安装版数据根可能不是生成器自己算出来的那个（数据目录可在设置里改）——显式传，免读错根。
  args.push('--data-dir', root)
  const cmd = String(process.env.FANGCUN_PYTHON || 'python')
  return new Promise((resolve) => {
    execFile(cmd, [script, ...args], {
      cwd: root, timeout: 120000, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    }, (err: any, stdout: string, stderr: string) => {
      if (err) {
        resolve({
          ok: false,
          code: Number(err?.code) || 1,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          error: String(stderr || err?.message || err || '生成失败'),
          backup,
        })
      } else {
        resolve({ ok: true, code: 0, stdout: String(stdout || ''), stderr: String(stderr || ''), backup })
      }
    })
  })
}

export function setProjectMemoryStatus(project: string, status: string): {
  ok: boolean; project?: string; status?: string; review?: string; error?: string
} {
  const pid = String(project || '').trim()
  const st = String(status || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 id 不合法' }
  if (!(PROJECT_MEMORY_STATUSES as readonly string[]).includes(st)) {
    return { ok: false, error: '状态只允许：' + PROJECT_MEMORY_STATUSES.join(' / ') }
  }
  const file = path.join(projectsMemoryDir(), pid + '.md')
  if (!fs.existsSync(file)) return { ok: false, error: '这个项目还没有项目记忆页' }
  let raw = ''
  try { raw = fs.readFileSync(file, 'utf-8') } catch (e: any) {
    return { ok: false, error: '读不到：' + String((e && e.message) || e) }
  }
  let next = setFmScalar(raw, '状态', st)
  const review = st === '有效' || st === '过期' ? localDate() : ''
  if (review) next = setFmScalar(next, '核实', review)
  try { atomicWrite(file, next) } catch (e: any) {
    return { ok: false, error: '写不回：' + String((e && e.message) || e) }
  }
  return { ok: true, project: pid, status: st, review }
}

/**
 * 用户在记忆页里改项目记忆正文（保留 frontmatter；只换 body）。
 * 这是人类界面的 IPC，不是 MCP。
 */
export function saveProjectMemory(project: string, body: string): { ok: boolean; error?: string } {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 id 不合法' }
  const file = path.join(projectsMemoryDir(), pid + '.md')
  if (!fs.existsSync(file)) return { ok: false, error: '这个项目还没有项目记忆页' }
  let raw = ''
  try { raw = fs.readFileSync(file, 'utf-8') } catch (e: any) {
    return { ok: false, error: '读不到：' + String((e && e.message) || e) }
  }
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/)
  const head = m ? m[0] : ''
  const sep = head ? (head.endsWith('\n') ? '' : '\n') : ''
  const next = head + sep + (head ? '\n' : '') + String(body || '').trim() + '\n'
  try { atomicWrite(file, next) } catch (e: any) {
    return { ok: false, error: '写不回：' + String((e && e.message) || e) }
  }
  return { ok: true }
}

/**
 * 读一条的原文（检索只给指针，正文按需取）。
 *
 * `anchor`：只取证据文件里 `## <anchor>` 那一节；找不到就报错，**不静默返回全文**
 * （否则又变成"读 2.9KB 找一句话"）。
 *
 * 默认上限 8,000 字符；截断必须在返回值里明说，不许静默少给。
 */
export function readMemory(
  file: string,
  maxChars: number = MEMORY_BUDGETS.read,
  anchor = '',
  opts: { record?: boolean } = {},
): {
  ok: boolean
  text?: string
  error?: string
  chars?: number
  truncated?: boolean
  claim?: string
  evidence?: string
  evidencePath?: string
  anchor?: string
  /** 条目状态（2026-12-02）：MCP 用它判断「已撤销」要不要对 agent 关门 */
  status?: string
  why?: string
  rejectReason?: string
} {
  // 硬闸：只允许读 memory/ 下的文件（防 `../` 逃逸读到别处）
  const rel = String(file || '').trim().replace(/\\/g, '/')
  if (!rel.startsWith('memory/')) return { ok: false, error: '只能读 memory/ 下的文件' }
  if (rel.includes('..')) return { ok: false, error: '路径不许包含 ..' }
  const full = path.join(getDataDir(), rel)
  const real = path.resolve(full)
  const root = path.resolve(memoryDir())
  if (!real.startsWith(root + path.sep) && real !== root) {
    return { ok: false, error: '路径逃出了 memory/（拒绝）' }
  }
  try {
    const raw = fs.readFileSync(real, 'utf-8')
    const { fm, body } = parseFrontmatter(raw)
    // 2026-12-26 口径：只认真正读取（read / 简报带入 / 明确引用）；
    // 内部审阅、体检、批量改字段都传 record:false，不算“用过”。
    if (opts.record !== false) {
      try {
        const memId = String((fm as any).id || '').trim()
        if (memId) recordMemoryUsage('read', [memId], '')
      } catch { /* 静默：计量失败不许挡住读 */ }
    }
    const claim = oneLine(section(body, '记忆') || titleAndSummary(body).title)
    const evidence = lastSection(body, '证据')
    let text = raw
    let usedAnchor = ''
    if (String(anchor || '').trim()) {
      const want = String(anchor).trim()
      const lines = raw.split(/\r?\n/)
      const at = lines.findIndex((l) => new RegExp(`^#{1,3}\\s*${escapeRegExp(want)}(\\s|$|[·:：])`).test(l.trim()))
      if (at < 0) {
        return { ok: false, error: `锚点不存在：${want}（不会静默返回全文）` }
      }
      let end = lines.length
      for (let i = at + 1; i < lines.length; i++) {
        if (/^#{1,3}\s+/.test(lines[i])) { end = i; break }
      }
      text = lines.slice(at, end).join('\n').trim()
      usedAnchor = want
    }
    const cap = Math.min(Math.max(1000, Number(maxChars) || MEMORY_BUDGETS.read), 200000)
    if (text.length > cap) {
      return {
        ok: true, text: text.slice(0, cap), chars: text.length, truncated: true,
        claim, evidence, evidencePath: extractedEvidencePath(raw), anchor: usedAnchor,
        status: String((fm as any)['状态'] || ''),
        why: String((fm as any)['为什么值得记'] || ''),
        rejectReason: String((fm as any)['驳回原因'] || ''),
      }
    }
    return {
      ok: true, text, chars: text.length, truncated: false,
      claim, evidence, evidencePath: extractedEvidencePath(raw), anchor: usedAnchor,
      status: String((fm as any)['状态'] || ''),
      why: String((fm as any)['为什么值得记'] || ''),
      rejectReason: String((fm as any)['驳回原因'] || ''),
    }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}

function extractedEvidencePath(raw: string): string {
  const { fm } = parseFrontmatter(raw)
  return String(fm['证据'] || '')
}

function escapeRegExp(s: string): string {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/* ── 记忆回收站（2026-11-29）─────────────────────────────────────────────
 * 暮雨：「眼不见但还能找回，不可检索。方寸本来就有一个回收站了，但是居然没活用起来。」
 *
 * 做法：移进 `memory/.trash/`。`walkMd()` 本来就跳过以 `.` 开头的目录 ——
 *   所以放进去的条目**自动**从检索 / 核心 / 简报 / 计数里消失，不需要再加一串 include 判断。
 * 文件不删、可还原；只有「已驳回」（状态=已撤销）的条目允许移入。
 * 为什么不是删：删除是不可逆的，而用户要的是"眼不见但还能找回"。
 */
export function memoryTrashDirPath(): string {
  return path.join(memoryDir(), '.trash')
}

function safeTrashName(name: string): string | null {
  const base = path.basename(String(name || '').trim())
  if (!base || base.startsWith('.') || !base.endsWith('.md') || base.includes('..')) return null
  return base
}

export function listMemoryTrash(): { ok: boolean; items: any[] } {
  const dir = memoryTrashDirPath()
  const items: any[] = []
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return { ok: true, items } }
  for (const name of names) {
    if (!name.endsWith('.md') || name.startsWith('.')) continue
    const p = path.join(dir, name)
    try {
      const text = fs.readFileSync(p, 'utf-8')
      const { fm, body } = parseFrontmatter(text)
      items.push({
        name,
        id: String(fm['id'] || name.replace(/\.md$/, '')),
        claim: oneLine(section(body, '记忆') || ''),
        type: String(fm['类型'] || ''),
        status: String(fm['状态'] || ''),
        bytes: fs.statSync(p).size,
        mtime: localIso(new Date(fs.statSync(p).mtimeMs)),
      })
    } catch { /* 坏文件跳过：列表不因为一条读不到就整个塌掉 */ }
  }
  items.sort((a, b) => String(b.mtime).localeCompare(String(a.mtime)))
  return { ok: true, items }
}

export function trashMemory(file: string): { ok: boolean; name?: string; error?: string } {
  const rel = String(file || '').trim().replace(/\\/g, '/')
  if (!rel.startsWith('memory/claims/')) return { ok: false, error: '只能移走 memory/claims/ 下的记忆条目' }
  if (rel.includes('..')) return { ok: false, error: '路径不许包含 ..' }
  const src = path.join(getDataDir(), rel)
  let text = ''
  try { text = fs.readFileSync(src, 'utf-8') } catch { return { ok: false, error: '读不到这条记忆（可能已经被移走）' } }
  const { fm } = parseFrontmatter(text)
  if (String(fm['状态'] || '') !== '已撤销') {
    return { ok: false, error: '只有「已驳回」（状态=已撤销）的条目才能移入回收站；有效 / 待审批的不许移' }
  }
  const dir = memoryTrashDirPath()
  try { fs.mkdirSync(dir, { recursive: true }) } catch (e: any) {
    return { ok: false, error: '建回收站目录失败：' + String(e?.message || e) }
  }
  const base = path.basename(src)
  let dest = path.join(dir, base)
  let n = 1
  while (fs.existsSync(dest)) dest = path.join(dir, base.replace(/\.md$/, `.${n++}.md`))
  try { fs.renameSync(src, dest) } catch (e: any) {
    return { ok: false, error: '移入回收站失败：' + String(e?.message || e) }
  }
  return { ok: true, name: path.basename(dest) }
}

export function restoreMemoryFromTrash(name: string): { ok: boolean; error?: string } {
  const base = safeTrashName(name)
  if (!base) return { ok: false, error: '文件名不合法' }
  const src = path.join(memoryTrashDirPath(), base)
  if (!fs.existsSync(src)) return { ok: false, error: '回收站里没有这条' }
  const claims = path.join(memoryDir(), 'claims')
  try { fs.mkdirSync(claims, { recursive: true }) } catch { /* 已存在即可 */ }
  let dest = path.join(claims, base)
  let n = 1
  while (fs.existsSync(dest)) dest = path.join(claims, base.replace(/\.md$/, `.${n++}.md`))
  try { fs.renameSync(src, dest) } catch (e: any) {
    return { ok: false, error: '还原失败：' + String(e?.message || e) }
  }
  return { ok: true }
}

export function purgeMemoryFromTrash(name: string): { ok: boolean; error?: string } {
  const base = safeTrashName(name)
  if (!base) return { ok: false, error: '文件名不合法' }
  const p = path.join(memoryTrashDirPath(), base)
  if (!fs.existsSync(p)) return { ok: false, error: '回收站里没有这条' }
  try { fs.unlinkSync(p) } catch (e: any) {
    return { ok: false, error: '彻底删除失败：' + String(e?.message || e) }
  }
  return { ok: true }
}

/** 概览：给界面与 MCP 一句话现状（空库要说得清「还没录」而不是「0 条」） */
export function memoryOverview() {
  const rows = scanEntries()
  const byType: Record<string, number> = {}
  const byProject: Record<string, number> = {}
  /** 同上，但只算「有效」—— 跨项目提示说「开工简报会带它们」，不能用已驳回/待审批充数 */
  const byProjectEffective: Record<string, number> = {}
  const byStatus: Record<string, number> = {}
  for (const r of rows) {
    byType[r.type || '(未标类型)'] = (byType[r.type || '(未标类型)'] || 0) + 1
    const proj = String(r.project || '').trim() || '通用 / 全局'
    byProject[proj] = (byProject[proj] || 0) + 1
    if (r.status === '有效') byProjectEffective[proj] = (byProjectEffective[proj] || 0) + 1
    const st = String(r.status || '(未标状态)')
    byStatus[st] = (byStatus[st] || 0) + 1
  }
  const pendingRows = rows
    .filter((r) => r.status === '待审批')
    .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
  const pendingLatest = pendingRows[0]
    ? { file: pendingRows[0].file, claim: pendingRows[0].claim, project: pendingRows[0].project || '', time: pendingRows[0].time || '' }
    : null
  const core = memoryCore({ record: false, rows })
  return {
    total: rows.length,
    effective: rows.filter((r) => r.status === '有效').length,
    pending: rows.filter((r) => r.status === '待审批').length,
    revoked: rows.filter((r) => r.status === '已撤销').length,
    claims: rows.filter((r) => !r.legacy).length,
    legacy: rows.filter((r) => r.legacy).length,
    evidence: countEvidence(),
    pinned: rows.filter((r) => r.pinned && r.status === '有效').length,
    coreChars: core.chars,
    coreBudget: core.budget,
    byType,
    /** 项目 → 条数；空项目记在「通用 / 全局」 */
    byProject,
    /** 同上，只算「有效」（开工简报/注入的口径） */
    byProjectEffective,
    byStatus,
    /** 可按项目筛选的清单（不含全局） */
    projects: Object.keys(byProject).filter((p) => p !== '通用 / 全局').sort((a, b) => a.localeCompare(b, 'zh')),
    /** 最新一条待审批（置顶条/系统通知用；不给就不编） */
    pendingLatest,
    dir: memoryDir(),
    hint: rows.length
      ? ''
      : '记忆库还没有任何条目 —— 这不是“筛出来没有”，是还没录过。一条一句 claim + 一段证据。',
  }
}

/** 回收站里还在的条目 id（体检时把“被移进回收站”当成存在，不是悬空） */
function trashedMemoryIds(): Set<string> {
  const out = new Set<string>()
  let names: string[] = []
  try { names = fs.readdirSync(memoryTrashDirPath()) } catch { return out }
  for (const name of names) {
    if (!name.endsWith('.md') || name.startsWith('.')) continue
    // 重名时文件名是 `<id>.1.md`；先按文件名兜底，再按 frontmatter 的 id 精确认
    out.add(name.replace(/\.md$/, '').replace(/\.\d+$/, ''))
    try {
      const text = fs.readFileSync(path.join(memoryTrashDirPath(), name), 'utf-8')
      const { fm } = parseFrontmatter(text)
      const id = String(fm['id'] || '').trim()
      if (id) out.add(id)
    } catch { /* 坏文件跳过：体检会另报 */ }
  }
  return out
}

/** 体检：迁移/写坏时给出逐条问题，不静默。 */
export function memoryCheck(): {
  ok: boolean
  issues: string[]
  counts: { total: number; claims: number; legacy: number; evidence: number; pinned: number }
} {
  const rows = scanEntries()
  // 2026-12-01：被取代的旧条目可以被用户移进回收站（「已驳回 → 移入回收站」）。
  // 它不在活跃区，但**并没有丢失** —— 回收站里的 id 也算存在，否则会报一条假悬空链
  //（真实现场：mem-20261129-22/23/24 的 `取代:` 指向已被移入 .trash 的三条旧条目）。
  const trashed = trashedMemoryIds()
  const issues: string[] = []
  const seenIds = new Map<string, string>()
  for (const r of rows) {
    const at = r.file
    if (!r.claim || !String(r.claim).trim()) issues.push(`${at}: claim 为空`)
    if (String(r.claim || '').length > MEMORY_BUDGETS.claimHard) {
      issues.push(`${at}: claim ${String(r.claim).length} 字，超过硬上限 ${MEMORY_BUDGETS.claimHard}`)
    }
    if (!String(r.evidence || '').trim()) issues.push(`${at}: 证据为空（原文/摘录至少要有一样）`)
    if (r.confidence < 0 || r.confidence > 1) issues.push(`${at}: 可信度 ${r.confidence} 不在 0–1`)
    if (r.importance < 1 || r.importance > 5) issues.push(`${at}: 重要度 ${r.importance} 不在 1–5`)
    if (r.legacy) issues.push(`${at}: 还是 v1 格式（缺 格式:2 / ## 记忆），需要迁移`)
    if (r.evidencePath) {
      const ep = path.resolve(path.join(getDataDir(), r.evidencePath))
      const root = path.resolve(memoryDir())
      if (!ep.startsWith(root + path.sep)) issues.push(`${at}: 证据路径逃出 memory/`)
      else if (!fs.existsSync(ep)) issues.push(`${at}: 证据文件不存在 ${r.evidencePath}`)
    }
    if (r.supersedes && !rows.some((x) => x.id === r.supersedes) && !trashed.has(r.supersedes)) {
      issues.push(`${at}: 取代的 id 不存在 ${r.supersedes}`)
    }
    if (r.id) {
      if (seenIds.has(r.id)) issues.push(`${at}: id 重复（${seenIds.get(r.id)}）`)
      else seenIds.set(r.id, at)
    }
  }
  // 重复 claim：两两比，30 条量级足够。
  // 2026-12-01：只比**仍然生效**的条目 —— 取代链里旧版是「已撤销」、新版是「有效」，
  // 它们说同一件事是设计（另存新版本），不是重复；否则每迭代一次体检就红一次。
  const live = rows.filter((r) => String(r.status || '').trim() !== '已撤销')
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const s = similarity(live[i].claim, live[j].claim)
      if (s >= MEMORY_BUDGETS.dedupe) {
        issues.push(`${live[i].file} 与 ${live[j].file} 疑似重复（${Math.round(s * 100)}%）`)
      }
    }
  }
  const core = memoryCore({ record: false, rows })
  if (!core.missing && core.chars > core.budget) {
    issues.push(`memory/core.md ${core.chars} 字，超过预算 ${core.budget}`)
  }
  return {
    ok: issues.length === 0,
    issues,
    counts: {
      total: rows.length,
      claims: rows.filter((r) => !r.legacy).length,
      legacy: rows.filter((r) => r.legacy).length,
      evidence: countEvidence(),
      pinned: rows.filter((r) => r.pinned && r.status === '有效').length,
    },
  }
}

// ── 写（2026-11-18 暮雨：“记忆页必须开放写，不然出问题用户想改都改不了”）─────
//
// 但**不是**把"摘要式随手记"放进来（那正是这条功能要治的病）。所以写入必填：
//   类型 / claim / 证据 / 来源 —— 缺一个就拒，并说清缺哪个（不许糊默认值）。

export interface MemoryInput {
  type: string
  /** v2：一句话索引（必填；旧字段 title 作别名） */
  claim?: string
  /** v1 兼容别名 */
  title?: string
  /** v2：证据/原文（必填；旧字段 body 作别名） */
  evidence?: string
  /** v1 兼容别名 */
  body?: string
  source: string
  /** 为什么值得记：不记会怎样（2026-12-26 新必填） */
  why?: string
  /** 中文别名 / 兼容调用方 */
  '为什么值得记'?: string
  '不记会怎样'?: string
  confidence?: number
  importance?: number
  halfLife?: number
  pinned?: boolean
  weight?: number
  time?: string
  project?: string
  scope?: string
  review?: string
  status?: string
  impact?: string
  tags?: string[]
  approvalNote?: string
  /** 上次审批/驳回时间（ISO）；2026-11-29 审批留痕 */
  approvalTime?: string
  /** 驳回原因（七类之一；仅驳回时使用） */
  rejectReason?: string
  supersedes?: string
  code?: string
  evidencePath?: string
  evidenceAnchor?: string
}

export interface MemoryWriteResult {
  ok: boolean
  error?: string
  /** 机器可读的拒绝原因（如 memory-immutable），界面据此换话术 */
  code?: string
  /** 命中驳回规则时的七类原因 */
  rejectReason?: string
  /** 命中已撤销条目时原样返回的驳回理由 */
  rejectNote?: string
  file?: string
  id?: string
  claim?: string
  why?: string
  /** 项目字段被归一（显示名 → id）时的说明 */
  projectNote?: string
  /** 项目不是已登记 id：原样记下了，但按项目筛会单独成一项 */
  projectUnknown?: boolean
  /** 疑似重复时返回已有条目，让调用方告诉用户（不自动合并） */
  duplicate?: { id: string; claim: string; file: string; similarity: number }
}

export interface MemoryWriteOptions {
  /** true = agent 提案，强制落「待审批」；用户从界面新建时不传 */
  pending?: boolean
  /** 用户确认"仍然要记"时跳过查重（agent 没有这个口） */
  force?: boolean
}

function whyOf(raw: any): string {
  if (!raw) return ''
  const v = raw.why !== undefined ? raw.why
    : (raw['为什么值得记'] !== undefined ? raw['为什么值得记']
      : (raw['不记会怎样'] !== undefined ? raw['不记会怎样'] : ''))
  return oneLine(v)
}

/** 已撤销条目（写前反例清单 / 命中回原理由用）；按时间倒序，不暴露正文 */
export function revokedRejectList(limit = 60): Array<{
  id: string; claim: string; rejectReason: RejectReason; rejectNote: string; source: string; time: string
}> {
  const n = clamp(Math.round(numOr(limit, 60)), 1, 200)
  return scanEntries()
    .filter((r) => r.status === '已撤销')
    .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
    .slice(0, n)
    .map((r) => ({
      id: r.id,
      claim: r.claim,
      rejectReason: (normalizeRejectReason(r.rejectReason) || inferRejectReason(r.approvalNote, r.claim)) as RejectReason,
      rejectNote: String(r.approvalNote || r.rejectReason || ''),
      source: r.source,
      time: r.time,
    }))
}

/** 七类驳回原因规则表（供界面/工具展示；唯一真源在 memoryGate） */
export function memoryRejectRules(): ReturnType<typeof rejectRuleTable> {
  return rejectRuleTable()
}

/** 类型必须落在取值域内 —— 否则筛选/索引/界面徽章全对不上 */
function normType(t: string): string {
  const v = String(t || '').trim()
  return (MEMORY_TYPES as readonly string[]).includes(v) ? v : ''
}

/** 序号：同一天第几条（`mem-<yyyymmdd>-01.md` 起） */
function nextSeq(dir: string, stamp: string): number {
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return 1 }
  const used = names
    .map((n) => new RegExp(`^mem-${stamp}-(\\d+)\\.md$`).exec(n))
    .filter(Boolean)
    .map((m) => Number(m![1]))
  return (used.length ? Math.max(...used) : 0) + 1
}

function pad2(n: number): string { return String(n).padStart(2, '0') }

/** 本地时区 ISO8601（带 `+08:00` 这类偏移）；不要用 toISOString() 写 UTC */
function localIso(d: Date): string {
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const abs = Math.abs(off)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    + `T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
    + `${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
}

/** 手写 frontmatter（**不引 yaml**；与 parseFrontmatter 对称） */
function renderEntry(input: {
  type: string
  claim: string
  evidence: string
  source: string
  why: string
  confidence: number
  importance: number
  time: string
  project: string
  scope: string
  status: string
  review: string
  halfLife: number
  pinned: boolean
  weight: number
  supersedes: string
  code: string
  evidencePath: string
  evidenceAnchor: string
  approvalNote: string
  rejectReason: string
  /** 上次审批/驳回时间（ISO）；2026-11-29 审批留痕 */
  approvalTime: string
  tags: string[]
}, id: string): string {
  const tags = input.tags.length ? `[${input.tags.map((t) => `'${t.replace(/'/g, "''")}'`).join(', ')}]` : '[]'
  const one = oneLine
  const lines = [
    '---',
    `id: ${id}`,
    `类型: ${input.type}`,
    `可信度: ${input.confidence}`,
    `重要度: ${input.importance}`,
    `项目: ${one(input.project)}`,
    `适用范围: ${one(input.scope)}`,
    `状态: ${input.status}`,
    `来源: ${one(input.source)}`,
    ...(input.why ? [`为什么值得记: ${one(input.why)}`] : []),
    `时间: ${input.time}`,
  ]
  if (input.review) lines.push(`复核: ${one(input.review)}`)
  lines.push(`半衰期: ${input.halfLife}`)
  lines.push(`钉住: ${input.pinned ? 'true' : 'false'}`)
  lines.push(`召回权重: ${input.weight}`)
  if (input.code) lines.push(`编号: ${one(input.code)}`)
  if (input.supersedes) lines.push(`取代: ${one(input.supersedes)}`)
  if (input.evidencePath) lines.push(`证据: ${one(input.evidencePath)}`)
  if (input.evidenceAnchor) lines.push(`证据锚点: ${one(input.evidenceAnchor)}`)
  if (input.approvalNote) lines.push(`审批备注: ${one(input.approvalNote)}`)
  if (input.approvalTime) lines.push(`审批时间: ${one(input.approvalTime)}`)
  if (input.rejectReason) lines.push(`驳回原因: ${one(input.rejectReason)}`)
  lines.push(`tags: ${tags}`)
  lines.push('格式: 2')
  lines.push('---')
  lines.push('')
  lines.push('## 记忆')
  lines.push('')
  lines.push(one(input.claim))
  lines.push('')
  lines.push('## 证据')
  lines.push('')
  lines.push(String(input.evidence).replace(/\r\n/g, '\n').replace(/\s+$/, ''))
  lines.push('')
  return lines.join('\n')
}

function validateEvidencePath(raw: string): string | null {
  const p = String(raw || '').trim().replace(/\\/g, '/')
  if (!p) return null
  if (!p.startsWith('memory/')) return '证据路径必须以 memory/ 开头'
  if (p.includes('..')) return '证据路径不许包含 ..'
  return null
}

/**
 * 新建一条记忆。
 *
 * ⚠ 四条硬闸：
 *   ① 类型必须在取值域内；② claim 非空且 ≤200 字；③ 证据非空；④ 来源非空。
 * 路径只从 `memory/claims/` 出发，与 readMemory 同一套 `realpath` 校验。
 */
export function createMemory(raw: MemoryInput, opts: MemoryWriteOptions = {}): MemoryWriteResult {
  const type = normType(raw?.type)
  if (!type) return { ok: false, error: `类型必须是这六种之一：${MEMORY_TYPES.join(' / ')}` }
  const claim = oneLine(raw?.claim !== undefined ? raw.claim : raw?.title)
  if (!claim) return { ok: false, error: 'claim/标题不能空 —— 这条记忆要能被单独读懂' }
  if (claim.length > MEMORY_BUDGETS.claimHard) {
    return { ok: false, error: `claim ${claim.length} 字，超过硬上限 ${MEMORY_BUDGETS.claimHard}；请拆成多条或把细节放证据` }
  }
  const evidence = String(raw?.evidence !== undefined ? raw.evidence : raw?.body || '').trim()
  if (!evidence) return { ok: false, error: '证据/原文不能空 —— 只存一句话等于没记（细节就是价值本体）' }
  const source = String(raw?.source || '').trim()
  if (!source) return { ok: false, error: '来源不能空 —— 说不清从哪来的记忆，下次没人敢信它' }
  const why = whyOf(raw)
  if (!why) {
    return { ok: false, code: 'missing-why', error: '缺“为什么值得记”（不记会怎样）—— 答不出这条就不许进记忆' }
  }
  if (opts.pending && raw?.pinned === true) {
    return { ok: false, code: 'ai-cannot-pin', error: 'AI 不能自己钉核心（pinned）；只能建议，由用户在记忆页点钉住' }
  }

  const evidenceErr = validateEvidencePath(String(raw?.evidencePath || ''))
  if (evidenceErr) return { ok: false, error: evidenceErr }

  const allRows = scanEntries()
  // 写入口第一道：驳回原因规则（先于查重；命中即拒并返回原驳回理由）
  const ruleHit = matchRejectRule(claim)
  if (ruleHit) {
    const sameReason = allRows
      .filter((r) => r.status === '已撤销' && (normalizeRejectReason(r.rejectReason) || inferRejectReason(r.approvalNote, r.claim)) === ruleHit.reason)
      .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))[0]
    const origNote = String(sameReason?.approvalNote || sameReason?.rejectReason || '').trim()
    return {
      ok: false,
      code: 'reject-rule',
      rejectReason: ruleHit.reason,
      ...(origNote ? { rejectNote: origNote } : {}),
      error: `命中驳回规则（${ruleHit.reason}）：${ruleHit.rule}`
        + (origNote ? `；原驳回理由：${origNote}` : ''),
    }
  }

  // 取代的 id 必须存在（活跃区或回收站）；否则落一条悬空链
  const supersedes = String(raw?.supersedes || '').trim()
  if (supersedes && !allRows.some((r) => r.id === supersedes) && !trashedMemoryIds().has(supersedes)) {
    return { ok: false, error: `取代的 id 不存在：${supersedes}` }
  }

  // 第二道：与已撤销条目相似 / 重复 —— 命中即拒并回原驳回理由（force 也不放行）
  const revoked = allRows
    .filter((r) => r.status === '已撤销' && r.id !== supersedes)
    .map((r) => ({ r, s: similarity(claim, r.claim) }))
    .filter((x) => x.s >= 0.65)
    .sort((a, b) => b.s - a.s)[0]
  if (revoked) {
    const reason = normalizeRejectReason(revoked.r.rejectReason)
      || inferRejectReason(revoked.r.approvalNote, revoked.r.claim)
    const note = String(revoked.r.approvalNote || revoked.r.rejectReason || '').trim()
    return {
      ok: false,
      code: 'revoked-duplicate',
      rejectReason: reason,
      ...(note ? { rejectNote: note } : {}),
      duplicate: {
        id: revoked.r.id, claim: revoked.r.claim, file: revoked.r.file, similarity: revoked.s,
      },
      error: `已被驳回过的说法（${Math.round(revoked.s * 100)}% 像 ${revoked.r.id}）：${revoked.r.claim}`
        + (note ? `；原驳回理由：${note}` : ''),
    }
  }

  // 第三道：与有效 / 待审批重复。agent 不能 force；用户界面在“仍然要记”时才传 force。
  // ⚠ 2026-11-25：supersedes 指向的旧条要排除 —— 否则“另存新版本”会被自己的旧版判重复。
  if (!opts.force) {
    const dup = findDuplicate(claim, allRows.filter((r) => r.status !== '已撤销' && r.id !== supersedes))
    if (dup) {
      return {
        ok: false,
        code: 'duplicate',
        error: `疑似重复：已有「${dup.item.claim}」（${Math.round(dup.similarity * 100)}% 像）`,
        duplicate: { id: dup.item.id, claim: dup.item.claim, file: dup.item.file, similarity: dup.similarity },
      }
    }
  }

  const status = opts.pending ? '待审批' : '有效'
  let confidence = numOr(raw?.confidence, 0.7)
  // agent 提案的可信度不许自己封顶到 1；用户可以在记忆页改
  if (opts.pending) confidence = Math.min(confidence, 0.8)
  const importance = importanceOf(raw?.importance)
  const halfLife = raw?.halfLife !== undefined ? numOr(raw.halfLife, defaultHalfLife(type)) : defaultHalfLife(type)
  const pinned = boolOf(raw?.pinned, false)
  if (pinned && status === '有效' && allRows.filter((r) => r.status === '有效' && r.pinned).length >= MEMORY_CORE_LIMIT) {
    return { ok: false, code: 'core-limit', error: `核心最多 ${MEMORY_CORE_LIMIT} 条（你已钉住 ${MEMORY_CORE_LIMIT} 条），先取消一条再钉` }
  }
  const weight = weightOf(raw?.weight)
  // 2026-11-29：项目字段归一（显示名 → 项目 id）；认不出原样记，只提示不拒收
  const project = canonicalMemoryProject(String(raw?.project || ''))

  const now = new Date()
  const stamp = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`
  const dir = claimsDir()
  try { fs.mkdirSync(dir, { recursive: true }) } catch (e: any) {
    return { ok: false, error: `建目录失败：${e?.message || e}` }
  }
  const root = path.resolve(memoryDir())
  let seq = nextSeq(dir, stamp)
  for (let attempt = 0; attempt < 50; attempt++, seq++) {
    const id = `mem-${stamp}-${pad2(seq)}`
    const full = path.join(dir, `${id}.md`)
    const real = path.resolve(full)
    if (!real.startsWith(root + path.sep)) return { ok: false, error: '路径逃出了 memory/（拒绝）' }
    if (fs.existsSync(full)) continue
    const text = renderEntry({
      type, claim, evidence, source,
      why,
      confidence: clamp(Math.round(confidence * 100) / 100, 0, 1),
      importance,
      time: raw.time ? String(raw.time) : localIso(now),
      project: project.value, scope: String(raw.scope || ''),
      status,
      review: String(raw.review || ''),
      halfLife,
      pinned,
      weight,
      supersedes,
      code: String(raw.code || ''),
      evidencePath: String(raw.evidencePath || ''),
      evidenceAnchor: String(raw.evidenceAnchor || ''),
      approvalNote: String(raw.approvalNote || ''),
      approvalTime: String(raw.approvalTime || ''),
      rejectReason: '',
      tags: Array.isArray(raw.tags) ? raw.tags.map((x) => String(x)).filter(Boolean) : [],
    }, id)
    try {
      atomicWrite(full, text)
    } catch (e: any) {
      return { ok: false, error: `写入失败：${e?.message || e}` }
    }
    return {
      ok: true,
      file: path.relative(getDataDir(), full).replace(/\\/g, '/'),
      id,
      claim,
      why,
      ...(project.note ? { projectNote: project.note } : {}),
      ...(project.unknown ? { projectUnknown: true } : {}),
    }
  }
  return {
    ok: false,
    error: `今天的序号 ${nextSeq(dir, stamp)} 起连续 50 个都被占用 —— 请稍后重试（绝不覆盖已有记忆）`,
  }
}

/**
 * 改一条记忆的整段（界面上的"编辑"）。
 *
 * v2：claim 与证据一起改；`title`/`body` 作为旧字段别名保留。
 * ⚠ 不做"部分字段合并"：记忆是**一份原文**，合并字段只会造出"半新半旧"的第四条记忆。
 */
export function updateMemory(file: string, raw: MemoryInput): MemoryWriteResult {
  const gate = readMemory(file, 200000, '', { record: false })
  if (!gate.ok) return { ok: false, error: gate.error || '读不到这一条' }
  const rel = String(file || '').trim().replace(/\\/g, '/')
  const full = path.resolve(path.join(getDataDir(), rel))
  const root = path.resolve(memoryDir())
  if (!full.startsWith(root + path.sep)) return { ok: false, error: '路径逃出了 memory/（拒绝）' }

  const src = String(gate.text || '')
  const { fm } = parseFrontmatter(src)
  const oldTitle = titleAndSummary(parseFrontmatter(src).body)
  const oldClaim = oneLine(section(parseFrontmatter(src).body, '记忆') || oldTitle.title)
  const oldEvidence = section(parseFrontmatter(src).body, '证据') || parseFrontmatter(src).body.trim()

  const type = normType(String(raw?.type || fm['类型'] || ''))
  if (!type) return { ok: false, error: `类型必须是这六种之一：${MEMORY_TYPES.join(' / ')}` }
  const claim = oneLine(raw?.claim !== undefined ? raw.claim : (raw?.title !== undefined ? raw.title : oldClaim))
  if (!claim) return { ok: false, error: 'claim/标题不能空 —— 改着改着变成空条目，比不改更糟' }
  if (claim.length > MEMORY_BUDGETS.claimHard) {
    return { ok: false, error: `claim ${claim.length} 字，超过硬上限 ${MEMORY_BUDGETS.claimHard}` }
  }
  const evidence = String(raw?.evidence !== undefined ? raw.evidence : (raw?.body !== undefined ? raw.body : oldEvidence)).trim()
  if (!evidence) return { ok: false, error: '证据/原文不能空 —— 改着改着变成空条目，比不改更糟' }
  const source = String(raw?.source !== undefined ? raw.source : (fm['来源'] || '')).trim()
  if (!source) return { ok: false, error: '来源不能空' }
  const oldWhy = String(fm['为什么值得记'] || fm['不记会怎样'] || '').trim()
  const hasWhyInput = !!raw && (raw.why !== undefined || raw['为什么值得记'] !== undefined || raw['不记会怎样'] !== undefined)
  const why = hasWhyInput ? whyOf(raw) : oldWhy
  const oldStatus = String(fm['状态'] || '有效')
  // 2026-12-26：待审批条目仍走同一道写前硬闸（缺 why / 命中驳回规则 / 重复都拒）。
  if (oldStatus === '待审批') {
    if (!why) {
      return { ok: false, code: 'missing-why', error: '缺“为什么值得记”（不记会怎样）—— 补上才算过闸' }
    }
    const ruleHit = matchRejectRule(claim)
    if (ruleHit) {
      return {
        ok: false, code: 'reject-rule', rejectReason: ruleHit.reason,
        error: `命中驳回规则（${ruleHit.reason}）：${ruleHit.rule}`,
      }
    }
    const oldId = String(fm['id'] || path.basename(rel, '.md')).trim()
    const peers = scanEntries().filter((r) => r.id !== oldId && r.file !== rel)
    const revokedHit = peers
      .filter((r) => r.status === '已撤销')
      .map((r) => ({ r, s: similarity(claim, r.claim) }))
      .filter((x) => x.s >= 0.65)
      .sort((a, b) => b.s - a.s)[0]
    if (revokedHit) {
      const note = String(revokedHit.r.approvalNote || revokedHit.r.rejectReason || '').trim()
      return {
        ok: false, code: 'revoked-duplicate',
        rejectReason: normalizeRejectReason(revokedHit.r.rejectReason) || inferRejectReason(revokedHit.r.approvalNote, revokedHit.r.claim),
        ...(note ? { rejectNote: note } : {}),
        error: `已被驳回过的说法（${Math.round(revokedHit.s * 100)}% 像 ${revokedHit.r.id}）`
          + (note ? `；原驳回理由：${note}` : ''),
      }
    }
    const dup = findDuplicate(claim, peers.filter((r) => r.status !== '已撤销'), MEMORY_BUDGETS.dedupe)
    if (dup) {
      return {
        ok: false, code: 'duplicate',
        error: `疑似重复：已有“${dup.item.claim}”（${Math.round(dup.similarity * 100)}% 像）`,
        duplicate: { id: dup.item.id, claim: dup.item.claim, file: dup.item.file, similarity: dup.similarity },
      }
    }
  }
  // 2026-11-29：项目字段归一（显示名 → 项目 id）；只改传入的那一项，没传就沿用原值
  const project = raw?.project !== undefined
    ? canonicalMemoryProject(String(raw.project))
    : { value: String(fm['项目'] || '') }

  // 写入即只读（2026-11-25 · P16.3）：已批准的记忆不许原地改。
  // 改动 = 另存新版本（createMemory + supersedes），通过后旧版由 setMemoryStatus 自动撤销。
  // 只放行“用户旋钮”：钉住 / 复核 / 召回权重 / 审批备注 / 编号（不改变记忆内容）。
  if (String(fm['状态'] || '有效') === '有效') {
    const rawTags = Array.isArray(raw?.tags) ? raw.tags.map((x) => String(x)).filter(Boolean) : null
    const fmTags = Array.isArray(fm['tags']) ? fm['tags'].map((x: any) => String(x)) : []
    const changed =
      type !== String(fm['类型'] || '')
      || claim !== oldClaim
      || evidence !== oldEvidence
      || source !== String(fm['来源'] || '')
      || why !== oldWhy
      || (raw?.project !== undefined && project.value !== String(fm['项目'] || ''))
      || (raw?.scope !== undefined && String(raw.scope) !== String(fm['适用范围'] || ''))
      || (raw?.time !== undefined && String(raw.time) !== String(fm['时间'] || ''))
      || (raw?.confidence !== undefined
        && Math.round(numOr(raw.confidence, 0.7) * 100) !== Math.round(numOr(fm['可信度'], 0.7) * 100))
      || (raw?.importance !== undefined
        && importanceOf(raw.importance) !== importanceOf(fm['重要度'] || inferImportance(fm['影响'])))
      || (raw?.halfLife !== undefined
        && numOr(raw.halfLife, defaultHalfLife(type)) !== numOr(fm['半衰期'], defaultHalfLife(type)))
      || (raw?.supersedes !== undefined && String(raw.supersedes) !== String(fm['取代'] || ''))
      || (raw?.evidencePath !== undefined && String(raw.evidencePath) !== String(fm['证据'] || ''))
      || (raw?.evidenceAnchor !== undefined && String(raw.evidenceAnchor) !== String(fm['证据锚点'] || ''))
      || (raw?.status !== undefined && String(raw.status) !== String(fm['状态'] || ''))
      || (rawTags !== null && rawTags.join('\u0000') !== fmTags.join('\u0000'))
    if (changed) {
      return {
        ok: false,
        code: 'memory-immutable',
        error: '已批准的记忆不能原地改 —— 请另存为新版本（取代），通过后旧版自动撤销',
      }
    }
  }

  const evidencePath = raw.evidencePath !== undefined ? String(raw.evidencePath) : String(fm['证据'] || '')
  const evidenceErr = validateEvidencePath(evidencePath)
  if (evidenceErr) return { ok: false, error: evidenceErr }

  const id = String(fm['id'] || path.basename(rel, '.md'))
  const nextPinned = raw.pinned !== undefined ? boolOf(raw.pinned, false) : boolOf(fm['钉住'], false)
  if (String(fm['状态'] || '有效') === '有效' && nextPinned && !boolOf(fm['钉住'], false)
    && scanEntries().filter((r) => r.status === '有效' && r.pinned && r.file !== rel).length >= MEMORY_CORE_LIMIT) {
    return { ok: false, code: 'core-limit', error: `核心最多 ${MEMORY_CORE_LIMIT} 条，先取消一条再钉` }
  }
  const text = renderEntry({
    type,
    claim,
    evidence,
    source,
    why,
    confidence: clamp(Math.round(numOr(raw.confidence !== undefined ? raw.confidence : fm['可信度'], 0.7) * 100) / 100, 0, 1),
    importance: raw.importance !== undefined ? importanceOf(raw.importance) : importanceOf(fm['重要度'] || inferImportance(fm['影响'])),
    time: String(raw.time !== undefined ? raw.time : (fm['时间'] || localIso(new Date()))),
    project: project.value,
    scope: String(raw.scope !== undefined ? raw.scope : (fm['适用范围'] || '')),
    status: String(raw.status !== undefined && (MEMORY_STATUSES as readonly string[]).includes(String(raw.status))
      ? raw.status : (fm['状态'] || '有效')),
    review: String(raw.review !== undefined ? raw.review : (fm['复核'] || '')),
    halfLife: numOr(raw.halfLife !== undefined ? raw.halfLife : fm['半衰期'], defaultHalfLife(type)),
    pinned: nextPinned,
    weight: weightOf(raw.weight !== undefined ? raw.weight : fm['召回权重']),
    supersedes: String(raw.supersedes !== undefined ? raw.supersedes : (fm['取代'] || '')),
    code: String(raw.code !== undefined ? raw.code : (fm['编号'] || '')),
    evidencePath,
    evidenceAnchor: String(raw.evidenceAnchor !== undefined ? raw.evidenceAnchor : (fm['证据锚点'] || '')),
    approvalNote: String(raw.approvalNote !== undefined ? raw.approvalNote : (fm['审批备注'] || '')),
    approvalTime: String(raw.approvalTime !== undefined ? raw.approvalTime : (fm['审批时间'] || '')),
    rejectReason: String(raw.rejectReason !== undefined ? raw.rejectReason : (fm['驳回原因'] || '')),
    tags: Array.isArray(raw.tags) ? raw.tags.map((x) => String(x)).filter(Boolean)
      : (Array.isArray(fm['tags']) ? fm['tags'].map((x: any) => String(x)) : []),
  }, id)
  try {
    atomicWrite(full, text)
  } catch (e: any) {
    return { ok: false, error: `写入失败：${e?.message || e}` }
  }
  return {
    ok: true,
    file: rel,
    id,
    claim,
    ...(project.note ? { projectNote: project.note } : {}),
    ...(project.unknown ? { projectUnknown: true } : {}),
  }
}

/** 就地替换/插入 frontmatter 行；**不动正文一个字** */
function patchFrontmatter(src: string, updates: Record<string, string>): string {
  let next = String(src || '')
  for (const [k, v] of Object.entries(updates)) {
    const re = new RegExp(`^${escapeRegExp(k)}:.*$`, 'm')
    if (re.test(next)) {
      next = next.replace(re, () => `${k}: ${v}`)
    } else {
      const m = [...next.matchAll(/^---\s*$/gm)]
      if (m.length < 2) throw new Error('这条没有 frontmatter —— 不敢乱插，请手工修')
      const at = m[0].index! + m[0][0].length
      next = next.slice(0, at) + `\n${k}: ${v}` + next.slice(at)
    }
  }
  return next
}

function writeStatus(
  file: string, status: string, note: string,
  extra: Record<string, string> = {}, rejectReason = '',
): MemoryWriteResult {
  const gate = readMemory(file, 200000, '', { record: false })
  if (!gate.ok) return { ok: false, error: gate.error || '读不到这一条' }
  const rel = String(file || '').trim().replace(/\\/g, '/')
  const full = path.resolve(path.join(getDataDir(), rel))
  const root = path.resolve(memoryDir())
  if (!full.startsWith(root + path.sep)) return { ok: false, error: '路径逃出了 memory/（拒绝）' }
  const src = String(gate.text || '')
  const updates: Record<string, string> = { 状态: status, ...extra }
  // 审批留痕（2026-11-29 · 记忆重制 C4）：通过与驳回都记时间；
  // 备注只在有内容时覆盖，避免“改个状态把上一次理由抹掉”。
  if (status === '有效' || status === '已撤销') {
    updates['审批时间'] = new Date().toISOString()
    if (status === '已撤销') {
      const reason = normalizeRejectReason(rejectReason) || inferRejectReason(note)
      updates['驳回原因'] = reason
      updates['审批备注'] = note || reason
    } else {
      updates['驳回原因'] = ''
      if (note) updates['审批备注'] = note
    }
  }
  let next = ''
  try {
    next = patchFrontmatter(src, updates)
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
  if (next === src) return { ok: true, file: rel } // 幂等
  try {
    atomicWrite(full, next)
  } catch (e: any) {
    return { ok: false, error: `写入失败：${e?.message || e}` }
  }
  return { ok: true, file: rel }
}

/**
 * 撤销 / 恢复 / 通过一条记忆（REV-015：得能标记"这条后来被推翻了"）。
 *
 * ⚠ **撤销≠删除**：文件不动，只改 frontmatter 的 `状态`。
 * ⚠ 通过一条带 `取代` 的记忆时，被取代的那条一并标「已撤销 + 被取代」，不删除。
 */
export function setMemoryStatus(file: string, status: string, reason = '', rejectReason = ''): MemoryWriteResult {
  const st = String(status || '').trim()
  if (!(MEMORY_STATUSES as readonly string[]).includes(st)) {
    return { ok: false, error: `状态只能是：${MEMORY_STATUSES.join(' / ')}` }
  }
  const note = String(reason || '').replace(/\s*\r?\n\s*/g, ' ').trim()
  if (st === '有效') {
    const gate = readMemory(file, 200000, '', { record: false })
    if (!gate.ok) return { ok: false, error: gate.error || '读不到这一条' }
    const parsed = parseFrontmatter(String(gate.text || ''))
    const curStatus = String(parsed.fm['状态'] || '有效')
    if (curStatus !== '有效' && boolOf(parsed.fm['钉住'], false)
      && scanEntries().filter((r) => r.status === '有效' && r.pinned).length >= MEMORY_CORE_LIMIT) {
      return { ok: false, code: 'core-limit', error: `核心最多 ${MEMORY_CORE_LIMIT} 条，先取消一条再通过这条常读` }
    }
  }
  const reject = st === '已撤销'
    ? (normalizeRejectReason(rejectReason) || inferRejectReason(note))
    : ''
  const res = writeStatus(file, st, note, {}, reject)
  if (!res.ok) return res

  if (st === '有效') {
    try {
      const gate = readMemory(file, 200000)
      if (gate.ok) {
        const { fm } = parseFrontmatter(String(gate.text || ''))
        const oldId = String(fm['取代'] || '')
        const newId = String(fm['id'] || '')
        if (oldId && newId) {
          const old = scanEntries().find((r) => r.id === oldId && r.file !== String(file).replace(/\\/g, '/'))
          if (old && old.status !== '已撤销') {
            writeStatus(old.file, '已撤销', '被新记忆取代', { 被取代: newId }, '重复')
          }
        }
      }
    } catch { /* 取代链修不上不影响本条通过；memoryCheck 会报 */ }
  }
  return res
}

// ── 批量改字段（2026-11-20）────────────────────────────────────────────
// 暮雨：「强化记忆条目可筛选性和批量编辑性（如按项目分类、全局类）」。
// 只改 frontmatter 的**分类/标签/参数**，一个字都不碰 `## 记忆` / `## 证据` 正文；
// 也不改状态（通过/驳回走 memorySetStatus，语义分开）。
export interface MemoryBatchPatch {
  type?: string
  /** 空串 = 改成通用 / 全局 */
  project?: string
  scope?: string
  /** 空数组 = 清空标签 */
  tags?: string[]
  importance?: number
  confidence?: number
  pinned?: boolean
}

export interface MemoryBatchResult {
  ok: boolean
  updated: number
  failed: Array<{ file: string; error: string }>
  error?: string
  /** 项目字段被归一（显示名 → id）时的说明；同时给界面提示用 */
  projectNote?: string
  projectUnknown?: boolean
}

export function batchUpdateMemory(files: string[], raw: MemoryBatchPatch = {}): MemoryBatchResult {
  const list = (Array.isArray(files) ? files : []).map((f) => String(f || '').trim()).filter(Boolean)
  if (!list.length) return { ok: false, updated: 0, failed: [], error: '没选条目' }
  if (list.length > 500) return { ok: false, updated: 0, failed: [], error: '一次最多改 500 条' }
  const keys: Array<keyof MemoryBatchPatch> = ['type', 'project', 'scope', 'tags', 'importance', 'confidence', 'pinned']
  if (!keys.some((k) => raw[k] !== undefined)) {
    return { ok: false, updated: 0, failed: [], error: '没有要改的字段' }
  }

  const root = path.resolve(memoryDir())
  // 2026-11-29：批量改项目也走同一归一（「方寸」→ fangcun-base）
  const canonicalProject = raw.project !== undefined
    ? canonicalMemoryProject(String(raw.project))
    : { value: '' }
  const failed: Array<{ file: string; error: string }> = []
  let updated = 0
  if (raw.pinned === true) {
    const current = scanEntries()
    const pick = new Set(list.map((f) => String(f).replace(/\\/g, '/')))
    const effectivePinned = current.filter((r) => r.status === '有效' && r.pinned && !pick.has(String(r.file).replace(/\\/g, '/')))
    const selectedEffective = list.filter((f) => {
      const r = current.find((x) => String(x.file).replace(/\\/g, '/') === String(f).replace(/\\/g, '/'))
      return r && r.status === '有效'
    }).length
    if (effectivePinned.length + selectedEffective > MEMORY_CORE_LIMIT) {
      return {
        ok: false, updated: 0, failed: [],
        error: `核心最多 ${MEMORY_CORE_LIMIT} 条：现在已有 ${effectivePinned.length} 条常读，选中里有 ${selectedEffective} 条有效条目`,
      }
    }
  }
  for (const file of list) {
    const gate = readMemory(file, 200000, '', { record: false })
    if (!gate.ok) { failed.push({ file, error: gate.error || '读不到' }); continue }
    const rel = String(file).replace(/\\/g, '/')
    const full = path.resolve(path.join(getDataDir(), rel))
    if (!full.startsWith(root + path.sep)) { failed.push({ file, error: '路径逃出了 memory/（拒绝）' }); continue }
    const updates: Record<string, string> = {}
    if (raw.type !== undefined) {
      const t = normType(raw.type)
      if (!t) { failed.push({ file, error: `类型必须是：${MEMORY_TYPES.join(' / ')}` }); continue }
      updates['类型'] = t
    }
    if (raw.project !== undefined) updates['项目'] = canonicalProject.value
    if (raw.scope !== undefined) updates['适用范围'] = oneLine(raw.scope)
    if (raw.tags !== undefined) {
      const tags = (Array.isArray(raw.tags) ? raw.tags : []).map((x) => String(x).trim()).filter(Boolean)
      updates.tags = tags.length ? `[${tags.map((t) => `'${t.replace(/'/g, "''")}'`).join(', ')}]` : '[]'
    }
    if (raw.importance !== undefined) updates['重要度'] = String(importanceOf(raw.importance))
    if (raw.confidence !== undefined) {
      const n = Number(raw.confidence)
      if (!Number.isFinite(n)) { failed.push({ file, error: '可信度不是数字' }); continue }
      updates['可信度'] = String(clamp(Math.round(n * 100) / 100, 0, 1))
    }
    if (raw.pinned !== undefined) updates['钉住'] = raw.pinned ? 'true' : 'false'
    try {
      const next = patchFrontmatter(String(gate.text || ''), updates)
      if (next !== gate.text) atomicWrite(full, next)
      updated++
    } catch (e: any) {
      failed.push({ file, error: String(e?.message || e) })
    }
  }
  return {
    ok: failed.length === 0,
    updated,
    failed,
    error: failed.length ? `${failed.length} 条没改成：${failed[0].error}` : undefined,
    ...(raw.project !== undefined && canonicalProject.note ? { projectNote: canonicalProject.note } : {}),
    ...(raw.project !== undefined && canonicalProject.unknown ? { projectUnknown: true } : {}),
  }
}

// ── 导入 / 一键整理（2026-11-20 问卷 M5 A + M1 B）────────────────────────
//
// 两条硬规矩：
//   ① 导入与模型整理都只落 `待审批`，不直接生效；用户点通过才算数。
//   ② 每一条都必须带来源；重复默认跳过，不覆盖已有记忆。
//
// ⚠ 一键整理只在用户配置了模型时工作（BYOK，不内置默认端点）。没配就如实报错，
//   不拿规则拼一段假“AI 总结”糊弄。

export interface MemoryImportInput {
  text?: string
  format?: string
  source?: string
  project?: string
  type?: string
}

export interface MemoryImportResult {
  ok: boolean
  error?: string
  imported: number
  skipped: number
  errors: string[]
  files: string[]
}

function asTags(v: any): string[] {
  if (Array.isArray(v)) return v.map((x) => oneLine(x)).filter(Boolean)
  if (typeof v === 'string') return v.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
  return []
}

function jsonImportEntries(text: string): any[] {
  const raw = JSON.parse(text)
  if (Array.isArray(raw)) return raw
  if (raw && Array.isArray(raw.memories)) return raw.memories
  if (raw && Array.isArray(raw.items)) return raw.items
  if (raw && Array.isArray(raw.data)) return raw.data
  if (raw && typeof raw === 'object') return [raw]
  return []
}

function importItemToInput(item: any, fallback: { source: string; project: string; type: string }): MemoryInput {
  const claim = oneLine(item?.claim ?? item?.title ?? item?.['记忆'] ?? item?.['一句话'])
  const evidence = String(item?.evidence ?? item?.body ?? item?.['证据'] ?? item?.['原文'] ?? '').trim()
  const source = oneLine(item?.source ?? item?.['来源'] ?? fallback.source)
  const why = oneLine(item?.why ?? item?.['为什么值得记'] ?? item?.['不记会怎样'] ?? '')
  const type = normType(String(item?.type ?? item?.['类型'] ?? fallback.type)) || '教训'
  return {
    type,
    claim,
    evidence,
    source,
    why,
    confidence: numOr(item?.confidence ?? item?.['可信度'], 0.7),
    importance: importanceOf(item?.importance ?? item?.['重要度']),
    project: oneLine(item?.project ?? item?.['项目'] ?? fallback.project),
    tags: asTags(item?.tags),
    evidencePath: String(item?.evidencePath ?? item?.['证据路径'] ?? '').trim() || undefined,
  }
}

function markdownImportEntry(text: string, fallback: { source: string; project: string; type: string }): { input?: MemoryInput; error?: string } {
  const { fm, body } = parseFrontmatter(text)
  const claim = oneLine(section(body, '记忆') || section(body, '一句话') || fm['claim'] || fm['标题'])
  const evidence = String(
    lastSection(body, '证据') || lastSection(body, '原文') || fm['证据'] || fm['原文'] || ''
  ).trim()
  const source = oneLine(fm['来源'] || fm['source'] || fallback.source)
  const why = oneLine(fm['为什么值得记'] || fm['why'] || fm['不记会怎样'] || '')
  const type = normType(String(fm['类型'] || fm['type'] || fallback.type)) || '教训'
  if (!claim) return { error: 'Markdown 里没找到「## 记忆」或「## 一句话」' }
  if (!evidence) return { error: 'Markdown 里没找到「## 证据」或「## 原文」' }
  if (!source) return { error: 'Markdown 没有来源（frontmatter 的「来源」，或导入框里的来源）' }
  return {
    input: {
      type,
      claim,
      evidence,
      source,
      why,
      confidence: numOr(fm['可信度'] ?? fm['confidence'], 0.7),
      importance: importanceOf(fm['重要度'] ?? fm['importance']),
      project: oneLine(fm['项目'] ?? fm['project'] ?? fallback.project),
      tags: asTags(fm['tags']),
      evidencePath: String(fm['证据'] ?? fm['evidencePath'] ?? '').trim() || undefined,
    },
  }
}

/** 手动导入：JSON 数组 / 一条 v2 Markdown；全部落待审批，重复跳过 */
export function importMemories(raw: MemoryImportInput): MemoryImportResult {
  const text = String(raw?.text || '').trim()
  const empty: MemoryImportResult = { ok: false, imported: 0, skipped: 0, errors: [], files: [] }
  if (!text) return { ...empty, error: '导入内容为空' }
  const fallback = {
    source: String(raw?.source || '').trim(),
    project: String(raw?.project || '').trim(),
    type: String(raw?.type || '教训').trim(),
  }
  const format = String(raw?.format || 'auto')
  const entries: MemoryInput[] = []
  const errors: string[] = []
  const looksJson = text.startsWith('[') || text.startsWith('{')
  try {
    if (format === 'json' || (format === 'auto' && looksJson)) {
      const arr = jsonImportEntries(text)
      if (!arr.length) return { ...empty, error: 'JSON 里没有可导入的记忆条目' }
      for (const item of arr) entries.push(importItemToInput(item, fallback))
    } else {
      const one = markdownImportEntry(text, fallback)
      if (one.error) errors.push(one.error)
      if (one.input) entries.push(one.input)
    }
  } catch (e: any) {
    return { ...empty, error: 'JSON 解析失败：' + String(e?.message || e) }
  }
  if (!entries.length) {
    return { ...empty, errors, error: errors[0] || '没解析出可导入的记忆' }
  }
  let imported = 0
  let skipped = 0
  const files: string[] = []
  entries.forEach((input, i) => {
    const r = createMemory(input, { pending: true })
    if (r.ok) {
      imported++
      if (r.file) files.push(r.file)
    } else {
      skipped++
      errors.push(`第 ${i + 1} 条：${r.error || '写入失败'}`)
    }
  })
  if (imported) {
    try { rebuildIndex() } catch { /* 索引失败不影响已写入 */ }
  }
  return {
    ok: imported > 0,
    imported,
    skipped,
    errors,
    files,
    error: imported ? undefined : (errors[0] || '一条都没导入'),
  }
}

export interface MemorySource {
  id: string
  project: string
  title: string
  text: string
}

/** 从最近日志 + 已完成/驳回任务里取候选（每条截断，避免把整本日志塞进提示词） */
export function collectMemorySources(project = '', limit = 24): MemorySource[] {
  const out: MemorySource[] = []
  const logs = listLogs(project ? { project } : undefined)
  for (const l of logs) {
    if (out.length >= Math.ceil(limit * 0.7)) break
    const text = [l.title, l.content, l.nextSteps ? '下一步：' + l.nextSteps : '']
      .filter(Boolean).join('\n').slice(0, 1600)
    if (!text.trim()) continue
    out.push({ id: 'log:' + l.id, project: l.project || '', title: l.title || '未命名日志', text })
  }
  for (const t of loadTasks('all')) {
    if (out.length >= limit) break
    const fm: any = (t as any).fm || {}
    const st = String(fm.status || '')
    if (st !== '完成' && st !== '驳回') continue
    if (project && String(fm.project || '') !== project) continue
    const text = [fm.title, '状态：' + st, (t as any).body, fm.result_log]
      .filter(Boolean).join('\n').slice(0, 1600)
    if (!text.trim()) continue
    out.push({ id: 'task:' + (t as any).id, project: String(fm.project || ''), title: String(fm.title || '未命名任务'), text })
  }
  return out
}

export interface MemoryOrganizeInput {
  project?: string
  limit?: number
}

export interface MemoryOrganizeDeps {
  /** 测试注入来源；默认 collectMemorySources */
  sources?: MemorySource[]
}

export interface MemoryOrganizeResult {
  ok: boolean
  error?: string
  mode: 'handoff'
  prompt: string
  sources: MemorySource[]
  count: number
  /** 包里带上的已有有效记忆条数（防止 DSH 重写一遍） */
  existing: number
  /** 待审批条数（别人已经提过，别再提） */
  pending: number
  /** 已撤销反例条数（写前清单；最多 60） */
  revoked: number
  /** 体检发现（重复 / 取代链 / 空证据等），只读 */
  issues: string[]
  /** 疑似重复组数（只提示，合并仍需用户在界面上点） */
  merges: number
}

/**
 * 一键整理（2026-11-20 13:40 暮雨：全走 DSH，方寸逐步取消内置 key）。
 *
 * **不调模型、不写盘**：只把候选来源拼成一份给 DSH 的整理包，由 DSH agent
 * 用 `memory_write` 逐条起草（只能落「待审批」），用户再审批。
 * 这样方寸不需要任何 API Key，也不会出现“模型抽错还自信”的静默写入。
 *
 * 2026-12-01 补：整理包以前**只带日志/卡**，DSH 看不到已有记忆，于是整理出来的
 * 新条目经常和旧条目撞车。现在一并带上「已有有效记忆 / 待审批 / 体检发现 / 重复组」，
 * 并要求 DSH 写之前先对比；确需更新只能用 `supersedes` 写替代，不许静默重复。
 */
export function organizeMemories(
  input: MemoryOrganizeInput = {},
  deps: MemoryOrganizeDeps = {}
): MemoryOrganizeResult {
  const sources = (deps.sources || collectMemorySources(input.project || '', input.limit || 24)).slice(0, 24)
  if (!sources.length) {
    return {
      ok: false, mode: 'handoff', prompt: '', sources: [], count: 0,
      existing: 0, pending: 0, revoked: 0, issues: [], merges: 0,
      error: '最近没有可整理的日志或已完成任务',
    }
  }
  // 已有记忆是“对照物”，不是候选来源：只给 id + 一句话 + 类型/作用域，不带证据。
  const all = scanEntries()
  const live = all.filter((r) => r.status === '有效' && !r.legacy)
  const pending = all.filter((r) => r.status === '待审批')
  const shownLive = live.slice(0, 60)
  const shownPending = pending.slice(0, 20)
  const revokedRows = revokedRejectList(60)
  let issues: string[] = []
  let merges = 0
  try {
    const chk = memoryCheck()
    issues = (chk.issues || []).slice(0, 12)
    merges = mergeCandidates().clusters.length
  } catch { /* 体检失败不该让整理包生成不了 */ }
  const one = (r: any): string => `- [${r.id}] ${r.type || '—'} · ${String(r.scopeV3 || r.scope || '—').trim() || '—'}：${r.claim}`
  const prompt = [
    '你是 DSH 里的方寸记忆整理助手。任务：从下面候选来源里提炼记忆，并逐条调用方寸 MCP 的 memory_write 写入。',
    '',
    '触发白名单：只在事故 / 被驳回 / 用户明确纠偏 / 用户立规矩或偏好 / 踩到真坑 / 用户说“记住”后提候选；普通任务完成不提，没有事件就回答“没有事件，不记”。',
    '',
    '硬规矩（违反任何一条就不要写）：',
    '1. 每条只能落「待审批」；memory_write 会强制 pending，不许绕过。',
    '2. source 必须逐字等于下面某个 [source] 的 id；找不到来源的不要写。',
    '3. claim 是 1–2 句、能单独读懂的索引句（≤120 字）；evidence 从候选原文逐字摘录，不许编。',
    '4. 每条必须写 `why`（为什么值得记 / 不记会怎样）；答不出就不许写。最多 8 条；重复的、证据不足的、不确定的不要写；不要修改已有记忆、不要写盘。',
    '5. 写之前先对比「已有记忆」：同一件事已经有 → **不要写**；确需更新 → 用 `supersedes: <旧 id>` 写一条替代（仍落待审批），并说明旧条哪里不准。',
    '6. 先看下方“已撤销反例清单”和驳回原因规则：命中驳回规则、与已有/已撤销条目相似、或缺证据/来源/why 的写入会被硬拒并返回原驳回理由，不要换说法重提。',
    '7. “已有记忆 / 待审批 / 已撤销 / 体检发现”不是候选来源，不要拿它们再写一遍。',
    '8. AI 不能自己钉核心：不要传 pinned:true（会被拒）；只能建议用户去记忆页钉住。',
    '7. 写完后报告：写了哪些（claim + source）、跳过了哪些、为什么。',
    '',
    'memory_write 的字段：claim / evidence / source / why（必填）/ type（事故|教训|纪律|决定|偏好|事实）/ confidence（0.6–0.8）/ importance（1–5）/ project / tags / supersedes（可选，旧条目 id）。',
    '',
    `## 已有记忆（${live.length} 条有效${live.length > shownLive.length ? `，这里列前 ${shownLive.length} 条` : ''}；先对比，别再写一遍）`,
    ...(shownLive.length ? shownLive.map(one) : ['（还没有有效记忆）']),
    '',
    `## 待审批（${pending.length} 条${pending.length > shownPending.length ? `，这里列前 ${shownPending.length} 条` : ''}；已经有人提过，不要重复提）`,
    ...(shownPending.length ? shownPending.map(one) : ['（没有待审批）']),
    '',
    `## 已撤销反例清单（${revokedRows.length} 条，最多 60；写前必看：原句 + 原驳回理由）`,
    ...(revokedRows.length
      ? revokedRows.map((r) => `- [${r.id}]（${r.rejectReason}）${r.claim} —— 驳回理由：${r.rejectNote || r.rejectReason}`)
      : ['（还没有已撤销条目）']),
    '',
    '## 驳回原因规则（写入口先过规则，再过与有效/已撤销条目的相似度）',
    ...rejectRuleTable().map((r) => `- ${r.reason}：${r.rule}（${r.hint}）`),
    '',
    `## 体检发现（只读，不替你改；重复 ${merges} 组）`,
    ...(issues.length ? issues.map((x) => `- ${x}`) : ['（体检没有发现异常）']),
    '',
    '## 候选来源（从这里提炼新记忆）',
    ...sources.map((s) => `\n[source: ${s.id}] 项目: ${s.project || '跨项目'} 标题: ${s.title}\n${s.text}`),
  ].join('\n')
  return {
    ok: true, mode: 'handoff', prompt, sources, count: sources.length,
    existing: live.length, pending: pending.length, revoked: revokedRows.length, issues, merges,
  }
}

// ── 记忆巡检（2026-12-01 · 11-29 第 7 条后半）──────────────────────────────
//
// 两件事都是只读：弱相关只提示“这两条像”，不合并；疑似复发只对**新事故**提示
// “旧教训可能没被遵守”，不阻断、不自动改状态。合并/撤销仍然只能由用户点。

function watchEntryOf(r: any): WatchEntry {
  return {
    id: String(r.id || ''),
    file: String(r.file || ''),
    kind: String(r.type || ''),
    claim: String(r.claim || ''),
    scope: String(r.scopeV3 || r.scope || 'world'),
    project: String(r.project || ''),
    tags: Array.isArray(r.tags) ? r.tags.map((t: any) => String(t || '')) : [],
    importance: Number(r.importance || 0),
    status: String(r.status || ''),
  }
}

/** 内容指纹（FNV-1a 32 位）：只用来判断“这批条目和上次算过的完全一样吗”，不是安全哈希 */
function entriesDigest(parts: string[]): string {
  let h = 0x811c9dc5
  const s = parts.join('\u0001')
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36) + ':' + parts.length
}

/**
 * 2026-12-23 卡顿修复：弱相关 / 合并候选都是全库两两比较（O(n²) 分词比较），
 * 有效记忆涨到几百条后一次 370ms+，而记忆页每次搜索/审批后都会重拉两遍 → 整页卡死。
 * 结果只取决于条目内容：按内容指纹缓存，条目没变直接复用（扫描本身 8ms 级）。
 */
let _watchWeakCache: { key: string; weak: WeakPair[] } | null = null
let _mergeCandCache: { key: string; clusters: MemoryMergeCandidate[] } | null = null

/**
 * 读一遍巡检结果。
 * `file` 非空时额外算这一条的「疑似复发」；空时只算全库弱相关。
 */
export function memoryWatch(file = ''): { ok: boolean; weak: WeakPair[]; recurrence: RecurrenceHit[] } {
  try {
    const rows = scanEntries().map(watchEntryOf)
    const live = rows.filter((r) => r.status === '有效')
    const key = String(file || '').trim()
    const target = key ? rows.find((r) => r.file === key || r.id === key) || null : null
    const liveKey = entriesDigest(live.map((r) =>
      [r.id, r.kind, r.claim, r.scope, r.status, (r.tags || []).join(','), r.importance].join('\t')))
    let weak: WeakPair[]
    if (_watchWeakCache && _watchWeakCache.key === liveKey) {
      weak = _watchWeakCache.weak
    } else {
      weak = weakPairs(live)
      _watchWeakCache = { key: liveKey, weak }
    }
    return {
      ok: true,
      weak,
      recurrence: recurrenceOf(target, live),
    }
  } catch {
    return { ok: false, weak: [], recurrence: [] }
  }
}

// ── 合并有根（2026-11-25 · P16.3）────────────────────────────────────────
//
// 用户 2026-11-25 定：抄 dsh-memory 的「只许合并、不许新增」+「有根校验」。
// 这里的权力边界：**合并会撤销已批准的记忆**，所以只给界面（用户点「合并」），
// 不给 agent 开 MCP 写口 —— agent 不能替用户撤销一条已批准的记忆。

/** `memory/merged.jsonl`：每次合并追加一行（原文 id / 幸存者 / 合并句），不删文件 */
export function mergedJsonlPath(): string {
  return path.join(memoryDir(), 'merged.jsonl')
}

export interface MemoryMergeCandidate {
  ids: string[]
  claim: string
  scope: string
  kind: string
  /** 合并句对原句的 token 覆盖率（1 = 原句） */
  share: number
}

export interface MemoryMergeResult extends MemoryWriteResult {
  /** 被合并掉的 id（不含幸存者） */
  merged?: string[]
}

/**
 * 只读：算一遍「可能重复」的簇。有效条目、同类型 + 同作用域、覆盖比 ≥45%。
 * 不写盘、不改状态；界面拿它显示候选，用户点「合并」才走 mergeMemories。
 */
export function mergeCandidates(): { ok: boolean; clusters: MemoryMergeCandidate[]; error?: string } {
  try {
    const rows = scanEntries().filter((r) => r.status === '有效' && !r.legacy)
    const key = entriesDigest(rows.map((r) => [r.id, r.scopeV3, r.type, r.claim].join('\t')))
    if (_mergeCandCache && _mergeCandCache.key === key) {
      return { ok: true, clusters: _mergeCandCache.clusters }
    }
    const entries: MergeEntry[] = rows.map((r) => ({
      id: r.id, scope: r.scopeV3, kind: r.type, claim: r.claim, evidence: r.evidence,
    }))
    const plan = planMerges(entries)
    const clusters = plan.merges.map((m) => ({
      ids: m.ids, claim: m.claim, scope: m.scope, kind: m.kind, share: m.share,
    }))
    _mergeCandCache = { key, clusters }
    return { ok: true, clusters }
  } catch (e: any) {
    return { ok: false, clusters: [], error: String(e?.message || e) }
  }
}

/**
 * 合并一组重复条目：**保留最长的一句原话**（不生成新句子），其余标「已撤销 + 被合并」，
 * 合并记录追加进 `memory/merged.jsonl`。文件一个都不删。
 *
 * 拒绝条件（说清楚，不许静默）：不足 2 条 / id 不存在 / 不是有效 / 类型或作用域不同 /
 * 覆盖比不够 45%（不构成重复簇）/ 合并句没有根。
 */
export function mergeMemories(ids: string[], opts: { note?: string; manual?: boolean } = {}): MemoryMergeResult {
  const want = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean))]
  if (want.length < 2) return { ok: false, error: '合并至少要选两条' }

  const all = scanEntries()
  const picked = want.map((id) => all.find((r) => r.id === id))
  if (picked.some((r) => !r)) return { ok: false, error: '有 id 不存在（可能已被删或被合并）' }
  const rows = picked as MemoryEntry[]
  if (rows.some((r) => r.status !== '有效')) return { ok: false, error: '只能合并「有效」条目（待审批 / 已撤销不行）' }

  const kind = rows[0].type
  const scope = rows[0].scopeV3
  if (rows.some((r) => r.type !== kind || r.scopeV3 !== scope)) {
    return { ok: false, error: '只能合并同类型、同作用域的条目（不串味）' }
  }

  let survivor: MemoryEntry
  let planClaim = ''
  let planScope = scope
  let planKind = kind
  let planShare = 0
  if (opts.manual) {
    // 2026-11-27（用户拍板 C）：**人工合并**不要求 45% 字面簇 —— 用户自己看出重复就该能合。
    // 仍然只允许同类型、同作用域（上面已校验），幸存者取最长原句，不生成新句子。
    survivor = rows.slice().sort((a, b) => b.claim.length - a.claim.length)[0]
    planClaim = survivor.claim
    planScope = survivor.scopeV3
    planKind = survivor.type
  } else {
    const entries: MergeEntry[] = rows.map((r) => ({
      id: r.id, scope: r.scopeV3, kind: r.type, claim: r.claim, evidence: r.evidence,
    }))
    const cluster = clusterEntries(entries).find((c) => want.every((id) => c.ids.includes(id)))
    if (!cluster) return { ok: false, error: '这几条不构成重复簇（覆盖比不够 45%），拒绝合并' }
    const plan = mergeCluster(cluster)
    if (!plan) return { ok: false, error: '合并计划不成立（合并句没有根）' }
    survivor = rows.find((r) => r.claim === plan.claim)
      || rows.slice().sort((a, b) => b.claim.length - a.claim.length)[0]
    planClaim = plan.claim
    planScope = plan.scope
    planKind = plan.kind
    planShare = plan.share
  }
  const mergedIds = want.filter((id) => id !== survivor.id)
  const done: string[] = []
  for (const id of mergedIds) {
    const row = rows.find((r) => r.id === id)!
    const note = `被合并进 ${survivor.id}` + (opts.note ? `：${opts.note}` : '')
    const w = writeStatus(row.file, '已撤销', note, { 被合并: survivor.id }, '重复')
    if (!w.ok) {
      return {
        ok: false,
        file: survivor.file,
        id: survivor.id,
        merged: done,
        error: `已改 ${done.length} 条后失败：${w.error || '未知错误'}`,
      }
    }
    done.push(id)
  }

  try {
    fs.appendFileSync(mergedJsonlPath(), JSON.stringify({
      at: localIso(new Date()),
      ids: want,
      survivor: survivor.id,
      claim: planClaim,
      scope: planScope,
      kind: planKind,
      share: planShare,
      manual: opts.manual === true,
      note: opts.note || '',
    }) + '\n', 'utf-8')
  } catch (e: any) {
    return {
      ok: false,
      file: survivor.file,
      id: survivor.id,
      merged: done,
      error: `状态已改，但 merged.jsonl 没写成：${e?.message || e}`,
    }
  }

  return { ok: true, file: survivor.file, id: survivor.id, claim: survivor.claim, merged: mergedIds }
}

// ── 待审批收件箱 / 待复核 / 存量清理（2026-12-26）────────────────────

export function memoryPendingInbox(): {
  ok: boolean
  total: number
  safeCount: number
  items: MemoryEntry[]
} {
  const rows = scanEntries()
  const items = rows
    .filter((r) => r.status === '待审批')
    .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
    .map((r) => ({ ...r, ...pendingSafetyOf(r, rows) }))
  return { ok: true, total: items.length, safeCount: items.filter((x) => x.safe).length, items }
}

export const REVIEW_DAYS_DEFAULT = 180

/** 退场阈值（天，可调）：连续这么多天没有真使用 -> 待复核视图；不自动撤销。 */
export function reviewDays(): number {
  return prefInt('memoryReviewDays', REVIEW_DAYS_DEFAULT, 30, 3650)
}

function dateMs(raw: unknown): number | null {
  const s = String(raw || '').trim()
  if (!s) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  let t = NaN
  if (m) t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
  else t = Date.parse(s)
  return Number.isFinite(t) ? t : null
}

export function memoryReviewDue(nowIn = Date.now()): {
  ok: boolean
  days: number
  total: number
  due: number
  unknownDate: number
  items: Array<{
    id: string; file: string; claim: string; type: string; project: string
    time: string; review: string; lastUsedAt: string; ageDays: number | null
  }>
} {
  const now = Number.isFinite(Number(nowIn)) ? Number(nowIn) : Date.now()
  const days = reviewDays()
  let lastAt: Map<string, string> = new Map()
  try {
    lastAt = readMemoryUsage(Math.max(3650, days + 30), now, { recallOnly: true }).lastAt
  } catch { /* 没有 usage 计量就按时间/复核日算 */ }
  const rows = scanEntries().filter((r) => r.status === '有效' && !r.expired && !r.pinned)
  const items: Array<any> = []
  let unknown = 0
  for (const r of rows) {
    const lastUsedAt = String(lastAt.get(r.id) || '')
    const base = Math.max(
      dateMs(lastUsedAt) ?? -Infinity,
      dateMs(r.review) ?? -Infinity,
      dateMs(r.time) ?? -Infinity,
    )
    if (!Number.isFinite(base)) { unknown++; continue }
    const ageDays = Math.max(0, Math.floor((now - base) / 86400000))
    if (ageDays <= days) continue
    items.push({
      id: r.id, file: r.file, claim: r.claim, type: r.type, project: r.project,
      time: r.time, review: r.review, lastUsedAt, ageDays,
    })
  }
  items.sort((a, b) => Number(b.ageDays || 0) - Number(a.ageDays || 0))
  return {
    ok: true, days, total: rows.length, due: items.length, unknownDate: unknown, items,
  }
}

/** 一键续期：只写“复核”日期，不改状态；重新开始 180 天计时。 */
export function renewMemoryReview(file: string): MemoryWriteResult {
  const rel = String(file || '').trim().replace(/\\/g, '/')
  const full = path.resolve(path.join(getDataDir(), rel))
  const root = path.resolve(memoryDir())
  if (!rel.startsWith('memory/claims/') || !full.startsWith(root + path.sep)) {
    return { ok: false, error: '只能续期 memory/claims/ 下的记忆条目' }
  }
  const gate = readMemory(rel, 200000, '', { record: false })
  if (!gate.ok) return { ok: false, error: gate.error || '读不到这一条' }
  const { fm } = parseFrontmatter(String(gate.text || ''))
  if (String(fm['状态'] || '') !== '有效') {
    return { ok: false, error: '只有有效条目才能续期（待审批请先通过，已撤销请恢复）' }
  }
  try {
    const next = patchFrontmatter(String(gate.text || ''), { 复核: localDate() })
    atomicWrite(full, next)
  } catch (e: any) {
    return { ok: false, error: '写不回：' + String((e && e.message) || e) }
  }
  return { ok: true, file: rel, id: String(fm['id'] || '') }
}

export function memoryCleanupLogPath(): string {
  return path.join(memoryDir(), 'cleanup.jsonl')
}

function cleanupBackupRoot(): string {
  return path.join(memoryDir(), '.cleanup-backup')
}

function cleanupEvents(): any[] {
  let raw = ''
  try { raw = fs.readFileSync(memoryCleanupLogPath(), 'utf-8') } catch { return [] }
  const out: any[] = []
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (!t) continue
    try { out.push(JSON.parse(t)) } catch { /* 坏行跳过 */ }
  }
  return out
}

function activeCleanupBatches(): any[] {
  const events = cleanupEvents()
  const undone = new Set(events.filter((e) => e.type === 'undo').map((e) => String(e.batchId || '')))
  return events
    .filter((e) => e.type === 'apply' && !undone.has(String(e.batchId || '')))
    .map((e) => ({
      batchId: e.batchId, at: e.at, group: e.group, count: e.count || 0,
      merged: Array.isArray(e.merged) ? e.merged.length : 0,
    }))
}

function cleanupEntries(rows: MemoryEntry[]): CleanupEntry[] {
  return rows.filter((r) => r.status === '有效').map((r) => ({
    id: r.id, file: r.file, claim: r.claim, type: r.type, project: r.project,
    scopeV3: r.scopeV3, evidence: r.evidence, source: r.source, why: r.why,
    pinned: r.pinned, importance: r.importance, confidence: r.confidence, time: r.time,
  }))
}

/** AI 盘点分组（派生文件，只含 id / 分簇 / 理由；claim 才是真相） */
export function cleanupPlanPath(): string {
  return path.join(memoryDir(), 'cleanup-plan.json')
}

function computeCleanupPlan(rows: MemoryEntry[]): { plan: CleanupPlan; source: 'ai-overlay' | 'rules' } {
  const effective = rows.filter((r) => r.status === '有效')
  let overlay: any = null
  try {
    const p = cleanupPlanPath()
    if (fs.existsSync(p)) overlay = JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch { /* 坏计划退回规则分组，不挡清理页 */ }
  if (!overlay || typeof overlay !== 'object' || !overlay.groups) {
    return { plan: buildCleanupPlan(cleanupEntries(rows)), source: 'rules' }
  }
  const byId = new Map(effective.map((r) => [r.id, r]))
  const used = new Set<string>()
  const itemOf = (r: MemoryEntry, reason: string) => ({
    id: r.id, file: r.file, claim: r.claim, type: r.type, project: r.project,
    pinned: r.pinned, reason,
  })
  const obvious: any[] = []
  const duplicate: any[] = []
  const keep: any[] = []
  const review: any[] = []
  const clusters: any[] = []
  const addList = (key: 'obvious' | 'keep' | 'review', target: any[]) => {
    const arr = Array.isArray(overlay.groups[key]) ? overlay.groups[key] : []
    for (const x of arr) {
      const id = String(x?.id || '').trim()
      const r = byId.get(id)
      if (!r || used.has(id)) continue
      used.add(id)
      const reason = String(x.reason || x.why || '').trim()
        || (key === 'obvious' ? '明显该撤' : key === 'keep' ? '保留' : '待核')
      target.push(itemOf(r, reason))
    }
  }
  addList('obvious', obvious)
  const dupArr = Array.isArray(overlay.groups.duplicate) ? overlay.groups.duplicate : []
  for (const c of dupArr) {
    const rawIds = Array.isArray(c?.ids) ? c.ids.map((x: any) => String(x || '').trim()) : []
    const ids = rawIds.filter((id: string) => id && byId.has(id) && !used.has(id))
    if (ids.length < 2) continue
    for (const id of ids) used.add(id)
    const claims = ids.map((id: string) => byId.get(id)!.claim)
    const why = String(c?.why || '同类型同作用域，语义重复').trim()
    clusters.push({ ids, claims, why })
    for (const id of ids) duplicate.push(itemOf(byId.get(id)!, why))
  }
  addList('keep', keep)
  addList('review', review)
  // 盘点文件之后新增 / 被盘点漏掉的条目：保守归待核（钉住或带 why 的归保留）
  for (const r of effective) {
    if (used.has(r.id)) continue
    used.add(r.id)
    const why = String(r.why || '').trim()
    if (r.pinned || (why && String(r.evidence || '').trim().length >= 20)) {
      keep.push(itemOf(r, r.pinned ? '你钉住的条目' : '带“为什么值得记”且证据充分'))
    } else {
      review.push(itemOf(r, '未在盘点分组中，保留待核'))
    }
  }
  const mk = (key: any, label: string, rule: string, items: any[], groupClusters: any[] = []) => ({
    key, label, rule, count: items.length, items, clusters: groupClusters,
  })
  return {
    source: 'ai-overlay',
    plan: {
      total: effective.length,
      groups: {
        obvious: mk('obvious', '明显该撤', '空泛/缺原文、测试占位、常识废话、一次性事件、已过时/已修复、错误结论（按规则命中，先看样例再确认）', obvious),
        duplicate: mk('duplicate', '重复可合并', '同类型、同作用域，句子覆盖度 ≥ 30% 的簇；合并保留最长原句，其余标已撤销并被合并，文件不删', duplicate, clusters),
        keep: mk('keep', '保留', '你钉住的条目，或带“为什么值得记”且证据充分的新条目；不动', keep),
        review: mk('review', '待核', '其余旧条目（尤其缺“为什么值得记”的）；先保留不动，等你逐条确认', review),
      },
    },
  }
}

export function memoryCleanupPlan(): CleanupPlan & {
  ok: boolean
  source: 'ai-overlay' | 'rules'
  effective: number
  revokedTotal: number
  appliedBatches: any[]
  rules: Array<{ reason: string; hint: string; rule: string }>
} {
  const rows = scanEntries()
  const computed = computeCleanupPlan(rows)
  return {
    ok: true,
    ...computed.plan,
    source: computed.source,
    effective: rows.filter((r) => r.status === '有效').length,
    revokedTotal: rows.filter((r) => r.status === '已撤销').length,
    appliedBatches: activeCleanupBatches(),
    rules: rejectRuleTable(),
  }
}

function mergeCleanupCluster(
  ids: string[], why: string, byId: Map<string, MemoryEntry>,
): { ok: boolean; error?: string; survivor?: string; merged: string[] } {
  const rows = ids.map((id) => byId.get(id)).filter((r): r is MemoryEntry => !!r)
  if (rows.length < 2 || rows.some((r) => r.status !== '有效')) {
    return { ok: false, error: '清理合并需要至少两条有效条目', merged: [] }
  }
  const survivor = rows.slice().sort((a, b) =>
    b.claim.length - a.claim.length
    || b.importance - a.importance
    || String(a.id).localeCompare(String(b.id)))[0]
  const merged: string[] = []
  const done: string[] = []
  for (const row of rows) {
    if (row.id === survivor.id) continue
    const w = writeStatus(row.file, '已撤销', `被合并进 ${survivor.id}（存量清理）`,
      { 被合并: survivor.id }, '重复')
    if (!w.ok) {
      return { ok: false, error: `合并失败：${w.error || '未知错误'}`, survivor: survivor.id, merged: done }
    }
    done.push(row.id)
  }
  try {
    fs.appendFileSync(mergedJsonlPath(), JSON.stringify({
      at: localIso(new Date()), ids: rows.map((r) => r.id), survivor: survivor.id,
      claim: survivor.claim, scope: survivor.scopeV3, kind: survivor.type,
      share: 0, manual: true, note: '存量清理：重复可合并' + (why ? `（${why}）` : ''),
    }) + '\n', 'utf-8')
  } catch (e: any) {
    return { ok: false, error: `状态已改，但 merged.jsonl 没写成：${e?.message || e}`, survivor: survivor.id, merged: done }
  }
  return { ok: true, survivor: survivor.id, merged: merged.concat(done) }
}

function backupFiles(batchId: string, files: string[]): { dir: string; names: string[] } {
  const dir = path.join(cleanupBackupRoot(), batchId)
  fs.mkdirSync(dir, { recursive: true })
  const names: string[] = []
  for (const rel of files) {
    const src = path.resolve(path.join(getDataDir(), rel))
    const root = path.resolve(memoryDir())
    if (!src.startsWith(root + path.sep) || !fs.existsSync(src)) continue
    const name = path.basename(src)
    fs.copyFileSync(src, path.join(dir, name))
    names.push(name)
  }
  const merged = mergedJsonlPath()
  if (fs.existsSync(merged)) fs.copyFileSync(merged, path.join(dir, '__merged.jsonl'))
  return { dir, names }
}

function restoreFiles(dir: string, names: string[], hadMerged: boolean): number {
  const claims = claimsDir()
  let n = 0
  for (const name of names) {
    const src = path.join(dir, name)
    if (!fs.existsSync(src)) continue
    fs.mkdirSync(claims, { recursive: true })
    fs.copyFileSync(src, path.join(claims, name))
    n++
  }
  const mergedBak = path.join(dir, '__merged.jsonl')
  if (hadMerged && fs.existsSync(mergedBak)) {
    fs.copyFileSync(mergedBak, mergedJsonlPath())
  } else if (!hadMerged && fs.existsSync(mergedJsonlPath())) {
    try { fs.unlinkSync(mergedJsonlPath()) } catch { /* ignore */ }
  }
  return n
}

function appendCleanupEvent(ev: any): void {
  const p = memoryCleanupLogPath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.appendFileSync(p, JSON.stringify(ev) + '\n', 'utf-8')
}

/**
 * 用户按组确认后执行：明显该撤 -> 逐条写已撤销；重复可合并 -> 逐簇人工合并。
 * 动前先整文件备份到 memory/.cleanup-backup/<batchId>/，可在界面一键回退。
 */
export function applyMemoryCleanup(group: string): {
  ok: boolean
  error?: string
  batchId?: string
  group?: string
  count?: number
  changed?: number
  merged?: string[]
  clusters?: number
} {
  const g = String(group || '').trim()
  if (g !== 'obvious' && g !== 'duplicate') {
    return { ok: false, error: '只有“明显该撤”和“重复可合并”两组需要确认动作；保留 / 待核不动' }
  }
  const rows = scanEntries()
  const effective = rows.filter((r) => r.status === '有效')
  const plan = computeCleanupPlan(effective).plan
  const pick = g === 'obvious' ? plan.groups.obvious.items : plan.groups.duplicate.items
  if (!pick.length) return { ok: false, error: g === 'obvious' ? '明显该撤这一组没有条目' : '重复可合并这一组没有条目' }
  const files = pick.map((x) => x.file)
  const batchId = 'clean-' + localIso(new Date()).replace(/[-:T+]/g, '').slice(0, 14) + '-' + Math.random().toString(36).slice(2, 6)
  const hadMerged = fs.existsSync(mergedJsonlPath())
  let backup: { dir: string; names: string[] }
  try {
    backup = backupFiles(batchId, files)
  } catch (e: any) {
    return { ok: false, error: '备份失败，未动任何一条：' + String((e && e.message) || e) }
  }
  const byId = new Map(rows.map((r) => [r.id, r]))
  let changed = 0
  const mergedIds: string[] = []
  if (g === 'obvious') {
    for (const it of pick) {
      const row = byId.get(it.id)
      if (!row || row.status !== '有效') continue
      const reject = cleanupRejectReason(it.reason)
      const w = writeStatus(row.file, '已撤销', `存量清理：明显该撤（${it.reason}）`, {}, reject)
      if (!w.ok) {
        restoreFiles(backup.dir, backup.names, hadMerged)
        try { rebuildIndex() } catch { /* ignore */ }
        return { ok: false, error: `第 ${changed + 1} 条撤销失败，已回退本批：${w.error || '未知错误'}` }
      }
      changed++
    }
  } else {
    for (const cluster of plan.groups.duplicate.clusters) {
      const r = mergeCleanupCluster(cluster.ids, cluster.why, byId)
      if (!r.ok) {
        restoreFiles(backup.dir, backup.names, hadMerged)
        try { rebuildIndex() } catch { /* ignore */ }
        return { ok: false, error: '合并失败，已回退本批：' + (r.error || '未知错误') }
      }
      mergedIds.push(...(r.merged || []))
      changed += (r.merged || []).length
    }
  }
  try {
    appendCleanupEvent({
      type: 'apply', batchId, at: localIso(new Date()), group: g,
      count: changed, files, backupDir: backup.dir, hadMerged,
      merged: mergedIds, clusters: g === 'duplicate' ? plan.groups.duplicate.clusters.length : 0,
    })
  } catch (e: any) {
    restoreFiles(backup.dir, backup.names, hadMerged)
    try { rebuildIndex() } catch { /* ignore */ }
    return { ok: false, error: '记录清理批次失败，已回退：' + String((e && e.message) || e) }
  }
  try { rebuildIndex() } catch { /* 索引失败不影响状态 */ }
  return {
    ok: true, batchId, group: g, count: changed, changed,
    merged: mergedIds,
    clusters: g === 'duplicate' ? plan.groups.duplicate.clusters.length : 0,
  }
}

export function undoMemoryCleanup(batchId: string): { ok: boolean; error?: string; restored?: number; batchId?: string } {
  const id = String(batchId || '').trim()
  if (!id) return { ok: false, error: '需要 batchId' }
  const events = cleanupEvents()
  const ev = events.find((e) => e.type === 'apply' && String(e.batchId || '') === id)
  if (!ev) return { ok: false, error: '找不到这个清理批次' }
  if (events.some((e) => e.type === 'undo' && String(e.batchId || '') === id)) {
    return { ok: false, error: '这个批次已经回退过了' }
  }
  const dir = String(ev.backupDir || path.join(cleanupBackupRoot(), id))
  if (!fs.existsSync(dir)) return { ok: false, error: '备份目录不在了，无法回退：' + dir }
  const names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort()
  if (!names.length) return { ok: false, error: '备份目录里没有记忆文件' }
  try {
    const restored = restoreFiles(dir, names, ev.hadMerged === true)
    appendCleanupEvent({ type: 'undo', batchId: id, at: localIso(new Date()), restored })
    try { rebuildIndex() } catch { /* ignore */ }
    return { ok: true, restored, batchId: id }
  } catch (e: any) {
    return { ok: false, error: '回退失败：' + String((e && e.message) || e) }
  }
}
