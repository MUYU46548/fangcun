/**
 * 根基拷问 · 主进程读口（2026-11-28 · 问卷出口重构第三件）
 *
 * 只读：方针卡 + 有效决策 + 未完成卡 → 5 个带具体证据的问题 → Markdown。
 * 不调模型、不写盘；答案由人/DSH 走 `decision_propose` 落待审批。
 */
import { getPolicy } from './policies'
import { loadDecisions } from '../data/decisions'
import { loadTasks } from '../data'
import { buildRootInterrogation, renderRootInterrogation } from '../../shared/rootInterrogation'

export interface RootInterrogationResult {
  ok: boolean
  markdown?: string
  meta?: ReturnType<typeof buildRootInterrogation>['meta']
  missing?: string[]
  error?: string
}

export function interrogateProject(projectId: string): RootInterrogationResult {
  const id = String(projectId || '').trim()
  if (!id) return { ok: false, error: '先选一个项目' }
  try {
    const policy = getPolicy(id)
    const decisions = loadDecisions().map((d) => ({
      id: d.id,
      内容: d.内容,
      状态: d.状态,
      项目: d.项目,
      落地: d.落地,
      日期: d.日期,
    }))
    const cards = loadTasks('all').map((t: any) => ({
      id: t.id,
      title: String(t.fm?.title || ''),
      status: String(t.fm?.status || ''),
      project: String(t.fm?.project || ''),
      priority: String(t.fm?.priority || ''),
      updated: String(t.fm?.updated || ''),
      created: String(t.fm?.created || ''),
      body: String(t.body || ''),
    }))
    const result = buildRootInterrogation({ project: id, policy, decisions, cards })
    return {
      ok: true,
      markdown: renderRootInterrogation(result),
      meta: result.meta,
      missing: result.missing,
    }
  } catch (e: any) {
    return { ok: false, error: `生成拷问卷失败：${e?.message || e}` }
  }
}
