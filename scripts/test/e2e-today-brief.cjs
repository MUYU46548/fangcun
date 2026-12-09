#!/usr/bin/env node
/**
 * 「推荐执行」排序 · 纯逻辑回归（2026-12-06 · 卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）
 *
 * 这一页的全部判断都在 `desktop/src/shared/todayBrief.ts`：
 * 先做哪张、为什么、还有多少没列。界面只负责摆样子 —— 所以这里直接打纯函数。
 *
 * 钉住六件事：
 *   ① 焦序：解阻塞 > 等你拍板（阶段待裁决）> 等你签收（任务待验收）> 待返工 > 进行中 > 下一步
 *   ② **反例**：「待验收」不许排到「解阻塞」前面（把签收当最该干的活是错的）
 *   ③ 解锁数多的阻塞源靠前（同 rank 内按解锁数排）
 *   ④ **反例**：读不到挂旗时 known=false（不许渲染成"没有等待"）；读不到任务时 emptyText 说读不到
 *   ⑤ 「这次先不做」只在传入的 skipped 里生效，同一个函数不会被它污染（纯函数）
 *   ⑥ 空数据不抛异常，且 hero 为 null（界面有空态，不会白屏）
 *
 * 跑法：node scripts/test/e2e-today-brief.cjs
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { mkTmpPath } = require('./_tmp.cjs')

const ROOT = path.resolve(__dirname, '..', '..')
const DESKTOP = path.join(ROOT, 'desktop')
const SRC = path.join(DESKTOP, 'src', 'shared', 'todayBrief.ts')
const OUT = mkTmpPath('fc-today-')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}

function compile() {
  fs.mkdirSync(OUT, { recursive: true })
  execFileSync(process.execPath, [
    path.join(DESKTOP, 'node_modules', 'typescript', 'bin', 'tsc'),
    SRC, '--outDir', OUT, '--module', 'commonjs', '--target', 'ES2020',
    '--strict', 'false', '--skipLibCheck',
  ], { cwd: DESKTOP, stdio: 'pipe' })
  const js = path.join(OUT, 'todayBrief.js')
  if (!fs.existsSync(js)) throw new Error('编译产物不存在：' + js)
  return require(js)
}

const T = compile()
const NOW = Date.parse('2026-12-06T12:00:00.000Z')

const tasks = [
  { id: 't-todo-high', title: '待办里最急的那张', status: '待办', priority: '高', project: 'demo', updated: '2026-12-05T00:00:00.000Z' },
  { id: 't-doing', title: '已经开工的卡', status: '进行中', priority: '中', project: 'demo', updated: '2026-12-04T00:00:00.000Z' },
  { id: 't-verify', title: '等你签收的卡', status: '待验收', priority: '高', project: 'demo', updated: '2026-12-03T00:00:00.000Z' },
  { id: 't-rework', title: '被驳回的卡', status: '驳回', priority: '中', project: 'demo', updated: '2026-12-01T00:00:00.000Z' },
  { id: 't-done', title: '已经完成的卡', status: '完成', priority: '低', project: 'demo' },
]
const chains = [
  { id: 'chain-big', title: '挡住两张的卡', status: '待办', blockedTasks: [{ id: 'a' }, { id: 'b' }] },
  { id: 'chain-small', title: '只挡一张的卡', status: '待办', blockedTasks: [{ id: 'c' }] },
  { id: 'chain-done', title: '挡过但已经完成的卡', status: '完成', blockedTasks: [{ id: 'd' }] },
]
const plans = [{
  file: 'demo.md',
  title: '演示 · 作战计划',
  stages: [
    { id: 'P0', title: '格式与机检', status: '已冻结' },
    { id: 'P1', title: '等待拍板的阶段', status: '待裁决' },
  ],
}]
const flags = [
  { id: 'f1', subject: 't-todo-high', kind: 'waiting', target: 'demo', note: '等接口', since: '2026-11-26T00:00:00.000Z' },
  { id: 'f2', subject: 't-doing', kind: 'parked', note: '先搁着' },
]
const projects = [{ id: 'demo', name: '演示项目' }]

console.log('=== 一、焦序 ===')
{
  const b = T.buildToday({ tasks, chains, plans, flags, projects, now: NOW })
  check('★ 推荐先做 = 解锁数最多的阻塞源（挡 2 张那张）',
    !!b.hero && b.hero.title === '挡住两张的卡', b.hero ? b.hero.title : 'null')
  check('★★ 焦序：解阻塞 → 等你拍板 → 等你签收 → 待返工 → 进行中 → 下一步',
    b.suggestions.map((x) => x.kind).join(',') === 'unblock,decide,verify',
    b.suggestions.map((x) => x.kind).join(','))
  check('★★ 反例：「待验收」不许排在「解阻塞」前面',
    b.suggestions.findIndex((x) => x.kind === 'unblock') < b.suggestions.findIndex((x) => x.kind === 'verify'),
    '解阻塞 idx=' + b.suggestions.findIndex((x) => x.kind === 'unblock') + ' / 待验收 idx=' + b.suggestions.findIndex((x) => x.kind === 'verify'))
  check('★ 已完成的阻塞源不出现（挡过但已经完成的那张）',
    ![...(b.hero ? [b.hero] : []), ...b.suggestions, ...b.rest].some((x) => x.title === '挡过但已经完成的卡'), '')
  check('★ 完成卡不进候选（推荐是"要你动手的"）',
    ![...(b.hero ? [b.hero] : []), ...b.suggestions, ...b.rest].some((x) => x.taskId === 't-done'), '')
  check('★ 建议事项最多 3 条', b.suggestions.length === 3, String(b.suggestions.length))
}

console.log('\n=== 二、解锁数排序（同 rank 内） ===')
{
  const b = T.buildToday({ chains, tasks: [], plans: [], flags: [], now: NOW })
  check('★ 挡 2 张的排在挡 1 张的前面',
    b.hero && b.hero.title === '挡住两张的卡', b.hero ? b.hero.title : 'null')
  check('★ 解锁标签带真实张数（解锁 2 张）', !!b.hero && b.hero.tag === '解锁 2 张', b.hero ? b.hero.tag : '')
}

console.log('\n=== 三、在等谁 ===')
{
  const b = T.buildToday({ tasks, chains: [], plans: [], flags, projects, now: NOW })
  check('★ 挂着的等只列 waiting，不混进搁置（1 条）', b.waiting.rows.length === 1, String(b.waiting.rows.length))
  check('★ 等谁：从项目 id 解成人名（演示项目），并带「等 N 天」',
    b.waiting.rows[0] && b.waiting.rows[0].targetTitle === '演示项目'
    && +b.waiting.rows[0].days === 10,
    b.waiting.rows[0] ? b.waiting.rows[0].targetTitle + ' / ' + b.waiting.rows[0].days : 'none')
  check('★ 没写 target 时说「没写等谁」，不猜成人',
    T.buildWaiting({ flags: [{ id: 'x', subject: 't-doing', kind: 'waiting' }], now: NOW }).rows[0].next.indexOf('没写等谁') >= 0,
    T.buildWaiting({ flags: [{ id: 'x', subject: 't-doing', kind: 'waiting' }], now: NOW }).rows[0].next)
  // 反例：读不到 ≠ 没有等待
  const broken = T.buildToday({ tasks, chains: [], plans: [], flags: [], now: NOW, errors: { blockers: '读不到' } })
  check('★★ 反例：挂旗读不到时 known=false（不许渲染成"没有等待"）', broken.waiting.known === false, String(broken.waiting.known))
  const okEmpty = T.buildToday({ tasks, chains: [], plans: [], flags: [], now: NOW })
  check('★ 读到了但确实是空的 → known=true（两种情况要分得开）', okEmpty.waiting.known === true, String(okEmpty.waiting.known))
}

console.log('\n=== 四、读不到与空 ===')
{
  const b = T.buildToday({ tasks: [], chains: [], plans: [], flags: [], now: NOW, errors: { tasks: '读不到任务' } })
  check('★★ 反例：任务读不到时 hero=null 且空态说「读不到」，不报 0 张', b.hero === null && /读不到/.test(b.emptyText), b.emptyText)
  const empty = T.buildToday({ now: NOW })
  check('★ 真没有候选时也给一句人话（不是空白页）', empty.hero === null && empty.emptyText.length > 6, empty.emptyText)
  check('★ 空数据不抛异常', true)
}

console.log('\n=== 五、「这次先不做」只在本次生效（纯函数） ===')
{
  const input = { tasks, chains, plans, flags, projects, now: NOW }
  const first = T.buildToday(input)
  const skipped = T.buildToday({ ...input, skipped: [first.hero.key] })
  check('★ 跳过第一条后，推荐先做换成下一条', skipped.hero && skipped.hero.key !== first.hero.key,
    (skipped.hero ? skipped.hero.key : 'null'))
  const again = T.buildToday(input)
  check('★ 不传 skipped 时原结果不变（skip 不是全局开关）',
    again.hero && again.hero.key === first.hero.key, again.hero ? again.hero.key : 'null')
}

console.log('\n=== 六、数字口径 ===')
{
  const b = T.buildToday({ tasks, chains, plans, flags, projects, now: NOW })
  check('★ 「这次不看」的待办数 = 数据里真待办数（1 张）', b.unseen.todo === 1, String(b.unseen.todo))
  check('★ 搁置数 = parked 旗数（1 个）', b.unseen.parked === 1, String(b.unseen.parked))
  check('★ 没填状态的阶段算「没排」（0 段，因为夹具都填了）', b.unseen.laterStages === 0, String(b.unseen.laterStages))
  check('★ 项目数组取第一个（真 frontmatter 是数组）',
    T.projectOfTask({ id: 'x', project: ['a', 'b'] }) === 'a', T.projectOfTask({ id: 'x', project: ['a', 'b'] }))
}

console.log('\n=== 七、天数文案 ===')
{
  check('★ 今天动过', T.agoLabel('2026-12-06T09:00:00.000Z', NOW) === '今天动过', T.agoLabel('2026-12-06T09:00:00.000Z', NOW))
  check('★ 3 天前', T.agoLabel('2026-12-03T09:00:00.000Z', NOW) === '上次动 3 天前', T.agoLabel('2026-12-03T09:00:00.000Z', NOW))
  check('★ 没日期就说空（不编"今天"）', T.agoLabel(undefined, NOW) === '', '[' + T.agoLabel(undefined, NOW) + ']')
}

console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`)
if (fail) {
  console.log(failures.join('\n'))
  process.exit(1)
}
