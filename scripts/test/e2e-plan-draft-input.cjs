#!/usr/bin/env node
/**
 * 规划输入组装 e2e（2026-11-02）
 *
 * 这张测的是「方寸为什么以前规划不好」的第 2 条根因：
 * **输入只有标题级摘要，正文一个字都不进上下文**（卡 task-20261027-003）。
 *
 * 判据：
 *  ① 真卡的「## 方案」「## 结果记录」原文必须进 input.tasks[*].plan / .actual（不是空的）；
 *  ② 未结卡优先、最久没动的排前面（规划要看在等决策的，不是看完结的）；
 *  ③ 已完成的只给标题、不带正文（省上下文，且它们的作用只是"别重复列"）；
 *  ④ **英文键回归**：loadTasks 给的是 fm.project / fm.status / fm.title，
 *     按中文键写会全读空 —— 这个坑 AGENTS.md 记过一次，本测试是第二道闸。
 *
 * 运行：node scripts/test/e2e-plan-draft-input.cjs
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
process.env.FC_TEST_USERDATA = path.join(REPO, '..', '.fc-test-plan-draft-input')

const data = require(path.join(REPO, 'desktop/dist/main/data/index.js'))
data.setDataDir(REPO)
const { buildPlanDraftInput } = require(path.join(REPO, 'desktop/dist/main/llm/planDraftInput.js'))
const { buildPlanDraftPrompt, allowedCitations } = require(path.join(REPO, 'desktop/dist/main/llm/planDraft.js'))

let pass = 0
let fail = 0
const check = (n, ok, d) => {
  if (ok) { pass++; console.log('PASS  ' + n) }
  else { fail++; console.log('FAIL  ' + n + (d !== undefined ? '  → ' + JSON.stringify(d).slice(0, 300) : '')) }
}

const raw = data.loadTasks()
check('★ 能读到真卡（数据根设对了）', raw.length > 100, raw.length)

const input = buildPlanDraftInput(raw, { project: 'fangcun-base', maxOpen: 24, maxDone: 8 })
check('★★ 按项目过滤到真卡（不是 0 张）', input.tasks.length >= 10, input.tasks.length)
check('★★ 英文键没写错：每张都有标题', input.tasks.every((t) => t.title && t.title.length > 2),
  input.tasks.filter((t) => !t.title).slice(0, 3))

// 2026-12-17（卡 cdec0303）：真数据 top 24 的写法会随卡模板漂移（旧 ## 方案 → ## 开工拷问 / ## 现状 / ## 要做），
// 不再拿真数据里“有几张带 ## 方案”当判据（那不是提取器坏了）。提取口径用**受控夹具**钉死，
// 真数据只保留“能读到卡 / 项目过滤 / 英文键 / 已完成只给标题 / 排序”等不随内容漂移的断言。
const fixtureBodies = [
  { id: 'fx-plan-1', body: '前言\n\n## 方案\n先读三份现状再定改动，分两步走完。\n\n## 结果记录\n跑通：4/0，原文保留。\n' },
  { id: 'fx-plan-2', body: '## 方案（未开工）\n只改入口，不删任何已有入口。\n\n## 结果记录\n入口数量未减少，输出 3 项。\n' },
  { id: 'fx-plan-3', body: '## 计划\n第一步写断言，第二步改实现。\n\n## 结果\n断言 12/0，全部通过。\n' },
  { id: 'fx-plan-4', body: '## 开工拷问\n- 证据：fixture 文件存在\n- 最小改动：只改测试夹具\n- 完成判据：受控夹具全过\n\n## 结果记录\n受控夹具通过，没有动真实数据。\n' },
  { id: 'fx-plan-5', body: '正文\n\n## 开工拷问（2026-12-17）\n- 证据：卡正文有 ## 开工拷问 段\n- 替代方案：换一套实现\n\n## 结果记录（2026-12-17）\n取到开工拷问与结果记录两段。\n' },
]
const fixture = fixtureBodies.map((f, i) => ({
  id: f.id,
  body: f.body,
  fm: { project: 'fangcun-base', status: '待办', title: '夹具卡 ' + (i + 1), updated: `1999-01-0${i + 1}T00:00:00.000Z` },
}))
const finput = buildPlanDraftInput([...fixture, ...raw], { project: 'fangcun-base', maxOpen: 24, maxDone: 8 })
const fWithPlan = finput.tasks.filter((t) => t.plan && t.plan.length > 10)
const fWithActual = finput.tasks.filter((t) => t.actual && t.actual.length > 10)
check('★★ 方案正文进了上下文（受控夹具，不靠真数据波动）', fWithPlan.length >= 5, { withPlan: fWithPlan.length, total: finput.tasks.length })
check('★★ 结果记录正文进了上下文（受控夹具）', fWithActual.length >= 3, { withActual: fWithActual.length })
const realWithPlan = input.tasks.filter((t) => t.plan && t.plan.length > 10)
check('★ 真数据也至少取到 1 条方案（不拿张数当阈值）', realWithPlan.length >= 1, { withPlan: realWithPlan.length, total: input.tasks.length })

const sample = fWithPlan[0]
check('★ 正文是原文片段（受控夹具逐字在原文里，不是摘要）',
  !!sample && fixture.some((t) => t.body.includes(sample.plan)), sample ? sample.id : '(无)')
const aliasHit = fWithPlan.find((t) => /最小改动：只改测试夹具/.test(String(t.plan)))
check('★ 新卡写成 ## 开工拷问 也当方案段取（旧 ## 方案 仍优先）', !!aliasHit, aliasHit ? aliasHit.id : '(无)')

// ③ 已完成只给标题
const dones = input.tasks.filter((t) => t.status === '完成')
check('★ 已完成的卡只带标题、不带正文', dones.length > 0 && dones.every((t) => !t.plan && !t.actual), dones.length)

// ② 未结卡在前，且按更新时间升序（最久没动在前）
const openIdx = input.tasks.map((t, i) => [t, i]).filter(([t]) => t.status !== '完成').map(([, i]) => i)
const doneIdx = input.tasks.map((t, i) => [t, i]).filter(([t]) => t.status === '完成').map(([, i]) => i)
check('★ 未结卡排在已完成前面', openIdx.length === 0 || doneIdx.length === 0 || Math.max(...openIdx) < Math.min(...doneIdx),
  { openIdx: openIdx.slice(-1), doneIdx: doneIdx.slice(0, 1) })

// ④ prompt 里真的出现了正文（不是只在对象里）
const { user } = buildPlanDraftPrompt(input)
check('★★ prompt 文本里带上了"当初的方案"', user.includes('当初的方案'), user.slice(0, 80))
check('★★ prompt 文本里带上了"实际结果"', user.includes('实际结果'))
check('★ prompt 里有可用依据 id', allowedCitations(input).length > 0, allowedCitations(input).length)
check('★★ prompt 要求回答"为什么是现在做这件"（不是只列事）', /为什么是现在/.test(user))

// ⑤ 有效决策必须进输入（2026-11-09：此前 plan_draft 一条决策都不读）
const decs = input.decisions || []
check('★★ 有效决策进了规划输入（不是 0 条）', decs.length > 0, decs.length)
check('★★ 每条决策都带 id 与内容', decs.every((d) => /^D-\d+$/.test(d.id) && String(d.内容 || '').trim().length > 0),
  decs.filter((d) => !/^D-\d+$/.test(d.id) || !String(d.内容 || '').trim()).slice(0, 2))
check('★★ prompt 文本里带上旧拍板 id（decision:D-）', /decision:D-\d+/.test(user), user.slice(0, 80))
check('★ prompt 要求回应旧拍板（不是只当背景）', /回应/.test(user))

// 反例：已撤销 / 已合并的决策不许进上下文（模型会把撤销过的当现行规矩）
const decisionsSrc = require(path.join(REPO, 'desktop/dist/main/data/decisions.js'))
const bad = new Set(decisionsSrc.loadDecisions().filter((d) => String(d.状态 || '') !== '有效').map((d) => d.id))
check('★★ 反例：已撤销/已合并的决策不许进规划输入',
  !decs.some((d) => bad.has(d.id)), decs.filter((d) => bad.has(d.id)).map((d) => d.id))

// ⑥ 已落档验收线必须进输入（S3 直连：答过的线要真的出现在后面的施工里）
const rulings = input.rulings || []
check('★★ 已落档验收线进了规划输入（不是 0 条）', rulings.length > 0, rulings.length)
check('★★ 每条 ruling 都带卷 / 题号 / 验收线原文',
  rulings.every((r) => r.deck && r.qid && String(r.line || '').trim().length > 3),
  rulings.filter((r) => !r.deck || !r.qid || !String(r.line || '').trim()).slice(0, 2))
check('★★ prompt 文本里带上 ruling:<卷>:<题号>', /ruling:/.test(user), user.slice(0, 80))
check('★ prompt 要求把验收线原样搬进 criteria', /原样搬/.test(user))

// 中文键回归闸：源码里不许出现 fm.项目 / fm.标题 / fm.状态
const src = fs.readFileSync(path.join(REPO, 'desktop/src/main/llm/planDraftInput.ts'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
check('★★ 源码没用中文键读 fm（fm.项目 / fm.标题 / fm.状态）',
  !/fm\??\.(项目|标题|状态|更新|创建)/.test(src), 'found chinese key')

console.log('\nRESULT ' + pass + ' / ' + fail)
process.exit(fail === 0 ? 0 : 1)
