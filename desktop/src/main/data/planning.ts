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
import { getDataDir, getTaskDir, loadTasks, readProjectPaths } from './index'
import { listDecks, lockPathOf } from './questionnaires'
import { listLogs } from '../services/logs'
import { PROJECT_TEMPLATES } from '../../shared/projectTemplates'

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
  count: number
  error: string
}

export interface PlanningPlan {
  exists: boolean
  path: string
  relPath: string
  generatedAt: string
  approved: boolean
  approvedAt: string
  bytes: number
  excerpt: string
  sections: { key: string; title: string; chars: number; text: string }[]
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
}

function emptyProductAcceptance(): PlanningPlan['productAcceptance'] {
  return { present: false, machine: 0, human: 0, ok: false }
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
  kind: 'repo' | 'pack' | 'plan' | 'decisions' | 'exclusions' | 'memory' | 'lock' | 'legacy' | 'template'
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
  /** 模型补的软问题（`task-data/现状包/<project>.soft.json`）：未复核不许进卷（B1） */
  soft: PlanningSoft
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
    return { exists: false, path: file, relPath, generatedAt: '', approved: false, approvedAt: '', bytes: 0, excerpt: '', sections: [], productAcceptance: emptyProductAcceptance() }
  }
  const text = readText(file)
  const gm = />\s*生成于\s*([0-9-]{10}\s+[0-9:]+)/.exec(text)
  const am = /^>\s*批准[：:]\s*(.+)$/m.exec(text)
  const sections: { key: string; title: string; chars: number; text: string }[] = []
  for (const block of text.split(/\n(?=## )/)) {
    const m = /^##\s+(.+)$/m.exec(block)
    if (!m) continue
    const title = m[1].trim()
    // 正文：去掉标题行，压掉连续空行；单节最多 1200 字（页面只看骨架，原文点“看规划”）。
    const rawBody = block.replace(/^##\s+.+\r?\n?/, '').trim()
    const body = rawBody.replace(/\n{3,}/g, '\n\n').slice(0, 1200)
    sections.push({ key: title, title, chars: rawBody.length, text: body })
  }
  const excerpt = text.split('\n')
    .filter((l) => l.trim() && !l.trim().startsWith('#') && !l.trim().startsWith('>'))
    .slice(0, 3).join(' ').replace(/\s+/g, ' ').slice(0, 200)
  // 成品验收：必须有独立一节，且至少 3 条机检行为 + 2 条人检（截图/录屏/人工）。
  // 只认“这一节里逐行列出的”，不认正文里随口提一句“验收”。
  const pa = sections.find((s) => /成品验收|成品规格/.test(s.title))
  const paLines = pa ? pa.text.split('\n').map((l) => l.trim()).filter(Boolean) : []
  const machine = paLines.filter((l) => /机检|cmd\s*[:：]|num\s*[:：]/.test(l)).length
  const human = paLines.filter((l) => /人检|截图|录屏|人工/.test(l)).length
  const productAcceptance = { present: !!pa, machine, human, ok: !!pa && machine >= 3 && human >= 2 }
  return {
    exists: true, path: file, relPath,
    generatedAt: gm ? gm[1].trim() : '',
    approved: !!am,
    approvedAt: am ? am[1].trim() : '',
    bytes: Buffer.byteLength(text, 'utf8'),
    excerpt,
    sections,
    productAcceptance,
  }
}

/** 用户点“批准规划”：只写一行批准标记，不改规划正文 */
export function approvePlanningArtifact(project: string): { ok: boolean; approvedAt?: string; error?: string } {
  const file = path.join(getTaskDir(), '规划', `${project}.md`)
  if (!fs.existsSync(file)) return { ok: false, error: '规划文件不存在' }
  const plan = readPlan(project)
  // 已批准的旧文档不回头追认；新批准必须先过成品验收闸。
  if (plan.approved) return { ok: true, approvedAt: plan.approvedAt }
  if (!plan.productAcceptance.ok) {
    return {
      ok: false,
      error: '缺成品验收：规划文档要有“## 成品验收”一节，至少 3 条机检行为（cmd/num/可观察行为）+ 2 条人检（截图/录屏/人工勾选）；源码文本判据不能代替。',
    }
  }
  const text = readText(file)
  const old = /^>\s*批准[：:]\s*(.+)$/m.exec(text)
  if (old) return { ok: true, approvedAt: old[1].trim() }
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  const lines = text.split('\n')
  let idx = lines.findIndex((l) => l.startsWith('# '))
  if (idx < 0) idx = 0
  lines.splice(idx + 1, 0, '', `> 批准：${stamp}`)
  fs.writeFileSync(file, lines.join('\n'), 'utf8')
  return { ok: true, approvedAt: stamp }
}

function readSoft(project: string): PlanningSoft {
  const file = path.join(getTaskDir(), '现状包', `${project}.soft.json`)
  const relPath = `task-data/现状包/${project}.soft.json`
  const empty: PlanningSoft = { exists: false, path: file, relPath, reviewed: false, reviewedAt: '', count: 0, error: '' }
  if (!fs.existsSync(file)) return empty
  try {
    const data = JSON.parse(readText(file))
    const isArr = Array.isArray(data)
    const rows = isArr ? data : (data?.questions || data?.items || [])
    return {
      exists: true, path: file, relPath,
      reviewed: !isArr && data?.reviewed === true,
      reviewedAt: !isArr ? String(data?.reviewedAt || '') : '',
      count: Array.isArray(rows) ? rows.length : 0,
      error: '',
    }
  } catch (e: any) {
    return { ...empty, exists: true, error: e?.message || String(e) }
  }
}

/** 用户点“标记模型题已复核”：只改 soft.json 的 reviewed，不改题目内容 */
export function approveSoftQuestions(project: string): { ok: boolean; reviewedAt?: string; error?: string } {
  const file = path.join(getTaskDir(), '现状包', `${project}.soft.json`)
  if (!fs.existsSync(file)) return { ok: false, error: '模型题文件不存在' }
  let data: any
  try { data = JSON.parse(readText(file)) } catch (e: any) { return { ok: false, error: '模型题 JSON 读不了：' + (e?.message || e) } }
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  const out = Array.isArray(data)
    ? { reviewed: true, reviewedAt: stamp, questions: data }
    : { ...data, reviewed: true, reviewedAt: stamp }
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
  items.push(statAsset('decisions', '决定.md', path.join(taskDir, '决定.md'), 'task-data/决定.md'))
  items.push(statAsset('exclusions', '已排除.md', path.join(taskDir, '已排除.md'), 'task-data/已排除.md'))
  items.push(statAsset('memory', '项目记忆', path.join(dataRoot, 'memory', 'projects', project + '.md'), 'memory/projects/' + project + '.md'))
  // S-03：已套用的项目模板（`task-data/模板/<项目>/<模板>.md`）—— 只列真存在的，
  // 不把五套全列成“未生成”，那样资料页会多五条噪音。
  for (const t of PROJECT_TEMPLATES) {
    const p = path.join(taskDir, '模板', project, t.id + '.md')
    const a = statAsset('template', '模板 · ' + t.name, p, 'task-data/模板/' + project + '/' + t.id + '.md')
    if (a.exists) items.push(a)
  }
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

export function getPlanningOverview(rawProject: string): PlanningOverview {
  const project = String(rawProject || '').trim()
  const empty: PlanningOverview = {
    ok: false, error: '没有选中项目', project,
    pack: { exists: false, path: '', relPath: '', generatedAt: '', bytes: 0, excerpt: '' },
    plan: { exists: false, path: '', relPath: '', generatedAt: '', approved: false, approvedAt: '', bytes: 0, excerpt: '', sections: [], productAcceptance: emptyProductAcceptance() },
    soft: { exists: false, path: '', relPath: '', reviewed: false, reviewedAt: '', count: 0, error: '' },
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
    return {
      ok: true,
      project,
      pack: readPack(project),
      plan: readPlan(project),
      soft: readSoft(project),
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
