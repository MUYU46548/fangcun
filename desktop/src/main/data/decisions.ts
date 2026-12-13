/**
 * Fangcun Desktop — Decision Cards (决策卡)
 * AI 规划包第 3 件（2026-10-12）。与 Python CLI（tegula/core.py 决策卡区）双腿同文件：
 * task-data/decisions.md，节式格式——两端读写同一文件，逐字节兼容（含多行备注的续行规则）。
 * 有意不挂任务状态机：决策不流转，只有 有效/已撤销/已合并 三态。
 *
 * 2026-10-14（暮雨：“'拍板''作数''已并入'很难看，让我们说中文”）：三态改白话中文。
 *   旧值（作数/已作废/已并入）**读取时归一**（见 LEGACY_STATUS_ALIASES），
 *   新写入一律用新值 —— 老文件不用改也能正常显示，任一次写回即自愈。
 */

import * as fs from 'fs'
import * as path from 'path'
import { atomicWrite, getTaskDir, logActivity } from './index'

export type DecisionStatus = '待审批' | '有效' | '已撤销' | '已过期' | '已取代' | '已合并'

/**
 * 决策卡四态（2026-11-24 加第一个「待审批」· 2026-11-23 问卷 K1 拍板）。
 *
 * K1 原话：「审批就不该走任务卡，不要什么都混进任务卡里面。**决策应该有自己的审批入口。**」
 *
 * 「待审批」这一档存在的唯一理由：让 agent 能**提议**决策而不可能让它生效。
 * 决策的 MCP 写口 `decision_record` 是 2026-11-03 明确移除的，当时留的话是
 * 「要开口必须先有『AI 只能落待审批』的设计」—— 现在那个设计就是这个状态。
 *
 * 三条硬规矩：
 *   ① agent 提的决策**一律**落「待审批」（`AGENT_WRITABLE_DECISION_STATUSES`），
 *      它传「有效」也不认 —— 转正是用户点的；
 *   ② 待审批的决策**不算数**：不进 agent 开工读到的"最近有效决策"清单，
 *      也不进决策证据链（读不到未批准的规矩，比读到假规矩安全）；
 *   ③ 用户驳回 → 「已撤销」（留痕，不删文件）。
 */
// 2026-12-13（S-02 ADR 第一刀）：五态 + 兼容旧值。
// proposed→待审批 / accepted→有效 / rejected→已撤销 / deprecated→已过期 / superseded→已取代。
// `已合并` 保留：历史数据里它是“并入另一条”，不是 ADR 的 superseded；新流程用 `已取代`。
export const DECISION_STATUSES: DecisionStatus[] = ['待审批', '有效', '已撤销', '已过期', '已取代', '已合并']

/** 刚被 agent 提议时的那一档 —— 唯一允许 agent 直接写的值 */
export const DECISION_PENDING: DecisionStatus = '待审批'

/**
 * agent 写决策时**唯一**被接受的状态。
 * 不在这里的一律拒：不是"改成待审批"，而是**明确报错** ——
 * 模型以为写了个有效决策、实际落了待审批，会比拒掉更坑它。
 */
export const AGENT_WRITABLE_DECISION_STATUSES: readonly string[] = [DECISION_PENDING]

/** 老值 → 新值。**只读兼容**，不写回；与 Python core._normalize_decision_status 逐字一致。 */
export const LEGACY_STATUS_ALIASES: Record<string, DecisionStatus> = {
  作数: '有效',
  已作废: '已撤销',
  已并入: '已合并',
}

/** 归一三态：新值原样、老值翻译、空值给默认、其它非法值原样（交给上层校验报错）。 */
export function normalizeDecisionStatus(raw: string | undefined | null): DecisionStatus {
  const s = String(raw ?? '').trim()
  if (!s) return '有效'
  if ((DECISION_STATUSES as string[]).includes(s)) return s as DecisionStatus
  return LEGACY_STATUS_ALIASES[s] || (s as DecisionStatus)
}

export interface Decision {
  id: string
  内容: string
  日期: string
  状态: DecisionStatus
  项目: string
  出处: string
  备注: string
  更新: string
  /** 这条决策管到哪儿（`本卷` / `全局` / 空）。**老卡没有就是空串**，不补默认值。 */
  生效范围: string
  /** 落到哪了：`task-xxx` / `commit:xxx` / `不做(理由)`。空 = 还没对过账，不是"已落地"。 */
  落地: string
  /** ADR：这条决定取代了谁（可多条，逗号分隔）。空 = 没取代任何旧决定。 */
  取代: string
  /** ADR：这条被谁取代（单向写回旧记录；旧记录正文不改，只改状态与这个指针）。 */
  被取代: string
  /** ADR amended：这条修正了谁（新记录写）。空 = 没修正过别的决定。 */
  修正: string
  /** ADR amended：这条被谁部分修正（旧记录写）。状态仍是有效，不是已取代。 */
  被修正: string
  /** amended 出向：修正的是对方的哪一部分（与 `被修正部分` 各存一头，链条不互相覆盖）。 */
  修正部分: string
  /** amended 入向：本方哪一部分被修正。 */
  被修正部分: string
}

const DEF_HEADER = '# 决策记录（决策卡）\n\n> 定下来的事都在这——谁定的、哪天定的、还作不作数。状态：有效 / 已撤销 / 已合并。\n'

/**
 * 内容标题末尾的 `生效范围：X`（2026-11-23）。
 *
 * 问卷落卡一直把范围拼进**内容标题**（真实台账 155 条里 102 条是这么写的：
 * `## D-164 Q1：B. 照旧做… 生效范围：本卷`），于是"这条决策管到哪儿"长在正文里 ——
 * 比对、去重、喂 agent 都得各自再剥一遍（`shared/convergence.ts` 里就有一条专门剥它的正则）。
 *
 * ⚠ 与 Python `_split_scope_from_title`（tegula/core.py）**逐字同口径**。
 * ⚠ 只在**末尾**认：正文中间出现"生效范围"是句子的一部分，摘错了决策内容就残缺。
 */
const RE_SCOPE_TAIL = /\s*生效范围\s*[:：]\s*(.+?)\s*$/

export function splitScopeFromTitle(title: string): { 内容: string; 生效范围: string } {
  const t = String(title || '').trim()
  const m = RE_SCOPE_TAIL.exec(t)
  if (!m) return { 内容: t, 生效范围: '' }
  const head = t.slice(0, m.index).trim()
  // 摘完空了就整句留原样（宁可范围漏摘，不许内容变空）
  if (!head) return { 内容: t, 生效范围: '' }
  return { 内容: head, 生效范围: m[1].trim() }
}

function decisionsPath(): string {
  return path.join(getTaskDir(), 'decisions.md')
}

/** 解析 legacy 节式文件；与 Python _load_legacy_decisions 同规则（kv 行 + 无前缀续行拼回上一字段）。 */
function loadLegacyDecisions(): Decision[] {
  const p = decisionsPath()
  if (!fs.existsSync(p)) return []
  let text: string
  try {
    text = fs.readFileSync(p, 'utf-8')
  } catch {
    return []
  }
  const items: Decision[] = []
  let cur: Decision | null = null
  let lastKv: string | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const m = /^##\s+(D-\d+(?:-\d+)?)\s+(.*)$/.exec(line)
    if (m) {
      if (cur) items.push(cur)
      const split = splitScopeFromTitle(m[2].trim())
      cur = {
        id: m[1], 内容: split.内容, 日期: '',
        状态: '有效', 项目: '', 出处: '', 备注: '', 更新: '',
        生效范围: split.生效范围, 落地: '', 取代: '', 被取代: '',
        修正: '', 被修正: '', 修正部分: '', 被修正部分: '',
      }
      lastKv = null
      continue
    }
    if (!cur) continue
    // ⚠ 认的键必须与 Python 侧逐字一致（含 生效范围 / 落地）。
    //   少认一个 → 那一行会被当成"续行"拼回上一字段，下次写盘就把数据写坏。
    const kv = /^-\s+(日期|状态|项目|出处|备注|更新|生效范围|落地|取代|被取代|修正|被修正|修正部分|被修正部分)\s*[:：]\s*(.*)$/.exec(line)
    if (kv) {
      // 状态列过一层归一：老值（作数/已作废/已并入）当场翻成新值，坏值原样留给上层
      ;(cur as any)[kv[1]] = kv[1] === '状态' ? normalizeDecisionStatus(kv[2]) : kv[2].trim()
      lastKv = kv[1]
      continue
    }
    if (line && lastKv) {
      ;(cur as any)[lastKv] = (((cur as any)[lastKv] || '') + '\n' + line).trim()
    }
  }
  if (cur) items.push(cur)
  return items
}

/** 新格式决定的 id：`D-YYYYMMDD-NN`（用户 2026-12-10 起手写在 `task-data/决定.md`）。 */
export function isNewDecisionId(id: string): boolean {
  return /^D-\d{8}-\d+$/.test(String(id || '').trim())
}

function newDecisionsPath(): string {
  return path.join(getTaskDir(), '决定.md')
}

/**
 * 读 `task-data/决定.md` —— 用户 2026-12-10 起真正在写的决定文件。
 *
 * 2026-12-13 的真根因：方寸与 CLI 原来只读 legacy `decisions.md`，而用户的新决定
 * （D-20261210-02“已有入口全保留，只新增”）全在 `决定.md` 里 —— 于是开工上下文、
 * 决策页、agent 的 decision_list 都看不到它。这不是“模型忘了”，是**数据源没接**。
 *
 * 新格式字段：标题 + `**选** / **弃** / **怎么验** / **什么条件下改** / **出处** / **项目**`。
 * 映射到 Decision：标题→内容，选/弃/怎么验/什么条件下改→备注，出处→出处，项目→项目。
 */
export function loadNewDecisionFile(): Decision[] {
  const p = newDecisionsPath()
  if (!fs.existsSync(p)) return []
  let text = ''
  try { text = fs.readFileSync(p, 'utf-8') } catch { return [] }
  const items: Decision[] = []
  let cur: Decision | null = null
  let lastKey = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const m = /^##\s+(D-\d{8}-\d+)\s*·\s*(.*)$/.exec(line)
    if (m) {
      if (cur) items.push(cur)
      const id = m[1]
      cur = {
        id, 内容: m[2].trim(),
        // 日期直接从 id 取：D-20261210-02 → 2026-12-10（不靠手填，不会被写错）
        日期: `${id.slice(2, 6)}-${id.slice(6, 8)}-${id.slice(8, 10)}`,
        状态: '有效', 项目: 'fangcun-base', 出处: '', 备注: '', 更新: '',
        生效范围: '', 落地: '', 取代: '', 被取代: '',
        修正: '', 被修正: '', 修正部分: '', 被修正部分: '',
      }
      lastKey = ''
      continue
    }
    if (!cur) continue
    const kv = /^-\s+\*\*(选|弃|怎么验|什么条件下改|出处|项目)\*\*\s*[:：]\s*(.*)$/.exec(line)
    if (kv) {
      const key = kv[1]
      const val = kv[2].trim()
      if (key === '出处') cur.出处 = val
      else if (key === '项目') cur.项目 = val || cur.项目
      else cur.备注 = (cur.备注 ? cur.备注 + '\n' : '') + key + '：' + val
      lastKey = key
      continue
    }
    // 多行字段的续行：拼回上一字段，不丢第二行
    if (line && lastKey) {
      if (lastKey === '出处') cur.出处 = (cur.出处 + '\n' + line).trim()
      else if (lastKey !== '项目') cur.备注 = (cur.备注 + '\n' + line).trim()
    }
  }
  if (cur) items.push(cur)
  return items
}

/**
 * 决策的统一读口：legacy `decisions.md` + 新 `决定.md` 合并。
 * 同 id 以人写的 `决定.md` 为准；排序与 addDecision 同口径（日期 → id 升序）。
 */
export function loadDecisions(): Decision[] {
  const merged = new Map<string, Decision>()
  for (const it of loadLegacyDecisions()) merged.set(it.id, it)
  for (const it of loadNewDecisionFile()) merged.set(it.id, it)
  return [...merged.values()].sort((a, b) =>
    a.日期 < b.日期 ? -1 : a.日期 > b.日期 ? 1 : a.id < b.id ? -1 : 1)
}

function renderDecisions(items: Decision[]): string {
  const lines: string[] = [DEF_HEADER]
  for (const it of items) {
    lines.push(`## ${it.id} ${it.内容 || ''}`)
    lines.push(`- 日期: ${it.日期 || ''}`)
    lines.push(`- 状态: ${it.状态 || '有效'}`)
    if (it.项目) lines.push(`- 项目: ${it.项目}`)
    // 生效范围：老卡没有就不写行（不凭空造 `本卷` —— 那是替用户改口径）
    if (it.生效范围) lines.push(`- 生效范围: ${it.生效范围}`)
    // 落地：空 = 还没对过账，不写行（写了空行会被读成"核过了，没落地"）
    if (it.落地) lines.push(`- 落地: ${it.落地}`)
    // ADR 双向链接：空就不写行（老记录不改正文，只在真正发生取代时写）
    if (it.取代) lines.push(`- 取代: ${it.取代}`)
    if (it.被取代) lines.push(`- 被取代: ${it.被取代}`)
    if (it.修正) lines.push(`- 修正: ${it.修正}`)
    if (it.被修正) lines.push(`- 被修正: ${it.被修正}`)
    if (it.修正部分) lines.push(`- 修正部分: ${it.修正部分}`)
    if (it.被修正部分) lines.push(`- 被修正部分: ${it.被修正部分}`)
    lines.push(`- 出处: ${it.出处 || ''}`)
    if (it.备注) lines.push(`- 备注: ${it.备注}`)
    if (it.更新) lines.push(`- 更新: ${it.更新}`)
    lines.push('')
  }
  return lines.join('\n') + '\n'
}

function saveDecisions(items: Decision[]): void {
  // 2026-12-13：`决定.md` 是用户手写的人工决定，方寸只读。绝不能把它们抄进 legacy
  // `decisions.md` —— 否则同一决定出现两份，且旧记录会被静默改写（违反 D2=A“只能被推翻，
  // 不能被静默改写”）。
  const legacy = items.filter((it) => !isNewDecisionId(it.id))
  fs.mkdirSync(getTaskDir(), { recursive: true })
  atomicWrite(decisionsPath(), renderDecisions(legacy))
}

function nextId(items: Decision[]): string {
  let n = 0
  for (const it of items) {
    const m = /^D-(\d+)$/.exec(it.id || '')
    if (m) n = Math.max(n, parseInt(m[1], 10))
  }
  return `D-${String(n + 1).padStart(3, '0')}`
}

export interface DecisionInput {
  内容: string
  日期?: string
  状态?: DecisionStatus
  项目?: string
  出处?: string
  备注?: string
  /** 这条管到哪儿（`本卷` / `全局`）。不传 = 空串（老卡没有这一行） */
  生效范围?: string
  /** 落到哪了：`task-xxx` / `commit:xxx` / `不做(理由)`。**不传 = 空 = 还没对过账** */
  落地?: string
}

/** 记一条决策。同内容+同日期幂等（返回已有 id 标记 exists）。 */
export function addDecision(input: DecisionInput): { ok: true; id: string; exists?: boolean } | { ok: false; error: string } {
  let content = (input.内容 || '').trim()
  if (!content) return { ok: false, error: '决策内容为空' }
  // 兼容：调用方仍可能把 `生效范围：本卷` 拼在内容末尾（问卷落卡的老写法）
  let scope = (input.生效范围 || '').trim()
  if (!scope) {
    const split = splitScopeFromTitle(content)
    content = split.内容
    scope = split.生效范围
  }
  // 入参状态过归一：老值/空值都能进（外部灌料常带老写法），非法值再拦
  const status = normalizeDecisionStatus(input.状态)
  if (!DECISION_STATUSES.includes(status)) {
    return { ok: false, error: `状态必须是 ${DECISION_STATUSES.join('/')}，收到：${input.状态}` }
  }
  const date = (input.日期 || new Date().toISOString().slice(0, 10)).trim()
  const items = loadDecisions()
  for (const it of items) {
    if (it.内容 === content && it.日期 === date) {
      return { ok: true, id: it.id, exists: true }
    }
  }
  const id = nextId(items)
  items.push({
    id, 内容: content, 日期: date, 状态: status,
    // ⚠ 项目**原样存用户写的**，不做 id 归一（2026-11-23 定，与 Python 侧同一条）。
    //   归一读侧做就够了：`项目: 绒花墨坊` 现在能被 `project-2` 查到；
    //   而把它悄悄改写成 `project-2` 是替用户改数据（既有测试「项目已落盘」正是盯这个）。
    项目: (input.项目 || '').trim(),
    生效范围: scope, 落地: (input.落地 || '').trim(),
    出处: (input.出处 || '').trim(), 备注: (input.备注 || '').trim(),
    更新: String(Math.floor(Date.now() / 1000)),
    取代: '', 被取代: '',
    修正: '', 被修正: '', 修正部分: '', 被修正部分: '',
  })
  items.sort((a, b) => (a.日期 < b.日期 ? -1 : a.日期 > b.日期 ? 1 : a.id < b.id ? -1 : 1))
  saveDecisions(items)
  logActivity(id, 'decision-add', content.slice(0, 80))
  return { ok: true, id }
}

/** 改决策状态；备注非空追加（不覆盖）。 */
export function setDecisionStatus(
  id: string,
  status: DecisionStatus,
  note?: string
): { ok: true; message: string } | { ok: false; error: string } {
  if (isNewDecisionId(id)) {
    return { ok: false, error: `这条决定写在 task-data/决定.md（人工维护），方寸只读；请在原文件里改，避免两处各写一份。` }
  }
  const next = normalizeDecisionStatus(status)
  if (!DECISION_STATUSES.includes(next)) {
    return { ok: false, error: `状态必须是 ${DECISION_STATUSES.join('/')}，收到：${status}` }
  }
  // ADR：`已取代` 不是孤立状态 —— 必须同时写“被谁取代”两头。没有目标的已取代
  // 会让决策链断在半空，所以只许走 supersedeDecision。
  if (next === '已取代') {
    return { ok: false, error: `“已取代”要指明被哪条取代：用 supersedeDecision(oldId, newId)。` }
  }
  const items = loadDecisions()
  for (const it of items) {
    if (it.id === id) {
      it.状态 = next
      const extra = (note || '').trim()
      if (extra) it.备注 = (it.备注 ? it.备注 + '\n' : '') + extra
      it.更新 = String(Math.floor(Date.now() / 1000))
      saveDecisions(items)
      logActivity(id, 'decision-set', `${next}${extra ? '：' + extra.slice(0, 60) : ''}`)
      return { ok: true, message: `${id} → ${next}` }
    }
  }
  return { ok: false, error: `决策卡 ${id} 不存在` }
}

/**
 * S-02 ADR：一条决定取代另一条。**两头都写**：
 *  · 旧记录：状态 → 已取代，被取代 → 新 id（正文不改，只改状态与这个指针）；
 *  · 新记录：取代 → 旧 id（可多条，逗号分隔）。
 *
 * 拒绝：自己取代自己、环、任一不存在、任一在 `决定.md`（人工只读）。
 */
export function supersedeDecision(
  oldId: string,
  newId: string
): { ok: true; message: string } | { ok: false; error: string } {
  const old = String(oldId || '').trim()
  const fresh = String(newId || '').trim()
  if (!old || !fresh) return { ok: false, error: 'oldId / newId 都要给' }
  if (old === fresh) return { ok: false, error: '不能自己取代自己' }
  if (isNewDecisionId(old) || isNewDecisionId(fresh)) {
    return { ok: false, error: '决定.md 里的人工决定只读；取代关系请在原文件里写。' }
  }
  const items = loadDecisions()
  const a = items.find((it) => it.id === old)
  const b = items.find((it) => it.id === fresh)
  if (!a) return { ok: false, error: `决策卡 ${old} 不存在` }
  if (!b) return { ok: false, error: `决策卡 ${fresh} 不存在` }
  // 旧记录只能被取代一次；新记录必须是“还活着”的那条，不能拿历史条目来取代。
  if (a.被取代) {
    return { ok: false, error: `${old} 已经被 ${a.被取代} 取代；要再取代，请取代最新那条。` }
  }
  if (b.状态 === '已取代') {
    return { ok: false, error: `${fresh} 本身已被取代，应该用它后面那条。` }
  }
  if (b.被取代 === old) {
    return { ok: false, error: `会成环：${fresh} 已经被 ${old} 取代。` }
  }
  // 环：从新记录沿“取代”链往上走，若走回旧记录就成环。
  const stack = [fresh]
  const seen = new Set<string>()
  while (stack.length) {
    const id = String(stack.pop())
    if (id === old) return { ok: false, error: `会成环：${fresh} 已经（间接）取代了 ${old}` }
    if (seen.has(id)) continue
    seen.add(id)
    const node = items.find((it) => it.id === id)
    if (node?.取代) {
      for (const x of String(node.取代).split(',').map((s) => s.trim()).filter(Boolean)) stack.push(x)
    }
  }
  a.状态 = '已取代'
  a.被取代 = fresh
  a.更新 = String(Math.floor(Date.now() / 1000))
  const list = String(b.取代 || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (!list.includes(old)) list.push(old)
  b.取代 = list.join(',')
  b.更新 = a.更新
  saveDecisions(items)
  logActivity(old, 'decision-supersede', `${old} → ${fresh}`)
  return { ok: true, message: `${old} 已被 ${fresh} 取代（两头已写）` }
}

/**
 * S-02 amended：部分推翻。**状态不变**（旧决定仍是有效），只写两头指针与“哪一部分”：
 *  · 旧记录：被修正 → 新 id，被修正部分 → 哪一部分；
 *  · 新记录：修正 → 旧 id，修正部分 → 同一句。
 *
 * 与 supersede 的区别：supersede 是整条作废（状态=已取代），amend 只推翻一部分（状态仍有效）。
 * 出向/入向各存一份 part，链条（A 被 B 修正、B 又被 C 修正）不会互相覆盖。
 *
 * 拒绝：自己、任一不存在、任一非“有效”、旧记录已被修正过、环、人工 `决定.md`。
 */
export function amendDecision(
  oldId: string,
  newId: string,
  part: string
): { ok: true; message: string } | { ok: false; error: string } {
  const old = String(oldId || '').trim()
  const fresh = String(newId || '').trim()
  const scope = String(part || '').trim()
  if (!old || !fresh) return { ok: false, error: 'oldId / newId 都要给' }
  if (!scope) return { ok: false, error: '要写清修正的是哪一部分（不能空）' }
  if (old === fresh) return { ok: false, error: '不能自己修正自己' }
  if (isNewDecisionId(old) || isNewDecisionId(fresh)) {
    return { ok: false, error: '决定.md 里的人工决定只读；修正关系请在原文件里写。' }
  }
  const items = loadDecisions()
  const a = items.find((it) => it.id === old)
  const b = items.find((it) => it.id === fresh)
  if (!a) return { ok: false, error: `决策卡 ${old} 不存在` }
  if (!b) return { ok: false, error: `决策卡 ${fresh} 不存在` }
  if (a.状态 !== '有效') {
    return { ok: false, error: `只有“有效”的决定才能被部分修正；${old} 当前是“${a.状态}”。` }
  }
  if (b.状态 !== '有效') {
    return { ok: false, error: `修正方必须是“有效”的决定；${fresh} 当前是“${b.状态}”。` }
  }
  if (a.被修正) {
    return { ok: false, error: `${old} 已经被 ${a.被修正} 修正；要再修正，请修正最新那条。` }
  }
  if (b.被修正 === old || b.修正 === old) {
    return { ok: false, error: `会成环：${fresh} 已经与 ${old} 有修正关系。` }
  }
  // 环：从新记录沿“修正”链往上走，若走回旧记录就成环。
  const stack = [fresh]
  const seen = new Set<string>()
  while (stack.length) {
    const id = String(stack.pop())
    if (id === old) return { ok: false, error: `会成环：${fresh} 已经（间接）修正了 ${old}` }
    if (seen.has(id)) continue
    seen.add(id)
    const node = items.find((it) => it.id === id)
    if (node?.修正) stack.push(String(node.修正).trim())
  }
  a.被修正 = fresh
  a.被修正部分 = scope
  a.更新 = String(Math.floor(Date.now() / 1000))
  b.修正 = old
  b.修正部分 = scope
  b.更新 = a.更新
  saveDecisions(items)
  logActivity(old, 'decision-amend', `${old} 被 ${fresh} 修正：${scope}`)
  return { ok: true, message: `${old} 的“${scope}”已被 ${fresh} 修正（两头已写）` }
}

/** 允许通过 updateDecision 改的字段 —— 与界面可编辑字段一一对应（记忆纪律：可写字段 ≡ 界面可编辑字段） */
export interface DecisionPatch {
  内容?: string
  日期?: string
  项目?: string
  出处?: string
  备注?: string
  生效范围?: string
  落地?: string
}

/**
 * 改一条决策（2026-10-17 暮雨：“决策似乎并不能进行编辑和删除，也没有其他高级管理功能，
 * 给人失控感”）。
 *
 * 语义与 `updateXxx` 一族保持一致：**没传 ≠ 清空** —— `undefined` 保持原值，传 `''` 才清空。
 * id 与状态不在这里改：状态有专门通道（setDecisionStatus，它还要遵守三态校验），
 * id 是身份，改了等于换一条。
 */
export function updateDecision(
  id: string,
  patch: DecisionPatch
): { ok: true; message: string } | { ok: false; error: string } {
  if (isNewDecisionId(id)) {
    return { ok: false, error: `这条决定写在 task-data/决定.md（人工维护），方寸只读；请在原文件里改，避免两处各写一份。` }
  }
  const items = loadDecisions()
  const hit = items.find((it) => it.id === id)
  if (!hit) return { ok: false, error: `决策卡 ${id} 不存在` }

  const next = { ...hit }
  if (patch.内容 !== undefined) {
    const c = String(patch.内容).trim()
    if (!c) return { ok: false, error: '决策内容不能为空' }
    next.内容 = c
  }
  if (patch.日期 !== undefined) next.日期 = String(patch.日期).trim()
  // ⚠ 项目原样存，不归一成 id（与 addDecision 同一条理由）
  if (patch.项目 !== undefined) next.项目 = String(patch.项目).trim()
  if (patch.出处 !== undefined) next.出处 = String(patch.出处).trim()
  if (patch.备注 !== undefined) next.备注 = String(patch.备注).trim()
  if (patch.生效范围 !== undefined) next.生效范围 = String(patch.生效范围).trim()
  if (patch.落地 !== undefined) next.落地 = String(patch.落地).trim()
  next.更新 = String(Math.floor(Date.now() / 1000))

  // 内容与日期都变了要重新排序（列表按 日期 → id 升序，与 addDecision 同口径）
  const idx = items.indexOf(hit)
  items[idx] = next
  items.sort((a, b) => (a.日期 < b.日期 ? -1 : a.日期 > b.日期 ? 1 : a.id < b.id ? -1 : 1))
  saveDecisions(items)
  logActivity(id, 'decision-update', next.内容.slice(0, 80))
  return { ok: true, message: `已更新 ${id}` }
}

/** 被删决策的留底文件：**刻意不放 `.trash/`** —— 回收站只认任务卡，
    把决策快照塞进去会显示成一条"没有标题、还原后变成脏文件"的怪条目。 */
function deletedLogPath(): string {
  return path.join(getTaskDir(), 'decisions-deleted.md')
}

/**
 * 删一条决策。删之前先把这一条的**完整文本**追加进 `decisions-deleted.md`，
 * 所以"删了还能捞回来"是实话，不是安慰（用户讨厌假话）。
 * 返回被删的 id，供界面提示。
 */
export function deleteDecision(id: string): { ok: true; message: string } | { ok: false; error: string } {
  if (isNewDecisionId(id)) {
    return { ok: false, error: `这条决定写在 task-data/决定.md（人工维护），方寸不删；要撤请在原文件里改。` }
  }
  const items = loadDecisions()
  const hit = items.find((it) => it.id === id)
  if (!hit) return { ok: false, error: `决策卡 ${id} 不存在` }
  const rest = items.filter((it) => it.id !== id)

  try {
    fs.mkdirSync(getTaskDir(), { recursive: true })
    const stamp = new Date().toISOString()
    const block = [
      `## 已删除 ${hit.id}（${stamp}）`,
      `- 内容: ${hit.内容}`,
      `- 日期: ${hit.日期}`,
      `- 状态: ${hit.状态}`,
      hit.项目 ? `- 项目: ${hit.项目}` : '',
      // 新字段也要进留底 —— 留底是"删了还能捞回来"的唯一凭据，漏字段就是捞回来缺一块
      hit.生效范围 ? `- 生效范围: ${hit.生效范围}` : '',
      hit.落地 ? `- 落地: ${hit.落地}` : '',
      hit.取代 ? `- 取代: ${hit.取代}` : '',
      hit.被取代 ? `- 被取代: ${hit.被取代}` : '',
      hit.修正 ? `- 修正: ${hit.修正}` : '',
      hit.被修正 ? `- 被修正: ${hit.被修正}` : '',
      hit.修正部分 ? `- 修正部分: ${hit.修正部分}` : '',
      hit.被修正部分 ? `- 被修正部分: ${hit.被修正部分}` : '',
      `- 出处: ${hit.出处}`,
      hit.备注 ? `- 备注: ${hit.备注}` : '',
      '',
    ].filter(Boolean).join('\n')
    fs.appendFileSync(deletedLogPath(), block + '\n', 'utf-8')
  } catch (e) {
    // 留底失败就不删 —— 宁可删不掉，也不能悄无声息地毁掉一条决策
    return { ok: false, error: `留底失败，已中止删除：${(e as Error).message}` }
  }

  saveDecisions(rest)
  logActivity(id, 'decision-delete', hit.内容.slice(0, 80))
  return { ok: true, message: `已删除 ${id}（留底在 decisions-deleted.md）` }
}
