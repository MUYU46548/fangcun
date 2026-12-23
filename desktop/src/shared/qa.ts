/**
 * 方寸“项目问答”记录形状（2026-12-23）。
 *
 * 用户签收的筹划 `sh-20261222-5veoec` 定下：
 *   · 在项目页“问答”区提问，一个问题一张卡，提交即可离开；
 *   · 后台 DSH agent 读真实代码 / 仓库 / 测试 / 会话后，把答案与证据写回同一张卡；
 *   · 答案标“新”，证据可点开原文；落盘，关窗重开还在；
 *   · 状态：在查 / 有答案 / 查不了 / 没查完（可重查）。
 *
 * 方寸主进程与 DSH 插件共用这一个 JSON 形状：
 *   `<数据根>/qa/<id>.json`
 * 两边各写各的字段（主进程：seen / close；插件：answer / evidence / status），
 * 每次读-改-写只覆盖自己的字段，避免把对方刚写的答案冲掉。
 */

export const QA_VERSION = 1

export const QA_STATUSES = ['在查', '有答案', '查不了', '没查完'] as const
export type QaStatus = (typeof QA_STATUSES)[number]

export const QA_STATUS_TIP: Record<QaStatus, string> = {
  在查: '后台 agent 正在读代码 / 测试 / 会话',
  有答案: '答案已经写回；点开看证据',
  查不了: '查过了，但真实产物里找不到能回答的证据',
  没查完: '没查完；可以点“重新查”再交给后台 agent',
}

export interface QaEvidence {
  /** file / commit / cmd / session / test … 可选；界面按它显示小标签 */
  kind?: string
  /** 证据标题（没有就显示 path / commit） */
  label?: string
  /** 文件路径（相对项目仓库根；界面据此点开原文） */
  path?: string
  /** 行号或行范围，例如 "12" / "12-30" */
  lines?: string
  /** 原文摘录（不可点开时的文字证据） */
  quote?: string
  /** 提交号（只作文字证据） */
  commit?: string
  /** 跑过的命令（只作文字证据） */
  cmd?: string
  /** 补充说明 */
  note?: string
}

export interface QaRecord {
  version: number
  id: string
  project: string
  question: string
  status: QaStatus
  answer: string
  evidence: QaEvidence[]
  /** 查不了 / 没查完时给人看的原因 */
  error: string
  /** 答案是否还没被用户看过（“新”标记） */
  isNew: boolean
  /** 用户关闭/收起（保留记录，不删除） */
  closed: boolean
  createdAt: string
  updatedAt: string
  dispatchedAt: string
  answeredAt: string
  seenAt: string
  sessionId: string
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
}

export function isQaStatus(v: unknown): v is QaStatus {
  return (QA_STATUSES as readonly string[]).includes(String(v))
}

export function normalizeQaEvidence(raw: any): QaEvidence | null {
  if (!raw) return null
  if (typeof raw === 'string') {
    const quote = raw.trim()
    return quote ? { kind: 'quote', quote } : null
  }
  if (typeof raw !== 'object') return null
  const path = asString(raw.path).trim()
  let lines = asString(raw.lines).trim()
  // 允许写成 `src/x.ts:12-30`：把行号从路径尾巴拆出来，界面仍能点开原文件
  let cleanPath = path
  if (cleanPath) {
    const m = /^(.*?):(\d+(?:\s*[-–]\s*\d+)?)$/.exec(cleanPath)
    if (m && !lines) {
      cleanPath = m[1]
      lines = m[2].replace(/\s+/g, '')
    }
  }
  const quote = asString(raw.quote).trim()
  const commit = asString(raw.commit).trim()
  const cmd = asString(raw.cmd).trim()
  const label = asString(raw.label).trim()
  const kind = asString(raw.kind).trim()
  const note = asString(raw.note).trim()
  if (!cleanPath && !quote && !commit && !cmd && !note) return null
  return {
    ...(kind ? { kind } : {}),
    ...(label ? { label } : {}),
    ...(cleanPath ? { path: cleanPath.replace(/\\/g, '/') } : {}),
    ...(lines ? { lines } : {}),
    ...(quote ? { quote } : {}),
    ...(commit ? { commit } : {}),
    ...(cmd ? { cmd } : {}),
    ...(note ? { note } : {}),
  }
}

export function normalizeQaRecord(raw: any, fallbackId = ''): QaRecord {
  const r = raw && typeof raw === 'object' ? raw : {}
  const status = isQaStatus(r.status) ? r.status : '在查'
  const created = asString(r.createdAt) || new Date().toISOString()
  const evidence = (Array.isArray(r.evidence) ? r.evidence : [])
    .map(normalizeQaEvidence)
    .filter((x: QaEvidence | null): x is QaEvidence => !!x)
  return {
    version: Number(r.version) || QA_VERSION,
    id: asString(r.id).trim() || fallbackId,
    project: asString(r.project).trim(),
    question: asString(r.question).trim(),
    status,
    answer: asString(r.answer),
    evidence,
    error: asString(r.error),
    isNew: r.isNew === true,
    closed: r.closed === true,
    createdAt: created,
    updatedAt: asString(r.updatedAt) || created,
    dispatchedAt: asString(r.dispatchedAt),
    answeredAt: asString(r.answeredAt),
    seenAt: asString(r.seenAt),
    sessionId: asString(r.sessionId),
  }
}
