import { autoUpdater } from 'electron-updater'
import { app, BrowserWindow, ipcMain } from 'electron'
import log from 'electron-log'
import * as notifier from './services/notifier'
import { getPref } from './services/prefs'
import { autoCheckDecision, isNewerVersion } from '../shared/updateBoot'

let mainWindow: BrowserWindow | null = null
let isChecking = false
let isDownloading = false
/**
 * 这次检查是谁发起的（2026-11-28）。
 * `boot` = 启动时自动检查：**失败要安静**（开机没网是很正常的事，不该一开窗就弹红条）；
 * `manual` = 用户点「检查更新」：失败必须说出来（他刚点过，等的是结果）。
 */
let checkOrigin: 'boot' | 'manual' = 'manual'

/**
 * 启动自动检查更新的延迟（2026-11-28）。
 *
 * 为什么不是"马上查"：启动瞬间主进程要建窗、起托盘、起通知扫描、跑自仓同步，
 * 再叠一个网络请求只会让首个窗口更慢；而更新检查晚 10 秒知道完全不影响任何事。
 * 为什么不是"几分钟后"：用户装完新版第一次打开，就想知道有没有下一版 ——
 * 拖太久就变成"这软件从来不提示更新"。
 */
const AUTO_CHECK_DELAY_MS = 10_000

export function initUpdater(window: BrowserWindow): void {
  mainWindow = window

  // 2026-12-06（暮雨：“本地版本比远程新，通知却叫我去更新一个更旧的过时版本”）：
  // 通知中心的更新提醒是**持久化**的，装上新版后旧的 “发现新版本 X” 不会自己消失。
  // 每次开机先按当前版本清一遍，别让面板长期挂着一条反向提醒。
  try {
    const cleaned = notifier.reconcileStaleUpdateNotifications(app.getVersion())
    if (cleaned) log.info(`清理过时更新提醒 ${cleaned} 条（当前 ${app.getVersion()}）`)
  } catch { /* 清理失败不影响检查更新本身 */ }

  autoUpdater.logger = log
  autoUpdater.autoDownload = false // 手动确认后下载
  autoUpdater.autoInstallOnAppQuit = true // 退出时自动安装

  autoUpdater.on('update-available', (info) => {
    const current = app.getVersion()
    // 2026-12-06：远端不比本地新就不许提示（电子更新源可能回退/发旧版 latest.yml）。
    // 这不是“多此一举”：用户明确要求过“别叫我去更新一个更旧的过时版本”。
    if (!isNewerVersion(info.version, current)) {
      log.warn(`忽略更新提示：远端 ${info.version} 不比本地 ${current} 新`)
      notifier.reconcileStaleUpdateNotifications(current)
      isChecking = false
      checkOrigin = 'manual'
      return
    }
    log.info(`发现新版本: ${info.version}`)
    isChecking = false
    checkOrigin = 'manual'
    // 2026-11-21：不只发渲染层事件 —— 窗口在托盘/用户没看设置页时，那条事件等于没提示。
    // 进通知中心 + 系统通知；下载完成后会自动消解这一条。
    notifier.notifyUpdateAvailable(info.version, current)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update:available', {
        version: info.version,
        releaseNotes: info.releaseNotes,
        releaseDate: info.releaseDate,
      })
    }
  })

  autoUpdater.on('update-not-available', () => {
    log.info('当前已是最新版本')
    isChecking = false
    checkOrigin = 'manual'
    // 没有比本地新的版本 = 面板里所有更新提醒都过时了（2026-12-06）。
    try { notifier.reconcileStaleUpdateNotifications(app.getVersion()) } catch { /* 不影响提示 */ }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update:not-available', {})
    }
  })

  autoUpdater.on('download-progress', (progress) => {
    log.info(`下载进度: ${progress.percent}%`)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update:progress', {
        percent: progress.percent,
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total,
      })
    }
  })

  autoUpdater.on('update-downloaded', (info) => {
    log.info('更新下载完成')
    isDownloading = false
    // 012：下载完成必须“看得见”。窗口可能缩在托盘里，所以由主进程推通知中心 + 系统通知；
    // 只发渲染层事件等于没提示（历史 bug：用户根本不知道已经下好了）。
    notifier.notifyUpdateReady(info.version)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update:downloaded', {
        version: info.version,
      })
    }
  })

  autoUpdater.on('error', (error) => {
    log.error('更新错误:', error.message)
    const auto = checkOrigin === 'boot'
    isChecking = false
    isDownloading = false
    checkOrigin = 'manual'
    if (mainWindow && !mainWindow.isDestroyed()) {
      // `auto:true` 让渲染层**只更新设置页那行状态、不弹 toast** —— 启动自动检查失败不是用户动作
      mainWindow.webContents.send('update:error', {
        message: error.message,
        auto,
      })
    }
  })

  // ── 启动自动检查（2026-11-28 · 暮雨拍板：做，且能关，默认开）──────────────
  // 判定只有一份（shared/updateBoot）：打包态 + 偏好不是 false 才查。
  // 开发态跳过要**落一行日志**，而不是悄悄不查 —— 否则"为什么我这边不提示更新"
  // 永远查不出是 dev 态的正常行为。
  const decision = autoCheckDecision(getPref('autoCheckUpdate'), app.isPackaged)
  if (decision === 'check') {
    const timer = setTimeout(() => {
      log.info(`启动自动检查更新（延迟 ${AUTO_CHECK_DELAY_MS / 1000}s）`)
      checkForUpdates('boot')
    }, AUTO_CHECK_DELAY_MS)
    // 不让这个等待单独把进程吊住（托盘应用通常一直活着，但退出路径不该被它拖 10 秒）
    if (typeof (timer as any).unref === 'function') (timer as any).unref()
  } else if (decision === 'dev') {
    log.info('开发态：跳过启动自动检查更新（electron-updater 只在打包态可用）')
  } else {
    log.info('启动自动检查更新已关闭（设置 → 通用 → 启动时自动检查更新）')
  }
}

export function checkForUpdates(origin: 'boot' | 'manual' = 'manual'): void {
  // 用户手动点了，就把这次检查的“失败要不要说出来”升级成 manual —— 否则启动检查还在跑时
  // 点「检查更新」会撞上 isChecking 直接返回，然后失败按 boot 静默，用户只看到"点了没反应"。
  if (origin === 'manual') checkOrigin = 'manual'
  if (isChecking || isDownloading) return
  isChecking = true
  checkOrigin = origin
  // 关键：把 Promise 接住（2026-11-28）。electron-updater 在"没网 / 拿不到 latest.yml"
  // 时**既发 error 事件、又让 Promise reject**（实测源码 AppUpdater.checkForUpdates 的 .catch
  // 里先 emit('error') 再 throw）—— 原来直接丢弃返回值会多一条 unhandledRejection。
  // 这里只兜日志与状态复位，**不再重复发事件**：否则用户点一次「检查更新」会收到两条错误。
  void autoUpdater.checkForUpdates().catch((e: any) => {
    log.warn('检查更新失败：' + (e?.message || e))
    isChecking = false
    checkOrigin = 'manual'
  })
}

export function downloadUpdate(): void {
  if (isDownloading) return
  isDownloading = true
  autoUpdater.downloadUpdate()
}

export function quitAndInstall(): void {
  autoUpdater.quitAndInstall()
}

// IPC 桥接
export function registerUpdaterIpc(): void {
  ipcMain.handle('app:getVersion', () => app.getVersion())
  ipcMain.handle('update:check', async () => {
    // 异步等待 autoUpdater 完成检查；错误由 'error' 事件统一处理，
    // 此处 catch 防止未处理的 rejection 导致 invoke 意外 reject（曾造成渲染层误报"检查失败"）
    try {
      checkForUpdates()
    } catch {
      // 同步错误（配置缺失等）由 error 事件处理
    }
  })

  ipcMain.handle('update:download', () => {
    downloadUpdate()
  })

  ipcMain.handle('update:quitAndInstall', () => {
    quitAndInstall()
  })
}
