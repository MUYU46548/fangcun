/**
 * 规划总览 IPC（2026-12-11）—— 只读一条通道。
 * 数据解析在 `data/planning.ts`（纯文件读，可被 Node 直接测）。
 */
import { guardedHandle } from './guarded-ipc'
import { getPlanningOverview } from './data/planning'

export function registerPlanningIpcHandlers(): void {
  guardedHandle('planning:overview', (_event: any, project: string) => {
    return getPlanningOverview(String(project || ''))
  })
}
