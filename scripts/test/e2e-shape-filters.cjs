#!/usr/bin/env node
/**
 * 筹划记录列表的筛选 / 查找 / 排序（2026-12-26）。
 *
 * 跑法：node scripts/test/e2e-shape-filters.cjs（先 cd desktop && npm run build）
 * 纯逻辑在 desktop/src/shared/shapeFilters.ts；界面（ShapeView.vue）与这里共用同一份。
 */
const path = require('path')

const ROOT = path.resolve(__dirname, '../..')
const mod = require(path.join(ROOT, 'desktop', 'dist', 'shared', 'shapeFilters.js'))

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
}

const base = {
  rounds: 0, open: 0, hasDoc: false, hasSheet: false,
}
const list = [
  {
    ...base, id: 'sh-a', title: '施工调度小工具', idea: '做一个施工进度一屏看',
    status: 'dispatched', project: 'fangcun-base',
    createdAt: '2026-12-22T01:00:00.000Z', updatedAt: '2026-12-22T03:00:00.000Z',
  },
  {
    ...base, id: 'sh-b', title: '给管理台加个导出', idea: '按项目导出进度',
    status: 'talking', project: '',
    createdAt: '2026-12-22T02:00:00.000Z', updatedAt: '2026-12-22T02:00:00.000Z',
  },
  {
    ...base, id: 'sh-c', title: 'Alpha 导入器', idea: '导入 Excel 到看板',
    status: 'ready', project: 'demo',
    createdAt: '2026-12-23T04:00:00.000Z', updatedAt: '2026-12-23T05:00:00.000Z',
  },
]
const labels = { 'fangcun-base': '方寸', demo: '演示项目' }
const labelOf = (id) => labels[id] || id
const ids = (rows) => rows.map((r) => r.id).join(',')
const f = (patch) => mod.filterShapeSummaries(list, patch, { labelOf })

console.log('== 筹划记录筛选 / 查找 / 排序 ==')

// 1. 项目选项
{
  const opts = mod.shapeProjectOptions(list, labelOf)
  check('项目选项列出出现过的项目并带条数，未挂项目排最后',
    opts.length === 3 && opts[0].label === '方寸' && opts[0].count === 1
      && opts.some((o) => o.value === 'demo' && o.label === '演示项目')
      && opts[opts.length - 1].value === '__none__' && opts[opts.length - 1].label === '未挂项目' && opts[opts.length - 1].count === 1,
    JSON.stringify(opts))
  check('项目选项按名称排序（方寸 / 演示项目；未挂项目殿后）', opts[0].label === '方寸', JSON.stringify(opts.map((o) => o.label)))
  check('没有未挂项目时不造“未挂项目”选项',
    mod.shapeProjectOptions([list[0]], labelOf).every((o) => o.value !== '__none__'))
}

// 2. 默认排序：最近更新在前
{
  check('默认排序 = 最近更新在前（C / A / B）', ids(f([])) === 'sh-c,sh-a,sh-b', ids(f([])))
  check('最早更新在前（B / A / C）', ids(f({ sort: 'updated-asc' })) === 'sh-b,sh-a,sh-c', ids(f({ sort: 'updated-asc' })))
  check('按状态分组（已发起 → 待你签收 → 已派单）',
    ids(f({ sort: 'status' })) === 'sh-b,sh-c,sh-a', ids(f({ sort: 'status' })))
  const titleSorted = f({ sort: 'title-asc' })
  {
    const got = titleSorted.map((r) => r.title)
    const want = list.map((r) => r.title).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'))
    check('按标题排序：与 localeCompare(zh-Hans-CN) 的次序一致', got.join('|') === want.join('|'), got.join('|') + ' vs ' + want.join('|'))
  }
}

// 3. 状态 / 项目筛选
{
  check('状态筛选：已派单 → 只留 A', ids(f({ status: 'dispatched' })) === 'sh-a', ids(f({ status: 'dispatched' })))
  check('状态筛选：已发起 → 只留 B', ids(f({ status: 'talking' })) === 'sh-b', ids(f({ status: 'talking' })))
  check('状态筛选：未知状态 → 空（不偷偷落回全部）', f({ status: 'nope' }).length === 0)
  check('项目筛选：方寸 → 只留 A', ids(f({ project: 'fangcun-base' })) === 'sh-a', ids(f({ project: 'fangcun-base' })))
  check('项目筛选：未挂项目 → 只留 B', ids(f({ project: '__none__' })) === 'sh-b', ids(f({ project: '__none__' })))
  check('项目筛选：演示项目 → 只留 C', ids(f({ project: 'demo' })) === 'sh-c', ids(f({ project: 'demo' })))
}

// 4. 搜索：标题 / 想法 / 项目名 / 状态 / ID，多词 AND
{
  check('搜标题：“导出” → B', ids(f({ query: '导出' })) === 'sh-b', ids(f({ query: '导出' })))
  check('搜想法：“一屏看” → A', ids(f({ query: '一屏看' })) === 'sh-a', ids(f({ query: '一屏看' })))
  check('搜项目名（不是 id）：“方寸” → A', ids(f({ query: '方寸' })) === 'sh-a', ids(f({ query: '方寸' })))
  check('搜状态文案：“待你签收” → C', ids(f({ query: '待你签收' })) === 'sh-c', ids(f({ query: '待你签收' })))
  check('搜 ID（大小写不敏感）：sh-c → C', ids(f({ query: 'SH-C' })) === 'sh-c', ids(f({ query: 'SH-C' })))
  check('多个词按 AND：“施工 进度” → A', ids(f({ query: '施工 进度' })) === 'sh-a', ids(f({ query: '施工 进度' })))
  check('搜不到 → 空', f({ query: '根本不存在的东西' }).length === 0)
  check('搜索 + 筛选组合：进度 + 已派单 → A', ids(f({ query: '进度', status: 'dispatched' })) === 'sh-a')
  check('搜索 + 筛选组合：导出 + 演示项目 → 空', f({ query: '导出', project: 'demo' }).length === 0)
}

// 5. 纯函数不改输入；空值回落全部
{
  const before = ids(list)
  f({ query: '导出', sort: 'title-asc' })
  check('筛选 / 排序不修改传入列表', ids(list) === before, before + ' vs ' + ids(list))
  check('不传筛选条件 → 返回全部（只按默认排序）', f({}).length === 3)
  check('isActiveShapeFilter：空条件 / 只改排序都不算筛选', mod.isActiveShapeFilter({ sort: 'title-asc' }) === false)
  check('isActiveShapeFilter：搜索 / 状态 / 项目任一有值都算筛选',
    mod.isActiveShapeFilter({ query: 'x' }) && mod.isActiveShapeFilter({ status: 'ready' })
      && mod.isActiveShapeFilter({ project: 'demo' }))
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) {
  console.log('失败项：')
  for (const x of failures) console.log('  - ' + x)
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
