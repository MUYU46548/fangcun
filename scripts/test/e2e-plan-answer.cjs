#!/usr/bin/env node
/**
 * 规划答卷数据层（2026-12-28）。
 *
 * 运行：node scripts/test/e2e-plan-answer.cjs（先 cd desktop && npm run build）
 * 验的是方寸主进程一侧：规划答卷记录（建立 / 派单 / 写回 / 签收 / 打回 / 转任务卡）、
 * 项目配方、项目标准清单、证据图读取，与 `mode: answer` 派单不拼上下文包。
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-answer-'))
const SECRET_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-answer-secret-'))
process.env.FC_DISPATCH_SECRET_PATH = path.join(SECRET_TMP, 'dispatch-secret')

const REPO_DIR = path.join(TMP, 'repo')
const ANSWER_DIR = path.join(TMP, 'task-data', '规划答卷')
const DEMO_REPO = path.join(TMP, 'demo-repo')

try {
  fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
  fs.mkdirSync(REPO_DIR, { recursive: true })
  fs.mkdirSync(path.join(REPO_DIR, 'src'), { recursive: true })
  fs.mkdirSync(path.join(REPO_DIR, 'shots'), { recursive: true })
  fs.writeFileSync(path.join(REPO_DIR, 'src', 'app.ts'), 'export function draw() {\n  fillStyle = palette.block\n}\n', 'utf8')
  fs.writeFileSync(path.join(REPO_DIR, 'shots', 'city.png'), Buffer.from('fakepng'))
  fs.mkdirSync(path.join(DEMO_REPO, 'src'), { recursive: true })
  fs.writeFileSync(path.join(DEMO_REPO, 'src', 'palette.ts'), 'export const palette = {}\n', 'utf8')
  const repoYaml = (p) => JSON.stringify(String(p).replace(/\\/g, '/'))
  fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
    'members:',
    '  - 测试',
    'projects:',
    '  - id: demo',
    '    name: 演示项目',
    `    repo: ${repoYaml(REPO_DIR)}`,
    '  - id: sitian',
    '    name: 司天',
    '    repo: .',
    '',
  ].join('\n'), 'utf8')

  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const pa = require(path.join(DIST, 'data', 'planAnswer.js'))
  const svc = require(path.join(DIST, 'services', 'planAnswer.js'))
  const cp = require(path.join(DIST, 'services', 'contextPack.js'))
  const cfg = require(path.join(DIST, 'services', 'dispatchConfig.js'))
  const tasksData = require(path.join(DIST, 'data', 'tasks.js'))
  const shared = require(path.join(REPO, 'desktop', 'dist', 'shared', 'planAnswer.js'))

  const empty = pa.listPlanAnswerRecords('demo')
  check('没有规划答卷目录 → 空列表，不是“读不到”', empty.ok === true && empty.records.length === 0, JSON.stringify(empty))

  const badProj = pa.createPlanAnswerRecord('not-in-registry', '问题')
  check('反例：未登记项目不能建规划答卷', badProj.ok === false, JSON.stringify(badProj))
  const badQ = pa.createPlanAnswerRecord('demo', '   ')
  check('反例：空问题不能建规划答卷', badQ.ok === false)

  const created = pa.createPlanAnswerRecord('demo', '城市地图观感怎么改')
  check('建规划答卷：状态=等回答（asking），带项目与问题',
    created.ok === true && created.record?.status === 'asking' && created.record?.project === 'demo'
      && created.record?.question === '城市地图观感怎么改',
    JSON.stringify(created).slice(0, 220))
  const id = created.record.id
  const file = path.join(ANSWER_DIR, id + '.json')
  check('答卷只落在 task-data/规划答卷/<id>.json',
    fs.existsSync(file) && /^pa-\d{8}-/.test(id), file)

  const dup = pa.createPlanAnswerRecord('demo', '城市地图观感怎么改')
  check('同一问题还在等回答时 → 不重复建（duplicate）',
    dup.ok === true && dup.duplicate === true && dup.record?.id === id, JSON.stringify(dup).slice(0, 160))

  const dis = pa.markPlanAnswerDispatched(id)
  check('标已派单：写 dispatchedAt，状态仍是等回答',
    dis.ok === true && dis.record?.status === 'asking' && !!dis.record?.dispatchedAt, JSON.stringify(dis).slice(0, 160))
  const failed = pa.failPlanAnswerDispatch(id, '派单没发出去')
  check('派单失败：原因落盘（不假装已派）',
    failed.ok === true && failed.record?.error === '派单没发出去', JSON.stringify(failed).slice(0, 160))

  // ── DSH 写回答卷：写原始 JSON，再按同一口径读回（含 `path:lines` 归一） ──
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  raw.status = 'answered'
  raw.error = ''
  raw.answeredAt = '2026-12-28T02:10:00.000Z'
  raw.sessionId = 'pa-sess-1'
  raw.diagnosis = [
    { issue: '左上角区块颜色太糊', evidence: [
      { label: '画面', path: 'shots/city.png', note: '主视图左上' },
      { label: '代码', path: 'src/app.ts:12-18', quote: 'fillStyle = palette.block' },
    ] },
  ]
  raw.options = [
    { key: 'A', title: '统一地块色阶', summary: '三档明度', cost: '改常量', risk: '可能影响夜景', recommended: true },
    { key: 'B', title: '只提高饱和度', summary: '不改街道', recommended: false },
  ]
  raw.chosenOption = 'A'
  raw.standards = [
    { text: '地块明度只留三档，街道底色比最暗地块再深一档', fromOption: 'A' },
    { text: '主视图左上角不能糊成一片', fromOption: 'A' },
  ]
  raw.steps = [
    { title: '统一地块色阶常量', detail: '在 palette 里归为三档', criteria: 'str: 地块明度只有三档' },
    { title: '压暗街道底色', detail: '比最暗地块深一档', criteria: 'file: src/palette.ts' },
  ]
  raw.notes = '截图来自本轮真画面'
  raw.recipeProposal = {
    runCommand: 'npm run dev', previewUrl: 'http://localhost:5173/',
    screenshotCommand: 'python scripts/shot.py', screenshotScript: 'scripts/shot.py',
    viewport: '1440x900', notes: '等 3 秒再截',
  }
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', 'utf8')
  const readBack = pa.readPlanAnswerRecord(id)
  const back = readBack.record
  check('DSH 写回的答卷读得回来：状态 / 诊断 / 选项 / 选定 / 标准 / 步骤都在',
    readBack.ok === true && back?.status === 'answered' && back?.diagnosis?.length === 1
      && back?.options?.length === 2 && back?.chosenOption === 'A'
      && back?.standards?.length === 2 && back?.steps?.length === 2 && back?.notes === '截图来自本轮真画面',
    JSON.stringify(back || {}).slice(0, 260))
  check('证据里的 `src/app.ts:12-18` 自动拆成 path + lines',
    back?.diagnosis?.[0]?.evidence?.[1]?.path === 'src/app.ts'
      && back?.diagnosis?.[0]?.evidence?.[1]?.lines === '12-18',
    JSON.stringify(back?.diagnosis || []).slice(0, 220))
  check('配方建议原样读回（不动项目配方）',
    back?.recipeProposal?.runCommand === 'npm run dev' && back?.recipeAdopted === false,
    JSON.stringify(back?.recipeProposal || {}).slice(0, 200))

  // ── 签收：标准进项目标准清单，幂等 ──
  const beforeStandards = pa.readPlanStandards('demo')
  check('签收前项目标准清单为空', beforeStandards.ok === true && beforeStandards.standards.length === 0, JSON.stringify(beforeStandards))
  const signed = pa.signPlanAnswerRecord(id)
  check('签收答卷：answered → signed，带签收时间',
    signed.ok === true && signed.record?.status === 'signed' && !!signed.record?.signedAt,
    JSON.stringify(signed).slice(0, 220))
  const afterStandards = pa.readPlanStandards('demo')
  check('签收把选定标准写进项目标准清单（2 条，带出处）',
    afterStandards.ok === true && afterStandards.standards.length === 2
      && afterStandards.standards.every((s) => s.active && s.fromAnswer === id && s.fromOption === 'A')
      && afterStandards.standards.some((s) => s.text === '地块明度只留三档，街道底色比最暗地块再深一档'),
    JSON.stringify(afterStandards).slice(0, 260))
  const signedAgain = pa.signPlanAnswerRecord(id)
  check('重复签收幂等：不再重复加标准',
    signedAgain.ok === true && (signedAgain.addedStandards || 0) === 0
      && pa.readPlanStandards('demo').standards.length === 2,
    JSON.stringify(signedAgain).slice(0, 160))

  // ── 项目标准清单：可改、可作废 / 恢复；重复不加 ──
  const added = pa.addPlanStandard('demo', '正文不能低于 13px')
  check('手动加一条项目标准', added.ok === true && !added.duplicate && added.standard?.active === true, JSON.stringify(added).slice(0, 200))
  const addedDup = pa.addPlanStandard('demo', '正文不能低于 13px')
  check('标准按文字去重（重复返回原条）', addedDup.ok === true && addedDup.duplicate === true, JSON.stringify(addedDup).slice(0, 160))
  const sid = added.standard.id
  const edited = pa.updatePlanStandard('demo', sid, '正文不能低于 14px')
  check('项目标准可改（文字落盘 + 更新时间）',
    edited.ok === true && edited.standard?.text === '正文不能低于 14px' && !!edited.standard?.updatedAt,
    JSON.stringify(edited).slice(0, 200))
  const off = pa.setPlanStandardActive('demo', sid, false)
  check('项目标准可作废（active=false，不删记录）',
    off.ok === true && off.standard?.active === false
      && pa.readPlanStandards('demo').standards.some((s) => s.id === sid && s.active === false),
    JSON.stringify(off).slice(0, 200))
  const on = pa.setPlanStandardActive('demo', sid, true)
  check('作废后可恢复', on.ok === true && on.standard?.active === true, JSON.stringify(on).slice(0, 160))

  // ── 采纳配方（用户点才写） ──
  const emptyRecipe = pa.readPlanRecipe('demo')
  check('没有配方时读回空配方（exists=false，不编）',
    emptyRecipe.ok === true && emptyRecipe.exists === false && emptyRecipe.recipe.runCommand === '',
    JSON.stringify(emptyRecipe).slice(0, 200))
  const adopted = pa.adoptPlanAnswerRecipe(id)
  check('采纳答卷带回的配方 → 写进项目配方，并标 recipeAdopted',
    adopted.ok === true && adopted.recipe?.runCommand === 'npm run dev'
      && adopted.record?.recipeAdopted === true
      && pa.readPlanRecipe('demo').recipe?.screenshotScript === 'scripts/shot.py',
    JSON.stringify(adopted).slice(0, 240))
  const savedRecipe = pa.savePlanRecipe('demo', {
    runCommand: 'npm run dev', previewUrl: 'http://localhost:5173/',
    screenshotCommand: 'python scripts/shot.py', screenshotScript: 'scripts/shot.py',
    viewport: '1440x900', notes: '手改备注',
  })
  check('配方可编辑保存（覆盖并更新时间）',
    savedRecipe.ok === true && pa.readPlanRecipe('demo').recipe?.notes === '手改备注',
    JSON.stringify(savedRecipe).slice(0, 200))
  const badRecipe = pa.savePlanRecipe('not-in-registry', { runCommand: 'x' })
  check('反例：未登记项目不能存配方', badRecipe.ok === false)

  // ── 证据图读取（只准项目仓库 / 规划答卷素材目录里的图片） ──
  fs.mkdirSync(path.join(ANSWER_DIR, '_assets'), { recursive: true })
  fs.writeFileSync(path.join(ANSWER_DIR, '_assets', 'abs-shot.png'), Buffer.from('fakepng'))
  const absRelImg = pa.readPlanAnswerImageDataUrl('demo', 'task-data/规划答卷/_assets/abs-shot.png')
  check('证据图支持数据根相对路径（task-data/规划答卷/_assets/…，2026-12-29 真机报找不到）',
    absRelImg.ok === true && /^data:image\/png;base64,/.test(String(absRelImg.dataUrl || '')),
    JSON.stringify(absRelImg).slice(0, 140))
  const img = pa.readPlanAnswerImageDataUrl('demo', 'shots/city.png')
  check('证据图读得到：返回 image/png 的 data URL',
    img.ok === true && img.mime === 'image/png' && /^data:image\/png;base64,/.test(String(img.dataUrl || '')),
    JSON.stringify(img).slice(0, 140))
  const notImg = pa.readPlanAnswerImageDataUrl('demo', 'src/app.ts')
  check('反例：非图片文件不返回 data URL', notImg.ok === false)
  const outside = pa.readPlanAnswerImageDataUrl('demo', '../registry.yaml')
  check('反例：项目仓库外的路径读不到', outside.ok === false)

  // ── 转任务卡：一步一张、落待办、不自动派活、幂等 ──
  const dispatchDir = path.join(TMP, '.dispatch-dsh')
  const dispatchCountBefore = fs.existsSync(dispatchDir) ? fs.readdirSync(dispatchDir).length : 0
  const conv = svc.convertPlanAnswerToTasks(id)
  check('签收后转任务卡：按 steps 一步一张（2 张），返回 taskIds',
    conv.ok === true && Array.isArray(conv.taskIds) && conv.taskIds.length === 2 && conv.created === 2,
    JSON.stringify(conv).slice(0, 260))
  const cards = (conv.taskIds || []).map((tid) => tasksData.readTask(tid))
  check('转出的卡是待办、挂原项目、有来源与判据（不是空壳）',
    cards.length === 2 && cards.every((t) => t && t.fm && t.fm.status === '待办' && t.fm.project === 'demo')
      && String(cards[0].body || '').includes(id)
      && String(cards[0].body || '').includes('怎么算做完')
      && String(cards[0].fm.title || '').includes('规划答卷'),
    JSON.stringify(cards.map((t) => ({ id: t.id, status: t.fm.status, title: t.fm.title }))))
  check('转卡后答卷记录 convertedTaskIds 径回（幂等依据）',
    pa.readPlanAnswerRecord(id).record?.convertedTaskIds?.length === 2, '')
  const dispatchCountAfter = fs.existsSync(dispatchDir) ? fs.readdirSync(dispatchDir).length : 0
  check('★★ 转任务卡不自动派活：没有写任何派单文件', dispatchCountAfter === dispatchCountBefore,
    `before=${dispatchCountBefore} after=${dispatchCountAfter}`)
  const convAgain = svc.convertPlanAnswerToTasks(id)
  check('重复点转任务卡幂等：不再多建卡',
    convAgain.ok === true && (convAgain.created || 0) === 0
      && JSON.stringify(convAgain.taskIds) === JSON.stringify(conv.taskIds),
    JSON.stringify(convAgain).slice(0, 220))

  // ── 打回与未签收不能转卡 ──
  const created2 = pa.createPlanAnswerRecord('demo', '下一步先改哪里')
  const id2 = created2.record.id
  const answered2 = pa.readPlanAnswerRecord(id2).record
  answered2.status = 'answered'
  answered2.diagnosis = [{ issue: '路线图不对', evidence: [{ quote: '没有先做地图' }] }]
  answered2.options = [{ key: 'A', title: '先做地图', summary: '', cost: '', risk: '', recommended: true, sketchText: '', image: '' }]
  answered2.chosenOption = 'A'
  answered2.standards = [{ text: '先做地图', fromOption: 'A', source: '' }]
  answered2.steps = [{ title: '先做地图', detail: '', criteria: '' }]
  pa.writePlanAnswerRecord(answered2)
  const notSignedConv = svc.convertPlanAnswerToTasks(id2)
  check('反例：还没签收的答卷不能转任务卡', notSignedConv.ok === false, JSON.stringify(notSignedConv))
  const rej = pa.rejectPlanAnswerRecord(id2, '方向不对，先别改')
  check('打回答卷：answered → rejected，理由落盘',
    rej.ok === true && rej.record?.status === 'rejected' && rej.record?.rejectReason === '方向不对，先别改',
    JSON.stringify(rej).slice(0, 200))
  const rejAgain = pa.rejectPlanAnswerRecord(id2, '再打一次')
  check('重复打回幂等', rejAgain.ok === true && rejAgain.record?.status === 'rejected', JSON.stringify(rejAgain).slice(0, 160))
  const signRejected = pa.signPlanAnswerRecord(id2)
  check('反例：已打回的答卷不能再签收', signRejected.ok === false, JSON.stringify(signRejected))
  const badAccept = pa.signPlanAnswerRecord('pa-does-not-exist')
  check('反例：没有的答卷不能签收', badAccept.ok === false)

  // ── 派单 marker：mode: answer 只带标记，不夹上下文包 / 卡 / 问卷 ──
  cfg.writeDispatchSettings({ enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 10 })
  const marker = shared.planAnswerDispatchMarker(id2)
  check('共享 marker：fc-plan v1 + mode: answer + id',
    /<!-- fc-plan v1/.test(marker) && /^mode: answer$/m.test(marker) && marker.includes(`id: ${id2}`), marker)
  const sent = cp.dispatchMessageToDsh(id2, 'plan', marker, Date.now(), null)
  check('规划答卷派单走同一总闸写出（project=记录 id）',
    sent && sent.ok === true, JSON.stringify(sent).slice(0, 240))
  const files = fs.existsSync(dispatchDir) ? fs.readdirSync(dispatchDir).filter((n) => /^dispatch-.*\.md$/.test(n)) : []
  const sentFile = files.map((n) => path.join(dispatchDir, n))
    .find((p) => fs.readFileSync(p, 'utf8').indexOf(`id: ${id2}`) >= 0)
  const sentText = sentFile ? fs.readFileSync(sentFile, 'utf8') : ''
  check('★★ 规划答卷派单正文只带 fc-plan mode: answer，不夹上下文包 / 项目规范 / 卡',
    !!sentFile && /fc-plan v1/.test(sentText) && /mode: answer/.test(sentText)
      && !/agent 上下文包/.test(sentText) && !/未结卡/.test(sentText)
      && !/项目硬规范/.test(sentText) && !/hard evidence/i.test(sentText),
    sentText.slice(0, 260))
  check('没有把规划答卷写进规划文档 / 问卷 / 决定 / 需求目录',
    !fs.existsSync(path.join(TMP, 'task-data', '规划'))
      && !fs.existsSync(path.join(TMP, 'task-data', '问卷'))
      && !fs.existsSync(path.join(TMP, 'task-data', '需求'))
      && !fs.existsSync(path.join(TMP, 'task-data', '决定.md')),
    '')

  // ── 2026-12-29：从“等规划”阻塞旗开的答卷记住出处；签收保留它（IPC 据此自动解旗） ──
  const flagId = 'flag-wait-plan-1'
  const fromWait = pa.createPlanAnswerRecord('demo', '缺规划：下一步先改哪里', { fromBlockerFlag: flagId })
  check('★★ 从等规划阻塞开的答卷记录 fromBlockerFlag',
    fromWait.ok === true && fromWait.record && fromWait.record.fromBlockerFlag === flagId,
    JSON.stringify(fromWait).slice(0, 220))
  const againWait = pa.createPlanAnswerRecord('demo', '缺规划：下一步先改哪里', { fromBlockerFlag: 'flag-other' })
  check('同一问重复开 → 复用记录且保留原 fromBlockerFlag（不覆盖）',
    againWait.ok === true && againWait.duplicate === true && againWait.record?.fromBlockerFlag === flagId,
    JSON.stringify(againWait).slice(0, 220))
  const waitRec = pa.readPlanAnswerRecord(fromWait.record.id).record
  waitRec.status = 'answered'
  waitRec.diagnosis = [{ issue: '下一步没定', evidence: [{ quote: '不知道下一步怎么改' }] }]
  waitRec.options = [{ key: 'A', title: '先定下一步', summary: '', cost: '', risk: '', recommended: true, sketchText: '', image: '' }]
  waitRec.chosenOption = 'A'
  waitRec.standards = [{ text: '下一步先定下来', fromOption: 'A', source: '' }]
  waitRec.steps = [{ title: '定下一步', detail: '', criteria: 'file: task-data/11' }]
  pa.writePlanAnswerRecord(waitRec)
  const signedWait = pa.signPlanAnswerRecord(fromWait.record.id)
  check('签收保留 fromBlockerFlag（自动解旗靠它）',
    signedWait.ok === true && signedWait.record?.fromBlockerFlag === flagId,
    JSON.stringify(signedWait).slice(0, 200))
  check('共享帮助：planWaitTarget / planWaitProjectOf',
    shared.planWaitTarget('sitian') === '规划:sitian'
      && shared.planWaitProjectOf('规划:sitian') === 'sitian'
      && shared.planWaitProjectOf('人:暮雨') === '',
    '')
} catch (e) {
  fail++
  failures.push(String(e && e.stack || e))
  console.error('FAIL  未捕获异常：', e && e.stack || e)
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) {
  console.log('\n失败清单：')
  for (const f of failures) console.log(' - ' + f)
  process.exitCode = 1
}
