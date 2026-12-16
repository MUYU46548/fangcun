#!/usr/bin/env node
/**
 * 规划产物 · 交付物切片 / 风险依赖闸（2026-12-15 · 卡 27d2327f）
 *
 * 用户 2026-12-15 拍板：
 *   · 推倒旧八节，交付物切片为主节；
 *   · 风险、依赖结构化放第一版：依据 → 传导路径 → 先处理哪条；
 *   · 每片写清用户能做什么 / 看到什么 + 机检 + 人检 + 需求编号 Q-xxx；
 *   · 没有切片 / 带不出需求编号 / 风险依赖缺结构化字段 → 不许批准。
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
for (const id of ['demo', 'demo2', 'demo3', 'demo4', 'demo5', 'demo6', 'demo7', 'demo8', 'demo9', 'demo10']) writeReq(id)
const PACK_DIR = path.join(TMP, 'task-data', '现状包')
fs.mkdirSync(PACK_DIR, { recursive: true })
const writePack = (id) => fs.writeFileSync(path.join(PACK_DIR, id + '.md'), [
  '# 现状包 · ' + id, '',
  '> 生成于 2026-12-16 20:00', '',
  '- 现状：演示', '',
].join('\n'), 'utf8')
const writeSoftFile = (id, data) => fs.writeFileSync(path.join(PACK_DIR, id + '.soft.json'), JSON.stringify(data, null, 2), 'utf8')

const SLICE = (opts = {}) => [
  `### ${opts.id || 'S-01'} · ${opts.title || '启动跑通'}`,
  `- 用户能做什么 / 看到什么：${opts.what || '打开 demo.exe 看到主菜单'}`,
  `- 需求：${opts.req || 'Q-001 · 入口放哪'}`,
  '- 状态：未做',
  ...(opts.machine === false ? [] : [`- 机检：${opts.machine || '启动后 10 秒内进主菜单'}`]),
  ...(opts.human === false ? [] : [`- 人检：${opts.human || '截图看主菜单可读'}`]),
  '- 活动：',
  '  - 写启动脚本',
].join('\n')

const RISK = (opts = {}) => [
  `### ${opts.id || 'R-01'} · ${opts.title || '依赖库缺失'}`,
  `- 依据：${opts.basis === undefined ? '现状包记录依赖未装' : opts.basis}`,
  `- 传导路径：${opts.path === undefined ? '依赖缺失 → 启动失败 → 挡住 S-01' : opts.path}`,
  `- 先处理：${opts.first === undefined ? '是' : opts.first}`,
].join('\n')

const BODY = (opts = {}) => [
  '# demo',
  '',
  '## 目标',
  '演示',
  '',
  '## 交付物切片',
  opts.slices === null ? '' : (opts.slices || SLICE(opts.sliceOpts || {})),
  '',
  '## 风险与依赖',
  opts.risks === null ? '' : (opts.risks || RISK(opts.riskOpts || {})),
  '',
  '## 下一步',
  '- 写启动脚本',
].join('\n')

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))
  const file = path.join(TMP, 'task-data', '规划', 'demo.md')
  const write = (id, body) => fs.writeFileSync(path.join(TMP, 'task-data', '规划', id + '.md'), body, 'utf8')

  // ── ① 旧八节写法（没有交付物切片）→ 拒绝 ─────────────────────────
  write('demo', [
    '# demo', '', '## 成品验收', '- 机检：启动', '- 机检：核心闭环', '- 机检：存档读回', '- 人检：截图', '- 人检：录屏',
    '', '## 工作分解', '- Q-001 · 先调研，再开会评审',
  ].join('\n'))
  const old = planning.approvePlanningArtifact('demo')
  check('旧八节写法（没有交付物切片）→ 拒绝批准',
    old.ok === false && /交付物切片/.test(old.error || ''), JSON.stringify(old))

  // ── ② 合法切片 + 结构化风险 → 允许批准 ───────────────────────────
  write('demo', BODY())
  const ok = planning.approvePlanningArtifact('demo')
  check('1 片（含机检 + 人检 + Q-001）+ 1 条结构化风险 → 允许批准', ok.ok === true, JSON.stringify(ok))
  const ov = planning.getPlanningOverview('demo')
  check('批准后 approved 且 plan.slices / risks / validation 读得回',
    ov.plan.approved === true && ov.plan.slices.length === 1
      && ov.plan.slices[0].id === 'S-01' && ov.plan.risks.length === 1
      && ov.plan.validation.ok === true,
    JSON.stringify({ approved: ov.plan.approved, slices: ov.plan.slices.length, risks: ov.plan.risks.length, val: ov.plan.validation }))
  check('切片活动挂在切片下（不成为独立切片）',
    ov.plan.slices[0].activities.some((x) => /写启动脚本/.test(x)) && ov.plan.slices.length === 1,
    JSON.stringify(ov.plan.slices[0].activities))

  // ── ②b 闭环第一步：验收不好 → 偏差，重排任务书带偏差 ──────────────
  {
    const acc = require(path.join(DIST, 'data', 'acceptance.js'))
    acc.setSliceVerdict('demo', 'S-01', '不好', '截图太糊')
    const ov2 = planning.getPlanningOverview('demo')
    check('验收不好 → 偏差里点名该切片（闭环回到规划）',
      ov2.deviations.some((d) => d.sliceId === 'S-01' && /验收不好/.test(d.reason) && /截图太糊/.test(d.reason)),
      JSON.stringify(ov2.deviations))
    const pd = require(path.join(REPO, 'desktop', 'dist', 'shared', 'planDispatch.js'))
    const book = pd.buildArtifactPlanTaskBook({
      project: 'demo', projectName: '演示', mode: 'artifact',
      focus: '- S-01 · 验收不好：截图太糊',
    })
    check('重排任务书把偏差带进规划文档要求',
      /本次是重排任务/.test(book) && /验收不好：截图太糊/.test(book) && /仍按下面的硬闸/.test(book),
      book.slice(0, 160))
  }

  // ── ③ 反例：切片缺人检 / 缺需求编号 / 未知编号 / 缺风险路径 ────────
  write('demo2', BODY({ sliceOpts: { human: false } }))
  const noHuman = planning.approvePlanningArtifact('demo2')
  check('切片缺人检 → 拒绝', noHuman.ok === false && /人检/.test(noHuman.error || ''), JSON.stringify(noHuman))

  write('demo3', BODY({ slices: [
    '### S-01 · 启动跑通',
    '- 用户能做什么 / 看到什么：打开看到主菜单',
    '- 状态：未做',
    '- 机检：启动成功',
    '- 人检：截图',
  ].join('\n') }))
  const noReq = planning.approvePlanningArtifact('demo3')
  check('切片带不出需求编号 → 拒绝', noReq.ok === false && /需求/.test(noReq.error || ''), JSON.stringify(noReq))

  write('demo4', BODY({ sliceOpts: { req: 'Q-999 · 不存在' } }))
  const badReq = planning.approvePlanningArtifact('demo4')
  check('切片引用需求文件里不存在的 Q 编号 → 拒绝',
    badReq.ok === false && /Q-999|找不到/.test(badReq.error || ''), JSON.stringify(badReq))

  write('demo5', BODY({ riskOpts: { path: '' } }))
  const noPath = planning.approvePlanningArtifact('demo5')
  check('风险缺传导路径 → 拒绝', noPath.ok === false && /传导路径/.test(noPath.error || ''), JSON.stringify(noPath))

  write('demo6', BODY({ riskOpts: { path: '就是有风险' } }))
  const vaguePath = planning.approvePlanningArtifact('demo6')
  check('风险传导路径写不出链条 → 拒绝', vaguePath.ok === false && /传导路径/.test(vaguePath.error || ''), JSON.stringify(vaguePath))

  write('demo7', BODY({ risks: null }))
  const noRisk = planning.approvePlanningArtifact('demo7')
  check('没有风险与依赖 → 拒绝', noRisk.ok === false && /风险与依赖/.test(noRisk.error || ''), JSON.stringify(noRisk))

  write('demo8', BODY({ slices: '### S-01 · 调研调研\n- 用户能做什么 / 看到什么：调研开会评审\n- 需求：Q-001\n- 机检：无\n- 人检：无' }))
  const act = planning.approvePlanningArtifact('demo8')
  check('切片缺机检/人检 → 拒绝（活动不算交付物切片）',
    act.ok === false && /机检/.test(act.error || '') && /人检/.test(act.error || ''), JSON.stringify(act))

  // ── ④ 没有需求文件 → 仍拒绝（先写需求入口） ─────────────────────
  write('demo9', BODY())
  fs.rmSync(path.join(REQ_DIR, 'demo9.md'), { force: true })
  const noReqFile = planning.approvePlanningArtifact('demo9')
  check('没有需求文件 → 拒绝批准（先写需求入口）',
    noReqFile.ok === false && /需求/.test(noReqFile.error || ''), JSON.stringify(noReqFile))

  // ── ⑤ 多片规划：每片都逐条检查 ────────────────────────────────────
  write('demo10', BODY({ slices: [
    SLICE({ id: 'S-01', title: '启动跑通' }),
    SLICE({ id: 'S-02', title: '存档读回', req: 'Q-001', human: false }),
  ].join('\n\n') }))
  const multi = planning.approvePlanningArtifact('demo10')
  check('多片里第二片缺人检 → 整份拒绝并点名 S-02',
    multi.ok === false && /S-02/.test(multi.error || '') && /人检/.test(multi.error || ''), JSON.stringify(multi))

  // ── ⑥ 用户对规划文档有编辑与否决权（2026-12-16）───────────────
  {
    const rd0 = planning.readPlanningArtifact('demo')
    check('编辑前能读到规划全文（不是页面里截断的 sections）',
      rd0.ok === true && /## 交付物切片/.test(rd0.text || ''), JSON.stringify({ ok: rd0.ok, bytes: (rd0.text || '').length }))
    const noWhy = planning.rejectPlanningArtifact('demo', '   ')
    check('否决必须写理由', noWhy.ok === false && /理由/.test(noWhy.error || ''), JSON.stringify(noWhy))
    const rej = planning.rejectPlanningArtifact('demo', '这不是我要的产物，重写')
    check('否决成功', rej.ok === true, JSON.stringify(rej))
    const ov3 = planning.getPlanningOverview('demo')
    check('否决后 rejected=true 且 approved 撤下，理由读得回',
      ov3.plan.rejected === true && ov3.plan.approved === false && /不是我要的产物/.test(ov3.plan.rejectReason || ''),
      JSON.stringify({ rejected: ov3.plan.rejected, approved: ov3.plan.approved, reason: ov3.plan.rejectReason }))
    const blocked = planning.approvePlanningArtifact('demo')
    check('已否决的规划不许直接批准（先改或重做）',
      blocked.ok === false && /否决/.test(blocked.error || ''), JSON.stringify(blocked))
    const textNow = planning.readPlanningArtifact('demo').text || ''
    const edited = textNow.replace('# demo', '# demo（用户改过）') + '\n\n## 用户补充\n- 用户直接加的备注\n'
    const saved = planning.savePlanningArtifact('demo', edited)
    check('保存编辑成功', saved.ok === true, JSON.stringify(saved))
    const ov4 = planning.getPlanningOverview('demo')
    check('保存后回到待批准（批准 / 否决标记都被去掉）',
      ov4.plan.rejected === false && ov4.plan.approved === false,
      JSON.stringify({ rejected: ov4.plan.rejected, approved: ov4.plan.approved }))
    const savedText = planning.readPlanningArtifact('demo').text || ''
    check('编辑内容落盘，且状态行已清理',
      /用户改过/.test(savedText) && /用户直接加的备注/.test(savedText) && !/^>\s*(批准|否决)[：:]/m.test(savedText),
      savedText.slice(0, 120))
    const okAgain = planning.approvePlanningArtifact('demo')
    check('改完可以重新批准', okAgain.ok === true, JSON.stringify(okAgain))
    const empty = planning.savePlanningArtifact('demo', '   ')
    check('空内容保存被拒（不许清空事故）', empty.ok === false, JSON.stringify(empty))
  }

  // ── ⑦ 2026-12-16：模型题复核链与问卷批准闸（用户：流程断点）────
  {
    writeReq('softgate')
    write('softgate', BODY())
    const SOFT_DIR = path.join(TMP, 'task-data', '现状包')
    fs.mkdirSync(SOFT_DIR, { recursive: true })
    const softFile = path.join(SOFT_DIR, 'softgate.soft.json')
    const soft = (reviewed, merged) => {
      fs.writeFileSync(softFile, JSON.stringify({
        reviewed, merged,
        questions: [{ nav: '入口', ask: '入口放哪个页签？' }],
      }), 'utf8')
    }
    soft(false, false)
    const s0 = planning.approvePlanningArtifact('softgate')
    check('模型题还没复核 → 不许批准规划',
      s0.ok === false && /模型题/.test(s0.error || '') && /复核/.test(s0.error || ''), JSON.stringify(s0))
    const rev = planning.approveSoftQuestions('softgate')
    const revFile = JSON.parse(fs.readFileSync(softFile, 'utf8'))
    check('用户点复核 → reviewed=true 且 merged=false（等第二轮出卷）',
      rev.ok === true && revFile.reviewed === true && revFile.merged === false, JSON.stringify({ rev, revFile }))
    const s1 = planning.approvePlanningArtifact('softgate')
    check('模型题已复核但还没并进问卷 → 仍不许批准规划',
      s1.ok === false && /还没并进问卷/.test(s1.error || ''), JSON.stringify(s1))
    soft(true, true)
    const s2 = planning.approvePlanningArtifact('softgate')
    check('模型题已并进问卷 → 批准放行', s2.ok === true, JSON.stringify(s2))
  }
  {
    writeReq('deckgate')
    write('deckgate', BODY())
    const qn = require(path.join(DIST, 'data', 'questionnaires.js'))
    const made = qn.createDeck({
      spec: {
        title: '批准闸·未提交问卷',
        project: 'deckgate',
        glossary: [{ term: '联调', plain: '两块代码接起来一起跑一遍' }],
        questions: [{
          id: 'S1', nav: '入口', ask: '先做哪一块？',
          options: [
            { k: 'A', t: '先做甲', d: '先拿到结果；代价是乙继续等', daily: '明天打开项目，甲能看', rollback: '退回上一版即可；甲的改动重做' },
            { k: 'B', t: '先做乙', d: '乙先通；代价是甲继续等', daily: '明天打开项目，还是乙', rollback: '切回上一分支；乙的改动重做' },
          ],
          now: '现在是两块都等（2026-12-16 实测）',
          notAnswer: '不答就按现状拖着：两块都不推进',
          opinion: 'A：甲是乙的前置，先做甲能少返工 1 轮（需求 Q-001）',
          src: '需求 Q-001', line: '选了 A 不做甲 = 违规',
        }],
      },
    })
    check('夹具：未提交问卷卷建好', made.ok === true && !!made.deck, JSON.stringify(made))
    const d0 = planning.approvePlanningArtifact('deckgate')
    check('还有问卷没提交批准 → 不许批准规划，且点名卷名',
      d0.ok === false && /问卷/.test(d0.error || '') && String(d0.error || '').includes(made.deck), JSON.stringify(d0))
    const answer = qn.writeAnswers(made.deck, { answers: { S1: { kind: 'pick', k: 'A' } } })
    check('夹具：问卷已答但还没提交', answer.ok !== false, JSON.stringify(answer))
    const d1 = planning.approvePlanningArtifact('deckgate')
    check('问卷已答完但没点提交 → 仍不许批准规划',
      d1.ok === false && /已答完但还没点提交/.test(d1.error || ''), JSON.stringify(d1))
    const apDeck = qn.approveDeck(made.deck)
    check('夹具：问卷提交批准', apDeck.ok !== false, JSON.stringify(apDeck))
    const d2 = planning.approvePlanningArtifact('deckgate')
    check('问卷已提交批准 → 规划批准放行', d2.ok === true, JSON.stringify(d2))
  }

  // ── ⑧ 2026-12-16：撤回批准（用户：批准后没有内容、也没有撤回按钮）────
  {
    writeReq('withdraw1')
    write('withdraw1', BODY())
    const before = planning.withdrawPlanningApproval('withdraw1')
    check('未批准的规划没有可撤回的批准 → 拒绝', before.ok === false && /没有可撤回/.test(before.error || ''), JSON.stringify(before))
    const ap = planning.approvePlanningArtifact('withdraw1')
    check('夹具：待撤回的规划先批准', ap.ok === true, JSON.stringify(ap))
    const wd = planning.withdrawPlanningApproval('withdraw1')
    check('已批准 → 撤回成功', wd.ok === true, JSON.stringify(wd))
    const txt = planning.readPlanningArtifact('withdraw1').text || ''
    check('撤回只去掉批准行；正文 / 切片保留', !/^>\s*批准[：:]/m.test(txt) && /## 交付物切片/.test(txt) && /S-01/.test(txt), txt.slice(0, 120))
    const ov = planning.getPlanningOverview('withdraw1')
    check('撤回后规划回到待批准（磁盘状态读得回）', ov.plan.exists === true && ov.plan.approved === false, JSON.stringify({ approved: ov.plan.approved, rejected: ov.plan.rejected }))
    const again = planning.approvePlanningArtifact('withdraw1')
    check('撤回后可以重新批准', again.ok === true, JSON.stringify(again))
  }
  {
    writeReq('withdraw2')
    write('withdraw2', BODY())
    const ap2 = planning.approvePlanningArtifact('withdraw2')
    check('夹具：带施工卡的规划先批准', ap2.ok === true, JSON.stringify(ap2))
    const cur2 = planning.createCurrentTask('withdraw2')
    check('夹具：已批准规划可建当前施工卡', cur2.ok === true && !!cur2.id, JSON.stringify(cur2))
    const wd2 = planning.withdrawPlanningApproval('withdraw2')
    check('已有当前施工卡 → 不许直接撤回批准，且说明原因',
      wd2.ok === false && /当前施工卡/.test(wd2.error || ''), JSON.stringify(wd2))
  }

  // ── ⑨ 2026-12-16（卡 1c244cc2）：本轮问答门槛 / 旧 soft 缺 merged / 已批准不被卡 ──
  {
    writeReq('round1')
    // 需求 ready 但没现状包 → 先让 DSH 出题
    let ov = planning.getPlanningOverview('round1')
    check('缺本轮问答：没有现状包 → roundQa 不通过且指向“先让 DSH 出题”',
      ov.roundQa.ready === false && ov.roundQa.step === 'pack' && /先让 DSH 出题/.test(ov.roundQa.reason),
      JSON.stringify(ov.roundQa))
    writePack('round1')
    ov = planning.getPlanningOverview('round1')
    check('有现状包但没有模型题 → roundQa 不通过且要 DSH 出题写模型题',
      ov.roundQa.ready === false && ov.roundQa.step === 'soft' && /模型题/.test(ov.roundQa.reason) && /出题/.test(ov.roundQa.reason),
      JSON.stringify(ov.roundQa))
    writeSoftFile('round1', { reviewed: false, merged: false, questions: [{ nav: '方向', ask: '入口放哪个页签？', opts: [['A', '项目页', '代价'], ['B', '规划页', '代价']] }] })
    ov = planning.getPlanningOverview('round1')
    check('模型题未复核 → roundQa 停在复核',
      ov.roundQa.ready === false && ov.roundQa.step === 'review' && /复核/.test(ov.roundQa.reason), JSON.stringify(ov.roundQa))
    // 旧 soft.json：reviewed=true 但缺 merged 字段 → 按未并入算，需要补出卷
    writeSoftFile('round1', { reviewed: true, reviewedAt: '2026-12-15 17:29', questions: [{ nav: '方向', ask: '入口放哪个页签？' }] })
    ov = planning.getPlanningOverview('round1')
    check('旧 soft.json 缺 merged → merged=false / mergedMissing=true（不再默认已并入）',
      ov.soft.merged === false && ov.soft.mergedMissing === true, JSON.stringify(ov.soft))
    check('旧 soft.json 缺 merged → roundQa 停在“需要补出卷”',
      ov.roundQa.ready === false && ov.roundQa.step === 'issue' && /未并入|缺少 merged/.test(ov.roundQa.reason) && /出卷/.test(ov.roundQa.reason),
      JSON.stringify(ov.roundQa))
    write('round1', BODY())
    const oldSoftApprove = planning.approvePlanningArtifact('round1')
    check('旧 soft.json 缺 merged → 批准规划也被挡（还没并进问卷）',
      oldSoftApprove.ok === false && /还没并进问卷/.test(oldSoftApprove.error || '') && /旧格式|merged/.test(oldSoftApprove.error || ''),
      JSON.stringify(oldSoftApprove))

    // 真正的问卷链：第二轮出卷写 mergedDeck → 答完 → 提交批准
    const qn = require(path.join(DIST, 'data', 'questionnaires.js'))
    const made = qn.createDeck({
      spec: {
        title: '本轮问答门槛卷',
        project: 'round1',
        glossary: [{ term: '闸', plain: '拦住不让做的事的检查' }],
        questions: [{
          id: 'S1', nav: '入口', ask: '入口放哪？',
          options: [
            { k: 'A', t: '项目页', d: '从项目页进；代价是规划页少一个入口', daily: '打开项目页就能进', rollback: '删入口即可，无数据迁移' },
            { k: 'B', t: '规划页', d: '从规划页进；代价是项目页要再点一次', daily: '打开规划页就能进', rollback: '删入口即可，无数据迁移' },
          ],
          now: '现在两个入口都能看到',
          notAnswer: '不答就维持两个入口',
          opinion: 'A：项目页更常用（需求 Q-001）',
          src: '需求 Q-001', line: '选 A 后规划页仍出现入口 = 违规',
        }],
      },
    })
    check('夹具：本轮问卷建好', made.ok === true && !!made.deck, JSON.stringify(made))
    writeSoftFile('round1', {
      reviewed: true, reviewedAt: '2026-12-16 20:00', merged: true, mergedAt: '2026-12-16 20:01',
      mergedDeck: made.deck, questions: [{ nav: '方向', ask: '入口放哪个页签？' }],
    })
    ov = planning.getPlanningOverview('round1')
    check('已出卷但卷未答 → roundQa 不通过（answer）',
      ov.roundQa.ready === false && ov.roundQa.step === 'answer' && ov.roundQa.openDecks.includes(made.deck),
      JSON.stringify(ov.roundQa))
    const ans = qn.writeAnswers(made.deck, { answers: { S1: { kind: 'pick', k: 'A' } } })
    check('夹具：本轮问卷答完', ans.ok !== false, JSON.stringify(ans))
    ov = planning.getPlanningOverview('round1')
    check('已答完但还没提交批准 → roundQa 不通过（submit）且写明已答完没提交',
      ov.roundQa.ready === false && ov.roundQa.step === 'submit' && /已答完但还没点提交/.test(ov.roundQa.reason),
      JSON.stringify(ov.roundQa))
    const apDeck = qn.approveDeck(made.deck)
    check('夹具：本轮问卷提交批准', apDeck.ok !== false, JSON.stringify(apDeck))
    ov = planning.getPlanningOverview('round1')
    check('问卷链走通 → roundQa.ready 且指向本轮已批卷',
      ov.roundQa.ready === true && ov.roundQa.step === 'ready' && ov.roundQa.approvedDeck === made.deck && ov.roundQa.reason === '',
      JSON.stringify(ov.roundQa))
    const okPlan = planning.approvePlanningArtifact('round1')
    check('本轮问答已完备 → 规划可以批准', okPlan.ok === true, JSON.stringify(okPlan))

    // mergedDeck 指向不存在/未批准的卷 → 不放行
    writeReq('round2'); writePack('round2')
    writeSoftFile('round2', { reviewed: true, merged: true, mergedDeck: 'no-such-deck', questions: [] })
    const ov2 = planning.getPlanningOverview('round2')
    check('mergedDeck 对不上本轮已批卷 → roundQa 不放行（reissue）',
      ov2.roundQa.ready === false && ov2.roundQa.step === 'reissue' && /还没.*批准|出卷/.test(ov2.roundQa.reason),
      JSON.stringify(ov2.roundQa))

    // 已批准项目 + 旧 soft 缺 merged：不被兼容态卡住（批准幂等，仍可建施工卡）
    writeReq('legacyok'); write('legacyok', BODY())
    const legacyAp = planning.approvePlanningArtifact('legacyok')
    check('夹具：旧项目先批准规划', legacyAp.ok === true, JSON.stringify(legacyAp))
    writePack('legacyok')
    writeSoftFile('legacyok', { reviewed: true, reviewedAt: '2026-12-15 17:29', questions: [{ nav: '方向', ask: '旧模型题' }] })
    const legacyOv = planning.getPlanningOverview('legacyok')
    check('已批准项目遇到旧 soft 缺 merged：规划仍是 approved（数据层不被卡）',
      legacyOv.plan.approved === true && legacyOv.soft.merged === false && legacyOv.roundQa.ready === false,
      JSON.stringify({ approved: legacyOv.plan.approved, merged: legacyOv.soft.merged, qa: legacyOv.roundQa }))
    const legacyAgain = planning.approvePlanningArtifact('legacyok')
    check('已批准项目不因旧 soft 缺 merged 回头被拒（批准保持幂等）', legacyAgain.ok === true, JSON.stringify(legacyAgain))
    const legacyCur = planning.createCurrentTask('legacyok')
    check('已批准项目仍可建当前施工卡（主路径不被旧问卷态卡死）', legacyCur.ok === true && !!legacyCur.id, JSON.stringify(legacyCur))
  }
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
