#!/usr/bin/env node
/**
 * 「正文写着在等」→ 写回 / 忽略 / 撤销（2026-12-09 · 卡 `阻塞大改--阶段12…4998a755` 待办第 1 条）
 *
 * 问卷 `1207-阻塞从哪来` 已批准：S1=amend「优先 D」/ S2=B「写回卡里，但标 AI 推的、可一键删」。
 * 验收线原文：「选了 B 却无法一键纠正 = 违规」。
 *
 * 这一套钉八件（全是会造假的点）：
 *  ① 只抽**未完成、且 `阻塞:` 为空**的卡；
 *  ② 每条都带出处（行/句）；同一份数据两次扫描 key 稳定（否则撤销会找不到人）；
 *  ③ 能指回真卡 → 追加 `阻塞:`（不覆盖已有条目，写前有 .backup）；
 *  ④ 认得出在等谁 → 挂 waiting 旗且 `by: ai`（界面靠它标「AI 推的」）；
 *  ⑤ 认不出在等谁 → **拒写**（不拿假目标污染 flags.yaml）；
 *  ⑥ 撤销：旗 → 解旗（不删记录）；`阻塞:` → 摘掉这一条；
 *  ⑦ 指回一张**已完成**的卡不算阻塞（既已做完，就不该再拿它当理由）；
 *  ⑧ 反例：标题行 / 「等于…」/ 「依赖 X 的守卫」/ 「待批准」状态机 → 一条都不许抽。
 *
 * 运行：node scripts/test/e2e-blocker-inferred.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const SVC = path.join(DIST, 'main', 'services', 'blockerInfer.js')
const PURE = path.join(DIST, 'shared', 'blockerBrief.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 阻塞：「正文写着在等」→ 写回 / 忽略 / 撤销 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(SVC) && fs.existsSync(PURE), SVC)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'blocker-inferred-'))
const DATA = path.join(TMP, 'data')
const TD = path.join(DATA, 'task-data')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash')]) fs.mkdirSync(d, { recursive: true })
fs.mkdirSync(path.join(TD, '.backup'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members: []',
  'projects:',
  '  - id: demo',
  '    name: 演示项目',
  '  - id: other',
  '    name: 别的项目',
  'released: []',
  '',
].join('\n'), 'utf-8')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const S = require(SVC)
const B = require(path.join(DIST, 'main', 'services', 'blockFlags.js'))
const P = require(PURE)

const STAMP = '2026-01-01T00:00:00.000Z'
function card(id, title, status, bodyLines, blockers = []) {
  return ['---', `id: ${id}`, `标题: ${title}`, '项目: [demo]', `状态: ${status}`, '优先级: 中',
    `创建: ${STAMP}`, `更新: ${STAMP}`, `阻塞: [${blockers.join(', ')}]`, '---', ...bodyLines, ''].join('\n')
}
function write(id, title, status, bodyLines, blockers = []) {
  fs.writeFileSync(path.join(TD, `${id}.md`), card(id, title, status, bodyLines, blockers), 'utf-8')
}

// ① 能挂旗：问卷
write('t-deck', '国名排法对照', '待办', ['## 方案', '', '- 放入问卷 `demo-观感` 里，等裁决后再动手。', ''])
// ② 能挂旗：外部依赖
write('t-dep', '星系 3D 总览', '待办', ['## 方案', '', '- 依赖 `three@0.128.0`（钉死，升级会漂观感）', ''])
// ③ 能指回卡：正文点了另一张卡的 id → 应写 `阻塞:`
write('t-bycard', '编辑器观感', '待办', ['## 方案', '', '- 等 t-dep 做完再动手。', ''])
// ④ 等人
write('t-human', '等你签字的那张', '待办', ['## 方案', '', '- 本卡剩余：等暮雨裁决。', ''])
// ⑤ 权威字段优先：已写 `阻塞:` 的卡，正文里也有依赖语气 → 不许再抽
write('t-authoritative', '已有权威字段的卡', '待办', ['## 方案', '', '- 依赖 `three@0.128.0` 才能跑。', ''], ['t-dep'])
// ⑥ 已完成的卡不抽
write('t-done', '做完的卡', '完成', ['## 方案', '', '- 依赖 `three@0.128.0` 才能跑。', ''])
// ⑦ 指回一张已完成的卡 → 这条依赖已经解了，不该再提示
write('t-done-ref', '做完的卡', '完成', ['## 方案', '', '- 收尾。', ''])
write('t-refdone', '等一张做完的卡', '待办', ['## 方案', '', '- 等 t-done-ref 做完再动手。', ''])
// ⑧ 反例：全是 2026-12-09 真数据里踩过的误报写法
write('t-noise', '一堆误报写法', '待办', [
  '## 2026-11-08 复核（卡住，等裁决）',
  '',
  '- 用户点确认时仍然不知道自己在同意什么，等于没加确认。',
  '| 1 | 四态状态机（待澄清→已澄清→待批准→生效） |',
  '- 依赖 docs 的守卫读的是磁盘不是 git。',
  '- 若确认框里不写会怎样。',
  '',
])

// ── ①② 清单：只抽该抽的、带出处、key 稳定 ──────────────────────────────
const r1 = S.listInferred({})
check('★★ listInferred 读得出来（读不到要报错，不许假装没有）', r1.ok === true, r1.error)
const ids = r1.rows.map((r) => r.cardId).sort()
check('★★ 只抽未完成、且 `阻塞:` 为空的卡（权威字段优先 / 已完成不抽）',
  JSON.stringify(ids) === JSON.stringify(['t-bycard', 't-deck', 't-dep', 't-human']), JSON.stringify(ids))
check('★★ 每条都带出处（行 > 0 且句 > 0）',
  r1.rows.every((r) => Number(r.line) > 0 && Number(r.sentence) > 0), JSON.stringify(r1.rows.map((r) => [r.cardId, r.line, r.sentence])))
check('★★ 反例：标题行 / 「等于…」/「依赖 X 的守卫」/「待批准」状态机 → 一条都不抽',
  !r1.rows.some((r) => r.cardId === 't-noise'), JSON.stringify(r1.rows.filter((r) => r.cardId === 't-noise')))
check('★★ 指回一张**已完成**的卡不算阻塞（做完了就不该再拿它当理由）',
  !r1.rows.some((r) => r.cardId === 't-refdone'), JSON.stringify(r1.rows.filter((r) => r.cardId === 't-refdone')))
const r2 = S.listInferred({})
check('★★ 同一份数据两次扫描 key 稳定（否则撤销找不到人）',
  JSON.stringify(r1.rows.map((r) => r.key)) === JSON.stringify(r2.rows.map((r) => r.key)))

const by = (id) => r1.rows.find((r) => r.cardId === id) || {}
check('★★ 问卷 → 在等「外部:问卷 demo-观感」', by('t-deck').target === '外部:问卷 demo-观感', by('t-deck').target)
check('★★ 依赖包 → 在等「外部:three@0.128.0」', by('t-dep').target === '外部:three@0.128.0', by('t-dep').target)
check('★★ 等某张卡 → 直接指回那一张（写 `阻塞:`，不挂旗）',
  by('t-bycard').blockerId === 't-dep' && by('t-bycard').target === '', JSON.stringify(by('t-bycard')))
check('★★ 等人 → 在等「人:暮雨」', by('t-human').target === '人:暮雨', by('t-human').target)

// ── ④ 挂旗：by: ai + 出处进 note ─────────────────────────────────────────
const deck = by('t-deck')
const pr = S.promoteInferred({ key: deck.key })
check('★★ 写回（挂旗）成功', pr.ok === true && pr.how === 'flag', JSON.stringify(pr))
const flags = B.loadFlags()
check('★★ flags.yaml 真的落了 1 面 waiting 旗', flags.ok && flags.doc.flags.length === 1, JSON.stringify(flags.doc.flags))
const f0 = (flags.doc.flags || [])[0] || {}
check('★★ 旗标了 `by: ai`（界面靠它标「AI 推的」）', f0.by === 'ai', f0.by)
check('★★ 旗的 target 就是「在等谁」', f0.target === '外部:问卷 demo-观感', f0.target)
check('★★ 旗的 note 带出处（第 N 行第 M 句）', /第 \d+ 行第 \d+ 句/.test(String(f0.note || '')), f0.note)

check('★★ 写回后 listInferred 里那条变「已写回」（不消失，人才知道能撤）',
  (S.listInferred({}).rows.find((r) => r.key === deck.key) || {}).state === 'promoted')
check('★★ 同一条写回两次 → 第二次拒绝（幂等，不重复挂旗）',
  S.promoteInferred({ key: deck.key }).ok === false)

// ── ⑥ 撤销：解旗（不删记录） ────────────────────────────────────────────
const un = S.undoInferred({ key: deck.key })
check('★★ 撤销成功', un.ok === true, JSON.stringify(un))
const flags2 = B.loadFlags()
check('★★ 撤销 = 解旗（closed 非空，记录还在）',
  flags2.doc.flags.length === 1 && !!flags2.doc.flags[0].closed, JSON.stringify(flags2.doc.flags))

// ── ③ 写回 `阻塞:`：不覆盖已有条目 + 有 .backup ──────────────────────────
const byCard = S.listInferred({}).rows.find((r) => r.cardId === 't-bycard')
const pr2 = S.promoteInferred({ key: byCard.key })
check('★★ 能指回卡的那条写回成 `阻塞:`', pr2.ok === true && pr2.how === 'blockers' && pr2.ref === 't-dep', JSON.stringify(pr2))
const backCard = fs.readFileSync(path.join(TD, 't-bycard.md'), 'utf-8')
check('★★ 卡上的 `阻塞:` 真的写进去了', /阻塞:\s*(\[t-dep\]|\n\s+- t-dep)/.test(backCard), backCard.slice(0, 260))
const baks = fs.readdirSync(path.join(TD, '.backup')).filter((n) => n.startsWith('t-bycard'))
check('★★ 写卡前真的留了备份（.backup/ 有这一卡的旧版）', baks.length >= 1, JSON.stringify(baks))
const auth = fs.readFileSync(path.join(TD, 't-authoritative.md'), 'utf-8')
check('★★ 不覆盖人手写的：别的卡一字未动', /阻塞:\s*(\[t-dep\]|\n\s+- t-dep)/.test(auth), auth.slice(0, 200))

// ── ⑤ 认不出在等谁 → 拒写 ───────────────────────────────────────────────
// 造一条抽得到、但认不出在等谁（也不指向任何卡）的句子
write('t-unknown', '认不出在等谁', '待办', ['## 方案', '', '- 等那边回话，再动手。', ''])
const unk = S.listInferred({}).rows.find((r) => r.cardId === 't-unknown') || {}
check('★ 认不出在等谁的行：target 为空（界面显示"没认出来"，不是编一个）', unk.target === '', JSON.stringify(unk))
const flagsBefore = B.loadFlags().doc.flags.length
const prU = S.promoteInferred({ key: unk.key })
check('★★ 认不出在等谁 → 拒写（不拿假目标污染 flags.yaml）',
  prU.ok === false && B.loadFlags().doc.flags.length === flagsBefore, JSON.stringify(prU))

// ── 忽略：记下来，不再出现 ───────────────────────────────────────────────
const human = S.listInferred({}).rows.find((r) => r.cardId === 't-human') || {}
check('★★ 「不是」成功', S.dismissInferred({ key: human.key }).ok === true)
check('★★ 忽略后不再出现在清单里', !S.listInferred({}).rows.some((r) => r.key === human.key))

// ── 撤销 `阻塞:` 写回：只摘这一条 ───────────────────────────────────────
const un2 = S.undoInferred({ key: byCard.key })
check('★★ 撤销 `阻塞:` 写回成功', un2.ok === true, JSON.stringify(un2))
check('★★ 撤销只摘掉这一条（卡回到空 `阻塞:`）',
  /阻塞:\s*\[\]/.test(fs.readFileSync(path.join(TD, 't-bycard.md'), 'utf-8')))

// ── 纯函数：真数据踩过的四种误报（再钉一遍，防止有人"顺手放宽"词表）──────
const noise = P.extractDependencies('n', '标题', [
  '## 2026-11-08 复核（卡住，等裁决）',
  '- 等于没加确认。',
  '- 依赖 docs 的守卫读的是磁盘。',
  '| 四态状态机（待澄清→已澄清→待批准→生效） |',
  '```',
  '- 等裁决后再动手（这是代码块里的示例）',
  '```',
].join('\n'))
check('★★ 纯函数：标题行 / 等于 / 依赖X的 / 待批准 / 代码块 → 一条都不抽',
  noise.length === 0, JSON.stringify(noise))
const real = P.extractDependencies('n', '标题', [
  '- 放入问卷 `sitian-观感` 里，等裁决后再动手。',
  '- 依赖 `three@0.128.0`（钉死）。',
  '- 依赖 three 才能跑。',
].join('\n'))
check('★★ 纯函数：真依赖照样抽得到（收窄不等于抽不到）', real.length === 3, JSON.stringify(real.map((x) => x.keyword)))

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { failures.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1) }
