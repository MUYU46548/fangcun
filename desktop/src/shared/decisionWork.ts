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
  none: '未开工',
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
  const linked = (cards || []).filter((c) => extractDecisionIds(String(c.body || '')).includes(d.id))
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
  const criteria = normalizeCriteria(input.criteria)
  if (!criteria.length) return '至少一条验收判据（cmd: / file: / str: / num:）'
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
  lines.push('## 验收判据', '')
  for (const c of normalizeCriteria(input.criteria)) lines.push(`- ${c.kind}: ${c.value}`)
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
