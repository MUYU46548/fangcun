#!/usr/bin/env node
/**
 * audit-attachments.cjs 自检（夹具回放，不碰真实数据）
 *
 * 钉住三件事：
 *   1. 干净数据 → --check 退出 0；
 *   2. 造 1 条归属不明 → --check 精确红（退出 1），且人读输出点名那条；
 *   3. `_content: |-` 正文里的 `---` 不许截断 frontmatter —— 曾因此漏读 14 份日志的
 *      attachments（引用只数出 60，正确 97），这条是回归闸。
 *
 * 全程在临时目录建夹具，跑完即删。只读真实脚本文件，不读/不改真实日志。
 *
 * 用法：node scripts/test/check-audit-attachments.cjs
 */
'use strict'
const fs = require('fs')
const os = require('os')
const path = require('path')
const cp = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const SCRIPT = path.join(ROOT, 'scripts', 'audit-attachments.cjs')
const FIX = path.join(os.tmpdir(), 'fangcun-audit-att-check-' + process.pid)

let pass = 0
let fail = 0
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (detail ? ' :: ' + detail : '')) }
}

function rm(dir) { fs.rmSync(dir, { recursive: true, force: true }) }
function put(rel, content) {
  const p = path.join(FIX, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, content)
}
function run(args) {
  return cp.spawnSync(process.execPath, [path.join(FIX, 'scripts', 'audit-attachments.cjs'), ...args],
    { cwd: FIX, encoding: 'utf8' })
}

rm(FIX)
try {
  if (!fs.existsSync(SCRIPT)) {
    console.log('FAIL  被测脚本存在 :: ' + SCRIPT)
    process.exit(1)
  }
  put('scripts/audit-attachments.cjs', fs.readFileSync(SCRIPT, 'utf8'))

  // 夹具 1：干净 —— 活跃引用 1、已删除日志孤儿 1、活跃清单外 1、归属不明 0
  put('docs/执行日志/log_active.md', [
    '---',
    'type: execution-log',
    'id: log_active',
    "attachments: ['docs/执行日志/_attachments/log_active/kept.png']",
    '---',
    '# 测试',
    ''
  ].join('\n'))
  put('docs/执行日志/_attachments/log_active/kept.png', 'x')
  put('docs/执行日志/_attachments/log_active/orphan.png', 'x')   // 活跃清单外
  put('docs/执行日志/.trash/log_dead.md', '---\nid: log_dead\n---\n# 已删\n')
  put('docs/执行日志/_attachments/log_dead/x.png', 'x')           // 已删除日志

  const clean = run([])
  ok('干净夹具退出 0', clean.status === 0, 'exit=' + clean.status)
  ok('引用数 = 1', /活跃日志引用 1 /.test(clean.stdout), clean.stdout.trim())
  ok('无引用 = 2', /无引用 2 个/.test(clean.stdout), clean.stdout.trim())
  ok('归属不明 = 0', /归属不明: 0/.test(clean.stdout), clean.stdout.trim())
  ok('--check 干净退出 0', run(['--check']).status === 0)

  // 夹具 2：造 1 条归属不明 → 精确红
  put('docs/执行日志/_attachments/log_unknown/y.png', 'x')
  const bad = run([])
  const badCheck = run(['--check'])
  ok('归属不明计数 = 1', /归属不明: 1/.test(bad.stdout), bad.stdout.trim())
  ok('人读输出点名该路径', bad.stdout.includes('_attachments/log_unknown/y.png'))
  ok('--check 精确红（退出 1）', badCheck.status === 1, 'exit=' + badCheck.status)
  ok('三档都已归类', /活跃日志清单外: 1/.test(bad.stdout) && /已删除日志: 1/.test(bad.stdout), bad.stdout.trim())

  // 夹具 3：回归 —— _content 块正文里的 `---` 不许截断 frontmatter
  rm(FIX)
  put('scripts/audit-attachments.cjs', fs.readFileSync(SCRIPT, 'utf8'))
  put('docs/执行日志/log_tricky.md', [
    '---',
    'type: execution-log',
    'id: log_tricky',
    '_content: |-',
    '  ## 正文',
    '  ---',
    '  一段分隔线',
    "attachments: ['docs/执行日志/_attachments/log_tricky/a.png']",
    '---',
    '# 标题',
    ''
  ].join('\n'))
  put('docs/执行日志/_attachments/log_tricky/a.png', 'x')
  put('docs/执行日志/_attachments/log_tricky/b.png', 'x')
  const tricky = run([])
  ok('正文 --- 不截断：引用数 = 1', /活跃日志引用 1 /.test(tricky.stdout), tricky.stdout.trim())
  ok('正文 --- 不截断：无引用 = 1', /无引用 1 个/.test(tricky.stdout), tricky.stdout.trim())
  ok('正文 --- 不截断：归属不明 = 0', /归属不明: 0/.test(tricky.stdout), tricky.stdout.trim())

  // --json 机读可用
  const json = run(['--json'])
  let parsed = null
  try { parsed = JSON.parse(json.stdout) } catch (e) { /* noop */ }
  ok('--json 可解析', !!parsed && parsed.orphanCount === 1, json.stdout.slice(0, 200))
} finally {
  rm(FIX)
}

console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
