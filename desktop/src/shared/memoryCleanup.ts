/**
 * 存量记忆四组分类（2026-12-26 · 只做派生，不改任何 claim 状态）。
 *
 * 口径（对应筹划说明）：
 *   · 明显该撤：空泛/缺原文、测试占位、常识废话、一次性事件、已过时/已修复、错误结论；
 *   · 重复可合并：同类型、同作用域、覆盖度 >= 30% 的簇；
 *   · 保留：用户钉住的条目，或带“为什么值得记”且证据充分的新条目；
 *   · 待核：其余旧条目（尤其缺“为什么值得记”的），保留不动。
 *
 * 四组必须不重不漏：按 明显 -> 重复 -> 保留 -> 待核 依次分配，每个 id 只落一组。
 */

import { clusterEntries } from './memoryMerge'

export type CleanupGroupKey = 'obvious' | 'duplicate' | 'keep' | 'review'

export interface CleanupEntry {
  id: string
  file: string
  claim: string
  type: string
  project: string
  scopeV3: string
  evidence: string
  source: string
  why: string
  pinned: boolean
  importance: number
  confidence: number
  time: string
}

export interface CleanupItem {
  id: string
  file: string
  claim: string
  type: string
  project: string
  pinned: boolean
  reason: string
}

export interface CleanupCluster {
  ids: string[]
  claims: string[]
  why: string
}

export interface CleanupGroup {
  key: CleanupGroupKey
  label: string
  rule: string
  count: number
  items: CleanupItem[]
  clusters: CleanupCluster[]
}

export interface CleanupPlan {
  total: number
  groups: Record<CleanupGroupKey, CleanupGroup>
}

const OBVIOUS_RULES: Array<{ reason: string; reject: '常识' | '一次性' | '错误' | '不值得记'; test: (e: CleanupEntry) => boolean }> = [
  { reason: '空泛：缺一句话或缺原文', reject: '不值得记', test: (e) => !String(e.claim || '').trim() || String(e.claim).trim().length < 10 || !String(e.evidence || '').trim() || String(e.evidence).trim().length < 12 },
  { reason: '测试/占位记忆', reject: '不值得记', test: (e) => /测试记忆|测试条目|占位记忆|临时测试/.test(e.claim) },
  { reason: '常识废话：本来就应该知道', reject: '常识', test: (e) => /本来就应该知道|本来就该知道|谁都知道|显而易见|这是常识/.test(e.claim) },
  { reason: '一次性事件：只描述本次', reject: '一次性', test: (e) => /一次性事件|临时事件|只此一次|这次做完就|过了这阵/.test(e.claim) },
  { reason: '已过时/已修复的状态', reject: '一次性', test: (e) => /(?:已经?修复|已解决|已上线|已发布)[。！!]?$/.test(e.claim.trim()) && e.claim.trim().length < 60 },
  { reason: '错误结论', reject: '错误', test: (e) => /错误结论|这条是错的|结论不成立/.test(e.claim) },
]

export function obviousCleanupReason(e: CleanupEntry): { reason: string; reject: '常识' | '一次性' | '错误' | '不值得记' } | null {
  for (const r of OBVIOUS_RULES) if (r.test(e)) return { reason: r.reason, reject: r.reject }
  return null
}

export function cleanupRejectReason(reason: string): '常识' | '一次性' | '错误' | '不值得记' {
  if (/常识/.test(reason)) return '常识'
  if (/一次性|过时|修复/.test(reason)) return '一次性'
  if (/错误/.test(reason)) return '错误'
  return '不值得记'
}

export function buildCleanupPlan(entries: readonly CleanupEntry[]): CleanupPlan {
  const rows = entries.slice()
  const located = new Set<string>()
  const obvious: CleanupItem[] = []
  const duplicate: CleanupItem[] = []
  const keep: CleanupItem[] = []
  const review: CleanupItem[] = []
  const clusters: CleanupCluster[] = []
  const itemOf = (e: CleanupEntry, reason: string): CleanupItem => ({
    id: e.id, file: e.file, claim: e.claim, type: e.type, project: e.project, pinned: e.pinned, reason,
  })

  // ① 明显该撤
  for (const e of rows) {
    if (!e.id || located.has(e.id)) continue
    const hit = obviousCleanupReason(e)
    if (!hit) continue
    located.add(e.id)
    obvious.push(itemOf(e, hit.reason))
  }

  // ② 重复可合并：只在剩余条目里聚类，保留原句最长者（由合并服务执行）
  const rest = rows.filter((e) => e.id && !located.has(e.id))
  const cluster = clusterEntries(rest.map((e) => ({
    id: e.id,
    scope: e.scopeV3 || 'world',
    kind: e.type || '未标类型',
    claim: e.claim,
    evidence: e.evidence,
  })), { minOverlap: 0.3 })
  for (const c of cluster) {
    if (c.ids.length < 2) continue
    const picked = c.ids.filter((id) => !located.has(id))
    if (picked.length < 2) continue
    for (const id of picked) located.add(id)
    const byId = new Map(rest.map((e) => [e.id, e]))
    const items = picked.map((id) => {
      const e = byId.get(id)!
      return itemOf(e, '同类型同作用域，句子覆盖度 ≥ 30%')
    })
    clusters.push({
      ids: picked,
      claims: picked.map((id) => byId.get(id)!.claim),
      why: `${c.kind} / ${c.scope}：${picked.length} 条说的是同一件事，合并保留最长原句`,
    })
    duplicate.push(...items)
  }

  // ③ 保留 / ④ 待核
  for (const e of rest) {
    if (located.has(e.id)) continue
    located.add(e.id)
    const why = String(e.why || '').trim()
    const evidenceOk = String(e.evidence || '').trim().length >= 20
    if (e.pinned || (why && evidenceOk)) keep.push(itemOf(e, e.pinned ? '你钉住的条目' : '带“为什么值得记”且证据充分'))
    else review.push(itemOf(e, why ? '价值或时效待用户确认' : '旧条目缺“为什么值得记”，保留待核'))
  }

  const mk = (key: CleanupGroupKey, label: string, rule: string, items: CleanupItem[], groupClusters: CleanupCluster[] = []): CleanupGroup => ({
    key, label, rule, count: items.length, items, clusters: groupClusters,
  })
  return {
    total: rows.length,
    groups: {
      obvious: mk('obvious', '明显该撤', '空泛/缺原文、测试占位、常识废话、一次性事件、已过时/已修复、错误结论（按规则命中，先看样例再确认）', obvious),
      duplicate: mk('duplicate', '重复可合并', '同类型、同作用域，句子覆盖度 ≥ 30% 的簇；合并保留最长原句，其余标已撤销并被合并，文件不删', duplicate, clusters),
      keep: mk('keep', '保留', '你钉住的条目，或带“为什么值得记”且证据充分的新条目；不动', keep),
      review: mk('review', '待核', '其余旧条目（尤其缺“为什么值得记”的）；先保留不动，等你逐条确认', review),
    },
  }
}
