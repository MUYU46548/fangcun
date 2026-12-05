/**
 * 日志续作单的正文拼装（2026-12-05 · 卡 `续作单上下文再精简…703cee59`）
 *
 * 由来：暮雨「优先精简上下文」。实测一单 2393 字，其中**日志正文 1041 字（43%）**——
 * 而正文自己的定位就是「过程记录，不是任务卡」（抬头第一句就写着）。
 *
 * **2026-12-05 校正**：「下一步」主要记 bug / 反馈，**也常常是硬指示**（省名优先、小地图默认关、字号随缩放……），
 * AI 不看不照做会炸。→ 续作单先读正文与「bug / 反馈 / 指示」，**该修的直接修**；只有与正文/总结冲突的旧计划才作废。
 *   · 正文仍按「精简上下文」的口径：有「下一步」时正文不进包（指针），没有时带 800 字节选。
 *
 * 为什么抽成纯函数：这段原来埋在 App.vue（9000 行）里，只能在界面上肉眼量；
 * 抽出来后 e2e 能直接对字数、对"有没有把正文塞回去"下判据。
 *
 * 边界：只生成文本；不发派单、不碰文件、不写日志。
 */

export interface LogDispatchInput {
  id: string
  title?: string
  project?: string
  agentName?: string
  taskIds?: string[]
  nextSteps?: string
  content?: string
}

/** 没有「下一步」时，正文最多带这么多字（这时它是唯一线索） */
export const LOG_BODY_EXCERPT_CAP = 800

/** 正文节选：超长时留省略说明，返回 cut=true 供调用方再标一次 */
export function excerptLogBody(s: string, cap = LOG_BODY_EXCERPT_CAP): { text: string; cut: boolean } {
  const t = String(s || '').trim()
  if (t.length <= cap) return { text: t, cut: false }
  return {
    text: t.slice(0, cap).trimEnd()
      + `\n\n（已截断：正文共 ${t.length} 字，这里只带前 ${cap} 字；要全文用 \`fangcun_log\` 读）`,
    cut: true,
  }
}

/** 拼「发送给 DSH」的日志续作单（正文规则见文件头） */
export function buildLogDispatchMessage(log: LogDispatchInput): string {
  const id = String(log?.id || '').trim()
  const pid = String(log?.project || '').trim()
  const title = String(log?.title || id)
  const next = String(log?.nextSteps || '').trim()
  const body = String(log?.content || '').trim()

  const lines: string[] = [
    `这是方寸执行日志「${title}」的续作任务。先读正文与「上轮留下的 bug / 反馈 / 指示」：`
      + '那一节是用户逐条写的要求，**该修的直接修**；只有与正文/上轮总结冲突的旧计划才作废。',
    `- 日志 id：${id}`,
    `- 项目：${pid}`,
  ]
  const agent = String(log?.agentName || '').trim()
  if (agent) lines.push(`- 上次执行：${agent}`)
  const taskIds = Array.isArray(log?.taskIds) ? log.taskIds.filter(Boolean) : []
  if (taskIds.length) lines.push(`- 关联任务：${taskIds.join(' / ')}`)

  lines.push('', '## 上轮留下的 bug / 反馈 / 指示（用户逐条记的；**按它做**，不是背景笔记）')
  lines.push(next || '（这条日志没写 —— 那就以正文为准，自己判断最小可交付的一步，并在开工前先用一句话说清你要做什么。）')

  lines.push('', '## 日志正文')
  if (next) {
    // 有「下一步」：正文不进包（它占 43%，而且这里只是过程记录）
    lines.push(`（过程记录，不重复贴 —— 要细节用 \`fangcun_log\` 读 \`${id}\`。`
      + '正文里若还有「下一轮 / 下一步」之类的旧计划，以正文与上轮总结为准；'
      + '但上面的 bug/反馈/指示要**逐条对照**，别整节跳过。）')
  } else {
    const ex = excerptLogBody(body)
    if (ex.cut) lines.push('（正文是唯一线索，超长已截断；要全文用 `fangcun_log` 读）')
    lines.push('', ex.text || '（这条日志没有正文）')
  }

  lines.push(
    '',
    '## 边界',
    '- 只改这次任务涉及的文件；改前先备份。',
    '- 不要通过 MCP / 插件 / CLI 写方寸执行日志（agent 没有写口）；结果回写到任务卡，日志由用户在界面维护。',
    '- 做完把「改了什么 / 验证结果 / 还差什么」写清楚，交回方寸。',
  )
  return lines.join('\n')
}
