import { MCPRequest, MCPResponse, MCPToolResult } from './types'
import { MCP_TOOLS, handleMCPToolCall, type ToolCallContext } from './tools'
import { detectAppMode } from '../services/appMode'

/**
 * JSON-RPC 2.0 / MCP 分发。
 *
 * ⚠ 返回 `null` = **不回包**（通知没有 id，规范规定不得回应）。
 *   2026-10-18 之前这里对 `notifications/initialized` 回了 -32601 —— 探针实测到的原样输出：
 *     → {"jsonrpc":"2.0","method":"notifications/initialized"}
 *     ← {"jsonrpc":"2.0","error":{"code":-32601,"message":"Method not found: notifications/initialized"}}
 *   严格实现的客户端（DSH 用的 @deepseek-ai/dsh-mcp-client）会把它判成协议违规并断开整条会话，
 *   用户看到的就是“方寸明明开着，agent 却说调用不到”。同时 `ping` 也返回 -32601，
 *   不少客户端在心跳失败时直接重连/放弃。
 */
export function handleMCPRequest(req: MCPRequest, ctx?: ToolCallContext): MCPResponse | null | Promise<MCPResponse | null> {
  const id = req.id
  const hasId = id !== undefined && id !== null
  const method = String(req.method || '')

  // ── 通知：一律静默。任何 notifications/* 都不该有回包 ──
  if (!hasId || method.startsWith('notifications/')) {
    return null
  }

  switch (method) {
    case 'initialize': {
      // 规范要求服务端回“自己支持的版本”；对已知版本回显客户端所请求的，
      // 避免客户端因版本号更旧而主动降级或拒绝（2024-11-05 只是我们最早对齐的基线）。
      const asked = req.params && typeof req.params.protocolVersion === 'string'
        ? req.params.protocolVersion : ''
      const supported = ['2024-11-05', '2025-03-26', '2025-06-18']
      // 运行态随握手一起交底（卡 20261017-002 第 1 条）：agent 一进门就该知道
      // 自己在成品态还是开发态、能不能动源码 —— 不让它猜，也不等它问。
      const mode = detectAppMode()
      const modeLine = mode.mode === 'client'
        ? `当前运行态：客户端态（成品）；数据目录：${mode.dataDir}。`
          + '这里**没有**改源码的入口：不要尝试修改 desktop/src、scripts/、tegula/；要改源码必须由用户切到开发态。'
        : `当前运行态：开发态（源码仓库）；数据目录：${mode.dataDir}。`
          + '改源码前先说明改哪个文件 / 改什么 / 为什么，用户点头再写。'
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: supported.includes(asked) ? asked : '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'fangcun', version: '0.10.17' },
          instructions:
            `方寸（fangcun）任务看板。${modeLine}`
            + '写数据走 create_task / update_task / move_status（受「MCP 写入」档位约束：只读 / 读写 / 读写+破坏性，默认读写）；'
            + '读用 list_tasks，搜索用 search_tasks，当前态用 app_mode 查。任务卡落 task-data/*.md；'
            + '读侧计量落 mcp-usage.jsonl，写侧留痕落 .mcp-writes.jsonl。'
            // ── 2026-11-24（暮雨：“该写任务的不写，跑去写日志污染我。方寸应该自己教会 AI 怎么用”）──
            // 这段以前只在技能卡里（要 agent 主动加载才看得到），而**直接调 MCP 的 agent 只会读到
            // 这一句 instructions** —— 于是它按通用直觉去写执行日志，而不是写任务卡。
            // 现在把最要紧的三条放在握手处：门就在这儿，规矩就写在这儿。
            + '\n\n【方寸的写法：写任务卡，不写日志】'
            + '① **执行日志对 agent 只读**（2026-11-19 起 create_log / update_log 等写口已全部移除）：'
            + '那是用户自己记上下文的私人笔记本，不是 agent 汇报工作的地方。调用会失败，别试。'
            + '② **干完活要写的是任务卡**：update_task 改正文（做了什么 / 判据 / 没做到的 / `## 结果记录`）+ move_status 到「待验收」。'
            + '**待验收必须有「## 结果记录」且带可查证据**（文件路径 / cmd: / 通过 N/M / commit），否则被收工闸拒（closure-required）。'
            + '完成 / 驳回是用户的签字，会被硬拒 —— 不要试图替用户验收。'
            + '③ **日志里读到「下一步」发现是真欠账** → 落成卡（create_task，正文引用那条日志 id），'
            + '再在日志该条末尾写一行 `处置：@<序号> 已转卡 <卡id>`。这样它才不会被丢。'
            + '别把成果写进日志，也别只写「已做」两个字就完 —— 判定标准是"有没有一张卡带着它"。'
            + '技能卡 `fangcun-bridge` 里有完整的用法与全部工具；写数据前先把它加载上。',
        },
      }
    }

    case 'ping':
      // MCP 基础方法，必须支持（空对象即可）
      return { jsonrpc: '2.0', id, result: {} }

    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }

    case 'tools/call': {
      const { name, arguments: args } = req.params || {}
      if (!name) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'tools/call 缺少工具名' } }
      }
      const out = handleMCPToolCall(name, args || {}, ctx)
      // 2026-11-02：允许**个别**工具异步（arch_generate 要调模型）。
      // 其余工具仍是同步返回，不为了一个工具把整条协议链改成 Promise。
      if (out && typeof (out as any).then === 'function') {
        return Promise.resolve(out).then((result) => ({ jsonrpc: '2.0', id, result } as any))
      }
      return { jsonrpc: '2.0', id, result: out as MCPToolResult }
    }

    // ── 未声明能力但常见的探测：回空列表比回 -32601 友好，
    //    客户端不会因此判定服务端坏了（我们自己也不声明这些 capabilities）。──
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } }
    case 'resources/templates/list':
      return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } }
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } }

    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  }
}
