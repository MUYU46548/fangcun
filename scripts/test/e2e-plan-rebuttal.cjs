#!/usr/bin/env node
/**
 * 规划的第二轮「反驳自己」（2026-12-07 · 卡 task-20261027-003 第四条门槛）
 *
 * 为什么要它：
 *   第一版草案永远"看起来都对" —— 因为它是同一次调用里顺着自己写的。
 *   10-27 那张卡把这条列为门槛：「**有一轮'反驳自己'**（否则它只会把第一版合理化）」，
 *   两个月没做。现在形状（取舍三件套）有了，但**没人检查填进去的是不是真话**。
 *
 * 这一轮做的是：把第一版草案**原样扔回去**，只问三件事，不许重写计划：
 *   ① 哪条是**复述**（把你已经知道的话又说了一遍，没有新判断）
 *   ② 哪条**没依据**（cites 引了，但理由撑不住）
 *   ③ 哪条**根本不该做**（你自己都不信它是现在该做的）
 *
 * 判据全部可机检：
 *   · 第二轮必须真的被调用（不是假装跑了一遍）；
 *   · 第二轮**不许改 stages**（只许标记，改计划 = 又变成自说自话）；
 *   · 标出来的问题要进最终 markdown（人看得到），且**不许被静默吞掉**；
 *   · 第二轮失败 / 返回坏 JSON → **不许假装通过**，要如实标"未反驳"；
 *   · 反例：模型返回空问题列表 → 必须写明"它认为没有"，而不是当作没跑。
 *
 * 跑法：node scripts/test/e2e-plan-rebuttal.cjs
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-rebut-'))
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
fs.mkdirSync(process.env.FC_TEST_USERDATA, { recursive: true })
// 数据根：草案要写到 <dataRoot>/task-data/plans/_drafts，跟真机同一个口径
const DATA = path.join(TMP, 'data')
for (const d of [DATA, path.join(DATA, 'task-data'), path.join(DATA, 'task-data', 'plans')]) fs.mkdirSync(d, { recursive: true })

const D = path.join(REPO, 'desktop/dist')
// 数据根要先设好：generatePlanDraft 会往 <dataRoot>/task-data/plans/_drafts 写
const data = require(path.join(D, 'main/data/index.js'))
data.setDataDir(DATA)
const plan = require(path.join(D, 'main/llm/planDraft.js'))

let PASS = 0
const FAILS = []
const check = (n, ok, d) => {
  if (ok) { PASS++; console.log('PASS  ' + n) }
  else { FAILS.push(n); console.log('FAIL  ' + n + (d !== undefined ? '  [' + JSON.stringify(d).slice(0, 260) + ']' : '')) }
}

const INPUT = {
  project: 'p', projectName: 'P',
  tasks: [{ id: 't1', title: '底图', status: '待办' }],
  decisions: [], rulings: [], ledger: null,
}
const ALLOWED = ['task:t1', 'ledger:spend']
const WHY = '编辑器被这一块卡住，不先解它后面全是白改'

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

async function run({ rebuttalText, rebuttalThrows }) {
  const calls = []
  const res = await plan.generatePlanDraft(INPUT, {
    now: '2026-12-07T00:00:00.000Z',
    writeFile: () => {},
    appendTrace: () => {},
    callLlm: async (user, system) => {
      calls.push({ user, system })
      if (calls.length === 1) {
        return { text: '```json\n' + draftJson() + '\n```', model: 'fake', usage: { totalTokens: 100 } }
      }
      if (rebuttalThrows) throw new Error('第二轮炸了')
      return { text: rebuttalText, model: 'fake', usage: { totalTokens: 50 } }
    },
  })
  return { res, calls }
}

async function main() {
  // ── ① 第二轮真被调用，且只问"反驳"，不许重写计划 ────────────────
  {
    const { res, calls } = await run({
      rebuttalText: JSON.stringify({
        restate: [{ stage: 'P0', why: '「拆烘焙路径」是照抄现有卡的说法，没有新判断' }],
        unsupported: [{ stage: 'P0', claim: '同尺寸输出', why: '这条判据没有依据支撑' }],
        shouldNot: [],
        verdict: '还有一处复述要改',
      }),
    })
    check('① 第一轮之后真的又调了一次模型（第二轮不是装样子）', calls.length === 2, calls.length)
    check('① 第二轮拿到的输入里含第一版草案内容（是"扔回去"，不是重问一遍）',
      calls.length === 2 && /底图程序化/.test(calls[1].user), (calls[1] || {}).user ? calls[1].user.slice(0, 120) : '')
    check('① 第二轮的系统提示明确说"只挑问题、不许重写计划"',
      calls.length === 2 && /不许.*重写|只.*挑|不要重写/.test(calls[1].system || ''), (calls[1] || {}).system)

    check('① 反驳结果被带出来（restate / unsupported 都在）',
      Array.isArray(res.rebuttal?.restate) && res.rebuttal.restate.length === 1
      && Array.isArray(res.rebuttal?.unsupported) && res.rebuttal.unsupported.length === 1,
      res.rebuttal)
    check('① 计划本体没被第二轮改掉（stages 还是第一版那条）',
      res.stages.length === 1 && res.stages[0].title === '底图程序化' && res.stages[0].orderWhy === WHY,
      res.stages.map((s) => s.title))
    check('① 反驳进了最终 markdown（人看得到，不是只存在返回值里）',
      /反驳|复述/.test(res.markdown || '') && /照抄现有卡/.test(res.markdown || ''),
      (res.markdown || '').slice(-400))
  }

  // ── ② 模型说"没问题" → 必须明写它这么认为，不许当成没跑 ─────────
  {
    const { res } = await run({
      rebuttalText: JSON.stringify({ restate: [], unsupported: [], shouldNot: [], verdict: '没发现复述或空依据' }),
    })
    check('② 空问题列表也要落痕（"第二轮认为没问题"是结论，不是缺失）',
      res.rebuttal && Array.isArray(res.rebuttal.restate) && res.rebuttal.restate.length === 0
      && /没发现|没问题|未发现/.test(res.markdown || ''),
      res.rebuttal)
  }

  // ── ③ 第二轮炸了 → 不许假装通过，要标"未反驳" ────────────────────
  {
    const { res } = await run({ rebuttalThrows: true })
    check('③ 第二轮调用失败 → 计划仍产出，但明标"未反驳"（不许静默当通过）',
      res.ok === true && res.rebuttal && res.rebuttal.failed === true,
      res.rebuttal)
    check('③ markdown 里写着"没跑成/未反驳"，不冒充已核对',
      /未反驳|没跑成|失败/.test(res.markdown || ''), (res.markdown || '').slice(-300))
  }

  // ── ④ 第二轮返回坏 JSON → 同样不许装通过 ──────────────────────────
  {
    const { res } = await run({ rebuttalText: '我觉得挺好的，没什么问题' })
    check('④ 第二轮返回的不是 JSON → 标失败，不许当"没问题"',
      res.ok === true && res.rebuttal && res.rebuttal.failed === true,
      res.rebuttal)
  }

  console.log('')
  if (FAILS.length) {
    console.log(`RESULT FAIL · ${PASS} 过 / ${FAILS.length} 未过`)
    for (const f of FAILS) console.log('  · ' + f)
    process.exit(1)
  }
  console.log(`RESULT PASS · ${PASS} / 0`)
}

main().catch((e) => { console.log('FAIL  用例自身异常：' + (e && e.message)); process.exit(1) })
