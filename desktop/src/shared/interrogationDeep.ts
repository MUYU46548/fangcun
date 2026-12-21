/**
 * 深入拷问（2026-12-21 · 拷问第二刀）
 *
 * 用户明确点“深入拷问”才调用：用方寸既有的派单管子开一个**单独的 DSH 会话**，
 * 扮演“独立拷问方 / 二次意见”。它只读仓库、看 diff、跑测试，只交问题和带定位的批评；
 * 不是独立裁决，也不能改卡、改状态、改文件（插件侧另有 interrogator 只读闸）。
 *
 * 纯函数放 shared：界面拼任务书、测试断言都在同一份口径。
 */

/** 派单正文里的识别标记；插件看它把会话绑定为 interrogator（只读）。 */
export const DEEP_INTERROGATION_MARKER = 'fc-interrogate'

const MAX_BODY_CHARS = 6000

export interface DeepInterrogationTaskLike {
  id: string
  title?: string
  status?: string
  project?: unknown
  body?: string
  resultLog?: string
}

function projectText(raw: unknown): string {
  if (Array.isArray(raw)) return raw.map((x) => String(x || '').trim()).filter(Boolean).join('、')
  return String(raw || '').trim()
}

/**
 * 拼“深入拷问”任务书。
 * 标记单独一行，内容**不要**让模型以为自己是干活方：开头明确二次意见 + 只读 + 输出上限。
 */
export function buildDeepInterrogationPrompt(task: DeepInterrogationTaskLike): string {
  const id = String(task?.id || '').trim()
  if (!id) throw new Error('深入拷问需要卡 id')
  const body = String(task?.body || '').trim()
  const clipped = body.length > MAX_BODY_CHARS
    ? body.slice(0, MAX_BODY_CHARS) + `\n（正文已截断：原文 ${body.length} 字，只给前 ${MAX_BODY_CHARS} 字；完整正文用 fangcun_card 读）`
    : body
  const title = String(task?.title || '').trim() || id
  const project = projectText(task?.project) || '（未写项目）'
  const status = String(task?.status || '').trim() || '（未写状态）'
  const result = String(task?.resultLog || '').trim()
  return [
    `${DEEP_INTERROGATION_MARKER} card:${id}`,
    '',
    '【方寸 · 深入拷问（二次意见）】',
    '',
    `你被方寸的用户点名派来，对卡片 ${id} 做一次独立的深问。你是**拷问方**，不是干活方：不要替它改代码、不要帮它收尾。`,
    `卡：${title} · 项目：${project} · 状态：${status}`,
    '',
    '## 你的权限与边界',
    '- 只能：读仓库、看 git diff/日志、跑测试或命令核对事实、用 fangcun_card / fangcun_tasks / fangcun_context 读项目。',
    '- 禁止：改任何文件；调用 fangcun_write 的 create/update/move；调用 interrogation_answer_submit / fangcun_interrogation_answer；调用 planning_round_submit / fangcun_plan_submit；调用 qn_propose / decision_propose / stage_plan_propose / smap_propose。',
    '- 你的产物只是“二次意见”，不是独立裁决；你不能把任何回合置为 accepted，也不能改卡状态。',
    '- 不要新建付费会话、不要派单、不要改 DSH 配置。',
    '',
    '## 要拷问什么（逐条对账，不要泛泛而谈）',
    '1. 结果记录里的每条声称（改了什么文件 / 跑了什么命令 / 测试 N/M）有没有真实证据？亲自读文件行号、看 git diff、跑它声称的命令/套件核对；对不上就点名。',
    '2. 有没有需求降级、缩水、跳过、和现行有效决策/立项契约/边界冲突？指回具体决策 id 或契约原文。',
    '3. 有没有把“待真机 / 待复核 / TODO / 应该没问题”当完成？有没有只靠自述没有可复跑的证据？',
    '4. 有没有漏掉用户要验的结果问题：从哪进、点什么、在哪台/哪一版、看到什么、证据在哪？',
    '',
    '## 输出',
    '- 最多 5 条问题，按严重程度排序；每条必须带可查定位（文件:行 / 命令 / 卡 id / 决策 id），写清“问什么、为什么问、要什么证据”。',
    '- 核不出来的就写“未验证”，不许猜；没有发现硬伤就明说“没发现硬伤”，并列出你实际读了什么/跑了什么。',
    '- 最后一行写：【二次意见，不是独立裁决】',
    '',
    '## 卡正文' + (result ? '（含结果记录）' : ''),
    clipped || '（正文为空）',
  ].join('\n')
}
