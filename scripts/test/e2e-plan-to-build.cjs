#!/usr/bin/env node
/**
 * 规划 → 施工：批准后的“当前施工卡”（2026-12-15 · 卡 7703adbd）
 *
 * 由来：卡 `规划后施工交接批准计划后必须生成当前施工-9325211a` 记着用户原话
 * “方寸从没跑过规划后施工的阶段，到这里已经空白了，我不知道干什么”。
 * 规划产物做好了，但批准完只剩一行“已批准” —— 执行链断在这里。
 *
 * 这一刀只加一格，不加新流程：
 *   规划产物“## 下一步”→（点“建当前施工卡”）→ 一张带来源标记的任务卡。
 *
 * 断言：
 *   · 没批准 / 没下一步 → 拒绝（不拿空话建卡）；
 *   · 批准 + 有下一步 → 真建一张“待办”卡，正文带来源标记、判据、不做什么；
 *   · 同一项目只许一张：再点 → 原样返回那张，不建第二张；
 *   · 卡文件真落盘、能按标记被认回来。
 *
 * 运行：node scripts/test/e2e-plan-to-build.cjs（先 cd desktop && npm run build）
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-to-build-'))
const PLAN_DIR = path.join(TMP, 'task-data', '规划')
fs.mkdirSync(PLAN_DIR, { recursive: true })
// 2026-12-15（卡 72c9db7d）：批准现在要求需求文件就绪 —— 夹具补三份七节需求。
const REQ_DIR = path.join(TMP, 'task-data', '需求')
fs.mkdirSync(REQ_DIR, { recursive: true })
for (const id of ['demo', 'demo2', 'demo3']) {
  fs.writeFileSync(path.join(REQ_DIR, id + '.md'), [
    '# 需求 · ' + id, '',
    '## 成功标准', '- 用户看一眼说好', '',
    '## 最小成品', '- 能打开', '',
    '## 机检', '- 一条机检', '',
    '## 人检', '- 截图', '',
    '## 不做', '- 不做第二套', '',
    '## 未决问题', '- Q-001 · 入口放哪 · 来源：用户原话 · 状态：待答', '',
    '## 来源', '- 用户原话', '',
  ].join('\n'), 'utf8')
}

const PLAN_BODY = (nextSection) => [
  '# demo',
  '',
  '## 成品验收',
  '- 产物：可启动的 demo.exe',
  '- 机检：启动后 10 秒内进主菜单',
  '- 机检：固定种子跑通“修路 → 建房 → 存档读回”',
  '- 机检：读回后建筑 / 道路数量一致',
  '- 人检：截图看地图是否可读',
  '- 人检：录屏看画面是否崩坏',
  '- 不做：不做多人联机',
  '',
  '## 目标',
  '演示',
  '',
  '## 工作分解',
  '- Q-001 · 先做启动与存档读回这一片',
  '',
  '## 下一步',
  '',
  ...nextSection,
  '',
].join('\n')

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))
  const planFile = path.join(PLAN_DIR, 'demo.md')

  // ── ① 没批准：不许建卡（计划还没定） ─────────────────────────────
  fs.writeFileSync(planFile, PLAN_BODY(['- 先把启动跑通', '- 再补存档读回']), 'utf8')
  const noApprove = planning.createCurrentTask('demo')
  check('没批准 → 拒绝建施工卡', noApprove.ok === false && /批准/.test(noApprove.error || ''), JSON.stringify(noApprove))

  // ── ② 批准 + 有下一步：建出一张卡 ─────────────────────────────
  const ap = planning.approvePlanningArtifact('demo')
  check('成品验收齐全 → 允许批准', ap.ok === true, JSON.stringify(ap))
  const made = planning.createCurrentTask('demo')
  check('批准后能建当前施工卡', made.ok === true && !!made.id, JSON.stringify(made))

  const tasks = data.loadTasks('active')
  const hit = tasks.find((t) => String(t.id) === String(made.id))
  check('卡真的落了盘（按 id 读得到）', !!hit, made.id || '(没有 id)')
  const body = hit ? String(hit.body || '') : ''
  const fm = hit ? hit.fm : {}
  check('卡状态是“待办”', String(fm.status || '') === '待办', String(fm.status || ''))
  check('卡挂在 demo 项目上', String(fm.project || '') === 'demo', String(fm.project || ''))
  check('卡标题取自下一步第一条', /启动跑通/.test(String(fm.title || made.title || '')), String(fm.title || made.title || ''))
  check('正文带来源标记（方寸靠它认当前施工卡）', body.indexOf('[规划产物:demo]') >= 0)
  check('正文指向规划产物路径', body.indexOf('task-data/规划/demo.md') >= 0)
  check('正文有“判据”，且带成品验收里的机检行', /## 判据/.test(body) && /机检：.*启动/.test(body))
  check('正文有“不做什么”，且带排除项', /## 不做什么/.test(body) && /多人联机/.test(body))
  check('正文有“这一刀只做什么”并列了下一步', /## 这一刀只做什么/.test(body) && /再补存档读回/.test(body))

  // ── ③ 只许一张：再点一次原样返回，不建第二张 ─────────────────────
  const again = planning.createCurrentTask('demo')
  check('再点一次 → 复用同一张（existed）', again.ok === true && again.existed === true && again.id === made.id, JSON.stringify(again))
  const marked = data.loadTasks('active').filter((t) => String(t.body || '').indexOf('[规划产物:demo]') >= 0)
  check('项目级当前施工卡仍然只有 1 张', marked.length === 1, String(marked.length))
  const cur = planning.readCurrentBuild('demo')
  check('readCurrentBuild 认得出这张卡', cur.exists === true && cur.id === made.id, JSON.stringify(cur))

  // ── ④ 批准了但没写下一步：拒绝，不拿空话建卡 ───────────────────
  const plan2 = path.join(PLAN_DIR, 'demo2.md')
  fs.writeFileSync(plan2, PLAN_BODY([]), 'utf8')
  const ap2 = planning.approvePlanningArtifact('demo2')
  check('demo2 成品验收齐全 → 允许批准', ap2.ok === true, JSON.stringify(ap2))
  const noSteps = planning.createCurrentTask('demo2')
  check('没有“## 下一步”→ 拒绝建卡并说清原因', noSteps.ok === false && /下一步/.test(noSteps.error || ''), JSON.stringify(noSteps))
  const empty = planning.readCurrentBuild('demo2')
  check('拒绝后没有凭空冒出施工卡', empty.exists === false, JSON.stringify(empty))

  // ── ⑤ 已有未结卡时，批准后会再建一张吗？（换项目验一次干净路径） ──
  const plan3 = path.join(PLAN_DIR, 'demo3.md')
  fs.writeFileSync(plan3, PLAN_BODY(['- 只做一件事']), 'utf8')
  planning.approvePlanningArtifact('demo3')
  const one = planning.createCurrentTask('demo3')
  const two = planning.createCurrentTask('demo3')
  check('第三个项目：第一次建、第二次复用', one.ok === true && one.existed === false && two.existed === true && one.id === two.id, JSON.stringify({ one, two }))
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
