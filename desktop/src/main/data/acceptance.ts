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
  const empty: AcceptanceDoc = { exists: false, path: file, relPath, entries: {} }
  if (!pid || !fs.existsSync(file)) return empty
  const text = readText(file)
  const entries: Record<string, AcceptanceEntry> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const m = /^[-*]\s+(S[-\w]*\d+)\s*·\s*(好|不好|未验)\s*(?:·\s*证据\s*[:：]\s*(.*?))?\s*(?:·\s*更新\s*[:：]\s*(.+))?$/.exec(line)
    if (!m) continue
    entries[m[1].toUpperCase()] = {
      sliceId: m[1].toUpperCase(),
      verdict: m[2] as SliceVerdict,
      evidence: String(m[3] || '').trim(),
      at: String(m[4] || '').trim(),
    }
  }
  return { exists: true, path: file, relPath, entries }
}

export function setSliceVerdict(
  project: string,
  sliceId: string,
  verdict: SliceVerdict,
  evidence = '',
): { ok: boolean; path?: string; relPath?: string; error?: string; at?: string } {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 ID 不合法' }
  const sid = String(sliceId || '').trim().toUpperCase()
  if (!/^S[-\w]*\d+$/.test(sid)) return { ok: false, error: '切片编号不合法' }
  if (!['好', '不好', '未验'].includes(verdict)) return { ok: false, error: '验收结论只能是 好 / 不好 / 未验' }
  const doc = readAcceptance(pid)
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const at = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  const clean = String(evidence || '').replace(/[\r\n]+/g, ' ').trim()
  const next: Record<string, AcceptanceEntry> = {
    ...doc.entries,
    [sid]: { sliceId: sid, verdict, evidence: clean, at },
  }
  const lines: string[] = [
    `# 验收 · ${pid}`,
    '',
    '> 方寸 · 验收页：每个交付物切片一条结论（好 / 不好）+ 证据。',
    '',
    '## 切片验收',
  ]
  for (const id of Object.keys(next).sort()) {
    const e = next[id]
    lines.push(`- ${id} · ${e.verdict}${e.evidence ? ` · 证据：${e.evidence}` : ''}${e.at ? ` · 更新：${e.at}` : ''}`)
  }
  lines.push('')
  const file = acceptanceFile(pid)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, lines.join('\n'))
    return { ok: true, path: file, relPath: `task-data/验收/${pid}.md`, at }
  } catch (e: any) {
    return { ok: false, error: '写入验收失败：' + (e?.message || e) }
  }
}
