/**
 * 项目值 → 眼睛能认的显示名（纯逻辑，不依赖 Vue / DOM，能被 tsc 编出来直接断言）
 *
 * 2026-12-09 · 暮雨第 4 条：
 *   「方寸内依然有大量 project-3 等我看不懂的东西，我根本不知道那是什么项目。」
 *
 * 病根不是数据错：`project-2` / `project-3` 是 Hermes 沿用的 slug
 * （registry.yaml 里分别是 绒花墨坊 / 明鉴），任务卡、记忆、决策的 frontmatter 存的就是它。
 * id 改不得（改了 Hermes 同步对不上），漏的是**显示层**：一些页面直接把这个值印出来。
 *
 * 口径与 `shared/grouping.ts` 的 nameOf、`DecisionBoard.vue` 的 projectLabelOf 一致：
 *   · 数组取首项（老任务卡 `项目: [sitian]`）；
 *   · 「跨项目 / 全局 / 未归属」这类本来就是人话的值原样返回；
 *   · 已登记 id → 登记表的 name；
 *   · 值本身已经是显示名（决策文件里就有「绒花墨坊」「司天」这种写法）→ 原样；
 *   · 认不出 → `原值（未登记项目）` —— 不假装它是个名字，也不吞掉它（要能追）；
 *   · 登记表没到（IPC 未回 / 老 preload）→ 先原样返回：宁可暂时看到 id，也不误标「未登记」。
 */

export interface ProjectRef {
  id: string
  name: string
}

/** 不需要查表就已经读得懂的值（写进 frontmatter 的老约定） */
export const HUMAN_PROJECT_VALUES = ['跨项目', '全局', '通用 / 全局', '通用/全局', '未归属'] as const

const HUMAN = new Set<string>(HUMAN_PROJECT_VALUES)

export function projectLabelFrom(
  list: ReadonlyArray<{ id?: unknown; name?: unknown }> | null | undefined,
  raw: unknown,
): string {
  const one = Array.isArray(raw) ? raw[0] : raw
  const v = String(one ?? '').trim()
  if (!v) return ''
  if (HUMAN.has(v)) return v
  const rows = Array.isArray(list) ? list : []
  const hit = rows.find((p) => String(p?.id ?? '') === v)
  if (hit) {
    const name = String(hit.name ?? '').trim()
    // name 缺省或与 id 相同（档案薄的项目）→ 原样，不加噪音
    return name && name !== v ? name : v
  }
  if (rows.some((p) => String(p?.name ?? '') === v)) return v
  return rows.length ? `${v}（未登记项目）` : v
}
