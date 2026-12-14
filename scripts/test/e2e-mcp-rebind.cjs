#!/usr/bin/env node
/**
 * MCP 管道自动重绑 e2e（2026-12-14 · 卡《事故 · 方寸双 main + MCP 管道不重绑》）
 *
 * 钉住的事故形态：Windows 命名管道先占先得 —— 另一个方寸实例（或没退干净的 main）
 * 占着 \\.\pipe\tegula-mcp 时，本实例 listen 会 EADDRINUSE；旧代码**只写一行日志就结束**，
 * 等占管道的实例退出、管道消失后，本实例也不会再去 listen ——
 * 用户看到的就是“方寸窗口一直开着，agent 却说没在运行”。
 *
 * 本用例：先占住管道 → 起服务 → 释放管道 → 断言**不重启**就能自动接上并完成 initialize。
 */
const path = require('path')
const net = require('net')
const Module = require('module')
const { mkTmpPath } = require('./_tmp.cjs')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-mcp-rebind-')
process.env.FC_TEST_USERDATA = TEST_ROOT
const PIPE = process.platform === 'win32'
  ? '\\\\.\\pipe\\fc-rebind-' + Date.now()
  : path.join(TEST_ROOT, 'fc-mcp-rebind.sock')
process.env.FC_MCP_PIPE = PIPE

const DIST = path.resolve(__dirname, '../../desktop/dist/main')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
  return !!cond
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function listen(server, pipe) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(pipe, () => { server.removeListener('error', reject); resolve() })
  })
}
function closeServer(server) {
  return new Promise((resolve) => { try { server.close(() => resolve()) } catch { resolve() } })
}

/** 连一次管道、发 initialize、读一行回包；失败就抛 */
function handshake(pipe, timeoutMs = 2500) {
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
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'rebind-e2e' } },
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

async function main() {
  console.log('== MCP 管道自动重绑 e2e ==')
  const ss = require(path.join(DIST, 'mcp', 'socket-server.js'))

  // ① 先把管道占住（模拟“另一个方寸实例还在跑”）
  const blocker = net.createServer((s) => s.destroy())
  await listen(blocker, PIPE)
  check('① 夹具：管道被占用（第三方占着 ' + PIPE + '）', true)

  // ② 起服务：它必须绑不上，但**不许崩**，也不许直接放弃
  ss.startMCPServer()
  await sleep(1500)
  let duringOk = true
  try { await handshake(PIPE, 800) } catch { duringOk = false }
  check('② 被占用期间连接打不通（说明此时确实没绑上，不是假绿）', duringOk === false, duringOk ? '反而通了' : '')

  // ③ 释放管道 —— 旧代码在这里就永远死了
  await closeServer(blocker)
  const t0 = Date.now()
  let ok = false
  let detail = ''
  while (Date.now() - t0 < 15000) {
    try {
      const v = await handshake(PIPE, 1200)
      ok = true
      detail = 'protocolVersion=' + v
      break
    } catch (e) {
      detail = String((e && e.message) || e)
      await sleep(300)
    }
  }
  check('★★ 释放后**不重启**就自动重绑，并能完成 initialize', ok, detail + ' / 用时 ' + (Date.now() - t0) + 'ms')

  ss.stopMCPServer()
  await sleep(200)
  let afterStop = true
  try { await handshake(PIPE, 800) } catch { afterStop = false }
  check('③ stopMCPServer 之后管道不再接受连接（停得干净）', afterStop === false, afterStop ? '还可以连' : '')

  console.log('\nRESULT ' + pass + ' / ' + fail)
  if (fail) { console.log('失败项：'); for (const f of failures) console.log('  · ' + f) }
  process.exit(fail ? 1 : 0)
}

main().catch((e) => { console.error('EXCEPTION', e); process.exit(2) })
