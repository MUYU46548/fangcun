/**
 * 代码事实（2026-12-14 · 卡 `1213-方寸还在丢东西--记不住项目司-e2df34de`）。
 *
 * 由来（用户 2026-12-13 16:10）：司天两小时内白烧 62,038,660 token ——
 * 上一棒把“矢量描边”重写成“距离场像素材质”，**没有提交**，工作区里躺了 30+ 个脏文件；
 * 卡的结论写着“已修”，`fangcun_context` 也不提 HEAD 与脏工作区，于是接手者顺着
 * 未提交的重写继续做，方向全错。结论：**信息在 git 里，但没有变成接手者能看到的东西。**
 *
 * 这个模块只干一件事：把“磁盘上真实是哪一版”读出来 —— HEAD / 最后提交标题 / 工作区脏文件数。
 * 不总结、不评价、不碰工作区（只跑 `rev-parse` / `log` / `status` / `show --name-only`）。
 *
 * ⚠ 缺值纪律（同 `tripBoard.gitDirtyCount`）：没登记 repo / 不是 git / git 不可用 / 超时，
 *   一律 `ok:false` + `reason` —— **绝不回 0**。0 是“工作区干净”的断言，
 *   把“读不到”写成“干净”正是这张卡要修的那种谎。
 */
import * as fs from 'fs'
import { runGit } from './gitExec'
import { repoOfProject } from './tripBoard'

export interface GitFacts {
  ok: boolean
  project: string
  /** 登记表里的工作目录（原样，未解析） */
  repo: string
  branch: string
  /** 完整 sha（40 位；短 sha 在 headShort） */
  head: string
  headShort: string
  /** 最后一条提交的标题（`git log -1 --format=%s`） */
  subject: string
  /** 最后一条提交的时间（ISO 8601，git 原样） */
  committedAt: string
  /** 工作区未提交文件数（`git status --porcelain` 非空行）；`ok:false` 时恒为 -1 */
  dirtyCount: number
  /** 其中“已跟踪文件的改动”条数（M/A/D/R/C…）；未跟踪不算 —— 司天实测 553 条里 0 条是它 */
  dirtyModified: number
  /** 其中“未跟踪”（`??`）条数；构建产物常占满这一格，所以要和上面分开报 */
  dirtyUntracked: number
  /** 脏文件样本（最多 8 条，给人认得出是什么） */
  dirtySample: string[]
  /** 最后一条提交改了几个文件；读不到给 -1 */
  lastCommitFiles: number
  /** `ok:false` 时说明为什么读不到（给人/agent 的话，不是异常栈） */
  reason: string
  readOnly: string
}

const READ_ONLY = '只读：只跑 git rev-parse / log / status / show --name-only；不写工作区、不 checkout、不 stash。'

const DIRTY_SAMPLE_MAX = 8

function base(project: string): GitFacts {
  return {
    ok: false,
    project,
    repo: '',
    branch: '',
    head: '',
    headShort: '',
    subject: '',
    committedAt: '',
    dirtyCount: -1,
    dirtyModified: -1,
    dirtyUntracked: -1,
    dirtySample: [],
    lastCommitFiles: -1,
    reason: '',
    readOnly: READ_ONLY,
  }
}

/**
 * 读某个项目的代码事实。
 * 永远 resolve（读不到用 `ok:false` + `reason` 表达），不抛 —— 调用方是 MCP 工具与上下文包。
 */
export async function gitFactsOfProject(projectId: string): Promise<GitFacts> {
  const pid = String(projectId || '').trim()
  if (!pid) return { ...base(''), reason: '要指定项目 id（先确认哪个项目的代码）' }

  let repo = ''
  try {
    repo = repoOfProject(pid)
  } catch (e: any) {
    return { ...base(pid), reason: `读登记表失败：${String(e?.message || e)}` }
  }
  if (!repo) {
    return {
      ...base(pid),
      reason: '项目没登记工作目录（registry.yaml 的 repo 为空）-- 没有代码可查，这不等于"工作区干净"。',
    }
  }

  const out: GitFacts = { ...base(pid), repo }
  if (!fs.existsSync(repo)) {
    return { ...out, reason: `登记的工作目录不存在：${repo}` }
  }

  // 先确认是不是 git 仓库。`--is-inside-work-tree` 在不是仓库时返回非 0（或 false）。
  const inside = await runGit(repo, ['rev-parse', '--is-inside-work-tree'], 8000)
  if (inside.timedOut) return { ...out, reason: `git 超时（8 秒）：${repo}` }
  if (inside.code !== 0 || String(inside.out).trim() !== 'true') {
    return { ...out, reason: `不是 git 仓库（或 git 不可用）：${repo}` }
  }

  const [br, hd, lg, st, files] = await Promise.all([
    runGit(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], 8000),
    runGit(repo, ['rev-parse', 'HEAD'], 8000),
    runGit(repo, ['log', '-1', '--format=%h%n%s%n%cI'], 8000),
    runGit(repo, ['status', '--porcelain'], 12000),
    runGit(repo, ['show', '--name-only', '--format=', '-1', 'HEAD'], 8000),
  ])
  const timedOut = [br, hd, lg, st, files].filter((r) => r.timedOut).length
  if (timedOut) return { ...out, reason: `git 超时（8~12 秒）：${repo}` }

  out.branch = hd.code === 0 && br.code === 0 ? String(br.out).trim() || '(读不到)' : ''
  if (hd.code !== 0) {
    return {
      ...out,
      reason: `读不到 HEAD（仓库还没有提交，或 git log 失败）：${repo}`,
    }
  }
  out.head = String(hd.out).trim()
  out.headShort = out.head.slice(0, 7)

  if (lg.code === 0) {
    const rows = String(lg.out).split(/\r?\n/)
    out.headShort = (rows[0] || '').trim() || out.headShort
    out.subject = (rows[1] || '').trim()
    out.committedAt = (rows[2] || '').trim()
  }

  if (files.code === 0) {
    out.lastCommitFiles = String(files.out).split(/\r?\n/).filter((l) => l.trim()).length
  }

  if (st.code !== 0) {
    return { ...out, reason: `读不到工作区状态（git status 失败）：${repo} -- 这不等于"工作区干净"。` }
  }
  const dirty = String(st.out).split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean)
  out.dirtyCount = dirty.length
  // 分开报“已跟踪改动 / 未跟踪”：司天 553 条脏全是未跟踪构建产物，
  // 只报一个总数会让接手者以为“整个仓库都没提交”。真正危险的是已跟踪文件的改动。
  out.dirtyUntracked = dirty.filter((l) => l.startsWith('??')).length
  out.dirtyModified = dirty.length - out.dirtyUntracked
  out.dirtySample = dirty.slice(0, DIRTY_SAMPLE_MAX)
  out.ok = true
  return out
}

/** 一行摘要（MCP 工具 / 任务书 / 界面共用同一句，避免三处各写一套口径） */
export function gitFactsLine(f: GitFacts): string {
  if (!f.ok) return `代码事实：（读不到 -- ${f.reason || '未知原因'}）`
  const subject = f.subject.length > 60 ? f.subject.slice(0, 60) + '…' : f.subject
  const head = `代码事实：HEAD=${f.headShort}（${subject}）· 工作区脏 ${f.dirtyCount} 文件`
  if (!f.dirtyCount) return head
  return `${head}\n（其中已跟踪改动 ${f.dirtyModified} · 未跟踪 ${f.dirtyUntracked}）`
}
