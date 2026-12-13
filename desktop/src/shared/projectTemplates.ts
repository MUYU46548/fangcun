/**
 * S-03 项目管理模板库（2026-12-13）
 *
 * 照抄点：2026-12-11 竞品图的“从模板创建”五张卡 ——
 * 产品需求全流程 / 市场调研与竞品分析 / 团队知识库 / 项目交付 / Bug 跟踪与测试验收。
 * 第一版只做**项目骨架**（Markdown 节），不做五个新页面；套用写到 `task-data/模板/<项目>/`。
 *
 * 边界：模板只给骨架与提示，不替项目编事实；已存在的文件不覆盖。
 */
export interface ProjectTemplateSection {
  title: string
  /** 写进骨架的提示；空 = 只列节名 */
  prompt: string
}

export interface ProjectTemplate {
  id: string
  name: string
  /** 竞品卡上的一句说明（照抄语义，不照抄设计） */
  summary: string
  sections: ProjectTemplateSection[]
}

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: 'prd',
    name: '产品需求全流程',
    summary: '从需求规划、PRD 到研发测试验收',
    sections: [
      { title: '目标与成功标准', prompt: '一句话目标；什么算成功（尽量可机检）' },
      { title: '用户与场景', prompt: '谁在什么场景下用；不做谁' },
      { title: '需求清单', prompt: 'P0 / P1 / P2 分级；每条写验收线' },
      { title: 'PRD 摘要', prompt: '流程、状态、边界、异常' },
      { title: '方案与取舍', prompt: '候选方案、代价、为什么选这个' },
      { title: '研发拆解', prompt: '模块 / 依赖 / 风险 / 里程碑' },
      { title: '测试与验收', prompt: '用例、回归范围、谁签字' },
      { title: '发布与复盘', prompt: '发布条件、回滚、复盘结论' },
    ],
  },
  {
    id: 'research',
    name: '市场调研与竞品分析',
    summary: '深度调研、竞品拆解、报告评审',
    sections: [
      { title: '调研问题', prompt: '这次到底要回答哪几个问题' },
      { title: '样本与来源', prompt: '样本量、来源、时间窗；哪些没查到' },
      { title: '竞品拆解', prompt: '谁 / 做什么 / 怎么做 / 收费 / 证据' },
      { title: '用户证据', prompt: '访谈、评论、行为数据；原话优先' },
      { title: '结论与建议', prompt: '能下的结论、不能下的结论、下一步' },
      { title: '报告与评审', prompt: '报告路径、评审人、结论是否被采纳' },
    ],
  },
  {
    id: 'knowledge',
    name: '团队知识库',
    summary: '归档经验、经验和 FAQ',
    sections: [
      { title: '分类与索引', prompt: '按主题分；每条一句话索引' },
      { title: '术语表', prompt: '项目内名词；别让新人猜' },
      { title: '经验与踩坑', prompt: '发生过什么、怎么避免、证据在哪' },
      { title: 'FAQ', prompt: '最常被问的 10 个问题' },
      { title: '归档与更新', prompt: '谁维护、多久复核、过期怎么标' },
    ],
  },
  {
    id: 'delivery',
    name: '项目交付',
    summary: '管理客户需求、计划、风险和汇报',
    sections: [
      { title: '客户与范围', prompt: '谁验收、交付什么、明确不做什么' },
      { title: '里程碑与计划', prompt: '每步的日期、负责人、依赖' },
      { title: '风险与依赖', prompt: '风险、触发条件、缓解、谁盯' },
      { title: '周报与沟通', prompt: '频率、对象、模板、留痕位置' },
      { title: '验收与移交', prompt: '验收项、签字人、移交清单' },
      { title: '复盘', prompt: '偏差、原因、下次怎么改' },
    ],
  },
  {
    id: 'bug',
    name: 'Bug 跟踪 / 测试验收',
    summary: '持续跟踪 Bug，统一测试用例和验收结论',
    sections: [
      { title: 'Bug 分级与入口', prompt: 'P0/P1/P2 的口径；从哪里报' },
      { title: '复现步骤', prompt: '环境、步骤、期望、实际、证据' },
      { title: '修复与回归', prompt: '根因、改动、回归范围、谁验' },
      { title: '测试用例', prompt: '正常 / 边界 / 反例；可复跑命令' },
      { title: '验收结论', prompt: '通过 / 驳回 / 遗留；签字人' },
      { title: '发布检查', prompt: '版本、备份、回滚、公告' },
    ],
  },
]

export function getProjectTemplate(id: string): ProjectTemplate | undefined {
  const key = String(id || '').trim()
  return PROJECT_TEMPLATES.find((t) => t.id === key)
}
