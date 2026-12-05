#!/usr/bin/env node
/**
 * 派单「到底有没有人接」（2026-11-24 · 暮雨第 8 条）
 *
 * 原话：「如果 DSH 未启动，方寸的 DSH 联动功能（各种派单类）是否会有智能的处理方式？
 * 还是卡着骗用户已成功？」
 *
 * 诚实回答（改之前）：**会骗**。方寸只把任务书写进 `<数据根>/.dispatch-dsh/`，
 * 真正开会话的是 DSH 里的插件（8 秒一拍去取）。DSH 没开 = 没人来取 = 文件一直躺着，
 * 而界面弹的是绿色的「已发送给 DSH……DSH 那边会冒出一个新会话」。
 *
 * 本守卫钉住的判据：
 *   ① 探测**没跑**（checked:false）不许算成"有人在接"；
 *   ② DSH 在跑但**插件没装** → 仍然是"没人接"（装了没进 bundles 也取不走）；
 *   ③ 只有「进程在 + 插件在」才允许说会有人取走；
 *   ④ `queued` 的文案里**禁止**出现「已发送 / 会冒出一个新会话」这类既成事实的说法；
 *   ⑤ 进程表解析只认**整名**，`includes('dsh')` 会把无关程序当成消费方（反例自证）；
 *   ⑥ 源码守卫：成功路径必须真的把探测结论传进去，界面不许自己另编一句话。
 *
 * 运行：node scripts/test/e2e-dispatch-delivery.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'shared', 'dispatchDelivery.js')
const DSHP = path.join(REPO, 'desktop', 'dist', 'main', 'services', 'dshPlugin.js')
const CP = path.join(REPO, 'desktop', 'src', 'main', 'services', 'contextPack.ts')
const IPC = path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts')
const APP = path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) } else {
    fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
  return !!cond
}

if (!fs.existsSync(ART)) {
  console.log('FAIL  编译产物存在（先 cd desktop && npm run build）  → ' + ART)
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const { describeDispatchDelivery, consumerPresent } = require(ART)

console.log('== 派单 · 到底有没有人接 ==')

const probe = (checked, running, pluginInstalled) => ({ checked, running, pluginInstalled, evidence: '' })

// ── ① 没核实到 ≠ 有人在接 ───────────────────────────────────────────────
console.log('\n-- 没核实到不许当成有人接 --')
check('★ checked:false → 不算在场（不知道不能当"在"）',
  consumerPresent(probe(false, true, true)) === false)
check('★ checked:false 的 delivery 是 queued，不是 will-consume',
  describeDispatchDelivery(probe(false, true, true), 100).delivery === 'queued')
check('完全没传探测结果 → queued（最保守）',
  describeDispatchDelivery(null, 100).delivery === 'queued')
check('undefined 也 queued', describeDispatchDelivery(undefined, 100).delivery === 'queued')

// ── ② 进程在但插件没装 = 没人接 ─────────────────────────────────────────
console.log('\n-- DSH 在跑但插件没装，仍然不算有人接 --')
check('★ running:true + pluginInstalled:false → queued',
  describeDispatchDelivery(probe(true, true, false), 100).delivery === 'queued')
check('  consumerPresent 也跟着是 false',
  describeDispatchDelivery(probe(true, true, false), 100).consumerPresent === false)
check('★ 只有两者都成立才 will-consume',
  describeDispatchDelivery(probe(true, true, true), 100).delivery === 'will-consume')
check('DSH 没跑 + 插件装着 → queued（插件装着但没人跑它）',
  describeDispatchDelivery(probe(true, false, true), 100).delivery === 'queued')

// ── ③ queued 的文案不许冒充成功 ────────────────────────────────────────
console.log('\n-- queued 的话不许说成已经发生 --')
const queuedTexts = [
  describeDispatchDelivery(probe(false, false, false), 12345).hint,
  describeDispatchDelivery(probe(true, false, true), 12345).hint,
  describeDispatchDelivery(probe(true, true, false), 12345).hint,
  describeDispatchDelivery(null, 12345).hint,
]
const LYING = ['已发送', '会冒出一个新会话', '已经在跑', '已开工', '正在执行']
for (const t of queuedTexts) {
  const bad = LYING.filter((w) => t.includes(w))
  check(`queued 文案不含既成事实说法（${t.slice(0, 30)}…）`, bad.length === 0, bad.join(' / '))
}
check('★ queued 文案必须说清"现在没人取"或"没核实到"',
  queuedTexts.every((t) => /不会|没核实|没检测到/.test(t)),
  queuedTexts.join(' || '))
check('queued 文案里带字节数（人要知道派了多大一份）',
  describeDispatchDelivery(probe(true, false, true), 12345).hint.includes('12345'))
// 2026-12-02：这段话进的是**纯文本 toast**，Markdown 星号会原样显示（用户实测「**不会**」）
check('★★ queued 文案不许带 Markdown 星号（toast 不解析）',
  queuedTexts.every((t) => !/\*\*/.test(t)), queuedTexts.join(' || '))
check('★★ queued 文案明确告诉用户去哪儿处理（DSH 没开就打开；插件没装就去装）',
  queuedTexts[0].includes('打开 DSH') && queuedTexts[1].includes('打开 DSH')
  && queuedTexts[3].includes('打开 DSH') && /装好插件|装插件/.test(queuedTexts[2]),
  queuedTexts.join(' || '))
// 2026-12-05（卡 `派单反馈两处收口…9193a800`）：toast 瘦身 —— 一句话一个意思
check('★★ queued 文案不再带开发者信息（目录名 / 轮询秒数）',
  queuedTexts.every((t) => !/\.dispatch-dsh|每 8 秒|插件每/.test(t)), queuedTexts.join(' || '))
check('★★ queued 文案不重复「已排队」（界面那一段已经说了）',
  queuedTexts.every((t) => !t.includes('已排队')), queuedTexts.join(' || '))
check('★ queued 文案每条 ≤ 80 字', queuedTexts.every((t) => t.length <= 80),
  queuedTexts.map((t) => t.length).join('/'))
check('★★ will-consume 文案不重复「已排队」（界面那一段说「已发送」）',
  !describeDispatchDelivery(probe(true, true, true), 999).hint.includes('已排队'),
  describeDispatchDelivery(probe(true, true, true), 999).hint)

// ── ④ will-consume 才可以说会有人取走 ──────────────────────────────────
console.log('\n-- 有人接的时候才说会有人接 --')
const willText = describeDispatchDelivery(probe(true, true, true), 999).hint
check('will-consume 文案提到 DSH 会取走', /取走|开一个新会话/.test(willText), willText)
check('will-consume 的 consumerPresent 是 true',
  describeDispatchDelivery(probe(true, true, true), 999).consumerPresent === true)
check('will-consume 文案也不许说"已发送"（文件刚落地，会话还没开）',
  !willText.includes('已发送'), willText)

// ── ⑤ 进程表解析：只认整名（反例自证）──────────────────────────────────
console.log('\n-- 进程表解析只认整名 --')
if (fs.existsSync(DSHP)) {
  const { parseDshProcesses } = require(DSHP)
  const csv = [
    '"chrome.exe","1234","Console","1","100,000 K"',
    '"DeepSeek Harness.exe","5678","Console","1","500,000 K"',
    '"notepad.exe","9999","Console","1","1,000 K"',
  ].join('\r\n')
  const hits = parseDshProcesses(csv)
  check('★ 认得出 DeepSeek Harness.exe', hits.some((h) => /DeepSeek Harness/i.test(h)), String(hits))
  // 反例：进程名里带 dsh 但与 DSH 无关的，**不许**被算成消费方
  const trap = [
    '"dsh-fangcun-helper.exe","1111","Console","1","1 K"',
    '"mydsh-tool.exe","2222","Console","1","1 K"',
    '"chrome.exe","3333","Console","1","1 K"',
  ].join('\r\n')
  check('★★ 反例：名字里只是"含 dsh"的程序不算消费方（否则会把没人接说成有人接）',
    parseDshProcesses(trap).length === 0, String(parseDshProcesses(trap)))
  check('空输出 → 零命中（不抛）', parseDshProcesses('').length === 0)
  check('坏行跳过（不抛）', Array.isArray(parseDshProcesses('garbage\n"",')))
  check('大小写不敏感（deepseek harness.exe）',
    parseDshProcesses('"deepseek harness.exe","1","Console","1","1 K"').length === 1)
} else {
  check('dshPlugin 编译产物存在', false, DSHP)
}

// ── ⑥ 源码守卫：探测结论真的被用上了 ───────────────────────────────────
console.log('\n-- 源码守卫 --')
const cpSrc = fs.readFileSync(CP, 'utf8')
check('★★ 派单成功路径调用了 describeDispatchDelivery（不是就地写死一句好话）',
  /describeDispatchDelivery\(consumer/.test(cpSrc))
check('★ 派单返回值里带 deliveryHint / consumerPresent',
  /deliveryHint:\s*verdict\.hint/.test(cpSrc) && /consumerPresent:\s*verdict\.consumerPresent/.test(cpSrc))
check('派单函数签名接受 consumer（探测结果从外面传进来，逻辑层不 import electron）',
  /consumer\?:\s*DispatchConsumerProbe \| null/.test(cpSrc))

const ipcSrc = fs.readFileSync(IPC, 'utf8')
check('★ IPC 派单通道是 async 且真的 await 了探测',
  /context:dispatchDsh',\s*async[\s\S]{0,300}await safeProbeConsumer\(\)/.test(ipcSrc))
check('★ 带任务书的派单通道同样 await 探测',
  /context:dispatchMessage',\s*async[\s\S]{0,300}await safeProbeConsumer\(\)/.test(ipcSrc))
check('★ 探测失败不许把派单搞失败（safeProbeConsumer 自己兜住，不 rethrow）',
  /async function safeProbeConsumer[\s\S]{0,600}catch[\s\S]{0,400}checked:\s*false/.test(ipcSrc))

const appSrc = fs.readFileSync(APP, 'utf8')
check('★★ 界面措辞来自主进程的 deliveryHint（不许自己再编一句"会冒出新会话"）',
  /String\(r\.deliveryHint \|\| ''\)/.test(appSrc))
check('★ 项目页派单不再无条件说"DSH 那边会冒出一个新会话"',
  !/已发送给 DSH：「\$\{p\.name \|\| p\.id\}」的\$\{what\}（\$\{r\.chars \|\| 0\} 字）—— DSH 那边会冒出一个新会话/.test(appSrc))
check('★ 日志页派单同样按 delivery 分流',
  /logQueued/.test(appSrc) && /r\.delivery !== 'will-consume'/.test(appSrc))
// 2026-12-05（卡 `派单反馈两处收口…9193a800`）：toast 里只留用户能行动的信息。
check('★★ toast 不再弹「这包缺… agent 会以为…」（那是给 agent 的自检信息）',
  !/bits\.push\(`这包缺/.test(appSrc))
check('★★ queued 时不再重复长句「日志没自动标进行中：DSH 没开着…」',
  !/日志没自动标进行中：/.test(appSrc))
check('★ queued 的日志状态只补一句「等真开工再标」',
  /日志等真开工再标/.test(appSrc))
// 2026-12-02：toast 只有一条 —— "DSH 没开"必须和别的提示合成一条，不能被绿字顶掉
check('★★ 日志页成功提示合成一条（不再单独弹“日志已标进行中”把排队提示冲掉）',
  /bits\.join\('；'\)/.test(appSrc) && !/showToast\('这条日志已自动标为「进行中」/.test(appSrc))
// 2026-12-02：架构图派单同样不许在 DSH 没开时说“已在运行”
const ARCHD = path.join(REPO, 'desktop', 'src', 'main', 'services', 'archDispatch.ts')
const archSrc = fs.readFileSync(ARCHD, 'utf8')
check('★★ 架构图派单按 delivery 分流（queued 时不许说“已在 DSH 运行”）',
  /delivery === 'queued'/.test(archSrc) && /已排队：DSH 现在没在运行/.test(archSrc), '')
check('★ 架构图进度把 delivery 带给界面（界面据此选 toast 类型）',
  /delivery:\s*queued0 \? 'queued' : 'will-consume'/.test(archSrc), '')

// 2026-12-03（暮雨：「没开 DSH 居然也给我把日志标进行中，如果再过一个月 DSH 还没开呢？」）：
// 判据抽成 `shared/dispatchDelivery#shouldMarkLogRunning`，这里逐档钉住，别让它退化成一行肉眼扫不到的 if。
{
  const { shouldMarkLogRunning } = require(ART)
  check('★★ 只有 will-consume 才算开工（queued 不许把日志标「进行中」）',
    shouldMarkLogRunning('will-consume') === true && shouldMarkLogRunning('queued') === false)
  check('★ sent（宿主明确回报已开）也算开工', shouldMarkLogRunning('sent') === true)
  check('★★ 没探测结果 / 脏值一律不算开工（fail-closed，不许乐观）',
    shouldMarkLogRunning(undefined) === false && shouldMarkLogRunning(null) === false
      && shouldMarkLogRunning('whatever') === false)
  const ctxSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'services', 'contextPack.ts'), 'utf8')
  check('★★ 主进程标「进行中」走这条共享判据（不是自己在那边再写一个 if）',
    /shouldMarkLogRunning\(delivery\)/.test(ctxSrc)
      && !/delivery !== 'will-consume' && delivery !== 'sent'/.test(ctxSrc))
}

console.log(`\nRESULT ${pass} / ${pass + fail}`)
if (fail) {
  console.log('\n失败明细：')
  for (const f of failures) console.log('  - ' + f)
  process.exit(1)
}
