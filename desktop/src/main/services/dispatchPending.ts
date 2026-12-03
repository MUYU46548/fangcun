/**
 * 「这份派单还躺在队列里吗」—— 2026-12-03 · 暮雨
 *
 * 原话：「不开 DSH 直接在方寸内派单，没开 DSH 居然也给我把日志标进行中，如果再过一个月
 *   DSH 还没开呢？横幅冒一下就没了，以为能免责？日志本身也没有任何标记，
 *   鬼知道到底派出去没有？」
 *
 * 病根不是文案，是**没有一处持久状态**：方寸写完文件就弹一条 toast，toast 几秒后消失，
 * 之后界面与"从没派过"完全一样。而消费方（DSH 里的插件）不在场时，文件就静静躺着。
 *
 * ## 为什么用「队列文件本身」当状态源
 * 消费方拿走一份就删一份（`dispatchConfig.pendingDispatchCount` 的口径也是"目录里还剩几份"）。
 * 所以**文件在 = 还没人接，文件没了 = 已被取走**，这是唯一不会撒谎的信号：
 * 不需要另存一份 pending.json（那种副本迟早与真实队列脱节，然后又是一次"界面说假话"）。
 *
 * ## 能拿到什么
 * 派单文件开头的注释块（`<!-- fangcun-dispatch v1 … -->`）里有 project / at / kind / chars；
 * 2026-12-03 起还写 `logId` —— 有了它，日志页才能把「这一份是那张日志派出去的」对上号。
 * 旧文件没有 logId：它们仍算"整页有一份在排队"，只是挂不到具体日志上（不猜、不乱配）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { dispatchDir } from './contextPack'

export interface PendingDispatch {
  /** 文件名（`dispatch-<项目>-<14位时间戳>.md`） */
  file: string
  /** 项目 id（从文件头取，取不到就从文件名前缀兜底） */
  project: string
  /** 从哪条日志派出去的；旧文件没有这个字段 → 空串 */
  logId: string
  kind: string
  /** 派单时刻（ISO；认不出 → 空串） */
  at: string
  /** 写进任务书的字数（0 = 没写） */
  chars: number
  /** 距今多少毫秒（认不出 at → null，绝不编 0） */
  ageMs: number | null
}

/** 头部注释块：`<!-- fangcun-dispatch v1` … `-->`，每行 `key: value` */
const HEAD_RE = /^<!--\s*fangcun-dispatch\b[^\n]*\n([\s\S]*?)-->/m

export function parseDispatchHeader(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  const m = HEAD_RE.exec(String(text || ''))
  if (!m) return out
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    const k = line.slice(0, i).trim()
    const v = line.slice(i + 1).trim()
    if (k) out[k] = v
  }
  return out
}

/** 文件名里的 14 位时间戳 → ms（UTC）；认不出 → NaN（不折算成 0） */
function nameTimeMs(file: string): number {
  const m = /-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\.md$/.exec(String(file || ''))
  if (!m) return NaN
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]))
}

/**
 * 列出目录里**还没被取走**的派单。永不抛：目录不存在 / 读不动 → 空数组。
 * 排序：新的在前（用户最关心"我刚点的那份"）。
 *
 * @param now  现在（测试注入用）
 * @param dir  队列目录（默认 `.dispatch-dsh`；测试传临时目录，绝不碰真数据）
 */
export function listPendingDispatches(now: number = Date.now(), dir?: string): PendingDispatch[] {
  const base = dir || dispatchDir()
  let names: string[] = []
  try { names = fs.readdirSync(base) } catch { return [] }
  const out: PendingDispatch[] = []
  for (const name of names) {
    // 只认队列里的派单文件；snapshots/ 与 rejected/ 是子目录，天然进不来
    if (!/^dispatch-.*\.md$/.test(name)) continue
    let text = ''
    try { text = fs.readFileSync(path.join(base, name), 'utf-8') } catch { continue }
    const h = parseDispatchHeader(text)
    // 没有头部 = 不是方寸写的那种文件（手放进去的、别的工具写的）→ 不认，免得报假警
    if (!h.project && !h.at && !h.kind) continue
    const atMs = Date.parse(String(h.at || '')) || nameTimeMs(name)
    const ts = Number.isFinite(atMs) ? atMs : NaN
    out.push({
      file: name,
      project: String(h.project || '').trim(),
      logId: String(h.logId || '').trim(),
      kind: String(h.kind || '').trim(),
      at: Number.isFinite(ts) ? new Date(ts).toISOString() : '',
      chars: Number(h.chars) > 0 ? Number(h.chars) : 0,
      ageMs: Number.isFinite(ts) ? Math.max(0, now - ts) : null,
    })
  }
  out.sort((a, b) => {
    const ta = a.ageMs === null ? Number.MAX_SAFE_INTEGER : a.ageMs
    const tb = b.ageMs === null ? Number.MAX_SAFE_INTEGER : b.ageMs
    return ta - tb
  })
  return out
}
