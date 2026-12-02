/**
 * 架构图「图种」· 运行时数据流（2026-12-02 · 卡 ec76ad12）
 *
 * 回答的是「一次请求从界面到存储经过谁」。证据只有三类，全部能指回 `文件:行`：
 *   ① renderer 里 `tegula.方法(` 的调用点；
 *   ② preload 里 `方法: (...) => ipcRenderer.invoke('通道')` 的映射；
 *   ③ 主进程里 `guardedHandle('通道'` / `ipcMain.handle|on('通道'` 的注册点；
 * 另加**文件级**的存储读写计数（readFileSync / writeFileSync …）。
 *
 * 硬规矩：
 *  · 只画**能对上**的链路：没有 handler 的通道、没有调用的方法都不进图，列进 missing；
 *  · **不假装有调用图**：handler 内部再调哪个 service / 读哪个文件，这一版没有追踪，
 *    主进程 → 存储那条边只表示“同一进程里按文件统计的读写”，标签与 missing 都写明；
 *  · 纯函数：不读盘、不联网。
 */
import {
  ARCH_FLOW_EMPTY_TEXT,
  type ArchEdge,
  type ArchGraph,
  type ArchMissing,
  type ArchNode,
  type ArchScanFacts,
} from './archGraph'

const MAX_CHANNELS = 6

function s(v: unknown): string {
  return String(v ?? '').trim()
}

/** 一条通道的完整链路（全部来自 flow 事实） */
interface Chain {
  channel: string
  method: string
  uses: number
  useSamples: string[]
  useFiles: number
  bridge: { path: string; line: number }
  handlers: Array<{ path: string; line: number }>
}

function buildChains(f: NonNullable<ArchScanFacts['flow']>): Chain[] {
  const bridgeOf = new Map<string, { channel: string; path: string; line: number }>()
  for (const b of f.bridges || []) {
    const method = s(b.method)
    const channel = s(b.channel)
    if (method && channel && !bridgeOf.has(method)) {
      bridgeOf.set(method, { channel, path: s(b.path), line: Number(b.line) || 0 })
    }
  }
  const handlerOf = new Map<string, Array<{ path: string; line: number }>>()
  for (const h of f.handlers || []) {
    const channel = s(h.channel)
    if (!channel) continue
    if (!handlerOf.has(channel)) handlerOf.set(channel, [])
    handlerOf.get(channel)!.push({ path: s(h.path), line: Number(h.line) || 0 })
  }
  const byChannel = new Map<string, Chain>()
  for (const u of f.uses || []) {
    const method = s(u.method)
    const b = bridgeOf.get(method)
    if (!b) continue
    const handler = handlerOf.get(b.channel) || []
    if (!handler.length) continue
    if (!byChannel.has(b.channel)) {
      byChannel.set(b.channel, {
        channel: b.channel,
        method,
        uses: 0,
        useSamples: [],
        useFiles: 0,
        bridge: { path: b.path, line: b.line },
        handlers: handler,
      })
    }
    const c = byChannel.get(b.channel)!
    c.uses += Number(u.count) || 0
    c.useFiles += 1
    for (const sample of u.samples || []) {
      if (c.useSamples.length < 3) c.useSamples.push(sample)
    }
  }
  return Array.from(byChannel.values()).sort((a, b) => b.uses - a.uses || a.channel.localeCompare(b.channel))
}

export function buildFlowGraph(facts: ArchScanFacts): ArchGraph {
  const f = facts.flow
  const project = facts.project || { id: '', name: '', repo: '' }
  const target = project.name || project.id || '项目'
  const missing: ArchMissing[] = []
  const evidence: string[] = []
  const allChains = f ? buildChains(f) : []
  const chains = allChains.slice(0, MAX_CHANNELS)
  const totalChains = allChains.length
  const nodes: ArchNode[] = []
  const edges: ArchEdge[] = []

  if (!f) {
    missing.push({
      what: '运行期调用事实',
      why: '这次扫描没有拿到 renderer / preload / handler / 存储的调用事实 —— 数据流模式没法凭空画',
    })
  } else if (!chains.length) {
    missing.push({
      what: '能对上的调用链',
      why: '没扫到「renderer 调桥方法 → preload 映射到 IPC 通道 → 主进程注册该通道」三者齐全的链路；纯静态项目（如游戏）本来就没有请求链',
    })
  }

  if (chains.length) {
    const allUses = chains.reduce((n, c) => n + c.uses, 0)
    const ui: ArchNode = {
      id: '__ui__',
      label: '界面（renderer）',
      kind: 'entry',
      files: chains.reduce((n, c) => n + c.useFiles, 0),
      samples: chains.flatMap((c) => c.useSamples).slice(0, 5),
      note: `界面里对桥方法的调用：${allUses} 处`,
      row: 0,
      rowTitle: '调用方',
    }
    nodes.push(ui)
    for (const c of chains) {
      nodes.push({
        id: `channel:${c.channel}`,
        label: c.channel,
        kind: 'channel',
        files: c.uses,
        samples: [
          ...c.useSamples.slice(0, 2),
          `${c.bridge.path}:${c.bridge.line} · 桥方法 ${c.method} → ${c.channel}`,
        ],
        note: `桥方法 ${c.method} · 调用 ${c.uses} 次 · handler ${c.handlers.length} 处`,
        row: 1,
        rowTitle: 'IPC 通道',
      })
      edges.push({
        from: ui.id,
        to: `channel:${c.channel}`,
        kind: 'bridge',
        label: `桥 ×${c.uses}`,
        count: c.uses,
        samples: c.useSamples.slice(0, 3),
      })
      for (const h of c.handlers.slice(0, 1)) {
        edges.push({
          from: `channel:${c.channel}`,
          to: '__main__',
          kind: 'ipc',
          label: 'IPC ×1',
          count: 1,
          samples: [`${h.path}:${h.line} · 注册 ${c.channel}`],
        })
      }
    }
    const handlerSites = Array.from(new Map(
      chains.flatMap((c) => c.handlers).map((h) => [`${h.path}:${h.line}`, h]),
    ).values())
    nodes.push({
      id: '__main__',
      label: '主进程（handler）',
      kind: 'layer',
      files: new Set(handlerSites.map((h) => h.path)).size,
      samples: handlerSites.slice(0, 5).map((h) => `${h.path}:${h.line} · 注册 handler`),
      note: `guardedHandle / ipcMain.handle|on 注册 ${handlerSites.length} 处`,
      row: 2,
      rowTitle: '处理方',
    })
    const storage = f.storage || []
    if (storage.length) {
      const reads = storage.reduce((n, x) => n + (Number(x.reads) || 0), 0)
      const writes = storage.reduce((n, x) => n + (Number(x.writes) || 0), 0)
      nodes.push({
        id: '__store__',
        label: '存储访问',
        kind: 'store',
        files: storage.length,
        samples: storage.flatMap((x) => x.samples || []).slice(0, 5),
        note: `文件级读写：读 ${reads} 处 / 写 ${writes} 处（不按请求归属）`,
        row: 3,
        rowTitle: '存储',
      })
      edges.push({
        from: '__main__',
        to: '__store__',
        kind: 'store',
        label: `读写 ×${reads + writes}`,
        count: reads + writes,
        samples: storage.flatMap((x) => x.samples || []).slice(0, 3),
      })
    } else {
      missing.push({ what: '存储读写', why: '没扫到 readFileSync / writeFileSync 这类读写，所以主进程下面没有存储那一块' })
    }
    evidence.push(`桥方法映射：${(f.bridges || []).length} 条（preload 的 方法 → IPC 通道）`)
    evidence.push(`界面调用：${(f.uses || []).reduce((n, u) => n + (Number(u.count) || 0), 0)} 处 / ${(f.uses || []).length} 个文件（只统计能映射到通道的方法）`)
    evidence.push(`IPC 通道：能对上 handler 的 ${totalChains} 个，图上只画调用最多的 ${chains.length} 个`)
    evidence.push(`handler 注册：${(f.handlers || []).length} 处`)
    if ((f.storage || []).length) evidence.push(`存储读写：${(f.storage || []).length} 个文件（文件级计数，不是逐请求归属）`)
    if (f.unmapped > 0) evidence.push(`另有 ${f.unmapped} 个桥方法没解析出通道（多行写法 / 动态通道），没画进图`)
    if (totalChains > chains.length) {
      missing.push({
        what: `其余 ${totalChains - chains.length} 个通道`,
        why: '一张图最多画 6 个通道；按界面调用次数从多到少取，剩下的没删、只是没画',
      })
    }
  }

  missing.push({
    what: '调用图（handler 以内）',
    why: '这一版只追到 handler 注册处：handler 内部再调哪个 service、最后读哪个文件，没有逐层调用追踪，所以不画那一段',
  })
  evidence.push('只读：这份图只读了源码里的调用点，没有执行、没有改任何文件')

  const parts = [`${nodes.length} 个组件`, `${edges.length} 条连线`]
  if (chains.length) parts.push(`画了 ${chains.length} 个通道`)
  if (missing.length) parts.push(`缺 ${missing.length} 项依据`)
  return {
    title: `${target} · 运行时数据流（IPC）`,
    subtitle: chains.length
      ? '调用方 → IPC 通道 → handler → 存储；每一段都带 文件:行，断点逐条写在“缺什么”'
      : '没有能对上的运行期调用链 —— 缺什么已逐条列出',
    nodes,
    edges,
    missing,
    evidence,
    text: nodes.length ? `运行期数据流来自源码调用点 · ${parts.join(' · ')}` : ARCH_FLOW_EMPTY_TEXT,
    scannedFiles: Number(f?.scannedFiles || facts.scannedFiles) || 0,
    truncated: !!facts.truncated,
    mode: 'dataflow',
  }
}
