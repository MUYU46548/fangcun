#!/usr/bin/env node
/**
 * 现场闸 · registry 绑定（2026-12-06 · P26）
 *
 * 这一条专治“只对方寸自己生效的废物功能”：
 * 绑定必须走 `registry.yaml` 的 repo，**司天 / 绒花墨坊这些别的项目也要能绑**；
 * 未绑定的会话必须零影响（显式 unbound，不拦）。
 *
 * 运行：node scripts/test/e2e-registry-bind.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pathToFileURL } = require('url')

const REPO = path.resolve(__dirname, '..', '..')
const PLUGIN = path.resolve(REPO, '..', 'dsh-fangcun')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

async function main() {
  console.log('== 现场闸 · 绑定 ==')
  if (!check('★★ 插件 gate.js 在（同级仓 dsh-fangcun）', fs.existsSync(path.join(PLUGIN, 'lib', 'gate.js')), PLUGIN)) {
    console.log(`\nRESULT ${pass} / ${fail}`)
    process.exit(1)
  }
  const gate = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'gate.js')).href)
  const dispatch = await import(pathToFileURL(path.join(PLUGIN, 'lib', 'dispatch.js')).href)

  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-bind-'))
  fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
    'members: []',
    'projects:',
    '  - id: fangcun-base',
    '    name: 方寸',
    '    repo: E:/CODE/CangKu/fangcun',
    '  - id: sitian',
    '    name: 司天',
    '    repo: "E:\\\\CODE\\\\CangKu\\\\SiTian"',
    '  - id: ronghuamofang',
    '    name: 绒花墨坊',
    '    repo: E:/CODE/CangKu/ronghuamofang',
    'released: []',
  ].join('\n'), 'utf-8')
  const projects = dispatch.projectReposOf(TMP)
  check('★★ registry 解析出 3 个项目（不是只认方寸）', projects.length === 3, JSON.stringify(projects))
  check('★★ 司天 repo 能从 YAML 双引号里还原',
    projects.some((p) => p.id === 'sitian' && /SiTian$/.test(String(p.repo).replace(/\\/g, '/'))),
    JSON.stringify(projects))
  check('★★ 绒花墨坊也在', projects.some((p) => p.id === 'ronghuamofang'))

  for (const p of projects) {
    const b = gate.bindProject({ cwd: p.repo + '/sub', projects })
    check(`★★ cwd 落在 ${p.id} 的 repo 下 → 绑定 ${p.id}`,
      b.bound === true && b.project === p.id, JSON.stringify(b))
  }
  check('★★ 未绑定 cwd → 显式 unbound（不拦）',
    gate.bindProject({ cwd: 'C:/Users/muyu', projects }).bound === false)
  check('★ 相邻目录不误绑（C:/foo 不命中 C:/foobar）',
    gate.isUnder('E:/CODE/CangKu/fangcun-other', 'E:/CODE/CangKu/fangcun') === false)

  // 写前闸：只对绑定项目生效
  const bound = { cwd: 'E:/CODE/CangKu/SiTian/src', projects }
  const deny = gate.gateToolCall({ ...bound, tool: 'write', contextLoaded: false })
  check('★★ 司天会话写文件前没读 context → deny', deny.kind === 'deny' && deny.info.code === 'need-context', JSON.stringify(deny))
  const allow = gate.gateToolCall({ ...bound, tool: 'write', contextLoaded: true })
  check('★★ 读过 context → allow', allow.kind === 'allow', JSON.stringify(allow))
  const unbound = gate.gateToolCall({ cwd: 'C:/tmp', projects, tool: 'write', contextLoaded: false })
  check('★★ 未绑定会话写文件 → 不拦', unbound.kind === 'allow' && unbound.bound === false, JSON.stringify(unbound))

  // 阶段卡：无 deck 不许落
  const noDeck = gate.gateToolCall({ ...bound, tool: 'stage_plan_propose', args: {} })
  check('★★ 阶段卡无 deck → deny', noDeck.kind === 'deny' && noDeck.info.code === 'need-deck', JSON.stringify(noDeck))
  const deckOk = gate.gateToolCall({ ...bound, tool: 'stage_plan_propose', args: { deck: '已批准卷' } })
  check('★★ 带已批准卷 → allow', deckOk.kind === 'allow', JSON.stringify(deckOk))

  // 接线：三个 hook 真注册
  const sg = fs.readFileSync(path.join(PLUGIN, 'lib', 'sessionGate.js'), 'utf-8')
  check('★★ tools/pre-execute 真注册', /tools\/pre-execute/.test(sg))
  check('★★ agent/created 真注册', /agent\/created/.test(sg))
  check('★★ agent/turn-stopping 真注册', /agent\/turn-stopping/.test(sg))
  check('★★ 只 deny，不用 ask（本机 approval: never）', !/kind:\s*'ask'/.test(sg))
  const idx = fs.readFileSync(path.join(PLUGIN, 'lib', 'index.js'), 'utf-8')
  check('★★ index.js 真装上现场闸', /installSessionGate\(/.test(idx))

  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
  console.log('')
  if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
  console.log(`RESULT ${pass} / ${pass + fail}`)
  process.exit(fail ? 1 : 0)
}

main().catch((e) => {
  console.error(e && e.stack ? e.stack : String(e))
  process.exit(1)
})
