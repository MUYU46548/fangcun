/**
 * MCP 读卡计量（2026-10-25 卡 006 第二件）——“13 writes, 1 read”的答案
 *
 * 要解决的事（暮雨原话）：“看板任务一堆待办，很多我都不知道到底做了没有。”
 * 根因不是状态字段不准，而是**状态只反映"有人改过它"，不反映"有人读过它"**。
 * 一张卡放了三个月没人打开，和"今天刚看过准备做"在数据上一模一样。
 *
 * 三条设计约束：
 *  ① **只读行为不许写进任务文件**。给卡加 `引用次数` 字段会让每次读取都变成写操作 ——
 *     乐观锁噪音、mtime 全变、备份体积上涨，而且"读"会污染"改"。
 *     所以计数落**独立追加日志** `mcp-usage.jsonl`，任务文件一个字节都不动。
 *  ② **写失败静默**。计量是锦上添花，绝不能因为磁盘满了就让 agent 读不到卡。
 *  ③ **只记 id + 时间 + 来源**，不记查询串原文（可能含项目名/人名等业务词）。
 *
 * 2026-12-29（性能）：真机 `mcp-usage.jsonl` 已涨到 549 MB（7.5 万行），而看板切回时
 * `usage:neverRead` 同步 readFileSync + JSON.parse 整份 → 主进程卡 7 秒（点验收 / 切项目都像死）。
 * 改成：① 按文件增量解析（记住已读 offset，只解析新追加的行；每 id 按天聚合，不存大数组）；
 *       ② 给 IPC 用的异步逐行流（不占住主线程）；③ 同步读也走同一份增量缓存，不反复重扫。
 */

import * as fs from 'fs'
import * as path from 'path'
import * as readline from 'readline'
import { getDataDir } from '../data'
import type { NeverReadInput } from '../../shared/neverRead'

/** 一次读取事件 */
export interface UsageEvent {
  ts: string
  /** 哪条 MCP 工具：get_task / list_tasks / search_tasks */
  via: string
  /** 这次读到/返回的卡 id（最多留 200，避免一次 list 把日志撑爆） */
  ids: string[]
}

const MAX_IDS_PER_EVENT = 200
const DAY_MS = 86_400_000

export function usageFilePath(): string {
  return path.join(getDataDir(), 'mcp-usage.jsonl')
}

/** 记一次读取。永远不抛 —— 计量失败不能挡住 agent 读卡。 */
export function recordRead(via: string, ids: unknown): void {
  try {
    const list = (Array.isArray(ids) ? ids : [])
      .map((x) => String(x ?? '').trim())
      .filter(Boolean)
      .slice(0, MAX_IDS_PER_EVENT)
    if (!list.length) return
    const ev: UsageEvent = { ts: new Date().toISOString(), via: String(via || 'unknown'), ids: list }
    const p = usageFilePath()
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.appendFileSync(p, JSON.stringify(ev) + '\n', 'utf-8')
  } catch { /* 铁律：静默 */ }
}

export interface ReadStat {
  id: string
  /** 被读过多少次 */
  reads: number
  /** 最后一次读的时间（ISO）；从未读过为空串 */
  lastRead: string
  /** 最后一次是通过哪条工具读的 */
  lastVia: string
}

/** 每个 id 只存：最后时间 / 最后来源 / 按天计数（千万事件也不会把内存撑爆） */
interface IdUsageState {
  lastRead: string
  lastVia: string
  byDay: Map<number, number>
}

interface UsageFileState {
  file: string
  /** 已消费的字节偏移（最后一个换行之后） */
  offset: number
  mtimeMs: number
  size: number
  ids: Map<string, IdUsageState>
  eventsByDay: Map<number, number>
  asyncRunning: boolean
}

const _usageStates: UsageFileState[] = []
const USAGE_STATE_MAX = 4
const _usageAsyncLocks = new Map<string, Promise<unknown>>()

function newState(file: string, size = 0, mtimeMs = 0): UsageFileState {
  return { file, offset: 0, size, mtimeMs, ids: new Map(), eventsByDay: new Map(), asyncRunning: false }
}

function stateFor(file: string): UsageFileState | null {
  const idx = _usageStates.findIndex((s) => s.file === file)
  if (idx < 0) return null
  const s = _usageStates[idx]
  // 最近使用挪到尾部（LRU）
  _usageStates.splice(idx, 1)
  _usageStates.push(s)
  return s
}

function resetState(file: string, size: number, mtimeMs: number): UsageFileState {
  const idx = _usageStates.findIndex((s) => s.file === file)
  if (idx >= 0) _usageStates.splice(idx, 1)
  const s = newState(file, size, mtimeMs)
  _usageStates.push(s)
  while (_usageStates.length > USAGE_STATE_MAX) _usageStates.shift()
  return s
}

function getStateForUpdate(file: string, size: number, mtimeMs: number): UsageFileState {
  const cur = stateFor(file)
  if (cur && cur.asyncRunning) return cur
  // 文件变短或同尺寸但 mtime 变了（被重写）→ 缓存作废重来；正常情况只追加
  if (!cur || size < cur.offset || (size === cur.size && mtimeMs !== cur.mtimeMs && size === cur.offset)) {
    return resetState(file, 0, mtimeMs)
  }
  cur.size = size
  cur.mtimeMs = mtimeMs
  return cur
}

function applyLine(state: UsageFileState, rawLine: string): void {
  const s = rawLine.trim()
  if (!s) return
  let ev: any
  try { ev = JSON.parse(s) } catch { return }
  const ts = String(ev?.ts || '')
  const t = Date.parse(ts)
  if (!Number.isFinite(t)) return
  const day = Math.floor(t / DAY_MS)
  state.eventsByDay.set(day, (state.eventsByDay.get(day) || 0) + 1)
  const via = String(ev?.via || '')
  const list: string[] = Array.isArray(ev?.ids) ? ev.ids.map((x: unknown) => String(x)) : []
  for (const id of list) {
    if (!id) continue
    const cur = state.ids.get(id) || { lastRead: '', lastVia: '', byDay: new Map<number, number>() }
    cur.byDay.set(day, (cur.byDay.get(day) || 0) + 1)
    // `>=` 而不是 `>`：同一条毫秒内的两次读（agent 连续 get 两张卡很常见）用 `>` 时
    // 第二次不会覆盖 → `lastVia` 永远记着**前一次**的工具名。
    if (!cur.lastRead || ts >= cur.lastRead) { cur.lastRead = ts; cur.lastVia = via }
    state.ids.set(id, cur)
  }
}

function syncState(file: string): UsageFileState | null {
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return null }
  const state = getStateForUpdate(file, st.size, st.mtimeMs)
  // 异步流正在读同一文件时，同步读先返回当前已聚合状态（不重读同一段，避免重复计数）
  if (state.asyncRunning) return state
  if (st.size <= state.offset) return state
  let fd: number | null = null
  try {
    const len = st.size - state.offset
    const buf = Buffer.alloc(len)
    fd = fs.openSync(file, 'r')
    fs.readSync(fd, buf, 0, len, state.offset)
    // 只消费到最后一个换行；尾部的半行留给下一次（文件追加后补齐）
    let pos = 0
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 0x0a) {
        applyLine(state, buf.subarray(pos, i).toString('utf-8'))
        pos = i + 1
      }
    }
    state.offset += pos
  } catch { /* 读不到就当这次没有新事件 */ } finally {
    if (fd !== null) { try { fs.closeSync(fd) } catch { /* ignore */ } }
  }
  return state
}

/** 异步增量：只从上次 offset 开始流式读新追加的字节，逐行让出事件循环。 */
async function syncStateAsync(file: string): Promise<UsageFileState | null> {
  let st: fs.Stats
  try { st = fs.statSync(file) } catch { return null }
  const state = getStateForUpdate(file, st.size, st.mtimeMs)
  if (st.size <= state.offset) return state
  const start = state.offset
  const end = st.size
  state.asyncRunning = true
  try {
    const stream = fs.createReadStream(file, { start, end: end - 1, encoding: 'utf-8' })
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity })
    for await (const line of rl) applyLine(state, line)
    state.offset = end
    state.size = end
    state.mtimeMs = st.mtimeMs
  } catch { /* 读不到按没有新事件（offset 不前进，下次再试） */ } finally {
    state.asyncRunning = false
  }
  return state
}

/** 同一文件的异步增量读串行化：避免两次 usage:neverRead 并发把同一段重复计数。 */
function withUsageAsyncLock<T>(file: string, fn: () => Promise<T>): Promise<T> {
  const prev = _usageAsyncLocks.get(file) || Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  _usageAsyncLocks.set(file, next.catch(() => undefined))
  return next
}

function resultFromState(state: UsageFileState | null, days: number): { stats: Map<string, ReadStat>; events: number } {
  const out = new Map<string, ReadStat>()
  if (!state) return { stats: out, events: 0 }
  const cutoff = days > 0 ? Date.now() - days * DAY_MS : 0
  const minDay = days > 0 ? Math.floor(cutoff / DAY_MS) : -Infinity
  let events = 0
  for (const [day, n] of state.eventsByDay) if (day >= minDay) events += n
  for (const [id, entry] of state.ids) {
    const lastMs = entry.lastRead ? Date.parse(entry.lastRead) : NaN
    if (days > 0 && (!Number.isFinite(lastMs) || lastMs < cutoff)) continue
    let reads = 0
    for (const [day, n] of entry.byDay) if (day >= minDay) reads += n
    if (reads > 0) out.set(id, { id, reads, lastRead: entry.lastRead, lastVia: entry.lastVia })
  }
  return { stats: out, events }
}

/**
 * 聚合最近 N 天的读取统计（按卡 id）。`days <= 0` 表示不限时间。
 * 同步路径也走增量缓存；文件没变时是 O(1) 命中。
 */
function scanEvents(days: number): { stats: Map<string, ReadStat>; events: number } {
  return resultFromState(syncState(usageFilePath()), days)
}

/** 异步路径：给 IPC（usage:neverRead / cleanup:scan）用，避免 550MB 文件把主线程卡死。 */
export async function scanEventsAsync(days: number): Promise<{ stats: Map<string, ReadStat>; events: number }> {
  const file = usageFilePath()
  const state = await withUsageAsyncLock(file, () => syncStateAsync(file))
  return resultFromState(state, days)
}

export function readStats(days = 30): Map<string, ReadStat> {
  return scanEvents(days).stats
}

/**
 * 给界面用：一次扫描同时给“按卡的统计”与“窗口内事件条数”。
 *
 * 为什么需要事件条数（卡 20261025-006 第三件的口径）：
 *   `mcp-usage.jsonl` 根本不存在时，`readStats()` 返回空 Map，
 *   于是**所有卡都是 0 引用** —— 界面上报“42 张没人碰过”是冤枉，
 *   真相是"计量还没开始"。两者必须分开，所以把条数一起带出去。
 */
export function readSummary(days = 30): { stats: Record<string, ReadStat>; events: number } {
  const { stats, events } = scanEvents(days)
  const obj: Record<string, ReadStat> = {}
  stats.forEach((v, k) => { obj[k] = v })
  return { stats: obj, events }
}

export async function readSummaryAsync(days = 30): Promise<{ stats: Record<string, ReadStat>; events: number }> {
  const { stats, events } = await scanEventsAsync(days)
  const obj: Record<string, ReadStat> = {}
  stats.forEach((v, k) => { obj[k] = v })
  return { stats: obj, events }
}

/**
 * “最近 N 天一次都没被读过”的卡（卡 006 第三件的数据源）。
 * 只返回 id 列表，排序交给调用方 —— 这里不做优先级判断。
 */
export function neverRead(ids: string[], days = 30): string[] {
  const stats = readStats(days)
  return ids.filter((id) => !stats.has(String(id)))
}

/**
 * 主进程的 `Task` → 读卡判定要的形状（卡 20261025-006 第三件）。
 *
 * 为什么单独导出：这层字段映射**最容易写错**，而且错了不会有任何报错 ——
 * 只会让清单里每张卡的标题/项目变成空串（本仓栽过同款：手写字段列表漏了 `deadline`）。
 * 单独一个函数就能被 e2e 拿**真数据根**直接断言，不必起 Electron。
 *
 * ⚠ 字段是**英文键**：`TaskFrontmatter` 是 `{title, project, status, priority, updated}`，
 *   中文（`标题: …`）只是**文件里的 YAML 键名**，解析后已映射成英文。
 *   2026-10-27 第一版按 `fm.标题` 写，断言一跑全是空串 —— 这就是"没跑过的断言等于没写"。
 * ⚠ `project` 可能是数组（`项目: [fangcun-base]`，老卡还有裸标量）：两种都要接住，
 *   否则项目列会变成空串或者 `a,b` 黏在一起的分不清形态。
 */
export function taskToNeverReadInput(t: any): NeverReadInput {
  const fm = t?.fm || {}
  const project = fm.project
  return {
    id: String(t?.id ?? fm.id ?? ''),
    title: String(fm.title ?? ''),
    project: Array.isArray(project) ? project.join(' / ') : String(project ?? ''),
    status: String(fm.status ?? ''),
    priority: String(fm.priority ?? ''),
    updated: fm.updated ?? '',
  }
}
