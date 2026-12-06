#!/usr/bin/env node
/**
 * agent 上下文包测试（2026-10-22 · 出单卡“规划上下文包 b 版核对补齐”的落地物）
 *
 * 这个东西的**唯一职责**是把散在六处的现状拼成一段能直接粘给 agent 的 Markdown，
 * 不评价不建议。所以断言只盯两件事：
 *
 *   ★ 拼进来的东西**必须是真身原文**（契约多行块、三字段、有效决策、未完成卡、日志），
 *     不许摘要、不许改写 —— 拼错了 agent 会照着错的干；
 *   ★ 缺什么**必须说出来**（missing + 正文里那句“还没有立项契约”）——
 *     "没写"和"写了但空"对 agent 是两回事，静默省略等于告诉它"这项目没这规矩"。
 */
const fs = require('fs')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')

const TMP = mkTmp('ctxpack-e2e-')
const DATA = path.join(TMP, 'data')
const USERDATA = path.join(TMP, 'userdata')
const repoFull = path.join(TMP, 'repoFull')
const repoBare = path.join(TMP, 'repoBare')
process.env.FC_TEST_USERDATA = USERDATA
for (const d of [DATA, USERDATA, repoFull, repoBare]) fs.mkdirSync(d, { recursive: true })
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
fs.mkdirSync(path.join(DATA, 'docs', '执行日志'), { recursive: true })
fs.mkdirSync(path.join(DATA, 'policies'), { recursive: true })
fs.mkdirSync(path.join(DATA, 'memory', 'claims'), { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

// ── 夹具 ────────────────────────────────────────────────────────────────
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members: []',
  'projects:',
  '  - id: full',
  '    name: 齐全项目',
  `    repo: ${repoFull.replace(/\\/g, '/')}`,
  '    状态: 活跃开发中（夹具）',
  '    路线图: 跑通第一单',
  '    说明: 欠着：①甲欠账 ②乙欠账',
  '  - id: bare',
  '    name: 光板项目',
  `    repo: ${repoBare.replace(/\\/g, '/')}`,
  '    状态: ""',
  'released: []',
  '',
].join('\n'), 'utf-8')

// 契约：故意用“多行 + Markdown 表格”的写法，验"原文成块"而不是被塞进一行列表
fs.writeFileSync(path.join(repoFull, '立项契约.md'), [
  '# 立项契约 · 齐全项目',
  '',
  '## ① 终态形态',
  '桌面端为主产品。',
  '',
  '## ② 验收线',
  '一屏可见。',
  '',
  '## ③ 不要什么',
  '- 不做重型表单',
  '- 不做表单式录入',
  '',
  '## ④ 选型定死',
  '| 项 | 定死为 |',
  '|---|---|',
  '| 运行环境 | Windows 11 |',
  '',
].join('\n'), 'utf-8')

// 方针（格式是 `## 分节`，不是 kv —— policies.getPolicy 用 section('使命') 抓）
fs.writeFileSync(path.join(DATA, 'policies', 'full.md'), [
  '# 方针 · 齐全项目',
  '',
  '更新: 2026-10-22',
  '',
  '## 使命',
  '让项目状态有地方挂',
  '',
  '## 当前目标',
  '一屏看完',
  '',
  '## 应用场景',
  '桌面端重度使用',
  '',
  '## 方针边界',
  '不乱改用户数据',
  '',
  '## 结构地图',
  '',
  '> 最后核实：2026-10-22',
  '',
  '- 模块清单：core / cli',
  '',
].join('\n'), 'utf-8')

// 决策：1 条本项目有效 / 1 条已撤销（不该出现）/ 1 条全局有效（该出现）
// ⚠ 文件在 task-data/decisions.md，格式是 `## D-00x 内容` + `- 键: 值`（不是 Markdown 表格）
fs.writeFileSync(path.join(DATA, 'task-data', 'decisions.md'), [
  '# 决策记录（决策卡）',
  '',
  '## D-001 本项目：走 BYOK 自填端点',
  '- 日期: 2026-10-20',
  '- 状态: 有效',
  '- 项目: full',
  '- 出处: 群聊拍板',
  '',
  '## D-002 这条已经撤了不该出现',
  '- 日期: 2026-10-19',
  '- 状态: 已撤销',
  '- 项目: full',
  '- 出处: 群聊',
  '',
  '## D-003 全局：不连默认端点',
  '- 日期: 2026-10-18',
  '- 状态: 有效',
  '- 出处: 群聊',
  '',
  // 2026-11-23 补的三条：归属三种写法 —— 这是"决策形同虚设"最直接的一环
  // （写「全局」的决策老口径对任何项目都不算数：既不等于空串，也不等于任何 pid）
  '## D-004 写「全局」的全局规矩',
  '- 日期: 2026-10-17',
  '- 状态: 有效',
  '- 项目: 全局',
  '- 出处: 亲口',
  '',
  '## D-005 写中文名的（注册表 full 的 name 是「齐全项目」）',
  '- 日期: 2026-10-16',
  '- 状态: 有效',
  '- 项目: 齐全项目',
  '- 出处: 亲口',
  '',
  '## D-006 认不出的归属：不许算给任何项目',
  '- 日期: 2026-10-15',
  '- 状态: 有效',
  '- 项目: 已注销的项目',
  '- 出处: 亲口',
  '',
  // 生效范围写在内容末尾（问卷落卡的老写法）→ 读时可剥，且带上范围标注
  '## D-007 范围写在标题里的老卡 生效范围：全局',
  '- 日期: 2026-10-14',
  '- 状态: 有效',
  '- 项目: full',
  '- 出处: 问卷',
  '',
].join('\n'), 'utf-8')

// 项目记忆（2026-12-06 · P25）：本项目 1 条 + 别的项目 1 条（后者不许混进来）
fs.writeFileSync(path.join(DATA, 'memory', 'claims', 'mem-ctx-1.md'), [
  '---',
  'id: mem-ctx-1',
  '类型: 教训',
  '项目: full',
  '状态: 有效',
  '可信度: 0.8',
  '重要度: 4',
  '时间: 2026-12-01T10:00:00+08:00',
  '标签: []',
  '---',
  '',
  '## 记忆',
  '',
  '派单前先读契约，别照着印象改。',
  '',
  '## 证据',
  '',
  '测试夹具。',
  '',
].join('\n'), 'utf-8')
fs.writeFileSync(path.join(DATA, 'memory', 'claims', 'mem-ctx-other.md'), [
  '---',
  'id: mem-ctx-other',
  '类型: 教训',
  '项目: other',
  '状态: 有效',
  '可信度: 0.8',
  '重要度: 4',
  '时间: 2026-12-01T10:00:00+08:00',
  '标签: []',
  '---',
  '',
  '## 记忆',
  '',
  '别的项目的坑，不该出现在齐全项目的包里。',
  '',
  '## 证据',
  '',
  '测试夹具。',
  '',
].join('\n'), 'utf-8')

const mkTask = (id, title, project, status, prio, plan) => [
  '---', `id: ${id}`, `标题: ${title}`, `项目: [${project}]`, `状态: ${status}`,
  `优先级: ${prio}`, '创建: 1791000000', '更新: 1791000000', '来源: human',
  '指派: hermes', '验收: 暮雨', '阻塞: []',
  '---', '## 方案', plan || '- [ ] 做点事', '', '## 结果记录', '',
].join('\n')
fs.writeFileSync(path.join(DATA, 'task-data', 't-hi.md'), mkTask('t-hi', '高优先级的活', 'full', '待办', '高', '- [ ] 先改 core.py 的解析入口'), 'utf-8')
fs.writeFileSync(path.join(DATA, 'task-data', 't-low.md'), mkTask('t-low', '低优先级的活', 'full', '待办', '低'), 'utf-8')
fs.writeFileSync(path.join(DATA, 'task-data', 't-done.md'), mkTask('t-done', '已经做完的活', 'full', '完成', '中'), 'utf-8')

fs.writeFileSync(path.join(DATA, 'docs', '执行日志', 'log_1.md'), [
  '---', 'type: execution-log', 'id: log_1', 'project: full',
  'title: 今天把解析入口理了一遍', 'status: completed',
  "created: '2026-10-21T02:00:00.000Z'", 'tags: []', 'tasks: []', '---', '正文不重要。', '',
].join('\n'), 'utf-8')

// ── 加载产物 ────────────────────────────────────────────────────────────
const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(DATA)
const cp = require(path.join(DIST, 'services', 'contextPack.js'))

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}

console.log('---- 1. 齐全项目：六处来源一处不漏 ----')
const full = cp.buildContextPack('full')
check('生成成功', full.ok, full.error)
const t = String(full.text || '')
check('★ 七个小节都在（边界/状态/方针/决策/未完成卡/日志/硬约束）',
  ['## 1. 这个项目的边界', '## 2. 现在的状态', '## 3. 方针', '## 4. 已经拍板的事',
   '## 5. 还没做完的卡', '## 6. 最近做了什么', '## 7. 干活时的硬约束'].every((k) => t.indexOf(k) >= 0),
  t.slice(0, 80))
check('★ 契约四字段是**原文**（不是摘要）',
  t.indexOf('桌面端为主产品。') >= 0 && t.indexOf('一屏可见。') >= 0
  && t.indexOf('不做表单式录入') >= 0 && t.indexOf('| 运行环境 | Windows 11 |') >= 0)
check('★ 多行契约块没被塞进一行列表（表格能原样渲染）',
  t.indexOf('\n| 项 | 定死为 |') >= 0, '')
check('★ 登记表三字段原值都在',
  t.indexOf('活跃开发中（夹具）') >= 0 && t.indexOf('跑通第一单') >= 0 && t.indexOf('①甲欠账') >= 0)
check('★ 方针四字段 + 结构地图都在',
  t.indexOf('让项目状态有地方挂') >= 0 && t.indexOf('不乱改用户数据') >= 0 && t.indexOf('模块清单：core / cli') >= 0)
check('★ 没缺项时 missing 为空', Array.isArray(full.missing) && full.missing.length === 0, JSON.stringify(full.missing))

console.log('\n---- 2. 决策只列“有效”，且带出处 ----')
check('★★ 有效决策在（本条目的）', t.indexOf('走 BYOK 自填端点') >= 0)
check('★★ 全局有效决策也在（项目为空的那些对谁都算）', t.indexOf('不连默认端点') >= 0)
check('★★ 已撤销的**不许**出现（否则 agent 会把撤销过的当现行规矩）',
  t.indexOf('这条已经撤了') < 0)
check('  带出处（能追到是谁拍的板）', t.indexOf('出处：群聊拍板') >= 0)

console.log('\n---- 2b. 决策归属三种写法（2026-11-23 修的真 bug）----')
// 老口径是 `!项目 || 项目 === pid`：写「全局」的对任何项目都不算数
check('★★ 写 `- 项目: 全局` 的决策要算数（老口径把它当成"某个叫全局的项目"）',
  t.indexOf('写「全局」的全局规矩') >= 0,
  '老口径下这条对任何项目都查不到')
check('★★ 写中文名的（`齐全项目`）要能按 id `full` 查到（等价于真数据里 `方寸` vs `fangcun-base`）',
  t.indexOf('写中文名的') >= 0)
check('★★ 认不出的归属**不许**算给本项目（猜错比查不到坏得多）',
  t.indexOf('认不出的归属') < 0)
check('★ 全局决策**不是**"项目字段为空"才算：`项目: 全局` 与空串都算',
  t.indexOf('不连默认端点') >= 0 && t.indexOf('写「全局」的全局规矩') >= 0)

console.log('\n---- 2c. 生效范围：读时摘成独立字段，正文里不再挂尾巴 ----')
check('★★ `生效范围：X` 从内容里摘掉（老卡 102/155 条把它拼在标题里）',
  t.indexOf('范围写在标题里的老卡 生效范围') < 0,
  '内容里还留着范围尾巴')
check('★ 内容本体仍在（摘范围不许把内容摘没了）', t.indexOf('范围写在标题里的老卡') >= 0)
check('★ 非「本卷」的范围要标出来（满屏「本卷」等于没信息）',
  t.indexOf('〔全局〕范围写在标题里的老卡') >= 0,
  '应渲染成 - 2026-10-14 · 〔全局〕范围写在标题里的老卡')

console.log('\n---- 2d. 项目记忆（2026-12-06 · P25）----')
check('★★ 本项目记忆 claim + mem- id 进包', t.includes('派单前先读契约') && t.includes('mem-ctx-1'), t.slice(0, 200))
check('★★ 别的项目的记忆**不许**混进来', !t.includes('别的项目的坑'), 'others leaked')
check('★ 记忆节标题明说“这个项目专属；不是全局核心”', t.includes('项目记忆（这个项目专属'))

console.log('\n---- 3. 未完成卡：按优先级、排除已完成、带方案第一条 ----')
const iHi = t.indexOf('高优先级的活')
const iLow = t.indexOf('低优先级的活')
check('★ 未完成卡都在', iHi > 0 && iLow > 0)
check('★ 按优先级排（高在前）', iHi > 0 && iLow > 0 && iHi < iLow, `hi=${iHi} low=${iLow}`)
check('★ 已完成的卡不进第 5 节', t.indexOf('已经做完的活') < 0)
check('  带方案第一条（agent 知道从哪下手）', t.indexOf('先改 core.py 的解析入口') >= 0)
check('  卡片数从真身算（2 张未完成）', String(full.counts.tasks) === '2', JSON.stringify(full.counts))

console.log('\n---- 4. 日志：在、带日期 ----')
check('★ 最近日志在', t.indexOf('今天把解析入口理了一遍') >= 0)
check('  带日期', /- 2026-10-21 · 今天把解析入口理了一遍/.test(t), '')

console.log('\n---- 5. 缺什么必须说出来（不许静默省略） ----')
const bare = cp.buildContextPack('bare')
const bt = String(bare.text || '')
check('光板项目也能生成（不是报错）', bare.ok, bare.error)
check('★★ missing 逐项列出缺什么',
  Array.isArray(bare.missing) && bare.missing.indexOf('立项契约') >= 0
  && bare.missing.indexOf('方针') >= 0 && bare.missing.indexOf('未完成任务卡') >= 0
  && bare.missing.indexOf('执行日志') >= 0,
  JSON.stringify(bare.missing))
// ⚠ “有效决策卡”不该在 missing 里：那条全局决策（项目为空）对每个项目都算数。
//   这条同时钉住了"全局决策不能因为项目不匹配就被丢掉"。
check('★ 全局决策仍算数 → 光板项目不缺“有效决策卡”',
  bare.missing.indexOf('有效决策卡') < 0 && bt.indexOf('不连默认端点') >= 0,
  JSON.stringify(bare.missing))
check('★★ 正文里明说“还没有立项契约”（不是空着不提）',
  bt.indexOf('还没有立项契约') >= 0, bt.slice(0, 100))
check('★ 没填的字段写“（未填）”', bt.indexOf('（未填）') >= 0)
check('★ 结尾有一句“缺不等于没有”的警告', bt.indexOf('缺不等于没有') >= 0)
check('★ 缺项时 counts 能看出这是空包',
  bare.counts && bare.counts.tasks === 0 && bare.counts.logs === 0, JSON.stringify(bare.counts))
check('★★ 无记忆项目写「无相关记忆（不是读不到）」',
  bt.indexOf('无相关记忆（不是读不到）') >= 0, bt.slice(0, 120))

// 读失败 ≠ 无记忆（P25）：把 memoryBriefing 临时替换成抛错，包必须写「读不到」。
{
  const memSvc = require(path.join(DIST, 'services', 'memory.js'))
  const orig = memSvc.memoryBriefing
  memSvc.memoryBriefing = () => { throw new Error('boom') }
  const failedPack = cp.buildContextPack('full')
  memSvc.memoryBriefing = orig
  const ft = String(failedPack.text || '')
  check('★★ 记忆读失败 → 「读不到项目记忆」（不是「无相关记忆」）',
    ft.indexOf('读不到项目记忆') >= 0 && ft.indexOf('无相关记忆（不是读不到）') < 0,
    ft.slice(ft.indexOf('6c.'), ft.indexOf('6c.') + 90))
}

console.log('\n---- 6. 边界 ----')
check('空 id → 显式报错', cp.buildContextPack('').ok === false)
check('不存在的项目 → 显式报错', cp.buildContextPack('nope').ok === false)
const limited = cp.buildContextPack('full', { maxTasks: 1 })
const lt = String(limited.text || '')
check('maxTasks 生效（只列 1 张，且说明还有多少）',
  lt.indexOf('高优先级的活') >= 0 && lt.indexOf('低优先级的活') < 0 && lt.indexOf('另有') >= 0,
  '')
check('★ 中文标点 / 表格竖线没被转义或吃掉（原文照搬）', lt.indexOf('| 运行环境 | Windows 11 |') >= 0)

// ── 7. 续作单（2026-12-03 · 暮雨：「派出去本身就是上下文污染」）──────────
//
// 判据不是"变短"（乱删都能变短），是**只带这一步要的东西**：
// ① 开工拷问 + 本卡原文 + 硬约束；② 契约/方针/决策/卡清单/日志一律不出包；
// ③ 没关联卡要**明说**，不许静默；④ 全量单一点没被改坏（上面的 1~6 就是它）。
console.log('\n---- 7. 续作单：只带本卡，不再拖项目全史 ----')
{
  const cont = cp.buildContextPack('full', { mode: 'continuation', taskIds: ['t-hi'] })
  const ct = String(cont.text || '')
  check('续作单生成成功', cont.ok, cont.error)
  check('★ mode 标成 continuation', cont.mode === 'continuation', String(cont.mode))
  check('★★ 带开工拷问（硬闸原样保留）', ct.indexOf('开工拷问') >= 0 && ct.indexOf('完成判据') >= 0)
  check('★★ 本卡在：标题 + id', ct.indexOf('## 本卡') >= 0 && ct.indexOf('高优先级的活') >= 0 && ct.indexOf('t-hi') >= 0)
  check('★★ 本卡的方案原文在（不摘要）', ct.indexOf('先改 core.py 的解析入口') >= 0)
  check('★★ 契约节不在', ct.indexOf('## 1. 这个项目的边界') < 0)
  check('★★ 决策节不在（项目全史不进续作单）', ct.indexOf('## 4. 已经拍板的事') < 0)
  check('★★ 未完成卡清单不在', ct.indexOf('## 5. 还没做完的卡') < 0)
  check('★ 日志清单不在', ct.indexOf('## 6. 最近做了什么') < 0)
  check('★ 硬约束留了"契约原文在哪"的指路（不是删干净让人以为没规矩）',
    ct.indexOf('立项契约.md') >= 0 && ct.indexOf('别以为没有') >= 0)
  check('★★ 比全量包短（同项目同数据）', ct.length < t.length, `${ct.length} vs ${t.length}`)
  check('  没有"另有 N 条"这种截断清单', ct.indexOf('另有') < 0)

  const orphan = cp.buildContextPack('full', { mode: 'continuation', taskIds: [] })
  const ot = String(orphan.text || '')
  check('★★ 没关联卡必须明说（不许静默留空）', ot.indexOf('没有关联任务卡') >= 0)
  check('★★ 没关联卡时指向 fangcun_search，并警告别按旧计划开工',
    ot.indexOf('fangcun_search') >= 0 && ot.indexOf('旧计划') >= 0)
  check('★ 没关联卡记进 missing（缺了什么要能一眼看到）',
    Array.isArray(orphan.missing) && orphan.missing.indexOf('日志关联的任务卡') >= 0)

  // 2026-12-03：实测那条日志 `tasks: []`，但正文里写着「卡：`界面规范（A+C）+ 深色模式前置`」——
  // 日志没关联任务时按卡名找一次，**只在唯一命中时认**（重名不许替它选）。
  const byTitle = cp.buildContextPack('full', { mode: 'continuation', cardTitleHint: '高优先级的活' })
  const bt2 = String(byTitle.text || '')
  check('★★ 日志没关联任务时，按正文卡名唯一命中 → 把卡带上（否则 agent 还得自己搜）',
    bt2.indexOf('t-hi') >= 0 && bt2.indexOf('按日志正文里写的卡名') >= 0, bt2.slice(0, 120))
  check('★ 卡名对不上时不许猜（回落"没关联卡"）',
    String(cp.buildContextPack('full', { mode: 'continuation', cardTitleHint: '不存在的卡名' }).text || '')
      .indexOf('没有关联任务卡') >= 0)
}

console.log('\n---- 8. 登记表：新鲜度写在标题上、别打双标签 ----')
check('★★ §2 标题写明没有最后核实日期 / 可能过期（实测同一屏有两条互相打架的账）',
  t.indexOf('没有最后核实日期') >= 0 && t.indexOf('可能过期') >= 0)
check('★ 「欠着：欠着：」不许双标签（登记表值本身带「欠着：」）',
  t.indexOf('欠着：欠着') < 0 && t.indexOf('①甲欠账') >= 0)

console.log(`\n==== ${PASS} 通过 / ${FAILS.length} 失败 ====`)
if (FAILS.length) { FAILS.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1) }
