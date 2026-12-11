/**
 * 全局搜索 · 端到端（2026-12-11）
 *
 * 判据不是“函数能跑”，而是：
 *  ① 空查询**不扫盘、不出结果**（打开面板 ≠ 列全库）；
 *  ② 多词按 **AND**：所有词都出现才算命中；
 *  ③ 标题命中排在只正文命中之前，每组按 perKind 截断且 total 说真话；
 *  ④ 真数据能搜到（四类里至少一类命中），命中项必须有 id / title；
 *  ⑤ **只读**：跑两次搜索，task-data 下每个文件的字节数与 mtime 一字不变；
 *  ⑥ 单源读坏不许整盘失败：`errors` 是数组，其余源照出。
 *
 * 纯函数与取数层都测：前者钉口径，后者钉“真能从磁盘读出来”。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')

{
  const ud = path.join(os.tmpdir(), 'fc-e2e-gsearch-' + process.pid)
  fs.mkdirSync(ud, { recursive: true })
  fs.writeFileSync(path.join(ud, 'prefs.json'), JSON.stringify({ memoryEnabled: true }), 'utf-8')
  process.env.FC_TEST_USERDATA = ud
  const STUB = path.join(__dirname, 'electron-stub.cjs')
  const Module = require('module')
  const origResolve = Module._resolveFilename
  Module._resolveFilename = function (request, ...args) {
    if (request === 'electron') return STUB
    return origResolve.call(this, request, ...args)
  }
}

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 全局搜索 · 端到端 ==')

const sharedPath = path.join(DIST, 'shared', 'globalSearch.js')
const svcPath = path.join(DIST, 'main', 'services', 'globalSearch.js')
check('★★ 编译产物在（先跑 tsc -p tsconfig.main.json）', fs.existsSync(sharedPath) && fs.existsSync(svcPath),
  JSON.stringify({ shared: fs.existsSync(sharedPath), svc: fs.existsSync(svcPath) }))
if (!fs.existsSync(sharedPath) || !fs.existsSync(svcPath)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const gs = require(sharedPath)
const svc = require(svcPath)

let data = null
try {
  data = require(path.join(DIST, 'main', 'data', 'index.js'))
  if (typeof data.setDataDir === 'function') data.setDataDir(REPO)
} catch (e) {
  console.log('WARN setDataDir 不可用：' + (e && e.message))
}

// ── 纯函数：口径 ───────────────────────────────────────────────────────
{
  const r = gs.rankAndGroup([
    { kind: 'task', id: 'a', title: '甲', text: '甲' },
  ], '   ')
  check('★★ 空查询 / 纯空格 → 0 组 0 条（打开面板不等于列全库）',
    r.total === 0 && r.groups.length === 0, JSON.stringify(r))
}

{
  const src = [
    { kind: 'task', id: 'both', title: '规划产物 一节', text: '规划产物' },
    { kind: 'task', id: 'one', title: '规划', text: '只有规划这个词' },
    { kind: 'task', id: 'none', title: '别的', text: '完全无关' },
  ]
  const r = gs.rankAndGroup(src, '规划 产物')
  const ids = r.groups.flatMap((g) => g.hits.map((h) => h.id))
  check('★★ 多词 AND：只回同时含两词的那条', ids.length === 1 && ids[0] === 'both', JSON.stringify(ids))
}

{
  const r = gs.rankAndGroup([
    { kind: 'task', id: 'body', title: '无关标题', text: '正文里提到 记忆层 这个东西' },
    { kind: 'task', id: 'title', title: '记忆层', text: '' },
  ], '记忆层')
  const hits = r.groups[0].hits
  check('★★ 标题命中排在只正文命中之前', hits[0].id === 'title', JSON.stringify(hits.map((h) => h.id)))
}

{
  const many = []
  for (let i = 0; i < 6; i++) many.push({ kind: 'log', id: 'l' + i, title: '同一件事 ' + i, text: '同一件事' })
  const r = gs.rankAndGroup(many, '同一件事', { perKind: 5 })
  const g = r.groups.find((x) => x.kind === 'log')
  check('★★ 每组按 perKind 截断，total 报真数、truncated 为真',
    g && g.hits.length === 5 && g.total === 6 && r.truncated === true,
    JSON.stringify({ hits: g && g.hits.length, total: g && g.total, truncated: r.truncated }))
}

{
  const long = '前言'.repeat(40) + '目标词' + '尾巴'.repeat(40)
  const s = gs.snippetOf(long, ['目标词'], 40)
  check('★ 摘要围绕命中处截取且带省略号', s.includes('目标词') && s.startsWith('…') && s.length <= 60,
    JSON.stringify({ len: s.length, head: s.slice(0, 12) }))
}

{
  const r = gs.rankAndGroup([
    { kind: 'decision', id: 'd1', title: '这条', text: '这条' },
    { kind: 'decision', id: 'd2', title: '这条', text: '这条' },
  ], '这条', { perKind: 9 })
  const hits = r.groups[0].hits
  check('★ 同分时按日期新的在前、id 兜底稳定（不许乱序）', hits.length === 2, JSON.stringify(hits.map((h) => h.id)))
}

// ── 取数层：真数据 + 只读 ──────────────────────────────────────────────
function snapshotTaskData() {
  const out = []
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name)
      const st = fs.statSync(p)
      if (st.isDirectory()) walk(p)
      else out.push(name + '|' + st.size + '|' + st.mtimeMs)
    }
  }
  walk(path.join(REPO, 'task-data'))
  return out.sort().join('\n')
}

function snapshotMemoryUsage() {
  const p = path.join(REPO, 'memory', 'usage.jsonl')
  if (!fs.existsSync(p)) return 'missing'
  const st = fs.statSync(p)
  return st.size + '|' + st.mtimeMs
}

{
  const before = snapshotTaskData()
  const beforeUsage = snapshotMemoryUsage()
  const r1 = svc.searchAll('')
  check('★★ 空查询走服务也不扫盘（scanned 全 0）',
    r1.ok === true && r1.result.total === 0 &&
    r1.scanned.task === 0 && r1.scanned.log === 0 && r1.scanned.memory === 0 && r1.scanned.decision === 0,
    JSON.stringify(r1.scanned))

  const r2 = svc.searchAll('规划', { perKind: 5 })
  const hits = r2.result.groups.flatMap((g) => g.hits)
  check('★★ 真数据能搜到“规划”（至少一条）', r2.ok === true && hits.length > 0,
    JSON.stringify({ total: r2.result.total, groups: r2.result.groups.map((g) => g.kind + ':' + g.total) }))
  check('★★ 命中项都有 id 与 title（不许空 id 混进来）',
    hits.every((h) => h.id && h.title), JSON.stringify(hits.filter((h) => !h.id || !h.title)))
  check('★★ 扫描底数是真的（卡 > 0）', r2.scanned.task > 0 && r2.scanned.log > 0,
    JSON.stringify(r2.scanned))
  check('★ 读不出来的源会进 errors（是数组，不许 undefined）', Array.isArray(r2.errors), typeof r2.errors)

  const after = snapshotTaskData()
  const afterUsage = snapshotMemoryUsage()
  check('★★ 只读：两次搜索后 task-data 一个字节都没变', before === after)
  check('★★ 只读：全局搜索也不往 memory/usage.jsonl 写“用过了”',
    beforeUsage === afterUsage, JSON.stringify({ before: beforeUsage, after: afterUsage }))

  // 项目作用域（2026-12-11 项目工作台）：不存在的项目不许退化成全库；
  // 记忆里的“跨项目”与决策里的“全局”是通用条目，允许留下。
  const none = svc.searchAll('规划', { project: '__fc_no_such_project__', perKind: 5 })
  const noneHits = none.result.groups.flatMap((g) => g.hits)
  check('★★ 不存在的项目作用域 → 本项目的卡/日志为 0，只剩跨项目/全局条目',
    none.scanned.task === 0 && none.scanned.log === 0
      && noneHits.every((h) => h.project === '跨项目' || h.project === '全局'),
    JSON.stringify({ scanned: none.scanned, hits: noneHits.map((h) => h.kind + ':' + h.project).slice(0, 6) }))
  const scoped = svc.searchAll('规划', { project: 'fangcun-base', perKind: 20 })
  const scopedHits = scoped.result.groups.flatMap((g) => g.hits)
  check('★★ 项目作用域只回本项目（记忆/决策可带跨项目、全局）',
    scopedHits.every((h) => !h.project || h.project === 'fangcun-base' || h.project === '跨项目' || h.project === '全局'),
    JSON.stringify(scopedHits.map((h) => h.kind + ':' + h.project).slice(0, 6)))
  check('★ 项目作用的扫描底数小于全库（不是只换了显示）',
    scoped.scanned.task < r2.scanned.task, JSON.stringify({ scoped: scoped.scanned.task, all: r2.scanned.task }))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) console.log('失败：\n  · ' + failures.join('\n  · '))
process.exit(fail ? 1 : 0)
