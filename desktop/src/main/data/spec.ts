/**
 * 项目技术规范（Spec）—— 并回立项契约（2026-12-23 用户拍板）
 *
 * 真源：项目仓库 `立项契约.md` 里的 `## 技术规范（Spec）` 一节（用户所有，AI 只读）。
 *   · 只有用户在方寸规划页点保存 / 采纳提议时，才写回这一节（带备份 + REV 留痕）
 *   · AI 只有 spec_get（读）与 spec_propose（写待拍板提议，绝不改正文）
 *   · 条目编号 S-xx（硬规范）/ OUT-xx（明确不做）
 *   · 旧 `task-data/规范/<项目>.md` 仅作兼容读取；用户下次保存时迁入立项契约
 *
 * 若项目还没登记 repo / 没有立项契约，则退回 `task-data/规范/<项目>.md` 兜底（不硬造契约）。
 */
import * as fs from 'fs'
import * as path from 'path'
import { getTaskDir, parseRegistry } from './index'

export interface SpecEntry { id: string; text: string }
export interface SpecDoc {
  exists: boolean
  ok: boolean
  project: string
  /** 当前生效文件路径（契约或旧规范兜底文件） */
  path: string
  relPath: string
  /** contract = 立项契约里的技术规范节；legacy = 旧 task-data/规范 文件；none = 没有 */
  source: 'contract' | 'legacy' | 'none'
  version: number
  updated: string
  entries: SpecEntry[]
  outOfScope: SpecEntry[]
  /** 当前规范节正文（界面编辑用） */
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

const SPEC_HEADING = '## 技术规范（Spec）'
const SPEC_HEADING_RE = /^##\s*技术规范(?:（Spec）|\(Spec\))?\s*$/
const LEGACY_HEADING = '## 硬规范'

function pidOf(project: string): string {
  return String(project || '').trim()
}
function validPid(pid: string): boolean {
  return /^[\w-]+$/.test(pid)
}
export function specRelPath(project: string): string {
  return `规范/${pidOf(project)}.md`
}
function legacySpecFile(project: string): string {
  return path.join(getTaskDir(), '规范', `${pidOf(project)}.md`)
}
function findRepo(project: string): string {
  const pid = pidOf(project)
  if (!pid) return ''
  try {
    for (const p of parseRegistry(true) as any[]) {
      if (String(p?.id || '') === pid) return String(p?.repo || '').trim()
    }
  } catch { /* registry 读不到按无仓库处理 */ }
  return ''
}
function contractFileOf(project: string): string {
  const repo = findRepo(project)
  return repo ? path.join(repo, '立项契约.md') : ''
}
/** 当前保存目标：有立项契约 → 契约；否则写旧规范文件 */
function specTargetFile(project: string): string {
  const cf = contractFileOf(project)
  if (cf && fs.existsSync(cf)) return cf
  return legacySpecFile(project)
}
/** 兼容旧调用/测试：返回当前真源路径（有契约就契约） */
export function specFile(project: string): string {
  return specTargetFile(project)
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

/** 从规范节正文解析条目（不强制标题层级；只看 `- S-xx:` / `- OUT-xx:` 行） */
function parseEntries(text: string): { entries: SpecEntry[]; outOfScope: SpecEntry[] } {
  const entries: SpecEntry[] = []
  const outOfScope: SpecEntry[] = []
  for (const line of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^\s*[-*]\s*([A-Z]{1,4}-\d{1,3})\s*[:：.\-]?\s*(.+)$/.exec(line)
    if (!m) continue
    const id = m[1].toUpperCase()
    const textVal = m[2].trim()
    if (!textVal) continue
    if (/^S-\d{1,3}$/.test(id)) entries.push({ id, text: textVal })
    else if (/^OUT-\d{1,3}$/.test(id)) outOfScope.push({ id, text: textVal })
  }
  return { entries, outOfScope }
}

/** 从整份立项契约里抠出 `## 技术规范（Spec）` 一节（到下一个 `## ` 为止） */
function extractSpecSection(contractText: string): { found: boolean; text: string } {
  const lines = String(contractText || '').replace(/\r\n?/g, '\n').split('\n')
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (SPEC_HEADING_RE.test(lines[i].trim())) { start = i; break }
  }
  if (start < 0) return { found: false, text: '' }
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) { end = i; break }
  }
  return { found: true, text: lines.slice(start, end).join('\n').trimEnd() }
}

/** 读 Spec：优先立项契约里的技术规范节；否则读旧 task-data/规范 文件兜底。 */
export function readSpec(project: string): SpecDoc {
  const pid = pidOf(project)
  const legacy = legacySpecFile(pid)
  const empty: SpecDoc = {
    exists: false, ok: false, project: pid, path: '', relPath: '', source: 'none',
    version: 0, updated: '', entries: [], outOfScope: [], text: '',
    ...(validPid(pid) ? {} : { error: '项目 ID 不合法' }),
  }
  if (!validPid(pid)) return empty
  const cf = contractFileOf(pid)
  if (cf && fs.existsSync(cf)) {
    const raw = readText(cf)
    const sec = extractSpecSection(raw)
    if (sec.found) {
      const vm = /^>\s*版本[：:]\s*v?(\d+)/im.exec(sec.text)
      const um = /^>\s*更新[：:]\s*(.+)$/im.exec(sec.text)
      const parsed = parseEntries(sec.text)
      return {
        exists: true, ok: true, project: pid, path: cf,
        relPath: '立项契约.md · 技术规范（Spec）', source: 'contract',
        version: vm ? Math.max(1, Number(vm[1]) || 1) : 1,
        updated: um ? um[1].trim() : '',
        entries: parsed.entries, outOfScope: parsed.outOfScope, text: sec.text,
      }
    }
  }
  if (fs.existsSync(legacy)) {
    const text = readText(legacy)
    const vm = /^>\s*版本[：:]\s*v?(\d+)/im.exec(text)
    const um = /^>\s*更新[：:]\s*(.+)$/im.exec(text)
    const parsed = parseEntries(text)
    return {
      exists: true, ok: true, project: pid, path: legacy,
      relPath: `${specRelPath(pid)}（旧规范文件 · 待迁入立项契约）`, source: 'legacy',
      version: vm ? Math.max(1, Number(vm[1]) || 1) : 1,
      updated: um ? um[1].trim() : '',
      entries: parsed.entries, outOfScope: parsed.outOfScope, text,
    }
  }
  return empty
}

/** 给界面“新建规范”用的空白骨架（立项契约里的技术规范节；不写盘） */
export function defaultSpecSkeleton(project: string): string {
  const pid = pidOf(project)
  return [
    SPEC_HEADING,
    '',
    '> 版本: v1',
    `> 更新: ${today()}`,
    '> 只有用户能修改本节；AI 只能提议（spec_propose），由用户在规划页采纳或驳回。',
    '',
    '### 硬规范',
    '- S-01: （写清这个项目必须遵守的硬边界：目标边界 / 必须用的技术 / 不可违背的约束）',
    '- S-02: （继续写第二条；每条一个编号，任务卡与验收按编号引用）',
    '',
    '### 明确不做',
    '- OUT-01: （写清范围外与禁止事项：AI 不得自行添加的功能 / 依赖 / 架构）',
    '',
  ].join('\n')
}

function bumpSpecText(text: string, oldVersion: number): string {
  let out = String(text || '').replace(/\r\n?/g, '\n').trim()
  // 旧格式/手写稿（没有 `## 技术规范（Spec）` 外层）→ 收进技术规范节，节内小节降为 ###
  if (!/^##\s*技术规范(?:（Spec）|\(Spec\))?\s*$/m.test(out)) {
    const vm0 = /^>\s*版本[：:]\s*.+$/im.exec(out)?.[0] || '> 版本: v1'
    const um0 = /^>\s*更新[：:]\s*.+$/im.exec(out)?.[0] || `> 更新: ${today()}`
    const idx = out.search(/^#{2,3}\s*(硬规范|明确不做)\s*$/m)
    let body = idx >= 0 ? out.slice(idx) : out
    body = body.replace(/^#{2,3}\s*(硬规范|明确不做)\s*$/gm, '### $1')
    out = [SPEC_HEADING, '', vm0, um0, '', body].join('\n')
  }
  out = out.replace(/^##\s*(硬规范|明确不做)\s*$/gm, '### $1')
  const nextVer = `v${Math.max(1, oldVersion + 1)}`
  if (/^>\s*版本[：:]\s*.+$/im.test(out)) out = out.replace(/^>\s*版本[：:]\s*.+$/im, `> 版本: ${nextVer}`)
  else out = out.replace(new RegExp(`^(${SPEC_HEADING.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s*$`, 'm'), `$1\n\n> 版本: ${nextVer}`)
  if (/^>\s*更新[：:]\s*.+$/im.test(out)) out = out.replace(/^>\s*更新[：:]\s*.+$/im, `> 更新: ${today()}`)
  else out = out.replace(/^(>\s*版本[：:]\s*.+)$/m, `$1\n> 更新: ${today()}`)
  return out.trimEnd() + '\n'
}

function backupContract(project: string, file: string, label: string): void {
  if (!fs.existsSync(file)) return
  try {
    const dir = path.join(getTaskDir(), '规范', '.backup')
    fs.mkdirSync(dir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    fs.copyFileSync(file, path.join(dir, `${pidOf(project)}-${stamp}-${label}`))
  } catch { /* 备份失败不挡保存 */ }
}

/** 写回立项契约：替换/插入 `## 技术规范（Spec）` 节 + 追加 REV + 更新“最后核实”日期。 */
function writeContractSpec(project: string, contractPath: string, specText: string, note: string): void {
  const raw = readText(contractPath).replace(/\r\n?/g, '\n')
  const lines = raw.split('\n')
  const sectionLines = specText.replace(/\r\n?/g, '\n').trimEnd().split('\n')
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    if (SPEC_HEADING_RE.test(lines[i].trim())) { start = i; break }
  }
  let next = ''
  if (start >= 0) {
    let end = lines.length
    for (let i = start + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i])) { end = i; break }
    }
    // 保留节后空行
    next = lines.slice(0, start).join('\n') + '\n' + sectionLines.join('\n') + '\n\n' + lines.slice(end).join('\n')
  } else {
    // 插在“五条机制条款 / REV 修订记录”之前，保持契约结构
    let ins = -1
    for (let i = 0; i < lines.length; i++) {
      if (/^##\s*(五条机制条款|REV\s*修订记录)/.test(lines[i])) { ins = i; break }
    }
    if (ins < 0) {
      next = lines.join('\n').trimEnd() + '\n\n' + sectionLines.join('\n') + '\n'
    } else {
      next = lines.slice(0, ins).join('\n').trimEnd() + '\n\n' + sectionLines.join('\n') + '\n\n' + lines.slice(ins).join('\n')
    }
  }
  next = next.replace(/\r\n?/g, '\n')
  // 更新“最后核实”日期
  next = next.replace(/(\*\*最后核实[：:]\s*)(\d{4}-\d{2}-\d{2})/, `$1${today()}`)
  // 追加 REV 行（用户点击保存/采纳才写；AI 永远走不到这里）
  const rDate = today()
  const revRows = next.split('\n')
  let maxRev = 0
  let lastRevLine = -1
  for (let i = 0; i < revRows.length; i++) {
    const m = /^\|\s*\*{0,2}REV-(\d+)\*{0,2}\s*\|/.exec(revRows[i])
    if (m) {
      maxRev = Math.max(maxRev, Number(m[1]) || 0)
      lastRevLine = i
    }
  }
  const revId = `REV-${String(maxRev + 1).padStart(3, '0')}`
  const revLine = `| **${revId}** | **${rDate}** | 技术规范（Spec）更新：${note.replace(/\|/g, '\\|')} | 用户在方寸规划页保存 / 采纳规范提议；AI 只能 spec_propose，不能改正文 |`
  if (lastRevLine >= 0) revRows.splice(lastRevLine + 1, 0, revLine)
  else revRows.push('', '## REV 修订记录', '', '| REV | 日期 | 变更 | 依据 |', '|---|---|---|---|', revLine)
  next = revRows.join('\n')
  fs.mkdirSync(path.dirname(contractPath), { recursive: true })
  backupContract(project, contractPath, '立项契约.md')
  fs.writeFileSync(contractPath, next, 'utf-8')
}

function writeLegacySpec(project: string, specText: string): void {
  const file = legacySpecFile(project)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  backupContract(project, file, '规范.md')
  let out = specText.replace(/\r\n?/g, '\n').trimEnd() + '\n'
  // 旧文件头保持可读
  if (!/^#\s*项目规范/m.test(out)) {
    out = `# 项目规范 · ${pidOf(project)}\n\n> 兼容文件（项目还没有立项契约时使用；用户保存时优先写回立项契约）\n\n${out}`
  }
  fs.writeFileSync(file, out, 'utf-8')
}

/** 用户保存规范（只有界面 IPC 可调；MCP 不暴露此口）。 */
export function saveSpecText(project: string, rawText: string): { ok: boolean; error?: string; spec?: SpecDoc } {
  const pid = pidOf(project)
  if (!validPid(pid)) return { ok: false, error: '项目 ID 不合法（只允许字母/数字/下划线/连字符）' }
  const text = String(rawText || '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { ok: false, error: '规范内容不能为空' }
  if (!/^#{2,3}\s*(硬规范|技术规范(?:（Spec）|\(Spec\))?)\s*$/m.test(text)) {
    return { ok: false, error: '规范里必须有一节“硬规范”（或“技术规范（Spec）”）' }
  }
  const old = readSpec(pid)
  const parsed = parseEntries(text)
  if (!parsed.entries.length) return { ok: false, error: '硬规范里至少写一条带编号的条目（如 `- S-01: ...`）' }
  if (parsed.entries.some((e) => e.text.indexOf('（写清') >= 0 || e.text.indexOf('（继续写') >= 0)) {
    return { ok: false, error: '还有模板占位提示没改掉 —— 请把每条硬规范写成真实约束再保存' }
  }
  const next = bumpSpecText(text, old.exists ? old.version : 0)
  try {
    const cf = contractFileOf(pid)
    if (cf && fs.existsSync(cf)) {
      writeContractSpec(pid, cf, next, `从 v${old.exists ? old.version : 0} → v${old.exists ? old.version + 1 : 1}`)
    } else {
      writeLegacySpec(pid, next)
    }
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

function upsertEntries(text: string, which: 'S' | 'OUT', entries: SpecEntry[]): string {
  const title = which === 'S' ? '硬规范' : '明确不做'
  const lines = String(text || '').replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')
  const hRe = new RegExp(`^#{2,3}\\s*${title}\\s*$`)
  let hIdx = lines.findIndex((l) => hRe.test(l.trim()))
  if (hIdx < 0) {
    lines.push('', `### ${title}`, ...entries.map(entryLine))
    return lines.join('\n') + '\n'
  }
  let secEnd = lines.length
  for (let i = hIdx + 1; i < lines.length; i++) {
    if (/^#{2,3}\s+/.test(lines[i])) { secEnd = i; break }
  }
  for (const e of entries) {
    let hit = -1
    for (let i = hIdx + 1; i < secEnd; i++) {
      const m = /^\s*[-*]\s*([A-Z]{1,4}-\d{1,3})\s*[:：.\-]?/.exec(lines[i])
      if (m && m[1].toUpperCase() === e.id) { hit = i; break }
    }
    if (hit >= 0) lines[hit] = entryLine(e)
    else {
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
    if (!cur.exists) return { ok: false, error: '项目还没有生效规范 —— 先由用户新建并保存技术规范，再采纳提议' }
    let text = cur.text
    if (p.entries.length) text = upsertEntries(text, 'S', p.entries)
    if (p.outOfScope.length) text = upsertEntries(text, 'OUT', p.outOfScope)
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
  if (!spec.exists || (!spec.entries.length && !spec.outOfScope.length)) {
    return [
      '## 项目技术规范（Spec · 来自立项契约）',
      '',
      spec.exists
        ? '⚠ 立项契约的技术规范（Spec）还没有条目。'
        : '⚠ 本项目还没有生效的技术规范（Spec）。',
      '- 不要自行新增功能 / 依赖 / 架构 / 抽象；先只读调研并提方案。',
      '- 请用户在方寸规划页建立项目“技术规范（Spec）”（写回立项契约 `## 技术规范（Spec）`）后再进入施工。',
      '',
    ].join('\n')
  }
  const lines: string[] = [
    '## 项目技术规范（Spec · 来自立项契约，用户专属，AI 不得修改）',
    '',
    `- 版本：v${spec.version}${spec.updated ? ` · 更新：${spec.updated}` : ''} · ${spec.relPath}`,
    '',
  ]
  if (spec.entries.length) lines.push('### 硬规范', ...spec.entries.map(entryLine), '')
  if (spec.outOfScope.length) lines.push('### 明确不做', ...spec.outOfScope.map(entryLine), '')
  lines.push(
    '### 施工纪律（硬要求）',
    '- 只做本 Spec 范围内的功能；**禁止**自行新增 Spec 外的功能、依赖、架构层或抽象。',
    '- 任务卡必须写明引用的 Spec 条目（如 `Spec: S-01`）；验收按 Spec 编号核对。',
    `- 需要改 Spec：调用 MCP \`spec_propose\` 提变更提议，由用户在方寸规划页拍板；不要直接改 \`立项契约.md\`。`,
    '',
  )
  return lines.join('\n')
}

/**
 * 卡正文是否引用了生效 Spec 条目（2026-12-23）。
 * 只在项目**已有生效 Spec 条目**时强制：没建/空规范的老项目先不拦，避免一刀切停摆。
 */
export function cardSpecRefError(project: string, body: string): { required: boolean; ok: boolean; error?: string } {
  const pid = pidOf(project)
  if (!pid) return { required: false, ok: true }
  const s = readSpec(pid)
  if (!s.exists || (!s.entries.length && !s.outOfScope.length)) return { required: false, ok: true }
  const m = /(?:Spec|规范)\s*[:：]\s*((?:S|OUT)-\d{1,3})/i.exec(String(body || ''))
  if (m) return { required: true, ok: true }
  return {
    required: true,
    ok: false,
    error: `项目“${pid}”已有生效技术规范（Spec v${s.version}）：进进行中 / 待验收前，卡正文必须写明引用的 Spec 条目`
      + `（格式如 \`Spec: S-01\`；或者 \`Spec: OUT-01\` 说明属于范围外）。`,
  }
}

/** 给规划页/工具用的概要。 */
export function specSummary(project: string): any {
  const s = readSpec(project)
  return {
    exists: s.exists, ok: s.ok, project: s.project, relPath: s.relPath, path: s.path, source: s.source,
    version: s.version, updated: s.updated, entries: s.entries, outOfScope: s.outOfScope,
    proposals: listSpecProposals(project),
    ...(s.error ? { error: s.error } : {}),
  }
}
