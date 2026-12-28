/**
 * 规划答卷 → 任务卡（用户点“转任务卡”才走这里；绝不自动派活）。
 *
 * 粒度：一步一张卡（2026-12-28 第一刀自决；筹划 open 项尚无定论）。
 * 卡带答卷来源、这一步改什么、判据与答卷证据；生成后只落 `待办`，不写派单文件、不开 DSH 会话。
 */
import * as tasksData from '../data/tasks'
import {
  readPlanAnswerRecord,
  writePlanAnswerRecord,
} from '../data/planAnswer'
import type { PlanAnswerRecord } from '../../shared/planAnswer'

function evidenceLines(rec: PlanAnswerRecord): string[] {
  const out: string[] = []
  for (const d of rec.diagnosis) {
    for (const ev of d.evidence) {
      const bits: string[] = []
      if (ev.label) bits.push(ev.label)
      if (ev.path) bits.push(ev.path + (ev.lines ? ':' + ev.lines : ''))
      if (ev.quote) bits.push('“' + ev.quote + '”')
      if (ev.note) bits.push(ev.note)
      if (bits.length) out.push(`- ${d.issue}：${bits.join(' · ')}`)
    }
  }
  return out
}

export function convertPlanAnswerToTasks(idRaw: string): {
  ok: boolean
  taskIds?: string[]
  created?: number
  record?: PlanAnswerRecord
  error?: string
} {
  const r = readPlanAnswerRecord(idRaw)
  if (!r.ok) return { ok: false, error: r.error || '读不到这份规划答卷' }
  if (!r.exists || !r.record) return { ok: false, error: '没有这份规划答卷（可能被删了）' }
  const rec = r.record
  if (rec.status !== 'signed') return { ok: false, error: '先签收这份答卷，再转任务卡' }
  if (rec.convertedTaskIds.length) {
    return { ok: true, taskIds: rec.convertedTaskIds.slice(), created: 0, record: rec }
  }
  if (!rec.steps.length) return { ok: false, error: '这份答卷没有写分步改法（steps），无从转卡' }

  const ev = evidenceLines(rec)
  const taskIds: string[] = []
  let created = 0
  try {
    for (const [i, step] of rec.steps.entries()) {
      const title = `规划答卷 · ${step.title}`.slice(0, 120)
      const body = [
        '## 来源',
        `规划答卷 \`${rec.id}\`：${rec.question}`,
        `答卷文件：task-data/规划答卷/${rec.id}.json`,
        `第 ${i + 1} / ${rec.steps.length} 步（由用户从已签收的答卷转卡；绝不自动派活）。`,
        '',
        '## 这一步改什么',
        step.detail || '（答卷没写这一步的细节）',
        '',
        '## 怎么算做完（判据）',
        step.criteria || '（答卷没写判据；开工前请补一条 cmd: / file: / str: / num: 判据）',
        ...(ev.length ? ['', '## 证据（来自答卷）', ...ev] : []),
        '',
        '> 这份卡来自已签收的规划答卷；不要替用户完成或驳回。',
      ].join('\n')
      const task = tasksData.createTask({
        title,
        project: rec.project,
        status: '待办',
        priority: '中',
        tags: ['规划答卷'],
        body,
        waitingOn: '无',
      })
      taskIds.push(task.id)
      created += 1
      // 每建一张就记一笔：中途失败后重试不会重复建卡
      rec.convertedTaskIds = [...taskIds]
      rec.updatedAt = new Date().toISOString()
      const w = writePlanAnswerRecord(rec)
      if (!w.ok) return { ok: false, taskIds, created, error: w.error || '卡建了但答卷转卡记录没写进去' }
    }
  } catch (e: any) {
    rec.convertedTaskIds = [...taskIds]
    rec.updatedAt = new Date().toISOString()
    writePlanAnswerRecord(rec)
    return { ok: false, taskIds, created, error: '转任务卡中断：' + String((e && e.message) || e) }
  }
  return { ok: true, taskIds, created, record: rec }
}
