#!/usr/bin/env node
/**
 * 需求锁定书 e2e（2026-12-01）
 *
 * 锁定的价值一半在“定了什么”，一半在“明确还没定什么”。本套钉住：
 *   · 已锁定 = pick / amend；未决 = 反问 / 跳过 / 没答；
 *   · 你自判 / 否决 / 作废各自单列，不许混进“已锁定”；
 *   · 只从**已批准**的卷生成；未批准、已作废一律拒；
 *   · 只写 questionnaires/locks/ 一个文件：不加任务卡、不改答案文件、不新冒出一份“问卷”；
 *   · 重复生成覆盖同一份（幂等），并如实报 existed。
 *
 * 运行：node scripts/test/e2e-questionnaire-lock.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = mkTmp('qn-lock-')
const DATA = path.join(TMP, 'data')
const QDIR = path.join(DATA, 'task-data', 'questionnaires')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
for (const d of [DATA, path.join(DATA, 'task-data'), QDIR, process.env.FC_TEST_USERDATA]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'projects:\n  - id: fangcun-base\n    name: 方寸\n    repo: .\n', 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const store = require(path.join(DIST, 'main', 'data', 'questionnaires.js'))
const lockMod = require(path.join(DIST, 'shared', 'qnLock.js'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}

const QS = [
  { id: 'S1', nav: '最终形态', ask: '做一件还是两件？', options: [{ k: 'A', t: '甲', d: '便宜但慢' }, { k: 'B', t: '乙', d: '快但贵' }], line: 'S1 反例即违约', src: '四问总表' },
  { id: 'S2', nav: '存储', ask: '存哪？', options: [{ k: 'A', t: '本地', d: '离线' }, { k: 'B', t: '云', d: '要联网' }], line: 'S2 反例即违约' },
  { id: 'S3', nav: '边界', ask: '谁用？', options: [{ k: 'A', t: '个人', d: '轻' }, { k: 'B', t: '团队', d: '重' }], line: 'S3 反例即违约' },
  { id: 'S4', nav: '部署', ask: '怎么部署？', options: [{ k: 'A', t: '桌面', d: '要装机' }, { k: 'B', t: '网页', d: '要浏览器' }], line: 'S4 反例即违约' },
]
const ANS = {
  S1: { kind: 'pick', k: 'B' },
  S2: { kind: 'amend', text: '本地文件 + 版本化' },
  S3: { kind: 'askback', text: '这题问错了，先问有没有第二个使用者' },
  S4: { kind: 'skip' },
}

console.log('== ① 纯函数：已锁定 / 未决 / 自判 / 否决 / 作废分开 ==')
{
  const input = {
    deck: '方寸-锁定卷', title: '锁定卷', project: 'fangcun-base', approvedAt: '2026-12-01 10:00:00',
    generatedAt: '2026-12-01 10:05:00',
    questions: QS.concat([
      { id: 'S5', nav: '自判', ask: '颜色？', options: [{ k: 'A', t: '深', d: '费眼' }, { k: 'B', t: '浅', d: '费电' }], line: 'S5 反例' },
      { id: 'S6', nav: '否决', ask: '要 logo 吗？', options: [{ k: 'A', t: '要', d: '慢' }, { k: 'B', t: '不要', d: '丑' }], line: 'S6 反例' },
      { id: 'S7', nav: '作废', ask: '旧问题', options: [{ k: 'A', t: '甲', d: '代价' }, { k: 'B', t: '乙', d: '代价' }], line: 'S7 反例' },
    ]),
    answers: {
      ...ANS,
      S5: { kind: 'self', text: '我自己定' },
      S6: { kind: 'reject' },
      S7: { kind: 'void', text: '需求变了' },
    },
  }
  const s = lockMod.summarizeLock(input)
  check('★★ 已锁定只数 pick + amend（2）', s.locked === 2, String(s.locked))
  check('★★ 未决 = 反问 + 跳过（2）', s.askbacks.length === 1 && s.open.length === 1)
  check('★ 你自判 / 否决 / 作废各自单列', s.self.length === 1 && s.rejected.length === 1 && s.voided.length === 1)
  const md = lockMod.buildLockMarkdown(input)
  check('★★ 标题 + 来源卷 + 批准时间都在', /# 需求锁定书/.test(md) && /来源卷/.test(md) && /批准时间/.test(md))
  check('★★ 已锁定段带选择与验收线', /## 已锁定（2 条）/.test(md) && /\*\*B\. 乙\*\*/.test(md) && /S1 反例即违约/.test(md))
  check('★★ 改一句按用户原话锁定，不硬套选项', /选择（自述）：本地文件 \+ 版本化/.test(md))
  check('★★ 未决段带反问原话 + 跳过', /## 未决（2 条/.test(md) && /这题问错了/.test(md) && /S4 · 部署\*\*：还没答/.test(md))
  check('★★ 已锁定里不许混进跳过 / 反问', !/### S3[\s\S]*选择：/.test(md) && !/### S4[\s\S]*选择：/.test(md))
  check('★ 自判 / 否决 / 作废各有独立段', /## 你自判/.test(md) && /## 已否决/.test(md) && /## 已作废/.test(md))
  check('★ 作废原因保留', /需求变了/.test(md))
}

console.log('== ② 真数据：未批准拒；批准后才写，且只写一个文件 ==')
{
  const name = '方寸-锁定卷A'
  fs.writeFileSync(path.join(QDIR, name + '.md'), [
    '# ' + name, '**项目**：fangcun-base', '',
    '## S1 形态', '做一件还是两件？', '- **A. 甲**——便宜但慢', '- **B. 乙**——快但贵', '【验收线】S1 反例即违约', '',
    '## S2 存储', '存哪？', '- **A. 本地**——离线', '- **B. 云**——要联网', '【验收线】S2 反例即违约', '',
    '## S3 边界', '谁用？', '- **A. 个人**——轻', '- **B. 团队**——重', '【验收线】S3 反例即违约', '',
  ].join('\n'), 'utf-8')
  store.writeAnswers(name, { answers: { S1: { kind: 'pick', k: 'A' }, S2: { kind: 'amend', text: '本地 + 版本化' }, S3: { kind: 'askback', text: '先问第二个使用者' } } })
  const before = store.lockDeck(name)
  check('★★ 未批准 → 拒绝生成，且不落文件', before.ok === false && /没批准/.test(before.error || '') && !fs.existsSync(store.lockPathOf(name)),
    JSON.stringify(before))
  const ap = store.approveDeck(name)
  check('  夹具卷能批准', ap.ok === true, JSON.stringify(ap).slice(0, 120))
  const answersPath = path.join(QDIR, name + '.answers.json')
  const answersBefore = fs.readFileSync(answersPath, 'utf-8')
  const topBefore = fs.readdirSync(path.join(DATA, 'task-data')).sort().join(',')
  const r = store.lockDeck(name)
  check('★★ 批准后生成成功，落在 questionnaires/locks/', r.ok === true && /questionnaires[\\/]locks[\\/]/.test(r.path || ''),
    JSON.stringify(r).slice(0, 200))
  check('★★ 报出 2 条已锁定 / 1 条反问', r.locked === 2 && r.askbacks === 1 && r.unresolved.length === 1, JSON.stringify(r.unresolved))
  check('★★ 锁定书里能读到选择与未决', (() => {
    const t = store.readLock(name).text
    return /## 已锁定（2 条）/.test(t) && /本地 \+ 版本化/.test(t) && /先问第二个使用者/.test(t)
  })())
  check('★★ 只多一个锁文件：答案文件逐字节不变、task-data 顶层不多东西',
    fs.readFileSync(answersPath, 'utf-8') === answersBefore
    && fs.readdirSync(path.join(DATA, 'task-data')).sort().join(',') === topBefore)
  check('★★ 锁书不会被当成一份新问卷（listDeckNames 不含 locks）',
    !store.listDeckNames().includes('locks') && store.listDeckNames().includes(name))
  const again = store.lockDeck(name)
  check('★ 重复生成幂等：覆盖同一份并报 existed', again.ok === true && again.existed === true && again.path === r.path)
}

console.log('== ③ 已作废拒；恢复后可再生成 ==')
{
  const name = '方寸-锁定卷B'
  fs.writeFileSync(path.join(QDIR, name + '.md'), [
    '# ' + name, '**项目**：fangcun-base', '',
    '## S1 形态', '做一件还是两件？', '- **A. 甲**——便宜但慢', '- **B. 乙**——快但贵', '【验收线】S1 反例', '',
  ].join('\n'), 'utf-8')
  store.writeAnswers(name, { answers: { S1: { kind: 'pick', k: 'A' } } })
  store.approveDeck(name)
  store.voidDeck(name, '需求变了')
  const r = store.lockDeck(name)
  check('★★ 已作废的卷不许再生成锁定书', r.ok === false && /作废/.test(r.error || ''), JSON.stringify(r))
  store.reopenDeck(name)
  const r2 = store.lockDeck(name)
  check('★ 恢复后可重新生成', r2.ok === true, JSON.stringify(r2).slice(0, 120))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('失败明细：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail === 0 ? 0 : 1)
