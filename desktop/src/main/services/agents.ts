/**
 * “装到别的 agent”目标检测（2026-09-26 卡 005 回执）
 *
 * 用户原文：“**技能没找到任何可以安装给 WorkBuddy 的地方，依然只有安装到 Hermes**。”
 * —— 上一版把“以 WorkBuddy 为例”当成了**界面参考**（照它的导入面板做方寸自己的导入），
 *    其实用户要的是**目标列表**：Hermes 之外，还有别的 agent 可装。
 *
 * 事实（本机实测，别再猜）：
 *   · WorkBuddy 是打包过的 Electron 应用（本体位置按环境安装根探测，不写死路径），
 *     它的技能目录**不在** `%APPDATA%\\WorkBuddy`（那个目录是空的），我们无从得知、也不能瞎写；
 *   · 用户自己贴的 WorkBuddy 面板口径：接受“文件夹或 .zip（需含 SKILL.md）”或“.md（需带 YAML）”；
 *   · Hermes 真实技能目录 = `%LOCALAPPDATA%\\hermes\\skills`（**不是** `~/.hermes/skills`）；
 *     DSH 的技能目录 = `~/.dsh/skills`（2026-10-03 实测：方寸技能卡已被 DSH 装到这里）。
 *
 * 所以本模块只做**能证实的**两件事：
 *   ① `installable: true` 的（Hermes / DSH）走方寸自己的安装器；
 *   ② 其余只给“显示文件 + 打开对方 + 一句话步骤”——**绝不假装能直装**，
 *      也绝不往猜出来的目录里写东西。
 *
 * ── 2026-10-03 卡 task-20261003-011（用户原话：“DSH 在上一轮已经完成安装，
 *    但方寸**检测不到** DSH 安装了”）────────────────────────────────
 *   · 加 DSH 探测（小尾巴⑩“装卡区加 DSH 第四探测目标”）：落点已知 → 与 Hermes 同级可直装；
 *   · 每行附加**已接入**两问（技能副本在不在 + MCP 配置有没有 fangcun）——
 *     纯文件探测，不用 LLM，也不猜。
 */

import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { cliRuns, dshHome, probeClaudeCode, probeWorkBuddy, probeQwenWork, probeRaccoon, qwenworkHome, raccoonSkillsDir } from './probe'
import { detectMcpTargets } from './mcpConnect'
import { checkSkillsStatus } from './skillInstaller'

export interface AgentTarget {
  id: string
  name: string
  /** installable=方寸能真的装进去；manual=只能给文件 + 打开对方，由用户拖进它的导入面板 */
  mode: 'installable' | 'manual'
  /** 检测不到时为 false（界面按“没装”处理，不给按钮） */
  detected: boolean
  /** 证据：检测依据的路径（界面上显示出来，方便核对） */
  evidence: string
  /** 方寸的技能目录（installable 才有） */
  skillsDir?: string
  /** 可执行文件 / 配置目录（manual 用来"打开对方"） */
  openPath?: string
  /** 一句话步骤 */
  howTo: string
  /** 卡 011：技能副本已落进对方技能目录（skillsDir 可知时才判断；否则 undefined） */
  skillLinked?: boolean
  /** 技能副本在，但内容与真源不一致（需要更新）—— 2026-12-26 */
  skillOutdated?: boolean
  /** 卡 011：对方 MCP 配置里已有 fangcun 条目（配置文件可知时才判断；否则 undefined） */
  mcpLinked?: boolean
  /** MCP 配置存在但没指向当前这版方寸（需要更新配置段） */
  mcpOutdated?: boolean
  /** 常驻通道状态（与 mcpConnect 同一份判据）：已接入 / 配置过期 / 未接入 / 无法确认 */
  channelState?: 'linked' | 'outdated' | 'not-linked' | 'unknown'
  /** 通道形态：DSH 插件 / MCP 配置 / 未知 */
  channelKind?: 'plugin' | 'mcp' | 'unknown'
  /** 通道的判定依据（人话；界面 title 用） */
  channelDetail?: string
  /** 对方配置文件的实际路径（可知时） */
  configPath?: string
  /** 卡 011：判定依据（人话 + 事实，界面徽章 title 用） */
  linkDetail?: string
}

function isDir(p: string): boolean {
  try { return fs.statSync(p).isDirectory() } catch { return false }
}
function isFile(p: string): boolean {
  try { return fs.statSync(p).isFile() } catch { return false }
}

/** 方寸主技能 id —— “技能副本落没落地”的判据（与 skills/manifest.json 首条一致） */
const PRIMARY_SKILL = 'fangcun-bridge'

function skillCopied(skillsDir?: string): boolean {
  if (!skillsDir) return false
  return isFile(path.join(skillsDir, PRIMARY_SKILL, 'SKILL.md'))
}

/** MCP 配置里有没有 fangcun 条目 —— 判据在 probe（逐行、先剥注释），与 MCP 接入区同一口径 */

/**
 * 目录存在 ≠ 装好了（2026-10-03 卡 task-20261003-007）：本机 ~/.config/opencode 是 9月1
 *  的实验残留，PATH 里 hermes/node 的 opencode.cmd 已损坏（跑出“找不到路径”）——
 *  只看目录就把“已检测到”标在一个根本跑不起来的软件上，用户原话“本机未安装OpenCode”。
 *  口径：runProbe 能跑出 status 0 才算检测到；跑不动就不列（与 .claude/.codex 缺目录不列同义）。
 *  ⚠ 实现落在 `./probe`（cliRuns）—— mcpConnect 也要用，放这里会与它成环。
 */
export function detectAgentTargets(hermesSkillsDir: string): AgentTarget[] {
  const home = os.homedir()
  const out: AgentTarget[] = []

  // MCP 侧的检测结论只算一次：DSH 落点、各家配置文件路径都取自它 —— 不另造第二份口径。
  const mcpById = new Map(detectMcpTargets().map(t => [t.id, t]))
  const dshMcp = mcpById.get('dsh')

  // ① Hermes：方寸自己就在用的那套（唯一能直装的）
  out.push({
    id: 'hermes',
    name: 'Hermes',
    mode: 'installable',
    detected: isDir(hermesSkillsDir),
    evidence: hermesSkillsDir,
    skillsDir: hermesSkillsDir,
    howTo: '点“⚡ 装到 Hermes”直接写进技能目录，重载后即可用。',
  })

  // ② DSH（DeepSeek Harness）：落点已知 → 与 Hermes 同性质，可直装
  //    （对应用户 2026-10-03 反馈：“DSH 已安装，方寸检测不到”）
  out.push({
    id: 'dsh',
    name: 'DSH (DeepSeek Harness)',
    mode: 'installable',
    detected: !!dshMcp?.detected,
    evidence: dshMcp?.evidence || dshHome(),
    skillsDir: path.join(dshHome(), 'skills'),
    howTo: '技能卡点“⚡ 装到 DSH”写进 ~/.dsh/skills/<名>/SKILL.md；接入见“接入”页 DSH 行的“看插件诊断”（dsh-fangcun 自带命名管道，不需要手写 MCP）。',
  })

  // ③ WorkBuddy：第三方打包应用，只给“显示文件 + 打开它”；本体位置按环境根动态探测，不写死用户路径
  const wb = probeWorkBuddy()
  out.push({
    id: 'workbuddy',
    name: 'WorkBuddy',
    mode: 'manual',
    detected: wb.detected,
    evidence: wb.evidence,
    openPath: wb.exe,
    howTo: '点“📂 显示 SKILL.md”把文件在资源管理器里亮出来 → 打开 WorkBuddy 的“导入技能”面板 → 把 SKILL.md（或整个技能文件夹）拖进去。',
  })

  // ③b 千问办公（QwenWorkCN）：技能目录实测在 ~/.qwenworkcn/skills，可直装
  {
    const qw = probeQwenWork()
    out.push({
      id: 'qwenwork',
      name: '千问办公',
      mode: 'installable',
      detected: qw.detected,
      evidence: qw.evidence,
      skillsDir: path.join(qwenworkHome(), 'skills'),
      howTo: '点“⚡ 装到千问办公”写进 ~/.qwenworkcn/skills/<名>/SKILL.md（技能清单是会话启动快照，新会话才加载）。MCP 接入见“接入”页的千问办公行：当前版本禁止自动写入 stdio MCP，需到 技能·扩展 → 连接器 → 添加 → 粘贴 JSON 保存。',
    })
  }

  // ③c 商汤小浣熊（@raccoon/office-desktop）：2026-12-29 实测活副本在
  //     `~/.office-raccoon/agent/skills/<名>/SKILL.md`，旧版才是 `<box-agent home>/skills`，可直装。
  {
    const rc = probeRaccoon()
    out.push({
      id: 'raccoon',
      name: '商汤小浣熊',
      mode: 'installable',
      detected: rc.detected,
      evidence: rc.evidence,
      skillsDir: raccoonSkillsDir(),
      howTo: '点“⚡ 装到 商汤小浣熊”写进 ~/.office-raccoon/agent/skills/<名>/SKILL.md（旧版 ~/.box-agent/skills；新会话或重启后加载）。MCP 接入见“接入”页的商汤小浣熊行：配置并进 ~/.box-agent/config/mcp.json 的 mcpServers。',
    })
  }

  // ④ Claude Code：判据与 MCP 接入区**同一份**（probeClaudeCode）——
  //    此处旧写法是 `isDir(~/.claude)`，于是"别的工具往 .claude/skills 里塞了几个技能"
  //    就被当成"本机装了 Claude Code"（2026-11-06 暮雨实测：本机根本没有它）。
  //    ⚠ 这里**照样列出来**（detected=false），不像 OpenCode 那样"跑不起来就不列"：
  //      `.claude/skills` 里真有东西，用户需要知道"这个目录在，但它不是 Claude Code 本体"。
  //      静默消失等于让人以为方寸把这一家丢了。
  {
    const cc = probeClaudeCode()
    out.push({
      id: 'claudecode', name: 'Claude Code', mode: 'manual', detected: cc.detected,
      evidence: cc.detected ? cc.evidence : `${cc.evidence} —— ${cc.detail}`,
      openPath: path.join(home, '.claude'),
      howTo: 'Claude Code 读 ~/.claude/skills/<名>/SKILL.md：点“📂 显示 SKILL.md”，把整个技能文件夹拷过去即可。',
    })
  }

  // ⑤ OpenCode / Codex / Cursor：有目录才列；OpenCode 额外要求“能跑”（卡007）
  const cliTargets: Array<{ id: string; name: string; probe: string; howTo: string; runProbe?: string }> = [
    { id: 'opencode', name: 'OpenCode', probe: path.join(home, '.config', 'opencode'),
      runProbe: 'opencode --version',
      howTo: 'OpenCode 的技能放法随版本不同，方寸不猜它的目录：点“📂 显示 SKILL.md”后按它的文档放。' },
    { id: 'codex', name: 'Codex', probe: path.join(home, '.codex'),
      howTo: '点“📂 显示 SKILL.md”，按 Codex 的技能目录放。' },
    { id: 'cursor', name: 'Cursor', probe: path.join(home, '.cursor'),
      howTo: '点“📂 显示 SKILL.md”，按 Cursor 的规则目录放。' },
  ]
  for (const t of cliTargets) {
    if (!isDir(t.probe)) continue
    if (t.runProbe && !cliRuns(t.runProbe)) continue
    out.push({
      id: t.id, name: t.name, mode: 'manual', detected: true,
      evidence: t.probe, openPath: t.probe, howTo: t.howTo,
    })
  }

  // ⑥ “已接入”两问（卡 011）：技能副本 + MCP 配置含 fangcun。
  //    两问都要**落点可知**才有意义 —— 不可知就留 undefined（界面显示“不可知”，不是“未接入”）。
  //    ⚠ 2026-11-06：`mcpLinked` 的判据挪到 probe.fangcunConfigHit（逐行剥注释）——
  //      本机 cordis.patch.yml 的注释里就写着 "fangcun (tegula) task-board bridge"，
  //      旧的 includes() 会把注释当条目，插件行删了也照样报"已接入"。
  //    ⚠ 2026-12-26：技能是否最新改走 skillInstaller.checkSkillsStatus（与技能页同一份 md5 判据）；
  //      通道状态直接取 mcpConnect 的 state（含 DSH 专属插件与“配置过期”），不再另算一份。
  for (const t of out) {
    if (t.skillsDir) {
      const st = checkSkillsStatus(t.id)
      const primary = st.skills.find((s) => s.name === PRIMARY_SKILL)
      t.skillLinked = primary ? primary.installed : skillCopied(t.skillsDir)
      t.skillOutdated = primary ? (primary.installed && primary.outdated) : false
    }
    const m = mcpById.get(t.id)
    if (m) {
      t.channelState = m.state
      t.channelKind = m.kind
      t.channelDetail = m.linkedDetail
      t.configPath = m.configPath
      t.mcpOutdated = m.state === 'outdated'
      if (m.state === 'linked' || m.state === 'outdated') t.mcpLinked = true
      else if (m.state === 'not-linked') t.mcpLinked = false
      else t.mcpLinked = undefined
    }
    const bits: string[] = []
    if (t.skillLinked !== undefined) {
      bits.push(!t.skillLinked
        ? '技能副本未装'
        : (t.skillOutdated ? '技能副本已装（有更新：内容与真源不一致）' : '技能副本已装（最新）'))
    }
    if (t.mcpLinked !== undefined) {
      if (t.channelState === 'linked' && t.channelKind === 'plugin') bits.push('通道已接入（DSH 插件）')
      else if (t.mcpOutdated) bits.push('MCP 配置含 fangcun（配置过期，需要更新）')
      else if (t.mcpLinked) bits.push('MCP 配置含 fangcun（指向当前安装）')
      else bits.push('MCP 配置未含 fangcun')
    } else if (m) {
      bits.push('通道状态不可知（落点不可知，不猜）')
    }
    t.linkDetail = bits.length
      ? bits.join(' · ')
      : '（落点不可知：对方技能目录 / 配置文件位置本机确认不了 —— 不猜）'
  }

  return out
}
