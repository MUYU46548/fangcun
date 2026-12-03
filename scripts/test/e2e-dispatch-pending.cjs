#!/usr/bin/env node
/**
 * 派单排队状态（2026-12-03 · 暮雨）
 *
 * 原话：「不开 DSH 直接在方寸内派单，没开 DSH 居然也给我把日志标进行中，
 *   如果再过一个月 DSH 还没开呢？横幅冒一下就没了，以为能免责？日志本身也没有任何标记，
 *   鬼知道到底派出去没有？」
 *
 * 这一套断言钉的不是"能不能列出文件"，而是**它会不会撒谎**：
 *   ① 文件头里的 logId / project / at 要真读出来（读不到就等于挂不上日志）；
 *   ② 旧文件（没有 logId）也要算"有人在排队"，只是挂不到具体日志上 —— 不猜；
 *   ③ 不是方寸写的文件（没有那个注释头）**不认**，免得把别人的文件报成"你的派单没发出去"；
 *   ④ 时间认不出 → ageMs 必须是 null（不许折算成 0，那会显示"刚派的"）；
 *   ⑤ 读不到的目录不抛，返回空数组（界面自己写"读不到"是另一回事）。
 *
 * 运行：node scripts/test/e2e-dispatch-pending.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'main', 'services', 'dispatchPending.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}   → ${detail}`) }
  return !!cond
}

if (!fs.existsSync(ART)) {
  console.log('FAIL  编译产物不存在（先 cd desktop && npm run build） → ' + ART)
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const { parseDispatchHeader, listPendingDispatches } = require(ART)

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fc-dispatch-pending-'))
}

/** 与 contextPack 写出来的形状逐字对齐 */
function dispatchFile(opts = {}) {
  const lines = [
    '<!-- fangcun-dispatch v1',
    'project: ' + (opts.project === undefined ? 'fangcun-base' : opts.project),
    'projectName: 方寸',
    'at: ' + (opts.at === undefined ? '2026-12-03T01:56:21.515Z' : opts.at),
    'kind: work',
    'source: gui',
    'logId: ' + (opts.logId === undefined ? 'log-abc' : opts.logId),
    'nonce: abc123',
    'sig: deadbeef',
    'chars: ' + (opts.chars === undefined ? 2048 : opts.chars),
    'missing: ',
    '-->',
    '',
    '这是任务书正文。',
  ]
  return lines.join('\n')
}

console.log('== ① 文件头：日志 id / 项目 / 时间 / 字数 ==')
{
  const h = parseDispatchHeader(dispatchFile())
  check('★★ 读得出 logId（没有它，日志卡就挂不上角标）', h.logId === 'log-abc', JSON.stringify(h.logId))
  check('★★ 读得出 project / kind / at', h.project === 'fangcun-base' && h.kind === 'work'
    && h.at === '2026-12-03T01:56:21.515Z', JSON.stringify(h).slice(0, 160))
  check('★ 读得出 chars（卡面/详情要报"这份任务书多大"）', h.chars === '2048', String(h.chars))
  check('★ 没有注释头的文本 → 解析为空对象（不是随手猜）', Object.keys(parseDispatchHeader('随便一段文字')).length === 0)
}

console.log('\n== ② 列队列：只认方寸写的派单文件 ==')
{
  const dir = tmpDir()
  const now = Date.parse('2026-12-03T02:00:00.000Z')
  fs.writeFileSync(path.join(dir, 'dispatch-fangcun-base-20261203015601.md'), dispatchFile(), 'utf-8')
  fs.writeFileSync(path.join(dir, 'dispatch-demo-20261203015000.md'),
    dispatchFile({ project: 'demo', logId: '', at: '2026-12-03T01:50:00.000Z', chars: 100 }), 'utf-8')
  // 不是派单：手放进去的说明文件、snapshots 里的包 —— 都不许被算进"你有派单没发出去"
  fs.writeFileSync(path.join(dir, 'README.md'), '# 说明\n', 'utf-8')
  fs.writeFileSync(path.join(dir, 'dispatch-settings.json'), '{}', 'utf-8')
  const list = listPendingDispatches(now, dir)
  check('★★ 只列出 dispatch-*.md，且两枚都在（README / json 不算）', list.length === 2,
    list.map((x) => x.file).join(','))
  check('★★ 旧文件没有 logId → logId 空串（不猜、不乱配一条日志）',
    list.filter((x) => x.logId === '').length === 1,
    JSON.stringify(list.map((x) => x.logId)))
  check('★★ 排序：新的在前（用户最关心刚点的那份）',
    list[0].file.indexOf('20261203015601') > 0, list.map((x) => x.file).join(' > '))
  const expectAge = now - Date.parse('2026-12-03T01:56:21.515Z')
  check('★ ageMs 按 at 算（不是按文件 mtime，也不四舍五入）', list[0].ageMs === expectAge,
    String(list[0].ageMs) + ' != ' + expectAge)
  check('★ at 归一成 ISO（界面直接显示，不再自己拼）', /^2026-12-03T01:56:21/.test(list[0].at), list[0].at)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('\n== ③ 认不出时间 → null，绝不折算成 0 ==')
{
  const dir = tmpDir()
  // 文件名不是 14 位时间戳，头里 at 也是坏的
  fs.writeFileSync(path.join(dir, 'dispatch-x-bad.md'), dispatchFile({ at: '不是时间' }), 'utf-8')
  const list = listPendingDispatches(Date.now(), dir)
  check('★★ 时间认不出 → ageMs = null（0 会显示成"刚派的"，那是假话）',
    list.length === 1 && list[0].ageMs === null, JSON.stringify(list[0] || null).slice(0, 140))
  check('★ 时间认不出 → at 空串（不编一个日期出来）', list[0] && list[0].at === '', String(list[0] && list[0].at))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('\n== ④ 目录不存在 / 读不动 → 空数组，不抛 ==')
{
  let threw = false
  let list = null
  try { list = listPendingDispatches(Date.now(), path.join(os.tmpdir(), 'fc-not-exist-' + Date.now())) }
  catch { threw = true }
  check('★★ 目录不存在不抛，返回空数组', !threw && Array.isArray(list) && list.length === 0)
}

console.log('\n== ⑤ 真规则：文件被取走就再也列不出来（状态源自清）==')
{
  const dir = tmpDir()
  const p = path.join(dir, 'dispatch-fangcun-base-20261203015601.md')
  fs.writeFileSync(p, dispatchFile(), 'utf-8')
  check('★ 写进去 → 在队列里', listPendingDispatches(Date.now(), dir).length === 1)
  fs.unlinkSync(p)   // 消费方（DSH 插件）取走后的动作
  check('★★ 取走（删除）→ 队列变空（所以界面上的"排队中"会自己消失，不会永久挂着）',
    listPendingDispatches(Date.now(), dir).length === 0)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('\nRESULT ' + pass + ' / ' + fail)
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f) }
process.exit(fail ? 1 : 0)
