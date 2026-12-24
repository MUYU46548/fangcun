#!/usr/bin/env node
/**
 * 交付前结论卡（2026-12-06 · P26）
 *
 * 病根：方寸的「待验收」只看有没有结果记录，没人替用户先挑一次错。
 * L3 的产物是一张 **review-verdict 结论卡**：结论 / 打回理由 / 会错条件 / 证据。
 *
 * 这一套钉四件事：
 *  ① 默认关：`reviewVerdictProjects` 为空时，任何卡进待验收都不要求结论卡；
 *  ② 开了的项目：没关联结论卡 → `verdict-required`；
 *  ③ 结论=打回 / 通过但没证据 / 会错条件太虚 → 拒；
 *  ④ 结论=通过 + 证据能指回文件 → 放，且状态真的变。
 *
 * 运行：node scripts/test/e2e-review-verdict.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'review-verdict-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
const USERDATA = path.join(TMP, 'userdata')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.mkdirSync(USERDATA, { recursive: true })
process.env.FC_TEST_USERDATA = USERDATA
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: ' + JSON.stringify(REPO.replace(/\\/g, '/'))
  + '\n  - id: other\n    name: 别的\n    repo: ' + JSON.stringify(REPO.replace(/\\/g, '/')) + '\nreleased: []\n', 'utf-8')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

function card(id, status, type, body, project = 'fangcun-base') {
  return [
    '---', `id: ${id}`, `标题: 夹具 ${id}`, `项目: [${project}]`, `状态: ${status}`,
    `type: ${type || 'task'}`, '创建: 1000', '更新: 1000', '---', body,
  ].join('\n')
}
const IQ = [
  '## 开工拷问',
  '- 证据：desktop/src/main/mcp/tools.ts:1',
  '- 最小改动：只改 desktop/src/shared/reviewVerdict.ts，不改界面',
  '- 完成判据：cmd: node scripts/test/e2e-review-verdict.cjs',
  '- 反例：如果只查结论不查证据，通过就是走形式',
  '- 替代方案：只加提示词不设闸，已实测无效',
  '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）',
  '- Spec: S-04',
].join('\n')
const RESULT = [
  '## 结果记录',
  '- cmd: node scripts/test/e2e-review-verdict.cjs → 12 / 0',
].join('\n')
const PASS_VERDICT = [
  '## 结论卡',
  '- 结论：通过',
  '- 会错条件：如果没跑 e2e 就通过；如果证据指不回文件',
  '- 证据：desktop/src/main/mcp/tools.ts:1',
].join('\n')
const BAD_VERDICT = [
  '## 结论卡',
  '- 结论：打回',
  '- 打回理由：结果记录里没有可查证据',
  '- 会错条件：如果只看文案；如果不跑测试',
  '- 证据：desktop/src/main/mcp/tools.ts:1',
].join('\n')
const NO_EVIDENCE_VERDICT = [
  '## 结论卡',
  '- 结论：通过',
  '- 会错条件：如果没跑测试；如果没有对照',
  '- 证据：我看了，没问题',
].join('\n')

fs.writeFileSync(path.join(TD, 'deliver.md'), card('deliver', '待办', '', `${IQ}\n\n${RESULT}\n\n- 结论卡：verdict-pass`), 'utf-8')
fs.writeFileSync(path.join(TD, 'no-verdict.md'), card('no-verdict', '待办', '', `${IQ}\n\n${RESULT}`), 'utf-8')
fs.writeFileSync(path.join(TD, 'bad-verdict.md'), card('bad-verdict', '待办', '', `${IQ}\n\n${RESULT}\n\n- 结论卡：verdict-bad`), 'utf-8')
fs.writeFileSync(path.join(TD, 'no-evidence.md'), card('no-evidence', '待办', '', `${IQ}\n\n${RESULT}\n\n- 结论卡：verdict-noevidence`), 'utf-8')
fs.writeFileSync(path.join(TD, 'other.md'), card('other', '待办', '', `${IQ}\n\n${RESULT}`, 'other'), 'utf-8')
fs.writeFileSync(path.join(TD, 'verdict-pass.md'), card('verdict-pass', '完成', 'review-verdict', PASS_VERDICT), 'utf-8')
fs.writeFileSync(path.join(TD, 'verdict-bad.md'), card('verdict-bad', '完成', 'review-verdict', BAD_VERDICT), 'utf-8')
fs.writeFileSync(path.join(TD, 'verdict-noevidence.md'), card('verdict-noevidence', '完成', 'review-verdict', NO_EVIDENCE_VERDICT), 'utf-8')

const SHARED = path.join(DIST, 'shared', 'reviewVerdict.js')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(SHARED), SHARED)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}
const { checkReviewVerdict, reviewGate, parseReviewVerdict } = require(SHARED)

console.log('== ① 结论卡口径 ==')
check('★★ 通过 + 会错条件 + 证据 → 过', checkReviewVerdict(PASS_VERDICT).ok === true,
  JSON.stringify(checkReviewVerdict(PASS_VERDICT)))
check('★★ 打回 → 拒（这张卡不能进待验收）', checkReviewVerdict(BAD_VERDICT).ok === false)
check('★★ 通过但证据是“我看了” → 拒', (() => {
  const r = checkReviewVerdict(NO_EVIDENCE_VERDICT)
  return r.ok === false && r.weak.some((w) => w.key === '证据')
})())
check('★★ 缺「会错条件」→ 点名', (() => {
  const r = checkReviewVerdict('## 结论卡\n- 结论：通过\n- 证据：x.ts\n')
  return r.ok === false && r.missing.includes('会错条件')
})())
check('★ 全角冒号也认', parseReviewVerdict(PASS_VERDICT).conclusion === '通过')

console.log('\n== ② 默认关 / 开了才拦 ==')
check('★★ 默认关：空项目表 → required=false',
  reviewGate('待验收', 'fangcun-base', [], null).required === false)
check('★★ 没关联结论卡 → verdict-required',
  reviewGate('待验收', 'fangcun-base', ['fangcun-base'], null).code === 'verdict-required')
check('★★ 打回结论 → 拒',
  reviewGate('待验收', 'fangcun-base', ['fangcun-base'], BAD_VERDICT).ok === false)
check('★★ 通过但没证据 → 拒',
  reviewGate('待验收', 'fangcun-base', ['fangcun-base'], NO_EVIDENCE_VERDICT).ok === false)
check('★★ 通过 + 证据 → 放',
  reviewGate('待验收', 'fangcun-base', ['fangcun-base'], PASS_VERDICT).ok === true)

// ── ③ MCP 真入口 ───────────────────────────────────────────────────────
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const prefs = require(path.join(DIST, 'main', 'services', 'prefs.js'))
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))
const call = (name, args) => {
  const r = tools.handleMCPToolCall(name, args || {})
  const txt = r && r.content && r.content[0] && r.content[0].text
  let body = null
  try { body = JSON.parse(txt) } catch { body = { raw: txt } }
  return { isError: !!(r && r.isError), body }
}
const statusOf = (id) => {
  const t = fs.readFileSync(path.join(TD, id + '.md'), 'utf8')
  const m = t.match(/^状态:\s*(.+)$/m)
  return m ? m[1].trim() : '(none)'
}

console.log('\n== ③ MCP 接线（开了 fangcun-base）==')
prefs.setPref('reviewVerdictProjects', ['fangcun-base'])
const a = call('move_status', { id: 'no-verdict', status: '待验收' })
check('★★ 没关联结论卡 → move_status 待验收被拒',
  a.isError === true && a.body.code === 'verdict-required', JSON.stringify(a.body))
check('★★ 被拒后状态不动', statusOf('no-verdict') === '待办', statusOf('no-verdict'))

const b = call('move_status', { id: 'deliver', status: '待验收' })
check('★★ 关联“通过 + 证据”的结论卡 → 放',
  b.isError === false && b.body.ok === true, JSON.stringify(b.body))
check('★★ 放行后状态真的变了', statusOf('deliver') === '待验收', statusOf('deliver'))

const c = call('update_task', { id: 'bad-verdict', fields: { status: '待验收' } })
check('★★ update_task 绕道也被拒（打回结论）',
  c.isError === true && c.body.code === 'verdict-required', JSON.stringify(c.body))

console.log('\n== ④ 默认关时不误伤别的项目 ==')
const d = call('move_status', { id: 'other', status: '待验收' })
check('★★ 没开结论卡的项目 → 不要求 verdict（不误伤）',
  d.isError === false && d.body.ok === true, JSON.stringify(d.body))

// 源码接线
const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'mcp', 'tools.ts'), 'utf-8')
check('★★ 两条写路径都接线 reviewCheckForCard', (src.match(/reviewCheckForCard\(/g) || []).length >= 2)
check('★★ 默认关：reviewVerdictProjects 不在初始化里被写成全开',
  /reviewVerdictProjects/.test(src) && !/reviewVerdictProjects['"]?\s*[:=]\s*\['/.test(src))

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail ? 1 : 0)
