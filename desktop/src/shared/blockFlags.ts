/**
 * 阻塞 v8 的纯逻辑（2026-12-05 · 规划备忘 `规划定向-阻塞功能重做…a7a73999`）
 *
 * 照抄的三块（不发明）：
 *   · Jira Flag：一键挂旗，旗是"关系/等待"，不是卡的状态；
 *   · GitHub stale：>7 天没动的地方列一次，**不自动关闭**；
 *   · Linear 项目更新：一行「本周：一句话」，没写就说「本周未更新」。
 *
 * 这个文件只放**能机检的纯函数**（停摆筛选 / 提示去重 / 文案回落）；
 * 读写 flags.yaml、列任务在 `services/blockFlags.ts`。两侧共用同一份口径，界面不重算。
 */

export const STALE_DAYS = 7
/** 超过这个天数才问「续 / 砍 / 挂旗」 */
export const STALE_ASK_DAYS = 21
/** 停摆清单一次最多几行（防负债感） */
export const STALE_LIMIT = 5
/** 同一条提示的冷却（规划判据：7 天内 ≤1 次） */
export const NOTICE_COOLDOWN_DAYS = 7

/** 「等我」的状态不算停摆 —— 那是人该动，不是卡没动（规划第六节明令） */
export const STALE_EXCLUDE_STATUSES = ['待验收', '待审批', '完成', '驳回', '已取消'] as const

export interface StaleRow {
  id: string
  title: string
  status: string
  project: string
  days: number
  /** 超过 STALE_ASK_DAYS，该问「续 / 砍 / 挂旗」 */
  ask: boolean
}

export interface StaleTaskLike {
  id?: string
  fm?: any
}

const DAY_MS = 86400_000

function updatedMs(fm: any): number {
  const raw = fm?.updated ?? fm?.['更新']
  const t = Date.parse(String(raw || ''))
  return Number.isFinite(t) ? t : NaN
}

/**
 * 停摆清单：>STALE_DAYS 天没动、且不是「等我」的卡。
 * 时间认不出的**不猜**（跳过）—— 把"认不出"当"很久没动"会制造假停摆。
 */
export function staleCandidates(tasks: StaleTaskLike[], now: number): StaleRow[] {
  const out: StaleRow[] = []
  for (const t of Array.isArray(tasks) ? tasks : []) {
    const fm = (t && t.fm) || {}
    const id = String((t && t.id) || fm.id || '').trim()
    if (!id) continue
    const status = String(fm.status || fm['状态'] || '')
    if ((STALE_EXCLUDE_STATUSES as readonly string[]).includes(status)) continue
    const at = updatedMs(fm)
    if (!Number.isFinite(at)) continue
    const days = Math.floor((now - at) / DAY_MS)
    if (days <= STALE_DAYS) continue
    const project = fm.project ?? fm['项目']
    out.push({
      id,
      title: String(fm.title || fm['标题'] || id),
      status,
      project: Array.isArray(project) ? project.join(' / ') : String(project || ''),
      days,
      ask: days > STALE_ASK_DAYS,
    })
  }
  out.sort((a, b) => b.days - a.days)
  return out
}

/** 最多 5 行 + 「还有 N 条」—— 不在界面上摊一屏负债 */
export function capStale(rows: StaleRow[], limit = STALE_LIMIT): { visible: StaleRow[]; rest: number } {
  const list = Array.isArray(rows) ? rows : []
  return { visible: list.slice(0, limit), rest: Math.max(0, list.length - limit) }
}

/** 同一条 7 天内提示过就不再提示；认不出上次时间 → 允许（宁可提示一次，不永久静音） */
export function noticeDue(now: number, lastNotifiedAt?: string | number | null): boolean {
  if (lastNotifiedAt === undefined || lastNotifiedAt === null || lastNotifiedAt === '') return true
  const t = typeof lastNotifiedAt === 'number' ? lastNotifiedAt : Date.parse(String(lastNotifiedAt))
  if (!Number.isFinite(t)) return true
  return now - t >= NOTICE_COOLDOWN_DAYS * DAY_MS
}

/** 项目「本周」：没写就明说，不写 0 / 不写"正常" */
export function weeklyText(raw: unknown): string {
  const s = String(raw ?? '').trim()
  return s || '本周未更新'
}
