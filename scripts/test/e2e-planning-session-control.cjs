#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · A-1：会话持久层 + MCP 读写口（2026-12-18 · 卡 8fbab8ac）
 *
 * 改这层必须证明：
 *   · 没有会话时 get 不编状态；open 才按方寸的 nextAction 建会话、开对应回合；
 *   · open 按 nextAction 开 plan / gate / delivery / pack 回合，不绕过“等用户 / 待确认 / blocked”；
 *   · 以 MCP 口提交的回合事务按第一刀状态机校验并落盘；错误基准拒绝、不改账本；
 *   · 回合可以新增 open 的 wanted，方寸选出一个用户问题，下一次 open 被挡住；
 *   · 用户动作口（answer / edit / confirm / resume）真落盘：回答转 await_confirm、确认写 commit、重复确认被拒；
 *   · 会话文件真的落在 task-data/规划会话/<project>.json，重启读得回来。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-session-control.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createHash } = require('crypto')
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-session-'))
const TASK = path.join(TMP, 'task-data')
const PACK_DIR = path.join(TASK, '现状包')
const SESSION_DIR = path.join(TASK, '规划会话')
fs.mkdirSync(PACK_DIR, { recursive: true })
fs.writeFileSync(path.join(PACK_DIR, 'demo.md'), '# 现状包 · demo\n\n> 生成于 2026-12-18 14:00\n\n- 当前状态：控制面做 A\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'question.md'), '# 现状包 · question\n\n> 生成于 2026-12-18 14:00\n\n- 还有一个想要没答\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'mismatch.md'), '# 现状包 · mismatch\n\n> 生成于 2026-12-18 14:00\n\n- 用来验基准版本过期\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'resume.md'), '# 现状包 · resume\n\n> 生成于 2026-12-18 14:00\n\n- 用来验 blocked 恢复\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'mode-t.md'), '# 现状包 · mode-t\n\n> 生成于 2026-12-19 17:00\n\n- 用来验定向双模式\n', 'utf8')
fs.writeFileSync(path.join(PACK_DIR, 'mode-f.md'), '# 现状包 · mode-f\n\n> 生成于 2026-12-19 17:00\n\n- 用来验全项目双模式\n', 'utf8')
// 证据口真核验（卡 e4b89f30）：这些相对路径必须真的存在
for (const name of ['demo', 'question', 'mismatch', 'resume']) {
  fs.writeFileSync(path.join(TMP, name + '.md'), '# ' + name + '\n\nline one\nline two\n', 'utf8')
}

function call(tools, name, args) {
  const out = tools.handleMCPToolCall(name, args)
  const raw = String(out && out.content && out.content[0] && out.content[0].text || '')
  let json = null
  try { json = JSON.parse(raw) } catch { /* leave null */ }
  return { out, raw, json }
}

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const tools = require(path.join(DIST, 'mcp', 'tools.js'))
  const wg = require(path.join(DIST, 'mcp', 'writeGate.js'))

  check('① 三个新 MCP 口都登记了', ['planning_session_get', 'planning_round_open', 'planning_round_submit']
    .every((name) => tools.MCP_TOOLS.some((tool) => tool.name === name)))
  check('①b get 是只读档，open/submit 是写档', wg.tierOf('planning_session_get') === 'read'
    && wg.tierOf('planning_round_open') === 'write' && wg.tierOf('planning_round_submit') === 'write')
  check('①c 用户动作 MCP 口都登记了',
    ['planning_user_answer', 'planning_user_edit', 'planning_user_confirm', 'planning_user_resume']
      .every((name) => tools.MCP_TOOLS.some((tool) => tool.name === name)))
  check('①d 用户动作口是写档（不是只读）',
    ['planning_user_answer', 'planning_user_edit', 'planning_user_confirm', 'planning_user_resume']
      .every((name) => wg.tierOf(name) === 'write'))

  let r = call(tools, 'planning_session_get', { project: 'demo' })
  check('② 没有会话时 get 说 exists=false，不编状态', r.json && r.json.ok === true && r.json.exists === false)
  check('②b 没有会话时还没落文件', !fs.existsSync(path.join(SESSION_DIR, 'demo.json')))

  r = call(tools, 'planning_round_open', { project: 'demo', focus: '第一轮只验控制面' })
  check('③ 没有会话时 open 建会话并开第一个 plan 回合', r.json && r.json.ok === true && r.json.opened === true
    && r.json.nextAction === 'await_round' && r.json.round && r.json.round.kind === 'plan', r.raw.slice(0, 300))
  check('③b 回合带 baseRevision（brief 初始为 1）', r.json && r.json.round && r.json.round.baseRevision === 1)
  check('③c 现状包摘要进了会话', r.json && r.json.session && r.json.session.pack
    && /^sha256:[0-9a-f]{64}$/.test(String(r.json.session.pack.digest || '')), r.json && r.json.session && r.json.session.pack)
  const round1 = r.json && r.json.round
  const sessionFile = path.join(SESSION_DIR, 'demo.json')
  check('③d 会话文件真的落在 task-data/规划会话 下', fs.existsSync(sessionFile))
  const onDisk = JSON.parse(fs.readFileSync(sessionFile, 'utf8'))
  check('③e 磁盘上 round 在、brief 仍是 1', onDisk.round && onDisk.round.id === round1.id && onDisk.brief.revision === 1)

  r = call(tools, 'planning_session_get', { project: 'demo' })
  check('④ open 后 get 读到 await_round 和当前回合', r.json && r.json.ok === true && r.json.exists === true
    && r.json.nextAction === 'await_round' && r.json.round && r.json.round.id === round1.id)

  // 用 MCP 口提交第一轮：新增一条有证据的 fact，走状态机接受
  const submit1 = call(tools, 'planning_round_submit', {
    project: 'demo',
    round_id: round1.id,
    kind: 'plan',
    base_revision: 1,
    status: 'ok',
    ops: [{ id: 'f-1', kind: 'fact', text: '控制面先落 A-1', evidence: ['file:demo.md:1'] }],
    summary: '第一条账本行',
    at: '2026-12-18T15:00:00.000Z',
  })
  check('⑤ MCP 提交带新证据的回合被接受', submit1.json && submit1.json.accepted === true
    && submit1.json.session && submit1.json.session.brief.revision === 2, submit1.raw.slice(0, 400))
  check('⑤b 接受后下一步是 await_confirm', submit1.json && submit1.json.nextAction === 'await_confirm'
    && submit1.json.canConfirm === true)
  const after = JSON.parse(fs.readFileSync(sessionFile, 'utf8'))
  check('⑤c 回合关闭并落盘', !after.round && after.brief && after.brief.revision === 2
    && after.brief.rows.some((row) => row.id === 'f-1'))

  r = call(tools, 'planning_round_open', { project: 'demo' })
  check('⑥ await_confirm 时 open 不再开模型回合', r.json && r.json.ok === true && r.json.opened === false
    && r.json.nextAction === 'await_confirm', r.raw.slice(0, 300))

  // 用户直接改行：不吃模型“必须带新证据”规则，briefRevision +1，旧行 revision 递增
  const edited = call(tools, 'planning_user_edit', {
    project: 'demo',
    op: { id: 'f-1', text: '控制面先落 A-1（用户改）' },
    at: '2026-12-18T15:02:00.000Z',
  })
  const editedRow = edited.json && edited.json.session && edited.json.session.brief.rows.find((row) => row.id === 'f-1')
  check('⑥b 用户改行不要求新证据、落盘成功',
    edited.json && edited.json.ok === true && edited.json.session.brief.revision === 3
      && editedRow && editedRow.text === '控制面先落 A-1（用户改）' && editedRow.revision === 2,
    edited.raw.slice(0, 400))
  check('⑥c 用户改行后 nextAction 仍可确认', edited.json && edited.json.nextAction === 'await_confirm')
  const editedDisk = JSON.parse(fs.readFileSync(sessionFile, 'utf8'))
  check('⑥d 用户改行真落盘', editedDisk.brief.revision === 3
    && editedDisk.brief.rows.some((row) => row.id === 'f-1' && row.text === '控制面先落 A-1（用户改）'))

  // 没现状包：open 开 pack 回合（DSH 去刷新包），不再把 refresh_pack 挡成 error
  const noPack = call(tools, 'planning_round_open', { project: 'nopack' })
  check('⑦ 没现状包时 open 开 pack 回合，停在等提交', noPack.json && noPack.json.ok === true
    && noPack.json.opened === true && noPack.json.nextAction === 'await_round'
    && noPack.json.round && noPack.json.round.kind === 'pack', noPack.raw.slice(0, 300))
  const packRound = noPack.json && noPack.json.round
  const packMissing = call(tools, 'planning_round_submit', {
    project: 'nopack',
    round_id: packRound && packRound.id,
    kind: 'pack',
    base_revision: 1,
    status: 'ok',
    summary: '还没刷新包就提交',
  })
  check('⑦b pack 回合没有现状包时拒收（方寸读盘，不接受空 digest）',
    packMissing.json && packMissing.json.accepted === false
      && /现状包|digest/.test(String((packMissing.json.errors || []).join(' ')))
      && packMissing.json.nextAction === 'refresh_pack', packMissing.raw.slice(0, 300))
  const packFile = path.join(PACK_DIR, 'nopack.md')
  fs.writeFileSync(packFile, '# 现状包 · nopack\n\n> 生成于 2026-12-19 10:00\n\n- 刷新后的当前状态\n', 'utf8')
  const reopened = call(tools, 'planning_round_open', { project: 'nopack' })
  const packRound2 = reopened.json && reopened.json.round
  check('⑦c 刷新后能再次开 pack 回合', reopened.json && reopened.json.opened === true
    && packRound2 && packRound2.kind === 'pack', reopened.raw.slice(0, 300))
  const packSubmit = call(tools, 'planning_round_submit', {
    project: 'nopack',
    round_id: packRound2 && packRound2.id,
    kind: 'pack',
    base_revision: 1,
    status: 'ok',
    pack: { digest: 'sha256:forged' },
    summary: '现状包已刷新',
  })
  const expectedDigest = 'sha256:' + createHash('sha256').update(fs.readFileSync(packFile, 'utf8'), 'utf8').digest('hex')
  check('⑦d pack 提交由方寸读盘填 digest（伪造 pack 不采信），接受后下一步 plan_round',
    packSubmit.json && packSubmit.json.accepted === true
      && packSubmit.json.session && packSubmit.json.session.pack
      && packSubmit.json.session.pack.digest === expectedDigest
      && packSubmit.json.nextAction === 'plan_round', packSubmit.raw.slice(0, 400))
  const nextPlan = call(tools, 'planning_round_open', { project: 'nopack' })
  check('⑦e pack 接受后能开 plan 回合', nextPlan.json && nextPlan.json.opened === true
    && nextPlan.json.round && nextPlan.json.round.kind === 'plan', nextPlan.raw.slice(0, 300))

  // 开一个带用户问题的项目：回合里新增 open 的 want，方寸选出一个问题；下一次 open 被挡
  const qOpen = call(tools, 'planning_round_open', { project: 'question' })
  const qRound = qOpen.json && qOpen.json.round
  const qSubmit = call(tools, 'planning_round_submit', {
    project: 'question',
    round_id: qRound && qRound.id,
    kind: 'plan',
    base_revision: 1,
    status: 'ok',
    ops: [
      { id: 'w-1', kind: 'want', text: '先做界面还是控制面？', question: '先做界面还是控制面？' },
      { id: 'f-ok', kind: 'fact', text: '有一个可核事实', evidence: ['file:question.md:1'] },
    ],
    at: '2026-12-18T15:01:00.000Z',
  })
  check('⑧ 回合里新增的想会被方寸标成等待用户', qSubmit.json && qSubmit.json.accepted === true
    && qSubmit.json.nextAction === 'ask_user' && qSubmit.json.selectedQuestion
    && qSubmit.json.selectedQuestion.rowId === 'w-1', qSubmit.raw.slice(0, 400))
  const qAgain = call(tools, 'planning_round_open', { project: 'question' })
  check('⑧b ask_user 时 open 被挡，不给模型再开一回合', qAgain.json && qAgain.json.opened === false
    && qAgain.json.nextAction === 'ask_user' && /用户问题/.test(String(qAgain.json.error || '')), qAgain.raw.slice(0, 300))
  const answered = call(tools, 'planning_user_answer', {
    project: 'question', row_id: 'w-1', answer: '先做控制面', at: '2026-12-18T15:03:00.000Z',
  })
  const wantRow = answered.json && answered.json.session && answered.json.session.brief.rows.find((row) => row.id === 'w-1')
  check('⑧c 用户回答待答想要：answer 落盘、nextAction 转 await_confirm',
    answered.json && answered.json.ok === true && answered.json.nextAction === 'await_confirm'
      && wantRow && wantRow.answer === '先做控制面', answered.raw.slice(0, 400))
  const confirmed = call(tools, 'planning_user_confirm', {
    project: 'question', at: '2026-12-18T15:04:00.000Z',
  })
  check('⑧d 用户确认写 commit（只有用户能确认）',
    confirmed.json && confirmed.json.ok === true
      && confirmed.json.session.state === 'committed'
      && confirmed.json.session.commit && confirmed.json.session.commit.by === 'user'
      && confirmed.json.nextAction === 'export', confirmed.raw.slice(0, 400))
  const confirmAgain = call(tools, 'planning_user_confirm', { project: 'question' })
  check('⑧e 重复确认被拒', confirmAgain.json && confirmAgain.json.ok === false
    && /已经确认/.test(String((confirmAgain.json.errors || []).join(' '))), confirmAgain.raw.slice(0, 300))

  // 错 baseRevision 的回合事务：拒绝并关闭，已有账本不动
  const mOpen = call(tools, 'planning_round_open', { project: 'mismatch' })
  const mRound = mOpen.json && mOpen.json.round
  const mismatch = call(tools, 'planning_round_submit', {
    project: 'mismatch',
    round_id: mRound && mRound.id,
    kind: 'plan',
    base_revision: 99,
    status: 'ok',
    ops: [{ id: 'f-bad', kind: 'fact', text: '不该落地', evidence: ['file:mismatch.md:1'] }],
  })
  check('⑨ 错 base_revision 被拒，回合关闭', mismatch.json && mismatch.json.accepted === false
    && /过期/.test(String((mismatch.json.errors || []).join(' '))) && mismatch.json.session && !mismatch.json.session.round,
    mismatch.raw.slice(0, 300))
  const mDisk = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, 'mismatch.json'), 'utf8'))
  check('⑨b 错 base_revision 没有把那段 op 写进账本', mDisk.brief.revision === 1
    && !mDisk.brief.rows.some((row) => row.id === 'f-bad'))

  // 连续两轮 failed 进 blocked；用户可以 resume 回 active
  const br1 = call(tools, 'planning_round_open', { project: 'resume' })
  const bf1 = call(tools, 'planning_round_submit', {
    project: 'resume', round_id: br1.json && br1.json.round && br1.json.round.id,
    kind: 'plan', base_revision: 1, status: 'failed', summary: 'worker failed',
  })
  const br2 = call(tools, 'planning_round_open', { project: 'resume' })
  const bf2 = call(tools, 'planning_round_submit', {
    project: 'resume', round_id: br2.json && br2.json.round && br2.json.round.id,
    kind: 'plan', base_revision: 1, status: 'failed', summary: 'worker failed again',
  })
  check('⑨c 连续两轮失败进 blocked', bf2.json && bf2.json.session && bf2.json.session.state === 'blocked'
    && bf2.json.nextAction === 'blocked', bf2.raw.slice(0, 300))
  const resumed = call(tools, 'planning_user_resume', { project: 'resume', at: '2026-12-18T15:05:00.000Z' })
  check('⑨d 用户恢复 blocked 会话回 active', resumed.json && resumed.json.ok === true
    && resumed.json.session.state === 'active' && resumed.json.nextAction === 'plan_round', resumed.raw.slice(0, 300))

  // 已关闭回合再提交：拒绝，不会复活旧回合
  const stale = call(tools, 'planning_round_submit', {
    project: 'demo', round_id: round1.id, kind: 'plan', base_revision: 2, status: 'ok', ops: [],
  })
  check('⑩ 已关闭回合再提交被拒（不会复活旧回合）', stale.json && stale.json.accepted === false
    && stale.json.session && !stale.json.session.round)

  // 缺参数
  r = call(tools, 'planning_session_get', {})
  check('⑪ project 缺失明确报错', r.json && r.json.ok === false && /project/.test(String(r.json.error || '')))

  // 2026-12-19（卡 40e612b6）：用户只点按钮 → “继续规划”写签名控制文件（不是让用户敲命令）
  process.env.FC_DISPATCH_SECRET_PATH = path.join(TMP, 'dispatch-secret')
  const wake = require(path.join(DIST, 'services', 'planningControlWake.js'))
  const wr = wake.writePlanningControlWake('demo', { resume: true, at: 1766140000000 })
  const wdir = path.join(TMP, '.dispatch-dsh')
  const wfiles = fs.existsSync(wdir) ? fs.readdirSync(wdir).filter((n) => /^control-demo-.*\.md$/.test(n)) : []
  const wraw = wfiles.length ? fs.readFileSync(path.join(wdir, wfiles[0]), 'utf8') : ''
  check('⑫ 控制台“继续规划”写签名控制文件（control-*.md，source=gui + sig）',
    wr.ok === true && wfiles.length === 1
      && /source: gui/.test(wraw) && /mode: control/.test(wraw)
      && /resume: 1/.test(wraw) && /sig: [0-9a-f]{64}/.test(wraw),
    wraw.slice(0, 220))
  check('⑫b 控制文件带标准签名头（插件按同一 canonical 口径验签）',
    /kind: plan/.test(wraw) && /nonce: [0-9a-f]{32}/.test(wraw) && /chars: \d+/.test(wraw))
  const wr2 = wake.writePlanningControlWake('demo', { resume: false, at: 1766140001000 })
  const wfiles2 = fs.readdirSync(wdir).filter((n) => /^control-demo-.*\.md$/.test(n))
  const wraw2 = wfiles2.length ? fs.readFileSync(path.join(wdir, wfiles2[0]), 'utf8') : ''
  check('⑫c 同一项目只保留最新一份继续信号（连点不排队开两个回合）',
    wr2.ok === true && wfiles2.length === 1 && /resume: 0/.test(wraw2))
  check('⑫d 缺项目 id 明确报错（不编文件）', wake.writePlanningControlWake('', {}).ok === false)

  // 2026-12-19（用户：旧双模式保留、只换旧产物）：模式写进 PlanningSession，后续回合保留；旧产物不再产出
  {
    const mt = call(tools, 'planning_round_open', { project: 'mode-t', mode: 'targeted', focus: '只做按钮' })
    check('⑬ 定向规划：mode=targeted + focus 写进会话与回合（产出走新控制面）',
      mt.json && mt.json.ok === true && mt.json.opened === true
        && mt.json.round && mt.json.round.focus === '只做按钮'
        && mt.json.session && mt.json.session.planningMode === 'targeted'
        && mt.json.session.planningFocus === '只做按钮',
      mt.raw.slice(0, 320))
    const mtDisk = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, 'mode-t.json'), 'utf8'))
    check('⑬b 模式落在磁盘会话上（不是只存在内存/某一回合）',
      mtDisk.planningMode === 'targeted' && mtDisk.planningFocus === '只做按钮')
    const mtNoFocus = call(tools, 'planning_round_open', { project: 'mode-t2', mode: 'targeted' })
    check('⑬c 定向规划缺 focus 明确拒绝（不拿空范围冒充定向）',
      mtNoFocus.json && mtNoFocus.json.ok === false && /定向规划/.test(String(mtNoFocus.json.error || '')))

    const mf = call(tools, 'planning_round_open', { project: 'mode-f', mode: 'full', focus: '不该保留的焦点' })
    check('⑭ 全项目规划：mode=full 写进会话、不带 focus（全项目不靠焦点冒充）',
      mf.json && mf.json.ok === true && mf.json.opened === true
        && mf.json.session && mf.json.session.planningMode === 'full'
        && !mf.json.session.planningFocus
        && mf.json.round && !mf.json.round.focus,
      mf.raw.slice(0, 320))
  }
} catch (error) {
  fail++
  failures.push('exception: ' + (error && error.stack || error))
  console.error('FAIL  exception →', error && error.stack || error)
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((item) => console.log('  · ' + item))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
