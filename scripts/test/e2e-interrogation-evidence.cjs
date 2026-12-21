#!/usr/bin/env node
/**
 * 拷问系统第一刀 · 证据核验与判据真跑（2026-12-21）
 * 钉住：真文件通过、假文件失败、真命令退出码 0 通过 / 非 0 失败、unknown 不算 pass。
 * 运行：node scripts/test/e2e-interrogation-evidence.cjs（先 npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-evidence-'))
const DATA = path.join(TMP, 'data')
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: ' + JSON.stringify(REPO.replace(/\\/g, '/')) + '\nreleased: []\n', 'utf-8')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const rounds = require(path.join(DIST, 'main', 'data', 'interrogationRounds.js'))
const runner = require(path.join(DIST, 'main', 'checks', 'runner.js'))

console.log('== ① 证据口核验 ==')
const head = String(execFileSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' })).trim()
const plan = {
  evidenceKeys: [
    'file:desktop/src/main/mcp/tools.ts',
    'file:desktop/src/shared/no-such-file.ts',
    'commit:deadbeef',
    `commit:${head}`,
  ],
  criteria: [
    'cmd: node -e "process.exit(0)"',
    'cmd: node -e "process.exit(1)"',
    "str: desktop/src/main/mcp/tools.ts 含 'interrogation_round_state'",
  ],
}
const checks = rounds.verifyInterrogationPlan('fangcun-base', plan)
const find = (pred) => checks.find(pred)
check('★★ 真文件 → pass', find((c) => c.key === 'file:desktop/src/main/mcp/tools.ts').state === 'pass', JSON.stringify(checks))
check('★★ 假文件 → fail（不算通过）', find((c) => c.key === 'file:desktop/src/shared/no-such-file.ts').state === 'fail')
check('★★ 假 commit → fail', find((c) => c.key === 'commit:deadbeef').state === 'fail')
check('★★ 真 commit（HEAD）→ pass', find((c) => c.key === `commit:${head}`).state === 'pass', head)
check('★★ cmd 退出码 0 → pass', find((c) => c.key.startsWith('criteria:cmd: node -e "process.exit(0)"')).state === 'pass', JSON.stringify(checks))
check('★★ cmd 退出码 1 → fail（不是 unknown）', find((c) => c.key.startsWith('criteria:cmd: node -e "process.exit(1)"')).state === 'fail', JSON.stringify(checks))
check('★★ str 判据含原文 → pass', find((c) => c.key.startsWith('criteria:str:')).state === 'pass', JSON.stringify(checks))

console.log('\n== ② 同步判据执行器（复用同一套口径）==')
const ok = runner.runCriterionSync('cmd: node -e "process.exit(0)"', { root: REPO })
const bad = runner.runCriterionSync('cmd: node -e "process.exit(1)"', { root: REPO })
const unknown = runner.runCriterionSync('human: 人来看', { root: REPO })
check('★★ runCriterionSync cmd 0 → ok=true state=pass', ok.ok === true && ok.state === 'pass', JSON.stringify(ok))
check('★★ runCriterionSync cmd 1 → ok=false state=fail', bad.ok === false && bad.state === 'fail', JSON.stringify(bad))
check('★★ 未知前缀 → unknown，ok=false（不算 pass）', unknown.ok === false && unknown.state === 'unknown', JSON.stringify(unknown))
check('★★ 超时口径没丢（源码保留 unknown 不算 fail）',
  fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'checks', 'runner.ts'), 'utf8').includes('归 unknown，不算 fail'))

console.log(`\nRESULT ${pass} / ${fail}`)
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f); process.exit(1) }
