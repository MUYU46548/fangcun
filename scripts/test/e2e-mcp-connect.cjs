/**
 * MCP 接入材料生成（2026-10-02 卡 002 · A 路线）
 *
 * 钉住四件事：
 *   ① 入口解析按本机路径动态生成、args 为绝对路径且文件真实存在（禁写死 E:/CODE/... 于代码里 —— 断言存在性）
 *   ② 六家目标齐全，配置落点按官方格式（DSH YAML 数组 / Codex 下划线 / OpenCode type:local 等）
 *   ③ A 路线红线：服务只读文件系统做检测，没有任何写外部文件的函数
 *   ④ 坏输入显式拒绝（未知目标 / 未知入口 / 入口不可用 → ok:false）
 *
 * 运行：node scripts/test/e2e-mcp-connect.cjs
 */
const path = require('path')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const fs = require('fs')
const os = require('os')
const Module = require('module')

// ── electron 桩注入（必须在业务模块之前）────────────────────────────
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-mcpconn-')
process.env.FC_TEST_USERDATA = TEST_ROOT
process.env.LOCALAPPDATA = path.join(TEST_ROOT, 'localappdata')

const DIST = path.resolve(__dirname, '../../desktop/dist/main')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) } else {
    fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
}

function main() {
  console.log('== MCP 接入材料测试 ==')
  const mod = require(path.join(DIST, 'services', 'mcpConnect.js'))

  // ── ① 入口解析 ─────────────────────────────────────────────────
  const entries = mod.listMcpEntries()
  check('listMcpEntries 只剩 A/C 两个入口（B=python 只读已从界面摘掉；C=本机 node 备选）',
    entries.length === 2 && entries.map(e => e.id).join('') === 'AC',
    JSON.stringify(entries.map(e => e.id)))
  const entryA = entries.find(e => e.id === 'A')
  const entryC = entries.find(e => e.id === 'C')
  // ── 入口 A（2026-10-18 三次重做后的最终形态）────────────────────────────
  // 老写法 `node …app.asar.unpacked/dist/cli/tegula-mcp.js`：安装版从来不可用
  //   （asar 内文件外部 node 跑不了 + builder 没配 asarUnpack + 裸 node 不在 GUI 的 PATH 里）。
  // 中间试过 `方寸.exe --mcp-bridge`（Electron 主进程自己收发 stdio）：本机 GPU 进程连崩，
  //   第 6 次 `FATAL: gpu_process_host isn't usable. Goodbye.` 直接把桥带走（exit 0x80000003）。
  // 最终：exe 以**纯 node 模式**（env ELECTRON_RUN_AS_NODE=1）跑包内桥脚本 —— 零外部依赖、零 Chromium。
  check('入口 A 可用（exe + 纯 node 模式跑包内桥脚本）', entryA.available === true, entryA.detail)
  check('★ 入口 A 的 command 是绝对路径且真实存在（方寸.exe / dev 下的 electron.exe）',
    entryA.available && path.isAbsolute(entryA.command) && fs.existsSync(entryA.command), entryA.command)
  check('★★ 入口 A 必须带 env.ELECTRON_RUN_AS_NODE=1（少了它方寸按 GUI 模式启动 → GPU 崩 → 进程消失）',
    !!entryA.env && entryA.env.ELECTRON_RUN_AS_NODE === '1', JSON.stringify(entryA.env))
  check('★ 入口 A 的 args 指向包内桥脚本（bridge-standalone.js），不是已废弃的 dist/cli/tegula-mcp.js',
    entryA.args.length === 1 && /bridge-standalone\.js$/.test(entryA.args[0]) &&
    !entryA.args.some(a => /tegula-mcp\.js$/.test(a)), JSON.stringify(entryA.args))
  check('★★ 入口 A 的 command 跟随宿主可执行文件（真机=方寸.exe），不许写死裸 `node`',
    entryA.command === process.execPath, `${entryA.command} vs ${process.execPath}`)
  // ── 入口 C（客户端不支持 env 时的退路）──────────────────────────────────
  check('★ 入口 C 也指向同一个桥脚本（能力等价，只是自带 node 运行时）',
    entryC.available && /bridge-standalone\.js$/.test(entryC.args[0] || ''), JSON.stringify(entryC.args))
  check('★ 入口 C 不带 env（它本来就跑在真 node 里，环境变量无意义）',
    entryC.env === undefined, JSON.stringify(entryC.env))
  // 源码守卫：桥模块必须零 electron 依赖（ELECTRON_RUN_AS_NODE=1 时 electron 模块只剩路径字符串）
  {
    // ⚠ 先剥注释再扫：本仓工作区是 CRLF，且这些文件的注释里**故意**会提到 require('electron')
    //   作为反例说明 —— 直接扫源码会把注释当代码判红（2026-10-18 实锤）。
    const codeOnly = (p) => fs.readFileSync(p, 'utf-8')
      .replace(/\r\n/g, '\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    const bridgeSrc = codeOnly(path.join(DIST, 'mcp', 'bridge-standalone.js'))
    check('★ 桥模块零 require("electron")（纯 node 模式下 ipcMain/app 全是 undefined）',
      !/require\(["']electron["']\)/.test(bridgeSrc), bridgeSrc.slice(0, 80))
    const pipeSrc = codeOnly(path.join(DIST, 'mcp', 'pipe.js'))
    check('★ 管道名单一出处 pipe.js 也不依赖 electron', !/require\(["']electron["']\)/.test(pipeSrc))
    const bootSrc = codeOnly(path.resolve(DIST, '..', 'boot.js'))
    check('★ 真入口 boot.js 在分流判断之前不许 require 业务模块（TS 会把 import 提到顶部）',
      bootSrc.indexOf('process.argv.includes') >= 0 &&
      bootSrc.indexOf("require('./index')") > bootSrc.indexOf('process.argv.includes'),
      bootSrc.replace(/\n/g, ' ').slice(0, 200))
    const pkg = JSON.parse(fs.readFileSync(path.resolve(DIST, '../../package.json'), 'utf-8'))
    check('★ package.json main 指向 boot.js（真入口分流层）', pkg.main === 'dist/boot.js', String(pkg.main))
  }
  check('配置段不带 cwd（三个入口均实测 cwd 无关）',
    entries.every(e => !('cwd' in e)), JSON.stringify(entries))

  // ── ② 六家目标 + 官方格式 ───────────────────────────────────────
  const targets = mod.detectMcpTargets()
  const ids = targets.map(t => t.id)
  check('八家目标齐全（六家官方落点 + WorkBuddy + 千问办公）',
    ['dsh', 'claudecode', 'cursor', 'codex', 'opencode', 'hermes', 'workbuddy', 'qwenwork'].every(x => ids.includes(x)),
    ids.join(','))
  const dsh = targets.find(t => t.id === 'dsh')
  check('DSH 本机检测到（~/.dsh/profiles/<p>/cordis.patch.yml 真实存在）',
    dsh.detected === true && !!dsh.configPath && fs.existsSync(dsh.configPath), dsh.evidence)

  // ── WorkBuddy（2026-10-03 用户：“似乎没有让 WorkBuddy 自装接入 MCP 的选项”）──
  {
    const wb = targets.find(t => t.id === 'workbuddy')
    check('★ WorkBuddy 在目标清单里（此前六家没有它 → 用户找不到自装入口）', !!wb)
    check('★ WorkBuddy 的 configPath 必须是 undefined（落点不可知就不猜、不显示"打开配置文件"）',
      wb && wb.configPath === undefined, JSON.stringify(wb && wb.configPath))
    check('  它的 howTo 明说"不猜/不代写"并指向“让它自装”',
      wb && /不猜/.test(wb.howTo) && /让它自装/.test(wb.howTo), wb && wb.howTo.slice(0, 60))
    const snip = mod.buildMcpSnippet('workbuddy', 'A')
    check('★ WorkBuddy 配置段生成成功（通用 mcpServers 形状 + 本机真实入口路径）',
      snip.ok && /mcpServers/.test(snip.snippet) && /ELECTRON_RUN_AS_NODE/.test(snip.snippet),
      snip.snippet.slice(0, 120))
    const p = mod.buildSelfInstallPrompt('workbuddy', 'A')
    check('★ 能生成 WorkBuddy 的“自装指令”（这就是用户要的那个选项）', p.ok === true, p.message)
    check('★ 落点不可知时，自装指令点名"按你自己的格式改写，但 command/args 原样保留"',
      p.ok && /按你自己的文档改写/.test(p.prompt) && /command/.test(p.prompt) && /args/.test(p.prompt),
      p.ok ? p.prompt.split('\n').slice(6, 9).join(' | ') : p.message)
  }

  // ── 千问办公（QwenWorkCN，2026-12-23）：连接器管理自定义 MCP；方寸只给材料/自装指令 ──
  //    实机结论：当前版本禁止自动写入 stdio MCP（连接器管理 add → OPERATION_FAILED，不许重试），
  //    唯一生效路径 = 人手动到“技能·扩展 → 连接器 → 添加”粘贴 JSON。
  //    所以配置段直接给可粘贴的 mcpServers JSON；自装指令明说“别自动加、把 JSON 交用户粘”。
  {
    const qw = targets.find(t => t.id === 'qwenwork')
    check('★ 千问办公在目标清单里（用户要的接入选项）', !!qw, '')
    check('★ 千问办公 configPath 必须是 undefined（连接器配置由它自己管：不猜、不写）',
      qw && qw.configPath === undefined, JSON.stringify(qw && qw.configPath))
    check('★ 千问办公的 howTo 点名生效路径“技能·扩展 → 连接器 → 添加”（不是已经跑不通的自动 add）',
      qw && /技能·扩展/.test(qw.howTo) && /连接器/.test(qw.howTo) && /粘贴/.test(qw.howTo),
      qw && qw.howTo.slice(0, 80))
    const snip = mod.buildMcpSnippet('qwenwork', 'A')
    let parsed = null
    try { parsed = JSON.parse(snip.snippet) } catch { /* 下面断言会红 */ }
    const fq = parsed && parsed.mcpServers && parsed.mcpServers.fangcun
    check('★ 千问办公配置段 = 可粘贴的 mcpServers JSON（不再是会被安全策略拒的 qw_action 伪代码）',
      snip.ok && !!fq && fq.command === entryA.command
        && Array.isArray(fq.args) && fq.args[0] === entryA.args[0]
        && fq.env && fq.env.ELECTRON_RUN_AS_NODE === '1',
      snip.snippet.slice(0, 240))
    const p = mod.buildSelfInstallPrompt('qwenwork', 'A')
    const normP = p.ok ? p.prompt.replace(/\\\\/g, '\\') : ''
    check('★ 千问办公自装指令：技能卡落到 ~/.qwenworkcn/skills/<名>/SKILL.md（绝对路径，不让它猜）',
      p.ok && /源文件：.+fangcun-bridge[\\/]+SKILL\.md/.test(p.prompt)
        && /\.qwenworkcn[\\/]+skills[\\/]+fangcun-bridge[\\/]+SKILL\.md/.test(normP),
      p.ok ? p.prompt.split('\n').slice(0, 8).join(' | ') : p.message)
    check('★ 千问办公自装指令：给出正确的粘贴 JSON 与菜单路径，并明说不要尝试自动添加',
      p.ok && p.prompt.includes('"mcpServers"') && p.prompt.includes('技能·扩展 → 连接器 → 添加')
        && /不要尝试自动添加|禁止自动写入/.test(p.prompt) && /OPERATION_FAILED/.test(p.prompt)
        && /自检/.test(p.prompt) && /汇报/.test(p.prompt) && /新开会话|新会话/.test(p.prompt),
      p.ok ? p.prompt.split('\n').slice(10, 18).join(' | ') : p.message)
  }

  // ── 防回归：外部应用的安装路径不许写死（改用 probeExternalApp 从环境根探测）──
  {
    const mcTs = fs.readFileSync(path.join(DIST, '..', '..', 'src', 'main', 'services', 'mcpConnect.ts'), 'utf-8')
    const agTs = fs.readFileSync(path.join(DIST, '..', '..', 'src', 'main', 'services', 'agents.ts'), 'utf-8')
    check('★★ 不写死 WorkBuddy 路径（mcpConnect / agents 都用 probeWorkBuddy，不出现 WorkBuddy.exe 字面路径）',
      /probeWorkBuddy\(\)/.test(mcTs) && /probeWorkBuddy\(\)/.test(agTs)
        && !mcTs.includes('WorkBuddy.exe') && !agTs.includes('WorkBuddy.exe'),
      '')
    check('★★ 千问办公走 probeQwenWork / qwenworkHome（不写死任何用户目录）',
      /probeQwenWork\(\)/.test(mcTs) && /qwenworkHome\(\)/.test(mcTs) && /probeQwenWork\(\)/.test(agTs),
      '')
  }

  const expect = (tid, eid, ...subs) => {
    const r = mod.buildMcpSnippet(tid, eid)
    check(`[${tid} × ${eid}] 生成成功`, r.ok === true, r.message)
    if (!r.ok) return
    for (const s of subs) {
      check(`  含 ${JSON.stringify(s)}`, r.snippet.includes(s), r.snippet.slice(0, 200))
    }
  }

  expect('dsh', 'A', '- id: mcp-fangcun', "name: '@deepseek-ai/dsh-mcp-client'", 'serverName: fangcun',
    'transport: stdio', 'failOnStartupError: false')
  // ── 卡009（2026-10-03 · DSH 自装实测反馈）：insert: 形式（裸行会被静默跳过）──
  {
    const dshA = mod.buildMcpSnippet('dsh', 'A')
    check('★ 卡009：DSH 配置段是 insert: 形式（裸行=按id覆盖，id不存在静默跳过 —— DSH 实测接不通的真 bug）',
      dshA.ok && dshA.snippet.startsWith('- insert:') &&
      /^ {4}- id: mcp-fangcun$/m.test(dshA.snippet) &&
      /^ {6}name: '@deepseek-ai\/dsh-mcp-client'$/m.test(dshA.snippet),
      JSON.stringify(dshA.snippet.split('\n').slice(0, 4)))
    check('  卡009：howTo 点名 insert 语义与热加载（防止再改回裸行）',
      /insert/.test(dsh.howTo) && /静默跳过|不给任何提示/.test(dsh.howTo)
      && /热加载|无需重启/.test(dsh.howTo),
      dsh.howTo.slice(0, 120))
  }
  expect('claudecode', 'A', '"mcpServers"', '"fangcun"', '"command"', '"env"', 'ELECTRON_RUN_AS_NODE')
  expect('cursor', 'A', '"mcpServers"', '"fangcun"')
  expect('codex', 'A', '[mcp_servers.fangcun]', 'command = ')
  expect('opencode', 'A', '"mcp"', '"fangcun"', '"type": "local"', '"environment"', 'ELECTRON_RUN_AS_NODE')
  expect('hermes', 'A', 'mcp_servers:', '  fangcun:', 'env:', 'ELECTRON_RUN_AS_NODE')

  // Codex 下划线守卫（官方文档：mcp-servers / mcpservers 会被静默忽略）
  const codexSnippet = mod.buildMcpSnippet('codex', 'A').snippet
  check('Codex 不出现连字符/无分隔节名（必须 mcp_servers 下划线）',
    !codexSnippet.includes('[mcp-servers') && !codexSnippet.includes('[mcpservers'), codexSnippet)

  // 所有配置段必须带本机动态路径（不是占位符）。
  // JSON/YAML 序列化会把反斜杠转义成 \\，比较前把 snippet 里的 \\ 归一成单斜杠。
  const norm = (s) => s.replace(/\\\\/g, '\\')
  for (const tid of ids) {
    const r = mod.buildMcpSnippet(tid, 'A')
    if (!r.ok) continue
    check(`[${tid}] 配置段含本机真实入口路径`, norm(r.snippet).includes(entryA.command),
      norm(r.snippet).slice(0, 160))
    check(`[${tid}] 配置段带 env.ELECTRON_RUN_AS_NODE=1（否则方寸按 GUI 模式起 → GPU 崩 → 桥消失）`,
      r.snippet.includes('ELECTRON_RUN_AS_NODE'), r.snippet.slice(0, 160))
    check(`[${tid}] 配置段里的 args 指向包内桥脚本（不是已废弃的 dist/cli/tegula-mcp.js）`,
      norm(r.snippet).includes('bridge-standalone.js') && !r.snippet.includes('tegula-mcp.js'), r.snippet.slice(0, 160))
  }

  // ── ③ A 路线红线：无写外部文件能力 ──────────────────────────────
  const src = fs.readFileSync(path.join(DIST, 'services', 'mcpConnect.js'), 'utf-8')
  const writeCalls = ['writeFileSync', 'appendFileSync', 'renameSync', 'mkdirSync', 'copyFileSync']
    .filter(w => src.includes(w))
  check('★ 服务源码零写调用（A 路线：方寸不写任何外部应用的文件）',
    writeCalls.length === 0, writeCalls.join(','))

  // ── ④ 坏输入显式拒绝 ───────────────────────────────────────────
  const bad1 = mod.buildMcpSnippet('不存在的目标', 'A')
  check('未知目标 → ok:false 且有原因', bad1.ok === false && !!bad1.message, JSON.stringify(bad1))
  const bad2 = mod.buildMcpSnippet('dsh', 'Z')
  check('未知入口 → ok:false', bad2.ok === false && !!bad2.message, JSON.stringify(bad2))
  const bad3 = mod.buildMcpSnippet('dsh', '')
  check('空入口 → ok:false', bad3.ok === false, JSON.stringify(bad3))

  // ── 卡006（2026-10-03）：自装指令 —— A 路线第三渠道 ──────────────────
  const p1 = mod.buildSelfInstallPrompt('dsh', 'A')
  check('卡006a：自装指令生成成功（dsh × A）', p1.ok === true, p1.message)
  check('卡006b：含技能卡真实路径且指向 fangcun-bridge/SKILL.md',
    p1.ok && /源文件：.+fangcun-bridge[\\/]+SKILL\.md/.test(p1.prompt), p1.prompt.slice(0, 200))
  check('卡006c：含按格式生成的配置段（与 mcpSnippet 同源，取首行比对）',
    p1.ok && p1.prompt.includes(mod.buildMcpSnippet('dsh', 'A').snippet.split('\n')[0]))
  check('卡006d：含目标配置文件与自检步骤（装完自己验证再汇报）',
    p1.ok && p1.prompt.includes('目标配置文件') && p1.prompt.includes('自检') && p1.prompt.includes('汇报'))
  const pBad = mod.buildSelfInstallPrompt('不存在的目标', 'A')
  check('卡006e：未知目标 → ok:false 且有原因', pBad.ok === false && !!pBad.message, JSON.stringify(pBad))

  // ── 卡007（2026-10-03）：OpenCode“已检测到”误报 —— 两处检测都挂“能跑”门（源码守卫，机器无关）──
  const ocSrc = fs.readFileSync(path.join(DIST, '..', '..', 'src', 'main', 'services', 'mcpConnect.ts'), 'utf-8')
  const agSrc = fs.readFileSync(path.join(DIST, '..', '..', 'src', 'main', 'services', 'agents.ts'), 'utf-8')
  check('卡007：装卡区与 MCP 区的 OpenCode 检测都要求 opencode --version 能跑（不止看目录）',
    /runProbe: 'opencode --version'/.test(agSrc) && /cliRuns\(t\.runProbe\)/.test(agSrc) &&
    /cliRuns\('opencode --version'\)/.test(ocSrc),
    `agents=${/cliRuns\(t\.runProbe\)/.test(agSrc)} mcp=${/cliRuns\('opencode --version'\)/.test(ocSrc)}`)

  // ── 2026-11-06：Claude Code 误报（暮雨：“报 Claude Code 已接入，可本机根本没装、也没号”）──
  //
  // 真因：旧判据 `isDir(~/.claude)` —— 只要有个 skills/ 子目录就算"已安装"，而这台机器的
  // `.claude/skills/` 是别的工具往里塞的技能。下面用**真目录**造两种现场（反例优先）。
  {
    const probe = require(path.join(DIST, 'services', 'probe.js'))
    const fakeHome = path.join(TEST_ROOT, 'home')
    const skillsOnly = path.join(fakeHome, '.claude', 'skills', 'hyperframes')
    fs.mkdirSync(skillsOnly, { recursive: true })
    fs.writeFileSync(path.join(skillsOnly, 'SKILL.md'), '---\nname: hyperframes\n---\n', 'utf-8')

    const oldUP = process.env.USERPROFILE
    const oldHome = process.env.HOME
    process.env.USERPROFILE = fakeHome
    process.env.HOME = fakeHome
    try {
      const r1 = probe.probeClaudeCode({ skipCli: true })
      check('★ 反例：只有 ~/.claude/skills（技能落点目录）不许判成"装了 Claude Code"',
        r1.detected === false, JSON.stringify(r1))
      check('  反例：evidence 要讲清"只有 skills/"，而不是含糊一句"没检测到"',
        /只有 skills/.test(r1.evidence), r1.evidence)

      // 正向：用户级配置出现 ⇒ 才算装上（Claude Code 跑过一次会话就会写这个文件）
      const userCfg = path.join(fakeHome, '.claude.json')
      fs.writeFileSync(userCfg, '{}', 'utf-8')
      const r2 = probe.probeClaudeCode({ skipCli: true })
      check('★ 正向：出现 ~/.claude.json 才判"装了"', r2.detected === true && r2.evidence === userCfg,
        JSON.stringify(r2))
      fs.rmSync(userCfg)

      // 正向之二：settings.json（手工建目录不会带它）
      const settings = path.join(fakeHome, '.claude', 'settings.json')
      fs.writeFileSync(settings, '{}', 'utf-8')
      const r3 = probe.probeClaudeCode({ skipCli: true })
      check('  正向：~/.claude/settings.json 也算本体证据', r3.detected === true, JSON.stringify(r3))
      fs.rmSync(settings)
    } finally {
      if (oldUP === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = oldUP
      if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome
    }

    // 装卡区 / MCP 区必须共用这一份判据（源码守卫：两处都不许再出现 isDir('.claude') 式判据）
    check('★ 两处检测共用 probeClaudeCode（禁再各写一份 isDir(~/.claude)）',
      /probeClaudeCode\(\)/.test(agSrc) && /probeClaudeCode\(\)/.test(ocSrc) &&
      !/isDir\(dot\)\s*\|\|\s*isFile\(json\)/.test(ocSrc),
      `agents=${/probeClaudeCode\(\)/.test(agSrc)} mcp=${/probeClaudeCode\(\)/.test(ocSrc)}`)
  }

  // ── 2026-11-06：“方寸已接入”判据（DSH 专属插件在技能页毫无体现）──
  //
  // 两个反例必须先造出来：① 注释里写着 fangcun（本机 cordis.patch.yml 第 29 行就是）
  // 不算接入；② 落点不可知的目标（WorkBuddy）一律 undefined，不猜。
  {
    const probe = require(path.join(DIST, 'services', 'probe.js'))
    const cfg = path.join(TEST_ROOT, 'cordis.patch.yml')

    fs.writeFileSync(cfg, [
      '# fangcun (tegula) task-board bridge over the desktop app named pipe.',
      '- id: ui-chat',
      '  name: "@deepseek-ai/dsh-client-ui-chat"',
    ].join('\n'), 'utf-8')
    check('★ 反例：注释里写着 fangcun 不算"已接入"（插件行删了照样报绿就是假成功）',
      probe.fangcunConfigHit(cfg).linked === false, JSON.stringify(probe.fangcunConfigHit(cfg)))

    fs.appendFileSync(cfg, '\n- insert:\n    - id: mcp-fangcun\n      name: "@deepseek-ai/dsh-mcp-client"\n', 'utf-8')
    const hit = probe.fangcunConfigHit(cfg)
    check('★ 正向：真有 mcp-fangcun 条目才算接入，且要能说出命中哪一行',
      hit.linked === true && /mcp-fangcun/.test(hit.where), JSON.stringify(hit))

    const wbT = targets.find(t => t.id === 'workbuddy')
    check('★ 落点不可知的目标 linked 必须是 undefined（不猜、不假装知道）',
      wbT && wbT.linked === undefined, JSON.stringify(wbT && wbT.linked))
    const dshT = targets.find(t => t.id === 'dsh')
    check('★ 有 configPath 的目标必须给出 linked（true/false 而不是 undefined）',
      dshT && typeof dshT.linked === 'boolean', JSON.stringify(dshT && dshT.linked))
  }

  // ── 清理 ───────────────────────────────────────────────────────
  console.log(`\n通过 ${pass} / 失败 ${fail}`)
  if (fail) {
    console.log('失败项：')
    for (const f of failures) console.log('  - ' + f)
  }
  console.log(`RESULT ${pass} / ${fail}`)
  process.exit(fail ? 1 : 0)
}

main()
