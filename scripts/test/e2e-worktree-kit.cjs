#!/usr/bin/env node
/**
 * 并行工作树套件 · e2e（2026-12-19 · 卡 并行施工地基 4602a38b）
 *
 * 要证的事：
 *   · create 真建出 worktree + 分支，并带只读共享的 docs / task-data / memory / policies / registry / data-dir；
 *   · 新树里 git status 干净（支持目录/文件都 ignored），守卫读得到清单并跑绿；
 *   · list 找得到；remove 能移除树并保留主树共享目录；
 *   · --delete-branch 能删掉 porcelain 里的 w/<name> 分支。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const REPO = path.resolve(__dirname, '../..')
const KIT = path.join(REPO, 'scripts', 'worktree-kit.cjs')
const NAME = `e2e-kit-${process.pid}-${Date.now().toString(36)}`
const TARGET = path.join(os.tmpdir(), `fc-wt-${NAME}`)

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}
function run(args, opts = {}) {
  return spawnSync(process.execPath, [KIT, ...args], { cwd: REPO, encoding: 'utf8', timeout: 300000, ...opts })
}
function runGit(cwd, args) {
  return spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
}
let created = false

try {
  const r = run(['create', NAME, '--path', TARGET])
  created = r.status === 0
  const out = `${r.stdout || ''}\n${r.stderr || ''}`
  check('① create 成功（exit 0）', r.status === 0, out.slice(-800))
  check('①b 预检有 OK 且没有 FAIL', /preflight:/.test(out) && /\bOK\b/.test(out) && !/\bFAIL\b/.test(out), out.slice(-800))
  check('② worktree 目录已建', fs.existsSync(TARGET))
  check('③ docs 清单可从主树读到（junction）', fs.existsSync(path.join(TARGET, 'docs', '界面重做-逐屏清单.md')))
  check('③b task-data 可从主树读到', fs.existsSync(path.join(TARGET, 'task-data', '审计', '旧规划链退场-20261219.md')))
  check('③c memory 子目录接进来了（memory 本身有 tracked README）', fs.existsSync(path.join(TARGET, 'memory', 'claims')))
  check('③d policies / registry / data-dir / node_modules 都进来',
    fs.existsSync(path.join(TARGET, 'policies', 'fangcun-base.md'))
    && fs.existsSync(path.join(TARGET, 'registry.yaml'))
    && fs.existsSync(path.join(TARGET, 'data-dir.json'))
    && fs.existsSync(path.join(TARGET, 'desktop', 'node_modules')))

  const st = runGit(TARGET, ['status', '--porcelain'])
  check('④ 新树 git status 干净（支持目录/文件均 ignored）', st.status === 0 && String(st.stdout || '').trim() === '', String(st.stdout || st.stderr || ''))
  const branch = runGit(TARGET, ['rev-parse', '--abbrev-ref', 'HEAD'])
  check('④b 新树在 w/<name> 分支', String(branch.stdout || '').trim() === `w/${NAME}`, String(branch.stdout || branch.stderr || ''))

  const guard = spawnSync(process.execPath, ['scripts/test/check-ui-redo-shots.cjs'], { cwd: TARGET, encoding: 'utf8', timeout: 120000 })
  const gOut = `${guard.stdout || ''}\n${guard.stderr || ''}`.trim()
  check('⑤ 新树里 check-ui-redo-shots 能读清单并跑绿', guard.status === 0 && /RESULT\s+\d+\s*\/\s*0/.test(gOut), gOut.slice(-500))
  const guard2 = spawnSync(process.execPath, ['scripts/test/check-ui-base.cjs'], { cwd: TARGET, encoding: 'utf8', timeout: 120000 })
  const g2Out = `${guard2.stdout || ''}\n${guard2.stderr || ''}`.trim()
  check('⑤b 新树里 check-ui-base 跑绿', guard2.status === 0 && /RESULT\s+\d+\s*\/\s*0/.test(g2Out), g2Out.slice(-500))

  const list = run(['list'])
  check('⑥ list 能列出新树', list.status === 0 && String(list.stdout || '').includes(TARGET), String(list.stdout || list.stderr || '').slice(-500))

  const rm = run(['remove', NAME, '--delete-branch'])
  const rmOut = `${rm.stdout || ''}\n${rm.stderr || ''}`
  check('⑦ remove 成功（干净树无需 --force）', rm.status === 0, rmOut.slice(-500))
  check('⑦b worktree 目录已移除', !fs.existsSync(TARGET))
  check('⑦c 主树共享目录还在（junction 删除不伤主树）', fs.existsSync(path.join(REPO, 'task-data', '审计', '旧规划链退场-20261219.md'))
    && fs.existsSync(path.join(REPO, 'docs', '界面重做-逐屏清单.md')))
  const gone = runGit(REPO, ['show-ref', '--verify', '--quiet', `refs/heads/w/${NAME}`])
  check('⑦d --delete-branch 已删 w/<name> 分支', gone.status !== 0)
  created = false
} catch (error) {
  fail++
  failures.push('exception: ' + (error && error.stack || error))
  console.error('FAIL  exception →', error && error.stack || error)
} finally {
  if (created) {
    run(['remove', NAME, '--force', '--delete-branch'])
    if (fs.existsSync(TARGET)) {
      try { fs.rmSync(TARGET, { recursive: true, force: true }) } catch { /* ignore */ }
    }
    runGit(REPO, ['worktree', 'prune'])
    runGit(REPO, ['branch', '-D', `w/${NAME}`])
  }
  try {
    if (fs.existsSync(TARGET)) fs.rmSync(TARGET, { recursive: true, force: true })
  } catch { /* ignore */ }
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((item) => console.log('  · ' + item))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
