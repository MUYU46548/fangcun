#!/usr/bin/env node
/**
 * 更新提醒不再劝人装旧版（2026-12-06）
 *
 * 暮雨原话：「我的方寸版本比远程更新（我是开发者，我有全世界最新的版本，GitHub 我爱发不发，
 * 本地比远程新正常），通知却叫我去更新一个更旧的过时版本。」
 *
 * 现场：本地 0.9.10，GitHub 最新 0.9.7，通知中心却挂着「发现新版本 0.9.7」。
 * 根因不是版本比较写反，而是**旧提醒持久化**：09:22 本地还是 0.9.6 时那条是真提醒，
 * 13:09 装上 0.9.10 后它不会自己消失。
 *
 * 这一套钉四件事：
 *   ① 版本比较按数字段比（"0.9.10" 必须 > "0.9.7"，字符串比会反）；
 *   ② 开机 / 「已是最新版本」时清掉不比本地新的 update-available / update-downloaded；
 *   ③ notifyUpdateAvailable 收到“不比本地新”的版本 → 一条都不落；
 *   ④ 主进程真接上了（不是只写了函数没人调）。
 *
 * 运行：node scripts/test/e2e-update-reconcile.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmpPath } = require('./_tmp.cjs')

// ── 1. electron 桩注入（必须在业务模块之前） ────────────────────────────
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-update-reconcile-')
process.env.FC_TEST_USERDATA = TEST_ROOT

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const SRC = path.join(REPO, 'desktop', 'src')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}

const bootJs = path.join(DIST, 'shared', 'updateBoot.js')
if (!fs.existsSync(bootJs)) {
  console.log('FAIL  编译产物存在（先 cd desktop && npm run build）  → ' + bootJs)
  console.log('RESULT 0 / 1')
  process.exit(1)
}

const { compareVersions, isNewerVersion } = require(bootJs)

console.log('== ① 版本比较按数字段，不按字符串 ==')
check('★★ 0.9.10 比 0.9.7 新（字符串比会得出相反结论）', isNewerVersion('0.9.10', '0.9.7') === true)
check('★★ 0.9.7 不比 0.9.10 新', isNewerVersion('0.9.7', '0.9.10') === false)
check('★ 同版本不算新', isNewerVersion('0.9.10', '0.9.10') === false)
check('★ 允许 v 前缀', isNewerVersion('v1.0.1', '1.0.0') === true)
check('★ 段数不同按缺位补 0（1.0 == 1.0.0）', compareVersions('1.0', '1.0.0') === 0)
check('★ 解析不了 → 不算更新（宁可少提示，不许劝装旧版）',
  isNewerVersion('', '0.9.10') === false && isNewerVersion('abc', '0.9.10') === false)
check('★ 大版本优先（10.0.0 > 9.9.9）', compareVersions('10.0.0', '9.9.9') === 1)

console.log('\n== ② 清掉过时更新提醒（持久化僵尸）==')
fs.mkdirSync(path.join(TEST_ROOT, 'task-data'), { recursive: true })
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(TEST_ROOT)
const notif = require(path.join(DIST, 'main', 'services', 'notifications.js'))
const notifier = require(path.join(DIST, 'main', 'services', 'notifier.js'))
notifier._setSuppressOsNotify(true)

notif.pushNotification({ type: 'update-available', title: '发现新版本 0.9.7', sourceId: '0.9.7', key: 'update-available:0.9.7' })
notif.pushNotification({ type: 'update-downloaded', title: '新版本 0.9.6 已下载完成', sourceId: '0.9.6', key: 'update-downloaded:0.9.6' })
notif.pushNotification({ type: 'update-available', title: '发现新版本 0.9.10', sourceId: '0.9.10', key: 'update-available:0.9.10' })
notif.pushNotification({ type: 'todo-due', title: '待办到期：对照组', sourceId: 't1', key: 'k1' })

const cleaned = notifier.reconcileStaleUpdateNotifications('0.9.10')
check('★★ 不比本地新的 3 条更新提醒全清掉', cleaned === 3, String(cleaned))
const left = notif.listNotifications()
check('★★ 只剩对照组（todo-due 不受影响）',
  left.length === 1 && left[0].type === 'todo-due', JSON.stringify(left.map((n) => n.type)))
check('★ 传空版本 → 一条都不清（不猜当前版本）',
  notifier.reconcileStaleUpdateNotifications('') === 0)

// 比本地新的真提醒必须留着
notif.pushNotification({ type: 'update-available', title: '发现新版本 0.9.11', sourceId: '0.9.11', key: 'update-available:0.9.11' })
check('★★ 比本地新的提醒不清（0.9.11 对 0.9.10）',
  notifier.reconcileStaleUpdateNotifications('0.9.10') === 0
  && notif.listNotifications().some((n) => n.sourceId === '0.9.11'))
notif.clearAll()

console.log('\n== ③ notifyUpdateAvailable 自身也不许落旧版 ==')
check('★★ 远端 0.9.7 < 本地 0.9.10 → 返回 false 且不落条',
  notifier.notifyUpdateAvailable('0.9.7', '0.9.10') === false
  && notif.listNotifications().filter((n) => n.type === 'update-available').length === 0)
check('★★ 远端 0.9.11 > 本地 0.9.10 → 正常落一条',
  notifier.notifyUpdateAvailable('0.9.11', '0.9.10') === true
  && notif.listNotifications().some((n) => n.type === 'update-available' && n.sourceId === '0.9.11'))
notif.clearAll()

console.log('\n== ④ 主进程真接上了（不是只写了函数没人调）==')
const updater = fs.readFileSync(path.join(SRC, 'main', 'updater.ts'), 'utf-8')
const notifierSrc = fs.readFileSync(path.join(SRC, 'main', 'services', 'notifier.ts'), 'utf-8')
check('★★ initUpdater 开机先按当前版本清一遍',
  /initUpdater[\s\S]{0,800}reconcileStaleUpdateNotifications\(\s*app\.getVersion\(\)\s*\)/.test(updater))
check('★★ update-available 有版本闸（不比本地新就忽略）',
  /update-available[\s\S]{0,400}isNewerVersion\(\s*info\.version\s*,\s*current\s*\)/.test(updater))
check('★★ update-not-available 也清（远程更旧时不会再推新通知，只靠这里收尸）',
  /update-not-available[\s\S]{0,400}reconcileStaleUpdateNotifications\(/.test(updater))
check('★ 推送时把当前版本一并传进去（双保险）',
  /notifyUpdateAvailable\(\s*info\.version\s*,\s*current\s*\)/.test(updater))
check('★ notifier 的推送函数接受 currentVersion 并走 isNewerVersion',
  /notifyUpdateAvailable\(\s*version:\s*string\s*,\s*currentVersion\?\s*:\s*string\s*\)/.test(notifierSrc)
  && /isNewerVersion\(/.test(notifierSrc))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail ? 1 : 0)
