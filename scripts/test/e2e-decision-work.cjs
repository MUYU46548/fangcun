#!/usr/bin/env node
/**
 * 决策 → 施工单 纯逻辑 + 接线守卫（2026-11-28）
 *
 * 为什么不用 DOM：状态反推/校验/正文生成都在 `shared/decisionWork.ts`，
 * 纯函数跑编译产物就能钉住口径；DOM 只负责显示，别把规矩埋在组件里。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const mod = require(path.join(REPO, 'desktop', 'dist', 'shared', 'decisionWork.js'))
const {
  extractDecisionIds,
  deriveWorkStatus,
  normalizeCriterion,
  validateWorkOrder,
  buildWorkOrderBody,
  defaultWorkTitle,
  WORK_STATE_LABELS,
} = mod

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (detail ? ' :: ' + detail : '')) }
}

// ── 1. 关联只认「## 决策」段 / `决策:` 行，不许正文提到就算 ─────────────
check('★ `## 决策` 段里抽 D-id', JSON.stringify(extractDecisionIds('## 方案\n- D-999 不算\n## 决策\n- D-286：A\n- D-287 B\n## 结果记录\n')) === JSON.stringify(['D-286', 'D-287']))
check('★ `决策: D-1, D-2` 行也认', JSON.stringify(extractDecisionIds('决策: D-286, D-287\n\n## 方案')) === JSON.stringify(['D-286', 'D-287']))
check('★★ 正文别处提到 D-286 不算关联（防“看起来相关就关联”）', extractDecisionIds('## 方案\n- 参考 D-286 的做法\n').length === 0)

// ── 2. 状态反推：指不到卡就不许说已落地/施工中 ─────────────────────────
const card = (id, status, ids) => ({ id, status, body: '## 决策\n- ' + ids.join('\n- ') })
check('★ 没有关联卡 → 未开工', deriveWorkStatus({ id: 'D-286', 状态: '有效' }, []).state === 'none')
check('★ 有待办卡 → 施工中', deriveWorkStatus({ id: 'D-286' }, [card('t1', '待办', ['D-286'])]).state === 'doing')
check('★ 有完成卡 → 已落地', deriveWorkStatus({ id: 'D-286' }, [card('t1', '完成', ['D-286'])]).state === 'done')
check('★★ 决策 落地=不做(...) → 明确不做（优先于卡）',
  deriveWorkStatus({ id: 'D-286', 落地: '不做(用户明确否掉)' }, [card('t1', '待办', ['D-286'])]).state === 'dropped')
check('★ 关联卡是别人的不算：D-287 的卡不能把 D-286 标成施工中',
  deriveWorkStatus({ id: 'D-286' }, [card('t1', '待办', ['D-287'])]).state === 'none')
check('★ 已落地标签的中文与状态一一对应', WORK_STATE_LABELS.done === '已落地' && WORK_STATE_LABELS.doing === '施工中')

// ── 3. 判据/开单校验 ─────────────────────────────────────────────────
check('★ 判据认 cmd:/file:/str:/num: 四种', ['cmd: node a.cjs', 'file: docs/a.md', 'str: 开施工单', 'num: 行数 >= 10'].every((s) => !!normalizeCriterion(s)))
check('★ 判据不收“体验更好”这类空话', normalizeCriterion('体验更好') === null && normalizeCriterion('human: 看着办') === null)
check('★★ 空交付物 → 拒，且原因说人话',
  /交付物不能为空/.test(validateWorkOrder({ decisionIds: ['D-1'], title: '开单', deliverable: '', criteria: [] })))
// 2026-11-29（暮雨批 A）：判据不再卡在开单 —— 人只负责"要做什么"，
// 机器判据是执行 agent 开工前必须交的（开工拷问第 3 问）。空着也能开单，卡上标「待补」。
check('★★ 空判据**不再**拦开单（闸移到开工；暮雨 2026-11-29 批 A）',
  validateWorkOrder({ decisionIds: ['D-1'], title: '开单', deliverable: '做完一件事', criteria: [] }) === '')
check('★★ 占位词 “待定” → 拒（不许拿它当交付物）',
  /占位词/.test(validateWorkOrder({ decisionIds: ['D-1'], title: '开单', deliverable: '待定', criteria: ['cmd: a'] })))
check('★ 合法输入 → 通过', validateWorkOrder({ decisionIds: ['D-1'], title: '开单', deliverable: '设置页可调预算', criteria: ['cmd: node t.cjs'] }) === '')

// ── 4. 正文生成 ─────────────────────────────────────────────────────
const body = buildWorkOrderBody(
  [{ id: 'D-286', 内容: 'A. 决策页' }, { id: 'D-287', 内容: 'A. 可多选' }],
  { deliverable: '决策页能开单', criteria: ['cmd: node t.cjs', 'file: docs/a.md'] },
)
check('★★ 正文有决策链接 / 交付物 / 机器判据',
  body.includes('## 决策') && body.includes('D-286') && body.includes('D-287')
  && body.includes('## 交付物') && body.includes('决策页能开单')
  && body.includes('- cmd: node t.cjs') && body.includes('- file: docs/a.md'))
check('★ 正文留了「开工拷问」占位（不替执行 agent 答）',
  body.includes('## 开工拷问') && body.includes('未答前不能进「进行中」'))
check('★ 默认标题带第一条决策 id', defaultWorkTitle([{ id: 'D-286', 内容: 'A. 决策页' }]).includes('D-286'))
// 2026-11-29（A）：空判据开单 → 卡上必须看得见"这里缺东西"，并说清谁该补
const bodyNoCrit = buildWorkOrderBody(
  [{ id: 'D-300', 内容: 'A. 留空' }],
  { deliverable: '做完一件事', criteria: [] },
)
check('★★ 空判据开单：卡上落「## 验收判据（待补）」+ 指名执行方开工前补',
  bodyNoCrit.includes('## 验收判据（待补）') && /开工拷问/.test(bodyNoCrit) && !bodyNoCrit.includes('- cmd: '))

// ── 5. 接线守卫（别只写纯函数、界面没接）────────────────────────────
const ipc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'decision-ipc.ts'), 'utf8')
check('★★ 主进程真的注册了 decision:openTask 并调 createTask',
  ipc.includes("guardedHandle('decision:openTask'") && ipc.includes('openWorkOrder('))
check('★★ decision:list 真带 work 与 draft',
  ipc.includes('deriveWorkStatus(') && ipc.includes('loadWorkOrderDrafts(') && /draft:\s*\(drafts/.test(ipc))
const preload = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf8')
check('★ preload 暴露 decisionOpenTask', preload.includes('decisionOpenTask'))
const board = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'DecisionBoard.vue'), 'utf8')
check('★★ 决策页接了状态筛 / 徽章 / 开单入口',
  board.includes('WORK_FILTERS') && board.includes('work-badge') && board.includes('open-work')
  && board.includes('WorkOrderModal'))
const modal = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'WorkOrderModal.vue'), 'utf8')
check('★★ 开单弹窗有 B 预填 + C 派单，不是空白硬让用户写',
  modal.includes('draft') && modal.includes('AI 已预写') && modal.includes('askAi')
  && modal.includes('dispatchMessageDsh'))
const cli = fs.readFileSync(path.join(REPO, 'tegula', 'cli.py'), 'utf8')
check('★★ CLI 有 workorder-draft 写口（B 的落盘路径）',
  cli.includes('def cmd_workorder_draft') && cli.includes('workorder-draft') && cli.includes('workorders.json'))

// ── 6. 真数据层：临时根里 loadDecisions → openWorkOrder → 卡真落盘 ──────
const data = require(path.join(REPO, 'desktop', 'dist', 'main', 'data', 'index.js'))
const { openWorkOrder } = require(path.join(REPO, 'desktop', 'dist', 'main', 'data', 'workorders.js'))
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-dec-work-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
fs.mkdirSync(path.join(TD, 'archive'), { recursive: true })
fs.mkdirSync(path.join(TD, '.trash'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'members: []\nprojects:\n  - id: demo\n    name: 演示\nreleased: []\n', 'utf-8')
fs.writeFileSync(path.join(TD, 'decisions.md'), [
  '# 决策记录（决策卡）',
  '',
  '## D-1 第一条决策',
  '- 日期: 2026-11-28',
  '- 状态: 有效',
  '- 项目: demo',
  '- 出处: test',
  '- 更新: 1795863004',
  '',
  '## D-2 第二条决策',
  '- 日期: 2026-11-28',
  '- 状态: 有效',
  '- 项目: demo',
  '- 出处: test',
  '- 更新: 1795863004',
  '',
  '## D-3 已撤销',
  '- 日期: 2026-11-28',
  '- 状态: 已撤销',
  '- 项目: demo',
  '- 出处: test',
  '- 更新: 1795863004',
  '',
].join('\n'), 'utf-8')
data.setDataDir(DATA)
const ok = openWorkOrder({
  decisionIds: ['D-1', 'D-2'],
  title: '演示施工单',
  deliverable: '设置页可调预算；超预算报告 dropped。',
  criteria: [{ kind: 'cmd', value: 'node t.cjs' }, { kind: 'str', value: '开施工单' }],
  priority: '中',
})
const files = fs.readdirSync(TD).filter((f) => f.endsWith('.md') && f !== 'decisions.md')
const cardText = files.length ? fs.readFileSync(path.join(TD, files[0]), 'utf-8') : ''
check('★★ 真数据层：openWorkOrder 真的落了一张待办卡',
  ok.ok === true && files.length === 1 && cardText.includes('状态: 待办'), JSON.stringify({ ok, files }))
check('★★ 卡正文真带决策链接 + 交付物 + 判据',
  cardText.includes('## 决策') && cardText.includes('D-1') && cardText.includes('D-2')
  && cardText.includes('设置页可调预算') && cardText.includes('- cmd: node t.cjs')
  && cardText.includes('- str: 开施工单'))
check('★ 卡上没有替 agent 答开工拷问（只留占位）',
  cardText.includes('## 开工拷问') && !cardText.includes('- 证据：'))
const bad = openWorkOrder({
  decisionIds: ['D-1'], title: '坏单', deliverable: '待定', criteria: [{ kind: 'cmd', value: '' }],
})
check('★★ 真数据层：占位交付物被拒，且不多落卡', bad.ok === false && fs.readdirSync(TD).filter((f) => f.endsWith('.md') && f !== 'decisions.md').length === 1)
// 2026-11-29（A）：空判据不再拦开单 —— 落卡 + 正文标「验收判据（待补）」
const noCrit = openWorkOrder({
  decisionIds: ['D-2'], title: '没写判据的单', deliverable: '做完一件事', criteria: [],
})
const noCritCard = fs.readdirSync(TD).filter((f) => f.endsWith('.md') && f !== 'decisions.md')
  .map((f) => fs.readFileSync(path.join(TD, f), 'utf-8')).find((t) => t.includes('没写判据的单')) || ''
check('★★ 真数据层：空判据也能开单，卡上标「验收判据（待补）」',
  noCrit.ok === true && noCritCard.includes('## 验收判据（待补）'), JSON.stringify({ ok: noCrit, has: noCritCard.slice(0, 80) }))
const revoked = openWorkOrder({
  decisionIds: ['D-3'], title: '别开', deliverable: '做一件事', criteria: [{ kind: 'cmd', value: 'x' }],
})
check('★ 真数据层：已撤销决策不能开单', revoked.ok === false && /有效/.test(revoked.error || ''))
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* 临时目录清不掉不影响断言 */ }

console.log('\nRESULT ' + pass + ' / ' + fail)
process.exit(fail ? 1 : 0)
