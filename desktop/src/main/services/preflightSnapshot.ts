/**
 * 开工前写前快照（2026-11-29 · 卡 真实项目开工前安全闸 · 判据 #3）
 *
 * 背景：`preflightProject` 只认证 git 仓库 —— git 本身就是快照。
 * 但两类目录没有这层保护：
 *   ① **非 git 的项目目录**（小说库、素材库、用户自己整理的资料）；
 *   ② **方寸数据根**：`task-data/`、`memory/` 是 gitignore 的，git 再干净也不保护它们。
 *
 * 所以这两类在派单前先打一份 `.tar.gz` 到 `<数据根>/.dispatch-dsh/snapshots/`。
 * 判据（宁可不发车，也不空手开工）：
 *   · 快照失败 → 派单拦下（不能假装备份过）；
 *   · 目录过大（> 500MB）→ 拦下并让人先手动备份（不允许悄悄跳过）；
 *   · 每个项目只留最近 5 份，更早的删掉（不无限堆盘）。
 *
 * ⚠ 这是**开工前**快照，不是版本控制；它只保证「改坏了能找回一份」，不替代 git。
 */
import * as fs from 'fs'
import * as path from 'path'
import { execFileSync } from 'child_process'

export interface SnapshotResult {
  ok: boolean
  /** 快照文件绝对路径 */
  path?: string
  bytes?: number
  /** 'repo' = 整个非 git 项目目录；'data' = 数据根里的 task-data / memory / registry / policies */
  kind?: 'repo' | 'data'
  error?: string
}

const SNAPSHOT_DIR = '.dispatch-dsh/snapshots'
const KEEP = 5
/** 单个目录超过这个大小就拒绝自动快照（必须先人工备份） */
const MAX_BYTES = 500 * 1024 * 1024

function safeId(id: string): string {
  return String(id || 'project').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'project'
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** 粗略算目录大小；超过 cap 立刻返回（不把整棵树走完） */
function dirSize(dir: string, cap: number): number {
  let total = 0
  const stack = [dir]
  while (stack.length) {
    const cur = stack.pop()!
    let names: string[] = []
    try { names = fs.readdirSync(cur) } catch { continue }
    for (const n of names) {
      if (n === '.git' || n === 'node_modules') continue
      const p = path.join(cur, n)
      let st: fs.Stats
      try { st = fs.lstatSync(p) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) { stack.push(p); continue }
      total += st.size
      if (total > cap) return total
    }
  }
  return total
}

function listSnapshots(dir: string, prefix: string): string[] {
  try {
    return fs.readdirSync(dir)
      .filter((n) => n.startsWith(prefix) && n.endsWith('.tar.gz'))
      .sort()
  } catch { return [] }
}

function prune(dir: string, prefix: string): void {
  const all = listSnapshots(dir, prefix)
  for (const n of all.slice(0, Math.max(0, all.length - KEEP))) {
    try { fs.unlinkSync(path.join(dir, n)) } catch { /* 删不掉就下次再删，不假装干净 */ }
  }
}

function tarCreate(out: string, cwd: string, entries: string[], excludes: string[]): { ok: boolean; error?: string } {
  // Windows 10/11 自带 bsdtar（C:\Windows\System32\tar.exe）；不引第三方依赖。
  const args = ['-czf', out, ...excludes.map((e) => `--exclude=${e}`), ...entries]
  try {
    execFileSync('tar', args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 120_000,
    })
    return { ok: true }
  } catch (e: any) {
    const detail = String(e?.stderr || e?.message || e).trim().slice(0, 300)
    return { ok: false, error: detail || 'tar 失败' }
  }
}

/**
 * 给**非 git 项目目录**打快照（整个目录，排除 node_modules / .git 等重目录）。
 * 目录超过 500MB 直接拒绝 —— 宁可不发车，也不假装备份过。
 */
export function snapshotNonGitProject(
  projectId: string,
  repo: string,
  dataDir: string,
  now: Date = new Date(),
): SnapshotResult {
  const root = String(repo || '').trim()
  if (!root || !fs.existsSync(root)) return { ok: false, error: '项目目录不存在，无法做写前快照' }
  const size = dirSize(root, MAX_BYTES)
  if (size > MAX_BYTES) {
    return { ok: false, error: `目录约 ${Math.round(size / 1024 / 1024)}MB，超过自动快照上限 500MB —— 请先手动备份再开工` }
  }
  return makeSnapshot(projectId, dataDir, root, 'repo', now)
}

/**
 * 给**方寸数据根**打快照：只装 `task-data/`、`memory/`、`registry.yaml`、`policies/`。
 * 这些是 gitignore 的用户数据 —— git 干净也不能证明它们安全。
 */
export function snapshotDataRoot(projectId: string, dataDir: string, now: Date = new Date()): SnapshotResult {
  const root = String(dataDir || '').trim()
  if (!root || !fs.existsSync(root)) return { ok: false, error: '数据根不存在，无法做写前快照' }
  const entries = ['task-data', 'memory', 'registry.yaml', 'policies']
    .filter((e) => fs.existsSync(path.join(root, e)))
  if (!entries.length) return { ok: false, error: '数据根里没有可快照的内容（task-data / memory / registry.yaml / policies 都不存在）' }
  return makeSnapshot(projectId, root, root, 'data', now, entries)
}

function makeSnapshot(
  projectId: string,
  dataDir: string,
  root: string,
  kind: 'repo' | 'data',
  now: Date,
  dataEntries?: string[],
): SnapshotResult {
  const dir = path.join(dataDir, SNAPSHOT_DIR)
  try { fs.mkdirSync(dir, { recursive: true }) } catch (e: any) {
    return { ok: false, error: '建快照目录失败：' + String(e?.message || e) }
  }
  const base = `snapshot-${safeId(projectId)}-${stamp(now)}`
  let out = path.join(dir, base + '.tar.gz')
  let n = 1
  while (fs.existsSync(out)) out = path.join(dir, `${base}-${n++}.tar.gz`)
  const r = kind === 'data'
    ? tarCreate(out, root, dataEntries || [], [])
    : tarCreate(out, root, ['.'], [
      '.git', 'node_modules', 'dist', '.pkg-tmp', 'pkg', '.test-tmp', 'backups',
      '*/node_modules/*', 'node_modules/*',
    ])
  if (!r.ok) {
    try { fs.unlinkSync(out) } catch { /* 半截文件尽力删 */ }
    return { ok: false, error: '写前快照失败：' + (r.error || '未知原因') }
  }
  let bytes = 0
  try { bytes = fs.statSync(out).size } catch { /* 下面按失败处理 */ }
  if (!bytes) {
    try { fs.unlinkSync(out) } catch { /* ignore */ }
    return { ok: false, error: '写前快照失败：产物是空文件' }
  }
  prune(dir, `snapshot-${safeId(projectId)}-`)
  return { ok: true, path: out, bytes, kind }
}
