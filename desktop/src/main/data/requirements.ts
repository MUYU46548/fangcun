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
 * 边界：只读解析 + 机检；写由人/agent 编文件（第一版不在这里写）。
 */
import * as fs from 'fs'
import * as path from 'path'
import { getTaskDir } from './index'

export const REQUIREMENT_SECTIONS = ['成功标准', '最小成品', '机检', '人检', '不做', '未决问题', '来源'] as const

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
