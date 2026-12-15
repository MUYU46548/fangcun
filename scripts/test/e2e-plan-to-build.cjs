#!/usr/bin/env node
/**
 * 规划 → 施工：批准后的“当前施工卡”（2026-12-15 · 卡 7703adbd / 27d2327f）
 *
 * 2026-12-15 追加（用户拍板）：没有交付物切片不许立卡；施工卡从第一片
 * 未验的切片长出来，正文带 `[切片:S-xx]`，验收页靠它把卡挂回切片。
 *
 * 断言：
 *   · 没批准 / 没切片 → 拒绝（不拿空话建卡）；
 *   · 批准 + 有切片 → 真建一张“待办”卡，正文带来源标记、切片标记、判据、不做；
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

const SLICE = [
  '### S-01 · 启动与存档读回',
  '- 用户能做什么 / 看到什么：打开 demo.exe，进主菜单并读回存档',
  '- 需求：Q-001 · 入口放哪',
  '- 状态：未做',
  '- 机检：启动后 10 秒内进主菜单',
  '- 机检：固定种子跑通“修路 → 建房 → 存档读回”',
  '- 人检：截图看地图是否可读',
  '- 人检：录屏看画面是否崩坏',
  '- 活动：',
  '  - 先把启动跑通',
  '  - 再补存档读回',
].join('\n')

const RISK = [
  '### R-01 · 依赖库缺失',
  '- 依据：现状包记录依赖未装',
  '- 传导路径：依赖缺失 → 启动失败 → 挡住 S-01',
  '- 先处理：是',
].join('\n')

const PLAN_BODY = (opts = {}) => [
  '# demo',
  '',
  opts.approvedMark ? '> 批准：2026-12-15 10:00' : '',
  '',
  '## 目标',
  '演示',
  '',
  '## 交付物切片',
  opts.slices === undefined ? SLICE : opts.slices,
  '',
  '## 风险与依赖',
  opts.risks === undefined ? RISK : opts.risks,
  '',
  '## 不做',
  '- 不做多人联机',
  '',
  '## 下一步',
  opts.next || '- 先把启动跑通\n- 再补存档读回',
  '',
].filter((x) => x !== '' || true).join('\n')

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))
  const planFile = path.join(PLAN_DIR, 'demo.md')

  // ── ① 没批准：不许建卡（计划还没定） ─────────────────────────────
  fs.writeFileSync(planFile, PLAN_BODY(), 'utf8')
  const noApprove = planning.createCurrentTask('demo')
  check('没批准 → 拒绝建施工卡', noApprove.ok === false && /批准/.test(noApprove.error || ''), JSON.stringify(noApprove))

  // ── ② 批准 + 有切片：建出一张卡 ─────────────────────────────
  const ap = planning.approvePlanningArtifact('demo')
  check('切片 + 风险齐全 → 允许批准', ap.ok === true, JSON.stringify(ap))
  const made = planning.createCurrentTask('demo')
  check('批准后能建当前施工卡', made.ok === true && !!made.id, JSON.stringify(made))

  const tasks = data.loadTasks('active')
  const hit = tasks.find((t) => String(t.id) === String(made.id))
  check('卡真的落了盘（按 id 读得到）', !!hit, made.id || '(没有 id)')
  const body = hit ? String(hit.body || '') : ''
  const fm = hit ? hit.fm : {}
  check('卡状态是“待办”', String(fm.status || '') === '待办', String(fm.status || ''))
  check('卡挂在 demo 项目上', String(fm.project || '') === 'demo', String(fm.project || ''))
  check('卡标题取自第一片交付物切片', /S-01/.test(String(fm.title || made.title || '')) && /启动与存档读回/.test(String(fm.title || made.title || '')),
    String(fm.title || made.title || ''))
  check('正文带来源标记（方寸靠它认当前施工卡）', body.indexOf('[规划产物:demo]') >= 0)
  check('正文带切片标记（验收页靠它挂回切片）', body.indexOf('[切片:S-01]') >= 0)
  check('正文指向规划产物路径', body.indexOf('task-data/规划/demo.md') >= 0)
  check('正文有“判据”，且带切片里的机检 / 人检行',
    /## 判据/.test(body) && /机检：.*启动/.test(body) && /人检：.*截图/.test(body))
  check('正文有“不做什么”，且带排除项', /## 不做什么/.test(body) && /多人联机/.test(body))
  check('正文有“这一刀只做什么”并带切片活动', /## 这一刀只做什么/.test(body) && /再补存档读回/.test(body))

  // ── ③ 只许一张：再点一次原样返回，不建第二张 ─────────────────────
  const again = planning.createCurrentTask('demo')
  check('再点一次 → 复用同一张（existed）', again.ok === true && again.existed === true && again.id === made.id, JSON.stringify(again))
  const marked = data.loadTasks('active').filter((t) => String(t.body || '').indexOf('[规划产物:demo]') >= 0)
  check('项目级当前施工卡仍然只有 1 张', marked.length === 1, String(marked.length))
  const cur = planning.readCurrentBuild('demo')
  check('readCurrentBuild 认得出这张卡', cur.exists === true && cur.id === made.id, JSON.stringify(cur))

  // ── ④ 批准了但没有切片：拒绝，不拿空话建卡 ───────────────────────
  const plan2 = path.join(PLAN_DIR, 'demo2.md')
  fs.writeFileSync(plan2, PLAN_BODY({ approvedMark: true, slices: '' }), 'utf8')
  const noSlices = planning.createCurrentTask('demo2')
  check('没有交付物切片 → 拒绝建卡并说清原因',
    noSlices.ok === false && /切片/.test(noSlices.error || ''), JSON.stringify(noSlices))
  const empty = planning.readCurrentBuild('demo2')
  check('拒绝后没有凭空冒出施工卡', empty.exists === false, JSON.stringify(empty))

  // ── ⑤ 第三个项目：第一次建、第二次复用 ──────────────────────────
  const plan3 = path.join(PLAN_DIR, 'demo3.md')
  fs.writeFileSync(plan3, PLAN_BODY(), 'utf8')
  const ap3 = planning.approvePlanningArtifact('demo3')
  check('demo3 允许批准', ap3.ok === true, JSON.stringify(ap3))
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
