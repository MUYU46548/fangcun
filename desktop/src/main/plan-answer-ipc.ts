/**
 * 方寸“规划答卷”IPC（2026-12-28）。
 *
 * 只读写数据根 `task-data/` 下的 `规划答卷/`、`项目配方/`、`项目标准/`；
 * 不碰任务卡（转卡在 service 里由用户触发，只落待办、不派活）。
 * “开规划”的派单走界面 App 的 dispatchToDsh（总闸 / 冷却 / 费用确认一条不落），
 * 这里只负责建记录与标记状态（同筹划 / 问答分工）。
 */
import { guardedHandle } from './guarded-ipc'
import {
  addPlanStandard,
  adoptPlanAnswerRecipe,
  createPlanAnswerRecord,
  failPlanAnswerDispatch,
  listPlanAnswerRecords,
  markPlanAnswerDispatched,
  readPlanAnswerImageDataUrl,
  readPlanAnswerRecord,
  readPlanRecipe,
  readPlanStandards,
  rejectPlanAnswerRecord,
  savePlanRecipe,
  setPlanStandardActive,
  signPlanAnswerRecord,
  updatePlanStandard,
} from './data/planAnswer'
import { convertPlanAnswerToTasks } from './services/planAnswer'

export function registerPlanAnswerIpcHandlers(): void {
  guardedHandle('planAnswer:list', (_event: any, project?: string) => listPlanAnswerRecords(String(project || '')))
  guardedHandle('planAnswer:read', (_event: any, id: string) => readPlanAnswerRecord(String(id || '')))
  guardedHandle('planAnswer:create', (_event: any, project: string, question: string) =>
    createPlanAnswerRecord(String(project || ''), String(question ?? '')))
  guardedHandle('planAnswer:markDispatched', (_event: any, id: string) => markPlanAnswerDispatched(String(id || '')))
  guardedHandle('planAnswer:fail', (_event: any, id: string, error: string) =>
    failPlanAnswerDispatch(String(id || ''), String(error || '')))
  guardedHandle('planAnswer:sign', (_event: any, id: string) => signPlanAnswerRecord(String(id || '')))
  guardedHandle('planAnswer:reject', (_event: any, id: string, reason: string) =>
    rejectPlanAnswerRecord(String(id || ''), String(reason || '')))
  guardedHandle('planAnswer:convert', (_event: any, id: string) => convertPlanAnswerToTasks(String(id || '')))
  guardedHandle('planAnswer:recipeRead', (_event: any, project: string) => readPlanRecipe(String(project || '')))
  guardedHandle('planAnswer:recipeSave', (_event: any, project: string, recipe: any) =>
    savePlanRecipe(String(project || ''), recipe))
  guardedHandle('planAnswer:recipeAdopt', (_event: any, id: string) => adoptPlanAnswerRecipe(String(id || '')))
  guardedHandle('planAnswer:standardsRead', (_event: any, project: string) =>
    readPlanStandards(String(project || '')))
  guardedHandle('planAnswer:standardsAdd', (_event: any, project: string, text: string, opts?: any) => {
    const o = opts && typeof opts === 'object' ? opts : {}
    return addPlanStandard(String(project || ''), String(text ?? ''), {
      fromAnswer: String(o.fromAnswer || ''),
      fromOption: String(o.fromOption || ''),
      source: String(o.source || ''),
    })
  })
  guardedHandle('planAnswer:standardsUpdate', (_event: any, project: string, sid: string, text: string) =>
    updatePlanStandard(String(project || ''), String(sid || ''), String(text ?? '')))
  guardedHandle('planAnswer:standardsSetActive', (_event: any, project: string, sid: string, active: boolean) =>
    setPlanStandardActive(String(project || ''), String(sid || ''), active === true))
  guardedHandle('planAnswer:imageDataUrl', (_event: any, project: string, path: string) =>
    readPlanAnswerImageDataUrl(String(project || ''), String(path || '')))
}
