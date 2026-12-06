/**
 * L3 结论卡 / 交付前卡点（2026-12-06 · P26）
 *
 * 病根：方寸的“待验收”只看卡里有没有结果记录，没人替用户先挑一次错；
 * 而用户要的不是“再多一个评分器”，是**一个能指出具体缺陷、带证据的二次意见**。
 *
 * 三条边界（写死）：
 *   ① **默认关**：只有 `reviewVerdictProjects` 里点名的项目才要求结论卡；
 *   ② **不判质量分**：只判“结论 / 会错条件 / 证据引用 / 结果记录 / 占位话”有没有；
 *   ③ **通过必须有证据**：没有证据的“通过”就是走形式，和没有一样。
 *
 * 这一层是纯函数：MCP 读卡后把正文传进来，测试直接喂字符串。
 */

export const REVIEW_VERDICT_TYPE = 'review-verdict'
export const REVIEW_VERDICT_HEADING = '## 结论卡'
export const REVIEW_VERDICT_KEYS = ['结论', '打回理由', '会错条件', '证据'] as const
export type ReviewVerdictKey = typeof REVIEW_VERDICT_KEYS[number]

export interface ReviewVerdict {
  conclusion: '通过' | '打回' | ''
  reason: string
  wrongIf: string
  evidence: string
}

export interface ReviewVerdictCheck {
  ok: boolean
  missing: string[]
  weak: Array<{ key: string; why: string }>
  error: string
  verdict: ReviewVerdict
}

/** 抽 `## 结论卡` 一节；没有这一节返回空对象 */
export function parseReviewVerdict(body: string): ReviewVerdict {
  const text = String(body || '').replace(/\r\n?/g, '\n')
  const head = /^##\s*结论卡(?:\s*[（(][^\n）)]*[）)])?\s*$/m.exec(text)
  const out: ReviewVerdict = { conclusion: '', reason: '', wrongIf: '', evidence: '' }
  if (!head) return out
  const rest = text.slice(head.index + head[0].length)
  const next = /^##\s+/m.exec(rest)
  const section = next ? rest.slice(0, next.index) : rest
  for (const line of section.split('\n')) {
    const m = /^\s*[-*]\s*([^：:]{1,12})\s*[：:]\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1].trim()
    const val = String(m[2] || '').trim()
    if (key === '结论') out.conclusion = /^通过/.test(val) ? '通过' : /^打回/.test(val) ? '打回' : ''
    else if (key === '打回理由') out.reason = val
    else if (key === '会错条件') out.wrongIf = val
    else if (key === '证据') out.evidence = val
  }
  return out
}

/** 证据形状：文件路径 / cmd: / 卡 id / commit / 引号原话 —— 至少一种 */
function evidenceOk(s: string): boolean {
  return /([A-Za-z]:)?[\\/]?[\w.\-一-龥]+(?:[\\/][\w.\-一-龥]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|vue|ya?ml|txt|html|css)|task-\d{8}-\d{3}|D-\d{3}|cmd\s*[:：]|commit\s+[0-9a-f]{7,}|「[^」]{4,}」/.test(s)
}

/** 会错条件至少两个具体条件（用「；」/「、」分开），一句车轱辘话不算 */
function twoConditionsOk(s: string): boolean {
  const segs = String(s || '').split(/[；;、\n]+/).map((x) => x.trim()).filter((x) => x.length >= 4)
  return segs.length >= 2
}

export function checkReviewVerdict(body: string): ReviewVerdictCheck {
  const verdict = parseReviewVerdict(body)
  const missing: string[] = []
  const weak: Array<{ key: string; why: string }> = []
  if (!verdict.conclusion) missing.push('结论')
  if (!verdict.wrongIf) missing.push('会错条件')
  if (!verdict.evidence) missing.push('证据')
  if (verdict.conclusion === '打回' && !verdict.reason) missing.push('打回理由')

  if (verdict.conclusion === '打回') {
    weak.push({ key: '结论', why: '结论是“打回”：这张卡不能进待验收，先按打回理由改' })
  }
  if (verdict.wrongIf && !twoConditionsOk(verdict.wrongIf)) {
    weak.push({ key: '会错条件', why: '至少写两个具体条件（用「；」分开）' })
  }
  if (verdict.evidence && !evidenceOk(verdict.evidence)) {
    weak.push({ key: '证据', why: '要能指回文件路径 / cmd: / 卡 id / commit' })
  }
  const parts: string[] = []
  if (missing.length) parts.push(`缺「${missing.join('、')}」`)
  if (weak.length) parts.push('太虚：' + weak.map((w) => `${w.key}（${w.why}）`).join('；'))
  return { ok: !missing.length && !weak.length, missing, weak, error: parts.join('；'), verdict }
}

/**
 * 交付前卡点：只有“开了开关的项目 + 进待验收”才要求结论卡。
 *
 * @param status 目标状态
 * @param project 目标卡的项目 id
 * @param enabledProjects 开了结论卡的项目（默认空 = 全关）
 * @param verdictBody 目标卡关联的结论卡正文（null = 没关联）
 */
export function reviewGate(
  status: string,
  project: string,
  enabledProjects: string[],
  verdictBody: string | null,
): { required: boolean; ok: boolean; code: string; error: string; check?: ReviewVerdictCheck } {
  const enabled = (Array.isArray(enabledProjects) ? enabledProjects : [])
    .map((x) => String(x || '').trim()).filter(Boolean)
  const required = String(status || '').trim() === '待验收'
    && enabled.includes(String(project || '').trim())
  if (!required) return { required: false, ok: true, code: '', error: '' }
  if (!verdictBody) {
    return {
      required: true,
      ok: false,
      code: 'verdict-required',
      error: '这个项目开了「交付前结论卡」：进「待验收」前必须关联一张结论=通过的结论卡（review-verdict）。',
    }
  }
  const check = checkReviewVerdict(verdictBody)
  if (!check.ok) {
    return {
      required: true,
      ok: false,
      code: 'verdict-required',
      error: `结论卡未通过：${check.error}。结论卡要写清 结论/会错条件/证据；打回或没证据都不放行。`,
      check,
    }
  }
  return { required: true, ok: true, code: '', error: '', check }
}

/** 目标卡引用的结论卡 id：`- 结论卡：<id>` 或 frontmatter `review_verdict` */
export function verdictIdOf(body: string, field?: string): string {
  const f = String(field || '').trim()
  if (f) return f
  const m = /^\s*[-*]\s*结论卡\s*[：:]\s*([^\s]+)/m.exec(String(body || ''))
  return m ? String(m[1]).trim() : ''
}
