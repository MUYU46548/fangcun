/**
 * 需求（2026-12-15 · 卡 72c9db7d 第一刀）
 *
 * 用户原话：“问卷系统和规划系统都没有和需求文档绑定起来（可能需求文档根本不存在？根本没有记录用户需求的入口？）”
 * 此前：`task-data/` 没有需求目录，规划任务书与问卷都不读需求 —— 整条链悬空。
 *
 * 这一层只做一件事：给需求一个**真文件 + 真结构**，读得到、机检得了：
 *   `task-data/需求/<project>.md` 七节：
 *   成功标准 / 最小成品 / 机检 / 人检 / 不做 / 未决问题 / 来源
 *
 * 未决问题一行一条：`- Q-001 · 问题文本 · 来源：… · 状态：待答`
 * （同意问题去重按归一化文本判 —— 同一问题在问题池只许出现一次。）
 *
 * 2026-12-15 第四刀：加上**写入入口**（开工访谈表单 / 加问题 / 改问题状态）——
 * 用户原话是“根本没有记录用户需求的入口”，只有只读解析不算入口。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir } from './index'

export const REQUIREMENT_SECTIONS = ['成功标准', '最小成品', '机检', '人检', '不做', '未决问题', '来源'] as const
export type RequirementSectionKey = typeof REQUIREMENT_SECTIONS[number]
/** 可选节：不在七节硬闸里，但开工访谈表单可以填。 */
export const REQUIREMENT_OPTIONAL_SECTIONS = ['预算'] as const

export interface RequirementQuestion {
  id: string
  text: string
  source: string
  status: string
}

export interface RequirementsDoc {
  exists: boolean
  path: string
  relPath: string
  title: string
  sections: { title: string; body: string }[]
  missingSections: string[]
  success: string
  questions: RequirementQuestion[]
  /** 归一化后文本重复的问题组（组内 >1 才算） */
  duplicates: { text: string; ids: string[] }[]
  issues: string[]
}

function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
}

/** 去重口径：去空白与标点，只留字（与 ask.py 的 _norm 同一思路）。 */
export function normQuestion(s: string): string {
  return String(s || '').replace(/[\s，。、；：""''（）()【】\[\]—\-…!！?？.,:;·"']/g, '')
}

export function requirementsFile(project: string): string {
  return path.join(getTaskDir(), '需求', `${String(project || '').trim()}.md`)
}

function parseQuestions(body: string): RequirementQuestion[] {
  const out: RequirementQuestion[] = []
  let n = 0
  for (const raw of String(body || '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const m = /^[-*]\s*(?:\[?(Q[-\w]*\d+)\]?\s*·?\s*)?(.+)$/.exec(line)
    if (!m) continue
    const id = m[1] || `Q-${String(++n).padStart(3, '0')}`
    const rest = m[2].trim()
    const parts = rest.split(/\s*·\s*/)
    const text = parts[0].trim()
    let source = ''
    let status = '待答'
    for (const p of parts.slice(1)) {
      if (/^来源\s*[:：]/.test(p)) source = p.replace(/^来源\s*[:：]\s*/, '')
      else if (/^状态\s*[:：]/.test(p)) status = p.replace(/^状态\s*[:：]\s*/, '')
    }
    if (!text) continue
    out.push({ id, text, source, status })
  }
  return out
}

/** 读一份需求文件；不存在时 exists=false（不是“没有需求”的结论，是没有这张文件）。 */
export function readRequirements(project: string): RequirementsDoc {
  const pid = String(project || '').trim()
  const file = requirementsFile(pid)
  const relPath = `task-data/需求/${pid}.md`
  const empty: RequirementsDoc = {
    exists: false, path: file, relPath, title: '', sections: [], missingSections: [...REQUIREMENT_SECTIONS],
    success: '', questions: [], duplicates: [], issues: [],
  }
  if (!pid || !fs.existsSync(file)) return empty
  const text = readText(file)
  const sections: { title: string; body: string }[] = []
  let title = ''
  for (const block of text.split(/\n(?=## )/)) {
    const h2 = /^-?#?\s*##\s+(.+)$/m.exec(block)
    const hm = /^#\s+(.+)$/m.exec(block)
    if (!h2 && hm && !title) { title = hm[1].trim(); continue }
    if (!h2) continue
    const t = h2[1].trim()
    const body = block.replace(/^##\s+.+\r?\n?/m, '').trim()
    sections.push({ title: t, body })
  }
  const byTitle = (t: string) => sections.find((s) => s.title === t)?.body || ''
  const missingSections = REQUIREMENT_SECTIONS.filter((t) => !sections.some((s) => s.title === t))
  const questions = parseQuestions(byTitle('未决问题'))
  const groups = new Map<string, string[]>()
  for (const q of questions) {
    const k = normQuestion(q.text)
    if (!k) continue
    const ids = groups.get(k) || []
    ids.push(q.id)
    groups.set(k, ids)
  }
  const duplicates = [...groups.entries()].filter(([, ids]) => ids.length > 1).map(([, ids]) => ({ text: ids.join(' / '), ids }))
  const issues: string[] = []
  if (missingSections.length) issues.push('缺节：' + missingSections.join(' / '))
  if (duplicates.length) issues.push(`未决问题有 ${duplicates.length} 组重复（同一问题在问题池只许出现一次）`)
  if (!byTitle('成功标准').trim()) issues.push('成功标准为空 —— 没有“什么样算好”，后面全是活动')
  return {
    exists: true, path: file, relPath, title,
    sections, missingSections, success: byTitle('成功标准').trim(),
    questions, duplicates, issues,
  }
}

/** 规划/问卷侧的问：有没有一份带成功标准的需求 —— 没有就不许说“和需求绑定”。 */
export function requirementsReady(project: string): boolean {
  const d = readRequirements(project)
  return d.exists && !!d.success && d.missingSections.length === 0
}

function ensureSectionOrder(existing: { title: string; body: string }[], patch: Record<string, string>): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = []
  const seen = new Set<string>()
  const push = (title: string, body: string) => {
    if (seen.has(title)) return
    seen.add(title)
    out.push({ title, body })
  }
  for (const t of REQUIREMENT_SECTIONS) {
    const old = existing.find((s) => s.title === t)
    push(t, Object.prototype.hasOwnProperty.call(patch, t) ? String(patch[t] ?? '') : (old?.body || ''))
  }
  for (const t of REQUIREMENT_OPTIONAL_SECTIONS) {
    if (Object.prototype.hasOwnProperty.call(patch, t) || existing.some((s) => s.title === t)) {
      const old = existing.find((s) => s.title === t)
      push(t, Object.prototype.hasOwnProperty.call(patch, t) ? String(patch[t] ?? '') : (old?.body || ''))
    }
  }
  // 用户手写的其他节保留，不因保存固定七节就丢掉。
  for (const s of existing) {
    if (!REQUIREMENT_SECTIONS.includes(s.title as any) && !REQUIREMENT_OPTIONAL_SECTIONS.includes(s.title as any) && s.title !== '预算') {
      push(s.title, s.body)
    }
  }
  return out
}

function renderRequirements(project: string, sections: { title: string; body: string }[]): string {
  const lines: string[] = [`# 需求 · ${project}`, '']
  for (const s of sections) {
    lines.push(`## ${s.title}`)
    const body = String(s.body || '').replace(/\r\n?/g, '\n').trim()
    if (body) lines.push(body)
    lines.push('')
  }
  return lines.join('\n')
}

/**
 * 保存开工访谈 / 需求七节（写入口）。
 * 不存在就新建；存在就按七节顺序重排并保留未提交的节与问题池。
 */
export function saveRequirementsSections(
  project: string,
  patch: Partial<Record<RequirementSectionKey, string>> & { 预算?: string },
): { ok: boolean; path?: string; relPath?: string; error?: string } {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 ID 不合法（只允许字母/数字/下划线/连字符）' }
  const clean: Record<string, string> = {}
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === undefined || v === null) continue
    clean[k] = String(v).replace(/\r\n?/g, '\n').trim()
  }
  const existing = readRequirements(pid).sections
  const sections = ensureSectionOrder(existing, clean)
  const file = requirementsFile(pid)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, renderRequirements(pid, sections))
    return { ok: true, path: file, relPath: `task-data/需求/${pid}.md` }
  } catch (e: any) {
    return { ok: false, error: '写入需求失败：' + (e?.message || e) }
  }
}

/** 加一条未决问题（自动编号 Q-xxx；同一问题去重，不重复加）。 */
export function addRequirementQuestion(
  project: string,
  input: { text: string; source?: string },
): { ok: boolean; id?: string; duplicate?: boolean; error?: string; relPath?: string } {
  const pid = String(project || '').trim()
  const text = String(input?.text || '').trim()
  if (!/^[\w-]+$/.test(pid)) return { ok: false, error: '项目 ID 不合法' }
  if (!text) return { ok: false, error: '问题不能为空' }
  const doc = readRequirements(pid)
  if (doc.questions.some((q) => normQuestion(q.text) === normQuestion(text))) {
    return { ok: false, duplicate: true, error: '这个问题已经在问题池里了' }
  }
  const max = doc.questions.reduce((n, q) => {
    const m = /Q-(\d+)/i.exec(q.id)
    return Math.max(n, m ? Number(m[1]) : 0)
  }, 0)
  const id = `Q-${String(max + 1).padStart(3, '0')}`
  const line = `- ${id} · ${text} · 来源：${String(input.source || '用户口述').trim() || '用户口述'} · 状态：待答`
  const oldBody = doc.sections.find((s) => s.title === '未决问题')?.body || ''
  const newBody = (oldBody ? oldBody.replace(/\s+$/, '') + '\n' : '') + line
  const saved = saveRequirementsSections(pid, { 未决问题: newBody })
  if (!saved.ok) return { ok: false, error: saved.error }
  return { ok: true, id, relPath: saved.relPath }
}

/** 改一条问题的状态（待答 / 已答：… / 已排除：…）。只改这一行，不碰其他内容。 */
export function setRequirementQuestionStatus(
  project: string,
  id: string,
  status: string,
): { ok: boolean; error?: string } {
  const pid = String(project || '').trim()
  const qid = String(id || '').trim().toUpperCase()
  const doc = readRequirements(pid)
  if (!doc.exists) return { ok: false, error: '需求文件不存在' }
  const q = doc.questions.find((x) => x.id.toUpperCase() === qid)
  if (!q) return { ok: false, error: `问题池里没有 ${qid}` }
  const oldBody = doc.sections.find((s) => s.title === '未决问题')?.body || ''
  const nextLine = `- ${q.id} · ${q.text} · 来源：${q.source || '未记'} · 状态：${String(status || '待答').trim() || '待答'}`
  const lines = oldBody.split('\n').map((raw) => {
    const m = /^[-*]\s*(?:\[?(Q[-\w]*\d+)\]?\s*·?\s*)/.exec(raw.trim())
    if (m && m[1].toUpperCase() === qid) return nextLine
    return raw
  })
  return saveRequirementsSections(pid, { 未决问题: lines.join('\n') })
}
