/**
 * 规划总览 IPC（2026-12-11）—— 只读一条通道。
 * 数据解析在 `data/planning.ts`（纯文件读，可被 Node 直接测）。
 */
import { guardedHandle } from './guarded-ipc'
import {
  approvePlanningArtifact, approveSoftQuestions, createCurrentTask, getPlanningOverview, getPlanningSummaries,
  getPlanningOrgans, readPlanningArtifact, rejectPlanningArtifact, savePlanningArtifact, withdrawPlanningApproval,
} from './data/planning'
import { loadIbis } from './data/ibis'
import { applyProjectTemplate } from './data/projectTemplates'
import { createResourceCalendarSkeleton } from './data/resourceCalendar'
import { addRequirementQuestion, readRequirements, saveRequirementsSections, setRequirementQuestionStatus } from './data/requirements'
import { setCardVerdict, setSliceVerdict } from './data/acceptance'
import {
  answerPlanningWant,
  confirmPlanningControlSession,
  editPlanningBriefRow,
  exportPlanningControlSession,
  getPlanningControlState,
  resumePlanningControlSession,
} from './data/planningSessions'
import { writePlanningControlWake } from './services/planningControlWake'

/** 下一步是“需要 DSH 在已有规划会话里开下一回合”的动作（与 openNextPlanningRound 同口径） */
const CONTROL_OPEN_ACTIONS = new Set(['refresh_pack', 'plan_round', 'gate_round', 'delivery'])

export function registerPlanningIpcHandlers(): void {
  guardedHandle('planning:overview', (_event: any, project: string) => {
    return getPlanningOverview(String(project || ''))
  })
  // 顶部“规划”页：一次拿所有项目的计数（共用一次 listDecks / 已排除读取）
  guardedHandle('planning:overviewAll', (_event: any, projects: string[]) => {
    return getPlanningSummaries(Array.isArray(projects) ? projects : [])
  })
  // 新规划页活器官读口（2026-12-20 · 卡 212dd88b）：判定器 / 资源日历 / 验收 /
  // 项目配置 / 待验收卡 / 绿色决定 —— 不返回旧规划产物与旧控制面。
  guardedHandle('planning:organs', (_event: any, project: string) => {
    return getPlanningOrgans(String(project || ''))
  })
  // 用户点“批准规划”：只写批准标记；不改规划正文
  guardedHandle('planning:approve', (_event: any, project: string) => {
    return approvePlanningArtifact(String(project || ''))
  })
  // 2026-12-16（用户：批准后看不到全文、也没撤回按钮）：撤回批准只去掉批准行，回到待批准。
  guardedHandle('planning:withdraw', (_event: any, project: string) => {
    return withdrawPlanningApproval(String(project || ''))
  })
  // 2026-12-16（用户：规划产物没有否决、不能改，只能批准）：用户对规划文档有编辑与否决权。
  guardedHandle('planning:readArtifact', (_event: any, project: string) => {
    return readPlanningArtifact(String(project || ''))
  })
  guardedHandle('planning:saveArtifact', (_event: any, project: string, text: string) => {
    return savePlanningArtifact(String(project || ''), String(text ?? ''))
  })
  guardedHandle('planning:reject', (_event: any, project: string, reason: string) => {
    return rejectPlanningArtifact(String(project || ''), String(reason || ''))
  })
  // 执行链（2026-12-15 · 卡 7703adbd）：批准后从规划产物“## 下一步”长出一张当前施工卡。
  // 只在数据层判定（未批准 / 没有下一步 / 已有未结卡 → 明确拒绝或原样返回），界面不自己判。
  guardedHandle('planning:currentTaskCreate', (_event: any, project: string) => {
    return createCurrentTask(String(project || ''))
  })
  // 用户点“标记模型题已复核”：只改 soft.json 的 reviewed，不改题目（B1）
  guardedHandle('planning:approveSoft', (_event: any, project: string) => {
    return approveSoftQuestions(String(project || ''))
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
  // 2026-12-19 晚：需求开工访谈是规划与问卷的根，旧规划页退场时必须有自己的读口留在规划页。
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

  // 规划控制面 v0.2（2026-12-19 · 第三刀最小控制台）：只读状态 + 用户动作口。
  // 用户动作只在方寸界面由人点击触发；不从 MCP 暴露给模型（DSH 插件里另有自己的用户命令入口）。
  guardedHandle('planning:controlState', (_event: any, project: string) => {
    return getPlanningControlState(String(project || ''))
  })
  guardedHandle('planning:controlEdit', (_event: any, project: string, op: any) => {
    return editPlanningBriefRow(String(project || ''), op && typeof op === 'object' ? op : {})
  })
  guardedHandle('planning:controlConfirm', (_event: any, project: string) => {
    return confirmPlanningControlSession(String(project || ''))
  })
  guardedHandle('planning:controlResume', (_event: any, project: string) => {
    return resumePlanningControlSession(String(project || ''))
  })
  guardedHandle('planning:controlExport', (_event: any, project: string) => {
    return exportPlanningControlSession(String(project || ''))
  })
  // 2026-12-19（用户：永不敲命令，只点按钮）：控制台自己回答“想要什么”；
  // 回答后若方寸下一步需要 DSH 再跑一回合，方寸只写一份签名控制信号，插件消费后开下一回合。
  guardedHandle('planning:controlAnswer', (_event: any, project: string, rowId: string, answer: string) => {
    const pid = String(project || '').trim()
    const r = answerPlanningWant(pid, String(rowId || ''), String(answer === undefined || answer === null ? '' : answer))
    if (!r || r.ok !== true) return r
    if (r.nextAction && CONTROL_OPEN_ACTIONS.has(String(r.nextAction))) {
      const w = writePlanningControlWake(pid, { resume: true })
      return {
        ...r,
        wake: w.ok ? { ok: true, at: w.at || '' } : { ok: false, error: w.error || '继续规划信号没写成' },
      }
    }
    return r
  })
  // 用户点“继续规划”：不新建会话、不吃派单冷却；只写一份 control-*.md 让插件在当前规划会话里开下一回合。
  guardedHandle('planning:controlContinue', (_event: any, project: string, opts?: any) => {
    const pid = String(project || '').trim()
    const state = getPlanningControlState(pid)
    if (!state || state.ok !== true) return { ok: false, error: (state && state.error) || '读不到规划控制面' }
    if (!state.exists) return { ok: false, error: '还没有规划会话，先点“开始规划”' }
    const action = String(state.nextAction || '')
    if (!CONTROL_OPEN_ACTIONS.has(action)) {
      return {
        ok: false,
        error: '当前下一步不需要 DSH 开回合（' + (action || '未知') + '）',
        nextAction: action,
      }
    }
    const w = writePlanningControlWake(pid, {
      resume: true,
      focus: opts && opts.focus ? String(opts.focus) : '',
    })
    if (!w.ok) return { ok: false, error: w.error || '写继续规划信号失败' }
    return { ok: true, path: w.path || '', at: w.at || '', nextAction: action }
  })
}
