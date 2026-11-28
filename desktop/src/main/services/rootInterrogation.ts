/**
 * 根基拷问 · 主进程读口（2026-11-28 · 问卷出口重构第三件）
 *
 * 只读：方针卡 + 有效决策 + 未完成卡 → 5 个带具体证据的问题 → Markdown。
 * 不调模型、不写盘；答案由人/DSH 走 `decision_propose` 落待审批。
 *
 * ⚠ 项目 id 归一（2026-11-28 暮雨报障「非法项目 id: 司天」）：
 *   决策页的筛选值以前直接拿决策里的 `项目` 字符串（`司天` / `方寸` / `绒花墨坊`），
 *   但方针卡路径要的是登记表 id（`sitian` / `fangcun-base` / `project-2`）。
 *   这里统一走 `shared/decisionScope`（与上下文包同一份口径），把名称/id 都归一成 id。
 */
import { getPolicy } from './policies'
import { loadDecisions } from '../data/decisions'
import { loadTasks, parseRegistry } from '../data'
import { buildProjectAlias, resolveDecisionScope } from '../../shared/decisionScope'
import { buildRootInterrogation, renderRootInterrogation } from '../../shared/rootInterrogation'

export interface RootInterrogationResult {
  ok: boolean
  markdown?: string
  meta?: ReturnType<typeof buildRootInterrogation>['meta']
  missing?: string[]
  error?: string
}

export function interrogateProject(rawProject: string): RootInterrogationResult {
  const raw = String(rawProject || '').trim()
  if (!raw) return { ok: false, error: '先选一个项目' }
  try {
    const registry = (parseRegistry() || []) as Array<{ id: string; name?: string }>
    const alias = buildProjectAlias(registry)
    const scope = resolveDecisionScope(raw, alias)
    if (scope.kind === 'global') return { ok: false, error: '「全局」不是项目；根基拷问要选一个具体项目' }
    const id = scope.kind === 'project' ? scope.id : raw
    const name = String(registry.find((p) => String(p.id || '') === id)?.name || raw)
    // 决策里可能写 id 也可能写中文名；两个都当同一个项目
    const aliases = Array.from(new Set([id, name, raw].map((x) => String(x || '').trim()).filter(Boolean)))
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
    const result = buildRootInterrogation({
      project: id,
      projectLabel: name,
      projectAliases: aliases,
      policy,
      decisions,
      cards,
    })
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
