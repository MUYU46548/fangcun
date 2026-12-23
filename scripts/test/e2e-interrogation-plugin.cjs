#!/usr/bin/env node
/**
 * 拷问系统第一刀 · DSH 插件执行端守卫（2026-12-21）
 *
 * 钉住：
 *   ① 插件识别“待验收”状态转换（move_status / update_task / fangcun_write move）；
 *   ② 没有 accepted 回合 → 纯判定 deny；有 accepted → allow；open/blocked → deny；
 *      stale（基准变化）放给方寸主进程按新基准开新回合；
 *   ③ sessionGate 真的在 tools/pre-execute 调它，读不到状态 fail-closed（deny）；
 *   ④ 工具表里有 fangcun_interrogation_state / fangcun_interrogation_answer，且只白名单转发。
 * 运行：node scripts/test/e2e-interrogation-plugin.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const REPO = path.resolve(__dirname, '..', '..')
const PLUGIN = path.resolve(REPO, '..', 'dsh-fangcun')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

const wrap = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value) }] })

;(async () => {
  console.log('== ① 插件纯判定 ==')
  if (!check('★★ 插件仓在（E:/CODE/CangKu/dsh-fangcun 的同级仓）', fs.existsSync(path.join(PLUGIN, 'lib', 'interrogationRounds.js')), PLUGIN)) {
    console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
  }
  const mod = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'interrogationRounds.js')).href)
  check('★★ 观察事实：write → file ref',
    JSON.stringify(mod.observedRefsOfToolCall('write', { file_path: 'desktop/src/shared/x.ts' })) === JSON.stringify([{ kind: 'file', id: 'desktop/src/shared/x.ts' }]),
    JSON.stringify(mod.observedRefsOfToolCall('write', { file_path: 'desktop/src/shared/x.ts' })))
  check('★★ 观察事实：pwsh → cmd ref',
    JSON.stringify(mod.observedRefsOfToolCall('pwsh', { command: 'node scripts/test/x.cjs' })) === JSON.stringify([{ kind: 'cmd', id: 'node scripts/test/x.cjs' }]),
    JSON.stringify(mod.observedRefsOfToolCall('pwsh', { command: 'node scripts/test/x.cjs' })))
  check('★★ 观察事实：apply_patch 抽补丁里的文件路径',
    mod.observedRefsOfToolCall('apply_patch', { patch: '*** Begin Patch\n*** Update File: desktop/src/main/mcp/tools.ts\n' }).some((r) => r.kind === 'file' && r.id === 'desktop/src/main/mcp/tools.ts'),
    JSON.stringify(mod.observedRefsOfToolCall('apply_patch', { patch: '*** Begin Patch\n*** Update File: desktop/src/main/mcp/tools.ts\n' })))
  check('★★ 观察事实：读工具不记（不放大噪声）',
    mod.observedRefsOfToolCall('read', { file_path: 'desktop/src/shared/x.ts' }).length === 0)
  check('★★ 识别 move_status 待验收',
    JSON.stringify(mod.interrogationTargetOf('mcp__fangcun__move_status', { id: 'c1', status: '待验收' })) === JSON.stringify({ cardId: 'c1', status: '待验收' }))
  check('★★ 识别 update_task fields.status 待验收',
    mod.interrogationTargetOf('update_task', { id: 'c2', fields: { status: '待验收' } })?.cardId === 'c2')
  check('★★ 识别 fangcun_write action=move 待验收',
    mod.interrogationTargetOf('fangcun_write', { action: 'move', id: 'c3', status: '待验收' })?.cardId === 'c3')
  check('★★ 识别 fangcun_write action=update fields.status 待验收',
    mod.interrogationTargetOf('fangcun_write', { action: 'update', id: 'c4', fields: { status: '待验收' } })?.cardId === 'c4')
  check('★★ 不是待验收 / 不是状态写口 → 不拦',
    mod.interrogationTargetOf('fangcun_write', { action: 'move', id: 'c5', status: '进行中' }) === null
    && mod.interrogationTargetOf('write', { id: 'c6', status: '待验收' }) === null)
  const accepted = mod.interrogationGateDecision({ tool: 'move_status', args: { id: 'c1', status: '待验收' }, state: { ok: true, accepted: true } })
  check('★★ accepted=true → allow', accepted.kind === 'allow')
  const open = mod.interrogationGateDecision({
    tool: 'move_status', args: { id: 'c1', status: '待验收' },
    state: { ok: true, accepted: false, status: 'open', blocking: 1, questions: [{ id: 'q1', text: '请给 file 证据', blocking: true }] },
  })
  check('★★ 没 accepted → deny 且点名问题 + 新工具', open.kind === 'deny' && open.info.code === 'interrogation-required'
    && /q1/.test(open.reason) && /fangcun_interrogation_answer/.test(open.reason), open.reason)
  const stale = mod.interrogationGateDecision({
    tool: 'update_task', args: { id: 'c2', fields: { status: '待验收' } },
    state: { ok: true, accepted: false, stale: true, status: 'stale' },
  })
  check('★★ 基准变化（stale）→ 放给方寸主进程按新基准开新回合',
    stale.kind === 'allow' && stale.info.code === 'interrogation-base-changed', JSON.stringify(stale))
  const noState = mod.interrogationGateDecision({ tool: 'move_status', args: { id: 'c1', status: '待验收' }, state: null })
  check('★★ 读不到状态（null）→ deny（fail-closed）', noState.kind === 'deny' && noState.info.code === 'interrogation-required')
  const notOpened = mod.interrogationGateDecision({ tool: 'move_status', args: { id: 'c1', status: '待验收' }, state: { ok: true, exists: false, accepted: false } })
  check('★★ 还没开过回合（exists=false）→ 放给方寸主进程开第一回合（否则永远锁死）',
    notOpened.kind === 'allow' && notOpened.info.code === 'interrogation-not-opened', JSON.stringify(notOpened))

  console.log('\n== ② 工具表与白名单 ==')
  const toolMod = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'tool.js')).href)
  check('★★ TOOL_ROUTES 白名单转发两个拷问口',
    toolMod.TOOL_ROUTES.fangcun_interrogation_state === 'interrogation_round_state'
    && toolMod.TOOL_ROUTES.fangcun_interrogation_answer === 'interrogation_answer_submit',
    JSON.stringify({ s: toolMod.TOOL_ROUTES.fangcun_interrogation_state, a: toolMod.TOOL_ROUTES.fangcun_interrogation_answer }))
  const calls = []
  const tools = toolMod.buildTools({
    async callTool(name, args) {
      calls.push({ name, args })
      if (name === 'interrogation_round_state') return wrap({ ok: true, exists: true, accepted: false, status: 'open', blocking: 1, questions: [{ id: 'evidence-missing', text: '请给证据', blocking: true }] })
      if (name === 'interrogation_answer_submit') return wrap({ ok: true, accepted: true, status: 'accepted' })
      return wrap({ ok: true })
    },
  })
  const names = tools.map((t) => t.name)
  check('★★ 工具表含 fangcun_interrogation_state / fangcun_interrogation_answer',
    names.includes('fangcun_interrogation_state') && names.includes('fangcun_interrogation_answer'), names.join(','))
  const stateTool = tools.find((t) => t.name === 'fangcun_interrogation_state')
  const answerTool = tools.find((t) => t.name === 'fangcun_interrogation_answer')
  const sr = await stateTool.execute({ id: 'c1' })
  check('★★ state 工具真转发 interrogation_round_state 并带问题', sr.connected === true && calls.some((c) => c.name === 'interrogation_round_state' && c.args.id === 'c1') && /evidence-missing/.test(sr.text), sr.text)
  const ar = await answerTool.execute({ id: 'c1', answers: [{ question_id: 'evidence-missing', answer: '补了', evidence: ['file:desktop/src/main/mcp/tools.ts'] }] })
  check('★★ answer 工具真转发 interrogation_answer_submit 并回 accepted 文案',
    ar.connected === true && calls.some((c) => c.name === 'interrogation_answer_submit' && c.args.id === 'c1') && /accepted|通过/.test(ar.text), ar.text)
  await answerTool.execute({ id: 'c1', answers: [] }).then(
    () => check('★★ 空 answers 直接拒（不猜默认值）', false),
    (e) => check('★★ 空 answers 直接拒（不猜默认值）', /至少一条/.test(String(e && e.message || e))),
  )

  console.log('\n== ③ sessionGate pre-execute 接线（真调）==')
  const gateSrc = fs.readFileSync(path.join(PLUGIN, 'lib', 'sessionGate.js'), 'utf8')
  check('★★ pre-execute 里接了 interrogationTargetOf / interrogationGateDecision / fetchInterrogationState',
    /interrogationTargetOf\(/.test(gateSrc) && /interrogationGateDecision\(/.test(gateSrc) && /fetchInterrogationState\(/.test(gateSrc))
  const gateMod = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'sessionGate.js')).href)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-plugin-'))
  fs.writeFileSync(path.join(tmp, 'registry.yaml'),
    'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: ' + JSON.stringify(REPO.replace(/\\/g, '/')) + '\nreleased: []\n', 'utf-8')
  const handlers = {}
  const root = { on(name, fn) { handlers[name] = fn; return () => { delete handlers[name] } } }
  let interrogationState = { ok: true, accepted: false, status: 'open', blocking: 1, questions: [{ id: 'q1', text: '请给真实证据', blocking: true }] }
  const observedPushes = []
  const fakeCallTool = async (name, args) => {
    if (name === 'audit_observe') observedPushes.push(args || {})
    if (name === 'interrogation_round_state') return wrap(interrogationState)
    return wrap({ ok: true })
  }
  const session = { id: 's-iq', header: { cwd: path.join(REPO, 'desktop') } }
  const steered = []
  const agent = { session, inject() {}, steer(m) { steered.push(m) } }
  const ctl = gateMod.installSessionGate(root, { dataDir: tmp, callTool: fakeCallTool, log: () => {} })
  // 先满足原有 need-context / need-briefing（否则被前两道闸拦，测不到拷问闸）
  ctl.observe(session, { type: 'tool/call', data: { name: 'fangcun_context', turn: 1 } })
  ctl.observe(session, { type: 'tool/call', data: { name: 'fangcun_memory_briefing', arguments: { project: 'fangcun-base' }, turn: 1 } })
  const denied = await handlers['tools/pre-execute']({ name: 'fangcun_write', arguments: { action: 'move', id: 'c1', status: '待验收' }, agent }, () => ({ kind: 'allow' }))
  check('★★ pre-execute：没 accepted → deny（插件先拦，不用撞方寸）', denied.kind === 'deny' && denied.info.code === 'interrogation-required', JSON.stringify(denied))
  check('★★ deny 原因里有待答问题与新工具名', /q1/.test(denied.reason) && /fangcun_interrogation_answer/.test(denied.reason), denied.reason)
  interrogationState = { ok: true, accepted: true }
  const allowed = await handlers['tools/pre-execute']({ name: 'fangcun_write', arguments: { action: 'move', id: 'c1', status: '待验收' }, agent }, () => ({ kind: 'allow' }))
  check('★★ accepted=true → 放回下一棒（不是 deny）', allowed.kind === 'allow')
  interrogationState = { ok: true, exists: true, card_id: 'c2', accepted: false, status: 'open', blocking: 1, questions: [{ id: 'q2', text: '还差一个证据', blocking: true }] }
  // turn-stopping：被拦后 steer 一次（同回合 id 不重复）
  await handlers['tools/pre-execute']({ name: 'move_status', arguments: { id: 'c2', status: '待验收' }, agent }, () => ({ kind: 'allow' }))
  await handlers['agent/turn-stopping']({ agent, turn: 2 })
  check('★★ turn-stopping：被拷问闸拦住后 steer 出问题清单', steered.length === 1 && /q2|还差一个证据/.test(steered[0].content[0].text), JSON.stringify(steered))
  await handlers['agent/turn-stopping']({ agent, turn: 2 })
  check('★★ 同一回合不重复 steer', steered.length === 1, String(steered.length))
  // 深入拷问会话（第二刀）：标记 + 绑定 + 只读闸（写文件/改卡/交回答/规划提交全拒；读与跑命令允许）
  mod.bindInterrogationSession(tmp, { sessionId: 's-deep', project: 'fangcun-base', cardId: 'c-deep', role: 'interrogator' })
  const deepSession = { id: 's-deep', header: { cwd: path.join(REPO, 'desktop') } }
  const deepAgent = { session: deepSession, inject() {}, steer() {} }
  for (const [name, args] of [
    ['write', { file_path: 'desktop/src/shared/x.ts' }],
    ['fangcun_write', { action: 'move', id: 'c-deep', status: '待验收' }],
    ['fangcun_interrogation_answer', { id: 'c-deep', answers: [{ question_id: 'q', answer: 'a', evidence: ['file:x'] }] }],
  ]) {
    const deepDeny = await handlers['tools/pre-execute']({ name, arguments: args, agent: deepAgent }, () => ({ kind: 'allow' }))
    check(`★★ 深入拷问会话：${name} 被只读闸拒（interrogator-readonly）`,
      deepDeny.kind === 'deny' && deepDeny.info.code === 'interrogator-readonly', JSON.stringify(deepDeny))
  }
  const deepRead = await handlers['tools/pre-execute']({ name: 'read', arguments: { file_path: 'desktop/src/shared/x.ts' }, agent: deepAgent }, () => ({ kind: 'allow' }))
  check('★★ 深入拷问会话：读工具放行（只读、二次意见）', deepRead.kind === 'allow', JSON.stringify(deepRead))
  const deepShell = await handlers['tools/pre-execute']({ name: 'pwsh', arguments: { command: 'git diff' }, agent: deepAgent }, () => ({ kind: 'allow' }))
  check('★★ 深入拷问会话：跑命令核对事实也放行', deepShell.kind === 'allow', JSON.stringify(deepShell))
  check('★★ 深入拷问标记能认出来且绑定可读',
    JSON.stringify(mod.parseDeepInterrogationMarker('fc-interrogate card:c-deep')) === JSON.stringify({ cardId: 'c-deep' })
    && mod.interrogationBindingOf(tmp, 's-deep')?.role === 'interrogator', JSON.stringify(mod.interrogationBindingOf(tmp, 's-deep')))
  // 读不到状态 → fail-closed deny
  const ctl2root = { on(name, fn) { handlers[name] = fn; return () => { delete handlers[name] } } }
  const ctl2 = gateMod.installSessionGate(ctl2root, { dataDir: tmp, callTool: async () => { throw new Error('pipe down') }, log: () => {} })
  ctl2.observe(session, { type: 'tool/call', data: { name: 'fangcun_context', turn: 1 } })
  ctl2.observe(session, { type: 'tool/call', data: { name: 'fangcun_memory_briefing', arguments: { project: 'fangcun-base' }, turn: 1 } })
  const down = await handlers['tools/pre-execute']({ name: 'move_status', arguments: { id: 'c3', status: '待验收' }, agent }, () => ({ kind: 'allow' }))
  check('★★ 方寸读不到状态 → fail-closed deny（不是放行）', down.kind === 'deny' && down.info.code === 'interrogation-gate-error', JSON.stringify(down))
  // 观察流：tool/call 的 file/cmd 摘要攒起来推给方寸（带 project）；读工具不推
  ctl.observe(session, { type: 'tool/call', data: { name: 'write', arguments: { file_path: 'desktop/src/shared/x.ts' }, turn: 3 } })
  ctl.observe(session, { type: 'tool/call', data: { name: 'pwsh', arguments: { command: 'node scripts/test/x.cjs' }, turn: 3 } })
  ctl.observe(session, { type: 'tool/call', data: { name: 'read', arguments: { file_path: 'desktop/src/shared/y.ts' }, turn: 3 } })
  const allPushed = () => observedPushes.flatMap((p) => (Array.isArray(p.refs) ? p.refs : []))
  for (let i = 0; i < 40; i++) {
    const got = allPushed()
    if (got.some((r) => r.kind === 'file' && r.id === 'desktop/src/shared/x.ts')
      && got.some((r) => r.kind === 'cmd' && r.id === 'node scripts/test/x.cjs')) break
    await new Promise((r) => setTimeout(r, 10))
  }
  const gotRefs = allPushed()
  check('★★ 观察流推到方寸 audit_observe（带 project）',
    observedPushes.length > 0 && observedPushes[0].project === 'fangcun-base'
    && observedPushes[0].session_id === 's-iq' && Array.isArray(observedPushes[0].refs)
    && gotRefs.some((r) => r.kind === 'file' && r.id === 'desktop/src/shared/x.ts')
    && gotRefs.some((r) => r.kind === 'cmd' && r.id === 'node scripts/test/x.cjs'),
    JSON.stringify(observedPushes))
  check('★★ 观察流不推读工具（噪声不进观察流）',
    gotRefs.every((r) => !String(r.id || '').includes('y.ts')), JSON.stringify(observedPushes))
  ctl.dispose(); ctl2.dispose()
  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* noop */ }

  console.log(`\nRESULT ${pass} / ${fail}`)
  if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f); process.exit(1) }
})().catch((e) => { console.error(e); process.exit(1) })
