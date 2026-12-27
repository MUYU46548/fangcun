#!/usr/bin/env node
/**
 * 想法 + 项目问答 端到端可重跑检验（2026-12-23 用户签收筹划 sh-20261222-5veoec）。
 *
 * 跑法：node scripts/test/e2e-qa-ideas-redo.cjs  （先 cd desktop && npm run build）
 *
 * 覆盖：
 *  1) 问答：提问 → 在查（落盘 + 出 signed 派单）→ 模拟关掉方寸 →
 *     DSH 侧后台 agent 把答案+证据写回 → 重开方寸看到“有答案/新”→ 标已看 → 证据文件真实存在；
 *  2) 想法：记下 → 发起筹划（出 mode:shape 派单）→ DSH 筹划面板答到“行了”出稿 →
 *     方寸读回自动变“有稿待签收”→ 方寸签收 → “已签收”；
 *  3) 不自动立项 / 不建卡 / 不自动派活：整个过程任务卡、待办、项目登记数不变；
 *  4) 防丢：问答在方寸“关掉”后（主进程模块重载前）仍由 DSH 侧写回，重开还在。
 *
 * 使用临时数据根，不碰真实 task-data / ideas / 筹划。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { pathToFileURL } = require('url')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const PLUGIN = process.env.FC_PLUGIN_DIR || path.join(REPO, '..', 'dsh-fangcun')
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
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}   → ${detail}`) }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-qa-ideas-'))
const SECRET_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-qa-secret-'))
process.env.FC_DISPATCH_SECRET_PATH = path.join(SECRET_TMP, 'dispatch-secret')

function freshMain(rel) {
  const full = path.join(DIST, rel)
  delete require.cache[require.resolve(full)]
  return require(full)
}

;(async () => {
  const repoDir = path.join(TMP, 'repo-demo')
  fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
  fs.writeFileSync(path.join(repoDir, 'src', 'app.ts'), [
    'export function dashboard() {',
    '  return "ready"',
    '}',
    '',
  ].join('\n'), 'utf-8')
  fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
  fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
    'members: []',
    'projects:',
    '  - id: demo',
    '    name: 演示项目',
    '    repo: ' + JSON.stringify(repoDir),
    '    status: 在做',
    'released: []',
    '',
  ].join('\n'), 'utf-8')
  // 一张带唯一标记的任务卡：QA 的派单正文不许把任务卡/日志/决定拼进去当输入
  fs.writeFileSync(path.join(TMP, 'task-data', 'task-20261223-001.md'), [
    '---',
    'id: task-20261223-001',
    'title: 不该出现在问答输入里的卡',
    'project: [demo]',
    'status: 待办',
    'priority: 中',
    '---',
    '',
    'UNIQUE_TASK_CARD_MARKER_9f3a',
    '',
  ].join('\n'), 'utf-8')
  // 打开派单总闸（默认关）；冷却 0 让本检验连续派两单
  fs.mkdirSync(path.join(TMP, '.dispatch-dsh'), { recursive: true })
  fs.writeFileSync(path.join(TMP, '.dispatch-dsh', 'dispatch-settings.json'), JSON.stringify({
    enabled: true, cooldownSec: 0, dailyCap: 50, concurrency: 10,
  }), 'utf-8')

  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const qaData = require(path.join(DIST, 'data', 'qa.js'))
  const qaService = require(path.join(DIST, 'services', 'qa.js'))
  const ideas = require(path.join(DIST, 'services', 'ideas.js'))
  const shape = require(path.join(DIST, 'data', 'shapePlanning.js'))
  const contextPack = require(path.join(DIST, 'services', 'contextPack.js'))
  const todosService = require(path.join(DIST, 'services', 'todos.js'))

  const pluginQa = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'qa.js')).href)
  const pluginShape = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'shape.js')).href)
  const pluginDispatch = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'dispatch.js')).href)

  const baseSnapshot = () => ({
    tasks: data.loadAllTasksRaw('active').length,
    todos: todosService.listTodos().length,
    shapes: shape.listShapeRecords().records.length,
    projects: data.parseRegistry(true).length,
  })
  const before = baseSnapshot()

  // ══════════════════ 1. 问答 ══════════════════
  console.log('\n---- 1. 项目问答：提问 → 在查 → 关方寸 → DSH 后台写回 → 重开标新 ----')
  const asked = qaService.askQaQuestion('demo', '现在改到哪了？还差什么？')
  check('① 提交问题 → 成功并落盘', asked.ok === true && !!asked.record, JSON.stringify(asked).slice(0, 200))
  const qaId = asked.record && asked.record.id
  check('① 状态是“在查”', asked.record && asked.record.status === '在查', asked.record && asked.record.status)
  const qaFile = path.join(TMP, 'qa', qaId + '.json')
  check('① 问题落盘在 <数据根>/qa/<id>.json（不碰 task-data 卡片）', fs.existsSync(qaFile), qaFile)
  check('① 没新增任务卡 / 待办 / 项目', (() => {
    const s = baseSnapshot()
    return s.tasks === before.tasks && s.todos === before.todos && s.projects === before.projects
  })())

  const dispatchDir = path.join(TMP, '.dispatch-dsh')
  const qaDispatchFiles = fs.readdirSync(dispatchDir).filter((n) => /^dispatch-/.test(n) && n.endsWith('.md') && n.indexOf(qaId) >= 0)
  check('① 已写出给 DSH 的派单文件（真派单管，不是方寸自己答）', qaDispatchFiles.length === 1, JSON.stringify(fs.readdirSync(dispatchDir)))
  const qaDispatchRaw = qaDispatchFiles.length ? fs.readFileSync(path.join(dispatchDir, qaDispatchFiles[0]), 'utf-8') : ''
  check('① 派单带 mode: qa 标记 + GUI 签名', /mode:\s*qa/.test(qaDispatchRaw) && /source:\s*gui/.test(qaDispatchRaw) && /sig:\s*[0-9a-f]{64}/.test(qaDispatchRaw))
  check('① 派单正文没有把任务卡 / 日志 / 决定拼进来当答案来源', qaDispatchRaw.indexOf('UNIQUE_TASK_CARD_MARKER_9f3a') < 0)
  const parsedQa = pluginDispatch.parseDispatch(qaDispatchRaw)
  check('① 插件能解析这份派单（project=问答记录 id）', !!parsedQa && parsedQa.project === qaId && parsedQa.kind === 'plan')
  const markerQa = pluginDispatch.parsePlanMarker(parsedQa ? parsedQa.body : '')
  check('① 插件识别 mode: qa', markerQa.mode === 'qa', markerQa.mode)

  // 模拟“关掉方寸”：主进程模块全丢，重开时重新读盘
  data.setDataDir(TMP)
  const qaDataReopened = freshMain('data/qa.js')
  const reopenedWhileSearching = qaDataReopened.readQaRecord(qaId)
  check('① 关掉方寸重开：问题还在、状态仍是“在查”', reopenedWhileSearching.ok && reopenedWhileSearching.exists
    && reopenedWhileSearching.record.status === '在查', JSON.stringify(reopenedWhileSearching).slice(0, 160))

  // DSH 插件后台会话：建绑定 → 读真实仓库 → 写回答案 + 证据（方寸此时是“关着”的）
  console.log('   （模拟 DSH 插件在方寸关着时消费派单并写回）')
  fs.unlinkSync(path.join(dispatchDir, qaDispatchFiles[0])) // 插件消费后会删派单
  pluginQa.attachQaSession(TMP, { sessionId: 'qa-sess-1', recordId: qaId, title: '问答 · 演示项目', cwd: repoDir })
  const badEv = pluginQa.answerQa(TMP, 'qa-sess-1', { answer: 'x', evidence: [{ path: 'src/nope.ts' }] })
  check('① 证据文件不真实存在 → 拒绝写回（不能点开的证据不算证据）', badEv.ok === false, badEv.error)
  const written = pluginQa.answerQa(TMP, 'qa-sess-1', {
    answer: '现在改到看板入口已完成（src/app.ts:1-3）；还差导出与夜间模式。',
    evidence: [
      { kind: '文件', label: '看板入口', path: 'src/app.ts', lines: '1-3', quote: 'export function dashboard() {' },
    ],
  })
  check('① DSH 插件写回答案 + 证据成功', written.ok === true && written.record.status === '有答案', JSON.stringify(written).slice(0, 200))
  check('① 答案标“新”', written.record.isNew === true)

  // 重开方寸：重新读盘, 看到答案 + 新
  const qaReopened = freshMain('data/qa.js')
  const reopenedRecord = qaReopened.readQaRecord(qaId)
  check('① 重开方寸：带答案的问题卡还在', reopenedRecord.ok && reopenedRecord.exists && reopenedRecord.record.status === '有答案'
    && /看板入口已完成/.test(reopenedRecord.record.answer), JSON.stringify(reopenedRecord.record).slice(0, 240))
  check('① 重开方寸：答案仍标“新”（没看过就该一直是新）', reopenedRecord.record.isNew === true)
  check('① 证据可点开：文件在项目仓库里真实存在', (() => {
    const ev = reopenedRecord.record.evidence[0]
    return !!ev && !!ev.path && fs.existsSync(path.join(repoDir, ev.path))
  })())
  const seen = qaReopened.markQaSeen(qaId)
  check('① 用户点开看过 → 标已看（新标记清掉，答案还在）', seen.ok === true && seen.record.isNew === false && /看板入口已完成/.test(seen.record.answer))
  const afterSeen = freshMain('data/qa.js').readQaRecord(qaId)
  check('① 标已看也落盘（关掉再开不回到“新”）', afterSeen.ok && afterSeen.record.isNew === false && afterSeen.record.seenAt !== '')

  // ══════════════════ 2. 想法 → 筹划 → 出稿 → 待签收 → 签收 ══════════════════
  console.log('\n---- 2. 想法：记下 → 发起筹划 → DSH 答到“行了”出稿回写 → 有稿待签收 → 方寸签收 ----')
  const ideaAdded = ideas.addIdea('做一个给项目问答用的后台查证小工具')
  check('② 记一条想法 → 状态“刚记下”', ideaAdded.ok === true && ideaAdded.idea.status === '刚记下', JSON.stringify(ideaAdded).slice(0, 160))
  const ideaId = ideaAdded.idea.id
  const startedShape = ideas.startIdeaShape(ideaId)
  check('② 点“发起筹划”→ 建筹划记录 + 想法变“筹划中”', startedShape.ok === true && startedShape.idea.status === '筹划中' && !!startedShape.shapeId,
    JSON.stringify(startedShape).slice(0, 200))
  const shapeId = startedShape.shapeId
  const shapeRec0 = shape.readShapeRecord(shapeId)
  check('② 筹划记录原文 = 想法原文（带上这句话去 DSH）', shapeRec0.ok && shapeRec0.record && shapeRec0.record.idea === '做一个给项目问答用的后台查证小工具')
  check('② 筹划记录落在 task-data/筹划/<id>.json', fs.existsSync(path.join(TMP, 'task-data', '筹划', shapeId + '.json')))

  const shapeMarker = ['<!-- fc-plan v1', 'mode: shape', `id: ${shapeId}`, '-->'].join('\n')
  const shapeDisp = contextPack.dispatchMessageToDsh(shapeId, 'plan', shapeMarker, Date.now(), null)
  check('② 发起筹划真的走 DSH 派单（mode: shape）', shapeDisp.ok === true, JSON.stringify(shapeDisp).slice(0, 200))
  const shapeDispatchFile = (shapeDisp.path && fs.existsSync(shapeDisp.path)) ? shapeDisp.path : ''
  check('② 派单文件落盘', !!shapeDispatchFile, String(shapeDisp.path || ''))
  const parsedShape = shapeDispatchFile ? pluginDispatch.parseDispatch(fs.readFileSync(shapeDispatchFile, 'utf-8')) : null
  check('② 插件识别 mode: shape 且记录 id 原样带上', !!parsedShape && parsedShape.project === shapeId && pluginDispatch.parsePlanMarker(parsedShape.body).mode === 'shape')

  // DSH 筹划面板：一问一答到“行了”→ 出稿
  pluginShape.attachShapeSession(TMP, { sessionId: 'shape-sess-1', recordId: shapeId, title: '筹划 · 后台查证工具', cwd: TMP })
  const asked1 = pluginShape.askShape(TMP, 'shape-sess-1', {
    question: '这个工具先给谁用？',
    options: [{ key: 'A', title: '给自己用' }, { key: 'B', title: '给团队用' }],
  })
  check('② 筹划面板摆出第一问（2 个具体选项）', asked1.ok === true, JSON.stringify(asked1).slice(0, 160))
  const picked = pluginShape.applyShapeAnswer(TMP, 'shape-sess-1', { action: 'pick', optionKey: 'A' })
  check('② 用户在面板选了 A', picked.ok === true)
  const done = pluginShape.applyShapeAnswer(TMP, 'shape-sess-1', { action: 'done' })
  check('② 用户点“行了，出稿”', done.ok === true)
  const finalized = pluginShape.finalizeShape(TMP, 'shape-sess-1', {
    doc: {
      what: '一个在后台查证项目现状的小工具',
      problem: '问项目做到哪了，方寸一直答不出来',
      usage: '在项目页问答区写一句，离开，回来看答案',
      principles: '只认真实代码 / 测试 / 会话；答案带证据',
      tech: '方寸落盘 + DSH 后台会话读仓库',
      rules: '不自动建卡、不自动派单',
      acceptance: '问答卡上有带证据的答案并标新',
    },
    sheet: {
      flow: '提问 → 后台查 → 答案带证据回贴 → 标新',
      scope: [{ item: '问答卡', do: '一个问题一张卡', dont: '不做全局入口', later: '多项目并发', why: '用户要在项目页里问' }],
      decisions: [{ question: '先给谁用？', chosen: '自己用', rejected: '给团队用', why: '先用起来' }],
    },
    brief: '目标与交付物：项目页问答写一句后后台查证，答案带证据回贴。\n硬边界：只认真实代码 / 测试 / 会话；不自动建卡、不自动派单。\n已定技术约束：方寸落盘 + DSH 后台会话读仓库；答案标新。',
    open: ['答案多久算旧'],
  })
  check('② 出稿成功（说明七节 + 一眼全的表）', finalized.ok === true && finalized.record.status === 'ready', JSON.stringify(finalized).slice(0, 200))
  check('② 出稿不等于签收（筹划记录还是 ready，不是 signed）', shape.readShapeRecord(shapeId).record.status === 'ready')

  // 方寸重开读想法 → 出稿自动回写为“有稿待签收”
  const ideasReopened = freshMain('services/ideas.js')
  const ideaAfter = ideasReopened.listIdeas().find((i) => i.id === ideaId)
  check('② 方寸读回：想法自动变“有稿待签收”', !!ideaAfter && ideaAfter.status === '有稿待签收', ideaAfter && ideaAfter.status)
  check('② 签收前不自动立项 / 不建卡 / 不派生项目（数量不变）', (() => {
    const s = baseSnapshot()
    return s.tasks === before.tasks && s.todos === before.todos && s.projects === before.projects
  })())
  const signed = ideasReopened.signIdea(ideaId)
  check('② 在方寸点签收 → 成功，想法变“已签收”', signed.ok === true && signed.idea && signed.idea.status === '已签收', JSON.stringify(signed).slice(0, 200))
  check('② 对应筹划记录同步变 signed', shape.readShapeRecord(shapeId).record.status === 'signed')
  check('② 签收后仍不自动立项 / 建卡 / 派活（任务、待办、项目数不变）', (() => {
    const s = baseSnapshot()
    return s.tasks === before.tasks && s.todos === before.todos && s.projects === before.projects
  })())
  const shapeAfter = shape.readShapeRecord(shapeId).record
  check('② 签收后筹划没有变成 project / dispatched（不替用户立项派活）',
    shapeAfter.status === 'signed' && !shapeAfter.project)

  // 关掉再开：签收状态也在
  const ideasFinal = freshMain('services/ideas.js')
  const ideaFinal = ideasFinal.listIdeas().find((i) => i.id === ideaId)
  check('② 关掉方寸重开：想法仍是“已签收”', !!ideaFinal && ideaFinal.status === '已签收')
  check('② 知识：没有新增任务卡文件（task-data 根目录只有原来那张标记卡）', (() => {
    const mds = fs.readdirSync(path.join(TMP, 'task-data')).filter((n) => n.endsWith('.md'))
    return mds.length === 1 && mds[0] === 'task-20261223-001.md'
  })(), JSON.stringify(fs.readdirSync(path.join(TMP, 'task-data'))))

  // 防丢路径明确断言
  check('③ 防丢：问答答案是在方寸“关着”的时候写回的，重开仍读到', reopenedRecord.ok && reopenedRecord.record.status === '有答案')
  check('③ 防丢：全过程记录都落盘（qa/<id>.json 与 task-data/筹划/<id>.json）',
    fs.existsSync(path.join(TMP, 'qa', qaId + '.json')) && fs.existsSync(path.join(TMP, 'task-data', '筹划', shapeId + '.json')))

  console.log(`\n通过 ${pass} / 失败 ${fail}`)
  console.log(`RESULT ${pass} / ${fail}`)
  if (fail) {
    console.error('失败项：\n- ' + failures.join('\n- '))
    process.exit(1)
  }
})().catch((e) => {
  console.error('检验脚本异常：', e && e.stack || e)
  process.exit(1)
})
