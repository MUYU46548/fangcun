/**
 * 资源日历（2026-12-15 · 用户拍板：资源日历新建）
 *
 * 规划不能只会说“谁做什么”，还得知道“谁什么时候有空、被什么占着”。
 * 方寸此前没有这一项。第一版只做最小可用形状：
 *   `task-data/资源日历/<project>.md`
 *   ## 成员
 *   - 暮雨 · 产品 / 决策 · 可用：每天 20:00-23:00 · 备注：…
 *   ## 占用
 *   - 2026-12-16 ~ 2026-12-18 · 暮雨 · 方寸规划验证 · 2h/天
 *
 * 边界：只读解析 + 建骨架；不替用户编成员、不替用户编排期。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir } from './index'

export interface ResourceMember {
  name: string
  role: string
  availability: string
  note: string
}

export interface ResourceBooking {
  when: string
  member: string
  what: string
  load: string
}

export interface ResourceCalendarDoc {
  exists: boolean
  path: string
  relPath: string
  members: ResourceMember[]
  bookings: ResourceBooking[]
  issues: string[]
}

export function resourceCalendarFile(project: string): string {
  return path.join(getTaskDir(), '资源日历', `${String(project || '').trim()}.md`)
}

function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
}

function sectionBody(text: string, titleRe: RegExp): string | null {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+)$/.exec(lines[i])
    if (!m) continue
    if (start < 0) {
      if (titleRe.test(m[1].trim())) start = i + 1
    } else {
      return lines.slice(start, i).join('\n')
    }
  }
  return start >= 0 ? lines.slice(start).join('\n') : null
}

function stripKey(s: string, keys: string[]): string {
  let out = String(s || '').trim()
  for (const k of keys) {
    const re = new RegExp('^' + k + '\\s*[:：]\\s*')
    if (re.test(out)) out = out.replace(re, '').trim()
  }
  return out
}

export function readResourceCalendar(project: string): ResourceCalendarDoc {
  const pid = String(project || '').trim()
  const file = resourceCalendarFile(pid)
  const relPath = `task-data/资源日历/${pid}.md`
  const empty: ResourceCalendarDoc = {
    exists: false, path: file, relPath, members: [], bookings: [], issues: [],
  }
  if (!pid || !fs.existsSync(file)) return empty
  const text = readText(file)
  const members: ResourceMember[] = []
  const bookings: ResourceBooking[] = []
  const issues: string[] = []
  const memberBody = sectionBody(text, /^成员/)
  if (memberBody === null) issues.push('缺“## 成员”一节')
  else {
    for (const raw of memberBody.split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const m = /^[-*]\s+(.+)$/.exec(line)
      if (!m) continue
      const parts = m[1].split(/\s*·\s*/).map((x) => x.trim())
      const name = parts[0] || ''
      if (!name) continue
      const member: ResourceMember = {
        name,
        role: parts[1] || '',
        availability: stripKey(parts[2] || '', ['可用', '可用时间', '可用时段', '时间']),
        note: stripKey(parts[3] || '', ['备注', '说明']),
      }
      if (!member.availability) issues.push(`成员 ${name} 缺可用时间（写成：${name} · 角色 · 可用：时段` + ' · 备注：…）')
      members.push(member)
    }
  }
  if (!members.length) issues.push('没有任何成员（至少 1 个成员 + 可用时间）')
  const bookingBody = sectionBody(text, /^占用|^排期/)
  if (bookingBody !== null) {
    for (const raw of bookingBody.split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const m = /^[-*]\s+(.+)$/.exec(line)
      if (!m) continue
      const parts = m[1].split(/\s*·\s*/).map((x) => x.trim())
      const when = parts[0] || ''
      const member = parts[1] || ''
      if (!when || !member) {
        issues.push('占用行格式不对（写成：日期/时段 · 成员 · 事项 · 占用）')
        continue
      }
      if (members.length && !members.some((x) => x.name === member)) {
        issues.push(`占用里的成员 ${member} 不在成员表里`)
      }
      bookings.push({ when, member, what: parts[2] || '', load: parts[3] || '' })
    }
  }
  return { exists: true, path: file, relPath, members, bookings, issues }
}

export function resourceCalendarReady(project: string): boolean {
  const d = readResourceCalendar(project)
  return d.exists && d.issues.length === 0 && d.members.length > 0
}

/** 用户点“新建资源日历”：只落空骨架；不替用户编成员。已存在不覆盖。 */
export function createResourceCalendarSkeleton(project: string): {
  ok: boolean; path?: string; relPath?: string; existed?: boolean; error?: string
} {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 ID 不合法' }
  const file = resourceCalendarFile(pid)
  const relPath = `task-data/资源日历/${pid}.md`
  if (fs.existsSync(file)) return { ok: false, existed: true, path: file, relPath, error: `资源日历已存在：${relPath}` }
  const body = [
    `# 资源日历 · ${pid}`,
    '',
    '> 方寸 · 规划的资源日历。只写有证据的成员与占用；成员可用时间由你填，方寸不编。',
    '',
    '## 成员',
    '- 待填 · 角色 · 可用：时段 · 备注：',
    '',
    '## 占用',
    '- 日期/时段 · 成员 · 事项 · 占用（可选）',
    '',
  ].join('\n')
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, body)
    return { ok: true, path: file, relPath }
  } catch (e: any) {
    return { ok: false, error: '写入资源日历失败：' + (e?.message || e) }
  }
}
