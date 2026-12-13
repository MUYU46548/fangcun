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
  supersedeDecision,
  amendDecision,
  updateDecision,
  deleteDecision,
  DecisionInput,
  DecisionPatch,
  DecisionStatus,
} from './data/decisions'
import { loadTasks } from './data/index'
import { loadWorkOrderDrafts, openWorkOrder } from './data/workorders'
import { deriveWorkStatus, extractDecisionIds, type WorkDraft } from '../shared/decisionWork'
import * as notifier from './services/notifier'

/**
 * 决策一改就同步「待审批」通知（2026-12-09 · 卡 bc08cefc）。
 * 用户原话是「决策待批……永远不会通知我去看」—— 光有角标不够，托盘里看不见。
 * 失败不影响决策本身：通知是提醒，不是数据。
 */
function syncDecisionNotify(): void {
  try { notifier.syncDecisionPendingNotifications() } catch { /* 通知失败不影响决策写入 */ }
}

export function registerDecisionIpcHandlers(): void {
  guardedHandle('decision:list', () => {
    const items = loadDecisions()
    const drafts = loadWorkOrderDrafts()
    // `loadTasks('all')` 才看得到已归档的完成卡；只看 active 会把“已落地”永远算成未开工。
    // 2026-12-10 性能修复：`deriveWorkStatus` 是「每条决策 × 每张卡」调用；
    // 卡正文抽 id 在这里**只算一次**（此前每对都重跑正则，498 张卡时
    // 一次 `decision:list` 卡几十秒，装机后表现为全界面点不动）。
    const cards = loadTasks('all').map((t: any) => {
      const body = String(t.body || '')
      return {
        id: t.id,
        status: String(t.fm?.status || ''),
        title: String(t.fm?.title || ''),
        body,
        ids: extractDecisionIds(body),
      }
    })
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
    const r = addDecision(input)
    syncDecisionNotify()
    return r
  })

  guardedHandle('decision:setStatus', (_event, id: string, status: DecisionStatus, note?: string) => {
    const r = setDecisionStatus(id, status, note)
    syncDecisionNotify()
    return r
  })

  // S-02 ADR（2026-12-13）：一条决定取代另一条，两头都写。旧记录只改状态与指针，不改正文。
  guardedHandle('decision:supersede', (_event, oldId: string, newId: string) => {
    const r = supersedeDecision(oldId, newId)
    syncDecisionNotify()
    return r
  })

  // S-02 amended（2026-12-13）：部分推翻。状态仍是有效，只写两头指针 + 被修正的部分。
  guardedHandle('decision:amend', (_event, oldId: string, newId: string, part: string) => {
    const r = amendDecision(oldId, newId, part)
    syncDecisionNotify()
    return r
  })

  // 2026-10-17 暮雨第 5 条：决策原来只能新增和改状态，改错一个字就只能撤销重记、写错一条就永久留着。
  guardedHandle('decision:update', (_event, id: string, patch: DecisionPatch) => {
    const r = updateDecision(id, patch)
    syncDecisionNotify()
    return r
  })

  guardedHandle('decision:delete', (_event, id: string) => {
    const r = deleteDecision(id)
    syncDecisionNotify()
    return r
  })

  /**
   * 立刻按当前真实待审批数同步一次通知（2026-12-09）。
   * 两处用它：① 决策页关/开「待审批提醒」开关后，要当场把已有通知清掉或补上；
   * ② 测试与诊断要一个确定性的入口，不用等 60s 主扫描。
   */
  guardedHandle('decisionNotifyPending', () => {
    const r = notifier.syncDecisionPendingNotifications()
    return { ok: true as const, created: r.created, resolved: r.resolved, count: r.count }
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
