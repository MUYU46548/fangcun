#!/usr/bin/env node
/**
 * 「等你」从证据算（2026-12-05 · 卡 `等你从证据算…bb7230c8`）
 *
 * 由来：暮雨「我点掉的东西还来问我？」。病根是 plan-memo 的任务状态永远「待审批」，
 * 而备忘状态早已「已采纳」——谁读任务状态谁就报假。
 *
 * 这套守卫钉四件事（都用真数据形状，不用手写摘要）：
 *  ① 审计只认证据：已采纳的备忘 / 已批准的卷 / 有效记忆 一条都不进「等你」；
 *  ② 该进的都进：待读备忘、未批准卷、待审批记忆/卡/决策、待验收卡；
 *  ③ MCP `list_tasks` 默认不把 plan-memo 当任务；显式 include_memos 时带出 `memo_status`；
 *  ④ `get_task` / `search_tasks` 带 `memo_status`，agent 不会把「已采纳」读成「待审批」。
 *
 * 运行：node scripts/test/e2e-pending-evidence.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const ART = path.join(DIST, 'main', 'services', 'pendingEvidence.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 「等你」从证据算 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

// 数据层依赖 electron —— 与其它 e2e 用同一个桩
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-ev-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash'), path.join(TD, 'questionnaires'), path.join(DATA, 'memory', 'claims')]) {
  fs.mkdirSync(d, { recursive: true })
}
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'members: []\nprojects:\n  - id: demo\n    name: 演示\nreleased: []\n', 'utf-8')

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const qn = require(path.join(DIST, 'main', 'data', 'questionnaires.js'))
const mem = require(path.join(DIST, 'main', 'services', 'memory.js'))
const { auditPendingEvidence } = require(ART)

// ── 夹具：卡 / 备忘 ────────────────────────────────────────────────────
function card(id, status, extra = '') {
  return ['---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [demo]', `状态: ${status}`, '创建: 1000', '更新: 1000', extra, '---', '', `## 方案`, '- [ ] x', ''].join('\n')
}
fs.writeFileSync(path.join(TD, 'memo-done.md'), card('memo-done', '待审批', 'type: plan-memo\nplan_memo_status: 已采纳'), 'utf-8')
fs.writeFileSync(path.join(TD, 'memo-read.md'), card('memo-read', '待审批', 'type: plan-memo\nplan_memo_status: 待读'), 'utf-8')
fs.writeFileSync(path.join(TD, 'review.md'), card('review', '待验收'), 'utf-8')
fs.writeFileSync(path.join(TD, 'card-pending.md'), card('card-pending', '待审批'), 'utf-8')
fs.writeFileSync(path.join(TD, 'todo.md'), card('todo', '待办'), 'utf-8')

// ── 夹具：问卷（用真 createDeck / writeAnswers，别手搓格式）────────────
const spec = (deck, title) => ({
  deck, title, project: 'demo', boundary: '只决定测试范围',
  glossary: [{ term: '待我处理', plain: '顶栏那个数字：所有等你点的事' }],
  questions: [{
    id: 'A1', nav: '测试', ask: '选哪个？',
    now: '现在这道题还没答（夹具 1 条）',
    notAnswer: '不答就继续挂在待我处理里',
    options: [
      { k: 'A', t: '甲', d: '代价甲', daily: '明天按甲走', rollback: '重答即可改回' },
      { k: 'B', t: '乙', d: '代价乙', daily: '明天按乙走', rollback: '重答即可改回' },
    ],
    opinion: 'A：夹具里只有 1 条路径，先验甲的代价',
    line: '选 A 后 3 轮内仍复发 → 视为违约',
  }],
})
const d1 = qn.createDeck({ spec: spec('deck-pending', '待答卷') })
const d2 = qn.createDeck({ spec: spec('deck-approved', '已批准卷') })
check('★ 夹具问卷创建成功', d1.ok === true && d2.ok === true, String(d1.error || d2.error))
qn.writeAnswers('deck-approved', { answers: { A1: { kind: 'pick', text: 'A' } }, approvedAt: '2026-12-05T01:00:00.000Z' })

// ── 夹具：记忆（真 createMemory）──────────────────────────────────────
const m1 = mem.createMemory({ type: '事实', claim: '待批记忆', evidence: '证据原文', source: '测试夹具', why: '待批记忆夹具：漏记会误判' }, { pending: true })
const m2 = mem.createMemory({ type: '事实', claim: '有效记忆', evidence: '证据原文', source: '测试夹具', why: '有效记忆夹具：漏记会误判' })
check('★ 夹具记忆创建成功', m1.ok === true && m2.ok === true, String(m1.error || m2.error))

// ── 夹具：决策 ────────────────────────────────────────────────────────
fs.writeFileSync(path.join(TD, 'decisions.md'), [
  '# 决策记录（决策卡）',
  '',
  '## D-001 测试：待批决策',
  '- 日期: 2026-12-05',
  '- 状态: 待审批',
  '- 项目: demo',
  '- 出处: 测试',
  '',
  '## D-002 测试：有效决策',
  '- 日期: 2026-12-05',
  '- 状态: 有效',
  '- 项目: demo',
  '- 出处: 测试',
  '',
].join('\n'), 'utf-8')

// ── ① 审计 ────────────────────────────────────────────────────────────
const r = auditPendingEvidence()
console.log('     审计：total=' + r.total + ' byKind=' + JSON.stringify(r.byKind))
const ids = r.items.map((x) => `${x.kind}:${x.id}`)
check('★★ 已采纳的备忘不进「等你」', !ids.some((x) => x.includes('memo-done')), ids.join(','))
check('★★ 已批准的问卷不进「等你」', !ids.some((x) => x.includes('deck-approved')), ids.join(','))
check('★★ 有效记忆不进「等你」', !r.items.some((x) => x.title === '有效记忆'), ids.join(','))
check('★ 待读备忘进', ids.includes('memo:memo-read'), ids.join(','))
check('★ 未批准问卷进', ids.includes('deck:deck-pending'), ids.join(','))
check('★ 待审批记忆进', r.items.some((x) => x.title === '待批记忆'), ids.join(','))
check('★ 待验收卡进（review）', ids.includes('review:review'), ids.join(','))
check('★ 待审批普通卡进（card）', ids.includes('card:card-pending'), ids.join(','))
check('★ 待办卡不进（它不是"等你"）', !ids.some((x) => x.includes('todo')), ids.join(','))
check('★ 待审批决策进', ids.includes('decision:D-001'), ids.join(','))
check('★ 有效决策不进', !ids.some((x) => x.includes('D-002')), ids.join(','))
check('★★ 每条都带依据（不是"状态说它是"）',
  r.items.every((x) => typeof x.evidence === 'string' && x.evidence.length >= 6), JSON.stringify(r.items.map((x) => x.evidence)))
check('★★ 条数 == 6（不多报不多漏）', r.total === 6, String(r.total))
check('★ 读全了 → ok', r.ok === true, String(r.error))

// ── ② MCP 口径 ────────────────────────────────────────────────────────
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))
function call(name, args) {
  const out = tools.handleMCPToolCall(name, args || {})
  const txt = out && out.content && out.content[0] && out.content[0].text
  try { return JSON.parse(txt) } catch { return { raw: txt } }
}
const list = call('list_tasks', { view: 'active' })
const listIds = (Array.isArray(list) ? list : []).map((t) => t.id)
check('★★ list_tasks 默认不把 plan-memo 当任务', !listIds.includes('memo-done') && !listIds.includes('memo-read'), JSON.stringify(listIds))
check('★ list_tasks 仍带普通卡', listIds.includes('review') && listIds.includes('card-pending'), JSON.stringify(listIds))
const listMemos = call('list_tasks', { view: 'active', include_memos: true })
const doneRow = (Array.isArray(listMemos) ? listMemos : []).find((t) => t.id === 'memo-done')
check('★★ include_memos 时带出 memo_status=已采纳', doneRow && doneRow.memo_status === '已采纳', JSON.stringify(doneRow))

const one = call('get_task', { id: 'memo-done' })
check('★★ get_task 同时给任务状态与备忘状态（agent 不会读错）',
  one && one.status === '待审批' && one.memo_status === '已采纳' && one.is_memo === true, JSON.stringify({ status: one && one.status, memo: one && one.memo_status }))

const found = call('search_tasks', { query: 'memo-done' })
const memoHit = (Array.isArray(found) ? found : []).find((t) => t.id === 'memo-done')
check('★★ search_tasks 带 memo_status', memoHit && memoHit.memo_status === '已采纳', JSON.stringify(memoHit))

// ── ③ 接线守卫：审计入口真的被 agent 侧文档/规则引用 ─────────────────────
const { execFileSync } = require('child_process')
const auditScript = path.join(REPO, 'scripts', 'audit-pending.cjs')
check('★★ 只读审计脚本在（agent 报「等你」前必须先跑它）', fs.existsSync(auditScript), auditScript)
if (fs.existsSync(auditScript)) {
  const out = execFileSync(process.execPath, [auditScript, '--json'], {
    encoding: 'utf8', env: { ...process.env, FC_DATA_DIR: DATA },
  })
  const parsed = JSON.parse(out)
  check('★★ 脚本对同一份数据给出同一结论（total=6）', parsed.total === 6, String(parsed.total))
  check('★★ 脚本输出每条都带 evidence', parsed.items.every((x) => x.evidence), '')
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
