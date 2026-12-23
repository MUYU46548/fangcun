/**
 * 方寸“项目问答”服务（2026-12-23）。
 *
 * 提问 = 落盘一条问答记录 + 经现有 `.dispatch-dsh` 派单管交给 DSH 插件。
 * 方寸不调模型：后台答题的是 DSH 插件起的会话（读真实代码 / 测试 / 会话）；
 * 答案由插件写回同一份记录，方寸界面只读记录。
 */
import * as qaData from '../data/qa'
import { dispatchMessageToDsh } from './contextPack'
import type { QaRecord } from '../../shared/qa'

/** 问答派单标记：插件按 `mode: qa` 开答题会话（不拼任务卡 / 日志 / 决定上下文）。 */
export function qaDispatchMarker(id: string): string {
  return ['<!-- fc-plan v1', 'mode: qa', `id: ${String(id || '').trim()}`, '-->'].join('\n')
}

/**
 * 把这条问答交给 DSH。仍走派单总闸 / 冷却 / 日上限 / 签名；失败落“没查完”而不是假装成功。
 */
function dispatchRecord(rec: QaRecord): { ok: boolean; dispatch: any } {
  let dispatch: any
  try {
    dispatch = dispatchMessageToDsh(String(rec.id), 'plan', qaDispatchMarker(rec.id), Date.now(), null)
  } catch (e: any) {
    dispatch = { ok: false, error: String((e && e.message) || e) }
  }
  if (dispatch && dispatch.ok === true) {
    qaData.setQaDispatched(rec.id)
  } else {
    qaData.failQaDispatch(rec.id, String((dispatch && dispatch.error) || '派单没发出去'))
  }
  return { ok: !!(dispatch && dispatch.ok === true), dispatch }
}

export function askQaQuestion(project: string, question: string): {
  ok: boolean
  record?: QaRecord
  duplicate?: boolean
  dispatch?: any
  error?: string
} {
  const created = qaData.createQaQuestion(project, question)
  if (!created.ok || !created.record) return { ok: false, error: created.error || '没记下问题' }
  if (created.duplicate) {
    // 同一个问题还在查：不重复开单，把现有这条返回给界面
    const cur = qaData.reloadQaRecord(created.record.id)
    return { ok: true, record: (cur.ok && cur.record) ? cur.record : created.record, duplicate: true }
  }
  const sent = dispatchRecord(created.record)
  const cur = qaData.reloadQaRecord(created.record.id)
  return {
    ok: true,
    record: (cur.ok && cur.record) ? cur.record : created.record,
    duplicate: false,
    dispatch: sent.dispatch,
  }
}

export function requeryQa(id: string): {
  ok: boolean
  record?: QaRecord
  dispatch?: any
  error?: string
} {
  const reset = qaData.resetQaForRequery(id)
  if (!reset.ok || !reset.record) return { ok: false, error: reset.error || '这条问答找不到' }
  const sent = dispatchRecord(reset.record)
  const cur = qaData.reloadQaRecord(reset.record.id)
  return {
    ok: true,
    record: (cur.ok && cur.record) ? cur.record : reset.record,
    dispatch: sent.dispatch,
  }
}

/** 主进程里给界面 / 测试用的一步到位读口（与记录同源，不会出现第二套口径）。 */
export function listQa(project?: string): { ok: boolean; records: QaRecord[]; error?: string } {
  return qaData.listQaRecords(project)
}
