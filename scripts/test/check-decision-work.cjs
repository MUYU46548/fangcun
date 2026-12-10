#!/usr/bin/env node
/**
 * 决策施工状态性能守卫（2026-12-10 · 卡 `755f3937` / 装机卡死的真因）
 *
 * ## 它守的是什么
 *
 * `decision:list` 是「每条决策 × 每张卡」算关联。原来的 `deriveWorkStatus`
 * 每对都重跑一次 `extractDecisionIds`，本机 498 张卡时一次 IPC 能卡几十秒 ——
 * 界面表现不是「决策页慢」，而是**整个主进程 98% CPU、所有按钮点不动**。
 *
 * 修法：卡载入时抽一次 id 放进 `card.ids`，`deriveWorkStatus` 直接复用。
 * 本守卫做两件事：
 *   ① 性能：500 张卡（~8KB 正文）× 40 条决策，预抽 id 后必须 < 800ms；
 *   ② 回归：源码里必须仍是「载入时抽一次 + derive 复用」，防止有人把
 *      `ids` 参数删了又退回 O(D×C) 次正则。
 *
 * 用法：node scripts/test/check-decision-work.cjs（需先 npm run build）
 */
'use strict'
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'shared', 'decisionWork.js')
const SRC_WORK = path.join(REPO, 'desktop', 'src', 'shared', 'decisionWork.ts')
const SRC_IPC = path.join(REPO, 'desktop', 'src', 'main', 'decision-ipc.ts')

let pass = 0
let fail = 0
const failures = []
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log('  ✓ ' + name) } else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' :: ' + detail : '')) }
}

if (!fs.existsSync(DIST)) {
  console.error('缺编译产物：' + DIST + '\n先 cd desktop && npm run build')
  process.exit(2)
}
const { deriveWorkStatus, extractDecisionIds } = require(DIST)

console.log('== 决策施工状态性能 ==')

// ① 正确性：`## 决策` 段里的 D-1 要能关联；正文别处提到不算
{
  const body = '## 背景\n\n这里提到 D-99 不算。\n\n## 决策\n\nD-1、D-2\n\n## 别的\n'
  const ids = extractDecisionIds(body)
  check('抽 id 只认 ## 决策 段（正文别处的 D-99 不算）',
    ids.includes('D-1') && ids.includes('D-2') && !ids.includes('D-99'), 'ids=' + ids.join(','))
  const card = { id: 'c1', status: '完成', body, ids }
  const w = deriveWorkStatus({ id: 'D-1' }, [card])
  check('预抽 ids 的卡能算出关联（已落地）', w.state === 'done' && w.cardIds.includes('c1'), JSON.stringify(w))
}

// ② 性能：500 张 8KB 卡 × 40 条决策，预抽后必须 < 800ms
{
  const cards = []
  for (let i = 0; i < 500; i++) {
    const body = '## 背景\n' + 'x'.repeat(8000) + '\n\n## 决策\n\nD-' + (i % 40) + '\n'
    cards.push({ id: 'card-' + i, status: i % 3 ? '进行中' : '完成', body, ids: extractDecisionIds(body) })
  }
  const decisions = Array.from({ length: 40 }, (_, i) => ({ id: 'D-' + i, 状态: '有效' }))
  const t0 = Date.now()
  for (const d of decisions) deriveWorkStatus(d, cards)
  const ms = Date.now() - t0
  check(`500 卡 × 40 决策 < 800ms（实测 ${ms}ms）`, ms < 800, 'ms=' + ms)
}

// ③ 源码回归：载入时抽一次 + derive 复用，不许退回每对重跑
{
  const work = fs.readFileSync(SRC_WORK, 'utf8')
  const ipc = fs.readFileSync(SRC_IPC, 'utf8')
  check('deriveWorkStatus 复用 card.ids（缺省才回退解析）',
    /c\.ids\s*\?\?\s*extractDecisionIds/.test(work), 'decisionWork.ts 未见 c.ids ?? extractDecisionIds')
  check('decision:list 载入卡时预抽 ids',
    /ids:\s*extractDecisionIds\(/.test(ipc), 'decision-ipc.ts 未见 ids: extractDecisionIds(...)')
}

console.log('')
console.log(`RESULT ${pass} / ${fail}`)
if (fail) {
  for (const f of failures) console.log('  ✗ ' + f)
  process.exit(1)
}
