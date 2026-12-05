#!/usr/bin/env node
/**
 * 日志写入留痕（A 件 + B 件）· 2026-12-05 · 卡 `日志写入口守不住第四条路…e50f0a18`
 *
 * 钉：
 *  ① 产品内写入会落审计行（写前/写后哈希、mtime、调用者）；
 *  ② 守卫：mtime 有审计/基线 → 绿；外部脚本改了文件 → 红并点名；
 *  ③ `--baseline` 只给存量补一次，之后外部写入仍会红。
 *
 * 运行：node scripts/test/e2e-log-write-audit.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const SVC = path.join(DIST, 'main', 'services', 'logsAudit.js')
const GUARD = path.join(REPO, 'scripts', 'test', 'check-log-write-audit.cjs')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 日志写入留痕 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(SVC), SVC)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'log-audit-'))
const LOGS = path.join(TMP, 'docs', '执行日志')
const TD = path.join(TMP, 'task-data')
for (const d of [LOGS, TD]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(TMP, 'registry.yaml'), 'members: []\nprojects: []\nreleased: []\n', 'utf-8')
const LOG = path.join(LOGS, 'log_1.md')
fs.writeFileSync(LOG, '---\nid: log_1\n---\n正文一\n', 'utf-8')

function runGuard(argv = []) {
  let code = 0, out = ''
  try {
    out = execFileSync(process.execPath, [GUARD, ...argv], { encoding: 'utf8', env: { ...process.env, FC_DATA_DIR: TMP }, stdio: 'pipe' })
  } catch (e) { code = Number(e.status) || 1; out = String(e.stdout || '') }
  return { code, out }
}

// ① 没有任何审计/基线 → 红
{
  const r = runGuard()
  check('★★ 没有审计也没有基线 → 红并点名', r.code === 1 && /log_1\.md/.test(r.out), r.out.slice(0, 160))
}

// ② 一次性基线 → 绿
{
  const r = runGuard(['--baseline'])
  check('★★ --baseline 补存量后 → 绿', r.code === 0, r.out.slice(0, 160))
  const g = runGuard()
  check('★ 补完基线再查 → 绿', g.code === 0, g.out.slice(0, 160))
}

// ③ 产品写入 → 审计行
{
  const origResolve = Module._resolveFilename
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
    return origResolve.call(this, request, ...rest)
  }
  const data = require(path.join(DIST, 'main', 'data', 'index.js'))
  data.setDataDir(TMP)
  const { withLogAudit, logAuditPath } = require(SVC)
  withLogAudit(LOG, () => fs.writeFileSync(LOG, '---\nid: log_1\n---\n正文二\n', 'utf-8'))
  const rows = fs.readFileSync(logAuditPath(), 'utf-8').trim().split('\n').map((l) => JSON.parse(l))
  const row = rows[rows.length - 1]
  check('★★ 产品写入落了审计行', !!row && row.file === 'log_1.md' && row.caller === 'ui', JSON.stringify(row))
  check('★★ 审计行有写前/写后哈希与字节数',
    /^[0-9a-f]{8}$/.test(row.before) && /^[0-9a-f]{8}$/.test(row.after) && row.before !== row.after && row.bytes > 0,
    JSON.stringify(row))
  const g = runGuard()
  check('★★ 有审计行的写入 → 守卫绿', g.code === 0, g.out.slice(0, 160))
}

// ④ 外部脚本直接改（不经 withLogAudit）→ 红
{
  fs.writeFileSync(LOG, '---\nid: log_1\n---\n被外部改了\n', 'utf-8')
  const t = new Date(Date.now() + 5000)
  fs.utimesSync(LOG, t, t)
  const r = runGuard()
  check('★★ 外部写入 → 红并点名', r.code === 1 && /log_1\.md/.test(r.out), r.out.slice(0, 200))
  check('★ 报错说清是"有写入没留痕"', /有写入没留痕/.test(r.out), r.out.slice(0, 200))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
