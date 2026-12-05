#!/usr/bin/env node
/**
 * 「过期」标记（2026-12-05 · 卡 项目记忆…8b256e2d）
 *
 * 钉：
 *  ① 标记 / 取消标记只改 frontmatter 一行，UTF-8 无 BOM；
 *  ② 过期条目：默认检索不返回、项目简报不返回；`include_expired` 才返回；
 *  ③ 不是撤销（状态仍为有效），数据还在。
 *
 * 运行：node scripts/test/e2e-memory-expire.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const MEM = path.join(DIST, 'main', 'services', 'memory.js')
const SCRIPT = path.join(REPO, 'scripts', 'memory-expire.cjs')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 记忆过期标记 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(MEM), MEM)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-expire-'))
const DATA = path.join(TMP, 'data')
const CLAIMS = path.join(DATA, 'memory', 'claims')
fs.mkdirSync(CLAIMS, { recursive: true })
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'members: []\nprojects:\n  - id: demo\n    name: 演示\nreleased: []\n', 'utf-8')

function claim(id, project, line) {
  return ['---', `id: ${id}`, '类型: 事实', '可信度: 0.8', '重要度: 4', `项目: ${project}`,
    '适用范围: 跨项目', '状态: 有效', '来源: 夹具', '时间: 2026-12-05T00:00:00+08:00',
    '半衰期: 0', '钉住: false', '召回权重: 1', 'tags: []', '格式: 2', '---', '',
    '## 记忆', '', line, '', '## 证据', '', '夹具证据', ''].join('\n')
}
fs.writeFileSync(path.join(CLAIMS, 'mem-a.md'), claim('mem-a', 'demo', '夹具甲：旧版本结论'), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-b.md'), claim('mem-b', 'demo', '夹具乙：现行结论'), 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const { searchMemory, memoryBriefing } = require(MEM)

function run(argv) {
  let code = 0, out = ''
  try {
    out = execFileSync(process.execPath, [SCRIPT, ...argv], { encoding: 'utf8', env: { ...process.env, FC_DATA_DIR: DATA }, stdio: 'pipe' })
  } catch (e) { code = Number(e.status) || 1; out = String(e.stdout || '') + String(e.stderr || '') }
  return { code, out }
}

// ① 标记
{
  const r = run(['mem-a'])
  check('★★ 标记成功（退出 0）', r.code === 0, r.out)
  const t = fs.readFileSync(path.join(CLAIMS, 'mem-a.md'), 'utf-8')
  check('★★ frontmatter 多了一行「过期: true」', /^过期: true$/m.test(t), t.slice(0, 200))
  check('★ 原内容一个字没动（claim/证据仍在）', t.includes('夹具甲：旧版本结论') && t.includes('夹具证据'))
  check('★ 仍是「有效」状态（过期 ≠ 撤销）', /^状态: 有效$/m.test(t))
  check('★ 无 BOM', fs.readFileSync(path.join(CLAIMS, 'mem-a.md'))[0] !== 0xef)
}

// ② 默认检索 / 简报不返回过期
{
  const r = searchMemory({ q: '夹具' })
  const ids = (r.items || r.rows || []).map((x) => x.id)
  check('★★ 默认检索不返回过期条目', !ids.includes('mem-a') && ids.includes('mem-b'), JSON.stringify(ids))
  const r2 = searchMemory({ q: '夹具', includeExpired: true })
  const ids2 = (r2.items || r2.rows || []).map((x) => x.id)
  check('★★ include_expired 能翻到过期条目', ids2.includes('mem-a'), JSON.stringify(ids2))
  const b = memoryBriefing('demo', undefined, { record: false })
  const bids = (b.items || []).map((x) => x.id)
  check('★★ 项目简报不返回过期条目', !bids.includes('mem-a') && bids.includes('mem-b'), JSON.stringify(bids))
}

// ③ 取消过期
{
  const r = run(['mem-a', '--undo'])
  check('★★ 取消过期成功', r.code === 0, r.out)
  const t = fs.readFileSync(path.join(CLAIMS, 'mem-a.md'), 'utf-8')
  check('★★ 「过期」行被移除', !/^过期\s*:/m.test(t), t.slice(0, 160))
  const r2 = searchMemory({ q: '夹具' })
  const ids = (r2.items || r2.rows || []).map((x) => x.id)
  check('★★ 取消后默认检索又能看到', ids.includes('mem-a'), JSON.stringify(ids))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
