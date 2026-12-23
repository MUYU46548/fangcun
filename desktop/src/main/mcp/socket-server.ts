import * as net from 'net'
import * as fs from 'fs'
import { app } from 'electron'
import { handleMCPRequest } from './handler'
import { pipeNameFor } from './pipe'

/**
 * 管道名单一出处（2026-10-18）：桥（bridge-standalone）与服务器都从 pipe.ts 取。
 * 此前两边各写一份字符串，任何一个改动都会让“方寸在跑但连不上”——这种 bug 只会被
 * 用户看见，不会在测试里红。
 */
export function getPipeName(): string {
  return pipeNameFor(process.platform, app.getPath('temp'))
}

let server: net.Server | null = null
let pipePath = ''
let retryTimer: NodeJS.Timeout | null = null
let healthTimer: NodeJS.Timeout | null = null
let retryMs = 500
let stopped = false

/** 重试退避上限：管道被另一实例占着时，等它退出就该接上，不该一直 1s 刷屏 */
const RETRY_MAX_MS = 5000
/** 健康检查：即使没有 error 事件，也不许出现“服务已启动但管道早没了”的静默死亡 */
const HEALTH_MS = 15000

function log(level: 'info' | 'warn' | 'error', msg: string, extra?: unknown): void {
  // 延迟 require：socket-server 在 e2e 里会被单独加载，appLog 依赖 app.getPath，
  // 顶层 import 会在没 ready 的桩里炸。
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const appLog = require('../services/appLog')
    appLog[level]('mcp', msg, extra)
  } catch {
    try { process.stderr.write(`[mcp] ${msg}\n`) } catch { /* ignore */ }
  }
}

function clearRetry(): void {
  if (retryTimer) { clearTimeout(retryTimer); retryTimer = null }
}

/**
 * 排一次重绑（2026-12-14 · 卡《事故 · 方寸双 main + MCP 管道不重绑》）。
 *
 * 为什么必须有：原来 `server.on('error')` 碰到 EADDRINUSE **只写一行日志就结束**。
 * 而 Windows 命名管道是“先占先得”：上一个方寸实例（或它没退干净的 main）还占着
 * \\.\pipe\tegula-mcp 时，新实例永远绑不上；等那个实例一退，管道消失，本实例却也
 * 不会再去 listen —— 用户看到的正是“方寸窗口开着，agent 说没在运行”。
 */
function scheduleRetry(reason: string): void {
  if (stopped || retryTimer) return
  const wait = retryMs
  retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
  log('warn', `MCP 管道暂不可用（${reason}）—— ${wait}ms 后重试`)
  retryTimer = setTimeout(() => {
    retryTimer = null
    bindPipe()
  }, wait)
  if (typeof (retryTimer as any).unref === 'function') (retryTimer as any).unref()
}

/** 一条 MCP 客户端连接的处理（内容与拆出来之前一字不差，只是搬进函数） */
function attachClient(socket: net.Socket): void {
  // 多个 MCP 客户端（DSH + Hermes + Claude Code）可能同时连，每个客户端一条连接；
  // 服务端按连接各自维护缓冲，不共享状态。
  let buffer = ''
  // 客户端名：从这条连接自己的 initialize 里取（写侧留痕要能回答“这件事是谁写的”）。
  // 之所以按连接存而不是全局：DSH 与 Hermes 同时开会互相盖掉对方的名字。
  let clientName = 'unknown'
  socket.setEncoding('utf-8')

  // ⚠ 回调必须是 async：个别工具（arch_generate）要调模型，处理是异步的。
  //    JSON-RPC 靠 id 匹配回包，所以交错顺序不影响客户端；本地管道请求量小，直接 await 够用。
  socket.on('data', async (data: string) => {
    buffer += data

    let idx: number
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      if (!line) continue

      // 1) 解析失败 = JSON-RPC 层的错，必须带 id:null 回包（规范要求）
      let req: any
      try {
        req = JSON.parse(line)
      } catch {
        socket.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n')
        continue
      }

      // 2) 工具执行失败**不能**变成传输层错误（那会让客户端判定连接坏了并丢弃整条会话）。
      //    单独兜住，仍然按 JSON-RPC 正常回 result + isError。
      let resp: any
      try {
        // initialize 自报家门：MCP 规范里的 clientInfo.name（用于写侧留痕）
        if (req && req.method === 'initialize') {
          const info = (req.params && (req.params as any).clientInfo) || {}
          const n = String(info.name || info.title || '').trim()
          if (n) clientName = n
        }
        // 2026-12-23：asyncGate=true — 拷问闸不主线程同步跑 cmd（会冻结窗口、断管道）
        resp = await handleMCPRequest(req, { client: clientName, asyncGate: true })
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        log('error', 'MCP 请求处理异常', { method: req && req.method, message })
        resp = {
          jsonrpc: '2.0',
          id: req && req.id !== undefined ? req.id : null,
          result: {
            content: [{ type: 'text', text: `方寸内部错误：${message}` }],
            isError: true,
          },
        }
      }

      // 3) 通知（无 id）**绝不回包** —— 回一个 error 上去会让严格客户端判定协议违规。
      if (resp) socket.write(JSON.stringify(resp) + '\n')
    }
  })

  socket.on('error', () => {
    // 客户端断开是常态（用户关掉 agent），不是错误
  })
}

/** 尝试绑定一次管道；失败按退避重试，成功就把退避归零 */
function bindPipe(): void {
  if (stopped) return
  if (server) {
    try { server.close() } catch { /* 没在听时 close 会抛，忽略 */ }
    server = null
  }

  const s = net.createServer(attachClient)
  let listening = false

  s.on('error', (e: NodeJS.ErrnoException) => {
    if (listening) {
      // 已在提供服务时的运行期错误：记下来，但不推翻监听状态（交给健康检查兜底）
      log('error', `MCP 连接处理出错：${e.message}`)
      return
    }
    log('warn', e.code === 'EADDRINUSE'
      ? `MCP 管道被占用（${pipePath}）—— 另一个方寸实例可能还在跑`
      : `MCP 服务启动失败：${e.message}`)
    try { s.close() } catch { /* ignore */ }
    if (server === s) server = null
    scheduleRetry(e.code || '未知错误')
  })

  s.listen(pipePath, () => {
    listening = true
    retryMs = 500
    log('info', `MCP 服务已监听 ${pipePath}`)
  })
  server = s
}

/**
 * 健康检查（2026-12-14）：每 15s 看一次“到底还在不在听”。
 *
 * 只靠 error 事件不够 —— 有下列静默状态：重试排队被清掉、监听被关掉、
 * 管道被别的实例接管后本实例从未成功。这些都要求“主动探一次、没在听就重绑”。
 */
function startHealthCheck(): void {
  if (healthTimer) return
  healthTimer = setInterval(() => {
    if (stopped) return
    if (server && server.listening) return
    if (retryTimer) return
    retryMs = 500
    bindPipe()
  }, HEALTH_MS)
  if (typeof (healthTimer as any).unref === 'function') (healthTimer as any).unref()
}

export function startMCPServer(): void {
  if (server || retryTimer) return
  stopped = false

  pipePath = getPipeName()

  // Unix 下清残留 socket；Windows 的 named pipe 随进程消失，无需处理
  if (process.platform !== 'win32' && fs.existsSync(pipePath)) {
    try { fs.unlinkSync(pipePath) } catch { /* 清不掉就交给 listen 报错 */ }
  }

  bindPipe()
  startHealthCheck()
}

export function stopMCPServer(): void {
  stopped = true
  clearRetry()
  if (healthTimer) { clearInterval(healthTimer); healthTimer = null }
  if (server) {
    try { server.close() } catch { /* ignore */ }
    server = null
  }
  if (process.platform !== 'win32' && pipePath && fs.existsSync(pipePath)) {
    try { fs.unlinkSync(pipePath) } catch { /* ignore */ }
  }
}

export function getServerPath(): string {
  return pipePath || getPipeName()
}
