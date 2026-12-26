/**
 * 筹划输入框草稿（2026-12-25 · 筹划 sh-20261223-20lqur）。
 *
 * 先存后提醒：边打边存本机（约 0.5 秒防抖），切走 / 刷新 / 重启回来还在；
 * 离开时若还有没发出的草稿，弹“留下 / 发送 / 放弃”。
 * 提交成功才清空，失败保留；提供手动丢弃。
 * 多个窗口同时写时以最后写入者为准（localStorage 覆盖写）。
 */
import { reactive, ref } from 'vue'

export const SHAPE_DRAFT_KEY = 'fc_shape_draft_v1'

export interface ShapeDraftSaved {
  text: string
  savedAt: number
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch { return null }
}

export function loadShapeDraft(): ShapeDraftSaved | null {
  const s = storage()
  if (!s) return null
  try {
    const raw = s.getItem(SHAPE_DRAFT_KEY)
    if (!raw) return null
    const o = JSON.parse(raw)
    if (typeof o === 'string') return o.trim() ? { text: o, savedAt: 0 } : null
    if (o && typeof o === 'object' && typeof o.text === 'string' && o.text.trim()) {
      return { text: o.text, savedAt: Number(o.savedAt) || 0 }
    }
    return null
  } catch { return null }
}

export function saveShapeDraft(text: string, now: number = Date.now()): void {
  const s = storage()
  if (!s) return
  try {
    const t = String(text ?? '')
    if (!t.trim()) { s.removeItem(SHAPE_DRAFT_KEY); return }
    s.setItem(SHAPE_DRAFT_KEY, JSON.stringify({ text: t, savedAt: now }))
  } catch { /* 本机存储写不进时不假装成功；内存里仍保留 */ }
}

export function clearShapeDraftStorage(): void {
  const s = storage()
  if (!s) return
  try { s.removeItem(SHAPE_DRAFT_KEY) } catch { /* 清不掉也不影响内存清空 */ }
}

export const shapeDraft = reactive({
  text: '',
  savedAt: 0,
  /** 是否从本机存储恢复过（界面提示用） */
  restored: false,
  /** 是否已经初始化过（组件卸载再回来不重读存储） */
  ready: false,
  /** 正在提交：此时离开不提醒（提交成功会清空，失败保留） */
  submitting: false,
})

export function initShapeDraft(): void {
  if (shapeDraft.ready) return
  shapeDraft.ready = true
  const saved = loadShapeDraft()
  if (saved && saved.text.trim()) {
    shapeDraft.text = saved.text
    shapeDraft.savedAt = saved.savedAt
    shapeDraft.restored = true
  } else {
    shapeDraft.text = ''
    shapeDraft.savedAt = 0
    shapeDraft.restored = false
  }
}

export function clearShapeDraft(): void {
  shapeDraft.text = ''
  shapeDraft.savedAt = 0
  shapeDraft.restored = false
  clearShapeDraftStorage()
}

type ShapeDraftChoice = 'keep' | 'send' | 'discard' | 'cancel'

export const shapeDraftLeave = ref<{ resolve: (choice: ShapeDraftChoice) => void } | null>(null)

let flushFn: (() => void) | null = null
let submitFn: (() => Promise<boolean>) | null = null

/** ShapeView 挂载时登记“立即保存”与“现在发送”；卸载时清掉 */
export function registerShapeDraft(handlers: {
  flush: () => void
  submit: () => Promise<boolean>
}): () => void {
  flushFn = handlers.flush
  submitFn = handlers.submit
  return () => {
    if (flushFn === handlers.flush) flushFn = null
    if (submitFn === handlers.submit) submitFn = null
  }
}

export function flushShapeDraft(): void {
  try { flushFn?.() } catch { /* 保存失败不挡住离开流程 */ }
}

export function hasUnsentShapeDraft(): boolean {
  return !!shapeDraft.text.trim() && !shapeDraft.submitting
}

export function askShapeDraftLeave(): Promise<ShapeDraftChoice> {
  return new Promise<ShapeDraftChoice>((resolve) => {
    if (shapeDraftLeave.value) shapeDraftLeave.value.resolve('cancel')
    shapeDraftLeave.value = { resolve }
  })
}

export function resolveShapeDraftLeave(choice: ShapeDraftChoice): void {
  const cur = shapeDraftLeave.value
  if (!cur) return
  shapeDraftLeave.value = null
  cur.resolve(choice)
}

/** 离开前统一处理：返回 true = 可以走；false = 留下 */
export async function guardShapeDraftLeave(): Promise<boolean> {
  if (!hasUnsentShapeDraft()) return true
  flushShapeDraft()
  const choice = await askShapeDraftLeave()
  if (choice === 'cancel') return false
  // 留下 = 草稿留在本机，人继续离开；回来时从本机存储自动填回。
  if (choice === 'keep') return true
  if (choice === 'discard') {
    clearShapeDraft()
    return true
  }
  if (!submitFn) return false
  const ok = await submitFn()
  return !!ok
}
