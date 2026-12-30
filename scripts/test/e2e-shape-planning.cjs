#!/usr/bin/env node
/**
 * 筹划记录的数据层（2026-12-22）。
 *
 * 运行：node scripts/test/e2e-shape-planning.cjs（先 cd desktop && npm run build）
 * 验的是方寸主进程一侧：独立记录（不碰卡 / 问卷 / 决定）、一句话建记录、签收 / 挂项目 / 派单状态、
 * 从同一份记录导出说明（Markdown，不造第二真相源）。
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

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-shape-'))
const SECRET_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-shape-secret-'))
process.env.FC_DISPATCH_SECRET_PATH = path.join(SECRET_TMP, 'dispatch-secret')

;(async () => {
try {
  fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
  fs.mkdirSync(path.join(TMP, 'repo'), { recursive: true })
  // 2026-12-29：发起筹划可预选项目 → createShapeRecord 要校验 registry；给本夹具登记一个项目。
  fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
    'members: []',
    'projects:',
    '  - id: newproj',
    '    name: newproj',
    '    repo: ' + JSON.stringify(path.join(TMP, 'repo')),
    '',
  ].join('\n'), 'utf8')
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const shape = require(path.join(DIST, 'data', 'shapePlanning.js'))
  const cp = require(path.join(DIST, 'services', 'contextPack.js'))
  const cfg = require(path.join(DIST, 'services', 'dispatchConfig.js'))
  const logsService = require(path.join(DIST, 'services', 'logs.js'))

  const empty = shape.listShapeRecords()
  check('没有筹划目录 → 空列表，不是“读不到”', empty.ok === true && empty.records.length === 0, JSON.stringify(empty))

  const started = shape.createShapeRecord({ idea: '做一个把施工进度一屏看全的本地小工具' })
  check('一句话就能建筹划记录（状态=草稿）',
    started.ok === true && started.record && started.record.status === 'draft'
      && started.record.idea.indexOf('施工进度') >= 0,
    JSON.stringify(started).slice(0, 180))
  const id = started.record.id
  const file = path.join(TMP, 'task-data', '筹划', id + '.json')
  check('只落在 task-data/筹划/<id>.json（不碰卡 / 问卷 / 决定）',
    fs.existsSync(file)
      && !fs.existsSync(path.join(TMP, 'task-data', '规划'))
      && !fs.existsSync(path.join(TMP, 'task-data', '需求'))
      && !fs.existsSync(path.join(TMP, 'task-data', '已排除.md')),
    file)

  const list1 = shape.listShapeRecords()
  check('列表读得回：一条，带草稿状态 / 原话 / 无文档',
    list1.ok === true && list1.records.length === 1 && list1.records[0].status === 'draft'
      && list1.records[0].hasDoc === false,
    JSON.stringify(list1.records[0]))

  const draftSign = shape.signShapeRecord(id)
  check('没出稿不能签收（草稿不许靠点一下就变正式）', draftSign.ok === false, JSON.stringify(draftSign))
  const draftExport = shape.exportShapeMarkdown(id)
  check('没出稿不能导出说明', draftExport.ok === false, JSON.stringify(draftExport))

  // 插件侧写出稿：把同一份 JSON 改成待签收（模拟 DSH 筹划工具的 finalize）
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  raw.status = 'ready'
  raw.rounds = [{
    id: 'q1', question: '先给谁用？',
    options: [{ key: 'A', title: '项目经理' }, { key: 'B', title: '班组长' }],
    answer: { kind: 'done' },
  }]
  raw.rejected = [{ key: 'B', title: '班组长', reason: '先不做多角色', roundId: 'q1' }]
  raw.open = ['要不要支持导出 Excel？']
  raw.doc = {
    what: '一屏看施工进度的小工具',
    problem: '进度散在表格里',
    usage: '打开 → 选工程 → 一屏看',
    principles: '不替用户排期',
    tech: '本地网页；否掉桌面壳',
    rules: '打开即看；空数据说没有工程',
    acceptance: '打开无报错；三个工程都能显示',
  }
  raw.sheet = {
    flow: '打开 → 选工程 → 一屏看 → 派单',
    scope: [{ item: '进度屏', do: '一屏看', dont: '成本核算', later: '多人协作', why: '先解决看不全' }],
    decisions: [{ question: '先给谁用？', chosen: '项目经理', rejected: '班组长', why: '先解决看不全' }],
  }
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', 'utf8')

  // 2026-12-29（上轮反馈 + 问卷 v2）：发起筹划时就能预选项目（也可不选）。
  const preset = shape.createShapeRecord({ idea: '发起筹划时预选项目', project: 'newproj' })
  check('★ 发起筹划可预选项目：project 落进筹划记录，状态仍是草稿',
    preset.ok === true && preset.record && preset.record.project === 'newproj' && preset.record.status === 'draft',
    JSON.stringify(preset).slice(0, 200))
  const badPreset = shape.createShapeRecord({ idea: '不存在的项目', project: 'not-in-registry' })
  check('反例：预选的项目不在 registry 里 → 拒建（不写脏记录）', badPreset.ok === false, JSON.stringify(badPreset))
  const presetFile = path.join(TMP, 'task-data', '筹划', preset.record.id + '.json')
  const praw = JSON.parse(fs.readFileSync(presetFile, 'utf8'))
  praw.status = 'ready'
  praw.doc = raw.doc
  praw.sheet = raw.sheet
  fs.writeFileSync(presetFile, JSON.stringify(praw, null, 2) + '\n', 'utf8')
  const presetSigned = shape.signShapeRecord(preset.record.id)
  check('★★ 预选了项目的筹划：签收即已立项（signed → project），不用再挂一次',
    presetSigned.ok === true && presetSigned.status === 'project' && presetSigned.record.project === 'newproj',
    JSON.stringify(presetSigned).slice(0, 200))

  const ready = shape.readShapeRecord(id)
  check('待签收记录读得回（含说明 / 表 / 被否 / 未定）',
    ready.ok === true && ready.exists === true && ready.record.status === 'ready'
      && ready.record.doc.tech.indexOf('本地网页') >= 0
      && ready.record.sheet.scope.length === 1
      && ready.record.open.length === 1
      && ready.record.rejected.length === 1,
    JSON.stringify(ready.record).slice(0, 220))

  const exported = shape.exportShapeMarkdown(id)
  const md = exported.ok ? fs.readFileSync(exported.path, 'utf8') : ''
  check('导出说明是一份可读的 Markdown（七节 + 一眼全 + 未定 + 被否）',
    exported.ok === true
      && md.indexOf('## 要做成什么') >= 0
      && md.indexOf('## 技术选型') >= 0
      && md.indexOf('## 验收标准') >= 0
      && md.indexOf('| 项 | 做 | 不做 | 留后 | 为什么 |') >= 0
      && md.indexOf('要不要支持导出 Excel？') >= 0
      && md.indexOf('班组长') >= 0,
    md.slice(0, 200))

  // 2026-12-27（用户 2026-12-26 第 1 条）：待签收不是只有“签”一条路
  const rejectedReady = shape.rejectShapeSign(id)
  check('★ 待签收可退回重谈：ready → talking，说明 / 表 / 未定项保留',
    rejectedReady.ok === true && rejectedReady.status === 'talking'
      && rejectedReady.record && rejectedReady.record.doc && rejectedReady.record.sheet
      && rejectedReady.record.open.length === 1,
    JSON.stringify(rejectedReady).slice(0, 240))
  const rejectNotReady = shape.rejectShapeSign(id)
  check('反例：已退回（talking）的筹划不能再“退回重谈”', rejectNotReady.ok === false, JSON.stringify(rejectNotReady))
  raw.status = 'ready'
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', 'utf8')

  const signed = shape.signShapeRecord(id)
  check('用户签收：ready → signed', signed.ok === true && signed.status === 'signed', JSON.stringify(signed))
  const signedAgain = shape.signShapeRecord(id)
  check('重复签收幂等，不换状态', signedAgain.ok === true && signedAgain.status === 'signed')

  const linked = shape.linkShapeProject(id, 'newproj')
  check('签收后挂项目：signed → project，带项目 id',
    linked.ok === true && linked.record.status === 'project' && linked.record.project === 'newproj',
    JSON.stringify(linked).slice(0, 140))
  const badLink = shape.linkShapeProject(id, '../etc')
  check('项目 id 不合法直接拒（不做路径拼接）', badLink.ok === false)

  // 2026-12-25（筹划 sh-20261223-20lqur）：挂到项目可改可清空；挂空走 DSH 默认工作区。
  const cleared = shape.linkShapeProject(id, '')
  check('★★ 挂到项目可清空：project 为空、回到 signed',
    cleared.ok === true && cleared.record && cleared.record.project === '' && cleared.record.status === 'signed',
    JSON.stringify(cleared).slice(0, 180))
  const clearedPrompt = shape.shapeWorkPrompt(id)
  check('★★ 挂空后仍可生成开工提示词，并写明用 DSH 默认工作区',
    clearedPrompt.ok === true && /未挂项目（使用 DSH 默认工作区）/.test(clearedPrompt.text || ''),
    String(clearedPrompt.text || '').slice(0, 220))
  const relinked = shape.linkShapeProject(id, 'newproj')
  check('★★ 重新挂回项目：signed → project',
    relinked.ok === true && relinked.record && relinked.record.project === 'newproj' && relinked.record.status === 'project',
    JSON.stringify(relinked).slice(0, 160))

  // 开工提示词（2026-12-23 起；2026-12-27 精简）：项目 + 开工简报 + 验收原文，任意 AI 可开工
  const noProjShape = shape.createShapeRecord({ idea: '还没挂项目的筹划' })
  const earlyPrompt = shape.shapeWorkPrompt(noProjShape.record.id)
  check('★ 没出稿不能生成开工提示词（不凭空开工）', earlyPrompt.ok === false, JSON.stringify(earlyPrompt))
  const wp = shape.shapeWorkPrompt(id)
  check('★★ 挂项目后可生成开工提示词：项目 + 开工简报 + 验收原文 + 边界（不再内联整份说明）',
    wp.ok === true && /【按筹划开工】/.test(wp.text || '')
      && /一屏看施工进度的小工具/.test(wp.text || '')
      && /打开无报错；三个工程都能显示/.test(wp.text || '')
      && /task-data\/筹划\//.test(wp.text || '')
      && /不要改 task-data\/筹划\//.test(wp.text || '')
      && /## 开工简报/.test(wp.text || '')
      && !/## 一眼全/.test(wp.text || '')
      && /项目：newproj/.test(wp.text || ''),
    String(wp.text || '').slice(0, 240))

  // 2026-12-28（用户纠偏）：真实用户可能永不点“派给 DSH 开工” —— 已签收 / 已立项也能验收
  const notSignedAccept = shape.acceptShapeRecord(noProjShape.record.id)
  check('反例：还没签收的筹划不能验收（先签收再验收）', notSignedAccept.ok === false, JSON.stringify(notSignedAccept))
  const acceptFromProject = shape.acceptShapeRecord(id)
  check('★★ 已立项（未派单）可直接验收：project → accepted，记下 acceptedFrom=project',
    acceptFromProject.ok === true && acceptFromProject.record?.status === 'accepted'
      && acceptFromProject.record?.acceptedFrom === 'project' && !!acceptFromProject.record?.acceptedAt,
    JSON.stringify(acceptFromProject).slice(0, 200))
  const reopenedToProject = shape.reopenShapeAcceptance(id)
  check('★★ 从已立项验收后撤回：回到 project（不是固定回 dispatched），清掉 acceptedFrom / acceptedAt',
    reopenedToProject.ok === true && reopenedToProject.record?.status === 'project'
      && !reopenedToProject.record?.acceptedFrom && !reopenedToProject.record?.acceptedAt,
    JSON.stringify(reopenedToProject).slice(0, 200))
  const signedOnly = shape.linkShapeProject(id, '')
  const acceptFromSigned = shape.acceptShapeRecord(id)
  check('★★ 已签收（未挂项目、未派单）也能验收：signed → accepted，acceptedFrom=signed',
    signedOnly.ok === true && signedOnly.record?.status === 'signed'
      && acceptFromSigned.ok === true && acceptFromSigned.record?.status === 'accepted'
      && acceptFromSigned.record?.acceptedFrom === 'signed',
    JSON.stringify(acceptFromSigned).slice(0, 200))
  const reopenedToSigned = shape.reopenShapeAcceptance(id)
  check('★★ 从已签收验收后撤回：回到 signed',
    reopenedToSigned.ok === true && reopenedToSigned.record?.status === 'signed'
      && !reopenedToSigned.record?.acceptedFrom,
    JSON.stringify(reopenedToSigned).slice(0, 200))
  const relinkedAfterAccept = shape.linkShapeProject(id, 'newproj')
  check('  重新挂回项目：signed → project，后续派单测试状态不变',
    relinkedAfterAccept.ok === true && relinkedAfterAccept.record?.status === 'project'
      && relinkedAfterAccept.record?.project === 'newproj',
    JSON.stringify(relinkedAfterAccept).slice(0, 160))

  const dispatched = shape.markShapeDispatched(id, '', 'DSH')
  check('派活后：project → dispatched，并记住执行方 DSH',
    dispatched.ok === true && dispatched.record.status === 'dispatched'
      && dispatched.record.dispatchAgent === 'DSH',
    JSON.stringify(dispatched).slice(0, 240))
  const list2 = shape.listShapeRecords()
  check('列表反映最新状态（dispatched / 有文档）',
    list2.records[0].status === 'dispatched' && list2.records[0].hasDoc === true && list2.records[0].hasSheet === true,
    JSON.stringify(list2.records[0]))

  // ── 2026-12-25（问卷 1225-筹划日志与验收联动）：筹划验收 + 自动日志 + 接力链 ──
  {
    const beforeAccept = shape.readShapeRecord(id).record
    const logA = logsService.createLog('谈筹划：一屏看施工进度的小工具', 'newproj', '由筹划页派给 DSH 开始对话。', undefined, {
      fromShape: id, agentName: 'DSH', nextSteps: '第一轮下一步：把说明问完',
    })
    check('★ 自动日志：createLog 接受 fromShape 并落盘（返回 id）',
      logA.ok === true && !!logA.data?.id, JSON.stringify(logA).slice(0, 180))
    const logB = logsService.createLog('开工接力：一屏看施工进度的小工具', 'newproj', '由筹划页派给 DSH 开工。', undefined, {
      fromShape: id, continueFrom: logA.data.id, agentName: 'DSH', nextSteps: '',
    })
    const gotA = logsService.getLog(logA.data.id)
    const gotB = logsService.getLog(logB.data.id)
    check('★ 自动日志：from_shape 读回不丢，承接日志的 continueFrom 指向上一轮（接力链）',
      gotA && gotA.fromShape === id && gotB && gotB.fromShape === id && gotB.continueFrom === logA.data.id,
      JSON.stringify({ a: gotA && gotA.fromShape, b: gotB && gotB.fromShape, cf: gotB && gotB.continueFrom }))
    const rawLog = fs.readFileSync(path.join(TMP, 'docs', '执行日志', logA.data.id + '.md'), 'utf8')
    check('★ 自动日志：frontmatter 真落 from_shape（不是只在内存里）',
      /from_shape:\s*/.test(rawLog) && rawLog.indexOf(id) >= 0, rawLog.slice(0, 120))
    check('★ 自动日志：logsForShape 按创建先后返回全部关联日志（含 对话 + 开工）',
      logsService.logsForShape(id).map((l) => l.id).join(',') === [logA.data.id, logB.data.id].join(','),
      JSON.stringify(logsService.logsForShape(id).map((l) => l.id)))
    // 2026-12-26 定位：筹划的关联日志 = 整条执行日志接力链；日志页 / 筹划页续写的普通日志没有
    // from_shape，只靠 continues_from 接在链尾，也必须回到这间筹划的关联日志里。
    const logC = logsService.createLog('方寸-1226', 'newproj', '本轮普通接力内容', undefined, {
      continueFrom: logB.data.id, nextSteps: '下一轮：把导出补上', priority: '高',
    })
    const chainC = logsService.logsForShape(id)
    check('★★ 普通续写日志（无 from_shape）也进筹划整条链，链尾是它',
      logC.ok === true && chainC.map((l) => l.id).join(',') === [logA.data.id, logB.data.id, logC.data.id].join(',')
        && chainC[chainC.length - 1].id === logC.data.id
        && !chainC[chainC.length - 1].fromShape
        && chainC[chainC.length - 1].continueFrom === logB.data.id,
      JSON.stringify(chainC.map((l) => ({ id: l.id, fromShape: l.fromShape, cf: l.continueFrom }))))
    const otherSeed = logsService.createLog('别的筹划开工', 'newproj', '别的筹划', undefined, {
      fromShape: 'sh-other', continueFrom: logB.data.id,
    })
    const otherChild = logsService.createLog('别的筹划普通接力', 'newproj', '别的筹划', undefined, {
      continueFrom: otherSeed.data.id,
    })
    check('★ 链里夹进别的筹划徽章节点时不串进本筹划（也不把本筹划串过去）',
      logsService.logsForShape(id).map((l) => l.id).join(',') === [logA.data.id, logB.data.id, logC.data.id].join(',')
        && logsService.logsForShape('sh-other').map((l) => l.id).join(',') === [otherSeed.data.id, otherChild.data.id].join(','),
      JSON.stringify({ mine: logsService.logsForShape(id).map((l) => l.id), other: logsService.logsForShape('sh-other').map((l) => l.id) }))
    logsService.updateLog(logA.data.id, { nextSteps: '改过' })
    check('  自动日志：改下一步不会把 from_shape 写丢（parse→render 白名单没漏）',
      logsService.getLog(logA.data.id)?.fromShape === id)
    const notShape = logsService.logsForShape('sh-not-there')
    check('  logsForShape 不串到别的筹划', notShape.length === 0, JSON.stringify(notShape))

    const earlyAccept = shape.acceptShapeRecord('sh-not-there')
    check('反例：没有的筹划不能验收', earlyAccept.ok === false)
    const acc = shape.acceptShapeRecord(id)
    check('★ 筹划验收：dispatched → accepted，带验收时间',
      acc.ok === true && acc.record?.status === 'accepted' && !!acc.record?.acceptedAt,
      JSON.stringify(acc).slice(0, 160))
    const redispatchWhileAccepted = shape.markShapeDispatched(id)
    check('★ 已验收不能再重派：先撤回验收', redispatchWhileAccepted.ok === false)
    const reopened = shape.reopenShapeAcceptance(id)
    check('★ 撤回验收：accepted → dispatched，清掉验收时间（留后悔药）',
      reopened.ok === true && reopened.record?.status === 'dispatched' && !reopened.record?.acceptedAt,
      JSON.stringify(reopened).slice(0, 160))
    const acceptAgain = shape.acceptShapeRecord(id)
    const reopenAgain = shape.reopenShapeAcceptance(id)
    check('  重复验收幂等 + 再撤回回到 dispatched，后续派单测试不受影响',
      acceptAgain.ok === true && reopenAgain.ok === true && beforeAccept.status === 'dispatched',
      JSON.stringify({ a: acceptAgain.ok, r: reopenAgain.ok }))
    const externalMark = shape.markShapeDispatched(id, '', '其他 AI')
    const externalRaw = JSON.parse(fs.readFileSync(file, 'utf8'))
    check('★★ 派给其他 AI 后 dispatchAgent 落盘为“其他 AI”，读回不丢',
      externalMark.ok === true && externalMark.record?.dispatchAgent === '其他 AI'
        && shape.readShapeRecord(id).record?.dispatchAgent === '其他 AI'
        && externalRaw.dispatchAgent === '其他 AI',
      JSON.stringify(externalMark).slice(0, 240))
  }

  const badId = shape.readShapeRecord('../../evil')
  check('坏 id 被拒（不读路径外的文件）', badId.ok === false)
  const noIdea = shape.createShapeRecord({ idea: '   ' })
  check('空的一句话不建记录', noIdea.ok === false)

  // ── 筹划派单（mode: shape）：不认登记项目、不拼上下文包、更不读卡 ──
  cfg.writeDispatchSettings({ enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 10 })
  const marker = ['<!-- fc-plan v1', 'mode: shape', `id: ${id}`, '-->'].join('\n')
  const sent = cp.dispatchMessageToDsh(id, 'plan', marker, Date.now())
  check('★★ 筹划派单不要求先登记项目：未登记 id 也能走同一个总闸写出',
    sent && sent.ok === true, JSON.stringify(sent).slice(0, 240))
  const dispatchDir = path.join(TMP, '.dispatch-dsh')
  const files = fs.existsSync(dispatchDir)
    ? fs.readdirSync(dispatchDir).filter((n) => /^dispatch-.*\.md$/.test(n)) : []
  const shapeFile = files.map((n) => path.join(dispatchDir, n))
    .find((p) => fs.readFileSync(p, 'utf8').indexOf('mode: shape') >= 0)
  const shapeText = shapeFile ? fs.readFileSync(shapeFile, 'utf8') : ''
  check('★★ 筹划派单正文只带 fc-plan mode: shape，不夹上下文包 / 卡 / 问卷',
    !!shapeFile && /fc-plan v1/.test(shapeText) && /mode: shape/.test(shapeText)
      && !/agent 上下文包/.test(shapeText) && !/未结卡/.test(shapeText) && !/hard evidence/i.test(shapeText),
    shapeText.slice(0, 260))
  check('没有把筹划单写进规划文档 / 问卷 / 决定目录',
    !fs.existsSync(path.join(TMP, 'task-data', '规划'))
      && !fs.existsSync(path.join(TMP, 'task-data', '问卷'))
      && !fs.existsSync(path.join(TMP, 'task-data', '需求')),
    '')

  // 2026-12-27（用户 2026-12-26 第 1/2 条）：随便聊一聊、不落项目的筹划要能收尾
  const cancelTarget = shape.createShapeRecord({ idea: '随便聊聊要不要换订阅（不落项目）' })
  const cancelId = cancelTarget.record.id
  const cancelSrc = path.join(TMP, 'task-data', '筹划', cancelId + '.json')
  const cancelled = shape.cancelShapeRecord(cancelId)
  const cancelDest = path.join(shape.cancelledShapeDir(), cancelId + '.json')
  check('★★ 撤销筹划：记录移到 .cancelled（不物理删除），列表与 read 不再显示它',
    cancelled.ok === true && !fs.existsSync(cancelSrc) && fs.existsSync(cancelDest)
      && shape.listShapeRecords().records.every((r) => r.id !== cancelId)
      && shape.readShapeRecord(cancelId).exists === false
      && JSON.parse(fs.readFileSync(cancelDest, 'utf8')).cancelledAt,
    JSON.stringify(cancelled))
  const cancelAgain = shape.cancelShapeRecord(cancelId)
  check('反例：已经撤销的筹划不能再撤销', cancelAgain.ok === false, JSON.stringify(cancelAgain))

  // ── 2026-12-27：筹划关联规则定稿落地（前向闭包 / 徽章归属 / 老链接管 / 判否关张 /
  //    验收不加自动钩子 / 开工简报与提示词精简）─────────────────────────────
  {
    const makeReady = (idea, opts = {}) => {
      const s = shape.createShapeRecord({ idea })
      const f = path.join(TMP, 'task-data', '筹划', s.record.id + '.json')
      const raw = JSON.parse(fs.readFileSync(f, 'utf8'))
      raw.status = 'ready'
      raw.doc = Object.assign({
        what: '一屏看施工进度的小工具',
        problem: '进度散在表格里',
        usage: '打开 → 选工程 → 一屏看',
        principles: '不替用户排期',
        tech: '本地网页；否掉桌面壳',
        rules: '打开即看；空数据说没有工程',
        acceptance: '打开无报错；三个工程都能显示',
      }, opts.doc || {})
      raw.sheet = opts.sheet || {
        flow: '打开 → 选工程 → 一屏看 → 派单',
        scope: [{ item: '进度屏', do: '一屏看', dont: '成本核算', later: '多人协作', why: '先解决看不全' }],
        decisions: [{ question: '先给谁用？', chosen: '项目经理', rejected: '班组长', why: '先解决看不全' }],
      }
      if (opts.brief !== undefined) raw.brief = opts.brief
      fs.writeFileSync(f, JSON.stringify(raw, null, 2) + '\n', 'utf8')
      return s.record.id
    }

    // 1) 前向闭包 + 徽章归属
    {
      const rootLog = logsService.createLog('更早的普通日志', 'newproj', 'root', undefined, { nextSteps: 'root 下一步' })
      const seedF = logsService.createLog('前向种子', 'newproj', 'seed', undefined, {
        fromShape: id, continueFrom: rootLog.data.id,
      })
      const plainF = logsService.createLog('前向普通后继', 'newproj', 'plain', undefined, {
        continueFrom: seedF.data.id,
      })
      const seedOwn2 = logsService.createLog('同筹划第二个徽章', 'newproj', 'seed2', undefined, {
        fromShape: id, continueFrom: plainF.data.id,
      })
      const plainF2 = logsService.createLog('第二段普通后继', 'newproj', 'plain2', undefined, {
        continueFrom: seedOwn2.data.id,
      })
      const foreignSeed = logsService.createLog('别家徽章', 'newproj', 'foreign', undefined, {
        fromShape: 'sh-foreign-forward', continueFrom: plainF2.data.id,
      })
      const foreignChild = logsService.createLog('别家普通后继', 'newproj', 'foreign child', undefined, {
        continueFrom: foreignSeed.data.id,
      })
      const fIds = logsService.logsForShape(id).map((l) => l.id)
      check('★★ 前向闭包：种子只认徽章、只沿 continues_from 往后走，不回溯祖先',
        fIds.includes(seedF.data.id) && fIds.includes(plainF.data.id)
          && fIds.includes(seedOwn2.data.id) && fIds.includes(plainF2.data.id)
          && !fIds.includes(rootLog.data.id)
          && !fIds.includes(foreignSeed.data.id) && !fIds.includes(foreignChild.data.id),
        JSON.stringify({ root: rootLog.data.id, fIds }))
      const foreignIds = logsService.logsForShape('sh-foreign-forward').map((l) => l.id)
      check('★★ 徽章归属：别家徽章是边界，别家闭包只含它和它的后继，不吞并本筹划',
        foreignIds.includes(foreignSeed.data.id) && foreignIds.includes(foreignChild.data.id)
          && !foreignIds.includes(plainF2.data.id) && !foreignIds.includes(seedOwn2.data.id),
        JSON.stringify(foreignIds))
    }

    // 2) 在跑老链接管：只从指定的当前链尾往后算，不回看上游
    {
      const adoptId = makeReady('老链接管测试')
      const earlyAdopt = shape.adoptShapeLog(adoptId, 'not-a-log')
      check('反例：还没签收的筹划不能接管在跑日志', earlyAdopt.ok === false, JSON.stringify(earlyAdopt))
      shape.signShapeRecord(adoptId)
      shape.linkShapeProject(adoptId, 'newproj')

      const old1 = logsService.createLog('老链 1', 'newproj', 'old1')
      const old2 = logsService.createLog('老链 2', 'newproj', 'old2', undefined, { continueFrom: old1.data.id })
      const old3 = logsService.createLog('老链 3', 'newproj', 'old3', undefined, { continueFrom: old2.data.id })
      const notTail = shape.adoptShapeLog(adoptId, old2.data.id)
      check('反例：只能接管当前链尾（后面还有续写的节点被拒）', notTail.ok === false && /链尾/.test(notTail.error || ''), JSON.stringify(notTail))
      const adopted = shape.adoptShapeLog(adoptId, old3.data.id)
      const oldLog = logsService.getLog(old3.data.id)
      check('★★ 接管老链尾：只给它盖本筹划徽章，不改日志状态、不动筹划状态',
        adopted.ok === true && oldLog.fromShape === adoptId
          && oldLog.status === 'active' && shape.readShapeRecord(adoptId).record.status === 'project',
        JSON.stringify({ ok: adopted.ok, fromShape: oldLog && oldLog.fromShape, status: oldLog && oldLog.status }))
      const afterAdopt = logsService.logsForShape(adoptId).map((l) => l.id)
      check('★★ 接管后只从该节点往后算：不含上游 old1 / old2',
        afterAdopt.includes(old3.data.id) && !afterAdopt.includes(old1.data.id) && !afterAdopt.includes(old2.data.id),
        JSON.stringify(afterAdopt))
      const old4 = logsService.createLog('老链 4（接管后新续写）', 'newproj', 'old4', undefined, { continueFrom: old3.data.id })
      const afterNext = logsService.logsForShape(adoptId).map((l) => l.id)
      check('★ 接管后继续往后写：新续写日志自然归入同一筹划，仍不含上游',
        afterNext.includes(old3.data.id) && afterNext.includes(old4.data.id)
          && !afterNext.includes(old1.data.id) && !afterNext.includes(old2.data.id),
        JSON.stringify(afterNext))
      const adoptId2 = makeReady('另一份筹划来抢链尾')
      shape.signShapeRecord(adoptId2)
      const stealInherited = shape.adoptShapeLog(adoptId2, old4.data.id)
      check('反例：继承节点也已有归属，别家筹划不能抢走它',
        stealInherited.ok === false && /筹划/.test(stealInherited.error || ''), JSON.stringify(stealInherited))
      const stealBadge = shape.adoptShapeLog(adoptId2, old3.data.id)
      check('反例：已经有别家筹划徽章的日志不能抢', stealBadge.ok === false, JSON.stringify(stealBadge))
      const again = shape.adoptShapeLog(adoptId, old3.data.id)
      check('★ 同一筹划重复接管同一节点幂等（already）', again.ok === true && again.already === true)
    }

    // 3) 判否 / 关张：只在人点；关张后不再派单、不再接后继；日志原样保留
    {
      const rejId = makeReady('判否关张测试')
      shape.signShapeRecord(rejId)
      const rejLog = logsService.createLog('谈筹划：判否关张测试', 'newproj', '谈筹划正文', undefined, {
        fromShape: rejId, agentName: 'DSH', nextSteps: '等在 DSH 里把说明问完并写回',
      })
      const rejChild = logsService.createLog('谈筹划续写', 'newproj', '续写正文', undefined, {
        continueFrom: rejLog.data.id,
      })
      const before = logsService.logsForShape(rejId).map((l) => ({ id: l.id, status: l.status, running: l.running }))
      const rejected = shape.rejectShapeRecord(rejId)
      check('★★ 用户手动判否：状态 rejected，带 rejectedAt',
        rejected.ok === true && rejected.record.status === 'rejected' && !!rejected.record.rejectedAt,
        JSON.stringify(rejected).slice(0, 180))
      const after = logsService.logsForShape(rejId).map((l) => ({ id: l.id, status: l.status, running: l.running }))
      check('★★ 判否不自动改日志状态、不删日志（整条链原样保留）',
        after.length === before.length && JSON.stringify(after) === JSON.stringify(before)
          && !!logsService.getLog(rejLog.data.id) && !!logsService.getLog(rejChild.data.id),
        JSON.stringify({ before, after }))
      const blocked = [
        ['sign', shape.signShapeRecord(rejId)],
        ['dispatch', shape.markShapeDispatched(rejId)],
        ['talk', shape.markShapeTalking(rejId)],
        ['link', shape.linkShapeProject(rejId, 'newproj')],
        ['accept', shape.acceptShapeRecord(rejId)],
        ['prompt', shape.shapeWorkPrompt(rejId)],
      ]
      check('★★ 判否关张后不再派单 / 不再接后继但日志原样（签收 / 派单 / 对话 / 挂项目 / 验收 / 提示词全拒）',
        blocked.every(([, x]) => x && x.ok === false),
        JSON.stringify(blocked.map(([k, x]) => [k, x && x.ok, x && x.error])))
      const rejAgain = shape.rejectShapeRecord(rejId)
      check('判否幂等：再点一次仍是已判否', rejAgain.ok === true && rejAgain.record.status === 'rejected')

      // 没有后继不等于立不住：不做自动判否
      const quietId = makeReady('没有后继也不自动判否')
      const signedQuiet = shape.signShapeRecord(quietId)
      const quietRec = shape.readShapeRecord(quietId).record
      check('★★ 没有后继不等于立不住：签收后无日志也不自动判否',
        signedQuiet.ok === true && quietRec.status === 'signed' && !quietRec.rejectedAt,
        JSON.stringify(quietRec).slice(0, 160))
    }

    // 4) 验收不加自动钩子
    {
      const accId = makeReady('验收不自动测试')
      shape.signShapeRecord(accId)
      shape.linkShapeProject(accId, 'newproj')
      shape.markShapeDispatched(accId)
      const accLog = logsService.createLog('开工：验收不自动测试', 'newproj', '干活', undefined, {
        fromShape: accId, agentName: 'DSH',
      })
      const done = logsService.completeLog(accLog.data.id, null, '')
      const rec = shape.readShapeRecord(accId).record
      check('★★ 验收不加自动钩子：日志完成不自动验收筹划，仍等用户手动点',
        done.ok === true && rec.status === 'dispatched' && !rec.acceptedAt,
        JSON.stringify({ logDone: done.ok, shape: rec.status, acceptedAt: rec.acceptedAt }))
    }

    // 5) 开工简报字段 + 提示词精简：字数与验收原文逐字断言
    {
      const accHead = '验收标准：第一行\n\n第二行  两个空格\n'
      const acc903 = (accHead + '乙'.repeat(903)).slice(0, 903)
      const brief800 = ('开工简报：\n- 目标与交付物：写清楚\n- 硬边界：不扩范围\n- 已定技术约束：本地实现\n'
        + '丙'.repeat(800)).slice(0, 800)
      const briefId = makeReady('简报字数与验收原文测试', {
        doc: {
          what: '简报测试目标',
          problem: '问题标记-不应出现在提示词',
          rules: '内部规则标记-不应出现在提示词',
          acceptance: acc903,
        },
        brief: brief800,
      })
      shape.signShapeRecord(briefId)
      shape.linkShapeProject(briefId, 'newproj')
      const rec = shape.readShapeRecord(briefId).record
      check('★★ 签收冻结开工简报字段：800 字完整保留',
        rec.brief === brief800 && Array.from(rec.brief).length === 800,
        JSON.stringify({ len: rec.brief && Array.from(rec.brief).length }))
      const wp = shape.shapeWorkPrompt(briefId)
      check('★★ 精简提示词只发简报 + 验收原文：不再内联整份说明 / 一眼全 / 已否列表',
        wp.ok === true && /## 开工简报/.test(wp.text || '')
          && /## 验收标准（原文，一字不改）/.test(wp.text || '')
          && !/## 一眼全/.test(wp.text || '')
          && !/被否掉的选项/.test(wp.text || '')
          && !/问题标记-不应出现在提示词/.test(wp.text || '')
          && !/内部规则标记-不应出现在提示词/.test(wp.text || ''),
        String(wp.text || '').slice(0, 240))
      check('★★ 验收标准与签收稿逐字相等（不改写、不 trim、不截断）',
        wp.ok === true && String(wp.text || '').includes(acc903)
          && Array.from(acc903).length === 903,
        JSON.stringify({ acceptanceLen: Array.from(acc903).length, chars: wp.chars }))
      check('★★ 字数断言：800 字简报 + 903 字验收原文，总字数 ≤ 2000',
        wp.ok === true && typeof wp.chars === 'number' && wp.chars === String(wp.text || '').length
          && wp.chars <= 2000 && wp.chars > 903,
        JSON.stringify({ chars: wp.chars }))

      // 旧版筹划没有 brief：按签收稿摘录，仍受同一字数约束
      const fbId = makeReady('旧版缺简报', {
        doc: {
          what: '目标甲'.repeat(120),
          principles: '边界乙'.repeat(90),
          tech: '技术丙'.repeat(90),
          acceptance: acc903,
        },
      })
      shape.signShapeRecord(fbId)
      const fb = shape.readShapeRecord(fbId).record
      const fbPrompt = shape.shapeWorkPrompt(fbId)
      check('★★ 旧版筹划缺 brief：签收时按签收稿摘录 ≤800 字，不改用户原文',
        !!fb.brief && Array.from(fb.brief).length <= 800
          && fb.brief.includes('目标甲') && fb.doc.what.startsWith('目标甲')
          && fbPrompt.ok === true && fbPrompt.text.includes(acc903),
        JSON.stringify({ briefLen: fb.brief && Array.from(fb.brief).length, chars: fbPrompt.chars }))
      check('★ 旧版摘录后同样压进 2000 字以内', fbPrompt.ok === true && fbPrompt.chars <= 2000,
        JSON.stringify({ chars: fbPrompt.chars }))

      // 接力附言：默认只带上一轮“下一步”（≤500 字），全文默认关
      const prevContent = '上一轮正文标记：' + '丁'.repeat(1600)
      const prevNext = '下一步：' + '戊'.repeat(600)
      const relayLog = logsService.createLog('上一轮接力日志', 'newproj', prevContent, undefined, {
        fromShape: briefId, nextSteps: prevNext,
      })
      const wpRelay = shape.shapeWorkPrompt(briefId)
      const nextBlock = String(wpRelay.text || '').split('下一步：\n\n')[1] || ''
      const nextLine = nextBlock.split('\n\n')[0] || ''
      check('★★ 接力附言默认只带上一条日志的“下一步”且 ≤500 字，不附全文',
        wpRelay.ok === true && String(wpRelay.text || '').includes(`上一轮日志：${relayLog.data.id}`)
          && nextLine.length > 0 && nextLine.length <= 500
          && nextLine.includes('戊')
          && !String(wpRelay.text || '').includes('上一轮正文标记'),
        JSON.stringify({ nextLen: nextLine.length, tail: String(wpRelay.text || '').slice(-120) }))
      const wpFull = shape.shapeWorkPrompt(briefId, { includeFull: true })
      check('★★ 附全文是默认关闭的选项：显式勾选才带上上一轮全文',
        wpFull.ok === true && String(wpFull.text || '').includes('上一轮全文：')
          && String(wpFull.text || '').includes('上一轮正文标记')
          && String(wpFull.text || '').includes('丁'.repeat(100)),
        String(wpFull.text || '').slice(-180))
      const wpNoRelay = shape.shapeWorkPrompt(briefId, { relay: false })
      check('★ 可选接力附言可关掉（relay=false → 不带上一轮）',
        wpNoRelay.ok === true && !String(wpNoRelay.text || '').includes('上一轮接力'))
    }
  }

  // ── 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：doc.acceptance 里的四类判据 ─────────
  {
    const shared = require(path.join(REPO, 'desktop', 'dist', 'shared', 'shapePlanning.js'))
    const accept = require(path.join(DIST, 'shape-acceptance.js'))
    fs.writeFileSync(path.join(TMP, 'repo', 'ok.txt'), 'MARK-42\nline2\n', 'utf8')
    const accLines = [
      '- file: ok.txt 存在',
      "- str: ok.txt 含 'MARK-42'",
      '- num: ok.txt 行数 >= 1',
      '- file: nope.txt 存在',
      '- cmd: node -v',
      '- num: ok.txt 行数 >= abc',
    ]
    const parsed = shared.shapeAcceptanceCriteria('机检：\n' + accLines.join('\n') + '\n人检：给用户看一眼。')
    check('★★ shapeAcceptanceCriteria 只抽四类判据行（列表前缀剥掉；散文不当判据）',
      parsed.length === 6 && parsed[0] === 'file: ok.txt 存在' && parsed[2] === 'num: ok.txt 行数 >= 1'
        && !parsed.some((x) => x.indexOf('人检') >= 0),
      JSON.stringify(parsed))
    check('★ 没有前缀的散文（“机检：打开页面无报错”）→ 0 条（纯人检，不假绿）',
      shared.shapeAcceptanceCriteria('机检：打开页面无报错；三个工程都能显示。人检：给用户看一眼。').length === 0)
    check('★ 判据去重保序',
      shared.shapeAcceptanceCriteria('- file: a.txt 存在\nfile: a.txt 存在\nnum: a.txt 行数 >= 1').join('|')
        === 'file: a.txt 存在|num: a.txt 行数 >= 1')

    const created = shape.createShapeRecord({ idea: '验收加机检样例', project: 'newproj' })
    const accFile = path.join(TMP, 'task-data', '筹划', created.record.id + '.json')
    const accRaw = JSON.parse(fs.readFileSync(accFile, 'utf8'))
    accRaw.status = 'signed'
    accRaw.doc = { what: '样例', problem: '', usage: '', principles: '', tech: '', rules: '', acceptance: '机检：\n' + accLines.join('\n') + '\n人检：看一眼。' }
    fs.writeFileSync(accFile, JSON.stringify(accRaw, null, 2) + '\n', 'utf8')
    const ran = await accept.checkShapeAcceptance({ id: created.record.id })
    check('★★ checkShapeAcceptance 真跑四类判据：4 过 / 1 未过 / 1 判不了（unknown 不算通过）',
      ran.ok === true && ran.hasCriteria === true && ran.criteria.length === 6
        && ran.total === 6 && ran.passed === 4 && ran.failed === 1 && ran.unknown === 1
        && ran.repo === path.join(TMP, 'repo'),
      JSON.stringify({ total: ran.total, passed: ran.passed, failed: ran.failed, unknown: ran.unknown, repo: ran.repo, states: (ran.results || []).map((x) => x.state) }))

    const noCrit = shape.createShapeRecord({ idea: '没有机检判据的样例' })
    const noFile = path.join(TMP, 'task-data', '筹划', noCrit.record.id + '.json')
    const noRaw = JSON.parse(fs.readFileSync(noFile, 'utf8'))
    noRaw.status = 'signed'
    noRaw.doc = { what: '样例', problem: '', usage: '', principles: '', tech: '', rules: '', acceptance: '机检：打开页面无报错，人看一眼。' }
    fs.writeFileSync(noFile, JSON.stringify(noRaw, null, 2) + '\n', 'utf8')
    const ranNone = await accept.checkShapeAcceptance({ id: noCrit.record.id })
    check('★ 没有四类判据 → hasCriteria=false、0 结果（不假绿）',
      ranNone.ok === true && ranNone.hasCriteria === false && ranNone.total === 0 && ranNone.results.length === 0,
      JSON.stringify({ hasCriteria: ranNone.hasCriteria, total: ranNone.total }))
    const badId = await accept.checkShapeAcceptance({ id: 'sh-nope' })
    check('反例：读不到的筹划 id → ok:false（不假装跑过）', badId.ok === false, JSON.stringify(badId).slice(0, 120))
    check('★ 相对路径根：显式 repo > 项目登记的仓库 > 数据目录',
      accept.resolveShapeRepo('newproj') === path.join(TMP, 'repo')
        && accept.resolveShapeRepo('newproj', path.join(TMP, 'other')) === path.join(TMP, 'other')
        && accept.resolveShapeRepo('') === TMP,
      JSON.stringify({ byProject: accept.resolveShapeRepo('newproj'), explicit: accept.resolveShapeRepo('newproj', path.join(TMP, 'other')), none: accept.resolveShapeRepo('') }))
  }

  // ── 2026-12-30（卡 1229 筹划验收加机检 · B）：acceptanceChecks / acceptanceHuman 结构化 + 旧记录兼容 ──
  {
    const shared = require(path.join(REPO, 'desktop', 'dist', 'shared', 'shapePlanning.js'))
    check('★★ B：新字段 acceptanceChecks 优先；非四类行不冒充机检；旧记录回退解析 acceptance 原文',
      shared.shapeDocCheckLines({ acceptance: '人看：能说出来', acceptanceChecks: ['- file: a.txt 存在', 'not a check'] }).join('|') === 'file: a.txt 存在'
        && shared.shapeDocCheckLines({ acceptance: '- cmd: node -v\n人看' }).join('|') === 'cmd: node -v'
        && shared.shapeDocHumanLines({ acceptanceHuman: ['- 给用户看一眼', '能说出卡在哪'] }).join('|') === '给用户看一眼|能说出卡在哪'
        && shared.shapeHasMachineCheck({ acceptance: '只有散文' }) === false)
    const mk = (idea, doc) => {
      const c = shape.createShapeRecord({ idea })
      const f = path.join(TMP, 'task-data', '筹划', c.record.id + '.json')
      const raw = JSON.parse(fs.readFileSync(f, 'utf8'))
      raw.status = 'ready'
      raw.doc = doc
      raw.sheet = { flow: '流程', scope: [{ item: '屏' }], decisions: [{ question: '给谁' }] }
      raw.brief = '目标与交付物：甲'
      fs.writeFileSync(f, JSON.stringify(raw, null, 2) + '\n', 'utf8')
      return c.record.id
    }
    const newId = mk('结构化验收样例', {
      what: '甲', problem: '乙', usage: '丙', principles: '丁', tech: '戊', rules: '己',
      acceptance: '打开无报错；给用户看一眼',
      acceptanceChecks: ['file: ok.txt 存在', "str: ok.txt 含 'MARK-42'"],
      acceptanceHuman: ['给用户看一眼，能说出当前卡在哪'],
    })
    const readNew = shape.readShapeRecord(newId)
    check('★★ B：结构化字段读得回（acceptanceChecks / acceptanceHuman 不被 normalize 吃掉）',
      readNew.ok === true && readNew.record.doc.acceptanceChecks.length === 2
        && readNew.record.doc.acceptanceHuman.length === 1,
      JSON.stringify(readNew.record.doc))
    const accNew = shape.signShapeRecord(newId)
    check('★★ B：带新字段的筹划签收通过（至少 1 条机检）', accNew.ok === true && accNew.status === 'signed', JSON.stringify(accNew).slice(0, 160))
    const mdNew = shape.exportShapeMarkdown(newId)
    const mdText = mdNew.ok ? fs.readFileSync(mdNew.path, 'utf8') : ''
    check('★★ B：导出说明包含机检判据 / 人检条目',
      mdNew.ok === true && mdText.indexOf('### 机检判据') >= 0 && mdText.indexOf('file: ok.txt 存在') >= 0
        && mdText.indexOf('### 人检条目') >= 0 && mdText.indexOf('能说出当前卡在哪') >= 0,
      mdText.slice(0, 220))
    const wpNew = shape.shapeWorkPrompt(newId)
    check('★★ B：开工任务书包含机检判据与人检条目（签收后）',
      wpNew.ok === true && String(wpNew.text || '').indexOf('## 验收标准（机检 / 人检）') >= 0
        && String(wpNew.text || '').indexOf('- file: ok.txt 存在') >= 0
        && String(wpNew.text || '').indexOf('人检条目：') >= 0,
      String(wpNew.text || '').slice(-260))
    const badNewId = mk('没有机检的筹划', {
      what: '甲', problem: '乙', usage: '丙', principles: '丁', tech: '戊', rules: '己',
      acceptance: '只有散文：打开无报错', acceptanceChecks: [], acceptanceHuman: ['人看'],
    })
    const badSign = shape.signShapeRecord(badNewId)
    check('★★ B：新字段 acceptanceChecks 为空 → 签收被拦（至少 1 条机检）',
      badSign.ok === false && /机检判据/.test(String(badSign.error || '')), JSON.stringify(badSign).slice(0, 160))
    const legacyId = mk('旧记录兼容', {
      what: '甲', problem: '乙', usage: '丙', principles: '丁', tech: '戊', rules: '己',
      acceptance: '旧记录只有散文：打开无报错',
    })
    const legacySign = shape.signShapeRecord(legacyId)
    check('★★ B：旧记录（没有 acceptanceChecks 字段）仍可签收 / 验收（不拿新规卡旧数据）',
      legacySign.ok === true && legacySign.status === 'signed', JSON.stringify(legacySign).slice(0, 160))
  }

  // ── 2026-12-31（卡 1231）：暂停筹划是 talking 上的附加标记：读得回、方寸写状态时不丢、签收清掉 ──
  {
    const shared = require(path.join(REPO, 'desktop', 'dist', 'shared', 'shapePlanning.js'))
    const c = shape.createShapeRecord({ idea: '暂停筹划标记' })
    const f = path.join(TMP, 'task-data', '筹划', c.record.id + '.json')
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'))
    raw.status = 'talking'
    raw.pausedAt = '2026-12-31T01:00:00.000Z'
    fs.writeFileSync(f, JSON.stringify(raw, null, 2) + '\n', 'utf8')
    const r1 = shape.readShapeRecord(c.record.id)
    check('★★ 暂停标记 pausedAt 读得回（normalize 不吃掉）',
      r1.ok === true && r1.record.pausedAt === '2026-12-31T01:00:00.000Z' && shared.shapePaused(r1.record) === true,
      JSON.stringify(r1.record.pausedAt))
    check('★ shapePaused 只认 talking / draft：ready 不算暂停，空的 pausedAt 也不算',
      shared.shapePaused({ status: 'ready', pausedAt: '2026-12-31T01:00:00.000Z' }) === false
        && shared.shapePaused({ status: 'talking', pausedAt: '' }) === false
        && shared.shapePaused({ status: 'talking', pausedAt: '2026-12-31T01:00:00.000Z' }) === true)
    const tl = shape.markShapeTalking(c.record.id)
    const afterTalking = shape.readShapeRecord(c.record.id).record.pausedAt
    check('★★ 方寸写状态（markShapeTalking）不把 pausedAt 冲掉',
      tl.ok === true && afterTalking === '2026-12-31T01:00:00.000Z', String(afterTalking))
    raw.status = 'ready'
    raw.pausedAt = '2026-12-31T01:00:00.000Z'
    raw.doc = {
      what: '甲', problem: '乙', usage: '丙', principles: '丁', tech: '戊', rules: '己',
      acceptance: '打开无报错', acceptanceChecks: ['file: ok.txt 存在'],
    }
    raw.sheet = { flow: '流程', scope: [{ item: '屏' }], decisions: [{ question: '给谁' }] }
    raw.brief = '目标与交付物：甲'
    fs.writeFileSync(f, JSON.stringify(raw, null, 2) + '\n', 'utf8')
    const s = shape.signShapeRecord(c.record.id)
    const afterSign = shape.readShapeRecord(c.record.id).record.pausedAt
    check('★ 签收时清掉残留的 pausedAt（签收后不再显示已暂停）',
      s.ok === true && afterSign === undefined, JSON.stringify({ ok: s.ok, after: afterSign }))
  }
} catch (e) {
  fail++
  failures.push('脚本自身异常：' + (e && e.stack ? e.stack : e))
  console.log('FAIL  脚本自身异常：' + (e && e.stack ? e.stack : e))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
try { fs.rmSync(SECRET_TMP, { recursive: true, force: true }) } catch { /* ignore */ }
console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (failures.length) console.log(failures.join('\n'))
process.exit(fail ? 1 : 0)
})().catch((e) => {
  console.log('FAIL  脚本自身异常：' + (e && e.stack ? e.stack : e))
  process.exit(1)
})
