/**
 * 架构图「多图种」回归（2026-12-02 · 卡 ec76ad12）
 *
 * 判据不是“能出图”，是**每种图的证据都对得上，而且删掉证据就消失**：
 *   ① 代码结构（现有）行为不许变：0 连线仍是硬门；
 *   ② 数据流：界面 → 桥 / IPC 通道 → handler → 存储，逐条带 文件:行；
 *   ③ 功能系统：只收文档里写明的条目（`- **名字**：说明` / 结构地图），关系只写“文中提到”；
 *   ④ 玩法循环：没有「游戏流程 / 核心循环」就 **0 个节点**，不许拿功能清单冒充玩法；
 *   ⑤ 删掉文档里那一行 → 对应节点/边必须消失（不许缓存成“还在”）；
 *   ⑥ 两张靶子仓库真跑：方寸（代码 / 数据流 / 系统）+ 记忆圣所（系统 / 玩法）；
 *   ⑦ 只读：扫描前后文档逐字节不变。
 *
 * 这是纯 Node 测试：真跑编译产物（先 `cd desktop && npm run build`）。
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = mkTmp('arch-modes-')
const DATA = path.join(TMP, 'data')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
for (const d of [DATA, path.join(DATA, 'task-data'), process.env.FC_TEST_USERDATA]) fs.mkdirSync(d, { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const FILES = {
  modes: path.join(DIST, 'shared', 'archModes.js'),
  docs: path.join(DIST, 'shared', 'archDocs.js'),
  graph: path.join(DIST, 'shared', 'archGraph.js'),
  validate: path.join(DIST, 'shared', 'archValidate.js'),
  svg: path.join(DIST, 'shared', 'archSvg.js'),
  scanner: path.join(DIST, 'main', 'services', 'projectArch.js'),
}
const missingDist = Object.entries(FILES).filter(([, p]) => !fs.existsSync(p)).map(([k]) => k)
if (missingDist.length) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）：缺 ' + missingDist.join(', '))
  console.log('RESULT 0 / 1')
  process.exit(1)
}

const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const M = require(FILES.modes)
const D = require(FILES.docs)
const A = require(FILES.graph)
const V = require(FILES.validate)
const S = require(FILES.svg)
const arch = require(FILES.scanner)

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log('PASS  ' + name)
  } else {
    fail++
    failures.push(name + (detail ? ' :: ' + detail : ''))
    console.log('FAIL  ' + name + (detail ? ' :: ' + detail : ''))
  }
}
function w(root, rel, text) {
  const p = path.join(root, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text, 'utf8')
  return p
}
function factsOf(repo, mode, projectId = 'fixture') {
  const f = arch.scanProject(repo, { mode, projectId })
  f.project = { id: projectId, name: projectId, repo }
  f.mode = mode
  return f
}
function graphOf(repo, mode, projectId = 'fixture') {
  return M.buildGraphForMode(factsOf(repo, mode, projectId))
}
function snapshot(root) {
  const out = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        const st = fs.statSync(p)
        out.push(path.relative(root, p).split(path.sep).join('/') + ':' + st.size)
      }
    }
  }
  walk(root)
  return out.sort().join('|')
}
function lineOf(file, n) {
  const text = fs.readFileSync(file, 'utf8')
  return (text.split(/\r?\n/)[n - 1] || '')
}

console.log('== ① 模式表与分发 ==')
{
  const ids = M.ARCH_MODES.map((m) => m.id)
  check('四种图种都在：code / dataflow / system / game', ids.join(',') === 'code,dataflow,system,game', ids.join(','))
  check('每个模式都写清“回答什么 + 证据来自哪”', M.ARCH_MODES.every((m) => m.what && m.evidence))
  check('不认识的模式名回落 code（旧调用方零破坏）', M.normalizeArchMode('nope') === 'code' && M.normalizeArchMode(undefined) === 'code')
}

console.log('\n== ② 文档解析：只认写明的条目 ==')
{
  const text = [
    '# 夹具',
    '## 游戏特色',
    '- **战斗系统**：回合制，消耗体力',
    '- **资源系统**：战斗胜利获得金币',
    '## 游戏流程',
    '1. **开始** → 新建存档',
    '2. **探索** → 遭遇敌人，进入战斗',
  ].join('\n')
  const secs = D.parseDocSections('README.md', text)
  check('按标题切成小节', secs.length === 3 && secs[1].title === '游戏特色', secs.map((s) => s.title).join('|'))
  const feats = D.featureItems(secs[1])
  check('功能条目只认 `- **名字**：说明`（两条，带行号）', feats.length === 2 && feats[0].line === 3 && feats[0].label === '战斗系统', JSON.stringify(feats.map((f) => [f.label, f.line])))
  const steps = D.loopSteps(secs[2])
  check('流程步骤只认有序列表（两条，带行号）', steps.length === 2 && steps[0].line === 6 && steps[0].label === '开始', JSON.stringify(steps.map((s) => [s.label, s.line])))
  check('关键词去后缀：守护者系统 → 守护者', D.mentionKeys('守护者系统').includes('守护者'))
}

console.log('\n== ③ 功能系统：真跑夹具，删证据即消失 ==')
const gameRepo = path.join(TMP, 'fixture-game')
const README = [
  '# 夹具游戏',
  '',
  '## 游戏特色',
  '',
  '- **战斗系统**：回合制战斗，消耗体力',
  '- **资源系统**：战斗胜利获得金币与木材',
  '- **存档系统**：自动存档到 localStorage',
  '- **探索系统**：派遣队伍探索，战斗系统结算资源',
  '',
  '## 游戏流程',
  '',
  '1. **开始** → 新建存档',
  '2. **探索** → 遭遇敌人，进入战斗，获得资源',
  '3. **结算** → 写入存档',
  '',
].join('\n')
w(gameRepo, 'README.md', README)
w(gameRepo, 'game.js', 'function loop(){ return 1 }\n')
w(gameRepo, 'docs/design.md', [
  '# 设计',
  '## 结构地图',
  '| 模块 | 职责 |',
  '| --- | --- |',
  '| `fight.js` | 战斗结算 |',
  '| `save.js` | 存档读写 |',
].join('\n'))

const sysBefore = snapshot(gameRepo)
const sysFacts = factsOf(gameRepo, 'system', 'fixture-game')
const sysGraph = M.buildGraphForMode(sysFacts)
const sysAfter = snapshot(gameRepo)
check('★★ 扫描前后仓库逐字节不变（只读）', sysBefore === sysAfter)
check('从 README「游戏特色」抽到 4 个系统', sysFacts.docs.features.length === 4, String(sysFacts.docs.features.length))
check('系统图 4 个节点，全部带 `README.md:行` 证据', sysGraph.nodes.length === 4 &&
  sysGraph.nodes.every((n) => n.id.startsWith('doc:README.md:') && n.samples[0].includes('README.md:')),
  JSON.stringify(sysGraph.nodes.map((n) => [n.id, n.samples[0]])))
check('“文中提到”关系存在，但标签不写依赖', sysGraph.edges.length >= 1 &&
  sysGraph.edges.every((e) => e.kind === 'mention' && /文中提到/.test(e.label)),
  JSON.stringify(sysGraph.edges.map((e) => [e.kind, e.label])))
check('关系边两端都在节点里', sysGraph.edges.every((e) => sysGraph.nodes.some((n) => n.id === e.from) && sysGraph.nodes.some((n) => n.id === e.to)))
const resourceNode = sysGraph.nodes.find((n) => n.label === '资源系统')
check('资源系统节点指向 README 第 6 行（真行号）', !!resourceNode && lineOf(path.join(gameRepo, 'README.md'), 6).includes('资源系统'), resourceNode && resourceNode.id)

// 删掉「资源系统」那一行 → 节点与它的边必须一起消失（证据没了就不许还在）
{
  const without = README.split('\n').filter((l) => !l.includes('**资源系统**')).join('\n')
  w(gameRepo, 'README.md', without)
  const g2 = graphOf(gameRepo, 'system', 'fixture-game')
  check('★★ 删掉证据行 → 资源系统节点消失（不是缓存）', !g2.nodes.some((n) => n.label === '资源系统'), JSON.stringify(g2.nodes.map((n) => n.label)))
  check('★★ 删掉证据行 → 指向它的连线一起消失', g2.edges.every((e) => e.to !== resourceNode.id && e.from !== resourceNode.id), JSON.stringify(g2.edges))
  check('剩下的系统还在（不是整张图丢了）', g2.nodes.length === 3, String(g2.nodes.length))
}

console.log('\n== ④ 玩法循环：没有核心循环就 0 个系统节点 ==')
{
  // 只有功能清单、没有「游戏流程」→ 0 节点（卡上的判据：不许拿功能清单冒充玩法）
  const noLoop = path.join(TMP, 'fixture-noloop')
  w(noLoop, 'README.md', ['# 无循环', '## 游戏特色', '- **战斗系统**：打就完了', '- **资源系统**：钱'].join('\n'))
  const g = graphOf(noLoop, 'game', 'no-loop')
  check('★★ 没有核心循环 → 0 个节点（不拿功能清单充数）', g.nodes.length === 0, String(g.nodes.length))
  check('缺什么里点名“核心循环”', g.missing.some((m) => m.what === '核心循环'), JSON.stringify(g.missing.map((m) => m.what)))
  const gs = graphOf(noLoop, 'system', 'no-loop')
  check('同一份文档在“功能系统”下仍能画（2 个系统）', gs.nodes.length === 2, String(gs.nodes.length))
}

{
  const gameFacts = factsOf(gameRepo, 'game', 'fixture-game') // 注意：README 已被删了一行，仍保留 3 条
  const g = M.buildGraphForMode(gameFacts)
  const stepNodes = g.nodes.filter((n) => n.kind === 'layer' && /^\d+ /.test(n.label))
  const stepEdges = g.edges.filter((e) => e.kind === 'step')
  check('玩法图：3 步核心循环 + 系统条目', stepNodes.length === 3 && g.nodes.length > 3, `${stepNodes.length}/${g.nodes.length}`)
  check('步骤按顺序连成“下一步”（n 步 → n-1 条）', stepEdges.length === 2, String(stepEdges.length))
  check('步骤编号写在标签最前面（一眼看出顺序）', stepNodes[0].label.startsWith('1 ') && stepNodes[1].label.startsWith('2 '), stepNodes.map((n) => n.label).join('|'))
  check('“流程用到”只来自步骤文字里真的出现的系统名', g.edges.filter((e) => e.kind === 'use').every((e) => /流程用到/.test(e.label)))
}

console.log('\n== ⑤ 代码结构：行为不变，0 连线仍是硬门 ==')
{
  const codeRepo = path.join(TMP, 'fixture-code')
  w(codeRepo, 'package.json', JSON.stringify({ name: 'x', main: 'src/main.ts', dependencies: { vue: '3' } }))
  w(codeRepo, 'src/main.ts', 'export const a = 1\n')
  const code = graphOf(codeRepo, 'code', 'code')
  check('缺省仍是代码结构图（mode=code）', code.mode === 'code')
  const review = V.evaluateArchGraph(code)
  check('★★ 代码图 0 连线 → 硬门不过（这条是老规矩，别被新模式放松）', review.ok === false && review.gates.some((g) => g.id === 'has-content' && !g.pass), JSON.stringify(review.gates.filter((g) => !g.pass).map((g) => g.id)))
}

console.log('\n== ⑥ 空仓库：三种模式都 0 节点 + 说缺什么 ==')
{
  const empty = path.join(TMP, 'fixture-empty')
  fs.mkdirSync(empty, { recursive: true })
  for (const mode of ['dataflow', 'system', 'game']) {
    const g = graphOf(empty, mode, 'empty')
    check(`空仓库 · ${mode} 模式 0 个节点`, g.nodes.length === 0, String(g.nodes.length))
    check(`空仓库 · ${mode} 模式列出缺什么`, g.missing.length >= 1, JSON.stringify(g.missing))
    check(`空仓库 · ${mode} 模式不许编连线`, g.edges.length === 0, String(g.edges.length))
  }
}

console.log('\n== ⑥b archForProject：真走 registry → 扫描 → 按图种出图 ==')
{
  const MS = path.resolve(REPO, '..', 'memory-sanctuary')
  fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
    'members:', '  - 测试', 'projects:',
    '  - id: fixture-game', '    name: 夹具游戏', `    repo: ${gameRepo.replace(/\\/g, '\\\\')}`,
    '  - id: fixture-noloop', '    name: 无循环夹具', `    repo: ${path.join(TMP, 'fixture-noloop').replace(/\\/g, '\\\\')}`,
    '  - id: fangcun-base', '    name: 方寸', `    repo: ${REPO.replace(/\\/g, '\\\\')}`,
    ...(fs.existsSync(MS) ? ['  - id: memory-sanctuary', '    name: 记忆圣所', `    repo: ${MS.replace(/\\/g, '\\\\')}`] : []),
  ].join('\n'), 'utf8')
  const g1 = arch.archForProject('fixture-game', { mode: 'game' })
  check('archForProject(game)：ok 且 mode=game', g1.ok === true && g1.graph && g1.graph.mode === 'game', JSON.stringify({ ok: g1.ok, err: g1.error, mode: g1.graph && g1.graph.mode }))
  check('archForProject(game)：核心循环 3 步', (g1.graph?.nodes || []).filter((n) => /^\d+ /.test(n.label)).length === 3)
  const g2 = arch.archForProject('fixture-game', { mode: 'system' })
  check('archForProject(system)：ok 且 mode=system', g2.ok === true && g2.graph && g2.graph.mode === 'system', JSON.stringify({ ok: g2.ok, err: g2.error }))
  const g3 = arch.archForProject('fixture-noloop', { mode: 'game' })
  check('没有核心循环 → ok:false，理由点明“核心循环 / 玩法”', g3.ok === false && /核心循环|玩法/.test(g3.error || ''), g3.error)
  check('  仍把 0 节点的图与缺项回传（界面能照实展示）', !!g3.graph && g3.graph.nodes.length === 0 && g3.graph.missing.length >= 1)
  const g4 = arch.archForProject('fangcun-base', { mode: 'dataflow' })
  check('archForProject(dataflow)：方寸真跑出通道', g4.ok === true && (g4.graph?.nodes || []).some((n) => n.id.startsWith('channel:')), JSON.stringify({ ok: g4.ok, err: g4.error, n: g4.graph && g4.graph.nodes.length }))
  if (fs.existsSync(MS)) {
    const g5 = arch.archForProject('memory-sanctuary', { mode: 'game' })
    check('archForProject(game)：记忆圣所 7 步核心循环', g5.ok === true && (g5.graph?.nodes || []).filter((n) => /^\d+ /.test(n.label)).length === 7, JSON.stringify({ ok: g5.ok, err: g5.error }))
  }
}

console.log('\n== ⑦ 校验门：清单模式可以 0 连线，但必须降为警告 ==')
{
  const list = {
    title: 'x', subtitle: '文档', text: '', scannedFiles: 1, truncated: false, mode: 'system',
    nodes: [
      { id: 'doc:a.md:1', label: '甲', kind: 'layer', files: 1, samples: ['a.md:1'], note: 'x' },
      { id: 'doc:a.md:2', label: '乙', kind: 'layer', files: 1, samples: ['a.md:2'], note: 'y' },
    ],
    edges: [], missing: [], evidence: [],
  }
  const r = V.evaluateArchGraph(list)
  check('系统清单（0 连线）可以过：has-content 通过', r.gates.some((g) => g.id === 'has-content' && g.pass))
  check('但“关系不是编的”是警告且没通过（如实说这是清单）', r.gates.some((g) => g.id === 'relations' && g.severity === 'warn' && !g.pass))
  check('review.ok 为真（有清单就能导出）', r.ok === true, r.text)
  const same = { ...list, mode: 'code' }
  const rc = V.evaluateArchGraph(same)
  check('同样的图换回代码模式 → 0 连线立刻是硬伤', rc.ok === false)
}

console.log('\n== ⑧ 靶子一：方寸（代码 / 数据流 / 系统）==')
{
  const watch = ['README.md', 'policies/fangcun-base.md', 'docs/产品定义-方寸-20261027.md']
  const before = watch.map((f) => f + ':' + fs.statSync(path.join(REPO, f)).size + ':' + fs.statSync(path.join(REPO, f)).mtimeMs).join('|')
  const code = graphOf(REPO, 'code', 'fangcun-base')
  check('代码结构图：节点与连线都还在（15 / 25 这一量级）', code.nodes.length >= 10 && code.edges.length >= 10, `${code.nodes.length}/${code.edges.length}`)
  check('代码图每个节点都有样例', code.nodes.every((n) => n.samples.length > 0))

  const flow = graphOf(REPO, 'dataflow', 'fangcun-base')
  const channels = flow.nodes.filter((n) => n.id.startsWith('channel:'))
  check('数据流图：界面 + 通道 + 主进程 + 存储 四段都在', flow.nodes.some((n) => n.id === '__ui__') &&
    channels.length >= 3 && flow.nodes.some((n) => n.id === '__main__') && flow.nodes.some((n) => n.id === '__store__'),
    JSON.stringify(flow.nodes.map((n) => n.id)))
  check('数据流图一条通道不超过 6 个（读得过来）', channels.length <= 6, String(channels.length))
  check('连线有三种：桥 / IPC / 存储读写', ['bridge', 'ipc', 'store'].every((k) => flow.edges.some((e) => e.kind === k)), JSON.stringify(flow.edges.map((e) => e.kind)))
  check('每条连线都带 文件:行 证据', flow.edges.every((e) => e.samples.length > 0 && /\.(ts|vue|js):\d+/.test(e.samples.join(' '))), JSON.stringify(flow.edges.map((e) => e.samples[0])))
  check('缺什么里点明“没有调用图（handler 以内）”', flow.missing.some((m) => m.what.includes('调用图')), JSON.stringify(flow.missing.map((m) => m.what)))
  check('数据流图校验无硬伤', V.evaluateArchGraph(flow).ok === true, V.evaluateArchGraph(flow).text)

  const sys = graphOf(REPO, 'system', 'fangcun-base')
  check('功能系统图：从 README「功能一览」抽到 ≥10 个系统', sys.nodes.length >= 10, String(sys.nodes.length))
  check('每个系统节点都带 文档:行 证据', sys.nodes.every((n) => n.id.startsWith('doc:') && /\.md:\d+/.test(n.samples[0] || '')), JSON.stringify(sys.nodes.map((n) => n.samples[0])))
  check('系统清单没有编依赖：若有连线只能是“文中提到”', sys.edges.every((e) => e.kind === 'mention' && /提到/.test(e.label)), JSON.stringify(sys.edges.map((e) => e.label)))
  const after = watch.map((f) => f + ':' + fs.statSync(path.join(REPO, f)).size + ':' + fs.statSync(path.join(REPO, f)).mtimeMs).join('|')
  check('★★ 方寸靶子扫描前后文档一字未动（大小 + mtime）', before === after)

  const game = graphOf(REPO, 'game', 'fangcun-base')
  check('方寸不是游戏：玩法循环 0 节点，不硬画', game.nodes.length === 0, String(game.nodes.length))
}

console.log('\n== ⑨ 靶子二：记忆圣所（系统 / 玩法 / 代码）==')
{
  const MS = path.resolve(REPO, '..', 'memory-sanctuary')
  if (!fs.existsSync(path.join(MS, 'README.md'))) {
    console.log('SKIP  记忆圣所不在本机（' + MS + '）—— 这一节没验')
  } else {
    const readme = path.join(MS, 'README.md')
    const before = fs.statSync(readme).size + ':' + fs.statSync(readme).mtimeMs
    const sys = graphOf(MS, 'system', 'memory-sanctuary')
    check('记忆圣所：系统图 ≥5 个节点', sys.nodes.length >= 5, String(sys.nodes.length))
    check('认得游戏系统：守护者系统 / 资源博弈 都在', ['守护者系统', '资源博弈'].every((l) => sys.nodes.some((n) => n.label === l)), JSON.stringify(sys.nodes.map((n) => n.label)))
    const featNodes = sys.nodes.filter((n) => /README\.md:\d+/.test(n.samples[0] || ''))
    check('★★ 每个 README 节点都能指回真行（逐条核对原文）', featNodes.length >= 5 && featNodes.every((n) => {
      const m = /README\.md:(\d+)/.exec(n.samples[0])
      return !!m && lineOf(readme, Number(m[1])).includes(n.label.replace(' ', ' '))
    }), JSON.stringify(featNodes.filter((n) => {
      const m = /README\.md:(\d+)/.exec(n.samples[0])
      return !m || !lineOf(readme, Number(m[1])).includes(n.label)
    }).map((n) => n.label)))
    check('“文中提到”至少 1 条，且不写依赖', sys.edges.length >= 1 && sys.edges.every((e) => e.kind === 'mention'), JSON.stringify(sys.edges.map((e) => [e.label, e.samples[0]])))

    const game = graphOf(MS, 'game', 'memory-sanctuary')
    const stepNodes = game.nodes.filter((n) => /^\d+ /.test(n.label))
    check('记忆圣所：核心循环 ≥5 步', stepNodes.length >= 5, String(stepNodes.length))
    check('步骤标签带序号（1 新建游戏 … 7 封印圣所）', stepNodes[0].label === '1 新建游戏' && stepNodes[stepNodes.length - 1].label === `${stepNodes.length} 封印圣所`, stepNodes.map((n) => n.label).join('|'))
    check('步骤之间连成下一步（n 步 → n-1 条）', game.edges.filter((e) => e.kind === 'step').length === stepNodes.length - 1)
    check('“流程用到”至少 1 条（步骤文字里真出现系统名）', game.edges.filter((e) => e.kind === 'use').length >= 1, JSON.stringify(game.edges.map((e) => e.kind)))
    check('玩法图校验无硬伤', V.evaluateArchGraph(game).ok === true, V.evaluateArchGraph(game).text)

    const code = graphOf(MS, 'code', 'memory-sanctuary')
    check('记忆圣所：代码图（平铺 js）能出 ≥3 个节点', code.nodes.length >= 3, String(code.nodes.length))

    const after = fs.statSync(readme).size + ':' + fs.statSync(readme).mtimeMs
    check('★★ 记忆圣所扫描前后 README 一字未动（大小 + mtime）', before === after)
  }
}

console.log('\n== ⑩ 界面/接线守卫（构建产物 + 源码）==')
{
  const vue = fs.readFileSync(path.join(REPO, 'desktop/src/renderer/components/ArchDiagram.vue'), 'utf8')
  check('界面有图种选择器（archd-modes）且切换走事件', /archd-modes/.test(vue) && /emit\('mode'/.test(vue), '')
  check('非代码模式不派 DSH（只读扫描出图）', /v-if="mode === 'code'"/.test(vue) && /只读扫描出图/.test(vue), '')
  const ipc = fs.readFileSync(path.join(REPO, 'desktop/src/main/ipc.ts'), 'utf8')
  check('回放缓存按「项目 + 图种」分开', /`\$\{pid\}::\$\{normalizeArchMode\(mode\)\}`/.test(ipc), '')
  check('非代码图种拒绝派单（明说不支持，不拿代码图冒充）', /只有“代码结构”能派单/.test(ipc), '')
  const preload = fs.readFileSync(path.join(REPO, 'desktop/src/preload/index.ts'), 'utf8')
  check('preload 的 archGet 透传 mode', /archGet:[\s\S]{0,160}mode\?: string/.test(preload), '')
}

console.log('')
for (const f of failures) console.log('FAILED  ' + f)
console.log(`RESULT ${pass} / ${pass + fail}`)
if (fail) process.exit(1)
