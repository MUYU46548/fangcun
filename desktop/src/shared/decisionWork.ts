/**
 * 决策 → 施工单（2026-11-28）
 *
 * 为什么单独放 shared：同一套口径要同时给
 *   · 主进程 `decision:list`（算“未开工/施工中/已落地/明确不做”）
 *   · 渲染层（筛选、徽章、开单弹窗的校验与预览）
 *   · 测试（纯函数，不靠 DOM 也不靠 Electron）
 * 用。口径写两遍 = 界面说一套、数据层说一套，最后没人知道哪套是真的。
 *
 * 三条硬规矩：
 *   ① 只有卡正文 `## 决策` 段里**明确写了** D-xxx 才算关联；正文别处提到不算（防“看起来相关就关联”）。
 *   ② “已落地”必须有**完成卡**；“施工中”必须有**未完成卡**。指不到卡就不许说已落地/施工中。
 *   ③ 判据只收 `cmd:` / `file:` / `str:` / `num:` —— 收“体验更好”等于没有判据。
 */

export type WorkState = 'none' | 'doing' | 'done' | 'dropped'

export const WORK_STATE_LABELS: Record<WorkState, string> = {
  // 2026-11-29 暮雨拍板：`未开工` → `无任务卡`。
  // 它说的是"这条决策还没有卡"，不是"欠着一件活"。叫「未开工」会让人以为决策页是队列，
  // 而真正的队列只有看板：agent 选活只读 task-data/*.md，decisions.md 不参与。
  none: '无任务卡',
  doing: '施工中',
  done: '已落地',
  dropped: '明确不做',
}

/** 施工单草稿（AI 预写；`workorders.json` 里按决策 id 存） */
export interface WorkDraft {
  title?: string
  deliverable: string
  criteria: WorkCriterion[]
  owner?: string
  priority?: string
}

/** 一条机器判据；`kind` 与 `checkSpec` 的前缀同一套 */
export interface WorkCriterion {
  kind: 'cmd' | 'file' | 'str' | 'num'
  value: string
}

export interface WorkCardLite {
  id: string
  status: string
  title?: string
  body?: string
  /**
   * 2026-12-10 性能修复：卡正文抽出的决策 id。
   *
   * `decision:list` 是「每条决策 × 每张卡」算关联；如果每对都重新跑一遍
   * `extractDecisionIds`，就是 O(决策数 × 卡数) 次正则 —— 本机 498 张卡时
   * 主进程一次 `decision:list` 要卡几十秒（装机后表现为全界面点不动）。
   * 调用方在载入卡时**算一次**放进这里，`deriveWorkStatus` 直接复用；
   * 缺省时才回退到现场解析（保持纯函数对老调用方的兼容）。
   */
  ids?: string[]
}

export interface WorkStatus {
  state: WorkState
  /** 关联到这张决策的卡（可能多张；界面只显示数量） */
  cardIds: string[]
}

const CRITERION_KINDS: WorkCriterion['kind'][] = ['cmd', 'file', 'str', 'num']

/** 从正文里抽决策 id。只认 `## 决策` 段（段内 `D-123` 即可）或 frontmatter 式 `决策:` 行。 */
export function extractDecisionIds(text: string): string[] {
  const src = String(text || '')
  const out = new Set<string>()
  const add = (s: string) => {
    const re = /D-\d+/g
    let m: RegExpExecArray | null
    while ((m = re.exec(s))) out.add(m[0])
  }
  // 1) `决策: D-1, D-2`（卡正文/系统里都可能这么写）
  const line = /^决策\s*[:：]\s*(.+)$/m.exec(src)
  if (line) add(line[1])
  // 2) `## 决策` 段（到下一个二级标题为止）
  const sec = /^##\s*决策\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(src)
  if (sec) add(sec[1])
  return Array.from(out)
}

/**
 * 算一条决策的施工状态。
 * · 决策 `落地` 以「不做」开头 → 明确不做（优先于卡）
 * · 有完成卡 → 已落地
 * · 有待办/进行中/待验收/驳回卡 → 施工中
 * · 都没有 → 未开工
 */
export function deriveWorkStatus(
  d: { id: string; 状态?: string; 落地?: string },
  cards: WorkCardLite[],
): WorkStatus {
  const linked = (cards || []).filter((c) => (c.ids ?? extractDecisionIds(String(c.body || ''))).includes(d.id))
  const ids = linked.map((c) => c.id)
  if (String(d.落地 || '').trim().startsWith('不做')) return { state: 'dropped', cardIds: ids }
  if (linked.some((c) => String(c.status || '') === '完成')) return { state: 'done', cardIds: ids }
  if (linked.some((c) => ['待办', '进行中', '待验收', '驳回', '待审批'].includes(String(c.status || '')))) {
    return { state: 'doing', cardIds: ids }
  }
  // 有卡但全是“已取消/已归档”这类不干活的：不算施工中，回未开工（卡片仍列出来，供人查）
  return { state: 'none', cardIds: ids }
}

/** 把用户/AI 给的一条判据归一；认不出返回 null（不静默删掉，调用方报错） */
export function normalizeCriterion(raw: any): WorkCriterion | null {
  if (!raw) return null
  if (typeof raw === 'object' && raw.kind && raw.value != null) {
    const kind = String(raw.kind).replace(/:$/, '') as WorkCriterion['kind']
    if (!CRITERION_KINDS.includes(kind)) return null
    const value = String(raw.value).trim()
    return value ? { kind, value } : null
  }
  const s = String(raw).trim()
  const m = /^(cmd|file|str|num)\s*[:：]\s*(.+)$/.exec(s)
  if (!m) return null
  const value = m[2].trim()
  return value ? { kind: m[1] as WorkCriterion['kind'], value } : null
}

export function normalizeCriteria(raw: any): WorkCriterion[] {
  const arr = Array.isArray(raw) ? raw : []
  const out: WorkCriterion[] = []
  for (const r of arr) {
    const n = normalizeCriterion(r)
    if (n) out.push(n)
  }
  return out
}

/** 校验开单输入；返回空串 = 通过，非空 = 给人看的原因（不改输入、不落盘） */
export function validateWorkOrder(input: {
  decisionIds?: string[]
  title?: string
  deliverable?: string
  criteria?: any[]
}): string {
  const ids = (input.decisionIds || []).map((x) => String(x).trim()).filter(Boolean)
  if (!ids.length) return '至少选一条决策'
  const title = String(input.title || '').trim()
  if (title.length < 2) return '标题太短（至少 2 个字）'
  const deliverable = String(input.deliverable || '').trim()
  if (!deliverable) return '交付物不能为空：一句话说清做完什么样'
  if (/^(待定|tbd|todo|同上|略|无)$/i.test(deliverable)) return '交付物还是占位词，写清楚做完什么样'
  // 2026-11-29（暮雨批 A）：判据**不再卡在开单这一步**。
  //   人只负责"要做什么"；一条机器判据是执行 agent 开工前必须交的（开工拷问第 3 问）。
  //   空判据照样能开单：卡上落「## 验收判据（待补）」，空着这条进不了「进行中」。
  //   原来的做法是把 S3 的闸压在开单上 → 人写不出判据就得先派 AI 起草（十几分钟），
  //   实际结果是"直接放弃开单"（2026-11-29 暮雨截图）。
  return ''
}

/** 生成卡正文；决策行带内容摘要，验收人不用回决策页翻 */
export function buildWorkOrderBody(
  decisions: { id: string; 内容?: string }[],
  input: { deliverable: string; criteria: any[] },
): string {
  const lines: string[] = ['## 决策', '']
  for (const d of decisions) {
    const c = String(d.内容 || '').trim()
    lines.push(`- ${d.id}${c ? '：' + c : ''}`)
  }
  lines.push('', '## 交付物', '', String(input.deliverable || '').trim(), '')
  const crit = normalizeCriteria(input.criteria)
  if (crit.length) {
    lines.push('## 验收判据', '')
    for (const c of crit) lines.push(`- ${c.kind}: ${c.value}`)
  } else {
    // 2026-11-29（A）：开单可以不带判据，但卡上必须看得见"这里缺东西"。
    lines.push('## 验收判据（待补）', '')
    lines.push('开单时没写。执行 agent 进「进行中」前必须补一条 `cmd:` / `file:` / `str:` / `num:` ——')
    lines.push('开工拷问的第 3 问（完成判据）就是它，空着进不去「进行中」。')
  }
  lines.push('', '## 开工拷问', '', '（待执行 agent 按 5 问回答；未答前不能进「进行中」）', '')
  lines.push('## 结果记录', '')
  return lines.join('\n')
}

/** 开单后写进卡里的标题：用户填了就用用户的；没填用第一条决策 */
export function defaultWorkTitle(decisions: { id: string; 内容?: string }[]): string {
  const first = decisions[0]
  if (!first) return '施工单'
  const c = String(first.内容 || '').trim().replace(/\s+/g, ' ')
  return `落地 ${first.id}${c ? '：' + c.slice(0, 40) : ''}`
}
