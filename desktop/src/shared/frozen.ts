/**
 * 冻结语义（2026-12-19 · 卡 任务卡没有冻结…34e81be1 / 并行施工地基 4602a38b）
 *
 * 用户 2026-12-19：“移入‘已取消’和冻结完全没有关系，那和删除差不多。”
 *
 * 口径：冻结不是第九个状态，也不是已取消。它是任务卡上的**保留标签 `冻结`**：
 *   · 原状态、正文、更新时间（除改标签那一刻）都保留；移出标签就解冻；
 *   · 不删卡、不进“已取消”、不隐藏（看板照常显示并带冻结徽章）；
 *   · 不进派单（`buildTaskDispatch` / CLI `dispatch_task` 拒绝）；
 *   · 不计可执行未结（判定器 / 收敛账 / 项目状态 / 盘点 / 派单上下文 / agent 默认未结列表）。
 *
 * 为什么用标签而不是新状态：
 *   · 8 个状态已经被看板列、终态判定、验收、日历、派单体检等十几处引用；
 *     加第九个状态要同时动两套 Python/TS 状态机和整屏列布局，风险大于收益。
 *   · 标签已有唯一的事实来源（frontmatter `标签`）、编辑入口与搜索，且天然可逆。
 * 代价：冻结不是状态；依赖 status 的第三方脚本仍会把它当原状态。要让它“不进某处”，
 * 必须在那个消费方用 `isFrozenTask` / Python `is_frozen_task` 判断（本文件与 core.py 同口径）。
 */

export const FROZEN_TAG = '冻结'

/** 标签原文（数组 / 逗号或空白分隔的串 / 其他）是否含保留标签 `冻结` */
export function hasFrozenTag(raw: unknown): boolean {
  if (Array.isArray(raw)) {
    return raw.some((x) => String(x ?? '').trim() === FROZEN_TAG)
  }
  if (raw === undefined || raw === null) return false
  return String(raw)
    .split(/[,，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean)
    .includes(FROZEN_TAG)
}

/**
 * 任务（Task / frontmatter / MCP 扁平行）是否已冻结。
 * 认 `tags`（渲染层 / MCP 扁平行）和 `fm.tags`（主进程 Task）两种形状。
 */
export function isFrozenTask(task: unknown): boolean {
  if (!task || typeof task !== 'object') return false
  const t = task as any
  return hasFrozenTag(t.tags) || hasFrozenTag(t.fm && t.fm.tags)
}
