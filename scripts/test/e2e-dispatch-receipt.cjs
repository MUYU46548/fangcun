#!/usr/bin/env node
/**
 * 派单回执 · e2e（2026-12-08 · 卡 `1207-1-派单回执…478e07a6`）
 *
 * 这一单要证明的是「**派完能查到结论**」，所以断言不盯"界面上有字"，盯四件事：
 *   ① 会话文件是 zstd **多帧拼接**，只解第一帧会得出"会话是空的" —— 必须逐帧解，
 *      且帧坏掉要能如实报（不许静默当成功）；
 *   ② 三态判定只认结构：`turn/end` ≥ `turn/start` = 跑完；多一个 = 在跑 / 中断；
 *      上游 INVALID_REQUEST 把会话打死 = 失败（这条必须排在"中断"前面，否则 400 的账会算到崩头上）；
 *   ③ **读不到 ≠ 跑完**：会话文件不存在时状态必须是「读不到」，不是「跑完」；
 *   ④ 缓存按 mtime+size 命中：文件没变不重解，文件一变必须重解。
 *
 * 跑法：node scripts/test/e2e-dispatch-receipt.cjs
 * 前置：cd desktop && npm run build（读的是 dist/ 产物，与其余 e2e 同一口径）
 */
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'services', 'dispatchReceipt.js'))) {
    console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）  →  ' + DIST)
    console.log('RESULT 0 / 1')
    process.exit(1)
  }

  const TMP = mkTmp('fc-receipt-')
  const DATA = path.join(TMP, 'data')
  const SESS = path.join(TMP, 'sessions')
  fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
  fs.mkdirSync(path.join(DATA, '.dispatch-dsh'), { recursive: true })
  fs.mkdirSync(SESS, { recursive: true })

  // ── 造会话：真的 zstd 多帧拼接（这才是生产形状；单帧测不出那个坑）──────
  function zstdFrames(lines) {
    const out = []
    const CHUNK = 3
    for (let i = 0; i < lines.length; i += CHUNK) {
      out.push(zlib.zstdCompressSync(Buffer.from(lines.slice(i, i + CHUNK).join('\n') + '\n', 'utf8')))
    }
    return Buffer.concat(out)
  }
  const ev = (type, data) => JSON.stringify({ type, seq: 1, time: 1796734000000, data })
  const asstText = (text) => ev('assistant/message', { message: { role: 'assistant', content: [{ type: 'text', text }] } })
  const asstToolOnly = () => ev('assistant/message', {
    message: { role: 'assistant', content: [{ type: 'tool-call', id: 'call_1', name: 'read' }] },
  })

  // ① 跑完：turn/start 与 turn/end 相等，最后一条**有文字**（纯 tool-call 不算结论）
  const doneLines = [
    ev('session', { id: 's-done' }),
    ev('turn/start', { turn: 1 }), asstToolOnly(), ev('turn/end', { turn: 1, reason: 'stop' }),
    ev('turn/start', { turn: 2 }), asstText('这一格做完了：改了 3 个文件，判据 N/M 全绿。'), ev('turn/end', { turn: 2, reason: 'stop' }),
  ]
  // ② 在跑：多一个 turn/start，文件刚动过
  const runningLines = [
    ev('session', { id: 's-running' }),
    ev('turn/start', { turn: 1 }), asstText('先看现状。'), ev('turn/end', { turn: 1, reason: 'stop' }),
    ev('turn/start', { turn: 2 }), asstText('第二轮跑起来了，还没收口。'),
  ]
  // ③ 失败：多一个 turn/start 且很久没动（DSH 被关 / 崩了）
  const deadLines = [
    ev('session', { id: 's-dead' }),
    ev('turn/start', { turn: 1 }), asstText('开工。'), ev('turn/end', { turn: 1, reason: 'stop' }),
    ev('turn/start', { turn: 2 }),
  ]
  // ④ 上游拒收：一轮都没跑起来（2026-12-07 那批 400 的形状）
  const invalidLines = [
    ev('session', { id: 's-invalid' }),
    ev('turn/start', { turn: 1 }),
    ev('llm/retry', { retry: 1, failure: { message: 'refused', code: 'INVALID_REQUEST' } }),
  ]

  function writeSession(dirName, sid, lines, opts = {}) {
    const d = path.join(SESS, dirName, sid)
    fs.mkdirSync(d, { recursive: true })
    const p = path.join(d, 'session.v4.jsonl.zstd')
    fs.writeFileSync(p, opts.singleFrame
      ? zlib.zstdCompressSync(Buffer.from(lines.join('\n') + '\n', 'utf8'))
      : zstdFrames(lines))
    if (opts.mtimeMs) {
      const t = new Date(opts.mtimeMs)
      fs.utimesSync(p, t, t)
    }
    return p
  }

  const NOW = Date.UTC(2026, 11, 8, 12, 0, 0)
  const FRESH = NOW - 60 * 1000            // 1 分钟前动过 = 还在跑
  const STALE = NOW - 2 * 60 * 60 * 1000   // 2 小时没动 = 中断

  writeSession('--proj-A--', 'sid-done', doneLines, { mtimeMs: FRESH })
  writeSession('--proj-A--', 'sid-running', runningLines, { mtimeMs: FRESH })
  writeSession('--proj-A--', 'sid-dead', deadLines, { mtimeMs: STALE })
  writeSession('--proj-A--', 'sid-invalid', invalidLines, { mtimeMs: STALE })

  // ── 加载产物 ──────────────────────────────────────────────────────────
  process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(DATA)
  const rec = require(path.join(DIST, 'services', 'dispatchReceipt.js'))

  // ── ① 逐帧解压 ────────────────────────────────────────────────────────
  console.log('\n---- ① 逐帧解压：只解第一帧会判成「空会话」----')
  {
    const f = path.join(SESS, '--proj-A--', 'sid-done', 'session.v4.jsonl.zstd')
    const buf = fs.readFileSync(f)
    let first = ''
    try { first = zlib.zstdDecompressSync(buf).toString('utf8') } catch { first = '' }
    const all = rec.decompressAllFrames(buf)
    check('★★ 前提成立：整块只解得出第一帧（不是全部）',
      first.length > 0 && first.length < all.text.length,
      `first=${first.length} all=${all.text.length}`)
    check('★★ 逐帧解压拿到全部事件（含结论那句）',
      all.text.includes('这一格做完了') && all.frames > 1 && all.failed === 0,
      `frames=${all.frames} failed=${all.failed}`)
    check('★ 坏帧计数如实报（不静默吞）', (() => {
      const broken = Buffer.concat([buf.subarray(0, 8), Buffer.from('garbage')])
      return rec.decompressAllFrames(broken).failed >= 1
    })())
  }

  // ── ② 三态 ────────────────────────────────────────────────────────────
  console.log('\n---- ② 三态：跑完 / 在跑 / 失败（+ 上游拒收）----')
  {
    const d = rec.digestSession(doneLines.join('\n') + '\n', FRESH, NOW)
    check('★★ 跑完：turn/end = turn/start', d.status === '跑完', JSON.stringify(d))
    check('★★ 跑完带结论，且跳过纯 tool-call 的空正文',
      d.status === '跑完' && d.conclusion.includes('这一格做完了') && !d.conclusion.includes('call_1'),
      d.conclusion.slice(0, 60))

    const r = rec.digestSession(runningLines.join('\n') + '\n', FRESH, NOW)
    check('★★ 在跑：多一个 turn/start 且文件刚动过', r.status === '在跑', JSON.stringify(r))

    const x = rec.digestSession(deadLines.join('\n') + '\n', STALE, NOW)
    check('★★ 失败：多一个 turn/start 但两小时没动（会话断了）', x.status === '失败', JSON.stringify(x))

    const i = rec.digestSession(invalidLines.join('\n') + '\n', STALE, NOW)
    check('★★ 失败：连 INVALID_REQUEST 一次都没跑起来（就是 400 那种），且原因说的是上游不是"崩了"',
      i.status === '失败' && /INVALID_REQUEST/.test(i.reason) && !/没再动过/.test(i.reason),
      JSON.stringify(i))
  }

  // ── ②b 尾部窗口（性能路径）：判状态只看最后一轮收没收口 ──────────────
  //
  // 为什么单测这一段：全量解 54 个会话要 4 秒（界面白等），所以生产走的是"只解尾部 40 帧"。
  // 尾部窗口里 turn 计数**没有意义**（前面还有几百轮），所以判据换成「最后一个 turn 类事件是谁」。
  // 这里钉三件事：判得对、长回合不误报失败、坏帧说出口。
  console.log('\n---- ②b 尾部窗口：只看最后一轮收没收口 ----')
  {
    const tail = (lines) => rec.decompressTailFrames(zstdFrames(lines), 40)
    const dt = (lines, mtime) => rec.digestTail(tail(lines).text, mtime, NOW)

    check('★★ 尾部窗口：跑完（最后是 turn/end）', dt(doneLines, FRESH).status === '跑完', JSON.stringify(dt(doneLines, FRESH)))
    check('★★ 尾部窗口：在跑（最后是 turn/start，且文件新鲜）', dt(runningLines, FRESH).status === '在跑')
    check('★★ 尾部窗口：中断（最后是 turn/start，但很久没动）', dt(deadLines, STALE).status === '失败')

    // 长回合：窗口里只有 step/tool 之类的 turn 内部事件，没有 turn 边界 ——
    // 这时候文件新鲜就是"还在跑"，不能判成"没有可判的回合"。
    const longTurn = [
      ev('session', { id: 's-long' }),
      ev('turn/start', { turn: 1 }), asstText('开工。'),
      ev('step/start', { turn: 1, step: 1 }), ev('tool/call', { turn: 1, step: 1, name: 'read' }),
      ev('tool/result', { turn: 1, step: 1 }), ev('step/end', { turn: 1, step: 1 }),
      ev('step/start', { turn: 1, step: 2 }), asstText('还在跑，这一轮很长。'),
    ]
    const freshLong = dt(longTurn, FRESH)
    check('★★ 长回合 + 文件新鲜 → 在跑（不许报成"没有可判的回合"）', freshLong.status === '在跑', JSON.stringify(freshLong))
    check('★★ 长回合 + 文件陈了 → 失败', dt(longTurn, STALE).status === '失败')

    // 尾部窗口只解 N 帧：帧数必须真的少于总帧数（否则"性能路径"根本没生效）
    const many = [ev('session', { id: 's-many' })]
    for (let i = 0; i < 60; i++) {
      many.push(ev('turn/start', { turn: i }), ev('turn/end', { turn: i, reason: 'stop' }))
    }
    const t = rec.decompressTailFrames(zstdFrames(many), 5)
    check('★★ 尾部窗口真的只解 N 帧（性能路径生效）',
      t.used === 5 && t.frames > 5, `used=${t.used} frames=${t.frames}`)
    check('★★ 尾部窗口判出来的仍是跑完（尾巴是 turn/end）', rec.digestTail(t.text, FRESH, NOW).status === '跑完')

    // 尾部帧坏掉要说出口
    const buf = zstdFrames(doneLines)
    const brokenTail = Buffer.concat([buf.subarray(0, 8), Buffer.from('garbage')])
    check('★ 尾部解压坏帧计数如实报', rec.decompressTailFrames(brokenTail, 40).failed >= 1)
  }

  // ── ③ 读不到 ≠ 跑完 ───────────────────────────────────────────────────
  console.log('\n---- ③ 读不到 ≠ 跑完 ----')
  {
    const idx = path.join(DATA, '.dispatch-dsh', 'receipts.jsonl')
    const audit = path.join(DATA, '.dispatch-dsh', 'audit.jsonl')
    const row = (file, sid, at) => JSON.stringify({ at, ok: true, source: 'gui', project: 'proj-A', kind: 'work', sessionId: sid, file })
    fs.writeFileSync(audit, [
      row('dispatch-proj-A-20261208120000.md', 'sid-done', new Date(NOW).toISOString()),
      row('dispatch-proj-A-20261208110000.md', 'sid-running', new Date(NOW).toISOString()),
      row('dispatch-proj-A-20261208100000.md', 'sid-dead', new Date(NOW).toISOString()),
      row('dispatch-proj-A-20261208090000.md', 'sid-gone', new Date(NOW).toISOString()),
      row('dispatch-proj-A-20261208080000.md', '', new Date(NOW).toISOString()),
    ].join('\n') + '\n', 'utf-8')
    fs.writeFileSync(idx, [
      { at: new Date(NOW).toISOString(), file: 'dispatch-proj-A-20261208120000.md', project: 'proj-A', kind: 'work', stageId: 'P5', planFile: 'proj-A.md' },
      { at: new Date(NOW).toISOString(), file: 'dispatch-proj-A-20261208110000.md', project: 'proj-A', kind: 'work', stageId: 'P6', planFile: 'proj-A.md' },
      { at: new Date(NOW).toISOString(), file: 'dispatch-proj-A-20261208100000.md', project: 'proj-A', kind: 'work', stageId: 'P7', planFile: 'proj-A.md' },
      { at: new Date(NOW).toISOString(), file: 'dispatch-proj-A-20261208090000.md', project: 'proj-A', kind: 'work', stageId: 'P8', planFile: 'proj-A.md' },
      { at: new Date(NOW).toISOString(), file: 'dispatch-proj-A-20261208080000.md', project: 'proj-A', kind: 'work', stageId: 'P9', planFile: 'proj-A.md' },
    ].map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf-8')

    const rows = await rec.buildReceipts({ sessionsRoot: SESS, now: NOW, cache: false })
    const by = Object.fromEntries(rows.map((r) => [r.stageId, r]))
    check('★★ 会话文件不存在 → 状态「读不到」，不是「跑完」', !!by.P8 && by.P8.status === '读不到', JSON.stringify(by.P8))
    check('★★ 读不到要带原因（说"不是跑完了"）', !!by.P8 && /不是「跑完了」|不是「跑完」/.test(by.P8.reason), by.P8 && by.P8.reason)
    check('★★ 还没人取走的派单明说「还在队列里」', !!by.P9 && /队列/.test(by.P9.reason), by.P9 && by.P9.reason)
    check('★★ 四态都出现：跑完 / 在跑 / 失败 / 读不到',
      !!by.P5 && !!by.P6 && !!by.P7 && by.P5.status === '跑完' && by.P6.status === '在跑'
        && by.P7.status === '失败' && by.P8.status === '读不到',
      [by.P5 && by.P5.status, by.P6 && by.P6.status, by.P7 && by.P7.status, by.P8 && by.P8.status].join(','))

    const s = rec.summaryOfStage(rows, 'P5', 'proj-A.md')
    check('★ 阶段汇总：派过 1 次且拿到最后一条', s.count === 1 && !!s.last && s.last.stageId === 'P5', JSON.stringify(s))
    const miss = rec.summaryOfStage(rows, 'P99', 'proj-A.md')
    check('★★ 没派过的阶段：count=0 且 last=null（界面据此写「没派过」）',
      miss.count === 0 && miss.last === null, JSON.stringify(miss))

    const mine = await rec.receiptsOfProject('proj-A', { sessionsRoot: SESS, now: NOW, cache: false })
    check('★ 项目过滤：只回本项目的行', mine.length > 0 && mine.every((r) => r.project === 'proj-A'))
    const none = await rec.receiptsOfProject('nope', { sessionsRoot: SESS, now: NOW, cache: false })
    check('★ 项目过滤：不存在的项目给空数组（不是抛）', none.length === 0)
  }

  // ── ④ 缓存 ────────────────────────────────────────────────────────────
  console.log('\n---- ④ 缓存按 mtime+size，变了必须重解 ----')
  {
    const p = path.join(SESS, '--proj-A--', 'sid-done', 'session.v4.jsonl.zstd')
    const before = fs.statSync(p)
    const first = await rec.buildReceipts({ sessionsRoot: SESS, now: NOW })
    check('★ 第一次扫：写缓存且状态是跑完', first.some((r) => r.stageId === 'P5' && r.status === '跑完'))

    const again = await rec.buildReceipts({ sessionsRoot: SESS, now: NOW })
    check('★★ 缓存命中不改变结论（结论/原因都还在）',
      again.some((r) => r.stageId === 'P5' && r.status === '跑完' && r.conclusion.includes('这一格做完了')),
      JSON.stringify(again.find((r) => r.stageId === 'P5')))

    // 真把文件换掉（模拟会话又跑了一轮）：必须重解，结论跟着变
    writeSession('--proj-A--', 'sid-done',
      doneLines.concat([ev('turn/start', { turn: 3 }), asstText('又跑了一轮：补完了判据。')]),
      { mtimeMs: before.mtimeMs + 5000 })
    const after = await rec.buildReceipts({ sessionsRoot: SESS, now: NOW })
    check('★★ 文件变了缓存必须失效（结论跟着更新）',
      after.some((r) => r.stageId === 'P5' && r.conclusion.includes('又跑了一轮')),
      JSON.stringify(after.find((r) => r.stageId === 'P5')))
  }

  // ── ⑤ 截断要说出口（不许静默件数不足）───────────────────────────────
  console.log('\n---- ⑤ 解压预算：超了要说「被截断」，不是静默少几行 ----')
  {
    const r = await rec.buildReceiptsDetailed({ sessionsRoot: SESS, now: NOW, maxDecode: 1, cache: false })
    check('★★ 超预算时 truncated=true 且 total 仍是真实条数',
      r.truncated === true && r.total === 5 && r.rows.length < r.total,
      `total=${r.total} rows=${r.rows.length} truncated=${r.truncated}`)
  }

  // ── ⑥ 索引坏了不许让整屏回执消失 ──────────────────────────────────────
  console.log('\n---- ⑥ 索引坏行跳过，其余照常 ----')
  {
    const idx = path.join(DATA, '.dispatch-dsh', 'receipts.jsonl')
    const good = fs.readFileSync(idx, 'utf-8')
    fs.writeFileSync(idx, 'not json at all\n' + good + '{"half line\n', 'utf-8')
    const rows = await rec.buildReceipts({ sessionsRoot: SESS, now: NOW, cache: false })
    check('★★ 坏行跳过，好行照常出回执', rows.length >= 4, `rows=${rows.length}`)
  }

  // ── ⑦ 同一日志派过几次（2026-12-14 · 用户“点错了排了一个同样的方寸日志，浪费了钱”）──
  //
  // 钉的不是"界面弹不弹"，是**主进程给的事实对不对**：同 logId 两单要 count=2、
  // 最近一次被接单的会话是哪一个、队列里还剩一份时 last 与 lastAccepted 必须分开。
  console.log('\n---- ⑦ 同一日志派过几次：count / last / lastAccepted ----')
  {
    writeSession('--proj-A--', 'sid-prior', doneLines, { mtimeMs: FRESH })
    const idx = path.join(DATA, '.dispatch-dsh', 'receipts.jsonl')
    const audit = path.join(DATA, '.dispatch-dsh', 'audit.jsonl')
    const LOGX = 'log_20261214111324_j2ligp'
    const f1 = 'dispatch-proj-A-20261214111328.md'
    const f2 = 'dispatch-proj-A-20261214111748.md'
    const f3 = 'dispatch-proj-A-20261214112000.md'
    const rowA = (file, sid, at) => JSON.stringify({ at, ok: true, source: 'gui', project: 'proj-A', kind: 'work', sessionId: sid, file })
    fs.writeFileSync(audit, [
      rowA(f1, 'sid-prior', '2026-12-14T11:13:31.000Z'),
      rowA(f2, 'sid-running', '2026-12-14T11:17:55.000Z'),
    ].join('\n') + '\n', 'utf-8')
    fs.writeFileSync(idx, [
      { at: '2026-12-14T11:13:28.000Z', file: f1, project: 'proj-A', kind: 'work', logId: LOGX },
      { at: '2026-12-14T11:17:48.000Z', file: f2, project: 'proj-A', kind: 'work', logId: LOGX },
    ].map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf-8')

    const two = rec.priorOfLog(LOGX, { sessionsRoot: SESS, now: NOW })
    check('★★ 同一 logId 派过两次 → count=2', two.count === 2, JSON.stringify(two).slice(0, 200))
    check('★★ lastAccepted 指向最近一次被接单的会话（sid-running）',
      !!two.lastAccepted && two.lastAccepted.sessionId === 'sid-running', JSON.stringify(two.lastAccepted).slice(0, 200))
    check('★ lastAccepted 带状态与会话文件（不是空壳）',
      !!two.lastAccepted && two.lastAccepted.status === '在跑' && /sid-running/.test(two.lastAccepted.sessionFile),
      JSON.stringify(two.lastAccepted && { status: two.lastAccepted.status, sf: two.lastAccepted.sessionFile }))
    check('★★ last 是最近一次派出的时间（11:17:48），不是最老的',
      !!two.last && two.last.at === '2026-12-14T11:17:48.000Z', two.last && two.last.at)

    // 队列里还剩一份（还没被接单）：last 与 lastAccepted 必须分开说
    fs.appendFileSync(idx, JSON.stringify({ at: '2026-12-14T11:20:00.000Z', file: f3, project: 'proj-A', kind: 'work', logId: LOGX }) + '\n', 'utf-8')
    const three = rec.priorOfLog(LOGX, { sessionsRoot: SESS, now: NOW })
    check('★★ 队列里还有一份：count=3，last 是那份排队的（sessionId 为空）',
      three.count === 3 && !!three.last && three.last.sessionId === '' && /队列/.test(three.last.reason),
      JSON.stringify(three.last).slice(0, 200))
    check('★★ 排队的那份不影响 lastAccepted（仍是最近一次被接单的 sid-running）',
      !!three.lastAccepted && three.lastAccepted.sessionId === 'sid-running',
      three.lastAccepted && three.lastAccepted.sessionId)

    const none = rec.priorOfLog('log-not-dispatched', { sessionsRoot: SESS, now: NOW })
    check('★★ 没派过的日志：count=0，last/lastAccepted 都是 null（界面据此走原来的费用确认）',
      none.count === 0 && none.last === null && none.lastAccepted === null, JSON.stringify(none))
    const blank = rec.priorOfLog('', { sessionsRoot: SESS, now: NOW })
    check('★ 空 logId：给空结果，不抛', blank.count === 0 && blank.last === null)
  }

  console.log('')
  if (FAILS.length) {
    console.log(`FAILED (${FAILS.length}):`)
    for (const f of FAILS) console.log('  - ' + f)
  }
  console.log(`RESULT ${PASS} / ${PASS + FAILS.length}`)
  process.exit(FAILS.length ? 1 : 0)
}

main().catch((e) => {
  console.log('FAIL  测试自身崩了：' + (e && e.stack ? e.stack : e))
  console.log(`RESULT ${PASS} / ${PASS + FAILS.length + 1}`)
  process.exit(1)
})
