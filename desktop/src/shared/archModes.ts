/**
 * 架构图「图种」· 模式表与构图分发（2026-12-02 · 卡 ec76ad12）
 *
 * 一张图只回答一类问题；换问题就换模式，**不换口径**（每种模式都逐条带证据）。
 * 这里只放元数据 + 分发，具体构图在：
 *   · code     → shared/archGraph.ts   （目录 / import / IPC 计数）
 *   · dataflow → shared/archFlow.ts    （调用方 → IPC 通道 → handler → 存储）
 *   · system   → shared/archDocs.ts    （文档条目：功能一览 / 结构地图）
 *   · game     → shared/archDocs.ts    （文档里的核心循环 + 系统）
 */
import {
  buildArchGraph,
  type ArchGraph,
  type ArchMode,
  type ArchScanFacts,
} from './archGraph'
import { buildGameGraph, buildSystemGraph } from './archDocs'
import { buildFlowGraph } from './archFlow'

export interface ArchModeMeta {
  id: ArchMode
  /** 给人看的全名 */
  label: string
  /** 工具栏/标题里的短名 */
  short: string
  /** 它回答什么问题 */
  what: string
  /** 证据只能来自哪里（一句话） */
  evidence: string
}

export const ARCH_MODES: ArchModeMeta[] = [
  {
    id: 'code',
    label: '代码结构',
    short: '代码结构',
    what: '目录 / 模块谁 import 谁',
    evidence: '目录树 + import + IPC 计数',
  },
  {
    id: 'dataflow',
    label: '运行时数据流',
    short: '数据流',
    what: '一次请求从界面到存储经过谁',
    evidence: 'renderer 调用点 + preload 映射 + handler 注册 + 文件级读写',
  },
  {
    id: 'system',
    label: '功能系统',
    short: '功能系统',
    what: '产品由哪些系统组成',
    evidence: 'README / 设计文档 / 方针卡里的功能条目与结构地图',
  },
  {
    id: 'game',
    label: '玩法循环',
    short: '玩法循环',
    what: '一局怎么开始、怎么推进、用到哪些系统',
    evidence: '文档里的「游戏流程 / 核心循环」有序步骤',
  },
]

export function normalizeArchMode(v: unknown): ArchMode {
  const s = String(v ?? '').trim()
  return (ARCH_MODES.some((m) => m.id === s) ? s : 'code') as ArchMode
}

export function archModeLabel(mode: unknown): string {
  const id = normalizeArchMode(mode)
  return ARCH_MODES.find((m) => m.id === id)?.label || '代码结构'
}

export function archModeEmptyText(mode: unknown): string {
  switch (normalizeArchMode(mode)) {
    case 'dataflow': return '没有能对上的运行期调用链 —— 缺什么已逐条列出。'
    case 'system': return '文档里没有可画的系统证据 —— 缺什么已逐条列出。'
    case 'game': return '没有核心循环材料 —— 缺什么已逐条列出。'
    default: return '这个项目没有可扫的代码目录 —— 缺什么已逐条列出。'
  }
}

/** 事实 → 图（唯一入口；`facts.mode` 缺省 = code，旧调用方行为不变） */
export function buildGraphForMode(facts: ArchScanFacts, opts: { strict?: boolean; maxNodes?: number } = {}): ArchGraph {
  const mode = normalizeArchMode(facts?.mode)
  if (mode === 'dataflow') return buildFlowGraph(facts)
  if (mode === 'system') return buildSystemGraph(facts)
  if (mode === 'game') return buildGameGraph(facts)
  const g = buildArchGraph(facts, opts)
  return { ...g, mode: 'code' }
}
