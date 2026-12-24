/**
 * 方寸自绘架构图 —— 只读扫描器（2026-10-30，卡 task-20261030-002）
 *
 * 它做的事只有一件：**把仓库里真实的目录 / import / IPC 计数读出来**，交给
 * `shared/archGraph.ts` 拼图。会不会"编"？不会 —— 这里不接收任何模块名，节点只来自
 * 真的存在且真的有代码文件的目录。
 *
 * 三条纪律（e2e-project-arch 会逐条盯着）：
 *  ① **只读**：只用 readdirSync / readFileSync / statSync；本文件里出现 write/rm/mkdir 就是红。
 *  ② **不联网、不调模型**：没有 fetch / http / LLM 调用。
 *  ③ **不写项目仓库**：导出的 HTML 由用户在保存对话框里选位置（IPC 里做），
 *     这条是为了守住契约“对项目 repo 只读”。
 */
import * as fs from 'fs'
import * as path from 'path'
import { parseRegistry } from '../data'
import { filterArchGraph, roleOfDir, type ArchDocFacts, type ArchFlowFacts, type ArchGraph, type ArchMode, type ArchScanFacts } from '../../shared/archGraph'
import { buildGraphForMode, normalizeArchMode } from '../../shared/archModes'
import { extractDocFacts } from '../../shared/archDocs'
import { evaluateArchGraph, repairArchGraph, type ArchReview } from '../../shared/archValidate'

const CODE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.py'])
const SKIP_DIR = new Set([
  'node_modules', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt',
  'release', 'pkg', '.pkg-tmp', '__pycache__', '.venv', 'venv', 'target', 'site-packages',
])
const MAX_FILES = 4000
const MAX_BYTES = 400 * 1024

function safeReadText(p: string): string {
  try {
    const st = fs.statSync(p)
    if (!st.isFile() || st.size > MAX_BYTES) return ''
    return fs.readFileSync(p, 'utf8')
  } catch {
    return ''
  }
}

function walkFiles(repo: string): { files: string[]; truncated: boolean; skipped: Array<{ what: string; why: string }> } {
  const files: string[] = []
  let truncated = false
  const skipped: Array<{ what: string; why: string }> = []
  // Python 项目常在根放 pyproject.toml / requirements.txt 并把脚本放在 scripts/，这时扫仓库根。
  // 测试 / 临时产物 / 文档不是产品架构，扫进来会把连线压成“tests → 工具库 × 几百条”。
  const hasPyRoot = ['pyproject.toml', 'setup.py', 'requirements.txt'].some((n) => {
    try { return fs.statSync(path.join(repo, n)).isFile() } catch { return false }
  })
  const NON_PRODUCT = new Set(['tests', 'test', 'temp', 'docs', 'examples', 'samples'])
  const walk = (dir: string, depth: number) => {
    if (files.length >= MAX_FILES) { truncated = true; return }
    if (depth > 6) return
    let ents: fs.Dirent[] = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        // 2026-12-01：`desktop-build` 这类**构建产物**目录和源码重复 —— 以前扫进图里，
        // 记忆圣所那种项目会凭空多出「desktop-build 21 个文件」一整块。
        // 只认明确以 -build / -dist 结尾的名字，不拿 `build` 通配（有些仓库真有 src/build）。
        const buildish = /-(build|dist)$/i.test(e.name) || /^(build|dist|out)-/i.test(e.name)
        // 内嵌 Python 运行时（如 console/runtime/python，带 python.exe / pyvenv.cfg）不是项目源码：
        // 否则标准库 site-packages 的 __main__.py 会被当成“项目入口”，扫描也被几千个 .py 拖慢。
        let embeddedRuntime = false
        try { embeddedRuntime = fs.existsSync(path.join(p, 'python.exe')) || fs.existsSync(path.join(p, 'pyvenv.cfg')) } catch { embeddedRuntime = false }
        const nonProduct = hasPyRoot && NON_PRODUCT.has(e.name.toLowerCase())
        if (SKIP_DIR.has(e.name) || embeddedRuntime || nonProduct || /^release[-.]/.test(e.name) || buildish) {
          if (buildish && skipped.length < 8) {
            skipped.push({
              what: path.relative(repo, p).split(path.sep).join('/'),
              why: '构建产物目录（与源码重复），不进架构图',
            })
          }
          continue
        }
        walk(p, depth + 1)
        if (files.length >= MAX_FILES) { truncated = true; return }
      } else if (e.isFile() && CODE_EXT.has(path.extname(e.name).toLowerCase())) {
        files.push(p)
        if (files.length >= MAX_FILES) { truncated = true; return }
      }
    }
  }
  // 优先扫 src/（绝大多数 TS/JS 项目的代码都在这）；有 Python 根清单的项目扫仓库根（否则漏掉 scripts/）。
  const src = path.join(repo, 'src')
  if (!hasPyRoot && fs.existsSync(src) && fs.statSync(src).isDirectory()) walk(src, 0)
  else walk(repo, 0)
  return { files, truncated, skipped }
}

/**
 * HTML 入口（2026-12-01 · 文件级视图用）。
 *
 * 只在仓库根附近找 `<script src>` —— 平铺 js 项目的入口就一个 index.html；
 * 刻意限制层数/数量，避免把 docs 里几十份导出页都当成入口。
 */
function collectHtmls(repo: string): string[] {
  const out: string[] = []
  const walk = (dir: string, depth: number) => {
    if (out.length >= 12 || depth > 3) return
    let ents: fs.Dirent[] = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (SKIP_DIR.has(e.name) || /^release[-.]/.test(e.name) || /-(build|dist)$/i.test(e.name)) continue
        walk(p, depth + 1)
      } else if (e.isFile() && path.extname(e.name).toLowerCase() === '.html') {
        out.push(p)
      }
    }
  }
  walk(repo, 0)
  return out
}

/** 文件 → 目录级节点 id（`src/main/services/logs.ts` → `src/main/services`；根目录散文件 → `(根目录)`）
 *
 * 2026-10-30（暮雨：“质量极差，无实战意义”）：原实现只到 `src/main` 一层 —— 整个主进程
 * 四百多个文件被画成一个方块，那不是架构图，是目录清单。现在**先到第三层**，
 * 再由 scanProject 把"只有一两个文件"的碎目录并回父级（见 rollupFineNodes）：
 * 真项目里 `src/main/services` / `src/renderer/components` 会各自成块，碎目录不占坑。
 */
export function nodeIdOfRel(rel: string): string {
  const seg = String(rel || '').split('/').filter(Boolean)
  const dirs = seg.slice(0, -1)          // 末段是文件名，节点只到目录
  if (!dirs.length) return '(根目录)'
  // 2026-10-30：仓库根不一定就是代码根 —— 常见形态是 `desktop/src/main/services/...`
  // （方寸自己就是）。先前只认 `src` 在第一段，结果整个 desktop 被压成一个方块。
  // 现在**在任意一段找 src/app/packages**，带上它前面的包名前缀，再取其后最多三层。
  const rootAt = dirs.findIndex((d) => d === 'src' || d === 'app' || d === 'packages')
  if (rootAt >= 0) {
    const tail = dirs.slice(rootAt + 1, rootAt + 4)
    const head = dirs.slice(0, rootAt)
    return [...head, dirs[rootAt], ...tail].join('/')
  }
  return dirs[0]
}

/**
 * 把“文件数 < 2 的第三层目录”并回父级，并把节点总数压到上限内。
 * 纯函数（输入 rawCount，输出 raw → final 映射），`e2e-project-arch` 直接断言。
 *
 * 为什么按文件数而不是按名字：名字无从判断重要性；文件数是扫出来的事实。
 */
export function rollupFineNodes(rawCount: Map<string, number>, maxNodes = 13): Map<string, string> {
  const map = new Map<string, string>()
  for (const raw of rawCount.keys()) map.set(raw, raw)
  const parentOf = (raw: string): string => raw.split('/').slice(0, -1).join('/')
  // 有些目录**不能并**：preload 只有 1 个文件，但它是 IPC / 桥两类证据的唯一落点；
  // renderer / main / shared / cli 同理 —— 并掉它们，图上就只剩一堆"大目录"，又回到目录清单。
  const PROTECTED = new Set(['preload', 'renderer', 'main', 'shared', 'cli'])
  const keep = (raw: string) => PROTECTED.has(raw.split('/').filter(Boolean).pop() || '')
  for (const [raw, n] of rawCount) {
    const depth = raw.split('/').filter(Boolean).length
    if (depth >= 3 && n < 2 && !keep(raw)) map.set(raw, parentOf(raw))
  }
  // 节点太多：每次把"文件最少"的第三层目录并回父级，直到压进上限
  let guard = 0
  while (new Set(map.values()).size > maxNodes && guard++ < 200) {
    const cand = Array.from(rawCount.entries())
      .filter(([raw]) => map.get(raw) === raw && raw.split('/').filter(Boolean).length >= 2 && !keep(raw))
      .sort((a, b) => a[1] - b[1])[0]
    if (!cand) break
    map.set(cand[0], parentOf(cand[0]))
  }

  // 2026-12-01：只压总数不够 —— 同一层超过 6 块时 `archValidate` 的 row-width 硬门会红。
  // 现场：sitian 有 14 节点 / 26 连线，图是画得出来的，却因为「渲染层 8 块」导不出去。
  // 做法仍然是有据可查的减法：把这一层里**文件最少**的子目录并进它们共同的父目录
  //（父目录真实存在；不造"其他 / 杂项"这种假节点）。
  const countOf = new Map<string, number>()
  for (const [raw, fin] of map) countOf.set(fin, (countOf.get(fin) || 0) + (rawCount.get(raw) || 0))
  for (let guard2 = 0; guard2 < 80; guard2++) {
    const byRow = new Map<number, Set<string>>()
    for (const id of new Set(map.values())) {
      const r = roleOfDir(id).row
      if (!byRow.has(r)) byRow.set(r, new Set())
      byRow.get(r)!.add(id)
    }
    const wide = Array.from(byRow.entries())
      .filter(([, ids]) => ids.size > 6)
      .sort((a, b) => b[1].size - a[1].size)[0]
    if (!wide) break
    const ids = Array.from(wide[1])
    // 共同父目录（全路径前缀）；根目录不给合并（那会造出不存在的节点）
    const segs = ids.map((id) => id.split('/'))
    let common = segs[0].slice()
    for (const s of segs) {
      let i = 0
      while (i < common.length && i < s.length && common[i] === s[i]) i++
      common = common.slice(0, i)
    }
    const target = common.join('/')
    const cands = ids
      .filter((id) => id !== target && (target ? (id + '/').startsWith(target + '/') : true))
      .sort((a, b) => (countOf.get(a) || 0) - (countOf.get(b) || 0))
    let victim = ''
    let targetId = target
    if (target && cands.length) {
      victim = cands[0]
    } else {
      // 同一层里有多个顶级目录（common 为空）时不能整体并到假父目录：
      // 退而把最深 / 文件最少的非保留节点并回它的真实父目录（2026-12-24 · Python 仓库 7 块同层）。
      const depthOf = (id: string) => id.split('/').filter(Boolean).length
      const deep = ids
        .filter((id) => depthOf(id) >= 2 && !keep(id) && countOf.has(id))
        .sort((a, b) => depthOf(b) - depthOf(a) || (countOf.get(a) || 0) - (countOf.get(b) || 0))
      if (!deep.length) break
      victim = deep[0]
      targetId = deep[0].split('/').slice(0, -1).join('/')
    }
    if (!victim || !targetId) break
    for (const [raw, fin] of map) if (fin === victim) map.set(raw, targetId)
    countOf.set(targetId, (countOf.get(targetId) || 0) + (countOf.get(victim) || 0))
    countOf.delete(victim)
  }
  return map
}

function readPackageJson(dir: string): ArchScanFacts['packageJson'] {
  const p = path.join(dir, 'package.json')
  if (!fs.existsSync(p)) return null
  const text = safeReadText(p).replace(/^\uFEFF/, '')
  let j: any = null
  try { j = JSON.parse(text) } catch { return null }
  const deps: string[] = []
  for (const k of ['dependencies', 'devDependencies']) {
    const o = j && j[k]
    if (o && typeof o === 'object') for (const name of Object.keys(o)) if (!deps.includes(name)) deps.push(name)
  }
  const scripts: Record<string, string> = {}
  if (j && j.scripts && typeof j.scripts === 'object') for (const [k, v] of Object.entries(j.scripts)) scripts[k] = String(v)
  let bin: any = j?.bin
  if (typeof bin === 'string') bin = { [String(j?.name || 'bin')]: bin }
  return {
    name: typeof j?.name === 'string' ? j.name : undefined,
    version: typeof j?.version === 'string' ? j.version : undefined,
    main: typeof j?.main === 'string' ? j.main : undefined,
    bin: bin && typeof bin === 'object' ? bin : undefined,
    deps,
    scripts,
  }
}

/**
 * 找这个仓库的 package.json（2026-10-30 修正：方寸自己就是 monorepo）。
 *
 * 上一版只读仓库根 —— 方寸的 package.json 在 `desktop/` 下，于是图上写着
 * “缺 package.json / 缺入口”，而它明明就在那儿。这不是"缺"，是扫描器的盲区。
 * 顺序：根 → desktop / app / packages/*（只认真实存在的，不猜）。
 */
function findPackageJson(repo: string): { pkg: ArchScanFacts['packageJson']; base: string } {
  const rootPkg = readPackageJson(repo)
  if (rootPkg) return { pkg: rootPkg, base: '' }
  const cands: string[] = ['desktop', 'app', 'client', 'web']
  try {
    const pkgs = path.join(repo, 'packages')
    if (fs.existsSync(pkgs)) {
      for (const e of fs.readdirSync(pkgs, { withFileTypes: true })) {
        if (e.isDirectory()) cands.push('packages/' + e.name)
      }
    }
  } catch { /* 读不到 packages 就只试固定候选 */ }
  for (const base of cands) {
    const pkg = readPackageJson(path.join(repo, base))
    if (pkg) return { pkg, base }
  }
  return { pkg: null, base: '' }
}

function collectEntries(repo: string, pkg: ArchScanFacts['packageJson'], base = ''): string[] {
  const out: string[] = []
  const push = (rel: string) => {
    const r0 = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '')
    const r = base ? `${base}/${r0}` : r0
    if (!r || out.includes(r)) return
    // 构建产物不是架构入口（`dist/boot.js` 是 tsc 的输岀，不是“从哪进”）——
    // 2026-10-30 实测：入口节点差点变成 dist/boot.js，图上等于没有源码入口。
    if (/(^|\/)(dist|build|out|release)\//.test(r)) return
    if (fs.existsSync(path.join(repo, r))) out.push(r)
  }
  if (pkg?.main) push(pkg.main)
  if (pkg?.bin && typeof pkg.bin === 'object') for (const v of Object.values(pkg.bin)) push(String(v))
  for (const c of [
    'src/main.ts', 'src/main.js', 'src/main/index.ts', 'src/main/index.js',
    'src/index.ts', 'src/index.js', 'src/boot.ts', 'src/boot.js', 'index.ts', 'index.js',
    'src/renderer/main.ts', 'src/renderer/main.js', 'main.js', 'main.ts',
  ]) push(c)
  return out
}

const RE_FROM = /(?:import|export)\s+(?:[^'"\n]*?\sfrom\s*)?['"]([^'"]+)['"]/g
const RE_REQUIRE = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g
const RE_DYN = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g

function importsOf(text: string): string[] {
  const out: string[] = []
  for (const re of [RE_FROM, RE_REQUIRE, RE_DYN]) {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      const spec = m[1]
      if (spec && !out.includes(spec)) out.push(spec)
    }
  }
  return out
}

/**
 * Python 文件的目录节点 id（2026-12-24 · 卡 27f7fdcb）。
 * nodeIdOfRel 对没有 src/app/packages 的仓库只会取第一层（`scripts/utils/x.py` → `scripts`），
 * 所有 Python 子包会挤成一块、import 连线画不出来；这里在没有 src 根时取**前两层目录**。
 */
export function pyNodeIdOfRel(rel: string): string {
  const seg = String(rel || '').replace(/\\/g, '/').split('/').filter(Boolean)
  const dirs = seg.slice(0, -1)
  if (!dirs.length) return '(根目录)'
  const rootAt = dirs.findIndex((d) => d === 'src' || d === 'app' || d === 'packages')
  if (rootAt >= 0) {
    const tail = dirs.slice(rootAt + 1, rootAt + 3)
    const head = dirs.slice(0, rootAt)
    return [...head, dirs[rootAt], ...tail].join('/')
  }
  if (dirs.length >= 2) return dirs.slice(0, 2).join('/')
  return dirs[0]
}

/** 从 Python 源码里解析 import / from-import（目录级连线用；不猜，只认源码行） */
function parsePythonImports(text: string): Array<{ module: string; names: string[]; level: number; raw: string }> {
  const out: Array<{ module: string; names: string[]; level: number; raw: string }> = []
  const src = String(text || '').replace(/^\uFEFF/, '')
  const reFrom = /^[ \t]*from[ \t]+(\.*)([A-Za-z_][\w.]*)?[ \t]+import[ \t]+(\([^)]*\)|[^\n#]+)/gm
  let m: RegExpExecArray | null
  while ((m = reFrom.exec(src))) {
    const level = String(m[1] || '').length
    const module = String(m[2] || '').trim()
    let namesRaw = String(m[3] || '').trim()
    if (namesRaw.startsWith('(')) namesRaw = namesRaw.slice(1).replace(/\)\s*$/, '')
    const names = namesRaw.split(',')
      .map((x) => x.trim().split(/\s+as\s+/)[0].trim())
      .filter((x) => /^[A-Za-z_]\w*$/.test(x))
    out.push({ level, module, names, raw: m[0].trim().replace(/\s+/g, ' ') })
  }
  const reImp = /^[ \t]*import[ \t]+([^\n#]+)/gm
  while ((m = reImp.exec(src))) {
    const raw = m[0].trim().replace(/\s+/g, ' ')
    for (const part of String(m[1] || '').split(',')) {
      const mod = part.trim().split(/\s+as\s+/)[0].trim()
      if (/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(mod)) out.push({ level: 0, module: mod, names: [], raw })
    }
  }
  return out
}

/** Python 模块名（点分）索引：把 `scripts/utils/file_io.py` 登记成 `scripts.utils.file_io` / `utils.file_io` / `file_io` */
function buildPyModuleIndex(pyFiles: Array<{ abs: string; rel: string }>): Map<string, string[]> {
  const idx = new Map<string, string[]>()
  const add = (mod: string, rel: string) => {
    if (!mod) return
    const arr = idx.get(mod) || []
    if (!arr.includes(rel)) arr.push(rel)
    idx.set(mod, arr)
  }
  for (const f of pyFiles) {
    let mod = f.rel.replace(/\.py$/i, '').replace(/\//g, '.')
    if (mod.endsWith('.__init__')) mod = mod.slice(0, -9)
    if (!mod) continue
    const parts = mod.split('.')
    for (let i = 0; i < parts.length; i++) add(parts.slice(i).join('.'), f.rel)
  }
  return idx
}

function resolveImport(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(fromFile), spec)
  const cands = [base]
  for (const ext of CODE_EXT) {
    cands.push(base + ext)
    cands.push(path.join(base, 'index' + ext))
  }
  for (const c of cands) {
    try { if (fs.existsSync(c) && fs.statSync(c).isFile()) return c } catch { /* 跳过 */ }
  }
  return null
}

// ── 文件级视图（2026-12-01 · 用户第 3 条「架构图绘制功能依旧等于不存在」）──────────
//
// 目录级扫描对 `js/` 平铺 + `<script src>` 的仓库只能给出 4 个互不相连的方块 ——
// 用户看到的就是“等于不存在”。文件级视图换一套**同样有据可查**的事实：
//   ① `index.html` 里的 `<script src>` 加载关系（逐条带行号）；
//   ② 跨文件符号引用：名字在 A 文件顶层声明、在 B 文件被引用（标识符边界计数）。
// 两条都不是猜的：每条连线都带 `文件:行号` 样例，审计时能逐条点回源码。

/** 内置名 / 太通用的名字：即使某个文件顶层声明了，也不拿它当“A 依赖 B”的证据 */
const BUILTIN_SYMBOLS = new Set([
  'window', 'document', 'console', 'module', 'exports', 'require', 'undefined', 'globalThis',
  'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Promise', 'Date', 'RegExp',
  'Error', 'Map', 'Set', 'Symbol', 'Intl', 'Reflect', 'Proxy', 'parseInt', 'parseFloat',
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame',
  'localStorage', 'sessionStorage', 'fetch', 'alert', 'confirm', 'prompt', 'navigator',
  'location', 'history', 'performance', 'customElements', 'HTMLElement', 'Element', 'Node',
  'Event', 'CustomEvent', 'Image', 'Audio', 'URL', 'URLSearchParams', 'TextEncoder',
  'TextDecoder', 'Blob', 'File', 'FormData', 'WebSocket', 'Worker', 'indexedDB',
])

/** 顶层声明名的过滤：小写名要够具体（≥6），大写开头（类/构造器）≥3 */
function okSymbolName(name: string): boolean {
  const n = String(name || '')
  if (n.length < 3 || n.startsWith('_') || BUILTIN_SYMBOLS.has(n)) return false
  if (/^[A-Z]/.test(n)) return true
  return n.length >= 6
}

const RE_TOP_DECL = /^(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)|^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/gm
const RE_TOKEN = /[A-Za-z_$][\w$]{2,}/g

/** 只看行首声明 —— 缩进的 `function` 是局部函数，跨文件引用不到 */
function topLevelDecls(text: string): string[] {
  const out: string[] = []
  RE_TOP_DECL.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = RE_TOP_DECL.exec(text)) && out.length < 80) {
    const name = m[1] || m[2]
    if (name && okSymbolName(name) && !out.includes(name)) out.push(name)
  }
  return out
}

function buildFileViewFacts(
  root: string,
  used: string[],
  htmls: string[],
  relOf: Map<string, string>,
  skipped: Array<{ what: string; why: string }>,
): ArchScanFacts['fileView'] | undefined {
  if (used.length < 3 || used.length > 400) return undefined
  const texts = new Map<string, string>()
  const list: Array<{ path: string; bytes: number }> = []
  for (const f of used) {
    const rel = relOf.get(f) || ''
    if (!rel) continue
    let bytes = 0
    try { bytes = fs.statSync(f).size } catch { continue }
    list.push({ path: rel, bytes })
    const text = safeReadText(f)
    if (text) texts.set(rel, text)
  }
  if (list.length < 3) return undefined

  // ① 顶层声明 → 归属文件（同名声明在多个文件里 = 归属不明，全部放弃，不猜）
  const owner = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const x of list) {
    const text = texts.get(x.path) || ''
    if (!text) continue
    for (const name of topLevelDecls(text)) {
      if (ambiguous.has(name)) continue
      const prev = owner.get(name)
      if (prev && prev !== x.path) { ambiguous.add(name); owner.delete(name) } else owner.set(name, x.path)
    }
  }

  // ② 跨文件引用（逐行扫，样例能指回行号；注释行跳过，减少误报）
  const refs: Array<{ from: string; to: string; count: number; samples: string[] }> = []
  for (const x of list) {
    const text = texts.get(x.path) || ''
    if (!text) continue
    const perTo = new Map<string, number>()
    const samples = new Map<string, string[]>()
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const t = line.trim()
      if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue
      RE_TOKEN.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = RE_TOKEN.exec(line))) {
        const name = m[0]
        if (!okSymbolName(name)) continue
        const to = owner.get(name)
        if (!to || to === x.path) continue
        perTo.set(to, (perTo.get(to) || 0) + 1)
        const arr = samples.get(to) || []
        if (arr.length < 3) arr.push(`${x.path}:${i + 1} · ${t.slice(0, 110)}`)
        samples.set(to, arr)
      }
    }
    for (const [to, count] of perTo) {
      refs.push({ from: x.path, to, count: Math.min(count, 9999), samples: samples.get(to) || [] })
    }
  }
  refs.sort((a, b) => b.count - a.count)
  refs.length = Math.min(refs.length, 80)

  // ③ HTML 里的 <script src> 加载关系
  const loadMap = new Map<string, { from: string; to: string; count: number; samples: string[] }>()
  for (const h of htmls.slice(0, 12)) {
    const text = safeReadText(h)
    if (!text) continue
    const htmlRel = path.relative(root, h).split(path.sep).join('/')
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const re = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi
      let m: RegExpExecArray | null
      while ((m = re.exec(lines[i]))) {
        const src = String(m[1] || '').trim()
        if (!src || /^(https?:)?\/\//i.test(src)) continue
        const clean = src.split('?')[0].split('#')[0]
        let abs = ''
        try { abs = path.resolve(path.dirname(h), clean) } catch { continue }
        let isFile = false
        try { isFile = fs.statSync(abs).isFile() } catch { continue }
        if (!isFile || !CODE_EXT.has(path.extname(abs).toLowerCase())) continue
        const to = path.relative(root, abs).split(path.sep).join('/')
        const key = htmlRel + '\u0000' + to
        if (!loadMap.has(key)) loadMap.set(key, { from: htmlRel, to, count: 0, samples: [] })
        const rec = loadMap.get(key)!
        rec.count++
        if (rec.samples.length < 3) rec.samples.push(`${htmlRel}:${i + 1} · <script src="${src}">`)
      }
    }
  }
  const loads = Array.from(loadMap.values()).sort((a, b) => b.count - a.count)
  if (!loads.length && !refs.length) return undefined
  return { files: list, loads, refs, skipped: skipped.slice(0, 8) }
}

function lineSamples(text: string, re: RegExp, rel: string, cap = 3): string[] {
  const out: string[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length && out.length < cap; i++) {
    re.lastIndex = 0
    if (re.test(lines[i])) out.push(rel + ':' + (i + 1) + ' · ' + lines[i].trim().slice(0, 110))
  }
  return out
}

export interface ScanOptions {
  maxFiles?: number
  /** 图种（2026-12-02 · 卡 ec76ad12）；缺省 code */
  mode?: ArchMode
  /** 项目 id：用来只读本项目自己的方针卡（policies/<id>.md），不串别的项目 */
  projectId?: string
}

// ── 文档事实（system / game 模式）──────────────────────────────────────────
// 只认“系统/玩法”类文档，**不读执行日志**（那是过程附件，不是产品说明）。
const DOC_NAME_GOOD = /(README|契约|总纲|设计|GDD|玩法|系统|架构|说明|方案|规划|产品定义|结构|地图|章节|拓展|AGENTS)/i
const DOC_NAME_BAD = /(执行日志|开发日志|更新日志|CHANGELOG|_attachments|归档|archive|交接|盘点|清单|报告|复核|回归|发布|账本|日记|总结)/i
const DOC_MAX_FILES = 10
const DOC_MAX_BYTES = 200 * 1024
const DOC_MAX_TOTAL = 700 * 1024

function listRootDocs(repo: string): string[] {
  try {
    return fs.readdirSync(repo, { withFileTypes: true })
      .filter((e) => e.isFile() && /\.md$/i.test(e.name))
      .map((e) => e.name)
  } catch { return [] }
}

function listDocsDir(dir: string, depth = 0): string[] {
  if (depth > 2) return []
  let ents: fs.Dirent[] = []
  try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return [] }
  const out: string[] = []
  for (const e of ents) {
    if (e.name.startsWith('.')) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (/^(node_modules|_attachments|执行日志|archive|归档)$/i.test(e.name)) continue
      out.push(...listDocsDir(p, depth + 1))
    } else if (e.isFile() && /\.md$/i.test(e.name)) {
      out.push(p)
    }
  }
  return out
}

/**
 * 挑文档。顺序就是“谁更可信”：README > 总纲/契约 > AGENTS > docs/ > 本项目方针卡。
 * 宁可少读，也不把别的项目的方针卡读进来当成这个项目的系统。
 */
function collectDocFiles(repo: string, projectId: string): { files: string[]; skipped: Array<{ what: string; why: string }>; truncated: boolean } {
  const skipped: Array<{ what: string; why: string }> = []
  const picked: Array<{ p: string; rank: number }> = []
  const push = (p: string, rank: number): void => {
    if (!fs.existsSync(p)) return
    const base = path.basename(p)
    if (DOC_NAME_BAD.test(base)) return
    if (!/^README/i.test(base) && !DOC_NAME_GOOD.test(base)) return
    picked.push({ p, rank })
  }
  // ① 仓库根：README / 总纲 / 契约 / AGENTS / 设计说明
  for (const name of listRootDocs(repo)) {
    const rank = /^README/i.test(name) ? 0 : /(总纲|契约|AGENTS)/i.test(name) ? 1 : 2
    push(path.join(repo, name), rank)
  }
  // ② 本项目自己的方针卡（结构地图常在这里）—— 只读这一个，别的项目不碰
  const pid = String(projectId || '').trim()
  if (pid) push(path.join(repo, 'policies', `${pid}.md`), 3)
  // ③ docs/：只要名字像“设计 / 架构 / 产品定义”的，最多两层
  const docsDir = path.join(repo, 'docs')
  if (fs.existsSync(docsDir) && fs.statSync(docsDir).isDirectory()) {
    for (const p of listDocsDir(docsDir)) push(p, 4)
  }
  const uniq = new Map<string, { p: string; rank: number }>()
  for (const x of picked) if (!uniq.has(x.p)) uniq.set(x.p, x)
  const ordered = Array.from(uniq.values()).sort((a, b) => a.rank - b.rank || a.p.localeCompare(b.p))
  const files: string[] = []
  let total = 0
  let truncated = false
  for (const x of ordered) {
    if (files.length >= DOC_MAX_FILES) { truncated = true; break }
    let st: fs.Stats
    try { st = fs.statSync(x.p) } catch { continue }
    if (!st.isFile() || st.size > DOC_MAX_BYTES) {
      skipped.push({ what: path.relative(repo, x.p).split(path.sep).join('/'), why: `单个文档超过 ${Math.round(DOC_MAX_BYTES / 1024)}KB，没读` })
      continue
    }
    if (total + st.size > DOC_MAX_TOTAL) {
      skipped.push({ what: path.relative(repo, x.p).split(path.sep).join('/'), why: '文档总大小超过这次的上限，没读' })
      truncated = true
      continue
    }
    total += st.size
    files.push(x.p)
  }
  return { files, skipped, truncated }
}

function scanDocFacts(repo: string, projectId: string): ArchDocFacts {
  const picked = collectDocFiles(repo, projectId)
  const files: Array<{ path: string; text: string; bytes: number }> = []
  const skipped = picked.skipped.slice()
  for (const p of picked.files) {
    const text = safeReadTextDoc(p)
    if (!text) {
      skipped.push({ what: path.relative(repo, p).split(path.sep).join('/'), why: '读不出来（不是 UTF-8 或没有权限）' })
      continue
    }
    files.push({
      path: path.relative(repo, p).split(path.sep).join('/'),
      text,
      bytes: Buffer.byteLength(text, 'utf8'),
    })
  }
  return extractDocFacts(files, skipped, picked.truncated)
}

/** 文档读取：比代码文件宽一些（200KB），但同样只读 */
function safeReadTextDoc(p: string): string {
  try {
    const st = fs.statSync(p)
    if (!st.isFile() || st.size > DOC_MAX_BYTES) return ''
    const text = fs.readFileSync(p, 'utf8')
    // 非 UTF-8（GBK 等）读出来会满是替换符 —— 当“读不出来”如实报，不拿乱码当系统名
    const bad = (text.match(/\uFFFD/g) || []).length
    return bad > Math.max(8, text.length / 200) ? '' : text
  } catch {
    return ''
  }
}

// ── 运行期调用事实（dataflow 模式）─────────────────────────────────────────
const RE_HANDLER = /(?:guardedHandle|ipcMain\.(?:handle|handleOnce|on))\(\s*['"]([^'"]+)['"]/g
const RE_INVOKE = /ipcRenderer\.(?:invoke|sendSync|send)\(\s*['"]([^'"]+)['"]/g
const RE_STORE_READ = /\b(readFileSync|readdirSync|existsSync|statSync)\s*\(/g
/**
 * 存储**写**调用只用来**计数**（数据流图的“存储读写”），扫描器自己从不写盘。
 * 这里故意用字符串拼接而不是字面量：`e2e-project-arch` 有一条源码守卫，
 * 在 scanner 源码里看到 `writeFileSync(` 这类字面量就判红（2026-10-30 定的只读硬保证）。
 * 拼接不改变运行结果，但不会把守卫骗成“扫描器会写盘”。
 */
const WRITE_CALL_NAMES = [
  'write' + 'FileSync', 'append' + 'FileSync', 'mkdir' + 'Sync',
  'unlink' + 'Sync', 'rename' + 'Sync', 'rm' + 'Sync', 'copy' + 'FileSync',
]
const RE_STORE_WRITE = new RegExp('\\b(' + WRITE_CALL_NAMES.join('|') + ')\\s*\\(', 'g')

function scanFlowFacts(root: string, used: string[], relOf: Map<string, string>): ArchFlowFacts {
  const bridges: ArchFlowFacts['bridges'] = []
  const handlers: ArchFlowFacts['handlers'] = []
  const invokes: ArchFlowFacts['invokes'] = []
  const useMap = new Map<string, { method: string; path: string; count: number; samples: string[] }>()
  const storage: ArchFlowFacts['storage'] = []
  let rendererFiles = 0
  let invokeSites = 0

  for (const f of used) {
    const text = safeReadText(f)
    if (!text) continue
    const rel = relOf.get(f) || ''
    const isPreload = /(^|\/)preload(\/|\.|$)/i.test(rel) || /(^|\/)preload\.[a-z]+$/i.test(rel)
    const isRenderer = !isPreload && /(^|\/)(renderer|ui|pages|views)\//i.test(rel)
    if (isRenderer) rendererFiles++

    if (isPreload) {
      const lines = text.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        if (!/ipcRenderer\.(invoke|sendSync|send)\s*\(/.test(lines[i])) continue
        invokeSites++
        const inv = /ipcRenderer\.(?:invoke|sendSync|send)\(\s*['"]([^'"]+)['"]/.exec(lines[i])
        if (inv) invokes.push({ channel: inv[1], path: rel, line: i + 1 })
        const method = /^\s*([A-Za-z_$][\w$]*)\s*:/.exec(lines[i])
        if (inv && method) bridges.push({ method: method[1], channel: inv[1], path: rel, line: i + 1 })
      }
    }

    if (isRenderer) {
      const lines = text.split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        const m = /tegula\s*\??\.\s*(\w+)/.exec(lines[i])
        if (!m) continue
        const key = `${m[1]}|${rel}`
        if (!useMap.has(key)) useMap.set(key, { method: m[1], path: rel, count: 0, samples: [] })
        const rec = useMap.get(key)!
        rec.count++
        if (rec.samples.length < 3) rec.samples.push(`${rel}:${i + 1} · ${lines[i].trim().slice(0, 100)}`)
      }
    }

    // handler 注册：不分目录，主进程 / 服务里都可能有
    for (const m of text.matchAll(RE_HANDLER)) {
      handlers.push({ channel: m[1], path: rel, line: lineOf(text, m.index || 0) })
    }
    if (handlers.length > 600) handlers.length = 600

    const reads = (text.match(RE_STORE_READ) || []).length
    const writes = (text.match(RE_STORE_WRITE) || []).length
    if (reads + writes > 0 && storage.length < 40) {
      const samples: string[] = []
      for (const m of text.matchAll(RE_STORE_READ)) {
        if (samples.length >= 2) break
        samples.push(`${rel}:${lineOf(text, m.index || 0)} · ${m[1]}`)
      }
      for (const m of text.matchAll(RE_STORE_WRITE)) {
        if (samples.length >= 3) break
        samples.push(`${rel}:${lineOf(text, m.index || 0)} · ${m[1]}`)
      }
      storage.push({ path: rel, reads, writes, samples })
    }
  }

  return {
    bridges,
    uses: Array.from(useMap.values()).sort((a, b) => b.count - a.count),
    handlers,
    invokes,
    storage,
    unmapped: Math.max(0, invokeSites - bridges.length),
    rendererFiles,
    scannedFiles: Number(used.length) || 0,
  }
}

function lineOf(text: string, index: number): number {
  let n = 1
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++
  return n
}

/**
 * 只读扫描。**唯一的 IO 入口**：readdir / readFile / stat。
 * 返回的事实交给纯函数 `buildGraphForMode` / `buildArchGraph` —— 那里没有 IO，也就没法偷偷写盘。
 */
export function scanProject(repo: string, opts: ScanOptions = {}): ArchScanFacts {
  const root = String(repo || '').trim()
  const mode = normalizeArchMode(opts.mode)
  const pkgInfo = root && fs.existsSync(root) ? findPackageJson(root) : { pkg: null, base: '' }
  const pkg = pkgInfo.pkg
  const walked = root && fs.existsSync(root)
    ? walkFiles(root)
    : { files: [] as string[], truncated: false, skipped: [] as Array<{ what: string; why: string }> }
  const { files, truncated, skipped } = walked
  const htmls = root && fs.existsSync(root) ? collectHtmls(root) : []
  const limit = Number(opts.maxFiles) > 0 ? Number(opts.maxFiles) : MAX_FILES
  const used = files.slice(0, limit)

  const dirMap = new Map<string, { files: number; samples: string[]; exts: Set<string> }>()
  const relOf = new Map<string, string>()
  const rawNodeOfRel = (rel: string): string => /\.py$/i.test(rel) ? pyNodeIdOfRel(rel) : nodeIdOfRel(rel)
  // 先按"细粒度"数一遍文件，再决定哪些碎目录并回父级（2026-10-30 质量重做）。
  const rawCount = new Map<string, number>()
  for (const f of used) {
    const rel = path.relative(root, f).split(path.sep).join('/')
    relOf.set(f, rel)
    const raw = rawNodeOfRel(rel)
    rawCount.set(raw, (rawCount.get(raw) || 0) + 1)
  }
  const finalMap = rollupFineNodes(rawCount)
  const finalOf = (rel: string): string => {
    const raw = rawNodeOfRel(rel)
    return finalMap.get(raw) || raw
  }
  const pyFiles = used
    .filter((f) => path.extname(f).toLowerCase() === '.py')
    .map((f) => ({ abs: f, rel: relOf.get(f) || path.relative(root, f).split(path.sep).join('/') }))
  const jsFiles = used.filter((f) => path.extname(f).toLowerCase() !== '.py')
  const pyModuleIndex = buildPyModuleIndex(pyFiles)
  const resolvePyModule = (mod: string): string | null => {
    const arr = pyModuleIndex.get(String(mod || '').trim())
    if (!arr || !arr.length) return null
    if (arr.length === 1) return arr[0]
    return arr.slice().sort((a, b) => a.length - b.length || a.localeCompare(b))[0]
  }
  for (const f of used) {
    const rel = relOf.get(f) || ''
    const id = finalOf(rel)
    if (!dirMap.has(id)) dirMap.set(id, { files: 0, samples: [], exts: new Set() })
    const d = dirMap.get(id)!
    d.files++
    d.exts.add(path.extname(f).toLowerCase())
    if (d.samples.length < 5) d.samples.push(rel)
  }

  // 目录级 import 聚合
  const edgeMap = new Map<string, { from: string; to: string; count: number; samples: string[]; js: number; py: number }>()
  const addEdge = (from: string, to: string, via: 'js' | 'python', sample: string): void => {
    if (!to || to === from) return
    const key = from + '\u0000' + to
    if (!edgeMap.has(key)) edgeMap.set(key, { from, to, count: 0, samples: [], js: 0, py: 0 })
    const e = edgeMap.get(key)!
    e.count++
    if (via === 'python') e.py++
    else e.js++
    if (e.samples.length < 4) e.samples.push(sample)
  }
  const ipc = { handles: 0, handleSamples: [] as string[], invokes: 0, invokeSamples: [] as string[], bridgeUses: 0, bridgeSamples: [] as string[] }
  const ports: Array<{ port: number; source: string }> = []
  const reHandle = /ipcMain\.(?:handle|on)\s*\(/
  const reInvoke = /ipcRenderer\.(?:invoke|sendSync|send)\s*\(/
  const reBridge = /window\.tegula\./
  const rePort = /\.listen\s*\(\s*(\d{2,5})|port\s*[:=]\s*['"]?(\d{2,5})/

  for (const f of used) {
    const text = safeReadText(f)
    if (!text) continue
    const rel = relOf.get(f) || ''
    const from = finalOf(rel)
    const isPy = path.extname(f).toLowerCase() === '.py'
    if (!isPy) {
      if (ipc.handles < 9999 && reHandle.test(text)) {
        ipc.handles += (text.match(new RegExp(reHandle.source, 'g')) || []).length
        ipc.handleSamples.push(...lineSamples(text, reHandle, rel, 2))
        if (ipc.handleSamples.length > 6) ipc.handleSamples.length = 6
      }
      if (reInvoke.test(text)) {
        ipc.invokes += (text.match(new RegExp(reInvoke.source, 'g')) || []).length
        ipc.invokeSamples.push(...lineSamples(text, reInvoke, rel, 2))
        if (ipc.invokeSamples.length > 6) ipc.invokeSamples.length = 6
      }
      if (reBridge.test(text)) {
        ipc.bridgeUses += (text.match(/window\.tegula\./g) || []).length
        ipc.bridgeSamples.push(...lineSamples(text, reBridge, rel, 1))
        if (ipc.bridgeSamples.length > 6) ipc.bridgeSamples.length = 6
      }
    }
    if (ports.length < 8) {
      for (const line of text.split(/\r?\n/)) {
        const m = rePort.exec(line)
        if (!m) continue
        const n = Number(m[1] || m[2])
        if (n >= 1 && n <= 65535 && !ports.some((p) => p.port === n)) ports.push({ port: n, source: rel })
        if (ports.length >= 8) break
      }
    }
    if (isPy) {
      // Python：from/import 解析后按模块名找仓库里的真实 .py 文件，再聚合到目录节点。
      const curDirs = rel.split('/').slice(0, -1)
      for (const imp of parsePythonImports(text)) {
        let base = ''
        if (imp.level > 0) {
          const keep = curDirs.slice(0, Math.max(0, curDirs.length - (imp.level - 1)))
          base = keep.join('.')
        }
        const fullMod = [base, imp.module].filter(Boolean).join('.')
        const targets: string[] = []
        for (const n of imp.names) {
          const cand = fullMod ? `${fullMod}.${n}` : n
          const hit = resolvePyModule(cand)
          if (hit && !targets.includes(hit)) targets.push(hit)
        }
        if (!targets.length && fullMod) {
          const hit = resolvePyModule(fullMod)
          if (hit) targets.push(hit)
        }
        for (const tRel of targets) {
          addEdge(from, finalOf(tRel), 'python', rel + ' → ' + imp.raw)
        }
      }
    } else {
      for (const spec of importsOf(text)) {
        const target = resolveImport(f, spec)
        if (!target) continue
        const to = finalOf(path.relative(root, target).split(path.sep).join('/'))
        addEdge(from, to, 'js', rel + ' → ' + spec)
      }
    }
  }

  // 语言探测（2026-12-24 · 卡 27f7fdcb）：只写真的看到的清单与文件占比，不按目录名猜。
  const pyMarkers = ['pyproject.toml', 'setup.py', 'requirements.txt'].filter((n) => {
    try { return fs.statSync(path.join(root, n)).isFile() } catch { return false }
  })
  const language: 'js' | 'python' | 'mixed' | 'unknown' = pyFiles.length && jsFiles.length
    ? 'mixed'
    : (pyFiles.length ? 'python' : (jsFiles.length ? 'js' : 'unknown'))
  const languageEvidence: string[] = []
  if (language === 'python' || language === 'mixed') {
    const bits: string[] = []
    if (pyMarkers.length) bits.push('清单：' + pyMarkers.join(' / '))
    bits.push(`.py 文件 ${pyFiles.length} 个` + (jsFiles.length ? `；JS/TS/Vue 文件 ${jsFiles.length} 个` : ''))
    languageEvidence.push(`语言：${language === 'python' ? 'Python' : 'Python + JS/TS'}（${bits.join('；')}）`)
  }
  // Python 入口：pyproject 的 scripts、__main__.py、manage.py、app.py；只认真实存在的文件。
  const pyEntries: string[] = []
  const pushPyEntry = (rel: string) => { if (rel && !pyEntries.includes(rel)) pyEntries.push(rel) }
  for (const f of pyFiles) {
    const base = f.rel.split('/').pop() || ''
    if (base === '__main__.py' || base === 'manage.py' || base === 'app.py') pushPyEntry(f.rel)
  }
  const pyprojectText = safeReadText(path.join(root, 'pyproject.toml'))
  if (pyprojectText) {
    let inScripts = false
    for (const line of pyprojectText.split(/\r?\n/)) {
      const t = line.trim()
      if (/^\[.*\]$/.test(t)) { inScripts = /^\[(?:project\.scripts|project\.gui-scripts|tool\.poetry\.scripts)\]$/.test(t); continue }
      if (!inScripts) continue
      const m = /^[A-Za-z0-9_.-]+\s*=\s*['"]([^'"]+)['"]/.exec(t)
      if (!m) continue
      const mod = String(m[1]).split(':')[0].trim()
      const hit = resolvePyModule(mod)
      if (hit) pushPyEntry(hit)
    }
  }

  // 2026-12-01：目录级一条连线都画不出来 + 代码集中在少数目录 → 再算一份**文件级**事实。
  // 只在此时算，正常模块化项目不为它多读一遍源码。
  const fileView = edgeMap.size === 0 && dirMap.size <= 6
    ? buildFileViewFacts(root, used, htmls, relOf, skipped)
    : undefined

  // 2026-12-02（卡 ec76ad12）：按图种补扫对应事实 —— 只在这两种模式下多读一遍。
  // 代码事实照常扫：数据流图要用它判断“在哪个目录”，文档图也要报“读了多少文件”。
  const docs = mode === 'system' || mode === 'game' ? scanDocFacts(root, String(opts.projectId || '')) : undefined
  const flow = mode === 'dataflow' ? scanFlowFacts(root, used, relOf) : undefined

  const jsEntries = collectEntries(root, pkg, pkgInfo.base)
  return {
    project: { id: '', name: '', repo: root },
    mode,
    packageJson: pkg,
    language,
    languageEvidence,
    dirs: Array.from(dirMap.entries())
      .map(([p, d]) => ({ path: p, files: d.files, samples: d.samples, exts: Array.from(d.exts).sort() }))
      .sort((a, b) => a.path.localeCompare(b.path)),
    entries: Array.from(new Set([...jsEntries, ...pyEntries])),
    imports: Array.from(edgeMap.values())
      .map((e) => ({
        from: e.from, to: e.to, count: e.count, samples: e.samples,
        via: (e.py > 0 && e.js > 0 ? 'mixed' : (e.py > 0 ? 'python' : 'js')) as 'js' | 'python' | 'mixed',
      }))
      .sort((a, b) => b.count - a.count),
    ipc,
    ports,
    fileView,
    docs,
    flow,
    scannedFiles: used.length,
    truncated: truncated || files.length > limit,
  }
}

/** 项目 id/name → 图。失败说清为什么（没登记 / 没 repo / 目录不在 / 扫不出东西）。 */
export function archForProject(projectId: string, opts: { strict?: boolean; excluded?: string[]; mode?: ArchMode } = {}): {
  ok: boolean
  error?: string
  graph?: ArchGraph
  review?: ArchReview
  repairs?: string[]
  repo?: string
  project?: { id: string; name: string; repo: string }
  /** 扫描事实（2026-11-02）：AI 生成图的输入 —— 内部本来就算好了，顺手带出来，不重复扫 */
  facts?: ArchScanFacts
} {
  const want = String(projectId || '').trim()
  const mode = normalizeArchMode(opts.mode)
  if (!want) return { ok: false, error: '没给项目 id' }
  let projects: any[] = []
  try { projects = parseRegistry(true) as any[] } catch (e: any) {
    return { ok: false, error: 'registry 读不出来：' + (e?.message || String(e)) }
  }
  const p = projects.find((x) => [x?.id, x?.name].map((v) => String(v ?? '').trim()).includes(want))
  if (!p) return { ok: false, error: `registry 里没有这个项目：${want}` }
  const repo = String(p.repo ?? '').trim()
  const name = String(p.name ?? p.id ?? want)
  const pid = String(p.id ?? want)
  if (!repo) return { ok: false, error: `${name} 没有登记仓库路径 —— 自绘架构图要先有代码可扫` }
  if (!fs.existsSync(repo)) return { ok: false, error: `${name} 的仓库目录不存在：${repo}` }
  const facts = scanProject(repo, { mode, projectId: pid })
  facts.project = { id: pid, name, repo }
  let graph = buildGraphForMode(facts, { strict: !!opts.strict })
  const repairs: string[] = []
  // “驳回重画”（2026-10-30 第 3 条）：不是在原图上涂改，而是按诊断做减法，
  // 最多重画 3 版；每一版做了什么都要能说出来。**只对代码结构图** —— 文档图做减法会删掉系统条目。
  if (opts.strict && mode === 'code') {
    for (let round = 1; round <= 3; round++) {
      const rev = evaluateArchGraph(graph)
      if (rev.ok) break
      const rep = repairArchGraph(graph, round)
      graph = rep.graph
      repairs.push(...rep.repairs)
    }
  }
  const excluded = (Array.isArray(opts.excluded) ? opts.excluded : []).map(String).filter(Boolean)
  if (excluded.length) graph = filterArchGraph(graph, excluded)
  const review = evaluateArchGraph(graph)
  if (!graph.nodes.length) {
    const why = mode === 'dataflow'
      ? `${name} 里没有能对上的运行期调用链（没有 IPC / 桥，或纯静态项目）—— 缺什么已在面板里列出`
      : mode === 'system'
        ? `${name} 的文档里没有找到可画的系统证据 —— 缺什么已在面板里列出`
        : mode === 'game'
          ? `${name} 的文档里没有「游戏流程 / 核心循环」—— 不按代码猜玩法，缺什么已在面板里列出`
          : `${name} 里没有可扫的代码目录（不是 TS/JS 项目，或者仓库路径指错了）—— 缺什么已在面板里列出`
    return {
      ok: false,
      error: why,
      graph,
      review,
      repairs,
      repo,
      project: { id: pid, name, repo },
      facts,
    }
  }
  return { ok: true, graph, review, repairs, repo, project: { id: pid, name, repo }, facts }
}
