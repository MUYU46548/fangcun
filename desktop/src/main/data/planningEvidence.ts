/**
 * 规划证据口真核验（2026-12-19 · 卡 e4b89f30）。
 *
 * 控制面状态机只做「证据口是否在 knownEvidence 里」的判定；本模块是
 * knownEvidence 的生产者：逐条把证据口 key 拿到方寸磁盘 / 仓库上核。
 *
 * 支持的 key（都是字符串，与 v0.1 的行模型对齐；不引入第二套对象格式）：
 *   file:<相对路径>[#L<起>[-L<止>]][#sha256=<hex>]   文件存在 / 行存在 / 哈希一致
 *   card:<id> / record:card:<id>                      任务卡存在
 *   decision:<id> / record:decision:<id>              决策存在且状态=有效
 *   question:<deck> / lock:<deck>                    问卷 / 锁定书文件存在
 *   receipt:<id>                                     会话最近执行回执的 id
 *   quote:<原话片段> / user:<原话片段>                用户原话.jsonl 里有这段原文
 *   commit:<sha>                                     git 对象存在（项目仓库）
 *   run:<回执 id>                                    规划回执或派单回执记录可查
 *   criteria:<cmd|str|num|file: …>                   复用 checkSpec 解析；file/str/num 在此同步核，
 *                                                    cmd 判据不在控制面同步执行（请用 run: 记录）
 *
 * 核不到 = 不在 knownEvidence 里，状态机把该行标红。绝不伪造通过。
 */
import * as fs from 'fs'
import * as path from 'path'
import { createHash } from 'crypto'
import { execFile, execFileSync } from 'child_process'
import { getDataDir, getTaskDir, loadAllTasksRaw, parseRegistry } from './index'
import { loadDecisions } from './decisions'
import { parseCheckLine } from '../../shared/checkSpec'
import type { PlanningSession } from '../../shared/planningControl'

export interface PlanningEvidenceOptions {
  session?: PlanningSession | null
}

export interface EvidenceVerifyResult {
  ok: boolean
  reason?: string
}

interface RepoRoots {
  dataRoot: string
  taskRoot: string
  repoRoot: string
}

function rootsFor(project: string): RepoRoots {
  let dataRoot = ''
  let taskRoot = ''
  try { dataRoot = getDataDir() } catch { dataRoot = '' }
  try { taskRoot = getTaskDir() } catch { taskRoot = dataRoot ? path.join(dataRoot, 'task-data') : '' }
  if (!dataRoot && taskRoot) dataRoot = path.dirname(taskRoot)
  let repoRoot = ''
  try {
    const row = parseRegistry().find((p: any) => String((p && p.id) || '') === String(project || ''))
    const raw = String((row && row.repo) || '').trim()
    if (raw) repoRoot = path.resolve(dataRoot || '.', raw)
  } catch { repoRoot = '' }
  return { dataRoot, taskRoot, repoRoot }
}

function isFile(abs: string): boolean {
  try { return fs.statSync(abs).isFile() } catch { return false }
}

function resolveRelativeFile(rel: string, roots: RepoRoots): string | null {
  const clean = String(rel || '').trim().replace(/\\/g, '/')
  if (!clean) return null
  if (path.isAbsolute(clean)) return null
  if (clean.split('/').includes('..')) return null
  const candidates: string[] = []
  if (roots.repoRoot) candidates.push(path.resolve(roots.repoRoot, clean))
  if (roots.dataRoot) candidates.push(path.resolve(roots.dataRoot, clean))
  if (roots.taskRoot) candidates.push(path.resolve(roots.taskRoot, clean))
  const seen = new Set<string>()
  for (const abs of candidates) {
    if (seen.has(abs)) continue
    seen.add(abs)
    if (isFile(abs)) return abs
  }
  return null
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

interface FileEvidenceParts {
  rel: string
  lineStart?: number
  lineEnd?: number
  sha256?: string
  error?: string
}

function parseFileEvidence(rest: string): FileEvidenceParts {
  const parts = String(rest || '').split('#')
  let rel = String(parts.shift() || '').trim()
  if (!rel) return { rel: '', error: 'file 证据缺少路径' }
  let lineStart: number | undefined
  let lineEnd: number | undefined
  let sha256: string | undefined
  for (const raw of parts) {
    const frag = String(raw || '').trim()
    if (!frag) continue
    let m = /^L(\d+)(?:-L?(\d+))?$/i.exec(frag)
    if (m) {
      lineStart = Number(m[1])
      lineEnd = m[2] ? Number(m[2]) : lineStart
      continue
    }
    m = /^sha256=([0-9a-fA-F]{64})$/.exec(frag)
    if (m) {
      sha256 = m[1].toLowerCase()
      continue
    }
    return { rel: '', error: '不认识的 file 证据片段：' + frag }
  }
  if (lineStart === undefined) {
    // 兼容旧测试 / 旧任务书的 `file:demo.md:1` 写法；没有行号时只核文件存在。
    const m = /^(.+):(\d+)$/.exec(rel)
    if (m && m[1]) {
      rel = m[1]
      lineStart = Number(m[2])
      lineEnd = lineStart
    }
  }
  return {
    rel,
    ...(lineStart !== undefined ? { lineStart, lineEnd } : {}),
    ...(sha256 ? { sha256 } : {}),
  }
}

function verifyFileEvidence(rest: string, roots: RepoRoots): EvidenceVerifyResult {
  const parsed = parseFileEvidence(rest)
  if (parsed.error) return { ok: false, reason: parsed.error }
  const abs = resolveRelativeFile(parsed.rel, roots)
  if (!abs) return { ok: false, reason: '文件不存在：' + parsed.rel }
  let content: string | null = null
  const needContent = parsed.lineStart !== undefined || parsed.sha256 !== undefined
  if (needContent) {
    try { content = fs.readFileSync(abs, 'utf8') } catch { return { ok: false, reason: '文件读不出：' + parsed.rel } }
  }
  if (parsed.sha256 !== undefined) {
    if (sha256Hex(content || '') !== parsed.sha256) return { ok: false, reason: '文件哈希已过期：' + parsed.rel }
  }
  if (parsed.lineStart !== undefined) {
    const lines = String(content || '').split(/\r?\n/)
    const start = Number(parsed.lineStart)
    const end = Number(parsed.lineEnd === undefined ? start : parsed.lineEnd)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start || end > lines.length) {
      return { ok: false, reason: '行号越界：' + parsed.rel }
    }
  }
  return { ok: true }
}

function verifyCard(id: string): EvidenceVerifyResult {
  try {
    const hit = loadAllTasksRaw('all').some((task: any) => String((task && task.id) || '') === id)
    return hit ? { ok: true } : { ok: false, reason: '卡不存在：' + id }
  } catch (e: any) {
    return { ok: false, reason: '读不到任务卡：' + String((e && e.message) || e) }
  }
}

function verifyDecision(id: string): EvidenceVerifyResult {
  try {
    const hit = loadDecisions().find((d: any) => String((d && d.id) || '') === id)
    if (!hit) return { ok: false, reason: '决策不存在：' + id }
    if (String((hit as any).状态 || '') !== '有效') {
      return { ok: false, reason: '决策状态不是有效：' + id }
    }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, reason: '读不到决策：' + String((e && e.message) || e) }
  }
}

function safeDeckPath(rest: string, dir: string): string | null {
  const clean = String(rest || '').trim()
  if (!clean || clean.includes('/') || clean.includes('\\') || clean.includes('..')) return null
  return path.join(dir, clean + '.md')
}

function verifyQuestionDeck(rest: string, roots: RepoRoots, kind: 'question' | 'lock'): EvidenceVerifyResult {
  const templateDir = path.join(roots.taskRoot, 'questionnaires')
  const dir = kind === 'lock' ? path.join(templateDir, 'locks') : templateDir
  const candidate = safeDeckPath(rest, dir)
  if (!candidate || !isFile(candidate)) return { ok: false, reason: (kind === 'lock' ? '锁定书' : '问卷') + '文件不存在：' + rest }
  return { ok: true }
}

function verifyReceipt(id: string, session?: PlanningSession | null): EvidenceVerifyResult {
  if (session?.lastReceipt && String(session.lastReceipt.id || '') === id) return { ok: true }
  if (session?.lastDelivery && String(session.lastDelivery.receiptId || '') === id) return { ok: true }
  return { ok: false, reason: '没有这份执行回执：' + id }
}

function verifyQuote(text: string, roots: RepoRoots): EvidenceVerifyResult {
  const needle = String(text || '').trim()
  if (!needle) return { ok: false, reason: 'quote 证据缺少原话' }
  const file = path.join(roots.taskRoot, '用户原话.jsonl')
  try {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    for (const line of lines) {
      let row: any
      try { row = JSON.parse(line) } catch { continue }
      const hay = String((row && row.text) || '') + '\n' + String((row && row.topic) || '')
      if (hay.includes(needle)) return { ok: true }
    }
  } catch { /* 没有原话文件 = 核不到 */ }
  return { ok: false, reason: '用户原话里找不到：' + needle }
}

function verifyCommit(sha: string, roots: RepoRoots): EvidenceVerifyResult {
  const value = String(sha || '').trim()
  if (!/^[0-9a-fA-F]{4,40}$/.test(value)) return { ok: false, reason: 'commit 证据必须是 4–40 位 sha' }
  if (!roots.repoRoot) return { ok: false, reason: '项目没有登记仓库路径，不能核 commit' }
  if (!fs.existsSync(path.join(roots.repoRoot, '.git'))) return { ok: false, reason: '项目仓库不是 git 仓库：' + roots.repoRoot }
  try {
    execFileSync('git', ['-C', roots.repoRoot, 'rev-parse', '--verify', value + '^{commit}'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
    })
    return { ok: true }
  } catch {
    return { ok: false, reason: 'git 里没有这个 commit：' + value }
  }
}

/** 异步版 commit 核验（2026-12-23 · 主进程不响应修复）：不在 Electron 主线程 execFileSync 等 git */
function verifyCommitAsync(sha: string, roots: RepoRoots): Promise<EvidenceVerifyResult> {
  const value = String(sha || '').trim()
  if (!/^[0-9a-fA-F]{4,40}$/.test(value)) return Promise.resolve({ ok: false, reason: 'commit 证据必须是 4–40 位 sha' })
  if (!roots.repoRoot) return Promise.resolve({ ok: false, reason: '项目没有登记仓库路径，不能核 commit' })
  if (!fs.existsSync(path.join(roots.repoRoot, '.git'))) {
    return Promise.resolve({ ok: false, reason: '项目仓库不是 git 仓库：' + roots.repoRoot })
  }
  return new Promise((resolve) => {
    execFile('git', ['-C', roots.repoRoot, 'rev-parse', '--verify', value + '^{commit}'], {
      timeout: 5000, windowsHide: true,
    }, (err) => {
      resolve(err ? { ok: false, reason: 'git 里没有这个 commit：' + value } : { ok: true })
    })
  })
}

/**
 * 异步版证据口核验（只把 commit 这一种走异步 git；其余 file/card/... 是本地快读，直接复用同步核验）。
 * MCP 服务端在 await 路径用它，避免主线程被 execFileSync 卡住。
 */
export async function verifyPlanningEvidenceKeyAsync(
  project: string,
  keyRaw: string,
  opts: PlanningEvidenceOptions = {},
): Promise<EvidenceVerifyResult> {
  const key = String(keyRaw || '').trim()
  if (!key) return { ok: false, reason: '证据口为空' }
  const split = /^([A-Za-z_][A-Za-z0-9_-]*):([\s\S]+)$/.exec(key)
  if (!split) return verifyPlanningEvidenceKey(project, key, opts)
  let kind = split[1].toLowerCase()
  let rest = split[2]
  if (kind === 'record') {
    const inner = /^([A-Za-z_][A-Za-z0-9_-]*):([\s\S]+)$/.exec(rest)
    if (!inner) return verifyPlanningEvidenceKey(project, key, opts)
    kind = inner[1].toLowerCase()
    rest = inner[2]
  }
  if (kind === 'commit') return verifyCommitAsync(rest.trim(), rootsFor(project))
  return verifyPlanningEvidenceKey(project, key, opts)
}

function dispatchReceiptExists(id: string, roots: RepoRoots): boolean {
  for (const rel of ['.dispatch-dsh/receipts.jsonl', '.dispatch-dsh/audit.jsonl']) {
    const file = path.join(roots.dataRoot, rel)
    try {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
      for (const line of lines) {
        let row: any
        try { row = JSON.parse(line) } catch { continue }
        const hit = id === String(row.file || '') || id === String(row.logId || '') || id === String(row.sessionId || '') || id === String(row.id || '')
        if (hit) return true
      }
    } catch { /* 没有这个文件 */ }
  }
  return false
}

function verifyRun(id: string, roots: RepoRoots, session?: PlanningSession | null): EvidenceVerifyResult {
  if (session?.lastReceipt && String(session.lastReceipt.id || '') === id) return { ok: true }
  if (dispatchReceiptExists(id, roots)) return { ok: true }
  return { ok: false, reason: '找不到执行记录：' + id }
}

function numCompare(actual: number, op: string, expected: number): boolean {
  if (op === '>=') return actual >= expected
  if (op === '<=') return actual <= expected
  if (op === '==') return actual === expected
  if (op === '!=') return actual !== expected
  if (op === '>') return actual > expected
  if (op === '<') return actual < expected
  return false
}

function verifyCriteria(rest: string, roots: RepoRoots): EvidenceVerifyResult {
  const parsed: any = parseCheckLine(String(rest || '').trim())
  if (!parsed || parsed.kind === 'unknown') return { ok: false, reason: '判据解析不了：' + String(parsed && parsed.reason || rest || '') }
  if (parsed.kind === 'cmd') return { ok: false, reason: 'cmd 判据不在规划控制面同步执行；请用 run: 回执或 file/str/num 判据' }
  if (parsed.kind === 'file') {
    const pattern = String(parsed.pattern || '')
    if (!pattern || /[*?[\]{}]/.test(pattern)) return { ok: false, reason: '规划证据口暂不支持 glob file 判据：' + pattern }
    const abs = resolveRelativeFile(pattern, roots)
    if (!abs) return { ok: false, reason: '文件不存在：' + pattern }
    if (parsed.contains || parsed.everyLineContains) {
      let content = ''
      try { content = fs.readFileSync(abs, 'utf8') } catch { return { ok: false, reason: '文件读不出：' + pattern } }
      if (parsed.contains && !content.includes(String(parsed.contains))) return { ok: false, reason: '文件不含要求的原文：' + pattern }
      if (parsed.everyLineContains) {
        const lines = content.split(/\r?\n/).filter((line) => line.length > 0)
        if (!lines.every((line) => line.includes(String(parsed.everyLineContains)))) {
          return { ok: false, reason: '文件不是每行都含要求的原文：' + pattern }
        }
      }
    }
    return { ok: true }
  }
  if (parsed.kind === 'str') {
    const abs = resolveRelativeFile(String(parsed.path || ''), roots)
    if (!abs) return { ok: false, reason: '文件不存在：' + String(parsed.path || '') }
    let content = ''
    try { content = fs.readFileSync(abs, 'utf8') } catch { return { ok: false, reason: '文件读不出：' + String(parsed.path || '') } }
    return content.includes(String(parsed.text || ''))
      ? { ok: true }
      : { ok: false, reason: '文件不含要求的原文：' + String(parsed.path || '') }
  }
  if (parsed.kind === 'num') {
    const target = resolveRelativeFile(String(parsed.path || ''), roots)
    if (!target) return { ok: false, reason: '文件/目录不存在：' + String(parsed.path || '') }
    let actual = 0
    try {
      if (parsed.metric === 'bytes') actual = fs.statSync(target).size
      else if (parsed.metric === 'chars') actual = fs.readFileSync(target, 'utf8').length
      else if (parsed.metric === 'lines') actual = fs.readFileSync(target, 'utf8').split(/\r?\n/).length
      else if (parsed.metric === 'entries') actual = fs.readdirSync(target).length
      else if (parsed.metric === 'files') {
        const ext = String(parsed.ext || '')
        actual = fs.readdirSync(target, { withFileTypes: true })
          .filter((entry) => entry.isFile() && (!ext || entry.name.endsWith(ext))).length
      } else return { ok: false, reason: '不认识的 num 指标' }
    } catch { return { ok: false, reason: '判据指标算不了：' + String(parsed.path || '') } }
    return numCompare(actual, String(parsed.op || ''), Number(parsed.expected))
      ? { ok: true }
      : { ok: false, reason: `判据不满足：实际 ${actual}，要求 ${parsed.op} ${parsed.expected}` }
  }
  return { ok: false, reason: '不支持的判据类型' }
}

/** 核一条证据口 key。返回 ok=false 时 reason 只供诊断，不冒充通过。 */
export function verifyPlanningEvidenceKey(project: string, keyRaw: string, opts: PlanningEvidenceOptions = {}): EvidenceVerifyResult {
  const key = String(keyRaw || '').trim()
  if (!key) return { ok: false, reason: '证据口为空' }
  const roots = rootsFor(project)
  const split = /^([A-Za-z_][A-Za-z0-9_-]*):([\s\S]+)$/.exec(key)
  if (!split) return { ok: false, reason: '证据口没有类型前缀：' + key }
  let kind = split[1].toLowerCase()
  let rest = split[2]
  if (kind === 'record') {
    const inner = /^([A-Za-z_][A-Za-z0-9_-]*):([\s\S]+)$/.exec(rest)
    if (!inner) return { ok: false, reason: 'record 证据缺少记录类型：' + key }
    kind = inner[1].toLowerCase()
    rest = inner[2]
  }
  if (kind === 'file') return verifyFileEvidence(rest, roots)
  if (kind === 'card') return verifyCard(rest.trim())
  if (kind === 'decision') return verifyDecision(rest.trim())
  if (kind === 'question' || kind === 'questionnaire') return verifyQuestionDeck(rest.trim(), roots, 'question')
  if (kind === 'lock') return verifyQuestionDeck(rest.trim(), roots, 'lock')
  if (kind === 'receipt') return verifyReceipt(rest.trim(), opts.session)
  if (kind === 'quote' || kind === 'user') return verifyQuote(rest, roots)
  if (kind === 'commit') return verifyCommit(rest.trim(), roots)
  if (kind === 'run') return verifyRun(rest.trim(), roots, opts.session)
  if (kind === 'criteria') return verifyCriteria(rest, roots)
  return { ok: false, reason: '不认识的证据口类型：' + kind }
}

/** 只把真正核到的 key 放进 knownEvidence；核不到的不会出现（状态机据此标红）。 */
export function collectPlanningKnownEvidence(
  project: string,
  keys: Iterable<string>,
  opts: PlanningEvidenceOptions = {},
): Set<string> {
  const out = new Set<string>()
  for (const raw of keys) {
    const key = String(raw === undefined || raw === null ? '' : raw).trim()
    if (!key || out.has(key)) continue
    if (verifyPlanningEvidenceKey(project, key, opts).ok) out.add(key)
  }
  return out
}
