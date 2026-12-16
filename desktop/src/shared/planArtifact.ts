/**
 * 规划产物结构（2026-12-15 · 卡 27d2327f / 用户五问）
 *
 * 用户 2026-12-15 拍板：
 *   · 规划产物推倒旧八节，“交付物切片”为主节；
 *   · 风险、依赖结构化放第一版：依据 → 传导路径 → 先处理哪条；
 *   · 每片必须写清用户能做什么 / 看到什么、机检、人检、对应需求编号；
 *   · 没有切片 / 带不出需求编号 / 没有结构化风险或依赖 → 不许批准，不许建施工卡。
 *
 * 这个模块是**纯解析 + 校验**：不碰文件、不调 IPC，主进程与测试共用同一口径。
 */

export interface PlanSlice {
  id: string
  title: string
  /** 用户能做什么 / 看到什么 */
  what: string
  /** 需求原文（例如 `Q-001 · 入口放哪`） */
  requirement: string
  requirementIds: string[]
  status: string
  machine: string[]
  human: string[]
  activities: string[]
  problems: string[]
}

export interface PlanRiskEntry {
  id: string
  kind: 'risk' | 'dependency'
  title: string
  /** 依据 */
  basis: string
  /** 传导路径：X → Y → 挡住哪个切片 */
  path: string
  /** 先处理哪条 */
  first: string
  /** 影响的切片编号（S-xx） */
  affects: string[]
  problems: string[]
}

export interface PlanArtifactAnalysis {
  slices: PlanSlice[]
  risks: PlanRiskEntry[]
  hasSlicesSection: boolean
  hasRiskSection: boolean
  errors: string[]
}

export interface PlanArtifactValidationInput {
  text: string
  /** 需求文件里的问题编号（Q-xxx）；给了就要求每个切片至少引用其中一个。 */
  requirementIds?: string[]
  /** 旧格式/迁移期间的宽松档：只做切片校验，不要求结构化风险（默认要求）。 */
  requireRisks?: boolean
}

export interface PlanArtifactValidationResult {
  ok: boolean
  errors: string[]
  analysis: PlanArtifactAnalysis
}

export type PlanSliceStatus = '未做' | '可验' | '被验'

export const PLAN_SLICE_STATUSES: PlanSliceStatus[] = ['未做', '可验', '被验']

/** 验收结论 → 规划切片状态（2026-12-16：验收记录与切片状态同步的唯一口径）。 */
export function verdictToSliceStatus(verdict: string): PlanSliceStatus {
  if (verdict === '好') return '被验'
  if (verdict === '不好') return '未做'
  return '可验'
}

/**
 * 只改指定切片块里的 `- 状态：…` 行（或补一行），其余内容一字不动。
 * 不碰批准 / 否决标记：状态是执行进度，不是对规划正文的修改。
 */
export function updatePlanSliceStatusInText(
  text: string,
  sliceId: string,
  status: PlanSliceStatus,
): { ok: boolean; text: string; changed: boolean; error?: string } {
  const raw = String(text ?? '')
  const target = String(sliceId || '').trim().toUpperCase()
  if (!/^S[-\w]*\d+$/.test(target)) return { ok: false, text: raw, changed: false, error: '切片编号不合法' }
  if (!PLAN_SLICE_STATUSES.includes(status)) {
    return { ok: false, text: raw, changed: false, error: '切片状态只能是 未做 / 可验 / 被验' }
  }
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  let secStart = -1
  let secEnd = lines.length
  for (let i = 0; i < lines.length; i++) {
    if (!/^##\s+/.test(lines[i])) continue
    if (secStart < 0) {
      if (/^##\s+交付物切片/.test(lines[i])) secStart = i + 1
    } else {
      secEnd = i
      break
    }
  }
  if (secStart < 0) return { ok: false, text: raw, changed: false, error: '规划产物里没有“## 交付物切片”' }
  let head = -1
  let end = secEnd
  for (let i = secStart; i < secEnd; i++) {
    const m = /^###\s+(S[-\w]*\d+)(?:\s|$)/.exec(lines[i].trim())
    if (!m) continue
    if (head >= 0) {
      end = i
      break
    }
    if (m[1].toUpperCase() === target) head = i
  }
  if (head < 0) return { ok: false, text: raw, changed: false, error: `规划产物里找不到切片 ${target}` }
  let statusLine = -1
  for (let i = head + 1; i < end; i++) {
    if (/^[-*]\s*状态\s*[：:]/.test(lines[i].trim())) {
      statusLine = i
      break
    }
  }
  if (statusLine >= 0) {
    const old = /^[-*]\s*状态\s*[：:]\s*(.*)$/.exec(lines[statusLine].trim())
    if (old && old[1].trim() === status) return { ok: true, text: raw, changed: false }
    const indent = (lines[statusLine].match(/^\s*/) || [''])[0]
    lines[statusLine] = `${indent}- 状态：${status}`
  } else {
    let at = head + 1
    for (let i = head + 1; i < end; i++) {
      if (/^[-*]\s*需求\s*[：:]/.test(lines[i].trim())) {
        at = i + 1
        break
      }
    }
    lines.splice(at, 0, `- 状态：${status}`)
  }
  return { ok: true, text: lines.join('\n'), changed: true }
}

const SLICE_HEAD_RE = /^###\s+(S[-\w]*\d+)\s*[·.、:：-]?\s*(.*)$/
const RISK_HEAD_RE = /^###\s+([RD][-\w]*\d+)\s*[·.、:：-]?\s*(.*)$/
const FIELD_RE = /^[-*]\s*([^：:]{1,24})[：:]\s*(.*)$/
const SUB_RE = /^\s{2,}[-*]\s+(.+)$/
const Q_RE = /\bQ-\d+\b/g

function linesOf(text: string): string[] {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n')
}

/** 取一个 `## 标题` 节的内容；找不到返回 null（不是空串 —— 缺节要能说清）。 */
function sectionLines(lines: string[], titleRe: RegExp): string[] | null {
  let start = -1
  for (let i = 0; i < lines.length; i++) {
    const m = /^##\s+(.+)$/.exec(lines[i])
    if (!m) continue
    if (start < 0) {
      if (titleRe.test(m[1].trim())) start = i + 1
    } else {
      return lines.slice(start, i)
    }
  }
  return start >= 0 ? lines.slice(start) : null
}

function pickField(body: string, keys: string[]): string {
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    const m = FIELD_RE.exec(line)
    if (!m) continue
    const k = m[1].trim().replace(/\s+/g, '')
    if (keys.some((x) => k === x)) {
      const v = m[2].trim()
      return isPlaceholder(v) ? '' : v
    }
  }
  return ''
}

function pickFields(body: string, keys: string[]): string[] {
  const out: string[] = []
  for (const raw of body.split('\n')) {
    const line = raw.trim()
    const m = FIELD_RE.exec(line)
    if (!m) continue
    const k = m[1].trim().replace(/\s+/g, '')
    if (keys.some((x) => k === x) && m[2].trim() && !isPlaceholder(m[2].trim())) out.push(m[2].trim())
  }
  return out
}

/** “无 / 待补 / 待确认”不是交付物、不是判据 —— 写了也不算。 */
function isPlaceholder(s: string): boolean {
  return !s || /^(无|暂无|没有|待补|待填|待确认|待定|tbd|-|—|n\/a)$/i.test(String(s).trim())
}

function parseSliceBlock(id: string, title: string, body: string): PlanSlice {
  const what = pickField(body, ['用户能做什么/看到什么', '用户能做什么、看到什么', '用户能做什么', '用户看到什么', '用户能做什么看到什么', '用户可见结果'])
  const requirement = pickField(body, ['需求', '对应需求', '需求编号'])
  const status = pickField(body, ['状态']) || '未做'
  const machine = pickFields(body, ['机检', '机检行为'])
  const human = pickFields(body, ['人检', '人检行为'])
  const activities: string[] = []
  const act = pickField(body, ['活动'])
  if (act) activities.push(act.replace(/^[-*]\s*/, '').trim())
  let inActivity = false
  for (const raw of body.split('\n')) {
    const line = raw.trimEnd()
    const top = FIELD_RE.exec(line.trim())
    if (top) {
      const k = top[1].trim().replace(/\s+/g, '')
      inActivity = k === '活动'
      if (inActivity && top[2].trim()) activities.push(top[2].trim())
      continue
    }
    if (!inActivity) continue
    const sub = SUB_RE.exec(line)
    if (sub && sub[1].trim()) activities.push(sub[1].trim())
  }
  const requirementIds = [...new Set((requirement.match(Q_RE) || []).map((x) => x.toUpperCase()))]
  const problems: string[] = []
  if (!what) problems.push('缺“用户能做什么 / 看到什么”')
  if (!requirement) problems.push('缺“需求”（必须带 Q-xxx 需求编号）')
  else if (!requirementIds.length) problems.push('“需求”里没有 Q-xxx 编号')
  if (!machine.length) problems.push('缺“机检”（至少 1 条）')
  if (!human.length) problems.push('缺“人检”（至少 1 条）')
  return {
    id, title, what, requirement, requirementIds, status,
    machine, human, activities, problems,
  }
}

function parseRiskBlock(id: string, title: string, body: string): PlanRiskEntry {
  const kind: PlanRiskEntry['kind'] = /^D/i.test(id) ? 'dependency' : 'risk'
  const basis = pickField(body, ['依据', '来源', '事实依据'])
  const path = pickField(body, ['传导路径', '路径'])
  const first = pickField(body, ['先处理', '先处理哪条', '先处理哪一条', '先做哪条'])
  const affects = pickField(body, ['影响切片', '影响', '挡住切片'])
  const problems: string[] = []
  if (!basis) problems.push('缺“依据”')
  if (!path) problems.push('缺“传导路径”')
  else if (!/[→\->]|挡|阻塞|导致|影响/.test(path)) {
    problems.push('“传导路径”写不出链条（用“X → Y → 挡住 S-xx”，写不出路径的只能算备注）')
  }
  if (!first) problems.push('缺“先处理哪条”')
  return {
    id, kind, title, basis, path, first,
    affects: (affects.match(/S[-\w]*\d+/gi) || []).map((x) => x.toUpperCase()),
    problems,
  }
}

export function parsePlanArtifact(text: string): PlanArtifactAnalysis {
  const raw = String(text || '')
  const lines = linesOf(raw)
  const errors: string[] = []

  const sliceLines = sectionLines(lines, /^交付物切片/)
  const hasSlicesSection = sliceLines !== null
  const slices: PlanSlice[] = []
  if (sliceLines) {
    let cur: { id: string; title: string; body: string[] } | null = null
    const flush = () => {
      if (!cur) return
      slices.push(parseSliceBlock(cur.id, cur.title, cur.body.join('\n')))
      cur = null
    }
    for (const line of sliceLines) {
      const m = SLICE_HEAD_RE.exec(line.trim())
      if (m) {
        flush()
        cur = { id: m[1].toUpperCase(), title: m[2].trim(), body: [] }
      } else if (cur) {
        cur.body.push(line)
      }
    }
    flush()
  }

  // 风险与依赖：只认这一个节；兼容旧文档拆成两节的情况。
  let riskLines = sectionLines(lines, /^风险与依赖|^风险\s*[/、]\s*依赖/)
  if (riskLines === null) {
    const r = sectionLines(lines, /^风险/) || []
    const d = sectionLines(lines, /^依赖/) || []
    if (r.length || d.length) riskLines = [...r, ...d]
  }
  const hasRiskSection = riskLines !== null
  const risks: PlanRiskEntry[] = []
  if (riskLines) {
    let cur: { id: string; title: string; body: string[] } | null = null
    const flush = () => {
      if (!cur) return
      risks.push(parseRiskBlock(cur.id, cur.title, cur.body.join('\n')))
      cur = null
    }
    for (const line of riskLines) {
      const m = RISK_HEAD_RE.exec(line.trim())
      if (m) {
        flush()
        cur = { id: m[1].toUpperCase(), title: m[2].trim(), body: [] }
      } else if (cur) {
        cur.body.push(line)
      }
    }
    flush()
  }

  if (!hasSlicesSection) errors.push('缺“## 交付物切片”这一节')
  else if (!slices.length) errors.push('“## 交付物切片”里没有切片（至少 1 片，用 ### S-01 · 标题）')
  for (const s of slices) {
    for (const p of s.problems) errors.push(`切片 ${s.id}：${p}`)
  }
  if (!hasRiskSection) errors.push('缺“## 风险与依赖”这一节')
  else if (!risks.length) errors.push('“## 风险与依赖”里没有结构化条目（用 ### R-01 / ### D-01）')
  for (const r of risks) {
    for (const p of r.problems) errors.push(`${r.kind === 'risk' ? '风险' : '依赖'} ${r.id}：${p}`)
  }

  return { slices, risks, hasSlicesSection, hasRiskSection, errors }
}

export function validatePlanArtifact(input: PlanArtifactValidationInput): PlanArtifactValidationResult {
  const analysis = parsePlanArtifact(String(input?.text || ''))
  const errors = [...analysis.errors]
  const hasReqList = Array.isArray(input?.requirementIds)
  const allowed = (hasReqList ? input!.requirementIds! : [])
    .map((x) => String(x || '').trim().toUpperCase())
    .filter(Boolean)

  if (hasReqList && analysis.slices.length && !allowed.length) {
    errors.push('需求文件里没有未决问题编号（Q-xxx），切片无法指回需求')
  }
  for (const s of analysis.slices) {
    if (!s.requirementIds.length) continue
    const known = s.requirementIds.filter((id) => allowed.includes(id))
    if (hasReqList && allowed.length && !known.length) {
      errors.push(`切片 ${s.id}：需求编号 ${s.requirementIds.join(' / ')} 在需求文件里找不到`)
    }
  }
  if (input && input.requireRisks === false) {
    // 宽松档只用于迁移脚本/旧文档检查；正式批准调用默认要求风险。
    return { ok: errors.filter((e) => !/风险|依赖/.test(e)).length === 0, errors, analysis }
  }
  return { ok: errors.length === 0, errors, analysis }
}

/** 从规划产物“## 下一步”抽可执行行（执行链界面仍要显示）。 */
export function extractPlanNextSteps(text: string): string[] {
  const lines = sectionLines(linesOf(text), /下一步|当前施工|先做/)
  if (!lines) return []
  const out: string[] = []
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const m = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line)
    if (!m) continue
    const body = m[1]
      .replace(/\*\*|__/g, '')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!body) continue
    out.push(body.slice(0, 120))
    if (out.length >= 5) break
  }
  return out
}
