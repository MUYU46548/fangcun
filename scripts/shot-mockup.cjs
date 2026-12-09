/* 用 CDP 给 HTML 小样出真截图（不装依赖，走 Edge 远程调试） */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

const CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
]

function findBrowser() {
  for (const p of CANDIDATES) if (fs.existsSync(p)) return p
  return null
}

const get = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let s = ''; r.on('data', (c) => s += c); r.on('end', () => res(s)) }).on('error', rej)
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const exe = findBrowser()
  if (!exe) { console.log('NO BROWSER'); process.exit(1) }
  const src = process.argv[2]
  const out = process.argv[3]
  const port = 9800 + Math.floor(Math.random() * 200)
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-shot-'))
  const proc = spawn(exe, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--window-size=1100,900', '--hide-scrollbars', '--no-first-run', 'about:blank',
  ], { stdio: 'ignore' })

  let targets = null
  for (let i = 0; i < 40; i++) {
    await sleep(250)
    try { targets = JSON.parse(await get(`http://127.0.0.1:${port}/json/list`)) ; if (targets.length) break } catch {}
  }
  if (!targets || !targets.length) { proc.kill(); console.log('NO TARGET'); process.exit(1) }

  const page = targets.find((t) => t.type === 'page') || targets[0]
  const WebSocket = require('node:http')
  // 极简 WS 客户端（不引依赖，用 http upgrade 手搓）
  const net = require('node:net')
  const crypto = require('node:crypto')
  const u = new URL(page.webSocketDebuggerUrl)
  const key = crypto.randomBytes(16).toString('base64')
  const sock = net.connect(Number(u.port), u.hostname, () => {
    sock.write(`GET ${u.pathname} HTTP/1.1\r\nHost: ${u.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`)
  })

  let buf = Buffer.alloc(0)
  let handshook = false
  const waiters = new Map()
  let msgId = 0

  function send(method, params) {
    const id = ++msgId
    const payload = Buffer.from(JSON.stringify({ id, method, params }))
    const len = payload.length
    let header
    if (len < 126) header = Buffer.from([0x81, 0x80 | len])
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2) }
    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2) }
    const mask = crypto.randomBytes(4)
    const masked = Buffer.alloc(len)
    for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i % 4]
    sock.write(Buffer.concat([header, mask, masked]))
    return new Promise((res) => waiters.set(id, res))
  }

  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    if (!handshook) {
      const i = buf.indexOf('\r\n\r\n')
      if (i < 0) return
      handshook = true
      buf = buf.subarray(i + 4)
    }
    while (buf.length >= 2) {
      const len0 = buf[1] & 0x7f
      let off = 2, len = len0
      if (len0 === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4 }
      else if (len0 === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10 }
      if (buf.length < off + len) return
      const data = buf.subarray(off, off + len)
      buf = buf.subarray(off + len)
      try {
        const msg = JSON.parse(data.toString('utf8'))
        if (msg.id && waiters.has(msg.id)) { waiters.get(msg.id)(msg); waiters.delete(msg.id) }
      } catch {}
    }
  })

  await sleep(600)
  const fileUrl = 'file:///' + src.replace(/\\/g, '/')
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 900, deviceScaleFactor: 2, mobile: false })
  await send('Page.navigate', { url: fileUrl })
  await sleep(1500)
  const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
  if (shot && shot.result && shot.result.data) {
    fs.writeFileSync(out, Buffer.from(shot.result.data, 'base64'))
    console.log('OK ' + out + ' ' + fs.statSync(out).size + ' bytes')
  } else {
    console.log('SHOT FAILED ' + JSON.stringify(shot).slice(0, 200))
  }
  try { sock.destroy() } catch {}
  try { proc.kill() } catch {}
  process.exit(0)
})()
