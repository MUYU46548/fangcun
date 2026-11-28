/**
 * 施工单草稿（2026-11-28 · 暮雨问卷 Q1：优先 B，C 兜底）
 *
 * B = 出卷/定决策时 AI 先写好「交付物 + 验收判据」，开单时直接带出；
 * C = 没草稿时点「AI 起草」派给 DSH（慢，十几分钟起步），回来再填。
 *
 * 草稿不放任务卡（那会污染看板），也不塞进 decisions.md 的字段（会破坏与 Python CLI 的逐字节兼容）；
 * 单独一个 `task-data/workorders.json`，按决策 id 索引。**只读**：写口在 CLI `tegula workorder-draft`，
 * 桌面不提供“改草稿”的 IPC —— 免得多一个没人管的写通道。
 */
import * as fs from 'fs'
import * as path from 'path'
import { getTaskDir } from './index'
import { loadDecisions } from './decisions'
import { createTask } from './tasks'
import { buildWorkOrderBody, defaultWorkTitle, validateWorkOrder, normalizeCriteria, type WorkDraft } from '../../shared/decisionWork'

export type WorkDraftMap = Record<string, WorkDraft>

function draftsPath(): string {
  return path.join(getTaskDir(), 'workorders.json')
}

function cleanDraft(raw: any): WorkDraft | null {
  if (!raw || typeof raw !== 'object') return null
  const deliverable = String(raw.deliverable || '').trim()
  const criteria = normalizeCriteria(raw.criteria)
  if (!deliverable || !criteria.length) return null
  return {
    title: String(raw.title || '').trim() || undefined,
    deliverable,
    criteria,
    owner: String(raw.owner || '').trim() || undefined,
    priority: String(raw.priority || '').trim() || undefined,
  }
}

/** 读草稿；坏文件/坏条目静默跳过（开单表单会显示“没有 AI 草稿”，不拿假草稿骗人） */
export function loadWorkOrderDrafts(): WorkDraftMap {
  const p = draftsPath()
  if (!fs.existsSync(p)) return {}
  let parsed: any
  try {
    parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
  } catch {
    return {}
  }
  const src = parsed && typeof parsed === 'object' && parsed.drafts && typeof parsed.drafts === 'object'
    ? parsed.drafts
    : parsed
  const out: WorkDraftMap = {}
  if (!src || typeof src !== 'object') return out
  for (const [id, raw] of Object.entries(src)) {
    if (!/^D-\d+$/.test(String(id))) continue
    const d = cleanDraft(raw)
    if (d) out[id] = d
  }
  return out
}

/**
 * 开施工单（数据层真身；IPC 只做一层薄壳）。
 * 纯函数负责校验/正文；这里负责读决策、落卡。返回结构化结果，IPC 原样透出。
 */
export function openWorkOrder(input: any): { ok: boolean; id?: string; title?: string; message?: string; error?: string } {
  const rawIds = Array.isArray(input?.decisionIds) ? input.decisionIds : []
  const ids: string[] = Array.from(new Set(rawIds.map((x: any) => String(x || '').trim()).filter(Boolean)))
  if (!ids.length) return { ok: false, error: '至少选一条决策' }

  const all = loadDecisions()
  const picked = ids.map((id) => all.find((d) => d.id === id))
  if (picked.some((d) => !d)) return { ok: false, error: '有决策不存在，刷新后重试' }
  if (picked.some((d) => d!.状态 !== '有效')) return { ok: false, error: '只能从「有效」决策开单' }
  const projects = Array.from(new Set(picked.map((d) => String(d!.项目 || '').trim()).filter(Boolean)))
  if (projects.length > 1) return { ok: false, error: '一张施工单只能属于一个项目；请按项目分开开' }

  const title = String(input?.title || '').trim() || defaultWorkTitle(picked as any)
  const deliverable = String(input?.deliverable || '').trim()
  const criteria = normalizeCriteria(input?.criteria)
  const err = validateWorkOrder({ decisionIds: ids, title, deliverable, criteria })
  if (err) return { ok: false, error: err }

  const task = createTask({
    title,
    project: projects[0] || '',
    priority: String(input?.priority || '中'),
    assignee: String(input?.owner || ''),
    status: '待办',
    body: buildWorkOrderBody(picked as any, { deliverable, criteria }),
  })
  return {
    ok: true,
    id: task.id,
    title: task.fm.title,
    message: `已开施工单「${task.fm.title}」→ 看板·待办`,
  }
}
