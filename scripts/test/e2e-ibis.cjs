/**
 * S-01 IBIS 第一版数据层（2026-12-13）
 *
 * 照抄点：issue → position → argument；issue 可嵌套；argument 只能挂 position。
 * 第一版只做数据层 + 列表，不做图；这里钉解析/校验的硬规则。
 *
 * 判据：
 *   ① 三层能读出来（议题 / 方案 / pro-con）；
 *   ② 嵌套议题能摊平成带深度的列表，父在前子紧随；
 *   ③ 坏数据不当沉默：argument 挂 issue、id 重复、父不存在、自环、环、坏标题都进 problems；
 *   ④ 成环也不能把 flatten 卡死（不能无限递归）；
 *   ⑤ loadIbis 只读 `task-data/议题/<项目>.md`，缺文件 = exists:false（不是“没有议题”）。
 *
 * 运行：node scripts/test/e2e-ibis.cjs
 */
const path = require('path')
const fs = require('fs')
const Module = require('module')
const { mkTmpPath } = require('./_tmp.cjs')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const DIST = path.resolve(__dirname, '../../desktop/dist')
const { parseIbis, flattenIbis } = require(path.join(DIST, 'shared', 'ibis.js'))

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== S-01 IBIS 数据层 e2e ==')

const GOOD = [
  '## I-001 · 顶级议题',
  '- 状态: 待答',
  '- 来源: 用户原话',
  '',
  '### P-001 · 方案甲',
  '- 状态: 候选',
  '- pro: 支持甲',
  '- con: 反对甲',
  '',
  '### P-002 · 方案乙',
  '- 状态: 候选',
  '- con: 反对乙',
  '',
  '## I-002 · 子议题',
  '- 父议题: I-001',
  '- 状态: 已答',
  '',
  '### P-003 · 子方案',
  '- pro: 支持子方案',
  '',
].join('\n')

const doc = parseIbis(GOOD, 'demo')
check('★★ 读到 2 个议题', doc.issues.length === 2, JSON.stringify(doc.issues.map((x) => x.id)))
check('★ 顶级议题有 2 个方案', doc.issues[0].positions.length === 2, String(doc.issues[0].positions.length))
check('★ 方案甲有 pro + con 两条 argument',
  doc.issues[0].positions[0].arguments.length === 2
    && doc.issues[0].positions[0].arguments[0].stance === 'pro'
    && doc.issues[0].positions[0].arguments[1].stance === 'con',
  JSON.stringify(doc.issues[0].positions[0].arguments))
check('★ 子议题父指针读到了', doc.issues[1].parent === 'I-001', doc.issues[1].parent)
check('★★ 好数据 problems 为空', doc.problems.length === 0, JSON.stringify(doc.problems))

const flat = flattenIbis(doc.issues)
check('★★ 摊平后父在前、子紧随、带深度',
  flat.map((x) => x.id + ':' + x.depth).join(',') === 'I-001:0,I-002:1',
  flat.map((x) => x.id + ':' + x.depth).join(','))

// ── 坏数据：每条都要能定位，不许沉默 ──────────────────────────────────
const BAD = [
  '## I-001 · 坏议题',
  '- pro: argument 直接挂 issue',
  '## I-001 · 重复 id',
  '## I-002 · 父不存在',
  '- 父议题: I-999',
  '## I-003 · 自环',
  '- 父议题: I-003',
  '## I-004 · 环 A',
  '- 父议题: I-005',
  '## I-005 · 环 B',
  '- 父议题: I-004',
  '### X · 坏标题',
  '',
].join('\n')
const bad = parseIbis(BAD, 'demo')
const joined = bad.problems.join(' | ')
check('★★ argument 挂 issue 被标出', /argument 只能挂在 position/.test(joined), joined)
check('★★ 重复 id 被标出', /id 重复 I-001/.test(joined), joined)
check('★★ 父议题不存在被标出', /父议题 I-999 不存在/.test(joined), joined)
check('★★ 父议题不能是自己被标出', /不能是自己/.test(joined), joined)
check('★★ 父议题链成环被标出', /成环/.test(joined), joined)
check('★★ 认不出的三级标题被标出', /认不出的三级标题/.test(joined), joined)

let flattened = null
try { flattened = flattenIbis(bad.issues) } catch { flattened = 'threw' }
// 重复 id 只展示一次（否则列表里同一议题出现两行）；所以按**唯一 id** 数对。
const uniqueIds = new Set(bad.issues.map((x) => x.id)).size
check('★★ 成环数据不会把 flatten 卡死，也不丢唯一议题',
  Array.isArray(flattened) && flattened.length === uniqueIds,
  Array.isArray(flattened) ? String(flattened.length) + ' vs unique=' + uniqueIds : String(flattened))

// ── loadIbis：只读真实路径；缺文件/坏 id 分开说 ────────────────────────
const TEST_ROOT = mkTmpPath('fc-ibis-')
process.env.FC_TEST_USERDATA = TEST_ROOT
fs.mkdirSync(path.join(TEST_ROOT, 'task-data', '议题'), { recursive: true })
fs.writeFileSync(path.join(TEST_ROOT, 'registry.yaml'), 'projects: []\n', 'utf-8')
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(TEST_ROOT)
const ibisData = require(path.join(DIST, 'main', 'data', 'ibis.js'))

const missing = ibisData.loadIbis('demo')
check('★ 缺文件 = exists:false（不是“没有议题”）', missing.exists === false && missing.issues.length === 0, JSON.stringify(missing))
fs.writeFileSync(path.join(TEST_ROOT, 'task-data', '议题', 'demo.md'), GOOD, 'utf-8')
const loaded = ibisData.loadIbis('demo')
check('★★ loadIbis 读到真实文件（2 议题）', loaded.exists === true && loaded.issues.length === 2, JSON.stringify({ exists: loaded.exists, n: loaded.issues.length }))
check('★ 返回相对路径给界面显示', loaded.file === '议题/demo.md', loaded.file)
const badId = ibisData.loadIbis('../etc')
check('★ 非法项目 id 不拼路径，直接报错', badId.exists === false && /不合法/.test(badId.problems.join('')), JSON.stringify(badId))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
