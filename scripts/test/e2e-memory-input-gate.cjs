#!/usr/bin/env node
/**
 * 项目输入闸 e2e（2026-12-23 · 硬骨头 1 输入层）
 *
 * 钉住：
 *   ① `input_gate` 用前检索：同一道已答题（归一化指纹相同）→ blocked=true + 旧答 + 来源，别再问；
 *   ② 相似题（不是同一道）→ hits 里列出来，blocked=false；
 *   ③ 冲突亮红：同一道题这次给的答案与旧答不一致 → conflict=true，两侧 + 来源都在 conflictDetail；
 *      给的一致 → 不报冲突；
 *   ④ “待答 / 作废”的题不算已定案（不拦）；
 *   ⑤ 旧答来自题库（含最新 30 题卷入库的答案）；有效决定也会被检索到（decision:D-…）；
 *   ⑥ `buildContextPack` 的输入块含六类来源 + 旧答节 + 缺口（missing）明说；
 *   ⑦ 只读：题库 / 决定文件调用前后逐字节不变。
 *
 * 运行：node scripts/test/e2e-memory-input-gate.cjs
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')

const TMP = mkTmp('memory-input-gate-')
const DATA = path.join(TMP, 'data')
const REPO_DIR = path.join(TMP, 'repo')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
for (const d of [DATA, path.join(DATA, 'task-data'), path.join(DATA, 'policies'), REPO_DIR, process.env.FC_TEST_USERDATA]) {
  fs.mkdirSync(d, { recursive: true })
}

fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'projects:',
  '  - id: fangcun-base',
  '    name: 方寸',
  `    repo: ${JSON.stringify(REPO_DIR)}`,
  '',
].join('\n'), 'utf-8')
fs.writeFileSync(path.join(REPO_DIR, '立项契约.md'), [
  '# 立项契约',
  '',
  '## 终态形态',
  '本地优先的项目全周期管理台。',
  '',
  '## 验收线',
  '日常使用无卡点。',
  '',
].join('\n'), 'utf-8')

const OLD_ANSWER = '待办是给用户看的纯记事；任务卡是给 AI 的工作单元'
const OLD_ASK = '待办和任务卡的区别是什么？'
const BANK = [
  '# 问题台账（题库）',
  '',
  '> 夹具：已答 / 待答 / 否决 / 作废 各一条。',
  '',
  '## Q-0001',
  `- 问题: ${OLD_ASK}`,
  '- 项目: fangcun-base',
  '- 首问: 2026-12-19 · 夹具',
  '- 状态: 已答',
  `- 答案: ${OLD_ANSWER}`,
  '- 出处: 问卷 1219-夹具 · Q1',
  '',
  '## Q-0002',
  '- 问题: 这个还没答的问题是什么？',
  '- 项目: fangcun-base',
  '- 状态: 待答',
  '- 答案: ',
  '',
  '## Q-0003',
  '- 问题: 想法页要不要现在做？',
  '- 项目: fangcun-base',
  '- 状态: 否决',
  '- 答案: 反问：先别问这个，定义还没定',
  '- 出处: 问卷 1219-夹具 · Q2',
  '',
  '## Q-0004',
  '- 问题: 已经作废的题怎么做？',
  '- 项目: fangcun-base',
  '- 状态: 作废',
  '- 答案: 作废：需求变过',
  '',
  '## Q-0005',
  '- 问题: 149 题之外的全局旧题怎么写？',
  '- 项目: ',
  '- 状态: 已答',
  '- 答案: 全局旧题答案也要搜得到',
  '',
].join('\n')
fs.writeFileSync(path.join(DATA, 'task-data', 'question-bank.md'), BANK, 'utf-8')

const DECISIONS = [
  '# 决策记录（决策卡）',
  '',
  '## D-901 待办和任务卡的区别是什么：待办是给用户看的纯记事，任务卡是给 AI 的工作单元',
  '- 日期: 2026-12-23',
  '- 状态: 有效',
  '- 项目: fangcun-base',
  '',
].join('\n')
fs.writeFileSync(path.join(DATA, 'task-data', 'decisions.md'), DECISIONS, 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))
const contextPack = require(path.join(DIST, 'main', 'services', 'contextPack.js'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}
function call(args) {
  const r = tools.handleMCPToolCall('input_gate', args)
  const text = r && r.content && r.content[0] ? r.content[0].text : ''
  try { return JSON.parse(text) } catch { return { raw: text } }
}

const bankBefore = fs.readFileSync(path.join(DATA, 'task-data', 'question-bank.md'), 'utf-8')
const decBefore = fs.readFileSync(path.join(DATA, 'task-data', 'decisions.md'), 'utf-8')

console.log('== ① 同一道已答题：命中旧答 → 拦住重问 ==')
{
  const r = call({ project: 'fangcun-base', ask: OLD_ASK })
  check('★★ blocked=true 且带回旧答', r.ok === true && r.blocked === true && r.answer === OLD_ANSWER, JSON.stringify({ blocked: r.blocked, answer: r.answer }))
  check('★★ 来源是题库条目（bank:Q-0001）', r.source === 'bank:Q-0001' && r.hits.some((h) => h.source === 'bank:Q-0001' && h.kind === '旧答'), r.source)
  check('★★ 文案明确说“已经答过，不要再问”', /已经答过，不要再问/.test(String(r.message || '')), r.message)
  // 标点不同但指纹相同的问法也要命中
  const r2 = call({ project: 'fangcun-base', ask: '待办和任务卡的区别是什么' })
  check('★★ 题干标点不同、指纹相同 → 一样拦住', r2.blocked === true && r2.source === 'bank:Q-0001', JSON.stringify({ blocked: r2.blocked, source: r2.source }))
}

console.log('\n== ② 相似题：不是同一道也列出来（不冒充已答） ==')
{
  const r = call({ project: 'fangcun-base', ask: '待办和任务卡有什么区别' })
  check('★ blocked=false（不是同一道已答题）', r.blocked === false, JSON.stringify({ blocked: r.blocked, hits: r.hits && r.hits.length }))
  check('★★ 相似命中列出 Q-0001 并带匹配度', Array.isArray(r.hits) && r.hits.some((h) => h.source === 'bank:Q-0001' && h.score >= 0.6), JSON.stringify(r.hits))
  check('★ 文案提醒先确认、不要重问', /相似/.test(String(r.message || '')), r.message)
}

console.log('\n== ③ 冲突亮红：同一道题这次给的答案与旧答不一致 ==')
{
  const c = call({ project: 'fangcun-base', ask: OLD_ASK, proposed: '待办是给 AI 的工作单元' })
  check('★★ conflict=true 且 blocked=true', c.blocked === true && c.conflict === true, JSON.stringify({ blocked: c.blocked, conflict: c.conflict }))
  check('★★ conflictDetail 带旧答 / 新提法 / 来源（两侧都在）',
    c.conflictDetail && c.conflictDetail.oldAnswer === OLD_ANSWER && c.conflictDetail.proposed === '待办是给 AI 的工作单元' && c.conflictDetail.source === 'bank:Q-0001',
    JSON.stringify(c.conflictDetail))
  check('★★ 文案说明不自动覆盖、要用户拍板', /不自动覆盖/.test(String(c.message || '')) && /拍板/.test(String(c.message || '')), c.message)
  const same = call({ project: 'fangcun-base', ask: OLD_ASK, proposed: OLD_ANSWER })
  check('★ 给的是同一个旧答 → conflict=false', same.blocked === true && same.conflict === false, JSON.stringify({ conflict: same.conflict }))
  const keyed = call({ project: 'fangcun-base', ask: OLD_ASK, proposed: '选 待办是给用户看的纯记事；任务卡是给 AI 的工作单元' })
  check('★ 说的是同一句（带“选”字）→ 不误报冲突', keyed.conflict === false, JSON.stringify({ conflict: keyed.conflict, proposed: keyed.conflictDetail && keyed.conflictDetail.proposed }))
}

console.log('\n== ③b 语义冲突：旧答 vs 另一个当前有效决定口径不一致 ==')
{
  const conflicting = decBefore + [
    '',
    '## D-902 待办和任务卡的区别是什么：待办就是任务卡，不用分两套',
    '- 日期: 2026-12-24',
    '- 状态: 有效',
    '- 项目: fangcun-base',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(DATA, 'task-data', 'decisions.md'), conflicting, 'utf-8')
  try {
    const c = call({ project: 'fangcun-base', ask: OLD_ASK })
    const cross = Array.isArray(c.semanticConflicts) ? c.semanticConflicts : []
    check('★★ 旧答 vs 同题新决定口径不一致 → conflict=true', c.conflict === true, JSON.stringify({ conflict: c.conflict }))
    check('★★ semanticConflicts 带旧答 / 决定两侧来源（bank:Q-0001 vs decision:D-902）',
      cross.some((x) => x.kind === '旧答/决定' && x.oldSource === 'bank:Q-0001' && x.otherSource === 'decision:D-902'),
      JSON.stringify(cross))
    check('★ 文案说明口径冲突、不自动覆盖、要用户拍板', /口径冲突/.test(String(c.message || '')) && /不自动覆盖/.test(String(c.message || '')), c.message)
    const sameProposed = call({ project: 'fangcun-base', ask: OLD_ASK, proposed: OLD_ANSWER })
    check('★ 提法与旧答一致但决定不一致 → 仍亮红（不静默采信旧答）', sameProposed.conflict === true && !sameProposed.conflictDetail, JSON.stringify({ conflict: sameProposed.conflict }))
  } finally {
    fs.writeFileSync(path.join(DATA, 'task-data', 'decisions.md'), decBefore, 'utf-8')
  }
  const clean = call({ project: 'fangcun-base', ask: OLD_ASK })
  check('★ 恢复后不再报语义冲突（夹具没有污染后续用例）', clean.conflict === false, JSON.stringify({ conflict: clean.conflict }))
}

console.log('\n== ③c 旧答×旧答：同一道题在题库里有两条口径不同的已定案答案 ==')
{
  const dupBank = BANK + [
    '',
    '## Q-0006',
    `- 问题: ${OLD_ASK}`,
    '- 项目: fangcun-base',
    '- 首问: 2026-12-22 · 夹具',
    '- 状态: 已答',
    '- 答案: 待办和任务卡是同一套东西',
    '',
  ].join('\n')
  fs.writeFileSync(path.join(DATA, 'task-data', 'question-bank.md'), dupBank, 'utf-8')
  try {
    const c = call({ project: 'fangcun-base', ask: OLD_ASK })
    const cross = Array.isArray(c.semanticConflicts) ? c.semanticConflicts : []
    check('★★ 题库里两条同题不同答案 → conflict=true + 旧答/旧答',
      c.conflict === true && cross.some((x) => x.kind === '旧答/旧答' && x.otherSource === 'bank:Q-0006'),
      JSON.stringify(cross))
  } finally {
    fs.writeFileSync(path.join(DATA, 'task-data', 'question-bank.md'), BANK, 'utf-8')
  }
}

console.log('\n== ④ 待答 / 作废 不算已定案；否决算已定案 ==')
{
  const open = call({ project: 'fangcun-base', ask: '这个还没答的问题是什么？' })
  check('★ 待答（未定案）→ 不拦', open.blocked === false, JSON.stringify({ blocked: open.blocked, hits: open.hits }))
  const voided = call({ project: 'fangcun-base', ask: '已经作废的题怎么做？' })
  check('★ 作废（可重问）→ 不拦', voided.blocked === false, JSON.stringify({ blocked: voided.blocked }))
  const rejected = call({ project: 'fangcun-base', ask: '想法页要不要现在做？' })
  check('★★ 否决（已定案）→ 拦住，并带否决时的话', rejected.blocked === true && /反问：先别问这个/.test(rejected.answer || ''), JSON.stringify({ blocked: rejected.blocked, answer: rejected.answer }))
}

console.log('\n== ⑤ 有效决定也进检索；全局题库旧题也能搜到 ==')
{
  const d = call({ project: 'fangcun-base', ask: OLD_ASK })
  check('★★ 命中来源含 decision:D-901（有效决定）', Array.isArray(d.hits) && d.hits.some((h) => h.source === 'decision:D-901' && h.kind === '决策'), JSON.stringify(d.hits))
  const g = call({ project: 'fangcun-base', ask: '149 题之外的全局旧题怎么写？' })
  check('★★ 项目为空的全局旧答也能命中', g.blocked === true && g.source === 'bank:Q-0005', JSON.stringify({ blocked: g.blocked, source: g.source }))
  const bare = call({ project: 'other-project', ask: OLD_ASK })
  check('★ 别的项目不拿 fangcun-base 的已答题硬拦（决定按项目归属）', bare.blocked === false, JSON.stringify({ blocked: bare.blocked }))
}

console.log('\n== ⑥ 输入块：旧答 + 六类来源 + 缺口明说 ==')
{
  const full = contextPack.buildContextPack('fangcun-base')
  const text = String(full.text || '')
  check('★★ 输入块有旧答节（## 4b. 旧答）并带旧答原文与来源条目', /## 4b\. 旧答/.test(text) && text.includes(OLD_ANSWER) && /Q-0001/.test(text), '')
  check('★★ 旧答节给读法：用 input_gate 查重 / 不覆盖旧答', /input_gate/.test(text) && /blocked=true/.test(text), '')
  const sections = ['## 1. ', '## 2. ', '## 3. ', '## 4. ', '## 4b. ', '## 5. ', '## 6. ', '## 7. ']
  check('★★ 输入块含六类来源（边界/现状/方针/决定/旧答/卡/日志/硬约束各节都在）', sections.every((s) => text.includes(s)), sections.filter((s) => !text.includes(s)).join(','))
  check('★★ 缺口明说：missing 非空 + 正文“这一包缺了…缺不等于没有”', Array.isArray(full.missing) && full.missing.length > 0 && /这一包缺了/.test(text) && /缺不等于没有/.test(text), JSON.stringify(full.missing))
}

console.log('\n== ⑥b input_gate list 模式：给 fangcun_context 的旧答摘要（只读） ==')
{
  const r = call({ project: 'fangcun-base', list: true })
  check('★★ list=true 不需要 ask，返回已定案旧答摘要', r.ok === true && Array.isArray(r.answers) && r.answers.length >= 2, JSON.stringify({ ok: r.ok, n: r.answers && r.answers.length }))
  check('★★ 只列已定案（含 已答 / 否决 / 全局旧题），不列待答 / 作废',
    r.answers.some((x) => x.id === 'Q-0001') && r.answers.some((x) => x.id === 'Q-0003') && r.answers.some((x) => x.id === 'Q-0005')
    && !r.answers.some((x) => x.id === 'Q-0002') && !r.answers.some((x) => x.id === 'Q-0004'),
    JSON.stringify(r.answers.map((x) => x.id)))
  check('★ 每条带 ask / answer / status（source 可空）', r.answers.every((x) => x.ask && x.answer && x.status && typeof x.source === 'string'), JSON.stringify(r.answers[0]))
  const noProj = tools.handleMCPToolCall('input_gate', { list: true })
  check('★ 缺 project → 明确报错', !!noProj.isError, JSON.stringify(noProj))
}

console.log('\n== ⑥c create_task 用前检索强制闸：标题是已定案旧题 → 拒建 ==')
{
  const hit = tools.handleMCPToolCall('create_task', { title: OLD_ASK, project: 'fangcun-base', waiting_on: '无' })
  const body = JSON.parse(String(hit && hit.content && hit.content[0] ? hit.content[0].text : '{}'))
  check('★★ 用已答旧题当卡标题 → isError + old-answer-hit', hit.isError === true && body.code === 'old-answer-hit', JSON.stringify({ code: body.code, error: body.error }))
  check('★★ 拒绝回执带回旧答与来源（bank:Q-0001）', body.gate && body.gate.source === 'bank:Q-0001' && body.gate.answer === OLD_ANSWER, JSON.stringify(body.gate))
  const okRes = tools.handleMCPToolCall('create_task', { title: '加一个仪表盘导出按钮', project: 'fangcun-base', waiting_on: '无' })
  const okBody = JSON.parse(String(okRes && okRes.content && okRes.content[0] ? okRes.content[0].text : '{}'))
  check('★ 普通新卡照常建（不误伤）', !okRes.isError && okBody.ok === true && !!okBody.id, JSON.stringify(okBody))
}

console.log('\n== ⑦ 只读 ==')
{
  check('★★ input_gate 不写题库 / 不写决定（逐字节不变）',
    fs.readFileSync(path.join(DATA, 'task-data', 'question-bank.md'), 'utf-8') === bankBefore
    && fs.readFileSync(path.join(DATA, 'task-data', 'decisions.md'), 'utf-8') === decBefore)
  const miss = call({ project: 'fangcun-base' })
  check('★ 缺 ask → 明确报错，不返回空答案', miss.ok === false, JSON.stringify(miss))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) process.exit(1)
