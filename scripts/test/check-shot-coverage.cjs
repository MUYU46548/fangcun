#!/usr/bin/env node
/**
 * 截图覆盖审计的反例自证（2026-12-30 · 丑不自知卡）
 *
 * ① 正常跑 `node scripts/audit-shot-coverage.cjs` → 退出 0，且未覆盖清单每一条都有理由/补救；
 * ② 把 CASES_ALL 里“想法”页的 3 条用例删掉（临时副本，不改仓库文件）→ 审计必须立刻把
 *    “页面 · 想法”列成未登记未覆盖并退出 1（证明删除用例真的能被点出来，不是假绿）。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const AUDIT = path.join(REPO, 'scripts', 'audit-shot-coverage.cjs')
const E2E = path.join(REPO, 'scripts', 'test', 'e2e-renderer-web.cjs')

let pass = 0
const fails = []
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('PASS  ' + name) }
  else { fails.push(name + (detail ? '  → ' + detail : '')); console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
}

const run = (args) => spawnSync(process.execPath, [AUDIT, ...args], { cwd: REPO, encoding: 'utf8' })

const r1 = run(['--check'])
const o1 = (r1.stdout || '') + (r1.stderr || '')
check('① 正常跑 audit-shot-coverage 退出 0', r1.status === 0, 'status=' + r1.status + ' ' + o1.slice(0, 120))
check('① 正常输出含页面 / 弹窗 / 特殊块三类统计与未覆盖清单',
  /可视块统计/.test(o1) && /页面/.test(o1) && /弹窗\/浮层/.test(o1) && /特殊块/.test(o1) && /未覆盖块：/.test(o1),
  o1.split('\n').slice(0, 4).join(' | '))
const uncoveredLines = o1.split(/\r?\n/).filter((l) => /^- \[/.test(l))
check('① 未覆盖清单每一条都带“理由：”或“补救：”（不是只有名字）',
  uncoveredLines.length === 0 || uncoveredLines.every((l) => /(理由：|补救：)/.test(l)),
  uncoveredLines.slice(0, 2).join(' | '))

// ② 反例：临时副本删掉“想法”页全部用例
const raw = fs.readFileSync(E2E, 'utf8')
const lines = raw.split(/\r?\n/)
const kept = lines.filter((l) => !/^\s*\['想法'/.test(l) && !/^\s*\['想法'\s*,/.test(l))
const removed = lines.length - kept.length
const tmp = path.join(os.tmpdir(), 'fc-shot-cases-' + process.pid + '.cjs')
fs.writeFileSync(tmp, kept.join('\n'), 'utf8')
try {
  const r2 = run(['--check', '--cases', tmp])
  const o2 = (r2.stdout || '') + (r2.stderr || '')
  check('② 反例前置：临时副本确实删掉了“想法”页用例', removed >= 1, 'removed=' + removed)
  check('② 删掉“想法”页用例后审计退出非零（不能静默假绿）', r2.status !== 0, 'status=' + r2.status)
  check('② 未覆盖清单里点出“页面 · 想法”', /页面 · 想法/.test(o2), o2.split('\n').filter((l) => /想法/.test(l)).slice(0, 2).join(' | '))
} finally {
  try { fs.unlinkSync(tmp) } catch { /* 清理失败不影响结论 */ }
}

console.log('')
console.log(`通过 ${pass} / 失败 ${fails.length}`)
if (fails.length) {
  console.log('失败项：'); fails.forEach((f) => console.log(' - ' + f))
  process.exit(1)
}
console.log(`RESULT ${pass} / 0`)
