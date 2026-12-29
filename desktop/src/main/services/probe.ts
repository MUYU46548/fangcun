/**
 * 外部命令可用性探测（2026-10-03 从 agents.ts 抽出）
 *
 * 抽出理由：`mcpConnect.ts` 要用它判断 OpenCode 是否真能跑，`agents.ts` 也要用；
 * 而 `agents.ts` 反过来又要读 `mcpConnect.detectMcpTargets()` 的检测结论（DSH 落点、配置文件路径）
 * —— 两边互相 import 会成环。把它放进这个零依赖的小模块，两边都只依赖它。
 *
 * 口径（2026-10-03 卡 task-20261003-007）：**目录存在 ≠ 装好了**。
 *   本机 `~/.config/opencode` 是 9 月 1 的实验残留，PATH 里那份 `opencode.cmd` 已损坏
 *   （跑出“找不到路径”）—— 只看目录就把“已检测到”标在一个根本跑不起来的软件上，
 *   用户原话“本机未安装 OpenCode”。所以：真的能跑出 status 0 才算数。
 */

import { spawnSync } from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

export function cliRuns(cmd: string): boolean {
  try {
    const r = spawnSync(cmd, { shell: true, windowsHide: true, timeout: 5000 })
    return !r.error && r.status === 0
  } catch {
    return false
  }
}

function isFile(p: string): boolean {
  try { return fs.statSync(p).isFile() } catch { return false }
}
function isDir(p: string): boolean {
  try { return fs.statSync(p).isDirectory() } catch { return false }
}

/**
 * 某个 agent 的 MCP 配置文件里有没有 fangcun 条目 —— **逐行、先剥注释**。
 *
 * 为什么要剥注释：本机 `cordis.patch.yml` 第 29 行就写着
 * `# fangcun (tegula) task-board bridge over the desktop app's named pipe.`，
 * 只做 `text.includes('fangcun')` 会把这个说明注释当成"已接入" —— 插件行删了照样报绿。
 * 这套判据 `agents.ts`（“已接入”徽章）与 `mcpConnect.ts`（MCP 区状态）共用，
 * 两处必须说同一句话。
 */
export function fangcunConfigHit(cfgPath?: string): { linked: boolean; where: string } {
  if (!cfgPath) return { linked: false, where: '' }
  let text = ''
  try { text = fs.readFileSync(cfgPath, 'utf-8') } catch {
    return { linked: false, where: '配置文件读不出来' }
  }
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim()
    if (!raw) continue
    // 注释行不算（# YAML / // TOML-JSON5 / ; ini）
    if (raw.startsWith('#') || raw.startsWith('//') || raw.startsWith(';')) continue
    if (raw.includes('fangcun')) {
      return { linked: true, where: `第 ${i + 1} 行 ${raw.slice(0, 80)}` }
    }
  }
  return { linked: false, where: '' }
}

/** 布尔包装（调用方只关心有没有时用它） */
export function configHasFangcun(cfgPath?: string): boolean {
  return fangcunConfigHit(cfgPath).linked
}

export interface ClaudeCodeProbe {
  detected: boolean
  /** 检测依据（路径或不可执行原因），界面上显示出来便于核对 */
  evidence: string
  /** 一句话解释为什么这么判 */
  detail: string
}

/**
 * Claude Code 到底装没装（2026-11-06 暮雨：“MCP 页报 Claude Code 已接入，可本机根本没有它”）。
 *
 * 真因：旧判据是 `isDir(~/.claude) || isFile(~/.claude.json)` —— 而 `~/.claude` 那个目录
 * **只要有个 skills/ 子目录就算存在**。本机 `.claude/skills/` 下躺着 4 个技能，是别的工具
 * 往"看起来标准的落点"里塞的；Claude Code 本体（CLI / 用户级配置）一个都没有，
 * 于是"已检测到 + 可打开配置文件"全是假的。
 *
 * 判据按强度从强到弱，命中任一条即算装上：
 *   ① `~/.claude.json` —— Claude Code 的用户级配置，跑过任意一次会话就会写；
 *   ② `~/.claude/settings.json` —— 它的设置文件（手工建的目录不会带这个）；
 *   ③ CLI 可执行文件的已知落点（~/.local/bin、~/.claude/local、npm 全局、bun）；
 *   ④ `claude --version` 能跑（唯一能证明"真能起来"的判据，最慢，放最后）。
 * **只有 `~/.claude/skills` 不算** —— 那是技能落点，不是本体。宁可说"没检测到"（
 * 用户可以自己 `claude --version` 核对），也不把这个"已接入"标在一个不存在的软件上。
 *
 * `opts.skipCli`：e2e 专用。测试要造"只有 skills 目录"的现场，但如果跑测试的机器
 * 真装了 Claude Code，④ 会把反例判成假红 —— 跳过它，反例才只测文件判据。
 */
export function probeClaudeCode(opts?: { skipCli?: boolean }): ClaudeCodeProbe {
  const home = os.homedir()
  const dotClaude = path.join(home, '.claude')

  const userCfg = path.join(home, '.claude.json')
  if (isFile(userCfg)) {
    return { detected: true, evidence: userCfg, detail: '用户级配置 ~/.claude.json 在（Claude Code 跑过一次会话就会写）' }
  }
  const settings = path.join(dotClaude, 'settings.json')
  if (isFile(settings)) {
    return { detected: true, evidence: settings, detail: 'Claude Code 的设置文件 ~/.claude/settings.json 在' }
  }

  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']
  const dirs = [
    path.join(home, '.local', 'bin'),
    path.join(dotClaude, 'local'),
    path.join(process.env.APPDATA || '', 'npm'),
    path.join(home, '.bun', 'bin'),
  ].filter(Boolean)
  for (const d of dirs) {
    for (const ext of exts) {
      const p = path.join(d, 'claude' + ext)
      if (isFile(p)) return { detected: true, evidence: p, detail: 'CLI 可执行文件在已知落点' }
    }
  }

  // `FC_NO_CLI_PROBE=1` 是同一件事的环境开关（e2e 要给 agents.detectAgentTargets 关掉它，
  // 但那个入口没有参数可传）。与 FC_DSH_HOME 同一套“测试专用重定向”约定。
  if (!opts?.skipCli && process.env.FC_NO_CLI_PROBE !== '1' && cliRuns('claude --version')) {
    return { detected: true, evidence: 'claude --version 可执行', detail: 'CLI 在 PATH 里能跑起来' }
  }

  const onlySkills = isDir(path.join(dotClaude, 'skills'))
  return {
    detected: false,
    evidence: onlySkills ? `${dotClaude}（只有 skills/）` : dotClaude,
    detail: onlySkills
      ? '~/.claude 下只有 skills/（技能落点目录），没有 Claude Code 本体 —— 不算装上'
      : '没找到 Claude Code 的用户配置 / 设置文件 / CLI 可执行文件',
  }
}

/**
 * DSH（DeepSeek Harness）的配置根 —— 默认 `~/.dsh`。
 *
 * `FC_DSH_HOME` 是**测试专用**的重定向（与 e2e 里改 `LOCALAPPDATA` 同一套做法）：
 * e2e 要真跑“装到 DSH”这条写路径，不重定向就会写进**用户真实的 ~/.dsh/skills**。
 * 生产环境不设这个变量，行为就是 `~/.dsh`。
 */
export function dshHome(): string {
  return process.env.FC_DSH_HOME || path.join(os.homedir(), '.dsh')
}

/**
 * 千问办公（QwenWorkCN）的数据/配置根 —— 默认 `~/.qwenworkcn`。
 * `FC_QWENWORK_HOME` 是**测试专用**的重定向（与 FC_DSH_HOME 同一套约定）：
 * e2e 要真跑“装到千问办公”这条写路径，不重定向就会写进用户真实目录。
 */
export function qwenworkHome(): string {
  return process.env.FC_QWENWORK_HOME || path.join(os.homedir(), '.qwenworkcn')
}

/**
 * 商汤小浣熊（@raccoon/office-desktop）的 box-agent 数据/配置根 —— 默认 `~/.box-agent`。
 *
 * 落点来自本机安装包 `app.asar` 源码，不是猜的：
 *   · `build/electron/main/agent/boxAgentConfig.js:892` → MCP 配置在 `<root>/config/mcp.json`
 *   · `build/electron/main/agent/boxAgentManager.js:10056` → 技能目录在 `<root>/skills`
 *
 * `FC_BOXAGENT_HOME` 是**测试专用**的重定向（与 FC_DSH_HOME / FC_QWENWORK_HOME 同一套约定）：
 * e2e 要真跑“装到小浣熊”这条写路径，不重定向就会写进用户真实的 ~/.box-agent/skills。
 */
export function boxAgentHome(): string {
  return process.env.FC_BOXAGENT_HOME || path.join(os.homedir(), '.box-agent')
}

/**
 * 商汤小浣熊新版的活数据根 —— 默认 `~/.office-raccoon`（2026-12-29 实测）。
 *
 * 技能是宿主实际从 `<office-raccoon>/agent/skills` 加载的；只往旧的 `~/.box-agent/skills`
 * 同步会让活副本永远停在旧技能（自检还是 `ls \\.\pipe\...`，于是方寸一直报 pipe MISSING）。
 * `FC_OFFICE_RACCOON_HOME` 是测试专用重定向。
 */
export function officeRaccoonHome(): string {
  return process.env.FC_OFFICE_RACCOON_HOME || path.join(os.homedir(), '.office-raccoon')
}

/**
 * 小浣熊实际加载的技能目录：新版 `agent/skills` 在就用它；没有新版目录才退回旧版
 * `<box-agent>/skills`（不凭空造目录 —— 安装目标仍受 present() 约束）。
 */
export function raccoonSkillsDir(): string {
  const live = path.join(officeRaccoonHome(), 'agent', 'skills')
  if (isDir(live)) return live
  return path.join(boxAgentHome(), 'skills')
}

function readJsonFile(p: string): any {
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')) } catch { return null }
}

/** DSH 本体在不在（profile 根或安装目录至少有一个）—— 不只是“cordis.patch.yml 在不在” */
export function dshInstalled(): boolean {
  if (isDir(path.join(dshHome(), 'profiles'))) return true
  const localAppData = String(process.env.LOCALAPPDATA || '').trim()
  return !!localAppData && isDir(path.join(localAppData, 'Programs', 'DeepSeek Harness'))
}

export interface DshFangcunPluginProbe {
  found: boolean
  profile: string
  profileDir: string
  name: string
  version: string
  /** 进了 dsh.profile.bundles = 宿主会加载；只装进 node_modules 不算启用 */
  bundled: boolean
  spec: string
}

/**
 * 某个 DSH profile 里有没有方寸插件（dsh-fangcun），以及它是否进了 bundles。
 *
 * 2026-12-26：DSH 的真实接入形态是专属插件直连命名管道，**不是**在 cordis.patch.yml
 * 里写 mcp-fangcun。此前只读 cordis.patch.yml 那一行，于是本机明明装了 dsh-fangcun
 * （profiles/desktop/package.json：dependencies + dsh.profile.bundles 都有），
 * 插件页却显示“方寸未接入”。这里只读 package.json 与 node_modules 的版本，零写入。
 */
export function probeDshFangcunPlugin(): DshFangcunPluginProbe {
  const profilesDir = path.join(dshHome(), 'profiles')
  const prefer = ['desktop', 'web', 'headless']
  let profiles: string[] = []
  try {
    profiles = fs.readdirSync(profilesDir).filter((n) => isDir(path.join(profilesDir, n)))
  } catch { profiles = [] }
  const ordered = [
    ...prefer.filter((p) => profiles.includes(p)),
    ...profiles.filter((p) => !prefer.includes(p)).sort(),
  ]
  for (const profile of ordered) {
    const profileDir = path.join(profilesDir, profile)
    const pkg = readJsonFile(path.join(profileDir, 'package.json')) || {}
    const deps: Record<string, string> = pkg && pkg.dependencies && typeof pkg.dependencies === 'object'
      ? pkg.dependencies : {}
    const bundles: string[] = Array.isArray(pkg?.dsh?.profile?.bundles)
      ? pkg.dsh.profile.bundles.map((x: unknown) => String(x)) : []
    const names = Array.from(new Set([...Object.keys(deps), ...bundles])).filter((n) => /fangcun/i.test(n))
    for (const name of names) {
      const modPkg = readJsonFile(path.join(profileDir, 'node_modules', name, 'package.json')) || {}
      return {
        found: true,
        profile,
        profileDir,
        name,
        version: String(modPkg.version || ''),
        bundled: bundles.includes(name),
        spec: String(deps[name] || ''),
      }
    }
  }
  return { found: false, profile: '', profileDir: '', name: '', version: '', bundled: false, spec: '' }
}

/**
 * 千问办公（QwenWorkCN）的连接器配置落点。
 *
 * 2026-12-26 实机只读核实：`~/.qwenworkcn/v2/1/identities/<id>/connectors/configs/<hash>/mcp.json`
 * （顶层 mcpServers；`builtin/mcp.json` 不算）。它此前被当成“落点不可知”，于是用户已经在
 * 千问办公里加了 fangcun，方寸还说“部分接入/未接入”。这里只读找配置；找不到就返回 undefined
 * （由调用方说“无法自动确认”，不编）。
 */
export function findQwenworkMcpConfig(): string | undefined {
  const root = qwenworkHome()
  let versionDirs: string[] = []
  try {
    versionDirs = fs.readdirSync(root)
      .filter((n) => /^v\d+$/.test(n) && isDir(path.join(root, n)))
      .sort((a, b) => Number(b.slice(1)) - Number(a.slice(1)))
  } catch { return undefined }
  const cands: string[] = []
  for (const v of versionDirs) {
    const vdir = path.join(root, v)
    const parents = [vdir]
    try {
      for (const child of fs.readdirSync(vdir)) {
        if (isDir(path.join(vdir, child))) parents.push(path.join(vdir, child))
      }
    } catch { /* 读不到就只看 vdir */ }
    for (const parent of parents) {
      const idRoot = path.join(parent, 'identities')
      if (!isDir(idRoot)) continue
      let identities: string[] = []
      try { identities = fs.readdirSync(idRoot).filter((n) => isDir(path.join(idRoot, n))) } catch { identities = [] }
      for (const ident of identities) {
        const cfgRoot = path.join(idRoot, ident, 'connectors', 'configs')
        if (!isDir(cfgRoot)) continue
        let configs: string[] = []
        try { configs = fs.readdirSync(cfgRoot) } catch { configs = [] }
        for (const c of configs) {
          const p = path.join(cfgRoot, c, 'mcp.json')
          if (isFile(p)) cands.push(p)
        }
      }
    }
  }
  // 有 fangcun 条目的那份优先（一个 identity 可能不止一份配置）
  return cands.find((p) => fangcunConfigHit(p).linked) || cands[0]
}

export interface ExternalAppProbe {
  detected: boolean
  /** 检测依据（命中的可执行文件，或查过哪些环境根）—— 界面上显示，便于核对 */
  evidence: string
  exe?: string
  dir?: string
}

/**
 * 按**环境给出的安装根**找外部应用（不写死任何用户目录）。
 *
 * 找不到不代表“没装”：用户可以把软件装在任意盘/任意目录，甚至在 PATH 里。
 * 这里只用可移植的探测（ProgramFiles / ProgramFiles(x86) / LOCALAPPDATA\Programs /
 * LOCALAPPDATA / APPDATA / PATH），找不到就如实说“未在这些位置找到”，不编路径。
 */
export function probeExternalApp(folderNames: string[], exeNames: string[]): ExternalAppProbe {
  const roots: string[] = []
  const push = (p?: string) => {
    const v = String(p || '').trim()
    if (v && !roots.some((x) => x.toLowerCase() === v.toLowerCase())) roots.push(v)
  }
  push(process.env.ProgramFiles)
  push(process.env['ProgramFiles(x86)'])
  const localAppData = String(process.env.LOCALAPPDATA || '').trim()
  if (localAppData) { push(path.join(localAppData, 'Programs')); push(localAppData) }
  push(process.env.APPDATA)
  for (const p of String(process.env.PATH || '').split(path.delimiter)) push(p)

  const checked: string[] = []
  for (const root of roots) {
    for (const folder of folderNames) {
      const dir = path.join(root, folder)
      checked.push(dir)
      for (const exe of exeNames) {
        const p = path.join(dir, exe)
        if (isFile(p)) return { detected: true, evidence: p, exe: p, dir }
      }
    }
  }
  for (const root of roots) {
    for (const exe of exeNames) {
      const p = path.join(root, exe)
      if (isFile(p)) return { detected: true, evidence: p, exe: p, dir: root }
    }
  }
  const shown = checked.slice(0, 4).join('、')
  return {
    detected: false,
    evidence: `未在安装目录 / PATH 里找到（查过 ${shown}${checked.length > 4 ? ' 等' : ''}）—— 不是“一定没装”`,
  }
}

/** WorkBuddy：打包应用，配置/技能落点不可知；只探测本体在哪 */
export function probeWorkBuddy(): ExternalAppProbe {
  return probeExternalApp(['WorkBuddy'], ['WorkBuddy.exe'])
}

/** 千问办公（QwenWorkCN）：数据根在就先算检测到；否则按安装根找本体 */
export function probeQwenWork(): ExternalAppProbe {
  const homeDir = qwenworkHome()
  if (isDir(homeDir)) return { detected: true, evidence: homeDir, dir: homeDir }
  return probeExternalApp(['QwenWorkCN'], ['QwenWorkCN.exe', 'Launcher.exe'])
}

/** 商汤小浣熊：数据根在就先算检测到；否则按安装根找本体（不写死任何用户路径） */
export function probeRaccoon(): ExternalAppProbe {
  const homeDir = boxAgentHome()
  const liveDir = officeRaccoonHome()
  if (isDir(liveDir)) return { detected: true, evidence: liveDir, dir: liveDir }
  if (isDir(homeDir)) return { detected: true, evidence: homeDir, dir: homeDir }
  return probeExternalApp(['@raccoonoffice-desktop'], ['商汤小浣熊.exe'])
}
