/**
 * 开工拷问 · MCP 真入口测试（2026-11-28）
 *
 * 纯函数测试（e2e-interrogation.cjs）只能证明“判法对”；
 * 这一套证明**接线真的通**：在临时数据目录里放两张卡，走 `dist/main/mcp/tools.js`
 * 的 `move_status` / `update_task`，看闸是否真的拒、放行后文件状态是否真的变。
 *
 * 判据：
 *  ① 没有 5 答 → 进「进行中」被拒，且**文件状态不动**；
 *  ② 没有 5 答 → 进「待验收」被拒（防止绕道）；
 *  ③ 有 5 答 → 进「进行中」放行；
 *  ④ `update_task` 直接改 status 也拦（不是只堵 move_status）。
 *
 * 运行：node scripts/test/e2e-interrogation-mcp.cjs
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'iq-mcp-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  'members: []\nprojects:\n  - id: fangcun-base\n    name: 方寸\nreleased: []\n', 'utf-8')

const IQ = [
  '## 开工拷问',
  '- 证据：desktop/src/main/mcp/tools.ts:handleMCPToolCall',
  '- 最小改动：只改 tools.ts；不改任务数据层',
  '- 完成判据：cmd: node scripts/test/e2e-interrogation-mcp.cjs',
  '- 反例：如果只堵 move_status，update_task 就能绕过去',
  '- 替代方案：也可以在数据层统一拦；但那会挡住用户界面操作，所以选 MCP 层',
].join('\n')

function card(id, status, withIq) {
  return [
    '---',
    `id: ${id}`,
    `标题: 夹具 ${id}`,
    '项目: [fangcun-base]',
    `状态: ${status}`,
    '创建: 1000',
    '更新: 1000',
    '---',
    '## 方案',
    '- [ ] 做点事',
    withIq ? IQ : '',
    '## 结果记录',
    '',
  ].join('\n')
}
fs.writeFileSync(path.join(TD, 'task-noiq.md'), card('task-noiq', '待办', false), 'utf-8')
fs.writeFileSync(path.join(TD, 'task-iq.md'), card('task-iq', '待办', true), 'utf-8')
fs.writeFileSync(path.join(TD, 'task-noiq2.md'), card('task-noiq2', '待办', false), 'utf-8')
fs.writeFileSync(path.join(TD, 'task-noiq3.md'), card('task-noiq3', '待办', false), 'utf-8')
// 收工闸 / 在制闸（2026-11-29）
fs.writeFileSync(path.join(TD, 'task-close.md'), card('task-close', '待办', true), 'utf-8')
fs.writeFileSync(path.join(TD, 'task-wip.md'), card('task-wip', '待办', true), 'utf-8')

const DRIVER = `
const IQ = ${JSON.stringify(IQ)}
const D = ${JSON.stringify(path.join(REPO, 'desktop'))}
const DATA_DIR = ${JSON.stringify(DATA)}
const fs = require('fs')
const path = require('path')
const tools = require(D + '/dist/main/mcp/tools.js')
const data = require(D + '/dist/main/data/index.js')
data.setDataDir(DATA_DIR)
const out = []
const check = (name, cond, detail) => out.push({ name, pass: !!cond, detail: String(detail || '').slice(0, 240) })
const call = (name, args) => {
  const r = tools.handleMCPToolCall(name, args || {})
  const txt = r && r.content && r.content[0] && r.content[0].text
  let body = null
  try { body = JSON.parse(txt) } catch { body = { raw: txt } }
  return { isError: !!(r && r.isError), body }
}
const statusOf = (id) => {
  const t = fs.readFileSync(path.join(DATA_DIR, 'task-data', id + '.md'), 'utf8')
  const m = t.match(/^状态:\\s*(.+)$/m)
  return m ? m[1].trim() : '(none)'
}

const a = call('move_status', { id: 'task-noiq', status: '进行中' })
check('★★ 没答 5 问 → move_status 进行中被拒', a.isError === true && a.body.code === 'interrogation-required', JSON.stringify(a.body))
check('★★ 被拒后文件状态不动（不是先写再回滚）', statusOf('task-noiq') === '待办', statusOf('task-noiq'))

const b = call('update_task', { id: 'task-noiq2', fields: { status: '进行中' } })
check('★★ 没答 5 问 → update_task 直接改 status 也被拒', b.isError === true && b.body.code === 'interrogation-required', JSON.stringify(b.body))
check('★★ update_task 被拒后状态不动', statusOf('task-noiq2') === '待办', statusOf('task-noiq2'))

const c = call('move_status', { id: 'task-noiq3', status: '待验收' })
check('★★ 没答 5 问 → 待验收也被拒（防绕道）', c.isError === true && c.body.code === 'interrogation-required', JSON.stringify(c.body))

const d = call('move_status', { id: 'task-iq', status: '进行中' })
check('★★ 答全 5 问 → 进行中放行', d.isError === false && d.body.ok === true, JSON.stringify(d.body))
check('★★ 放行后文件状态真的变了', statusOf('task-iq') === '进行中', statusOf('task-iq'))

// ── 收工闸（2026-11-29）：5 答齐全但没写结果记录 → 待验收被拒 ──────────────
const e = call('move_status', { id: 'task-close', status: '待验收' })
check('★★ 没写「结果记录」→ 待验收被拒（收工闸）', e.isError === true && e.body.code === 'closure-required', JSON.stringify(e.body))
check('★★ 被拒后状态不动', statusOf('task-close') === '待办', statusOf('task-close'))

// 补上结果记录（带可查证据）→ 放行
{
  const p = path.join(DATA_DIR, 'task-data', 'task-close.md')
  let t = fs.readFileSync(p, 'utf8').replace('## 结果记录\\n', '## 结果记录\\n- 改了什么：desktop/src/shared/interrogation.ts\\n- 验证：node scripts/test/e2e-interrogation-mcp.cjs 7/0\\n')
  fs.writeFileSync(p, t, 'utf8')
}
const f = call('move_status', { id: 'task-close', status: '待验收' })
check('★★ 结果记录带证据 → 待验收放行', f.isError === false && f.body.ok === true, JSON.stringify(f.body))

// ── 在制闸（2026-11-29）：同项目进行中到上限 → 不许再开新的 ────────────────
{
  // task-iq 已在进行中；再补 3 张到 WIP_LIMIT（4）
  for (let i = 1; i <= 3; i++) {
    const id = 'task-doing' + i
    fs.writeFileSync(path.join(DATA_DIR, 'task-data', id + '.md'),
      ['---', 'id: ' + id, '标题: ' + id, '项目: [fangcun-base]', '状态: 进行中',
        '创建: 1000', '更新: 1000', '---', '## 方案', '- [ ] x', IQ, '## 结果记录', ''].join('\\n'), 'utf8')
  }
}
const g = call('move_status', { id: 'task-wip', status: '进行中' })
check('★★ 同项目进行中满 4 → 再开新卡被拒（在制闸）', g.isError === true && g.body.code === 'wip-limit', JSON.stringify(g.body))
check('★★ 在制闸拒了，卡的 5 答没问题也照样进不去', statusOf('task-wip') === '待办', statusOf('task-wip'))
// 结掉一张 → 腾出位置 → 放行
{
  const p = path.join(DATA_DIR, 'task-data', 'task-doing1.md')
  let t = fs.readFileSync(p, 'utf8').replace('状态: 进行中', '状态: 待验收')
  fs.writeFileSync(p, t, 'utf8')
}
const h = call('move_status', { id: 'task-wip', status: '进行中' })
check('★★ 结掉一张后 → 新卡放行（先结再开）', h.isError === false && h.body.ok === true, JSON.stringify(h.body))

// 绕道：直接建一张「进行中」的卡
const k = call('create_task', { title: '绕道建卡', status: '进行中' })
check('★★ 直接建「进行中」的卡也被拒（闸不能只挂在 move_status 上）', k.isError === true && k.body.code === 'gate-required', JSON.stringify(k.body))

console.log(JSON.stringify(out))
`
const run = spawnSync(process.execPath, ['-e', DRIVER], { encoding: 'utf8', timeout: 120000 })
if (run.error) { console.error('spawn failed:', run.error.message); process.exit(1) }
let rows
try { rows = JSON.parse(String(run.stdout || '').trim()) } catch {
  console.error('驱动没有输出可解析 JSON：\nSTDOUT:\n' + run.stdout + '\nSTDERR:\n' + run.stderr)
  process.exit(1)
}
let pass = 0, fail = 0
for (const r of rows) {
  if (r.pass) { pass++; console.log('PASS  ' + r.name) }
  else { fail++; console.log('FAIL  ' + r.name + '  → ' + r.detail) }
}
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
