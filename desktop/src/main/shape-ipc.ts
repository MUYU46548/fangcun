/**
 * 方寸“筹划”IPC（2026-12-22）。
 * 只读写 `task-data/筹划/` 下的独立记录；不碰任务卡、问卷、决定。
 */
import { guardedHandle } from './guarded-ipc'
import { logsForShape } from './services/logs'
import { checkShapeAcceptance } from './shape-acceptance'
import {
  acceptShapeRecord,
  adoptShapeLog,
  cancelShapeRecord,
  createShapeRecord,
  exportShapeMarkdown,
  linkShapeProject,
  listShapeRecords,
  markShapeDispatched,
  markShapeTalking,
  readShapeRecord,
  rejectShapeRecord,
  rejectShapeSign,
  reopenShapeAcceptance,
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
  guardedHandle('shape:rejectSign', (_event: any, id: string) => rejectShapeSign(String(id || '')))
  guardedHandle('shape:cancel', (_event: any, id: string) => cancelShapeRecord(String(id || '')))
  guardedHandle('shape:linkProject', (_event: any, id: string, projectId: string) => {
    return linkShapeProject(String(id || ''), String(projectId || ''))
  })
  guardedHandle('shape:markDispatched', (_event: any, id: string, sessionId?: string, dispatchAgent?: string) => {
    return markShapeDispatched(
      String(id || ''),
      sessionId === undefined ? '' : String(sessionId),
      dispatchAgent === undefined ? '' : String(dispatchAgent)
    )
  })
  guardedHandle('shape:markTalking', (_event: any, id: string, sessionId?: string) => {
    return markShapeTalking(String(id || ''), sessionId === undefined ? '' : String(sessionId))
  })
  guardedHandle('shape:accept', (_event: any, id: string) => acceptShapeRecord(String(id || '')))
  guardedHandle('shape:reject', (_event: any, id: string) => rejectShapeRecord(String(id || '')))
  guardedHandle('shape:reopenAccept', (_event: any, id: string) => reopenShapeAcceptance(String(id || '')))
  guardedHandle('shape:adoptLog', (_event: any, id: string, logId: string) => {
    return adoptShapeLog(String(id || ''), String(logId || ''))
  })
  guardedHandle('shape:logs', (_event: any, id: string) => {
    const shapeId = String(id || '').trim()
    return { ok: true, logs: logsForShape(shapeId) }
  })
  guardedHandle('shape:export', (_event: any, id: string) => exportShapeMarkdown(String(id || '')))
  /** 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：验收前点“先跑判据”才真跑（显式动作，只读不写） */
  guardedHandle('shape:checkAcceptance', (_event: any, input?: any) =>
    checkShapeAcceptance(input && typeof input === 'object' ? input : {}))
  guardedHandle('shape:workPrompt', (_event: any, id: string, opts?: any) => {
    const o = opts && typeof opts === 'object' ? opts : {}
    return shapeWorkPrompt(String(id || ''), { includeFull: o.includeFull === true, relay: o.relay !== false })
  })
}
