/**
 * 开工拷问（2026-11-28）· 口径与接线守卫
 *
 * 判据来自暮雨：“方寸不会问AI，每次都要我问。我每次都攻击根基，反复拷问，才勉强能做出一点好东西。”
 * 这一刀只做第一问：**动卡之前，agent 必须答 5 问，写进卡正文；没答/空话就进不了「进行中」/「待验收」。**
 *
 * 这里钉四件事：
 *  ① 5 答写全 → 过；缺一项 / 空话 / 判据没前缀 → 精确拒；
 *  ② 闸只认「进行中」「待验收」，不拦「待办」（否则派活都派不出去）；
 *  ③ 任务书两侧（Python `_build_prompt` / 桌面上下文包）都带同一份 5 问；
 *  ④ MCP 的 `move_status` 与 `update_task` 都真的调了闸（不是只写在注释里）。
 *
 * 运行：node scripts/test/e2e-interrogation.cjs
 */
const path = require('path')
const fs = require('fs')

const REPO = path.resolve(__dirname, '..', '..')
const SHARED = path.join(REPO, 'desktop', 'dist', 'shared', 'interrogation.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 开工拷问 · 口径与接线 ==')
check('★★ 编译产物在（先跑 npm run build）', fs.existsSync(SHARED), SHARED)
if (!fs.existsSync(SHARED)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const {
  INTERROGATION_BRIEF,
  INTERROGATION_KEYS,
  checkInterrogation,
  interrogationGate,
  parseInterrogation,
} = require(SHARED)

const GOOD = {
  证据: 'desktop/src/main/data/tasks.ts:moveStatus',
  最小改动: '只改 desktop/src/main/mcp/tools.ts；不改任务数据层',
  完成判据: 'cmd: node scripts/test/e2e-interrogation.cjs',
  反例: '如果 agent 用 update_task 绕开 move_status，闸就白下了',
  替代方案: '也可以在数据层统一拦；但那会挡住用户在界面上的正常操作，所以选 MCP 层',
}
function body(over = {}, opts = {}) {
  const a = { ...GOOD, ...over }
  const colon = opts.colon || '：'
  const lines = INTERROGATION_KEYS.map((k) => `- ${k}${colon}${a[k]}`)
  return `## 方案\n- [ ] 做点事\n\n## 开工拷问\n${lines.join('\n')}\n\n## 结果记录\n`
}

// ── ① 解析与判定 ──────────────────────────────
check('★★ 完整 5 答 → 过', checkInterrogation(body()).ok === true, JSON.stringify(checkInterrogation(body())))
check('★★ 没有这一节 → 缺 5 项',
  checkInterrogation('## 方案\n- [ ] 做点事\n').missing.length === 5)
check('★★ 少写「反例」→ 精确点名',
  JSON.stringify(checkInterrogation(body({ 反例: '' })).missing) === JSON.stringify(['反例']))
check('★★ 完成判据没前缀 → 太虚',
  checkInterrogation(body({ 完成判据: '做得更好' })).weak.some((w) => w.key === '完成判据'))
check('★★ 最小改动没写「不改什么」→ 太虚',
  checkInterrogation(body({ 最小改动: '改一下 tools.ts' })).weak.some((w) => w.key === '最小改动'))
check('★★ 证据只有「用户要求」→ 太虚',
  checkInterrogation(body({ 证据: '用户要求' })).weak.some((w) => w.key === '证据'))
check('★★ 反例写「无」→ 空话',
  checkInterrogation(body({ 反例: '无' })).weak.some((w) => w.key === '反例'))
check('★ 全角冒号也认',
  parseInterrogation(body({}, { colon: '：' }))['证据'] === GOOD['证据'])
check('★ 标题带括号也认',
  parseInterrogation('## 开工拷问（先答再动手）\n- 证据：a.ts\n').证据 === 'a.ts')
check('★ 判据并列写法认（cmd: …）',
  checkInterrogation(body({ 完成判据: 'cmd: node x.cjs 且 file: docs/x.md' })).ok === true)

// ── ② 状态闸 ──────────────────────────────────
check('★★ 待办不拦（否则派活都出不去）', interrogationGate('待办', '## 方案\n').required === false
  && interrogationGate('待办', '## 方案\n').ok === true)
check('★★ 进行中没答 → 拒', interrogationGate('进行中', '## 方案\n').ok === false)
check('★★ 进行中答全 → 过', interrogationGate('进行中', body()).ok === true)
check('★★ 待验收没答 → 拒（防止绕过）', interrogationGate('待验收', '## 方案\n').ok === false)
check('★★ 待验收答全 → 过', interrogationGate('待验收', body()).ok === true)
check('★ 拒的时候 error 说清怎么补',
  /开工拷问未通过/.test(interrogationGate('进行中', '').error)
  && /## 开工拷问/.test(interrogationGate('进行中', '').error))

// ── ③ 任务书两侧都带 5 问 ─────────────────────
check('★★ 桌面任务书 brief 含 5 个键',
  INTERROGATION_KEYS.every((k) => INTERROGATION_BRIEF.includes(k)))
check('★★ 桌面任务书 brief 含四类判据前缀',
  ['cmd:', 'file:', 'str:', 'num:'].every((x) => INTERROGATION_BRIEF.includes(x)))

const corePy = fs.readFileSync(path.join(REPO, 'tegula', 'core.py'), 'utf8')
check('★★ Python 任务书有同一节', corePy.includes('## 开工拷问（先答再动手 —— 方寸硬闸）'))
check('★★ Python 任务书 5 个键齐全', INTERROGATION_KEYS.every((k) => corePy.includes(`- ${k}：`)))
check('★★ Python `_build_prompt` 真拼接了它（按卡生成）', /lines \+= _interrogation_block\(d\)/.test(corePy))
check('★★ Python 题目按卡带证据', /卡上方案（摘要）|卡上验收线|卡上范围外/.test(corePy))

const ctxPath = path.join(REPO, 'desktop', 'src', 'main', 'services', 'contextPack.ts')
const ctxSrc = fs.readFileSync(ctxPath, 'utf8')
check('★★ 桌面上下文包 import 并 push 了 brief',
  ctxSrc.includes('INTERROGATION_BRIEF') && /out\.push\(INTERROGATION_BRIEF/.test(ctxSrc))

// 界面可见（2026-11-28）：卡详情里要有“5 答状态条”，人不用打开聊天才知道答没答。
// 闸仍然只在 agent 入口 —— 界面只读，不拦用户改卡。
const tpSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'TaskPreview.vue'), 'utf8')
check('★★ 卡详情显示开工拷问状态（只读，不拦人）',
  tpSrc.includes('checkInterrogation') && tpSrc.includes('开工拷问：'))

// ── ④ MCP 两个入口都真调了闸 ──────────────────
const toolsSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'mcp', 'tools.ts'), 'utf8')
check('★★ MCP 引入了 interrogationGate', /import \{[^}]*interrogationGate[^}]*\} from '\.\.\/\.\.\/shared\/interrogation'/.test(toolsSrc))
const moveBlock = toolsSrc.slice(toolsSrc.indexOf("case 'move_status'"), toolsSrc.indexOf("case 'delete_task'"))
const updateBlock = toolsSrc.slice(toolsSrc.indexOf("case 'update_task'"), toolsSrc.indexOf("case 'move_status'"))
check('★★ move_status 里调了闸（不是只写注释）', /interrogationGate\(want, cur\.body\)/.test(moveBlock))
check('★★ update_task 里调了闸（防绕道）', /interrogationGate\(String\(nextFields\.status\), nextBody\)/.test(updateBlock))

// ── ⑤ 收工闸 / 在制闸（2026-11-29）────────────────────────────────────
// 由来：复核 6 张卡发现 5 张早做完了却躺在「待办」；228 张里 8 张挂着「进行中」晾了 7 天以上。
// 判据：**空手交差不许过；手上开满了不许再开**。两道闸都只拦 agent 面。
const { checkClosure, closureGate, wipGate, WIP_LIMIT } = require(SHARED)

check('★★ 待验收：5 答齐全但结果记录是空的 → 拒',
  closureGate('待验收', body()).ok === false)
check('★★ 待验收：结果记录带可查证据 → 过',
  closureGate('待验收', body() + '- 改了什么：desktop/src/shared/interrogation.ts\n- 验证：node scripts/test/e2e-interrogation.cjs 28/0\n').ok === true)
check('★★ 结果记录只有「已完成」→ 拒（空话/太短）',
  checkClosure('## 结果记录\n已完成。').ok === false)
check('★★ 结果记录够长但没有任何可查的东西 → 拒',
  checkClosure('## 结果记录\n我把该做的都做完了，感觉还不错，应该没什么问题，可以收工了。').ok === false)
check('★★ 只有 frontmatter 的 `结果记录` 字段也认（CLI 写的是字段）',
  checkClosure('## 方案\n', '改了什么：tools.ts；cmd: node x.cjs 通过 12/12').ok === true)
check('★★ 只进「待办」不看收工闸（否则建卡都建不了）', closureGate('待办', '').required === false)
check('★★ 进行中不看收工闸（看的是开工拷问）', closureGate('进行中', '## 方案\n').required === false)
check('★★ 在制闸：满员拒绝，且错误里指路「推到待验收」',
  wipGate(WIP_LIMIT).ok === false && /待验收/.test(wipGate(WIP_LIMIT).error))
check('★ 在制闸：差一张放行', wipGate(WIP_LIMIT - 1).ok === true && wipGate(WIP_LIMIT - 1).error === '')
check('★ 在制闸：上限可调，不会被写死', wipGate(2).ok === true && wipGate(2, 2).ok === false)

// 接线守卫：两道闸必须真的挂在 agent 入口上（不是只写进 shared）
check('★★ MCP 引入了 closureGate / wipGate',
  /import \{[^}]*closureGate[^}]*\}/.test(toolsSrc) && /import \{[^}]*wipGate[^}]*\}/.test(toolsSrc))
check('★★ move_status 与 update_task 都真调了收工闸',
  /closureGate\('待验收', cur\.body/.test(moveBlock) && /closureGate\('待验收', nextBody/.test(updateBlock))
check('★★ move_status 与 update_task 都真调了在制闸',
  /wipGate\(doingCountInProject\(/.test(moveBlock) && /wipGate\(doingCountInProject\(/.test(updateBlock))
check('★★ Python 侧有同一套口径（closure_check / wip_check）',
  /def closure_check\(/.test(corePy) && /def wip_check\(/.test(corePy))
check('★★ CLI 的 done 真调了收工闸',
  /closure_check\(d\.get\("_body"\) or "", _rec\)/.test(fs.readFileSync(path.join(REPO, 'tegula', 'cli.py'), 'utf8')))


console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('FAILURES:')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
