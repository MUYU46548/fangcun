#!/usr/bin/env node
/**
 * 观察通道对账（2026-12-06 · P24）
 *
 * 病根：`auditRound` 的 observed 只有 MCP 侧 task 读记录；file:/cmd: 只能自报。
 * P24 让插件/方寸把工具调用事实写进 `.behavior-audit.jsonl` 的 `observe` 记录，
 * `audit_check` 分 `observed`（观察）与 `self`（自报）两流；**没有观察文件 = unknown，不是绿**。
 *
 * 这一套钉四件事：
 *  ① 5 声明 / 4 观察 → matched=4、declared-missing=1、退出 1；
 *  ② 5 / 5 → matched=5、退出 0；
 *  ③ 没有 observe 记录 → unknown、退出 2（不许假绿）；
 *  ④ `source:"self"` 混进观察流 → 拒（自报不能自己给自己作证）。
 *
 * 运行：node scripts/test/e2e-audit-observed.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

// electron 桩必须在业务模块之前
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-observed-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\nreleased: []\n', 'utf-8')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

function main() {
  console.log('== 观察通道 · 只认 observe，不认自报 ==')
  const SHARED = path.join(DIST, 'shared', 'behaviorAudit.js')
  if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(SHARED), SHARED)) {
    console.log(`\nRESULT ${pass} / ${fail}`)
    process.exit(1)
  }
  const { auditObserved } = require(SHARED)
  const ref = (i) => ({ kind: 'task', id: 't' + i })
  const P5 = [1, 2, 3, 4, 5].map(ref)
  const O4 = [1, 2, 3, 4].map(ref)

  // ── ① 5 声明 / 4 观察 ───────────────────────────────────────────────
  const r1 = auditObserved(P5, { source: 'observed', refs: O4 })
  check('★★ 5 声明 / 4 观察 → matched=4', r1.matched === 4, JSON.stringify(r1))
  check('★★ 5 声明 / 4 观察 → declared-missing=1', r1.declaredMissing === 1 && r1.undeclared === 0, JSON.stringify(r1))
  check('★★ 有缺口 → 退出码 1（不是 0）', r1.status === 'gap' && r1.exitCode === 1, JSON.stringify(r1))
  check('★ 缺口能点名缺的是 t5', r1.rows.some((r) => r.verdict === 'declared-not-done' && r.ref.id === 't5'),
    JSON.stringify(r1.rows))

  // ── ② 5 / 5 ─────────────────────────────────────────────────────────
  const r2 = auditObserved(P5, { source: 'observed', refs: P5 })
  check('★★ 5 声明 / 5 观察 → matched=5、退出 0', r2.status === 'matched' && r2.matched === 5 && r2.exitCode === 0,
    JSON.stringify(r2))

  // ── ③ 没有观察数据 → unknown 2 ──────────────────────────────────────
  const r3 = auditObserved(P5, null)
  check('★★ 没有观察文件 → unknown / 退出 2（不是 0）', r3.status === 'unknown' && r3.exitCode === 2, JSON.stringify(r3))
  check('★★ unknown 时 error 说清「不许当绿」', /unknown|不许当绿/.test(r3.error), r3.error)
  const r3b = auditObserved([], { source: 'observed', refs: P5 })
  check('★ 没有开工声明 → unknown 2（没有比对基准）', r3b.status === 'unknown' && r3b.exitCode === 2, JSON.stringify(r3b))

  // ── ④ 自报混进观察流 → 拒 ───────────────────────────────────────────
  const r4 = auditObserved(P5, { source: 'self', refs: P5 })
  check('★★ source:"self" 混进观察流 → invalid', r4.status === 'invalid' && r4.exitCode === 1, JSON.stringify(r4))
  check('★★ invalid 时 error 点名来源不合法', /self|不合法/.test(r4.error), r4.error)
  const r4b = auditObserved(P5, { source: 'claim', refs: P5 })
  check('★ source:"claim" 也拒（自报不是观察）', r4b.status === 'invalid', JSON.stringify(r4b))

  // ── ⑤ 越界观察（观察到但没声明）─────────────────────────────────────
  const r5 = auditObserved([1, 2].map(ref), { source: 'observed', refs: [1, 2, 9].map(ref) })
  check('★★ 观察到声明外的东西 → undeclared=1、退出 1',
    r5.undeclared === 1 && r5.exitCode === 1, JSON.stringify(r5))

  // ── ⑥ 存储层：observe 与 claim 分开 ─────────────────────────────────
  const data = require(path.join(DIST, 'main', 'data', 'index.js'))
  data.setDataDir(DATA)
  const store = require(path.join(DIST, 'main', 'services', 'behaviorAuditStore.js'))
  const w = store.observeWork('s-live', O4)
  check('★★ observeWork 真落盘', w.ok === true && w.count === 4, JSON.stringify(w))
  check('★★ loadObserved 读回 4 条', (store.loadObserved('s-live') || []).length === 4, JSON.stringify(store.loadObserved('s-live')))
  check('★★ 没写过 observe 的会话 → null（unknown，不是“没做”）', store.loadObserved('s-empty') === null,
    JSON.stringify(store.loadObserved('s-empty')))
  store.claimWork('s-live', O4)
  check('★★ claim 不会混进 observe（两流分开）', (store.loadObserved('s-live') || []).length === 4,
    JSON.stringify(store.loadObserved('s-live')))

  // ── ⑦ MCP：audit_observe + audit_check 真接线 ────────────────────────
  const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))
  const call = (name, args) => {
    const r = tools.handleMCPToolCall(name, args || {})
    const txt = r && r.content && r.content[0] && r.content[0].text
    let body = null
    try { body = JSON.parse(txt) } catch { body = { raw: txt } }
    return { isError: !!(r && r.isError), body }
  }
  const P5ids = P5.map((x) => x.id)
  const O4ids = O4.map((x) => x.id)
  const decl = call('audit_declare', { session_id: 's1', plan: P5ids.map((id) => ({ kind: 'task', id })) })
  check('★★ audit_declare 落声明', decl.isError === false && decl.body.ok === true, JSON.stringify(decl.body))
  const obs = call('audit_observe', { session_id: 's1', refs: O4ids.map((id) => ({ kind: 'task', id })) })
  check('★★ audit_observe 落 4 条观察', obs.isError === false && obs.body.observed === 4, JSON.stringify(obs.body))
  const chk = call('audit_check', { session_id: 's1', did: P5ids.map((id) => ({ kind: 'task', id })) })
  const ob = chk.body.observed || {}
  check('★★ audit_check 分 observed / self 两流', !!chk.body.observed && !!chk.body.self, JSON.stringify(chk.body))
  check('★★ audit_check：5/4 → matched=4、declaredMissing=1、exitCode=1',
    ob.status === 'gap' && ob.matched === 4 && ob.declaredMissing === 1 && ob.exitCode === 1,
    JSON.stringify(ob))
  check('★ self 流仍保留旧口径（counts 在）', !!chk.body.self.counts, JSON.stringify(chk.body.self))

  // 补第 5 条观察 → 5/5 → 0
  call('audit_observe', { session_id: 's1', refs: P5ids.map((id) => ({ kind: 'task', id })) })
  const chk2 = call('audit_check', { session_id: 's1', did: P5ids.map((id) => ({ kind: 'task', id })) })
  check('★★ 5/5 → matched=5、exitCode=0',
    chk2.body.observed.status === 'matched' && chk2.body.observed.matched === 5 && chk2.body.observed.exitCode === 0,
    JSON.stringify(chk2.body.observed))

  // 新会话没有 observe 记录 → unknown 2
  call('audit_declare', { session_id: 's2', plan: P5ids.map((id) => ({ kind: 'task', id })) })
  const chk3 = call('audit_check', { session_id: 's2', did: P5ids.map((id) => ({ kind: 'task', id })) })
  check('★★ 没有 observe 记录 → unknown / exitCode=2（不是绿）',
    chk3.body.observed.status === 'unknown' && chk3.body.observed.exitCode === 2,
    JSON.stringify(chk3.body.observed))

  // ── ⑧ 源码里有真入口 ────────────────────────────────────────────────
  const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'mcp', 'tools.ts'), 'utf-8')
  check('★★ MCP 有 audit_observe 工具', /name: 'audit_observe'/.test(src))
  check('★★ audit_check 走 auditObserved（不在 tools.ts 重写判定）',
    /auditObserved\(/.test(src) && /loadObserved\(/.test(src))

  console.log('')
  if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
  console.log(`RESULT ${pass} / ${pass + fail}`)
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
  process.exit(fail ? 1 : 0)
}

main()
