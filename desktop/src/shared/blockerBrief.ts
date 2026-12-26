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
  lines.push('- 用户侧只保留阻塞数量角标（点开才见谁、出处和“此项无效”）；不要报“AI 正在解 N 个”这类状态，也不要加红字。')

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
