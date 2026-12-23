#!/usr/bin/env node
/**
 * 想法 → 筹划 原文保真测试（2026-12-23 重做后）。
 *
 * 旧版测的是“想法 → 待办 / 任务卡”；用户 2026-12-22 签收的筹划已改成：
 *   想法 → 发起筹划（DSH 筹划面板）→ 出稿（说明+一眼表）回写到那条想法 → 方寸签收；
 *   不自动立项、不建卡、不自动派活。
 *
 * 本套钉住的语义：
 *   ① 多行想法的原文逐字进入筹划记录（不裁、不改换行/空白）—— 筹划会话的输入就是这句原话；
 *   ② 重复点“发起筹划”不另起一份筹划（同一条记录）；
 *   ③ 全过程任务卡 / 待办数量不变；
 *   ④ 旧数据（新记/已立项/已搁置/已否决）读回来映射到新五态，原话不丢。
 *
 * 运行：node scripts/test/e2e-ideas-flow.cjs
 */
const path = require('path')
const { mkTmp } = require('./_tmp.cjs')
const fs = require('fs')
const Module = require('module')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmp('fc-ideas-')
process.env.FC_TEST_USERDATA = TEST_ROOT
const DATA = path.join(TEST_ROOT, 'data')
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members:\n  - 暮雨\nprojects:\n  - id: demo\n    name: 演示\n', 'utf-8')

const DIST = path.resolve(__dirname, '../../desktop/dist/main')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}   → ${detail}`) }
}

function main() {
  console.log('== 想法 → 筹划 原文保真测试 ==')
  const data = require(path.join(DIST, 'data', 'index.js'))
  const ideas = require(path.join(DIST, 'services', 'ideas.js'))
  const todos = require(path.join(DIST, 'services', 'todos.js'))
  const shape = require(path.join(DIST, 'data', 'shapePlanning.js'))
  data.setDataDir(DATA)

  const MULTI = [
    '地图文字标注是地图编辑器品类标配（Tiled、易制地图、MapDesigner 全有），源界只是再印一次清单里。落位建议：',
    '',
    '不需要单独开任务卡。文字标注本质上是第五种笔划——点击放标签、拖拽定位、双击改字、样式面板（字号/颜色/描边）',
    '架构上直接搭任务卡B（自由绘制）的便车，作为B卡跑通后的追加项，或者并进C卡图层体系一起做',
    '唯一要留心的设计点：标签要挂在图层上随地图一起缩放，别做成浮在画布上的独立控件——这条写进B/C卡的验收判据一句话就够',
  ].join('\n')

  const snapshot = () => ({ tasks: data.loadAllTasksRaw('active').length, todos: todos.listTodos().length })
  const snap0 = snapshot()

  {
    const r = ideas.addIdea(MULTI)
    check('① 多行想法已记下（没被长度上限挡）', r.ok === true, JSON.stringify(r).slice(0, 120))
    const ideaId = r.idea.id
    const started = ideas.startIdeaShape(ideaId)
    check('① 发起筹划成功', started.ok === true && !!started.shapeId, JSON.stringify(started).slice(0, 160))
    const shapeId = started.shapeId
    const rec = shape.readShapeRecord(shapeId)
    check('① 筹划记录里就是想法原文，逐字相等（换行/空行/缩进都不动）',
      rec.ok && rec.record && rec.record.idea === MULTI,
      rec.ok && rec.record ? JSON.stringify({ got: rec.record.idea.length, want: MULTI.length }) : '')
    check('① 筹划记录状态 draft（还没开始聊）', rec.ok && rec.record.status === 'draft')

    const again = ideas.startIdeaShape(ideaId)
    check('② 再点一次“发起筹划”→ 复用同一条筹划，不另起',
      again.ok === true && again.shapeId === shapeId && again.created === false,
      JSON.stringify({ shapeId: again.shapeId, created: again.created }))
    const records = shape.listShapeRecords().records.filter((x) => x.idea === MULTI)
    check('② 筹划目录里只有一份这条想法的记录', records.length === 1, String(records.length))

    check('③ 全程不自动建卡 / 不进待办', (() => {
      const s = snapshot()
      return s.tasks === snap0.tasks && s.todos === snap0.todos
    })())
    const signedEarly = ideas.signIdea(ideaId)
    check('③ 没出稿不能签收', signedEarly.ok === false)
  }

  {
    // 旧数据：按旧四态写的 index.json 读回来，原话保留、状态映射
    const oldPath = path.join(DATA, 'ideas', 'index.json')
    fs.writeFileSync(oldPath, JSON.stringify([
      { id: 'legacy-new', text: '旧的新记', status: '新记', createdAt: '2026-10-01T00:00:00.000Z' },
      { id: 'legacy-done', text: '旧的已立项', status: '已立项', createdAt: '2026-10-02T00:00:00.000Z', promoted: { kind: 'todo', id: 'x' } },
      { id: 'legacy-hold', text: '旧的已搁置', status: '已搁置', createdAt: '2026-10-03T00:00:00.000Z' },
      { id: 'legacy-no', text: '旧的已否决', status: '已否决', createdAt: '2026-10-04T00:00:00.000Z' },
    ], null, 2), 'utf-8')
    const list = ideas.listIdeas()
    const byId = (id) => list.find((i) => i.id === id)
    check('④ 旧“新记”→ 刚记下，原话保留', byId('legacy-new') && byId('legacy-new').status === '刚记下' && byId('legacy-new').text === '旧的新记')
    check('④ 旧“已立项”→ 已签收，原话保留', byId('legacy-done') && byId('legacy-done').status === '已签收' && byId('legacy-done').text === '旧的已立项')
    check('④ 旧“已搁置”/“已否决”→ 丢弃，原话保留',
      byId('legacy-hold') && byId('legacy-hold').status === '丢弃'
      && byId('legacy-no') && byId('legacy-no').status === '丢弃')
    check('④ 旧数据没有丢：4 条都在', list.length === 4, String(list.length))
  }

  console.log(`\n通过 ${pass} / 失败 ${fail}`)
  if (fail) { failures.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1) }
}

try { main() } catch (e) {
  console.error('测试本身抛异常：', e && e.stack || e)
  process.exit(1)
}
