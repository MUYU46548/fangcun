/**
 * 全站共享的应用内确认框（2026-12-23 · 卡 b2991aea）。
 *
 * 为什么不是原生 window.confirm：
 *   原生框像另一个软件，和 `.overlay + Card + Button` 不是一套；本仓自待办页返工后
 *   已有应用内确认框，其余页签不该再各弹各的。
 * 用法（必须 await；确认返回 true，取消 / 点遮罩返回 false）：
 *   if (!(await askConfirm('确定删除？'))) return
 *   if (!(await askConfirm({ title:'删除任务', message:'...', confirmText:'删除', tone:'danger' }))) return
 * 渲染由 App.vue 里常驻的 AppConfirmDialog.vue 负责（模块级单例状态，跨组件共用）。
 */
import { ref } from 'vue'

export interface AppConfirmOptions {
  title?: string
  message: string
  confirmText?: string
  cancelText?: string
  tone?: 'danger' | 'primary'
}

export interface AppConfirmRequest {
  title: string
  message: string
  confirmText: string
  cancelText: string
  tone: 'danger' | 'primary'
  resolve: (ok: boolean) => void
}

export const appConfirm_ = ref<AppConfirmRequest | null>(null)

function defaultTitle(message: string): string {
  const first = String(message || '').split(/\r?\n/)[0]
    .replace(/[？?。.!！].*$/, '')
    .trim()
  return first.slice(0, 26) || '请确认'
}

export function askConfirm(opts: string | AppConfirmOptions): Promise<boolean> {
  const o = typeof opts === 'string' ? { message: opts } : opts
  return new Promise<boolean>((resolve) => {
    // 同一时刻只可能挂一个确认框；若前一个尚未结算，按取消收尾，避免 Promise 悬空
    if (appConfirm_.value) appConfirm_.value.resolve(false)
    appConfirm_.value = {
      title: String(o.title || defaultTitle(o.message)),
      message: String(o.message || ''),
      confirmText: String(o.confirmText || '确定'),
      cancelText: String(o.cancelText || '取消'),
      tone: o.tone === 'danger' ? 'danger' : 'primary',
      resolve,
    }
  })
}

export function resolveAppConfirm(ok: boolean): void {
  const cur = appConfirm_.value
  if (!cur) return
  appConfirm_.value = null
  cur.resolve(!!ok)
}
