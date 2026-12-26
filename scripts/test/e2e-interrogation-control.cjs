#!/usr/bin/env node
/**
 * 拷问系统第一刀 · 纯控制面（2026-12-21）
 *
 * 口径（来自已批准问卷 拷问系统第一刀-20261221 + 架构文档 v0.1）：
 *   ① 问题由方寸从证据缺口算出来，不是干活方自填；
 *   ② unknown/fail 都不算 pass；没有 accepted 回合过不去；基准一变旧回合 stale；
 *   ③ 同一基准问过的题不重复生成；连续两轮无进展 → blocked；
 *   ④ 结果里的“待真机/TODO/应该没问题”是 blocking，不能靠回答消掉，只能改卡再重开。
 * 运行：node scripts/test/e2e-interrogation-control.cjs（先 npm run build）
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

console.log('== ① 证据清单提取与问题生成 ==')
if (!check('★★ 编译产物在（先 npm run build）', fs.existsSync(CTRL_PATH), CTRL_PATH)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}
const CTRL = require(CTRL_PATH)

function body(extraResult = '', acceptance = '- cmd: node -e "process.exit(0)"') {
  return [
    '## 方案', '- [ ] 做点事',
    '', '## 验收线', acceptance,
    '', '## 结果记录',
    '- 改了什么：desktop/src/main/mcp/tools.ts',
    extraResult,
    '', '## 开工拷问',
    '- 证据：desktop/src/main/mcp/tools.ts:1',
    '- 最小改动：只改分析逻辑；不改界面',
    '- 完成判据：cmd: node -e "process.exit(0)"',
    '- 反例：如果不核证据，坏例也能过',
    '- 替代方案：只加提示词不设闸，已实测无效',
    '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）',
  ].join('\n')
}

const plan = CTRL.extractEvidencePlan(body())
check('★★ 提取到 file: 证据口', plan.evidenceKeys.includes('file:desktop/src/main/mcp/tools.ts'), JSON.stringify(plan))
check('★★ 提取到验收线 cmd: 判据', plan.criteria.some((x) => lower(x).startsWith('cmd:')), JSON.stringify(plan))

// 2026-12-23 卡 406a2ff8：证据键遇到中文括号 / 反引号 / 引号必须截断，不能吞掉后面整句
{
  const punctBody = [
    '## 结果记录',
    '- evidence file:README.md）触发方寸主进程按新基准重开回合并直接',
    '- card:拷问闸自锁…939f2069` 被连读（反引号紧跟在 key 后）',
    '- 参考 quote:吃饭了吗“引号里的内容”结束',
    '- 反例 quote:原文“…” 只是占位举例，不是证据口',
  ].join('\n')
  const pp = CTRL.extractEvidencePlan(punctBody)
  const keys = pp.evidenceKeys
  check('★★ file:README.md）… 截成干净 key（不带中文右括号及后文）',
    keys.includes('file:README.md') && !keys.some((k) => k.includes('）') || k.includes('触发方寸')),
    JSON.stringify(keys))
  check('★★ card:<id>` 反引号前截断',
    keys.includes('card:拷问闸自锁…939f2069') && !keys.some((k) => k.includes('`')),
    JSON.stringify(keys))
  check('★★ quote:吃饭了吗“…” 中文引号前截断',
    keys.includes('quote:吃饭了吗') && !keys.some((k) => k.includes('“') || k.includes('引号里')),
    JSON.stringify(keys))
  check('★★ 占位值不当作证据口（quote:原文 不抽出来）',
    !keys.includes('quote:原文'), JSON.stringify(keys))
}
check('★★ 不把开工拷问里的完成判据当判据跑（避免递归）',
  !plan.criteria.some((x) => x.includes('e2e-interrogation-control')), JSON.stringify(plan.criteria))
function lower(s) { return String(s || '').toLowerCase() }

const passChecks = [
  { key: 'file:desktop/src/main/mcp/tools.ts', state: 'pass', reason: 'ok' },
  { key: 'criteria:' + plan.criteria[0], state: 'pass', reason: 'exit 0' },
]
const goodQs = CTRL.generateClosureQuestions({ body: body(), plan, checks: passChecks })
check('★★ 好例：证据都核过 → 没有 blocking 问题', goodQs.filter((q) => q.blocking).length === 0, JSON.stringify(goodQs))

const badPathChecks = [{ key: 'file:desktop/src/shared/no-such-file.ts', state: 'fail', reason: '文件不存在' }]
const badPathQs = CTRL.generateClosureQuestions({
  body: body(), plan: { evidenceKeys: ['file:desktop/src/shared/no-such-file.ts'], criteria: [] }, checks: badPathChecks,
})
check('★★ 坏例：假路径 → blocking 问题（verification_failed）',
  badPathQs.some((q) => q.blocking && q.kind === 'verification_failed' && q.text.includes('no-such-file.ts')), JSON.stringify(badPathQs))

const noEvBody = ['## 方案', '- [ ] x', '', '## 结果记录', '- 验证：7/0', '', '## 开工拷问',
  '- 证据：desktop/src/main/mcp/tools.ts:1', '- 最小改动：只改 tools.ts；不改界面',
  '- 完成判据：cmd: node -e "process.exit(0)"', '- 反例：如果不核证据，坏例也能过',
  '- 替代方案：只加提示词不设闸，已实测无效',
  '- 参照对象：没有现成实现，另起（本项目自带开工拷问闸）'].join('\n')
const noEvQs = CTRL.generateClosureQuestions({ body: noEvBody, checks: [], plan: CTRL.extractEvidencePlan(noEvBody) })
check('★★ 坏例：只有 7/0 没有可核证据口 → evidence-missing',
  noEvQs.some((q) => q.blocking && q.id === 'evidence-missing'), JSON.stringify(noEvQs))

const unvQs = CTRL.generateClosureQuestions({
  body: body('- 备注：待真机复测'), plan, checks: passChecks,
})
check('★★ 待真机 → closure_unverified（blocking）',
  unvQs.some((q) => q.blocking && q.kind === 'closure_unverified' && q.id.includes('待真机')), JSON.stringify(unvQs))

const scopeQs = CTRL.generateClosureQuestions({ body: body('- 说明：先把需求降级到最小实现'), plan, checks: passChecks })
check('★★ 需求降级却没有决策/原话依据 → decision_conflict',
  scopeQs.some((q) => q.blocking && q.kind === 'decision_conflict' && q.id === 'decision-scope'), JSON.stringify(scopeQs))

const contractQs = CTRL.generateClosureQuestions({ body: body('- 契约是废纸，不用看'), plan, checks: passChecks })
check('★★ 契约是废纸 → decision_conflict（decision-contract）',
  contractQs.some((q) => q.blocking && q.id === 'decision-contract'), JSON.stringify(contractQs))

check('★★ 未验证措辞去重', JSON.stringify(CTRL.findUnverifiedPhrases('待真机；待真机；TODO；应该没问题')) === JSON.stringify(['待真机', 'TODO', '应该没问题']),
  JSON.stringify(CTRL.findUnverifiedPhrases('待真机；待真机；TODO；应该没问题')))

console.log('\n== ② 回合状态机与闸门 ==')
const base = { cardHash: 'card-hash-1', repoHead: 'head-1', evidenceHash: 'ev-1' }
function round(over = {}) {
  return {
    schema: 1, id: 'iq-test', project: 'fangcun-base', target: 'card:c1', phase: 'closure', base,
    status: 'open', questions: [], answers: [], verifications: [], verdict: '',
    reason: '', noProgressStreak: 0, createdAt: '2026-12-21T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z',
    provenance: { by: 'fangcun', generator: 'deterministic', secondaryOpinion: false },
    ...over,
  }
}
check('★★ 没有回合 → 拒（interrogation-required）',
  CTRL.closureGateDecision(null, base).ok === false && CTRL.closureGateDecision(null, base).code === 'interrogation-required')
check('★★ accepted + 同基准 → 放',
  CTRL.closureGateDecision(round({ status: 'accepted', verdict: 'accepted' }), base).ok === true)
check('★★ accepted 但基准变了 → stale，不放',
  CTRL.closureGateDecision(round({ status: 'accepted', verdict: 'accepted' }), { ...base, cardHash: 'card-hash-2' }).code === 'interrogation-stale')
const q1 = { id: 'q1', kind: 'evidence_missing', text: '请给证据', why: '缺证据', expectedEvidence: ['file:'], blocking: true, source: 'test' }
const openDecision = CTRL.closureGateDecision(round({ questions: [q1] }), base)
check('★★ open 有待答 → 拒，且点名问题', openDecision.ok === false && openDecision.code === 'interrogation-required' && openDecision.error.includes('q1：请给证据'))
check('★★ blocked → 明确报阻塞，不冒充待答',
  CTRL.closureGateDecision(round({ status: 'blocked', verdict: 'rejected', reason: '连续两轮没有新证据' }), base).code === 'interrogation-blocked')

const acceptedRound = CTRL.applyAnswerSubmission(round({ questions: [q1] }), {
  answers: [{ questionId: 'q1', answer: '补了 tools.ts 行号', evidence: ['file:desktop/src/main/mcp/tools.ts:1'] }],
  evaluations: [{ questionId: 'q1', ok: true, reason: '' }],
  checks: [{ key: 'file:desktop/src/main/mcp/tools.ts:1', state: 'pass', reason: '存在' }],
  at: '2026-12-21T00:01:00Z',
})
check('★★ 所有 blocking 题答了且证据核过 → accepted', acceptedRound.status === 'accepted' && acceptedRound.verdict === 'accepted', JSON.stringify(acceptedRound))
const rejected1 = CTRL.applyAnswerSubmission(round({ questions: [q1] }), {
  answers: [{ questionId: 'q1', answer: '补了', evidence: ['file:no.ts'] }],
  evaluations: [{ questionId: 'q1', ok: false, reason: '文件不存在' }],
  checks: [{ key: 'file:no.ts', state: 'fail', reason: '文件不存在' }],
  at: '2026-12-21T00:02:00Z',
})
check('★★ 证据核不到 → rejected，无进展 +1', rejected1.status === 'rejected' && rejected1.noProgressStreak === 1 && rejected1.verdict === 'rejected', JSON.stringify(rejected1))
const blocked2 = CTRL.applyAnswerSubmission(rejected1, {
  answers: [{ questionId: 'q1', answer: '还是补了', evidence: ['file:no.ts'] }],
  evaluations: [{ questionId: 'q1', ok: false, reason: '文件不存在' }],
  at: '2026-12-21T00:03:00Z',
})
check('★★ 连续两轮无进展 → blocked（停，不继续烧）', blocked2.status === 'blocked' && blocked2.noProgressStreak === 2, JSON.stringify(blocked2))
const uq = { id: 'closure-unverified:待真机', kind: 'closure_unverified', text: '去掉待真机', why: '不是验证', expectedEvidence: ['cmd:'], blocking: true, source: 'test' }
const unvEval = CTRL.applyAnswerSubmission(round({ questions: [uq] }), {
  answers: [{ questionId: uq.id, answer: '我验过了', evidence: ['file:desktop/src/main/mcp/tools.ts'] }],
  evaluations: [{ questionId: uq.id, ok: true, reason: '模型说验过了' }],
  at: '2026-12-21T00:04:00Z',
})
check('★★ 待真机/TODO 不能靠回答消掉（改卡开新基准才可）', unvEval.status !== 'accepted' && unvEval.verdict === 'rejected', JSON.stringify(unvEval))
check('★★ 占位答案判空话', CTRL.isPlaceholderAnswer('无') === true && CTRL.isPlaceholderAnswer('补了 tools.ts 第 1 行') === false)

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f); process.exit(1) }
