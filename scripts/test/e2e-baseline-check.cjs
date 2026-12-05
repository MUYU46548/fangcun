#!/usr/bin/env node
/**
 * 基线对照（2026-12-05 · 卡 `项目记忆缺的是产物事实…8b256e2d`）
 *
 * 钉三件：
 *  ① 一致 → 退出 0；变了 → 退出 1；文件没了 → 退出 1（不许静默）；
 *  ② `--project` 只算该项目的产物；
 *  ③ 只读：不写任何文件、不碰记忆库。
 *
 * 运行：node scripts/test/e2e-baseline-check.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const SCRIPT = path.join(REPO, 'scripts', 'baseline-check.cjs')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 基线对照 ==')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-'))
const DATA = path.join(TMP, 'data')
const CLAIMS = path.join(DATA, 'memory', 'claims')
fs.mkdirSync(CLAIMS, { recursive: true })
const ART = path.join(DATA, 'build', 'base.png')
fs.mkdirSync(path.dirname(ART), { recursive: true })
fs.writeFileSync(ART, 'baseline-bytes')
const HASH = crypto.createHash('sha256').update(fs.readFileSync(ART)).digest('hex')

function claim(name, project, line) {
  return ['---', `id: ${name}`, `项目: ${project}`, '状态: 有效', '---', '', '## 记忆', '', '一句话', '', '## 证据', '', line, ''].join('\n')
}
fs.writeFileSync(path.join(CLAIMS, 'mem-ok.md'), claim('mem-ok', 'sitian', `产物: path=build/base.png sha256=${HASH} cmd=node gen.cjs`), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-bad.md'), claim('mem-bad', 'other', '产物: path=build/base.png sha256=' + '0'.repeat(64)), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-missing.md'), claim('mem-missing', 'other', '产物: path=build/nope.png sha256=' + '1'.repeat(64)), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-none.md'), claim('mem-none', 'sitian', '没有登记产物'), 'utf-8')

function run(argv) {
  let code = 0, out = ''
  try {
    out = execFileSync(process.execPath, [SCRIPT, ...argv], {
      encoding: 'utf8', env: { ...process.env, FC_DATA_DIR: DATA }, stdio: 'pipe',
    })
  } catch (e) {
    code = Number(e.status) || 1
    out = String(e.stdout || '')
  }
  return { code, out }
}
function hashTree(dir) {
  const h = crypto.createHash('sha256')
  for (const n of fs.readdirSync(dir).sort()) {
    const p = path.join(dir, n)
    if (fs.statSync(p).isFile()) h.update(n).update(fs.readFileSync(p))
  }
  return h.digest('hex')
}

const before = hashTree(CLAIMS)

// ① sitian：一条一致、一条无产物 → 退出 0
{
  const r = run(['--project', 'sitian', '--json'])
  const d = JSON.parse(r.out)
  check('★★ 一致 → 退出 0', r.code === 0, String(r.code))
  check('★ 只算该项目的产物（sitian 1 条）', d.total === 1 && d.rows[0].status === 'identical', JSON.stringify(d.rows))
  check('★ 没登记产物的 claim 不产生行', !d.rows.some((x) => x.claim === 'mem-none.md'))
}

// ② other：一条变了、一条文件没了 → 退出 1，且两种状态都点名
{
  const r = run(['--project', 'other', '--json'])
  const d = JSON.parse(r.out)
  check('★★ 有 changed/missing → 退出 1', r.code === 1, String(r.code))
  check('★★ 变了：点名 changed', d.rows.some((x) => x.claim === 'mem-bad.md' && x.status === 'changed'), JSON.stringify(d.rows))
  check('★★ 没了：点名 missing', d.rows.some((x) => x.claim === 'mem-missing.md' && x.status === 'missing'), JSON.stringify(d.rows))
}

// ③ 改动文件后，一致的那条变 changed
{
  fs.writeFileSync(ART, 'different-bytes')
  const r = run(['--project', 'sitian', '--json'])
  const d = JSON.parse(r.out)
  check('★★ 产物被改 → 同一 claim 报 changed', d.rows[0].status === 'changed' && r.code === 1, JSON.stringify(d.rows))
}

// ④ 只读
check('★★ 只读：跑完 memory/claims 逐字节不变', hashTree(CLAIMS) === before)

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
