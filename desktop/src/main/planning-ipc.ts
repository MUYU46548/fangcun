/**
 * 规划总览 IPC（2026-12-11）—— 只读一条通道。
 * 数据解析在 `data/planning.ts`（纯文件读，可被 Node 直接测）。
 */
import { guardedHandle } from './guarded-ipc'
import { approvePlanningArtifact, approveSoftQuestions, createCurrentTask, getPlanningOverview, getPlanningSummaries } from './data/planning'
import { loadIbis } from './data/ibis'
import { applyProjectTemplate } from './data/projectTemplates'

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
  // 执行链（2026-12-15 · 卡 7703adbd）：批准后从规划产物“## 下一步”长出一张当前施工卡。
  // 只在数据层判定（未批准 / 没有下一步 / 已有未结卡 → 明确拒绝或原样返回），界面不自己判。
  guardedHandle('planning:currentTaskCreate', (_event: any, project: string) => {
    return createCurrentTask(String(project || ''))
  })
  // 用户点“标记模型题已复核”：只改 soft.json 的 reviewed，不改题目（B1）
  guardedHandle('planning:approveSoft', (_event: any, project: string) => {
    return approveSoftQuestions(String(project || ''))
  })
  // S-01 IBIS 第一版（2026-12-13）：只读议题文件，列表展示；不做图、不在界面里改。
  guardedHandle('ibis:list', (_event: any, project: string) => {
    return loadIbis(String(project || ''))
  })
  // S-03 项目管理模板（2026-12-13）：只写 task-data/模板/<项目>/<模板>.md；已存在不覆盖。
  guardedHandle('template:apply', (_event: any, project: string, templateId: string) => {
    return applyProjectTemplate(String(project || ''), String(templateId || ''))
  })
}
