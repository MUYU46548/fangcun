/**
 * 开工拷问（2026-11-28 · 暮雨拍板）
 *
 * 由来：暮雨「方寸不会问AI，每次都要我问。我每次都攻击根基，反复拷问，才勉强能做出一点好东西。」
 * 这一模块把“用户拷问 AI”的 6 问固化成**口径**（2026-12-23 加第六问“抄源”）：
 *   · 任务书里下发 6 问（`INTERROGATION_BRIEF`）；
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

export const INTERROGATION_KEYS = ['证据', '最小改动', '完成判据', '反例', '替代方案', '抄源'] as const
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

/** 任务书里的 6 问（Python 侧 `_build_prompt` 有同一份文本；改一处必须改两处） */
export const INTERROGATION_BRIEF = `## 开工拷问（先答再动手 —— 方寸硬闸）

动任何卡之前，先读**那张卡**的 \`## 方案\` / \`## 验收线\` / \`## 范围外\`；再把下面 6 行**追加**到卡正文末尾（用 \`fangcun_write update\` 改 body，别只传这一节、别把原正文冲掉），缺一不可：

- 证据：<文件路径:符号 / 卡 id / 用户原话>（不许只写“用户要求”）
- 最小改动：<改哪几个文件；明确**不改什么**>
- 完成判据：<一条机器可判的 \`cmd:\` / \`file:\` / \`str:\` / \`num:\`>
- 反例：<什么情况下这个方案是错的？你怎么发现？>
- 替代方案：<如果推翻这个方案，最可能的另一种做法是什么？为什么不选？>
- 抄源：<看了哪些世界上的现有实现（外部名称 + 链接 / 抄源台账 \`task-data/抄源/<项目>.md\` 的条目）；抄了哪一条、没抄什么>（没有现成实现就写“没有，另起”+ 为什么）

**没写、写空、或只有“按要求做”这类空话 → 卡进不了「进行中」/「待验收」。**
这不是形式：方寸按这 6 行检查；答不出来，说明还没想清。`

const PLACEHOLDER = /^(无|没有|暂无|待补|待定|todo|tbd|n\/a|不知道|随便|看情况|按要求做|按需)[。.!！?？\s]*$/i

/**
 * 把 `替代` / `判据` 这两种简写归到正式键。
 *
 * 2026-12-05：增补「方案拷问」六个键（卡 `方案拷问闸…d3b4dd11`）——
 * 两节共用同一份行解析器，但各自只认自己那套键，所以这里多认几个别名不会串味。
 */
function canonicalKey(raw: string): string | null {
  const k = String(raw || '').trim()
  if (k === '证据') return '证据'
  if (k === '最小改动') return '最小改动'
  if (k === '完成判据' || k === '判据' || k === '验收判据') return '完成判据'
  if (k === '反例' || k === '失败条件') return '反例'
  if (k === '替代方案' || k === '替代') return '替代方案'
  if (k === '抄源' || k === '参考来源' || k === '现有实现') return '抄源'
  // ── 问询记录的三个键（只在 `## 问询记录` 那一节读）──
  if (k === '待问') return '待问'
  if (k === '澄清') return '澄清'
  if (k === '自决') return '自决'
  if (k === '会错条件' || k === '什么情况下会错' || k === '什么情况下这套会错' || k === '何时会错') return '会错条件'
  if (k === '更小替代' || k === '更小方案' || k === '更小的替代方案' || k === '更小替代方案') return '更小替代'
  if (k === '失效条件' || k === '什么时候该删' || k === '什么时候删') return '失效条件'
  if (k === '谁用' || k === '使用者' || k === '给谁用') return '谁用'
  if (k === '可逆' || k === '可逆性') return '可逆'
  return null
}

/** 抽某一节（`## 开工拷问` / `## 方案拷问`）的 `- 键：值` 行；没有这一节返回空对象 */
function parseKeyedSection(body: string, heading: '开工拷问' | '方案拷问' | '问询记录'): Record<string, string> {
  const text = String(body || '').replace(/\r\n?/g, '\n')
  const head = new RegExp(`^##\\s*${heading}(?:\\s*[（(][^\\n）)]*[）)])?\\s*$`, 'm').exec(text)
  if (!head) return {}
  const start = head.index + head[0].length
  const rest = text.slice(start)
  const next = /^##\s+/m.exec(rest)
  const section = next ? rest.slice(0, next.index) : rest
  const out: Record<string, string> = {}
  for (const line of section.split('\n')) {
    const m = /^\s*[-*]\s*([^：:]{1,12})\s*[：:]\s*(.*)$/.exec(line)
    if (!m) continue
    const key = canonicalKey(m[1])
    if (!key) continue
    out[key] = String(m[2] || '').trim()
  }
  return out
}

/** 抽卡片正文里的 `## 开工拷问` 一节；没有这一节返回空对象 */
export function parseInterrogation(body: string): Record<string, string> {
  return parseKeyedSection(body, '开工拷问')
}

function evidenceOk(s: string): boolean {
  // `mem-YYYYMMDD-NN` 也是证据（2026-12-06 · P24）：但“是不是真的存在”由
  // `checkInquiry` 的 `memoryExists` 再查一次 —— 正则只认形状，不替记忆库背书。
  return /([A-Za-z]:)?[\\/]?[\w.\-一-龥]+(?:[\\/][\w.\-一-龥]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|vue|ya?ml|txt|html|css)|task-\d{8}-\d{3}|D-\d{3}|mem-\d{8}-\d{2}|「[^」]{4,}」|"[^"]{4,}"|'[^']{4,}'/.test(s)
}

/**
 * 抄源（2026-12-23 · 问卷 `1223-约束注入与抄源一问` C1 用户拍板“让施工会话强制”）：
 * 要么给出可查的外部来源（链接 / 抄源台账路径或 S-xx 条目），要么明写“没有，另起”。
 * 只写“参考了某产品/已参考”不算 —— 没链接、没台账 = 不存在。
 */
function copySourceOk(s: string): boolean {
  if (/(https?:\/\/)/i.test(s)) return true
  if (/(task-data[\\/]抄源|抄源台账|抄源[\\/][^\s]+\.md)/.test(s)) return true
  if (/S-\d{2,}/.test(s) && /(抄源|台账|来源)/.test(s)) return true
  if (/(没有|无现成|没找到|找不到|暂无现成)[^。\n]{0,24}(另起|从头|自研|自己写|自搭)/.test(s)) return true
  return false
}

/** 检查一张卡的正文是否写全 6 答；`ok=false` 时 `error` 可直接回给 agent */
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
    } else if (key === '抄源' && (raw.length < 8 || !copySourceOk(raw))) {
      weak.push({ key, why: '要写外部名称 + 链接或抄源台账路径（task-data/抄源/<项目>.md 的 S-xx）；没有现成实现写“没有，另起”；不能只写“已参考”' })
    }
  }
  const parts: string[] = []
  if (missing.length) parts.push(`缺「${missing.join('、')}」`)
  if (weak.length) parts.push(`太虚：${weak.map((w) => `${w.key}（${w.why}）`).join('；')}`)
  return { ok: !missing.length && !weak.length, missing, weak, error: parts.join('；') }
}

/* ─────────────────────────────────────────────────────────────────────────
 * 问询记录（2026-12-06 · P24 · 阶段卡 P24）
 *
 * 由来：卡 91f13342 实测 500 条插件日志 / 14 个会话，问卷类调用 **0 次**。
 * 病根不是“AI 不会问”，是“问”在写路径上**没有代价**：
 * 开工 6 问只查格式，方案 6 问只在 plan-memo 送审时查 —— 规划/方案卡可以一句不问就开工。
 *
 * 这一节**只服务规划/方案卡**，不改开工 6 问。二选一：
 *   ① 问过了：`- 待问：<n> 条` + `- 澄清：<已批准的卷名>`
 *   ② 能自决：`- 自决：<可查依据>；怎么退：<回滚/撤回/还原>`
 * 两样都没有 = 拒。只判格式与最低证据，不判“问得对不对”（那是人的签字权）。
 * ───────────────────────────────────────────────────────────────────────── */

export const INQUIRY_HEADING = '## 问询记录'
export const INQUIRY_KEYS = ['待问', '澄清', '自决'] as const
export type InquiryKey = typeof INQUIRY_KEYS[number]

export interface InquiryDeps {
  /** 卷是否已经用户答完并批准（未批准卷不算“问过”） */
  deckApproved?: (deck: string) => boolean
  /** `mem-` id 是否真的在记忆库里（正则只认形状，这里查存在） */
  memoryExists?: (id: string) => boolean
}

export interface InquiryCheck {
  ok: boolean
  mode: '待问' | '自决' | ''
  missing: string[]
  weak: InterrogationIssue[]
  error: string
}

export const INQUIRY_BRIEF = `## 问询记录（规划/方案卡开工前必须写 —— 方寸硬闸）

二选一，缺节 / 缺证据 / 卷没批准都会拒：

- 问过了：\`- 待问：<n> 条\` + \`- 澄清：<已批准的卷名>\`（卷必须已批准；未批准不算问过）
- 能自决：\`- 自决：<文件路径:行 / 卡 id / 已存在的 mem- id>；怎么退：<回滚 / 撤回 / 还原>\`

“能自决却去问”不算加分；“该问不问、也不写依据”才拦。`

/** 抽 `## 问询记录` 一节；没有这一节返回空对象 */
export function parseInquiry(body: string): Record<string, string> {
  return parseKeyedSection(body, '问询记录')
}

/**
 * 自决证据：形状要像证据，`mem-` id 还要真的存在。
 * 纯解析层不碰磁盘：调用方不传 `memoryExists` 时只认形状（测试/界面预览用）。
 */
function selfEvidenceOk(s: string, memoryExists?: (id: string) => boolean): boolean {
  if (!evidenceOk(s)) return false
  const ids = String(s || '').match(/mem-\d{8}-\d{2}/g) || []
  if (!ids.length) return true
  if (typeof memoryExists !== 'function') return true
  return ids.every((id) => memoryExists(id))
}

/** 回退写法：必须能读出“怎么退”，不能只写一句“可以退”。 */
function rollbackOk(s: string): boolean {
  return /(怎么退|回滚|撤回|还原|撤销|revert)/.test(String(s || ''))
}

export function checkInquiry(body: string, deps: InquiryDeps = {}): InquiryCheck {
  const a = parseInquiry(body)
  const missing: string[] = []
  const weak: InterrogationIssue[] = []
  const hasAsk = !!(a['待问'] || '').trim()
  const hasDeck = !!(a['澄清'] || '').trim()
  const hasSelf = !!(a['自决'] || '').trim()

  if (!hasAsk && !hasDeck && !hasSelf) {
    return {
      ok: false,
      mode: '',
      missing: ['待问', '澄清', '自决'],
      weak,
      error: '缺「待问、澄清、自决」',
    }
  }

  // ② 自决优先：写了自决，就按自决判（不再要求同时给简历）
  if (hasSelf) {
    const v = a['自决']
    if (v.length < 8 || !selfEvidenceOk(v, deps.memoryExists)) {
      weak.push({ key: '自决', why: '要给可查依据（文件路径:行 / 卡 id / 已存在的 mem- id）' })
    }
    if (!rollbackOk(v)) {
      weak.push({ key: '自决', why: '要写清“怎么退”（回滚 / 撤回 / 还原）' })
    }
    if (!weak.length && (a['待问'] || a['澄清'])) {
      // 两套都写了：不拦，但口径不能含糊 —— 这轮按“自决”记
    }
    const parts: string[] = []
    if (weak.length) parts.push('太虚：' + weak.map((w) => `${w.key}（${w.why}）`).join('；'))
    return { ok: !weak.length, mode: '自决', missing, weak, error: parts.join('；') }
  }

  // ① 问过了：待问 + 澄清 两件都要有
  if (!hasAsk) missing.push('待问')
  if (!hasDeck) missing.push('澄清')
  if (hasAsk) {
    const v = a['待问']
    const m = /(\d+)\s*条/.exec(v)
    if (!m || Number(m[1]) < 1) {
      weak.push({ key: '待问', why: '要写「<n> 条」，n 至少 1' })
    }
  }
  if (hasDeck) {
    const deck = a['澄清'].trim()
    if (!deck) {
      weak.push({ key: '澄清', why: '要写卷名（不是“问过了”三个字）' })
    } else if (typeof deps.deckApproved === 'function' && !deps.deckApproved(deck)) {
      weak.push({ key: '澄清', why: `卷「${deck}」还没批准（未批准的卷不算问过）` })
    }
  }
  const parts: string[] = []
  if (missing.length) parts.push(`缺「${missing.join('、')}」`)
  if (weak.length) parts.push('太虚：' + weak.map((w) => `${w.key}（${w.why}）`).join('；'))
  return { ok: !missing.length && !weak.length, mode: '待问', missing, weak, error: parts.join('；') }
}

export interface InquiryGateResult extends InquiryCheck {
  required: boolean
}

/**
 * 状态闸：只拦**规划/方案卡**进「进行中」「待验收」。
 *
 * 为什么不拦所有卡：普通任务不需要“问还是自决”这道题 —— 那是给规划卡的，
 * 拦到所有卡就变成“逼人在界面写作业”（契约 ③ 人类界面免检）。
 * 为什么同时拦待验收：开工时没写，交付时还能补；否则一张规划卡可以一路不问到底。
 */
export function inquiryGate(
  status: string,
  body: string,
  isPlanningCard: boolean,
  deps: InquiryDeps = {},
): InquiryGateResult {
  const s = String(status || '').trim()
  const required = !!isPlanningCard && (s === '进行中' || s === '待验收')
  if (!required) {
    return { required: false, ok: true, mode: '', missing: [], weak: [], error: '' }
  }
  const c = checkInquiry(body, deps)
  return {
    ...c,
    required: true,
    error: c.ok ? '' : `问询记录未通过：${c.error}。规划/方案卡进「进行中」「待验收」前必须写「## 问询记录」：`
      + '要么 `待问 + 澄清（已批准的卷）`，要么 `自决 + 依据 + 怎么退`。',
  }
}

/**
 * 这张卡算不算“规划/方案卡”（口径只有这一份，主进程与测试都 import 它）。
 *
 * 三条来源：`type: plan-memo` / `type: plan` / 标签含「规划」或「方案」。
 * 不认标题关键词 —— 标题里有“规划”两个字的普通卡很多，按标题认会误伤。
 */
export function isPlanningCard(fm: any): boolean {
  const type = String(fm?.type ?? '').trim().toLowerCase()
  if (type === 'plan-memo' || type === 'plan') return true
  const raw = fm?.tags ?? fm?.['标签']
  const tags = Array.isArray(raw)
    ? raw.map((x: any) => String(x ?? '').trim())
    : String(raw || '').split(/[,，]/).map((x) => x.trim())
  return tags.some((t) => t === '规划' || t === '方案')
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
 * 状态闸：进“进行中”/“待验收”必须有完整的 6 答。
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
    error: c.ok ? '' : `开工拷问未通过：${c.error}。先在卡正文写“## 开工拷问”6 行（证据/最小改动/完成判据/反例/替代方案/抄源），再改状态。`,
  }
}

/* ─────────────────────────────────────────────────────────────────────────
 * 方案拷问（2026-12-05 · 卡 `方案拷问闸plan-memo-进待审批前-d3b4dd11`）
 *
 * 由来：暮雨「连『确定没问题吗？』本来都不该我问，你应该自己问自己，或者方寸代替我拷问。」
 *
 * 开工拷问管的是"卡开工 / 交差"，但 `plan-memo` 是**方案**：它可以零拷问直接送进
 * 「待审批」端到用户面前 —— 于是每一版方案都要用户自己当拷问者。这一节给规划备忘
 * 单独一套六问，**只拦送审**（→ 待审批），不动开工六问、不拦界面。
 * 只判格式与最低证据，不评分（质量裁决会死循环，签字权在用户）。
 * ───────────────────────────────────────────────────────────────────────── */

export const PLAN_INTERROGATION_HEADING = '## 方案拷问'

export const PLAN_INTERROGATION_KEYS = ['证据', '会错条件', '更小替代', '失效条件', '谁用', '可逆'] as const
export type PlanInterrogationKey = typeof PLAN_INTERROGATION_KEYS[number]

export interface PlanInterrogationCheck {
  ok: boolean
  missing: string[]
  weak: InterrogationIssue[]
  error: string
}

/** 缺项时给 agent 的补法（一行一条，与解析器同一套键） */
export const PLAN_INTERROGATION_BRIEF = `## 方案拷问（进「待审批」前必须答 —— 方寸硬闸）

规划备忘（\`type: plan-memo\`）送「待审批」之前，正文必须有这一节，6 行缺一不可：

- 证据：<哪几条是硬数据、哪几条是猜的；指回文件路径 / 卡 id / 日志>
- 会错条件：<至少两个具体条件，用「；」分开>
- 更小替代：<有 / 没有 + 为什么；没有也要说清为什么非这个规模不可>
- 失效条件：<什么时候该删/该改，必须可机检：次数 / 日期 / 条数>
- 谁用：<用户 / AI；并说明哪部分是给 AI 执行的>
- 可逆：<数据在哪、删了怎么退回>

没写 / 写空 / 只有「无」这类空话 → 方寸拒绝送审，并点名缺哪条。`

/** 抽 `## 方案拷问` 一节；没有这一节返回空对象 */
export function parsePlanInterrogation(body: string): Record<string, string> {
  return parseKeyedSection(body, '方案拷问')
}

/** 「至少两个具体条件」：按分号/顿号切，至少两段各自够长（防止一句车轱辘话过关） */
function twoConditionsOk(s: string): boolean {
  const segs = String(s || '').split(/[；;、\n]+/).map((x) => x.trim()).filter((x) => x.length >= 4)
  return segs.length >= 2
}

/** 检查一段规划备忘的正文是否写全六答；`ok=false` 时 `error` 可直接回给 agent */
export function checkPlanInterrogation(body: string): PlanInterrogationCheck {
  const answers = parsePlanInterrogation(body)
  const missing: string[] = []
  const weak: InterrogationIssue[] = []
  for (const key of PLAN_INTERROGATION_KEYS) {
    const raw = String(answers[key] || '').trim()
    if (!raw) { missing.push(key); continue }
    if (PLACEHOLDER.test(raw)) { weak.push({ key, why: '空话/占位' }); continue }
    if (key === '证据' && (raw.length < 6 || !evidenceOk(raw))) {
      weak.push({ key, why: '要给出文件路径 / 卡 id / 引用原话' })
    } else if (key === '会错条件' && !twoConditionsOk(raw)) {
      weak.push({ key, why: '要写清两个具体条件（用「；」分开）' })
    } else if (key === '更小替代' && (raw.length < 8 || !/[有没]/.test(raw))) {
      weak.push({ key, why: '要写「有 / 没有 + 为什么」' })
    } else if (key === '失效条件' && (raw.length < 6 || !/(\d+\s*(次|天|日|条|张|周|月|年|%))|20\d\d-\d\d-\d\d/.test(raw))) {
      weak.push({ key, why: '要能机检：次数 / 日期 / 条数' })
    } else if (key === '谁用' && (raw.length < 4 || !/AI|ai|agent|模型|用户|人/.test(raw))) {
      weak.push({ key, why: '要写清用户还是 AI，以及哪部分给 AI' })
    } else if (key === '可逆' && (raw.length < 8
      || !/(数据|文件|落盘|存储|存在|写到)/.test(raw)
      || !/(退|回滚|恢复|删掉|删除|撤回|还原)/.test(raw))) {
      weak.push({ key, why: '要写数据在哪、怎么退回' })
    }
  }
  const parts: string[] = []
  if (missing.length) parts.push(`缺「${missing.join('、')}」`)
  if (weak.length) parts.push(`太虚：${weak.map((w) => `${w.key}（${w.why}）`).join('；')}`)
  return { ok: !missing.length && !weak.length, missing, weak, error: parts.join('；') }
}

export interface PlanInterrogationGateResult {
  /** 这次状态变化是不是归它管（只有 plan-memo 进「待审批」才管） */
  required: boolean
  ok: boolean
  error: string
  missing: string[]
  weak: InterrogationIssue[]
}

/**
 * 送审闸：规划备忘进「待审批」必须有完整的六答。
 * `isPlanMemoCard` 由调用方用 `shared/planMemo` 的同一口径判（不要在别处再写一遍）。
 */
export function planInterrogationGate(status: string, body: string, isPlanMemoCard: boolean): PlanInterrogationGateResult {
  const s = String(status || '').trim()
  const required = s === '待审批' && !!isPlanMemoCard
  if (!required) return { required: false, ok: true, error: '', missing: [], weak: [] }
  const c = checkPlanInterrogation(body)
  return {
    required: true,
    ok: c.ok,
    missing: c.missing,
    weak: c.weak,
    error: c.ok ? '' : `方案拷问未通过：${c.error}。先在正文写「## 方案拷问」6 行（证据/会错条件/更小替代/失效条件/谁用/可逆），再送「待审批」。`,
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
 *
 * ⚠ 只判**格式与最低证据**，不判质量（质量裁决会死循环，且那是人的签字权）。
 * ⚠ 曾经有过第二道「在制闸（进行中数量上限）」，2026-11-29 暮雨否掉并撤回 —— 见文件末尾注释。
 * ───────────────────────────────────────────────────────────────────────── */

export const RESULT_HEADING = '## 结果记录'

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

/* 2026-11-29 撤回：这里曾经有「在制闸」（同项目进行中满 N 张就不许开新卡）。
 * 暮雨当场否掉：「进行中为什么要设置上限？你想卡死全球用户？」
 * 撤回理由成立：进行中几张是**工作习惯**，不是产品该替用户做的决定；
 * 一个项目 19 张进行中说明的是管理问题，硬拦只会让所有人一起被卡。
 * 要治"开着不结"，收工闸（上面 closureGate）已经够了 —— 结的时候必须有证据。
 * 别再把它加回来。 */


