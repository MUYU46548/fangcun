#!/usr/bin/env node
/**
 * 阻塞 v8：挂旗 / 停摆 / 项目本周（2026-12-05 · 规划备忘 …a7a73999）
 *
 * 这套守卫钉规划里的可机检判据：
 *  ① 旗子读回条数 == 写入条数；解旗后 open -1 / closed +1（不删记录）；
 *  ② 停摆只收「>7 天没动」且**不是「等我」**（待验收/待审批/完成/驳回/已取消）；
 *  ③ 停摆清单最多 5 行 + 「还有 N 条」；同一条提示 7 天内 ≤1 次；
 *  ④ 项目没写本周 → 「本周未更新」（不写 0、不写"正常"）；
 *  ⑤ 落盘是 `task-data/flags.yaml`，不改任何任务卡文件。
 *
 * 运行：node scripts/test/e2e-block-flags.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const PURE = path.join(DIST, 'shared', 'blockFlags.js')
const SVC = path.join(DIST, 'main', 'services', 'blockFlags.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 阻塞 v8：挂旗 / 停摆 / 项目本周 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(PURE) && fs.existsSync(SVC), PURE)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'block-flags-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash')]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'members: []\nprojects:\n  - id: demo\n    name: 演示\nreleased: []\n', 'utf-8')

// 数据层需要 electron 桩
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const P = require(PURE)
const S = require(SVC)

const DAY = 86400000
const NOW = Date.parse('2026-12-05T00:00:00.000Z')
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString()

function card(id, status, updatedDaysAgo) {
  return ['---', `id: ${id}`, `标题: 夹具 ${id}`, '项目: [demo]', `状态: ${status}`,
    `创建: 2026-01-01T00:00:00.000Z`, `更新: ${iso(updatedDaysAgo)}`, '---', '', '## 方案', '- [ ] x', ''].join('\n')
}
fs.writeFileSync(path.join(TD, 'old-todo.md'), card('old-todo', '待办', 30), 'utf-8')
fs.writeFileSync(path.join(TD, 'old-review.md'), card('old-review', '待验收', 30), 'utf-8')
fs.writeFileSync(path.join(TD, 'old-approve.md'), card('old-approve', '待审批', 30), 'utf-8')
fs.writeFileSync(path.join(TD, 'fresh.md'), card('fresh', '待办', 3), 'utf-8')

// ── ① 纯函数：停摆筛选 ────────────────────────────────────────────────
const { staleCandidates, capStale, noticeDue, weeklyText } = P
{
  const rows = staleCandidates([
    { id: 'old-todo', fm: { title: '旧待办', status: '待办', updated: iso(30), project: ['demo'] } },
    { id: 'old-review', fm: { title: '待验收', status: '待验收', updated: iso(30) } },
    { id: 'old-approve', fm: { title: '待审批', status: '待审批', updated: iso(30) } },
    { id: 'done', fm: { title: '完成', status: '完成', updated: iso(30) } },
    { id: 'fresh', fm: { title: '新', status: '待办', updated: iso(3) } },
    { id: 'no-date', fm: { title: '认不出时间', status: '待办' } },
  ], NOW)
  check('★★ 停摆只收 >7 天没动的普通卡', rows.length === 1 && rows[0].id === 'old-todo', JSON.stringify(rows.map((r) => r.id)))
  check('★★ 「等我」的不算停摆（待验收 / 待审批 / 完成）',
    !rows.some((r) => ['old-review', 'old-approve', 'done'].includes(r.id)), JSON.stringify(rows.map((r) => r.id)))
  check('★ 时间认不出的不猜（不当成"很久没动"）', !rows.some((r) => r.id === 'no-date'))
  check('★ >21 天标 ask（该问续/砍/挂旗）', staleCandidates([{ id: 'x', fm: { title: 'x', status: '待办', updated: iso(22) } }], NOW)[0].ask === true)
  const many = Array.from({ length: 8 }, (_, i) => ({ id: 's' + i, title: 's', status: '待办', project: '', days: 10 + i, ask: false }))
  const capped = capStale(many)
  check('★★ 停摆清单最多 5 行 + 还有 N 条', capped.visible.length === 5 && capped.rest === 3, JSON.stringify({ v: capped.visible.length, r: capped.rest }))
  check('★★ 同一条 7 天内提示 ≤1 次', noticeDue(NOW, new Date(NOW - 3 * DAY).toISOString()) === false, '')
  check('★ 超过 7 天允许再提示', noticeDue(NOW, new Date(NOW - 8 * DAY).toISOString()) === true)
  check('★ 没提示过 → 允许', noticeDue(NOW, '') === true)
  check('★★ 没写本周 → 「本周未更新」（不是 0 / 不是"正常"）', weeklyText('') === '本周未更新' && weeklyText('   ') === '本周未更新')
  check('★ 有写就原样', weeklyText('修完阻塞页') === '修完阻塞页')
}

// ── ② 服务层：读写 flags.yaml ──────────────────────────────────────────
{
  const a = S.addFlag({ subject: 'old-todo', kind: 'waiting', note: '等接口', target: '绒花墨坊', by: 'human' })
  check('★★ 挂旗写入成功', a.ok === true && !!a.flag, JSON.stringify(a))
  check('★ 落盘是 task-data/flags.yaml', fs.existsSync(path.join(TD, 'flags.yaml')), S.flagsPath())
  const l1 = S.loadFlags()
  check('★★ 旗子读回条数 == 写入条数', l1.ok && l1.doc.flags.length === 1, JSON.stringify(l1.doc.flags.length))
  const again = S.addFlag({ subject: 'old-todo', kind: 'waiting' })
  check('★ 同一 subject+kind 不重复挂（返回已有）', again.ok && again.existed === true && again.flag.id === a.flag.id, '')
  const b = S.addFlag({ subject: 'old-todo', kind: 'parked', note: '先放着' })
  check('★ 不同 kind 可并存', b.ok && S.loadFlags().doc.flags.length === 2, '')
  const c = S.closeFlag(a.flag.id)
  check('★★ 解旗：open -1 / closed +1（不删记录）', c.ok === true
    && S.loadFlags().doc.flags.filter((f) => !f.closed).length === 1
    && S.loadFlags().doc.flags.filter((f) => !!f.closed).length === 1, '')
  check('★ 已解的旗再解 → 拒绝（不重复写）', S.closeFlag(a.flag.id).ok === false)
  check('★ 任务卡文件一个字没动', fs.readFileSync(path.join(TD, 'old-todo.md'), 'utf-8').includes('夹具 old-todo'))
}

// ── ③ 项目本周 + 总览 ────────────────────────────────────────────────
{
  const w0 = S.weeklyOf('demo')
  check('★★ 没写本周 → 本周未更新', w0.text === '本周未更新', JSON.stringify(w0))
  check('★ setWeekly 写入成功', S.setWeekly('demo', '修阻塞页').ok === true)
  check('★ 读回本周文本', S.weeklyOf('demo').text === '修阻塞页')
  S.setWeekly('demo', '')
  check('★ 清空本周 → 回到「本周未更新」', S.weeklyOf('demo').text === '本周未更新')
  const ov = S.blockersOverview(NOW)
  check('★★ 总览：停摆里只有 old-todo 且最多 5 行', ov.ok === true && ov.stale.total === 1
    && ov.stale.visible.length === 1 && ov.stale.visible[0].id === 'old-todo', JSON.stringify(ov.stale))
  check('★ 总览：挂着 1 条旗、已解 1 条', ov.flags.length === 1 && ov.closedCount === 1, JSON.stringify({ f: ov.flags.length, c: ov.closedCount }))
}

// ── ④ 接线：IPC + preload 四条口在 ────────────────────────────────────
// ── ③b 2026-12-29：“等规划”阻塞旗（target=规划:<项目 id>）与其它等待旗并存 ──
{
  const a = S.addFlag({ subject: 'demo', kind: 'waiting', target: '规划:demo', note: '不知道下一步怎么改', source: '项目页记等规划' })
  const a2 = S.addFlag({ subject: 'demo', kind: 'waiting', target: '规划:demo', note: '重复' })
  check('★★ 等规划旗按 subject+target 去重（同 target 复用，不写第二条）',
    a.ok === true && a2.ok === true && a2.existed === true && a2.flag.id === a.flag.id, JSON.stringify(a2))
  const b = S.addFlag({ subject: 'demo', kind: 'waiting', target: '人:暮雨', note: '等人' })
  check('★ 同 subject 不同 target 并存（等规划 + 等人）',
    b.ok === true && b.existed !== true && b.flag.target === '人:暮雨', JSON.stringify(b))
  check('★ 没写 target 的老口径仍在：同 subject+kind 去重',
    S.addFlag({ subject: 'demo', kind: 'waiting' }).existed === true, '')
  S.closeFlag(a.flag.id)
  S.closeFlag(b.flag.id)
}
{
  const ipc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf-8')
  const pre = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf-8')
  check('★★ IPC 有 blockers:overview / flags:add / flags:close / flags:setWeekly',
    /'blockers:overview'/.test(ipc) && /'flags:add'/.test(ipc) && /'flags:close'/.test(ipc) && /'flags:setWeekly'/.test(ipc))
  check('★★ preload 暴露对应四个方法',
    /blockersOverview/.test(pre) && /flagAdd/.test(pre) && /flagClose/.test(pre) && /setWeekly/.test(pre))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
