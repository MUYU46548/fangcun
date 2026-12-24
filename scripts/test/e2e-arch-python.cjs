#!/usr/bin/env node
/**
 * 架构图扫描：Python 仓库（2026-12-24 · 卡 27f7fdcb）
 *
 * 真跑编译产物 `projectArch.js` + `archGraph.js`，夹具是临时 Python 项目：
 *   · 语言探测：pyproject.toml + .py 占比 → language='python'（不按目录名猜）
 *   · 目录级 import：from pyfixture.api import router / from utils.io import read_text → 连线 ≥2
 *   · 入口：pyproject 的 [project.scripts] + __main__.py 都进 entries
 *   · 图上证据来源写明 “Python import”，不缺 package.json（原文误报“不是 Node 项目”）
 *   · 端口：app.run(port=8123) 进 ports
 *   · 只读：扫描前后文件字节数与 mtime 不变
 *
 * 运行：node scripts/test/e2e-arch-python.cjs（先 cd desktop && npm run build）
 */
const fs = require('fs')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = mkTmp('arch-py-')
const DATA = path.join(TMP, 'data')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')
for (const d of [DATA, path.join(DATA, 'task-data'), process.env.FC_TEST_USERDATA]) fs.mkdirSync(d, { recursive: true })
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const SCANNER = path.join(DIST, 'main', 'services', 'projectArch.js')
const GRAPH = path.join(DIST, 'shared', 'archGraph.js')
if (![SCANNER, GRAPH].every((p) => fs.existsSync(p))) {
  console.log('FAIL  编译产物存在（先跑 cd desktop && npm run build）')
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const arch = require(SCANNER)
const G = require(GRAPH)

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) } else {
    fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
  return !!cond
}

function makeFixture() {
  const root = path.join(TMP, 'pyrepo')
  const w = (rel, text) => {
    const p = path.join(root, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, text, 'utf8')
  }
  w('pyproject.toml', [
    '[project]',
    'name = "pyfixture"',
    'version = "0.1.0"',
    '',
    '[project.scripts]',
    'pyfixture = "pyfixture.cli:main"',
    '',
  ].join('\n'))
  w('requirements.txt', 'fastapi==0.1\nuvicorn\n')
  w('src/pyfixture/__init__.py', '')
  w('src/pyfixture/__main__.py', [
    'from pyfixture.cli import main',
    'if __name__ == "__main__":',
    '    main()',
    '',
  ].join('\n'))
  w('src/pyfixture/cli.py', [
    'from pyfixture.api import router',
    'from pyfixture.services import core',
    'import pyfixture.models as models',
    '',
    'def main():',
    '    app.run(port=8123)',
    '    return router, core, models',
    '',
  ].join('\n'))
  w('src/pyfixture/api/__init__.py', '')
  w('src/pyfixture/api/router.py', [
    'from pyfixture.services.core import load_items',
    'from pyfixture import models',
    '',
    'def handle():',
    '    return (load_items(), models.Item)',
    '',
  ].join('\n'))
  w('src/pyfixture/services/__init__.py', '')
  w('src/pyfixture/services/core.py', [
    'from pyfixture.models import Item',
    '',
    'def load_items():',
    '    return Item()',
    '',
  ].join('\n'))
  w('src/pyfixture/models.py', [
    'class Item:',
    '    pass',
    '',
  ].join('\n'))
  w('scripts/tools/report.py', [
    'from utils.io import read_text',
    '',
    'def build_report(p):',
    '    return read_text(p)',
    '',
  ].join('\n'))
  w('scripts/utils/__init__.py', '')
  w('scripts/utils/io.py', [
    'def read_text(p):',
    '    return str(p)',
    '',
  ].join('\n'))
  w('README.md', '# python fixture\n')
  return root
}

console.log('== 架构图扫描：Python 仓库 ==')
const root = makeFixture()
const before = new Map()
for (const f of ['pyproject.toml', 'src/pyfixture/cli.py', 'scripts/utils/io.py']) {
  const p = path.join(root, f)
  const st = fs.statSync(p)
  before.set(f, { size: st.size, mtimeMs: st.mtimeMs })
}

const facts = arch.scanProject(root)
check('★★ 语言探测 = python（pyproject.toml + .py 占比）', facts.language === 'python', String(facts.language))
check('★ 语言依据写明 pyproject.toml / requirements.txt / 文件数',
  (facts.languageEvidence || []).some((x) => /pyproject\.toml/.test(x)) &&
  (facts.languageEvidence || []).some((x) => /\.py 文件 \d+ 个/.test(x)),
  JSON.stringify(facts.languageEvidence || []))
check('★★ 扫描到 .py 文件（不再是 0）', facts.scannedFiles >= 8, String(facts.scannedFiles))
check('★★ 目录里出现 Python 子包节点（src/pyfixture/api、scripts/utils）',
  facts.dirs.some((d) => d.path === 'src/pyfixture/api') && facts.dirs.some((d) => d.path === 'scripts/utils'),
  JSON.stringify(facts.dirs.map((d) => d.path)))

const pyEdges = (facts.imports || []).filter((e) => e.via === 'python')
check('★★ Python import 目录级连线 ≥ 2', pyEdges.length >= 2, JSON.stringify(facts.imports))
check('★★ api → services 连线来自 from pyfixture.services.core import load_items',
  pyEdges.some((e) => e.from === 'src/pyfixture/api' && e.to === 'src/pyfixture/services' && e.count >= 1) &&
  pyEdges.some((e) => e.from === 'src/pyfixture/api' && e.to === 'src/pyfixture/services' && e.samples.some((s) => /load_items/.test(s))),
  JSON.stringify(pyEdges.filter((e) => e.from === 'src/pyfixture/api')))
check('★★ scripts 里 from utils.io import → scripts/tools → scripts/utils',
  pyEdges.some((e) => e.from === 'scripts/tools' && e.to === 'scripts/utils'),
  JSON.stringify(pyEdges.filter((e) => e.from === 'scripts/tools')))
check('★ 所有连线标了 via=python', pyEdges.length === (facts.imports || []).length, JSON.stringify(facts.imports.map((e) => e.via)))

check('★★ 入口：pyproject [project.scripts] 解析出 src/pyfixture/cli.py',
  facts.entries.includes('src/pyfixture/cli.py'), JSON.stringify(facts.entries))
check('★★ 入口：__main__.py 也在 entries 里',
  facts.entries.includes('src/pyfixture/__main__.py'), JSON.stringify(facts.entries))
check('★ 端口：app.run(port=8123) 被抓到', (facts.ports || []).some((p) => p.port === 8123), JSON.stringify(facts.ports || []))

const graph = G.buildArchGraph(facts)
check('★★ 图上不缺 package.json（Python 项目不再误报“不是 Node 项目”）',
  !graph.missing.some((m) => m.what === 'package.json'), JSON.stringify(graph.missing))
check('★★ 图上连线标签写明 Python import', graph.edges.some((e) => /^Python import ×/.test(e.label)),
  JSON.stringify(graph.edges.map((e) => e.label)))
check('★★ 图上证据行写明 Python import 来源', graph.evidence.some((x) => /Python import/.test(x)), JSON.stringify(graph.evidence))
check('★ 图副标题标明证据来自 Python import', /Python import/.test(graph.subtitle), graph.subtitle)
check('★ 入口节点存在', graph.nodes.some((n) => n.id === '__entry__' && n.files >= 2), JSON.stringify(graph.nodes.map((n) => n.id)))

// 只读
let unchanged = true
for (const [rel, b] of before) {
  const st = fs.statSync(path.join(root, rel))
  if (st.size !== b.size || st.mtimeMs !== b.mtimeMs) unchanged = false
}
check('★ 只读：扫描前后文件字节数与 mtime 不变', unchanged)

// 源码守卫：语言探测依据确实写了 pyproject.toml
const src = fs.readFileSync(path.join(REPO, 'desktop/src/main/services/projectArch.ts'), 'utf8')
check('★ 源码含 pyproject.toml（卡上的 str 判据）', src.includes('pyproject.toml'))
const srcCode = src.split(/\r?\n/).filter((l) => !/^\s*(?:\*|\/\/|\/\*)/.test(l)).join('\n')
check('★ 扫描器仍然只读（代码行无 writeFileSync/rmSync/mkdirSync）',
  !/\b(?:fs\.)?(writeFileSync|appendFileSync|rmSync|unlinkSync|mkdirSync)\b/.test(srcCode))

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((x) => console.log('  · ' + x))
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
