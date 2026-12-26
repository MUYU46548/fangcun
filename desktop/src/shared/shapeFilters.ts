/**
 * 筹划记录列表的筛选 / 查找 / 排序（2026-12-26）。
 *
 * 纯函数：界面（ShapeView）与单元测试共用一份，避免“测试自己写一套”的口径分叉。
 * 只处理 ShapeSummary（列表行），不读盘、不改记录；匹配大小写不敏感，多个词按 AND。
 */
import { SHAPE_STATUSES, shapeStatusLabel, type ShapeSummary } from './shapePlanning'

export const SHAPE_NO_PROJECT = '__none__'
export type ShapeSortKey = 'updated-desc' | 'updated-asc' | 'status' | 'title-asc'

export interface ShapeListFilter {
  query?: string
  /** '' = 全部状态；否则为 ShapeStatus 值 */
  status?: string
  /** '' = 全部项目；SHAPE_NO_PROJECT = 未挂项目；否则为项目 id */
  project?: string
  sort?: ShapeSortKey
}

function text(v: unknown): string {
  return v === undefined || v === null ? '' : String(v)
}

function norm(s: string): string {
  return s.trim().toLowerCase()
}

function statusRank(s: string): number {
  const i = (SHAPE_STATUSES as readonly string[]).indexOf(s)
  return i < 0 ? SHAPE_STATUSES.length : i
}

/** 有没有生效中的筛选/搜索（排序不算筛选） */
export function isActiveShapeFilter(f: ShapeListFilter): boolean {
  return !!(norm(text(f.query)) || text(f.status).trim() || text(f.project).trim())
}

export interface ShapeProjectOption {
  value: string
  label: string
  count: number
}

/** 列表里出现过的项目（附条数）；“未挂项目”排在最后，只在其真有记录时出现 */
export function shapeProjectOptions(
  list: ShapeSummary[],
  labelOf: (id: string) => string = (id) => id,
): ShapeProjectOption[] {
  const counts = new Map<string, { label: string; count: number }>()
  let none = 0
  for (const r of list) {
    const pid = text(r.project).trim()
    if (!pid) { none++; continue }
    const cur = counts.get(pid)
    if (cur) cur.count++
    else counts.set(pid, { label: labelOf(pid) || pid, count: 1 })
  }
  const rows = Array.from(counts.entries())
    .map(([value, x]) => ({ value, label: x.label, count: x.count }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'))
  if (none > 0) rows.push({ value: SHAPE_NO_PROJECT, label: '未挂项目', count: none })
  return rows
}

export function filterShapeSummaries(
  list: ShapeSummary[],
  filter: ShapeListFilter = {},
  opts: { labelOf?: (id: string) => string } = {},
): ShapeSummary[] {
  const labelOf = opts.labelOf || ((id: string) => id)
  const tokens = norm(text(filter.query)).split(/\s+/).filter(Boolean)
  const status = text(filter.status).trim()
  const project = text(filter.project).trim()

  const matched = (Array.isArray(list) ? list : []).filter((r) => {
    if (status && r.status !== status) return false
    if (project === SHAPE_NO_PROJECT) {
      if (text(r.project).trim()) return false
    } else if (project && text(r.project).trim() !== project) {
      return false
    }
    if (!tokens.length) return true
    const hay = norm([
      r.id, r.title, r.idea,
      r.project, r.project ? labelOf(r.project) : '',
      shapeStatusLabel(r.status), r.status,
    ].join(' '))
    return tokens.every((t) => hay.includes(t))
  })

  const sort = filter.sort || 'updated-desc'
  const copy = matched.slice()
  copy.sort((a, b) => {
    switch (sort) {
      case 'updated-asc':
        return text(a.updatedAt).localeCompare(text(b.updatedAt)) || text(a.id).localeCompare(text(b.id))
      case 'status':
        return statusRank(a.status) - statusRank(b.status)
          || text(b.updatedAt).localeCompare(text(a.updatedAt))
          || text(a.id).localeCompare(text(b.id))
      case 'title-asc': {
        const t = text(a.title).localeCompare(text(b.title), 'zh-Hans-CN')
        return t || text(a.id).localeCompare(text(b.id))
      }
      case 'updated-desc':
      default:
        return text(b.updatedAt).localeCompare(text(a.updatedAt)) || text(a.id).localeCompare(text(b.id))
    }
  })
  return copy
}
