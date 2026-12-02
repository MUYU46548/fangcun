/**
 * 项目开工前安全闸（2026-11-29 · 卡 真实项目开工前安全闸）
 *
 * 由来（2026-11-21 暮雨）：
 *   「绒花墨坊插件也快开工了，务必做好该类真实场景下项目安全。」
 * 插件开工意味着 agent 会碰**真实项目**，最常见的事故不是代码写错，而是：
 *   ① 工作区里还有别人的未提交改动，agent 直接 `git add -A` / 覆盖，把别人的活带走；
 *   ② 改错仓库 / 改到数据目录；
 *   ③ 两个 agent 同时改同一批文件。
 *
 * 这个模块只做**只读检查**，不写任何文件。它与 `scripts/preflight-project.cjs`
 * 是同一套判据（CLI 给人手动跑；派工流程用这份，不能再靠人记得跑）。
 * ⚠ 两份实现由 `scripts/test/e2e-preflight-integration.cjs` 在同一批临时仓库上对账 ——
 *   只改一边会让对账变红。
 */
import * as fs from 'fs'
import * as path from 'path'
import { execFileSync } from 'child_process'

export interface PreflightResult {
  ok: boolean
  path: string
  gitRoot: string
  branch: string
  head: string
  /** 未提交改动的 `git status --porcelain` 行（最多 20 条，够人认出是什么） */
  dirty: string[]
  /** 未提交改动总数（dirty 可能被截断） */
  dirtyCount: number
  reason: string
  /** 机器可判的失败原因 */
  code: 'ok' | 'missing' | 'not-dir' | 'not-git' | 'outside-root' | 'dirty' | 'detached' | 'error'
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim()
}

export function preflightProject(inputPath: string, opts: { allowDirty?: boolean } = {}): PreflightResult {
  const allowDirty = !!opts.allowDirty
  const abs = path.resolve(String(inputPath || ''))
  const out: PreflightResult = {
    ok: false,
    path: abs,
    gitRoot: '',
    branch: '',
    head: '',
    dirty: [],
    dirtyCount: 0,
    reason: '',
    code: 'error',
  }
  if (!fs.existsSync(abs)) { out.reason = '路径不存在：' + abs; out.code = 'missing'; return out }
  if (!fs.statSync(abs).isDirectory()) { out.reason = '不是目录：' + abs; out.code = 'not-dir'; return out }

  let root = ''
  try {
    root = git(abs, ['rev-parse', '--show-toplevel'])
  } catch {
    out.reason = '不是 git 仓库（或 git 不可用）：' + abs
    out.code = 'not-git'
    return out
  }

  let realRoot = ''
  let realAbs = ''
  try {
    realRoot = fs.realpathSync(root)
    realAbs = fs.realpathSync(abs)
  } catch (e: any) {
    out.reason = '读不到真实路径：' + String(e?.message || e)
    out.code = 'error'
    return out
  }
  const inside = realAbs === realRoot || realAbs.startsWith(realRoot + path.sep)
  if (!inside) {
    out.reason = `路径不在自己的 git root 内：${realAbs} 不在 ${realRoot}`
    out.code = 'outside-root'
    return out
  }
  out.gitRoot = realRoot

  try { out.branch = git(abs, ['rev-parse', '--abbrev-ref', 'HEAD']) } catch { out.branch = '(读不到)' }
  try { out.head = git(abs, ['rev-parse', '--short', 'HEAD']) } catch { out.head = '' }

  let status = ''
  try { status = git(abs, ['status', '--porcelain']) } catch { status = '' }
  const allDirty = status.split(/\r?\n/).filter(Boolean)
  out.dirtyCount = allDirty.length
  out.dirty = allDirty.slice(0, 20)

  if (out.dirtyCount && !allowDirty) {
    out.reason = `工作区有 ${out.dirtyCount} 个未提交改动 —— 先提交/备份，或确认要一起改再放行`
    out.code = 'dirty'
    return out
  }
  if (out.branch === 'HEAD') {
    out.reason = '当前是 detached HEAD（不在任何分支上）—— 换回分支或新建分支再开工'
    out.code = 'detached'
    return out
  }

  out.ok = true
  out.code = 'ok'
  out.reason = out.dirtyCount
    ? `可开工，但工作区有 ${out.dirtyCount} 个未提交改动（已确认要一起改）`
    : '可开工：git 工作区干净'
  return out
}

/**
 * 派单用的人话失败说明（界面直接显示，不再自己拼一遍）。
 * 只列前 8 个文件，剩下的说“还有 N 个”—— 别把 toast 撑成一张表。
 */
export function preflightDispatchBlockText(r: PreflightResult): string {
  const head = r.code === 'dirty'
    ? `工作区有 ${r.dirtyCount} 个未提交改动，开工前检查没过`
    : r.code === 'detached'
      ? '当前是 detached HEAD（不在任何分支上），开工前检查没过'
      : r.code === 'not-git'
        ? '目标目录不是 git 仓库，开工前检查没过'
        : `开工前检查没过：${r.reason}`
  if (!r.dirty.length) return `${head} —— ${r.reason}`
  const lines = r.dirty.slice(0, 8).map((x) => '  ' + x)
  const more = r.dirtyCount > lines.length ? [`  …还有 ${r.dirtyCount - lines.length} 个`] : []
  // 2026-12-02：脏工作区已不再拦派单（只有 detached / 快照失败会走到这里），
  // 所以这句不再教人“先提交才能派”。
  return [head, ...lines, ...more, '上面这些是当前未提交改动；detached HEAD 请先切回分支，其他原因按说明处理后重试。'].join('\n')
}
