/**
 * 回收站筛选（2026-11-29）· 口径守卫
 *
 * 由来：暮雨「回收站好像把各种东西混在一起，能不能按看板、日志等进行区分和筛选？」
 * 实测 .trash 里 144 个文件全是任务卡 —— 混的是**项目**和**原状态**，不是类型。
 *
 * 这里只钉纯逻辑（`shared/trashFilter.ts`）：
 *   ① 项目/状态是精确匹配，不是包含；
 *   ② 关键词仍认 id / 标题 / 文件名 三个字段；
 *   ③ 三个条件**同时生效**（不是后一个覆盖前一个）；
 *   ④ 空条件 = 全量（不能把"没筛"当成"筛掉一切"）；
 *   ⑤ 不改传入数组（下拉选项要用原数组算，改脏了选项就少了）；
 *   ⑥ 下拉只列真的存在的取值，不编「全部/其他」这种假选项。
 *
 * 运行：node scripts/test/e2e-trash-filter.cjs（先 npm run build）
 */
const path = require('path')
const fs = require('fs')

const REPO = path.resolve(__dirname, '..', '..')
const MOD = path.join(REPO, 'desktop', 'dist', 'shared', 'trashFilter.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 回收站筛选 · 口径 ==')
check('★★ 编译产物在（先跑 npm run build）', fs.existsSync(MOD), MOD)
if (!fs.existsSync(MOD)) { console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1) }

const { filterTrash, distinctValues } = require(MOD)

const items = [
  { name: 'a.md', id: 'task-1', title: '方寸的卡', project: 'fangcun-base', status: '完成' },
  { name: 'b.md', id: 'task-2', title: '司天的卡', project: 'sitian', status: '完成' },
  { name: 'c.md', id: 'task-3', title: '方寸的旧卡', project: 'fangcun-base', status: '待办' },
  { name: 'd.md', id: 'task-4', title: '', project: '', status: '' },
]
const names = (rows) => rows.map((x) => x.name).join(',')

check('★ 不筛 = 全量', filterTrash(items).length === 4, names(filterTrash(items)))
check('★★ 按项目筛是**精确**匹配（不是包含）',
  names(filterTrash(items, { project: 'sitian' })) === 'b.md', names(filterTrash(items, { project: 'sitian' })))
check('★★ 按原状态筛（完成 2 张）',
  names(filterTrash(items, { status: '完成' })) === 'a.md,b.md')
check('★★ 三个条件同时生效（项目+状态）',
  names(filterTrash(items, { project: 'fangcun-base', status: '待办' })) === 'c.md')
check('★★ 关键词仍认 id / 标题 / 文件名',
  names(filterTrash(items, { q: 'task-2' })) === 'b.md'
  && names(filterTrash(items, { q: '旧卡' })) === 'c.md'
  && names(filterTrash(items, { q: 'c.md' })) === 'c.md')
check('★★ 关键词 + 项目同时生效',
  names(filterTrash(items, { q: '的卡', project: 'sitian' })) === 'b.md', names(filterTrash(items, { q: '的卡', project: 'sitian' })))
check('★★ 空条件字符串 = 不筛（不是"筛掉一切"）',
  filterTrash(items, { q: '', project: '', status: '' }).length === 4)
check('★★ 筛不到 = 空数组（不是退回全量）',
  filterTrash(items, { project: '不存在' }).length === 0)
{
  const before = JSON.stringify(items)
  filterTrash(items, { project: 'sitian' })
  check('★★ 不改传入数组（下拉选项要用原数组算）', JSON.stringify(items) === before)
  check('★★ 不改元素（纯函数）', items[0].project === 'fangcun-base')
}
check('★★ 下拉只列真的存在的取值，去空去重并排序',
  distinctValues(items, 'project').join(',') === 'fangcun-base,sitian',
  distinctValues(items, 'project').join(','))
check('★ 状态取值也是去空去重（不编「全部」这种假选项）',
  distinctValues(items, 'status').length === 2
  && distinctValues(items, 'status').includes('完成')
  && distinctValues(items, 'status').includes('待办'),
  distinctValues(items, 'status').join(','))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
