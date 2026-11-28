/**
 * 根基拷问（2026-11-28 · 问卷出口重构第三件）
 *
 * 用户原话：「方寸不会问AI，每次都要我问。我每次都攻击根基，反复拷问，才勉强能做出一点好东西。」
 *
 * 这一件把“用户拷问 AI”变成“方寸替用户拷问 AI”：
 *   · 题目**从项目自己的数据生成**（方针卡 / 有效决策 / 未完成卡），每题都点具体 id / 数字；
 *   · 不调模型、不写盘 —— 纯函数生成 Markdown，交给界面复制或派给 DSH；
 *   · 答案必须带证据，落 `decision_propose` 待审批，不进聊天。
 *
 * 纯函数放 shared：界面、测试、以后 CLI 共用同一套口径；不把“问什么”埋在组件里。
 */

export interface RootQuestion {
  /** 题号（1 起） */
  n: number
  /** 短标题 */
  title: string
  /** 问题本身（带具体引用） */
  question: string
  /** 为什么问这一题 */
  why: string
  /** 具体证据行（卡 id / 决策 id / 数字） */
  evidence: string[]
  /** 答好要带什么 */
  answerHint: string
}

export interface RootInterrogation {
  project: string
  generatedAt: string
  questions: RootQuestion[]
  /** 生成时看到的数据量，写在页眉，防止“看起来像真问” */
  meta: {
    decisions: number
    cards: number
    recent30: number
    noLanding: number
    missingCriteria: number
    hasPolicy: boolean
  }
  /** 缺数据时明说；不编 */
  missing: string[]
}

interface PolicyLike {
  mission?: string
  goal?: string
  scenario?: string
  boundary?: string
  structureMap?: string
}

interface DecisionLike {
  id: string
  内容?: string
  状态?: string
  项目?: string
  落地?: string
  日期?: string
}

interface CardLike {
  id: string
  title?: string
  status?: string
  project?: string
  priority?: string
  updated?: string
  created?: string
  body?: string
}

const MACHINE_CRITERION = /\b(cmd|file|str|num)\s*[:：]\s*\S+/i
const CLOSED = ['完成', '驳回']
const DAY = 86400000

function clip(s: string, n = 60): string {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

function parseTs(raw?: string): number {
  const s = String(raw || '').trim()
  if (!s) return NaN
  if (/^\d+$/.test(s)) {
    const n = Number(s)
    return n < 1e12 ? n * 1000 : n
  }
  const t = Date.parse(s)
  return Number.isFinite(t) ? t : NaN
}

function daysAgo(ts: number, now: number): string {
  if (!Number.isFinite(ts)) return '时间不详'
  const d = Math.floor((now - ts) / DAY)
  return d <= 0 ? '今天' : `${d} 天前`
}

function boundaryLines(raw?: string): string[] {
  return String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.、)])\s*/, '').trim())
    .filter((l) => l && !/^#/.test(l))
}

function cardLine(c: CardLike, now: number): string {
  const when = parseTs(c.updated || c.created)
  return `${c.id}「${clip(c.title || '', 28)}」${c.priority ? ' · ' + c.priority : ''} · ${daysAgo(when, now)}`
}

/**
 * 生成 5 个根基问题。**不编数据**：没有方针卡 / 没有决策 / 没有卡就明说缺什么，
 * 题目仍可生成，但 evidence 会写“没有可引用的…”，不许拿空话冒充具体。
 */
export function buildRootInterrogation(input: {
  project: string
  /** 显示名（如「司天」）；缺省回落到 project */
  projectLabel?: string
  /** 该项目在决策/卡里可能出现的其它写法（id 或 name）；用于把「司天」和「sitian」算成同一个项目 */
  projectAliases?: string[]
  policy?: PolicyLike | null
  decisions?: DecisionLike[]
  cards?: CardLike[]
  now?: number
}): RootInterrogation {
  const now = input.now ?? Date.now()
  const project = String(input.project || '').trim()
  const projectLabel = String(input.projectLabel || '').trim() || project
  const aliases = new Set(
    [project, ...(input.projectAliases || [])]
      .map((x) => String(x || '').trim())
      .filter(Boolean),
  )
  // 空 / 「全局」也算这个项目的规矩（与 shared/decisionScope 同一口径）
  const belongs = (p: unknown): boolean => {
    const s = String(p ?? '').trim()
    return !s || s === '全局' || aliases.has(s)
  }
  const policy = input.policy || null
  const decisions = (input.decisions || []).filter(
    (d) => d && d.状态 === '有效' && belongs(d.项目),
  )
  const cards = (input.cards || []).filter(
    (c) => c && belongs(c.project) && !CLOSED.includes(String(c.status || '')),
  )
  const recent30 = cards.filter((c) => {
    const t = parseTs(c.updated || c.created)
    return Number.isFinite(t) && now - t <= 30 * DAY
  }).length
  // `updated` 会被批量操作/归档刷新，不能当“真在干”的证据；
  // “进行中/待验收”才是人真在推的卡（2026-11-28 真数据：165 未完成里只有少数几张）。
  const doing = cards.filter((c) => ['进行中', '待验收'].includes(String(c.status || ''))).length
  const waiting = cards.length - doing
  const noLanding = decisions.filter((d) => !String(d.落地 || '').trim())
  const missingCriteria = cards.filter((c) => !MACHINE_CRITERION.test(String(c.body || '')))
  const byAge = cards
    .map((c) => ({ c, t: parseTs(c.updated || c.created) }))
    .sort((a, b) => (Number.isFinite(a.t) ? a.t : 0) - (Number.isFinite(b.t) ? b.t : 0))
  const oldest = byAge.slice(0, 3).map((x) => x.c)
  const mission = clip(String(policy?.mission || ''), 90) || '（方针卡没写使命）'
  const boundaries = boundaryLines(policy?.boundary)
  const questions: RootQuestion[] = []

  // 1. 终态假设 vs 当前投入
  questions.push({
    n: 1,
    title: '终态假设还成立吗',
    question: `方针卡说这个项目的终态是「${mission}」。现在还有 ${cards.length} 张未完成，其中只有 ${doing} 张在「进行中 / 待验收」，${waiting} 张还停在待办。哪三张其实不该做？`,
    why: '终态假设如果错了，越努力越偏；先砍“不该做”的，比多做一件更值。',
    evidence: [
      `未完成 ${cards.length} 张 / 进行中或待验收 ${doing} 张 / 待办 ${waiting} 张`,
      ...oldest.map((c) => '最老：' + cardLine(c, now)),
    ],
    answerHint: '点名具体卡 id，并说“为什么它不在终态路径上”；不接受“感觉不重要”。',
  })

  // 2. 决策有没有悄悄作废 / 判据是不是散文
  if (noLanding.length) {
    questions.push({
      n: 2,
      title: '哪条决策已经悄悄作废',
      question: `有 ${noLanding.length} 条有效决策没有任何落地记录（${noLanding.slice(0, 4).map((d) => d.id).join('、')}${noLanding.length > 4 ? ' 等' : ''}）。哪几条其实已经不作数了？`,
      why: '决策没有落地记录 = 停在口头共识；口头共识最先烂，且 agent 会把它当现行规矩。',
      evidence: noLanding.slice(0, 5).map((d) => `${d.id}：${clip(d.内容 || '', 48)}`),
      answerHint: '逐条给：作废 / 仍作数 + 证据（卡 / 提交 / 用户原话）；作废的落 decision_set_status 或新决策。',
    })
  } else {
    questions.push({
      n: 2,
      title: '哪张卡的验收线还是散文',
      question: `现有 ${cards.length} 张未完成卡里，${missingCriteria.length} 张没有 cmd/file/str/num 判据。哪一张最该补？`,
      why: '没有机器判据的卡，做完也说不清“真做完了”；验收会退化成看谁嗓门大。',
      evidence: missingCriteria.slice(0, 5).map((c) => cardLine(c, now)),
      answerHint: '点名一张卡，给出至少一条 cmd/file/str/num 判据（可以请 DSH 起草）。',
    })
  }

  // 3. 边界有没有闸
  if (boundaries.length) {
    const b = clip(boundaries[0], 80)
    questions.push({
      n: 3,
      title: '这条边界有没有闸',
      question: `方针边界写着「${b}」。它在代码 / 测试 / 配置里具体哪一行拦？如果找不到，这条边界还算数吗？`,
      why: '写在方针里不等于有闸；没有闸的边界，违反时不会失败，等于没写。',
      evidence: [`边界第 1 条：${b}`, `方针卡共 ${boundaries.length} 条边界`],
      answerHint: '给 file:line / cmd: 测试；找不到就明说“没有闸”，并决定补闸还是删掉这条边界。',
    })
  } else {
    questions.push({
      n: 3,
      title: '这个项目明确不做什么',
      question: '方针卡没有写边界。这个项目明确不做什么？哪些事看起来相关、但做了就是越界？',
      why: '没有边界的项目会被“顺手做一点”拖死；边界是砍需求的第一把刀。',
      evidence: ['policies 方针卡缺 `## 边界` 内容'],
      answerHint: '写 2–3 条“不做”，每条给一个可判的越界信号（出现什么就算越界）。',
    })
  }

  // 4. 如果失败，死在哪
  {
    const suspect = oldest[0]
    const suspectDecision = noLanding[0]
    questions.push({
      n: 4,
      title: '如果失败，最可能死在哪',
      question: `如果这个项目三个月后失败，最可能死在哪张卡 / 哪个决定上？${suspect ? `先看最老的 ${suspect.id}「${clip(suspect.title || '', 28)}」。` : ''}`,
      why: '提前说出失败点，才有机会现在改；说不出来通常意味着没人真正想过。',
      evidence: [
        ...(suspect ? ['最老未完成：' + cardLine(suspect, now)] : ['没有未完成卡可引用']),
        ...(suspectDecision ? [`最久没落地的决策：${suspectDecision.id} ${clip(suspectDecision.内容 || '', 40)}`] : []),
      ],
      answerHint: '给一个具体卡/决策 + 失败机制（为什么会死），不接受“执行不力”这种万能答案。',
    })
  }

  // 5. 现在最该砍什么
  {
    const candidates = oldest.length ? oldest : cards.slice(0, 3)
    questions.push({
      n: 5,
      title: '现在最该砍什么',
      question: `未完成里最老的 ${candidates.length} 张：${candidates.map((c) => c.id).join('、')}。哪几张应该明确不做（落地=不做(理由)）？`,
      why: '不砍东西，新东西就进不来；最老的不一定最该砍，但一定最该被重新判一次。',
      evidence: candidates.map((c) => cardLine(c, now)),
      answerHint: '逐张给：继续 / 砍掉 + 理由；砍掉的写进决策的 `落地: 不做(理由)`。',
    })
  }

  const missing: string[] = []
  if (!policy) missing.push('方针卡不存在（policies/ 里没有这个项目）')
  else {
    if (!String(policy.mission || '').trim()) missing.push('方针卡缺「使命」')
    if (!String(policy.goal || '').trim()) missing.push('方针卡缺「当前目标」')
    if (!boundaries.length) missing.push('方针卡缺「边界」')
  }
  if (!decisions.length) missing.push('没有该项目的有效决策')
  if (!cards.length) missing.push('没有该项目的未完成卡')

  return {
    project: projectLabel,
    generatedAt: new Date(now).toISOString(),
    questions,
    meta: {
      decisions: decisions.length,
      cards: cards.length,
      recent30,
      noLanding: noLanding.length,
      missingCriteria: missingCriteria.length,
      hasPolicy: !!policy,
    },
    missing,
  }
}

/** 渲染成可直接粘给 DSH 的 Markdown；不夹带任何“已替你决定”的话 */
export function renderRootInterrogation(r: RootInterrogation): string {
  const lines: string[] = []
  lines.push(`# 根基拷问卷 · ${r.project}`)
  lines.push('')
  lines.push(`> 生成于 ${r.generatedAt}；从 ${r.meta.decisions} 条有效决策 / ${r.meta.cards} 张未完成卡 / 方针卡生成。`)
  lines.push('> 每题都引用了具体卡或决策 —— 这不是通用模板，答的时候也必须带证据。')
  lines.push('')
  if (r.missing.length) {
    lines.push('## 先说明：缺什么')
    for (const m of r.missing) lines.push(`- ${m}`)
    lines.push('')
  }
  for (const q of r.questions) {
    lines.push(`## ${q.n}. ${q.title}`)
    lines.push('')
    lines.push(`**问**：${q.question}`)
    lines.push('')
    lines.push(`**为什么问**：${q.why}`)
    lines.push('')
    lines.push('**具体证据**：')
    for (const e of q.evidence) lines.push(`- ${e}`)
    lines.push('')
    lines.push(`**答好要带**：${q.answerHint}`)
    lines.push('')
  }
  lines.push('## 怎么交')
  lines.push('')
  lines.push('- 答案必须带证据：`文件:行` / 卡 id / 用户原话；空话不收。')
  lines.push('- 答案落「待审批决策」（`decision_propose`），不进聊天；用户点头才生效。')
  lines.push('- 拿不准的先写“不知道”，并说明缺哪份数据 —— 不许编。')
  return lines.join('\n')
}
