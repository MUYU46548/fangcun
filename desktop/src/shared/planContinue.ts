/**
 * 「继续上次规划」的记录口径（2026-12-06 · P22 · 问卷 `规划功能第一版-三处出口` S3=A）
 *
 * 由来：卷答完并批准后，方寸原来没有任何出口 —— 只能回项目页重新点一次规划、把两问重填。
 * 用户选的是「只给按钮」：批准后出现一个按钮，点了才再开一单（仍走费用确认与冷却）。
 *
 * 这一层只回答一个问题：**上次那条规划靶子记录还能不能用**。
 * 三条边界（都在这里写死，界面不许自己再算一套）：
 *   ① 超过 `PLAN_LAST_MAX_DAYS` 天 → 不用（太久以前的靶子等于换了个问题）；
 *   ② decision / better 任一为空 → 不用（宁可不给按钮，也不替用户编靶子）；
 *   ③ 时间戳不是正数 → 不用（坏数据不许当成"刚刚派过"）。
 */

/** 记录存在 prefs 的键前缀：`fc_plan_last_<project>` */
export const PLAN_LAST_KEY_PREFIX = 'fc_plan_last_'
/** 超过这么多天就不提供「继续上次规划」 */
export const PLAN_LAST_MAX_DAYS = 14

export function planLastKey(project: string): string {
  return PLAN_LAST_KEY_PREFIX + String(project || '').trim()
}

export interface PlanLastTarget {
  decision: string
  better: string
  at: number
}

/**
 * 把 prefs 里读到的原始值归一成可用的靶子；不可用返回 null（调用方据此**不显示**按钮）。
 * `now` 显式传入 —— 测试不能依赖运行当天。
 */
export function parsePlanLast(raw: unknown, now: number = Date.now()): PlanLastTarget | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const decision = String(rec.decision ?? '').trim()
  const better = String(rec.better ?? '').trim()
  const at = Number(rec.at) || 0
  if (!decision || !better) return null
  if (!(at > 0)) return null
  if (now - at > PLAN_LAST_MAX_DAYS * 86400000) return null
  return { decision, better, at }
}
