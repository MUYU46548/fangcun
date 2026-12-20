/**
 * 验收页数据（2026-12-15 · 卡 72c9db7d 第四刀）
 *
 * 用户要的不是“代码测试全绿”，是打开一页看：**产物 + 证据 + 好 / 不好**。
 * 验收结论落在 `task-data/验收/<project>.md`：
 *   - S-01 · 好 · 证据：… · 更新：YYYY-MM-DD HH:mm
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir } from './index'
import { updatePlanSliceStatusInText, verdictToSliceStatus } from '../../shared/planArtifact'

export type SliceVerdict = '好' | '不好' | '未验'

export interface AcceptanceEntry {
  sliceId: string
  verdict: SliceVerdict
  evidence: string
  at: string
}

export interface AcceptanceDoc {
  exists: boolean
  path: string
  relPath: string
  entries: Record<string, AcceptanceEntry>
  /**
   * 任务卡验收（2026-12-20 · 新规划流程）：按任务卡 id 记（不是旧计划切片 S-xx）。
   * 同一份 `task-data/验收/<project>.md`，分节存；旧 entries 一字不动。
   */
  cardEntries: Record<string, AcceptanceEntry>
}

export function acceptanceFile(project: string): string {
  return path.join(getTaskDir(), '验收', `${String(project || '').trim()}.md`)
}

function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
}

export function readAcceptance(project: string): AcceptanceDoc {
  const pid = String(project || '').trim()
  const file = acceptanceFile(pid)
  const relPath = `task-data/验收/${pid}.md`
  const empty: AcceptanceDoc = { exists: false, path: file, relPath, entries: {}, cardEntries: {} }
  if (!pid || !fs.existsSync(file)) return empty
  const text = readText(file)
  const entries: Record<string, AcceptanceEntry> = {}
  const cardEntries: Record<string, AcceptanceEntry> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const m = /^[-*]\s+([^\s·]+)\s*·\s*(好|不好|未验)\s*(?:·\s*证据\s*[:：]\s*(.*?))?\s*(?:·\s*更新\s*[:：]\s*(.+))?$/.exec(line)
    if (!m) continue
    const id = String(m[1] || '').trim()
    if (!id) continue
    const entry: AcceptanceEntry = {
      sliceId: id,
      verdict: m[2] as SliceVerdict,
      evidence: String(m[3] || '').trim(),
      at: String(m[4] || '').trim(),
    }
    if (/^S[-\w]*\d+$/i.test(id)) entries[id.toUpperCase()] = { ...entry, sliceId: id.toUpperCase() }
    else cardEntries[id] = entry
  }
  return { exists: true, path: file, relPath, entries, cardEntries }
}

function renderAcceptanceFile(pid: string, slices: Record<string, AcceptanceEntry>, cards: Record<string, AcceptanceEntry>): string {
  const lines: string[] = [
    `# 验收 · ${pid}`,
    '',
    '> 方寸 · 验收页：每个交付物或任务卡一条结论（好 / 不好）+ 证据。',
    '',
  ]
  const sliceIds = Object.keys(slices).sort()
  if (sliceIds.length) {
    lines.push('## 切片验收')
    for (const id of sliceIds) {
      const e = slices[id]
      lines.push(`- ${id} · ${e.verdict}${e.evidence ? ` · 证据：${e.evidence}` : ''}${e.at ? ` · 更新：${e.at}` : ''}`)
    }
    lines.push('')
  }
  const cardIds = Object.keys(cards).sort()
  if (cardIds.length) {
    lines.push('## 任务卡验收')
    for (const id of cardIds) {
      const e = cards[id]
      lines.push(`- ${id} · ${e.verdict}${e.evidence ? ` · 证据：${e.evidence}` : ''}${e.at ? ` · 更新：${e.at}` : ''}`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function stampNow(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function setSliceVerdict(
  project: string,
  sliceId: string,
  verdict: SliceVerdict,
  evidence = '',
): {
  ok: boolean
  path?: string
  relPath?: string
  error?: string
  at?: string
  /** 回写进规划产物的切片状态（未做 / 可验 / 被验）；没有同步成功就带 statusError */
  sliceStatus?: string
  statusSynced?: boolean
  statusError?: string
} {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 ID 不合法' }
  const sid = String(sliceId || '').trim().toUpperCase()
  if (!/^S[-\w]*\d+$/.test(sid)) return { ok: false, error: '切片编号不合法' }
  if (!['好', '不好', '未验'].includes(verdict)) return { ok: false, error: '验收结论只能是 好 / 不好 / 未验' }
  const doc = readAcceptance(pid)
  const at = stampNow()
  const clean = String(evidence || '').replace(/[\r\n]+/g, ' ').trim()
  const next: Record<string, AcceptanceEntry> = {
    ...doc.entries,
    [sid]: { sliceId: sid, verdict, evidence: clean, at },
  }
  const file = acceptanceFile(pid)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, renderAcceptanceFile(pid, next, doc.cardEntries || {}))
  } catch (e: any) {
    return { ok: false, error: '写入验收失败：' + (e?.message || e) }
  }
  // 2026-12-16（卡 6e59cfb7）：验收页的“好 / 不好”回写规划里的切片状态。
  // 好 → 被验（建当前施工卡会跳过）；不好 → 未做（还要返工，别跳过）；未验 → 可验。
  // 只改 `- 状态：` 行，不动规划正文 / 批准标记；写不进去不吞掉已经落盘的验收结论。
  const nextStatus = verdictToSliceStatus(verdict)
  const planFile = path.join(getTaskDir(), '规划', `${pid}.md`)
  if (!fs.existsSync(planFile)) {
    return {
      ok: true, path: file, relPath: `task-data/验收/${pid}.md`, at,
      sliceStatus: nextStatus, statusSynced: false,
      statusError: '规划产物不存在，验收已记下，但切片状态没有同步',
    }
  }
  try {
    const before = fs.readFileSync(planFile, 'utf-8')
    const upd = updatePlanSliceStatusInText(before, sid, nextStatus)
    if (!upd.ok) {
      return {
        ok: true, path: file, relPath: `task-data/验收/${pid}.md`, at,
        sliceStatus: nextStatus, statusSynced: false,
        statusError: (upd.error || '切片状态没有同步'),
      }
    }
    if (upd.changed) atomicWrite(planFile, upd.text)
    return { ok: true, path: file, relPath: `task-data/验收/${pid}.md`, at, sliceStatus: nextStatus, statusSynced: true }
  } catch (e: any) {
    return {
      ok: true, path: file, relPath: `task-data/验收/${pid}.md`, at,
      sliceStatus: nextStatus, statusSynced: false,
      statusError: '验收已记下，但切片状态写入失败：' + String(e?.message || e),
    }
  }
}

/**
 * 任务卡验收（2026-12-20 · 新规划页）：对当前施工卡 / 待验收卡点“好 / 不好” + 证据。
 *
 * 与旧切片验收区分：这里只写 `task-data/验收/<project>.md` 的“任务卡验收”节，
 * **不碰旧 `task-data/规划/<project>.md` 的切片状态**（旧规划已标砖，不能再被写）。
 */
export function setCardVerdict(
  project: string,
  cardId: string,
  verdict: SliceVerdict,
  evidence = '',
): { ok: boolean; path?: string; relPath?: string; error?: string; at?: string } {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 ID 不合法' }
  const cid = String(cardId || '').trim()
  if (!/^[\w-]{3,}$/.test(cid)) return { ok: false, error: '任务卡 ID 不合法' }
  if (!['好', '不好', '未验'].includes(verdict)) return { ok: false, error: '验收结论只能是 好 / 不好 / 未验' }
  const doc = readAcceptance(pid)
  const at = stampNow()
  const clean = String(evidence || '').replace(/[\r\n]+/g, ' ').trim()
  const next: Record<string, AcceptanceEntry> = {
    ...(doc.cardEntries || {}),
    [cid]: { sliceId: cid, verdict, evidence: clean, at },
  }
  const file = acceptanceFile(pid)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, renderAcceptanceFile(pid, doc.entries || {}, next))
  } catch (e: any) {
    return { ok: false, error: '写入验收失败：' + (e?.message || e) }
  }
  return { ok: true, path: file, relPath: `task-data/验收/${pid}.md`, at }
}
