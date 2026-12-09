/**
 * 「推荐执行」页的排序逻辑（纯函数，2026-12-06 · 卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）。
 *
 * 为什么单开一个纯函数文件：
 *   · 这一页的**全部判断**（先做哪张、为什么、还有多少没列）都在这一个函数里，
 *     界面只负责摆样子 —— Node 里能直接拿夹具断言，不靠"看截图觉得对"；
 *   · 用户 2026-12-06 拍板「判据是 AI 自检，不该用户读」，所以排序规则写在这里，
 *     不进界面文案，也不新增数据模型（输入就是 loadTasks / getBlockerChains / plansGet 的现成形状）。
 *
 * 排序口径（照抄 Linear My Issues 的焦点顺序，再按方寸自己的数据落）：
 *   ① 解阻塞 —— 某张卡挡着别人，先解它，后面才动得了（解锁越多越靠前）
 *   ② 等你拍板 —— 阶段卡「待裁决」：AI 提了，等你点头它才开工（人不点，它就永远停着）
 *   ③ 等你签收 —— 任务「待验收」：卡已经做完，你签收才算完
 *   ④ 待返工 —— 任务「驳回」：等 AI 返工，点开看驳回理由
 *   ⑤ 做了一半 —— 任务「进行中」：接着做，别开新的
 *   ⑥ 下一步 —— 任务「待办」：优先级高的先来
 *
 * ⚠ 两条反例（写成断言，失败即红）：
 *   · 「待验收」不许排到「解阻塞」前面 —— 那会把"签收"当成"最该干的活"；
 *   · 读不到数据时说「读不到」，**不许渲染成「没有等待 / 0 张」**。
 */

export type TodayKind = 'unblock' | 'decide' | 'verify' | 'rework' | 'doing' | 'next'

export interface TodayTask {
  id: string
  title?: string
  status?: string
  priority?: string
  project?: string | string[]
  updated?: string
}

export interface TodayChain {
  id: string
  title?: string
  status?: string
  blockedTasks?: Array<{ id?: string; title?: string; status?: string }>
}

export interface TodayFlag {
  id: string
  subject?: string
  kind?: string
  target?: string
  note?: string
  since?: string
  closed?: string
}

export interface TodayStage {
  id: string
  title?: string
  status?: string
  what?: string
}

export interface TodayPlan {
  file: string
  title?: string
  stages?: TodayStage[]
}

export interface TodayProject {
  id: string
  name?: string
}

export interface TodayInput {
  /** `loadTasks('active')` 的原样结果 */
  tasks?: TodayTask[]
  /** `getBlockerChains()` 的原样结果（只含未完成的阻塞源） */
  chains?: TodayChain[]
  /** `blockersOverview().flags` 的原样结果 */
  flags?: TodayFlag[]
  /** `plansGet().docs` 的原样结果 */
  plans?: TodayPlan[]
  projects?: TodayProject[]
  /** 本次点过「这次先不做」的 key（只在内存里，不写任何文件） */
  skipped?: string[]
  /** 注入时钟，断言里钉死"几天前" */
  now?: number
  /** 读数失败的那一格：有错误就明说，**不许当成 0** */
  errors?: { tasks?: string; blockers?: string; plans?: string }
}

export interface TodayCard {
  /** `task:<id>` / `stage:<file>::<id>` / `chain:<id>`，也是「这次先不做」的键 */
  key: string
  kind: TodayKind
  title: string
  project: string
  why: string
  tag: string
  /** 「上次动 3 天前」这类一句话；取不到就空着（不编） */
  ago: string
  taskId?: string
  planFile?: string
  stageId?: string
}

export interface TodayWaitRow {
  id: string
  subjectId: string
  subjectTitle: string
  targetTitle: string
  note: string
  next: string
  days: number | null
  /** 等谁说不清（没写 target）时界面要显示"没写等谁"，不许猜成某个人 */
  targetKnown: boolean
}

export interface TodayBrief {
  hero: TodayCard | null
  suggestions: TodayCard[]
  /** 没进「推荐先做 / 建议事项」的其余候选，展开「这次不看」时列 */
  rest: TodayCard[]
  waiting: { rows: TodayWaitRow[]; known: boolean }
  unseen: { todo: number; parked: number; laterStages: number }
  errors: { tasks?: string; blockers?: string; plans?: string }
  /** 全部读不到时界面给一句人话，不为空 */
  emptyText: string
}

const KIND_TAG: Record<TodayKind, string> = {
  unblock: '解锁',
  decide: '等你拍板',
  verify: '等你签收',
  rework: '待返工',
  doing: '进行中',
  next: '下一步',
}

const KIND_RANK: Record<TodayKind, number> = {
  unblock: 0,
  decide: 1,
  verify: 2,
  rework: 3,
  doing: 4,
  next: 5,
}

const PRIORITY_RANK: Record<string, number> = { 高: 0, 中: 1, 低: 2 }

/** 任务的项目可能是数组（真 frontmatter 写法），取第一个；空就是未归属 */
export function projectOfTask(t: TodayTask): string {
  const p = t.project
  if (Array.isArray(p)) return String(p[0] || '').trim()
  return String(p || '').trim()
}

/** 计划卡标题的「项目 · 计划」前缀就是项目名；取不到退回文件名 */
export function projectOfPlan(doc: TodayPlan): string {
  const fromTitle = String(doc.title || '').split('·')[0].trim()
  if (fromTitle) return fromTitle
  return String(doc.file || '').replace(/\.md$/i, '')
}

function parseMs(v: string | undefined): number | null {
  const t = Date.parse(String(v || ''))
  return Number.isFinite(t) ? t : null
}

/** 「上次动 X 天前」；没有日期就说空，不编「今天」 */
export function agoLabel(updated: string | undefined, now: number): string {
  const t = parseMs(updated)
  if (t === null) return ''
  const days = Math.floor((now - t) / 86400000)
  if (days <= 0) return '今天动过'
  return `上次动 ${days} 天前`
}

function taskWhy(kind: TodayKind): string {
  if (kind === 'verify') return '卡已经做完，你签收才算完。'
  if (kind === 'rework') return '被驳回的卡，等返工；点开看驳回理由。'
  if (kind === 'doing') return '已经开工的卡，接着做，别另开一张。'
  return '待办里优先级最高的一张。'
}

interface Ranked {
  card: TodayCard
  unlock: number
  pri: number
  /** 越老越靠前；0 = 没有日期（排在新的后面也行，这里统一按 0） */
  ago: number
}

/**
 * 全部候选 → 排好序的一列。
 * ⚠ 同 rank 内：解锁数多的在前；任务按优先级；最后按 key 稳定排序（同一份数据永远同一个顺序）。
 */
export function rankToday(input: TodayInput): TodayCard[] {
  const now = Number(input.now || Date.now())
  const tasks = Array.isArray(input.tasks) ? input.tasks : []
  const chains = Array.isArray(input.chains) ? input.chains : []
  const plans = Array.isArray(input.plans) ? input.plans : []
  const out: Ranked[] = []

  // ① 解阻塞：chains 的源卡还在，且真挡着至少一张
  for (const c of chains) {
    const blocked = Array.isArray(c.blockedTasks) ? c.blockedTasks.length : 0
    if (blocked <= 0) continue
    if (String(c.status || '') === '完成') continue
    const title = String(c.title || c.id || '').trim()
    if (!title) continue
    // 链本身不带项目（getBlockerChains 只给卡 + 被挡住的卡）：能从任务列表认出来就带上，
    // 认不出来就留空 —— 界面显示「未归属」，不猜。
    const src = tasks.find((t) => String(t.id) === String(c.id))
    out.push({
      card: {
        key: 'chain:' + c.id,
        kind: 'unblock',
        title,
        project: src ? projectOfTask(src) : '',
        why: `它在挡 ${blocked} 张卡；先解它，后面才动得了。`,
        tag: `解锁 ${blocked} 张`,
        ago: src ? agoLabel(src.updated, now) : '',
        taskId: String(c.id),
      },
      unlock: blocked,
      pri: 0,
      ago: 0,
    })
  }

  // ② 等你拍板：阶段卡待裁决（人不动它，它就永远停着）
  for (const doc of plans) {
    const proj = projectOfPlan(doc)
    for (const s of Array.isArray(doc.stages) ? doc.stages : []) {
      const st = String(s.status || '').trim()
      if (st !== '待裁决' && st !== '待裁决（未冻结）' && st !== '未冻结') continue
      out.push({
        card: {
          key: 'stage:' + doc.file + '::' + s.id,
          kind: 'decide',
          title: String(s.title || s.id || '').trim() || String(s.id || ''),
          project: proj,
          why: 'AI 提了这一段，等你点头它才开始做；不点就一直停着。',
          tag: KIND_TAG.decide,
          ago: '',
          planFile: doc.file,
          stageId: String(s.id || ''),
        },
        unlock: 0,
        pri: 0,
        ago: 0,
      })
    }
  }

  // ③–⑥ 任务四态
  for (const t of tasks) {
    const st = String(t.status || '').trim()
    let kind: TodayKind | null = null
    if (st === '待验收') kind = 'verify'
    else if (st === '驳回') kind = 'rework'
    else if (st === '进行中') kind = 'doing'
    else if (st === '待办') kind = 'next'
    if (!kind) continue
    out.push({
      card: {
        key: 'task:' + t.id,
        kind,
        title: String(t.title || '').trim() || String(t.id || ''),
        project: projectOfTask(t),
        why: taskWhy(kind),
        tag: KIND_TAG[kind],
        ago: agoLabel(t.updated, now),
        taskId: String(t.id),
      },
      unlock: 0,
      pri: PRIORITY_RANK[String(t.priority || '')] ?? 9,
      ago: parseMs(t.updated) || 0,
    })
  }

  out.sort((a, b) => {
    const ra = KIND_RANK[a.card.kind]
    const rb = KIND_RANK[b.card.kind]
    if (ra !== rb) return ra - rb
    if (a.unlock !== b.unlock) return b.unlock - a.unlock
    if (a.pri !== b.pri) return a.pri - b.pri
    // 越老越靠前（挂了很久没人动的那张先看）
    if (a.ago !== b.ago) return a.ago - b.ago
    return a.card.key.localeCompare(b.card.key)
  })
  return out.map((x) => x.card)
}

/** 在等谁：只认「挂着等」的旗；搁置的算「这次不看」里的数，不混进等待列表 */
export function buildWaiting(input: TodayInput): { rows: TodayWaitRow[]; known: boolean } {
  const known = !input.errors?.blockers
  const flags = Array.isArray(input.flags) ? input.flags : []
  const tasks = Array.isArray(input.tasks) ? input.tasks : []
  const projects = Array.isArray(input.projects) ? input.projects : []
  const now = Number(input.now || Date.now())
  const titleOf = (id: string): string => {
    const t = tasks.find((x) => String(x.id) === id)
    if (t && String(t.title || '').trim()) return String(t.title)
    const p = projects.find((x) => String(x.id) === id)
    if (p && String(p.name || '').trim()) return String(p.name)
    return id
  }
  const rows: TodayWaitRow[] = []
  for (const f of flags) {
    if (String(f.kind || 'waiting') !== 'waiting') continue
    const subjectId = String(f.subject || '')
    if (!subjectId) continue
    const targetRaw = String(f.target || '').trim()
    const targetTitle = targetRaw ? titleOf(targetRaw) : ''
    const since = parseMs(f.since)
    const days = since === null ? null : Math.max(0, Math.floor((now - since) / 86400000))
    rows.push({
      id: String(f.id || subjectId),
      subjectId,
      subjectTitle: titleOf(subjectId),
      targetTitle,
      note: String(f.note || ''),
      // 已经写了「A 在等 B」，右边不再重复 B —— 只说等了多久（没写 target 才提示去补）
      next: targetRaw
        ? (days === null ? '挂了多久不详' : `已等 ${days} 天`)
        : '没写等谁 —— 去阻塞页补一句',
      days,
      targetKnown: !!targetRaw,
    })
  }
  // 等得越久的先看
  rows.sort((a, b) => (b.days || 0) - (a.days || 0) || a.id.localeCompare(b.id))
  return { rows, known }
}

/** 这一页的主函数 */
export function buildToday(input: TodayInput = {}): TodayBrief {
  const errors = { ...(input.errors || {}) }
  const skipped = new Set(input.skipped || [])
  const all = rankToday(input).filter((c) => !skipped.has(c.key))
  const tasks = Array.isArray(input.tasks) ? input.tasks : []
  const flags = Array.isArray(input.flags) ? input.flags : []
  const plans = Array.isArray(input.plans) ? input.plans : []

  const todo = tasks.filter((t) => String(t.status || '').trim() === '待办').length
  const parked = flags.filter((f) => String(f.kind || '') === 'parked').length
  let laterStages = 0
  for (const d of plans) {
    for (const s of Array.isArray(d.stages) ? d.stages : []) {
      if (!String(s.status || '').trim()) laterStages++
    }
  }

  const emptyText = all.length
    ? ''
    : errors.tasks
      ? '读不到任务列表 —— 这不是「没有卡」，是这一格没读成。'
      : '现在没有要你动手的卡：没有阻塞、没有待裁决、也没有待签收。'

  return {
    hero: all[0] || null,
    suggestions: all.slice(1, 4),
    rest: all.slice(4),
    waiting: buildWaiting(input),
    unseen: { todo, parked, laterStages },
    errors,
    emptyText,
  }
}
