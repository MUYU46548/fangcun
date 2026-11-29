#!/usr/bin/env node
/**
 * 开工前安全闸 · 接进派工流程（2026-11-29 · 卡 真实项目开工前安全闸）
 *
 * 判据不是“脚本存在”，而是**派单流程自己会跑它**：
 *   ① 真项目 `work` 派单前自动检查；工作区脏 / detached HEAD / 不是 git → **一个派单文件都不写**；
 *   ② 用户明确确认“要一起改”才允许带脏工作区重发（allowDirty）；
 *   ③ detached HEAD / 不是 git 这两类**不因 allowDirty 放行**（改坏了没法回滚）；
 *   ④ `plan` 是只读规划，不因此被拦；没登记仓库的项目也照常派；
 *   ⑤ 与 `scripts/preflight-project.cjs` 在同一批仓库上给同一个结论（两份实现不许分叉）。
 *
 * 全临时数据根 + 临时 git 仓库，不碰真项目、不碰真派单目录。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const TMP = mkTmp('fc-preflight-gate-')

// 签名密钥落到临时文件（与 e2e-dispatch-contract 同一套，别碰真 userData）
process.env.FC_DISPATCH_SECRET_PATH = path.join(TMP, 'dispatch-secret')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], {
  encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
}).trim()

function makeRepo(name) {
  const dir = path.join(TMP, name)
  fs.mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q'])
  git(dir, ['config', 'user.email', 'e2e@example.invalid'])
  git(dir, ['config', 'user.name', 'e2e'])
  fs.writeFileSync(path.join(dir, 'a.md'), 'a\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-qm', 'init'])
  return dir
}

console.log('== 开工前安全闸 · 接进派工流程 ==')
const cpPath = path.join(DIST, 'services', 'contextPack.js')
check('★★ 编译产物在（先跑 build）', fs.existsSync(cpPath), cpPath)
if (!fs.existsSync(cpPath)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}

// 临时数据根：task-data 标记 + registry（五个项目覆盖五种情形）
fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
const clean = makeRepo('repo-clean')
const dirty = makeRepo('repo-dirty')
const detached = makeRepo('repo-detached')
// ⚠ “不是 git”的目录必须在任何仓库之外：.test-tmp 在 fangcun 仓库内部，
// `git rev-parse` 会找到外层仓库，判成“在别的 git root 内”，不是“不是 git”。
const notGit = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-preflight-nongit-'))
process.on('exit', () => { try { fs.rmSync(notGit, { recursive: true, force: true }) } catch { /* 系统临时目录 */ } })
fs.writeFileSync(path.join(dirty, 'b.md'), 'b\n')          // 未提交
git(detached, ['checkout', '-q', '--detach'])              // detached HEAD
fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
  'projects:',
  '  - id: p-clean', '    name: 干净项目', `    repo: ${JSON.stringify(clean)}`,
  '  - id: p-dirty', '    name: 脏项目', `    repo: ${JSON.stringify(dirty)}`,
  '  - id: p-detached', '    name: detached 项目', `    repo: ${JSON.stringify(detached)}`,
  '  - id: p-nogit', '    name: 非 git 项目', `    repo: ${JSON.stringify(notGit)}`,
  '  - id: p-norepo', '    name: 纯台账项目',
  '', ].join('\n'), 'utf-8')

const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(TMP)
// 派单总闸打开、冷却 0、日上限 0、并发 1 —— 让测试只验安全闸本身
fs.mkdirSync(path.join(TMP, '.dispatch-dsh'), { recursive: true })
fs.writeFileSync(path.join(TMP, '.dispatch-dsh', 'dispatch-settings.json'), JSON.stringify({
  enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 1,
}), 'utf-8')

const cp = require(cpPath)
const { preflightProject } = require(path.join(DIST, 'services', 'preflightProject.js'))
const cli = require(path.join(REPO, 'scripts', 'preflight-project.cjs'))
const dispatchDir = path.join(TMP, '.dispatch-dsh')
const dispatchFiles = () => {
  try { return fs.readdirSync(dispatchDir).filter((n) => /^dispatch-.+\.md$/.test(n)) }
  catch { return [] }
}
const call = (pid, kind = 'work', opts) => cp.dispatchMessageToDsh(pid, kind, '', Date.now(), null, '', opts)

// ── ① 干净仓库：照常派单 ──────────────────────────────────────────────
const before = dispatchFiles().length
const okClean = call('p-clean')
check('★★ 干净仓库 → 派单成功、文件落盘',
  okClean.ok === true && !okClean.preflight && dispatchFiles().length === before + 1,
  JSON.stringify({ ok: okClean.ok, reason: okClean.reason, err: okClean.error }))

// ── ② 脏工作区：拦下，且**一个文件都不写** ────────────────────────────
const beforeDirty = dispatchFiles().length
const blocked = call('p-dirty')
check('★★ 脏工作区 → 派单被拦下（reason=preflight / code=dirty）',
  blocked.ok === false && blocked.reason === 'preflight' && blocked.preflight
  && blocked.preflight.code === 'dirty' && blocked.preflight.dirtyCount === 1,
  JSON.stringify({ ok: blocked.ok, reason: blocked.reason, pf: blocked.preflight }))
check('★★ 拦下时没有写任何派单文件（不是“写了再删”）',
  dispatchFiles().length === beforeDirty, `${beforeDirty} → ${dispatchFiles().length}`)
check('★ 错误说明带出未提交文件（人知道该清理什么）',
  /b\.md/.test(String(blocked.error || '')) && /未提交/.test(String(blocked.error || '')),
  blocked.error)

// ── ③ 用户确认后带 allowDirty 重发：放行，但仍如实说脏 ────────────────
const dirtyOk = call('p-dirty', 'work', { allowDirty: true })
check('★★ 用户确认“一起改” → allowDirty 放行，文件落盘',
  dirtyOk.ok === true && dispatchFiles().length === beforeDirty + 1,
  JSON.stringify({ ok: dirtyOk.ok, err: dirtyOk.error }))
const pfDirty = preflightProject(dirty, { allowDirty: true })
check('★ 放行时仍如实报脏（不是把脏说成干净）',
  pfDirty.ok === true && pfDirty.dirtyCount === 1 && /1 个未提交/.test(pfDirty.reason), pfDirty.reason)

// ── ④ detached HEAD / 非 git：allowDirty 也不放行 ─────────────────────
const beforeHard = dispatchFiles().length
const det = call('p-detached')
check('★★ detached HEAD → 拦下', det.ok === false && det.preflight
  && det.preflight.code === 'detached', JSON.stringify(det.preflight))
const detAllow = call('p-detached', 'work', { allowDirty: true })
check('★★ detached HEAD 即使 allowDirty 也不放行（改坏了没法回滚）',
  detAllow.ok === false && detAllow.preflight && detAllow.preflight.code === 'detached',
  JSON.stringify(detAllow.preflight))
const nogit = call('p-nogit')
check('★★ 不是 git 仓库 → 拦下', nogit.ok === false && nogit.preflight
  && nogit.preflight.code === 'not-git', JSON.stringify(nogit.preflight))
check('★ 硬拦的三次都没写文件', dispatchFiles().length === beforeHard,
  `${beforeHard} → ${dispatchFiles().length}`)

// ── ⑤ 不误伤：没登记仓库 / 规划派单 ────────────────────────────────────
const norepo = call('p-norepo')
check('★★ 没登记仓库的项目照常派（没有东西可扫，不误伤）',
  norepo.ok === true && dispatchFiles().length === beforeHard + 1,
  JSON.stringify({ ok: norepo.ok, err: norepo.error }))
const planDirty = call('p-dirty', 'plan')
check('★★ 规划派单（只读）不因工作区脏被拦',
  planDirty.ok === true, JSON.stringify({ ok: planDirty.ok, err: planDirty.error }))

// ── ⑥ 与 CLI 脚本同一口径（两份实现不许分叉）─────────────────────────
for (const [name, dir] of [['干净', clean], ['脏', dirty], ['detached', detached], ['非 git', notGit]]) {
  const a = preflightProject(dir)
  const b = cli.preflight(dir)
  check(`★ 与 preflight-project.cjs 同结论：${name}`,
    a.ok === b.ok && a.dirtyCount === b.dirty.length,
    `TS=${JSON.stringify({ ok: a.ok, code: a.code })} CLI=${JSON.stringify({ ok: b.ok, reason: b.reason })}`)
}
const aAllow = preflightProject(dirty, { allowDirty: true })
const bAllow = cli.preflight(dirty, { allowDirty: true })
check('★ 与 CLI 同结论：脏工作区 allowDirty',
  aAllow.ok === bAllow.ok && aAllow.ok === true, `TS=${aAllow.ok} CLI=${bAllow.ok}`)

// ── ⑦ 界面接线（源码守卫）：拦下后必须能确认“一起改”再重发 ─────────────
{
  const app = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf-8')
  check('★★ 界面有脏工作区确认（不放行 detached / 非 git）',
    /function confirmDirtyDispatch/.test(app) && /pf\.code !== 'dirty'/.test(app))
  check('★★ 确认后带 allowDirty 重发（不是只弹一句错误）',
    /send\(true\)/.test(app) && /sendLog\(true\)/.test(app) && /\{ allowDirty: true \}/.test(app))
  const preload = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf-8')
  check('★★ 预加载层把 allowDirty 传下去（界面传了、通道丢了也白搭）',
    /dispatchDsh:.*allowDirty/s.test(preload) && /dispatchMessageDsh:.*allowDirty/s.test(preload))
}

// ── ⑧ 只读：检查不改项目文件 ─────────────────────────────────────────
const headBefore = git(dirty, ['rev-parse', 'HEAD'])
preflightProject(dirty); preflightProject(dirty, { allowDirty: true })
check('★ 只读：反复检查后仓库 HEAD 与文件都没变',
  git(dirty, ['rev-parse', 'HEAD']) === headBefore
  && fs.readFileSync(path.join(dirty, 'a.md'), 'utf-8') === 'a\n'
  && fs.existsSync(path.join(dirty, 'b.md')))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
