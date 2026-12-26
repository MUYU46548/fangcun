#!/usr/bin/env node
/**
 * 阻塞功能重做 + 筹划派单无项目桶（2026-12-25 · 筹划 sh-20261223-20lqur）。
 *
 * 覆盖：
 *   ① 新建卡必答“在等谁”：空拒收、写“无”显式、写任务卡落阻塞、写项目/外部/人落旗；
 *   ② 阻塞落盘 / 解析 / 显示同一份数据：卡面角标、卡详情、阻塞页主清单；
 *   ③ 人点“此项无效”：摘掉卡阻塞 / 解旗，并写留痕；
 *   ④ 旧数据一次性清理：flags.yaml 旧旗 + 所有卡旧 `阻塞` 字段，不备份，只跑一次；
 *   ⑤ MCP create_task 必答；
 *   ⑥ 筹划挂空可派单：走“无项目”桶，总闸 / 冷却 / 日上限 / 在途仍生效；
 *   ⑦ 用量按项目分桶：含“无项目”桶。
 *
 * 运行：node scripts/test/e2e-blocker-rework.cjs（先 cd desktop && npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

function mkData(prefix) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const td = path.join(tmp, 'task-data')
  for (const d of [td, path.join(td, 'archive'), path.join(td, '.trash')]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(tmp, 'registry.yaml'), [
    'members: []',
    'projects:',
    '  - id: demo',
    '    name: 演示项目',
    '  - id: other',
    '    name: 别的项目',
    'released: []',
    '',
  ].join('\n'), 'utf-8')
  return { tmp, td }
}

console.log('== 阻塞重做：必答 / 落盘 / 不是 / 旧数据清理 / 无项目桶 ==')
const NEED = [
  path.join(DIST, 'shared', 'blockerWait.js'),
  path.join(DIST, 'main', 'services', 'blockerWait.js'),
  path.join(DIST, 'main', 'mcp', 'tools.js'),
  path.join(DIST, 'main', 'services', 'contextPack.js'),
]
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', NEED.every((p) => fs.existsSync(p)), NEED.filter((p) => !fs.existsSync(p)).join(', '))) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const { tmp: TMP, td: TD } = mkData('blocker-rework-')
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(TMP)
const W = require(path.join(DIST, 'shared', 'blockerWait.js'))
const S = require(path.join(DIST, 'main', 'services', 'blockerWait.js'))
const B = require(path.join(DIST, 'main', 'services', 'blockFlags.js'))
const tasks = require(path.join(DIST, 'main', 'data', 'tasks.js'))
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))
const cp = require(path.join(DIST, 'main', 'services', 'contextPack.js'))
const cfg = require(path.join(DIST, 'main', 'services', 'dispatchConfig.js'))
const shape = require(path.join(DIST, 'main', 'data', 'shapePlanning.js'))
const ub = require(path.join(DIST, 'main', 'services', 'usageBuckets.js'))
const DG = require(path.join(DIST, 'shared', 'dispatchGate.js'))

// ── ① 纯口径：解析“在等谁” ──────────────────────────────────────────────
{
  const ctx = {
    tasks: [
      { id: 't-a', title: '甲卡', status: '待办' },
      { id: 't-done', title: '做完的卡', status: '完成' },
    ],
    projects: [{ id: 'demo', name: '演示项目' }],
  }
  const empty = W.parseWaitingAnswer('   ', ctx)
  check('★★ 不回答在等谁 → 拒收（空）', empty.ok === false && /必须回答在等谁/.test(empty.error || ''), JSON.stringify(empty))
  const none = W.parseWaitingAnswer('无', ctx)
  check('★★ 写“无”是显式答案（entries=0）', none.ok === true && none.explicit === 'none' && none.entries.length === 0, JSON.stringify(none))
  const task = W.parseWaitingAnswer('t-a', ctx)
  check('★★ 写任务卡 id → 落卡阻塞', task.ok === true && task.entries.length === 1 && task.entries[0].kind === 'task' && task.entries[0].taskId === 't-a', JSON.stringify(task))
  const proj = W.parseWaitingAnswer('项目:演示项目', ctx)
  check('★★ 写项目 → 落等待旗', proj.ok === true && proj.entries[0].kind === 'flag' && proj.entries[0].target === '项目:演示项目', JSON.stringify(proj))
  const ext = W.parseWaitingAnswer('外部:Steam 审核', ctx)
  check('★★ 写外部 → 落等待旗', ext.ok === true && ext.entries[0].target === '外部:Steam 审核', JSON.stringify(ext))
  const human = W.parseWaitingAnswer('人:暮雨', ctx)
  check('★★ 写人 → 落等待旗', human.ok === true && human.entries[0].target === '人:暮雨', JSON.stringify(human))
  const multi = W.parseWaitingAnswer('t-a；外部:Steam 审核；项目:演示项目', ctx)
  check('★★ 多条用分号隔开 → 任务卡 + 两面旗', multi.ok === true && multi.entries.length === 3, JSON.stringify(multi))
  const done = W.parseWaitingAnswer('t-done', ctx)
  check('★★ 等一张已完成的卡 → 拒收（不算在等它）', done.ok === false, JSON.stringify(done))
  const missing = W.parseWaitingAnswer('任务:t-nope', ctx)
  check('★★ 等一张不存在的卡 → 拒收（不造断链）', missing.ok === false, JSON.stringify(missing))
  const mixed = W.parseWaitingAnswer('无；外部:Steam 审核', ctx)
  check('★★ “无”不能和别的在等谁混写', mixed.ok === false, JSON.stringify(mixed))
}

// ── ② 新建卡 + 自动落盘（服务层）───────────────────────────────────────
const target = tasks.createTask({ title: '被等的卡', project: 'demo', status: '待办', body: '## 方案\n- [ ] x\n' })
const closedTask = tasks.createTask({ title: '已经做完的卡', project: 'demo', status: '完成', body: '## 方案\n- [x] x\n' })
{
  const before = data.loadAllTasksRaw('active').length
  const noAns = S.createTaskWithWaiting({ title: '不答在等谁', project: 'demo', status: '待办', body: '## 方案\n- x\n' })
  const after = data.loadAllTasksRaw('active').length
  check('★★ 新建卡不回答“在等谁” → 拒收且一个文件都不写',
    noAns.ok === false && noAns.code === 'waiting-required' && after === before, JSON.stringify(noAns))

  const noneRes = S.createTaskWithWaiting({ title: '显式无阻塞', project: 'demo', status: '待办', body: '## 方案\n- x\n', waitingOn: '无' })
  check('★★ 写“无” → 建卡成功、waiting_on=无、无阻塞字段、无旗',
    noneRes.ok === true && noneRes.task.fm.waiting_on === '无'
      && (!Array.isArray(noneRes.task.fm.blockers) || noneRes.task.fm.blockers.length === 0)
      && B.loadFlags().doc.flags.length === 0, JSON.stringify(noneRes).slice(0, 240))
  const noneView = S.cardWaiting(noneRes.task.id)
  check('★★ 卡详情视图：显式“无”= none，entries=0（不是未填）',
    noneView.ok === true && noneView.card.explicit === 'none' && noneView.card.entries.length === 0, JSON.stringify(noneView.card))

  const taskRes = S.createTaskWithWaiting({ title: '等一张卡', project: 'demo', status: '待办', body: '## 方案\n- x\n', waitingOn: target.id })
  const t = taskRes.task
  check('★★ 写任务卡 id → 卡 `阻塞` 字段落盘 + waiting_on 记原始答案',
    taskRes.ok === true && Array.isArray(t.fm.blockers) && t.fm.blockers.includes(target.id)
      && t.fm.waiting_on === target.id, JSON.stringify(t.fm))
  const srcMap = JSON.parse(String(t.fm.blocker_sources || '{}'))
  check('★★ 任务级阻塞带出处（blocker_sources）', /新建卡时答的在等谁/.test(String(srcMap[target.id] || '')), String(t.fm.blocker_sources || ''))
  const tv = S.cardWaiting(t.id)
  check('★★ 卡详情视图：任务级阻塞 = 在等谁 + 出处',
    tv.ok === true && tv.card.entries.length === 1 && tv.card.entries[0].kind === 'task'
      && tv.card.entries[0].blockerId === target.id && /新建卡时答的在等谁/.test(tv.card.entries[0].source), JSON.stringify(tv.card))
  const rows = S.cardBlockerRows()
  check('★★ 阻塞页主清单的卡级行带出这张卡',
    rows.ok === true && rows.rows.some((r) => r.cardId === t.id && r.blockerId === target.id), JSON.stringify(rows.rows))

  const flagRes = S.createTaskWithWaiting({ title: '等项目与外部', project: 'demo', status: '待办', body: '## 方案\n- x\n', waitingOn: '项目:演示项目；外部:Steam 审核' })
  const fv = S.cardWaiting(flagRes.task.id)
  const flags = B.loadFlags()
  check('★★ 写项目 / 外部 → 落 flags.yaml 两面 waiting 旗（by=ai + 出处）',
    flagRes.ok === true && flagRes.flags.length === 2 && flags.ok
      && flags.doc.flags.filter((f) => f.subject === flagRes.task.id).length === 2
      && flags.doc.flags.filter((f) => f.subject === flagRes.task.id).every((f) => f.by === 'ai' && /新建卡时答的在等谁/.test(f.source)),
    JSON.stringify(flags.doc.flags))
  check('★★ 卡详情视图：项目 / 外部旗都算“在等谁”',
    fv.ok === true && fv.card.entries.length === 2 && fv.card.entries.every((e) => e.kind === 'flag'), JSON.stringify(fv.card))

  const closedRes = S.createTaskWithWaiting({ title: '等一张做完的卡', project: 'demo', status: '待办', waitingOn: closedTask.id })
  check('★★ 写一张已完成的卡 → 拒收', closedRes.ok === false, JSON.stringify(closedRes))

// ── ③ 人点“此项无效” ────────────────────────────────────────────────
  const rmTask = S.removeBlocker({ kind: 'task', cardId: t.id, blockerId: target.id })
  const tBack = tasks.readTask(t.id)
  check('★★ 点“此项无效”（任务级）：从卡 `阻塞` 摘掉这一条 + 没有等待后回显“无”',
    rmTask.ok === true && tBack && Array.isArray(tBack.fm.blockers) && !tBack.fm.blockers.includes(target.id)
      && tBack.fm.waiting_on === '无', JSON.stringify(tBack && tBack.fm))
  const tv2 = S.cardWaiting(t.id)
  check('★★ 点“此项无效”后卡详情视图条目消失', tv2.ok === true && tv2.card.entries.length === 0, JSON.stringify(tv2.card))
  const audit = S.readBlockerAudit()
  check('★★ 撤除留痕（blocker-audit.jsonl 有 remove）',
    audit.some((a) => a.action === 'remove' && a.kind === 'task' && a.cardId === t.id && a.target === target.id),
    JSON.stringify(audit.slice(-3)))

  const flagId = flagRes.flags[0].id
  const rmFlag = S.removeBlocker({ kind: 'flag', flagId })
  const flagsAfter = B.loadFlags()
  const closedFlag = flagsAfter.doc.flags.find((f) => f.id === flagId)
  check('★★ 点“此项无效”（旗）：解旗（closed 非空，记录保留）+ 留痕',
    rmFlag.ok === true && closedFlag && !!closedFlag.closed
      && S.readBlockerAudit().some((a) => a.action === 'remove' && a.kind === 'flag' && a.flagId === flagId),
    JSON.stringify(closedFlag))
  const fv2 = S.cardWaiting(flagRes.task.id)
  check('★★ 点“此项无效”后旗条目消失', fv2.ok === true && fv2.card.entries.length === 1, JSON.stringify(fv2.card))
}

// ── ④ MCP create_task 必答 ──────────────────────────────────────────────
{
  const before = data.loadAllTasksRaw('active').length
  const r1 = tools.handleMCPToolCall('create_task', { title: 'MCP 不答在等谁', status: '待办' })
  let b1 = null
  try { b1 = JSON.parse(String(r1 && r1.content && r1.content[0] && r1.content[0].text || '{}')) } catch { b1 = {} }
  check('★★ MCP create_task 缺 waiting_on → 拒收（code=waiting-required）',
    r1 && r1.isError === true && b1 && b1.code === 'waiting-required'
      && data.loadAllTasksRaw('active').length === before, JSON.stringify(b1))

  const r2 = tools.handleMCPToolCall('create_task', { title: 'MCP 显式无', status: '待办', waiting_on: '无' })
  let b2 = null
  try { b2 = JSON.parse(String(r2 && r2.content && r2.content[0] && r2.content[0].text || '{}')) } catch { b2 = {} }
  const t2 = b2 && b2.id ? tasks.readTask(String(b2.id)) : null
  check('★★ MCP create_task 写 waiting_on=无 → 建卡成功且落 `在等谁: 无`',
    r2 && r2.isError !== true && b2.ok === true && t2 && t2.fm.waiting_on === '无', JSON.stringify(b2))

  const r3 = tools.handleMCPToolCall('create_task', { title: 'MCP 等卡', status: '待办', waiting_on: target.id })
  let b3 = null
  try { b3 = JSON.parse(String(r3 && r3.content && r3.content[0] && r3.content[0].text || '{}')) } catch { b3 = {} }
  const t3 = b3 && b3.id ? tasks.readTask(String(b3.id)) : null
  check('★★ MCP create_task 写任务卡 id → `阻塞` 字段落盘',
    r3 && r3.isError !== true && b3.ok === true && t3 && Array.isArray(t3.fm.blockers) && t3.fm.blockers.includes(target.id),
    JSON.stringify(b3))

  const r4 = tools.handleMCPToolCall('create_task', { title: 'MCP 等外部', status: '待办', waiting_on: '外部:Steam 审核' })
  let b4 = null
  try { b4 = JSON.parse(String(r4 && r4.content && r4.content[0] && r4.content[0].text || '{}')) } catch { b4 = {} }
  check('★★ MCP create_task 写外部 → 自动挂 waiting 旗',
    r4 && r4.isError !== true && b4.ok === true && Number(b4.flags) >= 1, JSON.stringify(b4))

  const r5 = tools.handleMCPToolCall('create_task', { title: 'MCP 空串', status: '待办', waiting_on: '   ' })
  check('★★ MCP create_task waiting_on 空串 → 拒收（空和“无”能分辨）', r5 && r5.isError === true)
}

// ── ⑤ 旧数据一次性清理（不备份，只跑一次）───────────────────────────────
{
  const { tmp: TMP2, td: TD2 } = mkData('blocker-cleanup-')
  const oldFlags = [
    '# 旧旗',
    'version: 1',
    'flags:',
    '  - id: flag-old-1',
    '    subject: task-old-1',
    '    kind: waiting',
    '    note: 旧旗一',
    '    target: 项目:演示项目',
    '    since: 2026-12-01T00:00:00.000Z',
    '    by: human',
    '    closed: ""',
    '  - id: flag-old-2',
    '    subject: task-old-1',
    '    kind: parked',
    '    note: 旧旗二',
    '    target: ""',
    '    since: 2026-12-01T00:00:00.000Z',
    '    by: agent',
    '    closed: ""',
    'weekly:',
    '  demo:',
    '    text: 旧本周保留',
    '    at: 2026-12-01T00:00:00.000Z',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(TD2, 'flags.yaml'), oldFlags, 'utf-8')
  const cardText = (id, status, blockers = ['task-old-2'], extra = '') => [
    '---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [demo]', `状态: ${status}`, '优先级: 中',
    '创建: 2026-01-01T00:00:00.000Z', '更新: 2026-01-01T00:00:00.000Z', `阻塞: [${blockers.join(', ')}]`,
    '---', '', '## 方案', '- [ ] 一件活', extra, '',
  ].join('\n')
  fs.writeFileSync(path.join(TD2, 'task-old-1.md'), cardText('task-old-1', '待办'), 'utf-8')
  fs.writeFileSync(path.join(TD2, 'task-old-2.md'), cardText('task-old-2', '完成'), 'utf-8')
  fs.writeFileSync(path.join(TD2, 'task-old-4.md'), cardText('task-old-4', '待办', []), 'utf-8')
  fs.mkdirSync(path.join(TD2, 'archive'), { recursive: true })
  fs.writeFileSync(path.join(TD2, 'archive', 'task-old-3.md'), cardText('task-old-3', '完成'), 'utf-8')
  fs.mkdirSync(path.join(TD2, '.backup'), { recursive: true })
  fs.writeFileSync(path.join(TD2, '.backup', 'task-old-1.md.20260101000000.bak'), cardText('task-old-1', '待办'), 'utf-8')
  fs.writeFileSync(path.join(TD2, '.backup', 'task-old-4.md.20260101000000.bak'), cardText('task-old-4', '待办', []), 'utf-8')
  fs.writeFileSync(path.join(TD2, 'blocker-inferred.json'), JSON.stringify({ version: 1, items: { x: { state: 'promoted' } } }), 'utf-8')

  data.setDataDir(TMP2)
  const r = S.runBlockerReworkCleanup()
  const lf = B.loadFlags()
  const c1 = fs.readFileSync(path.join(TD2, 'task-old-1.md'), 'utf-8')
  const c2 = fs.readFileSync(path.join(TD2, 'task-old-2.md'), 'utf-8')
  const c3 = fs.readFileSync(path.join(TD2, 'archive', 'task-old-3.md'), 'utf-8')
  check('★★ 旧旗一次性清空（flags=0），项目本周保留',
    r.ok === true && r.clearedFlags === 2 && lf.ok && lf.doc.flags.length === 0
      && lf.doc.weekly && lf.doc.weekly.demo && lf.doc.weekly.demo.text === '旧本周保留',
    JSON.stringify({ r, flags: lf.doc.flags, weekly: lf.doc.weekly }))
  check('★★ 所有卡旧 `阻塞` 字段清空（活跃 + 归档），其余内容不动',
    r.clearedCards === 3 && !/阻塞\s*:/.test(c1) && !/阻塞\s*:/.test(c2) && !/阻塞\s*:/.test(c3)
      && c1.includes('## 方案') && c1.includes('一件活') && c1.includes('标题: 夹具 task-old-1'),
    JSON.stringify({ clearedCards: r.clearedCards }))
  check('★★ 旧推断层派生文件删除', r.removedInferred === true && !fs.existsSync(path.join(TD2, 'blocker-inferred.json')))
  check('★★ 清理不备份；旧 .backup 里带非空旧阻塞的历史版本清掉，只含空 `阻塞: []` 的不动',
    r.removedBackups === 1
      && !fs.existsSync(path.join(TD2, '.backup', 'task-old-1.md.20260101000000.bak'))
      && fs.existsSync(path.join(TD2, '.backup', 'task-old-4.md.20260101000000.bak'))
      && /阻塞:\s*\[\]/.test(fs.readFileSync(path.join(TD2, 'task-old-4.md'), 'utf-8')),
    JSON.stringify({ removedBackups: r.removedBackups }))
  check('★★ 只跑一次（marker 存在；再跑 skipped）',
    fs.existsSync(path.join(TD2, '.blocker-rework-v1.done')) && S.runBlockerReworkCleanup().skipped === true)
  // 还原数据目录，后面的用例还在 TMP
  data.setDataDir(TMP)
}

// ── ⑥ 用量按项目分桶（含“无项目”桶）────────────────────────────────────
{
  cfg.appendDispatchAudit({
    ok: true, source: 'gui', project: '无项目', kind: 'work',
    sessionId: 'fangcun-dispatch-abcd1234-zzzz', file: 'dispatch-无项目-x.md',
  })
  const recs = [
    { ts: '2026-12-25T00:00:00.000Z', trigger: 'external:dsh', model: 'm', prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, origin: 'external', note: 'session=abcd1234 turn=1' },
    { ts: '2026-12-25T00:01:00.000Z', trigger: 'external:dsh', model: 'm', prompt_tokens: 200, completion_tokens: 100, total_tokens: 300, origin: 'external', card: target.id, note: 'session=zzzz turn=1' },
    { ts: '2026-12-25T00:02:00.000Z', trigger: 'external:dsh', model: 'm', prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, origin: 'external', note: 'session=other turn=1' },
  ]
  const res = ub.collectUsageBuckets({ trace: recs })
  const noProj = res.rows.find((x) => x.project === '无项目')
  const demo = res.rows.find((x) => x.project === 'demo')
  check('★★ 用量分桶：派单会话按审计归到“无项目”桶',
    res.ok === true && noProj && noProj.total_tokens === 165 && noProj.calls === 2, JSON.stringify(res.rows))
  check('★★ 用量分桶：按卡归到项目桶',
    !!demo && demo.total_tokens === 300 && demo.calls === 1, JSON.stringify(demo))
  check('★★ “无项目”桶始终在清单里（哪怕 0）',
    ub.collectUsageBuckets({ trace: [] }).rows.some((x) => x.project === '无项目'))
}

// ── ⑦ 筹划挂空 + 无项目派单（总闸 / 冷却 / 日上限 / 在途仍生效）────────────
{
  const started = shape.createShapeRecord({ idea: '挂空派单测试' })
  const id = started.record.id
  const file = path.join(TD, '筹划', id + '.json')
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  raw.status = 'ready'
  raw.doc = {
    what: '挂空派单测试', problem: 'p', usage: 'u', principles: 'p', tech: 't', rules: 'r',
    acceptance: '验收标准测试',
  }
  raw.sheet = { flow: '流程', scope: [], decisions: [] }
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', 'utf8')
  const signed = shape.signShapeRecord(id)
  check('★ 签收后不挂项目也是合法状态（signed）', signed.ok === true && signed.status === 'signed', JSON.stringify(signed))
  const cleared = shape.linkShapeProject(id, '')
  check('★★ 挂到项目可清空：project 为空且回到 signed',
    cleared.ok === true && cleared.record.project === '' && cleared.record.status === 'signed', JSON.stringify(cleared))
  const prompt = shape.shapeWorkPrompt(id)
  check('★★ 挂空也能生成开工提示词，并写明用 DSH 默认工作区',
    prompt.ok === true && /未挂项目（使用 DSH 默认工作区）/.test(prompt.text || ''), String(prompt.text || '').slice(0, 200))

  cfg.writeDispatchSettings({ enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 10 })
  const sent = cp.dispatchMessageToDsh('无项目', 'work', prompt.text, Date.now(), null, '', { noProject: true })
  const ddir = path.join(TMP, '.dispatch-dsh')
  const files = fs.existsSync(ddir) ? fs.readdirSync(ddir).filter((n) => /^dispatch-无项目-.*\.md$/.test(n)) : []
  const body = files.length ? fs.readFileSync(path.join(ddir, files[0]), 'utf8') : ''
  check('★★ 挂空派单写出 `dispatch-无项目-*.md`，正文带筹划开工提示词',
    sent.ok === true && files.length >= 1 && /按筹划开工/.test(body) && /未挂项目（使用 DSH 默认工作区）/.test(body),
    JSON.stringify(sent).slice(0, 200))

  cfg.writeDispatchSettings({ enabled: false })
  const off = cp.dispatchMessageToDsh('无项目', 'work', prompt.text, Date.now(), null, '', { noProject: true })
  check('★★ 无项目派单不能绕过总闸（enabled=false → disabled）',
    off.ok === false && off.reason === 'disabled', JSON.stringify(off).slice(0, 200))
  cfg.writeDispatchSettings({ enabled: true, cooldownSec: 60, dailyCap: 0, concurrency: 10 })
  const cool = cp.dispatchMessageToDsh('无项目', 'work', prompt.text, Date.now(), null, '', { noProject: true })
  check('★★ 无项目派单照吃冷却（同一“无项目”桶）',
    cool.ok === false && cool.reason === 'cooldown' && Number(cool.leftMs) > 0, JSON.stringify(cool).slice(0, 200))
  cfg.appendDispatchAudit({ ok: true, source: 'gui', project: '无项目', kind: 'work', sessionId: 'fangcun-dispatch-cap-zzzz' })
  cfg.writeDispatchSettings({ enabled: true, cooldownSec: 0, dailyCap: 1, concurrency: 10 })
  const cap = cp.dispatchMessageToDsh('无项目', 'work', prompt.text, Date.now(), null, '', { noProject: true })
  check('★★ 无项目派单照吃日上限（dailyCap=1 → daily-cap）',
    cap.ok === false && cap.reason === 'daily-cap', JSON.stringify(cap).slice(0, 200))
  const gate = DG.checkDispatch('无项目', { enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 1 }, [], Date.now(), 1, NaN)
  check('★★ 无项目派单照吃在途上限（concurrency=1、inFlight=1 → concurrency）',
    gate.ok === false && gate.reason === 'concurrency', JSON.stringify(gate).slice(0, 200))
  cfg.writeDispatchSettings({ enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 10 })
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
