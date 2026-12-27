#!/usr/bin/env node
/**
 * 规划硬证据包（2026-12-05 · 抄 WorkBuddy 规划入口第 2 刀）
 *
 * 钉四件：
 *  ① 未完成卡按「进行中 > 待验收 > 待办」带（完成/取消/别的项目都不算）；
 *  ② 被驳回的卡带**驳回理由**（防止再提同样方案）；
 *  ③ 基线从 memory/claims 的 `产物: path=… sha256=…` 来；
 *  ④ **不把日志「下一步」当证据**（暮雨 12-05 校正）：证据包不出现「## 下一步」。
 *  ⑤ 2026-12-20：日志标题/正文节选不再抄进硬证据包（用户：标题几乎全是无效信息）；
 *     日志只列 id 的地方在上下文包（`fangcun_log` 读正文）。
 *
 * 运行：node scripts/test/e2e-plan-evidence.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const ART = path.join(DIST, 'main', 'services', 'planEvidence.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 规划硬证据包 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-evidence-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
const CLAIMS = path.join(DATA, 'memory', 'claims')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash'), CLAIMS]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'members: []\nprojects:\n  - id: demo\n    name: 演示\nreleased: []\n', 'utf-8')

function card(id, status, extra = '', project = 'demo') {
  return ['---', `id: ${id}`, `标题: 夹具 ${id}`, `项目: [${project}]`, `状态: ${status}`,
    '创建: 2026-01-01T00:00:00.000Z', '更新: 2026-12-05T00:00:00.000Z', ...extra, '---', '', '## 方案', '- [ ] x', ''].join('\n')
}
fs.writeFileSync(path.join(TD, 'doing.md'), card('doing', '进行中'), 'utf-8')
fs.writeFileSync(path.join(TD, 'todo.md'), card('todo', '待办'), 'utf-8')
fs.writeFileSync(path.join(TD, 'reject.md'), card('reject', '驳回', ['驳回理由: 方向错，不该重做地图，先补输入']), 'utf-8')
fs.writeFileSync(path.join(TD, 'done.md'), card('done', '完成'), 'utf-8')
fs.writeFileSync(path.join(TD, 'other.md'), card('other', '进行中', '', 'other'), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-base.md'), [
  '---', 'id: mem-base', '项目: demo', '状态: 有效', '---', '', '## 记忆', '', '基线', '', '## 证据', '',
  '产物: path=build/baseline/world.png sha256=' + 'a'.repeat(64), '',
].join('\n'), 'utf-8')

// 教训（P25）：本项目 4 条（只取 ≤3）+ 别的项目 1 条 + 一条纪律（不算教训）
function claim(id, type, project, text) {
  return [
    '---', `id: ${id}`, `类型: ${type}`, `项目: ${project}`, '状态: 有效',
    '可信度: 0.8', '重要度: 4', '时间: 2026-12-01T10:00:00+08:00', '---', '',
    '## 记忆', '', text, '', '## 证据', '', '测试夹具。', '',
  ].join('\n')
}
for (let i = 1; i <= 4; i++) {
  fs.writeFileSync(path.join(CLAIMS, `mem-lesson-${i}.md`), claim(`mem-lesson-${i}`, '教训', 'demo', `本项目教训 ${i}`), 'utf-8')
}
fs.writeFileSync(path.join(CLAIMS, 'mem-lesson-other.md'), claim('mem-lesson-other', '教训', 'other', '别的项目教训'), 'utf-8')
fs.writeFileSync(path.join(CLAIMS, 'mem-rule-demo.md'), claim('mem-rule-demo', '纪律', 'demo', '本项目纪律'), 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const { buildPlanEvidence } = require(ART)

const text = buildPlanEvidence('demo')
console.log('---- 证据包 ----\n' + text + '\n----------------')

check('★★ 有内容（不是空串）', text.length > 50, String(text.length))
check('★ 抬头说清"自动带、不要重新问用户要"', /自动带/.test(text) && /不要重新问用户要/.test(text))
check('★★ 未完成卡：进行中 + 待办都在', text.includes('doing') && text.includes('todo'))
check('★★ 完成卡 / 别的项目不进包', !text.includes('done') && !text.includes('other'))
check('★★ 被驳回卡带驳回理由', /reject/.test(text) && /方向错/.test(text))
check('★★ 基线从 claim 的产物行来', text.includes('build/baseline/world.png') && text.includes('aaaa'))
// 教训（P25）：本项目、只取 ≤3、不混别的项目、不把纪律当教训
const lessonBlock = text.split('## 硬证据 4')[1] || ''
const lessonLines = lessonBlock.split('\n').filter((l) => l.startsWith('- '))
check('★★ 本项目教训进包', /本项目教训/.test(text), text.slice(-300))
check('★★ 教训最多 3 条（夹具 4 条只取 3）', lessonLines.length === 3, JSON.stringify(lessonLines))
check('★★ 别的项目的教训**不许**混进来', !/别的项目教训/.test(text))
check('★ 纪律不算教训（第 ⑤ 块只收教训）', !/本项目纪律/.test(text))
check('★ 教训带 mem- id（能按 id 取证据）', /mem-lesson-\d/.test(text))
check('★★ 不出现「## 下一步」（日志下一步不是证据）', !/##\s*下一步/.test(text), text.slice(0, 200))
check('★ 空项目返回空串（不制造空标题）', buildPlanEvidence('nobody') === '', JSON.stringify(buildPlanEvidence('nobody')))

// 接线：只有 plan 派单带证据包
{
  const src = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'services', 'contextPack.ts'), 'utf-8')
  // 2026-12-22 筹划（mode: shape）不读上下文包，也不拼证据包 —— plan 派单里排除 shapeDispatch。
  // 2026-12-23 之后 qaDispatch / noProject 同样不读上下文包，也不拼证据包（2026-12-27 守卫跟上真实表达式）。
  check('★★ contextPack 只在 kind === \'plan\'（且非筹划）时拼证据包',
    /kind === 'plan' && !shapeDispatch && !qaDispatch && !noProject \? buildPlanEvidence/.test(src), '')
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
