#!/usr/bin/env node
/**
 * 派单被取走 → 日志标「进行中」（2026-12-05 · 卡 `派单反馈两处收口…9193a800`）
 *
 * 由来：暮雨「本会话启动后日志没有自动变进行中」。
 * 12-03 的规则（没人取不许标）只在**派单那一刻**判一次；DSH 后来打开、插件取走建会话，
 * 中间没人回头把日志从「待处理」翻成「进行中」。
 *
 * 状态源用 `dispatchPending.ts` 写下的契约：**文件没了 = 被取走**。
 * 这个守卫钉五条：
 *  ① 首次观察只建快照，**不标记**（启动前就被取走的单不能算"刚开工"）；
 *  ② 上一次在、这次没了、带 logId → 返回它；
 *  ③ 被拒收（`rejected/`，插件会改名为 `<时间戳>-<原名>`）**不算**被取走；
 *  ④ 没有 logId 的旧单不猜；同一日志多条消失只返回一次；
 *  ⑤ IPC 读口真的把返回的 id 标成「进行中」，且轮询是 8 秒（与插件同拍）。
 *
 * 运行：node scripts/test/e2e-dispatch-takeover.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'main', 'services', 'dispatchTakeover.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

console.log('== 派单被取走 → 日志进行中 ==')
if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(ART), ART)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}
const T = require(ART)

// ── ① 纯函数：消失的、带 logId 的、不是被拒收的 ──────────────────────────
{
  const prev = new Map([['a.md', 'log-1'], ['b.md', 'log-2']])
  check('★★ 上次在、这次没了 → 返回 logId',
    JSON.stringify(T.consumedLogIds(prev, [{ file: 'b.md', logId: 'log-2' }])) === '["log-1"]')
  check('★ 还在队列里的不动', T.consumedLogIds(prev, [
    { file: 'a.md', logId: 'log-1' }, { file: 'b.md', logId: 'log-2' },
  ]).length === 0)
  check('★★ 没有 logId 的旧派单不猜', T.consumedLogIds(new Map([['old.md', '']]), []).length === 0)
  check('★★ 被拒收的原名 → 不算被取走',
    T.consumedLogIds(new Map([['a.md', 'log-1']]), [], new Set(['a.md'])).length === 0)
  check('★★ 被拒收的改名（<时间戳>-原名）→ 也不算被取走',
    T.consumedLogIds(new Map([['a.md', 'log-1']]), [], new Set(['1700000000000-a.md'])).length === 0,
    '插件把被拒的单改名成 <ts>-<原名>，只认原名会误标')
  check('★ 同一日志两条派单都消失 → 只返回一次',
    T.consumedLogIds(new Map([['a.md', 'log-1'], ['b.md', 'log-1']]), []).length === 1)
}

// ── ② 观察器：首次只建快照 ──────────────────────────────────────────────
{
  T.resetTakeoverState()
  check('★★ 首次观察不标记（哪怕这次队列是空的）',
    T.observePendingTakeover([]).length === 0)
  T.resetTakeoverState()
  check('★★ 首次看到一份在队列里 → 不标记',
    T.observePendingTakeover([{ file: 'x.md', logId: 'log-9' }]).length === 0)
  check('★★ 第二次它没了 → 标记 log-9',
    JSON.stringify(T.observePendingTakeover([])) === '["log-9"]')
  check('★ 第三次不再重复标记（快照已更新）', T.observePendingTakeover([]).length === 0)
  T.resetTakeoverState()
}

// ── ②b 方寸自己清掉的旧派单，不算"被取走" ────────────────────────────────
{
  T.resetTakeoverState()
  T.observePendingTakeover([{ file: 'p.md', logId: 'log-p' }])
  T.notePrunedDispatch('p.md')
  check('★★ 方寸自己清掉的旧派单（同项目再派一次）→ 不标进行中',
    T.observePendingTakeover([]).length === 0, 'prune 不是 consume')
  T.resetTakeoverState()
}

// ── ③ rejectedNames：原样名 + 时间戳名都收 ──────────────────────────────
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-takeover-'))
  fs.mkdirSync(path.join(tmp, 'rejected'), { recursive: true })
  fs.writeFileSync(path.join(tmp, 'rejected', '1700000000000-dispatch-demo-1.md'), 'x', 'utf8')
  fs.writeFileSync(path.join(tmp, 'rejected', 'plain.md'), 'x', 'utf8')
  const names = T.rejectedNames(tmp)
  check('★ 时间戳名的原名也收进来', names.has('dispatch-demo-1.md'), JSON.stringify([...names]))
  check('★ 原样名也收', names.has('plain.md'))
  check('★ 空目录/不存在 → 空集合（不抛）',
    T.rejectedNames(path.join(tmp, 'nope')).size === 0)
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ── ④ 真集成：真派单文件（转成 listPendingDispatches 的形状）────────────
{
  const { listPendingDispatches } = require(path.join(REPO, 'desktop', 'dist', 'main', 'services', 'dispatchPending.js'))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-takeover-int-'))
  const file = path.join(tmp, 'dispatch-demo-20261205100000.md')
  fs.writeFileSync(file, [
    '<!-- fangcun-dispatch v1',
    'project: demo',
    'projectName: 演示',
    'at: 2026-12-05T10:00:00.000Z',
    'kind: work',
    'source: gui',
    'logId: log-int-1',
    'nonce: n1',
    'sig: s1',
    'chars: 10',
    'missing: ',
    '-->',
    '',
    '正文',
  ].join('\n'), 'utf8')
  T.resetTakeoverState()
  const rows = listPendingDispatches(Date.now(), tmp).map((r) => ({ file: r.file, logId: r.logId }))
  check('★ 真派单文件解析出 logId', rows.length === 1 && rows[0].logId === 'log-int-1', JSON.stringify(rows))
  check('★★ 第一次看（文件在）→ 不标', T.observePendingTakeover(rows).length === 0)
  // 插件取走：删掉文件
  fs.unlinkSync(file)
  const after = listPendingDispatches(Date.now(), tmp).map((r) => ({ file: r.file, logId: r.logId }))
  check('★★ 文件被删后 → 返回这条日志', JSON.stringify(T.observePendingTakeover(after)) === '["log-int-1"]')
  // 被拒收：重新放一份，再移到 rejected/（带时间戳名）
  fs.writeFileSync(file, '<!-- fangcun-dispatch v1\nproject: demo\nat: 2026-12-05T10:00:00.000Z\nlogId: log-int-2\n-->\n\nx', 'utf8')
  T.resetTakeoverState()
  const rows2 = listPendingDispatches(Date.now(), tmp).map((r) => ({ file: r.file, logId: r.logId }))
  T.observePendingTakeover(rows2)
  fs.mkdirSync(path.join(tmp, 'rejected'), { recursive: true })
  fs.renameSync(file, path.join(tmp, 'rejected', `1700000000000-${path.basename(file)}`))
  const after2 = listPendingDispatches(Date.now(), tmp).map((r) => ({ file: r.file, logId: r.logId }))
  check('★★ 进了 rejected/ → 不标（拒收不是取走）',
    T.observePendingTakeover(after2, T.rejectedNames(tmp)).length === 0)
  fs.rmSync(tmp, { recursive: true, force: true })
  T.resetTakeoverState()
}

// ── ⑤ 接线：IPC 读口真的标 + 轮询 8 秒 ──────────────────────────────────
{
  const ipc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf8')
  check('★★ dispatch:pending 调了观察器',
    /guardedHandle\('dispatch:pending'[\s\S]{0,800}observePendingTakeover\(/.test(ipc))
  check('★★ 观察结果真的写进日志状态（不是只算不写）',
    /for \(const logId of taken\)[\s\S]{0,200}markTakenLogRunning\(logId\)/.test(ipc))
  check('★★ 标记前挡掉已完成/已归档（setLogRunning(true) 会把它们重开成 active）',
    /function markTakenLogRunning[\s\S]{0,500}cur\.status !== 'active'/.test(ipc))
  const app = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf8')
  check('★★ 轮询 8 秒（与插件取件同拍）',
    /refreshPendingDispatches\(\) \}, 8000\)/.test(app))
  const cp = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'services', 'contextPack.ts'), 'utf8')
  check('★★ 清旧派单时真的登记了（不然被剪掉的单会被误标成进行中）',
    /notePrunedDispatch\(name\)/.test(cp))

  // ── 2026-12-06：观察器必须搬进主进程（渲染层 8 秒轮询会被后台节流到 ~60 秒）──
  check('★★ 主进程看门狗真的启动了（registerIpcHandlers 里 startTakeoverWatch）',
    /function registerIpcHandlers\(\)[\s\S]{0,2500}startTakeoverWatch\(\{/.test(ipc))
  check('★★ 看门狗用的就是同一个 active 守卫（不是另写一套）',
    /startTakeoverWatch\(\{[\s\S]{0,300}markRunning: markTakenLogRunning/.test(ipc))
  check('★★ 派单落盘那一刻就登记 file→logId（不等轮询刚好看见）',
    // 2026-12-17：落盘与登记之间 12-08 加了 appendReceiptIndex 回执索引（约 544 字），
    // 旧窗口 300 字随功能增长而失效；仍要求写盘后同一段内真调用 noteDispatchedFile。
    /fs\.writeFileSync\(p, body, 'utf-8'\)[\s\S]{0,800}noteDispatchedFile\(path\.basename\(p\)/.test(cp))
  check('★★ 切回窗口立刻重读日志/队列（后台节流时用户切回来就看见真状态）',
    /function onWindowFocusLogs[\s\S]{0,400}refreshPendingDispatches\(\)/.test(app) &&
    /addEventListener\('focus', onWindowFocusLogs\)/.test(app))
}

// ── ⑥ 主进程看门狗：登记 → 文件消失 → 标（不依赖全局轮询）─────────────
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-watch-'))
  const calls = []
  T.resetTakeoverWatch()
  T.startTakeoverWatch({
    dir: () => tmp,
    rejected: () => {
      try { return T.rejectedNames(tmp) } catch { return new Set() }
    },
    markRunning: (id) => calls.push(id),
  }, 30)

  fs.writeFileSync(path.join(tmp, 'dispatch-demo-a.md'), 'x', 'utf8')
  T.noteDispatchedFile('dispatch-demo-a.md', 'log-w1')
  check('★★ 看门狗：文件还在 → 不标', T.watchTickOnce().length === 0 && calls.length === 0, JSON.stringify(calls))
  check('★ 看门狗：登记数对得上', T.watchedDispatchCount() === 1, String(T.watchedDispatchCount()))
  fs.unlinkSync(path.join(tmp, 'dispatch-demo-a.md'))
  check('★★ 看门狗：文件一消失，一次 tick 就标（不靠"上次快照里有没有它"）',
    JSON.stringify(T.watchTickOnce()) === '["log-w1"]', JSON.stringify(calls))
  check('★ 看门狗：同一份只标一次（登记已消费）',
    T.watchTickOnce().length === 0 && calls.length === 1, JSON.stringify(calls))

  // 被拒收（插件改成 <时间戳>-原名 移进 rejected/）→ 不标
  fs.writeFileSync(path.join(tmp, 'dispatch-demo-b.md'), 'x', 'utf8')
  T.noteDispatchedFile('dispatch-demo-b.md', 'log-w2')
  fs.mkdirSync(path.join(tmp, 'rejected'), { recursive: true })
  fs.renameSync(path.join(tmp, 'dispatch-demo-b.md'), path.join(tmp, 'rejected', '1700000000000-dispatch-demo-b.md'))
  check('★★ 看门狗：被拒收（改名）→ 不标',
    T.watchTickOnce().length === 0 && !calls.includes('log-w2'), JSON.stringify(calls))

  // 方寸自己 prune 掉的 → 不标
  T.noteDispatchedFile('dispatch-demo-c.md', 'log-w3')
  T.notePrunedDispatch('dispatch-demo-c.md')
  check('★★ 看门狗：自己 prune 掉的 → 不标（登记被撤销）',
    T.watchTickOnce().length === 0 && !calls.includes('log-w3'), JSON.stringify(calls))

  // 没有 logId 的旧派单不登记
  T.noteDispatchedFile('dispatch-demo-d.md', '')
  check('★ 看门狗：没有 logId 的派单不登记', T.watchedDispatchCount() === 0, String(T.watchedDispatchCount()))

  // 定时器真在跑（不是只有手动 tick）—— 放到最后的异步块里，Atomics.wait 会挡住事件循环
  T.resetTakeoverWatch()
  fs.rmSync(tmp, { recursive: true, force: true })
}

// ── ⑦ 定时器真在跑（必须真 await：同步阻塞会把 setInterval 一起挡住）──────
;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-watch-timer-'))
  const calls = []
  T.resetTakeoverWatch()
  T.startTakeoverWatch({
    dir: () => tmp,
    rejected: () => new Set(),
    markRunning: (id) => calls.push(id),
  }, 30)
  fs.writeFileSync(path.join(tmp, 'dispatch-demo-e.md'), 'x', 'utf8')
  T.noteDispatchedFile('dispatch-demo-e.md', 'log-w5')
  await new Promise((r) => setTimeout(r, 150))
  check('★ 看门狗定时器：文件还在 → 不标', !calls.includes('log-w5'), JSON.stringify(calls))
  fs.unlinkSync(path.join(tmp, 'dispatch-demo-e.md'))
  await new Promise((r) => setTimeout(r, 400))
  check('★★ 看门狗定时器：消失后自动标（不用人调 tick）',
    calls.filter((x) => x === 'log-w5').length === 1, JSON.stringify(calls))
  T.resetTakeoverWatch()
  fs.rmSync(tmp, { recursive: true, force: true })
  finish()
})()

function finish() {
  console.log(`\nRESULT ${pass} / ${fail}`)
  if (fail) {
    console.log('\n失败明细：')
    for (const f of failures) console.log('  - ' + f)
    process.exit(1)
  }
}
