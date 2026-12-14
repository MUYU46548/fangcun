#!/usr/bin/env node
/**
 * 记忆缺口推送（2026-12-14 · 记忆三刀 C）。
 *
 * 由来（施工指南 C）："永远不主动问"的正解不是装智能，是把**可枚举的缺**定时推到人眼前。
 * 只问两类：复核超期（>180 天）与项目记忆页缺页 / 过期（草稿已有 project-memory-draft，不重复）。
 *
 * 判据（逐条钉，含反例）：
 *  ① 超期条目 → 恰好一条 memory-review-overdue，文案含项目名与条数；
 *  ② 缺页 / 过期 → project-memory-gap 各一条；草稿**不**走这里（由既有聚合通知负责）；
 *  ③ **同一状态反复扫不重弹**（created = 0，updatedAt 不动）；
 *  ④ 状态变化（条数 / 页状态）→ 换一条，不叠两条；处理后自动消解；
 *  ⑤ 反例：没超期、跨项目条目、未登记项目、正常项目 → 零条。
 *
 * 运行：node scripts/test/e2e-memory-gaps.cjs（真跑 dist/main，临时数据根）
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

const ROOT = mkTmpPath('fc-mem-gaps-')
process.env.FC_TEST_USERDATA = ROOT
const DATA = path.join(ROOT, 'data')
const CLAIMS = path.join(DATA, 'memory', 'claims')
const PAGES = path.join(DATA, 'memory', 'projects')
for (const d of [DATA, CLAIMS, PAGES, path.join(DATA, 'task-data')]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members: []',
  'projects:',
  '  - id: alpha',
  '    name: 阿尔法',
  '    repo: .',
  '  - id: beta',
  '    name: 贝塔',
  '    repo: .',
  '  - id: gamma',
  '    name: 伽马',
  '    repo: .',
  '  - id: delta',
  '    name: 德尔塔',
  '    repo: .',
  '  - id: empty',
  '    name: 空项目',
  '    repo: .',
  'released: []',
  '',
].join('\n'), 'utf-8')

const ymd = (daysAgo) => {
  const d = new Date(Date.now() - daysAgo * 86400000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const claim = (id, project, review, text) => [
  '---',
  `id: ${id}`,
  '类型: 纪律',
  `项目: ${project}`,
  '状态: 有效',
  `复核: ${review}`,
  '重要度: 3',
  '---',
  '',
  '## 记忆',
  text,
  '',
  '## 证据',
  '夹具。',
  '',
].join('\n')
const page = (status, reviewDaysAgo, text) => [
  '---',
  `状态: ${status}`,
  `核实: ${ymd(reviewDaysAgo)}`,
  '---',
  '',
  '## 是什么',
  text,
  '',
].join('\n')

// alpha：1 条超期（200 天）+ 1 条新鲜 + 1 条没写复核（“不知道”不算超期）；没有项目记忆页
fs.writeFileSync(path.join(CLAIMS, 'mem-a1.md'), claim('mem-a1', 'alpha', ymd(200), '阿尔法的一条老纪律'), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-a2.md'), claim('mem-a2', 'alpha', ymd(10), '阿尔法的一条新纪律'), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-a3.md'), claim('mem-a3', 'alpha', '', '没写复核日期的一条'), 'utf-8')
// beta：干净（新鲜复核 + 有效页）
fs.writeFileSync(path.join(CLAIMS, 'mem-b1.md'), claim('mem-b1', 'beta', ymd(5), '贝塔的纪律'), 'utf-8')
fs.writeFileSync(path.join(PAGES, 'beta.md'), page('有效', 3, '贝塔项目的项目记忆页（夹具）。'), 'utf-8')
// gamma：页是草稿（由既有 project-memory-draft 负责，不该在这里重复）
fs.writeFileSync(path.join(PAGES, 'gamma.md'), page('草稿', 1, '伽马项目的草稿页（夹具）。'), 'utf-8')
// delta：页是有效但 40 天没核实（过期）
fs.writeFileSync(path.join(PAGES, 'delta.md'), page('有效', 40, '德尔塔的过期页（夹具）。'), 'utf-8')
// empty：干净对照
fs.writeFileSync(path.join(PAGES, 'empty.md'), page('有效', 1, '空项目的有效页（夹具）。'), 'utf-8')
// 跨项目条目：超期也不该挂到任何项目上
fs.writeFileSync(path.join(CLAIMS, 'mem-x1.md'), claim('mem-x1', '跨项目', ymd(400), '跨项目的旧纪律'), 'utf-8')
// 未登记项目：不扫
fs.writeFileSync(path.join(CLAIMS, 'mem-u1.md'), claim('mem-u1', 'ghost', ymd(400), '未登记项目的旧纪律'), 'utf-8')

const DIST = path.resolve(__dirname, '../../desktop/dist/main')
const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(DATA)
const gapsMod = require(path.join(DIST, 'services', 'memoryGaps.js'))
const notifier = require(path.join(DIST, 'services', 'notifier.js'))
const notifications = require(path.join(DIST, 'services', 'notifications.js'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}
const ofType = (t) => notifications.listNotifications().filter((n) => n.type === t)
const all = () => notifications.listNotifications()

console.log('---- 1. 缺口盘点（纯读，不写通知）----')
const scan = gapsMod.collectMemoryGaps()
check('★★ 收集到 4 个缺口：alpha 超期 / alpha 缺页 / delta 过期 / gamma 草稿',
  scan.gaps.length === 4, JSON.stringify(scan.gaps.map((g) => g.project + ':' + g.kind)))
check('★ 盘点本身不写通知', all().length === 0)
check('★ 超期计的是条数（alpha 1 条）',
  scan.gaps.some((g) => g.project === 'alpha' && g.kind === 'review-overdue' && g.count === 1))

console.log('\n---- 2. 首扫：该推的推，该让的不重复 ----')
const r1 = notifier.syncMemoryGapNotifications()
check('★★ 首扫推 3 条（alpha 超期 + alpha 缺页 + delta 过期；草稿不归这里）',
  r1.created === 3, JSON.stringify(r1))

const over1 = ofType('memory-review-overdue')
check('★★ 超期只报 alpha 一条', over1.length === 1 && over1[0].sourceId === 'alpha',
  JSON.stringify(over1.map((n) => n.sourceId)))
check('★★ 文案含项目名与条数（“阿尔法：1 条”）',
  /阿尔法/.test(over1[0].title) && /1 条/.test(over1[0].title), over1[0].title)
check('★ 通知带项目归属（按项目订阅）', over1[0].project === 'alpha')
check('★★ 没写复核日期的**不算超期**（“不知道”不是“过期”）',
  over1.every((n) => !/没写复核/.test(n.body || '')))

const page1 = ofType('project-memory-gap')
check('★★ 缺页 alpha + 过期 delta 各一条',
  page1.length === 2
  && page1.some((n) => n.sourceId === 'alpha' && /还没有项目记忆页/.test(n.title))
  && page1.some((n) => n.sourceId === 'delta' && /很久没核实/.test(n.title)),
  JSON.stringify(page1.map((n) => n.sourceId + ':' + n.title)))
check('★★ 草稿不重复推（gamma 不在 project-memory-gap；同一件事不许两种通知）',
  !page1.some((n) => n.sourceId === 'gamma'))
check('★★ 正常项目 beta / empty 一条都没有',
  !all().some((n) => n.sourceId === 'beta' || n.sourceId === 'empty'),
  JSON.stringify(all().map((n) => n.sourceId)))
check('★★ 跨项目 / 未登记项目不挂到任何项目上',
  !all().some((n) => String(n.sourceId) === 'ghost' || String(n.sourceId) === '跨项目'))

const draft = notifier.syncProjectMemoryDraftNotifications()
check('★ 草稿由既有聚合通知负责（gamma 在里面）',
  draft.created === 1 && all().some((n) => n.type === 'project-memory-draft' && /gamma/.test(n.body || '')),
  JSON.stringify({ d: draft, body: (ofType('project-memory-draft')[0] || {}).body }))

console.log('\n---- 3. 同一状态反复扫：不重弹 ----')
const beforeAt = ofType('memory-review-overdue')[0].updatedAt
const r2 = notifier.syncMemoryGapNotifications()
check('★★ 再扫一次 created = 0（同一缺只弹一次）', r2.created === 0, JSON.stringify(r2))
check('★ updatedAt 不动（不每小时把老通知顶到最上面）',
  ofType('memory-review-overdue')[0].updatedAt === beforeAt)

console.log('\n---- 4. 状态变化：换一条，不叠两条 ----')
fs.writeFileSync(path.join(CLAIMS, 'mem-a4.md'), claim('mem-a4', 'alpha', ymd(300), '阿尔法的第二条老纪律'), 'utf-8')
const r3 = notifier.syncMemoryGapNotifications()
const over3 = ofType('memory-review-overdue')
check('★★ 超期从 1 条变 2 条 → 重新推一条', r3.created >= 1, JSON.stringify(r3))
check('★★ 不会叠两条：alpha 的超期通知仍只有一条',
  over3.filter((n) => n.sourceId === 'alpha').length === 1, JSON.stringify(over3.map((n) => n.title)))
check('★ 新文案是 2 条', /2 条/.test(over3[0].title), over3[0].title)

// 页：缺页 → 过期（状态变了，同 type 只留一条，文案换成“很久没核实”）
fs.writeFileSync(path.join(PAGES, 'alpha.md'), page('有效', 40, '阿尔法的页（40 天没核）。'), 'utf-8')
const r4 = notifier.syncMemoryGapNotifications()
const page4 = ofType('project-memory-gap').filter((n) => n.sourceId === 'alpha')
check('★★ 缺页 → 过期：仍然只有一条，文案换成“很久没核实”',
  page4.length === 1 && /很久没核实/.test(page4[0].title), JSON.stringify(page4.map((n) => n.title)))

// 处理：复核改新 + 页重新核实 → 自动消解
fs.writeFileSync(path.join(CLAIMS, 'mem-a1.md'), claim('mem-a1', 'alpha', ymd(1), '已复核过的一条'), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-a4.md'), claim('mem-a4', 'alpha', ymd(2), '已复核过的另一条'), 'utf-8')
fs.writeFileSync(path.join(PAGES, 'alpha.md'), page('有效', 1, '阿尔法已核实的页。'), 'utf-8')
const r5 = notifier.syncMemoryGapNotifications()
check('★★ 复核改新后超期通知被消解', ofType('memory-review-overdue').length === 0, JSON.stringify(r5))
check('★★ 页核实后 project-memory-gap（alpha）被消解',
  ofType('project-memory-gap').filter((n) => n.sourceId === 'alpha').length === 0)
check('★ delta 的过期页通知还在（没动它）',
  ofType('project-memory-gap').some((n) => n.sourceId === 'delta'))

console.log('\n---- 5. 全干净：通知全消解 ----')
fs.writeFileSync(path.join(PAGES, 'delta.md'), page('有效', 1, '德尔塔已核实的页。'), 'utf-8')
fs.writeFileSync(path.join(PAGES, 'gamma.md'), page('有效', 1, '伽马已确认的页。'), 'utf-8')
const r6 = notifier.syncMemoryGapNotifications()
const d2 = notifier.syncProjectMemoryDraftNotifications()
check('★★ 三类通知都归零（超期 / 缺口 / 草稿）',
  ofType('memory-review-overdue').length === 0
  && ofType('project-memory-gap').length === 0
  && ofType('project-memory-draft').length === 0,
  JSON.stringify({ r6, d2, left: all().map((n) => n.type + '/' + n.sourceId) }))

console.log('')
console.log(`==== ${pass} 通过 / ${fail} 失败 ====`)
if (fail) { console.log('失败明细：'); for (const f of failures) console.log('  · ' + f) }
process.exit(fail ? 1 : 0)
