#!/usr/bin/env node
/**
 * 单实例锁 e2e（2026-12-14 · 事故《方寸双 main + MCP 管道不重绑》第 2 条）
 *
 * 钉住的事故形态（2026-12-14 09:31 现场，见 app 日志）：
 *   第二个实例拿到 !gotLock，打了“已有方寸实例在运行，本次启动退出”，
 *   **却没有退出** —— 88ms 后又写了“主进程自证 / MCP 服务 已启动 / 全部子系统启动流程结束”，
 *   并把 \\.\pipe\tegula-mcp 撞成 EADDRINUSE。结果：进程表两个 main，管道归先到的那个，
 *   等它一退，窗口还在的那个永远连不上（用户看到的就是“方寸开着，agent 说没在运行”）。
 *
 * 本用例起**两份真 Electron**（独立 userData + 独立管道，不碰用户正在跑的方寸）：
 *   ① A 正常起来（日志出现“全部子系统启动流程结束”）；
 *   ② 起 B —— 它必须**自己**退出（退出码 0），日志里有“已有方寸实例在运行”；
 *   ③ 日志里“全部子系统启动流程结束”“MCP 服务已监听”各只有 1 条（B 没有起第二套子系统/没撞管道）；
 *   ④ B 退出后，A 的管道仍能完成 initialize（A 还是管道主人，B 没抢走）。
 *
 * 用法：node scripts/test/e2e-single-instance.cjs
 */
const path = require('path')
const fs = require('fs')
const net = require('net')
const { spawn, spawnSync } = require('child_process')
const { mkTmpPath } = require('./_tmp.cjs')

const ROOT = path.resolve(__dirname, '..', '..')
const DESKTOP = path.join(ROOT, 'desktop')
const ELECTRON = path.join(DESKTOP, 'node_modules', 'electron', 'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron')
const INDEX_SRC = path.join(DESKTOP, 'src', 'index.ts')

if (!fs.existsSync(ELECTRON)) {
  console.log('FAIL  找不到 electron 可执行文件：' + ELECTRON)
  process.exit(1)
}
if (!fs.existsSync(path.join(DESKTOP, 'dist', 'boot.js'))) {
  console.log('FAIL  找不到构建产物 desktop/dist/boot.js —— 请先 npm run build')
  process.exit(1)
}

// ── 夹具：独立 userData + 独立数据根 + 独立管道（与 FC_MCP_PIPE 同一套隔离思路）──
const STAMP = Date.now()
const TMP = mkTmpPath('fc-single-instance-')
const USERDATA = path.join(TMP, 'userdata')
const DATADIR = path.join(TMP, 'data')
const PIPE = process.platform === 'win32'
  ? '\\\\.\\pipe\\fc-single-' + STAMP
  : path.join(TMP, 'fc-single.sock')

fs.mkdirSync(USERDATA, { recursive: true })
fs.mkdirSync(path.join(DATADIR, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(DATADIR, 'registry.yaml'),
  'members:\n  - human\n\nprojects: []\n', 'utf-8')
// 数据根优先读 userData/data-dir.json（data/index.ts 的显式选择分支）：
// 不写这份，cwd=desktop 的探测链会一路走到真仓库根，测试就变成在用户数据上跑。
fs.writeFileSync(path.join(USERDATA, 'data-dir.json'),
  JSON.stringify({ dir: DATADIR, savedAt: new Date().toISOString() }, null, 2), 'utf-8')

const pad2 = (n) => String(n).padStart(2, '0')
const now = new Date()
const LOG = path.join(USERDATA, 'logs',
  `fangcun-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}.log`)

const env = {
  ...process.env,
  FC_TEST_USERDATA: USERDATA,
  FC_TEST_LOG_DIR: path.join(USERDATA, 'logs'), // 见 appLog.getLogDir 的注释：导入期日志也要进夹具
  FC_MCP_PIPE: PIPE,
  FC_E2E_RENDERER: '1', // 窗口隐藏：测试不该在用户桌面上弹出窗口
  ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
}
// 本机开发 shell 常带这个变量；带着它 electron.exe 会退化成纯 node（不跑主进程）
delete env.ELECTRON_RUN_AS_NODE

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('FAIL  ' + name + (detail ? '   → ' + detail : '')) }
  return !!cond
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function readLog() {
  try { return fs.readFileSync(LOG, 'utf-8') } catch { return '' }
}
const countOf = (text, needle) => {
  if (!needle) return 0
  let n = 0
  let i = text.indexOf(needle)
  while (i >= 0) { n++; i = text.indexOf(needle, i + needle.length) }
  return n
}

async function waitFor(fn, ms, step = 200) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    if (fn()) return true
    await sleep(step)
  }
  return false
}

function launch(tag) {
  const st = { tag, child: null, out: '', err: '', exited: false, code: null, signal: null, tookMs: -1, at: Date.now() }
  const child = spawn(ELECTRON, ['--no-sandbox', '--disable-gpu', DESKTOP], {
    cwd: DESKTOP,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
    windowsHide: true, // 2026-11-25：无控制台的父进程下会闪黑窗
  })
  st.child = child
  child.stdout.on('data', (d) => { st.out += d.toString('utf-8') })
  child.stderr.on('data', (d) => { st.err += d.toString('utf-8') })
  child.on('exit', (code, signal) => {
    st.exited = true
    st.code = code
    st.signal = signal
    st.tookMs = Date.now() - st.at
  })
  return st
}

/** 进程状态的简短诊断串（失败时用；不刷屏） */
function note(st) {
  const tail = (st.err || st.out).trim().split('\n').slice(-3).join(' | ')
  return `exited=${st.exited} code=${st.code} signal=${st.signal} pid=${st.child && st.child.pid}` + (tail ? ' tail=' + tail.slice(0, 300) : '')
}

function killTree(pid) {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      try { process.kill(pid, 'SIGKILL') } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

/** 连一次管道、发 initialize、读回 protocolVersion（失败就抛） */
function handshake(pipe, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(pipe)
    let buf = ''
    const timer = setTimeout(() => { try { sock.destroy() } catch { } reject(new Error('握手超时')) }, timeoutMs)
    const done = (err, val) => { clearTimeout(timer); try { sock.destroy() } catch { } err ? reject(err) : resolve(val) }
    sock.once('error', (e) => done(e))
    sock.setEncoding('utf-8')
    sock.on('connect', () => {
      sock.write(JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'single-instance-e2e' } },
      }) + '\n')
    })
    sock.on('data', (chunk) => {
      buf += chunk
      const i = buf.indexOf('\n')
      if (i < 0) return
      try {
        const msg = JSON.parse(buf.slice(0, i))
        if (msg && msg.result && msg.result.protocolVersion) done(null, msg.result.protocolVersion)
        else done(new Error('回包形状不对: ' + buf.slice(0, i)))
      } catch (e) { done(e) }
    })
  })
}

/** 从日志里抠出所有“方寸启动”那一行的 pid（detail 是下一行的 JSON） */
function bootPids(text) {
  const lines = text.split('\n')
  const out = []
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].includes('方寸启动')) continue
    const m = /"pid":\s*(\d+)/.exec(lines[i + 1] || '')
    if (m) out.push(Number(m[1]))
  }
  return out
}

async function main() {
  console.log('== 单实例锁 e2e ==')
  console.log('electron:', ELECTRON)
  console.log('userdata:', USERDATA)
  console.log('log     :', LOG)
  console.log('pipe    :', PIPE)

  let a = null
  let b = null
  try {
    // ① 第一个实例正常起来
    a = launch('A')
    const upA = await waitFor(() => /全部子系统启动流程结束/.test(readLog()), 45000, 300)
    check('第一个实例正常启动（日志出现“全部子系统启动流程结束”）', upA && !a.exited, note(a))
    if (!upA) throw new Error('第一个实例没起来，后续断言没有意义')

    // ② 第二个实例：必须**自己**退出
    b = launch('B')
    const exited = await waitFor(() => b.exited, 12000, 100)
    check('★ 第二个实例在 12 秒内自己退出（不是被脚本杀掉），退出码 0',
      exited && !b.signal && b.code === 0,
      note(b) + ' 用时=' + b.tookMs + 'ms')
    if (!exited) { killTree(b.child.pid); await sleep(300) }

    const log = readLog()

    // ③ 它确实走了“已有实例在运行”的分支，且没再起一套子系统
    check('第二个实例走到了单实例锁分支（日志有“已有方寸实例在运行”）',
      /已有方寸实例在运行/.test(log))
    check('★ 没有再起一套子系统（“全部子系统启动流程结束”只有 1 条）',
      countOf(log, '全部子系统启动流程结束') === 1,
      '实际 ' + countOf(log, '全部子系统启动流程结束') + ' 条')
    check('★ 没有去撞 MCP 管道（“MCP 服务已监听”只有 1 条）',
      countOf(log, 'MCP 服务已监听') === 1,
      '实际 ' + countOf(log, 'MCP 服务已监听') + ' 条')
    const pids = bootPids(log)
    check('两个实例的启动记录都在（pid 与第二个进程对得上）',
      pids.length === 2 && b.child && pids.includes(b.child.pid),
      '日志里的 pid=' + JSON.stringify(pids) + ' / B 的 pid=' + (b.child && b.child.pid))

    // ④ 第二个退出后，第一个还是管道主人
    let pv = ''
    try { pv = await handshake(PIPE, 3000) } catch (e) { pv = '' }
    check('★ 第二个实例退出后，第一个实例的管道仍能完成 initialize',
      !!pv, pv || '连不上（管道被抢走或服务没了）')
    check('第一个实例还活着（没被第二个带崩）', !a.exited, note(a))

    // ⑤ 源码守卫：别再退回“只 app.quit()”
    let src = ''
    try { src = fs.readFileSync(INDEX_SRC, 'utf-8').replace(/\r\n/g, '\n') } catch { /* 下面会红 */ }
    const lockBlock = (src.match(/if \(!gotLock\) \{[\s\S]{0,4000}?\n\} else \{/) || [''])[0]
    check('源码守卫：没拿到锁的分支里有硬退出 app.exit(0)',
      /app\.exit\(0\)/.test(lockBlock), lockBlock.slice(0, 160))
    check('源码守卫：启动链收进 whenReadyIfLocked（没锁的进程不注册窗口/子系统）',
      /function whenReadyIfLocked/.test(src) && /whenReadyIfLocked\(\(\) => \{/.test(src))
  } finally {
    if (b && !b.exited && b.child) killTree(b.child.pid)
    if (a && !a.exited && a.child) killTree(a.child.pid)
    await sleep(500)
  }

  console.log('\nRESULT ' + pass + ' / ' + (pass + fail))
  if (fail) {
    console.log('失败项：')
    for (const f of failures) console.log('  · ' + f)
  }
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  console.error('EXCEPTION', e && e.stack ? e.stack : e)
  process.exit(2)
})
