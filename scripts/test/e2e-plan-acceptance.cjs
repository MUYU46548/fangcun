#!/usr/bin/env node
/**
 * 规划产物 · 成品验收闸（2026-12-13）
 *
 * 由来：用户评审指出“规划只证明我写过这句话，不证明东西做出来了”。
 * 这一刀只加一道硬闸：
 *   · 规划文档必须有 `## 成品验收`；
 *   · 至少 3 条机检行为 + 2 条人检（截图/录屏/人工勾选）；
 *   · 缺了不许批准；源码 `str:` 不能冒充成品验收。
 *
 * 运行：node scripts/test/e2e-plan-acceptance.cjs（先 cd desktop && npm run build）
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-accept-'))
fs.mkdirSync(path.join(TMP, 'task-data', '规划'), { recursive: true })

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))
  const file = path.join(TMP, 'task-data', '规划', 'demo.md')
  // 2026-12-15（卡 72c9db7d）：批准闸现在要求需求文件就绪 —— 夹具补 two 份七节需求。
  const REQ_DIR = path.join(TMP, 'task-data', '需求')
  fs.mkdirSync(REQ_DIR, { recursive: true })
  const writeReq = (id) => fs.writeFileSync(path.join(REQ_DIR, id + '.md'), [
    '# 需求 · ' + id, '',
    '## 成功标准', '- 用户看一眼说好', '',
    '## 最小成品', '- 能打开', '',
    '## 机检', '- 一条机检', '',
    '## 人检', '- 截图', '',
    '## 不做', '- 不做第二套', '',
    '## 未决问题', '- Q-001 · 入口放哪 · 来源：用户原话 · 状态：待答', '',
    '## 来源', '- 用户原话', '',
  ].join('\n'), 'utf8')
  writeReq('demo')
  writeReq('demo2')

  const write = (body) => fs.writeFileSync(file, body, 'utf8')

  write('# demo\n\n## 目标\n演示\n\n## 范围\n演示\n')
  const no = planning.approvePlanningArtifact('demo')
  check('没有“成品验收” → 拒绝批准', no.ok === false && /成品验收/.test(no.error || ''), JSON.stringify(no))

  write([
    '# demo',
    '',
    '## 成品验收',
    '- 产物：可启动的 demo.exe',
    '- 机检：启动后 10 秒内进主菜单',
    '- 机检：固定种子跑通“修路 → 建房 → 存档读回”',
    '- 机检：读回后建筑/道路数量一致',
    '- 人检：截图看地图是否可读',
    '- 人检：录屏看画面是否崩坏',
    '',
    '## 目标',
    '演示',
    '',
    '## 工作分解',
    '- Q-001 · 先把启动跑通',
  ].join('\n'))
  const ok = planning.approvePlanningArtifact('demo')
  check('3 条机检 + 2 条人检 → 允许批准', ok.ok === true, JSON.stringify(ok))

  const ov = planning.getPlanningOverview('demo')
  check('批准后 productAcceptance.ok 且 approved',
    ov.plan.approved === true && ov.plan.productAcceptance && ov.plan.productAcceptance.ok === true,
    JSON.stringify({ approved: ov.plan.approved, pa: ov.plan.productAcceptance }))

  // 负例：机检够、人检只有 1 条 → 仍拒
  const file2 = path.join(TMP, 'task-data', '规划', 'demo2.md')
  fs.writeFileSync(file2, [
    '# demo2',
    '',
    '## 成品验收',
    '- 产物：demo2.exe',
    '- 机检：启动',
    '- 机检：核心闭环',
    '- 机检：存档读回',
    '- 人检：截图',
    '',
    '## 目标',
    '演示',
  ].join('\n'), 'utf8')
  const badHuman = planning.approvePlanningArtifact('demo2')
  check('人检少于 2 条 → 拒绝批准', badHuman.ok === false && /人检/.test(badHuman.error || ''), JSON.stringify(badHuman))

  // 2026-12-15（卡 72c9db7d）：没有需求文件 → 不许批准（判据悬空时的批准是假确定性）。
  const file3 = path.join(TMP, 'task-data', '规划', 'demo3.md')
  fs.writeFileSync(file3, [
    '# demo3', '',
    '## 成品验收', '- 产物：可启动的 demo3.exe', '- 机检：启动', '- 机检：核心闭环', '- 机检：存档读回',
    '- 人检：截图', '- 人检：录屏', '', '## 目标', '演示', '',
  ].join('\n'), 'utf8')
  const noReq = planning.approvePlanningArtifact('demo3')
  check('没有需求文件 → 拒绝批准（先写需求入口）', noReq.ok === false && /需求/.test(noReq.error || ''), JSON.stringify(noReq))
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
