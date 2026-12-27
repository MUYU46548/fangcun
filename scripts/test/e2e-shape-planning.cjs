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

try {
  fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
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

  // 兜底开工：复制开工提示词（2026-12-23）—— 说明全文 + 项目 + 技术规范，任意 AI 可开工
  const noProjShape = shape.createShapeRecord({ idea: '还没挂项目的筹划' })
  const earlyPrompt = shape.shapeWorkPrompt(noProjShape.record.id)
  check('★ 没出稿不能生成开工提示词（不凭空开工）', earlyPrompt.ok === false, JSON.stringify(earlyPrompt))
  const wp = shape.shapeWorkPrompt(id)
  check('★★ 挂项目后可生成开工提示词：内嵌说明全文 + 验收标准 + 边界 + 项目',
    wp.ok === true && /【按筹划开工】/.test(wp.text || '')
      && /一屏看施工进度的小工具/.test(wp.text || '')
      && /打开无报错；三个工程都能显示/.test(wp.text || '')
      && /task-data\/筹划\//.test(wp.text || '')
      && /不要改 task-data\/筹划\//.test(wp.text || '')
      && /项目：newproj/.test(wp.text || ''),
    String(wp.text || '').slice(0, 240))

  const dispatched = shape.markShapeDispatched(id)
  check('派活后：project → dispatched', dispatched.ok === true && dispatched.record.status === 'dispatched')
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
