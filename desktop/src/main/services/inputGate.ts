/**
 * 项目输入闸（2026-12-23 · 硬骨头 1 输入层的“用前检索 / 旧答拦截 / 冲突亮红”）
 *
 * 由来：用户 2026-12-20 同意先动输入层 —— 任何提问 / 出卷 / 建卡 / 规划之前，
 * 先查这个项目已经答过的题（题库：question-bank.md）和仍生效的决定。
 * 命中旧答 → 把旧答与来源带回去，并明确 blocked=true（不许再问）；
 * 相似题 → 列出相似命中（提醒先确认）；
 * 同一道题这次给的新答案和旧答不一样 → conflict=true（亮红两侧来源，不自动覆盖）。
 *
 * 边界：
 *   · 只读（不写题库 / 不写决定 / 不写卷）；
 *   · 只做确定性比对：题干指纹 / 归一化文本 / 字二gram 覆盖率 —— 不做语义推断，不假装懂；
 *   · 旧答只认题库里“已答 / 否决 / 你自判”；“待答 / 作废”不算已定案。
 */
import { parseRegistry } from '../data'
import { loadDecisions } from '../data/decisions'
import { buildProjectAlias, decisionMatchesProject } from '../../shared/decisionScope'
import { bankOf, fingerprintOf, normalizeAsk } from '../data/questionBank'

export interface InputGateHit {
  source: string
  kind: '旧答' | '决策'
  ask: string
  answer: string
  status: string
  score: number
}

/** 旧答 vs 当前决定 / 另一条旧答 的口径冲突（确定性近似：不做语义模型推断） */
export interface InputGateCrossConflict {
  kind: '旧答/决定' | '旧答/旧答'
  question: string
  oldAnswer: string
  oldSource: string
  oldDate: string
  other: string
  otherSource: string
  otherDate: string
  reason: string
}

export interface InputGateResult {
  ok: boolean
  project: string
  ask: string
  blocked: boolean
  conflict: boolean
  source: string
  answer: string
  hits: InputGateHit[]
  conflictDetail?: { question: string; oldAnswer: string; proposed: string; source: string }
  /** 旧答与别的当前事实（有效决定 / 另一条已定案旧答）不一致的候选冲突（亮红，不自动覆盖） */
  semanticConflicts?: InputGateCrossConflict[]
  warnings: string[]
  message: string
}

function grams(s: string): Set<string> {
  const t = String(s || '').replace(/\s+/g, '')
  const out = new Set<string>()
  if (t.length === 1) out.add(t)
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  return out
}

/** 提问的 gram 有多少出现在目标文本里（0–1） */
function coverage(askGrams: Set<string>, target: Set<string>): number {
  if (!askGrams.size) return 0
  let hit = 0
  for (const g of askGrams) if (target.has(g)) hit++
  return hit / askGrams.size
}

function optionKey(raw: string): string {
  const s = String(raw || '').trim()
  const m = /^(?:选|选择|选项)?\s*([A-Za-z])(?=\s|[.、:：]|$)/.exec(s)
    || /(?:选|选择|选项)\s*([A-Za-z])(?=\s|[.、:：]|$)/.exec(s)
  return m ? String(m[1] || '').toUpperCase() : ''
}

function stripOptionKey(raw: string): string {
  let s = String(raw || '').trim()
  s = s.replace(/^(?:选|选择|选项)\s*/, '')
  s = s.replace(/^[A-Za-z](?=\s|[.、:：]|$)[\s.、:：]*/, '')
  return s
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** 两个答案是否算“不一致”：选项字母不同，或去掉选项字母后的正文不同 */
function answersDisagree(a: string, b: string): boolean {
  const rawA = String(a || '').trim()
  const rawB = String(b || '').trim()
  if (!rawA || !rawB) return false
  const keyA = optionKey(rawA)
  const keyB = optionKey(rawB)
  if (keyA && keyB && keyA !== keyB) return true
  const textA = normalizeAsk(stripOptionKey(rawA))
  const textB = normalizeAsk(stripOptionKey(rawB))
  return normalizeAsk(rawA) !== normalizeAsk(rawB) && !(!!textA && !!textB && textA === textB)
}

/** 同题有效决定与旧答是否口径一致：决定里含旧答原文 / 旧答选项字母一样 → 算一致 */
function decisionAgreesWithOldAnswer(decText: string, oldAnswer: string): boolean {
  const decNorm = normalizeAsk(decText)
  if (!decNorm) return true
  const ansNorm = normalizeAsk(oldAnswer)
  if (ansNorm && decNorm.includes(ansNorm)) return true
  const oldKey = optionKey(oldAnswer)
  if (oldKey) {
    // 决定里明确提到某个选项字母：同字母算一致，别的字母算分歧
    const m = /(?:选|选择|选项)\s*([A-Za-z])(?=\s|[.、:：]|$)/.exec(String(decText || ''))
    if (m) return String(m[1]).toUpperCase() === oldKey
  }
  const ansGrams = grams(ansNorm)
  if (!ansGrams.size) return true
  return coverage(ansGrams, grams(decNorm)) >= 0.6
}

function compareDates(a: string, b: string): string {
  const da = String(a || '').slice(0, 10)
  const db = String(b || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(da) || !/^\d{4}-\d{2}-\d{2}$/.test(db) || da === db) return ''
  return da > db ? `旧答更新（${da} > ${db}）` : `另一侧更新（${db} > ${da}）`
}

/**
 * 用前检索：这道题（ask）在这个项目里有没有已经答过 / 相似 / 冲突。
 * @param proposed 这次打算给出的答案（可选）；命中旧答且与旧答不一致 → conflict=true。
 */
export function gateQuestion(projectRaw: string, askRaw: string, proposedRaw?: unknown): InputGateResult {
  const project = String(projectRaw || '').trim()
  const ask = String(askRaw || '').trim()
  const proposed = proposedRaw === undefined || proposedRaw === null ? '' : String(proposedRaw).trim()
  const base = {
    ok: true, project, ask, blocked: false, conflict: false, source: '', answer: '',
    hits: [] as InputGateHit[], warnings: [] as string[], message: '',
  }
  if (!project) return { ...base, ok: false, message: 'project 必填（查哪个项目的旧答）' }
  if (!ask) return { ...base, ok: false, message: 'ask 必填（要用前检索的那道题）' }

  const askNorm = normalizeAsk(ask)
  const askFp = fingerprintOf(ask)
  const askGrams = grams(askNorm)
  const hits: InputGateHit[] = []
  const warnings: string[] = []
  const settledBank: Array<{ id: string; ask: string; answer: string; status: string; firstAsked: string; fingerprint: string }> = []
  const activeDecisions: Array<{ id: string; text: string; date: string }> = []

  try {
    for (const e of bankOf(project)) {
      if (!(e.status === '已答' || e.status === '否决' || e.status === '你自判')) continue
      settledBank.push({
        id: String(e.id || ''), ask: String(e.ask || ''), answer: String(e.answer || ''),
        status: String(e.status), firstAsked: String((e as any).firstAsked || ''),
        fingerprint: String(e.fingerprint || fingerprintOf(e.ask)),
      })
      const fp = String(e.fingerprint || fingerprintOf(e.ask))
      const exact = fp === askFp || normalizeAsk(e.ask) === askNorm
      const score = exact ? 1 : coverage(askGrams, grams(normalizeAsk(e.ask)))
      if (!exact && score < 0.6) continue
      hits.push({
        source: `bank:${e.id}`,
        kind: '旧答',
        ask: e.ask,
        answer: e.answer || `（${e.status}）`,
        status: e.status,
        score: round2(score),
      })
    }
  } catch (e: any) {
    warnings.push('题库读不出：' + String((e && e.message) || e) + '（不是“没有旧答”）')
  }

  try {
    const alias = buildProjectAlias(parseRegistry(true) as { id: string; name?: string }[])
    const decs = loadDecisions().filter((d: any) => String(d.状态 || '') === '有效'
      && decisionMatchesProject((d as any).项目, project, alias))
    for (const d of decs as any[]) {
      const text = String(d.内容 || '').trim()
      if (!text) continue
      activeDecisions.push({
        id: String(d.id || ''), text, date: String(d.日期 || (d as any).date || '').slice(0, 10),
      })
      const score = coverage(askGrams, grams(normalizeAsk(text)))
      if (score < 0.6) continue
      hits.push({
        source: `decision:${String(d.id || '')}`,
        kind: '决策',
        ask: '',
        answer: text,
        status: '有效',
        score: round2(score),
      })
    }
  } catch (e: any) {
    warnings.push('决定读不出：' + String((e && e.message) || e) + '（不是“没有有效决定”）')
  }

  // 已答旧题排前面，再按匹配度倒序
  hits.sort((a, b) => {
    const ea = a.kind === '旧答' && a.score === 1 ? 1 : 0
    const eb = b.kind === '旧答' && b.score === 1 ? 1 : 0
    return eb - ea || b.score - a.score
  })

  const exact = hits.find((h) => h.kind === '旧答' && h.score === 1)
  const similar = hits.filter((h) => h !== exact)
  let conflict = false
  let conflictDetail: InputGateResult['conflictDetail']
  let message = ''

  let semanticConflicts: InputGateCrossConflict[] = []
  if (exact) {
    if (proposed && answersDisagree(exact.answer, proposed)) {
      conflict = true
      conflictDetail = { question: exact.ask, oldAnswer: exact.answer, proposed, source: exact.source }
    }
    // 旧答 vs 别的当前事实：同一道题在题库里还有另一条已定案旧答 / 仍有效决定口径不一致
    const exactId = exact.source.replace(/^bank:/, '')
    const exactDate = (settledBank.find((b) => b.id === exactId) || {}).firstAsked || ''
    for (const b of settledBank) {
      if (b.id === exactId) continue
      const sameAsk = b.fingerprint === askFp || normalizeAsk(b.ask) === askNorm
      if (!sameAsk) continue
      if (!answersDisagree(exact.answer, b.answer)) continue
      semanticConflicts.push({
        kind: '旧答/旧答',
        question: exact.ask,
        oldAnswer: exact.answer,
        oldSource: exact.source,
        oldDate: exactDate,
        other: b.answer || `（${b.status}）`,
        otherSource: `bank:${b.id}`,
        otherDate: b.firstAsked,
        reason: '同一道题在题库里有两条口径不同的已定案旧答'
          + (compareDates(exactDate, b.firstAsked) ? '；' + compareDates(exactDate, b.firstAsked) : ''),
      })
    }
    for (const d of activeDecisions) {
      const decScore = coverage(askGrams, grams(normalizeAsk(d.text)))
      const sameTopic = decScore >= 0.85 || (askNorm.length >= 6 && normalizeAsk(d.text).includes(askNorm))
      if (!sameTopic) continue
      if (decisionAgreesWithOldAnswer(d.text, exact.answer)) continue
      semanticConflicts.push({
        kind: '旧答/决定',
        question: exact.ask,
        oldAnswer: exact.answer,
        oldSource: exact.source,
        oldDate: exactDate,
        other: d.text,
        otherSource: `decision:${d.id}`,
        otherDate: d.date,
        reason: '同题的有效决定与旧答口径不一致（可能后来改过口径）'
          + (compareDates(exactDate, d.date) ? '；' + compareDates(exactDate, d.date) : ''),
      })
    }
    if (semanticConflicts.length) conflict = true
    if (conflict) {
      const cross = semanticConflicts.length
        ? ` ⚠ 口径冲突（${semanticConflicts.length} 条，不自动覆盖）：`
          + semanticConflicts.map((c) => `${c.kind} ${c.oldSource}“${c.oldAnswer}” vs ${c.otherSource}“${c.other}”`).join('；')
          + '。两边来源都在 semanticConflicts；先让用户拍板，别静默采信任一侧。'
        : ''
      const proposalPart = conflictDetail
        ? `这道题已经答过（${exact.source}）。旧答：${exact.answer}；这次提法：${proposed}。`
        : `这道题已经答过（${exact.source}）。旧答：${exact.answer}。`
      message = `⚠ 冲突亮红：${proposalPart}${cross}`
        + ' 不自动覆盖 —— 要改口径，先出问卷 / 决策让用户拍板，别把旧答改掉。'
    } else {
      message = `已经答过，不要再问：旧答 ${exact.answer}（来源 ${exact.source}${exact.status ? ' · ' + exact.status : ''}）。按旧答办；`
        + '要推翻旧答只能走用户批准的新卷 / 新决定。'
    }
    if (similar.length) message += ` 另有 ${similar.length} 条相似命中（先确认不是同一题）。`
  } else if (hits.length) {
    message = `没有同一道已答题，但有 ${hits.length} 条相似旧答 / 有效决定（见 hits）—— 先确认不要重问；改口径要先让用户拍板。`
  } else {
    message = '没有找到已答过的旧题或相似有效决定；可以问。'
  }

  return {
    ...base,
    blocked: !!exact,
    conflict,
    source: exact ? exact.source : '',
    answer: exact ? exact.answer : '',
    hits,
    ...(conflictDetail ? { conflictDetail } : {}),
    ...(semanticConflicts.length ? { semanticConflicts } : {}),
    warnings,
    message,
  }
}

/** 只读列出已定案旧答（供 fangcun_context 旧答摘要用；不改题库、不答题） */
export function listOldAnswers(projectRaw: string, max = 8): {
  ok: boolean
  project: string
  total: number
  truncated: boolean
  answers: Array<{ id: string; ask: string; answer: string; status: string; source: string; firstAsked: string }>
  message: string
} {
  const project = String(projectRaw || '').trim()
  if (!project) return { ok: false, project, total: 0, truncated: false, answers: [], message: 'project 必填（查哪个项目的旧答）' }
  const rows = bankOf(project).filter((e) => e.status === '已答' || e.status === '否决' || e.status === '你自判')
  const pick = rows.slice(-max).reverse()
  return {
    ok: true,
    project,
    total: rows.length,
    truncated: rows.length > pick.length,
    answers: pick.map((e) => ({
      id: String(e.id || ''),
      ask: String(e.ask || ''),
      answer: String(e.answer || `（${e.status}）`),
      status: String(e.status || ''),
      source: String(e.source || ''),
      firstAsked: String((e as any).firstAsked || ''),
    })),
    message: rows.length ? `共 ${rows.length} 条已定案旧答（列出最近 ${pick.length} 条）` : '题库里没有已定案旧答',
  }
}

/** 输入包里“旧答”一节：最近 8 条已定案题目（带来源与读法） */
export function oldAnswerBlock(projectRaw: string, max = 8): { lines: string[]; total: number } {
  const project = String(projectRaw || '').trim()
  const rows = bankOf(project).filter((e) => e.status === '已答' || e.status === '否决' || e.status === '你自判')
  const lines: string[] = []
  const pick = rows.slice(-max).reverse()
  for (const e of pick) {
    lines.push(`- ${e.id} · ${e.ask} → ${e.answer || '（' + e.status + '）'}（${e.status}${e.source ? ' · ' + e.source : ''}）`)
  }
  if (rows.length > pick.length) {
    lines.push(`- … 共 ${rows.length} 条已定案旧题；这里只列最近 ${pick.length} 条，全量用 fangcun_qn_list / fangcun_qn_get（不是“只有这些”）。`)
  }
  return { lines, total: rows.length }
}
