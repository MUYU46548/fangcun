/**
 * 开工拷问（2026-11-28 · 暮雨拍板）
 *
 * 由来：暮雨「方寸不会问AI，每次都要我问。我每次都攻击根基，反复拷问，才勉强能做出一点好东西。」
 * 这一模块把「用户拷问 AI」的前 5 问固化成**口径**：
 *   · 任务书里下发 5 问（`INTERROGATION_BRIEF`）；
 *   · agent 必须把答案写进卡片正文的 `## 开工拷问` 一节；
 *   · 状态进「进行中」/「待验收」前由 `interrogationGate()` 硬闸。
 *
 * 为什么放在 shared：主进程（MCP 闸）与测试都 import 同一份判法 ——
 * 写在 tools.ts 里就只能靠“看一眼界面对不对”。
 *
 * ⚠ 这里只做**格式与最低证据**检查，不做质量评分（质量裁决会死循环）。
 *   答得对不对由人/后续 review 判断；这一层只拦“没答 / 空话 / 没有验收方式”。
 */

export const INTERROGATION_HEADING = '## 开工拷问'

export const INTERROGATION_KEYS = ['证据', '最小改动', '完成判据', '反例', '替代方案'] as const
export type InterrogationKey = typeof INTERROGATION_KEYS[number]

export interface InterrogationIssue {
  key: string
  why: string
}

export interface InterrogationCheck {
  ok: boolean
  missing: string[]
  weak: InterrogationIssue[]
  error: string
}

/** 任务书里的 5 问（Python 侧 `_build_prompt` 有同一份文本；改一处必须改两处） */
export const INTERROGATION_BRIEF = `## 开工拷问（先答再动手 —— 方寸硬闸）

动任何卡之前，先读**那张卡**的 \`## 方案\` / \`## 验收线\` / \`## 范围外\`；再把下面 5 行**追加**到卡正文末尾（用 \`fangcun_write update\` 改 body，别只传这一节、别把原正文冲掉），缺一不可：

- 证据：<文件路径:符号 / 卡 id / 用户原话>（不许只写“用户要求”）
- 最小改动：<改哪几个文件；明确**不改什么**>
- 完成判据：<一条机器可判的 \`cmd:\` / \`file:\` / \`str:\` / \`num:\`>
- 反例：<什么情况下这个方案是错的？你怎么发现？>
- 替代方案：<如果推翻这个方案，最可能的另一种做法是什么？为什么不选？>

**没写、写空、或只有“按要求做”这类空话 → 卡进不了「进行中」/「待验收」。**
这不是形式：方寸按这 5 行检查；答不出来，说明还没想清。`

const PLACEHOLDER = /^(无|没有|暂无|待补|待定|todo|tbd|n\/a|不知道|随便|看情况|按要求做|按需)[。.!！?？\s]*$/i

/** 把 `替代` / `判据` 这两种简写归到正式键 */
function canonicalKey(raw: string): InterrogationKey | null {
  const k = String(raw || '').trim()
  if (k === '证据') return '证据'
  if (k === '最小改动') return '最小改动'
  if (k === '完成判据' || k === '判据' || k === '验收判据') return '完成判据'
  if (k === '反例' || k === '失败条件') return '反例'
  if (k === '替代方案' || k === '替代') return '替代方案'
  return null
}

/** 抽卡片正文里的 `## 开工拷问` 一节；没有这一节返回空对象 */
export function parseInterrogation(body: string): Partial<Record<InterrogationKey, string>> {
  const text = String(body || '').replace(/\r\n?/g, '\n')
  const head = /^##\s*开工拷问(?:\s*[（(][^\n）)]*[）)])?\s*$/m.exec(text)
  if (!head) return {}
  const start = head.index + head[0].length
  const rest = text.slice(start)
  const next = /^##\s+/m.exec(rest)
  const section = next ? rest.slice(0, next.index) : rest
  const out: Partial<Record<InterrogationKey, string>> = {}
  for (const line of section.split('\n')) {
    const m = /^\s*[-*]\s*([^：:]{1,12})\s*[：:]\s*(.*)$/.exec(line)
    if (!m) continue
    const key = canonicalKey(m[1])
    if (!key) continue
    out[key] = String(m[2] || '').trim()
  }
  return out
}

function evidenceOk(s: string): boolean {
  return /([A-Za-z]:)?[\\/]?[\w.\-一-龥]+(?:[\\/][\w.\-一-龥]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|vue|ya?ml|txt|html|css)|task-\d{8}-\d{3}|D-\d{3}|「[^」]{4,}」|"[^"]{4,}"|'[^']{4,}'/.test(s)
}

/** 检查一张卡的正文是否写全 5 答；`ok=false` 时 `error` 可直接回给 agent */
export function checkInterrogation(body: string): InterrogationCheck {
  const answers = parseInterrogation(body)
  const missing: string[] = []
  const weak: InterrogationIssue[] = []
  for (const key of INTERROGATION_KEYS) {
    const raw = String(answers[key] || '').trim()
    if (!raw) { missing.push(key); continue }
    if (PLACEHOLDER.test(raw)) { weak.push({ key, why: '空话/占位' }); continue }
    if (key === '证据' && (raw.length < 6 || !evidenceOk(raw))) {
      weak.push({ key, why: '要给出文件路径 / 卡 id / 引用原话' })
    } else if (key === '最小改动' && (raw.length < 6 || !/不改|不碰|范围外|只改|仅改|只动|不动/.test(raw))) {
      weak.push({ key, why: '要写清楚“不改什么”（不改/不碰/范围外）' })
    } else if (key === '完成判据' && !/(^|\s)(cmd|file|str|num)\s*[：:]/i.test(raw)) {
      weak.push({ key, why: '要一条机器判据：cmd: / file: / str: / num:' })
    } else if ((key === '反例' || key === '替代方案') && raw.length < 10) {
      weak.push({ key, why: '太短，至少写清一个具体条件/做法' })
    }
  }
  const parts: string[] = []
  if (missing.length) parts.push(`缺「${missing.join('、')}」`)
  if (weak.length) parts.push(`太虚：${weak.map((w) => `${w.key}（${w.why}）`).join('；')}`)
  return { ok: !missing.length && !weak.length, missing, weak, error: parts.join('；') }
}

export interface InterrogationGateResult {
  /** 这个状态是不是必须过拷问闸（进行中 / 待验收） */
  required: boolean
  ok: boolean
  error: string
  missing: string[]
  weak: InterrogationIssue[]
}

/**
 * 状态闸：进「进行中」/「待验收」必须有完整的 5 答。
 * 返回 `required=false` 表示这个状态不归它管（待办 / 完成 / 驳回 …）。
 */
export function interrogationGate(status: string, body: string): InterrogationGateResult {
  const s = String(status || '').trim()
  const required = s === '进行中' || s === '待验收'
  if (!required) return { required: false, ok: true, error: '', missing: [], weak: [] }
  const c = checkInterrogation(body)
  return {
    required: true,
    ok: c.ok,
    missing: c.missing,
    weak: c.weak,
    error: c.ok ? '' : `开工拷问未通过：${c.error}。先在卡正文写「## 开工拷问」5 行（证据/最小改动/完成判据/反例/替代方案），再改状态。`,
  }
}

/* ─────────────────────────────────────────────────────────────────────────
 * 收工闸 + 在制闸（2026-11-29 · 暮雨：「用机制锁死，而不是等模型自觉。默认模型是傻逼。」）
 *
 * 由来：2026-11-29 复核 6 张卡，**5 张早做完了却还躺在「待办」**，只有 1 张真差一半。
 *   同一天全量体检：228 张未完成卡里 131 张超过 7 天没动，8 张挂着「进行中」晾了 7 天以上。
 *   结论：坏的不是「不会做」，是**没人回来结**。开工拷问只管"开之前想清楚"，
 *   没有任何东西管"干完之后必须交出证据"和"手上同时开着十几张"。
 *
 * 所以加两道**只拦 agent 面**的闸（MCP / CLI；用户界面走 IPC，不经过这里 ——
 *   不能逼用户在界面上写作业，人是免检的）：
 *
 *   ① 收工闸 `closureGate`：进「待验收」必须有 `## 结果记录`（或 frontmatter 的 `结果记录`），
 *      且不是空话、且带可查证据（文件路径 / cmd: / N/M / commit / 卡 id）。
 *   ② 在制闸 `wipGate`：同项目「进行中」已有 WIP_LIMIT 张（且不含本卡）→ 不许再开新的。
 *      "先结一张，再开一张" —— 这是唯一能逼出吞吐量的形状。
 *
 * ⚠ 两道闸都只判**格式与最低证据**，不判质量（质量裁决会死循环，且那是人的签字权）。
 * ───────────────────────────────────────────────────────────────────────── */

export const RESULT_HEADING = '## 结果记录'

/** 默认在制上限（同项目「进行中」张数）。改这里就是改全仓口径（Python 侧同一常量）。 */
export const WIP_LIMIT = 4

/** 抽「结果记录」：正文 `## 结果记录` 段优先，其次 frontmatter 的 `结果记录` 字段（CLI 写的是字段） */
export function parseResultRecord(body: string, field?: string): string {
  const text = String(body || '').replace(/\r\n?/g, '\n')
  const head = /^##\s*结果记录(?:\s*[（(][^\n）)]*[）)])?\s*$/m.exec(text)
  let sec = ''
  if (head) {
    const rest = text.slice(head.index + head[0].length)
    const next = /^##\s+/m.exec(rest)
    sec = next ? rest.slice(0, next.index) : rest
  }
  return [sec, String(field || '')].filter((s) => s.trim()).join('\n').trim()
}

/** 结果记录里至少要有一种"能去查"的东西 —— 不是"已完成""搞定了"这种话 */
const RESULT_EVIDENCE = new RegExp([
  '([A-Za-z]:)?[\\\\/]?[\\w.\\-一-龥]+(?:[\\\\/][\\w.\\-一-龥]+)*\\.(?:ts|tsx|js|cjs|mjs|py|md|json|vue|ya?ml|txt|html|css)',
  'cmd\\s*[:：]',
  '\\d+\\s*/\\s*\\d+',
  '通过\\s*\\d+',
  'commit\\s+[0-9a-f]{7,}',
  'task-\\d{8}-\\d{3}',
  'D-\\d{3}',
].join('|'), 'i')

export interface ClosureCheck {
  ok: boolean
  chars: number
  error: string
}

/** 收工证据检查：有没有结果记录、是不是空话、有没有可查证据 */
export function checkClosure(body: string, field?: string): ClosureCheck {
  const raw = parseResultRecord(body, field)
  const text = raw.replace(/\s+/g, ' ').trim()
  if (!text) {
    return {
      ok: false,
      chars: 0,
      error: '收工闸未通过：进「待验收」前必须在卡里写「## 结果记录」（改了什么 + 验证结果）。'
        + '一条都没有 = 没人知道这活干成什么样。',
    }
  }
  if (PLACEHOLDER.test(text)) {
    return { ok: false, chars: text.length, error: '收工闸未通过：「结果记录」只有一句空话（无/待补之类），不算交差。' }
  }
  if (text.length < 8) {
    return {
      ok: false,
      chars: text.length,
      error: `收工闸未通过：「结果记录」只有 ${text.length} 字，太短 —— 至少写清「改了什么」和「怎么验的」。`,
    }
  }
  if (!RESULT_EVIDENCE.test(text)) {
    return {
      ok: false,
      chars: text.length,
      error: '收工闸未通过：「结果记录」里没有任何可查的东西。'
        + '至少给一条：文件路径 / 跑过的命令（cmd:） / 通过 N/M / commit 号 / 卡 id。',
    }
  }
  return { ok: true, chars: text.length, error: '' }
}

export interface ClosureGateResult {
  required: boolean
  ok: boolean
  error: string
}

/** 状态闸：只有进「待验收」要过收工闸（「进行中」看的是开工拷问） */
export function closureGate(status: string, body: string, field?: string): ClosureGateResult {
  if (String(status || '').trim() !== '待验收') return { required: false, ok: true, error: '' }
  const c = checkClosure(body, field)
  return { required: true, ok: c.ok, error: c.error }
}

export interface WipGateResult {
  ok: boolean
  doing: number
  limit: number
  error: string
}

/**
 * 在制闸：同项目「进行中」张数（**不含本卡**）到上限就不许再开。
 * 只拦 agent 面：模型一次只该推一件事，推不完不许开下一件。
 */
export function wipGate(doingSameProject: number, limit = WIP_LIMIT): WipGateResult {
  const doing = Math.max(0, Number(doingSameProject) || 0)
  const lim = Math.max(1, Number(limit) || WIP_LIMIT)
  if (doing < lim) return { ok: true, doing, limit: lim, error: '' }
  return {
    ok: false,
    doing,
    limit: lim,
    error: `在制闸未通过：这个项目已经有 ${doing} 张「进行中」（上限 ${lim}）。`
      + '先把其中一张推到「待验收」（要写「## 结果记录」）或写清卡在谁，再开新卡。'
      + '一次只推一件事，推不完不许开下一件。',
  }
}

