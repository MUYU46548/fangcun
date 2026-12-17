#!/usr/bin/env node
/**
 * 规划判定器 + 收敛账（2026-12-17 · 卡 25c2efd4 / 5657e326 第一刀的数据层）
 *
 * 断言：getPlanningOverview 带出确定性的 judge（该砍 / 候选 / 怎么验）与 convergence（净减 / 回潮 / 拖最久）：
 *   · 该砍：没更新 / >30 天没人碰 / 没判据 / 标题重复 / 驳回没判据 —— 逐条带理由；
 *   · 候选：余下带判据的卡，高优先在前、同级卡得久在前，带判据原文；
 *   · 收敛账：未结 / 新增 / 关闭 / 净减 / 回潮 与口径一致；
 *   · 别的项目的卡不混进来；已关闭的卡不进 judge，但要进收敛账的关闭数。
 *
 * 运行：cd desktop && npm run build && node scripts/test/e2e-plan-judge.cjs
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-judge-'))
const TD = path.join(TMP, 'task-data')
fs.mkdirSync(TD, { recursive: true })
for (const d of ['规划', '需求', '验收', '资源日历', '项目配置', '现状包', 'template']) fs.mkdirSync(path.join(TD, d), { recursive: true })

const DAY = 86400000
const agoIso = (days) => new Date(Date.now() - days * DAY).toISOString()

function card(id, opts) {
  const fm = ['---', `id: ${id}`, `标题: ${opts.title || id}`, `项目: ${opts.project || 'demo'}`, `状态: ${opts.status || '待办'}`]
  if (opts.priority) fm.push(`优先级: ${opts.priority}`)
  if (opts.created !== null) fm.push(`创建: '${opts.created || agoIso(1)}'`)
  if (opts.updated !== null) fm.push(`更新: '${opts.updated || agoIso(1)}'`)
  if (opts.reject) fm.push(`驳回理由: ${opts.reject}`)
  fm.push('---', '', opts.body || '正文')
  fs.writeFileSync(path.join(TD, id + '.md'), fm.join('\n'), 'utf8')
}

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))

  // ── 11 张卡（+1 张别的项目） ─────────────────────────────────────────
  card('c-cand-high', { title: '高优先候选', priority: '高', updated: agoIso(2), created: agoIso(5),
    body: '做点什么。\n\n- cmd: node scripts/test/a.cjs → 0 失败\n- str: 卡片正文有 [切片:S-01]\n' })
  card('c-cand-mid', { title: '中优先候选', priority: '中', updated: agoIso(3),
    body: '正文\n- num: 同项目未结卡 ≤ 3' })
  card('c-stale', { title: '没人碰的卡', priority: '高', updated: agoIso(40), created: agoIso(40),
    body: '正文\n- cmd: node scripts/test/b.cjs' })
  card('c-nocrit', { title: '没判据的卡', priority: '中', updated: agoIso(1),
    body: '只是描述，没有判据' })
  card('c-notime', { title: '没有更新时间的卡', priority: '中', updated: null, created: null,
    body: '正文\n- cmd: node scripts/test/c.cjs' })
  card('c-dup1', { title: '重复的卡', priority: '中', updated: agoIso(1),
    body: '- cmd: node scripts/test/d.cjs' })
  card('c-dup2', { title: '重复的卡', priority: '中', updated: agoIso(1),
    body: '- cmd: node scripts/test/e.cjs' })
  card('c-rejected', { title: '被驳回但有判据的卡', priority: '高', status: '驳回', updated: agoIso(1),
    reject: '重做', body: '- file: docs/结果.md 存在' })
  card('c-done', { title: '做完了的卡', priority: '中', status: '完成', updated: agoIso(1), created: agoIso(10),
    body: '- cmd: node scripts/test/f.cjs' })
  card('c-cancel', { title: '取消了的卡', priority: '低', status: '已取消', updated: agoIso(2), created: agoIso(2),
    body: '正文' })
  card('c-new', { title: '新冒出来没判据的卡', priority: '中', updated: agoIso(1), created: agoIso(1),
    body: '正文' })
  card('other-card', { title: '别的项目的卡', project: 'other', priority: '高', updated: agoIso(1),
    body: '- cmd: node x.cjs' })

  const o = planning.getPlanningOverview('demo')
  const j = o.judge
  const cv = o.convergence

  // ── 判定器 ────────────────────────────────────────────────────────────
  check('总览 ok 且带 judge / convergence', o.ok === true && !!j && !!cv, JSON.stringify({ ok: o.ok, hasJ: !!j, hasCv: !!cv }))
  check('别的项目的卡不混进来', !j.cut.some((x) => x.id === 'other-card') && !j.candidates.some((x) => x.id === 'other-card'))
  check('未结 9 张（11 张里完成/已取消各 1）', j.total === 9, String(j.total))
  check('该砍 6 张', j.cutCount === 6, JSON.stringify(j.cut.map((x) => x.id)))
  const cutOf = (id) => (j.cut.find((x) => x.id === id) || { reasons: [] }).reasons.join('；')
  check('没人碰（>30 天）且带年龄理由', /40 天没人碰/.test(cutOf('c-stale')), cutOf('c-stale'))
  check('没判据被砍', /没有判据/.test(cutOf('c-nocrit')), cutOf('c-nocrit'))
  check('没更新时间被砍', /没有更新时间/.test(cutOf('c-notime')), cutOf('c-notime'))
  check('标题重复两边都被砍', /标题跟另一张重复/.test(cutOf('c-dup1')) && /标题跟另一张重复/.test(cutOf('c-dup2')))
  check('新冒出来没判据的被砍', /没有判据/.test(cutOf('c-new')), cutOf('c-new'))
  check('有判据的被驳回卡不进砍单', !j.cut.some((x) => x.id === 'c-rejected'))
  check('候选 3 张（候选总数 3）', j.candidateTotal === 3 && j.candidates.length === 3, JSON.stringify(j.candidates.map((x) => x.id)))
  check('候选顺序：高优先（卡得久的在前）→ 中优先',
    j.candidates.map((x) => x.id).join(',') === 'c-cand-high,c-rejected,c-cand-mid',
    j.candidates.map((x) => x.id).join(','))
  const high = j.candidates.find((x) => x.id === 'c-cand-high') || { criteria: [] }
  check('候选带判据原文（2 条：cmd + str）', high.criteria.length === 2 && /cmd:/.test(high.criteria[0]) && /str:/.test(high.criteria[1]), JSON.stringify(high.criteria))
  check('cutByReason 计数：noTime 1 / stale 1 / noCriteria 2 / duplicate 2',
    j.cutByReason.noTime === 1 && j.cutByReason.stale === 1 && j.cutByReason.noCriteria === 2 && j.cutByReason.duplicate === 2,
    JSON.stringify(j.cutByReason))
  check('拖最久第一是 40 天那张', j.oldest[0] && j.oldest[0].id === 'c-stale', JSON.stringify(j.oldest[0]))

  // ── 收敛账 ────────────────────────────────────────────────────────────
  check('收敛账窗口 7 天', cv.windowDays === 7)
  check('未结 9 / 新增 8 / 关闭 2 / 净减 -6（c-notime 没创建时间，不算新增）',
    cv.open === 9 && cv.added === 8 && cv.closed === 2 && cv.net === -6,
    JSON.stringify({ open: cv.open, added: cv.added, closed: cv.closed, net: cv.net }))
  check('回潮 1（被驳回且窗口内更新）', cv.recurrence === 1 && cv.recurrenceIds.includes('c-rejected'), JSON.stringify(cv.recurrenceIds))

  // ── 判定器进规划任务书（2026-12-17 第三刀：任务书 / MCP 带同一份判定） ──────────
  const pd = require(path.join(REPO, 'desktop', 'dist', 'shared', 'planDispatch.js'))
  const digest = pd.planJudgeDigestLines(j, cv).join('\n')
  check('任务书摘要：未结 / 该砍 / 候选 / 候选判据原文',
    /未结 9 张 · 该砍 6 张 · 候选 3 张/.test(digest)
      && /高优先候选（c-cand-high）/.test(digest)
      && /判据：- cmd: node scripts\/test\/a\.cjs/.test(digest),
    digest.slice(0, 220))
  check('任务书摘要：7 天收敛账含 净减 -6（在后退）与回潮 1',
    /收敛账（7 天）/.test(digest) && /净减 -6（在后退）/.test(digest) && /回潮 1/.test(digest),
    (digest.split('\n').find((x) => /收敛账/.test(x)) || '').slice(0, 120))
  const bookWith = pd.buildArtifactPlanTaskBook({ project: 'demo', mode: 'artifact', today: '2026-12-17', judge: j, convergence: cv })
  const bookWithout = pd.buildArtifactPlanTaskBook({ project: 'demo', mode: 'artifact', today: '2026-12-17' })
  check('规划任务书：带判定器摘要与边界句；不带 judge 时没有这一段',
    /## 判定器摘要/.test(bookWith) && /该砍的卡不得当施工对象/.test(bookWith) && !/## 判定器摘要/.test(bookWithout),
    'with=' + /## 判定器摘要/.test(bookWith) + ' without=' + /## 判定器摘要/.test(bookWithout))

  // ── 单一实现（2026-12-17 · 卡 1217 收尾）：CLI 与主进程同数；Python 只是委托 ──
  const { execFileSync } = require('child_process')
  const cli = path.join(DIST, 'checks', 'plan-judge-cli.js')
  const runCli = (args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf-8' }))
  const runPy = (script, args) => JSON.parse(execFileSync('python', [script, ...args], {
    cwd: REPO, encoding: 'utf-8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
  }))
  const cj = runCli(['judge', '--project', 'demo', '--data-dir', TMP, '--json'])
  check('★ CLI judge 与主进程判定器同数同口径',
    cj.judge.total === j.total && cj.judge.cutCount === j.cutCount && cj.judge.candidateTotal === j.candidateTotal
      && cj.convergence.open === cv.open && cj.convergence.added === cv.added
      && cj.convergence.closed === cv.closed && cj.convergence.net === cv.net,
    JSON.stringify({ cli: [cj.judge.total, cj.judge.cutCount, cj.judge.candidateTotal, cj.convergence.added, cj.convergence.closed, cj.convergence.net], main: [j.total, j.cutCount, j.candidateTotal, cv.added, cv.closed, cv.net] }))
  const cc = runCli(['converge', '--project', 'demo', '--days', '7', '--data-dir', TMP, '--json'])
  const ccv = (cc.projects || [])[0] ? cc.projects[0].convergence : {}
  check('★ CLI converge 与主进程收敛账同数',
    ccv.open === cv.open && ccv.added === cv.added
      && ccv.closed === cv.closed && ccv.net === cv.net,
    JSON.stringify(ccv))
  const pj = runPy('scripts/plan.py', ['demo', '--data-dir', TMP, '--json'])
  check('★★ python scripts/plan.py 走同一份 TS 判定器（不是第二套实现）',
    pj.judge.total === j.total && pj.judge.cutCount === j.cutCount && pj.convergence.closed === cv.closed,
    JSON.stringify({ py: pj.judge.total, cut: pj.judge.cutCount, main: j.total, mainCut: j.cutCount }))
  const pc = runPy('scripts/converge.py', ['--project', 'demo', '--days', '7', '--data-dir', TMP, '--json'])
  check('★★ python scripts/converge.py 走同一份 TS 收敛账',
    pc.projects.length === 1 && pc.projects[0].convergence.open === cv.open && pc.projects[0].convergence.net === cv.net,
    JSON.stringify(pc.projects))

  // 第二夹具：`项目` 的两种真身写法（`[demo]` 与多行列表）—— 旧 plan.py 只认整字段相等，漏了这两张。
  const TMP2 = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-judge-list-'))
  const TD2 = path.join(TMP2, 'task-data')
  fs.mkdirSync(TD2, { recursive: true })
  fs.writeFileSync(path.join(TD2, 'p-array.md'), [
    '---', 'id: p-array', '标题: 单行数组项目', '项目: [demo]', '状态: 待办', '优先级: 高',
    `创建: '${agoIso(2)}'`, `更新: '${agoIso(2)}'`, '---', '', '- cmd: node a.cjs',
  ].join('\n'), 'utf8')
  fs.writeFileSync(path.join(TD2, 'p-list.md'), [
    '---', 'id: p-list', '标题: 多行列表项目', '项目:', '  - demo', '状态: 待办', '优先级: 中',
    `创建: '${agoIso(2)}'`, `更新: '${agoIso(2)}'`, '---', '', '正文',
  ].join('\n'), 'utf8')
  fs.writeFileSync(path.join(TD2, '_template.md'), '---\nid: tpl\n标题: 模板\n项目: demo\n状态: 待办\n---\n', 'utf8')
  const lj = runCli(['judge', '--project', 'demo', '--data-dir', TMP2, '--json'])
  const lp = runPy('scripts/plan.py', ['demo', '--data-dir', TMP2, '--json'])
  check('★★ 两种“项目列表”写法都读得到（旧 108 的真因：整字段相等漏 2 张）',
    lj.judge.total === 2 && lp.judge.total === 2,
    JSON.stringify({ cli: lj.judge.total, py: lp.judge.total }))
  data.setDataDir(TMP2)
  const o2 = planning.getPlanningOverview('demo')
  check('★ 主进程判定器在第二夹具上也同数（2 张；_template 不算）', o2.judge.total === 2, String(o2.judge.total))
  try { fs.rmSync(TMP2, { recursive: true, force: true }) } catch {}
} catch (e) {
  fail++
  failures.push('exception: ' + (e && e.stack || e))
  console.log('FAIL  exception →', e && e.stack || e)
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}

console.log(`\n${pass} / ${pass + fail} 通过` + (fail ? `，${fail} 失败` : ''))
if (fail) { console.log(failures.join('\n')); process.exit(1) }
process.exit(0)
