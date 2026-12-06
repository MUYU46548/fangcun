/**
 * 规划硬证据包（2026-12-05 · 抄 WorkBuddy 规划入口的第 2 刀）
 *
 * 病根：规划任务书以前只有「项目是什么」，没有「现在到底是什么样」。
 * 于是 agent 从零想、或者重新问用户要已经有的东西；司天那种"做过的东西还在没"也没人知道。
 *
 * 2026-12-05 暮雨校正：日志的「下一步」主要记 bug / 反馈，不是计划 ——
 * 所以这里只带**日志正文节选**（上轮做到哪、留了什么），不把「下一步」当证据。
 *
 * 四块（有就带，没有就不占字节）：
 *   ① 未完成卡（进行中 > 待验收 > 待办，最多 6）
 *   ② 最近被驳回的卡 + 驳回理由（最多 3，防止再提同样方案）
 *   ③ 最近 2 条日志的正文节选（每条约 300 字）
 *   ④ 已知基线（memory/claims 里 `产物: path=… sha256=…`，最多 4）
 *
 * 只读：不写卡、不写日志、不改仓库。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { getDataDir, loadAllTasksRaw } from '../data'
import * as logs from './logs'
// 2026-12-06（P25）：第 ④ 块扩成「基线 + 教训 ≤3」—— 教训走同一份记忆库，不再自己解析一遍。
import { scanEntries } from './memory'

const DONE = new Set(['完成', '驳回', '已取消'])

function projectsOf(t: any): string[] {
  const raw = t?.fm?.project ?? t?.fm?.['项目']
  return (Array.isArray(raw) ? raw : [raw]).map((x) => String(x || '').trim()).filter(Boolean)
}

function rank(status: string): number {
  if (status === '进行中') return 0
  if (status === '待验收') return 1
  if (status === '待办') return 2
  return 3
}

export function buildPlanEvidence(projectId: string): string {
  const pid = String(projectId || '').trim()
  if (!pid) return ''
  const out: string[] = []
  let tasks: any[] = []
  try { tasks = (loadAllTasksRaw('all') as any[]).filter((t) => projectsOf(t).includes(pid)) } catch { tasks = [] }

  // ① 未完成卡
  const open = tasks
    .filter((t) => !DONE.has(String(t?.fm?.status || '')))
    .sort((a, b) => rank(String(a?.fm?.status || '')) - rank(String(b?.fm?.status || '')))
    .slice(0, 6)
  if (open.length) {
    out.push('## 硬证据 1 · 未完成卡（从上往下看）')
    for (const t of open) out.push(`- ${t.id} [${String(t?.fm?.status || '?')}] ${String(t?.fm?.title || t?.fm?.['标题'] || '')}`)
  }

  // ② 最近被驳回的（防止再提同样方案）
  const rejected = tasks.filter((t) => String(t?.fm?.status || '') === '驳回' || t?.fm?.reject_reason || t?.fm?.['驳回理由'])
  if (rejected.length) {
    out.push('', '## 硬证据 2 · 被驳回过的（别再提同样方案）')
    for (const t of rejected.slice(0, 3)) {
      const why = String(t?.fm?.reject_reason || t?.fm?.['驳回理由'] || t?.fm?.reason || '（没写原因）').replace(/\s+/g, ' ').slice(0, 160)
      out.push(`- ${t.id} ${String(t?.fm?.title || '')} —— 驳回理由：${why}`)
    }
  }

  // ③ 最近日志正文节选（不是"下一步"）
  try {
    const recent = logs.listLogs({ project: pid })
      .sort((a: any, b: any) => String(b.created || '').localeCompare(String(a.created || '')))
      .slice(0, 2)
    if (recent.length) {
      out.push('', '## 硬证据 3 · 最近日志（正文节选；「下一步」是 bug/反馈，不是计划）')
      for (const l of recent) {
        const full = logs.getLog(String(l.id))
        const body = String(full?.content || '').replace(/\s+/g, ' ').trim().slice(0, 300)
        out.push(`- ${String(l.title || l.id || '')}${body ? '：' + body : ''}`)
      }
    }
  } catch { /* 日志读不到就不占位 */ }

  // ④ 已知基线
  const claimsDir = path.join(getDataDir(), 'memory', 'claims')
  const baselines: string[] = []
  try {
    for (const f of fs.readdirSync(claimsDir)) {
      if (!f.endsWith('.md')) continue
      let text = ''
      try { text = fs.readFileSync(path.join(claimsDir, f), 'utf-8') } catch { continue }
      if (!new RegExp(`项目:\\s*${pid}\\b`).test(text)) continue
      for (const m of text.matchAll(/产物\s*[:：]\s*path=([^\s]+)\s+sha256=([0-9a-fA-F]{64})/g)) {
        baselines.push(`${m[1]}（sha256 ${String(m[2]).slice(0, 12)}…）`)
      }
    }
  } catch { /* 没有记忆库就不占位 */ }
  if (baselines.length) {
    out.push('', '## 硬证据 4 · 已知基线（改完要对上；退化就红）')
    for (const b of baselines.slice(0, 4)) out.push(`- ${b}`)
  }

  // ⑤ 这个项目踩过的教训（2026-12-06 · P25）：只读、只取本项目、≤3。
  // 为什么和基线放同一包：规划时最容易重提“已经被驳回/踩坏的做法”，而教训正是防这个的。
  // 不混入跨项目/别的项目 —— 别的项目的坑在这里是噪音，且会让 agent 以为是本项目的约束。
  const lessons: Array<{ id: string; claim: string }> = []
  try {
    for (const e of scanEntries()) {
      if (String(e?.status || '') !== '有效' || e?.expired) continue
      if (String(e?.project || '').trim() !== pid) continue
      if (String(e?.type || '').trim() !== '教训') continue
      const claim = String(e?.claim || '').replace(/\s+/g, ' ').trim()
      if (!claim) continue
      lessons.push({ id: String(e?.id || ''), claim })
      if (lessons.length >= 3) break
    }
  } catch { /* 记忆读不到就不占位（计划证据包不因为记忆坏了而出不来） */ }
  if (lessons.length) {
    out.push('', '## 硬证据 5 · 这个项目踩过的教训（别再踩；≤3）')
    for (const l of lessons) out.push(`- ${l.claim}（${l.id}）`)
  }

  if (!out.length) return ''
  return ['', '## 规划硬证据包（方寸自动带；不要重新问用户要这些）', ...out, ''].join('\n')
}
