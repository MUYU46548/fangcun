#!/usr/bin/env node
/**
 * 续作单上下文再精简（2026-12-05 · 卡 `续作单上下文再精简…703cee59`）
 *
 * 由来：暮雨「优先精简上下文」。实测一单 2393 字，**日志正文 1041 字（43%）**，
 * 而正文本来的定位就是「过程记录，不是任务卡」。
 *
 * 这个守卫钉四条（不是"变短了"这种最弱判据）：
 *  ① 有「下一步」→ 正文一个字都不进包，但必须留 `fangcun_log` 指针（不许删成"没正文"）；
 *  ② 没有「下一步」→ 正文是唯一线索，节选 ≤800 字，且截断要**明说已截断**；
 *  ③ 抬头 / 下一步 / 边界 / 日志 id 一个不丢；
 *  ④ App.vue 真的用了这个纯函数（不然判法只活在测试里）。
 *
 * 运行：node scripts/test/e2e-dispatch-slim.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'logDispatchMessage.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 续作单上下文再精简 ==')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const { buildLogDispatchMessage, excerptLogBody, LOG_BODY_EXCERPT_CAP } = require(ART)

// ── 夹具：与那次实测同形（正文 1041 字、下一步 58 字）─────────────────────
const MARK = '正文特征句：字号 24 个档位，接着做'
const LONG_BODY = (MARK + '。').padEnd(1041, '正文。')
const base = {
  id: 'log_20261203142412_mcpijm',
  title: '方寸施工',
  project: 'fangcun-base',
  agentName: 'DSH',
  taskIds: [],
  nextSteps: '把方案拷问闸落地：先写六问解析，再接三条送审入口。',
  content: LONG_BODY,
}

// ── ① 有「下一步」：正文不进包 ──────────────────────────────────────────
{
  const msg = buildLogDispatchMessage(base)
  check('★★ 有「下一步」→ 正文特征句不进包', !msg.includes(MARK), msg.slice(0, 200))
  check('★★ 但必须留 `fangcun_log` 指针（不许删成"没正文"）',
    msg.includes('fangcun_log') && msg.includes(base.id), msg.slice(0, 400))
  check('★★ 下一步原样在（题面不许丢）', msg.includes(base.nextSteps))
  // 2026-12-05 校正二：「下一步」可能是硬指示，AI 必须逐条照做（不是背景笔记）
  check('★★ 「下一步」被标成 bug / 反馈 / 指示，并要求该修的直接修',
    /bug \/ 反馈 \/ 指示/.test(msg) && /该修的直接修/.test(msg) && !/下一步（优先按这个）/.test(msg), msg.slice(0, 300))
  check('★ 抬头三件在：日志 id / 项目 / 上次执行',
    msg.includes(base.id) && msg.includes('fangcun-base') && msg.includes('DSH'))
  check('★ 边界三行在（收工回写 / 不改数据 / 写清结果）',
    msg.includes('## 边界') && msg.includes('改前先备份') && msg.includes('交回方寸'))
  check('★★ 总长 ≤ 1600 字（改前实测 2393）', msg.length <= 1600, String(msg.length))
  check('★ 正文指针说清"旧计划以本题为准"', /旧计划|以本题的「下一步」为准/.test(msg), msg.slice(0, 500))
}

// ── ② 没有「下一步」：节选 ≤800，且明说截断 ─────────────────────────────
{
  const msg = buildLogDispatchMessage({ ...base, nextSteps: '', content: LONG_BODY })
  check('★★ 没有「下一步」→ 正文仍是唯一线索（带节选）', msg.includes('正文特征句'), '')
  check('★★ 节选 ≤800 字（cap=' + LOG_BODY_EXCERPT_CAP + '）', msg.includes('已截断'), String(msg.length))
  check('★★ 截断说明里带原文总字数（不静默切断）', /共 \d+ 字/.test(msg), msg.slice(-400))
  const beyond = 'Z'.repeat(50)
  const msg2 = buildLogDispatchMessage({ ...base, nextSteps: '', content: '甲'.repeat(900) + beyond })
  check('★★ 800 字之后的内容确实没进包', !msg2.includes(beyond), '')
  check('★ 短正文不标「已截断」',
    !buildLogDispatchMessage({ ...base, nextSteps: '', content: '短正文。' }).includes('已截断'))
  check('★ 连正文都没有时明说"没有正文"（不假装空串）',
    buildLogDispatchMessage({ ...base, nextSteps: '', content: '' }).includes('没有正文'))
  const ex = excerptLogBody('甲'.repeat(900))
  check('★ 纯函数：excerptLogBody 超长给 cut=true 且带说明',
    ex.cut === true && ex.text.length > LOG_BODY_EXCERPT_CAP && ex.text.includes('已截断'))
  check('★ 纯函数：不超长原样返回、cut=false',
    excerptLogBody('短').text === '短' && excerptLogBody('短').cut === false)
}

// ── ③ 1100 字正文的老包对照：省下来的量（不是"感觉短了"）──────────────────
{
  const withBody = '这是方寸执行日志「方寸施工」的续作任务。' + LONG_BODY
  const msg = buildLogDispatchMessage(base)
  const saved = withBody.length - (msg.length - 300)
  check('★★ 相比"正文全带"，至少省 800 字', saved >= 800, 'saved≈' + saved)
}

// ── ④ 接线：App.vue 真用了纯函数，且旧的 4000 字上限已删 ──────────────────
{
  const appSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf8')
  check('★★ 日志派单走 buildLogDispatchMessage（不是又写回内联拼装）',
    /buildLogDispatchMessage\(\{/.test(appSrc))
  check('★★ 旧的"正文 slice(0, 4000)"已删（不然两条口径并存）',
    !/log\.content[^\n]*slice\(0,\s*4000\)/.test(appSrc))
  const fnSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'shared', 'logDispatchMessage.ts'), 'utf8')
  check('★ 规则写在共享模块里（有下一步才砍正文）',
    /if \(next\)/.test(fnSrc) && /LOG_BODY_EXCERPT_CAP/.test(fnSrc))
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
