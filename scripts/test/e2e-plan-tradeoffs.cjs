#!/usr/bin/env node
/**
 * 规划的「取舍形状」（2026-12-07）
 *
 * 用户原话：「方寸必须做规划，这是方寸的核心功能之一」「每次规划答 100 个问题都可以，不做好规划才是浪费」。
 *
 * 病根（卡 task-20261027-003 两个月前就写下，一直没做）：
 *   `stages[]` 只有 `{id,title,what,approach,copy,criteria,cites}` —— **纯并列清单**，
 *   没有任何地方能放下「为什么这一步在这个位置」「哪件该砍」「哪件先不做」。
 *   形状装不下取舍，模型就只能产出「该做的事有哪几件」= 待办清单，不是规划。
 *
 * 这条用例钉的是**取舍三件套**：
 *   ① `orderWhy`：为什么排在这一步（缺了丢掉，不许空着混过去）；
 *   ② `cuts`：建议砍掉什么 + 理由（**可以不砍，但必须明说"不砍，因为…"**，不许沉默省略）；
 *   ③ `notNow`：先不做什么 + 理由（同上，不许静默省略）。
 *
 * 判据全部可机检：
 *   · 三个字段都有 → 原样保留；
 *   · `orderWhy` 为空 → 该阶段丢弃并点名（它是"为什么是现在"的唯一载体）；
 *   · `cuts`/`notNow` 缺失或空 → 补齐成「明说的空」（不是丢弃，计划可以有取舍为 0，但不许不说）；
 *   · 一段"复述型"的 orderWhy（照抄 what）→ 拒绝（等于没回答"为什么是现在"）；
 *   · 落到 markdown：三个字段都要出现在渲染结果里，否则人看不到。
 *
 * 跑法：node scripts/test/e2e-plan-tradeoffs.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const orig = Module._resolveFilename
Module._resolveFilename = function (r, ...a) {
  if (r === 'electron') return path.join(REPO, 'scripts/test/electron-stub.cjs')
  return orig.call(this, r, ...a)
}
process.env.FC_TEST_USERDATA = path.join(REPO, '..', '.fc-test-plan-tradeoffs')

const D = path.join(REPO, 'desktop/dist')
const plan = require(path.join(D, 'main/llm/planDraft.js'))

let PASS = 0
const FAILS = []
const check = (n, ok, d) => {
  if (ok) { PASS++; console.log('PASS  ' + n) }
  else { FAILS.push(n); console.log('FAIL  ' + n + (d !== undefined ? '  [' + JSON.stringify(d).slice(0, 240) + ']' : '')) }
}

const ALLOWED = ['task:t1']
const base = {
  id: 'P0', title: '底图程序化生成',
  what: '把底图从手工改成程序化',
  approach: ['先拆现有烘培路径'],
  copy: [['现有地形管线', '底图层', '不抄配色', '同尺寸输出']],
  criteria: ['cmd: node scripts/x.cjs'],
  cites: ['task:t1'],
}

// ── ① 三件套齐全 → 原样保留 ───────────────────────────────────────
{
  const r = plan.validateDraftStages([{
    ...base,
    orderWhy: '编辑器已经卡在这个底图上，不先换底图，后面所有图都是白改',
    cuts: [{ what: '导出 4K', why: '底图未稳，导了也要重做' }],
    notNow: [{ what: '聚落/道路', why: '等底图定下来再加，否则返工两遍' }],
  }], ALLOWED)
  check('① 有取舍三件套的阶段能被保留', r.stages.length === 1, r.dropped)
  const s = r.stages[0] || {}
  check('① orderWhy 原样保留（这是"为什么是现在"的唯一载体）',
    /底图/.test(String(s.orderWhy || '')) && /白改/.test(String(s.orderWhy || '')), s.orderWhy)
  check('① cuts 保留成「砍什么 + 为什么」',
    Array.isArray(s.cuts) && s.cuts.length === 1 && /导出 4K/.test(s.cuts[0].what) && /重做/.test(s.cuts[0].why),
    s.cuts)
  check('① notNow 保留成「先不做什么 + 为什么」',
    Array.isArray(s.notNow) && s.notNow.length === 1 && /聚落/.test(s.notNow[0].what), s.notNow)
}

// ── ② orderWhy 缺失 → 丢弃并点名 ──────────────────────────────────
{
  const r = plan.validateDraftStages([{ ...base, cuts: [], notNow: [] }], ALLOWED)
  check('② orderWhy 缺失 → 该阶段丢弃（形状缺一块不许混过去）',
    r.stages.length === 0, r.stages.length)
  check('② 丢弃原因点名「为什么是现在」而不是含糊的"不合格"',
    r.dropped.length === 1 && /为什么是现在|orderWhy/.test(r.dropped[0].reason), r.dropped)
}

// ── ③ cuts / notNow 缺失 → 补成「明说的空」，不丢弃 ─────────────────
{
  const r = plan.validateDraftStages([{ ...base, orderWhy: '编辑器卡在这，必须先换' }], ALLOWED)
  check('③ 没写 cuts/notNow 的阶段仍然保留（计划可以取舍为 0）', r.stages.length === 1, r.dropped)
  const s = r.stages[0] || {}
  check('③ 缺失的 cuts 被抓成「明说的空」而不是 undefined（人要知道它想过没有）',
    Array.isArray(s.cuts) && s.cuts.length === 0, typeof s.cuts)
  check('③ 缺失的 notNow 同样落成空数组', Array.isArray(s.notNow) && s.notNow.length === 0, typeof s.notNow)
}

// ── ④ 复述型 orderWhy → 拒绝 ──────────────────────────────────────
// 把 what 原样抄进 orderWhy 是"假回答"，等于没回答"为什么是现在"。
{
  const r = plan.validateDraftStages([{
    ...base,
    what: '把底图从手工改成程序化',
    orderWhy: '把底图从手工改成程序化',
  }], ALLOWED)
  check('④ orderWhy 只是照抄 what → 丢弃（复述不是理由）', r.stages.length === 0, r.stages.length)
  check('④ 丢弃原因说清"复述"', r.dropped.length === 1 && /复述|照抄/.test(r.dropped[0].reason), r.dropped)
}

// ── ⑤ 渲染：三个字段都要出现在 markdown 里 ────────────────────────
{
  const md = plan.renderPlanDraft(
    { project: 'p', projectName: 'P', tasks: [], decisions: [], rulings: [] },
    [{
      id: 'P0', title: '底图程序化', what: 'w',
      orderWhy: '编辑器卡住了',
      cuts: [{ what: '导出 4K', why: '底图未稳' }],
      notNow: [{ what: '聚落', why: '等底图' }],
      approach: ['a'], copy: [['x', 'y', 'z', 'w']], criteria: ['cmd: node x.cjs'], cites: ['task:t1'],
    }],
    {
      date: '2026-12-07', model: 'test',
      constitution: [{ kind: '已定', text: '底图要程序化', cites: ['task:t1'] }],
      asks: [], asksNote: '无',
    },
  )
  check('⑤ markdown 里有「为什么是现在」', /为什么是现在|orderWhy/.test(md), md.slice(0, 200))
  check('⑤ markdown 里有「建议砍掉」', /砍掉|cuts/.test(md))
  check('⑤ markdown 里有「先不做」', /先不做|notNow/.test(md))
  check('⑤ 三者的内容都真的渲染出来了（不是只有标签）',
    /编辑器卡住了/.test(md) && /导出 4K/.test(md) && /聚落/.test(md))
}

console.log('')
if (FAILS.length) {
  console.log(`RESULT FAIL · ${PASS} 过 / ${FAILS.length} 未过`)
  for (const f of FAILS) console.log('  · ' + f)
  process.exit(1)
}
console.log(`RESULT PASS · ${PASS} / 0`)
