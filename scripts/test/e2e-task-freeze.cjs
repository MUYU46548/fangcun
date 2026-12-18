#!/usr/bin/env node
/**
 * 任务卡“冻结”语义（2026-12-19 · 卡 34e81be1 / 并行施工地基 4602a38b）
 *
 * 冻结 = 保留标签 `冻结`，不是已取消、不是删除：
 *   · 原状态与正文保留；loadTasks('active') 仍取得到（可见/可搜）；
 *   · 规划判定器 / 收敛账 / 规划页任务总数 / 当前施工卡 不计它；
 *   · Python load_tasks 仍能取到（搜索/读取），但 list_tasks 默认不列，next 不挑，dispatch 拒绝。
 *
 * 运行：cd desktop && npm run build && node scripts/test/e2e-task-freeze.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')
const { spawnSync } = require('child_process')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const SHARED = path.join(REPO, 'desktop', 'dist', 'shared')
const STUB = path.join(__dirname, 'electron-stub.cjs')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

fs.mkdirSync(path.join(REPO, '.test-tmp'), { recursive: true })
const TMP = fs.mkdtempSync(path.join(REPO, '.test-tmp', 'freeze-'))
const TD = path.join(TMP, 'task-data')
fs.mkdirSync(TD, { recursive: true })
for (const d of ['规划', '需求', '验收', '资源日历', '项目配置', '现状包', 'template']) {
  fs.mkdirSync(path.join(TD, d), { recursive: true })
}
fs.writeFileSync(path.join(TMP, 'registry.yaml'), 'projects: []\n', 'utf8')

const DAY = 86400000
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString()
function card(id, opts) {
  const fm = ['---', `id: ${id}`, `标题: ${opts.title || id}`, `项目: ${opts.project || 'demo'}`, `状态: ${opts.status || '待办'}`]
  if (opts.priority) fm.push(`优先级: ${opts.priority}`)
  if (opts.tags && opts.tags.length) fm.push(`标签: [${opts.tags.join(', ')}]`)
  if (opts.created !== null) fm.push(`创建: '${opts.created || iso(1)}'`)
  if (opts.updated !== null) fm.push(`更新: '${opts.updated || iso(1)}'`)
  fm.push('---', '', opts.body || '正文')
  fs.writeFileSync(path.join(TD, id + '.md'), fm.join('\n'), 'utf8')
}

// 5 张 demo 卡 + 1 张别的项目
card('open-normal', { title: '普通待办', status: '待办', updated: iso(2), body: '正常待办' })
card('current-normal', { title: '当前施工', status: '进行中', updated: iso(3), body: '正常当前施工\n[规划产物:demo]' })
card('open-frozen', { title: '冻结测试卡', status: '待办', tags: ['冻结'], updated: iso(1), body: '冻结卡不应进未结 / 裁决 / 派单' })
card('done-normal', { title: '已完成', status: '完成', updated: iso(1), body: '完成' })
card('current-frozen', { title: '冻结的当前施工', status: '进行中', tags: ['冻结'], updated: iso(0.1), body: '冻结的当前施工\n[规划产物:demo]' })
card('other-normal', { title: '别的项目待办', project: 'other', status: '待办', updated: iso(1), body: '别的项目' })

try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(TMP)
  const planning = require(path.join(DIST, 'data', 'planning.js'))
  const frozen = require(path.join(SHARED, 'frozen.js'))
  const planJudge = require(path.join(SHARED, 'planJudge.js'))

  // ── 纯函数：冻结识别 ─────────────────────────────────────────────
  check('① 标签数组含冻结 → isFrozenTask=true', frozen.isFrozenTask({ tags: ['a', '冻结'] }) === true)
  check('①b fm.tags 含冻结 → true', frozen.isFrozenTask({ fm: { tags: ['冻结'] } }) === true)
  check('①c 标签串“a, 冻结” → true', frozen.isFrozenTask({ tags: 'a, 冻结' }) === true)
  check('①d 普通卡 → false', frozen.isFrozenTask({ tags: ['a'] }) === false && frozen.isFrozenTask({}) === false)
  check('①e “已冻结”不是保留标签冻结', frozen.isFrozenTask({ tags: ['已冻结'] }) === false)

  // ── 数据层：冻结卡仍可见，但不算未结/当前施工 ──────────────────
  const allActive = data.loadTasks('active')
  const ids = allActive.map((t) => t.id)
  check('② loadTasks(active) 仍包含冻结卡（不是隐藏/已取消）', ids.includes('open-frozen') && ids.includes('current-frozen'), ids.join(','))
  check('②b 冻结卡状态原样保留', allActive.find((t) => t.id === 'open-frozen')?.fm?.status === '待办' && allActive.find((t) => t.id === 'open-frozen')?.fm?.tags?.includes('冻结'))

  const digest = planning.getPlanningDigest('demo')
  check('③ 判定器未结只算 2 张普通未结（不算冻结）', digest.judge.total === 2, `total=${digest.judge.total}`)
  check('③b 冻结卡不进该砍/候选', !digest.judge.cut.some((c) => c.id.includes('frozen')) && !digest.judge.candidates.some((c) => c.id.includes('frozen')))
  check('③c 收敛账未结=2；新增/关闭只算普通卡（3 / 1），不含冻结卡', digest.convergence.open === 2 && digest.convergence.added === 3 && digest.convergence.closed === 1, JSON.stringify(digest.convergence))

  const overview = planning.getPlanningOverview('demo')
  check('④ 规划页任务总数不计冻结卡', overview.cards.total === 3, `total=${overview.cards.total}`)
  check('④b 规划页 byStatus 无冻结卡贡献', overview.cards.byStatus['待办'] === 1 && overview.cards.byStatus['进行中'] === 1 && overview.cards.byStatus['完成'] === 1, JSON.stringify(overview.cards.byStatus))
  check('④c 规划页任务项不列冻结卡', !overview.cards.items.some((c) => String(c.id).includes('frozen')))
  const cur = planning.readCurrentBuild('demo')
  check('⑤ 当前施工卡跳过冻结卡，选普通卡', cur.exists === true && cur.id === 'current-normal', JSON.stringify(cur))

  // 纯函数：无 tags 的旧输入行为不变；有 tags 冻结才过滤。
  const jc = [
    { id: 'a', title: 'A', status: '待办', priority: '高', updated: iso(1), created: iso(1), criteria: ['cmd: true'], rejected: false },
    { id: 'b', title: 'B', status: '待办', priority: '高', updated: iso(1), created: iso(1), criteria: ['cmd: true'], rejected: false, tags: ['冻结'] },
  ]
  check('⑤b computePlanJudge 纯函数对冻结卡同样不计', planJudge.computePlanJudge(jc, { now: new Date() }).total === 1)
  // 看板可见：三种摆法（列表 / 信息卡墙 / 列）都渲染“冻结”徽章；不隐藏、不删。
  const boardSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'BoardView.vue'), 'utf8')
  const frozenBadges = (boardSrc.match(/<Badge v-if="isFrozenTask\(t\)"/g) || []).length
  check('⑤c 看板三摆法都带冻结徽章（可见）', frozenBadges === 3, `badges=${frozenBadges}`)
  check('⑤d 看板徽章是基座 Badge（不是手搓 span）', /import Badge from '\.\.\/components\/ui\/Badge\.vue'/.test(boardSrc) && /冻结<\/Badge>/.test(boardSrc))

  // ── Python：load_tasks 仍可见；list 默认不列；search 能搜；next 不挑；dispatch 拒 ──
  const pyCode = `
import json, os, sys
sys.path.insert(0, ${JSON.stringify(REPO)})
from tegula import core, cli
tmp = ${JSON.stringify(TMP)}
core.DATA_DIR = tmp
core.TASK_DIR = os.path.join(tmp, 'task-data')
out = {}
out['frozen_recognized'] = core.is_frozen_task({'标签': ['冻结']})
out['active_ids'] = sorted(t.get('id', '') for t in core.load_tasks(project='demo', view='active'))
listed = core.mcp_list_tasks({'project': 'demo'})
out['listed_ids'] = sorted(t.get('id', '') for t in listed)
listed_all = core.mcp_list_tasks({'project': 'demo', 'include_frozen': True})
out['listed_all_ids'] = sorted(t.get('id', '') for t in listed_all)
out['search_ids'] = sorted(t.get('id', '') for t in core.mcp_search_tasks({'query': '冻结测试'}))
cands = cli._pick_next(core.load_tasks(project='demo', view='active'))
out['pick_ids'] = [t.get('id', '') for t in cands]
core.prepare_dispatch = lambda tid: ({'d': {'标签': ['冻结'], '状态': '待办'}, 'fn': 'x'}, None)
ok, msg, _ = core.dispatch_task('x', launch=False)
out['dispatch_ok'] = bool(ok)
out['dispatch_msg'] = msg
print(json.dumps(out, ensure_ascii=False))
`
  const py = spawnSync('python', ['-c', pyCode], { cwd: REPO, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  check('⑥ Python 冻结夹具执行成功', py.status === 0, (py.stderr || py.stdout || '').slice(-800))
  let pyOut = {}
  try { pyOut = JSON.parse(String(py.stdout || '').trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]) } catch { /* checked below */ }
  check('⑥b Python 识别冻结标签', pyOut.frozen_recognized === true, JSON.stringify(pyOut))
  check('⑥c Python load_tasks 仍包含冻结卡（可见/可搜）', Array.isArray(pyOut.active_ids) && pyOut.active_ids.includes('open-frozen') && pyOut.active_ids.includes('current-frozen'), JSON.stringify(pyOut.active_ids))
  check('⑥d Python list_tasks 默认不列冻结卡', Array.isArray(pyOut.listed_ids) && pyOut.listed_ids.includes('open-normal') && !pyOut.listed_ids.includes('open-frozen'), JSON.stringify(pyOut.listed_ids))
  check('⑥e Python list_tasks(include_frozen=true) 可列冻结卡', Array.isArray(pyOut.listed_all_ids) && pyOut.listed_all_ids.includes('open-frozen'), JSON.stringify(pyOut.listed_all_ids))
  check('⑥f Python search_tasks 搜得到冻结卡', Array.isArray(pyOut.search_ids) && pyOut.search_ids.includes('open-frozen'), JSON.stringify(pyOut.search_ids))
  check('⑥g Python next 候选不挑冻结卡', Array.isArray(pyOut.pick_ids) && !pyOut.pick_ids.some((id) => id.includes('frozen')) && pyOut.pick_ids.includes('open-normal'), JSON.stringify(pyOut.pick_ids))
  check('⑥h Python dispatch_task 拒绝冻结卡', pyOut.dispatch_ok === false && /冻结/.test(String(pyOut.dispatch_msg || '')), JSON.stringify(pyOut.dispatch_msg))
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((f) => console.log('  · ' + f))
}
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
