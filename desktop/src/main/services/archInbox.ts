/**
 * 架构图草稿「收件箱」（2026-11-29）
 *
 * 由来：暮雨问「它跑的时候用户能关掉窗口去做其他事情吗？还是被硬控半小时？」
 * 事实：等待在**主进程**里轮询，窗口一关，进程退出 → 轮询没了。
 * 而 DSH 会话不会跟着停：它会继续跑，并把草稿卡写进任务库 —— **钱不会白花，卡就在那儿**。
 * 方寸缺的只是"回来以后认出哪张卡是这次的草稿"。
 *
 * 所以：草稿卡标题带 `[架构图草稿] <nonce>` 就是天然收件箱。
 * 关掉窗口不等于丢单：重开方寸 → 扫任务库 → 有未收的草稿就列出来 → 一键「收草稿」过审计。
 * 已收过的 nonce 记进 `.dispatch-dsh/arch-adopted.json`，不会反复提醒。
 */
import fs from 'fs'
import path from 'path'
import { getDataDir, loadTasks } from '../data'

export const ARCH_DRAFT_PREFIX = '[架构图草稿]'
const MARK_FILE = () => path.join(getDataDir(), '.dispatch-dsh', 'arch-adopted.json')

function readMarks(): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(MARK_FILE(), 'utf-8'))
    return Array.isArray(raw) ? raw.map((x: any) => String(x)) : []
  } catch {
    return []
  }
}

export function markArchAdopted(nonce: string): { ok: boolean; error?: string } {
  const n = String(nonce || '').trim()
  if (!/^arch-[A-Za-z0-9_-]{4,}$/.test(n)) return { ok: false, error: 'nonce 不合法' }
  const list = readMarks()
  if (!list.includes(n)) list.push(n)
  try {
    fs.mkdirSync(path.dirname(MARK_FILE()), { recursive: true })
    fs.writeFileSync(MARK_FILE(), JSON.stringify(list.slice(-500)), 'utf-8')
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** nonce 从标题里取：`[架构图草稿] arch-xxxx` → `arch-xxxx` */
export function nonceOfTitle(title: string): string {
  const t = String(title || '')
  const i = t.indexOf(ARCH_DRAFT_PREFIX)
  if (i < 0) return ''
  const rest = t.slice(i + ARCH_DRAFT_PREFIX.length).trim()
  return (rest.split(/\s+/)[0] || '').replace(/[^\w-]/g, '')
}

/**
 * 列出「还没收」的草稿卡。adopted 的、没有 nonce 的、已归档的不算。
 * 返回按时间倒序；带 project 便于界面定位。
 */
export function listArchDrafts(): { ok: boolean; items: any[]; error?: string } {
  try {
    const marks = new Set(readMarks())
    const items: any[] = []
    for (const t of loadTasks()) {
      const fm: any = (t as any).fm || {}
      const title = String(fm.title || fm['标题'] || '')
      if (title.indexOf(ARCH_DRAFT_PREFIX) < 0) continue
      const nonce = nonceOfTitle(title)
      if (!nonce || marks.has(nonce)) continue
      items.push({
        nonce,
        title,
        project: String(fm.project || fm['项目'] || ''),
        at: String(fm.created || fm['创建'] || fm.updated || ''),
        file: String((t as any).file || ''),
      })
    }
    items.sort((a, b) => String(b.at).localeCompare(String(a.at)))
    return { ok: true, items }
  } catch (e: any) {
    return { ok: false, items: [], error: String(e?.message || e) }
  }
}

/** 取某张草稿卡的正文（给「收草稿」用） */
export function findDraftBodyByNonce(nonce: string): string {
  const n = String(nonce || '').trim()
  if (!n) return ''
  for (const t of loadTasks()) {
    const fm: any = (t as any).fm || {}
    const title = String(fm.title || fm['标题'] || '')
    if (nonceOfTitle(title) === n) return String((t as any).body || '')
  }
  return ''
}
