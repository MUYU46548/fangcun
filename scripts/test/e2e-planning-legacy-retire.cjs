#!/usr/bin/env node
/**
 * 旧规划审批链退场闸（2026-12-19）
 *
 * 项目一旦有新的 PlanningSession，旧规划审批链 / 旧 roundQa 的写入口必须拒绝：
 * save / approve / reject / withdraw / approveSoft / createCurrentTask 全部返回退场错误，
 * 旧文档内容原样不动；没有新会话的项目旧行为不受影响。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-legacy-retire.cjs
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-planning-legacy-retire-'))
const TASK = path.join(TMP, 'task-data')
fs.mkdirSync(path.join(TASK, '规划'), { recursive: true })
fs.mkdirSync(path.join(TASK, '规划会话'), { recursive: true })
fs.mkdirSync(path.join(TASK, '现状包'), { recursive: true })
const oldPlan = '# demo 规划\n\n## 目标\n把旧链退掉\n\n## 交付物切片\n### S-01 · 旧切片\n- 用户能做什么 / 看到什么：旧页面\n'
fs.writeFileSync(path.join(TASK, '规划', 'demo.md'), oldPlan, 'utf8')
fs.writeFileSync(path.join(TASK, '现状包', 'demo.soft.json'), JSON.stringify({ reviewed: false, merged: false, questions: [] }), 'utf8')
fs.writeFileSync(path.join(TASK, '规划会话', 'demo.json'), '{"project":"demo"}\n', 'utf8')

function retired(result) {
  return result && result.ok === false && /旧规划审批链已退场|新规划会话/.test(String(result.error || ''))
}

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))

  check('① savePlanningArtifact 被退场闸拒绝', retired(planning.savePlanningArtifact('demo', '# hacked\n')))
  check('② approvePlanningArtifact 被退场闸拒绝', retired(planning.approvePlanningArtifact('demo')))
  check('③ rejectPlanningArtifact 被退场闸拒绝', retired(planning.rejectPlanningArtifact('demo', '旧链否决')))
  check('④ withdrawPlanningApproval 被退场闸拒绝', retired(planning.withdrawPlanningApproval('demo')))
  check('⑤ createCurrentTask 被退场闸拒绝（旧链不再建施工卡）', retired(planning.createCurrentTask('demo')))
  check('⑥ approveSoftQuestions（旧 roundQa）被退场闸拒绝', retired(planning.approveSoftQuestions('demo')))
  check('⑦ 旧规划文档内容一字未动', fs.readFileSync(path.join(TASK, '规划', 'demo.md'), 'utf8') === oldPlan)
  check('⑦b 没有为 demo 建出旧链施工卡',
    !fs.readdirSync(TASK).some((name) => name.endsWith('.md') && fs.readFileSync(path.join(TASK, name), 'utf8').includes('[规划产物:demo]')))
  check('⑧ 没有新规划会话的 project 不被退场闸误拦（旧行为照旧）',
    (() => {
      const r = planning.savePlanningArtifact('nosession', 'x')
      return r.ok === false && /规划文件不存在|退场/.test(String(r.error || '')) && !/退场/.test(String(r.error || ''))
    })())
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
