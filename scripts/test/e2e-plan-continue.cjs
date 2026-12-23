#!/usr/bin/env node
/**
 * 卷批准后「继续上次规划」（2026-12-06 · P22 · 问卷 `规划功能第一版-三处出口` S3=A）
 *
 * 钉四件事：
 *  ① 口径：14 天内 + decision/better 都非空 + 时间戳有效 = 可用；任一不满足 = 不显示按钮（不猜靶子）；
 *  ② 记录键只有一个来源（`shared/planContinue`），App 写、问卷读；
 *  ③ 规划派单成功后才写记录（不是点开弹窗就写）；
 *  ④ 按钮只发意图（continue-plan），派单仍走 App.dispatchToDsh（冷却/费用/总闸一处不落）。
 *
 * 运行：node scripts/test/e2e-plan-continue.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'planContinue.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 卷批准后「继续上次规划」 ==')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}
const C = require(ART)
const DAY = 86400000
const now = Date.parse('2026-12-06T10:00:00+08:00')

// ① 口径
{
  check('★★ 记录键只有一个前缀', C.PLAN_LAST_KEY_PREFIX === 'fc_plan_last_', String(C.PLAN_LAST_KEY_PREFIX))
  check('★ planLastKey 带项目 id', C.planLastKey('fangcun-base') === 'fc_plan_last_fangcun-base', C.planLastKey('fangcun-base'))
  const ok = C.parsePlanLast({ decision: '阻塞 v8 怎么重做', better: '开图 2.4s → 2.0s', at: now - 3 * DAY }, now)
  check('★★ 3 天前、两问齐全 → 可用',
    !!ok && ok.decision === '阻塞 v8 怎么重做' && ok.better === '开图 2.4s → 2.0s', JSON.stringify(ok))
  check('★★ 15 天前 → 不可用（太久 = 换了问题）', C.parsePlanLast({ decision: 'x', better: 'y', at: now - 15 * DAY }, now) === null)
  check('★★ decision 为空 → 不可用（不编靶子）', C.parsePlanLast({ decision: ' ', better: 'y', at: now }, now) === null)
  check('★★ better 为空 → 不可用', C.parsePlanLast({ decision: 'x', better: '', at: now }, now) === null)
  check('★ 时间戳缺失/坏值 → 不可用', C.parsePlanLast({ decision: 'x', better: 'y' }, now) === null)
  check('★ 传进来的不是对象 → 不可用', C.parsePlanLast(null, now) === null && C.parsePlanLast('x', now) === null)
}

// ②③④ 接线
{
  const qm = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'QuestionnaireModal.vue'), 'utf8')
  check('★★ 问卷页有「继续上次规划」按钮', /继续上次规划/.test(qm))
  check('★★ 只在「已批准 + 未作废 + 有可用记录」时显示',
    /v-if="approved && !voidedAt && planLast"/.test(qm))
  // 2026-12-23：问卷逻辑已拆进 composables/useQuestionnaire.ts（界面组件只剩壳）——
  // 断言改读真身，口径不变：shared 的 parsePlanLast / planLastKey，界面不自己算 14 天。
  const qmUse = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'composables', 'useQuestionnaire.ts'), 'utf8')
  check('★★ 读记录用的是 shared 的同一口径（不自己算 14 天）',
    /parsePlanLast\(/.test(qmUse) && /planLastKey\(/.test(qmUse) && !/PLAN_LAST_MAX_DAYS/.test(qmUse))
  check('★ 打开卷时按列表行的 project 取记录', /deckProject\.value = String\(\(brief && brief\.project\) \|\| ''\)/.test(qmUse))
  const app = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf8')
  // 2026-12-23：旧 PlanDispatchDialog 已物理删除；新规划页走 mode: chat，不再写旧靶子记录。
  // 问卷页的“继续上次规划”仍可读取旧记录（14 天内的历史数据），不再有新的写入入口。
  check('★ 旧规划弹窗已删：新对话入口不写旧靶子（历史记录仍可继续）',
    !fs.existsSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'PlanDispatchDialog.vue'))
    && !/prefsSet\(planLastKey/.test(app))
  check('★★ 继续规划仍走 dispatchToDsh / kind=plan / mode=full',
    /async function continuePlanFromDeck[\s\S]{0,1200}buildPlanTaskBook\(\{ project: pid[\s\S]{0,200}mode: 'full'[\s\S]{0,400}dispatchToDsh\(\{ id: pid, name: pid \}, 'plan'/.test(app))
  check('★ 问卷弹窗把 continue-plan 接到 App', /@continue-plan="continuePlanFromDeck"/.test(app))
  check('★ 没有靶子就明说、不硬发', /上次规划没记靶子/.test(app))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
