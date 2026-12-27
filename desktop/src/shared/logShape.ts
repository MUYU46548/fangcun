/**
 * 日志 → 归属筹划（2026-12-27 · 用户：“日志后续增加一键跳转去看筹划的按钮”）。
 *
 * 与主进程 `services/logs.ts` 的 `logsForShape` 同一条规则：
 *   · `from_shape` 是种子（直接带徽章的日志）；
 *   · 没有徽章的后继沿 `continues_from` 前向继承；
 *   · 已经有归属（自己的 from_shape）的节点不覆盖 —— 那是别家筹划的边界。
 * 用全部日志算，不受当前筛选 / 渲染窗口影响。
 */
export interface ShapeLinkLogLike {
  id?: unknown
  fromShape?: unknown
  continueFrom?: unknown
}

export function logShapeOwners(logs: readonly ShapeLinkLogLike[]): Map<string, string> {
  const all = Array.isArray(logs) ? logs : []
  const children = new Map<string, ShapeLinkLogLike[]>()
  for (const log of all) {
    const parent = String(log?.continueFrom || '').trim()
    if (!parent) continue
    const arr = children.get(parent) || []
    arr.push(log)
    children.set(parent, arr)
  }
  const owner = new Map<string, string>()
  const queue: ShapeLinkLogLike[] = []
  for (const log of all) {
    const id = String(log?.id || '').trim()
    const shape = String(log?.fromShape || '').trim()
    if (!id || !shape) continue
    owner.set(id, shape)
    queue.push(log)
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    const id = String(cur?.id || '').trim()
    const shape = owner.get(id) || ''
    if (!shape) continue
    for (const child of children.get(id) || []) {
      const childId = String(child?.id || '').trim()
      if (!childId || owner.has(childId)) continue
      owner.set(childId, shape)
      queue.push(child)
    }
  }
  return owner
}
