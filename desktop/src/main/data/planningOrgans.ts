/**
 * 新规划页的活器官读口（2026-12-23 收尾：从旧 planning.ts 拆出，旧规划审批链/旧总览/旧 roundQa 已物理退场）。
 *
 * 只回答新规划页真正还活着的东西：
 *   · 判定器（候选 / 怎么验）与 7 天收敛账；
 *   · 验收（任务卡 + 旧切片只读）、资源日历、项目配置、绿色决定、待验收卡；
 *   · 当前施工卡（带 [规划产物:项目] 标记的未结卡）。
 * 旧规划产物批准 / 否决 / 编辑 / 软问题复核 / 总览 / 多项目摘要都不在这里。
 * 不返回旧控制面，不读旧规划会话。
 */
import * as fs from 'fs'
import * as path from 'path'
import { getTaskDir, loadTasks } from './index'
import { readResourceCalendar } from './resourceCalendar'
import { readAcceptance, type AcceptanceEntry } from './acceptance'
import { readProjectConfig } from './projectTemplates'
import { specSummary, type SpecDoc, type SpecProposal } from './spec'
import { getPolicy, policyPath } from '../services/policies'
import { readContractFile, repoOfProject } from '../services/tripBoard'
import {
  computePlanJudge, computeConvergence, extractPlanCriteria,
  type PlanJudgeCard, type PlanJudgeResult, type ConvergenceResult,
} from '../../shared/planJudge'
import { isFrozenTask } from '../../shared/frozen'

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

export interface PlanningCurrentTask {
  exists: boolean
  id: string
  title: string
  status: string
  updated: string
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
    } catch { /* 坏行跳过 */ }
  }
  return out
}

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
  resourceCalendar: {
    exists: boolean
    path: string
    relPath: string
    ready: boolean
    members: { name: string; role: string; availability: string; note: string }[]
    bookings: { when: string; member: string; what: string; load: string }[]
    issues: string[]
  }
  acceptance: {
    exists: boolean
    path: string
    relPath: string
    sliceEntries: Record<string, AcceptanceEntry>
    cardEntries: Record<string, AcceptanceEntry>
  }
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
  /** 项目技术规范（Spec，已并回立项契约；2026-12-23）+ 待拍板提议 */
  spec: Omit<SpecDoc, 'text'> & { proposals: SpecProposal[] }
  /** 立项契约（项目宪法，只读展示；规范节在 spec 里） */
  contract: {
    exists: boolean
    path: string
    repo: string
    endState: string
    acceptLine: string
    notWant: string
    choice: string
  }
  /** 项目方针（只读展示） */
  policy: {
    exists: boolean
    path: string
    relPath: string
    mission: string
    goal: string
    scenario: string
    boundary: string
  }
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
    spec: { exists: false, ok: false, project, relPath: '', path: '', source: 'none', version: 0, updated: '', entries: [], outOfScope: [], proposals: [] },
    contract: { exists: false, path: '', repo: '', endState: '', acceptLine: '', notWant: '', choice: '' },
    policy: { exists: false, path: '', relPath: '', mission: '', goal: '', scenario: '', boundary: '' },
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
      spec: specSummary(project),
      contract: (() => {
        const repo = repoOfProject(project)
        const c = readContractFile(repo)
        return {
          exists: !!c.exists, path: repo ? path.join(repo, '立项契约.md') : '', repo,
          endState: String(c.endState || '').slice(0, 260),
          acceptLine: String(c.acceptLine || '').slice(0, 260),
          notWant: String(c.notWant || '').slice(0, 260),
          choice: String(c.choice || '').slice(0, 260),
        }
      })(),
      policy: (() => {
        const p = getPolicy(project)
        let file = ''
        try { file = policyPath(project) } catch { file = '' }
        return {
          exists: !!p,
          path: file,
          relPath: `policies/${project}.md`,
          mission: String(p?.mission || '').slice(0, 180),
          goal: String(p?.goal || '').slice(0, 180),
          scenario: String(p?.scenario || '').slice(0, 180),
          boundary: String(p?.boundary || '').slice(0, 260),
        }
      })(),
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
