/**
 * MCP 接入材料生成（2026-10-02 卡 002 · A 路线）
 *
 * 口径（暮雨拍板）：
 *   ① A 路线 —— 方寸只出材料：按本机安装路径动态生成配置段 + 复制 + 打开目标文件；
 *      **方寸不写任何外部应用的文件**（候选②“产品自注册”已被否决，别复活）。
 *   ② 不猜、不写：检测不到的目标照样列出（detected=false），配置路径如实标注。
 *   ③ 配置段禁写死 E:/CODE/... —— 全部从 __dirname / homedir 动态解析；
 *      打包版入口尚未随包分发（见卡 002 断点），解析不到就如实报 unavailable，不装可用。
 *
 * 界面给两个入口（与 skills/fangcun-bridge/SKILL.md 同口径）：
 *   A · 方寸自带 exe 的 node 模式跑桥脚本 —— 读写全量，依赖桌面版运行（推荐）
 *   C · 本机 node 跑同一个桥脚本 —— 读写全量，客户端不支持配置 env 时用
 * （旧的 B 入口 Python stdio 只读/开发态才有，已从界面摘掉；`python tegula.py mcp` 仍保留给 CLI 自用）
 * 两者均实测 cwd 无关（桥的 pipe 路径写死；python 入口按文件位置解析数据根），
 * 所以配置段一律不带 cwd —— 少一个会漂移的路径。
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { app } from 'electron'
import {
  boxAgentHome,
  cliRuns,
  dshHome,
  dshInstalled,
  fangcunConfigHit,
  findQwenworkMcpConfig,
  probeClaudeCode,
  probeDshFangcunPlugin,
  probeQwenWork,
  probeRaccoon,
  probeWorkBuddy,
  qwenworkHome,
  raccoonSkillsDir,
} from './probe'

export type McpEntryId = 'A' | 'B' | 'C'

export interface McpEntry {
  id: McpEntryId
  label: string
  available: boolean
  /** 不可用时的原因（available=false 必填） */
  detail: string
  command: string
  args: string[]
  /**
   * 必须一起写进配置段的环境变量（2026-10-18）。
   * 入口 A 靠 `ELECTRON_RUN_AS_NODE=1` 让方寸.exe **以纯 node 身份**跑桥脚本：
   * 不初始化 Chromium ⇒ 不拉 GPU 进程（本机核显上 GUI 模式的 GPU 进程连崩，
   * 崩到第 6 次 Chromium 直接 `FATAL: gpu_process_host isn't usable. Goodbye.`）。
   * 客户端若不支持 env，请改用入口 C（真实 node 绝对路径）。
   */
  env?: Record<string, string>
  /** 给人看的一行说明 */
  usage: string
}

export interface McpTarget {
  id: string
  name: string
  detected: boolean
  /** 检测依据 / 目标配置文件路径（界面上显示，便于核对） */
  evidence: string
  /** 真实存在的配置文件 → “📂 打开配置文件”才可用；否则 undefined */
  configPath?: string
  /**
   * 配置文件里**已经有 fangcun 条目**（= 方寸这条接入真的落地了）。
   * `configPath` 可知时才判断；落点不可知（WorkBuddy）一律 undefined —— 不猜。
   *
   * 2026-11-06 加：此前这一块只说“已检测到”（=装了这个软件），用户看不出方寸到底接没接上
   * —— DSH 的专属插件（`- id: mcp-fangcun`）明明写在 cordis.patch.yml 里，界面上却毫无体现。
   */
  linked?: boolean
  /** 为什么这么判（人话 + 实际命中处；界面徽章 title 用） */
  linkedDetail?: string
  /**
   * 通道状态（2026-12-26）：
   *   linked     = 配置文件里条目指向当前安装，或 DSH 专属插件已进 bundles
   *   outdated   = 条目在，但 command/args 不指向当前安装（方寸搬到别处 / 重装过）
   *   not-linked = 落点可知且确实没有 fangcun 条目
   *   unknown    = 落点不可知或找不到配置（不猜、不假装知道）
   */
  state?: 'linked' | 'outdated' | 'not-linked' | 'unknown'
  /** 通道形态：DSH 专属插件 / MCP 配置 / 暂不可知 */
  kind?: 'plugin' | 'mcp' | 'unknown'
  /** 方向明确的“配置过期”：条目在但需要更新（= state === 'outdated'） */
  outdated?: boolean
  /** 配置落点可知、只是文件还没创建（= 可以判“未接入”，不是“不可知”） */
  configPathKnown?: boolean
  /** 一句话步骤：配置段贴到哪、怎么生效 */
  howTo: string
}

function isFile(p: string): boolean {
  try { return fs.statSync(p).isFile() } catch { return false }
}
function isDir(p: string): boolean {
  try { return fs.statSync(p).isDirectory() } catch { return false }
}
function home(...seg: string[]): string {
  return path.join(os.homedir(), ...seg)
}

function stripCommentLines(text: string): string {
  return String(text || '').split(/\r?\n/).filter((line) => {
    const t = line.trim()
    return !!t && !t.startsWith('#') && !t.startsWith('//') && !t.startsWith(';')
  }).join('\n')
}

/** 从配置原文里抠出它指向的 bridge-standalone.js 路径（JSON / YAML / TOML 都能认） */
function configuredBridgePaths(text: string): string[] {
  const norm = stripCommentLines(text).replace(/\\\\/g, '\\')
  const out: string[] = []
  for (const m of norm.matchAll(/"([^"\r\n]+)"/g)) {
    const v = m[1].trim()
    if (/bridge-standalone\.js$/i.test(v.replace(/\//g, '\\'))) out.push(v)
  }
  for (const line of norm.split(/\r?\n/)) {
    if (!/bridge-standalone\.js/i.test(line)) continue
    const m = /([A-Za-z]:[\\/][^\r\n"'`,}\]]*?bridge-standalone\.js)/i.exec(line)
    if (m) out.push(m[1].trim())
  }
  return Array.from(new Set(out.map((p) => p.replace(/\//g, '\\'))))
}

/**
 * 桥脚本路径在不在。
 * Electron 的 fs 能 stat 进 app.asar；纯 Node（e2e / dev 脚本）不能 ——
 * 所以 asar 内路径退一步看归档本体在不在，不让“读不到内部”被误判成“配置过期”。
 */
function bridgePathExists(p: string): boolean {
  try { if (fs.statSync(p).isFile()) return true } catch { /* 可能在 asar 里 */ }
  const m = /^(.*?\.asar)([\\/].+)$/i.exec(p)
  if (!m) return false
  try { return fs.statSync(m[1]).isFile() } catch { return false }
}

/** 把配置文件里**属于 fangcun 条目**的那几行抠出来（JSON / YAML / TOML 都按缩进截） */
function fangcunBlocks(text: string): string {
  const lines = stripCommentLines(text).replace(/\\\\/g, '\\').split(/\r?\n/)
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    if (!/fangcun/i.test(lines[i])) continue
    const startIndent = (lines[i].match(/^\s*/) || [''])[0].length
    if (/\{.*\}/.test(lines[i]) || /\[.*\]/.test(lines[i])) { out.push(lines[i]); continue }
    const buf = [lines[i]]
    for (let j = i + 1; j < lines.length; j++) {
      const raw = lines[j]
      if (!raw.trim()) continue
      const ind = (raw.match(/^\s*/) || [''])[0].length
      if (ind <= startIndent) break
      buf.push(raw)
    }
    out.push(buf.join('\n'))
  }
  return out.join('\n')
}

function configEntryState(cfgPath: string): { linked: boolean; where: string; outdated: boolean } {
  const hit = fangcunConfigHit(cfgPath)
  if (!hit.linked) return { linked: false, where: '', outdated: false }
  let text = ''
  try {
    text = fs.readFileSync(cfgPath, 'utf-8')
  } catch {
    // 读不出来时保留“有条目”的事实，但不许把它判成“当前”（说不清就标过期）
    return { linked: true, where: hit.where, outdated: true }
  }
  // “指向当前安装”的判据是**配置里的桥脚本路径真实存在**（而不是必须等于当前进程的路径）：
  //   开发态（electron.exe + 仓库 dist）与安装态（方寸.exe + app.asar）都能判对方配的是有效入口；
  //   只有方寸搬家 / 卸载重装后旧路径不存在了，才标“配置过期”。
  // 另外入口 A 必须带 ELECTRON_RUN_AS_NODE=1（少了它方寸会按 GUI 启动）；入口 C 用 node 启动则不需要。
  const clean = fangcunBlocks(text) || stripCommentLines(text)
  const hasBridgeFile = configuredBridgePaths(clean).some(bridgePathExists)
  const hasRunAsNode = /electron_run_as_node/i.test(clean)
  const usesNode = /\bnode(?:\.exe)?\b/i.test(clean)
  const current = hasBridgeFile && (hasRunAsNode || usesNode)
  return { linked: true, where: hit.where, outdated: !current }
}

// ── 入口解析（本机安装路径，动态） ─────────────────────────────────────

/** 开发态仓库根（dist/main/services → 上溯 4 层），打包态为 app.asar 内部路径（不可用） */
function devRepoRoot(): string {
  return path.resolve(__dirname, '../../../..')
}

/**
 * Hermes 的 home 目录（2026-10-31 修）。
 *
 * 此前这里（以及 `check-agent-mcp.cjs`）一律按 `~/.hermes` 找 config.yaml ——
 * 但那不是 Hermes 真正读的位置：本机 `HERMES_HOME` = `%LOCALAPPDATA%\hermes`，
 * 于是方寸把自己的 fangcun 段念给一个**不生效的文件**听，自检还把“Hermes 已接入”报成绿。
 * 顺序：`HERMES_HOME` → `%LOCALAPPDATA%\hermes`（存在才用）→ `~/.hermes`。
 */
export function hermesHome(): string {
  const env = String(process.env.HERMES_HOME || '').trim()
  if (env) return env
  const la = String(process.env.LOCALAPPDATA || '').trim()
  if (la) {
    const p = path.join(la, 'hermes')
    if (isDir(p) || isFile(path.join(p, 'config.yaml'))) return p
  }
  return home('.hermes')
}

/** 开发态的 app 目录（electron 需要它作为第一个参数）：dist/main/services → 上溯 3 层 = desktop/ */
function devAppDir(): string {
  return path.resolve(__dirname, '../../..')
}

/** 桥脚本的真实路径（两种形态都能被纯 node 直接执行） */
function bridgeScriptPath(): string {
  return app.isPackaged
    // node 模式仍带 asar 支持（Electron 编进 runtime 的 patch），所以包内路径可直接跑。
    // 2026-10-18 实测：ELECTRON_RUN_AS_NODE=1 方寸.exe "<…>/resources/app.asar/dist/main/mcp/bridge-standalone.js"
    ? path.join(process.resourcesPath, 'app.asar', 'dist', 'main', 'mcp', 'bridge-standalone.js')
    : path.join(__dirname, '../../main/mcp/bridge-standalone.js')
}

/**
 * 找一个**真实存在**的 node 可执行文件（入口 C 用）。
 *
 * ⚠ 这里刻意**不 spawn `where node` / `node --version`**：本机 spawnSync/execFileSync 一律 EBUSY
 *   （见 AGENTS 环境坑），探测动作本身会成为新的不稳定来源。只做文件存在性判断。
 * ⚠ 用户 PATH 里通常没有独立 node（GUI 应用继承不到 nvm/包管理器的注入），
 *   所以这里列的是**安装落点**，不是 PATH 查找。
 */
function findNodeExe(): string | undefined {
  if (/^node(\.exe)?$/i.test(path.basename(process.execPath))) return process.execPath
  // 不写死 Program Files 的字面路径：只从环境给的安装根拼（没有那个变量就跳过）。
  const programRoots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
  const cands = [
    path.join(process.env.LOCALAPPDATA || '', 'hermes', 'node', 'node.exe'),
    ...programRoots.map((r) => path.join(String(r), 'nodejs', 'node.exe')),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'nodejs', 'node.exe'),
    path.join(process.env.APPDATA || '', 'nvm', 'current', 'node.exe'),
    path.join(process.env.NVM_SYMLINK || '', 'node.exe'),
  ]
  return cands.find(p => p && isFile(p))
}

export function listMcpEntries(): McpEntry[] {
  const out: McpEntry[] = []
  const bridge = bridgeScriptPath()

  // ── 入口 A（主力）：方寸自己的可执行文件 + 纯 node 模式跑桥脚本 ──────────
  //
  // 老写法 `node …app.asar.unpacked/dist/cli/tegula-mcp.js` 三重死结，安装版从来接不上：
  //   ① dist/** 全进 app.asar，外部 node 执行不了（builder 也没配 asarUnpack）；
  //   ② `command: node` 依赖 PATH，而 GUI 应用的 PATH 里通常没有 node → spawn ENOENT；
  //   ③ 相对路径漂移。
  // 现在：exe 自带 node 运行时（ELECTRON_RUN_AS_NODE=1）跑包内桥脚本 —— 零外部依赖。
  // ⚠ 为什么必须用 env 而不是“Electron 主进程里自己收发 stdio”：
  //   GUI 模式会拉起 GPU 进程，本机核显上连崩 6 次后 Chromium `FATAL: gpu … Goodbye.`
  //   直接带走主进程（实测 exit 0x80000003），客户端只看到"服务瞬间没了"。
  out.push({
    id: 'A',
    label: '推荐 · 用方寸自带的运行环境（能读能写）',
    available: isFile(process.execPath),
    detail: isFile(process.execPath) ? '' : `找不到方寸程序：${process.execPath}`,
    command: process.execPath,
    args: [bridge],
    env: { ELECTRON_RUN_AS_NODE: '1' },
    usage: '能看卡，也能建卡、改卡、改状态。方寸桌面版要开着；你用的 AI 工具需要能填环境变量。',
  })

  // ── 入口 C（备选）：本机已有的 node 直接跑同一个桥脚本 ──────────────────
  // 给"客户端不支持 env"的场景留的退路：等价能力，只是要借一个 node 运行时。
  const nodeExe = findNodeExe()
  out.push({
    id: 'C',
    label: '备选 · 用电脑上的 Node 运行（能读能写）',
    available: !!nodeExe,
    detail: nodeExe ? '' : '本机没找到 Node（查过常见安装位置）；装了 Node.js 后再刷新本页。',
    command: nodeExe || 'node',
    args: nodeExe ? [bridge] : [],
    usage: '和推荐方式能力一样，只是改用电脑上已装的 Node 启动；你用的 AI 工具不方便填环境变量时选这个。',
  })

  // 旧的入口 B（python stdio 只读）已从界面摘掉：它只在开发态可用、能力偏弱，
  // 留着只会让用户多选一个废物入口。`python tegula.py mcp` 仍保留给 CLI / 自检使用。

  return out
}

// ── 目标检测（七家：六家官方落点 + WorkBuddy） ─────────────────────────
// 格式来源（2026-10-02 官方文档核实，勿凭记忆改）：
//   DSH      → ~/.dsh/profiles/<p>/cordis.patch.yml 顶层数组追加 - id/name/config
//   Claude   → 项目 .mcp.json 或 ~/.claude.json 的 mcpServers（另有 claude mcp add CLI）
//   Cursor   → ~/.cursor/mcp.json 的 mcpServers（官方 help/customization/mcp）
//   Codex    → ~/.codex/config.toml [mcp_servers.x]（下划线，官方 developers.openai.com）
//   OpenCode → opencode.json 的 mcp.<name>（type:"local" + command 数组）
//   Hermes   → ~/.hermes/config.yaml 的 mcp_servers.<name>（官方 MCP 集成文档）
//   WorkBuddy→ **落点不可知**（打包应用，技能目录也不在 %APPDATA%\WorkBuddy）。
//              2026-10-03 用户：“似乎没有让 WorkBuddy 自装接入 MCP 的选项”——
//              方寸不猜它的配置文件，但**可以出“自装指令”**：让 WorkBuddy 自己去找
//              它自己的配置（它最清楚），用户只需贴一段话给它。

export function detectMcpTargets(): McpTarget[] {
  const out: McpTarget[] = []

  // ① DSH：profiles 下的 cordis.patch.yml（手工 MCP 桥）+ 方寸专属插件 dsh-fangcun
  {
    const profilesDir = path.join(dshHome(), 'profiles')
    let patch: string | undefined
    if (isDir(profilesDir)) {
      const prefer = ['desktop', 'web', 'headless']
      const found: string[] = []
      try {
        for (const p of fs.readdirSync(profilesDir)) {
          const f = path.join(profilesDir, p, 'cordis.patch.yml')
          if (isFile(f)) found.push(f)
        }
      } catch { /* 目录读不了按未检测处理 */ }
      patch = prefer.map(p => found.find(f => path.basename(path.dirname(f)) === p)).find(Boolean)
        || found[0]
    }
    const plugin = probeDshFangcunPlugin()
    const installed = dshInstalled() || !!patch
    out.push({
      id: 'dsh',
      name: 'DSH (DeepSeek Harness)',
      detected: installed,
      evidence: patch || (plugin.found ? plugin.profileDir : profilesDir),
      configPath: patch,
      configPathKnown: installed,
      howTo: 'DSH 的方寸专属插件 dsh-fangcun 自带接入（直连命名管道，不需要在 cordis.patch.yml 里写 MCP）；没装插件时才用配置段：把配置段原样追加到 cordis.patch.yml 顶层数组末尾 —— 它是 insert: 形式（裸行在 DSH 里是“按 id 覆盖”，id 不存在会被直接跳过、不给任何提示，2026-10-03 实测），存完立即生效、无需重启。技能卡复制到 ~/.dsh/skills/<名>/SKILL.md（目录不存在先建）。',
    })
  }

  // ② Claude Code：CLI / 用户配置为准（**不是** ~/.claude 目录 —— 见 probeClaudeCode 注释）
  {
    const cc = probeClaudeCode()
    const json = home('.claude.json')
    out.push({
      id: 'claudecode',
      name: 'Claude Code',
      detected: cc.detected,
      evidence: cc.evidence,
      configPath: isFile(json) ? json : undefined,
      howTo: cc.detected
        ? '推荐 CLI：claude mcp add fangcun -s user -- node <入口A的js路径>；或把配置段并进项目根 .mcp.json / ~/.claude.json 的 mcpServers。'
        : `${cc.detail}。装了之后：claude mcp add fangcun -s user -- <入口A的命令>，或把配置段并进 ~/.claude.json 的 mcpServers。`,
    })
  }

  // ③ Cursor：~/.cursor/mcp.json（可新建）
  {
    const dir = home('.cursor')
    const cfg = path.join(dir, 'mcp.json')
    out.push({
      id: 'cursor',
      name: 'Cursor',
      detected: isDir(dir),
      evidence: isFile(cfg) ? cfg : dir,
      configPath: isFile(cfg) ? cfg : undefined,
      configPathKnown: isDir(dir),
      howTo: '把 fangcun 这条并进 ~/.cursor/mcp.json 的 mcpServers（文件没有就按配置段整份新建），重启 Cursor 生效。',
    })
  }

  // ④ Codex：~/.codex/config.toml
  {
    const cfg = home('.codex', 'config.toml')
    out.push({
      id: 'codex',
      name: 'Codex',
      detected: isFile(cfg) || isDir(home('.codex')),
      evidence: isFile(cfg) ? cfg : home('.codex'),
      configPath: isFile(cfg) ? cfg : undefined,
      configPathKnown: isDir(home('.codex')),
      howTo: '把配置段追加到 ~/.codex/config.toml 末尾（节名必须是 mcp_servers 下划线写法），codex mcp list 验证。',
    })
  }

  // ⑤ OpenCode：~/.config/opencode/opencode.json(.c)
  // detected 与装卡区同口径（2026-10-03 卡007）：目录在 ≠ 装了 —— 还要 opencode --version 能跑；
  // 本机目录是 9月1 实验残留、hermes/node 的 cmd 已损坏，只看目录会把“已检测到”标给跑不起来的软件。
  {
    const dir = home('.config', 'opencode')
    const cfg = [path.join(dir, 'opencode.json'), path.join(dir, 'opencode.jsonc')].find(isFile)
    out.push({
      id: 'opencode',
      name: 'OpenCode',
      detected: isDir(dir) && cliRuns('opencode --version'),
      evidence: cfg || dir,
      configPath: cfg,
      configPathKnown: isDir(dir),
      howTo: '把配置段并进 opencode.json 的 mcp 对象（fangcun: {type:"local", command:[...]}），重启 OpenCode。',
    })
  }

  // ⑥ Hermes：`HERMES_HOME`（本机 = %LOCALAPPDATA%\hermes）下的 config.yaml —— 不是 ~/.hermes
  {
    const hHome = hermesHome()
    const cfg = path.join(hHome, 'config.yaml')
    out.push({
      id: 'hermes',
      name: 'Hermes',
      detected: isFile(cfg) || isDir(hHome),
      evidence: isFile(cfg) ? cfg : hHome,
      configPath: isFile(cfg) ? cfg : undefined,
      configPathKnown: isFile(cfg) || isDir(hHome),
      howTo: `把配置段并进 ${cfg} 的 mcp_servers，会话里 /reload-mcp 即连（技能卡另见上方“装到别的 agent”）。`,
    })
  }

  // ⑦ WorkBuddy：打包应用，**落点不可知**（2026-10-03 用户要“让它自装”的入口）
  //   本体位置也按环境根动态探测（ProgramFiles / LOCALAPPDATA / PATH），不写死任何用户路径。
  {
    const wb = probeWorkBuddy()
    out.push({
      id: 'workbuddy',
      name: 'WorkBuddy',
      detected: wb.detected,
      evidence: wb.evidence,
      // configPath 刻意留 undefined：方寸不猜它的配置位置，界面因此不显示“📂 打开配置文件”
      linkedDetail: 'WorkBuddy 是打包应用，MCP 配置文件位置方寸无法确认（不猜）—— 无法自动确认；点“🤖 让它自装”由它自己找到配置并写入',
      howTo: 'WorkBuddy 是打包过的应用，MCP 配置文件位置方寸无法确认（不猜、不代写）。点“🤖 让它自装”把指令贴给 WorkBuddy —— 由它自己找到配置文件并写入，装完自己验证再向你汇报。',
    })
  }

  // ⑧ 千问办公（QwenWorkCN）：自定义 MCP 由它自己的“连接器管理”管，方寸不猜配置文件、不代写；
  //    本体/数据根按环境动态探测（~/.qwenworkcn 或安装根 / PATH）。
  //    2026-12-23 实机：当前版本禁止自动写入 stdio MCP（连接器管理 add 被安全策略拒，OPERATION_FAILED），
  //    只能人到“技能·扩展 → 连接器 → 添加”粘贴 JSON 保存 —— howTo 直接写这条生效路径。
  {
    const qw = probeQwenWork()
    const cfg = findQwenworkMcpConfig()
    out.push({
      id: 'qwenwork',
      name: '千问办公',
      detected: qw.detected,
      evidence: cfg || qw.evidence,
      configPath: cfg,
      configPathKnown: !!cfg,
      // 只读探测它的连接器配置；写入仍由用户/千问办公自己做（方寸不代写）
      linkedDetail: cfg ? undefined : '没找到千问办公的连接器配置文件（查过 ~/.qwenworkcn/v*/…/identities/*/connectors/configs/*/mcp.json）—— 无法自动确认；可在千问办公“技能·扩展 → 连接器”里确认',
      howTo: cfg
        ? `千问办公的自定义 MCP 存在 ${cfg}（方寸只读检测，不代写）。要改或加：技能·扩展 → 连接器 → 添加 → 粘贴 JSON → 保存，重启千问办公、新开会话生效。`
        : '千问办公的自定义 MCP 在“技能·扩展 → 连接器 → 添加”里粘贴 JSON 保存（方寸只读检测，找不到配置文件时以它界面为准；不代写）。当前版本禁止自动写入 stdio MCP：点“📋 复制配置段”把 JSON 粘过去，或点“🤖 让它自装”生成指令贴给千问办公（它会把同一段 JSON 交给你粘贴）。保存后重启千问办公、新开会话生效。',
    })
  }

  // ⑨ 商汤小浣熊（@raccoon/office-desktop）：用户 MCP 落点是 app.asar 源码里的固定位置
  //    `<box-agent home>/config/mcp.json`（mcpServers 对象）—— 落点可知，但不代写。
  //    2026-12-25：用户装了商汤小浣熊，要求与其它渠道并排接入。
  {
    const rc = probeRaccoon()
    const cfg = path.join(boxAgentHome(), 'config', 'mcp.json')
    out.push({
      id: 'raccoon',
      name: '商汤小浣熊',
      detected: rc.detected,
      evidence: isFile(cfg) ? cfg : rc.evidence,
      configPath: isFile(cfg) ? cfg : undefined,
      configPathKnown: isDir(boxAgentHome()),
      howTo: `把配置段并进 ${cfg} 的 mcpServers（文件没有就按配置段整份新建），保存后重启小浣熊或新开会话生效；技能卡复制到 ${path.join(raccoonSkillsDir(), 'fangcun-bridge', 'SKILL.md')}（也可点“🤖 让它自装”由它自己完成）。`,
    })
  }

  // ── 收口：配置文件里到底有没有 fangcun（2026-11-06）────────────────
  // “已检测到”只说明这台机器装了这个软件；“已接入”才说明方寸那条真的落地了。
  // 落点不可知（configPath 为 undefined）就留 undefined —— 不猜、也不假装知道。
  for (const t of out) {
    if (t.state) continue
    if (t.configPath) {
      const st = configEntryState(t.configPath)
      t.linked = st.linked
      t.kind = 'mcp'
      if (!st.linked) {
        t.state = 'not-linked'
        t.outdated = false
        t.linkedDetail = `${t.configPath} 里还没有 fangcun 条目 —— 用“📋 复制配置段”贴进去（注释里出现 fangcun 不算）`
      } else if (st.outdated) {
        t.state = 'outdated'
        t.outdated = true
        t.linkedDetail = `${t.configPath} 里有 fangcun 条目（${st.where}），但它没指向当前这版方寸的入口 —— 复制新配置段覆盖旧条目（或让它自装）`
      } else {
        t.state = 'linked'
        t.outdated = false
        t.linkedDetail = `${t.configPath} 里已有 fangcun 条目（${st.where}），且指向当前安装的方寸`
      }
    } else if (t.configPathKnown) {
      t.linked = false
      t.kind = t.kind || 'mcp'
      t.state = 'not-linked'
      t.outdated = false
      t.linkedDetail = `${t.name} 已检测到，但还没找到 fangcun 配置 —— 用“📋 复制配置段”接入`
    } else {
      t.linked = undefined
      t.kind = t.kind || 'unknown'
      t.state = 'unknown'
      t.linkedDetail = t.linkedDetail
        || `方寸读不到 ${t.name} 的配置落点 —— 无法自动确认，请点“🤖 让它自装”或到它的界面里确认`
    }
  }

  // DSH 的真身接入是专属插件（直连命名管道），不是 cordis.patch.yml 里的 mcp-fangcun。
  // 插件进了 bundles 就必须报“已接入”；只装了没进 bundles 要说清“装了但没启用”。
  {
    const dshT = out.find((t) => t.id === 'dsh')
    const plugin = probeDshFangcunPlugin()
    if (dshT && plugin.found) {
      if (plugin.bundled) {
        dshT.linked = true
        dshT.state = 'linked'
        dshT.kind = 'plugin'
        dshT.outdated = false
        dshT.configPathKnown = true
        dshT.linkedDetail = `${plugin.name} ${plugin.version || '(版本未知)'} 已进 DSH bundles（profile=${plugin.profile}）；它自带命名管道接入，不需要在 cordis.patch.yml 写 MCP`
      } else if (dshT.linked !== true) {
        dshT.linked = false
        dshT.state = 'not-linked'
        dshT.kind = 'plugin'
        dshT.outdated = false
        dshT.linkedDetail = `${plugin.name} ${plugin.version || '(版本未知)'} 已经装了，但没进 DSH bundles —— 装了不会加载；把它加进 profiles/${plugin.profile}/package.json 的 dsh.profile.bundles`
      }
    } else if (dshT && dshT.linked !== true && dshT.state === 'not-linked') {
      dshT.kind = 'plugin'
      dshT.linkedDetail = `${dshT.linkedDetail || ''}${dshT.linkedDetail ? '；' : ''}DSH 插件 dsh-fangcun 也没装 —— 到“插件”页看怎么装`
    }
  }

  return out
}

// ── 配置段生成（按目标格式 × 所选入口） ────────────────────────────────

function argsJson(args: string[]): string {
  return '[' + args.map(a => JSON.stringify(a)).join(', ') + ']'
}

/** YAML 里的一行 env 块（缩进由调用方给） */
function yamlEnv(env: Record<string, string> | undefined, indent: string): string[] {
  if (!env || !Object.keys(env).length) return []
  return [`${indent}env:`, ...Object.entries(env).map(([k, v]) => `${indent}  ${k}: ${JSON.stringify(v)}`)]
}

export function buildMcpSnippet(targetId: string, entryId: McpEntryId):
  { ok: boolean; snippet: string; message: string } {
  const entry = listMcpEntries().find(e => e.id === entryId)
  if (!entry) return { ok: false, snippet: '', message: `未知入口（${entryId}）` }
  if (!entry.available) return { ok: false, snippet: '', message: `入口不可用：${entry.detail}` }
  if (!detectMcpTargets().some(t => t.id === targetId)) {
    return { ok: false, snippet: '', message: `未知目标（${targetId}）` }
  }

  const cmd = entry.command
  const args = entry.args
  const env = entry.env

  switch (targetId) {
    case 'dsh':
      // 2026-10-03 卡009（DSH 自装实测反馈）：DSH 的 patch 语义里**裸行 = 按 id 覆盖已有行**，
      // id 不存在则警告后静默跳过（桌面版无控制台 → 用户永远看不到那个错）；
      // 只有 `insert:` 才是“新增插件行”。原裸行写法接不通，实测改 insert: 后热加载生效。
      return {
        ok: true, message: '',
        snippet: [
          '- insert:',
          '    - id: mcp-fangcun',
          `      name: '@deepseek-ai/dsh-mcp-client'`,
          '      config:',
          '        serverName: fangcun',
          '        transport: stdio',
          // 引号不能省：安装路径常含空格与中文（C:\Users\…\AppData\Local\Programs\方寸\方寸.exe）
          `        command: ${JSON.stringify(cmd)}`,
          `        args: ${argsJson(args)}`,
          ...yamlEnv(env, '        '),
          ...(entry.id === 'B' ? [] : ['        failOnStartupError: false']),
        ].join('\n'),
      }
    case 'claudecode':
      return {
        ok: true, message: '',
        snippet: JSON.stringify({
          mcpServers: { fangcun: env ? { command: cmd, args, env } : { command: cmd, args } },
        }, null, 2),
      }
    case 'cursor':
      return {
        ok: true, message: '',
        snippet: JSON.stringify({
          mcpServers: { fangcun: env ? { command: cmd, args, env } : { command: cmd, args } },
        }, null, 2),
      }
    case 'codex':
      return {
        ok: true, message: '',
        snippet: [
          '[mcp_servers.fangcun]',
          `command = ${JSON.stringify(cmd)}`,
          `args = ${argsJson(args)}`,
          ...(env ? [`env = { ${Object.entries(env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')} }`] : []),
        ].join('\n'),
      }
    case 'opencode':
      return {
        ok: true, message: '',
        snippet: JSON.stringify({
          mcp: {
            fangcun: {
              type: 'local',
              command: [cmd, ...args],
              // OpenCode 官方字段名是 environment（不是 env）
              ...(env ? { environment: env } : {}),
              enabled: true,
            },
          },
        }, null, 2),
      }
    case 'hermes':
      return {
        ok: true, message: '',
        snippet: [
          'mcp_servers:',
          '  fangcun:',
          `    command: ${JSON.stringify(cmd)}`,
          `    args: ${argsJson(args)}`,
          ...yamlEnv(env, '    '),
        ].join('\n'),
      }
    case 'workbuddy':
      // 落点不可知（打包应用）→ 给一份**通用 mcpServers 写法**当起点；
      // 自装指令里会明确"形状不符就按你自己的文档改写，但 command/args/env 原样保留"。
      return {
        ok: true, message: '',
        snippet: JSON.stringify({
          mcpServers: { fangcun: env ? { command: cmd, args, env } : { command: cmd, args } },
        }, null, 2),
      }
    case 'raccoon':
      return {
        ok: true, message: '',
        snippet: JSON.stringify({
          mcpServers: { fangcun: env ? { command: cmd, args, env } : { command: cmd, args } },
        }, null, 2),
      }
    case 'qwenwork': {
      // 千问办公没有方寸可写的配置文件：自定义 MCP 只能在“技能·扩展 → 连接器 → 添加”里
      // 由人粘贴 JSON 保存。2026-12-23 实机：让 agent 走内置连接器管理 add 会被安全策略
      // 直接拒绝（OPERATION_FAILED，且不许重试）—— 所以这里直接给**可粘贴的 mcpServers JSON**，
      // 不再给 agent 一段跑不通的 qw_action 伪代码。
      const config = env ? { command: cmd, args, env } : { command: cmd, args }
      return {
        ok: true, message: '',
        snippet: JSON.stringify({ mcpServers: { fangcun: config } }, null, 2),
      }
    }
    default:
      return { ok: false, snippet: '', message: `未知目标（${targetId}）` }
  }
}

// ── 自装指令（2026-10-03 卡 task-20261003-006 · A 路线第三渠道）──────────────
// 用户口径：“直接让对应 Agent 自己安装。代价是用户消耗额外 token，但不耗我们的 token，
// 现地 Agent 操作比我们盲打盲猜好”。方寸仍然**零写入** —— 只生成一段贴给目标 agent 的
// 指令（技能卡源路径 + 按它家格式生成的配置段 + 目标配置文件 + 自检步骤），
// 复制技能卡、写配置、重启验证全部由对方自己动手。

/** 技能卡真源：dev = 仓库 skills/；打包 = 安装包 resources/skills/（随包分发） */
function skillCardPath(): string | undefined {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'skills', 'fangcun-bridge', 'SKILL.md')]
    : [path.join(devRepoRoot(), 'skills', 'fangcun-bridge', 'SKILL.md')]
  return candidates.find(isFile)
}

export function buildSelfInstallPrompt(targetId: string, entryId: McpEntryId):
  { ok: boolean; prompt: string; message: string } {
  const sn = buildMcpSnippet(targetId, entryId)
  if (!sn.ok) return { ok: false, prompt: '', message: sn.message }
  const t = detectMcpTargets().find(x => x.id === targetId)
  if (!t) return { ok: false, prompt: '', message: `未知目标（${targetId}）` }

  const skill = skillCardPath()

  // ── 千问办公专用（2026-12-23 真机完整接入一次后改写；别退回旧模板）───────────
  // 旧模板让它“按你自己的规则放到技能目录 + 用内置连接器管理 add”，实测两处都会卡：
  //   ① 技能目录是确定的：<qwenworkHome>/skills/<id>/SKILL.md；而且技能清单是**会话启动快照**，
  //     不新开会话就看不到；
  //   ② 当前版本禁止自动写入 stdio MCP（连接器管理 add → OPERATION_FAILED，不许重试），
  //     唯一生效路径是用户手动到“技能·扩展 → 连接器 → 添加”粘贴 JSON。
  // 所以：直接给绝对落点 + 可粘贴 JSON + 菜单路径，并明说“别尝试自动添加”，省掉 agent 撞墙的步数。
  if (targetId === 'qwenwork') {
    const skillDest = path.join(qwenworkHome(), 'skills', 'fangcun-bridge', 'SKILL.md')
    return {
      ok: true, message: '',
      prompt: [
        '你是千问办公，请自行完成“方寸（fangcun）任务看板”的接入 —— 照下面做，不要探索别的路径：',
        '',
        '1）安装技能卡（用你的文件工具直接复制这一个文件）：',
        skill
          ? `   源文件：${skill}`
          : '   源文件：本机未找到随包技能卡，请从方寸仓库 skills/fangcun-bridge/SKILL.md 取',
        `   目标：${skillDest}`,
        '   只装 fangcun-bridge（manifest 里 target 标 Hermes 的那个技能不要装）。',
        '   复制后用读文件工具读回，确认与源文件字节一致（中途若有沙箱告警不影响落盘，以读回为准）。',
        '   千问办公的技能清单是会话启动时的快照：新会话才会加载，别在旧会话里反复重试。',
        '',
        '2）接入 MCP —— 当前版本千问办公禁止自动写入 stdio MCP：',
        '   调用内置连接器管理 add 会被安全策略拒绝（OPERATION_FAILED，且不许重试）。不要尝试自动添加，',
        '   直接把下面整段 JSON 原样交给用户，请用户手动保存：',
        '   菜单：技能·扩展 → 连接器 → 添加 → 粘贴 JSON → 保存',
        ...sn.snippet.split('\n').map(l => '   ' + l),
        '   ⚠ command / args / env 一个字都不要改；env.ELECTRON_RUN_AS_NODE=1 不能省：',
        '     少了它方寸会以 GUI 模式启动，本机会拉起 GPU 进程并连崩（客户端看到的是“服务瞬间消失”）。',
        '   保存后请用户重启千问办公并新开会话（技能与 MCP 工具清单都是会话启动时的快照）。',
        '',
        '3）自检（用户确认已保存后）：列出你看到的 MCP 工具，确认有方寸能力（如 list_tasks / search_tasks），',
        '   并真调一次只读的 app_mode 与 list_tasks 验证；',
        '   然后向用户汇报：技能装到哪了、JSON 是否已由用户粘贴保存、怎么验证的。',
      ].join('\n'),
    }
  }

  // ── 商汤小浣熊专用（2026-12-25）──────────────────────────────────────────
  // 落点已从 app.asar 源码核实：配置 = ~/.box-agent/config/mcp.json（mcpServers），
  // 技能 = ~/.office-raccoon/agent/skills/<名>/SKILL.md（旧版才是 ~/.box-agent/skills），
  // 2026-12-29 实测活副本在 office-raccoon；直接把两个绝对落点写出来，省掉对方猜目录。
  if (targetId === 'raccoon') {
    const homeDir = boxAgentHome()
    const cfg = path.join(homeDir, 'config', 'mcp.json')
    const skillDest = path.join(raccoonSkillsDir(), 'fangcun-bridge', 'SKILL.md')
    return {
      ok: true, message: '',
      prompt: [
        '你是商汤小浣熊（办公小浣熊 / box-agent）。请自行完成“方寸（fangcun）任务看板”的接入 —— 照下面做：',
        '',
        '1）安装技能卡（复制这一个文件，不要改写）：',
        skill
          ? `   源文件：${skill}`
          : '   源文件：本机未找到随包技能卡，请从方寸仓库 skills/fangcun-bridge/SKILL.md 取',
        `   目标：${skillDest}`,
        '   只装 fangcun-bridge。复制后用读文件工具读回，确认与源文件字节一致。',
        '',
        '2）配置 MCP：',
        `   目标文件：${cfg}（JSON，顶层是 mcpServers 对象）`,
        '   文件或目录不存在时：先看小浣熊是否已启动过；仍没有就创建目录并新建 {"mcpServers": {}}。',
        '   把下面 JSON 里的 mcpServers.fangcun 条目并进目标文件的 mcpServers（已有别的服务不要删）：',
        ...sn.snippet.split('\n').map(l => '   ' + l),
        '   ⚠ command / args / env 一个字都不要改；env.ELECTRON_RUN_AS_NODE=1 不能省：',
        '     少了它方寸会以 GUI 模式启动，本机会拉起 GPU 进程并连崩（客户端看到的是“服务瞬间消失”）。',
        '   保存后重启小浣熊（或新开会话）让 MCP 生效。',
        '',
        '3）自检：列出你加载到的技能与方寸 MCP 工具（如 list_tasks / search_tasks），',
        '   真调一次只读的 list_tasks 验证；然后向用户汇报：技能装到哪了、配置写到哪了、怎么验证的。',
      ].join('\n'),
    }
  }

  const cfg = t.configPath
    || '未检测到现成的配置文件 —— 按你自己的文档定位（方寸不猜、不替你写）'
  // 落点不可知的目标（WorkBuddy）：配置段只是"通用形状"，必须明确让它按自家格式改写。
  const shapeNote = t.configPath
    ? []
    : ['   ⚠ 上面这段是**通用 mcpServers 形状**；如果你家的配置格式不是这样，按你自己的文档改写，',
       '     但 `command` / `args` / `env` 必须原样保留（那是方寸的真实入口路径与运行模式）。',
       '     ⚠ 其中 `env.ELECTRON_RUN_AS_NODE=1` 不能省：少了它方寸会以 GUI 模式启动，',
       '       本机会拉起 GPU 进程并连崩（客户端看到的是"服务瞬间消失"）。']
  const prompt = [
    `你是 ${t.name}。请自行完成“方寸（fangcun）任务看板”的接入 —— 由你现地操作，比外部盲写更可靠：`,
    '',
    '1）安装技能卡（SKILL.md 标准格式：技能目录/SKILL.md，frontmatter 含 name/description）：',
    skill
      ? `   源文件：${skill}`
      : '   源文件：本机未找到随包技能卡，请从方寸仓库 skills/fangcun-bridge/ 取 SKILL.md',
    '   复制到你自己的技能目录；已知落点：DSH ~/.dsh/skills/<名>/SKILL.md、Hermes %LOCALAPPDATA%/hermes/skills/<名>/SKILL.md、商汤小浣熊 ~/.office-raccoon/agent/skills/<名>/SKILL.md（旧版 ~/.box-agent/skills）；',
    '   其他客户端按你自己的规则放，装完确认重启后能加载。',
    '',
    '2）配置 MCP 服务（配置段已按你家格式生成，可直接使用）：',
    `   目标配置文件：${cfg}`,
    ...shapeNote,
    '   配置段：',
    ...sn.snippet.split('\n').map(l => '   ' + l),
    '   保存后按你自己的方式重启生效。',
    '',
    '3）自检：列出你加载到的技能与 MCP 工具，确认能看到方寸能力（如 list_tasks / search_tasks），',
    '   然后向用户汇报：装到哪了、配置写到哪了、怎么验证的。',
  ].join('\n')
  return { ok: true, prompt, message: '' }
}
