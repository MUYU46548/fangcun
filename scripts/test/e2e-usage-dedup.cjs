#!/usr/bin/env node
/**
 * 外部用量去重（2026-12-02）
 *
 * 真事故：DSH 每轮上报**会话累计值**（note 里带 `session=… turn=N cache_read=…`），
 * 方寸按条相加 → 1491 条加出 14,985M ≈ 15.0B，而单看最后一轮只有几千万。
 * 用户原话：「方寸的成本统计几乎是坏的，根本抓不准。」
 *
 * 这一套钉的是**累计→增量的换算**，不是"能跑"：
 *   ① 同会话三轮累计 100/300/600 → 增量 100/200/300（和 = 600，等于末轮累计）；
 *   ② 跨月：上一轮在 11 月、这一轮在 12 月 → 12 月只算差额，不把 11 月的量算进来；
 *   ③ 旧上报器（note 里没有 session/turn）→ 原样（它本来就是增量），不猜、不丢；
 *   ④ turn 乱序 → 按 turn 排序后做差；
 *   ⑤ 累计回退（改报表/清账）→ 按 0 算且计入 regressions，不出现负数；
 *   ⑥ 方寸自己的调用（origin≠external）一个字节都不动。
 *
 * 真跑编译产物 dist/shared/usageDedup.js。运行：node scripts/test/e2e-usage-dedup.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'usageDedup.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}

if (!fs.existsSync(ART)) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）  → ' + ART)
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const { dedupeExternalUsage } = require(ART)

const ext = (turn, prompt, completion, ts, extra = {}) => ({
  ts,
  trigger: 'external:dsh',
  origin: 'external',
  note: `session=s1 turn=${turn} cache_read=${Math.floor(prompt * 0.9)}`,
  prompt_tokens: prompt,
  completion_tokens: completion,
  total_tokens: prompt + completion,
  cache_read_tokens: Math.floor(prompt * 0.9),
  ...extra,
})

console.log('== ① 累计 → 增量（同会话三轮）==')
{
  const r = dedupeExternalUsage([
    ext(1, 100, 10, '2026-12-02T01:00:00Z'),
    ext(2, 300, 30, '2026-12-02T02:00:00Z'),
    ext(3, 600, 60, '2026-12-02T03:00:00Z'),
  ])
  const p = r.records.map((x) => x.prompt_tokens)
  check('★★ 三轮累计 100/300/600 → 增量 100/200/300', JSON.stringify(p) === JSON.stringify([100, 200, 300]), JSON.stringify(p))
  check('★★ 增量之和 = 末轮累计（600），不再是 1000', p.reduce((a, b) => a + b, 0) === 600, String(p.reduce((a, b) => a + b, 0)))
  check('★ 调用次数不丢（还是 3 条）', r.records.length === 3, String(r.records.length))
  check('★ info 说清改写了多少条 / 几个会话',
    r.info.rewritten === 3 && r.info.sessions === 1 && /累计→增量/.test(r.info.note), JSON.stringify(r.info))
  check('★ 每条 note 留痕（以后能看出这条被改过）',
    r.records.every((x) => /累计→增量/.test(String(x.note))), String(r.records[0].note))
}

console.log('\n== ② 跨月：11 月的量不算进 12 月 ==')
{
  const r = dedupeExternalUsage([
    ext(1, 1000, 100, '2026-11-30T23:00:00Z'),
    ext(2, 1600, 160, '2026-12-01T01:00:00Z'),
  ])
  const nov = r.records[0].prompt_tokens
  const dec = r.records[1].prompt_tokens
  check('★★ 11 月那条 = 1000（首轮累计）', nov === 1000, String(nov))
  check('★★ 12 月那条 = 600（差额），不是 1600', dec === 600, String(dec))
}

console.log('\n== ③ 旧上报器（没有 session/turn）原样 ==')
{
  const r = dedupeExternalUsage([
    { ts: '2026-12-01T00:00:00Z', origin: 'external', trigger: 'external:hermes', prompt_tokens: 40, completion_tokens: 4, total_tokens: 44, note: 'hermes 手动报的' },
    { ts: '2026-12-01T01:00:00Z', origin: 'external', trigger: 'external:hermes', prompt_tokens: 60, completion_tokens: 6, total_tokens: 66 },
  ])
  check('★★ 没有会话号 → 一条都不改（本来就是增量）',
    r.records[0].prompt_tokens === 40 && r.records[1].prompt_tokens === 60,
    JSON.stringify(r.records.map((x) => x.prompt_tokens)))
  check('★ info 说明「按增量原样计入」', /原样/.test(r.info.note), r.info.note)
}

console.log('\n== ④ turn 乱序 ==')
{
  const r = dedupeExternalUsage([
    ext(3, 600, 60, '2026-12-02T03:00:00Z'),
    ext(1, 100, 10, '2026-12-02T01:00:00Z'),
    ext(2, 300, 30, '2026-12-02T02:00:00Z'),
  ])
  const byTurn = [...r.records].sort((a, b) => Number(/turn=(\d+)/.exec(a.note)[1]) - Number(/turn=(\d+)/.exec(b.note)[1]))
  check('★★ 乱序也按 turn 排好再做差（100/200/300）',
    JSON.stringify(byTurn.map((x) => x.prompt_tokens)) === JSON.stringify([100, 200, 300]),
    JSON.stringify(byTurn.map((x) => x.prompt_tokens)))
}

console.log('\n== ⑤ 明写 cumulative 且回退 → 按 0，不出负数 ==')
{
  const r = dedupeExternalUsage([
    ext(1, 500, 50, '2026-12-02T01:00:00Z', { mode: 'cumulative' }),
    ext(2, 200, 20, '2026-12-02T02:00:00Z', { mode: 'cumulative' }),
  ])
  check('★ 回退的那条按 0 算（不出现 -300）', r.records[1].prompt_tokens === 0, String(r.records[1].prompt_tokens))
  check('★ 回退计数如实上报（不静默）', r.info.regressions >= 1, String(r.info.regressions))
}

console.log('\n== ⑤b 没声明语义 + 非单调 → 一条都不改，并标记 ambiguous ==')
{
  const r = dedupeExternalUsage([
    ext(6, 6067835, 6579, '2026-12-02T12:19:13'),
    ext(7, 1897416, 2526, '2026-12-02T12:23:00'),
  ])
  check('★★ turn 间非单调 → 原样保留（不猜）',
    r.records[0].prompt_tokens === 6067835 && r.records[1].prompt_tokens === 1897416,
    JSON.stringify(r.records.map((x) => x.prompt_tokens)))
  check('★★ 标 ambiguous 并说清「总量可能重复计数」',
    r.info.ambiguous === 1 && /可能重复计数/.test(r.info.note), JSON.stringify(r.info))
}

console.log('\n== ⑥ 方寸自己的调用不动 ==')
{
  const local = { ts: '2026-12-02T00:00:00Z', trigger: 'plan-draft:fangcun-base', prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 }
  const r = dedupeExternalUsage([local, ext(1, 100, 10, '2026-12-02T01:00:00Z')])
  check('★★ 本地记录一个字节都不改', r.records[0].prompt_tokens === 7 && r.records[0].completion_tokens === 3)
  check('★ 外部那条照样换算', r.records[1].prompt_tokens === 100, String(r.records[1].prompt_tokens))
}

console.log('\n== ⑦ 坏输入不抛 ==')
{
  let threw = false
  try {
    dedupeExternalUsage([])
    dedupeExternalUsage(null)
    dedupeExternalUsage([null, {}, { origin: 'external', note: 'session= turn=x' }])
  } catch (e) { threw = true; console.log('  抛了：' + (e && e.message)) }
  check('★★ 空数组 / null / 坏 note 一律不抛', !threw)
}

console.log('\n== ⑧ 真数据：去重后的总额必须远小于逐条相加 ==')
{
  const p = path.join(REPO, 'ai-trace.jsonl')
  if (!fs.existsSync(p)) {
    console.log('SKIP  真实 ai-trace.jsonl 不在场')
  } else {
    const recs = fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
    const sum = (arr) => arr.reduce((s, x) => s + (Number(x.total_tokens) || 0), 0)
    const before = sum(recs)
    const after = sum(dedupeExternalUsage(recs).records)
    const info = dedupeExternalUsage(recs).info
    console.log(`  逐条相加 ${(before / 1e9).toFixed(2)}B / 去重后 ${(after / 1e6).toFixed(1)}M（${recs.length} 条，${info.sessions} 会话，ambiguous=${info.ambiguous}）`)
    check('★★ 真数据里存在「语义未声明」的会话（所以不能静默做差）', info.ambiguous > 0, JSON.stringify(info))
    check('★★ 语义不明时不许静默做差（总量只许变小、且必须点名 ambiguous）',
      after <= before && info.ambiguous > 0 && /可能重复计数/.test(info.note),
      `before=${before} after=${after} ambiguous=${info.ambiguous}`)
    check('★ 原样也不丢数据（after > 0）', after > 0, String(after))
  }
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('\n失败项：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail ? 1 : 0)
