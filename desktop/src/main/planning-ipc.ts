/**
 * 规划总览 IPC（2026-12-11）—— 只读一条通道。
 * 数据解析在 `data/planning.ts`（纯文件读，可被 Node 直接测）。
 */
import { guardedHandle } from './guarded-ipc'
import { approvePlanningArtifact, getPlanningOverview, getPlanningSummaries } from './data/planning'

export function registerPlanningIpcHandlers(): void {
  guardedHandle('planning:overview', (_event: any, project: string) => {
    return getPlanningOverview(String(project || ''))
  })
  // 顶部“规划”页：一次拿所有项目的计数（共用一次 listDecks / 已排除读取）
  guardedHandle('planning:overviewAll', (_event: any, projects: string[]) => {
    return getPlanningSummaries(Array.isArray(projects) ? projects : [])
  })
  // 用户点“批准规划”：只写批准标记；不改规划正文
  guardedHandle('planning:approve', (_event: any, project: string) => {
    return approvePlanningArtifact(String(project || ''))
  })
}
