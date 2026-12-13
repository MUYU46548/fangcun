/**
 * S-03 项目管理模板库 · 数据层（2026-12-13）
 *
 * 只写 `task-data/模板/<项目>/<模板>.md`：新建骨架，不覆盖已有文件、不改项目仓库。
 * 模板定义在 `shared/projectTemplates.ts`（五套：产品需求 / 市场调研 / 知识库 / 交付 / Bug）。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir } from './index'
import { getProjectTemplate, type ProjectTemplate } from '../../shared/projectTemplates'

export type ApplyTemplateResult =
  | { ok: true; path: string; relPath: string; title: string }
  | { ok: false; error: string; exists?: boolean; path?: string; relPath?: string }

export function templateRelPath(project: string, templateId: string): string {
  return `模板/${String(project || '').trim()}/${String(templateId || '').trim()}.md`
}

/** 纯渲染：测试不用碰磁盘也能检查节与提示。 */
export function renderProjectTemplate(template: ProjectTemplate, project: string, day?: string): string {
  const date = String(day || new Date().toISOString().slice(0, 10))
  const lines: string[] = [
    `# ${template.name} · ${project}`,
    '',
    '> 方寸 · S-03 项目管理模板（骨架）。把“待填”换成项目事实；没有证据的节写“待确认”，不要编。',
    `> 生成：${date}`,
    '',
  ]
  template.sections.forEach((section, i) => {
    lines.push(`## ${i + 1}. ${section.title}`)
    lines.push(section.prompt ? `- 待填：${section.prompt}` : '- 待填：')
    lines.push('')
  })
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
  const relPath = templateRelPath(pid, tid)
  const file = path.join(getTaskDir(), relPath)
  if (fs.existsSync(file)) {
    return {
      ok: false,
      exists: true,
      error: `模板文件已存在：${relPath}。先打开原文件改，或在磁盘上删掉再套用；方寸不覆盖。`,
      path: file,
      relPath,
    }
  }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    atomicWrite(file, renderProjectTemplate(template, pid))
    return { ok: true, path: file, relPath, title: template.name }
  } catch (e: any) {
    return { ok: false, error: '写入模板失败：' + String((e && e.message) || e) }
  }
}
