/**
 * 项目模板（2026-12-15 · 卡 299b3560 改版）
 *
 * 用户 2026-12-15 拍板：
 *   · 模板 = 项目级配置，不是一份没人读的静态文档；
 *   · 工作规则、技能是方寸这一侧的配置；连接器、专家归 DSH，方寸不硬造脚手架；
 *   · 选“市场调研与竞品分析”时，预置 competitors 并生成采集任务单。
 *
 * 五套名称与说明逐字对 `docs/参考/2026-12-11-项目管理模板竞品.png`；
 * 不写自拟章节（旧版的 sections 已删）。
 */
export interface ProjectTemplateCompetitor {
  name: string
  url: string
  focus: string
}

export interface ProjectTemplate {
  id: string
  name: string
  /** 竞品卡上的一句说明（与参考图逐字一致） */
  summary: string
  /** 给 AI 的工作规则：写进项目配置，所有派单任务书都会带 */
  workRules: string[]
  /** 预置技能（方寸 skills/ 里的技能 id） */
  skills: string[]
  /** 只有市场调研模板：预置竞品槽位（待填，不替用户编真实竞品名） */
  competitors?: ProjectTemplateCompetitor[]
}

/** 连接器与专家归 DSH 的统一口径；写进配置与派单，不在方寸侧造空壳。 */
export const PROJECT_TEMPLATE_DSH_NOTE =
  '连接器与专家归 DSH：方寸不预置、不做侵入性脚手架；后续如需调整由方寸插件轻量完成。'

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'prd',
    name: '产品需求全流程',
    summary: '从需求规划、PRD 到研发测试验收',
    workRules: [
      '先写清成功标准与验收线再开工；没有验收线的需求不进入施工。',
      '需求变更先回写 task-data/需求/<项目>.md，并标明来源与日期。',
      '每个交付物切片至少 1 条机检 + 1 条人检。',
    ],
    skills: ['fangcun-bridge'],
  },
  {
    id: 'research',
    name: '市场调研与竞品分析',
    summary: '深度调研、竞品拆解、报告评审',
    workRules: [
      '结论必须带出处与采集日期；区分事实、推断与未查到。',
      '竞品采集结果回填 task-data/competitors/<项目>/，不写进项目仓库。',
      '竞品先登记在 registry.yaml 的 competitors 段，再生成采集任务单。',
    ],
    skills: ['fangcun-bridge'],
    competitors: [
      { name: '竞品 A（待填）', url: '', focus: '直接竞品：核心功能、定价与目标用户' },
      { name: '竞品 B（待填）', url: '', focus: '间接竞品 / 替代方案：用户为什么会选它' },
    ],
  },
  {
    id: 'knowledge',
    name: '团队知识库',
    summary: '持续沉淀 SOP、经验和 FAQ',
    workRules: [
      '每条经验写清发生过什么、证据在哪、以后怎么避免。',
      '过期内容标日期与状态，不删除原文。',
    ],
    skills: ['fangcun-bridge'],
  },
  {
    id: 'delivery',
    name: '项目交付',
    summary: '管理客户需求、计划、风险和周报',
    workRules: [
      '每个交付切片必须有验收人与证据；风险写依据、传导路径、先处理。',
      '客户需求变化先改范围与验收，再改排期。',
    ],
    skills: ['fangcun-bridge'],
  },
  {
    id: 'bug',
    name: 'Bug 跟踪/测试验收',
    summary: '持续跟踪 Bug，统一测试用例和验收结论',
    workRules: [
      '先复现再修；修复必须带回归范围与验证结果。',
      '验收结论分通过 / 驳回 / 遗留，并写清证据。',
    ],
    skills: ['fangcun-bridge'],
  },
]

export function getProjectTemplate(id: string): ProjectTemplate | undefined {
  const key = String(id || '').trim()
  return PROJECT_TEMPLATES.find((t) => t.id === key)
}
