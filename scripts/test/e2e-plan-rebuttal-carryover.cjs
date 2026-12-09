#!/usr/bin/env node
/**
 * 规划「第二轮结论回灌下一轮」（2026-12-07 · 卡 `规划闭环第一步…f486536b` 的下一步）
 *
 * 要复刻的蠢事：
 *   上一轮刚做完「第二轮：反驳自己」—— 复述 / 空依据 / 不该做三类毛病被挑出来了，
 *   然后结论**只写进那份草案的 markdown**。下一轮规划读不到它，
 *   于是同一个毛病每版都被重新挑一遍，用户看到的就是"每次都一样、效果都差"。
 *
 * 这一轮做的是：起草前读**同一项目最近一份草案**的「## 第二轮：反驳自己」段，
 * 把上一版被挑出的问题原文拼进这一轮的提示词。
 *
 * 判据全部可机检：
 *   ① 有历史草案且上一版真挑出了问题 → 这一轮提示词里**必须出现**那些原文；
 *   ② 提示词里有「上一版被挑出的问题」小节（人/模型都看得见这是历史，不是现状）；
 *   ③ **反例**：没有历史草案 → 提示词里**一个字都不许有**这一节（不许编一条"上一版问题"）；
 *   ④ **反例**：上一版标着「未反驳」（第二轮没跑成）→ 同样不带（没跑 ≠ 没问题）；
 *   ⑤ **反例**：别的项目的草案不许串味；
 *   ⑥ 草案正文里也落一节，说明这一版带上了什么（人核得动）。
 *
 * 跑法：node scripts/test/e2e-plan-rebuttal-carryover.cjs
 */
const fs = require('fs')
const path = require('path')
const os = require('os')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const orig = Module._resolveFilename
Module._resolveFilename = function (r, ...a) {
  if (r === 'electron') return path.join(REPO, 'scripts/test/electron-stub.cjs')
  return orig.call(this, r, ...a)
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-carry-'))
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
fs.mkdirSync(process.env.FC_TEST_USERDATA, { recursive: true })
const DATA = path.join(TMP, 'data')
const DRAFTS = path.join(DATA, 'task-data', 'plans', '_drafts')
for (const d of [DATA, path.join(DATA, 'task-data'), path.join(DATA, 'task-data', 'plans'), DRAFTS]) {
  fs.mkdirSync(d, { recursive: true })
}

const D = path.join(REPO, 'desktop/dist')
if (!fs.existsSync(path.join(D, 'main/llm/planDraft.js'))) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）')
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const data = require(path.join(D, 'main/data/index.js'))
data.setDataDir(DATA)
const plan = require(path.join(D, 'main/llm/planDraft.js'))

let PASS = 0
const FAILS = []
const check = (n, ok, d) => {
  if (ok) { PASS++; console.log('PASS  ' + n) }
  else { FAILS.push(n); console.log('FAIL  ' + n + (d !== undefined ? '  [' + JSON.stringify(d).slice(0, 300) + ']' : '')) }
}

const HEADER = '上一版被挑出的问题'
const WHY = '编辑器被这一块卡住，不先解它后面全是白改'

/** 一份「上一版」草案：正文随便，关键是末尾那一节 */
function priorDraftMarkdown(project, section) {
  return [
    `# ${project} · 作战计划（方寸起草草案）`, '',
    '- 状态: 待裁决',
    '- 日期: 2026-12-06', '',
    '## 阶段卡', '',
    '### P0 · 底图程序化', '',
    '- 状态: 待裁决',
    '- 做什么: 把底图改成程序化', '',
    section,
  ].join('\n')
}

const WITH_ISSUES = [
  '## 第二轮：反驳自己', '',
  '- **复述**（把已有的说法又讲了一遍，没有新判断）：',
  '  - P0 —— 「拆烘焙路径」是照抄现有卡的说法，没有新判断',
  '- **没依据**（引了依据，但推不出这个结论）：',
  '  - P1「同尺寸输出」 —— 这条判据撑不起"配色不变"的结论',
  '- **不该做**（它自己也不信这是现在该做的）：',
  '  - P2 —— 底图都没定，先做导出纯属浪费',
  '',
  '- 总评：还有三处要改', '',
].join('\n')

const NOT_REBUTTED = [
  '## 第二轮：反驳自己', '',
  '- ⚠ 未反驳：第二轮没跑成（通道挂了）—— 下面这一版**未经反驳**，别当成已核对。', '',
].join('\n')

const NO_ISSUES = [
  '## 第二轮：反驳自己', '',
  '- 已反驳：逐条看过，**没发现复述 / 空依据 / 不该做**。（检查了 orderWhy 与 cites）', '',
].join('\n')

function draftJson(extra) {
  return JSON.stringify({
    constitution: [{ kind: '已定', text: '底图要程序化', cites: ['task:t1'] }],
    asks: [], asksNote: '现有决策已覆盖',
    stages: [{
      id: 'P0', title: '底图程序化', what: '把底图改成程序化',
      orderWhy: WHY,
      cuts: [], notNow: [],
      approach: ['拆烘焙路径'],
      copy: [['现有管线', '底图层', '不抄配色', '同尺寸输出']],
      criteria: ['cmd: node x.cjs'],
      cites: ['task:t1'],
    }],
    ...(extra || {}),
  })
}

const INPUT = {
  project: 'p', projectName: 'P',
  tasks: [{ id: 't1', title: '底图', status: '待办' }],
  decisions: [], rulings: [], ledger: null,
}

/** 跑一次生成，返回它收到的两次 prompt（第一次=起草，第二次=反驳） */
async function runOnce(input) {
  const calls = []
  const written = []
  const res = await plan.generatePlanDraft(input, {
    now: '2026-12-07T00:00:00.000Z',
    writeFile: (file, content) => { written.push({ file, content }) },
    appendTrace: () => {},
    callLlm: async (user, system) => {
      calls.push({ user, system })
      if (calls.length === 1) return { text: '```json\n' + draftJson() + '\n```', model: 'fake', usage: { totalTokens: 100 } }
      return {
        text: JSON.stringify({ restate: [], unsupported: [], shouldNot: [], verdict: '没发现新问题' }),
        model: 'fake', usage: { totalTokens: 50 },
      }
    },
  })
  return { res, calls, written }
}

async function main() {
  // ── ① 纯函数：从草案 markdown 里把第二轮结论读回来 ────────────────
  console.log('== ① 解析：上一版的三类问题要能原样读回来 ==')
  {
    const r = plan.extractRebuttalFromDraft(priorDraftMarkdown('p', WITH_ISSUES))
    check('① 复述读出来 1 条，且带着原文',
      !!r && r.restate.length === 1 && /照抄现有卡/.test(r.restate[0].why || ''), r)
    check('① 没依据读出来 1 条，claim 与 why 分得开',
      !!r && r.unsupported.length === 1 && /同尺寸输出/.test(r.unsupported[0].claim || '')
      && /撑不起/.test(r.unsupported[0].why || ''), r && r.unsupported)
    check('① 不该做读出来 1 条', !!r && r.shouldNot.length === 1 && /浪费/.test(r.shouldNot[0].why || ''), r && r.shouldNot)
    check('① 总评读出来', !!r && /还有三处要改/.test(r.verdict || ''), r && r.verdict)
    check('① 条数统计 = 3', plan.rebuttalIssueCount(r) === 3, plan.rebuttalIssueCount(r))
  }

  // ── ② 反例：没有这一节 / 标着「未反驳」→ 一律 null（不许编）────────
  console.log('\n== ② 反例：没有结论比有错结论更该"什么都不带" ==')
  check('② 草案里没有第二轮这一节 → null（不编）',
    plan.extractRebuttalFromDraft('# p · 草案\n\n## 阶段卡\n') === null)
  check('② 上一版标着「未反驳」→ null（没跑 ≠ 没问题）',
    plan.extractRebuttalFromDraft(priorDraftMarkdown('p', NOT_REBUTTED)) === null)
  {
    const z = plan.extractRebuttalFromDraft(priorDraftMarkdown('p', NO_ISSUES))
    check('② 跑了且说"没发现" → 读得出，但条数 0（这是结论，不是缺失）',
      !!z && plan.rebuttalIssueCount(z) === 0, z)
  }

  // ── ③ 提示词：有历史 → 必须出现；没有历史 → 一个字都不许有 ────────
  console.log('\n== ③ 提示词：上一版被挑过什么，这一轮必须看得见 ==')
  const prior = plan.extractRebuttalFromDraft(priorDraftMarkdown('p', WITH_ISSUES))
  {
    const p = plan.buildPlanDraftPrompt({ ...INPUT, priorRebuttal: { ...prior, from: 'p-2026-12-06.md' } })
    check('③ 提示词里有「上一版被挑出的问题」小节', p.user.includes(HEADER), p.user.slice(-400))
    check('★ 上一版的原文被带进去了（不是只带一句"注意上次的问题"）',
      /照抄现有卡/.test(p.user) && /同尺寸输出/.test(p.user) && /浪费/.test(p.user), p.user.slice(-500))
    check('③ 带上了出处（人看得出来这是哪一份草案的结论）',
      /p-2026-12-06\.md/.test(p.user), p.user.slice(-400))
    check('③ 明说这些是"上一版的评审结论，不是现状事实"（防止被当成证据去 cite）',
      /评审结论.*不是.*现状|不是本项目的现状事实/.test(p.user), p.user.slice(-400))
  }
  {
    // ⚠ 反例：没有任何历史 → 不许出现这一节，也不许出现"上一版"三个字
    const p1 = plan.buildPlanDraftPrompt({ ...INPUT, priorRebuttal: null })
    check('★★ 反例：没有历史草案 → 提示词里没有「上一版被挑出的问题」',
      !p1.user.includes(HEADER) && !/上一版/.test(p1.user), p1.user.slice(-400))
    const p2 = plan.buildPlanDraftPrompt(INPUT)
    check('★★ 反例：连 priorRebuttal 字段都没给 → 同样不许编',
      !p2.user.includes(HEADER) && !/上一版/.test(p2.user), p2.user.slice(-400))
    // 反例的再一层：上一版跑了但零问题 → 也不写这一节（0 条没什么可带）
    const p3 = plan.buildPlanDraftPrompt({
      ...INPUT, priorRebuttal: { ...plan.extractRebuttalFromDraft(priorDraftMarkdown('p', NO_ISSUES)), from: 'p-2026-12-06.md' },
    })
    check('★★ 上一版零问题 → 也不写这一节（不拿一句空话占版面）',
      !p3.user.includes(HEADER), p3.user.slice(-400))
  }

  // ── ④ 端到端：真读 _drafts 里上一版，拼进这一轮 ────────────────────
  console.log('\n== ④ 端到端：磁盘上的上一版草案被真读进来 ==')
  {
    // 先清场：保证这一格只有一个项目的历史
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-06.md'), priorDraftMarkdown('p', WITH_ISSUES), 'utf-8')
    const { res, calls, written } = await runOnce(INPUT)
    check('④ 起草时真读到了上一版（第一次调用的 prompt 里出现它的结论）',
      calls.length >= 1 && /照抄现有卡/.test(calls[0].user || ''), (calls[0] || {}).user ? calls[0].user.slice(-400) : '')
    check('★★ 返回值里说清"这一版带了哪份草案的问题"',
      res.ok === true && res.priorRebuttal && res.priorRebuttal.from === 'p-2026-12-06.md', res.priorRebuttal)
    check('④ 草案 markdown 里也落了这一节（人核得动，不是只在提示词里）',
      !!written.length && /上一版被挑出的问题/.test(written[0].content)
      && /照抄现有卡/.test(written[0].content), (written[0] || {}).content ? 'ok' : '没写盘')
  }

  // ── ⑤ 反例：没有历史草案 → 起草照常，但一个字都不编 ────────────────
  console.log('\n== ⑤ 反例：磁盘上没有历史草案 → 不许编一条"上一版问题" ==')
  {
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    const { res, calls, written } = await runOnce(INPUT)
    check('⑤ 提示词里没有这一节', !(calls[0] || { user: '' }).user.includes(HEADER), (calls[0] || {}).user.slice(-300))
    check('★★ 返回值 priorRebuttal = null（诚实：这一版没带历史）',
      res.ok === true && res.priorRebuttal === null, res.priorRebuttal)
    check('⑤ 草案里也没有这一节', !!written.length && !written[0].content.includes(HEADER))
  }

  // ── ⑥ 反例：上一版「未反驳」/ 别的项目 → 都不许带 ──────────────────
  console.log('\n== ⑥ 反例：未反驳的不带，别的项目的不串味 ==')
  {
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-06.md'), priorDraftMarkdown('p', NOT_REBUTTED), 'utf-8')
    const { calls, res } = await runOnce(INPUT)
    check('★★ 上一版标着「未反驳」→ 这一轮不带（没跑成 ≠ 没问题）',
      !(calls[0] || { user: '' }).user.includes(HEADER) && res.priorRebuttal === null, res.priorRebuttal)

    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    fs.writeFileSync(path.join(DRAFTS, 'other-2026-12-06.md'), priorDraftMarkdown('other', WITH_ISSUES), 'utf-8')
    const r2 = await runOnce(INPUT)
    check('★★ 只有别的项目的草案 → 不许串味（本项目仍是"没有历史"）',
      !(r2.calls[0] || { user: '' }).user.includes(HEADER) && r2.res.priorRebuttal === null, r2.res.priorRebuttal)

    // 正面：本项目的在，别的项目的也在 → 只取本项目那一条
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-05.md'), priorDraftMarkdown('p', WITH_ISSUES), 'utf-8')
    const r3 = await runOnce(INPUT)
    check('★ 两份历史里只认本项目那份',
      r3.res.priorRebuttal && r3.res.priorRebuttal.from === 'p-2026-12-05.md', r3.res.priorRebuttal)
  }

  // ── ⑦ 守卫：回灌不许变成"第二轮重写计划"的暗道 ────────────────────
  console.log('\n== ⑦ 守卫：回灌只进提示词，不许改计划本体 ==')
  {
    const SRC = fs.readFileSync(path.join(REPO, 'desktop/src/main/llm/planDraft.ts'), 'utf-8')
    check('⑦ 读历史走的是只读路径（readFileSync / statSync，没有写 _drafts）',
      /readFileSync/.test(SRC) && /readPriorRebuttal/.test(SRC))
    check('★ 反例：上一版的问题不会变成新阶段（提示词里明说"不是现状事实"）',
      /不是本项目的现状事实/.test(SRC))
    // `plan_submit` 那条通道的回调每次都回同一份草案 —— 它必须自己声明"跑不了第二轮"，
    // 否则第二轮会把草案当反驳结果，落一句"没发现任何问题"。
    const TOOLS = fs.readFileSync(path.join(REPO, 'desktop/src/main/mcp/tools.ts'), 'utf-8')
    const submit = TOOLS.slice(TOOLS.indexOf("case 'plan_submit'"))
    check('★★ plan_submit 必须显式传 noRebuttal（它跑不了第二轮，不许冒充已核对）',
      /noRebuttal:/.test(submit.split("case 'arch_generate'")[0]), '缺 noRebuttal')
    check('★ plan_submit 的返回里带 rebutted / rebuttal_error（调用方读得到"没核对过"）',
      /rebutted:/.test(submit) && /rebuttal_error:/.test(submit))
  }

  // ── ⑧ 反例：跑不了第二轮的通道必须如实标"未反驳" ──────────────────
  // 复刻的蠢事（2026-12-07 本轮实测）：`plan_submit` 注入的 callLlm 每次都回**同一份草案**，
  // 于是第二轮把草案 JSON 当反驳结果解析 → 三个数组全空 → 草案落一句
  // 「已反驳：没发现复述 / 空依据 / 不该做」。**一次没人做的核对被写成了结论**，
  // 而且下一轮回灌会把它读成"上一版没问题"，把"没历史"与"挑过没问题"混成一件事。
  console.log('\n== ⑧ 反例：不能真跑第二轮的通道 → 不许落"已反驳" ==')
  {
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    const calls = []
    const written = []
    const res = await plan.generatePlanDraft(INPUT, {
      now: '2026-12-07T00:00:00.000Z',
      writeFile: (file, content) => written.push({ file, content }),
      appendTrace: () => {},
      // 与 plan_submit 一样：不管问什么，都回同一份草案
      callLlm: async (user) => { calls.push(user); return { text: draftJson(), model: 'agent', usage: { totalTokens: 0 } } },
      noRebuttal: 'plan_submit 只跑闸、不调模型：这一版没有跑第二轮「反驳自己」',
    })
    check('⑧ 标了 noRebuttal 就不该再去调第二轮（只调 1 次）', calls.length === 1, calls.length)
    check('★★ rebuttal 必须标 failed + 理由（不是空数组冒充通过）',
      res.ok === true && res.rebuttal && res.rebuttal.failed === true
      && /没有跑第二轮/.test(res.rebuttal.error || ''), res.rebuttal)
    check('★★ 草案里写的是「未反驳」，不许出现「已反驳 / 没发现」',
      !!written.length
      && /未反驳/.test(written[0].content)
      && !/已反驳/.test(written[0].content), (written[0] || {}).content ? 'ok' : '没写盘')
    // 再走一步：这份"未反驳"的草案**不能被下一轮当成历史结论带下去**
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-07.md'), written[0].content, 'utf-8')
    const r2 = await runOnce(INPUT)
    check('★★ 下一轮读它 → 不带（未反驳 ≠ 挑过没问题）',
      !(r2.calls[0] || { user: '' }).user.includes(HEADER) && r2.res.priorRebuttal === null, r2.res.priorRebuttal)
  }

  // ── ⑨ 新加的那一节不许把草案解析弄坏（界面要靠它提成阶段卡）──────
  // 坑（本轮踩过一次的类型）：渲染层裸读新字段会崩；同理，**草案被界面读**这一层
  // 也吃格式 —— 新加的 `## 上一版被挑出的问题` 若被 readDraft 当成阶段段，
  // 用户在计划页就看不到/提不成任何一格。
  console.log('\n== ⑨ 草案解析：多出来的一节不许吃掉阶段卡 ==')
  {
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-06.md'), priorDraftMarkdown('p', WITH_ISSUES), 'utf-8')
    const { written } = await runOnce(INPUT)
    check('⑨ 草案里确实落了两节（上一版问题 + 第二轮自己）',
      /## 上一版被挑出的问题/.test(written[0].content) && /## 第二轮：反驳自己/.test(written[0].content))
    // runOnce 的 writeFile 是注入的（不落盘），这里按真实文件名落一份再读回来
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-07.md'), written[0].content, 'utf-8')
    const pick = require(path.join(D, 'main/data/planDrafts.js'))
    const doc = pick.readDraft('_drafts/p-2026-12-07.md')
    check('★★ 界面那条读取路径仍读得出阶段卡（新节没把阶段吃掉）',
      !!doc && doc.stages.length === 1 && doc.stages[0].id === 'P0', doc && doc.stages.map((s) => s.id))
    check('★ 新节的内容没被当成判据/技术方案塞进阶段卡',
      !!doc && doc.stages[0].criteria.length === 1 && doc.stages[0].approach.length === 1
      && !doc.stages[0].criteria.some((c) => /照抄现有卡/.test(c)),
      doc && { crit: doc.stages[0].criteria, app: doc.stages[0].approach })
  }

  // ── ⑩ 回灌生效没有：逐条对照（2026-12-07 卡上的「下一步」）───────────
  // 「把上一版问题写进提示词」只是提醒；用户要看到的是"那条复述真的没了"。
  // 这三条是卡上写死的判据，一条正例两条反例。
  console.log('\n== ⑩ 回灌对照：同一条毛病还犯不犯 ==')
  {
    const priorObj = { from: 'p-2026-12-06.md', ...plan.extractRebuttalFromDraft(priorDraftMarkdown('p', WITH_ISSUES)) }
    // 正例：这一版第二轮又说 P0 是复述（同阶段 + 同类型）→ 必须算"仍犯"
    const same = plan.compareCarryover(priorObj, {
      restate: [{ stage: 'P0', why: '又一次把 what 换个说法当理由' }],
      unsupported: [], shouldNot: [], verdict: '',
    })
    check('★★ 同阶段 + 同类型的毛病又出现 → 算「仍犯」',
      same.hasBaseline === true && same.repeatedCount === 1 && same.repeated[0].stage === 'P0', same)
    check('★ 上一版几条也报出来（人得知道基线是几条）', same.priorCount === 3, same.priorCount)

    // 反例①：这一版犯的是**别的格子**（P3 复述，上一版挑的是 P0/P1/P2）→ 不许算成"仍犯"
    const other = plan.compareCarryover(priorObj, {
      restate: [{ stage: 'P3', why: '新加的那一格是复述' }], unsupported: [], shouldNot: [], verdict: '',
    })
    check('★★ 反例：换了别的阶段 → 不许算"仍犯"（不能只按条数对）',
      other.hasBaseline === true && other.repeatedCount === 0, other)
    check('★ 换了格子也说得清（newCount 记成新出现）', other.newCount === 1, other.newCount)

    // 反例①b：同阶段但**类型不同**（上一版 P0 是复述，这一版 P0 说"不该做"）→ 也不许算仍犯
    const diffKind = plan.compareCarryover(priorObj, {
      restate: [], unsupported: [], shouldNot: [{ stage: 'P0', why: '这一格现在觉得不该做' }], verdict: '',
    })
    check('★★ 反例：同阶段但类型不同 → 不算「仍犯」（阶段+类型都要对上）',
      diffKind.hasBaseline === true && diffKind.repeatedCount === 0, diffKind)

    // 反例②：上一版「未反驳」→ 没有基线，不许对照、更不许说"改好了"
    const noBase = plan.compareCarryover(
      { from: 'x.md', ...plan.extractRebuttalFromDraft(priorDraftMarkdown('p', NOT_REBUTTED)) },
      { restate: [{ stage: 'P0', why: 'x' }], unsupported: [], shouldNot: [], verdict: '' },
    )
    check('★★ 反例：上一版「未反驳」→ 没有基线（不许拿它做对照）', noBase.hasBaseline === false, noBase)
    check('★★ 没有基线时，那句话不许说"没问题/改好了"',
      plan.renderCarryoverLine(noBase) === '', plan.renderCarryoverLine(noBase))
    // 反例③：本轮第二轮没跑成 → 同样没有对照（没核对过就不能说改没改）
    const curFailed = plan.compareCarryover(priorObj, { restate: [], unsupported: [], shouldNot: [], verdict: '', failed: true })
    check('★★ 反例：本轮没跑第二轮 → 也不许对照', curFailed.hasBaseline === false, curFailed)

    // 正例②：全部改掉 → 说"没有在相同位置再犯"，且不冒充"整份没问题"
    const fixed = plan.compareCarryover(priorObj, {
      restate: [], unsupported: [], shouldNot: [], verdict: '检查过，没发现',
    })
    const line = plan.renderCarryoverLine(fixed)
    check('★★ 全改掉 → 明说"相同位置没有再犯"', /没有在相同位置.*再犯/.test(line), line)
  }

  // ── ⑪ 端到端：这份判断真的落到草案里、也进了返回值 ─────────────────
  console.log('\n== ⑪ 端到端：对照结论在草案与返回值里都看得到 ==')
  {
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-06.md'), priorDraftMarkdown('p', WITH_ISSUES), 'utf-8')
    const calls = []
    const written = []
    const res = await plan.generatePlanDraft(INPUT, {
      now: '2026-12-07T00:00:00.000Z',
      writeFile: (file, content) => written.push({ file, content }),
      appendTrace: () => {},
      callLlm: async (user) => {
        calls.push(user)
        if (calls.length === 1) return { text: draftJson(), model: 'fake', usage: { totalTokens: 10 } }
        // 第二轮：又挑了 P0 复述（与上一版同一条）
        return {
          text: JSON.stringify({ restate: [{ stage: 'P0', why: '还是复述' }], unsupported: [], shouldNot: [], verdict: '有一条没改' }),
          model: 'fake', usage: { totalTokens: 5 },
        }
      },
    })
    check('★★ 返回值带 carryover（hasBaseline + 仍犯条数）',
      res.ok === true && res.carryover && res.carryover.hasBaseline === true && res.carryover.repeatedCount === 1,
      res.carryover)
    check('★★ 草案里有「回灌对照」一节且点名仍犯的是哪一格',
      !!written.length && /回灌对照/.test(written[0].content) && /仍犯 1 条/.test(written[0].content),
      written[0] ? written[0].content.slice(-320) : '没写盘')
    // 三节都在时，界面那条读取路径还得读得出阶段卡（⑨ 只覆盖了两节）
    fs.writeFileSync(path.join(DRAFTS, 'p-2026-12-07.md'), written[0].content, 'utf-8')
    const docs = require(path.join(D, 'main/data/planDrafts.js'))
    const dn = docs.readDraft('_drafts/p-2026-12-07.md')
    check('★★ 三节都在（上一版问题 / 第二轮 / 回灌对照）仍读得出阶段卡',
      !!dn && dn.stages.length === 1 && dn.stages[0].id === 'P0', dn && dn.stages.map((s) => s.id))

    // 反例：没有历史 → 草案里不许出现这一节（没得比就别写）
    for (const f of fs.readdirSync(DRAFTS)) fs.unlinkSync(path.join(DRAFTS, f))
    const r2 = await runOnce(INPUT)
    check('★★ 反例：没有历史 → 草案里没有「回灌对照」一节',
      !!r2.written.length && !/回灌对照/.test(r2.written[0].content))
    check('★★ 反例：没有历史 → carryover.hasBaseline 为假（不是"改好了"）',
      r2.res.carryover && r2.res.carryover.hasBaseline === false, r2.res.carryover)
  }

  console.log('')
  if (FAILS.length) {
    console.log(`RESULT FAIL · ${PASS} 过 / ${FAILS.length} 未过`)
    for (const f of FAILS) console.log('  · ' + f)
    try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
    process.exit(1)
  }
  console.log(`RESULT PASS · ${PASS} / 0`)
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
}

main().catch((e) => { console.log('FAIL  用例自身异常：' + (e && e.stack || e && e.message)); process.exit(1) })
