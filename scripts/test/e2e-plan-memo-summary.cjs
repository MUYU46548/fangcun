#!/usr/bin/env node
/**
 * 规划备忘一屏摘要（2026-12-05 · 规划第 2 刀）
 *
 * 钉：结论 / 排除项 / 待拍板 三样能从正文抽出来；认不出不编；只读纯函数。
 * 运行：node scripts/test/e2e-plan-memo-summary.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'shared', 'planMemoSummary.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 规划备忘一屏摘要 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(DIST), DIST)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}
const { summarizePlanMemo } = require(DIST)

const BODY = [
  '# 阻塞重做 · 规划 v7',
  '',
  '## 现状',
  '- 448 张卡没填过阻塞',
  '',
  '## 结论与推荐',
  '先补输入，再谈算法；不要先做依赖图。',
  '',
  '## 排除项',
  '- 不做依赖图',
  '- 不做自动关闭',
  '',
  '## 待拍板',
  '1. 旧的 0.5.x 项目要不要兼容？',
  '',
  '## 方案拷问',
  '- 证据：…',
].join('\n')

const s = summarizePlanMemo(BODY)
check('★★ 结论来自「结论与推荐」段', s.conclusion === '先补输入，再谈算法；不要先做依赖图。', s.conclusion)
check('★★ 排除项抽成两条', s.excluded.length === 2 && s.excluded[0] === '不做依赖图', JSON.stringify(s.excluded))
check('★★ 待拍板抽成一条', s.questions.length === 1 && /兼容/.test(s.questions[0]), JSON.stringify(s.questions))
check('★ 六答段不混进结论', !s.conclusion.includes('证据'), s.conclusion)

const noHead = summarizePlanMemo('第一行就是结论。\n第二行。')
check('★★ 没有小标题 → 第一行非空当结论', noHead.conclusion === '第一行就是结论。', noHead.conclusion)
check('★ 认不出排除/拍板 → 空数组（不编）', noHead.excluded.length === 0 && noHead.questions.length === 0)

const long = summarizePlanMemo('## 推荐\n' + '很长的结论'.repeat(40))
check('★ 结论超长截到 100 字（带省略号）', long.conclusion.length <= 101 && long.conclusion.endsWith('…'), String(long.conclusion.length))

// 接线：PlanView 真的渲染了摘要行
{
  const vue = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanView.vue'), 'utf-8')
  check('★★ PlanView 渲染了 data-plan-memo-sum 摘要行', /data-plan-memo-sum/.test(vue) && /summaryOf\(m\)/.test(vue), '')
}
// 只读：纯函数模块不碰 fs / 网络
{
  const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'shared', 'planMemoSummary.ts'), 'utf-8')
  check('★★ 纯函数（不 import fs / child_process / net）', !/from ['"](?:node:)?(fs|child_process|net)['"]/.test(src), '')
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
