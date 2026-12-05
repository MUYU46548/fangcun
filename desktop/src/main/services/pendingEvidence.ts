/**
 * 「等你」从证据算（2026-12-05 · 卡 `等你从证据算不读状态字段同一个假清单第三-bb7230c8`）
 *
 * 由来：暮雨「同样的问题为什么再次发生？我点掉的东西还来问我？」
 * 病根：四套状态各说各话，尤其 `plan-memo` 的**任务状态**永远停在「待审批」，
 * 而它的**备忘状态**早就是「已采纳」——谁读任务状态，谁就报一张假清单。
 *
 * 所以 agent 侧要有一个**只有一处口径**的只读审计：
 *   · 只认证据：记忆看 `状态=待审批`；问卷看 `approvedAt/voidedAt/archivedAt`；
 *     规划备忘看 `plan_memo_status`；卡看 `状态=待验收/待审批`；决策看 `状态=待审批`；
 *   · 每条都带 `evidence`（依据字符串），agent 报「等你」时必须把它一起说出来；
 *   · 不写任何东西、不改任何状态。
 *
 * ⚠ 这里**不是** `待我处理` 面板的替身：面板是人的界面，这个输出是给 agent 的 JSON。
 *   两边读的是同一批文件，口径不一致时以本文件为准（面板那边也由同一批函数算）。
 */
import { loadTasks } from '../data'
import { loadDecisions } from '../data/decisions'
import { listDecks } from '../data/questionnaires'
import { scanEntries } from './memory'
import { isPlanMemo, planMemoStatusOf } from '../../shared/planMemo'

export type PendingKind = 'memory' | 'deck' | 'memo' | 'review' | 'decision' | 'card'

export interface PendingItem {
  kind: PendingKind
  id: string
  title: string
  /** 为什么算「等你」——必须能在盘上复核（不是"状态字段说它是"） */
  evidence: string
}

export interface PendingAudit {
  ok: boolean
  total: number
  byKind: Record<PendingKind, number>
  items: PendingItem[]
  /** 某一类读失败时的原因；读不到 ≠ 没有，要显式说出来 */
  error?: string
}

const CLOSED = new Set(['完成', '驳回', '已取消'])

const errText = (e: unknown): string => String((e as any)?.message || e)

/**
 * 真正的「等你」清单。**不读 plan-memo 的任务状态** —— 它只是历史遗留字段。
 * 任何一类读失败都记进 `error`，不把「读不到」当成「没有」。
 */
export function auditPendingEvidence(): PendingAudit {
  const items: PendingItem[] = []
  const errors: string[] = []

  // ① 记忆：只有「待审批」才算等你；有效/已撤销都不算
  try {
    for (const m of scanEntries()) {
      if (String(m.status || '') !== '待审批') continue
      items.push({
        kind: 'memory',
        id: String(m.id || m.file),
        title: String(m.claim || m.title || ''),
        evidence: `状态=待审批（${m.file}）`,
      })
    }
  } catch (e) { errors.push('记忆读不到：' + errText(e)) }

  // ② 问卷：approvedAt / voidedAt / archivedAt / replacedBy 四个都为假才算待答
  try {
    const d = listDecks()
    for (const deck of d.decks) {
      if (Number(deck.total) <= 0) continue
      if (deck.approved || deck.voided || deck.replacedBy || deck.archived) continue
      items.push({
        kind: 'deck',
        id: String(deck.deck),
        title: String(deck.title || deck.deck),
        evidence: `未批准（answered=${deck.answered}/${deck.total}，approved=${!!deck.approved}，voided=${!!deck.voided}）`,
      })
    }
  } catch (e) { errors.push('问卷读不到：' + errText(e)) }

  // ③ 卡：规划备忘只认 plan_memo_status（任务状态是历史遗留）；普通卡才看状态
  try {
    for (const t of loadTasks('active') as any[]) {
      const fm = t?.fm || {}
      const st = String(fm.status || '')
      if (CLOSED.has(st)) continue
      const title = String(fm.title || t.id)
      if (isPlanMemo(t)) {
        if (planMemoStatusOf(fm) !== '待读') continue
        items.push({ kind: 'memo', id: String(t.id), title, evidence: 'plan_memo_status=待读' })
      } else if (st === '待验收') {
        items.push({ kind: 'review', id: String(t.id), title, evidence: '状态=待验收' })
      } else if (st === '待审批') {
        items.push({ kind: 'card', id: String(t.id), title, evidence: '状态=待审批' })
      }
    }
  } catch (e) { errors.push('卡片读不到：' + errText(e)) }

  // ④ 决策：待审批的决策不算数（不进开工清单），但在「等你」里要出现
  try {
    for (const dec of loadDecisions()) {
      if (String(dec.状态 || '') !== '待审批') continue
      items.push({ kind: 'decision', id: String(dec.id), title: String(dec.内容 || dec.id), evidence: '状态=待审批' })
    }
  } catch (e) { errors.push('决策读不到：' + errText(e)) }

  const byKind: Record<PendingKind, number> = {
    memory: 0, deck: 0, memo: 0, review: 0, decision: 0, card: 0,
  }
  for (const it of items) byKind[it.kind] += 1
  return {
    ok: errors.length === 0,
    total: items.length,
    byKind,
    items,
    error: errors.length ? errors.join('；') : undefined,
  }
}
