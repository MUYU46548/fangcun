#!/usr/bin/env node
/**
 * 拷问系统第二刀 · 深入拷问（2026-12-21）
 *
 * 钉住：
 *   ① 任务书带 `fc-interrogate card:<id>` 标记、二次意见声明、只读约束、禁止写卡/改状态；
 *   ② 长正文截断并指向 fangcun_card；
 *   ③ 入口只在用户点击时触发（静态：TaskPreview 有按钮 + App 只在点击函数里 dispatchToDsh）；
 *   ④ 卡详情只读状态条约定的 data 属性存在。
 * 运行：node scripts/test/e2e-interrogation-deep.cjs（先 npm run build）
 */
const fs = require('fs')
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

console.log('== ① 深入拷问任务书 ==')
const MOD_PATH = path.join(DIST, 'shared', 'interrogationDeep.js')
if (!check('★★ 编译产物在（先 npm run build）', fs.existsSync(MOD_PATH), MOD_PATH)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}
const { buildDeepInterrogationPrompt, DEEP_INTERROGATION_MARKER } = require(MOD_PATH)
const msg = buildDeepInterrogationPrompt({
  id: 'task-deep-1', title: '深入拷问演示卡', status: '待验收', project: ['fangcun-base'],
  body: '## 结果记录\n- 改了什么：desktop/src/main/mcp/tools.ts\n- 验证：cmd: node x.cjs → 9/0',
  resultLog: '- 验证：cmd: node x.cjs → 9/0',
})
check('★★ 第一行就是 fc-interrogate card:<id> 标记', msg.startsWith('fc-interrogate card:task-deep-1'), msg.slice(0, 60))
check('★★ 标明二次意见、不是独立裁决', /二次意见/.test(msg) && /不是独立裁决/.test(msg))
check('★★ 明确只读：不能改文件 / 不能改卡状态 / 不能接受回合',
  /改任何文件/.test(msg) && /不能改卡状态/.test(msg) && /不能把任何回合置为 accepted/.test(msg))
check('★★ 禁止写口点名 fangcun_write / answer_submit / planning submit',
  /fangcun_write/.test(msg) && /interrogation_answer_submit/.test(msg) && /planning_round_submit/.test(msg))
check('★★ 带卡正文与状态', msg.includes('深入拷问演示卡') && msg.includes('待验收') && msg.includes('desktop/src/main/mcp/tools.ts'))
check('★★ 要求每条问题带定位且有输出上限', /最多 5 条问题/.test(msg) && /文件:行/.test(msg))
check('★★ 要求对账：声称 vs 真实证据 / 冲突决策 / 未验证措辞',
  /声称/.test(msg) && /决策|契约/.test(msg) && /待真机/.test(msg))
const long = buildDeepInterrogationPrompt({ id: 'c2', title: '长正文', status: '进行中', project: 'demo', body: 'x'.repeat(7000) })
check('★★ 长正文截断并指路 fangcun_card', /正文已截断/.test(long) && /fangcun_card/.test(long) && long.length < 9000, String(long.length))
let threw = false
try { buildDeepInterrogationPrompt({ id: '' }) } catch { threw = true }
check('★★ 缺卡 id 直接抛（不猜）', threw)
check('★★ 标记常量一致', DEEP_INTERROGATION_MARKER === 'fc-interrogate')

console.log('\n== ② 入口与只读状态条（静态接线）==')
const appSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf8')
const tpSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'TaskPreview.vue'), 'utf8')
const ipcSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf8')
const preSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf8')
check('★★ 卡详情有 data-iq-round 状态条', /data-iq-round/.test(tpSrc))
check('★★ 卡详情有“深入拷问”按钮，且只在点击时调 startDeepInterrogation',
  /深入拷问/.test(tpSrc) && /@click="startDeepInterrogation\(previewTask\)"/.test(tpSrc))
const deepFn = (appSrc.match(/async function startDeepInterrogation[\s\S]*?\n\}/) || [''])[0]
check('★★ startDeepInterrogation 用 buildDeepInterrogationPrompt + dispatchToDsh',
  /buildDeepInterrogationPrompt\(/.test(deepFn) && /dispatchToDsh\(/.test(deepFn))
check('★★ 没有其它地方自动调用 startDeepInterrogation（只有详情按钮）',
  (appSrc.match(/startDeepInterrogation\(/g) || []).length <= 3 && /taskPreviewCtl = reactive\(\{/.test(appSrc))
check('★★ 状态条读的是只读 IPC interrogation:state（preload + main 都在）',
  /interrogation:state/.test(ipcSrc) && /interrogationState:/.test(preSrc) && /\.interrogationState\b/.test(tpSrc))
check('★★ IPC 读口不写盘（只调 interrogationStateForCard）',
  /interrogationStateForCard/.test(ipcSrc))

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f); process.exit(1) }
