#!/usr/bin/env node
/**
 * AI 挂旗写口（2026-12-06 · 卡 `阻塞大改--阶段12阻塞进-ai-任务书-4998a755`）
 *
 * 用户当日当面拍板：「加工具」—— AI 要能把「本项目在等谁」写进 flags.yaml，
 * 但**只写关系**：不碰卡状态、不自动解旗（解旗是用户/下一轮的事）。
 *
 * 本套件钉：
 *  ① 工具表里有 `flag_add`，档位是 write（默认「读写」就能用），不是破坏性；
 *  ② 缺 subject / 不存在的 subject / waiting 缺 target / 乱写 kind → 明确报错；
 *  ③ 写成功只落 task-data/flags.yaml；任务卡文件一个字没动；
 *  ④ target 三类归类（项目 / 外部 / 人）由同一份纯逻辑给出；
 *  ⑤ 源码守卫：flag_add 的 case 里不许出现解旗 / 改卡状态的函数。
 *
 * 运行：node scripts/test/e2e-blocker-flag-add.cjs（先 cd desktop && npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== AI 挂旗写口：flag_add ==')
const NEED = [
  path.join(DIST, 'main', 'mcp', 'tools.js'),
  path.join(DIST, 'main', 'services', 'blockFlags.js'),
  path.join(DIST, 'shared', 'blockerBrief.js'),
]
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', NEED.every((p) => fs.existsSync(p)), NEED.filter((p) => !fs.existsSync(p)).join(', '))) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'blocker-flag-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash')]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members: []',
  'projects:',
  '  - id: demo',
  '    name: 演示项目',
  '  - id: other',
  '    name: 另一个项目',
  'released: []',
  '',
].join('\n'), 'utf-8')

function card(id, project, title) {
  return ['---', `id: ${id}`, `标题: ${title}`, `项目: [${project}]`, '状态: 待办',
    '创建: 2026-01-01T00:00:00.000Z', '更新: 2026-01-01T00:00:00.000Z', '阻塞: []',
    '---', '', '## 方案', '- [ ] 一件活', ''].join('\n')
}
fs.writeFileSync(path.join(TD, 'task-0001.md'), card('task-0001', 'demo', '演示卡'), 'utf-8')
fs.writeFileSync(path.join(TD, 'task-0002.md'), card('task-0002', 'other', '另一张卡'), 'utf-8')
const CARD_BEFORE = fs.readFileSync(path.join(TD, 'task-0001.md'), 'utf-8')

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))
const S = require(path.join(DIST, 'main', 'services', 'blockFlags.js'))
const B = require(path.join(DIST, 'shared', 'blockerBrief.js'))

function call(name, args) {
  const r = tools.handleMCPToolCall(name, args || {})
  const txt = r && r.content && r.content[0] && r.content[0].text
  let body = null
  try { body = JSON.parse(txt) } catch { body = { __raw: txt } }
  return { r, body }
}

// ── ① 工具表 + 档位 ──────────────────────────────────────────────────
{
  const names = (tools.MCP_TOOLS || []).map((t) => t.name)
  check('★★ 工具表里有 flag_add', names.includes('flag_add'), names.join(','))
  const { tierOf } = require(path.join(DIST, 'main', 'mcp', 'writeGate.js'))
  check('★ flag_add 档位 = write（默认「读写」就能用，不是破坏性）', tierOf('flag_add') === 'write', tierOf('flag_add'))
}

// ── ② 参数闸：不猜、不静默 ────────────────────────────────────────────
{
  check('★★ 缺 subject → 明确报错', call('flag_add', {}).r.isError === true)
  check('★★ 不存在的 subject → 明确报错（拼错的旗永远对不上号）',
    call('flag_add', { subject: 'nope', kind: 'waiting', target: '项目:demo' }).r.isError === true)
  check('★★ waiting 缺 target → 报错（在等谁都没写）',
    call('flag_add', { subject: 'demo', kind: 'waiting' }).r.isError === true)
  check('★ 乱写 kind → 报错', call('flag_add', { subject: 'demo', kind: 'blocked', target: '项目:other' }).r.isError === true)
}

// ── ③ target 三类归类（同一份纯逻辑）──────────────────────────────────
{
  const projects = [{ id: 'demo', name: '演示项目' }, { id: 'other', name: '另一个项目' }]
  check('★★ 显式 项目: → 项目（能认出 id / 名字）',
    B.classifyBlockerTarget('项目:另一个项目', projects).kind === '项目'
    && B.classifyBlockerTarget('项目:other', projects).projectId === 'other')
  check('★★ 不带前缀时只按项目名/id 认，认不出 = 外部（不猜成人）',
    B.classifyBlockerTarget('演示项目', projects).kind === '项目'
    && B.classifyBlockerTarget('Steam 审核', projects).kind === '外部')
  check('★★ 显式 人: → 人', B.classifyBlockerTarget('人:暮雨', projects).kind === '人')
}

// ── ④ 真写：只落 flags.yaml，卡不动 ───────────────────────────────────
{
  const a = call('flag_add', { subject: 'demo', kind: 'waiting', target: '项目:另一个项目', note: '等它先做完' })
  check('★★ 挂旗成功', a.r.isError !== true && a.body && a.body.ok === true, JSON.stringify(a.body))
  check('★ 返回 target_kind = 项目', a.body && a.body.target_kind === '项目', JSON.stringify(a.body))
  check('★ 落盘是 task-data/flags.yaml', fs.existsSync(path.join(TD, 'flags.yaml')), S.flagsPath())
  const l = S.loadFlags()
  check('★★ 旗子读回 1 条，subject/kind/target 对得上',
    l.ok && l.doc.flags.length === 1 && l.doc.flags[0].subject === 'demo'
    && l.doc.flags[0].kind === 'waiting' && l.doc.flags[0].target === '项目:另一个项目', JSON.stringify(l.doc.flags))
  check('★★ 任务卡文件一个字没动（不碰卡状态）', fs.readFileSync(path.join(TD, 'task-0001.md'), 'utf-8') === CARD_BEFORE)
  const again = call('flag_add', { subject: 'demo', kind: 'waiting', target: '项目:另一个项目' })
  check('★ 同一 subject+kind 不重复挂（返回 existed，不写第二条）',
    again.body && again.body.existed === true && S.loadFlags().doc.flags.length === 1, JSON.stringify(again.body))

  const ext = call('flag_add', { subject: 'task-0001', kind: 'waiting', target: '外部:Steam 审核' })
  check('★★ 卡也能挂旗，target 外部归类正确', ext.body && ext.body.ok === true && ext.body.target_kind === '外部'
    && ext.body.subject_kind === '卡', JSON.stringify(ext.body))
  const ppl = call('flag_add', { subject: 'task-0002', kind: 'waiting', target: '人:暮雨' })
  check('★★ 人：显式归类正确', ppl.body && ppl.body.ok === true && ppl.body.target_kind === '人', JSON.stringify(ppl.body))
  const parked = call('flag_add', { subject: 'task-0002', kind: 'parked', note: '先放着' })
  check('★ parked 不要求 target', parked.body && parked.body.ok === true && parked.body.target_kind === '', JSON.stringify(parked.body))
  check('★★ 卡状态仍全是「待办」（挂旗不改状态）',
    S.loadFlags().ok && fs.readFileSync(path.join(TD, 'task-0001.md'), 'utf-8').includes('状态: 待办'))
}

// ── ⑤ 源码守卫：flag_add 不许长出解旗 / 改卡状态 ──────────────────────
{
  const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'mcp', 'tools.ts'), 'utf-8')
  const i = src.indexOf("case 'flag_add':")
  const j = src.indexOf("case '", i + 6)
  const body = i < 0 ? '' : src.slice(i, j < 0 ? src.length : j)
  const FORBIDDEN = ['closeFlag', 'moveStatus', 'updateTask', 'atomicWrite']
  const hit = FORBIDDEN.filter((f) => body.includes(f))
  check('★★ 源码守卫：flag_add 里没有解旗 / 改卡状态的函数', body.length > 0 && hit.length === 0, hit.join(',') || 'clean')
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
