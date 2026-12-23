/**
 * 方寸“筹划”IPC（2026-12-22）。
 * 只读写 `task-data/筹划/` 下的独立记录；不碰任务卡、问卷、决定。
 */
import { guardedHandle } from './guarded-ipc'
import {
  createShapeRecord,
  exportShapeMarkdown,
  linkShapeProject,
  listShapeRecords,
  markShapeDispatched,
  markShapeTalking,
  readShapeRecord,
  shapeWorkPrompt,
  signShapeRecord,
} from './data/shapePlanning'

export function registerShapeIpcHandlers(): void {
  guardedHandle('shape:list', () => listShapeRecords())
  guardedHandle('shape:read', (_event: any, id: string) => readShapeRecord(String(id || '')))
  guardedHandle('shape:start', (_event: any, input: any) => {
    return createShapeRecord(input && typeof input === 'object' ? input : {})
  })
  guardedHandle('shape:sign', (_event: any, id: string) => signShapeRecord(String(id || '')))
  guardedHandle('shape:linkProject', (_event: any, id: string, projectId: string) => {
    return linkShapeProject(String(id || ''), String(projectId || ''))
  })
  guardedHandle('shape:markDispatched', (_event: any, id: string, sessionId?: string) => {
    return markShapeDispatched(String(id || ''), sessionId === undefined ? '' : String(sessionId))
  })
  guardedHandle('shape:markTalking', (_event: any, id: string, sessionId?: string) => {
    return markShapeTalking(String(id || ''), sessionId === undefined ? '' : String(sessionId))
  })
  guardedHandle('shape:export', (_event: any, id: string) => exportShapeMarkdown(String(id || '')))
  guardedHandle('shape:workPrompt', (_event: any, id: string) => shapeWorkPrompt(String(id || '')))
}
