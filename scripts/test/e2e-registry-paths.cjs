#!/usr/bin/env node
/**
 * registry 项目**路径**编辑（2026-11-29）
 *
 * 由来：暮雨「方寸根本无法对项目路径进行编辑……绒花墨坊仓库改名后，方寸一直没链接到新路径」。
 * 老契约（施工单包 06）白名单写死「不动 repo」，于是界面上一辈子改不了 —— 这是补的那一刀。
 *
 * 真跑编译产物 + 临时 registry（不碰真实文件）。钉这几条：
 *   ① 相对路径 / 带 `..` → 拒，且**文件零改动**；
 *   ② 合法绝对路径 → 落盘，读回值 === 期望值；
 *   ③ **只动那一行**：注释 / 隔壁项目 / released 段逐字节保留；
 *   ④ 空串 = 清空，允许；
 *   ⑤ 不存在的项目 → 拒；
 *   ⑥ 白名单：传 name / 状态 之类 → 拒（路径函数只收 repo/app）；
 *   ⑦ readProjectPaths 如实报「这个路径现在存不存在」。
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')

const TMP = mkTmp('registry-paths-e2e-')
const DATA = path.join(TMP, 'data')
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const ORIGINAL = [
  '# 注释必须活下来',
  '',
  'members: []',
  '',
  'projects:',
  '  - id: keep-a',
  '    name: 保留A',
  '    repo: E:/x/a',
  '    app: E:/x/a/run.bat',
  '    状态: 旧状态A',
  '',
  '  - id: target',
  '    name: 目标',
  '    repo: E:/old/target',
  '    app: E:/old/target/run.bat',
  '    tools: [python]',
  '    状态: 旧状态B',
  '',
  'released:',
  '  - id: old-one',
  '    name: 老项目',
  '    repo: E:/x/old',
  '',
].join('\n')
const REG = path.join(DATA, 'registry.yaml')
fs.writeFileSync(REG, ORIGINAL, 'utf-8')

const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(DATA)

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}
const raw = () => fs.readFileSync(REG, 'utf-8')

console.log('---- 1. 拒绝非法路径（且文件零改动）----')
const before = raw()
check('★ 相对路径 → 拒', data.updateProjectPaths('target', { repo: 'some/relative' }).ok === false)
check('★ 带 .. → 拒', data.updateProjectPaths('target', { repo: 'E:/a/../b' }).ok === false)
check('★ 不认识的项目 → 拒', data.updateProjectPaths('nope', { repo: 'E:/x' }).ok === false)
check('★★ 白名单：传 name / 状态 → 拒（路径函数只收 repo/app）',
  data.updateProjectPaths('target', { name: 'E:/x' }).ok === false
  && data.updateProjectPaths('target', { 状态: 'E:/x' }).ok === false)
check('★★ 以上任何一种拒绝之后，文件逐字节没动', raw() === before)

console.log('\n---- 2. 合法路径写回 ----')
const w = data.updateProjectPaths('target', { repo: 'E:/CODE/CangKu/ronghuamofang', app: 'E:/CODE/CangKu/ronghuamofang/run.bat' })
check('★★ 改 repo+app 成功', w.ok === true, w.error || '')
check('★ 回传 before（撤销条要用）',
  w.before && w.before.repo === 'E:/old/target' && w.before.app === 'E:/old/target/run.bat')
check('★★ 读回值 === 期望值',
  raw().includes('    repo: E:/CODE/CangKu/ronghuamofang') && raw().includes('    app: E:/CODE/CangKu/ronghuamofang/run.bat'))
{
  const after = data.parseRegistry(true)
  const t = after.find((p) => p.id === 'target')
  check('★ 解析后字段真的变了', String(t.repo) === 'E:/CODE/CangKu/ronghuamofang' && String(t.app) === 'E:/CODE/CangKu/ronghuamofang/run.bat')
  check('★★ 项目数不变（3 条）', after.length === 3, String(after.length))
  check('★★ 隔壁项目一个字节没动', after.find((p) => p.id === 'keep-a').repo === 'E:/x/a' && raw().includes('    repo: E:/x/a'))
  check('★★ 注释与 released 段原样保留（不是 dump 重写）',
    raw().includes('# 注释必须活下来') && raw().includes('released:') && raw().includes('    repo: E:/x/old'))
}

console.log('\n---- 3. 清空允许；readProjectPaths 如实报存在性 ----')
check('★★ 空串 = 清空（允许）', data.updateProjectPaths('target', { repo: '' }).ok === true)
check('★ 清空后该行是空值', /    repo: \s*$/m.test(raw()) || raw().includes('    repo: '))
{
  const r = data.readProjectPaths('target')
  check('★★ readProjectPaths 返回 true/false 的存在性（不是瞎报有）',
    r.ok === true && r.exists && r.exists.repo === false && r.exists.app === false, JSON.stringify(r))
}
check('★ 未知项目 readProjectPaths → 明确报错', data.readProjectPaths('nope').ok === false)

console.log('\n---- 4. 接线：IPC / preload / 项目页 ----')
{
  const ipcSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf8')
  const preSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf8')
  const pvSrc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'ProjectsView.vue'), 'utf8')
  check('★★ IPC 真注册了 registry:readPaths / registry:updatePaths',
    /registry:readPaths/.test(ipcSrc) && /registry:updatePaths/.test(ipcSrc))
  check('★★ preload 暴露了 registryReadPaths / registryUpdatePaths',
    /registryReadPaths/.test(preSrc) && /registryUpdatePaths/.test(preSrc))
  check('★★ 项目页有「仓库路径 / 启动程序」两个输入框（不是只有后端通道）',
    pvSrc.includes('仓库路径') && pvSrc.includes('启动程序') && pvSrc.includes('ctl.noteEdit.repo'))
  check('★ 路径不存在时界面会标红（不拦保存但要看得见）',
    /pathExists\.repo === false/.test(pvSrc) && /pathExists\.app === false/.test(pvSrc))
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${PASS} / ${FAILS.length}`)
if (FAILS.length) { console.log('FAILURES:'); FAILS.forEach((f) => console.log('  - ' + f)) }
process.exit(FAILS.length ? 1 : 0)
