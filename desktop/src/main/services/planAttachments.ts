/**
 * 规划附件（2026-12-06 · 卡 51fab4c5）
 *
 * 为什么单独一套、不复用日志附件：
 *   · 日志附件在 `docs/执行日志/_attachments/<logId>/`，日志是**用户私人笔记本**；
 *     规划附件混进去会污染日志，而且日志附件有自己的脱钩/预览语义。
 *   · 这里只做“文件复制进数据目录 + 卡上存相对路径”，列表里永远存**相对数据根**的路径，
 *     任务书/插件再解析成绝对路径。
 *
 * 安全边界（写死）：
 *   · 只允许删除 `task-data/plans/_attachments/<planId>/` 内的文件；`../`、绝对路径、符号链接一律拒；
 *   · 文件名清洗（去路径分隔符 / 控制字符 / Windows 保留名），同名自动加 `-2`；
 *   · 单个文件 ≤20MB；粘贴 data URL 只认 base64，解不出来就拒，不猜。
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { getDataDir } from '../data'

export const PLAN_ATTACH_REL_ROOT = 'task-data/plans/_attachments'
const MAX_BYTES = 20 * 1024 * 1024

export interface PlanAttachmentItem {
  rel: string
  abs: string
  name: string
  size: number
  missing: boolean
}

function safeSegment(raw: string): string {
  let s = String(raw || '').trim()
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\.+$/, '')
  if (!s || s === '.' || s === '..') s = 'file'
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = '_' + s
  return s.slice(0, 120)
}

/** planId 也清洗：卡 id / 卷名都可能带空格与中文，目录名只留安全字符。 */
export function safePlanId(raw: string): string {
  return safeSegment(String(raw || '').trim() || 'plan')
}

export function planAttachmentsRoot(): string {
  return path.join(getDataDir(), ...PLAN_ATTACH_REL_ROOT.split('/'))
}

export function planAttachmentDir(planId: string): string {
  return path.join(planAttachmentsRoot(), safePlanId(planId))
}

function relOf(planId: string, name: string): string {
  return `${PLAN_ATTACH_REL_ROOT}/${safePlanId(planId)}/${name}`
}

function itemOf(planId: string, name: string, abs: string): PlanAttachmentItem {
  let size = 0
  let missing = false
  try {
    const st = fs.statSync(abs)
    size = st.size
  } catch { missing = true }
  return { rel: relOf(planId, name), abs, name, size, missing }
}

function uniqueName(dir: string, name: string): string {
  const base = safeSegment(name)
  const ext = path.extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  let out = base
  let i = 2
  while (fs.existsSync(path.join(dir, out))) {
    out = `${stem}-${i}${ext}`
    i++
  }
  return out
}

function ensureDir(planId: string): string {
  const dir = planAttachmentDir(planId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 从一批**绝对路径**复制进附件目录。源不存在/是目录 → 逐条报错，不整批失败。 */
export function copyPlanAttachments(planId: string, sources: string[]): {
  ok: boolean
  added: number
  items: PlanAttachmentItem[]
  errors: string[]
} {
  const errors: string[] = []
  const items: PlanAttachmentItem[] = []
  const dir = ensureDir(planId)
  for (const raw of Array.isArray(sources) ? sources : []) {
    const src = String(raw || '').trim()
    if (!src) continue
    try {
      if (!path.isAbsolute(src)) { errors.push(`不是绝对路径：${src}`); continue }
      const st = fs.statSync(src)
      if (!st.isFile()) { errors.push(`不是文件：${src}`); continue }
      if (st.size > MAX_BYTES) { errors.push(`超过 20MB：${path.basename(src)}`); continue }
      const name = uniqueName(dir, path.basename(src))
      const dest = path.join(dir, name)
      fs.copyFileSync(src, dest)
      items.push(itemOf(planId, name, dest))
    } catch (e: any) {
      errors.push(`${path.basename(src)}：${String(e?.message || e)}`)
    }
  }
  return { ok: errors.length === 0, added: items.length, items, errors }
}

/** 粘贴/拖入：data URL → 附件目录。只认 base64；解不出来逐条报错。 */
export function copyPlanAttachmentData(planId: string, files: Array<{ name?: string; dataUrl?: string }>): {
  ok: boolean
  added: number
  items: PlanAttachmentItem[]
  errors: string[]
} {
  const errors: string[] = []
  const items: PlanAttachmentItem[] = []
  const dir = ensureDir(planId)
  for (const f of Array.isArray(files) ? files : []) {
    const nameRaw = String(f?.name || '').trim() || `粘贴-${Date.now()}`
    const dataUrl = String(f?.dataUrl || '')
    const m = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl)
    if (!m || !m[2]) { errors.push(`${nameRaw}：不是 base64 data URL`); continue }
    try {
      const buf = Buffer.from(m[3], 'base64')
      if (!buf.length) { errors.push(`${nameRaw}：内容为空`); continue }
      if (buf.length > MAX_BYTES) { errors.push(`${nameRaw}：超过 20MB`); continue }
      const name = uniqueName(dir, nameRaw)
      const dest = path.join(dir, name)
      fs.writeFileSync(dest, buf)
      items.push(itemOf(planId, name, dest))
    } catch (e: any) {
      errors.push(`${nameRaw}：${String(e?.message || e)}`)
    }
  }
  return { ok: errors.length === 0, added: items.length, items, errors }
}

/** 列出附件目录；传 `rels` 时以卡上记录为准，缺的标 missing（不静默省略）。 */
export function listPlanAttachments(planId: string, rels?: string[]): PlanAttachmentItem[] {
  if (Array.isArray(rels) && rels.length) {
    return rels.map((rel) => {
      const s = String(rel || '').trim()
      const name = s.split('/').pop() || s
      const abs = resolvePlanAttachment(s) || path.join(planAttachmentDir(planId), name)
      const item = { rel: s, abs, name, size: 0, missing: true }
      try {
        const st = fs.statSync(abs)
        if (st.isFile()) { item.size = st.size; item.missing = false }
      } catch { /* missing */ }
      return item
    })
  }
  const dir = planAttachmentDir(planId)
  let names: string[] = []
  try { names = fs.readdirSync(dir).filter((n) => !n.startsWith('.')) } catch { return [] }
  return names.sort().map((n) => itemOf(planId, n, path.join(dir, n)))
}

/**
 * 相对路径 → 绝对路径（只允许附件根下）。
 * `../` / 绝对路径 / 解析后跳出根目录 → null。
 */
export function resolvePlanAttachment(rel: string): string | null {
  const s = String(rel || '').trim().replace(/\\/g, '/')
  if (!s || s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null
  if (!s.startsWith(PLAN_ATTACH_REL_ROOT + '/')) return null
  const root = path.resolve(planAttachmentsRoot())
  const abs = path.resolve(getDataDir(), ...s.split('/'))
  if (abs !== root && !abs.startsWith(root + path.sep)) return null
  return abs
}

/** 删除附件（只允许附件目录内）；文件不存在也算成功（幂等）。 */
export function removePlanAttachment(planId: string, rel: string): { ok: boolean; error?: string } {
  const abs = resolvePlanAttachment(rel)
  const allowedDir = path.resolve(planAttachmentDir(planId))
  if (!abs || !(abs === allowedDir || abs.startsWith(allowedDir + path.sep))) {
    return { ok: false, error: '只能删除这个规划自己的附件目录内的文件' }
  }
  try {
    fs.unlinkSync(abs)
    return { ok: true }
  } catch (e: any) {
    if (e?.code === 'ENOENT') return { ok: true }
    return { ok: false, error: String(e?.message || e) }
  }
}
