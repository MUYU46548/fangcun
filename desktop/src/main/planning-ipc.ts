/**
 * 规划总览 IPC（2026-12-11）—— 新规划页活器官读口与需求/验收/资源/模板写口。
 * 数据解析在 `data/planningOrgans.ts`（纯文件读，可被 Node 直接测）。
 *
 * 2026-12-23：旧规划审批链（planning:overview / approve / reject / 编辑产物 / 软问题复核 /
 * 建当前施工卡）与 v0.2 规划控制面（planning:control*）已物理退场，只留新规划页还在用的入口。
 */
import { guardedHandle } from './guarded-ipc'
import { getPlanningOrgans } from './data/planningOrgans'
import { loadIbis } from './data/ibis'
import { applyProjectTemplate } from './data/projectTemplates'
import { createResourceCalendarSkeleton } from './data/resourceCalendar'
import { addRequirementQuestion, readRequirements, saveRequirementsSections, setRequirementQuestionStatus } from './data/requirements'
import { setCardVerdict, setSliceVerdict } from './data/acceptance'
import { readSpec, saveSpecText, decideSpecProposal, specSummary } from './data/spec'

export function registerPlanningIpcHandlers(): void {
  // 新规划页活器官读口（2026-12-20 · 卡 212dd88b）：判定器 / 资源日历 / 验收 /
  // 项目配置 / 待验收卡 / 绿色决定 —— 不返回旧规划产物与旧控制面。
  guardedHandle('planning:organs', (_event: any, project: string) => {
    return getPlanningOrgans(String(project || ''))
  })
  // 项目硬规范（Spec；2026-12-23）：只有界面（用户）能写；AI 走 MCP spec_propose 提议。
  guardedHandle('spec:read', (_event: any, project: string) => {
    const s = readSpec(String(project || ''))
    return { ...specSummary(String(project || '')), text: s.text }
  })
  guardedHandle('spec:save', (_event: any, project: string, text: string) => {
    return saveSpecText(String(project || ''), String(text || ''))
  })
  guardedHandle('spec:acceptProposal', (_event: any, project: string, proposalId: string) => {
    return decideSpecProposal(String(project || ''), String(proposalId || ''), true)
  })
  guardedHandle('spec:rejectProposal', (_event: any, project: string, proposalId: string) => {
    return decideSpecProposal(String(project || ''), String(proposalId || ''), false)
  })
  // S-01 IBIS 第一版（2026-12-13）：只读议题文件，列表展示；不做图、不在界面里改。
  guardedHandle('ibis:list', (_event: any, project: string) => {
    return loadIbis(String(project || ''))
  })
  // S-03 项目管理模板（2026-12-13）：只写 task-data/模板/<项目>/<模板>.md；已存在不覆盖。
  guardedHandle('template:apply', (_event: any, project: string, templateId: string) => {
    return applyProjectTemplate(String(project || ''), String(templateId || ''))
  })
  // 资源日历（2026-12-15 · 用户拍板新建）：只落空骨架，成员 / 可用时间由用户填。
  guardedHandle('planning:resourceCalendarCreate', (_event: any, project: string) => {
    return createResourceCalendarSkeleton(String(project || ''))
  })
  // 需求写入口（2026-12-15 · 卡 72c9db7d 第四刀）：开工访谈表单 / 加问题 / 改问题状态。
  guardedHandle('requirements:read', (_event: any, project: string) => {
    try {
      return { ok: true, ...readRequirements(String(project || '')) }
    } catch (e: any) {
      return { ok: false, error: String((e && e.message) || e) }
    }
  })
  guardedHandle('requirements:save', (_event: any, project: string, patch: any) => {
    return saveRequirementsSections(String(project || ''), patch || {})
  })
  guardedHandle('requirements:addQuestion', (_event: any, project: string, input: any) => {
    return addRequirementQuestion(String(project || ''), input || {})
  })
  guardedHandle('requirements:setQuestionStatus', (_event: any, project: string, id: string, status: string) => {
    return setRequirementQuestionStatus(String(project || ''), String(id || ''), String(status || ''))
  })
  // 验收页（2026-12-15）：每个切片记 好 / 不好 + 证据。
  guardedHandle('acceptance:setVerdict', (_event: any, project: string, sliceId: string, verdict: string, evidence: string) => {
    return setSliceVerdict(String(project || ''), String(sliceId || ''), String(verdict || '未验') as any, String(evidence || ''))
  })
  // 任务卡验收（2026-12-20 · 新规划页）：待验收卡 / 当前施工卡点好 / 不好 + 证据；
  // 只写 `task-data/验收/<project>.md` 的任务卡节，不写旧规划切片。
  guardedHandle('acceptance:setCardVerdict', (_event: any, project: string, cardId: string, verdict: string, evidence: string) => {
    return setCardVerdict(String(project || ''), String(cardId || ''), String(verdict || '未验') as any, String(evidence || ''))
  })
}
