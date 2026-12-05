/**
 * 规划备忘的一屏摘要（2026-12-05 · 规划第 2 刀「回来后一屏裁决」）
 *
 * 病根：备忘正文可能很长，列表行只有标题；用户要判断"采纳 / 过期"得先点开读一遍。
 * 这里只抽三样，够做一次裁决：
 *   · 结论（推荐那一句）
 *   · 排除项（这次不做什么）
 *   · 待拍板的问题（≤3）
 *
 * 只读：纯函数，不改卡、不判状态。
 */

export interface PlanMemoSummary {
  conclusion: string
  excluded: string[]
  questions: string[]
}

/** 抽第一个非空行并剥掉常见 markdown 前缀 */
function firstLine(lines: string[]): string {
  for (const raw of lines) {
    const s = String(raw || '').trim()
    if (!s) continue
    if (/^#{1,6}\s/.test(s)) continue
    return s.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '').replace(/[`*_]/g, '').trim()
  }
  return ''
}

function listUnder(lines: string[]): string[] {
  const out: string[] = []
  for (const raw of lines) {
    const s = String(raw || '').trim()
    const m = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(s)
    if (m) out.push(m[1].replace(/[`*_]/g, '').trim())
  }
  return out
}

/**
 * 按 `## 标题` 切段；认「结论/推荐」「排除/不做」「拍板/待定」三类。
 * 认不出就回落：结论 = 第一个非空行；排除/拍板 = 空。
 */
export function summarizePlanMemo(body: string): PlanMemoSummary {
  const text = String(body || '').replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const sections: { title: string; lines: string[] }[] = []
  let cur: { title: string; lines: string[] } = { title: '', lines: [] }
  for (const line of lines) {
    const h = /^#{1,6}\s+(.+)$/.exec(line.trim())
    if (h) {
      if (cur.title || cur.lines.length) sections.push(cur)
      cur = { title: h[1].trim(), lines: [] }
    } else {
      cur.lines.push(line)
    }
  }
  if (cur.title || cur.lines.length) sections.push(cur)

  const find = (re: RegExp) => sections.find((s) => re.test(s.title))
  const concl = find(/结论|推荐|结论与推荐/)
  const excl = find(/排除|不做|范围外/)
  const ask = find(/拍板|待定|待确认|问题/)

  let conclusion = concl ? firstLine(concl.lines) : ''
  if (!conclusion) conclusion = firstLine(sections.filter((s) => !s.title).flatMap((s) => s.lines))
  if (conclusion.length > 100) conclusion = conclusion.slice(0, 100) + '…'

  return {
    conclusion,
    excluded: excl ? listUnder(excl.lines).slice(0, 6) : [],
    questions: ask ? listUnder(ask.lines).slice(0, 3) : [],
  }
}
