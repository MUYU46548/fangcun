/**
 * “在等谁”的纯口径（2026-12-25 · 筹划 sh-20261223-20lqur）。
 *
 * 新建卡必须回答一次“在等谁”：
 *   · 写“无” = 显式答案，卡上不显示角标，详情里是“无”不是“未填”；
 *   · 写等某张任务卡 → 落卡的 `阻塞` 字段；
 *   · 写等项目 / 外部 / 人 → 落 flags.yaml 的 waiting 旗（沿用既有 flags）。
 *
 * 这里只做字符串解析与归类，不碰磁盘。取数（任务表 / 项目表 / 写回）在
 * `main/services/blockerWait.ts`。界面与主进程共用这一份口径，避免两处各写一遍。
 */
import { classifyBlockerTarget, type BlockerProjectRef } from './blockerBrief'

/** 新建卡回答“无”时落进 `在等谁` 的显式值 */
export const WAITING_NONE = '无'
/** 无项目派单的账桶 / 冷却桶 id（与 DSH 默认工作区对应） */
export const NO_PROJECT_ID = '无项目'

export interface WaitingTaskRef {
  id: string
  title?: string
  status?: string
}

export interface WaitingEntry {
  kind: 'task' | 'flag'
  /** 等的是任务卡时有值 */
  taskId?: string
  /** 等的是项目 / 外部 / 人时有值（规范写法：项目:X / 外部:X / 人:X） */
  target?: string
  targetKind?: '项目' | '外部' | '人'
  /** 用户 / AI 原来写的那一段（带出处时用） */
  raw: string
}

export interface WaitingParseResult {
  ok: boolean
  /** none = 显式回答“无”；waiting = 有在等谁；空串 = 解析失败 */
  explicit: 'none' | 'waiting' | ''
  raw: string
  entries: WaitingEntry[]
  error?: string
}

const CLOSED_STATUS = new Set(['完成', '驳回', '已取消'])
const NONE_RE = /^(?:无|没有|无阻塞|无在等|不等待|不等|none|no|n\/a)$/i
const PREFIX_RE = /^(任务|卡|task|项目|外部|人)\s*[:：]\s*(.*)$/i

function clean(raw: unknown): string {
  return String(raw ?? '').replace(/\r\n?/g, '\n').trim()
}

function splitParts(raw: string): string[] {
  const first = raw.split(/[\n；;]+/).map((x) => x.trim()).filter(Boolean)
  const out: string[] = []
  for (const p of first) {
    const pieces = p.split(/[，,]+/).map((x) => x.trim()).filter(Boolean)
    if (pieces.length > 1) out.push(...pieces)
    else out.push(p)
  }
  return out
}

function stripLead(part: string): string {
  return part.replace(/^(?:等待|在等|等)\s*[:：]?\s*/, '').trim()
}

function findTask(tasks: WaitingTaskRef[], id: string): WaitingTaskRef | null {
  const want = String(id || '').trim()
  if (!want) return null
  return tasks.find((t) => t && String(t.id || '').trim() === want) || null
}

function findProject(projects: BlockerProjectRef[], needle: string): BlockerProjectRef | null {
  const want = String(needle || '').trim()
  if (!want) return null
  const lower = want.toLowerCase()
  const byId = projects.find((p) => p && String(p.id || '').trim().toLowerCase() === lower)
  if (byId) return byId
  return projects.find((p) => p && String(p.name || '').trim() === want) || null
}

/**
 * 解析“在等谁”。`tasks` 传活跃任务（含归档也行，终态会被拒）；`projects` 传 registry。
 * 规则：空 = 拒；单写“无” = 显式无；其余必须能归到任务卡 / 项目 / 外部 / 人。
 */
export function parseWaitingAnswer(
  input: unknown,
  ctx: { tasks?: WaitingTaskRef[]; projects?: BlockerProjectRef[] } = {},
): WaitingParseResult {
  const raw = clean(input)
  if (!raw) {
    return {
      ok: false,
      explicit: '',
      raw,
      entries: [],
      error: '必须回答在等谁：写“无”表示不等任何东西；有就写等某张任务卡（卡 id 或 任务:<id>）或 项目:<id或名> / 外部:<说明> / 人:<名字>；多条用“；”隔开。不写会被拒收。',
    }
  }
  if (NONE_RE.test(raw.replace(/^[“”"'`]+|[“”"'`]+$/g, '').trim())) {
    return { ok: true, explicit: 'none', raw: WAITING_NONE, entries: [] }
  }

  const tasks = Array.isArray(ctx.tasks) ? ctx.tasks : []
  const projects = Array.isArray(ctx.projects) ? ctx.projects : []
  const entries: WaitingEntry[] = []
  const seen = new Set<string>()
  const push = (e: WaitingEntry): void => {
    const key = e.kind === 'task' ? `task:${e.taskId}` : `flag:${e.target}`
    if (seen.has(key)) return
    seen.add(key)
    entries.push(e)
  }

  for (const rawPart of splitParts(raw)) {
    const part = stripLead(rawPart)
    if (!part) continue
    if (NONE_RE.test(part.replace(/^[“”"'`]+|[“”"'`]+$/g, '').trim())) {
      return {
        ok: false,
        explicit: '',
        raw,
        entries: [],
        error: '“无”不能和别的在等谁写在一起：不等任何东西就只写“无”；有在等谁就把“无”去掉。',
      }
    }

    const m = PREFIX_RE.exec(part)
    if (m) {
      const key = String(m[1] || '').toLowerCase()
      const name = String(m[2] || '').trim()
      if (!name) {
        return { ok: false, explicit: '', raw, entries: [], error: `“${rawPart}”后面没写在等谁（缺名字或卡 id）` }
      }
      if (key === '任务' || key === '卡' || key === 'task') {
        const hit = findTask(tasks, name)
        if (!hit) return { ok: false, explicit: '', raw, entries: [], error: `找不到任务卡“${name}”：等具体任务卡请写存在的卡 id` }
        if (CLOSED_STATUS.has(String(hit.status || ''))) {
          return { ok: false, explicit: '', raw, entries: [], error: `任务卡“${name}”已经${String(hit.status)}，不算在等它` }
        }
        push({ kind: 'task', taskId: String(hit.id), raw: rawPart })
        continue
      }
      if (key === '项目') {
        const hit = findProject(projects, name)
        if (!hit) return { ok: false, explicit: '', raw, entries: [], error: `没登记过项目“${name}”：等项目请写登记过的项目 id 或名字` }
        const canonical = `项目:${String(hit.name || hit.id)}`
        push({ kind: 'flag', target: canonical, targetKind: '项目', raw: rawPart })
        continue
      }
      if (key === '外部') {
        push({ kind: 'flag', target: `外部:${name}`, targetKind: '外部', raw: rawPart })
        continue
      }
      if (key === '人') {
        push({ kind: 'flag', target: `人:${name}`, targetKind: '人', raw: rawPart })
        continue
      }
    }

    // 不带前缀：先认任务卡 id，再认登记项目，认不出按外部（与 classifyBlockerTarget 同一口径）
    const taskHit = findTask(tasks, part)
    if (taskHit) {
      if (CLOSED_STATUS.has(String(taskHit.status || ''))) {
        return { ok: false, explicit: '', raw, entries: [], error: `任务卡“${part}”已经${String(taskHit.status)}，不算在等它` }
      }
      push({ kind: 'task', taskId: String(taskHit.id), raw: rawPart })
      continue
    }
    const projHit = findProject(projects, part)
    if (projHit) {
      push({ kind: 'flag', target: `项目:${String(projHit.name || projHit.id)}`, targetKind: '项目', raw: rawPart })
      continue
    }
    const classified = classifyBlockerTarget(part, projects)
    if (classified.kind === '项目' && classified.projectId) {
      push({ kind: 'flag', target: `项目:${classified.name}`, targetKind: '项目', raw: rawPart })
    } else {
      push({ kind: 'flag', target: `外部:${part}`, targetKind: '外部', raw: rawPart })
    }
  }

  if (!entries.length) {
    return { ok: false, explicit: '', raw, entries: [], error: '没认出在等谁：写“无”或写 任务:<id> / 项目:<id或名> / 外部:<说明> / 人:<名字>' }
  }
  return { ok: true, explicit: 'waiting', raw, entries }
}

/** 归一后写进卡 `在等谁` 字段的值：显式“无”或原始答案（去首尾空白） */
export function waitingFieldValue(parsed: WaitingParseResult): string {
  if (!parsed.ok) return ''
  return parsed.explicit === 'none' ? WAITING_NONE : parsed.raw
}

/** 卡片 `阻塞` 字段去重、去空后的 id 列表 */
export function normalizeBlockerIds(input: unknown): string[] {
  const list = Array.isArray(input) ? input : (typeof input === 'string' && input.trim() ? input.split(/[，,；;\s]+/) : [])
  const out: string[] = []
  for (const x of list) {
    const id = String(x ?? '').trim()
    if (id && !out.includes(id)) out.push(id)
  }
  return out
}
