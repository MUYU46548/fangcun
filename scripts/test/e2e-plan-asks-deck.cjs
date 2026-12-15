#!/usr/bin/env node
/**
 * 规划 ⇄ 问卷闭环（2026-12-07 · 用户拍板「每次规划答 100 个问题都可以，不做好规划才是浪费」）
 *
 * 病根（本轮实测）：
 *   `planDraft` 的 `asks` 是 `{ask, why}` —— **一个问题 + 一句理由**；
 *   问卷要的是 `{id, ask, options:[{k,t,d}], line}` —— **≥2 个互斥选项 + 每项代价 + 验收线**。
 *   形状装不进，于是：规划问完 → 只是一段 Markdown 文本 → **问题蒸发** →
 *   下一轮模型只能重新猜 → 用户看到的永远是"每次都问同类问题、效果都差"。
 *
 * 这条用例钉的是**转换器**（`asksToDeckSpec`），判据全部可机检：
 *   ① 每个 ask 变成一道合法题（能过 `validateDeckSpec`，一条 issue 都不许有）；
 *   ② 选项 ≥2、每项有代价、每题有验收线 —— 空着就等于事后没得校验；
 *   ③ 题号可复现（同一批 ask 两次出同一个 id），否则题库查重会当成新题重复问；
 *   ④ ask 文本原样保留（不许把用户/模型的话改写成语义相近的空话）；
 *   ⑤ **反例**：只有 1 个选项的 ask → 拒绝并点名，不许落一张坏卷；
 *   ⑥ **反例**：空 ask → 拒绝；
 *   ⑦ 真落盘：`createDeck` 出卷成功、`parseQuestionnaire` 能读回同样题数。
 *
 * 跑法：node scripts/test/e2e-plan-asks-deck.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = mkTmp('plan-asks-')
const DATA = path.join(TMP, 'data')
const USERDATA = path.join(TMP, 'userdata')
process.env.FC_TEST_USERDATA = USERDATA
for (const d of [DATA, path.join(DATA, 'task-data'), USERDATA]) fs.mkdirSync(d, { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const qn = require(path.join(DIST, 'main', 'data', 'questionnaires.js'))
const qnSpec = require(path.join(DIST, 'shared', 'qnDeckSpec.js'))
const { parseQuestionnaire } = require(path.join(DIST, 'shared', 'questionnaire.js'))
const asks = require(path.join(DIST, 'shared', 'planAsksToDeck.js'))

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}

// ── ① 基本转换 ─────────────────────────────────────────────────────
const INPUT = [
  {
    ask: '这三件里先做哪个？',
    why: '当前阶段三张卡互斥，卡里没写先后',
    // 2026-12-14（卡 67bcf48c）：出卷方必须给推荐，否则这条提问不许变成卷
    opinion: 'A：政治档是海面最亮的一条，本轮 3 张卡都等它；先做它再做底图',
    now: '现在是三张卡都要做，卡里没写先后（2026-12-14 实测 3 张）',
    notAnswer: '不答就按现在的顺序做：政治档继续等，底图也出不来',
    options: [
      { k: 'A', t: '先做政治档去栅格', d: '海面最亮的一条；但会拖住底图生成', daily: '明天打开地图，海面先变成可读的政治档', rollback: '把分支切回 main 即可；已改的 3 个文件要重做' },
      { k: 'B', t: '先做底图程序化生成', d: '决定后面所有图；但用户看不到变化', daily: '明天打开地图，底图换了但标签还是旧的', rollback: '把底图提交 revert 即可；已生成的底图缓存作废' },
      { k: 'C', t: '两个都不急，先做编辑器', d: '立刻能用；但观感问题会继续被骂', daily: '明天打开方寸，编辑器多一个新按钮', rollback: '把编辑器提交回退即可；已保存的地图不受影响' },
    ],
    line: '选了却没做 = 违规',
  },
  {
    ask: '编辑器这条你是不是根本不想做？',
    why: '多次提到但一直没动，怀疑是假需求',
    opinion: 'B：搁置，库里 0 张编辑器相关卡，最近 30 天也没人提',
    now: '现在是编辑器没动、库里 0 张相关卡（最近 30 天）',
    notAnswer: '不答就继续挂着：每轮规划都会被重新提起，继续占位置',
  },
]
const GLOSSARY = [{ term: '栅格', plain: '把画面切成小格再着色' }]
const spec = asks.asksToDeckSpec({ title: '规划提问', project: 'fangcun-base', asks: INPUT, deck: 'plan-ask-test', glossary: GLOSSARY })

check('① 出卷规格能过 validateDeckSpec（一条 issue 都不许有）',
  Array.isArray(spec.questions) && qnSpec.validateDeckSpec(spec).length === 0,
  JSON.stringify(qnSpec.validateDeckSpec(spec || {})))
check('① 每个 ask 都变成一道题（2 个进 2 个出）',
  spec.questions.length === 2, String(spec.questions && spec.questions.length))
check('① 题号形如「字母+数字」且互不重复',
  spec.questions.every((q) => /^[A-Za-z]+\d+$/.test(q.id))
  && new Set(spec.questions.map((q) => q.id)).size === spec.questions.length,
  spec.questions.map((q) => q.id).join(','))

// ── ② 选项与验收线 ─────────────────────────────────────────────────
const q1 = spec.questions[0]
check('② 显式给了 3 个选项 → 原样保留 3 个（不吞）', q1.options.length === 3, String(q1.options.length))
check('② 每个选项都有代价（d 不许空）', q1.options.every((o) => String(o.d || '').trim()), JSON.stringify(q1.options))
check('② 显式给的验收线原样保留', q1.line === '选了却没做 = 违规', q1.line)
const q2 = spec.questions[1]
check('② 没给选项的问法 → 自动补足 ≥2 个（否则出不了卷）',
  q2.options.length >= 2, JSON.stringify(q2.options))
check('② 自动补的选项也必须有代价', q2.options.every((o) => String(o.d || '').trim()), JSON.stringify(q2.options))
check('② 没给验收线的题 → 自动补一条（问卷硬要求「验收线必填」）',
  !!String(q2.line || '').trim(), q2.line)

// ── ③ 题号可复现（题库查重要靠它） ─────────────────────────────────
const spec2 = asks.asksToDeckSpec({ title: '规划提问', project: 'fangcun-base', asks: INPUT, deck: 'plan-ask-test', glossary: GLOSSARY })
check('③ 同一批 ask 两次出同样题号（否则题库当成新题重复问）',
  spec2.questions.map((q) => q.id).join(',') === spec.questions.map((q) => q.id).join(','),
  spec2.questions.map((q) => q.id).join(','))

// ── ④ 原文不许改写 ─────────────────────────────────────────────────
check('④ ask 文本原样保留（不改写成空话）',
  q1.ask === '这三件里先做哪个？', q1.ask)
check('④ why 带进去了（人要知道为什么现在问）',
  String(q1.src || q1.look || '').includes('三张卡互斥'), q1.src || q1.look)

// ── ⑤⑥ 反例 ───────────────────────────────────────────────────────
const bad1 = asks.asksToDeckSpec({
  title: 'x', project: 'p',
  asks: [{ ask: '只有一个选项的问法', why: 'y', options: [{ k: 'A', t: '唯一', d: '没有别的' }] }],
})
check('⑤ 反例：只给 1 个选项 → 不许静默补成 2 个，必须拒绝并点名',
  bad1.questions.length === 0 && /选项|互斥/.test(String(bad1.error || '')),
  JSON.stringify({ n: bad1.questions.length, err: bad1.error }))
const bad2 = asks.asksToDeckSpec({ title: 'x', project: 'p', asks: [{ ask: '   ', why: 'y' }] })
check('⑥ 反例：空 ask → 拒绝并点名', bad2.questions.length === 0 && !!bad2.error, JSON.stringify(bad2.error))
const bad3 = asks.asksToDeckSpec({
  title: 'x', project: 'p',
  asks: [{ ask: '没给意见的问法', why: 'y' }],
})
check('⑥b 反例：提问没给 opinion → 拒绝并点名（不替它编推荐）',
  bad3.questions.length === 0 && /意见/.test(String(bad3.error || '')),
  JSON.stringify({ n: bad3.questions.length, err: bad3.error }))

// ── ⑦ 真落盘 ───────────────────────────────────────────────────────
{
  const r = qn.createDeck({ spec, agent: 'e2e' })
  check('⑦ 真出卷：createDeck 成功', r.ok === true, JSON.stringify(r))
  if (r.ok) {
    const back = parseQuestionnaire(fs.readFileSync(r.path, 'utf-8'))
    check('⑦ 读回来题数与投出去的一致', back.questions.length === spec.questions.length,
      `${back.questions.length} vs ${spec.questions.length}`)
    check('⑦ 题号在卷面里能解析出来（不是写进去读不出）',
      back.questions.map((q) => q.id).join(',') === spec.questions.map((q) => q.id).join(','),
      back.questions.map((q) => q.id).join(','))
    check('⑦ 每题读回来都有 ≥2 选项且每题都有验收线（卷面没丢东西）',
      back.questions.every((q) => Array.isArray(q.options) && q.options.length >= 2 && String(q.line || '').trim()),
      JSON.stringify(back.questions.map((q) => ({ id: q.id, n: (q.options || []).length, line: q.line }))))
  }
}

// ── ⑧ 闭环：答完 → 批准 → 能变成 ruling 回灌规划 ─────────────────────
// 这一条才是"不白问"的证明：问题落成卷、人答了、答案能进下一轮规划的 cites。
{
  const deck = 'plan-ask-loop'
  const sp = asks.asksToDeckSpec({
    title: '规划提问 · 闭环',
    project: 'fangcun-base',
    deck,
    glossary: [{ term: 'ruling', plain: '你答过、已经作数的验收线' }],
    asks: [{
      ask: '这三件里先做哪个？', why: '卡里没写先后',
      opinion: 'A：3 张卡里只有它同时挡着另外两张，先解它',
      now: '现在是三件都停在待办（2026-12-14 实测 3 张）',
      notAnswer: '不答就继续三件并列：没有先后，谁也推不动',
    }],
  })
  const made = qn.createDeck({ spec: sp, agent: 'e2e' })
  check('⑧ 闭环第一步：规划提问落成问卷', made.ok === true, JSON.stringify(made))
  if (made.ok) {
    const qid = sp.questions[0].id
    const w = qn.writeAnswers(deck, { answers: { [qid]: { kind: 'pick', k: 'A' } } })
    check('⑧ 闭环第二步：能答题（writeAnswers 成功）', w.ok !== false, JSON.stringify(w))
    const ap = qn.approveDeck(deck)
    check('⑧ 闭环第三步：能批准（批准才作数）', ap.ok !== false, JSON.stringify(ap))
    // 回灌：这正是 planDraftInput 里 `effectiveAcceptances()` 用的口
    const rulings = qn.effectiveAcceptances('fangcun-base')
    const hit = (rulings || []).find((x) => x.deck === deck && x.qid === qid)
    check('⑧ 闭环第四步：答案变成 ruling，能被下一轮规划引用（不白问）',
      !!hit, JSON.stringify((rulings || []).map((x) => `${x.deck}:${x.qid}`)))
  }
}

console.log('')
if (FAILS.length) {
  console.log(`RESULT FAIL · ${PASS} 过 / ${FAILS.length} 未过`)
  for (const f of FAILS) console.log('  · ' + f)
  process.exit(1)
}
console.log(`RESULT PASS · ${PASS} / 0`)
