/**
 * 规划团队（照抄 WorkBuddy「专家团」的团队结构，2026-12-05）
 *
 * 作业来源（本机安装版，逐字读过）：
 *   `C:\Program Files\WorkBuddy\resources\app.asar.unpacked\resources\plugins\workbuddy-builtin\
 *    skills\expert-manager\references\team-spec.md`
 *
 * 它做对的四件事（我们原来的单脑规划没有）：
 *   ① **角色分开**：主理人只编排/汇编，专业产出必须由对应成员自己写（主理人代写 = 红线）；
 *   ② **SOP 分 Phase**：无依赖的并行（产品 / 架构 / 考古），有依赖的串行（风险裁决在 Phase 1 结论之后）；
 *   ③ **信息只经主理人中转**：成员之间不直连，避免互相污染；
 *   ④ **裁决型角色必须给结论**：不能"看情况"。
 *
 * ⚠ 我们不抄的部分：TeamCreate / 花名 / 头像 / 打包 —— 那是 WorkBuddy 的载体。
 *   在 DSH 里对应物是 `subagent`：主理人 spawn 角色，收结论，再汇编。
 */

export interface PlanTeamRole {
  id: string
  name: string
  /** 这个角色只回答什么（越窄越好） */
  job: string
  /** 必须交出的东西 */
  deliver: string
}

/** 四个角色：三个并行取证，一个串行裁决（照 team-spec 的并行/串行原则） */
export const PLAN_TEAM_ROLES: PlanTeamRole[] = [
  {
    id: 'lead',
    name: '主理人（交付总监）',
    job: '只做编排、转交、汇编与最终裁决记录；**不代写任何成员的专业产出**。',
    deliver: '一份汇编：结论 / 逐阶段判据 / 排除项 / 待用户拍板的问题（≤3）。',
  },
  {
    id: 'pm',
    name: '产品经理',
    job: '这次规划替**哪个决定**服务？用户是谁、成功标准是什么、明确不做什么。',
    deliver: '目标一句话 + 成功标准（可观测）+ 不做什么（≥3 条）。',
  },
  {
    id: 'arch',
    name: '架构师',
    job: '读现有实现后给 2–3 个方案与各自代价；每方案写会错条件、可逆性。',
    deliver: '方案表（方案 / 代价 / 会错条件 / 怎么退回）+ 推荐与理由。',
  },
  {
    id: 'archaeologist',
    name: '代码考古（工程师）',
    job: '只回答"现在到底是什么样"：相关文件、上次失败在哪、哪一版是好的、哪些别再测。',
    deliver: '证据清单（路径/卡 id/日志 id）+ 已知坏版本/过时结论 + 基线指针。',
  },
  {
    id: 'risk',
    name: '风险与 QA',
    job: '在 Phase 1 结论之上做裁决：判据能不能机检、失效条件、最小替代、会怎么退化。',
    deliver: '每条判据的机检方式（cmd/str/num/file）+ 会错条件（≥2 条）+ 失效条件。',
  },
]

export interface PlanTeamPhase {
  title: string
  /** parallel = 同一轮 spawn 多个；serial = 等上一 Phase 全部回传 */
  mode: 'parallel' | 'serial'
  roles: string[]
}

export const PLAN_TEAM_SOP: PlanTeamPhase[] = [
  { title: 'Phase 1 · 取证（并行）', mode: 'parallel', roles: ['pm', 'arch', 'archaeologist'] },
  { title: 'Phase 2 · 裁决（串行，拿 Phase 1 原文）', mode: 'serial', roles: ['risk'] },
  { title: 'Phase 3 · 汇编（主理人）', mode: 'serial', roles: ['lead'] },
]

/** 协作铁律（对应 team-spec 的 5 条红线，换成 DSH 的说法） */
export const PLAN_TEAM_RULES = [
  '主理人不许自己模拟成员发言、也不许代写成员产出；成员的产出必须由成员自己交。',
  'Phase 1 三个角色互不直连，所有信息经主理人中转；不要把三个角色的内容塞进一个 prompt。',
  'Phase 2 的输入是 Phase 1 的**原文**，不是主理人的摘要。',
  '裁决型角色（风险与 QA）必须给明确结论，不许"看情况 / 都行"。',
  '阶段顺序不许跳；主理人只负责编排、转交、汇编。',
]

/** 交给 DSH 的规划任务书里插这一段（纯文本，供 agent 在会话里 spawn 角色） */
export function buildPlanTeamBrief(): string {
  const roles = PLAN_TEAM_ROLES.map((r) => `- **${r.name}**（${r.id}）：${r.job}\n  交出：${r.deliver}`).join('\n')
  const phases = PLAN_TEAM_SOP.map((p) => `- ${p.title}：${p.roles.join(' + ')}`).join('\n')
  return [
    '## 规划团队（照 WorkBuddy 专家团：角色分开 + SOP）',
    '',
    '本次规划不要一个脑子从头想到尾。按下面的团队与顺序做（在 DSH 里用 `subagent`：',
    '主理人先 spawn Phase 1 的三个角色，收齐原文后 spawn 风险角色，最后主理人自己汇编）：',
    '',
    roles,
    '',
    '### SOP（分 Phase，不许跳）',
    phases,
    '',
    '### 铁律（违反 = 这次规划无效）',
    ...PLAN_TEAM_RULES.map((r) => `- ${r}`),
    '',
    '### 汇编产物（缺一不算交差）',
    '- 结论与推荐（一句话）',
    '- 逐阶段：技术方案 / 照抄点（`| 项 | 来源 | 原文 |`）/ 可机检判据（`cmd:` `str:` `num:` `file:`）',
    '- 排除项（这次不做什么 + 为什么）',
    '- 待用户拍板的问题（≤3）',
    '- `## 方案拷问` 六答（证据 / 会错条件 / 更小替代 / 失效条件 / 谁用 / 可逆）',
  ].join('\n')
}
