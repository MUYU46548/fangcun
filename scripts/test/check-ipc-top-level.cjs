#!/usr/bin/env node
/**
 * IPC 顶层裸代码守卫（2026-12-24 · 卡 cf73a322）
 *
 * 由来：`desktop/src/main/ipc.ts` 的 `registerIpcHandlers()` 结束之后还裸写着约 660 行
 * `guardedHandle(...)` 与 `autoCheckSkills()` —— 只在模块顶层、不在函数里：
 *   · `require('desktop/dist/main/ipc.js')` 时就会注册 51 条通道并执行真实副作用；
 *   · 按窗口创建 / 注销注册的将来会漏掉这批；纯 Node 测试也会被 import 期副作用带跑。
 *
 * 现在已收回 `registerIpcHandlers()`（内部转调 `registerExtraIpcHandlers()`），本脚本钉住：
 *   ① require 编译产物后，已注册通道数必须为 0（无顶层副作用）；
 *   ② 调 `registerIpcHandlers()` 后，原先在顶层的那批通道（如 skills:check / services:list /
 *      services:adopt / rice:get）都注册上了；
 *   ③ 源码里 `## 开工拷问`/`guardedHandle` 不再出现在顶层函数外（静态检查：文件顶层缩进块里没有 guardedHandle）。
 *
 * 运行（先 `cd desktop && npm run build`）：node scripts/test/check-ipc-top-level.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmpPath } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-ipc-top-')
process.env.FC_TEST_USERDATA = TEST_ROOT
process.env.FC_TEST_LOG_DIR = path.join(TEST_ROOT, 'logs')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}

console.log('== IPC 顶层裸代码守卫 ==')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const IPC = path.join(DIST, 'ipc.js')
const GUARD = path.join(DIST, 'guarded-ipc.js')
check('编译产物在（先跑 npm run build）', fs.existsSync(IPC) && fs.existsSync(GUARD), IPC)
if (!fs.existsSync(IPC) || !fs.existsSync(GUARD)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const stub = require(STUB)
const handlers = new Map()
stub.ipcMain.handle = (ch, fn) => { handlers.set(ch, fn) }

const guard = require(GUARD)
const ipcMod = require(IPC)

const before = guard.registeredChannels()
check('① require ipc.js 后顶层不注册任何通道（import 无副作用）',
  before.length === 0, `实际已注册 ${before.length} 条：${before.slice(0, 5).join(', ')}`)
check('① 顶层不直接写 ipcMain.handle（由 guardedHandle 统一管）', handlers.size === 0, `handlers=${handlers.size}`)

let threw = ''
try {
  ipcMod.registerIpcHandlers()
} catch (e) {
  threw = String((e && e.stack) || e)
}
check('② 调 registerIpcHandlers() 不抛', !threw, threw.slice(0, 300))

const after = guard.registeredChannels()
check('② 调 registerIpcHandlers() 后通道注册上了', after.length > 0, `实际 ${after.length} 条`)
for (const ch of ['skills:check', 'skills:syncNow', 'services:list', 'services:adopt', 'rice:get', 'app:quitForReal']) {
  check(`② 原顶层通道已注册：${ch}`, after.includes(ch))
}

// 静态守卫：源码里不能在函数外裸写 guardedHandle（按大括号深度判断顶层）
const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf8')
const lines = src.split(/\r?\n/)
let depth = 0
let bare = []
let inBlockComment = false
lines.forEach((ln, idx) => {
  let i = 0
  let code = ''
  while (i < ln.length) {
    const c = ln[i], c2 = ln[i + 1]
    if (inBlockComment) {
      if (c === '*' && c2 === '/') { inBlockComment = false; i += 2; continue }
      i++; continue
    }
    if (c === '/' && c2 === '*') { inBlockComment = true; i += 2; continue }
    if (c === '/' && c2 === '/') break
    code += c; i++
  }
  const trimmed = code.trim()
  if (depth === 0 && /(?:^|[^\w.])guardedHandle\s*\(/.test(trimmed)) bare.push(`${idx + 1}: ${trimmed.slice(0, 90)}`)
  for (const c of code) {
    if (c === '{') depth++
    else if (c === '}') depth = Math.max(0, depth - 1)
  }
})
check('③ 源码里没有裸写在函数外的 guardedHandle（顶层深度=0）', bare.length === 0, bare.slice(0, 3).join(' | '))

// 静态守卫：autoCheckSkills 不能再有顶层裸调用（必须在函数体内）
let depth2 = 0
let bareAuto = []
inBlockComment = false
lines.forEach((ln, idx) => {
  let i = 0
  let code = ''
  while (i < ln.length) {
    const c = ln[i], c2 = ln[i + 1]
    if (inBlockComment) {
      if (c === '*' && c2 === '/') { inBlockComment = false; i += 2; continue }
      i++; continue
    }
    if (c === '/' && c2 === '*') { inBlockComment = true; i += 2; continue }
    if (c === '/' && c2 === '/') break
    code += c; i++
  }
  const trimmed = code.trim()
  if (depth2 === 0 && /^autoCheckSkills\s*\(/.test(trimmed)) bareAuto.push(`${idx + 1}: ${trimmed}`)
  for (const c of code) {
    if (c === '{') depth2++
    else if (c === '}') depth2 = Math.max(0, depth2 - 1)
  }
})
check('③ autoCheckSkills() 不在顶层裸调', bareAuto.length === 0, bareAuto.join(' | '))

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((x) => console.log('  · ' + x))
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
