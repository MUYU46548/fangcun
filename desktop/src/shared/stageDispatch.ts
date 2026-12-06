/**
 * 阶段卡 → 施工单（2026-12-06 · P23）
 *
 * 为什么要有这个纯逻辑模块：
 *   · 用户 2026-12-06 在问卷 `规划功能第一版-三处出口` 里选了 S2=A：
 *     已冻结的阶段卡要能一键「交给 DSH 做这一格」；
 *   · 这一单的任务书**只带这一格**（范围 / 技术方案 / 照抄点 / 判据），
 *     不重抄整份计划，也不让 agent 自己挑格 —— 不然"逐格提成"白做；
 *   · 它是纯文本生成，不碰文件、不发派单，能在 Node 里直接断言。
 *
 * 三条边界：
 *   ① 没有判据 = 不生成（判据先于实现；没有判据的格子派出去也验收不了）；
 *   ② 阶段 id 必须是 `P\d+`（计划卡的命名约定），不认别的；
 *   ③ 不改阶段状态 —— 派单只发意图，"冻结 / 推进 / 完成"仍是用户在界面上点。
 */

export interface StageDispatchInput {
  project: string
  projectName?: string
  /** 计划卡文件名（如 fangcun-base.md） */
  planFile: string
  stageId: string
  title: string
  what?: string
  approach?: string[]
  copyRows?: string[][]
  criteria: string[]
  /** 项目记忆 claim（≤5；调用方从 memoryBriefing 取，已拼好 mem- id 更佳） */
  memories?: string[]
  /** 记忆读取失败：true = 「读不到」，必须与「无相关记忆」分开 */
  memoryUnavailable?: boolean
  /** 最近 2 条有效决策 id（D-xxx） */
  decisions?: string[]
  /** 决策读取失败：true = 「读不到」，必须与「无相关决策」分开 */
  decisionsUnavailable?: boolean
}

/** 表头判定：第一行含「项 / 来源 / 原文」这类词就当它已经是表头 */
function looksLikeHeader(row: string[]): boolean {
  return Array.isArray(row) && row.slice(0, 3).some((c) => /^(项|抄哪块|来源|原文|位置|参照)/.test(String(c || '').trim()))
}

/** 分隔行（`---` / `:---` / `---:`）不算数据 */
function looksLikeSeparator(row: string[]): boolean {
  return Array.isArray(row) && row.length > 0 && row.every((c) => /^:?-{2,}:?$/.test(String(c || '').trim()))
}

function cellText(raw: unknown): string {
  return String(raw ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim()
}

function copyTable(rows: string[][]): string {
  const clean = (rows || [])
    .filter((r) => Array.isArray(r) && r.some((c) => String(c || '').trim()))
    .map((r) => r.map(cellText))
  if (!clean.length) return '（这张卡没写照抄点 —— 先回计划卡补，别自己编）'
  const hasHeader = looksLikeHeader(clean[0])
  const head = hasHeader ? clean[0] : ['项', '来源', '原文']
  const body = (hasHeader ? clean.slice(1) : clean).filter((r) => !looksLikeSeparator(r))
  const line = (r: string[]): string => `| ${r.join(' | ')} |`
  return [line(head), `|${head.map(() => '---').join('|')}|`, ...body.map(line)].join('\n')
}

/**
 * 生成这一格的施工单。判据缺失直接抛 —— 调用方必须把错因说给用户，不许发一份空判据的单。
 */
export function buildStageTaskBook(input: StageDispatchInput): string {
  const project = String(input?.project || '').trim()
  const stageId = String(input?.stageId || '').trim().toUpperCase()
  const title = String(input?.title || '').trim()
  const planFile = String(input?.planFile || '').trim()
  const criteria = (input?.criteria || []).map((c) => String(c || '').trim()).filter(Boolean)
  const approach = (input?.approach || []).map((a) => String(a || '').trim()).filter(Boolean)

  if (!project) throw new Error('缺 project —— 不知道该派给哪个项目')
  if (!/^P\d+$/.test(stageId)) throw new Error(`阶段 id 形如 P8，收到「${stageId || '（空）'}」`)
  if (!title) throw new Error('缺阶段标题 —— 这一单要做什么必须写清')
  if (!criteria.length) throw new Error(`${stageId} 没有判据 —— 判据先于实现，没判据的格子不许派`)

  const name = String(input?.projectName || '').trim()
  const label = name && name !== project ? `${project}（${name}）` : project
  const what = String(input?.what || '').trim()

  const lines: string[] = []
  lines.push(`【方寸施工单 · 这一格】${stageId} · ${title}`)
  lines.push('')
  lines.push(`项目：${label}${planFile ? ` · 计划卡：${planFile}` : ''}`)
  lines.push('')
  lines.push('这是「作战计划」里**已经冻结的一格**。只做这一格，不要顺手做别的阶段，也不要重排计划顺序。')
  lines.push('')
  lines.push('## 范围')
  lines.push(what || title)
  lines.push('')
  // ── 项目记忆与已拍板（2026-12-06 · P25）────────────────────────────
  // 病根：只带“这一格做什么”，不带“这个项目以前踩过什么坑 / 已经拍过什么板”——
  // 派出去的 agent 会重问、重踩。三条口径：
  //   ① 记忆 ≤5 条 claim，完整证据按 id 自己取；
  //   ② 「无相关记忆」与「读不到」必须分开写（读失败不能伪装成“没记忆”）；
  //   ③ 决策只带 id，正文在方寸决策页，别把整段决策塞进任务书。
  const memories = (input?.memories || []).map((m) => String(m || '').trim()).filter(Boolean).slice(0, 5)
  const decisions = (input?.decisions || []).map((d) => String(d || '').trim()).filter(Boolean).slice(0, 2)
  lines.push('## 项目记忆与已拍板')
  if (input?.memoryUnavailable) lines.push('- 项目记忆：读不到（不是“无相关记忆”）')
  else if (!memories.length) lines.push('- 项目记忆：无相关记忆')
  else for (const m of memories) lines.push(`- 项目记忆：${m}`)
  if (input?.decisionsUnavailable) lines.push('- 已拍板：读不到（不是“无相关决策”）')
  else if (!decisions.length) lines.push('- 已拍板：无相关决策')
  else lines.push(`- 已拍板：${decisions.join('、')}`)
  lines.push('')
  lines.push('## 判据（逐条真跑，一条都不许跳）')
  for (const c of criteria) lines.push(`- ${c}`)
  lines.push('')
  lines.push('## 技术方案（按这个做；要改方向先说，别闷头改）')
  if (approach.length) for (const a of approach) lines.push(`- ${a}`)
  else lines.push('（计划卡没写技术方案 —— 先回卡补，不要自己发明一套）')
  lines.push('')
  lines.push('## 照抄点（原文，别只写「参考」）')
  lines.push(copyTable(input?.copyRows || []))
  lines.push('')
  lines.push('## 边界')
  lines.push('- 施工范围以本单为准；计划卡里其他阶段不属于这一单。')
  lines.push('- 做完把结果写回卡（`fangcun_write`）；`完成` / `驳回` 是用户的签字，不要设。')
  lines.push('- 判据跑不了的（缺环境 / 缺数据）如实说哪条跑不了，不许改成"应该没问题"。')
  return lines.join('\n')
}
