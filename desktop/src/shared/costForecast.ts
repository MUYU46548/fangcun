/**
 * 成本页 · 月度用量曲线与预测（2026-12-02）
 *
 * 用户原话：「我最想要的带预测线的图怎么一直不出现？用户填个预算每个月看走量。」
 *
 * 这一层只算数，不画图、不碰 DOM —— 界面拿 `daily` / `forecast` / `limitPct` 去画 SVG，
 * 测试用 `node` 直接跑编译产物断言（这是"图对不对"唯一能自动验的部分）。
 *
 * 四条口径（都踩过）：
 *  ① **没设预算 = 没有百分比**：`pct` 一律 `null`，绝不用"当前最大值"当分母假装有刻度；
 *  ② **预测用已发生日均、外推到重置日**（不是月末，也不是"最后一天" —— 后者在有一天没调用时会画出断崖）；
 *    重置日已过（elapsed > resetDay）时不再往前画，预计数就停在已发生 —— 不画假线、不编未来；
 *  ③ **今天之后才预测**：预测点从 `elapsed + 1` 起，不和实测线重叠；
 *  ④ **重置日认不出就用月末**（1–28 之外一律回月末），绝不编一个"下月 6 号"。
 *
 * ⑤ **token 口径（2026-12-10 · 问卷 S4=B）**：进来的 `tokens` 已经是
 *    「新输入 + 缓存重读 + 输出」（= prompt + completion）。缓存照样花钱，所以曲线、环、
 *    台账必须和概览大数用同一份数 —— 这一层只算数，**不允许**自己再把缓存剔掉。
 */

export interface CostDay {
  /** YYYY-MM-DD（本地日） */
  date: string
  /** 该日 token（口径 ⑤：新输入 + 缓存重读 + 输出） */
  tokens: number
}

export interface CostForecastInput {
  /** 'YYYY-MM' */
  month: string
  /** 本月已发生的每天（缺日不补：缺 = 那天没有记录）；token 见口径 ⑤ */
  days: CostDay[]
  /** 本月 token 预算；0 = 未设 */
  budget: number
  /** 每月重置日 1–28；其它值按月末 */
  resetDay?: number
  /** 'YYYY-MM-DD'，测试注入；默认今天 */
  today?: string
}

export interface CostPoint {
  /** 月内第几天（1..daysInMonth） */
  day: number
  /** 累计 token */
  tokens: number
  /** 占预算百分比；未设预算 → null */
  pct: number | null
}

export type CostState = 'unset' | 'ok' | 'tight' | 'over' | 'projected-over'

export interface CostForecast {
  ok: boolean
  /** 为什么算不出/为什么不算（人话，界面直接显示） */
  reasons: string[]
  daysInMonth: number
  /** 已过天数（本月内） */
  elapsed: number
  /** 重置日（1..daysInMonth） */
  resetDay: number
  /** 已发生部分（累计） */
  daily: CostPoint[]
  /** 预测部分（从 elapsed+1 到 resetDay） */
  forecast: CostPoint[]
  /** 已发生累计 token */
  usedTokens: number
  /** 按已发生日均外推的整月 token */
  projectedTokens: number
  /** 外推占预算百分比；未设预算 → null */
  projectedPct: number | null
  state: CostState
  /** 一句话结论 */
  text: string
}

function daysInMonthOf(month: string): number {
  const [y, m] = String(month || '').split('-').map(Number)
  if (!y || !m) return 0
  return new Date(y, m, 0).getDate()
}

function dayOfMonth(dateStr: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''))
  return m ? Number(m[3]) : 0
}

function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 算一条月度曲线。**永不抛**：坏输入当"读不到"处理，不糊 0。
 */
export function buildCostForecast(input: CostForecastInput): CostForecast {
  const month = String(input?.month || '')
  const dim = daysInMonthOf(month)
  const budget = Math.max(0, Math.floor(Number(input?.budget) || 0))
  const reasons: string[] = []

  if (!dim) {
    return {
      ok: false, reasons: ['月份认不出（要 YYYY-MM）'],
      daysInMonth: 0, elapsed: 0, resetDay: 0, daily: [], forecast: [],
      usedTokens: 0, projectedTokens: 0, projectedPct: null, state: 'unset',
      text: '月份认不出 —— 不画曲线',
    }
  }

  // 重置日：1–28 之外一律月末（用户可能设 31，但 2 月没有 31 号）
  const rawReset = Math.floor(Number(input?.resetDay) || 0)
  const resetDay = rawReset >= 1 && rawReset <= 28 ? Math.min(rawReset, dim) : dim

  const today = String(input?.today || localToday())
  const todayMonth = today.slice(0, 7)
  let elapsed = 0
  if (todayMonth === month) elapsed = Math.min(dayOfMonth(today), dim)
  else if (todayMonth > month) elapsed = dim
  else elapsed = 0

  // 按天累加（只保留本月、本重置周期内的日）
  const byDay = new Map<number, number>()
  for (const d of Array.isArray(input?.days) ? input.days : []) {
    const day = dayOfMonth(String(d?.date || ''))
    if (!day || day > dim) continue
    if (String(d.date).slice(0, 7) !== month) continue
    byDay.set(day, (byDay.get(day) || 0) + Math.max(0, Number(d?.tokens) || 0))
  }

  const daily: CostPoint[] = []
  let cum = 0
  for (let day = 1; day <= Math.min(elapsed, dim); day++) {
    cum += byDay.get(day) || 0
    daily.push({ day, tokens: cum, pct: budget > 0 ? (cum / budget) * 100 : null })
  }
  const usedTokens = cum

  if (!daily.length) reasons.push('本月还没有已发生的调用记录')
  if (budget <= 0) reasons.push('没设预算 —— 只有走量，没有百分比；设了才会画 100% 线')

  // 外推：已发生日均 × 重置日（2026-12-19：与预测线的终点同一个口径）；
  // elapsed=0 时不算（避免 0/0 编一个数）；已过重置日时停在已发生（不再预测）
  const horizon = Math.max(elapsed, resetDay)
  const projectedTokens = elapsed > 0 ? Math.round((usedTokens / elapsed) * horizon) : 0
  const projectedPct = budget > 0 && elapsed > 0 ? (projectedTokens / budget) * 100 : null

  const forecast: CostPoint[] = []
  if (elapsed > 0 && elapsed < resetDay) {
    const startPct = budget > 0 ? (usedTokens / budget) * 100 : null
    const endPct = projectedPct
    for (let day = elapsed + 1; day <= resetDay; day++) {
      const t = (day - elapsed) / (resetDay - elapsed)
      const tokens = Math.round(usedTokens + (projectedTokens - usedTokens) * t)
      const pct = startPct !== null && endPct !== null ? startPct + (endPct - startPct) * t : null
      forecast.push({ day, tokens, pct })
    }
  }

  const nowPct = budget > 0 ? (usedTokens / budget) * 100 : 0
  let state: CostState = 'unset'
  if (budget > 0) {
    if (projectedPct !== null && projectedPct > 100 && nowPct <= 100) state = 'projected-over'
    else if (nowPct > 100) state = 'over'
    else if (nowPct >= 80) state = 'tight'
    else state = 'ok'
  }

  const pctText = (v: number | null) => (v === null ? '—' : Math.round(v) + '%')
  let text: string
  if (budget <= 0) {
    text = `本月已用 ${usedTokens.toLocaleString()} tokens · 没设预算，只看走量`
  } else if (state === 'projected-over') {
    text = `本月已用 ${pctText(nowPct)} · 按当前速度到 ${resetDay} 号约 ${pctText(projectedPct)}（会超）`
  } else {
    text = `本月已用 ${pctText(nowPct)} · 预计到 ${resetDay} 号 ${pctText(projectedPct)}`
  }

  return {
    ok: daily.length > 0,
    reasons,
    daysInMonth: dim,
    elapsed,
    resetDay,
    daily,
    forecast,
    usedTokens,
    projectedTokens,
    projectedPct,
    state,
    text,
  }
}

/**
 * 把点列转成 SVG path（`M x y L x y …`）。
 * 单独抽出来是为了让"折线画得对不对"能在 Node 里断言，而不是只能靠肉眼看图。
 */
export function toPath(points: Array<{ x: number; y: number }>): string {
  if (!Array.isArray(points) || !points.length) return ''
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${Math.round(p.x * 100) / 100} ${Math.round(p.y * 100) / 100}`)
    .join(' ')
}
