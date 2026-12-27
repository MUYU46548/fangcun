#!/usr/bin/env node
/**
 * 规划对话提示词瘦身与硬约束守卫（2026-12-20）
 *
 * 用户原话：“提示词本身臃肿，无用内容太多。比如最近日志附三条，只有日志标题。
 * 日志的标题本就几乎全是无效信息，加进去没用。你但凡写日志ID也就算了。要也写5条ID甚至7条。”
 *
 * 钉四件：
 *   ① 规划对话首条消息不再抄全量上下文包（mode=plan-chat），只带硬证据包 + 最近日志 7 个 id；
 *   ② 日志区只列 id、不抄标题（7 条上限）；
 *   ③ 规划对话 prompt 保持瘦身（字数上限）且硬约束一条没丢；
 *   ④ 专家团 4 路异质性 + “每一路要说得出抓到的具体错，否则砍掉”。
 *
 * 运行：node scripts/test/check-planning-chat-prompt.cjs
 */
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const REPO = path.resolve(__dirname, '..', '..')
const PLUGIN = process.env.DSH_FANGCUN_REPO || path.join(REPO, '..', 'dsh-fangcun')
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}

async function main() {
  console.log('== 规划对话提示词瘦身与硬约束 ==')

  const cp = read('desktop/src/main/services/contextPack.ts')
  const ev = read('desktop/src/main/services/planEvidence.ts')
  const e2eCp = read('scripts/test/e2e-context-pack.cjs')
  const e2eEv = read('scripts/test/e2e-plan-evidence.cjs')
  const chatTest = path.join(PLUGIN, 'test', 'chat.test.mjs')

  // ── ① 上下文包：日志只列 7 个 id ─────────────────────────────────
  check('★★ 全量上下文包日志区只列 id、默认 7 条',
    /maxLogs\s*=\s*opts\.maxLogs\s*\?\?\s*7/.test(cp)
      && /for \(const l of recent\.slice\(0, maxLogs\)\) out\.push\(`- \$\{String\(l\.id \|\| ''\)\}`\)/.test(cp),
    'contextPack.ts 里日志区还在用标题 / 只取 3 条')
  check('★★ 日志区不再输出标题（只有说明 + id）',
    !/fmtDay\(l\.created\)/.test(cp) && !/String\(l\.title \|\| l\.id/.test(cp),
    'contextPack.ts 日志区还在拼标题')
  check('★★ 写明要正文用 fangcun_log 读',
    /要摘要\/正文用 `fangcun_log` 读/.test(cp))

  // ── ② 规划对话走 plan-chat 精简包，不再抄项目全史 ───────────────
  check('★★ 新增 plan-chat 包型（不抄项目全史，只带日志 id 路由）',
    /type ContextPackMode = 'full' \| 'continuation' \| 'plan-chat'/.test(cp)
      && /function buildPlanChatPack\(/.test(cp)
      && /项目全史不塞首条消息/.test(cp),
    '没有 buildPlanChatPack / mode=plan-chat')
  check('★★ dispatchToDsh 把 fc-plan mode:chat 路由到 plan-chat 包',
    /const planChat = kind === 'plan'[\s\S]{0,200}mode:\\s\*chat/.test(cp)
      && /mode: planChat \? 'plan-chat' : 'full'/.test(cp),
    'dispatchToDsh 没有识别 mode:chat')
  check('★ 旧规划派单（full/targeted）与续作单仍走原包型',
    /opts\.mode === 'continuation'/.test(cp) && /mode: 'full'/.test(cp))

  // ── ③ 硬证据包不重复抄日志标题/正文 ─────────────────────────────
  check('★★ 硬证据包不再抄日志标题/正文（标题无用；日志 id 在上下文包）',
    !/logs\.listLogs|logs\.getLog|硬证据 3 · 最近日志/.test(ev),
    'planEvidence.ts 里还有日志标题/正文节选')
  check('★★ 硬证据包仍是 4 块（未完成卡 / 驳回 / 基线 / 教训）且教训编号更新',
    /硬证据 1 · 未完成卡/.test(ev) && /硬证据 2 · 被驳回过的/.test(ev)
      && /硬证据 3 · 已知基线/.test(ev) && /硬证据 4 · 这个项目踩过的教训/.test(ev),
    '硬证据块编号或内容被改坏')
  check('★ e2e-plan-evidence 跟着改到 硬证据 4，并钉住不再抄日志',
    /硬证据 4/.test(e2eEv) && /日志标题\/正文节选不再抄进硬证据包/.test(e2eEv))
  check('★ e2e-context-pack 钉住“只列 id / 标题不在 / plan-chat 不抄全史”',
    /日志标题不再进包/.test(e2eCp) && /plan-chat 模式：不抄项目全史/.test(e2eCp)
      && /最近日志 id 仍在（最多 7 条）/.test(e2eCp))

  // ── ④ 插件 prompt：字数上限 + 硬约束 + 专家团异质性 ─────────────
  const chatPath = path.join(PLUGIN, 'lib', 'chat.js')
  if (!check('★★ 插件仓库在（同机默认 ../dsh-fangcun；可用 DSH_FANGCUN_REPO 指定）', fs.existsSync(chatPath), PLUGIN)) {
    printResult(); return
  }
  const mod = await import(pathToFileURL(chatPath).href)
  const text = mod.buildProjectPlanChatPrompt('fangcun-base', '这个项目现在最该先做什么？', {
    dataDir: REPO.replace(/\\/g, '/'), expertTeam: true,
  })
  check('★★ 规划对话 prompt 字数 <= 1350（旧版 1800；瘦身不许反弹）', text.length <= 1350, String(text.length))
  const HARD = [
    /只有两种合法形状/,
    /先给判断/,
    /2–3 条可执行方向/,
    /现在不值得规划/,
    /先做功课/,
    /诊断只是第一步/,
    /性能、存档体积/,
    /拿什么当基线/,
    /去量差距/,
    /验收不能只写“有报告\/有指标\/用户确认”/,
    /落卡前必须已有上面的判断\+方向\+代价\+验收/,
    /复述未结卡清单/,
    /工程内部的事（重启 DSH/,
    /一次只问一个真正需要用户决定的产品取舍/,
    /不要问“全项目还是定向”/,
    /用户明确同意后/,
    /action=create/,
    /cmd: \/ str: \/ num: \/ file:/,
    /decision_propose/,
    /待审批/,
    /不写 task-data\/规划\//,
    /不改代码/,
    /不替用户确认、完成或驳回/,
  ]
  const lost = HARD.filter((re) => !re.test(text))
  check('★★ 硬约束一条没丢（23 条逐条对账）', lost.length === 0, lost.map(String).join(' / '))
  check('★★ 专家团 4 路异质性（产品/用户信号、代码与数据真相、历史否决与红线、红队挑错）',
    ['产品/用户信号', '代码与数据真相', '历史否决与红线', '红队挑错'].every((k) => text.includes(k)))
  check('★★ 每一路必须说出抓到的具体错，否则砍掉；不加人、不加轮',
    /每一路必须说出它抓到的具体错/.test(text) && /不加人、不加轮/.test(text))
  check('★ 长规则外移到按需文档（prompt 只留路由）',
    /更全的检查清单与示例（按需读）/.test(text)
      && text.includes('docs/agent-notes/规划对话-输出标准与规则.md'))
  check('★ 按需规则文档在，且写着 1219 真会话四路各抓到的具体错',
    fs.existsSync(path.join(REPO, 'docs', 'agent-notes', '规划对话-输出标准与规则.md'))
      && fs.readFileSync(path.join(REPO, 'docs', 'agent-notes', '规划对话-输出标准与规则.md'), 'utf8').includes('CostView.vue:51')
      && fs.readFileSync(path.join(REPO, 'docs', 'agent-notes', '规划对话-输出标准与规则.md'), 'utf8').includes('具体错'))
  {
    const rulesDoc = path.join(REPO, 'docs', 'agent-notes', '规划对话-输出标准与规则.md')
    const doc = fs.existsSync(rulesDoc) ? fs.readFileSync(rulesDoc, 'utf8') : ''
    check('★★ 规则文档含 2026-12-27 城市地图反例与“先给判断 / 性能存档 / 可见验收”',
      doc.includes('城市地图观感定位石城现代城对照参考图分层-9da1102f')
        && doc.includes('先给判断，再给 2–3 条可执行方向')
        && doc.includes('性能、存档体积')
        && doc.includes('诊断只能是第一步')
        && doc.includes('395 个街块 / 2278 栋房屋'),
      '规则文档还缺这次实测的教训')
  }
  check('★ 插件测试里有同一份字数上限 / 异质性断言',
    fs.existsSync(chatTest)
      && /规划对话 prompt 必须保持瘦身/.test(fs.readFileSync(chatTest, 'utf8'))
      && /不加人、不加轮/.test(fs.readFileSync(chatTest, 'utf8')))
  printResult()
}

function printResult() {
  console.log('')
  if (failures.length) {
    console.log('失败明细：')
    for (const f of failures) console.log('  - ' + f)
  }
  console.log(`RESULT ${pass} / ${fail}`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('ERROR', e && e.stack ? e.stack : e)
  process.exit(2)
})
