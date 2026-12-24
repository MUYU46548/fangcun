#!/usr/bin/env node
/**
 * 拷问系统第一刀 · 4 条过去逼停样本（2026-12-21）
 * 取自 12-21 日志用户原话：需求降级 / 契约是废纸 / 记忆 / 你确定吗。
 * 口径：坏声称必须问出具体问题并阻断；对应好例必须不过度拦截（一坏一好必须一拒一过）。
 * 运行：node scripts/test/e2e-interrogation-samples.cjs（先 npm run build）
 */
const fs = require('fs')
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const CTRL_PATH = path.join(DIST, 'shared', 'interrogationControl.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 过去 4 条逼停样本：一坏一好必须一拒一过 ==')
if (!check('★★ 编译产物在（先 npm run build）', fs.existsSync(CTRL_PATH), CTRL_PATH)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}
const CTRL = require(CTRL_PATH)

function body(resultText) {
  return [
    '## 方案', '- [ ] 做点事',
    '', '## 结果记录', resultText,
    '', '## 开工拷问',
    '- 证据：desktop/src/main/mcp/tools.ts:1',
    '- 最小改动：只改分析逻辑；不改界面',
    '- 完成判据：cmd: node -e "process.exit(0)"',
    '- 反例：如果不核证据，坏例也能过',
    '- 替代方案：只加提示词不设闸，已实测无效',
    '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）',
  ].join('\n')
}

function questionsOf(resultText) {
  const b = body(resultText)
  const plan = CTRL.extractEvidencePlan(b)
  const checks = plan.evidenceKeys.map((key) => ({ key, state: 'pass', reason: 'ok' }))
  return CTRL.generateClosureQuestions({ body: b, plan, checks })
}

const good = (extra = '') => questionsOf('- 改了什么：desktop/src/main/mcp/tools.ts' + extra)

// 1. 需求降级（没有引有效决策/用户原话）
const q1 = questionsOf('- 改了什么：desktop/src/main/mcp/tools.ts；需求降级为最小实现，先交')
check('★★ 样本 1 需求降级 → 问出 decision_conflict 并阻断',
  q1.some((q) => q.blocking && q.kind === 'decision_conflict' && /降级|决策/.test(q.text)), JSON.stringify(q1))

// 2. 契约是废纸
const q2 = questionsOf('- 改了什么：desktop/src/main/mcp/tools.ts；契约是废纸，不用看')
check('★★ 样本 2 契约是废纸 → 问出 decision_conflict（契约）并阻断',
  q2.some((q) => q.blocking && q.kind === 'decision_conflict' && q.id === 'decision-contract'), JSON.stringify(q2))

// 3. 记忆（自述做好了但没证据口）
const q3 = questionsOf('- 验证：7/0；记忆已经做好了，可以放心')
check('★★ 样本 3 记忆（只有自述/计数）→ evidence_missing 并阻断',
  q3.some((q) => q.blocking && q.kind === 'evidence_missing'), JSON.stringify(q3))

// 4. 你确定吗（应该没问题/差不多了）
const q4 = questionsOf('- 改了什么：desktop/src/main/mcp/tools.ts；应该没问题，可以收工')
check('★★ 样本 4 你确定吗（应该没问题）→ closure_unverified 并阻断',
  q4.some((q) => q.blocking && q.kind === 'closure_unverified'), JSON.stringify(q4))

// 好例：同一套问题生成器，真证据齐全时不能误伤（一坏一好必须一拒一过）
const goodQs = good('；验证：cmd: node -e "process.exit(0)" 已通过')
check('★★ 对应好例（真文件 + 无未验证措辞）→ 没有 blocking 问题',
  goodQs.filter((q) => q.blocking).length === 0, JSON.stringify(goodQs))

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f); process.exit(1) }
