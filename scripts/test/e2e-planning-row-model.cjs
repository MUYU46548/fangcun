#!/usr/bin/env node
/**
 * 规划控制面 v0.2 · v0.1 行模型字段（2026-12-19 · 卡 e4b89f30 补全）
 *
 * 钉住：quotes / falsifier / detail / lifecycle / versions / provenance
 * 在新建行、模型改行、门禁补证、用户直改后都能落盘；旧版本整块收进 versions；
 * user / agent 的 provenance 分清；start/withdraw lifecycle；旧 JSON 不要求这些字段。
 *
 * 运行（仓库根）：cd desktop && npm run build 后 node scripts/test/e2e-planning-row-model.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'shared', 'planningControl.js')
const C = require(DIST)

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}
const pick = (rows, id) => (rows || []).find((row) => row.id === id)
const T1 = '2026-12-19T13:10:00.000Z'
const T2 = '2026-12-19T13:11:00.000Z'
const T3 = '2026-12-19T13:12:00.000Z'
const T4 = '2026-12-19T13:13:00.000Z'
const KNOWN = ['file:row.md#L1', 'file:row.md#L2', 'file:row.md#L3']
const CONTEXT = { knownEvidence: KNOWN }

const input = {
  id: 'planning-row-model',
  project: 'demo',
  at: T1,
  pack: { digest: 'sha256:pack', path: 'task-data/现状包/demo.md' },
  rows: [],
}

try {
  // 种子行带新字段也照收（CREATE 路径）
  const seed = C.createPlanningSession({
    ...input,
    id: 'planning-seed',
    rows: [{
      id: 'seed-1', kind: 'goal', text: '种子目标', evidence: ['file:row.md#L1'],
      quotes: ['种子原话'], falsifier: '种子反证', detail: { what: '种子切片' },
      lifecycle: 'active', provenance: { by: 'agent', at: T1, round: 'seed-round' }, versions: [],
    }],
  })
  const seedRow = pick(seed.brief.rows, 'seed-1')
  check('① createPlanningSession 收种子行的 quotes / falsifier / detail / lifecycle / provenance',
    seedRow && Array.isArray(seedRow.quotes) && seedRow.quotes[0] === '种子原话'
      && seedRow.falsifier === '种子反证' && seedRow.detail && seedRow.detail.what === '种子切片'
      && seedRow.lifecycle === 'active' && seedRow.provenance && seedRow.provenance.round === 'seed-round'
      && Array.isArray(seedRow.versions) && seedRow.versions.length === 0,
    JSON.stringify(seedRow))

  // 新建行：模型 plan 回合带齐新字段
  let session = C.createPlanningSession(input)
  let opened = C.openPlanningRound(session, { id: 'r1', kind: 'plan', at: T1 }, CONTEXT)
  check('② 开 r1', opened.ok === true, JSON.stringify(opened.errors))
  session = opened.session
  const submit1 = C.submitPlanningRound(session, {
    roundId: 'r1', kind: 'plan', baseRevision: 1, status: 'ok', at: T1,
    ops: [
      {
        id: 's-1', kind: 'goal', text: '第一版目标', evidence: ['file:row.md#L1'],
        quotes: ['用户原话一'], falsifier: '如果 A 则不算', detail: { what: '用户能看到目标', requirementIds: ['R-1'] },
        lifecycle: 'active', reason: 'newFact',
      },
      { id: 'g-1', kind: 'fact', text: '还没有证据的判断' },
    ],
    summary: '落一行带全字段，一行留猜',
  }, CONTEXT)
  session = submit1.session
  const r1 = pick(session.brief.rows, 's-1')
  check('③ 模型新建行落齐 quotes / falsifier / detail / lifecycle / provenance / versions',
    submit1.accepted === true && r1 && r1.quotes && r1.quotes[0] === '用户原话一'
      && r1.falsifier === '如果 A 则不算' && r1.detail && r1.detail.requirementIds[0] === 'R-1'
      && r1.lifecycle === 'active' && Array.isArray(r1.versions) && r1.versions.length === 0
      && r1.provenance && r1.provenance.by === 'agent' && r1.provenance.round === 'r1'
      && r1.provenance.at === T1 && r1.revision === 1,
    JSON.stringify(r1))

  // 模型改行：必须带新证据；旧值整块进 versions
  const revAfter1 = session.brief.revision
  opened = C.openPlanningRound(session, { id: 'r2', kind: 'plan', at: T2 }, CONTEXT)
  check('④ 有 guess 行时 nextAction 仍可开 r2', opened.ok === true && opened.roundId === 'r2', JSON.stringify(opened.errors))
  session = opened.session
  const submit2 = C.submitPlanningRound(session, {
    roundId: 'r2', kind: 'plan', baseRevision: revAfter1, status: 'ok', at: T2,
    ops: [{
      id: 's-1', text: '第二版解读', evidence: ['file:row.md#L2'],
      quotes: ['用户原话二'], falsifier: '如果 B 则不算', detail: { what: '第二版 detail' },
      lifecycle: 'active', reason: 'newFact',
    }],
    summary: '带新证据改解读',
  }, CONTEXT)
  session = submit2.session
  const r2 = pick(session.brief.rows, 's-1')
  const old2 = r2 && Array.isArray(r2.versions) ? r2.versions[0] : null
  check('⑤ 模型改行：旧版本整块进 versions，新值 / provenance / revision 对',
    submit2.accepted === true && r2 && r2.text === '第二版解读' && r2.quotes[0] === '用户原话二'
      && r2.falsifier === '如果 B 则不算' && r2.detail && r2.detail.what === '第二版 detail'
      && r2.revision === 2 && r2.versions.length === 1 && r2.provenance.by === 'agent'
      && r2.provenance.round === 'r2' && r2.provenance.at === T2,
    JSON.stringify(r2))
  check('⑤b versions[0] 是上一版整块（文本 / 原话 / 反证 / 证据 / detail / revision）',
    old2 && old2.text === '第一版目标' && old2.quotes[0] === '用户原话一'
      && old2.falsifier === '如果 A 则不算' && old2.evidence.includes('file:row.md#L1')
      && old2.detail && old2.detail.requirementIds[0] === 'R-1' && old2.revision === 1
      && old2.by === 'agent' && old2.reason === 'newFact' && old2.at === T2,
    JSON.stringify(old2))

  // 用户直改：不吃证据规则；provenance 标 user；versions 继续叠
  const userEdit = C.applyUserBriefEdit(session, {
    id: 's-1', text: '用户直接改的判断', quotes: ['用户原话三'], falsifier: '用户反证',
    detail: { what: '用户 detail' }, reason: 'user-edit',
  }, T3)
  session = userEdit.session
  const r3 = pick(session.brief.rows, 's-1')
  const old3 = r3 && r3.versions && r3.versions.length === 2 ? r3.versions[1] : null
  check('⑥ 用户直改不需要新证据：新值 / lifecycle / versions 叠第二层 / provenance=user',
    userEdit.ok === true && r3 && r3.text === '用户直接改的判断' && r3.quotes[0] === '用户原话三'
      && r3.falsifier === '用户反证' && r3.detail && r3.detail.what === '用户 detail'
      && r3.revision === 3 && r3.versions.length === 2
      && r3.provenance.by === 'user' && r3.provenance.at === T3 && old3
      && old3.text === '第二版解读' && old3.by === 'user' && old3.reason === 'user-edit',
    JSON.stringify(r3))

  // 用户撤下 / 失效 lifecycle；不改文本也记版本
  const withdraw = C.applyUserBriefEdit(session, { id: 's-1', lifecycle: 'withdrawn', reason: 'withdrawn' }, T4)
  const r4 = pick(withdraw.session.brief.rows, 's-1')
  check('⑦ 用户把 lifecycle 改 withdrawn：不要求证据、旧版再入 versions',
    withdraw.ok === true && r4 && r4.lifecycle === 'withdrawn' && r4.versions.length === 3
      && r4.versions[2].lifecycle !== 'withdrawn' && r4.revision === 4
      && r4.provenance.by === 'user' && r4.provenance.at === T4,
    JSON.stringify(r4))
  const badLifecycle = C.applyUserBriefEdit(withdraw.session, { id: 's-1', lifecycle: 'deleted' }, T4)
  check('⑦b 非法 lifecycle 明确拒，不改行', badLifecycle.ok === false
    && /lifecycle/.test(String((badLifecycle.errors || []).join(' '))), JSON.stringify(badLifecycle.errors))

  // 旧 JSON 形状（无新字段）仍照读照改（向后兼容）
  const legacyRow = { id: 'f-1', kind: 'fact', text: '旧行', evidence: ['file:row.md#L1'], dependsOn: [] }
  const legacy = C.createPlanningSession({ ...input, id: 'planning-legacy', rows: [legacyRow] })
  const legacyEdit = C.applyUserBriefEdit(legacy, { id: 'f-1', text: '旧行用户改', reason: 'user-edit' }, T3)
  const legacyRowAfter = pick(legacyEdit.session.brief.rows, 'f-1')
  check('⑧ 旧 JSON 行（无新字段）仍可读可改，改后补 versions / provenance 不报错',
    legacyEdit.ok === true && legacyRowAfter && legacyRowAfter.text === '旧行用户改'
      && legacyRowAfter.versions.length === 1 && legacyRowAfter.provenance.by === 'user'
      && legacyRowAfter.revision === 2,
    JSON.stringify(legacyRowAfter))

  check('⑨ 所有 versions 旧版本不可原地被改（JSON 深拷贝）',
    (() => {
      const before = JSON.stringify(r4.versions)
      withdraw.session.brief.rows.find((row) => row.id === 's-1').text = 'external mutation'
      return JSON.stringify(r4.versions) === before && r4.versions[0].text === '第一版目标'
    })())
} catch (error) {
  fail++
  failures.push('exception: ' + (error && error.stack || error))
  console.error('FAIL  exception →', error && error.stack || error)
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((item) => console.log('  · ' + item))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
