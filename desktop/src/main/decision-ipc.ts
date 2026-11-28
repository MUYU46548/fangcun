/**
 * Fangcun Desktop — 决策卡 IPC 通道（2026-10-12，AI 规划包第 3 件）
 * 语义独立于 LLM：纯本地 CRUD。桌面与 Python CLI 双腿同文件（decisions.md）。
 *
 * 2026-11-28 加「决策 → 施工单」：
 *   · `decision:list` 多带两个只读字段：`work`（未开工/施工中/已落地/明确不做）与 `draft`（AI 预写草稿）。
 *   · `decision:openTask` 真正建卡 —— 真身在 `data/workorders.ts#openWorkOrder`（可纯 Node 测），这里只薄壳。
 */
import { guardedHandle } from './guarded-ipc'
import {
  loadDecisions,
  addDecision,
  setDecisionStatus,
  updateDecision,
  deleteDecision,
  DecisionInput,
  DecisionPatch,
  DecisionStatus,
} from './data/decisions'
import { loadTasks } from './data/index'
import { loadWorkOrderDrafts, openWorkOrder } from './data/workorders'
import { deriveWorkStatus, type WorkDraft } from '../shared/decisionWork'

export function registerDecisionIpcHandlers(): void {
  guardedHandle('decision:list', () => {
    const items = loadDecisions()
    const drafts = loadWorkOrderDrafts()
    // `loadTasks('all')` 才看得到已归档的完成卡；只看 active 会把“已落地”永远算成未开工。
    const cards = loadTasks('all').map((t: any) => ({
      id: t.id,
      status: String(t.fm?.status || ''),
      title: String(t.fm?.title || ''),
      body: String(t.body || ''),
    }))
    return {
      ok: true as const,
      items: items.map((d) => ({
        ...d,
        work: deriveWorkStatus(d, cards),
        draft: (drafts[d.id] || null) as WorkDraft | null,
      })),
    }
  })

  guardedHandle('decision:add', (_event, input: DecisionInput) => {
    return addDecision(input)
  })

  guardedHandle('decision:setStatus', (_event, id: string, status: DecisionStatus, note?: string) => {
    return setDecisionStatus(id, status, note)
  })

  // 2026-10-17 暮雨第 5 条：决策原来只能新增和改状态，改错一个字就只能撤销重记、写错一条就永久留着。
  guardedHandle('decision:update', (_event, id: string, patch: DecisionPatch) => {
    return updateDecision(id, patch)
  })

  guardedHandle('decision:delete', (_event, id: string) => {
    return deleteDecision(id)
  })

  /**
   * 开施工单（2026-11-28 · 问卷 S1–S5 全 A / Q1 B+C）。
   * 只做一件事：把选中的决策 + 交付物 + 机器判据写成一张**待办卡**。
   * 不替执行 agent 答开工拷问；卡上没有那 5 行，agent 进不了「进行中」。
   */
  guardedHandle('decision:openTask', (_event, input: any) => {
    return openWorkOrder(input)
  })
}
