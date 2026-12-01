#!/usr/bin/env node
/**
 * 方寸自绘架构图 —— 纯逻辑 + 只读扫描断言（2026-10-30，卡 task-20261030-002）
 *
 * 真跑**编译产物**：`dist/main/services/projectArch.js`（扫描）+ `dist/shared/archGraph.js`
 * （图模型）+ `dist/shared/archSvg.js`（SVG / 独立 HTML），数据是临时目录里的**真 TS 项目夹具**。
 *
 * 这里钉的不是"能出图"，而是卡上那三条判据：
 *  ① **不许编模块**：节点只能来自真实存在的目录；连线只能来自真实 import / IPC 计数。
 *  ② **缺什么必须说出来**：空仓库 → 明确列缺项 + ARCH_EMPTY_TEXT，**不许**退化成任务分层图。
 *  ③ **只读**：扫描前后仓库里每个文件的字节数与 mtime 一个不变，也不许多出文件。
 *  ④ 另外：源码守卫（扫描器里不许出现写盘 / 联网 / 模型调用）。
 *
 * 运行：node scripts/test/e2e-project-arch.cjs
 */
const fs = require('fs')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = mkTmp('arch-')
const DATA = path.join(TMP, 'data')
const USERDATA = path.join(TMP, 'userdata')
process.env.FC_TEST_USERDATA = USERDATA
for (const d of [DATA, path.join(DATA, 'task-data'), USERDATA]) fs.mkdirSync(d, { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const SCANNER = path.join(DIST, 'main', 'services', 'projectArch.js')
const GRAPH = path.join(DIST, 'shared', 'archGraph.js')
const SVG = path.join(DIST, 'shared', 'archSvg.js')
const VALIDATE = path.join(DIST, 'shared', 'archValidate.js')
if (![SCANNER, GRAPH, SVG, VALIDATE].every((p) => fs.existsSync(p))) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）')
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const arch = require(SCANNER)
const G = require(GRAPH)
const S = require(SVG)
const V = require(VALIDATE)

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) } else {
    fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
  return !!cond
}
const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf-8')

/** 造一个真项目夹具（TS + preload + renderer + shared，含 IPC 与跨目录 import） */
function makeFixture(name) {
  const root = path.join(TMP, name)
  const w = (rel, text) => {
    const p = path.join(root, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text, 'utf8')
  }
  w('package.json', JSON.stringify({
    name: 'fixture-app', version: '1.2.3', main: 'src/main/index.ts',
    dependencies: { vue: '^3.5.0', electron: '^44.0.0' },
    devDependencies: { typescript: '^5.0.0' },
    scripts: { build: 'tsc' },
  }, null, 2))
  w('src/main/index.ts', [
    "import { helper } from '../shared/util'",
    "import { register } from './ipc'",
    'const server = { listen: (p: number) => p }',
    'server.listen(8753)',
    "ipcMain.handle('arch:get', () => helper())",
    "ipcMain.on('arch:ping', () => {})",
    'register()',
  ].join('\n'))
  w('src/main/ipc.ts', [
    "import { round2 } from '../shared/util'",
    "ipcMain.handle('half', () => round2(1))",
    'export function register() { return true }',
  ].join('\n'))
  w('src/preload/index.ts', [
    "import { contextBridge, ipcRenderer } from 'electron'",
    "contextBridge.exposeInMainWorld('tegula', { get: (id) => ipcRenderer.invoke('arch:get', id) })",
  ].join('\n'))
  w('src/renderer/App.vue', [
    '<script setup lang="ts">',
    "import { helper } from '../shared/util'",
    "const r = await window.tegula.get('x')",
    '</script>',
  ].join('\n'))
  w('src/renderer/components/Card.vue', [
    '<script setup lang="ts">',
    "import { round2 } from '../../shared/util'",
    'const n = round2(2)',
    '</script>',
  ].join('\n'))
  w('src/shared/util.ts', 'export function helper() { return 1 }\nexport function round2(n: number) { return n }\n')
  w('README.md', '# fixture\n')
  return root
}

/** 快照：每个文件的相对路径 + 字节数 + mtime（判断"只读"用） */
function snapshot(root) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        const st = fs.statSync(p)
        out.push(path.relative(root, p).split(path.sep).join('/') + ':' + st.size + ':' + st.mtimeMs)
      }
    }
  }
  walk(root)
  return out.sort().join('|')
}

console.log('== ① 只读扫描：事实来自真文件 ==')
const root = makeFixture('fixture-app')
const before = snapshot(root)
const facts = arch.scanProject(root)
const after = snapshot(root)

check('★★ 扫描前后仓库逐字节不变（大小 + mtime 一个不动）', before === after,
  before === after ? '' : '前后快照不同')
check('★ 没多出文件（扫描不落盘）', fs.readdirSync(root).sort().join(',') === 'README.md,package.json,src',
  fs.readdirSync(root).join(','))
check('读到 package.json 的包名与 main', facts.packageJson && facts.packageJson.name === 'fixture-app' && facts.packageJson.main === 'src/main/index.ts')
check('依赖清单合并 dependencies + devDependencies（3 个）', (facts.packageJson.deps || []).length === 3,
  JSON.stringify(facts.packageJson.deps))
check('识别入口（package.json main 命中 src/main/index.ts）',
  (facts.entries || []).includes('src/main/index.ts'), JSON.stringify(facts.entries))
check('代码目录只来自真实目录（src/main · src/preload · src/renderer · src/shared）', (() => {
  const ids = facts.dirs.map((d) => d.path).sort()
  return ids.join(',') === 'src/main,src/preload,src/renderer,src/shared'
})(), facts.dirs.map((d) => d.path + ':' + d.files).join(' '))
check('文件数是实际数到的（main 2 · renderer 2 · preload 1 · shared 1）', (() => {
  const m = Object.fromEntries(facts.dirs.map((d) => [d.path, d.files]))
  return m['src/main'] === 2 && m['src/renderer'] === 2 && m['src/preload'] === 1 && m['src/shared'] === 1
})(), JSON.stringify(facts.dirs.map((d) => [d.path, d.files])))
check('★ 目录间 import 计数来自源码（renderer→shared 2 条）', (() => {
  const e = facts.imports.find((x) => x.from === 'src/renderer' && x.to === 'src/shared')
  return !!e && e.count === 2 && e.samples.length >= 1
})(), JSON.stringify(facts.imports))
check('main→shared 1 条（两个文件各引一次：index 一次 + ipc 一次）', (() => {
  const e = facts.imports.find((x) => x.from === 'src/main' && x.to === 'src/shared')
  return !!e && e.count === 2
})(), JSON.stringify(facts.imports))
check('IPC 计数：ipcMain.handle/on 3 处 · ipcRenderer.invoke 1 处',
  facts.ipc.handles === 3 && facts.ipc.invokes === 1,
  `handles=${facts.ipc.handles} invokes=${facts.ipc.invokes}`)
check('桥调用计数：window.tegula.* 1 处', facts.ipc.bridgeUses === 1, String(facts.ipc.bridgeUses))
check('端口从源码里读出来（8753）', (facts.ports || []).some((p) => p.port === 8753), JSON.stringify(facts.ports))

console.log('\n== ② 图模型：节点/连线只来自证据 ==')
const graph = G.buildArchGraph({ ...facts, project: { id: 'fixture', name: '夹具', repo: root } })
check('title 用项目名', graph.title.indexOf('夹具') === 0, graph.title)
check('节点 = 四个目录 + 入口 + 外部依赖', (() => {
  const ids = graph.nodes.map((n) => n.id)
  return ['src/main', 'src/preload', 'src/renderer', 'src/shared', '__entry__', '__deps__'].every((x) => ids.includes(x))
})(), graph.nodes.map((n) => n.id).join(','))
check('★★ 不存在"凭名字造"的节点：每个 id 要么是真目录、要么是 __entry__/__deps__', graph.nodes.every((n) =>
  n.id === '__entry__' || n.id === '__deps__' || facts.dirs.some((d) => d.path === n.id)),
  graph.nodes.map((n) => n.id).join(','))
check('★ 入口节点带上真实文件（src/main/index.ts）', (() => {
  const e = graph.nodes.find((n) => n.id === '__entry__')
  return !!e && e.samples.includes('src/main/index.ts')
})(), JSON.stringify((graph.nodes.find((n) => n.id === '__entry__') || {}).samples))
check('★ import 边带条数与样例（renderer→shared ×2）', (() => {
  const e = graph.edges.find((x) => x.from === 'src/renderer' && x.to === 'src/shared' && x.kind === 'import')
  return !!e && e.count === 2 && e.samples[0].indexOf('→') > 0
})(), JSON.stringify(graph.edges))
check('★★ IPC 边：preload→main，标签写明 handle/invoke 条数', (() => {
  const e = graph.edges.find((x) => x.kind === 'ipc')
  return !!e && e.from === 'src/preload' && e.to === 'src/main' && /3 个 handle \/ 1 个 invoke/.test(e.label)
})(), JSON.stringify(graph.edges.map((e) => e.kind + ':' + e.label)))
check('★ 桥边：renderer→preload', (() => {
  const e = graph.edges.find((x) => x.kind === 'bridge')
  return !!e && e.from === 'src/renderer' && e.to === 'src/preload' && e.count === 1
})(), JSON.stringify(graph.edges.map((e) => e.kind)))
check('文字说明带数字（组件 / 连线 / 扫描文件）',
  graph.text.indexOf(String(graph.nodes.length)) >= 0 && graph.text.indexOf('扫描') >= 0, graph.text)
check('证据清单逐条说来源（package.json / import / IPC / 只读扫描）', (() => {
  const t = graph.evidence.join('\n')
  return /package\.json/.test(t) && /import/.test(t) && /IPC/.test(t) && /只读扫描/.test(t)
})(), graph.evidence.join(' | '))
check('没有缺项时 missing 为空（夹具是完整的）', graph.missing.length === 0,
  JSON.stringify(graph.missing))

console.log('\n== ②b 分层校验 / 逐块剔除 / 驳回重画（2026-10-30 第 3 条）==')
{
  const review = V.evaluateArchGraph(graph)
  check('★★ 完整图过全部校验门（7 硬门 + 2 警告门）', review.ok === true && review.total >= 9,
    review.text)
  check('  每道门都说清"在查什么 / 查到了什么"', review.gates.every((g) => String(g.detail || '').length > 4),
    JSON.stringify(review.gates.map((g) => g.detail).slice(0, 3)))
  check('  不通过的门给修法（不是只说"不合格"）',
    review.gates.filter((g) => !g.pass).every((g) => !!g.fix) || review.ok)

  // 反例：节点没有样例 / 连线端点不存在 / 重复连线 / 规模超限 → 必须精确变红
  const bad = {
    ...graph,
    nodes: [
      ...graph.nodes,
      { id: 'src/bad', label: '没证据的节点', kind: 'layer', files: 0, samples: [], note: '编的' },
    ],
    edges: [
      ...graph.edges,
      { from: 'src/renderer', to: 'src/shared', kind: 'import', label: 'dup', count: 1, samples: ['x'] },
      { from: 'src/renderer', to: '不存在的节点', kind: 'import', label: 'ghost', count: 1, samples: ['x'] },
    ],
  }
  const badReview = V.evaluateArchGraph(bad)
  const failed = (id) => badReview.gates.some((g) => g.id === id && !g.pass)
  check('★★ 没证据的节点 → “节点有证据”门变红', failed('evidence-nodes'), badReview.text)
  check('★★ 端点不存在的连线 → “连线有证据”门变红', failed('evidence-edges'))
  check('★ 重复连线 → “唯一”门变红', failed('unique'))

  // 逐块剔除：只影响这张图，不编也不改数据
  const filtered = G.filterArchGraph(graph, ['src/main'])
  check('★★ 人工剔除一块 → 节点没了，连着它的边也没了',
    !filtered.nodes.some((n) => n.id === 'src/main')
    && !filtered.edges.some((e) => e.from === 'src/main' || e.to === 'src/main'))
  check('  剔除后文字如实写“已剔除 1 块”', filtered.text.indexOf('已剔除 1 块') >= 0, filtered.text)
  check('  剔除只产出一份新图，原图不动', graph.nodes.some((n) => n.id === 'src/main'))

  // 驳回重画：按诊断做减法，且每次都说做了什么
  const many = {
    ...graph,
    nodes: Array.from({ length: 22 }, (_, i) => ({
      id: 'src/n' + i, label: '块' + i, kind: 'layer', files: 1, samples: ['src/n' + i + '/x.ts'], note: 'n' + i,
    })).concat([{ id: '__entry__', label: '入口', kind: 'entry', files: 1, samples: ['src/main/index.ts'], note: 'e' }]),
    edges: [],
  }
  const rep = V.repairArchGraph(many, 1)
  check('★★ 节点超限 → 重画真的减下来（不是原样再贴一遍）', rep.graph.nodes.length < many.nodes.length,
    `${many.nodes.length} → ${rep.graph.nodes.length}`)
  check('  重画逐条报告做了什么', rep.repairs.length > 0 && rep.repairs.every((x) => String(x).length > 4),
    JSON.stringify(rep.repairs))
}


console.log('\n== ②c 平铺 js 仓库：文件级视图（2026-12-01 · 用户第 3 条「等于不存在」）==')
// 目录级 import 为 0 的仓库（`js/` 平铺 + `<script src>`）以前只能画出 4 个互不相连的方块。
// 现在退到文件级：节点 = 真实代码文件，连线 = HTML 加载 + 跨文件符号引用，每条带行号样例。
{
  const flat = path.join(TMP, 'flat-html-app')
  const fw = (rel, text) => {
    const p = path.join(flat, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text, 'utf8')
  }
  fw('index.html', [
    '<!doctype html><html><body>',
    '<script src="js/store.js"></script>',
    '<script src="js/ui.js"></script>',
    '<script src="vendor/lib.js"></script>',
    '</body></html>',
  ].join('\n'))
  fw('js/store.js', 'const Store = { load() { return 1 } }\nfunction normalizeKey(k) { return String(k) }\n')
  fw('js/ui.js', 'function renderUI() { Store.load(); normalizeKey("x") }\nrenderUI()\n')
  fw('js/extra.js', 'function helperExtra() { return Store.load() + normalizeKey("y") }\n')
  fw('vendor/lib.js', 'const VendorThing = { version: 1 }\n')
  // 构建产物：与源码重复，绝不能进图（记忆圣所里 `desktop-build/` 有 21 个 js 文件）
  fw('desktop-build/js/dup.js', 'const Store = { dup: true }\nfunction normalizeKey() {}\n')

  const flatFacts = arch.scanProject(flat)
  check('★★ 构建产物目录（desktop-build/）不进图', !JSON.stringify(flatFacts.dirs).includes('desktop-build'),
    JSON.stringify(flatFacts.dirs.map((d) => d.path)))
  check('★★ 扫到文件级事实：<script src> 加载 + 跨文件符号引用',
    !!flatFacts.fileView && flatFacts.fileView.loads.length >= 3 && flatFacts.fileView.refs.length >= 1,
    JSON.stringify({ loads: flatFacts.fileView && flatFacts.fileView.loads.length, refs: flatFacts.fileView && flatFacts.fileView.refs.length }))
  check('★ 模块化项目不启用文件级视图（仍按目录 import 画）', facts.fileView === undefined)

  const flatGraph = G.buildArchGraph({ ...flatFacts, project: { id: 'flat', name: '平铺项目', repo: flat } })
  check('★★ 平铺仓库不再只有方块：有「加载」连线（来自 <script src>）',
    flatGraph.edges.some((e) => e.kind === 'load'), JSON.stringify(flatGraph.edges.map((e) => e.kind)))
  check('★★ 跨文件引用成边（ui.js → store.js），样例能指回源码行号', (() => {
    const e = flatGraph.edges.find((x) => x.kind === 'ref' && /ui\.js$/.test(x.from) && /store\.js$/.test(x.to))
    return !!e && String(e.samples[0] || '').indexOf(':') > 0 && /·/.test(String(e.samples[0] || ''))
  })(), JSON.stringify(flatGraph.edges.filter((e) => e.kind === 'ref')))
  check('★★ 文件级节点都指向真实存在的文件（没有编出来的模块）',
    flatGraph.nodes.every((n) => !!n.samples[0] && fs.existsSync(path.join(flat, n.samples[0]))),
    flatGraph.nodes.map((n) => n.id + '←' + (n.samples[0] || '')).join(' | '))
  check('★ 文件级子标题/证据说清这是文件级 + 哪两类事实',
    /文件级/.test(flatGraph.subtitle) && flatGraph.evidence.some((x) => /加载关系/.test(x))
      && flatGraph.evidence.some((x) => /跨文件引用/.test(x)),
    flatGraph.evidence.join(' | '))
  const flatReview = V.evaluateArchGraph(flatGraph)
  check('★★ 文件级图能过质量硬门（既有节点也有真实连线）', flatReview.ok === true, flatReview.text)
}

console.log('\n== ②d 同一层超过 6 块 → 自动并回共同父目录（sitian 现场）==')
// 2026-12-01 实测：sitian 的渲染层有 8 个块，图有 14 节点 / 26 连线却卡在 row-width 硬门，
// 用户看到的是「硬门未过，不能通过」——功能等于半死。归并必须发生在扫描器这一层。
{
  const raw = new Map()
  for (const n of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) raw.set('src/renderer/src/' + n, 1)
  raw.set('src/renderer/src/core', 3)
  raw.set('src/main', 2)
  const m = arch.rollupFineNodes(raw)
  const finals = Array.from(new Set(m.values()))
  const row0 = finals.filter((id) => G.roleOfDir(id).row === 0)
  check('★★ 同一层超过 6 块 → 并回共同父目录，压到 ≤6（否则 row-width 硬门永远红）',
    row0.length <= 6, `${row0.length} 块：${row0.join(',')}`)
  check('★ 并回去的是真实父目录（不造“其他 / 杂项”这类假节点）',
    row0.every((id) => id === 'src/renderer/src' || id.startsWith('src/renderer/src/')), row0.join(','))
}

console.log('\n== ②e 没有 HTML 入口的平铺 js 仓库：仍可按跨文件引用画 ==')
{
  const noEntry = path.join(TMP, 'flat-no-html')
  const w = (rel, text) => {
    const p = path.join(noEntry, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text, 'utf8')
  }
  w('js/alpha.js', 'const AlphaThing = { go() { return 1 } }\n')
  w('js/beta.js', 'function useAlpha() { return AlphaThing.go() }\n')
  w('js/gamma.js', 'function useAlpha2() { return AlphaThing.go() + 1 }\n')
  const f = arch.scanProject(noEntry)
  check('★ 没有 <script src> 也扫到了跨文件引用（不因为没有入口就放弃）',
    !!f.fileView && f.fileView.loads.length === 0 && f.fileView.refs.length >= 1,
    JSON.stringify({ loads: f.fileView && f.fileView.loads.length, refs: f.fileView && f.fileView.refs.length }))
  const g = G.buildArchGraph({ ...f, project: { id: 'nohtml', name: '无入口项目', repo: noEntry } })
  check('★★ 没有入口也能出图（节点 = 真实文件，连线 = 引用），不再直接 0 连线',
    g.nodes.length >= 3 && g.edges.some((e) => e.kind === 'ref'), JSON.stringify(g.edges.map((e) => e.kind)))
  check('★ 无入口时子标题/证据说清“没有 HTML 入口”，不假装有',
    /没有 HTML 入口/.test(g.subtitle) || g.evidence.some((x) => /没有 HTML 入口/.test(x)),
    g.subtitle)
  const rv = V.evaluateArchGraph(g)
  check('★★ 无入口的文件级图也能过质量硬门', rv.ok === true, rv.text)
}

console.log('\n== ③ 空仓库：缺什么必须说出来，不许装 ==')
const emptyRoot = path.join(TMP, 'empty-repo')
fs.mkdirSync(emptyRoot, { recursive: true })
fs.writeFileSync(path.join(emptyRoot, 'README.md'), '# 只有说明\n', 'utf8')
const emptyFacts = arch.scanProject(emptyRoot)
const emptyGraph = G.buildArchGraph({ ...emptyFacts, project: { id: 'empty', name: '空仓库', repo: emptyRoot } })
check('★★ 空仓库 → 一个节点都不编', emptyGraph.nodes.length === 0, String(emptyGraph.nodes.length))
check('★★ 缺项逐条列出（package.json / 代码目录 / 入口）', (() => {
  const what = emptyGraph.missing.map((m) => m.what)
  return what.includes('package.json') && what.includes('代码目录') && what.includes('入口文件')
})(), JSON.stringify(emptyGraph.missing))
check('★ 空图的话术就是 ARCH_EMPTY_TEXT（不是"0 个组件"）', emptyGraph.text === G.ARCH_EMPTY_TEXT, emptyGraph.text)
check('每条缺项都带一句"为什么"（不是只报缺）', emptyGraph.missing.every((m) => String(m.why || '').length > 6))

console.log('\n== ④ archForProject：正确报错，不糊弄 ==')
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'members:', '  - 测试', 'projects:',
  '  - id: fixture', '    name: 夹具项目', `    repo: ${root.replace(/\\/g, '\\\\')}`,
  '  - id: nope', '    name: 空项目', `    repo: ${emptyRoot.replace(/\\/g, '\\\\')}`,
  '  - id: nopath', '    name: 没路径', '',
].join('\n'), 'utf8')
const okOne = arch.archForProject('fixture')
check('★★ 真项目 → ok + 图', okOne.ok === true && !!okOne.graph && okOne.graph.nodes.length >= 4,
  JSON.stringify({ ok: okOne.ok, err: okOne.error, n: okOne.graph && okOne.graph.nodes.length }))
const emptyOne = arch.archForProject('nope')
check('★ 扫不出代码目录 → ok:false 且说明原因', emptyOne.ok === false && /代码目录/.test(emptyOne.error || ''), emptyOne.error)
check('  仍把图（含缺项）回传，界面能照实展示', !!emptyOne.graph && emptyOne.graph.missing.length >= 1)
const ghost = arch.archForProject('不存在的项目')
check('★ 没登记的项目 → 明说“没有这个项目”', ghost.ok === false && /没有这个项目/.test(ghost.error || ''), ghost.error)
const noPath = arch.archForProject('nopath')
check('★ 没登记仓库路径 → 明说缺什么', noPath.ok === false && /仓库路径/.test(noPath.error || ''), noPath.error)

console.log('\n== ⑤ SVG / 导出 HTML：离线、自带样式、带证据 ==')
const svg = S.renderArchSvg(graph)
check('SVG 里每个节点都有 data-node（点得中）', graph.nodes.every((n) => svg.indexOf('data-node="' + n.id + '"') >= 0))
check('★ SVG 连线数 = 图上的边数', (svg.match(/class="archd-edge /g) || []).length === graph.edges.length,
  `${(svg.match(/class="archd-edge /g) || []).length} / ${graph.edges.length}`)
check('★ 高亮态能只亮相关边（active 传节点 id）', (() => {
  const s = S.renderArchSvg(graph, { active: 'src/renderer' })
  return /archd-edge [a-z]+ on/.test(s) && /archd-node on/.test(s) && /archd-edge [a-z]+ dim/.test(s)
})(), '没有 on/dim')
const html = S.renderArchHtml(graph)
check('★★ 导出的 HTML 是自包含的（没有外链样式 / 脚本 / 网络）',
  !/<link\b/i.test(html) && !/<script\s+src=/i.test(html) && !/fetch\(/.test(html) && !/https?:\/\/(?!www\.w3\.org)/.test(html),
  (html.match(/https?:\/\/[^\s"']+/g) || []).join(','))
check('导出 HTML 带标题 / 组件明细 / 证据', html.indexOf(graph.title) >= 0 && html.indexOf('组件明细') >= 0 && html.indexOf('证据') >= 0)
// 2026-11-21（卡 0c2d9d25 · 架构图抽搐）：
// ① 导出件里的 SVG 必须吃满面板宽度 —— 没有这条规则时 SVG 按默认 300×150 渲染；
// ② 面板滚动条留槽 —— 否则滚动条出现/消失会改宽度，等比 SVG 跟着改高度（面板同款反馈环）。
check('★★ 导出 HTML 的 SVG 吃满面板宽度（不是默认 300×150）',
  /\.panel svg\s*\{[^}]*width:\s*100%[^}]*height:\s*auto/s.test(html),
  (html.match(/\.panel svg[^}]*\}/) || ['(没有 .panel svg 规则)'])[0])
check('★★ 导出 HTML 的面板滚动条留槽（防滚动条↔等比图高度互踢）',
  /\.panel\s*\{[^}]*scrollbar-gutter:\s*stable/s.test(html),
  (html.match(/\.panel\s*\{[^}]*\}/s) || ['(没有 .panel 规则)'])[0])
// 导出件的主滚动容器是**整页**（html），不是 .panel：页面滚动条出现/消失同样改视口宽度，
// 等比 SVG 的高度跟着变 → 内容高度又跨过滚动条阈值 → 逐帧抽搐。
check('★★ 导出 HTML 的根元素滚动条留槽（防整页滚动条↔等比图高度互踢）',
  /html\s*\{[^}]*scrollbar-gutter:\s*stable/s.test(html),
  (html.match(/html\s*\{[^}]*\}/s) || ['(没有 html 规则)'])[0])
check('空图的导出不假装有图（写明缺项）', S.renderArchHtml(emptyGraph).indexOf('缺什么') >= 0)
const missingHtml = S.renderArchHtml({ ...graph, missing: [{ what: 'X', why: '没有 X 就没法 Y' }] })
check('★ 有缺项时 HTML 里逐条列出（what + why 都在）', missingHtml.indexOf('X') >= 0 && missingHtml.indexOf('没有 X 就没法 Y') >= 0)

console.log('\n== ⑤ 质量门：DSH 交回 ≠ 通过（2026-11-30，暮雨 11-29 第 8 条）==')
// 用户截图里：4 个目录节点 / 0 条连线，界面却写「DSH 生成成功」「每个节点/连线都过了证据审计」。
// 证据审计只审"指不指得回事实"，0 连线的图天然没得可审 —— 质量必须另过 evaluateArchGraph。
const noEdgeFacts = {
  project: { id: 'x', name: 'X', repo: '' },
  packageJson: null,
  dirs: [{ path: 'js', files: 3, samples: ['js/a.js', 'js/b.js'], exts: ['.js'] }],
  entries: [], imports: [],
  ipc: { handles: 0, invokes: 0, bridgeUses: 0, handleSamples: [], invokeSamples: [], bridgeSamples: [] },
  ports: [], scannedFiles: 3, truncated: false,
}
const noEdgeGraph = G.buildArchGraph(noEdgeFacts)
const noEdgeReview = V.evaluateArchGraph(noEdgeGraph)
check('★★ 0 连线的图 review.ok=false（硬门 has-content 不许被"证据都齐"绕过）',
  noEdgeReview.ok === false, 'ok=' + noEdgeReview.ok + ' / errors=' + noEdgeReview.errors)
check('★ 0 连线时 graph.text 不再说「每个节点/连线都过了证据审计」',
  String(noEdgeGraph.text).indexOf('每个节点/连线都过了证据审计') < 0, noEdgeGraph.text)
check('★ 0 连线时 missing 明说"目录级扫描画不出连线"（不是假装图很完整）',
  (noEdgeGraph.missing || []).some((m) => /目录级扫描画不出连线/.test(String(m.why))),
  JSON.stringify((noEdgeGraph.missing || []).map((m) => m.what)))
check('★ 生成结果带质量结论（usable = review.ok），不再只看证据审计通过',
  /usable:\s*review\.ok/.test(read('desktop/src/main/services/archAi.ts')))
check('★ 生成结果连图一起落盘 + 回放要带 cached/generatedAt（关窗再进来不丢）',
  /graph:\s*r\.graph/.test(read('desktop/src/main/ipc.ts'))
    && /cached:\s*true/.test(read('desktop/src/main/ipc.ts'))
    && /generatedAt:\s*rec\.at/.test(read('desktop/src/main/ipc.ts')))

console.log('\n== ⑥ 源码守卫（改了实现就红）==')
/** 源码守卫先剥注释：注释里写“没有 fetch / http / LLM”是解释，不是调用。
 *  （方寸的老规矩：判据先剥注释行，否则守的是文档不是代码。） */
const stripComments = (s) => String(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
const scannerCode = stripComments(read('desktop/src/main/services/projectArch.ts'))
check('★★ 扫描器里没有任何写盘调用（只读的硬保证）',
  !/\b(writeFileSync|appendFileSync|rmSync|unlinkSync|mkdirSync|renameSync|cpSync|createWriteStream)\b/.test(scannerCode),
  (scannerCode.match(/\b(writeFileSync|appendFileSync|rmSync|unlinkSync|mkdirSync|renameSync|cpSync|createWriteStream)\b/g) || []).join(','))
check('★★ 扫描器不联网、不调模型',
  !/\bfetch\s*\(|\bhttp\.|\bhttps\.|axios|openai|\bLLM\b/.test(scannerCode))
check('★ 不把图写进 task-data（契约：不污染数据目录）', !/task-data/.test(scannerCode + read('desktop/src/shared/archSvg.ts')))
check('★ 导出的写盘只在 IPC 里、且由用户选路径（services 里没有写）',
  /arch:export/.test(read('desktop/src/main/ipc.ts')) && /showSaveDialog/.test(read('desktop/src/main/ipc.ts')))

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) {
  console.log('\n失败项：')
  failures.forEach((f) => console.log('  - ' + f))
  process.exit(1)
}
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* ignore */ }
