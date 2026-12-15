/**
 * 计划生成器（0.6.0 P6）—— 方寸按证据起草一份**草案**，只落“待裁决”
 *
 * 边界（REV-005 ②③）：
 *   · 产出**永不自动冻结**：草稿顶部与每张阶段卡都写 `状态: 待裁决`，生成器没有"通过"能力；
 *   · 每条建议必须引用一条**已存在的依据**（任务卡 / 投入产出账的某一格 / git 事实），
 *     引不出来的建议**不进草案**（不是悄悄留一条没有来源的）；
 *   · 一次生成在 `ai-trace.jsonl` 写一条带 `total_tokens` 的记录（花销可见）；
 *   · 走既有 BYOK 通道（`chatDetailed`），不连默认端点、不预置钥匙。
 *
 * 为什么落 `task-data/plans/_drafts/`：真实计划卡是用户手写的，生成器不能覆盖它。
 * 草案放 `_` 开头的目录，`listPlanFiles` 天然不把它当正式计划；你看完点头再用“改一句/通过”
 * 把它并进去（或手动复制）。
 *
 * 2026-11-10（首战没过之后补的三条硬闸）：
 *   ① **宪法页**：H2（D-065）选的是「宪法 + 产线 + 判据三件套」，只出阶段卡 = 不合格；
 *   ② **本轮要先问的问题**：没有新问题也必须写清理由，不许沉默着起草；
 *   ③ **判据现状体检**：判据今天就已经全绿（一个早就存在的文件）→ 该阶段判不合格。
 *
 * ⚠ 预算口径（2026-11-10 用户明确纠正）：**不要靠关思考省 token**。
 *   deepseek 这代模型的智力在 reasoning 里，关掉之后的输出只能扔回收站。
 *   之前的“正文空串”是 **max_tokens 上限（8192）低于思考长度**，正解是给到 32768。
 */
import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir } from '../data'
import { appendTrace } from './trace'
import { inspectJson, jsonRetryNudge, type JsonFailKind } from '../../shared/jsonRepair'
import type { WasteLedger } from '../../shared/waste'
import { parseCheckLine } from '../../shared/checkSpec'
import { contentScaleGate, type CoreVerdict } from '../../shared/contentScale'

export interface DraftTaskRef {
  id: string
  title?: string
  status?: string
  /**
   * 这张卡当初的「## 方案」原文（截断）。
   *
   * 2026-11-02 补：此前**只给标题**，正文一个字不进上下文 —— 这是卡 task-20261027-003
   * 列出的四条根因里的第 2 条，正是它让规划输出像"待办清单"而不是"规划"：
   * 模型不知道哪张卡已经写好了施工方案、哪张做到一半、哪张是空壳。
   */
  plan?: string
  /** 这张卡的「## 结果记录」原文（截断）—— 已经踩过的坑、已经自报没做的部分都在这里 */
  actual?: string
}

export interface PlanDraftInput {
  /** 项目 id（用于文件名与提示词；只允许安全字符） */
  project: string
  projectName?: string
  /** 产品定义 / 立项契约原文（可截断） */
  definition?: string
  /** 投入产出账（P5）—— ledger:spend / ledger:output / ledger:rejected */
  ledger?: WasteLedger | null
  /** 现有卡（作为"需求/现状"证据） */
  tasks?: DraftTaskRef[]
  /**
   * 有效决策卡（2026-11-09 补）。
   *
   * 此前规划输入**一条决策都不读** —— 方寸起草计划时看不见那 47 条已经拍板的事，
   * 于是"规划"退化成从卡标题猜方向。现在把它们作为 `decision:D-xxx` 证据喂进去，
   * 并要求阶段卡在 what/approach 里回应（照做或说明为什么不照做）。
   */
  decisions?: DraftDecisionRef[]
  /**
   * **全量**有效决策 id（2026-11-15 补）—— 只给 `allowedCitations()` 用。
   *
   * 为什么要与 `decisions` 分开：决策卡会越来越长，正文证据只塞 12 条是对的；
   * 但**白名单不能跟着窄** —— 否则用户刚拍板的最新决策会被判成
   * 「引用了不存在的依据」，整格草案被丢掉。
   * 实测：OB37 五卷 33 条决策日期全是同一天，按日期排序等于没排，
   * `.slice(0,12)` 砍掉的是文件末尾那 21 条（含定全书结构的 D-131/D-132/D-137）。
   *
   * 缺省（老调用方 / 测试夹具）→ 退回 `decisions` 里那几个 id，行为不变。
   */
  decisionIds?: string[]
  /** 已落档的验收线（2026-11-09 · S3 直连）：答过勾的题的【验收线】原文 */
  rulings?: DraftRulingRef[]
  /** git 事实（只给数，不给原文） */
  git?: { commits?: number | null; since?: string } | null
  /**
   * 项目仓库根（2026-11-10 补）：判据“现状体检”用。
   * 为什么要它：草案里出现过 `file: docs/0.6.0-交付清单-20261031.md` 这种**今天就已经满足**的判据，
   * 执行器照着跑会全绿而阶段什么都没做。有仓库根才能判“这条判据现在是不是已经过了”。
   * 缺省 = 不做体检（别的项目没登记 repo 时不硬猜路径）。
   */
  repoRoot?: string
  /**
   * 核心判词（2026-11-12）：暮雨对这个项目核心玩法/核心用途的判断。
   * 空 = 未判 → 内容量闸只许最小原型。**绝不默认成"没问题"**。
   */
  coreVerdict?: string
  /**
   * 项目仓库里的真实文档（2026-11-14 · 长 Loop P2-3「只读自己的账本，不读项目现实」）。
   *
   * 此前规划器**只读方寸自己的卡/决策/验收线**，对"这个项目仓库里 README 怎么说、
   * ROADMAP 排到哪、最近动过哪些文档"一无所知 —— 于是"规划"变成从卡标题猜。
   *
   * 取的是 `services/repoDocs.ts` 的结果（只读、一天一批、缺就是 null 不造空壳）。
   * 空数组 = 这个项目没登记 repo，或仓库里没有这些文档 —— **不编**。
   */
  repoDocs?: PlanDraftRepoDocs | null
  /**
   * 上一版被挑出的问题（2026-12-07 · 「第二轮结论回灌下一轮」）。
   *
   * 取 `readPriorRebuttal(project)` 的结果。**null = 没有可带的**（没历史草案 /
   * 上一版没跑第二轮 / 上一版标了「未反驳」）—— 那就**不写这一节**，
   * 绝不编一条"上一版问题"（模型会照着去改一个根本不存在的毛病）。
   */
  priorRebuttal?: PriorRebuttal | null
}

/** 仓库文档摘要（只给标题/一句话摘要/最近提交，不给全文 —— 全文会挤掉卡正文） */
export interface PlanDraftRepoDocs {
  /** 仓库根（只用于展示，说明这些信息从哪来） */
  repo?: string
  /** README 的标题 + 一句话摘要；没有就是 null（不造空壳） */
  readme?: { title?: string; excerpt?: string } | null
  /** ROADMAP 的标题 + 一句话摘要 */
  roadmap?: { title?: string; excerpt?: string } | null
  /** 最近动过 docs/ 的提交（最多几条） */
  recentDocsCommits?: Array<{ sha?: string; date?: string; subject?: string }>
  /** 读不到的说明（"为什么没有"要说出来，不能静默空着） */
  missing?: string[]
}

export interface DraftRulingRef {
  deck: string
  qid: string
  ask?: string
  picked?: string
  line: string
}

export interface DraftDecisionRef {
  id: string
  内容: string
  日期?: string
  出处?: string
  备注?: string
}

export interface RawDraftStage {
  id?: string
  title?: string
  what?: string
  /** 为什么是现在（必填，2026-12-07）；照抄 what 会被判"复述"丢弃 */
  orderWhy?: string
  /** 建议砍掉什么；`[{what, why}]` 或 `["x：因为y"]` 两种写法都认 */
  cuts?: any
  /** 先不做什么；同上 */
  notNow?: any
  approach?: string[]
  copy?: string[][]
  criteria?: string[]
  cites?: string[]
}

/**
 * 把模型给的 cuts / notNow 归一成 `DraftTradeoff[]`（2026-12-07）。
 *
 * 模型爱写两种形状：结构化 `{what, why}` 和一句话 `"导出 4K：底图未稳"`。
 * 两种都收，但**没有理由的一律要留痕**（why 落成"（没写理由）"），
 * 免得"砍了但不说为什么"被当成合格取舍。
 */
function normalizeTradeoffs(raw: any): DraftTradeoff[] {
  const arr = Array.isArray(raw) ? raw : (raw && typeof raw === 'object' ? [raw] : [])
  const out: DraftTradeoff[] = []
  for (const x of arr) {
    if (x == null) continue
    if (typeof x === 'string') {
      const s = x.trim()
      if (!s) continue
      // "A：因为B" / "A: B" / "A——B" 都拆成 what + why
      const m = s.match(/^(.{1,80}?)\s*[：:——]\s*(.+)$/)
      if (m) out.push({ what: m[1].trim(), why: m[2].trim() })
      else out.push({ what: s, why: '（没写理由）' })
      continue
    }
    if (typeof x === 'object') {
      const what = String((x as any).what || (x as any).title || (x as any).item || '').trim()
      const why = String((x as any).why || (x as any).reason || '').trim()
      if (!what) continue
      out.push({ what, why: why || '（没写理由）' })
    }
  }
  return out
}

/**
 * 宪法页的一行（2026-11-10）。
 *
 * 为什么必须有：H2（D-065）选的是「宪法 + 产线 + 判据三件套」，验收线写明
 * “只产出任务清单 = 没过”。首战那次产出只有产线 + 判据 —— 形状缺一块，
 * 所以现在**没有宪法页就整份不合格**，不是警告。
 */
export interface RawConstRow {
  kind?: string
  text?: string
  cites?: string[]
}

export type ConstKind = '已定' | '待定' | '冲突' | '作废'

export interface ValidConstRow {
  kind: ConstKind
  text: string
  cites: string[]
}

/** 「本轮要先问的问题」—— 没有新问题也必须明说，不许沉默着起草（V1 的机器版） */
export interface RawAsk {
  ask?: string
  why?: string
  /** 出卷方的推荐（2026-12-14）：点名选项键 + 为什么 + 一个数字/路径 */
  opinion?: string
  /** 六样（2026-12-15）：现状 / 不答的代价 / 选项（每个带日常后果 + 可回滚） */
  now?: string
  notAnswer?: string
  options?: any[]
}

export interface ValidAsk {
  ask: string
  why: string
  /** 出卷方的推荐（2026-12-14）：没给这条时，问卷转换会整条丢掉并报错 */
  opinion: string
  now: string
  notAnswer: string
  options?: any[]
}

/**
 * 规划里的一件「取舍」（2026-12-07）。
 *
 * 为什么必须单独成一个字段：`stages[]` 原来只有五段（标题/做什么/怎么/照抄/判据），
 * 是**纯并列清单** —— 没有任何地方能写下"这件我建议砍掉，因为它不值"。
 * 形状装不下取舍，模型就只会产出"该做的事有哪几件"（= 待办清单），不会变成规划。
 * 卡 `task-20261027-003` 在两个月前就把这条列成门槛，一直没做。
 */
export interface DraftTradeoff {
  /** 砍掉 / 暂缓的对象（项目、阶段、功能、卡） */
  what: string
  /** 为什么砍（不许空 —— 没理由的砍等于拍脑袋） */
  why: string
}

export interface ValidDraftStage {
  id: string
  title: string
  what: string
  /**
   * 为什么**是现在**做这一步（2026-12-07）。必填。
   *
   * 这是"顺序"的唯一载体：编号 P0/P1 只是装饰，`orderWhy` 才是"凭什么它排前面"。
   * 缺失 or 只是照抄 `what`（复述）→ 该阶段丢弃，不许混过去。
   */
  orderWhy: string
  /** 建议砍掉什么 + 理由；空数组 = 明说"这版没有要砍的" */
  cuts: DraftTradeoff[]
  /** 先不做什么 + 理由；空数组 = 明说"这版没有要暂缓的" */
  notNow: DraftTradeoff[]
  approach: string[]
  copy: string[][]
  criteria: string[]
  cites: string[]
}

export interface DraftDrop {
  title: string
  reason: string
}

export interface DraftValidation {
  stages: ValidDraftStage[]
  dropped: DraftDrop[]
  /** 因"没有依据/依据不存在"被丢掉的条数（草案内应为 0） */
  missingCitations: number
  /** 因"判据现状就已经全部满足"被丢掉的条数（2026-11-10） */
  alreadyGreen?: number
  /**
   * 因"核心没被判过就铺内容量"被丢掉的条数（2026-11-12 暮雨：某个已上线项目那两间房纯属垃圾，
   * 「连整个游戏的玩法本身可能都有问题，撑不起那么大的内容量」）。
   */
  scaleBlocked?: number
}

export interface DraftUsage {
  promptTokens?: number
  completionTokens?: number
  totalTokens?: number
}

export interface PlanDraftDeps {
  callLlm?: (prompt: string, system: string) => Promise<{ text: string; usage?: DraftUsage; model?: string }>
  writeFile?: (file: string, content: string) => void
  appendTrace?: (rec: any) => void
  now?: string
  /**
   * 读上一版被挑出的问题（2026-12-07 · 回灌）。
   * 缺省读真实 `_drafts/`；测试用它注入，免得为了测"带不带"去写一整个数据根。
   */
  readPrior?: (project: string) => PriorRebuttal | null
  /**
   * 「这份草案没法在本进程里被反驳」的理由（2026-12-07）。
   *
   * 病根：`plan_submit` 传入的 `callLlm` 每次都回**同一份 agent 草案**，
   * 于是第二轮把草案 JSON 当反驳结果解析 → 三个数组全空 → 落成
   * 「已反驳：逐条看过，没发现复述 / 空依据 / 不该做」。
   * **那是一次没人做的核对，却被写成了结论**。而且下一轮回灌会把它读成
   * 「上一版没问题」，把"没有历史"与"挑过没问题"混成一件事。
   *
   * 设了它 → **不调第二轮**，直接把 rebuttal 标成 `failed` 并写明理由；
   * 草案上落「未反驳」，回灌也不会把它当结论带下去。
   */
  noRebuttal?: string
}

export interface PlanDraftResult {
  ok: boolean
  error?: string
  file?: string
  markdown?: string
  /** 宪法页（一页结论）—— 没有它就是不合格（H2 / D-065） */
  constitution?: ValidConstRow[]
  /** 本轮要先问的问题（空数组 = 明说了没有新问题，理由在 asksNote） */
  asks?: ValidAsk[]
  asksNote?: string
  /** 术语翻译（2026-12-15 · 六样之六）：转出卷时当全卷【术语】用；至少一条 */
  glossary?: { term: string; plain: string }[]
  /** 判据“现状就已经满足”被丢掉的阶段数（2026-11-10） */
  alreadyGreen?: number
  stages?: ValidDraftStage[]
  dropped?: DraftDrop[]
  /** 第二轮「反驳自己」的结果（2026-12-07）；`failed` 为真 = 没跑成，别当已核对 */
  rebuttal?: PlanRebuttal | null
  /**
   * 这一次**带进了上一版被挑出的问题**没有（2026-12-07 · 回灌）。
   * null = 没有历史草案 / 上一版没跑第二轮 / 上一版「未反驳」→ 不许自称带了。
   */
  priorRebuttal?: PriorRebuttal | null
  /**
   * 回灌**有没有生效**的机器判据（2026-12-07）：上一版被挑的毛病，这一版还犯不犯。
   * `hasBaseline: false` = 没得比（没历史 / 上一版未反驳），**不许读成"改好了"**。
   */
  carryover?: CarryoverCheck
  missingCitations?: number
  usage?: DraftUsage
  model?: string
  /** 允许引用的依据 id（提示词与校验共用） */
  allowed?: string[]
  /** 失败类型（2026-11-07）：三类重试策略不同，界面/日志据此给话 */
  failKind?: JsonFailKind | ''
  /** 这一版是"严格重试后拿到的" */
  retried?: boolean
}

const ID_RE = /^P\d+$/
const KNOWN_PREFIX = /^\s*(cmd|str|num|file)\s*[:：]/i
const FORBIDDEN = '已冻结'

function safeProjectId(p: string): string {
  return String(p || '').trim().replace(/[^\w\u4e00-\u9fa5.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'project'
}

/** 允许引用的依据：`task:<id>` / `ledger:<key>` / `git:commits` / `decision:<id>` / `ruling:<卷>:<题号>` */
export function allowedCitations(input: PlanDraftInput): string[] {
  const out: string[] = []
  for (const t of Array.isArray(input.tasks) ? input.tasks : []) {
    if (t && t.id) out.push(`task:${t.id}`)
  }
  for (const c of input.ledger?.cells || []) {
    if (c && c.key) out.push(`ledger:${c.key}`)
  }
  for (const d of Array.isArray(input.decisions) ? input.decisions : []) {
    if (d && d.id) out.push(`decision:${d.id}`)
  }
  // 全量 id（2026-11-15）：`decisions` 只喂 12 条做证据，白名单要的是**所有有效决策**。
  // 两件事用两个集合 —— 校验要宽、喂料要窄。缺省时退回上面那几个 id，老调用方零破坏。
  for (const id of Array.isArray(input.decisionIds) ? input.decisionIds : []) {
    if (id) out.push(`decision:${id}`)
  }
  for (const r of Array.isArray(input.rulings) ? input.rulings : []) {
    if (r && r.deck && r.qid) out.push(`ruling:${r.deck}:${r.qid}`)
  }
  if (input.git && typeof input.git.commits === 'number' && input.git.commits > 0) out.push('git:commits')
  // 2026-11-14 · P2-3：仓库文档也进证据链 —— 模型可以 cite `repo:readme` / `repo:roadmap`，
  // 让"这个项目现实里怎么写的"变成可核对的依据，而不是背景闲聊。
  const rd = input.repoDocs
  if (rd) {
    if (rd.readme) out.push('repo:readme')
    if (rd.roadmap) out.push('repo:roadmap')
    if ((rd.recentDocsCommits || []).length) out.push('repo:docs-commits')
  }
  return Array.from(new Set(out))
}

/** 证据清单（提示词里逐条列出来，模型只能从这里挑） */
function evidenceLines(input: PlanDraftInput): string[] {
  const lines: string[] = []
  // ── 项目仓库现实（2026-11-14 · P2-3）──────────────────────────────────
  // 放在**最前面**：这是"项目现在实际是什么样"，比方寸自己的卡更接近地面。
  // ⚠ 缺什么要说出来（missing 逐条），别让模型以为"没列 = 不存在"。
  const rd = input.repoDocs
  if (rd) {
    if (rd.readme) {
      lines.push(`- [repo:readme] README：${String(rd.readme.title || '').trim()}`
        + `${rd.readme.excerpt ? ` —— ${String(rd.readme.excerpt).slice(0, 200)}` : ''}`)
    }
    if (rd.roadmap) {
      lines.push(`- [repo:roadmap] ROADMAP：${String(rd.roadmap.title || '').trim()}`
        + `${rd.roadmap.excerpt ? ` —— ${String(rd.roadmap.excerpt).slice(0, 200)}` : ''}`)
    }
    const commits = rd.recentDocsCommits || []
    if (commits.length) {
      lines.push(`- [repo:docs-commits] 最近动过 docs/ 的提交：`
        + commits.map((c) => `${c.sha || '?'} ${c.date || ''} ${String(c.subject || '').slice(0, 40)}`).join('；'))
    }
    // ⚠ 缺什么必须**逐条说出来**（2026-11-14 被断言抓到过一次）：
    //   第一版把 missing 直接铺进证据行，但只在"有 repoDocs 且 missing 非空"时才对；
    //   这里的顺序必须是"有什么列什么、没有什么说什么"，否则模型会把
    //   "没列 = 不存在" 当成事实，而真实情况是"我们读不到"。
    for (const m of rd.missing || []) lines.push(`- （读不到：${m}）`)
    // 有 repo 但一样文档都没有 → 至少留一句，别让这一段整个消失
    if (!rd.readme && !rd.roadmap && !commits.length && !(rd.missing || []).length) {
      lines.push('- （仓库里没有 README / ROADMAP / docs 提交 —— 读不到项目现实）')
    }
  }
  for (const t of Array.isArray(input.tasks) ? input.tasks : []) {
    if (!t || !t.id) continue
    lines.push(`- [task:${t.id}] ${String(t.title || t.id).trim()}${t.status ? `（状态：${t.status}）` : ''}`)
    // 2026-11-02：正文进上下文。没有它，模型只看得到"有这么些卡"，
    // 看不到"这张卡里已经写好了方案 / 这张卡自报了没做的部分"——规划就退化成罗列。
    const plan = String(t.plan || '').replace(/\s+/g, ' ').trim()
    const actual = String(t.actual || '').replace(/\s+/g, ' ').trim()
    if (plan) lines.push(`    当初的方案：${plan.slice(0, 220)}`)
    if (actual) lines.push(`    实际结果：${actual.slice(0, 260)}`)
  }
  for (const c of input.ledger?.cells || []) {
    if (!c) continue
    lines.push(`- [ledger:${c.key}] ${c.label}：${c.value}${c.detail ? `（${c.detail}）` : ''}`)
  }
  for (const d of Array.isArray(input.decisions) ? input.decisions : []) {
    if (!d || !d.id) continue
    const head = [d.日期, String(d.内容 || '').trim()].filter(Boolean).join(' · ')
    lines.push(`- [decision:${d.id}] ${head}${d.出处 ? `（出处：${d.出处}）` : ''}`)
  }
  for (const r of Array.isArray(input.rulings) ? input.rulings : []) {
    if (!r || !r.deck || !r.qid || !String(r.line || '').trim()) continue
    lines.push(`- [ruling:${r.deck}:${r.qid}] 验收线：${String(r.line).trim()}${r.picked ? `（选择：${r.picked}）` : ''}`)
  }
  if (input.git && typeof input.git.commits === 'number' && input.git.commits > 0) {
    lines.push(`- [git:commits] 近 ${input.git.since || '30 天'} ${input.git.commits} 次提交`)
  }
  return lines
}

export function buildPlanDraftPrompt(input: PlanDraftInput): { system: string; user: string } {
  const allowed = allowedCitations(input)
  const system = [
    '你是“方寸”的作战计划起草器。只输出一个 JSON 对象，不要 Markdown 代码围栏、不要解释。',
    '形状：{"constitution":[{"kind":"已定|待定|冲突|作废","text":"...","cites":["decision:D-xxx"]}],'
      + '"asks":[{"ask":"...","why":"...","opinion":"推荐 B：…（必须点一个选项字母 + 至少一个数字或路径）",'
      + '"now":"现状：现在默认会发生什么（最好一条真实样例）","notAnswer":"不答的代价：不答默认走哪条、会失去什么",'
      + '"options":[{"k":"A","t":"...","d":"是什么+代价","daily":"选了它明天会看到什么","rollback":"怎么改回来、会丢什么"}]}],'
      + '"glossary":[{"term":"内部词","plain":"一句白话"}],'
      + '"asksNote":"（没有新问题时写理由）",'
      + '"stages":[{"id":"P0","title":"...","what":"...",'
      + '"orderWhy":"为什么是现在做这一步（必填，不许照抄 what）",'
      + '"cuts":[{"what":"建议砍掉什么","why":"为什么砍"}],'
      + '"notNow":[{"what":"先不做什么","why":"为什么先不做"}],'
      + '"approach":["..."],"copy":[["抄哪块","落到哪","不抄什么","怎么算抄到位"]],"criteria":["cmd: ..."],"cites":["task:xxx"]}]}',
    '硬规则：',
    '1) 每条 stage 的 cites 至少 1 个，且只能从“可用依据”里原样选；引不出依据的条目不要输出。依据有 task: / ledger: / git: / decision: / ruling: 五类。',
    '2) criteria 每条必须以 cmd: / str: / num: / file: 开头，且写成可执行的机器形式（cmd 给命令，str 给相对路径+含\'原文\'，num 给路径+指标+比较+数字，file 给路径）。',
    '3) copy 至少 1 行、恰好 4 列；不要写"多方案对比"这种空话。',
    '4) 绝对不许写“已冻结”；你只能起草“待裁决”。',
    '5) 不要输出你没有证据支撑的数字。',
    '6) 输入里有 decision:D-xxx（已经拍板的事）时，你触及的那些必须在 what/approach 里回应'
      + '（照做，或写清为什么不照做）；不要装看不见 —— 唱反调又不说明，等于没读。',
    '7) 输入里有 ruling:<卷>:<题号>（用户答过的验收线）时，相关阶段的 criteria 必须把那条线'
      + '原样搬进来并 cite 它；不许改写成语义相近的空话。',
    '8) **constitution 必须给**：至少 1 行，且至少 1 行 kind="已定"；每行 text 是一句结论、cites 至少 1 个依据。'
      + '这一页是“旗帜”的正面，缺了整份草案不合格（不是少一段）。',
    '9) **asks 必须给**：这一轮还缺哪些只有用户能答的问题；每条写清 why（为什么现在问），'
      + '**并且必须给 opinion**：点名你推荐哪个选择（写成 `B：…` / `选 B` / `推荐 B`）+ 一句为什么 + 至少一个数字或文件路径。'
      + '不给推荐的问题会变成一张“两个选项你自己选”的问卷 —— 用户明确说过这是病。'
      + '**六样（2026-12-15）**：每条再写 now（现状，最好一条真实样例）与 notAnswer（不答的代价）；'
      + '给了 options 就每个选项都要 d + daily（日常后果）+ rollback（可回滚）；'
      + '顶层还要给 glossary（至少一条 {term, plain} 术语翻译）。缺任何一样，这条提问会被整条丢掉。'
      + '没有新问题就写空数组 []，同时用 asksNote 说明为什么没有（例如“现有决策已覆盖本阶段全部取舍”）。'
      + '不许既不问、也不说理由。',
    '10) criteria 不许写“现在就已经满足”的东西：一个早就存在的文件只是存在，不构成验收。'
      + '判据要指向本次要产出/改动的东西，或者一个现在会失败的检查。',
    '11) **每张 stage 必须有 orderWhy**：一句话说清「为什么是现在做这一步」，而不是「这一步是什么」。'
      + '把 what 原样抄一遍不算 —— 那是复述，会被整条丢掉。顺序不是靠 P0/P1 的编号，是靠这个理由。',
    '12) **cuts 必须给**：这版建议砍掉什么、为什么砍。如果你认为没有该砍的，写空数组 []。'
      + '**不许沉默省略** —— 只列该做的事、一字不提砍什么，就是待办清单，不是规划。',
    '13) **notNow 必须给**：哪些事这版先不做、为什么先不做。没有也写 []。'
      + '这一栏是“克制”的正面，缺了它，计划会越滚越大。',
  ].join('\n')
  // ── 上一版被挑出的问题（2026-12-07）────────────────────────────────
  // 没有就不写整节。`priorRebuttal === null` 与"上一版没问题"是两件事，绝不能混。
  const priorLines = rebuttalIssueLines(input.priorRebuttal)
  const priorSection = priorLines.length
    ? [
      '',
      '## 上一版被挑出的问题',
      `（来源：上一份草案 \`${input.priorRebuttal?.from || '（未记录文件）'}\` 的第二轮「反驳自己」；这是评审结论，不是项目现在的状态）`,
      ...priorLines.map((l) => `- ${l}`),
      input.priorRebuttal?.verdict ? `- 上一版总评：${input.priorRebuttal.verdict}` : '',
      '',
      '**这一轮不许在相同的地方再犯**：上面每一条都要么真的改掉，要么在对应阶段的',
      'orderWhy / approach / cites 里写清为什么不认这条 —— 装作没看见等于没读。',
      '（这些话是上一版的评审结论，不是本项目的现状事实；不要把它们当成新的证据或新阶段。）',
    ].filter((x) => x !== '').join('\n')
    : ''
  const user = [
    `项目：${input.projectName || input.project}（${input.project}）`,
    input.definition ? `\n产品定义 / 契约原文：\n${String(input.definition).slice(0, 4000)}` : '\n（没有产品定义原文）',
    `\n当前证据（只能引用这些 id）：\n${evidenceLines(input).join('\n') || '（没有可用依据）'}`,
    `\n可用依据 id：${allowed.join(' , ') || '（空）'}`,
    '\n请按顺序产出三件：① constitution（宪法：已经定下来的结论，一行一条，带依据）；'
      + '② asks（这一轮还缺哪些只有用户能答的问题；没有就写 [] 并用 asksNote 说明理由）；'
      + '③ stages（2–5 张阶段卡，按 P0/P1/... 编号，每张都要有依据）。',
    // 2026-11-02：这几句是针对"输出像待办清单"的直接处置 ——
    // 要它回答"先做哪件、砍什么"，而不是"该做的事有哪几件"。
    '\n注意：每条卡下面若带了“当初的方案 / 实际结果”，说明这张卡已经有历史。',
    '已经做过的事不要再列成新阶段；自报了没做的部分才值得列。',
    '如果某件旧事不值得做，就在对应阶段的 what 里直说“本轮不做 X，因为 Y”——不要默默省略。',
    '每条 stage 的 what 必须回答“为什么是现在做这件”，而不只是“这件是什么”。',
    // 2026-11-09：决策卡进上下文后，必须要求“回应”而不是“当背景”。
    '已经拍板的事在证据里标成 [decision:D-xxx]：你触及的那些，必须在 what / approach 里回应'
      + '（照做，或写清为什么不照做）。装看不见等于没读。',
    '用户答过的验收线在证据里标成 [ruling:<卷>:<题号>]：相关阶段的 criteria 必须把那条线'
      + '原样搬进来并 cite 它，不许改写成语义相近的空话。',
    priorSection,
  ].join('\n')
  return { system, user }
}

/** 从模型输出里抠出 JSON（容忍 ```json 围栏 / 前后废话） */
/**
 * 第二轮「反驳自己」（2026-12-07 · 卡 task-20261027-003 第四条门槛）。
 *
 * 为什么必须单开一轮：第一版草案是同一次调用里顺着自己写出来的，**它永远看起来都对**。
 * 10-27 那张卡写明「否则它只会把第一版合理化」，两个月没做。
 *
 * 三条硬边界：
 *   · **只挑问题，不许重写计划** —— 允许它改计划，就等于又让它自说自话一轮；
 *   · 第二轮失败 / 坏 JSON → **标 `failed`，不许当"没问题"**（假装核对通过比不核对更坏）；
 *   · 说"没问题"也要落痕 —— 那是结论，不是缺失。
 */
export interface PlanRebuttal {
  /** 复述：把你已经知道的话又说了一遍，没有新判断 */
  restate: Array<{ stage: string; why: string }>
  /** 没依据：cites 引了，但理由撑不住 */
  unsupported: Array<{ stage: string; claim: string; why: string }>
  /** 根本不该做：它自己都不信这是现在该做的 */
  shouldNot: Array<{ stage: string; why: string }>
  /** 一句话总评 */
  verdict: string
  /** 第二轮没跑成（调用失败 / 坏 JSON）—— 调用方据此显示"未反驳"，不许冒充通过 */
  failed?: boolean
  /** 失败原因 */
  error?: string
}

export interface PlanRebuttalInput {
  stages: ValidDraftStage[]
  /** 原始草案文本（扔回去让它读） */
  markdown: string
}

/** 第二轮的系统提示：只挑问题，不许重写。 */
export const PLAN_REBUTTAL_SYSTEM = [
  '你是「方寸」规划草案的**反驳者**。你要做的是挑毛病，不是重写计划。',
  '下面这份草案是刚才起草出来的。**同一个脑子写的东西会自我合理化**，所以现在只问你三件事：',
  '① **复述**：哪一条其实只是把项目里已有的说法又说了一遍，没有新判断？（尤其 orderWhy 只是换个说法讲 what）',
  '② **没依据**：哪一条的结论撑不住它引的依据？（cites 是真的，但推不出这个结论）',
  '③ **不该做**：哪一条你自己都不相信它是"现在该做的"？',
  '',
  '硬规则：',
  '- **绝对不许重写、改写、补充计划**。你只能标记问题，不能产出新版本。',
  '- 指不出任何问题时，三个数组都给空数组 []，并在 verdict 里说清"检查了哪几方面、为什么认为没问题"。',
  '- 每条问题必须指到具体阶段 id，并写清"为什么这算问题"，不许只说"不够好"。',
  '- 不要笼统评价整份计划；只逐条挑。',
  '',
  '只输出一个 JSON 对象，不要 Markdown 围栏、不要解释：',
  '{"restate":[{"stage":"P0","why":"..."}],"unsupported":[{"stage":"P0","claim":"...","why":"..."}],'
    + '"shouldNot":[{"stage":"P0","why":"..."}],"verdict":"..."}',
].join('\n')

/** 解析第二轮返回；坏结构一律判失败（不许当"没问题"）。 */
export function parseRebuttal(text: string): PlanRebuttal {
  const empty: PlanRebuttal = { restate: [], unsupported: [], shouldNot: [], verdict: '' }
  const shape = inspectJson(String(text || ''))
  if (shape.kind) {
    return { ...empty, failed: true, error: `反驳结果不是可解析的 JSON（${shape.kind}）` }
  }
  let obj: any
  try { obj = JSON.parse(shape.body) } catch (e: any) {
    return { ...empty, failed: true, error: `反驳结果 JSON 解析失败：${e?.message || e}` }
  }
  if (!obj || typeof obj !== 'object') {
    return { ...empty, failed: true, error: '反驳结果不是对象' }
  }
  const arr = (v: any) => (Array.isArray(v) ? v : [])
  const str = (v: any) => String(v == null ? '' : v).trim()
  return {
    restate: arr(obj.restate)
      .filter((x: any) => x && (str(x.stage) || str(x.why)))
      .map((x: any) => ({ stage: str(x.stage), why: str(x.why) })),
    unsupported: arr(obj.unsupported)
      .filter((x: any) => x && (str(x.stage) || str(x.why) || str(x.claim)))
      .map((x: any) => ({ stage: str(x.stage), claim: str(x.claim), why: str(x.why) })),
    shouldNot: arr(obj.shouldNot)
      .filter((x: any) => x && (str(x.stage) || str(x.why)))
      .map((x: any) => ({ stage: str(x.stage), why: str(x.why) })),
    verdict: str(obj.verdict),
  }
}

/**
 * 把第二轮结果渲染进草案 markdown。
 *
 * 三种状态都要能被读出来，不许混：
 *   · 没跑成 → 「未反驳」+ 原因（**不冒充已核对**）
 *   · 跑了没挑出问题 → 「已反驳：未发现…」+ 它的 verdict
 *   · 挑出了问题 → 逐条列出
 */
export function renderRebuttalSection(r: PlanRebuttal | null | undefined): string[] {
  const out: string[] = []
  out.push('## 第二轮：反驳自己', '')
  if (!r) {
    out.push('- ⚠ 未反驳：这一版**没跑第二轮**，下面的取舍只有起草者自己的判断（不要当成已核对）。', '')
    return out
  }
  if (r.failed) {
    out.push(`- ⚠ 未反驳：第二轮没跑成（${r.error || '未知原因'}）—— 下面这一版**未经反驳**，别当成已核对。`, '')
    return out
  }
  const n = r.restate.length + r.unsupported.length + r.shouldNot.length
  if (!n) {
    out.push(`- 已反驳：逐条看过，**没发现复述 / 空依据 / 不该做**。${r.verdict ? `（${r.verdict}）` : ''}`, '')
    return out
  }
  if (r.restate.length) {
    out.push(`- **复述**（把已有的说法又讲了一遍，没有新判断）：`)
    for (const x of r.restate) out.push(`  - ${x.stage || '?'} —— ${x.why || '（没写理由）'}`)
  }
  if (r.unsupported.length) {
    out.push(`- **没依据**（引了依据，但推不出这个结论）：`)
    for (const x of r.unsupported) out.push(`  - ${x.stage || '?'}${x.claim ? `「${x.claim}」` : ''} —— ${x.why || '（没写理由）'}`)
  }
  if (r.shouldNot.length) {
    out.push(`- **不该做**（它自己也不信这是现在该做的）：`)
    for (const x of r.shouldNot) out.push(`  - ${x.stage || '?'} —— ${x.why || '（没写理由）'}`)
  }
  if (r.verdict) out.push('', `- 总评：${r.verdict}`)
  out.push('')
  return out
}
/**
 * 上一版被挑出的问题（2026-12-07 · 卡 `规划闭环第一步…f486536b` 的「下一轮从这里开始」）。
 *
 * 病根：第二轮的反驳结论**只写进草案 markdown** —— 下一轮规划看不见它，
 * 于是每一版都从零开始被挑同样的毛病（复述 / 空依据 / 不该做），第二轮等于白跑。
 * 这里把上一版的结论读回来、拼进这一轮的提示词，让"被挑过什么"变成下一代输入。
 *
 * 三条硬边界：
 *   · **只读已落盘的草案**：没有历史草案 / 上一版没跑第二轮 / 上一版标了「未反驳」→ 返回 null，
 *     **绝不编一条"上一版问题"**（那比不带更坏：模型会去改一个根本不存在的毛病）；
 *   · 只认**同一项目**的草案（文件名 = `<项目>-<日期>` 双重认定，不与别的项目串味）；
 *   · 带回去的是**原文**，不改写、不总结 —— 模型要看到上一版到底被怎么说。
 */
export interface PriorRebuttal {
  /** 来源草案文件名（不含目录，只用于让人看清这条从哪来） */
  from: string
  restate: Array<{ stage: string; why: string }>
  unsupported: Array<{ stage: string; claim: string; why: string }>
  shouldNot: Array<{ stage: string; why: string }>
  verdict: string
  /**
   * 这一份的历史结论本身可信吗（2026-12-07）。
   *
   * `readPriorRebuttal` 遇到「未反驳」一律返回 null，所以正常路径拿不到 `failed`。
   * 但对照函数是**公开纯函数**，调用方（测试 / 离线核对）可能自己拼一个"没跑成"的历史进来 ——
   * 那时必须有地方能标出来，否则它会被当成"上一版零问题"，把"没得比"读成"改好了"。
   */
  failed?: boolean
}

const REBUTTAL_HEAD = '## 第二轮：反驳自己'

/**
 * 从一份**已渲染的草案 markdown** 里把第二轮结论读回来。
 *
 * 返回 null 的三种情况都表示"没有可带的结论"，不要把它们混成"上一版没问题"：
 *   · 没有这一节（老格式草案 / 没跑第二轮）；
 *   · 这一节写着「未反驳」（第二轮没跑成 —— 它没说任何问题，也没有通过）；
 *   · 这一节写着「已反驳…没发现」（跑了、零问题）→ 返回**空数组对象**，由调用方决定不带。
 */
export function extractRebuttalFromDraft(markdown: string): PriorRebuttal | null {
  const text = String(markdown || '')
  const at = text.indexOf(REBUTTAL_HEAD)
  if (at < 0) return null
  const seg = text.slice(at).split(/\n## /)[0]
  // 「未反驳」= 没跑成，不是"没问题"——带回去会让模型去修一个不存在的毛病。
  if (/未反驳/.test(seg)) return null
  const out: PriorRebuttal = { from: '', restate: [], unsupported: [], shouldNot: [], verdict: '' }
  let bucket: '' | 'restate' | 'unsupported' | 'shouldNot' = ''
  for (const raw of seg.split('\n')) {
    const t = raw.trim()
    if (!t) continue
    if (/^-\s*\*\*复述\*\*/.test(t)) { bucket = 'restate'; continue }
    if (/^-\s*\*\*没依据\*\*/.test(t)) { bucket = 'unsupported'; continue }
    if (/^-\s*\*\*不该做\*\*/.test(t)) { bucket = 'shouldNot'; continue }
    const v = /^-\s*总评\s*[:：]\s*(.*)$/.exec(t)
    if (v) { out.verdict = v[1].trim(); bucket = ''; continue }
    const m = /^-\s+(P\d+|\?)\s*(.*)$/.exec(t)
    if (!m || !bucket) continue
    const stage = m[1]
    const rest = m[2].trim()
    const cm = /「([^」]*)」/.exec(rest)
    const claim = cm ? cm[1].trim() : ''
    const why = rest.replace(/^「[^」]*」\s*/, '').replace(/^[—–\-]+\s*/, '').trim()
    if (bucket === 'restate') out.restate.push({ stage, why })
    else if (bucket === 'shouldNot') out.shouldNot.push({ stage, why })
    else out.unsupported.push({ stage, claim, why })
  }
  return out
}

/** 上一版问题条数（0 = 没有可带的东西） */
export function rebuttalIssueCount(p: PriorRebuttal | null | undefined): number {
  if (!p) return 0
  return p.restate.length + p.unsupported.length + p.shouldNot.length
}

/** 把上一版的问题摊成提示词里的几行（原文照搬，不改写） */
export function rebuttalIssueLines(p: PriorRebuttal | null | undefined): string[] {
  if (!p) return []
  const out: string[] = []
  for (const x of p.restate) out.push(`复述 · ${x.stage || '?'} —— ${x.why || '（没写理由）'}`)
  for (const x of p.unsupported) {
    out.push(`没依据 · ${x.stage || '?'}${x.claim ? `「${x.claim}」` : ''} —— ${x.why || '（没写理由）'}`)
  }
  for (const x of p.shouldNot) out.push(`不该做 · ${x.stage || '?'} —— ${x.why || '（没写理由）'}`)
  return out
}

/**
 * 回灌的**对照结果**（2026-12-07 · 卡 `规划闭环第一步…f486536b` 的下一步）。
 *
 * 病根：上一轮的"回灌"只是把上一版的问题**写进提示词** —— 模型改没改、有没有再犯
 * 同一个毛病，**没有任何判据**。于是"上一版被挑过"这件事仍然只是提醒，
 * 用户能看到的只是"计划看起来更认真了"，不是"那条复述真的没了"。
 *
 * 这里把两轮结论**逐条对**：同阶段 + 同类毛病在本轮**又出现** → 记成"仍犯"。
 * 三条口径（都是被反例逼出来的）：
 *   · **阶段 + 类型都要对上**才算仍犯 —— 只按条数对，换个毛病会被算成没改；
 *   · **没有基线就不对照** —— 上一版「未反驳」/ 没历史 → `hasBaseline: false`，
 *     不许把"没得比"写成"改好了"（那是本卡反复禁止的假绿）；
 *   · 只读、不改计划：这一层只出判断，写盘由 `generatePlanDraft` 一处做。
 */
export interface CarryoverCheck {
  /** 有没有可比的上一次结论（false = 没历史 / 上一版未反驳） */
  hasBaseline: boolean
  /** 上一版一共被挑出几条 */
  priorCount: number
  /** 这一轮又犯了几条（同阶段 + 同类型） */
  repeatedCount: number
  /** 这一轮新出现、上一版没被挑过的条数 */
  newCount: number
  /** 逐条：仍犯的是哪几条（带上一版原文，人看得出"同一条"） */
  repeated: Array<{ kind: 'restate' | 'unsupported' | 'shouldNot'; stage: string; why: string }>
}

type IssueKind = 'restate' | 'unsupported' | 'shouldNot'

function issueRows(kind: IssueKind, r: PlanRebuttal | PriorRebuttal | null | undefined):
Array<{ kind: IssueKind; stage: string; why: string }> {
  if (!r) return []
  const pick = kind === 'restate' ? r.restate : kind === 'unsupported' ? r.unsupported : r.shouldNot
  return (Array.isArray(pick) ? pick : []).map((x: any) => ({
    kind, stage: String(x?.stage || '').trim(), why: String(x?.why || '').trim(),
  }))
}

/**
 * 把上一版的问题与本轮第二轮的结论逐条对。
 *
 * ⚠ 判"同一条"只用 **阶段 id + 类型**，不比对文字 ——
 *   两轮对同一个毛病的表述几乎不可能一字不差（模型每次都会换个说法），
 *   按文字比会把"仍犯"全判成"没犯"，那比不判更坏。
 */
export function compareCarryover(
  prior: PriorRebuttal | null | undefined,
  current: PlanRebuttal | null | undefined,
): CarryoverCheck {
  const empty: CarryoverCheck = { hasBaseline: false, priorCount: 0, repeatedCount: 0, newCount: 0, repeated: [] }
  // 没有基线（没历史 / 上一版未反驳 / 本轮没跑第二轮）→ 不对照，也不许说"改好了"
  if (!prior || prior.failed || (current && current.failed)) return empty
  const priorRows = (['restate', 'unsupported', 'shouldNot'] as IssueKind[]).flatMap((k) => issueRows(k, prior))
  if (!priorRows.length) return empty          // 上一版零问题 = 没有可对照的毛病
  if (!current) return empty                    // 本轮根本没跑第二轮 → 无从对照
  const curRows = (['restate', 'unsupported', 'shouldNot'] as IssueKind[]).flatMap((k) => issueRows(k, current))
  const key = (x: { kind: IssueKind; stage: string }) => `${x.kind}#${x.stage.toUpperCase() || '?'}`
  const priorKeys = new Set(priorRows.map(key))
  const repeated = curRows.filter((x) => priorKeys.has(key(x)))
  const newCount = curRows.filter((x) => !priorKeys.has(key(x))).length
  return {
    hasBaseline: true,
    priorCount: priorRows.length,
    repeatedCount: repeated.length,
    newCount,
    repeated,
  }
}

/** 对照结果的一句话（进草案顶部与界面；没有基线时说清"没得比"，不说"没问题"） */
export function renderCarryoverLine(c: CarryoverCheck | null | undefined): string {
  if (!c || !c.hasBaseline) return ''
  if (!c.repeatedCount) {
    return `✅ 上一版被挑出的 ${c.priorCount} 条，这一版**没有在相同位置（同阶段 + 同类型）再犯**`
      + (c.newCount ? `；但新出现 ${c.newCount} 条别的毛病。` : '。')
  }
  const who = Array.from(new Set(c.repeated.map((x) => `${x.stage || '?'}（${x.kind === 'restate' ? '复述' : x.kind === 'unsupported' ? '没依据' : '不该做'}）`)))
  return `⚠ 上一版被挑出的 ${c.priorCount} 条里，这一版**仍犯 ${c.repeatedCount} 条**：${who.join('、')}`
    + (c.newCount ? `；另新出现 ${c.newCount} 条。` : '。')
}

/**
 * 这个项目已落盘的草案（绝对路径，**新 → 旧**）。
 *
 * 命名口径与生成器一致：`<项目>-<YYYY-MM-DD>[-后缀].md`。
 * 只按文件名认，不看内容 —— 免得把别的项目的草案当成本项目的"上一版"。
 */
export function priorDraftFiles(project: string): string[] {
  const dir = draftsDir()
  const pid = safeProjectId(project).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^${pid}-\\d{4}-\\d{2}-\\d{2}(?:[-_.].*)?\\.md$`)
  const rows: Array<{ file: string; mtime: number }> = []
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.md') || f.startsWith('.') || !re.test(f)) continue
      const abs = path.join(dir, f)
      try { rows.push({ file: abs, mtime: fs.statSync(abs).mtimeMs }) } catch { /* 单个读不到不挡其他 */ }
    }
  } catch {
    return []
  }
  rows.sort((a, b) => b.mtime - a.mtime)
  return rows.map((x) => x.file)
}

/**
 * 上一版（同一项目最近一份草案）被挑出的问题；没有就 null。
 *
 * ⚠ **只取最新那一份**，不往前找"最近一份有问题"的 —— 那会把上一版说成上一版之前的东西。
 */
export function readPriorRebuttal(project: string): PriorRebuttal | null {
  const [newest] = priorDraftFiles(project)
  if (!newest) return null
  try {
    const r = extractRebuttalFromDraft(fs.readFileSync(newest, 'utf-8'))
    if (!r) return null
    return { ...r, from: path.basename(newest) }
  } catch {
    // 读不出来＝没有可带的（不编一条），但也不挡这一轮起草
    return null
  }
}

export function parsePlanDraftPayload(text: string): {
  stages: RawDraftStage[]
  constitution?: RawConstRow[]
  asks?: RawAsk[]
  asksNote?: string
  /** 术语翻译（六样之六）：给 asks→卷 当全卷【术语】 */
  glossary?: { term: string; plain: string }[]
  /** `asks` 这个键到底有没有出现过 —— 缺失 ≠ 空数组，前者要判不合格 */
  hasAsks?: boolean
  hasConstitution?: boolean
  error?: string
  kind?: JsonFailKind | ''
} {
  // 2026-11-07：形状判定统一走 `shared/jsonRepair`，失败要能分出
  // no_content / not_json / truncated / invalid —— 三类重试指令不同（见 jsonRetryNudge）。
  const shape = inspectJson(text)
  if (shape.kind) return { stages: [], error: shape.message, kind: shape.kind }
  let obj: any
  try {
    obj = JSON.parse(shape.body)
  } catch (e: any) {
    return { stages: [], error: `模型输出的 JSON 解析失败：${e?.message || e}`, kind: 'invalid' }
  }
  const arr = Array.isArray(obj?.stages) ? obj.stages : null
  if (!arr) return { stages: [], error: '模型输出缺少 stages 数组' }
  const stages: RawDraftStage[] = arr
    .filter((s: any) => s && typeof s === 'object')
    .map((s: any) => ({
      id: s.id ? String(s.id) : undefined,
      title: s.title ? String(s.title) : '',
      what: s.what ? String(s.what) : '',
      // 2026-12-07：取舍三件套必须在这一层就带过来。
      // ⚠ 这里原来是白名单拷贝，只认 what/approach/copy/criteria/cites ——
      //   新加的形状字段如果忘了在这里透传，后面 validate 永远看不到它，
      //   表现就是"模型明明写了，却被当成没写全丢掉"（本轮实测踩了一次）。
      orderWhy: s.orderWhy ? String(s.orderWhy) : '',
      cuts: (s as any).cuts,
      notNow: (s as any).notNow,
      approach: Array.isArray(s.approach) ? s.approach.map((x: any) => String(x)) : [],
      copy: Array.isArray(s.copy) ? s.copy.map((row: any) => (Array.isArray(row) ? row.map((c: any) => String(c)) : [])) : [],
      criteria: Array.isArray(s.criteria) ? s.criteria.map((x: any) => String(x)) : [],
      cites: Array.isArray(s.cites) ? s.cites.map((x: any) => String(x)) : [],
    }))
  const constitution: RawConstRow[] = Array.isArray(obj?.constitution)
    ? obj.constitution.filter((r: any) => r && typeof r === 'object').map((r: any) => ({
      kind: r.kind ? String(r.kind) : '',
      text: r.text ? String(r.text) : '',
      cites: Array.isArray(r.cites) ? r.cites.map((x: any) => String(x)) : [],
    }))
    : []
  const asks: RawAsk[] = Array.isArray(obj?.asks)
    ? obj.asks.filter((a: any) => a && typeof a === 'object').map((a: any) => ({
      ask: a.ask ? String(a.ask) : '',
      why: a.why ? String(a.why) : '',
      // 2026-12-14（卡 67bcf48c）：出卷方必须给推荐，否则问卷转换会拒这条。
      opinion: a.opinion ? String(a.opinion) : '',
      // 2026-12-15（六样）：现状 / 不答的代价 / 选项（带日常后果与可回滚）。
      now: a.now ? String(a.now) : '',
      notAnswer: a.notAnswer ? String(a.notAnswer) : '',
      options: Array.isArray(a.options) ? a.options : undefined,
    }))
    : []
  // 六样之六（2026-12-15）：术语翻译随 asks 一起走，出卷时当全卷【术语】。
  const glossary = Array.isArray(obj?.glossary)
    ? obj.glossary
      .filter((g: any) => g && String(g.term || '').trim() && String(g.plain || '').trim())
      .map((g: any) => ({ term: String(g.term).trim(), plain: String(g.plain).trim() }))
    : []
  return {
    stages, constitution, asks, glossary,
    asksNote: obj?.asksNote ? String(obj.asksNote) : '',
    hasAsks: Object.prototype.hasOwnProperty.call(obj || {}, 'asks'),
    hasConstitution: Array.isArray(obj?.constitution),
  }
}

const CONST_KINDS: Record<string, ConstKind> = {
  '已定': '已定', '已决定': '已定', '定了': '已定',
  '待定': '待定', '未定': '待定',
  '冲突': '冲突', '矛盾': '冲突',
  '作废': '作废', '已作废': '作废',
}

/**
 * 宪法页校验（2026-11-10）：每一行必须有结论文字 + 至少一个**真实存在**的依据。
 * 引不出依据的那一行丢掉（与阶段卡同一条口径：不编）。
 */
export function validateConstitution(raw: RawConstRow[], allowed: string[]): { rows: ValidConstRow[]; dropped: string[] } {
  const allow = new Set(allowed)
  const rows: ValidConstRow[] = []
  const dropped: string[] = []
  for (const r of Array.isArray(raw) ? raw : []) {
    const text = String(r?.text || '').trim()
    const kind = CONST_KINDS[String(r?.kind || '').trim()] || ''
    const cites = Array.from(new Set((Array.isArray(r?.cites) ? r.cites : []).map((x) => String(x || '').trim()).filter(Boolean)))
    const bad = cites.filter((c) => !allow.has(c))
    if (!text) { dropped.push('（空结论）'); continue }
    if (!kind) { dropped.push(`${text}（类型认不出，只认 已定/待定/冲突/作废）`); continue }
    if (!cites.length || bad.length) { dropped.push(`${text}（依据缺失或不存在：${bad.join(' / ') || '没写'}）`); continue }
    rows.push({ kind, text, cites })
  }
  return { rows, dropped }
}

export interface CriterionNow {
  raw: string
  state: 'pass' | 'fail' | 'unknown'
}

/**
 * 判据“现状体检”（2026-11-10）—— 这条判据**今天是不是已经过了**。
 *
 * 为什么必须做：首战草案里出现过 `file: docs/0.6.0-交付清单-20261031.md`，
 * 那个文件 10-31 就存在 —— 执行器照着跑会全绿，而阶段什么都没做。
 * 只体检**只读**判据（file / str）：`cmd:` 不跑（不许起草器执行任意命令），一律 unknown。
 */
export function evaluateCriteriaNow(criteria: string[], repoRoot?: string): CriterionNow[] {
  const root = String(repoRoot || '').trim()
  return (Array.isArray(criteria) ? criteria : []).map((raw) => {
    if (!root) return { raw, state: 'unknown' as const }
    const p = parseCheckLine(raw)
    try {
      if (p.kind === 'file') {
        if (/[*?]/.test(p.pattern)) return { raw, state: 'unknown' as const }   // glob 不猜
        const abs = path.join(root, p.pattern.replace(/^[\\/]+/, ''))
        if (!fs.existsSync(abs)) return { raw, state: 'fail' as const }
        if (p.contains !== undefined || p.everyLineContains !== undefined) {
          const text = fs.readFileSync(abs, 'utf-8')
          if (p.contains !== undefined && !text.includes(p.contains)) return { raw, state: 'fail' as const }
          if (p.everyLineContains !== undefined) {
            const lines = text.split(/\r?\n/).filter((l) => l.length > 0)
            const ok = lines.length > 0 && lines.every((l) => l.includes(String(p.everyLineContains)))
            return { raw, state: ok ? 'pass' : 'fail' }
          }
        }
        return { raw, state: 'pass' as const }
      }
      if (p.kind === 'str') {
        const abs = path.join(root, p.path)
        if (!fs.existsSync(abs)) return { raw, state: 'fail' as const }
        return { raw, state: fs.readFileSync(abs, 'utf-8').includes(p.text) ? 'pass' : 'fail' }
      }
    } catch {
      return { raw, state: 'unknown' as const }
    }
    return { raw, state: 'unknown' as const }
  })
}

/**
 * 校验：每条建议必须引一条**真实存在**的依据；没引/引错的一律丢（不是留个空壳）。
 * 另外：没有可执行判据 / 照抄点为空 / **判据现状就已全部满足** 的也丢 ——
 * 那样的卡不是验收，是装饰（2026-11-10 首战现场）。
 */
export function validateDraftStages(raw: RawDraftStage[], allowed: string[], opts: { repoRoot?: string; coreVerdict?: CoreVerdict } = {}): DraftValidation {
  const allow = new Set(allowed)
  const stages: ValidDraftStage[] = []
  const dropped: DraftDrop[] = []
  let missingCitations = 0
  let alreadyGreen = 0
  let scaleBlocked = 0
  let n = 0
  for (const s of Array.isArray(raw) ? raw : []) {
    const title = String(s?.title || '').trim()
    const cites = Array.from(new Set((Array.isArray(s?.cites) ? s.cites : []).map((x) => String(x || '').trim()).filter(Boolean)))
    const badCites = cites.filter((c) => !allow.has(c))
    if (!cites.length) {
      missingCitations++
      dropped.push({ title: title || '(无标题)', reason: '没有依据引用（引不出的建议不进草案）' })
      continue
    }
    if (badCites.length) {
      missingCitations++
      dropped.push({ title: title || '(无标题)', reason: `引用了不存在的依据：${badCites.join(' / ')}` })
      continue
    }
    const text = [title, s?.what, ...(s?.approach || []), ...(s?.criteria || []), ...(s?.copy || []).flat()].join('\n')
    if (text.includes(FORBIDDEN)) {
      dropped.push({ title: title || '(无标题)', reason: `出现“${FORBIDDEN}”——生成器只能起草待裁决` })
      continue
    }
    const criteria = (Array.isArray(s?.criteria) ? s.criteria : []).map((x) => String(x || '').trim()).filter(Boolean)
    if (!criteria.some((c) => KNOWN_PREFIX.test(c) && parseCheckLine(c).kind !== 'unknown')) {
      dropped.push({ title: title || '(无标题)', reason: '没有一条可机检判据（cmd/str/num/file）' })
      continue
    }
    // 判据现状体检（2026-11-10）：全部“现在就已经过” = 装饰，不是验收。
    const now = evaluateCriteriaNow(criteria, opts.repoRoot)
    if (now.length && now.every((x) => x.state === 'pass')) {
      alreadyGreen++
      dropped.push({
        title: title || '(无标题)',
        reason: `判据现状就已全部满足（${now[0].raw} 现在就已经过）—— 不构成验收`,
      })
      continue
    }
    // 内容量闸（2026-11-12）：核心没被判过"立得住"，就不许在这一格里铺几小时内容。
    // 判完这条再判三块齐不齐 —— 因为「4–5 小时三幕」这种格子三块完全可以写得齐全。
    const scale = contentScaleGate(text, opts.coreVerdict || '')
    if (!scale.ok) {
      scaleBlocked++
      dropped.push({
        title: title || '(无标题)',
        reason: `${scale.error || '内容量超过未验证核心的上限'} ${scale.hint || ''}`.trim(),
      })
      continue
    }
    const copy = (Array.isArray(s?.copy) ? s.copy : [])
      .map((row) => (Array.isArray(row) ? row.map((c) => String(c).trim()) : []))
      .filter((row) => row.filter(Boolean).length >= 2)
    if (!copy.length) {
      dropped.push({ title: title || '(无标题)', reason: '照抄点为空（至少 1 行）' })
      continue
    }
    const approach = (Array.isArray(s?.approach) ? s.approach : []).map((x) => String(x || '').trim()).filter(Boolean)
    if (!title || !approach.length) {
      dropped.push({ title: title || '(无标题)', reason: '标题或技术方案为空' })
      continue
    }
    // 取舍三件套（2026-12-07）：`orderWhy` 是"为什么是现在"的唯一载体，缺了这块形状就退回待办清单。
    const orderWhy = String((s as any)?.orderWhy || '').trim()
    if (!orderWhy) {
      dropped.push({ title, reason: '没写「为什么是现在」（orderWhy）—— 没有理由的顺序只是编号，不是计划' })
      continue
    }
    // 只把 what 原样抄进 orderWhy = 假回答，等于没回答"为什么是现在"。
    const norm = (t: string) => t.replace(/[\s，。；、,.;:：]/g, '')
    if (norm(orderWhy) === norm(String(s?.what || '')) && norm(orderWhy).length > 0) {
      dropped.push({ title, reason: '「为什么是现在」只是照抄了「做什么」（复述不是理由）' })
      continue
    }
    n++
    stages.push({
      id: ID_RE.test(String(s.id || '')) ? String(s.id) : `P${n - 1}`,
      title, what: String(s.what || '').trim(),
      orderWhy,
      // 没写 = 明说的空（计划可以取舍为 0，但不许不说）；不丢弃
      cuts: normalizeTradeoffs((s as any)?.cuts),
      notNow: normalizeTradeoffs((s as any)?.notNow),
      approach,
      copy: copy.map((row) => {
        const cells = row.slice(0, 4)
        while (cells.length < 4) cells.push('—')
        return cells
      }),
      criteria,
      cites,
    })
  }
  // 编号去重（模型可能给重复的 P0）
  const seen = new Set<string>()
  for (let i = 0; i < stages.length; i++) {
    if (seen.has(stages[i].id)) stages[i].id = `P${i}`
    seen.add(stages[i].id)
  }
  return { stages, dropped, missingCitations, alreadyGreen, scaleBlocked }
}

function mdCell(s: string): string {
  return String(s || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—'
}

/** 渲染成一份能被 `readPlan` / 格式机检读的草案（宪法 + 待问 + 五段 + 阶段卡 + 修订记录） */
export function renderPlanDraft(
  input: PlanDraftInput,
  stages: ValidDraftStage[],
  opts: { date: string; model: string; constitution?: ValidConstRow[]; asks?: ValidAsk[]; asksNote?: string },
): string {
  const name = input.projectName || input.project
  const title = `${name} · 作战计划（方寸起草草案）`
  const lines: string[] = []
  lines.push(`# ${title}`, '')
  lines.push('- 状态: 待裁决')
  lines.push(`- 版本: draft-${opts.date}`)
  lines.push(`- 日期: ${opts.date}`)
  lines.push(`- 生成: 方寸 BYOK · ${opts.model || '未记录模型'} · ${stages.length} 张阶段卡 · 每条建议带依据`)
  lines.push(`- 裁决: （空）`)
  lines.push('')
  // 这行以前是硬编码的“按产品定义 + 投入产出账 + 现有卡与 git 事实起草”——
  // 从磁盘组装时那几样其实一个都没带，草案却在自我介绍里说带了（假话）。
  // 现在只写真正进过上下文的来源。
  const srcs: string[] = []
  if (String(input.definition || '').trim()) srcs.push('产品定义')
  if ((input.ledger?.cells || []).length) srcs.push('投入产出账')
  if ((input.tasks || []).length) srcs.push('现有卡')
  if ((input.decisions || []).length) srcs.push('旧拍板')
  if ((input.rulings || []).length) srcs.push('已落档验收线')
  if (input.git && input.git.commits) srcs.push('git 事实')
  // 2026-11-14 · P2-3：仓库文档真的进过上下文才算"读过项目现实"。
  // 只在**真读到东西**时才写 —— 只带了个 missing 就说"读了仓库"同样是假话。
  if (input.repoDocs && (input.repoDocs.readme || input.repoDocs.roadmap
    || (input.repoDocs.recentDocsCommits || []).length)) {
    srcs.push('项目仓库文档')
  }
  lines.push(`> 草案：方寸按 ${srcs.join(' + ') || '（没有输入）'} 起草，**未冻结**。`)
  lines.push('> 通过 / 打回由人在项目页裁决；生成器没有"通过"能力。', '')

  // ── 上一版被挑出的问题（2026-12-07 · 第二轮结论回灌）────────────────
  // 只有真带上了才写这一节。没带就**一个字都不写** —— 不能写一句"（无）"，
  // 那会被下一轮读成"上一版没问题"，与"没有历史"混成一件事。
  const priorLines = rebuttalIssueLines(input.priorRebuttal)
  if (priorLines.length) {
    lines.push(`## 上一版被挑出的问题（本轮已带）`, '')
    lines.push(`> 来自 \`${String(input.priorRebuttal?.from || '上一份草案')}\` 的第二轮结论；`
      + '这一版起草时已把它们放进提示词，要求在相同位置不许再犯。')
    lines.push('')
    for (const l of priorLines) lines.push(`- ${l}`)
    if (input.priorRebuttal?.verdict) lines.push('', `- 上一版总评：${input.priorRebuttal.verdict}`)
    lines.push('')
  }

  // ── 宪法（一页结论）───────────────────────────────────────────────
  // H2（D-065）选的形状是「宪法 + 产线 + 判据」；只给阶段卡等于没产出旗帜。
  const cons = opts.constitution || []
  lines.push('## 宪法（一页结论）', '')
  lines.push('| 类型 | 结论 | 依据 |', '|---|---|---|')
  for (const r of cons) lines.push(`| ${r.kind} | ${mdCell(r.text)} | ${r.cites.map(mdCell).join('、')} |`)
  lines.push('')

  // ── 本轮要先问的问题 ──────────────────────────────────────────────
  const asks = opts.asks || []
  lines.push('## 本轮要先问的问题', '')
  if (asks.length) {
    for (const a of asks) lines.push(`- ${a.ask}${a.why ? `（为什么现在问：${a.why}）` : ''}`)
    lines.push('')
    lines.push('> 这些题要先用 `qn_propose` 出卷、等你答完并批准，才许出单（D-060 零问题硬锁）。')
  } else {
    lines.push(`本轮没有新问题：${opts.asksNote || '（没写理由）'}`)
  }
  lines.push('')

  lines.push('## 范围', '')
  lines.push(`本项目下一版计划草案：${stages.length} 张阶段卡，覆盖 ${stages.map((s) => s.title).join(' / ')}。`)
  lines.push('')
  lines.push('## 交付物', '', '| 阶段 | 交付物 | 状态 |', '|---|---|---|')
  for (const s of stages) lines.push(`| ${s.id} | ${mdCell(s.title)} | 待裁决 |`)
  lines.push('')
  lines.push('## 验收标准', '')
  lines.push('以每张阶段卡“判据”区为准；判据前缀 cmd / str / num / file，未知前缀由执行器判 unknown，不算通过。')
  lines.push('')
  lines.push('## 里程碑', '', '| 阶段 | 判据 | 依赖 | 状态 |', '|---|---|---|---|')
  for (const s of stages) lines.push(`| ${s.id} | ${s.criteria.length} 条 | — | 待裁决 |`)
  lines.push('')
  lines.push('## 除外责任', '')
  // ⚠ 2026-11-12 暮雨定性：「方寸本来就是要给其他项目定计划做规划的，方寸是基建」。
  //   这里原来写的是「不做其他项目的计划」—— 每份草案都会被塞进这句，
  //   而它正是被作废的那条 10-29 旧拍板（`plans/fangcun-base.md` 里那句）。
  //   规划器的模板**不许再复述一条已经被推翻的方针**：草案是给项目用的，
  //   不是给方寸自己用的，这句放在这里等于替用户把"不做"又说了一遍。
  lines.push('- 不做多人协作 / 审批流；草案不自动冻结（裁决权在人）。')
  lines.push('')
  lines.push('## 阶段卡', '')
  for (const s of stages) {
    lines.push(`### ${s.id} · ${s.title}`, '')
    lines.push('- 状态: 待裁决')
    if (s.what) lines.push(`- 做什么: ${s.what}`)
    // 2026-12-07：取舍三件套。顺序不是靠编号，是靠这三行把理由写出来。
    //
    // ⚠ 这里对 `cuts`/`notNow`/`orderWhy` 做**防御性读取**：经 `validateDraftStages` 进来的
    //   一定有这三样，但渲染是公开导出，手搓 stage 的调用方（老测试、旧格式回放）没有。
    //   直接 `s.cuts.length` 会让整份草案崩在一行上（本轮实测踩过），
    //   缺字段时按"明说的空"渲染，比 crash 诚实。
    const cuts = Array.isArray((s as any).cuts) ? (s as any).cuts as DraftTradeoff[] : []
    const notNow = Array.isArray((s as any).notNow) ? (s as any).notNow as DraftTradeoff[] : []
    const orderWhy = String((s as any).orderWhy || '').trim()
    lines.push(`- 为什么是现在: ${orderWhy || '（未写 —— 这一格不合格，提请裁决时会被打回）'}`)
    if (cuts.length) {
      lines.push('- 建议砍掉:')
      for (const c of cuts) lines.push(`  - ${c.what} —— 因为 ${c.why}`)
    } else {
      lines.push('- 建议砍掉: 这版没有要砍的（不是漏写）')
    }
    if (notNow.length) {
      lines.push('- 先不做:')
      for (const c of notNow) lines.push(`  - ${c.what} —— 因为 ${c.why}`)
    } else {
      lines.push('- 先不做: 这版没有要暂缓的（不是漏写）')
    }
    lines.push('- 技术方案:')
    for (const a of s.approach) lines.push(`  - ${a}`)
    lines.push('')
    lines.push('- 照抄点:', '', '| 抄哪块 | 落到哪 | 不抄什么 | 怎么算抄到位 |', '|---|---|---|---|')
    for (const row of s.copy) lines.push(`| ${row.map(mdCell).join(' | ')} |`)
    lines.push('')
    lines.push('- 判据:', '')
    for (const c of s.criteria) lines.push(`  - ${c}`)
    lines.push('')
    lines.push(`- 依据: ${s.cites.join(' · ')}`)
    lines.push('')
  }
  lines.push('## 修订记录', '', `- ${opts.date} · 方寸起草（草案，待裁决；未冻结）`)
  return lines.join('\n') + '\n'
}

function draftsDir(): string {
  return path.join(getTaskDir(), 'plans', '_drafts')
}

function safeWrite(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  atomicWrite(file, content)
}

const DEFAULT_SYSTEM_TRIGGER = 'plan-draft'

/**
 * 正式路径的一次模型调用（BYOK 降级链）。
 *
 * 2026-11-10 两条实测结论：
 *   ① 推理模型会把 max_tokens 花在 reasoning_content 上。之前正文空串，我一度靠
 *      `reasoning:{enabled:false}` 绕过去 —— **那是错的**：这一代模型的智力在思考里，
 *      关掉思考换来的是“能跑但要扔进回收站”的输出。正解是**给够预算**（32768），
 *      让思考与正文都放得下；chatDetailed 遇到 length 截断也会自动翻倍。
 *   ② 一次带思考的生成实测 30–90s，而 llm-config 的超时是 60s → 生成口单独给 240s。
 */
/**
 * 起草一份计划草案。
 *
 * 2026-11-20 暮雨：BYOK 退场 —— 方寸不再自己调模型。
 * 现在只认 `deps.callLlm`（`plan_submit` 用 agent 给的草案走同一条纯闸）；
 * 没有注入就明确返回“去 DSH 做”，绝不回落到任何本地模型通道。
 */
export async function generatePlanDraft(input: PlanDraftInput, deps: PlanDraftDeps = {}): Promise<PlanDraftResult> {
  const allowed = allowedCitations(input)
  if (!allowed.length) {
    return { ok: false, error: '没有可引用的依据（现有卡 / 投入产出账 / git 事实都为空）—— 起草器不编依据', allowed }
  }
  if (typeof deps.callLlm !== 'function') {
    return {
      ok: false,
      error: 'BYOK 已退役：plan_draft 不再由方寸调模型。请在 DSH 桌面版里做规划，或用 plan_submit 交 agent 写好的草案。',
      allowed,
    }
  }
  // ── 上一版被挑出的问题回灌（2026-12-07）──────────────────────────────
  // 必须在 `buildPlanDraftPrompt` **之前**：提示词是一次性拼好的字符串。
  // 没有可带的 → 不设（null），提示词里不会出现这一节，也不会编一条"上一版问题"。
  let prior: PriorRebuttal | null = null
  try {
    if (input.priorRebuttal !== undefined) prior = input.priorRebuttal || null
    else prior = (deps.readPrior || readPriorRebuttal)(input.project) || null
  } catch {
    // 读历史失败 → 当作没有（不编），但要让它如实反映在返回值里（null）
    prior = null
  }
  if (prior && !rebuttalIssueCount(prior)) prior = null
  if (prior) input = { ...input, priorRebuttal: prior }
  const { system, user } = buildPlanDraftPrompt(input)
  const nowIso = String(deps.now || new Date().toISOString())
  const date = nowIso.slice(0, 10)
  const t0 = Date.now()
  let text = ''
  let usage: DraftUsage | undefined
  let model = ''
  const writeTrace = (rec: any) => {
    try { (deps.appendTrace || appendTrace)(rec) } catch { /* 留痕失败不挡生成 */ }
  }
  try {
    // 只走注入的 agent 草案；BYOK 本地通道已退役。
    const r = await deps.callLlm(user, system)
    text = String(r?.text || '')
    usage = r?.usage || undefined
    model = String(r?.model || '')
  } catch (e: any) {
    // 失败也留痕（没有 token 就不写 token 字段；花销可见优先于"好看"）
    writeTrace({
      ts: nowIso, trigger: `${DEFAULT_SYSTEM_TRIGGER}:${input.project}`, model,
      prompt_chars: user.length, completion_chars: 0, duration_ms: Date.now() - t0,
      ok: false, stream: false, error: String(e?.message || e).slice(0, 300), origin: 'local' as const,
    })
    return { ok: false, error: `调用模型失败：${e?.message || e}`, allowed }
  }

  let parsed = parsePlanDraftPayload(text)
  let retried = false
  // ── 一次严格重试（2026-11-07）──────────────────────────────────────
  // 逐字复刻过的事故：11-02 那次 18,031 字符的往返，换回来一句"模型输出里没有 JSON 对象"，
  // 然后整轮就结束了 —— 一次都没再要。重试的指令必须**按类型**给（见 jsonRetryNudge）：
  // 截断要"少画点"，没 JSON 要"只输出 JSON"，不是同一句"注意格式"。
  if (parsed.error) {
    const kind = parsed.kind || 'not_json'
    const nudge = jsonRetryNudge(kind)
    try {
      const r2 = await deps.callLlm(user + '\n\n' + nudge, system)
      retried = true
      const t2 = String(r2?.text || '')
      if (r2?.model) model = String(r2.model)
      if (r2?.usage) {
        usage = {
          promptTokens: (usage?.promptTokens || 0) + (r2.usage.promptTokens || 0),
          completionTokens: (usage?.completionTokens || 0) + (r2.usage.completionTokens || 0),
          totalTokens: (usage?.totalTokens || 0) + (r2.usage.totalTokens || 0),
        }
      }
      const again = parsePlanDraftPayload(t2)
      if (!again.error) { parsed = again; text = t2 }
      else parsed = { ...again, error: `${parsed.error}（重试一次仍是 ${again.kind || '坏结构'}）` }
    } catch (e: any) {
      parsed = { ...parsed, error: `${parsed.error}（重试调用失败：${e?.message || e}）` }
    }
  }
  if (parsed.error) {
    writeTrace({
      ts: nowIso, trigger: `${DEFAULT_SYSTEM_TRIGGER}:${input.project}`, model,
      prompt_chars: user.length, completion_chars: text.length, duration_ms: Date.now() - t0,
      ok: false, stream: false, origin: 'local',
      error: parsed.error.slice(0, 300), fail_kind: parsed.kind || '', retried,
    })
    return { ok: false, error: parsed.error, allowed, failKind: parsed.kind || '', retried }
  }

  // ── 宪法页（2026-11-10）：没有它整份不合格 ──────────────────────────
  // H2（D-065）选的是「宪法 + 产线 + 判据三件套」；首战那次只出了产线 + 判据，
  // 按 H2 自己的验收线「只产出任务清单 = 没过」——所以现在把这条做成机器判据。
  const cons = validateConstitution(parsed.constitution || [], allowed)
  if (!cons.rows.length) {
    writeTrace({
      ts: nowIso, trigger: `${DEFAULT_SYSTEM_TRIGGER}:${input.project}`, model,
      prompt_chars: user.length, completion_chars: text.length, duration_ms: Date.now() - t0,
      ok: false, stream: false, origin: 'local',
      error: '没有宪法页 / 引不出依据', fail_kind: 'no_constitution', retried,
    })
    const why = cons.dropped.length ? `被丢掉的 ${cons.dropped.length} 行：${cons.dropped.join('；')}` : '模型没给 constitution 字段'
    return {
      ok: false, allowed, retried,
      error: `没有「宪法」一页 —— H2 要的是三件套（宪法 + 产线 + 判据），只出阶段卡 = 没过。${why}`,
    }
  }
  if (!cons.rows.some((r) => r.kind === '已定')) {
    return { ok: false, allowed, retried, error: '宪法页里没有一条「已定」结论 —— 那不是旗帜，是待办清单' }
  }

  // ── 本轮要先问的问题（2026-11-10）：没有新问题也必须说理由 ──────────
  const asks: ValidAsk[] = (parsed.asks || [])
    .map((a) => ({
      ask: String(a?.ask || '').trim(),
      why: String(a?.why || '').trim(),
      opinion: String(a?.opinion || '').trim(),
      now: String(a?.now || '').trim(),
      notAnswer: String(a?.notAnswer || '').trim(),
      options: Array.isArray(a?.options) ? a.options : undefined,
    }))
    .filter((a) => a.ask.length > 0)
  const asksNote = String(parsed.asksNote || '').trim()
  if (!parsed.hasAsks) {
    return {
      ok: false, allowed, retried,
      error: '没有「本轮要先问的问题」这一段 —— 起草前必须先说清还缺哪些只有用户能答的问题（没有也要写 asks: [] 并给 asksNote）',
    }
  }
  if (!asks.length && !asksNote) {
    return { ok: false, allowed, retried, error: 'asks 是空的，而且没写理由 —— “没有新问题”也要说清为什么（asksNote）' }
  }

  const v = validateDraftStages(parsed.stages, allowed, {
    repoRoot: input.repoRoot,
    // 2026-11-12：把项目的核心判词喂进内容量闸。空串 = 未判（闸按最严格处理）。
    coreVerdict: (input.coreVerdict || '') as CoreVerdict,
  })
  if (!v.stages.length) {
    writeTrace({
      ts: nowIso, trigger: `${DEFAULT_SYSTEM_TRIGGER}:${input.project}`, model,
      prompt_chars: user.length, completion_chars: text.length, duration_ms: Date.now() - t0,
      ok: false, stream: false, origin: 'local',
      error: `所有建议都引不出依据，已全部丢弃（${v.dropped.length} 条）`,
    })
    const greenNote = v.alreadyGreen ? `（其中 ${v.alreadyGreen} 条是因为“判据现状就已满足”被丢）` : ''
    return {
      ok: false, allowed, retried, dropped: v.dropped, missingCitations: v.missingCitations,
      error: `模型给了 ${parsed.stages.length} 条建议，但没有一条过关${greenNote} —— 已全部丢弃`,
    }
  }

  const markdown = renderPlanDraft(input, v.stages, {
    date, model, constitution: cons.rows, asks, asksNote,
  })

  // ── 第二轮：反驳自己（2026-12-07 · 卡 task-20261027-003 第四条门槛）──────
  // 第一版是同一次调用顺着自己写的，会自我合理化。所以原样扔回去，只问三件事。
  // **不许它改计划** —— 允许改，就只是换个姿势自说自话。
  // 失败 / 坏 JSON 一律标 `failed`，最终草案上写"未反驳"，绝不冒充已核对。
  let rebuttal: PlanRebuttal | null = null
  if (deps.noRebuttal) {
    // 见 `noRebuttal` 的注释：这里调第二轮拿到的是**同一份草案**，
    // 把它当反驳结果解析会落一句"没发现任何问题"—— 一次没人做的核对被写成结论。
    rebuttal = {
      restate: [], unsupported: [], shouldNot: [], verdict: '',
      failed: true, error: String(deps.noRebuttal),
    }
  } else {
    try {
      const r = await deps.callLlm(
        `下面是一份刚起草的作战计划草案。请**只挑问题，不要重写**：\n\n${markdown}`,
        PLAN_REBUTTAL_SYSTEM,
      )
      const t = String(r?.text || '')
      if (r?.usage) {
        usage = {
          promptTokens: (usage?.promptTokens || 0) + (r.usage.promptTokens || 0),
          completionTokens: (usage?.completionTokens || 0) + (r.usage.completionTokens || 0),
          totalTokens: (usage?.totalTokens || 0) + (r.usage.totalTokens || 0),
        }
      }
      rebuttal = parseRebuttal(t)
    } catch (e: any) {
      // 第二轮炸了不许拖死整份计划：草案仍然产出，但必须明说它没被反驳过。
      rebuttal = {
        restate: [], unsupported: [], shouldNot: [], verdict: '',
        failed: true, error: `第二轮调用失败：${e?.message || e}`,
      }
    }
  }
  const carryover = compareCarryover(prior, rebuttal)
  const carryoverLine = renderCarryoverLine(carryover)
  const withRebuttal = markdown.trimEnd() + '\n\n' + renderRebuttalSection(rebuttal).join('\n')
    + (carryoverLine
      ? '\n## 回灌对照（上一版 → 这一版）\n\n'
        + `- 上一版来源：\`${prior?.from || '（未记录）'}\`\n`
        + `- ${carryoverLine}\n`
      : '')

  const file = path.join(draftsDir(), `${safeProjectId(input.project)}-${date}.md`)
  try {
    (deps.writeFile || safeWrite)(file, withRebuttal)
  } catch (e: any) {
    return { ok: false, error: `草案写盘失败：${e?.message || e}`, allowed }
  }

  // 花销留痕：**一次生成一条**，带 total_tokens（P6 判据）
  const rec: any = {
    ts: nowIso, trigger: `${DEFAULT_SYSTEM_TRIGGER}:${input.project}`, model,
    prompt_chars: user.length, completion_chars: text.length, duration_ms: Date.now() - t0,
    ok: true, stream: false, origin: 'local',
    // 重试救回来的要说出来 —— 否则"救回来多少"以后永远算不出来
    ...(retried ? { retried: true } : {}),
  }
  if (usage) {
    if (typeof usage.promptTokens === 'number') rec.prompt_tokens = usage.promptTokens
    if (typeof usage.completionTokens === 'number') rec.completion_tokens = usage.completionTokens
    if (typeof usage.totalTokens === 'number') rec.total_tokens = usage.totalTokens
  }
  writeTrace(rec)

  return {
    ok: true, file, markdown: withRebuttal, stages: v.stages, dropped: v.dropped,
    missingCitations: v.missingCitations, alreadyGreen: v.alreadyGreen,
    constitution: cons.rows, asks, asksNote,
    // 六样之六（2026-12-15）：术语表随结果返回；asks→卷 时当全卷【术语】。
    glossary: (parsed as any).glossary || [],
    rebuttal,
    // 2026-12-07：这一版到底带没带上一版的问题，要在返回值里说清 ——
    // 否则界面上「这次规划没犯上次的毛病」永远无从核对。
    priorRebuttal: prior,
    // 回灌生效没有的机器判据（没有基线时 hasBaseline=false，不冒充"改好了"）
    carryover,
    usage, model, allowed, retried,
  }
}
