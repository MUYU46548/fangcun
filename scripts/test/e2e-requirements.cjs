#!/usr/bin/env node
/**
 * 需求入口（2026-12-15 · 卡 72c9db7d 第一刀）
 *
 * 由来：用户原话“问卷系统和规划系统都没有和需求文档绑定起来（可能需求文档根本不存在？
 * 根本没有记录用户需求的入口？）”——此前 task-data 没有需求目录、没有需求模块。
 *
 * 这一刀只做数据层：`task-data/需求/<project>.md` 七节 + 未决问题去重 + 机检。
 * 判据（本文件）：
 *   · 七节齐全 → missingSections 空、requirementsReady=true；
 *   · 未决问题解析正确（id/text/source/status）；
 *   · 同一问题换个标点再写一遍 → duplicates 抓出来、issues 点名；
 *   · 缺节 / 成功标准为空 → 机检红，requirementsReady=false；
 *   · 文件不存在 → exists=false（不冒充“没有需求”）。
 *
 * 运行：node scripts/test/e2e-requirements.cjs（先 cd desktop && npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const STUB = path.join(__dirname, 'electron-stub.cjs')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-requirements-'))
const DIR = path.join(TMP, 'task-data', '需求')
fs.mkdirSync(DIR, { recursive: true })

const FULL = (questions) => [
  '# 需求 · demo',
  '',
  '## 成功标准',
  '- 用户打开看一眼，说“好” —— 不用再问、不用再骂。',
  '',
  '## 最小成品',
  '- 一个能打开、能截图的项目页。',
  '',
  '## 机检',
  '- 打开页面无报错；',
  '',
  '## 人检',
  '- 截图给用户看，用户说好。',
  '',
  '## 不做',
  '- 不做第二套状态机。',
  '',
  '## 未决问题',
  ...questions,
  '',
  '## 来源',
  '- 用户 2026-12-15 原话；卡 72c9db7d。',
  '',
].join('\n')

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const req = require(path.join(DIST, 'data', 'requirements.js'))

  // ── ① 没有文件：exists=false（不冒充“没有需求”） ──────────────────
  const none = req.readRequirements('ghost')
  check('没有需求文件 → exists=false，缺七节', none.exists === false && none.missingSections.length === 7, JSON.stringify(none.missingSections))
  check('没有文件时 requirementsReady=false', req.requirementsReady('ghost') === false)

  // ── ② 七节齐全 + 两个不同的问题 ──────────────────────────────────
  const file = path.join(DIR, 'demo.md')
  fs.writeFileSync(file, FULL([
    '- Q-001 · 规划产物要不要改成交付物切片 · 来源：用户 2026-12-15 原话 · 状态：待答',
    '- Q-002 · 需求入口放在哪个页签 · 来源：卡 72c9db7d · 状态：待答',
  ]), 'utf8')
  const d = req.readRequirements('demo')
  check('七节齐全 → missingSections 空', d.exists === true && d.missingSections.length === 0, JSON.stringify(d.missingSections))
  check('成功标准读得回', /看一眼/.test(d.success), d.success.slice(0, 40))
  check('未决问题解析出 2 条', d.questions.length === 2, String(d.questions.length))
  check('问题字段齐（id / text / source / status）',
    d.questions[0].id === 'Q-001' && /交付物切片/.test(d.questions[0].text)
      && /用户/.test(d.questions[0].source) && d.questions[0].status === '待答',
    JSON.stringify(d.questions[0]))
  check('没有重复 → duplicates 空、机检 0 issue', d.duplicates.length === 0 && d.issues.length === 0, JSON.stringify(d.issues))
  check('七节齐全 → requirementsReady=true', req.requirementsReady('demo') === true)

  // ── ③ 同一问题换个标点再写一遍 → 抓重复 ─────────────────────────
  fs.writeFileSync(file, FULL([
    '- Q-001 · 规划产物要不要改成交付物切片 · 来源：用户 2026-12-15 原话 · 状态：待答',
    '- Q-002 · 规划产物，要不要改成交付物切片？ · 来源：卡 72c9db7d · 状态：待答',
  ]), 'utf8')
  const dup = req.readRequirements('demo')
  check('同问题换标点 → duplicates 抓出来（一组两条）',
    dup.duplicates.length === 1 && dup.duplicates[0].ids.length === 2, JSON.stringify(dup.duplicates))
  check('重复会让机检红（issues 点名“重复”）', dup.issues.some((x) => /重复/.test(x)), JSON.stringify(dup.issues))

  // ── ④ 缺一节 + 成功标准为空 → 红 ─────────────────────────────────
  fs.writeFileSync(file, [
    '# 需求 · demo',
    '',
    '## 成功标准',
    '',
    '## 最小成品',
    '- x',
    '',
  ].join('\n'), 'utf8')
  const bad = req.readRequirements('demo')
  check('缺节 → missingSections 列出缺的', bad.missingSections.includes('未决问题') && bad.missingSections.includes('来源'), JSON.stringify(bad.missingSections))
  check('成功标准为空 → issues 点名、requirementsReady=false',
    bad.issues.some((x) => /成功标准/.test(x)) && req.requirementsReady('demo') === false, JSON.stringify(bad.issues))
} catch (e) {
  fail++
  failures.push(`脚本自身异常：${e && e.stack ? e.stack : e}`)
  console.log(`FAIL  脚本自身异常 :: ${e && e.message ? e.message : e}`)
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((x) => console.log('  · ' + x))
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
