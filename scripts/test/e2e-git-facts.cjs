#!/usr/bin/env node
/**
 * 代码事实 `git_facts`（2026-12-14 · 卡 `1213-方寸还在丢东西--记不住项目司-e2df34de`）。
 *
 * 由来：司天两小时 62,038,660 token 的事故 —— 卡上写着“已修”，磁盘上却是**未提交重写**，
 * 接手者顺着它做错方向。方寸此前没有任何一个口能回答“HEAD 是哪版、工作区脏不脏”。
 *
 * 本套件钉三件事：
 *   ① 工具在表里，且**读得对**：HEAD 全文 / 短 sha / 最后提交标题 / 脏文件数 / 最后提交改了几个文件；
 *   ② **读不到就说读不到**：没登记 repo / 不是 git → `ok:false` + 原因，且 `dirtyCount === -1`
 *      （0 是“工作区干净”的断言，把读不到写成 0 正是这张卡要修的那种谎）；
 *   ③ 只读（源码守卫：case 里不许出现写入函数）。
 *
 * ⚠ 真跑编译产物 dist/main，临时数据根 + 临时 git 仓库，不碰真实 task-data / 任何真实仓库。
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const TMP = mkTmp('git-facts-')
const DATA = path.join(TMP, 'data')
const WORK = path.join(TMP, 'work-repo')
// ⚠ “不是 git 仓库”的夹具必须放在**任何仓库之外**：`git -C <子目录> rev-parse`
//   会一路找到外层仓库（`e2e-preflight-project.cjs` 踩过同一条）。`.test-tmp/`
//   在本仓库里，所以这里用系统临时目录 —— 不建文件，用完即弃。
const NOGIT = os.tmpdir()
fs.mkdirSync(path.join(DATA, 'task-data', 'plans'), { recursive: true })
fs.mkdirSync(path.join(DATA, 'policies'), { recursive: true })
fs.mkdirSync(WORK, { recursive: true })

// 环境自检：临时目录若本身在某个仓库里，“不是 git”这一组会假绿 —— 宁可直接报环境问题。
try {
  const inside = execFileSync('git', ['-C', NOGIT, 'rev-parse', '--is-inside-work-tree'], {
    encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true,
  }).trim()
  if (inside === 'true') {
    console.log('FAIL  环境问题：系统临时目录 ' + NOGIT + ' 在某个 git 仓库里，无法构造“不是 git 仓库”的负例')
    console.log('RESULT 0 / 1')
    process.exit(1)
  }
} catch { /* 非 0 = 不在仓库里，正是我们要的 */ }

const git = (args, cwd = WORK) => execFileSync('git', ['-C', cwd, ...args], {
  encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
}).trim()

// 临时仓库：两个已提交文件 + 两条已提交历史（判“最后提交改了几个文件”才有对照）
git(['init', '-q'])
git(['config', 'user.email', 'e2e@example.com'])
git(['config', 'user.name', 'e2e'])
fs.writeFileSync(path.join(WORK, 'a.js'), 'export const a = 1\n', 'utf-8')
fs.writeFileSync(path.join(WORK, 'b.js'), 'export const b = 1\n', 'utf-8')
git(['add', '.'])
git(['commit', '-q', '-m', 'feat: baseline'])
const EXPECT_HEAD = git(['rev-parse', 'HEAD'])
const EXPECT_SHORT = EXPECT_HEAD.slice(0, 7)

// 工作区：改 2 个已跟踪文件 + 加 1 个未跟踪 → 脏 3 行
fs.writeFileSync(path.join(WORK, 'a.js'), 'export const a = 2\n', 'utf-8')
fs.writeFileSync(path.join(WORK, 'b.js'), 'export const b = 2\n', 'utf-8')
fs.writeFileSync(path.join(WORK, 'c.new.js'), '// uncommitted rewrite\n', 'utf-8')

const fwd = (p) => p.replace(/\\/g, '/')
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members: []',
  'projects:',
  '  - id: demo',
  '    name: 有 git 的项目',
  `    repo: ${fwd(WORK)}`,
  '  - id: demo-nogit',
  '    name: 有目录但不是 git 的项目',
  `    repo: ${fwd(NOGIT)}`,
  '  - id: demo-norepo',
  '    name: 没登记工作目录的项目',
  'released: []',
  '',
].join('\n'), 'utf-8')

const DRIVER = `
const D = ${JSON.stringify(path.join(REPO, 'desktop'))}
const EXPECT = { head: ${JSON.stringify(EXPECT_HEAD)}, short: ${JSON.stringify(EXPECT_SHORT)} }
const out = []
const check = (name, cond, detail) => out.push({ name, pass: !!cond, detail: String(detail || '').slice(0, 300) })
const fs = require('fs')

const tools = require(D + '/dist/main/mcp/tools.js')
const data = require(D + '/dist/main/data/index.js')
data.setDataDir(${JSON.stringify(DATA)})
const handler = require(D + '/dist/main/mcp/handler.js')

const callRaw = (name, args) => tools.handleMCPToolCall(name, args || {})
const call = async (name, args) => {
  const r = await callRaw(name, args || {})
  const txt = r && r.content && r.content[0] && r.content[0].text
  try { return JSON.parse(txt) } catch (e) { return { __raw: txt } }
}
const names = (tools.MCP_TOOLS || []).map((t) => t.name)

;(async () => {
  // ── ① 工具表 ───────────────────────────────────────────────────────
  check('★★ 工具表里有 git_facts（只读代码事实口）', names.includes('git_facts'), names.join(','))

  // ── ② 读得对 ──────────────────────────────────────────────────────
  const f = await call('git_facts', { project: 'demo' })
  check('★★ git_facts 能读出 HEAD 全文（与 git rev-parse HEAD 逐字一致）',
    f.ok === true && f.head === EXPECT.head, JSON.stringify({ ok: f.ok, head: f.head, expect: EXPECT.head }))
  check('★★ 短 sha 是全文的前 7 位（给人一眼对上 git log）',
    f.headShort === EXPECT.short, JSON.stringify({ headShort: f.headShort, expect: EXPECT.short }))
  check('★★ 最后提交标题读得到（不是空字符串）',
    f.subject === 'feat: baseline', JSON.stringify({ subject: f.subject }))
  check('★ 最后提交改了几个文件（2 个）', f.lastCommitFiles === 2, JSON.stringify({ n: f.lastCommitFiles }))
  check('★★★ 工作区脏文件数 = 3（2 改 + 1 未跟踪；这是司天事故那一格）',
    f.dirtyCount === 3, JSON.stringify({ n: f.dirtyCount }))
  check('★★ 已跟踪改动与未跟踪分开报（司天 553 条脏全是未跟踪构建产物，只报总数会误判成“整仓没提交”）',
    f.dirtyModified === 2 && f.dirtyUntracked === 1,
    JSON.stringify({ modified: f.dirtyModified, untracked: f.dirtyUntracked }))
  check('★ 脏文件样本带路径（给人认得出是什么）',
    Array.isArray(f.dirtySample) && f.dirtySample.length === 3
    && f.dirtySample.some((x) => x.includes('a.js')) && f.dirtySample.some((x) => x.includes('c.new.js')),
    JSON.stringify(f.dirtySample))
  check('★ 分支读得到且不是 detached HEAD（HEAD 不是分支名）',
    !!f.branch && f.branch !== 'HEAD', JSON.stringify({ branch: f.branch }))
  check('★★ 返回体声明只读（不 checkout / 不 stash）',
    /只读/.test(String(f.readOnly || '')), String(f.readOnly || ''))
  check('★ 项目没提交时也要有 committedAt（时间戳不是空）',
    !!f.committedAt, JSON.stringify({ at: f.committedAt }))

  // ── ③ 读不到就说读不到，绝不回 0 ───────────────────────────────────
  const nr = await call('git_facts', { project: 'demo-norepo' })
  check('★★★ 没登记 repo → ok:false（不是“干净”）', nr.ok === false, JSON.stringify(nr))
  check('★★★ 没登记 repo → dirtyCount = -1（把“读不到”写成 0 就是撒谎）',
    nr.dirtyCount === -1, JSON.stringify({ n: nr.dirtyCount }))
  check('★★ 没登记 repo → 两个分项也是 -1（不许一半编 0）',
    nr.dirtyModified === -1 && nr.dirtyUntracked === -1,
    JSON.stringify({ modified: nr.dirtyModified, untracked: nr.dirtyUntracked }))
  check('★ 原因点名“没登记工作目录”', /没登记/.test(String(nr.reason || '')), String(nr.reason || ''))

  const ng = await call('git_facts', { project: 'demo-nogit' })
  check('★★★ 不是 git 仓库 → ok:false + 原因',
    ng.ok === false && /不是 git/.test(String(ng.reason || '')), JSON.stringify({ ok: ng.ok, reason: ng.reason }))
  check('★★★ 不是 git 仓库 → dirtyCount 仍为 -1（不回 0）', ng.dirtyCount === -1, JSON.stringify({ n: ng.dirtyCount }))

  const bad = await callRaw('git_facts', {})
  check('  不给 project 直接报错（不猜一个默认项目）', bad && bad.isError === true)

  // ── ④ 协议层：tools/call 必须真的 await 这个异步工具 ────────────────
  // handleMCPToolCall 不是 async，只靠返回 thenable；handler 里那条分支若不认，
  // 回包里会是一坨序列化残渣 —— 真机上等于工具永远拿不到结果。
  const resp = await handler.handleMCPRequest({
    jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'git_facts', arguments: { project: 'demo' } },
  })
  let proto = null
  try { proto = JSON.parse(resp.result.content[0].text) } catch (e) { /* 留 null，下面判失败 */ }
  check('★★★ 协议层 tools/call 能 await 异步工具（handler 的 thenable 分支真的通）',
    proto && proto.ok === true && proto.head === EXPECT.head,
    JSON.stringify(resp && resp.result && resp.result.content && resp.result.content[0] && resp.result.content[0].text || resp).slice(0, 200))

  // ── ④ 源码守卫：只读口不许长出写能力 ─────────────────────────────────
  const src = fs.readFileSync(D + '/src/main/mcp/tools.ts', 'utf-8')
  const i = src.indexOf("case 'git_facts':")
  const j = src.indexOf("case '", i + 6)
  const body = i < 0 ? '' : src.slice(i, j < 0 ? src.length : j)
  const WRITE_FNS = ['writeFileSync', 'appendFileSync', 'rmSync', 'unlinkSync', 'renameSync', 'copyFileSync', 'atomicWrite']
  const hit = WRITE_FNS.filter((fn) => body.indexOf(fn) >= 0)
  check('★★ 源码守卫：git_facts 里没有任何写入函数',
    body.length > 0 && hit.length === 0, hit.join(',') || 'clean')
  // 服务层同理：只许 runGit 读，不许 fs 写
  const svc = fs.readFileSync(D + '/src/main/services/gitFacts.ts', 'utf-8')
  const SVC_WRITES = ['writeFileSync', 'appendFileSync', 'rmSync', 'unlinkSync', 'renameSync', 'mkdirSync', 'createWriteStream']
  const svcHit = SVC_WRITES.filter((fn) => svc.indexOf(fn) >= 0)
  check('★★ 源码守卫：gitFacts 服务只读（没有 fs 写调用）', svcHit.length === 0, svcHit.join(',') || 'clean')

  console.log(JSON.stringify(out))
})().catch((e) => {
  console.log(JSON.stringify([{ name: '驱动脚本自身跑不起来', pass: false, detail: String(e && e.stack || e).slice(0, 500) }]))
})
`

const { spawnSync } = require('child_process')
const driverPath = path.join(TMP, 'driver.cjs')
fs.writeFileSync(driverPath, DRIVER, 'utf-8')
const r = spawnSync(process.execPath, [driverPath], { encoding: 'utf-8', timeout: 120000 })
const line = String(r.stdout || '').trim().split('\n').filter(Boolean).pop() || ''
let rows = []
try { rows = JSON.parse(line) } catch {
  console.log('FAIL  git_facts 套件自身跑不起来:', (r.stderr || '').slice(0, 600), (r.stdout || '').slice(0, 300))
  console.log('RESULT 0 / 1')
  process.exit(1)
}
let pass = 0
let fail = 0
for (const row of rows) {
  if (row.pass) { pass++; console.log('PASS  ' + row.name) }
  else { fail++; console.log('FAIL  ' + row.name + '  → ' + row.detail) }
}
console.log('')
console.log('RESULT ' + pass + ' / ' + fail)
process.exit(fail ? 1 : 0)
