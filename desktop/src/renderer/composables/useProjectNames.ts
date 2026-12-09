/**
 * 项目 id → 显示名（渲染层入口）
 *
 * 规则本体在 `shared/projectLabel.ts`（纯函数，e2e 直接 tsc 编译断言）；
 * 这里只做两件事：**一次性**把 registry 拉进内存，以及把 ref 交给模板。
 *
 * 2026-12-09 · 暮雨第 4 条：界面不再直接印 `project-2` / `project-3`。
 */
import { ref } from 'vue'
import { projectLabelFrom, type ProjectRef } from '../../shared/projectLabel'

export type { ProjectRef }

/** 登记表单例缓存：整份界面只拉一次 registry，页面切来切去不重复读盘 */
const catalog = ref<ProjectRef[]>([])
let pending: Promise<void> | null = null

function fetchCatalog(): void {
  if (catalog.value.length || pending) return
  const api: any = typeof window === 'undefined' ? null : (window as any).tegula
  if (!api || typeof api.loadProjects !== 'function') return
  pending = Promise.resolve()
    .then(() => api.loadProjects())
    .then((rows: any) => {
      const list = (Array.isArray(rows) ? rows : [])
        .map((p: any) => ({ id: String(p?.id ?? ''), name: String(p?.name ?? p?.id ?? '') }))
        .filter((p) => p.id)
      if (list.length) catalog.value = list
    })
    .catch(() => { /* 读不到登记表就退回 id：至少不空着、不误标 */ })
    .finally(() => { pending = null })
}

/**
 * 模板里直接调：`{{ projectLabel(r.project) }}`。
 * 渲染过程中会读 `catalog.value`，所以登记表到了会自动重渲染（不用手动 watch）。
 *
 * 页面**自己已经有登记表**时传第二个参数（记忆页就是这样：它的项目目录来自主进程
 * `memoryProjectCatalog()`，与 registry 同源）—— 这样不会为了一个显示名再走一次 IPC，
 * 也不会出现"两个来源不一致 → 明明登记了却标未登记"。
 */
export function projectLabel(
  raw: unknown,
  list?: ReadonlyArray<{ id?: unknown; name?: unknown }>,
): string {
  if (Array.isArray(list) && list.length) return projectLabelFrom(list, raw)
  fetchCatalog()
  return projectLabelFrom(catalog.value, raw)
}

/** 想拿目录本体（例如自己做下拉）时用 */
export function useProjectNames() {
  fetchCatalog()
  return { catalog, projectLabel }
}
