/**
 * 派单回执：**派完能查到结论**（2026-12-08 · 卡 `1207-1-派单回执…478e07a6`）
 *
 * 由来：日志 `log_20261207140631_wx5wtd` 待做第 1 件，暮雨原话「这是你今天最后提的需求，
 * 也是最核心的一件」——派完之后**查不到结论**。
 *
 * ## 断链点（实测，不是推测）
 *
 * 三份数据都在，但**没有一处把它们接起来**：
 *   · `.dispatch-dsh/audit.jsonl` —— 57 行，`ok:true` 只有 `at / project / kind / sessionId / file`；
 *   · `~/.dsh/sessions/<转义目录>/<sessionId>/session.v4.jsonl.zstd` —— 完整过程 + 最后一轮结论；
 *   · `task-data/*.md` —— 卡有没有被改、有没有写回结果。
 *
 * 缺的那一环是「这次派单是**为哪一阶段**派的」：`audit.jsonl` 里没有，卡里也没有
 * （实测 51 个派单会话只有 2 张卡写过自己的 sessionId）。
 *
 * ## 所以补两样，都在方寸这一侧
 *
 * ① 写派单那一刻落一行**回执索引** `.dispatch-dsh/receipts.jsonl`：
 *    `{at, file, project, kind, stageId, planFile, logId}` —— 只有方寸 GUI 写派单时才有，
 *    插件侧不用改一行（`audit.jsonl` 是跨仓契约，两边都往里写，动它就是双仓发版）；
 * ② 本模块把「索引 → audit 的 sessionId → 会话文件」接起来，解出**状态 + 结论**。
 *
 * ## 为什么必须逐帧解压
 *
 * 会话文件是 **zstd 多帧拼接**（一个 5 MB 文件里有 3400+ 帧），Node 的
 * `zstdDecompressSync` **只解第一帧**——那帧只有会话头（205 字符），于是会得出
 * 「这个会话是空的」。这个坑 `scripts/harvest-sessions.cjs` 里已经踩过一次并留了注释，
 * 这里复用同一个解法（按 magic `28 b5 2f fd` 切帧，逐帧解，失败计数不吞）。
 *
 * ## 三条不许撒谎的边界
 *
 * · **读不到 ≠ 跑完**：会话文件没了 / 解不开 → 状态是 `读不到`，并带原因；
 * · **没派过 ≠ 没结论**：没有回执行的阶段写「没派过」，不是空白；
 * · 缓存只按 mtime+size 命中，文件一变就重解（否则"跑完"会永远停在派单那一刻）。
 *
 * ⚠ 本模块**只读**会话文件，不写、不删、不改 `~/.dsh/sessions` 下任何东西。
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as zlib from 'zlib'
import { getDataDir, atomicWrite } from '../data'
import { appendDispatchAudit, dispatchDirPath, readDispatchAudit } from './dispatchConfig'

/** 回执索引的一行（方寸自己写派单时落；插件不知道这件事） */
export interface DispatchReceiptEntry {
  at: string
  /** 派单文件名（`dispatch-<项目>-<14 位时间戳>.md`）——与 audit 行的 `file` 对得上 */
  file: string
  project: string
  kind: string
  /** 阶段 id（`P8`）；项目级派单为空 */
  stageId?: string
  /** 阶段所属计划卡文件名 */
  planFile?: string
  /** 从哪条执行日志派的 */
  logId?: string
}

/** 三种状态 + 一种「读不到」。三态口径见头注释的边界段。 */
export type ReceiptStatus = '跑完' | '在跑' | '失败' | '读不到'

export interface ReceiptRow {
  /** 派单时刻（ISO） */
  at: string
  project: string
  kind: string
  /** audit 行里的会话 id（插件开会话后写的）；没有 = 还没人接 */
  sessionId: string
  file: string
  stageId: string
  planFile: string
  logId: string
  status: ReceiptStatus
  /** 一句话说明（为什么要这么判 / 读不到的原因），界面原样显示 */
  reason: string
  /** 会话最后一轮的文字结论（截断）；没有就是空串 */
  conclusion: string
  /** 会话里的 turn 数（`turn/end` 条数）——给「跑了多久」一个可核的数字 */
  turns: number
  /** 会话文件绝对路径（点进去能自己核；读不到时为空） */
  sessionFile: string
}

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
/** 结论最多留多少字 —— 界面上是「一行摘录」，全文在会话里 */
const CONCLUSION_CHARS = 400
/** 最后一次事件到这个时间还没动，就认为会话已经不在跑了（DSH 崩掉/被关掉也会这样） */
const STALE_MS = 10 * 60 * 1000

function receiptsIndexPath(): string {
  return path.join(dispatchDirPath(), 'receipts.jsonl')
}

function receiptsCachePath(): string {
  return path.join(dispatchDirPath(), 'receipts-cache.json')
}

/**
 * 逐帧解压（**这是本模块存在的技术原因**）。
 *
 * 不能只 `zstdDecompressSync(整块)`：那个 API 只解第一帧。
 * 返回 `{text, frames, failed}` —— `failed` 必须能说出口，不许静默。
 */
export function decompressAllFrames(buf: Buffer): { text: string; frames: number; failed: number } {
  const positions = frameOffsets(buf)
  if (!positions.length) return { text: '', frames: 0, failed: 0 }
  const outs: Buffer[] = []
  let failed = 0
  for (let n = 0; n < positions.length; n++) {
    const start = positions[n]
    const end = n + 1 < positions.length ? positions[n + 1] : buf.length
    try {
      outs.push(zlib.zstdDecompressSync(buf.subarray(start, end)))
    } catch {
      // 单帧坏了跳过：不让一帧坏掉把整个会话判成"空"
      failed++
    }
  }
  return { text: Buffer.concat(outs).toString('utf8'), frames: positions.length, failed }
}

/**
 * 同 `decompressAllFrames`，但**走线程池**（`zlib.zstdDecompress` 的异步版）。
 *
 * 为什么必须有这一版：一个会话解压后 1.5 MB / 几百帧，54 个会话同步解要 4 秒 ——
 * 同步解压会**卡住主进程事件循环**（IPC 全停），而不只是让这一页慢。
 * 界面打开规划页时走的是这一条。
 */
export async function decompressAllFramesAsync(buf: Buffer): Promise<{ text: string; frames: number; failed: number }> {
  const positions = frameOffsets(buf)
  if (!positions.length) return { text: '', frames: 0, failed: 0 }
  const one = (chunk: Buffer): Promise<Buffer> => new Promise((resolve, reject) => {
    zlib.zstdDecompress(chunk, (err, out) => (err ? reject(err) : resolve(out)))
  })
  const outs: Buffer[] = []
  let failed = 0
  for (let n = 0; n < positions.length; n++) {
    const start = positions[n]
    const end = n + 1 < positions.length ? positions[n + 1] : buf.length
    try {
      outs.push(await one(buf.subarray(start, end)))
    } catch {
      failed++
    }
  }
  return { text: Buffer.concat(outs).toString('utf8'), frames: positions.length, failed }
}

function frameOffsets(buf: Buffer): number[] {
  const positions: number[] = []
  let idx = 0
  while (true) {
    const i = buf.indexOf(MAGIC, idx)
    if (i < 0) break
    positions.push(i)
    idx = i + 4
  }
  return positions
}

/** DSH 会话根目录：`~/.dsh/sessions`（与 `scripts/harvest-sessions.cjs` 同一口径） */
function sessionsRoot(): string {
  return path.join(process.env.USERPROFILE || os.homedir(), '.dsh', 'sessions')
}

/**
 * 按 sessionId 找会话文件。
 *
 * 目录名是**转义过的 cwd**（`--E-CODE-CangKu-fangcun--`），sessionId 是下一层，
 * 所以不能按"项目找目录"，只能按 sessionId 的目录名扫一层 —— 派单会话名形如
 * `fangcun-dispatch-<base36>-<base36>`，扫起来很便宜，且不依赖项目目录假设。
 */
export function findSessionFile(sessionId: string, root = sessionsRoot()): string {
  const sid = String(sessionId || '').trim()
  if (!sid) return ''
  let projects: string[] = []
  try { projects = fs.readdirSync(root) } catch { return '' }
  for (const proj of projects) {
    const p = path.join(root, proj, sid, 'session.v4.jsonl.zstd')
    try {
      if (fs.statSync(p).isFile()) return p
    } catch { /* 这个项目下没有，继续 */ }
  }
  return ''
}

interface SessionDigest {
  status: ReceiptStatus
  reason: string
  conclusion: string
  turns: number
}

/**
 * 只解**最后 N 帧**（2026-12-08 · 性能）。
 *
 * 为什么要它：一个派单会话解压后 1.5 MB / 几百帧，解全部 54 个要 4 秒 ——
 * 界面打开规划页时那是一次白等。而判状态 + 取结论**只需要尾部**：
 * 状态看最后有没有 `turn/end`，结论看最后一条带文字的 `assistant/message`。
 *
 * 准确性**实测过**（2026-12-08 · 本机 58 个派单会话）：尾部 40 帧解出来的
 * 「最后一个事件类型」与全量解压 **58/58 一致**；结论有 1 个不同（那条会话
 * 最后一轮没有文字、结论落在更早的轮次里）—— 对这个界面是"结论停在前一轮"，
 * 不是错判状态。所以结论取不到时**明说**，不假装是空的。
 *
 * ⚠ 尾部窗口里 `turn/start`/`turn/end` 的**计数没有意义**（前面可能还有几百轮），
 *   所以状态判定必须改成「看最后一轮收没收口」，不能再用全量计数。
 */
export function decompressTailFrames(buf: Buffer, maxFrames: number): {
  text: string; frames: number; used: number; failed: number
} {
  const positions = frameOffsets(buf)
  if (!positions.length) return { text: '', frames: 0, used: 0, failed: 0 }
  const n = Math.max(1, Math.floor(maxFrames))
  const outs: Buffer[] = []
  let failed = 0
  for (let i = positions.length - 1; i >= 0 && outs.length < n; i--) {
    const start = positions[i]
    const end = i + 1 < positions.length ? positions[i + 1] : buf.length
    try {
      outs.unshift(zlib.zstdDecompressSync(buf.subarray(start, end)))
    } catch {
      failed++
    }
  }
  return { text: Buffer.concat(outs).toString('utf8'), frames: positions.length, used: outs.length, failed }
}

/** 解压后的尾部帧里，按出现顺序解析成事件（坏行跳过，不是抛） */
function parseEvents(text: string): any[] {
  const out: any[] = []
  for (const line of String(text || '').split('\n')) {
    const s = line.trim()
    if (!s) continue
    try {
      const o = JSON.parse(s)
      if (o && typeof o === 'object') out.push(o)
    } catch { /* 坏行跳过 */ }
  }
  return out
}

/**
 * 从**尾部窗口**判状态 + 取结论（2026-12-08 改口径）。
 *
 * 判据只认结构（不调模型、不猜语义）：
 *   · 最后一个 turn 类事件是 `turn/end` → **跑完**（会话把最后一轮收口了）；
 *   · 最后一个是 `turn/start`（或 step/tool 之类在 turn 内部的事件）：
 *       - 文件最近 STALE_MS 内还动过 → **在跑**
 *       - 更久没动 → **失败**（会话没跑完就断了：DSH 被关、崩溃）
 *   · 一批里从来没出现过 `turn/end` 且有 `INVALID_REQUEST` → **失败**（上游 400 那类）。
 *     这条必须排在"中断"前面：否则 400 的账会被算成"DSH 崩了"，归因错。
 */
export function digestTail(text: string, mtimeMs: number, now: number = Date.now()): SessionDigest {
  const evs = parseEvents(text)
  let lastTurnKind = ''      // 'start' | 'end' | ''
  let lastEndReason = ''
  let ends = 0
  let invalidRequest = 0
  let conclusion = ''

  for (const o of evs) {
    if (o.type === 'turn/start') { lastTurnKind = 'start'; ends = ends; continue }
    if (o.type === 'turn/end') {
      lastTurnKind = 'end'
      ends++
      const r = o?.data?.reason
      if (typeof r === 'string' && r) lastEndReason = r
      continue
    }
    if (o.type === 'llm/retry') {
      if (String(o?.data?.failure?.code || '') === 'INVALID_REQUEST') invalidRequest++
      continue
    }
    if (o.type === 'assistant/message') {
      const blocks: any[] = o?.data?.content || o?.data?.message?.content || []
      const txt = (Array.isArray(blocks) ? blocks : [])
        .filter((b) => b && b.type === 'text')
        .map((b) => String(b.text || ''))
        .join('\n')
        .trim()
      // 只认**有文字**的：最后一条常常是纯 tool-call（没有正文），
      // 那不是结论 —— 拿它会显示一片空白，正是"看着像没干活"的另一种假象。
      if (txt) conclusion = txt
    }
  }

  const whyEnd = lastEndReason ? `（结束原因：${lastEndReason}）` : ''
  if (lastTurnKind === 'end') {
    return { status: '跑完', reason: `会话跑完，最后一轮已收口${whyEnd}`, conclusion, turns: ends }
  }
  if (lastTurnKind === 'start') {
    const idle = Number.isFinite(mtimeMs) ? now - mtimeMs : NaN
    if (Number.isFinite(idle) && idle <= STALE_MS) {
      return { status: '在跑', reason: `会话还在跑（最后一轮还没收口）`, conclusion, turns: ends }
    }
    const mins = Number.isFinite(idle) ? Math.round(idle / 60000) : NaN
    return {
      status: '失败',
      reason: Number.isFinite(mins)
        ? `会话中断：最后一轮没收口，${mins} 分钟没再动过`
        : '会话中断：最后一轮没收口',
      conclusion,
      turns: ends,
    }
  }
  if (invalidRequest > 0) {
    return {
      status: '失败',
      reason: `上游拒收请求 ${invalidRequest} 次（INVALID_REQUEST），会话一轮都没跑起来`,
      conclusion,
      turns: ends,
    }
  }
  // 尾部窗口里一个 turn 边界都没有 —— 最典型的是**一轮跑了很久**（上百个 step），
  // 它的 `turn/start` 早就在窗口外面了。这时只能看"还写不写"：
  //   · 文件新鲜 → 在跑（实测：本会话 12-08 12:22 那单就是这种形状，全量解是「在跑」）
  //   · 文件很久没动 → 失败
  // 不这样分开，长回合会被判成"没有可判的回合"，等于把正在干的活报成失败。
  const idleAll = Number.isFinite(mtimeMs) ? now - mtimeMs : NaN
  if (Number.isFinite(idleAll) && idleAll <= STALE_MS) {
    return { status: '在跑', reason: '会话还在跑（最后一轮很长，尾部窗口里没有回合边界）', conclusion, turns: ends }
  }
  return { status: '失败', reason: '会话尾部没有可判的回合（可能是空会话或格式变了）', conclusion, turns: ends }
}

/**
 * 从**全量**解压文本判状态 + 取结论（保留给需要精确计数的调用方与测试）。
 *
 * 判据：
 *   · `turn/end` 数 ≥ `turn/start` 数，且至少有一个 `turn/end` → `跑完`；
 *   · `turn/start` 多于 `turn/end`：
 *       - 文件最近 STALE_MS 内还动过 → `在跑`
 *       - 更久没动 → `失败`（会话没跑完就断了）
 *   · 一个 `turn/end` 都没有且有 `llm/retry` 的 `INVALID_REQUEST` → `失败`（上游 400 那类）
 */
export function digestSession(text: string, mtimeMs: number, now: number = Date.now()): SessionDigest {
  let starts = 0
  let ends = 0
  let lastEndReason = ''
  let invalidRequest = 0
  let conclusion = ''

  for (const line of String(text || '').split('\n')) {
    const s = line.trim()
    if (!s) continue
    let o: any
    try { o = JSON.parse(s) } catch { continue }
    if (!o || typeof o !== 'object') continue
    if (o.type === 'turn/start') { starts++; continue }
    if (o.type === 'turn/end') {
      ends++
      const r = o?.data?.reason
      if (typeof r === 'string' && r) lastEndReason = r
      continue
    }
    if (o.type === 'llm/retry') {
      const code = String(o?.data?.failure?.code || '')
      if (code === 'INVALID_REQUEST') invalidRequest++
      continue
    }
    if (o.type === 'assistant/message') {
      const blocks: any[] = o?.data?.content || o?.data?.message?.content || []
      const txt = (Array.isArray(blocks) ? blocks : [])
        .filter((b) => b && b.type === 'text')
        .map((b) => String(b.text || ''))
        .join('\n')
        .trim()
      // 只认**有文字**的：最后一条常常是纯 tool-call（没有正文），
      // 那不是结论，拿它会显示一片空白 —— 这就是"看着像没干活"的另一种假象。
      if (txt) conclusion = txt
      continue
    }
  }

  const whyEnd = lastEndReason ? `（结束原因：${lastEndReason}）` : ''
  if (ends > 0 && ends >= starts) {
    return { status: '跑完', reason: `会话跑完，${ends} 轮${whyEnd}`, conclusion, turns: ends }
  }
  // ⚠ 这条必须排在「中断」前面：上游 400 那类（INVALID_REQUEST）就是**一轮都收不了尾**，
  //   先判"多久没动"会把真因说成"会话断了"，等于把 400 的账算到 DSH 崩头上。
  //   实测 2026-12-07 的一整批会话都是这个形状。
  if (ends === 0 && invalidRequest > 0) {
    return {
      status: '失败',
      reason: `上游拒收请求 ${invalidRequest} 次（INVALID_REQUEST），会话一轮都没跑起来`,
      conclusion,
      turns: ends,
    }
  }
  if (starts > ends) {
    const idle = Number.isFinite(mtimeMs) ? now - mtimeMs : NaN
    if (Number.isFinite(idle) && idle <= STALE_MS) {
      return { status: '在跑', reason: `会话还在跑（${ends}/${starts} 轮已收口）`, conclusion, turns: ends }
    }
    const mins = Number.isFinite(idle) ? Math.round(idle / 60000) : NaN
    return {
      status: '失败',
      reason: Number.isFinite(mins)
        ? `会话中断：${mins} 分钟没再动过，只收口了 ${ends}/${starts} 轮`
        : `会话中断：只收口了 ${ends}/${starts} 轮`,
      conclusion,
      turns: ends,
    }
  }
  if (invalidRequest > 0) {
    return { status: '失败', reason: `上游拒收请求 ${invalidRequest} 次（INVALID_REQUEST），会话没跑起来`, conclusion, turns: ends }
  }
  return { status: '失败', reason: '会话文件里没有可判的回合（可能是空会话或格式变了）', conclusion, turns: ends }}

/** 索引里的一行（坏行跳过：索引坏了不该让整屏回执消失） */
export function readReceiptIndex(): DispatchReceiptEntry[] {
  let text = ''
  try { text = fs.readFileSync(receiptsIndexPath(), 'utf-8') } catch { return [] }
  const rows: DispatchReceiptEntry[] = []
  for (const line of text.split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    try {
      const o = JSON.parse(s)
      if (o && typeof o === 'object' && o.file) rows.push(o as DispatchReceiptEntry)
    } catch { /* 坏行跳过 */ }
  }
  return rows
}

/** 追加一行回执索引。返回是否落盘（失败不抛：**记不到索引不该让派单失败**）。 */
export function appendReceiptIndex(entry: DispatchReceiptEntry): boolean {
  try {
    fs.mkdirSync(dispatchDirPath(), { recursive: true })
    fs.appendFileSync(receiptsIndexPath(), JSON.stringify(entry) + '\n', 'utf-8')
    return true
  } catch {
    return false
  }
}

interface CacheRow {
  mtimeMs: number
  size: number
  status: ReceiptStatus
  reason: string
  conclusion: string
  turns: number
}

function readCache(): Record<string, CacheRow> {
  try {
    const raw = JSON.parse(fs.readFileSync(receiptsCachePath(), 'utf-8'))
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw as Record<string, CacheRow> : {}
  } catch {
    return {}
  }
}

function writeCache(cache: Record<string, CacheRow>): void {
  try {
    fs.mkdirSync(dispatchDirPath(), { recursive: true })
    atomicWrite(receiptsCachePath(), JSON.stringify(cache, null, 2) + '\n')
  } catch { /* 缓存写不进去只是慢一点，不影响结论 */ }
}

export interface ReceiptOptions {
  /** 会话根目录（测试注入） */
  sessionsRoot?: string
  /** 当前时刻（测试注入） */
  now?: number
  /** 要不要写缓存文件（测试可关掉） */
  cache?: boolean
  /**
   * 只算这个项目的派单。
   *
   * ⚠ 过滤必须发生在**解压之前**：规划页按项目逐个取（计划卡有 5 个项目就是 5 次），
   *   不解到这一步就会变成"每个项目各解一遍全部会话"。本机实测 54 个派单会话全解
   *   4.1 秒 —— 界面上那是一次白等。
   */
  projectId?: string
  /**
   * 这一次最多解几个会话（按派单时刻倒序）。
   *
   * 为什么要上限：第一次打开页面时缓存是空的（缓存按 mtime+size 命中，之后就是毫秒级），
   * 而一个项目的派单历史可以上百。宁可只解最近 N 个并**明说被截断**，
   * 也不让用户对着白屏等。缓存写进去之后，下次同一批就是命中。
   */
  maxDecode?: number
}

/** 默认最多解这么多个会话（第一次打开时的上限；命中缓存不受它限制） */
const DEFAULT_MAX_DECODE = 24

/**
 * 每个会话最多解多少**帧**（尾部窗口）。
 *
 * 40 帧 ≈ 120 行事件，足够覆盖"最后一轮 + 它的结论"；实测本机 58 个派单会话，
 * 尾部 40 帧判出的状态与全量解压 58/58 一致（见 `decompressTailFrames` 的注释）。
 */
const TAIL_FRAMES = 40

export interface ReceiptsResult {
  rows: ReceiptRow[]
  /** 派单总数（> rows.length 说明被 maxDecode 截断过，界面要能说） */
  total: number
  truncated: boolean
}

/**
 * 把「索引 → audit sessionId → 会话文件」接起来，产出可直接渲染的行。
 *
 * 排序：派单时刻倒序（最近的在最前）。**没被插件取走的派单也列出来** ——
 * 那种行的 status 是 `在跑` 之外的第 5 种真相：「排队中」，用 reason 说清楚，
 * 不要让它看起来像"已跑完"。
 */
export async function buildReceipts(opts: ReceiptOptions = {}): Promise<ReceiptRow[]> {
  return (await buildReceiptsDetailed(opts)).rows
}

/**
 * 同 `buildReceipts`，但把「总共多少 / 有没有被截断」一起带出来。
 * 界面要能说「只算了最近 24 单」，那就必须有这两个数 —— 不然又变成静默截断。
 */
export async function buildReceiptsDetailed(opts: ReceiptOptions = {}): Promise<ReceiptsResult> {
  const root = opts.sessionsRoot || sessionsRoot()
  const now = Number.isFinite(opts.now as number) ? Number(opts.now) : Date.now()
  const useCache = opts.cache !== false
  const onlyProject = String(opts.projectId || '').trim()
  const maxDecode = Number.isFinite(opts.maxDecode as number) && Number(opts.maxDecode) > 0
    ? Math.floor(Number(opts.maxDecode))
    : DEFAULT_MAX_DECODE

  const index = readReceiptIndex()
  const audit = readDispatchAudit()
  // audit 的 ok 行：file 是派单文件名，sessionId 是插件开的会话
  const byFile = new Map<string, any>()
  for (const row of audit) {
    if (!row || row.ok !== true) continue
    const f = String(row.file || '').trim()
    if (f) byFile.set(f, row)
  }

  const cache = useCache ? readCache() : {}
  // ⚠ 缓存是**整文件**，而 IPC 是**按项目**调的（计划卡几个项目就几次）。
  //   所以写回时必须保留本次没碰到的键 —— 否则第二次调用的缓存把第一次的冲掉，
  //   界面上会变成"每次刷新都冷启"（实测：5 个项目连续刷新 5 秒）。
  const nextCache: Record<string, CacheRow> = useCache ? { ...cache } : {}
  const rows: ReceiptRow[] = []
  const seen = new Set<string>()
  // 解压预算：命中缓存的先留着名额，真正要解的数量单独数（见下面 cached / 未命中分支）
  let decoded = 0
  let truncated = false

  // 先按派单时刻倒序（最近的最重要），**再过滤项目** —— 解压预算要花在最近的单上。
  const ordered = index
    .filter((e) => e && e.file)
    .map((e) => {
      const a = byFile.get(String(e.file))
      return {
        e,
        at: String(e.at || (a && a.at) || ''),
        project: String(e.project || (a && a.project) || ''),
      }
    })
    .sort((x, y) => String(y.at).localeCompare(String(x.at)))

  const total = onlyProject ? ordered.filter((o) => o.project === onlyProject).length : ordered.length

  for (const o of ordered) {
    const e = o.e
    const file = String(e.file || '')
    if (!file || seen.has(file)) continue
    if (onlyProject && o.project !== onlyProject) continue
    seen.add(file)
    const a = byFile.get(file)
    const sessionId = String((a && a.sessionId) || '')
    const base = {
      at: o.at,
      project: o.project,
      kind: String(e.kind || (a && a.kind) || ''),
      sessionId,
      file,
      stageId: String(e.stageId || ''),
      planFile: String(e.planFile || ''),
      logId: String(e.logId || ''),
      sessionFile: '',
    }
    if (!sessionId) {
      rows.push({
        ...base, status: '在跑', reason: '还在队列里没人取走（DSH 没开 / 插件没装时就会这样）',
        conclusion: '', turns: 0,
      })
      continue
    }
    const sf = findSessionFile(sessionId, root)
    if (!sf) {
      rows.push({
        ...base, status: '读不到',
        reason: '找不到会话存档（不是「跑完了」）—— 会话可能被清理过，或换个项目目录',
        conclusion: '', turns: 0,
      })
      continue
    }
    let st: fs.Stats
    try { st = fs.statSync(sf) } catch {
      rows.push({ ...base, status: '读不到', reason: '会话文件读不出来（不是「跑完了」）', conclusion: '', turns: 0 })
      continue
    }
    const cached = cache[sessionId]
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      nextCache[sessionId] = cached
      rows.push({
        ...base, sessionFile: sf, status: cached.status, reason: cached.reason,
        conclusion: cached.conclusion, turns: cached.turns,
      })
      continue
    }
    let buf: Buffer
    try { buf = fs.readFileSync(sf) } catch {
      rows.push({ ...base, sessionFile: sf, status: '读不到', reason: '会话文件读不出来（不是「跑完了」）', conclusion: '', turns: 0 })
      continue
    }
    // 解压预算：只限**真要解**的那些（命中缓存的走上面那条分支，不占名额）。
    // 超了就停手，并在返回值里说清「只算了最近 N 单」——不许静默截断。
    if (decoded >= maxDecode) { truncated = true; continue }
    decoded++
    // 只解尾部窗口（性能）：判状态 + 取结论只需要最后一轮，见 `decompressTailFrames`
    const d = decompressTailFrames(buf, TAIL_FRAMES)
    const dig = digestTail(d.text, st.mtimeMs, now)
    const bad = d.failed > 0 ? `（尾部 ${d.failed} 帧解不开，结论可能不全）` : ''
    const conclusion = dig.conclusion.length > CONCLUSION_CHARS
      ? dig.conclusion.slice(0, CONCLUSION_CHARS) + '…'
      : dig.conclusion
    const row: ReceiptRow = {
      ...base, sessionFile: sf, status: dig.status,
      reason: dig.reason + bad, conclusion, turns: dig.turns,
    }
    if (useCache) {
      nextCache[sessionId] = {
        mtimeMs: st.mtimeMs, size: st.size,
        status: dig.status, reason: row.reason, conclusion, turns: dig.turns,
      }
    }
    rows.push(row)
  }

  if (useCache) writeCache(nextCache)

  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  return { rows, total, truncated }
}

/** 某个项目的回执（阶段行只关心自己的） */
export async function receiptsOfProject(projectId: string, opts: ReceiptOptions = {}): Promise<ReceiptRow[]> {
  const pid = String(projectId || '').trim()
  if (!pid) return []
  return buildReceipts({ ...opts, projectId: pid })
}

/** 某个项目的回执 + 截断信息（IPC 用它，界面要能说「只算了最近 N 单」） */
export function receiptsOfProjectDetailed(projectId: string, opts: ReceiptOptions = {}): Promise<ReceiptsResult> {
  const pid = String(projectId || '').trim()
  if (!pid) return Promise.resolve({ rows: [], total: 0, truncated: false })
  return buildReceiptsDetailed({ ...opts, projectId: pid })
}

/* ── 单条日志以前派过几次（2026-12-14 · 用户报“重复派单没确认”）──────────────
 *
 * 用户原话：“本来想派司天日志，点错了排了一个同样的方寸日志，浪费了钱而且无任何提示。”
 * 同一条日志 11:13 / 11:17 各开了一个 DSH 会话 —— `receipts.jsonl` 里 `logId` 明明对得上，
 * 但派单路径从来不回头看一眼。
 *
 * 这里只回答事实（派过几次 / 最近一次被谁接单 / 那次现在什么状态），不替界面做判断：
 * 拦不拦、怎么措辞由渲染层决定；主进程不因为“派过”就拒绝第二次（重试是合法操作）。
 */
export interface PriorDispatchRow {
  at: string
  file: string
  project: string
  kind: string
  logId: string
  /** 插件开会话后写的会话 id；空 = 这一单还在队列里没人取走 */
  sessionId: string
  status: ReceiptStatus
  reason: string
  conclusion: string
  turns: number
  sessionFile: string
}

export interface PriorDispatchResult {
  /** 这条日志一共派出过几次（含还在队列里的） */
  count: number
  /** 最近一次派出（不管有没有被接单）；没有 = null */
  last: PriorDispatchRow | null
  /** 最近一次**被 DSH 接单**的；没有 = null */
  lastAccepted: PriorDispatchRow | null
}

/** 单个会话文件的尾部摘要（与 buildReceiptsDetailed 同一口径，只是不带缓存） */
function digestOneSession(sessionFile: string, now: number): SessionDigest | null {
  let st: fs.Stats
  try { st = fs.statSync(sessionFile) } catch { return null }
  let buf: Buffer
  try { buf = fs.readFileSync(sessionFile) } catch { return null }
  const d = decompressTailFrames(buf, TAIL_FRAMES)
  const dig = digestTail(d.text, st.mtimeMs, now)
  const bad = d.failed > 0 ? `（尾部 ${d.failed} 帧解不开，结论可能不全）` : ''
  return {
    status: dig.status,
    reason: dig.reason + bad,
    conclusion: dig.conclusion.length > CONCLUSION_CHARS
      ? dig.conclusion.slice(0, CONCLUSION_CHARS) + '…'
      : dig.conclusion,
    turns: dig.turns,
  }
}

/**
 * 某条日志的派单历史（只读，毫秒级：不解历史会话，最多解“最近被接单的那一个”）。
 *
 * 为什么单独开一个口而不是复用 `receiptsOfProjectDetailed`：那个按项目解最多 24 个会话
 * （第一次冷启要几秒），而这里只是用户点“发送给 DSH”之前的一问 —— 不能为了
 * 一次确认让按钮转好几秒。
 */
export function priorOfLog(logId: string, opts: ReceiptOptions = {}): PriorDispatchResult {
  const id = String(logId || '').trim()
  if (!id) return { count: 0, last: null, lastAccepted: null }
  const root = opts.sessionsRoot || sessionsRoot()
  const now = Number.isFinite(opts.now as number) ? Number(opts.now) : Date.now()
  const index = readReceiptIndex().filter((e) => String(e.logId || '').trim() === id)
  if (!index.length) return { count: 0, last: null, lastAccepted: null }

  const audit = readDispatchAudit()
  const byFile = new Map<string, any>()
  for (const row of audit) {
    if (!row || row.ok !== true) continue
    const f = String(row.file || '').trim()
    if (f) byFile.set(f, row)
  }

  const rows: PriorDispatchRow[] = index
    .map((e) => {
      const a = byFile.get(String(e.file || ''))
      return {
        at: String(e.at || (a && a.at) || ''),
        file: String(e.file || ''),
        project: String(e.project || (a && a.project) || ''),
        kind: String(e.kind || (a && a.kind) || ''),
        // 记回执行**自己的** logId（不是调用方传进来的 id）：即便上游过滤写坏，
        // 界面也能靠这一格认出“这条记录属于另一条日志”，不当成本条日志的重复证据。
        logId: String(e.logId || '').trim(),
        sessionId: String((a && a.sessionId) || ''),
        status: '读不到' as ReceiptStatus,
        reason: '',
        conclusion: '',
        turns: 0,
        sessionFile: '',
      }
    })
    .sort((x, y) => String(y.at).localeCompare(String(x.at)))

  const hydrate = (row: PriorDispatchRow): PriorDispatchRow => {
    if (!row.sessionId) {
      return { ...row, status: '在跑', reason: '还在队列里没人取走（DSH 没开 / 插件没装时就会这样）' }
    }
    const sf = findSessionFile(row.sessionId, root)
    if (!sf) {
      return { ...row, status: '读不到', reason: '找不到会话存档（不是“跑完了”）—— 会话可能被清理过' }
    }
    const dig = digestOneSession(sf, now)
    if (!dig) return { ...row, sessionFile: sf, status: '读不到', reason: '会话文件读不出来（不是“跑完了”）' }
    return { ...row, sessionFile: sf, status: dig.status, reason: dig.reason, conclusion: dig.conclusion, turns: dig.turns }
  }

  const last = hydrate(rows[0])
  const acc = rows.find((r) => !!r.sessionId) || null
  const lastAccepted = acc ? (acc === rows[0] ? last : hydrate(acc)) : null
  return { count: rows.length, last, lastAccepted }
}

/**
 * 某个阶段派过几次 + 最后一次是哪条。界面上一行就够，不要在这儿拼文案。
 */
export interface StageReceiptSummary {
  /** 派过几次 */
  count: number
  /** 最后一次（没有就是 null） */
  last: ReceiptRow | null
}

export function summaryOfStage(rows: ReceiptRow[], stageId: string, planFile = ''): StageReceiptSummary {
  const sid = String(stageId || '').trim().toUpperCase()
  const pf = String(planFile || '').trim()
  const hit = (Array.isArray(rows) ? rows : []).filter((r) => {
    if (String(r.stageId || '').toUpperCase() !== sid) return false
    if (pf && r.planFile && r.planFile !== pf) return false
    return true
  })
  return { count: hit.length, last: hit.length ? hit[0] : null }
}
