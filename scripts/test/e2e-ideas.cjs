#!/usr/bin/env node
/**
 * 想法（2026-12-23 重做 · 用户签收筹划 sh-20261222-5veoec）数据层测试
 *
 * 真跑编译产物 `dist/main/services/ideas.js` + 临时数据目录。
 * 核心断言：
 *   ① 想法只是想法：记一堆，任务卡数 / 待办数 / 在途一屏 rows / task-data 里 .md 文件数 一个都不变；
 *   ② 发起筹划 → 落 task-data/筹划/<id>.json（带上原文）；出稿回写 → 有稿待签收 → 方寸签收；
 *   ③ 不自动立项 / 建卡 / 派活；
 *   ④ 旧数据保留（旧四态映射到新五态，不删原话）。
 */
const fs = require('fs')
const { mkTmp } = require('./_tmp.cjs')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')

const TMP = mkTmp('ideas-')
const DATA = path.join(TMP, 'data')
const USERDATA = path.join(TMP, 'userdata')
process.env.FC_TEST_USERDATA = USERDATA
for (const d of [DATA, path.join(DATA, 'task-data'), USERDATA]) fs.mkdirSync(d, { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members: []',
  'projects:',
  '  - id: has-card',
  '    name: 有卡项目',
  '    说明: 欠着：①甲项',
  'released: []',
  '',
].join('\n'), 'utf-8')

fs.writeFileSync(path.join(DATA, 'task-data', 'task-20261020-001.md'), [
  '---',
  'id: task-20261020-001',
  'title: 真任务卡',
  'project: has-card',
  'status: 待办',
  'priority: 中',
  '---',
  '',
  '## 方案',
  '夹具卡。',
  '',
].join('\n'), 'utf-8')

const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(DATA)
const ideas = require(path.join(DIST, 'services', 'ideas.js'))
const todosService = require(path.join(DIST, 'services', 'todos.js'))
const tripBoard = require(path.join(DIST, 'services', 'tripBoard.js'))

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}

function snapshot() {
  const taskFiles = fs.readdirSync(path.join(DATA, 'task-data')).filter((f) => f.endsWith('.md'))
  let rows = -1
  try { rows = tripBoard.buildTripBoard().rows.length } catch { rows = -2 }
  return {
    todos: todosService.listTodos().length,
    tasks: data.loadAllTasksRaw('active').length,
    taskFiles: taskFiles.length,
    rows,
  }
}

;(async () => {
  console.log('---- 1. 记一条：轻，不给优先级不给期限 ----')
  const a1 = ideas.addIdea('  给方寸加个随手记念头的地方  ')
  check('记一条 → 成功，状态是“刚记下”', a1.ok && a1.idea.status === '刚记下', JSON.stringify(a1).slice(0, 90))
  check('★ 首尾空白被吃掉', a1.ok && a1.idea.text === '给方寸加个随手记念头的地方', a1.ok ? a1.idea.text : '')
  check('★ 跳到筹划前 shapeId 为空（还没发起筹划）', a1.ok && a1.idea.shapeId === '')
  check('★ 只有这些键，没有 priority / due（加了就又变待办了）',
    a1.ok && Object.keys(a1.idea).sort().join(',') ===
      'createdAt,discardedAt,id,note,planError,project,shapeId,signedAt,status,text,updatedAt',
    a1.ok ? Object.keys(a1.idea).sort().join(',') : '')

  console.log('\n---- 2. 拒绝的几类（都不许落盘） ----')
  const cnt0 = ideas.listIdeas().length
  const empty = ideas.addIdea('   \n  ')
  check('空内容 → 显式报错', empty.ok === false && /空/i.test(empty.error), empty.error)
  const limit = ideas.ideaTextLimit()
  const long = ideas.addIdea('啊'.repeat(limit + 1))
  check(`超长（上限+1 = ${limit + 1} 字）→ 报错并说清上限，不静默截断`,
    long.ok === false && String(long.error).includes(String(limit)), long.error)
  check('★ 这两次都没落盘（条目数不变）', ideas.listIdeas().length === cnt0)
  const badProj = ideas.addIdea('标错项目', { project: 'nope' })
  check('标一个不存在的项目 → 拒', badProj.ok === false && /registry/.test(badProj.error || ''), badProj.error)

  console.log('\n---- 3. 手滑连点两下不会记两条 ----')
  const dup = ideas.addIdea('给方寸加个随手记念头的地方')
  check('★ 完全相同 + 仍停在“刚记下”→ 不落第二条', dup.ok && dup.duplicate === true, JSON.stringify(dup).slice(0, 80))
  check('  并返回已有的那条（id 一致）', dup.ok && dup.idea.id === a1.idea.id)

  console.log('\n---- 4. 发起筹划：落一条筹划记录，原文带过去 ----')
  const started = ideas.startIdeaShape(a1.idea.id)
  check('发起筹划 → 成功，状态转“筹划中”+ 有 shapeId',
    started.ok && started.idea.status === '筹划中' && !!started.shapeId, JSON.stringify(started).slice(0, 160))
  const shapeFile = path.join(DATA, 'task-data', '筹划', started.shapeId + '.json')
  check('★ 筹划记录落在 task-data/筹划/<id>.json', fs.existsSync(shapeFile), shapeFile)
  const shapeRec = JSON.parse(fs.readFileSync(shapeFile, 'utf-8'))
  check('★ 筹划记录原文 = 想法原文（整句带过去，不裁）',
    shapeRec.idea === '给方寸加个随手记念头的地方', shapeRec.idea)
  check('★ 发起筹划不建卡 / 不进待办（任务卡、待办数不变）',
    data.loadAllTasksRaw('active').length === 1 && todosService.listTodos().length === 0)

  console.log('\n---- 5. 出稿回写 → 有稿待签收 → 方寸签收 ----')
  const beforeDraftSign = ideas.signIdea(a1.idea.id)
  check('★★ 反例：还没出稿 → 不能签收', beforeDraftSign.ok === false && /还没出稿/.test(beforeDraftSign.error || ''), beforeDraftSign.error)
  // 模拟 DSH 插件出稿：改筹划记录为 ready + doc/sheet
  shapeRec.status = 'ready'
  shapeRec.doc = { what: 'w', problem: 'p', usage: 'u', principles: 'pr', tech: 't', rules: 'r', acceptance: 'a' }
  shapeRec.sheet = {
    flow: '记 → 筹划 → 出稿 → 签收',
    scope: [{ item: '想法页', do: '速记+列表', dont: '不挂项目页', later: '', why: '' }],
    decisions: [{ question: '谁用？', chosen: '自己', rejected: '团队', why: '' }],
  }
  fs.writeFileSync(shapeFile, JSON.stringify(shapeRec, null, 2), 'utf-8')
  const listed = ideas.listIdeas()
  const afterDraft = listed.find((i) => i.id === a1.idea.id)
  check('★★ 出稿回写：方寸读回自动变“有稿待签收”',
    !!afterDraft && afterDraft.status === '有稿待签收', afterDraft && afterDraft.status)
  check('★ 读回后状态已落盘（不是只在内存里推算）', (() => {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA, 'ideas', 'index.json'), 'utf-8'))
    return raw.find((i) => i.id === a1.idea.id).status === '有稿待签收'
  })())
  const signed = ideas.signIdea(a1.idea.id)
  check('★★ 在方寸签收 → 想法变“已签收”', signed.ok && signed.idea.status === '已签收', JSON.stringify(signed).slice(0, 120))
  const signedShape = JSON.parse(fs.readFileSync(shapeFile, 'utf-8'))
  check('★ 对应筹划记录同步变 signed', signedShape.status === 'signed', signedShape.status)
  check('★ 签收不自动立项 / 不建卡 / 不派活（shape 没变 project / dispatched）',
    signedShape.status === 'signed' && !signedShape.project && data.loadAllTasksRaw('active').length === 1 && todosService.listTodos().length === 0)
  const again = ideas.signIdea(a1.idea.id)
  check('签收两次是幂等的（不报错也不变样）', again.ok === true && again.idea.status === '已签收')

  console.log('\n---- 6. 丢弃：不删数据，只换状态 ----')
  const d0 = ideas.addIdea('这条要丢掉')
  const disc = ideas.discardIdea(d0.idea.id)
  check('丢弃 → 状态“丢弃”，原话还在', disc.ok && disc.idea.status === '丢弃' && disc.idea.text === '这条要丢掉')
  check('已签收的不能再丢弃', ideas.discardIdea(a1.idea.id).ok === false)
  check('丢弃的不许再发起筹划（重新记一条）', ideas.startIdeaShape(d0.idea.id).ok === false)

  console.log('\n---- 7. ★★ 灵魂断言：想法不进任何现有口径 ----')
  const snap0 = snapshot()
  for (let i = 0; i < 8; i++) ideas.addIdea('纯念头 ' + i + '：这个可能会做也可能不做')
  const snap1 = snapshot()
  check('★★ 8 条想法进来，待办数一个没变', snap1.todos === snap0.todos, `${snap0.todos} → ${snap1.todos}`)
  check('★★ 任务卡数一个没变（loadAllTasksRaw 看不见想法）', snap1.tasks === snap0.tasks)
  check('★★ task-data 目录里的 .md 文件数一个没变', snap1.taskFiles === snap0.taskFiles)
  check('★★ 在途一屏的 rows 一个没变', snap1.rows === snap0.rows)
  check('★ 想法落在 ideas/index.json（不在 task-data）',
    fs.existsSync(path.join(DATA, 'ideas', 'index.json'))
    && !fs.existsSync(path.join(DATA, 'task-data', 'ideas.md')), ideas.ideasHealth().path)
  check('★ 这 8 条一条都没进待办的标题里',
    !todosService.listTodos().some((t) => String(t.title || '').indexOf('纯念头') >= 0))

  console.log('\n---- 8. 删 + 撤销删除（当没删过） ----')
  const del1 = ideas.addIdea('记错了的一条')
  const rm = ideas.deleteIdea(del1.idea.id)
  check('删除 → 返回被删的那条（界面挂撤销要用）', rm.ok && rm.removed.id === del1.idea.id)
  check('列表里没有了', !ideas.listIdeas().some((i) => i.id === del1.idea.id))
  const res = ideas.restoreIdea(rm.removed)
  check('★★ 撤销删除 → 原 id 原 createdAt 都回来了', res.ok && res.idea.id === del1.idea.id && res.idea.createdAt === del1.idea.createdAt)
  check('重复恢复 → 拒绝', ideas.restoreIdea(rm.removed).ok === false)

  console.log('\n---- 9. 脏数据与坏文件 ----')
  const p = path.join(DATA, 'ideas', 'index.json')
  fs.writeFileSync(p, JSON.stringify([
    { id: 'i-dirty', text: '状态写错的一条', status: '进行中', createdAt: '2026-10-20T00:00:00.000Z' },
    { id: 'i-ok', text: '旧状态“已搁置”的一条', status: '已搁置', note: '', createdAt: '2026-10-19T00:00:00.000Z' },
    { id: 'i-oldnew', text: '旧状态“新记”的一条', status: '新记', createdAt: '2026-10-18T00:00:00.000Z' },
    { id: 'i-oldpromote', text: '旧状态“已立项”的一条', status: '已立项', createdAt: '2026-10-17T00:00:00.000Z' },
    { id: '', text: '没 id 的脏记录', createdAt: '2026-10-16T00:00:00.000Z' },
  ], null, 2), 'utf-8')
  const dirty = ideas.listIdeas()
  check('★★ 非法状态 → 归“刚记下”而不是丢掉这条', (() => {
    const d = dirty.find((i) => i.id === 'i-dirty')
    return !!d && d.status === '刚记下' && d.text === '状态写错的一条'
  })())
  check('★ 旧四态映射保留原话：已搁置→丢弃 / 新记→刚记下 / 已立项→已签收', (() => {
    const a = dirty.find((i) => i.id === 'i-ok')
    const b = dirty.find((i) => i.id === 'i-oldnew')
    const c = dirty.find((i) => i.id === 'i-oldpromote')
    return !!a && a.status === '丢弃' && a.text.indexOf('已搁置') >= 0
      && !!b && b.status === '刚记下' && !!c && c.status === '已签收'
  })())
  check('★ 没 id 的脏记录不进列表', !dirty.some((i) => i.text === '没 id 的脏记录'))

  fs.writeFileSync(p, '{ 这不是 JSON', 'utf-8')
  const h = ideas.ideasHealth()
  check('★★ 坏文件 → 隔离改名（不静默返回空让下次写入覆盖）',
    h.ok === false && fs.existsSync(p) === false
    && fs.readdirSync(path.join(DATA, 'ideas')).some((f) => f.indexOf('.corrupt-') >= 0),
    JSON.stringify(h.lastError))
  check('隔离后还能正常记新的', ideas.addIdea('坏文件之后记的').ok === true)

  console.log('\n---- 10. 排序与统计 ----')
  fs.writeFileSync(path.join(DATA, 'ideas', 'index.json'), JSON.stringify([
    { id: 'i-old', text: '早记的', status: '丢弃', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' },
    { id: 'i-new', text: '晚记的', status: '刚记下', createdAt: '2026-10-20T00:00:00.000Z', updatedAt: '2026-10-20T00:00:00.000Z' },
    { id: 'i-mid', text: '中间记的', status: '筹划中', createdAt: '2026-10-10T00:00:00.000Z', updatedAt: '2026-10-10T00:00:00.000Z' },
  ], null, 2), 'utf-8')
  const list = ideas.listIdeas()
  check('★★ 最新记的排最前', list.length === 3 && list.map((i) => i.id).join(',') === 'i-new,i-mid,i-old',
    JSON.stringify(list.map((i) => i.id)))
  const sum = ideas.ideasSummary()
  const total = sum['刚记下'] + sum['筹划中'] + sum['有稿待签收'] + sum['已签收'] + sum['丢弃']
  check('★ 统计五态之和 = 列表条数', total === ideas.listIdeas().length, `${total} vs ${ideas.listIdeas().length}`)
  check('★ 五态键齐全', ['刚记下', '筹划中', '有稿待签收', '已签收', '丢弃'].every((k) => typeof sum[k] === 'number'), JSON.stringify(sum))
  check('★ 状态筛选生效', ideas.listIdeas({ status: '筹划中' }).every((i) => i.status === '筹划中'))

  console.log(`\n==== ${PASS} 通过 / ${FAILS.length} 失败 ====`)
  if (FAILS.length) { FAILS.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1) }
})().catch((e) => {
  console.log('FAIL  测试本身抛异常：' + (e && e.stack || e))
  process.exit(1)
})
