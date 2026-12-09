/**
 * 派单任务书里的「阻塞」段（2026-12-06 · 卡 `阻塞大改--阶段12阻塞进-ai-任务书-4998a755`）
 *
 * 由来：规划备忘 `规划定向-方寸--作战计划阻塞二选一---effeef49`（已采纳）定稿的口径 ——
 *   ① 任务级 `阻塞:` 与项目级 `flags.yaml` 的 waiting/target 都要进 **AI 的任务书**；
 *   ② AI 被挡**默认先解挡它的**，不再什么都问用户；只有「外部依赖 / 不可逆决策」才出问卷；
 *   ③ 用户侧完全静默：看板不显示「被卡 N」徽章，项目页不留红字，也不说「AI 正在解 N 个」；
 *   ④ 派单仍由用户点（防滥用铁律：花钱会话只能由人在 GUI 确认，AI 不能自己开新会话）。
 *
 * 这个文件只做**纯逻辑**：把已算好的卡 / 阻塞链 / 旗，拼成几行给模型看的原文。
 * 取数（磁盘、registry、flags.yaml）在 `services/contextPack.ts`，界面不重算。
 *
 * ⚠ 不猜：
 *   · target 三类只认写法 `项目:X` / `外部:X` / `人:X`；不带前缀时只按**项目 id / 名字**匹配，
 *     匹配不到一律当「外部」—— 宁可让 AI 问一次，也不要把一个陌生人名脑补成项目。
 *   · 被挡的卡只算**仍未完成的阻塞源**；前置已完成的不出现在段里（`getBlockerChains` 已过滤）。
 */
import { buildBlockerQueue, type BlockerQueue, type BlockerSourceLike } from './blockers'

export type BlockerTargetKind = '项目' | '外部' | '人'

export interface BlockerProjectRef {
  id: string
  name?: string
}

export interface BlockerBriefCard {
  id: string
  title?: string
  status?: string
  /** 卡的 `阻塞:`（前置任务 id） */
  blockers?: string[]
}

export interface BlockerBriefFlag {
  subject?: string
  kind?: string
  target?: string
  note?: string
  closed?: string
}

export interface BlockerNextCard {
  id: string
  title: string
  status?: string
}

export interface BlockerTargetRef {
  kind: BlockerTargetKind
  /** 人话名字（项目名 / 外部名 / 人名） */
  name: string
  /** 仅 kind=项目 时有 */
  projectId?: string
}

export interface BlockerBriefOptions {
  projectId: string
  /** 这次任务书涉及的卡（full = 全部未完成卡；continuation = 日志关联的那张） */
  cards?: BlockerBriefCard[]
  /** `getBlockerChains()` 的结果（只含未完成的阻塞源） */
  chains?: BlockerSourceLike[]
  /** `flags.yaml` 的全部旗（含已解；本函数自己滤） */
  flags?: BlockerBriefFlag[]
  /** registry 的项目表（target 归类用） */
  projects?: BlockerProjectRef[]
  /** 旗 target 指向某个项目时，取该项目「下一张」可推的卡；取不到返回 null */
  nextCardOf?: (projectId: string) => BlockerNextCard | null
  /**
   * 方案 D（2026-12-08）：从卡正文抽出来的依赖（**已带出处**）。
   *
   * 取数在 `services/contextPack.ts`（要读正文，纯函数不碰磁盘）；
   * 这里只负责把它**与权威的 `阻塞:` 字段分开排**、并标明是推断。
   * 不传 = 这一版没有抽取结果，段里就不出现这一块（不是"没有依赖"）。
   */
  inferred?: InferredDependency[]
}

export interface BlockerBrief {
  /** 任务书里直接 push 的行（不含 `##` 标题） */
  lines: string[]
  /** 本次涉及的被挡卡数 */
  blockedCards: number
  /** 本项目的 waiting 旗数 */
  projectWaits: number
  /** 先解推荐（没有就空串） */
  topId: string
  /** 原始队列（测试/界面可复用） */
  queue: BlockerQueue
}

/**
 * target 归三类。
 * 明确写法优先（`项目:绒花墨坊` / `外部:Steam 审核` / `人:暮雨`）；
 * 不写前缀时只认 registry 里的项目 id / 名字，认不出 = 外部（不猜成「人」）。
 */
export function classifyBlockerTarget(
  target: unknown,
  projects: BlockerProjectRef[] = [],
): BlockerTargetRef {
  const raw = String(target ?? '').trim()
  if (!raw) return { kind: '外部', name: '' }
  const explicit = /^(项目|外部|人)\s*[：:]\s*(.*)$/.exec(raw)
  if (explicit) {
    const kind = explicit[1] as BlockerTargetKind
    const name = String(explicit[2] || '').trim()
    if (kind === '项目') {
      const hit = findProject(name, projects)
      return { kind, name: hit ? (hit.name || hit.id) : name, ...(hit ? { projectId: hit.id } : {}) }
    }
    return { kind, name }
  }
  const hit = findProject(raw, projects)
  if (hit) return { kind: '项目', name: hit.name || hit.id, projectId: hit.id }
  return { kind: '外部', name: raw }
}

function findProject(needle: string, projects: BlockerProjectRef[]): BlockerProjectRef | null {
  const want = String(needle || '').trim()
  if (!want) return null
  const list = Array.isArray(projects) ? projects : []
  // 先 id 后名字；都按精确匹配（大小写不敏感只用于 id，名字保持原样比较）
  const byId = list.find((p) => p && String(p.id || '').trim().toLowerCase() === want.toLowerCase())
  if (byId) return byId
  return list.find((p) => p && String(p.name || '').trim() === want) || null
}

const CLOSED = new Set(['完成', '驳回', '已取消'])

/* ─────────────────────────────────────────────────────────────────────────
 * 方案 D：从卡正文抽依赖（2026-12-08 · 卡 `阻塞方案-d…9cfccfa9`）
 *
 * 由来（用户原话）：「写卡几乎永远是 AI 写，人根本不知道要往里面填什么，看了就想关掉。」
 * 实测：全库上千张卡里 `阻塞:` 字段**只有 2 张非空** —— 给人留了格、人从来不填。
 * 而依赖**早就写在正文里了**（司天 70 张未结卡里 14 张带依赖语气），
 * 只是 `contextPack` 只读那个空字段。
 *
 * 问卷 `1207-阻塞从哪来` S1 批的是「优先 D，保守」、S2=B「写回卡里，但标 AI 推的」。
 * 这一版按 S1 的**保守面**做：只抽、只标推断、**不写回任何卡**（S2 的写回要改数据，另开一单）。
 *
 * 三条不越界的口径：
 *   ① 只做**可复核的字符串匹配**，不调模型、不猜语义（误报可接受，但必须带出处）；
 *   ② 抽取结果一律标「推断 · 来自 XX 第 N 句」，与 `阻塞:` 字段（权威）**分开排**；
 *   ③ **无出处 = 不许报**（判据 `num: 无出处的阻塞项 = 0`）。
 * ───────────────────────────────────────────────────────────────────────── */

/** 一条从正文抽出来的依赖（每条都必须能指回"哪张卡的哪个文件/第几句"） */
export interface InferredDependency {
  /** 卡 id（或来源文件名 —— 卡片与日志都可能是来源） */
  cardId: string
  /** 卡标题（有就带，界面好认） */
  title: string
  /** 命中的原句（**逐字**，不摘要不改写） */
  quote: string
  /** 第几句（从 1 开始；按句号/换行切句） */
  sentence: number
  /** 行号（1 起；方便人去正文里找） */
  line: number
  /** 命中的是哪个词（可复核：为什么这条被判成依赖） */
  keyword: string
}

/**
 * 依赖语气的词表（**保守**）。
 *
 * 为什么这么窄：宽词表（"需要""支持""相关"）会在任何一张技术卡上误报，
 * 而误报的代价是 AI 拿一份假阻塞去排顺序。宁可漏（用户随时可以在正文里写清楚），
 * 不可滥 —— 这与卡里「误报可接受但要带出处」是同一条线的保守侧。
 *
 * ⚠ 每条都必须自带"等谁 / 依赖什么"的语义，不能只是一个动词。
 */
const DEPENDENCY_PATTERNS: { re: RegExp; keyword: string }[] = [
  // ⚠ 2026-12-09 真数据复测（464 张卡）：`等` 必须先排除「等于 / 相等 / 等级」——
  //   「用户点确认…**等于**没加确认」「仍然**等于**「建完再改」」被抽成"在等确认"，
  //   这是最毒的一类误报（AI 会照着一句否定句去排顺序）。
  { re: /(?<![于相])等(?![于级])[^。\n]{0,20}?裁决|(?<![于相])等(?![于级])[^。\n]{0,10}?批复|(?<![于相])等(?![于级])[^。\n]{0,10}?确认/, keyword: '等裁决/确认' },
  { re: /(?<![于相])等(?![于级])[^。\n]{0,24}?再(?:动手|开工|做|改|推)/, keyword: '等…再动手' },
  // ⚠ `依赖` 只认「说的是某个**东西**」的写法：`依赖：X` / `依赖 `X`` / `依赖 three 才能跑`。
  //   2026-12-09 真数据里「- 依赖 docs 的守卫读的是磁盘」被误抽 —— 那句在描述守卫的数据来源，
  //   不是"这一卡被挡住"。所以后面接「的」的一律不算（宁可漏）。
  { re: /(?:^|[-*·]\s*|。\s*)依赖\s*(?:[：:]\s*[^\s。]+|`[^`]+`|`?[A-Za-z0-9@/._\u4e00-\u9fa5-]+`?\s*(?:才能|才|后|之后|→|，|。|（|\())/, keyword: '依赖' },
  { re: /前置(?:任务|条件|依赖)[：:\s]/, keyword: '前置' },
  // ⚠ 2026-12-09 删掉两条实测全是误报的词（464 张卡里 0 条真依赖）：
  //   · `待批准`：命中的是「待澄清→已澄清→待批准→生效」这种**状态机描述**；
  //   · `先合入/落地`：命中的是「按交付纪律要先起独立小样、且落地第一步是依赖审计」。
  //   误报的代价是 AI 拿假阻塞排顺序；宁可漏。
]

/**
 * 否定语境：命中词前面出现这些词，说明这句是在说「**不**依赖」。
 *
 * 2026-12-08 实测踩到：第一版只查 `依赖[：:\s]`，于是把
 * 「**不**依赖 DSH 的场景」「**零** AI 依赖」「**不再**依赖 DSH 附件缓存」
 * 全抽成"这一卡被挡着"—— 三张卡的正文说的正好相反。
 * 误报的代价是 AI 拿假阻塞排顺序，所以这里必须挡：
 * 命中词左右各看一眼，有否定词就整句跳过。
 *
 * ⚠ 中间允许夹斜杠/顿号：「零 AI 依赖 / 0.5.22 已发布」里的否定词离命中点隔了三个字。
 */
const NEGATION = /(?:不|零|无需|无须|免|别|没|非|不再|不需要)[\s\S]{0,8}$/

/** 命中点前面是否存在否定（只看命中点前面那一小段） */
function isNegated(sentence: string, matchIndex: number): boolean {
  const before = sentence.slice(Math.max(0, matchIndex - 12), matchIndex)
  return NEGATION.test(before)
}

/**
 * 命中点是不是落在「引用」里（2026-12-09 真数据）：句子在**说别人写过什么**，
 * 不是这一卡自己在等 —— 例：「14 张带明确依赖语气：「等裁决后再动手」」「4 张「等你签字/裁决」」。
 * 这类句子一旦写回就是给**统计台账**挂旗，纯噪音。
 */
function inCitation(sentence: string, matchIndex: number): boolean {
  const spans: [number, number][] = []
  const re = /「[^」]{0,200}」/g
  let m: RegExpExecArray | null
  while ((m = re.exec(sentence))) spans.push([m.index, m.index + m[0].length])
  return spans.some(([a, b]) => matchIndex >= a && matchIndex < b)
}

/** 把正文切成句子，并记住每句在原文的行号（1 起） */
function splitSentences(text: string): { sentence: string; line: number }[] {
  const out: { sentence: string; line: number }[] = []
  const lines = String(text || '').split(/\r?\n/)
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // 2026-12-09 真数据复测：标题行（`## 2026-11-08 复核（卡住，等裁决）`）和代码块里的
    // 「等 XXX」都是**在说某件事的名字**，不是"这一卡被挡住"。两类都跳过。
    if (/^\s*```/.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    if (/^\s*#/.test(line)) continue
    // 2026-12-09 真数据：`| 挂到已冻结阶段（等 v0.7.0 跑道裁决） | 9 |` 这种**统计行**
    // 说的是"还有 9 张卡挂着"，不是这一卡在等谁 —— 写回会变成给台账挂旗。
    if (/^\s*\|.*\|\s*\d+\s*\|\s*$/.test(line)) continue
    if (!line.trim()) continue
    // 行内按句号/问号/叹号/分号切；不切英文小数点（保守：只在中文标点处切）
    for (const s of line.split(/(?<=[。！？；])/)) {
      const t = s.trim()
      if (t) out.push({ sentence: t, line: i + 1 })
    }
  }
  return out
}

/**
 * 从一张卡的正文抽依赖。返回**带出处**的条目（没有就空数组，绝不编）。
 *
 * @param cardId 卡 id（写进出处）
 * @param title 卡标题（可选）
 * @param body 卡正文（**已去掉 frontmatter** —— frontmatter 里的 `阻塞:` 是权威字段，不该被当正文抽）
 */
export function extractDependencies(cardId: string, title: string, body: string): InferredDependency[] {
  const id = String(cardId || '').trim()
  if (!id) return []
  const sentences = splitSentences(body)
  const out: InferredDependency[] = []
  const seen = new Set<string>()
  for (const { sentence, line } of sentences) {
    for (const { re, keyword } of DEPENDENCY_PATTERNS) {
      const m = re.exec(sentence)
      if (!m) continue
      // 否定语境直接跳过：「不依赖 DSH」「零 AI 依赖」「不再依赖…」说的是**相反**的事
      if (isNegated(sentence, m.index)) continue
      // 引用别人写的句子跳过：「…带依赖语气：「等裁决」」不是这一卡自己在等
      if (inCitation(sentence, m.index)) continue
      // 一句只记一次（同一句命中多个词，取第一个 —— 出处才是重点）
      const key = `${line}|${sentence}`
      if (seen.has(key)) break
      seen.add(key)
      out.push({
        cardId: id,
        title: String(title || ''),
        quote: sentence,
        sentence: out.length + 1,
        line,
        keyword,
      })
      break
    }
  }
  return out
}

/** 渲染成任务书里的一行：**必须带出处**，否则不许出现 */
export function inferredLine(dep: InferredDependency): string {
  const who = dep.title ? `「${dep.title}」（${dep.cardId}）` : `（${dep.cardId}）`
  return `  - ${who} 正文写着「${dep.quote}」`
    + `—— 推断 · 来自正文第 ${dep.line} 行第 ${dep.sentence} 句（命中词：${dep.keyword}）`
}

/* ─────────────────────────────────────────────────────────────────────────
 * 写回（2026-12-09 · 卡 `阻塞大改--阶段12…4998a755` 待办第 1 条 = 问卷 S2=B）
 *
 * 问卷原文（`1207-阻塞从哪来` S2=B）：「抽到就写回 `阻塞:` 字段，但在 UI 上标
 * 「AI 推的」并提供一键删」，验收线「选了 B 却无法一键纠正 = 违规」。
 *
 * ⚠ 2026-12-09 用真数据核对后做了一处**有证据的收窄**（不是改需求）：
 *   `阻塞:` 是**任务 id 列表**（Python `blockers_of` 拿它去查卡、查不到就报链断裂）。
 *   真数据 464 张卡里抽到 25 条，**0 条**能解析成卡 id —— 真实依赖全是
 *   「等裁决」「依赖 three@0.128.0」「等用户确认安装版本」这类**外部 / 人等**，
 *   它们本来就该落在 `flags.yaml`（阶段 1+2 刚建好的那个写口），写进 `阻塞:` 只会
 *   造出一堆"引用了不存在的卡"。
 *   所以写回分两条路，**都由人在阻塞页点一下才写**（自动写 = 拿 19/25 的噪音污染数据）：
 *     · 能指回某张卡 → 追加进那张卡的 `阻塞:`（原子写，`atomicWrite` 自带 .backup）；
 *     · 指不回卡、但认得出在等谁 → 挂一面 `waiting` 旗（`by: ai`），一键解旗即删。
 * ───────────────────────────────────────────────────────────────────────── */

/** 写回要用的稳定键：同一张卡的同一句 = 同一条（行号变了就换键 → 重新给人看一次） */
export function inferredKey(dep: { cardId: string; line: number; sentence: number; quote: string }): string {
  const s = String(dep.cardId) + '|' + String(dep.line) + '|' + String(dep.sentence) + '|' + String(dep.quote)
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `${dep.cardId}#${dep.line}#${dep.sentence}#${(h >>> 0).toString(36)}`
}

export interface WaitSuggestion {
  /** 直接能写进 `flags.target` 的写法（`项目:X` / `外部:X` / `人:X`）；认不出 = 空串 */
  target: string
  why: string
}

const ASK_HUMAN = /(?<![于相])等(?![于级])[^。\n]{0,12}?(?:你|暮雨|用户|裁决|确认|签字|批准)|待你|等你/

/**
 * 「这一句在等谁」——**只从原句里能读到的字面**推，不猜。
 *
 * 顺序是有讲究的：先项目（最具体），再问卷 / 依赖物（外部），最后才是人。
 * 「放入问卷 `sitian-观感` 里，等裁决后再动手」是 等外部（问卷），不是 等人 ——
 * 先判人会把一半的"等裁决"都糊成「人:暮雨」，旗就白挂了。
 */
export function suggestWaitTarget(
  quote: string,
  opts?: { projects?: BlockerProjectRef[]; projectId?: string },
): WaitSuggestion {
  const q = String(quote || '')
  if (!q) return { target: '', why: '' }
  const own = String(opts?.projectId || '')
  const projects = (Array.isArray(opts?.projects) ? opts.projects : [])
    .filter((p) => p && String(p.id || '') && String(p.id) !== own)

  // ① 句子里点了名的项目（名字 ≥ 2 字才认，免得单字误伤）
  for (const p of projects) {
    const name = String(p.name || '').trim()
    const id = String(p.id || '').trim()
    if (name && name.length >= 2 && q.includes(name)) return { target: `项目:${name}`, why: `句子里点了项目「${name}」` }
    if (id && id.length >= 3 && new RegExp(`(^|[^A-Za-z0-9_-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_-]|$)`).test(q)) {
      return { target: `项目:${name || id}`, why: `句子里点了项目 id「${id}」` }
    }
  }

  // ② 问卷（放进了哪一卷在等裁决）
  const deck = /问卷\s*`?([A-Za-z0-9\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5._-]{1,60})`?/.exec(q)
  if (deck) return { target: `外部:问卷 ${deck[1]}`, why: `句子里点了问卷「${deck[1]}」` }

  // ③ 依赖某个带版本号 / 反引号的物件（包、库、外部版本）
  const dep = /依赖\s*`?([A-Za-z0-9@/._-]{2,60}(?:@[A-Za-z0-9@/._-]{1,30})?)`?/.exec(q)
  if (dep) return { target: `外部:${dep[1]}`, why: `句子里写着依赖「${dep[1]}」` }

  // ④ 等某个人 / 等裁决（问卷与项目都没点名的兜底）
  if (ASK_HUMAN.test(q)) return { target: '人:暮雨', why: '句子里是「等裁决 / 等确认 / 等你」' }

  return { target: '', why: '' }
}

/**
 * 这一句里有没有**点着一张真卡**（写 `阻塞:` 的前提）。
 *
 * 只认两种可复核的写法：句子里出现卡 id；或出现「卡标题」且与某张卡标题**完全一致**。
 * 认不出就是 null —— 不拿"标题很像"去凑，写错 `阻塞:` 会造出假的锁。
 */
export function resolveCardRef(
  quote: string,
  cards: { id: string; title?: string }[],
): { id: string; title: string } | null {
  const q = String(quote || '')
  if (!q) return null
  const list = (Array.isArray(cards) ? cards : []).filter((c) => c && String(c.id || ''))
  for (const c of list) {
    const id = String(c.id)
    if (q.includes(id)) return { id, title: String(c.title || id) }
  }
  const quoted = [...q.matchAll(/「([^」]{4,80})」/g)].map((m) => m[1].trim())
  for (const t of quoted) {
    const hit = list.find((c) => String(c.title || '').trim() === t)
    if (hit) return { id: String(hit.id), title: String(hit.title || hit.id) }
  }
  return null
}

/**
 * 拼「阻塞」段。空也要给一行「没有」，**不许静默** ——
 * 判据要求每单任务书恰好一段「阻塞」；缺了 agent 就不知道这段能力存在。
 */
export function buildBlockerBrief(opts: BlockerBriefOptions): BlockerBrief {
  const pid = String(opts?.projectId || '').trim()
  const cards = (Array.isArray(opts?.cards) ? opts.cards : []).filter((c) => c && String(c.id || '').trim())
  const chains = (Array.isArray(opts?.chains) ? opts.chains : []).filter((s) => s && String(s.id || '').trim())
  const projects = Array.isArray(opts?.projects) ? opts.projects : []
  const cardIds = new Set(cards.map((c) => String(c.id)))

  const sourceIds = new Set(chains.map((s) => String(s.id)))
  const titleOf: Record<string, string> = {}
  for (const s of chains) {
    titleOf[String(s.id)] = String(s.title || s.id)
    for (const t of Array.isArray(s.blockedTasks) ? s.blockedTasks : []) {
      if (t && t.id) titleOf[String(t.id)] = String(t.title || t.id)
    }
  }
  for (const c of cards) titleOf[String(c.id)] = String(c.title || c.id)

  const blockedCards = cards.filter((c) => {
    const bl = (Array.isArray(c.blockers) ? c.blockers : []).map((x) => String(x || '').trim()).filter(Boolean)
    return bl.some((id) => sourceIds.has(id))
  })

  // 只算「本项目这些卡」的收益 —— 否则全仓的阻塞源会把别项目的数字带进来。
  const scopedChains = chains
    .map((s) => ({
      ...s,
      blockedTasks: (Array.isArray(s.blockedTasks) ? s.blockedTasks : [])
        .filter((t) => t && t.id && cardIds.has(String(t.id))),
    }))
    .filter((s) => s.blockedTasks.length > 0)
  const queue = buildBlockerQueue(scopedChains)

  const lines: string[] = []
  lines.push('- 规则：本卡被挡 → **先做挡它的那张**（先解阻塞源），解完再回来；不要因此出问卷。'
    + '只有「外部依赖 / 不可逆决策」才出问卷。')
  lines.push('- 派单仍由用户点：你只把「在等谁 + 下一张是哪张」写清楚，不能自己开新会话。')
  lines.push('- 用户侧保持静默：不要报「AI 正在解 N 个」这类状态，也不要加红字/徽章。')

  if (blockedCards.length) {
    lines.push('- 被挡的卡：')
    for (const c of blockedCards.slice(0, 8)) {
      const bl = (Array.isArray(c.blockers) ? c.blockers : [])
        .map((x) => String(x || '').trim())
        .filter((id) => id && sourceIds.has(id))
      const names = bl.map((id) => `「${titleOf[id] || id}」（${id}）`).join('、')
      lines.push(`  - 「${String(c.title || c.id)}」（${c.id}${c.status ? `，${String(c.status)}` : ''}）被 ${names} 挡着`)
    }
    if (blockedCards.length > 8) lines.push(`  - …… 另有 ${blockedCards.length - 8} 张被挡，去“阻塞”页核对`)
  } else {
    lines.push('- 被挡的卡：没有（当前不欠任何前置）')
  }

  // ── 方案 D：从正文抽的依赖（**推断**，与上面的权威字段分开排）───────────
  //
  // 为什么单列一块而不是混进上面：`阻塞:` 是用户/卡写的**事实**，抽取是**推断**。
  // 混排等于把推断当事实用 —— 那正是这张卡要防的事（S2 的验收线：
  // 「选了 A 却不显示"这是推的" = 违规」）。
  //
  // 判据 `num: 无出处的阻塞项 = 0`：`inferredLine` 每行都带「第 N 行第 M 句」，
  // 这里再兜一道 —— 没出处的条目直接丢掉，不许进任务书。
  const inferred = (Array.isArray(opts?.inferred) ? opts.inferred : [])
    .filter((d) => d && String(d.cardId || '').trim() && String(d.quote || '').trim()
      && Number.isFinite(Number(d.line)) && Number(d.line) > 0)
  if (inferred.length) {
    lines.push('- 正文里写着依赖的（**推断**，不是 `阻塞:` 字段；按这个先排，看到不对就改正文那句）：')
    for (const d of inferred.slice(0, 8)) lines.push(inferredLine(d))
    if (inferred.length > 8) lines.push(`  - …… 另有 ${inferred.length - 8} 条推断，去“阻塞”页核对`)
    lines.push('  - ⚠ 这些是**从正文抽的**，没有 `阻塞:` 字段背书。要它变成真的：去「阻塞」页点一下'
      + '（能指回卡就追加 `阻塞:`，认得出在等谁就挂一面 `by: ai` 的旗，两种都能一键撤）—— '
      + '任务书这一份**不写回**任何东西。')
  } else {
    lines.push('- 正文里写着依赖的（推断）：没抽到（不是"没有依赖"，是正文里没写可核的字样）')
  }

  if (queue.total === 0) {
    lines.push('- 先解哪个：没有阻塞源')
  } else if (queue.top) {
    lines.push(`- 先解哪个：${queue.top.title}（${queue.top.id}）—— 解它，${queue.top.unlock} 张不再被卡`)
  } else {
    lines.push(`- 先解哪个：${queue.text}`)
  }

  const waits = (Array.isArray(opts?.flags) ? opts.flags : []).filter((f) => {
    if (!f || f.closed) return false
    return String(f.subject || '').trim() === pid && String(f.kind || '').trim() === 'waiting'
  })

  if (waits.length) {
    for (const f of waits.slice(0, 8)) {
      const ref = classifyBlockerTarget(f.target, projects)
      const note = String(f.note || '').trim()
      const tail = note ? `（${note}）` : ''
      if (ref.kind === '项目') {
        const next = ref.projectId && typeof opts.nextCardOf === 'function' ? opts.nextCardOf(ref.projectId) : null
        lines.push(`- 项目级：本项目在等「${ref.name}」（项目）${tail}`
          + (next
            ? `—— 它的下一张：${next.id}「${next.title}」${next.status ? `（${next.status}）` : ''}`
            : '—— 该项目当前没有未完成的卡'))
      } else if (ref.kind === '人') {
        lines.push(`- 项目级：本项目在等「${ref.name}」（人）${tail}—— 等人极少（常是人在等 AI）；先确认，确认不了出问卷`)
      } else {
        lines.push(`- 项目级：本项目在等「${ref.name}」（外部）${tail}—— 没有自主路径，出问卷问用户`)
      }
    }
    if (waits.length > 8) lines.push(`  - …… 另有 ${waits.length - 8} 条等待，去“阻塞”页看全`)
  } else {
    lines.push('- 项目级：没有挂「在等」的旗（flags.yaml 没有本项目的 waiting）')
  }

  lines.push('- 需要挂旗：`flag_add`（插件 `fangcun_write action=flag_add`），写 subject + kind=waiting + '
    + 'target（`项目:X` / `外部:X` / `人:X`）。只写关系，不碰卡状态，也不自动解旗。')

  return {
    lines,
    blockedCards: blockedCards.length,
    projectWaits: waits.length,
    topId: queue.top ? String(queue.top.id) : '',
    queue,
  }
}
