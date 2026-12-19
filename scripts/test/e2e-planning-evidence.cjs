#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · 证据口真核验（2026-12-19 · 卡 e4b89f30）
 *
 * 钉住“机器能核的证据口”这一层：
 *   · file（行 / sha256 / 缺失）、card、decision、quote、run、commit、criteria 各类型真核；
 *   · 核不到的文件 / 缺记录的卡 / 过期哈希 → 行红、canConfirm=false，用户确认被拒；
 *   · 补进可核证据（改证据不改解读）→ 红行解除 → await_confirm → 用户确认成功；
 *   · 整回合只带核不到的“新证据” → 不算进展，回合被拒；
 *   · 真跑命令（git init/commit）核 commit，不靠字符串骗过。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-evidence.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createHash } = require('crypto')
const { execFileSync } = require('child_process')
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-evidence-'))
const TASK = path.join(TMP, 'task-data')
const PACK_DIR = path.join(TASK, '现状包')
const SESSION_DIR = path.join(TASK, '规划会话')
const REPO_DIR = path.join(TMP, 'repo')
fs.mkdirSync(PACK_DIR, { recursive: true })
fs.mkdirSync(SESSION_DIR, { recursive: true })
fs.mkdirSync(REPO_DIR, { recursive: true })
fs.mkdirSync(path.join(TMP, '.dispatch-dsh'), { recursive: true })

const evidenceText = '# evidence\n\nline one\nline two\n'
fs.writeFileSync(path.join(REPO_DIR, 'evidence.txt'), evidenceText, 'utf8')
const goodHash = createHash('sha256').update(evidenceText, 'utf8').digest('hex')
fs.writeFileSync(path.join(REPO_DIR, 'repo-ok.txt'), 'repo file line\n', 'utf8')
fs.writeFileSync(path.join(TMP, 'root-only.txt'), 'data root file\n', 'utf8')

for (const pid of ['ev', 'ev2']) {
  fs.writeFileSync(path.join(PACK_DIR, pid + '.md'), '# 现状包 · ' + pid + '\n\n> 生成于 2026-12-19 10:00\n\n- 证据核验夹具\n', 'utf8')
}
fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
  'projects:',
  '  - id: ev',
  '    name: ev',
  '    repo: "' + REPO_DIR.replace(/\\/g, '/') + '"',
  '  - id: ev2',
  '    name: ev2',
  '    repo: "' + REPO_DIR.replace(/\\/g, '/') + '"',
  '',
].join('\n'), 'utf8')

fs.writeFileSync(path.join(TASK, 'card-1.md'), '# 证据卡\n\n---\nid: card-1\n标题: 证据卡\n项目: ev\n状态: 待办\n优先级: 中\n---\n', 'utf8')
// 注意：方寸任务卡 frontmatter 必须在开头；上面第一版会解析失败，按真实卡形状重写。
fs.writeFileSync(path.join(TASK, 'card-1.md'), [
  '---',
  'id: card-1',
  '标题: 证据卡',
  '项目: ev',
  '状态: 待办',
  '优先级: 中',
  '标签: []',
  '创建: \'2026-12-19T00:00:00.000Z\'',
  '更新: \'2026-12-19T00:00:00.000Z\'',
  '阻塞: []',
  'attachments: []',
  '---',
  '',
  '# 证据卡',
  '',
].join('\n'), 'utf8')

fs.writeFileSync(path.join(TASK, 'decisions.md'), [
  '# 决策记录（决策卡）',
  '',
  '## D-901 证据测试决策',
  '- 日期: 2026-12-19',
  '- 状态: 有效',
  '- 项目: ev',
  '- 出处: e2e-planning-evidence',
  '',
  '',
].join('\n'), 'utf8')

fs.writeFileSync(path.join(TASK, '用户原话.jsonl'), JSON.stringify({
  at: '2026-12-19', kind: '方向', topic: '证据', text: '证据原话测试：规划要能机器核', src: 'test', by: 'user',
}) + '\n', 'utf8')

fs.writeFileSync(path.join(TMP, '.dispatch-dsh', 'receipts.jsonl'), JSON.stringify({
  at: '2026-12-19T10:00:00.000Z', file: 'run-1', project: 'ev',
}) + '\n', 'utf8')

const git = (args, opts = {}) => execFileSync('git', args, { cwd: REPO_DIR, stdio: ['ignore', 'pipe', 'ignore'], ...opts })
git(['init', '-q'])
git(['config', 'user.name', 'Evidence Test'])
git(['config', 'user.email', 'evidence@example.invalid'])
git(['add', 'evidence.txt'])
git(['commit', '-q', '-m', 'evidence fixture'])
const headSha = String(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_DIR, stdio: ['ignore', 'pipe', 'ignore'] })).trim()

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
  const evidence = require(path.join(DIST, 'data', 'planningEvidence.js'))
  const verify = (key) => evidence.verifyPlanningEvidenceKey('ev', key)
  const central = require(path.join(REPO, 'desktop', 'dist', 'shared', 'planningControl.js'))

  // ── 证据口各类型：真核，不靠字符串长度/前缀放行 ─────────────────────────
  check('① file 行存在核过', verify('file:evidence.txt#L1').ok === true, JSON.stringify(verify('file:evidence.txt#L1')))
  check('①b file 行越界核不过', verify('file:evidence.txt#L99').ok === false)
  check('①c file 缺失核不过', verify('file:missing.txt#L1').ok === false)
  check('①d file sha256 正确核过', verify('file:evidence.txt#sha256=' + goodHash).ok === true)
  check('①e file sha256 过期核不过', verify('file:evidence.txt#sha256=' + '0'.repeat(64)).ok === false)
  check('①f file 老写法 file:path:line 仍可核', verify('file:evidence.txt:1').ok === true)
  check('①g 绝对路径 / 越界相对路径不许当证据', verify('file:/etc/hosts').ok === false
    && verify('file:../evil.txt').ok === false)
  check('② card 存在核过、缺失核不过', verify('card:card-1').ok === true && verify('card:missing-card').ok === false)
  check('②b record:card:... 与 record:decision:... 形态也认', verify('record:card:card-1').ok === true
    && verify('record:decision:D-901').ok === true)
  check('③ decision 存在且有效核过、不存在核不过', verify('decision:D-901').ok === true
    && verify('decision:D-999').ok === false)
  check('④ quote 原话在用户原话里核过、不在核不过', verify('quote:规划要能机器核').ok === true
    && verify('quote:这句原话不存在').ok === false)
  check('⑤ run 回执文件里查得到核过、查不到核不过', verify('run:run-1').ok === true && verify('run:nope').ok === false)
  check('⑥ commit 真 git 对象核过、假 sha 核不过', verify('commit:' + headSha).ok === true
    && verify('commit:deadbeef').ok === false)
  check('⑦ criteria file 判据可核过、缺失文件核不过', verify('criteria:file: evidence.txt 存在').ok === true
    && verify('criteria:file: missing.txt 存在').ok === false)
  check('⑦b criteria cmd 不在控制面同步执行（明确不算核到）', verify('criteria:cmd: node -v').ok === false)
  check('⑧ 未知证据类型不算核到', verify('nonsense:whatever').ok === false)

  // ── 回合：好证据进入账本；坏证据留下红行且阻断确认 ─────────────────────
  const OPEN = call(tools, 'planning_round_open', { project: 'ev', focus: '证据核验' })
  check('⑨ 先开 plan 回合', OPEN.json && OPEN.json.opened === true && OPEN.json.round &&
    OPEN.json.round.kind === 'plan', OPEN.raw.slice(0, 300))
  const round1 = OPEN.json && OPEN.json.round
  const SUBMIT1 = call(tools, 'planning_round_submit', {
    project: 'ev',
    round_id: round1 && round1.id,
    kind: 'plan',
    base_revision: 1,
    status: 'ok',
    ops: [
      { id: 'good-file', kind: 'fact', text: '文件第 1 行有证据', evidence: ['file:evidence.txt#L1'] },
      { id: 'good-card', kind: 'fact', text: '卡存在', evidence: ['card:card-1'] },
      { id: 'good-decision', kind: 'fact', text: '决定有效', evidence: ['decision:D-901'] },
      { id: 'good-quote', kind: 'fact', text: '用户原话在案', evidence: ['quote:规划要能机器核'] },
      { id: 'good-run', kind: 'fact', text: '执行回执在案', evidence: ['run:run-1'] },
      { id: 'good-commit', kind: 'fact', text: '提交存在', evidence: ['commit:' + headSha] },
      { id: 'bad-file', kind: 'fact', text: '引用了不存在的文件', evidence: ['file:missing.txt#L1'] },
      { id: 'bad-card', kind: 'fact', text: '引用了不存在的卡', evidence: ['card:missing-card'] },
      { id: 'bad-hash', kind: 'fact', text: '哈希已过期', evidence: ['file:evidence.txt#sha256=' + '0'.repeat(64)] },
    ],
    summary: '好证据与坏证据混在一轮',
    at: '2026-12-19T10:01:00.000Z',
  })
  check('⑩ 混合回合被接受（有可核新证据）', SUBMIT1.json && SUBMIT1.json.accepted === true,
    SUBMIT1.raw.slice(0, 500))
  const gates1 = (SUBMIT1.json && SUBMIT1.json.session && SUBMIT1.json.session.gates) || []
  check('⑩b 有红行时 canConfirm=false、自动生成 row 门禁题并转 gate_round',
    SUBMIT1.json && SUBMIT1.json.canConfirm === false && SUBMIT1.json.nextAction === 'gate_round'
      && gates1.length === 3
      && ['bad-file', 'bad-card', 'bad-hash'].every((id) => gates1.some((g) => g.node === 'row' && g.rowId === id && g.status === 'open')),
    SUBMIT1.raw.slice(0, 400))
  const state1 = call(tools, 'planning_session_get', { project: 'ev' })
  const rows1 = state1.json && state1.json.session && state1.json.session.brief.rows || []
  const byId = (rows, id) => rows.find((row) => row.id === id)
  check('⑩c 磁盘账本里好行与坏行都在（不是丢掉坏行）',
    byId(rows1, 'good-file') && byId(rows1, 'bad-file') && byId(rows1, 'bad-card') && byId(rows1, 'bad-hash'))
  const rowStates1 = state1.json && state1.json.rowStates
  const stateById = (id) => (Array.isArray(rowStates1) ? rowStates1.find((item) => item.id === id) : null)
  check('⑩d 控制台状态接口带每行状态（red / valid）及红因',
    stateById('bad-file') && stateById('bad-file').state === 'red'
      && stateById('bad-card') && stateById('bad-card').state === 'red'
      && stateById('bad-hash') && stateById('bad-hash').state === 'red'
      && stateById('good-file') && stateById('good-file').state === 'valid'
      && Array.isArray(stateById('bad-file').reasons) && stateById('bad-file').reasons.length > 0,
    JSON.stringify(rowStates1))
  const eval1 = central.evaluatePlanningBrief(state1.json.session, { knownEvidence: evidence.collectPlanningKnownEvidence('ev', rows1.flatMap((row) => row.evidence || [])) })
  const stateOf = (id) => (eval1.rows.find((item) => item.row.id === id) || {}).state
  check('⑪ 文件缺失 / 卡缺失 / 哈希过期 → 对应行 red；可核行 valid',
    stateOf('bad-file') === 'red' && stateOf('bad-card') === 'red' && stateOf('bad-hash') === 'red'
      && stateOf('good-file') === 'valid' && stateOf('good-card') === 'valid'
      && stateOf('good-decision') === 'valid' && stateOf('good-quote') === 'valid'
      && stateOf('good-run') === 'valid' && stateOf('good-commit') === 'valid',
    JSON.stringify(eval1.rows.map((item) => [item.row.id, item.state])))
  const CONFIRM_EARLY = call(tools, 'planning_user_confirm', { project: 'ev' })
  check('⑪b 有红行时用户确认被拒（不是模型说可以就行）',
    CONFIRM_EARLY.json && CONFIRM_EARLY.json.ok === false
      && /不能确认/.test(String((CONFIRM_EARLY.json.errors || []).join(' '))),
    CONFIRM_EARLY.raw.slice(0, 300))

  // ── 第二轮：先按自动 gate 回合只补可核证据（不改解读）→ 红行解除 → 可确认 ───────
  const gateForRow = (id) => gates1.find((g) => g.node === 'row' && g.rowId === id)
  const OPEN2 = call(tools, 'planning_round_open', { project: 'ev', focus: '补证据' })
  check('⑫ 红行阻断后下一步开 gate 回合补证', OPEN2.json && OPEN2.json.opened === true
    && OPEN2.json.round && OPEN2.json.round.baseRevision === 2 && OPEN2.json.round.kind === 'gate',
    OPEN2.raw.slice(0, 300))
  const round2 = OPEN2.json && OPEN2.json.round
  const SUBMIT2 = call(tools, 'planning_round_submit', {
    project: 'ev',
    round_id: round2 && round2.id,
    kind: 'gate',
    base_revision: 2,
    status: 'ok',
    gate_answers: [
      { demandId: gateForRow('bad-file') && gateForRow('bad-file').id, answer: '补文件第 1 行证据', evidence: ['file:evidence.txt#L1'] },
      { demandId: gateForRow('bad-card') && gateForRow('bad-card').id, answer: '补已有卡证据', evidence: ['card:card-1'] },
      { demandId: gateForRow('bad-hash') && gateForRow('bad-hash').id, answer: '补当前哈希', evidence: ['file:evidence.txt#sha256=' + goodHash] },
    ],
    summary: 'gate 回合只补可核证据',
    at: '2026-12-19T10:02:00.000Z',
  })
  check('⑬ gate 回答只补可核证据被接受，红行解除并可确认',
    SUBMIT2.json && SUBMIT2.json.accepted === true && SUBMIT2.json.canConfirm === true
      && SUBMIT2.json.nextAction === 'await_confirm'
      && (SUBMIT2.json.session.gates || []).every((g) => g.status === 'answered'), SUBMIT2.raw.slice(0, 500))
  const CONFIRM_OK = call(tools, 'planning_user_confirm', { project: 'ev', at: '2026-12-19T10:03:00.000Z' })
  check('⑬b 红行清掉后用户确认成功写 commit', CONFIRM_OK.json && CONFIRM_OK.json.ok === true
    && CONFIRM_OK.json.session && CONFIRM_OK.json.session.state === 'committed'
    && CONFIRM_OK.json.session.commit && CONFIRM_OK.json.session.commit.by === 'user', CONFIRM_OK.raw.slice(0, 400))

  // ── 只有核不到的“新证据” → 不算进展，回合拒收 ─────────────────────────
  const OPEN3 = call(tools, 'planning_round_open', { project: 'ev2' })
  const round3 = OPEN3.json && OPEN3.json.round
  const SUBMIT3 = call(tools, 'planning_round_submit', {
    project: 'ev2',
    round_id: round3 && round3.id,
    kind: 'plan',
    base_revision: 1,
    status: 'ok',
    ops: [{ id: 'only-bad', kind: 'fact', text: '只有核不到的证据', evidence: ['file:missing2.txt#L1'] }],
    summary: '没有可核新证据',
  })
  check('⑭ 只带核不到的新证据 → 回合拒收（不算进展）', SUBMIT3.json && SUBMIT3.json.accepted === false
    && /没有带来新的已核证据/.test(String((SUBMIT3.json.errors || []).join(' '))), SUBMIT3.raw.slice(0, 400))

  check('⑮ 记录失败也不应把坏行写进账本', (() => {
    const disk = JSON.parse(fs.readFileSync(path.join(SESSION_DIR, 'ev2.json'), 'utf8'))
    return disk.brief.revision === 1 && !disk.brief.rows.some((row) => row.id === 'only-bad')
  })())

  // ── intake 门：现状包文件变了（digest 不匹配）→ refresh_pack，不能当当前包继续 ─────
  fs.writeFileSync(path.join(PACK_DIR, 'ev2.md'), '# 现状包 · ev2\n\n> 生成于 2026-12-19 11:30\n\n- 刷新后的现状\n', 'utf8')
  const stale = call(tools, 'planning_session_get', { project: 'ev2' })
  check('⑯ 现状包变了 → intake 门让 nextAction 回 refresh_pack',
    stale.json && stale.json.nextAction === 'refresh_pack', stale.raw.slice(0, 300))
  const OPENP = call(tools, 'planning_round_open', { project: 'ev2' })
  check('⑯b 过期现状包下 open 开 pack 回合（不是 plan）',
    OPENP.json && OPENP.json.opened === true && OPENP.json.round && OPENP.json.round.kind === 'pack',
    OPENP.raw.slice(0, 300))
  const PSUBMIT = call(tools, 'planning_round_submit', {
    project: 'ev2',
    round_id: OPENP.json && OPENP.json.round && OPENP.json.round.id,
    kind: 'pack',
    base_revision: 1,
    status: 'ok',
    summary: '刷新现状包',
  })
  check('⑯c pack 提交后 intake 通过 → nextAction 回 plan_round',
    PSUBMIT.json && PSUBMIT.json.accepted === true && PSUBMIT.json.nextAction === 'plan_round',
    PSUBMIT.raw.slice(0, 400))
} catch (error) {
  fail++
  failures.push('exception: ' + (error && error.stack || error))
  console.error('FAIL  exception →', error && error.stack || error)
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
Module._resolveFilename = origResolve

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((item) => console.log('  · ' + item))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
