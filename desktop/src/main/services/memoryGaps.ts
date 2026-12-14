/**
 * 记忆缺口推送（2026-12-14 · 记忆三刀 C）。
 *
 * 由来（卡 `1213-方寸还在丢东西--记不住项目司-e2df34de` 的同批问题）：用户原话
 * “方寸能规划项目了，再说”；而“永远不主动问”的正解不是装智能，是把**可枚举的缺**
 * 定时推到人眼前。这个模块只问两类，多一类都不做：
 *   ① 复核超期：有效记忆里 `复核` 超过 180 天的，按项目计数（`memory.reviewAgeDays`）；
 *   ② 项目记忆页状态：缺页 / 草稿 / 过期（`memory.readProjectMemory` 的三态）。
 *
 * 三条硬边界（与施工指南一致）：
 *   · **只推送，不插话**：方向是给人（NotificationCenter），不是让 agent 在会话里打断；
 *   · **不扫语义缺口**：不推断“应该知道什么”，那是智能层，方寸不做；
 *   · **同一缺只弹一次**：去重靠通知中心的 type+sourceId+key（key 带当前计数/状态），
 *     同一状态反复扫不重复弹；处理掉或状态变化才允许再弹一条。
 *
 * 频率：由 `notifier.startScanner` 的 1 小时定时器驱动（缺口不是分钟级变化）。
 * 通道：主进程落盘 + 通知中心（11/25 判例：主进程发，防渲染层后台节流）。
 */
import { parseRegistry } from '../data'
import {
  canonicalMemoryProject,
  readProjectMemory,
  reviewAgeDays,
  scanEntries,
  REVIEW_DAYS,
} from './memory'

export type MemoryGapKind = 'review-overdue' | 'page-missing' | 'page-draft' | 'page-stale'

export interface MemoryGap {
  project: string
  name: string
  kind: MemoryGapKind
  /** review-overdue = 超期条数；page-* 恒为 1（一个项目只有一页） */
  count: number
  /** 人话补充（最久多少天没核 / 页状态说明） */
  detail: string
}

export interface MemoryGapScan {
  gaps: MemoryGap[]
  projects: number
  /** 读不到记忆库时的原因（≠ 没有缺口：调用方不许据此把通知消解掉） */
  error?: string
}

/**
 * 扫出当前所有可枚举缺口。**纯读**（不写通知、不改记忆），便于测试与手动预览。
 *
 * ⚠ 页状态里的“草稿”**只收不推**：2026-12-13 已有 `project-memory-draft` 聚合通知
 * （`notifier.scanProjectMemoryDrafts`），同一件事不许两种通知（那正是用户说的噪音）。
 * 这里仍然把它收进来，是因为“缺口总览”要完整；推送在 `notifier.syncMemoryGapNotifications` 里按需筛。
 */
export function collectMemoryGaps(now: number = Date.now()): MemoryGapScan {
  let projects: any[] = []
  try {
    projects = parseRegistry(true) as any[]
  } catch (e: any) {
    return { gaps: [], projects: 0, error: '读不到项目登记表：' + String(e?.message || e) }
  }

  let entries: any[] = []
  try {
    entries = scanEntries() as any[]
  } catch (e: any) {
    return { gaps: [], projects: projects.length, error: '读不到记忆库：' + String(e?.message || e) }
  }

  // 按项目归并“有效且未过期”的条目；跨项目条目不属于任何一个项目，不参与计数。
  const byProject = new Map<string, { over: number; oldestDays: number }>()
  for (const r of entries) {
    if (String(r?.status || '') !== '有效') continue
    if (r?.expired) continue
    const pid = canonicalMemoryProject(String(r?.project || '')).value
    if (!pid) continue
    const age = reviewAgeDays(String(r?.review || ''), now)
    if (age === null || age <= REVIEW_DAYS) continue
    const hit = byProject.get(pid) || { over: 0, oldestDays: 0 }
    hit.over += 1
    hit.oldestDays = Math.max(hit.oldestDays, age)
    byProject.set(pid, hit)
  }

  const gaps: MemoryGap[] = []
  let counted = 0
  const seen = new Set<string>()
  for (const p of projects) {
    const pid = String(p?.id || '').trim()
    if (!pid || seen.has(pid)) continue
    seen.add(pid)
    counted += 1
    const name = String(p?.name || pid).trim() || pid

    const hit = byProject.get(pid)
    if (hit && hit.over > 0) {
      gaps.push({
        project: pid,
        name,
        kind: 'review-overdue',
        count: hit.over,
        detail: `最久的 ${hit.oldestDays} 天没核`,
      })
    }

    // 项目记忆页：缺页 / 草稿 / 过期三态分开说 —— 它们不是“没有历史”，是“没问过 / 没确认过 / 该重核”。
    const page = readProjectMemory(pid)
    if (!page || page.error) continue
    if (page.missing) {
      gaps.push({ project: pid, name, kind: 'page-missing', count: 1, detail: '还没有项目记忆页' })
    } else if (String(page.status || '').trim() === '草稿') {
      gaps.push({ project: pid, name, kind: 'page-draft', count: 1, detail: '状态还是“草稿”，用户还没确认' })
    } else if (page.stale) {
      gaps.push({
        project: pid,
        name,
        kind: 'page-stale',
        count: 1,
        detail: `页里写的“核实”是 ${page.reviewAgeDays} 天前`,
      })
    }
  }

  return { gaps, projects: counted }
}
