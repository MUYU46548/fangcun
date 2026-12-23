#!/usr/bin/env node
/**
 * 项目硬规范（Spec）最小闭环 e2e（2026-12-23）
 *
 * 钉住：
 *   ① 没有 Spec 时 readSpec.exists=false，不伪造；派单块明确警告“不要自行新增功能”；
 *   ② 用户保存规范：校验必须有 `## 硬规范` + 真实 S-xx 条目（模板占位不算）；版本 v1；
 *   ③ AI 提议 `spec_propose` 只写待拍板提议，**不改规范正文**；用户在界面（data 层 decide）采纳后才并入并版本 +1，驳回留痕不改；
 *   ④ 派单块带硬规范条目 + 禁止新增 Spec 外功能/依赖/抽象 + spec_propose 指路；
 *   ⑤ 已有生效 Spec 的项目：卡正文没写 `Spec: S-xx` 时进待验收被拒（spec-required）；写了就放行；
 *   ⑥ MCP 工具面：spec_get 只读可调、spec_propose 可调、没有 spec_save 这种改正文口。
 *
 * 运行：node scripts/test/e2e-spec-layer.cjs（需先 build）
 */
const fs = require('fs')
const path = require('path')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

const TMP = mkTmp('fc-spec-layer-')
const DATA = path.join(TMP, 'data')
const REPO_DIR = path.join(TMP, 'repo')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
fs.mkdirSync(REPO_DIR, { recursive: true })
fs.mkdirSync(path.join(DATA, 'policies'), { recursive: true })
fs.mkdirSync(process.env.FC_TEST_USERDATA, { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), [
  'projects:',
  '  - id: spec-demo',
  '    name: 规范夹具',
  `    repo: ${JSON.stringify(REPO_DIR)}`,
  '  - id: spec-legacy',
  '    name: 无契约旧项目',
  '    repo: ""',
  '',
].join('\n'), 'utf-8')

fs.writeFileSync(path.join(REPO_DIR, '立项契约.md'), ['# 立项契约 · 规范夹具', '', '## ① 终态形态', '', '本地工具', '', '## REV 修订记录', '', '| REV | 日期 | 变更 | 依据 |', '|---|---|---|---|', '| REV-001 | 2026-12-01 | 初始 | 用户 |', ''].join('\n'), 'utf-8')
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const spec = require(path.join(DIST, 'main', 'data', 'spec.js'))
const tools = require(path.join(DIST, 'main', 'mcp', 'tools.js'))

function parseTool(r) {
  const t = r && r.content && r.content[0] && r.content[0].text
  try { return JSON.parse(String(t)) } catch { return { raw: String(t || '') } }
}

console.log('== 项目硬规范（Spec）最小闭环 ==')

// ① 没有 Spec
{
  const s0 = spec.readSpec('spec-demo')
  check('★ 没有 Spec：exists=false（不伪造空规范）', s0.exists === false && s0.ok === false)
  const block0 = spec.renderSpecForDispatch('spec-demo')
  check('★★ 没有 Spec 的派单块明确警告“不要自行新增功能/依赖/架构”',
    /还没有生效的技术规范/.test(block0) && /不要自行新增功能/.test(block0))
}

// ② 保存校验
{
  const bad1 = spec.saveSpecText('spec-demo', '随便写点')
  check('★ 缺 `## 硬规范` 拒绝保存', bad1.ok === false && /硬规范/.test(bad1.error || ''))
  const bad2 = spec.saveSpecText('spec-demo', '## 硬规范\n（没编号）')
  check('★ 没有编号条目拒绝保存', bad2.ok === false)
  const bad3 = spec.saveSpecText('spec-demo', spec.defaultSpecSkeleton('spec-demo'))
  check('★ 模板占位提示没改掉拒绝保存（不把占位当硬规范）', bad3.ok === false && /占位/.test(bad3.error || ''))
  const good = [
    '# 项目规范 · spec-demo', '',
    '> 版本: v1', '> 更新: 2026-12-23', '',
    '## 硬规范',
    '- S-01: 存储只用 SQLite，不准引入 MySQL',
    '- S-02: 界面只做本地桌面端', '',
    '## 明确不做',
    '- OUT-01: 不做云同步', '',
  ].join('\n')
  const ok = spec.saveSpecText('spec-demo', good)
  check('★★ 用户保存合法规范 → 写回立项契约 + REV + 解析出条目',
    ok.ok === true && ok.spec && ok.spec.version === 1 && ok.spec.source === 'contract'
      && /立项契约\.md/.test(ok.spec.relPath) && /REV-002/.test(fs.readFileSync(path.join(REPO_DIR, '立项契约.md'), 'utf-8'))
      && ok.spec.entries.length === 2 && ok.spec.entries[0].id === 'S-01'
      && ok.spec.outOfScope.length === 1 && ok.spec.outOfScope[0].id === 'OUT-01',
    JSON.stringify(ok))
}

// ③ 派单注入
{
  const block = spec.renderSpecForDispatch('spec-demo')
  check('★★ 派单块带 Spec 条目 + 禁止新增 Spec 外功能/依赖/抽象 + 指向 spec_propose',
    /存储只用 SQLite/.test(block) && /禁止\*\*自行新增 Spec 外的功能、依赖、架构层或抽象/.test(block)
      && /spec_propose/.test(block))
  check('★ 派单块带明确不做（OUT-01）', /不做云同步/.test(block))
}

// ④ 提议 / 采纳 / 驳回
{
  const g0 = parseTool(tools.handleMCPToolCall('spec_get', { project: 'spec-demo' }))
  check('★★ MCP spec_get 读到规范与版本', g0.ok !== false && g0.exists === true && g0.version === 1 && g0.entries.length === 2,
    JSON.stringify(g0).slice(0, 200))
  const contractPath = path.join(REPO_DIR, '立项契约.md')
  const before = fs.readFileSync(contractPath, 'utf-8')

  const pr = parseTool(tools.handleMCPToolCall('spec_propose', {
    project: 'spec-demo', title: '加一个 Redis 缓存', reason: '任务卡 task-x 需要',
    entries: [{ id: 'S-03', text: '允许引入 Redis 缓存（仅登录会话）' }],
  }))
  check('★★ spec_propose 写提议成功且返回待拍板提示',
    pr.ok === true && pr.proposal && pr.proposal.id && /未改动规范正文/.test(pr.note || ''), JSON.stringify(pr).slice(0, 200))
  const afterProp = fs.readFileSync(contractPath, 'utf-8')
  check('★★★ AI 提议后规范正文逐字节未变（AI 改不了 Spec）', before === afterProp)
  const pending = spec.listSpecProposals('spec-demo').filter((x) => x.status === 'pending')
  check('★ 提议进入待拍板列表', pending.length === 1 && pending[0].title === '加一个 Redis 缓存')

  const rej = spec.decideSpecProposal('spec-demo', pr.proposal.id, false)
  check('★ 驳回提议：状态 rejected，规范正文不变',
    rej.ok === true && rej.proposal.status === 'rejected'
      && fs.readFileSync(contractPath, 'utf-8') === before)

  const pr2 = parseTool(tools.handleMCPToolCall('spec_propose', {
    project: 'spec-demo', title: '再加一条', reason: '测试',
    entries: [{ id: 'S-03', text: '允许 Redis 缓存' }],
    outOfScope: [{ id: 'OUT-02', text: '不做移动端' }],
  }))
  const acc = spec.decideSpecProposal('spec-demo', pr2.proposal.id, true)
  check('★★★ 用户采纳提议：并入条目 + 版本 +1',
    acc.ok === true && acc.proposal.status === 'accepted' && acc.spec
      && acc.spec.version === 2
      && acc.spec.entries.some((e) => e.id === 'S-03' && /Redis/.test(e.text))
      && acc.spec.outOfScope.some((e) => e.id === 'OUT-02'),
    JSON.stringify(acc).slice(0, 300))
}

// ⑤ 卡引用 Spec 的闸
{
  const rNo = spec.cardSpecRefError('spec-demo', '普通正文，没引用规范条目')
  check('★★ 已有 Spec 的项目：卡正文没写 Spec: S-xx → 拒（spec-required）', rNo.required === true && rNo.ok === false && /Spec: S-01/.test(rNo.error || ''))
  const rYes = spec.cardSpecRefError('spec-demo', '正文\nSpec: S-01\n')
  check('★ 写了 `Spec: S-01` → 放行', rYes.required === true && rYes.ok === true)
  const rOther = spec.cardSpecRefError('no-spec-proj', '普通正文')
  check('★ 没建 Spec 的项目暂不拦（老项目不被一刀切停摆）', rOther.required === false && rOther.ok === true)
}

// ⑥ MCP 工具面
{
  const names = tools.MCP_TOOLS.map((t) => t.name)
  check('★★ 工具表新增 spec_get / spec_propose，且没有 spec_save（AI 不能改规范正文）',
    names.includes('spec_get') && names.includes('spec_propose') && !names.includes('spec_save'))
  const noProj = parseTool(tools.handleMCPToolCall('spec_get', {}))
  check('★ spec_get 缺 project 报错', noProj.ok === false)
  const badProp = parseTool(tools.handleMCPToolCall('spec_propose', { project: 'spec-demo', title: '空', reason: '空' }))
  check('★ spec_propose 没有条目时报错（不落空提议）', badProp.ok === false)
  const cpSrc = fs.readFileSync(path.join(DIST, 'main', 'services', 'contextPack.js'), 'utf-8')
  check('★★ 派单组装真的调用 renderSpecForDispatch（不是只写了个函数没人用）',
    /renderSpecForDispatch/.test(cpSrc))
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail) { console.log('失败项：'); for (const f of failures) console.log('  - ' + f) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
