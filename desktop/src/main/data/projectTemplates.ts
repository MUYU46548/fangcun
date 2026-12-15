/**
 * 项目模板 · 数据层（2026-12-15 · 卡 299b3560 改版）
 *
 * 模板不再是“写一份没人读的静态文档”，而是项目级配置：
 *   · 给 AI 的工作规则 + 技能 → `task-data/项目配置/<project>.md`
 *   · 连接器 / 专家 → 归 DSH，方寸不预置、不做侵入性脚手架
 *   · 市场调研模板 → 预置 competitors（待填槽位）+ 生成采集任务单
 *
 * 所有派单（work / plan）在 `contextPack.dispatchMessageToDsh` 里读取这份配置并附到任务书。
 * 一个项目只套一份模板；已存在不覆盖。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir, parseRegistry, updateProjectCompetitors } from './index'
import { getProjectTemplate, PROJECT_TEMPLATE_DSH_NOTE, type ProjectTemplate } from '../../shared/projectTemplates'
import { writeTaskFile } from '../services/competitors'

export interface ProjectConfigDoc {
  exists: boolean
  path: string
  relPath: string
  templateId: string
  templateName: string
  summary: string
  workRules: string[]
  skills: string[]
  text: string
}

export type ApplyTemplateResult =
  | {
    ok: true
    path: string
    relPath: string
    title: string
    templateId: string
    competitorTaskPath?: string
    competitorsPreset?: boolean
    competitorsKept?: boolean
  }
  | { ok: false; error: string; exists?: boolean; path?: string; relPath?: string }

export function projectConfigRelPath(project: string): string {
  return `项目配置/${String(project || '').trim()}.md`
}

export function projectConfigFile(project: string): string {
  return path.join(getTaskDir(), '项目配置', `${String(project || '').trim()}.md`)
}

function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
}

function sectionBody(text: string, titleRe: RegExp): string {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  let start = -1
  const out: string[] = []
  for (const line of lines) {
    const m = /^##\s+(.+)$/.exec(line)
    if (m) {
      if (start >= 0) break
      if (titleRe.test(m[1].trim())) { start = out.length; continue }
    }
    if (start >= 0) out.push(line)
  }
  return start >= 0 ? out.join('\n') : ''
}

function bullets(body: string): string[] {
  return String(body || '').split('\n')
    .map((x) => /^\s*[-*]\s+(.+)$/.exec(x))
    .filter(Boolean)
    .map((m) => String(m![1]).trim())
    .filter(Boolean)
}

/** 纯渲染：测试不用碰磁盘也能检查项目配置的结构。 */
export function renderProjectConfig(template: ProjectTemplate, project: string, day?: string): string {
  const date = String(day || new Date().toISOString().slice(0, 10))
  const lines: string[] = [
    `# 项目配置 · ${project}`,
    '',
    `> 模板：${template.id} · ${template.name}`,
    `> 说明：${template.summary}`,
    `> 生成：${date}`,
    '',
    '## 给 AI 的工作规则',
    ...(template.workRules.length ? template.workRules.map((x) => `- ${x}`) : ['- （无）']),
    '',
    '## 技能',
    ...(template.skills.length ? template.skills.map((x) => `- ${x}`) : ['- （无）']),
    '',
    '## 连接器',
    `- ${PROJECT_TEMPLATE_DSH_NOTE}`,
    '',
    '## 专家',
    `- ${PROJECT_TEMPLATE_DSH_NOTE}`,
    '',
  ]
  return lines.join('\n')
}

export function readProjectConfig(project: string): ProjectConfigDoc {
  const pid = String(project || '').trim()
  const file = projectConfigFile(pid)
  const relPath = projectConfigRelPath(pid)
  const empty: ProjectConfigDoc = {
    exists: false, path: file, relPath, templateId: '', templateName: '', summary: '',
    workRules: [], skills: [], text: '',
  }
  if (!pid || !fs.existsSync(file)) return empty
  const text = readText(file)
  const tm = /^>\s*模板[：:]\s*([\w-]+)\s*·\s*(.+)$/m.exec(text)
  const sm = /^>\s*说明[：:]\s*(.+)$/m.exec(text)
  return {
    exists: true,
    path: file,
    relPath,
    templateId: tm ? tm[1].trim() : '',
    templateName: tm ? tm[2].trim() : '',
    summary: sm ? sm[1].trim() : '',
    workRules: bullets(sectionBody(text, /^给 AI 的工作规则$/)),
    skills: bullets(sectionBody(text, /^技能$/)),
    text,
  }
}

/** 给派单任务书用的配置块；没有配置返回空串（老行为逐字不变）。 */
export function renderProjectConfigForDispatch(project: string): string {
  const cfg = readProjectConfig(project)
  if (!cfg.exists) return ''
  const lines: string[] = [
    '## 项目模板配置（每个任务都要遵守）',
    '',
    `- 模板：${cfg.templateName || cfg.templateId || '项目配置'}（${cfg.templateId || '未记 id'}）`,
    '',
    '### 给 AI 的工作规则',
    ...(cfg.workRules.length ? cfg.workRules.map((x) => `- ${x}`) : ['- （模板没写工作规则）']),
    '',
    '### 技能',
    ...(cfg.skills.length ? cfg.skills.map((x) => `- ${x}`) : ['- （模板没预置技能）']),
    '',
    '### 连接器 / 专家',
    `- ${PROJECT_TEMPLATE_DSH_NOTE}`,
    '',
  ]
  return lines.join('\n')
}

export function applyProjectTemplate(project: string, templateId: string): ApplyTemplateResult {
  const pid = String(project || '').trim()
  const tid = String(templateId || '').trim()
  if (!/^[\w-]+$/.test(pid)) {
    return { ok: false, error: '项目 ID 不合法（只允许字母/数字/下划线/连字符）' }
  }
  const template = getProjectTemplate(tid)
  if (!template) return { ok: false, error: `模板 ${tid || '(空)'} 不存在` }

  const file = projectConfigFile(pid)
  const relPath = projectConfigRelPath(pid)
  if (fs.existsSync(file)) {
    return {
      ok: false,
      exists: true,
      error: `项目配置已存在：${relPath}。先打开原文件改，或删掉再套用；方寸不覆盖。`,
      path: file,
      relPath,
    }
  }

  // 项目必须先登记（模板是项目级配置，不是凭空造项目）。
  let registryRows: any[] = []
  try { registryRows = parseRegistry(true) } catch (e: any) {
    return { ok: false, error: 'registry.yaml 读不出来：' + String((e && e.message) || e) }
  }
  const proj = registryRows.find((p) => String(p?.id || '') === pid)
  if (!proj) {
    return { ok: false, error: `registry.yaml 里没有项目“${pid}”—— 先新建 / 登记项目，再套模板` }
  }

  // 市场调研与竞品分析：预置竞品（已有就不动）+ 生成采集任务单。
  let competitorTaskPath = ''
  let competitorsPreset = false
  let competitorsKept = false
  if (tid === 'research') {
    const existing = Array.isArray(proj.competitors)
      ? proj.competitors.map((c: any) => String(c?.name || '').trim()).filter(Boolean)
      : []
    if (!existing.length && template.competitors?.length) {
      const up = updateProjectCompetitors(pid, template.competitors)
      if (!up.ok) return { ok: false, error: '预置竞品失败：' + String(up.error || '') }
      competitorsPreset = true
    } else {
      competitorsKept = true
    }
    const task = writeTaskFile(pid)
    if (!task.ok) return { ok: false, error: '生成采集任务单失败：' + String(task.error || '') }
    competitorTaskPath = String(task.path || '')
  }

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, renderProjectConfig(template, pid))
    return {
      ok: true,
      path: file,
      relPath,
      title: template.name,
      templateId: template.id,
      ...(competitorTaskPath ? { competitorTaskPath } : {}),
      ...(competitorsPreset ? { competitorsPreset } : {}),
      ...(competitorsKept ? { competitorsKept } : {}),
    }
  } catch (e: any) {
    return { ok: false, error: '写入项目配置失败：' + String((e && e.message) || e) }
  }
}
