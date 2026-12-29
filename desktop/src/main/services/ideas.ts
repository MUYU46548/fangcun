/**
 * Fangcun Desktop — Ideas Service（想法，2026-12-23 按用户签收的筹划重做）
 *
 * 用户签收的筹划 `sh-20261222-5veoec` 定下：
 *   · 一级“想法”页：顶部速记 + 全局列表；状态 刚记下 / 筹划中 / 有稿待签收 / 丢弃；
 *   · 每条想法可发起一次筹划（在 DSH 筹划面板答到“行了”才出稿）；
 *   · 出稿（说明+一眼表）自动回写到这条想法，状态“有稿待签收”，由用户在方寸签收；
 *   · 不自动立项、不建卡、不自动派活。
 *
 * 所以这里只做两件事：想法自己的记录 + 与筹划记录的关联（shapeId）。
 * 出稿由 DSH 插件写进 `task-data/筹划/<id>.json`；方寸读的时候按筹划状态把想法推进到
 * “有稿待签收 / 已签收”，不另存第二份稿。
 *
 * ⚠ 落盘位置仍是 `<数据根>/ideas/index.json`（与旧版同一份文件，旧数据不删）。
 *   旧四态映射：新记 → 刚记下；已立项 → 已签收；已搁置 / 已否决 → 丢弃。
 */
import * as fs from 'fs'
import * as path from 'path'
import { getDataDir, atomicWrite, parseRegistry } from '../data'
import { createShapeRecord, readShapeRecord, signShapeRecord } from '../data/shapePlanning'
import * as appLog from './appLog'

/** 状态唯一来源。界面筛选 / 分组都按这个数组走。 */
export const IDEA_STATUSES = ['刚记下', '筹划中', '有稿待签收', '已签收', '丢弃'] as const
export type IdeaStatus = (typeof IDEA_STATUSES)[number]

/** 筹划还没出稿 / 已出稿 / 已签收（用来给列表分组） */
export const IDEA_ACTIVE: readonly IdeaStatus[] = ['刚记下', '筹划中', '有稿待签收']
export const IDEA_CLOSED: readonly IdeaStatus[] = ['已签收', '丢弃']

export interface Idea {
  id: string
  /** 念头本身（唯一必填，允许换行） */
  text: string
  note: string
  status: IdeaStatus
  /** 可选标项目（空 = 不归属任何项目） */
  project: string
  /** 发起筹划后链接的筹划记录 id（真相在 task-data/筹划/<id>.json） */
  shapeId: string
  createdAt: string
  updatedAt: string
  signedAt: string
  discardedAt: string
  /** 上一次派筹划失败的原因（成功时清空）；界面用它说“还没发出去” */
  planError: string
}

export const IDEA_TEXT_MIN = 1000
export const IDEA_TEXT_DEFAULT = 10000
export const IDEA_TEXT_HARD_MAX = 20000

function clampIdeaLimit(n: number): number {
  if (!Number.isFinite(n)) return IDEA_TEXT_DEFAULT
  return Math.min(IDEA_TEXT_HARD_MAX, Math.max(IDEA_TEXT_MIN, Math.floor(n)))
}

/** 当前生效的长度上限（每次现读 prefs，改了立刻生效）。 */
export function ideaTextLimit(): number {
  let raw: unknown = undefined
  try {
    // 延迟 require：让本模块能脱离 electron 单测（prefs 依赖 app.getPath）
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    raw = require('./prefs').getPref('fc_idea_max_chars')
  } catch {
    return IDEA_TEXT_DEFAULT
  }
  if (raw === undefined || raw === null || raw === '') return IDEA_TEXT_DEFAULT
  if (typeof raw === 'number') return Number.isFinite(raw) ? clampIdeaLimit(raw) : IDEA_TEXT_DEFAULT
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (!s) return IDEA_TEXT_DEFAULT
    const n = Number(s)
    return Number.isFinite(n) ? clampIdeaLimit(n) : IDEA_TEXT_DEFAULT
  }
  return IDEA_TEXT_DEFAULT
}

function getIdeasPath(): string {
  const dir = path.join(getDataDir(), 'ideas')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, 'index.json')
}

export function isIdeaStatus(v: unknown): v is IdeaStatus {
  return (IDEA_STATUSES as readonly string[]).includes(String(v))
}

/** 旧四态 → 新五态。只用于读旧文件，不写回旧字段名。 */
function mapLegacyStatus(raw: string): IdeaStatus {
  if (isIdeaStatus(raw)) return raw
  if (raw === '新记') return '刚记下'
  if (raw === '已立项') return '已签收'
  if (raw === '已搁置' || raw === '已否决') return '丢弃'
  return '刚记下'
}

function normalizeIdea(raw: any): Idea {
  const status = mapLegacyStatus(String(raw?.status ?? ''))
  return {
    id: String(raw?.id ?? ''),
    text: String(raw?.text ?? ''),
    note: String(raw?.note ?? ''),
    status,
    project: String(raw?.project ?? '').trim(),
    shapeId: String(raw?.shapeId ?? '').trim(),
    createdAt: String(raw?.createdAt ?? ''),
    updatedAt: String(raw?.updatedAt ?? ''),
    signedAt: String(raw?.signedAt ?? (status === '已签收' ? (raw?.decidedAt ?? '') : '')),
    discardedAt: String(raw?.discardedAt ?? (status === '丢弃' ? (raw?.decidedAt ?? '') : '')),
    planError: String(raw?.planError ?? ''),
  }
}

let lastLoadError: { at: string; file: string; quarantined: string; error: string } | null = null

function quarantineCorrupt(file: string, error: string): void {
  let dest = `${file}.corrupt-${Date.now()}`
  try {
    fs.renameSync(file, dest)
  } catch (e: any) {
    dest = `${file}（改名失败：${e?.message || e}）`
  }
  lastLoadError = { at: new Date().toISOString(), file, quarantined: dest, error }
  appLog.error('ideas', `想法文件解析失败，已隔离原文件：${dest}`, error)
}

function loadIdeas(): Idea[] {
  const p = getIdeasPath()
  if (!fs.existsSync(p)) return []
  let text = ''
  try {
    text = fs.readFileSync(p, 'utf-8')
  } catch (e: any) {
    lastLoadError = { at: new Date().toISOString(), file: p, quarantined: '', error: `读取失败：${e?.message || e}` }
    return []
  }
  try {
    const raw = JSON.parse(text)
    if (!Array.isArray(raw)) throw new Error('顶层不是数组')
    return raw.map(normalizeIdea)
  } catch (e: any) {
    quarantineCorrupt(p, e?.message || String(e))
    return []
  }
}

function saveIdeas(list: Idea[]): void {
  atomicWrite(getIdeasPath(), JSON.stringify(list, null, 2))
}

/** 数据健康度（坏文件隔离留痕，界面用来显性化“数据出过事”） */
export function ideasHealth(): { ok: boolean; path: string; lastError: typeof lastLoadError } {
  loadIdeas()
  return { ok: lastLoadError === null, path: getIdeasPath(), lastError: lastLoadError }
}

function hasDraftShape(shapeId: string): { found: boolean; docSheet: boolean; status: string } {
  if (!shapeId) return { found: false, docSheet: false, status: '' }
  try {
    const r = readShapeRecord(shapeId)
    if (!r.ok || !r.exists || !r.record) return { found: false, docSheet: false, status: '' }
    const rec = r.record
    const docSheet = !!(rec.doc && Object.values(rec.doc).some((s) => String(s || '').trim()) && rec.sheet)
    return { found: true, docSheet, status: rec.status }
  } catch {
    return { found: false, docSheet: false, status: '' }
  }
}

/**
 * 把筹划状态同步回想法（出稿自动回写 → 有稿待签收；已签收 → 已签收）。
 * 不创建任何卡 / 项目 / 派单。
 */
function reconcileIdeas(list: Idea[]): { list: Idea[]; changed: boolean } {
  let changed = false
  const now = new Date().toISOString()
  for (const idea of list) {
    if (!idea.shapeId) continue
    if (idea.status === '丢弃') continue
    const s = hasDraftShape(idea.shapeId)
    if (!s.found) continue
    if (idea.status === '筹划中' && s.status === 'ready' && s.docSheet) {
      idea.status = '有稿待签收'
      idea.planError = ''
      idea.updatedAt = now
      changed = true
    } else if ((idea.status === '筹划中' || idea.status === '有稿待签收')
      && (s.status === 'signed' || s.status === 'project' || s.status === 'dispatched')) {
      idea.status = '已签收'
      idea.signedAt = idea.signedAt || now
      idea.updatedAt = now
      changed = true
    }
  }
  return { list, changed }
}

/**
 * 列想法（最新记的排最前）。读取时会先按筹划记录把状态推进到“有稿待签收 / 已签收”。
 */
export function listIdeas(filter?: { status?: IdeaStatus }): Idea[] {
  let list = loadIdeas().filter((i) => i.id && i.text)
  const rec = reconcileIdeas(list)
  list = rec.list
  if (rec.changed) {
    try { saveIdeas(list) } catch { /* 同步写回失败不影响这次读 */ }
  }
  if (filter?.status) list = list.filter((i) => i.status === filter.status)
  return list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
}

export function ideasSummary(): Record<IdeaStatus, number> {
  const out = { 刚记下: 0, 筹划中: 0, 有稿待签收: 0, 已签收: 0, 丢弃: 0 } as Record<IdeaStatus, number>
  for (const i of listIdeas()) out[i.status] += 1
  return out
}

/**
 * 记一条。重复保护：完全相同的内容且还停在“刚记下”→ 不重复落盘。
 */
export function addIdea(
  text: string,
  opts?: { project?: string },
): { ok: true; idea: Idea; duplicate: boolean } | { ok: false; error: string } {
  const t = String(text ?? '').trim()
  if (!t) return { ok: false, error: '念头是空的 —— 写一句再存' }
  const MAX_TEXT = ideaTextLimit()
  if (t.length > MAX_TEXT) {
    return { ok: false, error: `太长了（${t.length} 字）—— 上限 ${MAX_TEXT} 字，可在“设置 → 通用 → 念头长度上限”调整（最大 ${IDEA_TEXT_HARD_MAX}）` }
  }
  const project = String(opts?.project || '').trim()
  if (project) {
    const ok = parseRegistry(true).some((p: any) => String(p?.id || '') === project)
    if (!ok) return { ok: false, error: `registry 里没有项目“${project}”` }
  }
  const all = loadIdeas()
  const dup = all.find((i) => i.status === '刚记下' && i.text.trim() === t && (i.project || '') === project)
  if (dup) return { ok: true, idea: dup, duplicate: true }

  const now = new Date().toISOString()
  const idea: Idea = {
    id: `idea-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    text: t,
    note: '',
    status: '刚记下',
    project,
    shapeId: '',
    createdAt: now,
    updatedAt: now,
    signedAt: '',
    discardedAt: '',
    planError: '',
  }
  all.push(idea)
  saveIdeas(all)
  return { ok: true, idea, duplicate: false }
}

/** 改内容（记下来才想起还要补半句）。有筹划后仍可改，下次发起时会用新原文。 */
export function updateIdeaText(
  id: string,
  text: string,
): { ok: true; idea: Idea } | { ok: false; error: string } {
  const t = String(text ?? '').trim()
  if (!t) return { ok: false, error: '内容不能清空 —— 想删就删这条' }
  const maxNow = ideaTextLimit()
  if (t.length > maxNow) {
    return { ok: false, error: `太长了（${t.length} 字）—— 上限 ${maxNow} 字，可在设置页调大（最大 ${IDEA_TEXT_HARD_MAX}）` }
  }
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
  all[idx] = { ...all[idx], text: t, updatedAt: new Date().toISOString() }
  saveIdeas(all)
  return { ok: true, idea: all[idx] }
}

/** 可选标项目 / 取消标项目 */
export function setIdeaProject(
  id: string,
  projectRaw: string,
): { ok: true; idea: Idea } | { ok: false; error: string } {
  const project = String(projectRaw || '').trim()
  if (project) {
    const ok = parseRegistry(true).some((p: any) => String(p?.id || '') === project)
    if (!ok) return { ok: false, error: `registry 里没有项目“${project}”` }
  }
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
  all[idx] = { ...all[idx], project, updatedAt: new Date().toISOString() }
  saveIdeas(all)
  return { ok: true, idea: all[idx] }
}

/** 丢弃（不是删除：原话与筹划关联都留着；不出稿、不建卡）。 */
export function discardIdea(
  id: string,
): { ok: true; idea: Idea; before: Idea } | { ok: false; error: string } {
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
  const before = { ...all[idx] }
  if (all[idx].status === '已签收') return { ok: false, error: '这条已经签收了 —— 不能再丢弃' }
  const now = new Date().toISOString()
  all[idx] = { ...all[idx], status: '丢弃', discardedAt: now, updatedAt: now }
  saveIdeas(all)
  return { ok: true, idea: all[idx], before }
}

/**
 * 发起 / 继续筹划：给这条想法创建（或取回已有）筹划记录。
 * 只落 `task-data/筹划/<id>.json` 并记住 shapeId；真正开 DSH 筹划会话由界面走现有派单管。
 */
export function startIdeaShape(id: string): {
  ok: boolean
  idea?: Idea
  shapeId?: string
  created?: boolean
  error?: string
} {
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
  const cur = all[idx]
  if (cur.status === '已签收') return { ok: false, error: '这条已经签收了' }
  if (cur.status === '丢弃') return { ok: false, error: '这条已经丢弃了；想要就重新记一条' }

  // 已有筹划且还在：继续用同一条，不另起一份
  if (cur.shapeId) {
    const r = readShapeRecord(cur.shapeId)
    if (r.ok && r.exists && r.record) {
      const st = r.record.status
      const now = new Date().toISOString()
      const nextStatus: IdeaStatus = (st === 'ready' && r.record.doc && r.record.sheet)
        ? '有稿待签收'
        : (st === 'signed' || st === 'project' || st === 'dispatched' ? '已签收' : '筹划中')
      all[idx] = { ...cur, status: nextStatus, planError: '', updatedAt: now }
      saveIdeas(all)
      return { ok: true, idea: all[idx], shapeId: cur.shapeId, created: false }
    }
  }

  const made = createShapeRecord({ idea: cur.text, project: cur.project || '' })
  if (!made.ok || !made.record) return { ok: false, error: made.error || '筹划记录没建成' }
  const now = new Date().toISOString()
  all[idx] = { ...cur, shapeId: made.record.id, status: '筹划中', planError: '', updatedAt: now }
  saveIdeas(all)
  return { ok: true, idea: all[idx], shapeId: made.record.id, created: true }
}

/** 记下派筹划是否发出去（界面的最后一步：dispatchShape 成功 / 失败）。 */
export function noteIdeaPlanResult(
  id: string,
  ok: boolean,
  error?: string,
): { ok: boolean; idea?: Idea; error?: string } {
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法' }
  const cur = all[idx]
  all[idx] = {
    ...cur,
    planError: ok ? '' : String(error || '筹划分单没发出去'),
    updatedAt: new Date().toISOString(),
  }
  saveIdeas(all)
  return { ok: true, idea: all[idx] }
}

/**
 * 在方寸签收：把对应筹划记录标为 signed，并把想法置为“已签收”。
 * 只签收，不挂项目、不建卡、不派活。
 */
export function signIdea(id: string): {
  ok: boolean
  idea?: Idea
  shapeStatus?: string
  error?: string
} {
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
  const cur = all[idx]
  if (cur.status === '已签收') return { ok: true, idea: cur, shapeStatus: 'signed' }
  if (!cur.shapeId) return { ok: false, error: '这条想法还没有筹划稿 —— 先点“发起筹划”' }
  const r = readShapeRecord(cur.shapeId)
  if (!r.ok) return { ok: false, error: r.error || '读不到筹划记录' }
  if (!r.exists || !r.record) return { ok: false, error: '对应的筹划记录找不到了' }
  const rec = r.record
  if (!rec.doc || !rec.sheet || rec.status === 'draft' || rec.status === 'talking') {
    return { ok: false, error: '筹划还没出稿 —— 先在 DSH 里聊到说“行了”，出稿后才能签收' }
  }
  const signed = signShapeRecord(cur.shapeId)
  if (!signed.ok) return { ok: false, error: signed.error || '签收失败' }
  const now = new Date().toISOString()
  all[idx] = {
    ...cur,
    status: '已签收',
    signedAt: now,
    planError: '',
    updatedAt: now,
  }
  saveIdeas(all)
  return { ok: true, idea: all[idx], shapeStatus: String(signed.status || 'signed') }
}

/** 取这条想法对应的筹划记录（看稿用；真相只有筹划记录一份）。 */
export function readIdeaShape(id: string): {
  ok: boolean
  record?: any
  relPath?: string
  error?: string
} {
  const all = loadIdeas()
  const cur = all.find((i) => i.id === id)
  if (!cur) return { ok: false, error: '没有这条想法（可能已经删了）' }
  if (!cur.shapeId) return { ok: false, error: '这条想法还没发起筹划' }
  const r = readShapeRecord(cur.shapeId)
  if (!r.ok) return { ok: false, error: r.error || '读不到筹划记录' }
  if (!r.exists || !r.record) return { ok: false, error: '对应的筹划记录找不到了' }
  return { ok: true, record: r.record, relPath: r.relPath }
}

/** 真删（只给“记错了 / 手滑”用）；不影响已建立的筹划记录。返回被删的那条，供界面挂撤销 */
export function deleteIdea(
  id: string,
): { ok: true; removed: Idea } | { ok: false; error: string } {
  const all = loadIdeas()
  const idx = all.findIndex((i) => i.id === id)
  if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
  const removed = all[idx]
  all.splice(idx, 1)
  saveIdeas(all)
  return { ok: true, removed }
}

/** 把删掉的整条原样插回去（撤销条用）。保留原 id 与 createdAt。 */
export function restoreIdea(
  idea: Idea,
): { ok: true; idea: Idea } | { ok: false; error: string } {
  if (!idea || !idea.id) return { ok: false, error: '没有可恢复的内容' }
  const all = loadIdeas()
  if (all.some((i) => i.id === idea.id)) return { ok: false, error: '这条已经回来了（重复恢复）' }
  const back = normalizeIdea(idea)
  all.push(back)
  saveIdeas(all)
  return { ok: true, idea: back }
}
