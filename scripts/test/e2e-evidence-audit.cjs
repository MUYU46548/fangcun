#!/usr/bin/env node
/**
 * 「完成 = 证据存在」审计（2026-12-05 · 卡 `项目记忆缺的是产物事实…8b256e2d`）
 *
 * 钉四件：
 *  ① 只查「状态=完成」且属于该项目的卡（待办/进行中的引用不许算数）；
 *  ② commit 必须在本仓 `git cat-file -e` 得过；查不到就点名卡与哈希（司天 16/56 就是这么漏的）；
 *  ③ 文件必须存在；不存在点名卡与路径；
 *  ④ 仓库状态（分支 / 领先 main / 未提交）只读可查，不写仓库。
 *
 * 运行：node scripts/test/e2e-evidence-audit.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { spawnSync, execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const ART = path.join(DIST, 'main', 'services', 'evidenceAudit.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 完成 = 证据存在 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'evidence-audit-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
const GIT = path.join(TMP, 'repo')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash'), path.join(GIT, 'src')]) fs.mkdirSync(d, { recursive: true })

// 建一个真仓库：main 上 1 个提交，feature 上再 1 个（领先 main 1）
function git(args) {
  const r = spawnSync('git', ['-C', GIT, ...args], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + r.stderr)
  return String(r.stdout || '').trim()
}
git(['init', '-q', '-b', 'main'])
git(['config', 'user.email', 't@example.com'])
git(['config', 'user.name', 'test'])
fs.writeFileSync(path.join(GIT, 'src', 'a.ts'), 'export const a = 1\n', 'utf-8')
git(['add', '.'])
git(['commit', '-q', '-m', 'init'])
const COMMIT1 = git(['rev-parse', 'HEAD'])
git(['checkout', '-q', '-b', 'feat'])
fs.writeFileSync(path.join(GIT, 'src', 'b.ts'), 'export const b = 2\n', 'utf-8')
git(['add', '.'])
git(['commit', '-q', '-m', 'feat'])
const COMMIT2 = git(['rev-parse', 'HEAD'])

const registry = [
  'members: []',
  'projects:',
  '  - id: demo',
  '    name: 演示',
  `    repo: ${GIT.replace(/\\/g, '/')}`,
  'released: []',
  '',
].join('\n')
fs.writeFileSync(path.join(DATA, 'registry.yaml'), registry, 'utf-8')

function card(id, status, record) {
  return [
    '---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [demo]', `状态: ${status}`,
    '创建: 2026-01-01T00:00:00.000Z', '更新: 2026-12-05T00:00:00.000Z',
    `结果记录: ${record}`, '---', '', '## 方案', '- [ ] x', '',
  ].join('\n')
}
fs.writeFileSync(path.join(TD, 'done-good.md'), card('done-good', '完成', `commit ${COMMIT1}；文件 src/a.ts`), 'utf-8')
fs.writeFileSync(path.join(TD, 'done-bad-commit.md'), card('done-bad-commit', '完成', '提交 deadbeef'), 'utf-8')
fs.writeFileSync(path.join(TD, 'done-bad-file.md'), card('done-bad-file', '完成', '改的是 src/nope.ts'), 'utf-8')
fs.writeFileSync(path.join(TD, 'pending-bad.md'), card('pending-bad', '待办', 'commit deadbeefdeadbeef'), 'utf-8')
fs.writeFileSync(path.join(TD, 'done-body.md'), [
  '---', 'id: done-body', '标题: 正文里的证据', '项目: [demo]', '状态: 完成',
  '创建: 2026-01-01T00:00:00.000Z', '更新: 2026-12-05T00:00:00.000Z', '---',
  '`' + COMMIT2.slice(0, 8) + '` 已合并；见 src/b.ts', '',
].join('\n'), 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const { auditProjectEvidence, extractEvidenceRefs } = require(ART)

// ── ① 提取器 ─────────────────────────────────────────────────────────
{
  const r = extractEvidenceRefs('改了什么：commit 1234abcd，提交 `89abcdef`，文件 src/a.ts 与 E:/x/y.png')
  check('★★ 认 commit 关键字后的哈希', r.commits.includes('1234abcd'), JSON.stringify(r.commits))
  check('★★ 认反引号里的哈希', r.commits.includes('89abcdef'), JSON.stringify(r.commits))
  check('★ 认带扩展名的文件路径', r.files.includes('src/a.ts') && r.files.includes('E:/x/y.png'), JSON.stringify(r.files))
  check('★ 不把 URL 当文件', !extractEvidenceRefs('见 https://example.com/a.ts').files.some((f) => /^https?:/i.test(f)))
}

// ── ② 真审计 ─────────────────────────────────────────────────────────
const r = auditProjectEvidence('demo')
console.log('     审计：完成卡=' + r.completedCards + ' commit=' + r.commitsChecked + ' 文件=' + r.filesChecked
  + ' 缺 commit=' + r.missingCommits.length + ' 缺文件=' + r.missingFiles.length)
check('★★ 读得到仓库（ok=true）', r.ok === true && !r.error, String(r.error))
check('★★ 只查完成卡：4 张完成，待办不参与', r.completedCards === 4, String(r.completedCards))
check('★★ 存在的 commit 不误报（rev-parse 的完整哈希）',
  !r.missingCommits.some((m) => m.hash === COMMIT1.toLowerCase()), JSON.stringify(r.missingCommits))
check('★★ 不存在的 commit 精确点名卡与哈希',
  r.missingCommits.length === 1 && r.missingCommits[0].hash === 'deadbeef' && r.missingCommits[0].card === 'done-bad-commit',
  JSON.stringify(r.missingCommits))
check('★★ 待办卡里的坏哈希不算（不是"完成"）',
  !r.missingCommits.some((m) => m.card === 'pending-bad'), JSON.stringify(r.missingCommits))
check('★★ 不存在的文件精确点名', r.missingFiles.length === 1
  && r.missingFiles[0].file === 'src/nope.ts' && r.missingFiles[0].card === 'done-bad-file', JSON.stringify(r.missingFiles))
check('★★ 正文里的短哈希也能核（`' + COMMIT2.slice(0, 8) + '`）',
  !r.missingCommits.some((m) => m.hash === COMMIT2.slice(0, 8).toLowerCase()), JSON.stringify(r.missingCommits))
check('★ 仓库状态只读可查：分支 feat / 领先 main 1',
  r.branch === 'feat' && r.aheadMain === 1, JSON.stringify({ b: r.branch, a: r.aheadMain }))

// ── ③ 只读：审计前后仓库 HEAD 与工作区不变 ────────────────────────────
{
  const headBefore = git(['rev-parse', 'HEAD'])
  const statusBefore = git(['status', '--porcelain'])
  auditProjectEvidence('demo')
  check('★★ 审计不写仓库（HEAD / 工作区前后一致）',
    git(['rev-parse', 'HEAD']) === headBefore && git(['status', '--porcelain']) === statusBefore)
}

// ── ④ 命令行入口：有缺口 → 非零退出 ──────────────────────────────────
{
  let code = 0
  try {
    execFileSync(process.execPath, [path.join(REPO, 'scripts', 'audit-evidence.cjs'), '--project', 'demo', '--json'], {
      encoding: 'utf8', env: { ...process.env, FC_DATA_DIR: DATA }, stdio: 'pipe',
    })
  } catch (e) { code = Number(e.status) || 1 }
  check('★★ 有查不到的 commit/文件 → 审计脚本非零退出', code !== 0, String(code))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
