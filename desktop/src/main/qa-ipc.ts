/**
 * 方寸“项目问答”IPC（2026-12-23）。
 *
 * 只读写 `<数据根>/qa/` 下的独立 JSON；不碰任务卡、问卷、决定。
 * 提问题 / 重查会走现有派单管（`mode: qa`）交给 DSH 插件。
 */
import { guardedHandle } from './guarded-ipc'
import * as qaService from './services/qa'
import {
  closeQa,
  listQaRecords,
  markQaSeen,
  qaSummary,
  readQaRecord,
} from './data/qa'

export function registerQaIpcHandlers(): void {
  guardedHandle('qa:list', (_event: any, project?: string) => {
    const r = listQaRecords(String(project || ''))
    return { ...r, summary: qaSummary(String(project || '')) }
  })
  guardedHandle('qa:read', (_event: any, id: string) => readQaRecord(String(id || '')))
  guardedHandle('qa:ask', (_event: any, project: string, question: string) =>
    qaService.askQaQuestion(String(project || ''), String(question ?? '')))
  guardedHandle('qa:requery', (_event: any, id: string) => qaService.requeryQa(String(id || '')))
  guardedHandle('qa:seen', (_event: any, id: string) => markQaSeen(String(id || '')))
  guardedHandle('qa:close', (_event: any, id: string) => closeQa(String(id || '')))
}
