/**
 * 「完成」证据存在性审计（2026-12-05 · 卡 `项目记忆缺的是产物事实…8b256e2d`）
 *
 * 由来：司天 19 张完成卡引用的 56 个 commit 里，16 个在仓库里 `git cat-file -e` 查不到；
 * 卡上写着「已完成 + 哈希」，但那份证据从来没被机器核过。
 *
 * 这个服务的边界：
 *   · **只读**项目仓库（`git cat-file` / `rev-parse` / `status --porcelain`），不写、不 checkout、不 stash；
 *   · 只查「状态=完成」且属于该项目的卡；
 *   · 只认**可去仓库核**的东西：commit 哈希（`commit`/`提交`/`哈希` 后跟 7–40 hex，或反引号里的 hex）
 *     与文件路径（带已知扩展名）；「文字里有个像哈希的串」不算证据。
 *   · 查不到就如实列出来，不静默、不猜。
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { loadAllTasksRaw, parseRegistry } from '../data'

export interface MissingCommit { card: string; hash: string }
export interface MissingFile { card: string; file: string }

export interface ProjectEvidenceAudit {
  ok: boolean
  project: string
  repo: string
  /** 仓库当前分支 / 领先 main 的提交数 / 未提交文件数（只读） */
  branch: string
  aheadMain: number | null
  dirty: number | null
  completedCards: number
  commitsChecked: number
  filesChecked: number
  missingCommits: MissingCommit[]
  missingFiles: MissingFile[]
  error?: string
}

const FILE_EXT = 'ts|tsx|js|cjs|mjs|py|vue|md|json|ya?ml|html|css|png|jpg|jpeg|svg|exe'

/** 从卡正文/结果记录里抠出「能去仓库核」的引用 */
export function extractEvidenceRefs(text: string): { commits: string[]; files: string[] } {
  const t = String(text || '')
  const commits = new Set<string>()
  const files = new Set<string>()
  // commit / 提交 / 哈希 后面跟的哈希
  for (const m of t.matchAll(/(?:commit|提交|哈希|hash)\s*[:：]?\s*`?([0-9a-f]{7,40})`?/gi)) commits.add(m[1].toLowerCase())
  // 反引号里单独包的哈希（常见写法 `` `45cd43b0faf8` ``）
  for (const m of t.matchAll(/`([0-9a-f]{7,40})`/g)) commits.add(m[1].toLowerCase())
  // 文件路径：**必须带已知扩展名**（裸目录 / 截断的 `C:\Program` 不算证据）；
  // 三方依赖路径（node_modules / electron-builder 内部）也不是"本仓的产物"，跳过。
  const absRe = new RegExp(`[A-Za-z]:[\\\\/][^\\s\`"'，。；、）)]+\\.(?:${FILE_EXT})`, 'g')
  for (const m of t.matchAll(absRe)) files.add(m[0].replace(/[)）]+$/, ''))
  const relRe = new RegExp(`(?:[\\w.@-]+[\\\\/])+[\\w.@-]+\\.(?:${FILE_EXT})`, 'g')
  for (const m of t.matchAll(relRe)) {
    const f = m[0].replace(/[)）]+$/, '')
    if (/^(node_modules|app-builder-lib|electron-builder|dist-assets)[\\/]/.test(f)) continue
    if (/^https?:/i.test(f)) continue
    files.add(f)
  }
  return { commits: [...commits], files: [...files] }
}

function git(repo: string, args: string[], input?: string): { ok: boolean; out: string } {
  try {
    const r = spawnSync('git', ['-C', repo, ...args], {
      encoding: 'utf8', timeout: 30000, input,
      windowsHide: true,
    })
    return { ok: r.status === 0, out: String(r.stdout || '') }
  } catch {
    return { ok: false, out: '' }
  }
}

/** 批量查哈希是否存在：一次 `git cat-file --batch-check` */
function missingCommits(repo: string, hashes: string[]): string[] {
  const list = [...new Set(hashes.map((h) => String(h || '').trim().toLowerCase()).filter(Boolean))]
  if (!list.length) return []
  const r = git(repo, ['cat-file', '--batch-check'], list.join('\n') + '\n')
  if (!r.ok || !r.out.trim()) {
    // 老 git / 异常：退回逐条（宁可慢，不可静默当成"都在"）
    return list.filter((h) => !git(repo, ['cat-file', '-e', h]).ok)
  }
  const lines = r.out.trim().split('\n')
  const miss: string[] = []
  lines.forEach((line, i) => {
    if (/\bmissing\b/.test(line) && list[i]) miss.push(list[i])
  })
  return miss
}

function fileExists(repo: string, file: string): boolean {
  const f = String(file || '').trim()
  if (!f) return true
  if (/^[A-Za-z]:[\\/]/.test(f)) { try { return fs.existsSync(f) } catch { return false } }
  try { return fs.existsSync(path.join(repo, f)) } catch { return false }
}

function taskProjects(fm: any): string[] {
  const raw = fm?.project ?? fm?.['项目']
  return (Array.isArray(raw) ? raw : [raw]).map((x) => String(x || '').trim()).filter(Boolean)
}

/**
 * 审计一个项目：完成卡里的 commit / 文件是否存在。
 * `root` 可传数据根（测试用），默认当前数据根。
 */
export function auditProjectEvidence(projectId: string, now = Date.now()): ProjectEvidenceAudit {
  const id = String(projectId || '').trim()
  const base: ProjectEvidenceAudit = {
    ok: false, project: id, repo: '', branch: '', aheadMain: null, dirty: null,
    completedCards: 0, commitsChecked: 0, filesChecked: 0, missingCommits: [], missingFiles: [],
  }
  try {
    const reg = parseRegistry() as any[]
    const proj = reg.find((p) => String(p?.id || '') === id)
    const repo = String(proj?.repo || '').trim()
    if (!repo) return { ...base, error: '这个项目没在 registry.yaml 里登记 repo，无法核对证据' }
    base.repo = repo
    if (!fs.existsSync(path.join(repo, '.git'))) {
      return { ...base, error: 'repo 不是 git 仓库（或路径不存在）—— 无法核对 commit' }
    }
    const branch = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])
    base.branch = branch.ok ? branch.out.trim() : ''
    const ahead = git(repo, ['rev-list', '--count', 'main..HEAD'])
    base.aheadMain = ahead.ok ? Number(ahead.out.trim()) : null
    const dirty = git(repo, ['status', '--porcelain'])
    base.dirty = dirty.ok ? dirty.out.split('\n').filter((l) => l.trim()).length : null

    const tasks = (loadAllTasksRaw('active') as any[])
      .filter((t) => taskProjects(t?.fm).includes(id) && String(t?.fm?.status || '') === '完成')
    base.completedCards = tasks.length
    const allCommits: string[] = []
    const allFiles: string[] = []
    for (const t of tasks) {
      const fm = t?.fm || {}
      const text = [String(t?.body || ''), String(fm['结果记录'] || fm.result_log || '')].join('\n')
      const refs = extractEvidenceRefs(text)
      for (const h of refs.commits) allCommits.push(h)
      for (const f of refs.files) allFiles.push(f)
    }
    const miss = missingCommits(repo, allCommits)
    base.commitsChecked = new Set(allCommits).size
    for (const h of miss) {
      const owner = tasks.find((t) => {
        const fm = t?.fm || {}
        const text = [String(t?.body || ''), String(fm['结果记录'] || fm.result_log || '')].join('\n')
        return extractEvidenceRefs(text).commits.includes(h)
      })
      base.missingCommits.push({ card: String(owner?.id || ''), hash: h })
    }
    base.filesChecked = new Set(allFiles).size
    for (const f of new Set(allFiles)) {
      if (fileExists(repo, f)) continue
      const owner = tasks.find((t) => {
        const fm = t?.fm || {}
        const text = [String(t?.body || ''), String(fm['结果记录'] || fm.result_log || '')].join('\n')
        return extractEvidenceRefs(text).files.includes(f)
      })
      base.missingFiles.push({ card: String(owner?.id || ''), file: f })
    }
    return { ...base, ok: true }
  } catch (e: any) {
    return { ...base, error: String(e?.message || e) }
  }
}

/** 全部登记了 repo 的项目各审计一次（只读）；失败的记进 error。 */
export function auditAllProjects(): ProjectEvidenceAudit[] {
  let reg: any[] = []
  try { reg = parseRegistry() as any[] } catch { return [] }
  return reg
    .filter((p) => p && p.id && p.repo)
    .map((p) => auditProjectEvidence(String(p.id)))
}
