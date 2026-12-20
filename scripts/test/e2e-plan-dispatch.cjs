/**
 * 规划派单两模式 + 规划备忘（2026-11-26）
 *
 * 这份测试钉的是用户三问拍板后的三条产品规则：
 *   ① 定向规划要有「规划备忘」这个家（不是任务卡，也不能塞阶段卡）；
 *   ② 全项目规划没已批准澄清卷时**先出卷**，出完停手；
 *   ③ 全项目规划的阶段**逐格提成**，不许先攒整份草案。
 *
 * 同时钉两处性能/行为修复（都是"用户报了症状、根因不在界面文案"的那一类）：
 *   · 问卷每次存草稿不许再全库扫描（`refreshDeckNotice` 里不许出现 `listDecks`）；
 *   · 问卷长文本输入不许每敲一个字重渲染整个弹窗（不许再 `v-model="editText"`）。
 *
 * 纯逻辑部分编译真身 `shared/planDispatch.ts` / `shared/planMemo.ts` 直接跑；
 * 接线部分用源码守卫（本机跑不起 Electron 时也能给出精确红）。
 *
 * 运行：node scripts/test/e2e-plan-dispatch.cjs
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { mkTmpPath } = require('./_tmp.cjs')

const ROOT = path.resolve(__dirname, '..', '..')
const DESKTOP = path.join(ROOT, 'desktop')
const OUT = mkTmpPath('fc-plan-dispatch-')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}
function read(rel) {
  const p = path.join(ROOT, rel)
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : ''
}

function build() {
  fs.mkdirSync(OUT, { recursive: true })
  const ts = path.join(DESKTOP, 'node_modules', 'typescript', 'bin', 'tsc')
  execFileSync(process.execPath, [
    ts,
    path.join(DESKTOP, 'src', 'shared', 'planDispatch.ts'),
    path.join(DESKTOP, 'src', 'shared', 'planMemo.ts'),
    '--outDir', OUT, '--module', 'commonjs', '--target', 'ES2020',
    '--strict', 'false', '--skipLibCheck',
  ], { cwd: DESKTOP, stdio: 'pipe' })
}

build()
const D = require(path.join(OUT, 'planDispatch.js'))
const M = require(path.join(OUT, 'planMemo.js'))

const TODAY = '2026-11-26'
const full = D.buildPlanTaskBook({ project: 'fangcun-base', projectName: '方寸', mode: 'full', today: TODAY })
const targeted = D.buildPlanTaskBook({
  project: 'fangcun-base', projectName: '方寸', mode: 'targeted',
  focus: '只规划记忆系统：检索质量、合并、审批体验', today: TODAY,
})

// ── ① 全项目：先出卷 + 逐格提成 ─────────────────────────────────────────
check('全项目任务书带 fc-plan 标记，mode=full', /<!-- fc-plan v1\n[\s\S]*?mode: full/.test(full))
check('全项目第一步是查澄清卷', /先查澄清卷/.test(full) && /qn_list/.test(full))
check('全项目没卷时先出卷（不落任务卡替代）', /先出卷/.test(full) && /qn_propose/.test(full) && /不要用任务卡替代/.test(full))
check('全项目出完卷立刻停手', /立刻停手/.test(full))
check('全项目有卷后逐格提成', /逐格提成/.test(full) && /stage_plan_propose/.test(full))
check('全项目明确禁止先攒整份草案', /不要先把 2–5 个阶段攒成一份草案/.test(full))
check('全项目最后把排除项/待拍板问题落一张规划备忘', /规划备忘/.test(full) && /plan-memo/.test(full))
check('全项目任务书里有日期与项目标签', full.includes('fangcun-base（方寸）') && full.includes(TODAY))

// ── ② 定向：规划备忘 + 不建阶段卡 ───────────────────────────────────────
check('定向任务书带 fc-plan 标记，mode=targeted', /<!-- fc-plan v1\n[\s\S]*?mode: targeted/.test(targeted))
check('定向任务书带 focus', /只规划记忆系统：检索质量、合并、审批体验/.test(targeted))
check('定向产物是规划备忘卡', /规划备忘/.test(targeted) && /plan-memo/.test(targeted))
check('定向不建阶段卡', /不要建阶段卡/.test(targeted))
check('定向标题格式含模式前缀与焦点', /\[规划·定向\] 方寸 · 只规划记忆系统：检索质量、合并、审批体验 · 2026-11-26/.test(targeted))
check('定向不要求澄清卷（更轻的那条路）', !/先查澄清卷/.test(targeted))
// 2026-12-05（卡 `方案拷问闸…d3b4dd11`）：任务书里不带六问，agent 每轮都会先撞闸再回头补。
check('★★ 两份规划任务书都带「方案拷问」六问',
  ['## 方案拷问', '会错条件', '更小替代', '失效条件', '谁用', '可逆'].every((k) => full.includes(k) && targeted.includes(k)))

// ── ③ 引导词校验（marker 注入 / 换行 / 超长 / 空）────────────────────────
check('引导词禁止 -->（会把注释提前闭合）', D.normalizePlanFocus('a --> b').ok === false)
check('引导词禁止换行', D.normalizePlanFocus('a\nb').ok === false)
check('引导词上限 500 字', D.normalizePlanFocus('x'.repeat(501)).ok === false)
check('引导词 500 字整放行', D.normalizePlanFocus('x'.repeat(500)).ok === true)
check('定向空引导词不许生成任务书', (() => {
  try { D.buildPlanTaskBook({ project: 'p', mode: 'targeted', focus: '   ', today: TODAY }); return false } catch { return true }
})())
check('定向坏引导词不许生成任务书（-->)', (() => {
  try { D.buildPlanTaskBook({ project: 'p', mode: 'targeted', focus: 'a --> b', today: TODAY }); return false } catch { return true }
})())
check('全项目忽略 focus（不把定向范围塞进全量单）', !/focus: 只规划/.test(full))

// ── ④ 规划备忘识别（type / 标签 / 状态 / 模式 / focus）──────────────────
const memoByType = { fm: { type: 'plan-memo', title: '[规划·定向] 方寸 · 只规划记忆系统 · 2026-11-26', tags: ['规划', '定向'] } }
const memoByTag = { fm: { title: '随便写的', tags: ['规划备忘'] } }
check('type=plan-memo 认得出来', M.isPlanMemo(memoByType) === true)
check('标签「规划备忘」也认（旧写法兜底）', M.isPlanMemo(memoByTag) === true)
check('普通卡不是备忘', M.isPlanMemo({ fm: { title: '普通卡', tags: ['ui'] } }) === false)
check('null 不抛', M.isPlanMemo(null) === false)
check('备忘状态默认待读', M.planMemoStatusOf({}) === '待读')
check('备忘状态认已采纳', M.planMemoStatusOf({ plan_memo_status: '已采纳' }) === '已采纳')
check('认不出的状态回落待读（不造第四态）', M.planMemoStatusOf({ plan_memo_status: '乱写' }) === '待读')
check('模式从标签认', M.planMemoModeOf(memoByType.fm) === '定向')
check('模式从标题认（[规划·定向] 里的 · 不会切错）', M.planMemoModeOf({ title: '[规划·定向] 方寸 · 只规划记忆系统 · 2026-11-26' }) === '定向')
check('focus 从标题三段分离出来', M.planMemoFocusOf(memoByType.fm) === '只规划记忆系统')
check('focus 认不出就给空串（不猜）', M.planMemoFocusOf({ title: '普通标题' }) === '')

// ── ⑤ 接线守卫（本机跑不起 Electron 也能精确红）─────────────────────────
const ipc = read('desktop/src/main/ipc.ts')
check('界面任务列表过滤规划备忘', /loadTasks[\s\S]{0,400}isPlanMemo/.test(ipc))
const planIpc = read('desktop/src/main/plan-ipc.ts')
check('作战计划有独立的备忘读口 plans:memos', /guardedHandle\('plans:memos'/.test(planIpc))
check('作战计划有备忘状态写口 plans:memoStatus', /guardedHandle\('plans:memoStatus'/.test(planIpc))
check('备忘状态只改 plan_memo_status（不借任务状态）', /plan_memo_status:\s*status/.test(planIpc) && !/moveStatus\(/.test(planIpc))
const planView = read('desktop/src/renderer/views/PlanView.vue')
check('作战计划页真渲染「规划备忘」段', /data-plan-memos/.test(planView) && /plansMemos/.test(planView))
check('备忘行有采纳/过期/标回待读', /setMemoStatus\(m\.id, '已采纳'\)/.test(planView) && /setMemoStatus\(m\.id, '已过期'\)/.test(planView))
const dialog = read('desktop/src/renderer/components/PlanDispatchDialog.vue')
// 2026-12-12（用户：“规划按钮还是两套不同的路径不同的实现”）：出题并入同一个弹窗。
// 2026-12-16（用户：流程不顺）：项目页与规划页都默认新主线的 asks，不再默认定向。
check('规划弹窗无预选时默认只出题（新主线），全项目/定向仍可手选',
  /const mode = ref<PlanMode>\(props\.initialMode \|\| 'asks'\)/.test(dialog))
check('★★ 规划页旧“让 DSH 出题”入口已退场：不再走旧弹窗，规划页只留“让 DSH 做规划”一个入口',
  !/async function dispatchNewPlanning\b/.test(read('desktop/src/renderer/App.vue'))
    && !/@dispatch-plan=/.test(read('desktop/src/renderer/App.vue'))
    && /data-planning-chat-start/.test(read('desktop/src/renderer/views/PlanningHomeView.vue'))
    && !/<PlanningControlConsole\b/.test(read('desktop/src/renderer/views/PlanningHomeView.vue')))
check('★★ 四个模式共用一条任务书构建（asks / targeted / full / artifact）',
  /export const PLAN_MODES = \['asks', 'targeted', 'full', 'artifact'\]/.test(read('desktop/src/shared/planDispatch.ts')))
check('★★ 出题任务书只出题：不产阶段卡',
  /buildAsksPlanTaskBook\(/.test(read('desktop/src/shared/planDispatch.ts'))
    && /不要出计划、不要产阶段卡、不要改项目代码/.test(read('desktop/src/shared/planDispatch.ts')))
// 2026-12-16（用户：流程不顺）：第一轮只写模型题，复核后再带 soft 一次出完整卷，不再先落纯规则卷。
const asksBook = read('desktop/src/shared/planDispatch.ts')
check('★★ 出题任务书不再先跑 ask.py（复核后第二轮带 --soft 一次出卷）',
  /这一轮不要先跑 `ask\.py`/.test(asksBook)
    && /"reviewed": false, "merged": false/.test(asksBook)
    && /--soft task-data\/现状包\//.test(asksBook)
    && /merged` 置 true/.test(asksBook))
// 2026-12-16（卡 ds-ed489b94）：现状包过期不刷新 → DSH 跑 11 分钟补查、引用旧状态。
// 任务书改成先无条件重跑 state-pack，并带上应用自报的安装版；不是“没有才跑”。
const asksBookFresh = D.buildPlanTaskBook({
  project: 'fangcun-base', projectName: '方寸', mode: 'asks', today: TODAY,
  appVersion: '0.10.1', appExe: 'E:\\Software\\fangcun-desktop\\方寸.exe',
})
check('★★ 出题任务书先无条件刷新现状包（不再“没有才跑”）',
  /先无条件刷新现状包/.test(asksBookFresh)
    && !/没有就先跑/.test(asksBookFresh)
    && /state-pack\.py --project fangcun-base --app-version "0\.10\.1"/.test(asksBookFresh)
    && /--app-exe/.test(asksBookFresh),
  asksBookFresh.slice(0, 500))
check('★★ 任务书带应用自报的安装版 / 可执行文件，不让 agent 猜“还没装”',
  /方寸安装版 0\.10\.1/.test(asksBookFresh) && /方寸\.exe/.test(asksBookFresh)
    && /应用自报，不要猜/.test(asksBookFresh))
const artifactBookFresh = D.buildPlanTaskBook({
  project: 'fangcun-base', projectName: '方寸', mode: 'artifact', today: TODAY, appVersion: '0.10.1',
})
check('★★ 生成规划任务书也先刷新现状包，并写明只读边界 / 停手',
  /先无条件刷新现状包/.test(artifactBookFresh)
    && /只读上面 5 份材料 \+ 刚刷新出的现状包/.test(artifactBookFresh)
    && /不要跑仓库测试/.test(artifactBookFresh)
    && /不许自己翻仓库补证据/.test(artifactBookFresh),
  artifactBookFresh.slice(0, 500))
check('★★ 生成规划任务书不把仓库回归测试数当切片主验收线',
  /不要把仓库回归测试数/.test(artifactBookFresh) && /整套测试只能算支撑证据/.test(artifactBookFresh))
// 2026-12-16（用户：流程不顺）：需求先挡在出题/生成文档之前，别等到批准才拒。
const planViewSrc = read('desktop/src/renderer/views/PlanningView.vue')
check('★★ 需求未就绪时先挡出题/生成规划（不是最后批准才拒）',
  /function requirementBlock/.test(planViewSrc)
    && /if \(!o\.requirements\.exists \|\| !o\.requirements\.ready\)/.test(planViewSrc)
    && /if \(reqBlock\)/.test(planViewSrc))
check('★★ 项目页旧“让 DSH 做规划…”入口已物理移除（规划入口只剩顶部规划页唯一入口）',
  !/ctl\.openPlanDialog\(ctl\.pvCurrent\)/.test(read('desktop/src/renderer/views/ProjectsView.vue'))
    && !/plp-legacy-plan-entry/.test(read('desktop/src/renderer/views/ProjectsView.vue'))
    && /data-planning-chat-start/.test(read('desktop/src/renderer/views/PlanningHomeView.vue'))
    && !/<PlanningView\b/.test(read('desktop/src/renderer/views/PlanningHomeView.vue'))
    && !/<PlanningControlConsole\b/.test(read('desktop/src/renderer/views/PlanningHomeView.vue')))
check('★★ 模型题复核后“下一步”能指第二轮出卷（不再直接跳到生成规划文档）',
  /o\.soft\.exists && o\.soft\.reviewed && !o\.soft\.merged/.test(planViewSrc)
    && /action: '让 DSH 出卷'/.test(planViewSrc))
check('★★ ask.py 出卷成功后才把 soft.json 标 merged（不靠模型口头说已完成）',
  /def mark_soft_merged\(/.test(read('scripts/ask.py'))
    && /mark_soft_merged\(args\.soft, stem\)/.test(read('scripts/ask.py')))
// 2026-12-16（卡 1c244cc2）：旧 soft 缺 merged 不再当已并入；artifact 派单要有本轮问答门槛。
const planDataSrc = read('desktop/src/main/data/planning.ts')
check('★★ 旧 soft.json 缺 merged 不再兼容成已并入（mergedMissing / 需补出卷）',
  /mergedMissing/.test(planDataSrc)
    && /merged: hasMerged \? obj\.merged === true : false/.test(planDataSrc)
    && !/旧 soft\.json 没有 merged 字段：按“已并入”兼容/.test(planDataSrc))
check('★★ 数据层给出本轮问答门槛 roundQa（模型题复核 / 第二轮出卷 / 问卷提交批准）',
  /export interface PlanningRoundQa/.test(planDataSrc)
    && /function evaluateRoundQa/.test(planDataSrc)
    && /roundQa/.test(planDataSrc))
const generatePlanBody = (planViewSrc.match(/function generatePlan\(\): void \{[\s\S]*?\n\}/) || [''])[0]
check('★★ 规划页 generatePlan 在派单前挡本轮问答没走完',
  /roundQaBlocked/.test(planViewSrc)
    && /const qaBlock = roundQaBlocked\.value/.test(generatePlanBody)
    && /if \(qaBlock\)/.test(generatePlanBody))
const nextStepBody = (planViewSrc.match(/const nextStep = computed\(\(\) => \{[\s\S]*?\n\}\)/) || [''])[0]
const idxApprovedNext = nextStepBody.indexOf('if (o.plan.exists && o.plan.approved)')
const idxReqNext = nextStepBody.indexOf('if (!o.requirements.exists || !o.requirements.ready)')
check('★★ nextStep 已批准 / 施工态排在需求与问卷链之前（旧问卷态不卡已批准项目）',
  idxApprovedNext >= 0 && idxReqNext > idxApprovedNext,
  'approved=' + idxApprovedNext + ' req=' + idxReqNext)
const appSrcForPlan = read('desktop/src/renderer/App.vue')
const sendPlanBody = (appSrcForPlan.match(/async function sendPlanDispatch\([\s\S]*?\n\}/) || [''])[0]
check('★★ App.sendPlanDispatch 对 artifact 模式复核本轮问答门槛',
  /payload\.mode === 'artifact'/.test(sendPlanBody)
    && /planningOverview/.test(sendPlanBody)
    && /roundQa/.test(sendPlanBody))
check('★★ 规划弹窗打开时把 roundQa.reason 传给 artifact 专用阻断',
  /planDlgArtifactPreflight/.test(appSrcForPlan)
    && /artifact-blocked-reason/.test(appSrcForPlan)
    && /roundQa/.test(appSrcForPlan))
const dialogGateSrc = read('desktop/src/renderer/components/PlanDispatchDialog.vue')
check('★★ 规划弹窗 artifact 模式显示阻断原因并禁用发送',
  /artifactBlockedReason/.test(dialogGateSrc)
    && /effectiveBlocked/.test(dialogGateSrc)
    && /mode\.value === 'artifact'/.test(dialogGateSrc))
const askPySrc = read('scripts/ask.py')
check('★★ ask.py 记下本轮卷名 mergedDeck（方寸据此认本轮已批问卷）',
  /def mark_soft_merged\(path, deck=''\)/.test(askPySrc)
    && /data\['mergedDeck'\] = str\(deck\)/.test(askPySrc)
    && /mark_soft_merged\(args\.soft, stem\)/.test(askPySrc))
// 2026-12-13（用户：“还是有两种按钮，点进去是两种不同的东西”）：生成规划文档
// 原来自己直发一单；现在必须与另外三个模式同住 shared/planDispatch + 同一张弹窗。
check('★★ 生成规划文档任务书与另外三个模式同住 shared/planDispatch',
  /buildArtifactPlanTaskBook\(/.test(read('desktop/src/shared/planDispatch.ts'))
    && /task-data\/规划\//.test(read('desktop/src/shared/planDispatch.ts')))
check('★★ 旧“生成规划文档”项目页入口已退场（规划页不再有旧弹窗第二入口）',
  !/@dispatch-plan=/.test(read('desktop/src/renderer/App.vue'))
    && !/<PlanningView\b/.test(read('desktop/src/renderer/views/PlanningHomeView.vue')))
check('★★ 规划页不再有 dispatch-artifact 第二跳',
  !/dispatch-artifact/.test(read('desktop/src/renderer/views/PlanningView.vue'))
    && !/@dispatch-artifact/.test(read('desktop/src/renderer/App.vue')))
// 2026-12-12（卡 `事故--规划页派单绕开通用确认闸…1f3f9a08`）：
// 旧判据只问"App.vue 里出现过 confirmed: true" —— 于是规划页三个按钮硬传 `{confirmed: true}`、
// 把 costAsk 整个短路时，它照样是绿的（用户已经为这一绿点真花过钱）。
// 现在改成：全仓只许**一处**，且必须落在真正的确认界面（规划弹窗的 sendPlanDispatch）里。
const appSrc = read('desktop/src/renderer/App.vue')
check('★★ 派单任务书构建前读取应用自报的安装版 / 可执行文件（不让 agent 猜）',
  /getAppVersion/.test(appSrc) && /\.appMode\?\.\(\)/.test(appSrc)
    && /appVersion,/.test(appSrc) && /appExe,/.test(appSrc))
const confirmSites = [...appSrc.matchAll(/confirmed:\s*true/g)].map((m) => m.index)
const fnAt = (src, idx) => {
  const m = [...src.slice(0, idx).matchAll(/(?:async\s+)?function\s+([A-Za-z0-9_]+)\s*\(/g)].pop()
  return m ? m[1] : ''
}
check('★★ confirmed:true 全仓只剩一处（再多一处就是又绕过了 costAsk）', confirmSites.length === 1, 'sites=' + confirmSites.length)
check('★★ 那一处就在 sendPlanDispatch（规划弹窗自己就是确认界面）',
  confirmSites.length === 1 && fnAt(appSrc, confirmSites[0]) === 'sendPlanDispatch',
  confirmSites.length === 1 ? fnAt(appSrc, confirmSites[0]) : '')
// 2026-12-19（规划重做）：规划页只剩一个入口 dispatchPlanningChat —— 不传 confirmed（先过费用确认）；
// 正文带 fc-plan mode:chat，插件据此开规划对话会话（不开回合、不写旧任务书）。
{
  const m = appSrc.match(/(?:async\s+)?function\s+dispatchPlanningChat\s*\([\s\S]*?\n\}/)
  check('★★ dispatchPlanningChat 存在且不传 confirmed（点了先过费用确认）', !!m && !/confirmed:\s*true/.test(m[0]))
  check('★★ dispatchPlanningChat 发 fc-plan mode:chat 标记（规划是 DSH 会话里的对话，不是控制面回合）',
    !!m && /'mode: chat'/.test(m[0]) && /dispatchToDsh\(/.test(m[0])
      && /'plan'/.test(m[0]))
  check('★ 规划页不再有旧控制台桥（dispatchPlanningControl / dispatchNewPlanning / dispatchDecision 都已移除）',
    !/(?:async\s+)?function\s+dispatchPlanningControl\b/.test(appSrc)
      && !/(?:async\s+)?function\s+dispatchNewPlanning\b/.test(appSrc)
      && !/(?:async\s+)?function\s+dispatchDecision\b/.test(appSrc))
}
check('项目页旧规划按钮已物理移除（原“改为打开弹窗”的项目页入口退场，入口只在顶部规划页）',
  !/openPlanDialog\(ctl\.pvCurrent\)/.test(read('desktop/src/renderer/views/ProjectsView.vue'))
    && !/让 DSH 做规划/.test(read('desktop/src/renderer/views/ProjectsView.vue')))

// ── ⑥ 问卷卡顿两处根因 ──────────────────────────────────────────────────
const qnIpc = read('desktop/src/main/questionnaire-ipc.ts')
// 判据必须看**代码**，不看注释：注释里写「原来调 listDecks()」是解释历史，不是回潮。
const qnIpcCode = qnIpc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const refreshBody = (qnIpcCode.match(/function refreshDeckNotice\([\s\S]*?\n  \}/) || [''])[0]
check('问卷保存不再全库扫描（refreshDeckNotice 里不许 listDecks）', !!refreshBody && !/listDecks/.test(refreshBody))
check('问卷保存改成只读这一卷（getDeck）', /getDeck\(deck\)/.test(refreshBody))
const qnModal = read('desktop/src/renderer/components/QuestionnaireModal.vue')
const qnModalCode = qnModal.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
// 2026-11-29 修：这条断言停在旧实现上 —— 现在文本域是**非受控**的，
// 既不 v-model 也不 :value（2026-11-27 的注释原话：「之后不再绑定 value」）。
// 2026-12-15 再修（卡 7703adbd 顺手收红）：22149a16 拆组件后实现搬走了 ——
//   · textarea 在 `components/QnEditBox.vue`（ref + 打开时填一次初值）；
//   · 防抖草稿在 `composables/useQuestionnaire.ts`（`editDraftText`）。
// 断言改成按现在的真源查，而不是按旧文件名查（否则红的永远是守卫，不是代码）。
const qnEdit = read('desktop/src/renderer/components/QnEditBox.vue')
const qnEditCode = qnEdit.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const qnUse = read('desktop/src/renderer/composables/useQuestionnaire.ts')
const qnUseCode = qnUse.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
check('问卷长文本不再 v-model 逐字重渲染',
  !/v-model="editText"/.test(qnModalCode) && !/v-model/.test(qnEditCode))
check('问卷文本域改成非受控（ref + 初值填充，不绑 value）',
  /ref="el"/.test(qnEditCode) && /el\.value = props\.seed/.test(qnEditCode)
  && !/:value=/.test(qnEditCode) && !/v-model/.test(qnEditCode))
check('问卷输入落到非响应式原文（防抖落盘仍保留）',
  /let editDraftText/.test(qnUseCode) && /editDraftText = String\(text/.test(qnUseCode))

console.log('')
if (failures.length) {
  console.log('失败明细：')
  for (const x of failures) console.log('  · ' + x)
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
