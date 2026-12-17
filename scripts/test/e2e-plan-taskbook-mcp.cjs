#!/usr/bin/env node
/**
 * planning_taskbook（2026-12-16 · 防两条分支）
 *
 * 用户原话：「警惕DSH插件内实现和方寸内部调度又演化成两条分支」
 *
 * 契约：
 *   · 规划任务书只有方寸这一份（shared/planDispatch#buildPlanTaskBook）；
 *     DSH 插件通过只读 MCP 取它，不在插件里另写一套规划提示词。
 *   · 需求未就绪 / 本轮流提问卷链没走完 → 明确拒绝并说清下一步，不返回任务书。
 *   · 走通后返回的任务书 = 规划页同一份 artifact 任务书（带 fc-plan v1 marker 与模式）。
 *   · 只读：不写 task-data/规划、不写派单队列、不批准、不改问卷。
 *
 * 运行：node scripts/test/e2e-plan-taskbook-mcp.cjs（需先 cd desktop && npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-taskbook-mcp-'))
const TASK = path.join(TMP, 'task-data')
const REQ_DIR = path.join(TASK, '需求')
const PACK_DIR = path.join(TASK, '现状包')
fs.mkdirSync(REQ_DIR, { recursive: true })
fs.mkdirSync(PACK_DIR, { recursive: true })
fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
  'projects:',
  '  - id: demo',
  '    name: 演示项目',
  '    repo: "E:\\\\CODE\\\\CangKu\\\\fangcun"',
  '',
].join('\n'), 'utf8')

const REQ = [
  '# 需求 · demo', '',
  '## 成功标准', '- 用户一眼说好', '',
  '## 最小成品', '- 能打开', '',
  '## 机检', '- 一条机检', '',
  '## 人检', '- 一张截图', '',
  '## 不做', '- 不做第二套', '',
  '## 未决问题', '- Q-001 · 入口放哪 · 来源：用户原话 · 状态：待答', '',
  '## 来源', '- 用户原话', '',
].join('\n')
const PACK = '# 现状包 · demo\n\n> 生成于 2026-12-16 20:00\n\n- 现状：演示\n'

function call(project) {
  const tools = require(path.join(DIST, 'mcp', 'tools.js'))
  const out = tools.handleMCPToolCall('planning_taskbook', { project })
  const raw = String(out && out.content && out.content[0] && out.content[0].text || '')
  let json = null
  try { json = JSON.parse(raw) } catch { /* leave null */ }
  return { out, raw, json }
}

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const tools = require(path.join(DIST, 'mcp', 'tools.js'))
  check('① 工具已登记为只读 planning_taskbook', Array.isArray(tools.MCP_TOOLS) && tools.MCP_TOOLS.some((t) => t.name === 'planning_taskbook'))
  const wg = require(path.join(DIST, 'mcp', 'writeGate.js'))
  check('①b 只读档工具层级 = read（不是写口）', wg.tierOf('planning_taskbook') === 'read', wg.tierOf('planning_taskbook'))

  let r = call('')
  check('② 缺 project → 明说必填', r.json && r.json.ok === false && /project/.test(r.json.error || ''), r.raw.slice(0, 200))
  r = call('not-registered')
  check('②b 未登记项目 → 拒绝', r.json && r.json.ok === false && /没登记过项目/.test(r.json.error || ''), r.raw.slice(0, 200))

  r = call('demo')
  check('③ 没需求文件 → 挡住（requirements）', r.json && r.json.ok === false && r.json.stage === 'requirements' && /需求文件/.test(r.json.error || ''), r.raw.slice(0, 260))

  fs.writeFileSync(path.join(REQ_DIR, 'demo.md'), REQ, 'utf8')
  r = call('demo')
  check('④ 有需求但没现状包 → 挡住（pack）', r.json && r.json.ok === false && r.json.stage === 'pack' && /现状包/.test(r.json.error || ''), r.raw.slice(0, 260))

  fs.writeFileSync(path.join(PACK_DIR, 'demo.md'), PACK, 'utf8')
  // 2026-12-17（卡 25c2efd4 / 5657e326）：判定器夹具卡（带判据）—— 任务书要带出 未结 / 候选 / 判据 / 收敛账
  fs.writeFileSync(path.join(TASK, 'demo-card-1.md'), [
    '---', 'id: demo-card-1', '标题: 判定器夹具卡', '项目: demo', '状态: 待办', '优先级: 高',
    "创建: '2026-12-14T00:00:00.000Z'", "更新: '2026-12-15T00:00:00.000Z'", '---', '',
    '正文', '- cmd: node scripts/test/x.cjs → 0 失败', '',
  ].join('\n'), 'utf8')
  r = call('demo')
  check('⑤ 有现状包但没模型题 → 挡住（soft）', r.json && r.json.ok === false && r.json.stage === 'soft' && /模型题/.test(r.json.error || ''), r.raw.slice(0, 260))

  const softPath = path.join(PACK_DIR, 'demo.soft.json')
  fs.writeFileSync(softPath, JSON.stringify({ reviewed: false, merged: false, questions: [{ nav: '方向', ask: '入口放哪？' }] }), 'utf8')
  r = call('demo')
  check('⑥ 模型题没复核 → 挡住（review）', r.json && r.json.ok === false && r.json.stage === 'review' && /复核/.test(r.json.error || ''), r.raw.slice(0, 260))

  fs.writeFileSync(softPath, JSON.stringify({ reviewed: true, merged: false, questions: [{ nav: '方向', ask: '入口放哪？' }] }), 'utf8')
  r = call('demo')
  check('⑦ 复核了但没出卷 → 挡住（issue）', r.json && r.json.ok === false && r.json.stage === 'issue' && /出卷/.test(r.json.error || ''), r.raw.slice(0, 260))

  fs.writeFileSync(softPath, JSON.stringify({ reviewed: true, reviewedAt: '2026-12-15 17:29', questions: [{ nav: '方向', ask: '旧模型题' }] }), 'utf8')
  r = call('demo')
  check('⑧ 旧 soft 缺 merged → 按未并入挡住（issue）', r.json && r.json.ok === false && r.json.stage === 'issue' && /未并入|旧格式/.test(r.json.error || ''), r.raw.slice(0, 260))

  const qn = require(path.join(DIST, 'data', 'questionnaires.js'))
  const made = qn.createDeck({
    spec: {
      title: '本轮问答门槛卷',
      project: 'demo',
      glossary: [{ term: '闸', plain: '拦住不让做的事的检查' }],
      questions: [{
        id: 'S1', nav: '入口', ask: '入口放哪？',
        options: [
          { k: 'A', t: '项目页', d: '从项目页进；代价是规划页少一个入口', daily: '打开项目页就能进', rollback: '删入口即可，无数据迁移' },
          { k: 'B', t: '规划页', d: '从规划页进；代价是项目页要再点一次', daily: '打开规划页就能进', rollback: '删入口即可，无数据迁移' },
        ],
        now: '现在两个入口都能看到',
        notAnswer: '不答就维持两个入口',
        opinion: 'A：项目页更常用（需求 Q-001）',
        src: '需求 Q-001', line: '选 A 后规划页仍出现入口 = 违规',
      }],
    },
  })
  check('⑨ 夹具：本轮问卷建好', made.ok === true && !!made.deck, JSON.stringify(made))
  fs.writeFileSync(softPath, JSON.stringify({
    reviewed: true, reviewedAt: '2026-12-16 20:00', merged: true, mergedAt: '2026-12-16 20:01', mergedDeck: made.deck,
    questions: [{ nav: '方向', ask: '入口放哪个页签？' }],
  }), 'utf8')
  r = call('demo')
  check('⑩ 问卷未答 → 挡住（answer）且不返回任务书', r.json && r.json.ok === false && r.json.stage === 'answer' && !r.json.taskBook, r.raw.slice(0, 260))

  const ans = qn.writeAnswers(made.deck, { answers: { S1: { kind: 'pick', k: 'A' } } })
  check('⑪ 夹具：本轮问卷已答', ans.ok !== false, JSON.stringify(ans))
  r = call('demo')
  check('⑫ 已答完但没提交批准 → 挡住（submit）', r.json && r.json.ok === false && r.json.stage === 'submit' && /提交/.test(r.json.error || ''), r.raw.slice(0, 260))

  const apDeck = qn.approveDeck(made.deck)
  check('⑬ 夹具：本轮问卷提交批准', apDeck.ok !== false, JSON.stringify(apDeck))
  r = call('demo')
  const book = String((r.json && r.json.taskBook) || '')
  check('⑭ 本轮问答走通 → 返回同源规划任务书', r.json && r.json.ok === true && !!book && r.json.approvedDeck === made.deck, r.raw.slice(0, 260))
  check('⑭b 任务书带 fc-plan v1 / artifact marker', /<!--\s*fc-plan\s+v1/.test(book) && /mode:\s*artifact/.test(book))
  check('⑭c 任务书含当前真源路径与现有硬闸', /task-data\/规划\/demo\.md/.test(book) && /先无条件刷新现状包/.test(book) && /## 交付物切片/.test(book) && /风险与依赖/.test(book))
  check('⑭d 任务书带应用自报版本（不让 agent 猜）', /方寸安装版/.test(book) && !/方寸安装版未自报/.test(book), book.split('\n').slice(0, 18).join(' | '))
  check('⑭e 任务书带判定器摘要（未结 1 / 候选 1 / 判据原文 / 收敛账）',
    /## 判定器摘要/.test(book) && /未结 1 张 · 该砍 0 张 · 候选 1 张/.test(book)
      && /判定器夹具卡（demo-card-1）/.test(book) && /cmd: node scripts\/test\/x\.cjs/.test(book)
      && /收敛账（7 天）/.test(book),
    book.split('\n').filter((x) => /判定器|未结|候选|收敛账/.test(x)).slice(0, 4).join(' | ').slice(0, 200))
  check('⑭f 工具返回判定器摘要字段',
    !!r.json.judge && r.json.judge.total === 1 && r.json.judge.cutCount === 0 && r.json.judge.candidateTotal === 1,
    JSON.stringify(r.json.judge))
  check('⑮ 只读：没有写出规划文件，也没有派单文件', !fs.existsSync(path.join(TASK, '规划', 'demo.md')) && !fs.existsSync(path.join(TMP, '.dispatch-dsh')), fs.readdirSync(TMP).join(','))
} catch (e) {
  fail++
  failures.push(`脚本自身异常：${e && e.stack ? e.stack : e}`)
  console.log(`FAIL  脚本自身异常 :: ${e && e.message ? e.message : e}`)
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((x) => console.log('  · ' + x))
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
