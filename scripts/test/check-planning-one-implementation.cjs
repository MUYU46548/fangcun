/**
 * 规划「只剩一套实现」完工检查（2026-12-13）
 *
 * 由来：用户 2026-12-13 仍说“还是有两种按钮，点进去是两种不同的东西”；
 * 施工简报第 2 步第 1 行要求：入口不删，但规划实现只能有一套，按钮只准复用现有组件。
 *
 * 这条守卫只查不改：
 *   ① 全仓只有一个 `PlanDispatchDialog`、一个 `sendPlanDispatch`；
 *   ② 规划视图不许自己直发（`dispatchToDsh` / `context:dispatchDsh`），只能 emit `dispatch-plan`；
 *   ③ 旧直发函数（`newPlanPrompt` / `dispatchPlanArtifact`）不许回来；
 *   ④ `confirmed: true` 只许出现在 `sendPlanDispatch`（它本身就是确认弹窗）；
 *   ⑤ 规划页动作按钮必须用共享 `Button`；裸 `<button>` 只允许页签 / 选项 / 卡片。
 *
 * 运行：node scripts/test/check-planning-one-implementation.cjs
 */
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8')
const app = read('desktop/src/renderer/App.vue')
// 2026-12-23（旧规划链物理退场）：旧 PlanningView.vue / PlanningControlConsole.vue 已删除；
// 守卫改为先断言文件不存在，再只扫新规划页（PlanningHomeView）。
const oldPlanningViewPath = path.join(repo, 'desktop/src/renderer/views/PlanningView.vue')
const oldConsolePath = path.join(repo, 'desktop/src/renderer/components/planning/PlanningControlConsole.vue')
const pv = ''
const phv = read('desktop/src/renderer/views/PlanningHomeView.vue')
const oldDialogPath = path.join(repo, 'desktop/src/renderer/components/PlanDispatchDialog.vue')
const dlg = fs.existsSync(oldDialogPath) ? read('desktop/src/renderer/components/PlanDispatchDialog.vue') : ''
const planPy = read('scripts/plan.py')
const convergePy = read('scripts/converge.py')
const judgeCli = read('desktop/src/main/checks/plan-judge-cli.ts')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}
function n(re, text) { return (text.match(re) || []).length }

/** 纯扫描：反向样例也能复用同一口径。 */
function scan({ appText, pvText, phvText }) {
  const views = pvText + '\n' + phvText
  const bareLines = (pvText + '\n' + phvText).split('\n').filter((line) => line.includes('<button')
    && !/role="tab"|plp-task-tab|plp-deck|plp-opt/.test(line))
  return {
    dialogUses: n(/<PlanDispatchDialog\b/g, appText),
    sendDefs: n(/async function sendPlanDispatch\b/g, appText),
    direct: n(/dispatchToDsh|context:dispatchDsh|sendPlanDispatch/g, views),
    oldFuncs: n(/newPlanPrompt|dispatchPlanArtifact/g, appText + '\n' + views),
    bridge: n(/async function dispatchNewPlanning\b/g, appText),
    emits: n(/emit\('dispatch-plan'/g, views),
    confirmed: n(/confirmed:\s*true/g, appText),
    bareButtons: bareLines.length,
    buttonComponents: n(/<Button\b/g, phvText),
    toolButtons: n(/size="tool"/g, phvText),
    smButtons: n(/size="sm"/g, phvText),
  }
}

const actual = scan({ appText: app, pvText: pv, phvText: phv })
console.log('== 规划单实现守卫 ==')
console.log(`  PlanDispatchDialog 使用 ${actual.dialogUses} 处 · sendPlanDispatch 定义 ${actual.sendDefs} 处`)
console.log(`  规划视图直发 ${actual.direct} 处 · 旧直发函数 ${actual.oldFuncs} 处 · 桥 ${actual.bridge} 处`)
console.log(`  规划视图 emit('dispatch-plan') ${actual.emits} 处 · confirmed:true ${actual.confirmed} 处`)
console.log(`  规划页动作 Button ${actual.buttonComponents} 个 · 动作裸 button ${actual.bareButtons} 个`)
console.log('')

check('★★ 旧 PlanningView.vue 已物理删除（旧 9 页签 / 旧直发不再有文件）', !fs.existsSync(oldPlanningViewPath), oldPlanningViewPath)
check('★★ 旧 PlanningControlConsole.vue 已物理删除（旧 v0.2 控制台不回来）', !fs.existsSync(oldConsolePath), oldConsolePath)
check('★★ 旧 PlanDispatchDialog 已物理删除且 App 不再挂它', !fs.existsSync(oldDialogPath) && actual.dialogUses === 0, `file=${fs.existsSync(oldDialogPath)} uses=${actual.dialogUses}`)
check('★★ 旧 sendPlanDispatch 已删除（项目规划走规划答卷；需求页“就此出卷”仍走 chat）', actual.sendDefs === 0, String(actual.sendDefs))
check('★★ 规划视图不许自己直发（PlanningHomeView 只 emit plan-chat）', actual.direct === 0, String(actual.direct))
check('★★ 旧直发函数没有回来（newPlanPrompt / dispatchPlanArtifact）', actual.oldFuncs === 0, String(actual.oldFuncs))
check('★ 旧规划页入口桥 dispatchNewPlanning 已物理移除', actual.bridge === 0, String(actual.bridge))
check('★ 新规划页的项目规划入口是“开规划”答卷（旧 data-planning-chat-start 已删）',
  /data-plan-ask/.test(phv) && !/data-planning-chat-start/.test(phv), '')
check('★★ 渲染层不再直传 confirmed:true（旧弹窗退场；花钱确认统一走 dispatchToDsh 的 costAsk）', actual.confirmed === 0, String(actual.confirmed))
check('★★ 规划页动作按钮全部用共享 Button，没有新的裸按钮', actual.bareButtons === 0, String(actual.bareButtons))
check('★★ 规划页动作按钮用 tool 档（28px，与老 .pri/.ghost 零像素差）', actual.toolButtons > 0 && actual.smButtons === 0,
  `tool=${actual.toolButtons} sm=${actual.smButtons}`)

// 2026-12-17（卡 1217 收尾）：判定器 / 收敛账只有一份实现 —— TS 判定器；Python 只读脚本只委托。
check('★★ 判定器 / 收敛账只剩一份实现：Python 只委托 plan-judge-cli.cjs',
  /plan-judge-cli\.cjs/.test(planPy) && /plan-judge-cli\.cjs/.test(convergePy))
check('★★ Python 不再自己解析 frontmatter / 自己算判定（无 fm()/parse_time()/CRIT 正则）',
  !/def\s+fm\s*\(|def\s+parse_time\s*\(|CRIT\s*=\s*re\.compile/.test(planPy + '\n' + convergePy))
check('★ 判定器 CLI 不另写口径，只调 getPlanningDigest（主进程同一份）',
  /getPlanningDigest/.test(judgeCli)
    && !/normalizePlanTitle|titleCount|staleDays\s*=|cutByReason\s*=\{/.test(judgeCli))
check('反向样例：Python 自己再写一套解析会被抓',
  /def\s+fm\s*\(/.test('def fm(text):\n    pass') && !/plan-judge-cli\.cjs/.test('import re'))

// 反向样例：出现第二套实现 / 直发 / 裸动作按钮时，必须变红。
const bad = scan({
  appText: [
    '<PlanDispatchDialog />', '<PlanDispatchDialog />',
    'async function sendPlanDispatch() {}', 'async function sendPlanDispatch() {}',
    'async function dispatchNewPlanning() {}',
    'const x = dispatchToDsh(a, b)',
    'const y = { confirmed: true }',
  ].join('\n'),
  pvText: '<button class="x" @click="run">直发</button>\nconst x = dispatchToDsh(a, b)',
  phvText: '',
})
check('反向样例：第二套弹窗 / 第二个 sendPlanDispatch / 直发都会被抓',
  bad.dialogUses > 1 && bad.sendDefs > 1 && bad.direct > 0, JSON.stringify(bad))
check('反向样例：动作裸 button 会被抓', bad.bareButtons > 0, String(bad.bareButtons))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
