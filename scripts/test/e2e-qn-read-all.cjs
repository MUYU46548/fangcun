#!/usr/bin/env node
/**
 * qn_get 读全 / 分页 e2e（2026-12-22 · 卡 44e98f19）
 *
 * 来源：用户 2026-12-20 原话“Q15–Q30 被截断了，说明问卷也是废物功能，AI根本读不到问卷”。
 * 本套用真实已批准的 30 题卷验证：
 *   · 默认 full 一次读全 30/30（returned == total，不静默截断）；
 *   · view=answers 短答案视图 30 条一次读全，且不含题目/选项定义；
 *   · 截断（limit=10）时 truncated=true 且有 nextCursor，按游标翻页能读全 30/30；
 *   · 只读：卷与答案文件逐字节不变。
 *
 * 运行：node scripts/test/e2e-qn-read-all.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const SRC_Q = path.join(REPO, 'task-data', 'questionnaires', '1220-规划问卷第二层-30题.md')
const SRC_A = path.join(REPO, 'task-data', 'questionnaires', '1220-规划问卷第二层-30题.answers.json')
const NAME = '1220-规划问卷第二层-30题'

const TMP = mkTmp('qn-read-all-')
const DATA = path.join(TMP, 'data')
const QDIR = path.join(DATA, 'task-data', 'questionnaires')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
for (const d of [DATA, path.join(DATA, 'task-data'), QDIR, process.env.FC_TEST_USERDATA]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'projects:\n  - id: fangcun-base\n    name: 方寸\n    repo: .\n', 'utf-8')
fs.copyFileSync(SRC_Q, path.join(QDIR, NAME + '.md'))
fs.copyFileSync(SRC_A, path.join(QDIR, NAME + '.answers.json'))

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}
function call(args) {
  const r = tools.handleMCPToolCall('qn_get', args)
  const text = r && r.content && r.content[0] ? r.content[0].text : ''
  try { return JSON.parse(text) } catch { return { raw: text } }
}

const deckBefore = fs.readFileSync(path.join(QDIR, NAME + '.md'), 'utf-8')
const answersBefore = fs.readFileSync(path.join(QDIR, NAME + '.answers.json'), 'utf-8')
const srcAnswers = JSON.parse(answersBefore).answers
const expectedIds = Object.keys(srcAnswers)

console.log('== ① 默认 full：真实 30 题已批准卷一次读全 ==')
{
  const r = call({ deck: NAME })
  check('★★ 已批准的真实 30 题卷：total=30 / returned=30 / truncated=false',
    r.ok === true && r.status === '已批准' && r.total === 30 && r.returned === 30
      && r.truncated === false && r.nextCursor === '' && r.view === 'full',
    JSON.stringify({ ok: r.ok, status: r.status, total: r.total, returned: r.returned, truncated: r.truncated, nextCursor: r.nextCursor, view: r.view }))
  const ids = (r.questions || []).map((q) => q.id)
  check('★★ Q15–Q30 全在返回里（不再只到 Q14）',
    ['Q15', 'Q16', 'Q17', 'Q18', 'Q19', 'Q20', 'Q21', 'Q22', 'Q23', 'Q24', 'Q25', 'Q26', 'Q27', 'Q28', 'Q29', 'Q30'].every((id) => ids.includes(id)),
    ids.join(','))
  check('★★ 30 条答案都能逐题对上（pick / amend 原答案）',
    expectedIds.every((id) => {
      const q = (r.questions || []).find((x) => x.id === id)
      const a = srcAnswers[id]
      if (!q || !q.answer) return false
      return q.answer.kind === a.kind
        && (a.kind === 'pick' ? q.answer.k === a.k : q.answer.text === a.text)
    }), 'questions=' + ids.length)
}

console.log('\n== ② view=answers：短答案视图一次读全、不含题干/选项 ==')
{
  const r = call({ deck: NAME, view: 'answers' })
  check('★★ answers 视图 30 条一次读全',
    r.ok === true && r.view === 'answers' && r.total === 30 && r.returned === 30
      && r.truncated === false && r.nextCursor === '' && Array.isArray(r.answers) && r.answers.length === 30,
    JSON.stringify({ view: r.view, total: r.total, returned: r.returned, truncated: r.truncated, answers: r.answers && r.answers.length }))
  check('★ answers 视图只含答案字段（不返回题目与选项定义）',
    (r.answers || []).every((a) => !('ask' in a) && !('line' in a) && !('options' in a)
      && 'kind' in a && 'amended' in a) && !('questions' in r),
    JSON.stringify((r.answers || [])[0] || null))
  check('★★ Q15–Q30 的答案原文都在短视图里',
    ['Q15', 'Q16', 'Q17', 'Q18', 'Q19', 'Q20', 'Q21', 'Q22', 'Q23', 'Q24', 'Q25', 'Q26', 'Q27', 'Q28', 'Q29', 'Q30'].every((id) => {
      const a = (r.answers || []).find((x) => x.id === id)
      const src = srcAnswers[id]
      return a && a.kind === src.kind && (src.kind === 'pick' ? a.k === src.k : a.text === src.text)
    }), 'ids=' + (r.answers || []).map((x) => x.id).join(','))
}

console.log('\n== ③ 分页：截断必有 truncated=true + nextCursor，按游标能读全 ==')
{
  const r1 = call({ deck: NAME, limit: 10 })
  check('★★ limit=10 → returned=10 / truncated=true / nextCursor=10',
    r1.ok === true && r1.total === 30 && r1.returned === 10 && r1.truncated === true
      && r1.nextCursor === '10' && (r1.questions || []).length === 10,
    JSON.stringify({ total: r1.total, returned: r1.returned, truncated: r1.truncated, nextCursor: r1.nextCursor }))
  const all = []
  let cursor = '0'
  let pages = 0
  let bad = ''
  while (pages < 10) {
    pages++
    const r = call({ deck: NAME, offset: Number(cursor), limit: 10 })
    if (!r.ok || !Array.isArray(r.questions)) { bad = JSON.stringify(r).slice(0, 200); break }
    all.push(...r.questions.map((q) => q.id))
    if (r.returned !== r.questions.length) { bad = 'returned mismatch'; break }
    if (r.truncated) {
      if (!r.nextCursor) { bad = 'truncated without nextCursor'; break }
      cursor = r.nextCursor
      continue
    }
    if (r.nextCursor !== '') { bad = 'unexpected nextCursor'; break }
    break
  }
  check('★★ 按 nextCursor 翻页能读全 30/30（无重复、恰好 30 条）',
    !bad && all.length === 30 && new Set(all).size === 30 && expectedIds.every((id) => all.includes(id)),
    bad || `pages=${pages} got=${all.length}`)
}

console.log('\n== ④ 只读：卷与答案文件逐字节不变 ==')
{
  check('★★ qn_get 不写卷 / 不改旧答案',
    fs.readFileSync(path.join(QDIR, NAME + '.md'), 'utf-8') === deckBefore
      && fs.readFileSync(path.join(QDIR, NAME + '.answers.json'), 'utf-8') === answersBefore)
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('失败明细：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail === 0 ? 0 : 1)
