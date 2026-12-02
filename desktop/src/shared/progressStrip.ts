/**
 * 「推进条」——看板顶部那一行**只读**进度（2026-12-02）
 *
 * 用户原话：「方寸推进到哪一步了（事实上整个方寸里现在没有任何一处能让我看做到哪一步了）。」
 *
 * 这一层只回答四个数，别的一概不回答：
 *   ① 现在卡在哪一段（第一个不是「完成」的阶段）
 *   ② 阶段账：完成 / 已冻结 / 待做
 *   ③ 未完成卡：多少张、其中几张「进行中」、最久多少天没动
 *   ④ 缺数据就说缺数据
 *
 * 三条硬口径（都是踩过的坑）：
 *   ① **缺数据不许报 0**：读不到计划 / 读不到任务 → 写「读不到」，`missing` 里点名。
 *      报 0 会被读成"没有"，而"没读到"和"没有"是两件事（`boardCards` 同款纪律）。
 *   ② **空状态算未完成**：没填状态 ≠ 做完（与 `openOnly` 同一口径）。
 *   ③ **天数认不出就不算**：坏日期进不了最久天数，绝不折算成 0（0 天会显示"今天刚动过"）。
 *
 * 纯逻辑、不碰 fs —— 界面与测试用同一份实现（`node` 直跑编译产物即可断言）。
 */

/** 计划卡阶段的三种状态词（真源是 `main/data/plans.ts` 的写法，这里只认这三种） */
const STAGE_DONE = '完成'
const STAGE_FROZEN = '已冻结'

/** 任务终态（与 `shared/cancelColumn` 的「不再推进」同一组；空状态**不算**终态） */
const CLOSED = ['完成', '驳回', '已取消']

export interface StripStage {
  id: string
  title?: string
  status?: string
}
export interface StripPlan {
  file: string
  title?: string
  project?: string
  stages?: StripStage[]
}
export interface StripTask {
  status?: string
  updated?: string
  created?: string
}

export interface ProgressStripInput {
  /** `plansGet()` 返回的 docs；读失败就传 `[]` 并给 `plansError` */
  plans?: StripPlan[]
  /** 当前视图的任务（活跃区，不含归档） */
  tasks?: StripTask[]
  /** 读计划失败的原因（有值 = 读不到，不是没有） */
  plansError?: string
  /** 读任务失败的原因 */
  tasksError?: string
  /** 现在（测试注入用） */
  now?: number
}

export interface ProgressStage {
  /** 展示用项目名（计划卡标题前半截） */
  project: string
  /** 项目 id（= 计划文件名去 .md）—— 界面拿它跳「项目 → 作战计划」 */
  projectId: string
  /** 计划卡文件名（`fangcun-base.md`） */
  file: string
  id: string
  title: string
  status: string
}

export interface ProgressStrip {
  /** 有足够数据说出一句完整的话（缺一块也照样出条，只是把「读不到」写进去） */
  ok: boolean
  stage: ProgressStage | null
  plans: { done: number; frozen: number; open: number; total: number }
  cards: { open: number; doing: number; oldestDays: number | null }
  /** 一句话（界面直接显示这一行） */
  text: string
  /** 缺什么（人话；空数组 = 都有） */
  missing: string[]
}

function stageTitleOf(p: StripPlan): string {
  const t = String(p.title || '').trim()
  if (!t) return String(p.file || '').replace(/\.md$/i, '')
  // 计划卡标题形如「方寸 · 作战计划」——条上只留前半截（项目名），后半截固定是"作战计划"
  return t
}

function projectOf(p: StripPlan): string {
  const explicit = String(p.project || '').trim()
  if (explicit) return explicit
  const t = stageTitleOf(p)
  const head = t.split('·')[0].trim()
  if (head) return head
  return String(p.file || '').replace(/\.md$/i, '')
}

/** 日期 → 距今天数；认不出 → null（绝不折算成 0） */
function daysAgo(iso: string | undefined, now: number): number | null {
  const s = String(iso || '').trim()
  if (!s) return null
  let t = Date.parse(s)
  if (Number.isNaN(t) && /^\d+$/.test(s)) {
    // 秒级 / 毫秒级数字时间戳（数据里两种都有）
    const n = Number(s)
    t = n > 1e12 ? n : n * 1000
  }
  if (Number.isNaN(t)) return null
  const d = Math.floor((now - t) / 86400000)
  return d >= 0 ? d : 0
}

function shortTitle(s: string, max = 22): string {
  const t = String(s || '').trim()
  return t.length > max ? t.slice(0, max) + '…' : t
}

/**
 * 算那一行。**永不抛**：坏输入（null / 非数组 / 字段缺失）都当"读不到"处理，不糊 0。
 */
export function buildProgressStrip(input: ProgressStripInput = {}): ProgressStrip {
  const now = Number.isFinite(input.now) ? Number(input.now) : Date.now()
  const plans = Array.isArray(input.plans) ? input.plans.filter((p) => p && typeof p === 'object') : []
  const tasks = Array.isArray(input.tasks) ? input.tasks.filter((t) => t && typeof t === 'object') : []
  const missing: string[] = []

  // ── 阶段账 + 当前阶段 ─────────────────────────────────────────────
  let done = 0
  let frozen = 0
  let open = 0
  let stage: ProgressStage | null = null
  for (const p of plans) {
    const stages = Array.isArray(p.stages) ? p.stages.filter((s) => s && typeof s === 'object') : []
    for (const s of stages) {
      const st = String(s.status || '').trim()
      if (st === STAGE_DONE) done++
      else if (st === STAGE_FROZEN) frozen++
      else open++
      // 当前阶段 = 第一个不是「完成」的（计划文件顺序就是施工顺序）
      if (!stage && st !== STAGE_DONE) {
        stage = {
          project: projectOf(p),
          projectId: String(p.file || '').replace(/\.md$/i, ''),
          file: String(p.file || ''),
          id: String(s.id || '').trim(),
          title: shortTitle(String(s.title || '').trim()),
          status: st || '未填状态',
        }
      }
    }
  }
  const planTotal = done + frozen + open
  if (!planTotal) missing.push(input.plansError ? '计划（' + input.plansError + '）' : '计划')

  // ── 未完成卡 ─────────────────────────────────────────────────────
  let cardOpen = 0
  let doing = 0
  let oldest: number | null = null
  for (const t of tasks) {
    const st = String(t.status || '').trim()
    if (CLOSED.indexOf(st) >= 0) continue   // 空状态**算未完成**（没填 ≠ 做完）
    cardOpen++
    if (st === '进行中') doing++
    const d = daysAgo(t.updated || t.created, now)
    if (d !== null && (oldest === null || d > oldest)) oldest = d
  }
  if (!tasks.length) missing.push(input.tasksError ? '任务（' + input.tasksError + '）' : '任务')

  // ── 拼一句话（缺什么说什么，绝不用 0 冒名） ────────────────────────
  const parts: string[] = []
  if (stage) {
    parts.push(`${stage.project} ${stage.id} ${stage.title}（${stage.status}）`)
  } else if (planTotal) {
    parts.push('所有阶段都已完成')
  } else {
    parts.push(input.plansError ? '读不到计划' : '还没有计划卡')
  }
  if (planTotal) parts.push(`阶段 ${done} 完成 / ${frozen} 已冻结 / ${open} 待做`)
  if (tasks.length) {
    let cardText = `未完成卡 ${cardOpen}`
    if (doing) cardText += `（进行中 ${doing}）`
    parts.push(cardText)
    if (oldest !== null && cardOpen) parts.push(`最久 ${oldest} 天没动`)
  } else {
    parts.push(input.tasksError ? '读不到任务' : '还没有任务卡')
  }

  return {
    ok: missing.length === 0,
    stage,
    plans: { done, frozen, open, total: planTotal },
    cards: { open: cardOpen, doing, oldestDays: oldest },
    text: parts.join(' · '),
    missing,
  }
}

/**
 * 下一个该点的地方（界面拿它说"点这里"）。
 * 只在有当前阶段时给；没有就返回空串 —— 不编一个假动作。
 */
export function nextActionOf(strip: ProgressStrip): string {
  const s = strip?.stage
  if (!s) return ''
  if (s.status === '未完成') return '点「确认这一段做完」重跑验收；全过就记成完成'
  if (s.status === STAGE_FROZEN) return '点「跑验收」看结果；全过后点「确认这一段做完」'
  return '点「通过（冻结）」或「打回」'
}
