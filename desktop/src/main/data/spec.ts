/**
 * 项目硬规范（Spec）—— 2026-12-23 最小闭环
 *
 * 用户原话（B 站讨论后的结论）：长期项目必须有用户拥有的硬 spec，AI 只能在 spec 内实现；
 * 想改 spec/扩架构只能提方案，不能自己动。
 *
 * 最小落点（不再发明大模块）：
 *   · 真源：`task-data/规范/<project>.md`（条目编号 S-xx / OUT-xx，带版本号）
 *   · 只有用户能改：界面 IPC（spec:save）；MCP 只给只读 `spec_get` 与提议 `spec_propose`
 *   · AI 提议落 `task-data/规范/提议/<project>.json`；用户在规划页“采纳 / 驳回”
 *   · 所有派单任务书注入 Spec 块 + 越界禁令（见 contextPack）
 *   · 已有 Spec 的项目：进待验收的卡正文必须引用 `Spec: S-xx`（软检查在 tools.ts）
 */
import * as fs from 'fs'
import * as path from 'path'
import { getTaskDir, getDataDir } from './index'

export interface SpecEntry { id: string; text: string }
export interface SpecDoc {
  exists: boolean
  ok: boolean
  project: string
  path: string
  relPath: string
  version: number
  updated: string
  entries: SpecEntry[]
  outOfScope: SpecEntry[]
  text: string
  error?: string
}
export interface SpecProposal {
  id: string
  at: string
  project: string
  title: string
  reason: string
  entries: SpecEntry[]
  outOfScope: SpecEntry[]
  status: 'pending' | 'accepted' | 'rejected'
  decidedAt?: string
}

function pidOf(project: string): string {
  return String(project || '').trim()
}
function validPid(pid: string): boolean {
  return /^[\w-]+$/.test(pid)
}
export function specRelPath(project: string): string {
  return `规范/${pidOf(project)}.md`
}
export function specFile(project: string): string {
  return path.join(getTaskDir(), '规范', `${pidOf(project)}.md`)
}
function proposalsFile(project: string): string {
  return path.join(getTaskDir(), '规范', '提议', `${pidOf(project)}.json`)
}
function readText(file: string): string {
  try { return fs.readFileSync(file, 'utf-8') } catch { return '' }
}
function today(): string {
  return new Date().toISOString().slice(0, 10)
}
function normalizeId(raw: string): string {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '')
}
function entryLine(e: SpecEntry): string {
  return `- ${e.id}: ${e.text.replace(/\s+/g, ' ').trim()}`
}
function parseEntriesFromSection(text: string, headingRe: RegExp, idRe: RegExp): SpecEntry[] {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  let inSec = false
  const out: SpecEntry[] = []
  for (const line of lines) {
    const h = /^##\s+(.+)$/.exec(line)
    if (h) { inSec = headingRe.test(h[1].trim()); continue }
    if (!inSec) continue
    const m = /^\s*[-*]\s*([A-Z]{1,4}-\d{1,3})\s*[:：.\-]?\s*(.+)$/.exec(line)
    if (m && idRe.test(m[1].toUpperCase())) {
      out.push({ id: m[1].toUpperCase(), text: m[2].trim() })
    }
  }
  return out
}

/** 读 Spec；不存在返回 exists:false（不伪装成空规范）。 */
export function readSpec(project: string): SpecDoc {
  const pid = pidOf(project)
  const file = specFile(pid)
  const empty: SpecDoc = {
    exists: false, ok: false, project: pid, path: file, relPath: specRelPath(pid),
    version: 0, updated: '', entries: [], outOfScope: [], text: '',
    ...(validPid(pid) ? {} : { error: '项目 ID 不合法' }),
  }
  if (!validPid(pid) || !fs.existsSync(file)) return empty
  const text = readText(file)
  const vm = /^>\s*版本[：:]\s*v?(\d+)/im.exec(text)
  const um = /^>\s*更新[：:]\s*(.+)$/im.exec(text)
  const entries = parseEntriesFromSection(text, /^硬规范$/, /^S-\d+$/)
  const outOfScope = parseEntriesFromSection(text, /^(明确不做|范围外)$/, /^OUT-\d+$/)
  return {
    exists: true, ok: true, project: pid, path: file, relPath: specRelPath(pid),
    version: vm ? Math.max(1, Number(vm[1]) || 1) : 1,
    updated: um ? um[1].trim() : '',
    entries, outOfScope, text,
  }
}

/** 给界面“新建规范”用的空白骨架（不写盘；点保存才落）。 */
export function defaultSpecSkeleton(project: string): string {
  const pid = pidOf(project)
  return [
    `# 项目规范 · ${pid}`,
    '',
    '> 版本: v1',
    `> 更新: ${today()}`,
    '> 只有用户能修改本文件；AI 只能提议（spec_propose），由用户在规划页采纳或驳回。',
    '',
    '## 硬规范',
    '- S-01: （写清这个项目必须遵守的硬边界：目标边界 / 必须用的技术 / 不可违背的约束）',
    '- S-02: （继续写第二条；每条一个编号，任务卡与验收按编号引用）',
    '',
    '## 明确不做',
    '- OUT-01: （写清范围外与禁止事项：AI 不得自行添加的功能 / 依赖 / 架构）',
    '',
  ].join('\n')
}

function bumpSpecText(text: string, oldVersion: number): string {
  let out = String(text || '').replace(/\r\n?/g, '\n')
  const nextVer = `v${Math.max(1, oldVersion + 1)}`
  if (/^>\s*版本[：:]\s*.+$/im.test(out)) out = out.replace(/^>\s*版本[：:]\s*.+$/im, `> 版本: ${nextVer}`)
  else out = out.replace(/^(#[^\n]*\n\n?)/, `$1> 版本: ${nextVer}\n\n`)
  if (/^>\s*更新[：:]\s*.+$/im.test(out)) out = out.replace(/^>\s*更新[：:]\s*.+$/im, `> 更新: ${today()}`)
  else out = out.replace(/^(>\s*版本[：:]\s*.+)$/m, `$1\n> 更新: ${today()}`)
  return out.trimEnd() + '\n'
}

function backupSpec(project: string, file: string): void {
  if (!fs.existsSync(file)) return
  try {
    const dir = path.join(getTaskDir(), '规范', '.backup')
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.copyFileSync(file, path.join(dir, `${pidOf(project)}-${stamp}.md`))
  } catch { /* 备份失败不挡保存；但写前仍会保留旧文件到 .backup 尽力而为 */ }
}

/** 用户保存规范（只有界面 IPC 可调；MCP 不暴露此口）。 */
export function saveSpecText(project: string, rawText: string): { ok: boolean; error?: string; spec?: SpecDoc } {
  const pid = pidOf(project)
  if (!validPid(pid)) return { ok: false, error: '项目 ID 不合法（只允许字母/数字/下划线/连字符）' }
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { ok: false, error: '规范内容不能为空' }
  if (!/^##\s*硬规范\s*$/m.test(text)) return { ok: false, error: '规范里必须有一节“## 硬规范”' }
  const old = readSpec(pid)
  const entries = parseEntriesFromSection(text, /^硬规范$/, /^S-\d+$/)
  if (!entries.length) return { ok: false, error: '硬规范里至少写一条带编号的条目（如 `- S-01: ...`）' }
  // 不允许 AI 伪造成占位符还通过：占位提示没删的话当作未写完
  if (entries.some((e) => e.text.indexOf('（写清') >= 0 || e.text.indexOf('（继续写') >= 0)) {
    return { ok: false, error: '还有模板占位提示没改掉 —— 请把每条硬规范写成真实约束再保存' }
  }
  const file = specFile(pid)
  const next = old.exists ? bumpSpecText(text, old.version) : bumpSpecText(text, 0)
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    backupSpec(pid, file)
    fs.writeFileSync(file, next, 'utf-8')
    return { ok: true, spec: readSpec(pid) }
  } catch (e: any) {
    return { ok: false, error: '保存规范失败：' + String((e && e.message) || e) }
  }
}

function readProposalsRaw(project: string): SpecProposal[] {
  try {
    const j = JSON.parse(fs.readFileSync(proposalsFile(project), 'utf-8'))
    return Array.isArray(j) ? j : []
  } catch { return [] }
}
function writeProposals(project: string, rows: SpecProposal[]): void {
  const file = proposalsFile(project)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(rows, null, 2) + '\n', 'utf-8')
}
export function listSpecProposals(project: string): SpecProposal[] {
  const pid = pidOf(project)
  if (!validPid(pid)) return []
  return readProposalsRaw(pid).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

function normalizeEntries(input: any, kind: 'S' | 'OUT'): SpecEntry[] {
  const rows: SpecEntry[] = []
  for (const item of Array.isArray(input) ? input : []) {
    let id = ''
    let text = ''
    if (typeof item === 'string') {
      const m = new RegExp(`^\\s*(${kind}-\\d{1,3})\\s*[:：.\\-]?\\s*(.+)$`, 'i').exec(item)
      if (!m) continue
      id = normalizeId(m[1]); text = m[2].trim()
    } else if (item && typeof item === 'object') {
      id = normalizeId((item as any).id || '')
      text = String((item as any).text || (item as any).change || '').trim()
    }
    if (!new RegExp(`^${kind}-\\d{1,3}$`).test(id) || !text) continue
    rows.push({ id, text: text.replace(/\s+/g, ' ') })
  }
  return rows
}

/** AI 提议（只落提议文件；绝不改规范正文）。 */
export function proposeSpecChange(input: {
  project?: unknown; title?: unknown; reason?: unknown; entries?: unknown; outOfScope?: unknown
}): { ok: boolean; proposal?: SpecProposal; error?: string } {
  const pid = pidOf(String(input.project || ''))
  if (!validPid(pid)) return { ok: false, error: 'project 必填且合法' }
  const title = String(input.title || '').trim()
  const reason = String(input.reason || '').trim()
  if (!title) return { ok: false, error: 'title 必填（一句话说清要改什么）' }
  const entries = normalizeEntries(input.entries, 'S')
  const outOfScope = normalizeEntries(input.outOfScope, 'OUT')
  if (!entries.length && !outOfScope.length) {
    return { ok: false, error: '至少要给一条规范条目：entries（S-xx）或 outOfScope（OUT-xx）' }
  }
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  const p: SpecProposal = {
    id: `SP-${stamp}-${String(Math.floor(Math.random() * 9000) + 1000)}`,
    at: now.toISOString(), project: pid, title, reason, entries, outOfScope, status: 'pending',
  }
  try {
    const rows = readProposalsRaw(pid)
    rows.push(p)
    writeProposals(pid, rows)
    return { ok: true, proposal: p }
  } catch (e: any) {
    return { ok: false, error: '写提议失败：' + String((e && e.message) || e) }
  }
}

function upsertSectionEntries(text: string, heading: string, entries: SpecEntry[], idKind: 'S' | 'OUT'): string {
  let lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')
  const hIdx = lines.findIndex((l) => new RegExp(`^##\\s*${heading}\\s*$`).test(l.trim()))
  if (hIdx < 0) {
    lines.push('', `## ${heading}`, ...entries.map(entryLine))
    return lines.join('\n') + '\n'
  }
  let secEnd = lines.length
  for (let i = hIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { secEnd = i; break }
  }
  for (const e of entries) {
    const re = new RegExp(`^\\s*[-*]\\s*${idKind}-\\d{1,3}\\s*[:：.\\-]?\\s*.*$`)
    let hit = -1
    for (let i = hIdx + 1; i < secEnd; i++) {
      const m = /^\s*[-*]\s*([A-Z]{1,4}-\d{1,3})\s*[:：.\-]?\s*/.exec(lines[i])
      if (m && m[1].toUpperCase() === e.id) { hit = i; break }
    }
    if (hit >= 0) lines[hit] = entryLine(e)
    else {
      // 插在节内最后一个非空行之后
      let ins = secEnd
      while (ins > hIdx + 1 && !lines[ins - 1].trim()) ins--
      lines.splice(ins, 0, entryLine(e))
      secEnd++
    }
  }
  return lines.join('\n') + '\n'
}

export function decideSpecProposal(project: string, proposalId: string, accept: boolean): { ok: boolean; error?: string; proposal?: SpecProposal; spec?: SpecDoc } {
  const pid = pidOf(project)
  if (!validPid(pid)) return { ok: false, error: '项目 ID 不合法' }
  const rows = readProposalsRaw(pid)
  const p = rows.find((x) => x.id === proposalId)
  if (!p) return { ok: false, error: '找不到这条规范提议' }
  if (p.status !== 'pending') return { ok: false, error: '这条提议已经处理过' }
  let spec: SpecDoc | undefined
  if (accept) {
    const cur = readSpec(pid)
    if (!cur.exists) return { ok: false, error: '项目还没有生效规范 —— 先由用户新建并保存规范，再采纳提议' }
    let text = cur.text
    if (p.entries.length) text = upsertSectionEntries(text, '硬规范', p.entries, 'S')
    if (p.outOfScope.length) text = upsertSectionEntries(text, '明确不做', p.outOfScope, 'OUT')
    const saved = saveSpecText(pid, text)
    if (!saved.ok) return { ok: false, error: saved.error }
    spec = saved.spec
  }
  p.status = accept ? 'accepted' : 'rejected'
  p.decidedAt = new Date().toISOString()
  try { writeProposals(pid, rows) } catch (e: any) { return { ok: false, error: '写提议状态失败：' + String((e && e.message) || e) } }
  return { ok: true, proposal: p, ...(spec ? { spec } : {}) }
}

/** 派单/规划对话注入块；没有 Spec 时也明确提醒“不要自行加东西”。 */
export function renderSpecForDispatch(project: string): string {
  const pid = pidOf(project)
  const spec = readSpec(pid)
  if (!spec.exists) {
    return [
      '## 项目硬规范（Spec）',
      '',
      '⚠ 本项目还没有生效的硬规范（Spec）。',
      '- 不要自行新增功能 / 依赖 / 架构 / 抽象；先只读调研并提方案。',
      `- 请用户在方寸规划页建立 \`${specRelPath(pid)}\` 后再进入施工。`,
      '',
    ].join('\n')
  }
  const lines: string[] = [
    '## 项目硬规范（Spec · 用户专属，AI 不得修改）',
    '',
    `- 版本：v${spec.version}${spec.updated ? ` · 更新：${spec.updated}` : ''} · ${spec.relPath}`,
    '',
  ]
  if (spec.entries.length) {
    lines.push('### 硬规范', ...spec.entries.map(entryLine), '')
  }
  if (spec.outOfScope.length) {
    lines.push('### 明确不做', ...spec.outOfScope.map(entryLine), '')
  }
  lines.push(
    '### 施工纪律（硬要求）',
    '- 只做本 Spec 范围内的功能；**禁止**自行新增 Spec 外的功能、依赖、架构层或抽象。',
    '- 任务卡必须写明引用的 Spec 条目（如 `Spec: S-01`）；验收按 Spec 编号核对。',
    `- 需要改 Spec：调用 MCP \`spec_propose\` 提变更提议，由用户在方寸规划页拍板；不要直接改 \`${spec.relPath}\`。`,
    '',
  )
  return lines.join('\n')
}

/**
 * 卡正文是否引用了生效 Spec 条目（2026-12-23）。
 * 只在项目**已有生效 Spec** 时强制：没建 Spec 的老项目先不拦（避免一刀切停摆），
 * 但派单里会带“还没有 Spec，不要自行加东西”的警告块。
 */
export function cardSpecRefError(project: string, body: string): { required: boolean; ok: boolean; error?: string } {
  const pid = pidOf(project)
  if (!pid) return { required: false, ok: true }
  const s = readSpec(pid)
  if (!s.exists) return { required: false, ok: true }
  const m = /(?:Spec|规范)\s*[:：]\s*((?:S|OUT)-\d{1,3})/i.exec(String(body || ''))
  if (m) return { required: true, ok: true }
  return {
    required: true,
    ok: false,
    error: `项目“${pid}”已有生效 Spec（v${s.version}）：进进行中 / 待验收前，卡正文必须写明引用的 Spec 条目`
      + `（格式如 \`Spec: S-01\`；或者 \`Spec: OUT-01\` 说明属于范围外）。`,
  }
}

/** 给规划页/工具用的概要（不暴露路径细节太多）。 */
export function specSummary(project: string): any {
  const s = readSpec(project)
  return {
    exists: s.exists, ok: s.ok, project: s.project, relPath: s.relPath, path: s.path,
    version: s.version, updated: s.updated, entries: s.entries, outOfScope: s.outOfScope,
    proposals: listSpecProposals(project),
    ...(s.error ? { error: s.error } : {}),
  }
}

export function specDataRoot(): string {
  return getDataDir()
}
