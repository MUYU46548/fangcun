/**
 * 看板分组纯逻辑测试（2026-09-25 用户反馈“像没有尽头的单子”）
 *
 * 为什么单独测：分组标题显示内部 id（fangcun-base）、跨项目计数错、未归属任务丢分组 ——
 * 这些在界面上都只表现为“看起来乱”，肉眼看不出对错。grouping.ts 不依赖 Vue/DOM，
 * 所以能用 tsc 编出来直接在 Node 里断言（同 calendar.ts 的路子）。
 *
 * 运行：node scripts/test/e2e-grouping.cjs
 */
const path = require('path')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const fs = require('fs')
const os = require('os')
const { execFileSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const DESKTOP = path.join(ROOT, 'desktop')
const SRC = path.join(DESKTOP, 'src', 'shared', 'grouping.ts')
const OUT = mkTmpPath('fc-grp-')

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
  const js = path.join(OUT, 'grouping.js')
  if (!fs.existsSync(js)) throw new Error('编译产物不存在: ' + js)
  return require(js)
}

function main() {
  const g = compile()

  // ── A. firstProject：项目字段可能是数组（多归属）────────────────────
  check('A1 数组取第一个', g.firstProject(['fangcun-base', 'other']) === 'fangcun-base')
  check('A2 字符串原样', g.firstProject('sitian') === 'sitian')
  check('A3 null/undefined → 空串', g.firstProject(null) === '' && g.firstProject(undefined) === '')
  check('A4 空数组 → 空串', g.firstProject([]) === '')

  // ── B. 分组与计数 ───────────────────────────────────────────────────
  const tasks = [
    { id: 'a1', project: 'fangcun-base' },
    { id: 'a2', project: ['fangcun-base'] },
    { id: 'a3', project: 'fangcun-base' },
    { id: 'b1', project: 'sitian' },
    { id: 'n1' },
    { id: 'n2', project: '' },
  ]
  const names = { 'fangcun-base': '方寸', sitian: '司天' }
  const nameOf = (id) => names[id]
  const groups = g.buildProjectGroups(tasks, nameOf)

  const byKey = Object.fromEntries(groups.map(x => [x.key, x]))
  check('B1 分组数正确（2 个项目 + 未归属）', groups.length === 3, JSON.stringify(groups.map(x => x.key)))
  check('B2 计数正确', byKey['fangcun-base'].tasks.length === 3 && byKey['sitian'].tasks.length === 1,
    JSON.stringify(groups.map(x => [x.key, x.tasks.length])))
  check('B3 标签解析成项目名（不是内部 id）', byKey['fangcun-base'].label === '方寸', byKey['fangcun-base'].label)
  check('B4 未归属任务进同一个桶', byKey['__none__'] && byKey['__none__'].tasks.length === 2,
    JSON.stringify(byKey['__none__'] && byKey['__none__'].tasks.length))
  check('B5 未归属桶有可读标签', byKey['__none__'].label === '未归属', byKey['__none__'].label)
  check('B6 任务多的组在前', groups[0].key === 'fangcun-base', JSON.stringify(groups.map(x => x.key)))
  check('B7 不丢任务（总数守恒）', groups.reduce((s, x) => s + x.tasks.length, 0) === tasks.length)

  // ── C. 名字解析的健壮性 ─────────────────────────────────────────────
  const noName = g.buildProjectGroups([{ id: 'x', project: 'unknown-proj' }], () => '')
  check('C1 查不到名字 → 回退显示 id（不留空标题）', noName[0].label === 'unknown-proj', noName[0].label)
  const throwingName = g.buildProjectGroups([{ id: 'x', project: 'p1' }], () => { throw new Error('boom') })
  check('C2 nameOf 抛异常 → 回退 id，不把整块板子拖崩', throwingName[0].label === 'p1', throwingName[0].label)
  check('C3 空列表 → 空分组数组', g.buildProjectGroups([], nameOf).length === 0)
  const custom = g.buildProjectGroups([{ id: 'x' }], nameOf, '无项目')
  check('C4 未归属标签可定制', custom[0].label === '无项目', custom[0].label)

  // ── D. 折叠状态 ─────────────────────────────────────────────────────
  let keys = []
  keys = g.toggleCollapsed(keys, 'fangcun-base')
  check('D1 折叠后含该键', g.isCollapsed(keys, 'fangcun-base') === true)
  keys = g.toggleCollapsed(keys, 'sitian')
  check('D2 可同时折叠多个', g.isCollapsed(keys, 'sitian') === true && keys.length === 2)
  keys = g.toggleCollapsed(keys, 'fangcun-base')
  check('D3 再点一次 = 展开', g.isCollapsed(keys, 'fangcun-base') === false && keys.length === 1)
  check('D4 返回新数组（不原地改，Vue 才能感知）', (() => {
    const before = ['a']
    const after = g.toggleCollapsed(before, 'b')
    return before.length === 1 && after.length === 2
  })())
  const pruned = g.pruneCollapsed(['sitian', '已删除的项目'], ['sitian'])
  check('D5 陈旧分组键被清理（不留幽灵折叠）', pruned.length === 1 && pruned[0] === 'sitian', JSON.stringify(pruned))

  // ── E. 看板列（2026-10-30 · 拆分第二批第一刀）────────────────────────
  const boardTasks = [
    { id: 's1', status: '待办', priority: 'high', project: 'fangcun-base' },
    { id: 's2', status: '待办', priority: '中', project: 'sitian' },
    { id: 's3', status: '进行中', priority: '', project: '' },
    { id: 's4', status: '历史拼写', priority: '低', project: 'fangcun-base' },
  ]
  const statusCols = g.buildBoardColumns(boardTasks, 'status', {
    statuses: ['草稿', '待办', '进行中', '完成'], priorities: ['高', '中', '低'],
  })
  check('E1 status 分组保留空列（用户看得见"这列现在是 0"）',
    statusCols.length === 5 && statusCols[0].key === '草稿' && statusCols[0].tasks.length === 0,
    JSON.stringify(statusCols.map(c => [c.key, c.tasks.length])))
  check('E2 status 分组不丢未知状态（追加在末尾，不静默吞掉）',
    statusCols[4].key === '历史拼写' && statusCols[4].tasks.length === 1,
    JSON.stringify(statusCols.map(c => c.key)))
  const prioCols = g.buildBoardColumns(boardTasks, 'priority', {
    statuses: [], priorities: ['高', '中', '低'],
  })
  check('E3 priority 分组固定三列，中文/英文优先级都归到同一档',
    prioCols.length === 3 && prioCols[0].key === '高' && prioCols[0].tasks.length === 1 &&
    prioCols[1].tasks.length === 2, JSON.stringify(prioCols.map(c => [c.key, c.tasks.length])))
  const projCols = g.buildBoardColumns(boardTasks, 'project', { statuses: [], priorities: [], nameOf })
  check('E4 project 分组复用 buildProjectGroups（项目名解析 + 未归属桶）',
    projCols.some(c => c.key === 'fangcun-base' && c.label === '方寸') &&
    projCols.some(c => c.key === '__none__'), JSON.stringify(projCols.map(c => [c.key, c.label])))

  // ── F. 接线（源码断言，防漂移）─────────────────────────────────────
  const vue = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'App.vue'), 'utf8')
  // 2026-10-31：看板模板已搬进 views/BoardView.vue（三摆法整体搬出）。F4–F6 问的是**模板**
  // 还接不接折叠逻辑 —— 跟着模板走，不是放宽：状态与函数仍在 App，模板在 BoardView。
  const boardVue = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'views', 'BoardView.vue'), 'utf8')
  check('F1 App.vue 引用了 composables/useBoardColumns', /from '\.\/composables\/useBoardColumns'/.test(vue))
  // 2026-11-24（K2 第八个状态）：列产出现在叫 `columnsRaw`，外面包一层「已取消默认隐藏」的过滤，
  // 再以 `columns` 暴露给模板。判据跟着改成**两件事都成立**：
  //   ① 列派生仍走 useBoardColumns（不是回退到手写三分支）；
  //   ② 过滤之后的 `columns` 确实是喂给模板的那一份（否则隐藏开关形同虚设）。
  check('F2 列派生走 useBoardColumns（不再在 App 里手写三分支）',
    /useBoardColumns\(\{/.test(vue) && !/const cols: Record<string, Task\[\]> = \{\}/.test(vue))
  check('F2b 「已取消」列默认隐藏的过滤真的接在 columns 上（不是只算不用）',
    /const columns = computed\(\(\) => \(/.test(vue) && /columnsRaw\.value\.filter/.test(vue), '')
  check('F3 有项目名解析函数', /function projectNameOf\(id: string\)/.test(vue))
  // 2026-12-30（用户）：批量多选时整条状态栏可点 = 选/取消整组（不折叠）；非批量模式仍点栏折叠。
  // 三种摆法（列 / 列表 / 卡片墙）都要接上这一套，不许只有一处分叉。
  check('F4 分组标题可点击折叠（批量多选时点整条栏 = 选/取消整组）',
    (boardVue.match(/batchMode && col\.tasks\.length \? toggleGroupSelect\(col\) : toggleGroup\(col\.key\)/g) || []).length >= 3
    && /@click="onGroupHeadBlank\(\$event, col\)"/.test(boardVue),
    'batch-aware clicks=' + (boardVue.match(/toggleGroupSelect\(col\) : toggleGroup\(col\.key\)/g) || []).length)
  check('F5 折叠时卡片隐藏', /v-show="!groupCollapsed\(col\.key\)"/.test(boardVue))
  const boardCss = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'styles', 'app.css'), 'utf8')
  check('F6 折叠列有独立样式类', /'collapsed-col': groupCollapsed\(col\.key\)/.test(boardVue) && /\.col\.collapsed-col \{/.test(boardCss))
  // 2026-09-28 用户第 3 条把“折叠全部 / 展开”两个并排按钮（必有一个无效）改成**单按钮开关**，
  // 断言还钉在老的 setAllCollapsed(true/false) 上 → 一直红着（本机跑不到这套，直到今天才被跑出来）。
  check('F7 有一键折叠/展开（已是单按钮开关 toggleAllCollapsed）',
    /function toggleAllCollapsed\(/.test(vue) && /toggleAllCollapsed\(\)/.test(vue) &&
    /折叠全部/.test(vue) && /展开全部/.test(vue))
  check('F8 折叠状态与分组方式持久化到 prefs', /saveUiPref\('fc_collapsed_groups'/.test(vue) && /saveUiPref\('fc_board_group_mode'/.test(vue))
  check('F9 启动时与真身对齐', /syncBoardPrefs\(\)/.test(vue))

  console.log('─'.repeat(50))
  console.log(`通过 ${pass} / 失败 ${fail}`)
  if (fail) { console.log('失败项：'); for (const f of failures) console.log('  - ' + f); process.exitCode = 1 }
  console.log(`RESULT ${pass} / ${fail}`)
}

try { main() } catch (e) { console.error('测试框架异常：', e); process.exitCode = 1; console.log('RESULT 0 / 1') }
