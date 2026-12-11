/**
 * 全局搜索取数层 —— 卡 / 日志 / 记忆 / 决策四源（2026-12-11）
 *
 * 为什么要有这一层：四类数据本来各有各的搜索口（`search_tasks` / 日志页搜索 /
 * `memory_search` / 决策页过滤），但**没有一处能一次问“这事以前在哪提过”**。
 * 用户得先记住它在哪一类里，再去那一页搜第二遍 —— 记不住就等于搜不到。
 *
 * 三条纪律（与产品口径一致，别改）：
 *   ① **只读**：不写任何文件、不改任何卡；打开搜索面板不许改变任何状态。
 *   ② **单源失败不许整盘失败**：某一类读坏了，其余照出，并把读不出来的那类
 *      显式写进 `errors`（“读不到” ≠ “没有”，这条在本仓栽过多次）。
 *   ③ 打分与分组口径全在 `shared/globalSearch.ts` 的纯函数里，这里只负责“把磁盘上的字读出来”。
 */
import * as data from '../data'
import { loadDecisions } from '../data/decisions'
import { listLogs } from './logs'
import * as memoryService from './memory'
import { rankAndGroup, type SearchSource, type SearchResult } from '../../shared/globalSearch'

export interface GlobalSearchResponse {
  ok: boolean
  result: SearchResult
  /** 参与扫描的条数 —— 界面上要说清“在多少条里找的”，不许只给结果不说底数 */
  scanned: { task: number; log: number; memory: number; decision: number }
  /** 读不出来的源（逐条点名，不许静默当 0） */
  errors: string[]
}

const MAX_QUERY = 200

function textOf(...parts: Array<unknown>): string {
  return parts
    .map((p) => {
      if (p === null || p === undefined) return ''
      if (Array.isArray(p)) return p.join(' ')
      return String(p)
    })
    .filter(Boolean)
    .join('\n')
}

function logStatusLabel(e: any): string {
  if (e?.status === 'completed') return '已完成'
  if (e?.status === 'archived') return '已归档'
  return e?.running ? '进行中' : '待处理'
}

/**
 * 一次搜索。`opts.perKind` 控制每组最多几条（界面默认 5）。
 * 空查询直接返回空结果，不扫盘 —— 打开面板不等于列全库。
 */
export function searchAll(query: string, opts: { perKind?: number } = {}): GlobalSearchResponse {
  const q = String(query || '').slice(0, MAX_QUERY).trim()
  const scanned = { task: 0, log: 0, memory: 0, decision: 0 }
  const errors: string[] = []
  if (!q) {
    return { ok: true, result: rankAndGroup([], ''), scanned, errors }
  }

  const sources: SearchSource[] = []

  // ① 卡：含归档区（历史也要能搜到）；不按状态过滤 —— 过滤是用户点完结果之后的事
  try {
    const tasks = data.loadTasks('all')
    scanned.task = tasks.length
    for (const t of tasks) {
      const fm: any = t.fm || {}
      sources.push({
        kind: 'task',
        id: t.id,
        title: String(fm.title || t.id),
        text: textOf(t.body, fm.project, fm.tags, fm.assignee, fm.blockers, fm.batch),
        status: String(fm.status || ''),
        project: String(fm.project || ''),
        date: String(fm.updated || fm.created || ''),
      })
    }
  } catch (e: any) {
    errors.push('卡读不了：' + (e?.message || String(e)))
  }

  // ② 日志：全量读再自己打分 —— listLogs 的 query 是整串 includes，不支持多词 AND
  try {
    const logs = listLogs({})
    scanned.log = logs.length
    for (const e of logs as any[]) {
      sources.push({
        kind: 'log',
        id: String(e.id || ''),
        title: String(e.title || e.id || ''),
        text: textOf(e.content, e.nextSteps, e.project, e.taskIds, e.taskId, e.agentName),
        status: logStatusLabel(e),
        project: String(e.project || ''),
        date: String(e.logDate || e.created || ''),
      })
    }
  } catch (e: any) {
    errors.push('日志读不了：' + (e?.message || String(e)))
  }

  // ③ 记忆：召回交给记忆层（它管 scope / 过期 / 待审批的过滤），打分仍走同一套口径。
  // ⚠ record:false —— 全局搜索是只读扫描，不能把用户每敲一个字都记成“用过了”。
  try {
    const r = memoryService.searchMemory({ q, limit: 60, record: false } as any)
    const rows: any[] = Array.isArray(r?.rows) ? r.rows : []
    scanned.memory = rows.length
    for (const m of rows) {
      sources.push({
        kind: 'memory',
        id: String(m.id || ''),
        title: String(m.claim || m.title || m.id || ''),
        text: textOf(m.claim, m.evidence, m.project, m.scope, m.type),
        status: String(m.status || ''),
        project: String(m.project || ''),
        date: String(m.time || ''),
      })
    }
  } catch (e: any) {
    errors.push('记忆读不了：' + (e?.message || String(e)))
  }

  // ④ 决策：决策台账是 Markdown 表，字段是中文键（别按英文猜）
  try {
    const ds = loadDecisions()
    scanned.decision = ds.length
    for (const d of ds as any[]) {
      sources.push({
        kind: 'decision',
        id: String(d.id || ''),
        title: String(d.内容 || d.id || ''),
        text: textOf(d.内容, d.备注, d.出处, d.落地, d.生效范围, d.项目),
        status: String(d.状态 || ''),
        project: String(d.项目 || ''),
        date: String(d.日期 || d.更新 || ''),
      })
    }
  } catch (e: any) {
    errors.push('决策读不了：' + (e?.message || String(e)))
  }

  return {
    ok: true,
    result: rankAndGroup(sources, q, { perKind: opts.perKind }),
    scanned,
    errors,
  }
}
