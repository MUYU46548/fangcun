/**
 * 方寸自绘架构图 —— 图模型（纯逻辑，2026-10-30）
 *
 * 目标（卡 task-20261030-002）：不依赖 archify，方寸也能对一个 TS/JS 项目出**真正的架构图**。
 *
 * 三条硬规矩（写在类型里，不是写在愿望里）：
 *  ① **图必须来自可核实的证据**：节点只能来自真实存在的目录，连线只能来自真实的 import /
 *    IPC 计数；`buildArchGraph` 不接收"模块名"这种自由文本，所以它**编不出模块**。
 *  ② **缺什么必须说出来**：没有 package.json / 没有代码目录 / 没有入口，逐条进 `missing`，
 *    并明说"缺不等于没有"。不许退化成"给你画一张任务分层图"（上一版就是这么被否掉的）。
 *  ③ **只读**：这里只有纯函数；读盘在 `main/services/projectArch.ts`，且只调 readFile/readdir。
 *
 * 图长什么样：横向分层（renderer → preload → main → shared / 外部依赖），
 * 节点 = 目录（带文件数与样例），边 = 目录之间的 import（带条数与样例）或 IPC / 桥。
 */

/**
 * 图种（2026-12-02 · 卡 ec76ad12）：一张图回答一类问题，**各有各的证据**。
 *  · code     代码结构：目录 / import / IPC 计数（现有）
 *  · dataflow 运行时数据流：界面 → 桥 / IPC 通道 → handler → 存储
 *  · system   功能系统：README / 设计文档 / 方针卡里列出的系统条目
 *  · game     玩法循环：文档里的「游戏流程 / 核心循环」步骤 + 它用到的系统
 * 其余（时序 / 状态）本轮不做 —— 宁缺，不拿代码猜。
 */
export type ArchMode = 'code' | 'dataflow' | 'system' | 'game'

export type ArchNodeKind = 'entry' | 'layer' | 'shared' | 'external' | 'channel' | 'store'

export interface ArchNode {
  id: string
  label: string
  kind: ArchNodeKind
  /** 该目录下被扫到的代码文件数 */
  files: number
  /** 给人看的样例（相对仓库路径，最多 5 条） */
  samples: string[]
  /** 一句话说明它是什么依据出来的（目录名 / package.json 字段 …） */
  note: string
  /** 显式行序（2026-12-01 文件级视图用）；不填就按 roleOfDir 归类 */
  row?: number
  /** 该行的标题（缺省时用 rowLabel(row)）；文件级视图里写“js 目录 / 入口”这类人话 */
  rowTitle?: string
}

/**
 * 连线种类。前五种来自代码；后四种来自**文档 / 调用事实**，语义必须一眼分清：
 *  · mention 文中提到（不是“依赖”—— 文档没写谁依赖谁就只写提到）
 *  · step    流程的下一步
 *  · use     流程步骤里用到了哪个系统（按步骤文字里真的出现该名字计数）
 *  · store   存储读写（按文件统计，不是逐请求归属）
 */
export type ArchEdgeKind =
  | 'import' | 'ipc' | 'bridge' | 'load' | 'ref'
  | 'mention' | 'step' | 'use' | 'store'

export interface ArchEdge {
  from: string
  to: string
  kind: ArchEdgeKind
  label: string
  count: number
  samples: string[]
}

export interface ArchMissing {
  what: string
  why: string
}

export interface ArchGraph {
  title: string
  subtitle: string
  nodes: ArchNode[]
  edges: ArchEdge[]
  missing: ArchMissing[]
  /** 证据清单（给人复核：这些数字是从哪来的） */
  evidence: string[]
  /** 图上方的一句话（数字 + 口径，缺了就改口，不许装完整） */
  text: string
  /** 扫描了多少文件 / 是否被截断 */
  scannedFiles: number
  truncated: boolean
  /** 图种（2026-12-02）；缺省 = code（旧图/旧调用方一律按代码结构读） */
  mode?: ArchMode
}

/** 扫描结果（由主进程填，纯函数只读它） */
export interface ArchScanFacts {
  project: { id: string; name: string; repo: string }
  /** 这次要哪种图（缺省 code；纯函数按它补扫/构图） */
  mode?: ArchMode
  packageJson: null | {
    name?: string
    version?: string
    main?: string
    bin?: Record<string, string> | string
    deps: string[]
    scripts: Record<string, string>
  }
  /** 代码目录 → 文件数 / 样例 / 后缀分布 */
  dirs: Array<{ path: string; files: number; samples: string[]; exts: string[] }>
  /** 入口文件（相对仓库路径） */
  entries: string[]
  /**
   * 仓库语言（2026-12-24 · 卡 27f7fdcb）：旧调用方不传 = 按 JS 口径；
   * 纯 Python 仓库没有 package.json 时不再冒充“缺 package.json（不是 Node 项目）”。
   */
  language?: 'js' | 'python' | 'mixed' | 'unknown'
  /** 语言判定依据（只写真的看到的：pyproject.toml / requirements.txt / 文件占比 …） */
  languageEvidence?: string[]
  /** 目录级 import 聚合（via = 这条连线来自哪种语言：python / js / mixed） */
  imports: Array<{ from: string; to: string; count: number; samples: string[]; via?: 'js' | 'python' | 'mixed' }>
  ipc: {
    handles: number
    handleSamples: string[]
    invokes: number
    invokeSamples: string[]
    bridgeUses: number
    bridgeSamples: string[]
  }
  ports: Array<{ port: number; source: string }>
  /**
   * 文件级视图（2026-12-01 · 用户第 3 条「架构图绘制功能依旧等于不存在」）。
   *
   * 只在**目录级一条连线都没有**时由扫描器填（典型：`js/` 平铺 + `<script src>` 的
   * 非模块仓库 —— 目录级扫描只能给出几个互不相连的方块，图等于没有）。
   * 这里全是可以逐条指回源码行的事实：
   *   · loads：HTML 里真实的 `<script src>` 加载关系（带文件:行号）；
   *   · refs：符号在 A 文件顶层声明、在 B 文件被引用（按标识符边界计数，带行号）。
   * 没有这两类事实就**不填**，宁可不画也不编箭头。
   */
  fileView?: {
    files: Array<{ path: string; bytes: number }>
    loads: Array<{ from: string; to: string; count: number; samples: string[] }>
    refs: Array<{ from: string; to: string; count: number; samples: string[] }>
    /** 被跳过的构建产物目录等（缺什么要说出来） */
    skipped: Array<{ what: string; why: string }>
  }
  /**
   * 运行期调用事实（2026-12-02 · dataflow 模式）。
   *
   * 全部是可以指回 `文件:行` 的字符串匹配，**没有调用图**：
   *  · bridges：preload 里 `方法: (...) => ipcRenderer.invoke('通道')` 的映射；
   *  · uses：renderer 里 `tegula.方法(` 的调用点（按文件聚合）；
   *  · handlers：`guardedHandle('通道'` / `ipcMain.handle|on('通道'` 的注册点；
   *  · invokes：`ipcRenderer.invoke('通道'` 的调用点（preload 里，用来核对）；
   *  · storage：文件层面的 readFileSync / writeFileSync 计数（**不是**按请求归属）。
   * 缺任何一类就少画对应的那一段，并在 missing 里说清。
   */
  flow?: ArchFlowFacts
  /**
   * 文档事实（2026-12-02 · system / game 模式）。
   *
   * 只收**文档里写明的东西**：功能条目（`- **名字**：说明`）、结构地图里的模块行、
   * 有序流程步骤。没有这些就 0 个节点 + missing，**不按标题猜系统**。
   */
  docs?: ArchDocFacts
  scannedFiles: number
  truncated: boolean
}

/** preload 的桥方法 → IPC 通道（一条映射 = 一行真实代码） */
export interface ArchFlowBridge {
  method: string
  channel: string
  path: string
  line: number
}

/** renderer 里对桥方法的调用（按文件聚合，samples 带行号） */
export interface ArchFlowUse {
  method: string
  path: string
  count: number
  samples: string[]
}

/** IPC 通道的注册 / 调用点 */
export interface ArchFlowSite {
  channel: string
  path: string
  line: number
}

/** 存储读写（文件级计数；没有调用图，不按请求归属） */
export interface ArchFlowStorage {
  path: string
  reads: number
  writes: number
  samples: string[]
}

export interface ArchFlowFacts {
  bridges: ArchFlowBridge[]
  uses: ArchFlowUse[]
  handlers: ArchFlowSite[]
  invokes: ArchFlowSite[]
  storage: ArchFlowStorage[]
  /** 解析不出通道的桥方法条数（多行写法 / 动态通道）—— 缺什么要说出来 */
  unmapped: number
  /** renderer 文件数（分母，用来判断“调用面有多宽”） */
  rendererFiles: number
  scannedFiles: number
}

/** 一份被读进来的文档 */
export interface ArchDocSource {
  path: string
  lines: number
  bytes: number
}

/** 功能条目（README 的 `- **名字**：说明` 或结构地图里的一行） */
export interface ArchDocItem {
  id: string
  label: string
  note: string
  path: string
  line: number
  /** 条目原文（给人核对；连线只按它匹配“文中提到”） */
  text: string
}

/** 有序流程的一步（文档里的 `1. **名字** …`） */
export interface ArchDocStep {
  id: string
  label: string
  text: string
  path: string
  line: number
}

/** 文档条目之间的关系（文中提到 / 流程用到） */
export interface ArchDocLink {
  from: string
  to: string
  count: number
  samples: string[]
}

export interface ArchDocFacts {
  sources: ArchDocSource[]
  features: ArchDocItem[]
  modules: ArchDocItem[]
  steps: ArchDocStep[]
  /** 条目 A 的说明里出现条目 B 的名字（不是依赖） */
  mentions: ArchDocLink[]
  /** 流程步骤 S 的文字里出现系统 F 的名字 */
  stepUses: ArchDocLink[]
  /** 被跳过的文档（太大 / 是日志 / 读不出来）—— 缺什么要说出来 */
  skipped: Array<{ what: string; why: string }>
  scannedBytes: number
  truncated: boolean
}

/** 目录名 → 人话 + 优先级（决定在图上的行序） */
const ROLE: Record<string, { label: string; row: number; kind: ArchNodeKind }> = {
  renderer: { label: '渲染层（界面）', row: 0, kind: 'layer' },
  ui: { label: '界面组件', row: 0, kind: 'layer' },
  pages: { label: '页面', row: 0, kind: 'layer' },
  preload: { label: '预加载 / 桥', row: 1, kind: 'layer' },
  main: { label: '主进程', row: 2, kind: 'layer' },
  cli: { label: '命令行', row: 2, kind: 'layer' },
  shared: { label: '共享逻辑', row: 3, kind: 'shared' },
  common: { label: '共享逻辑', row: 3, kind: 'shared' },
  lib: { label: '内部库', row: 3, kind: 'shared' },
  scripts: { label: '脚本 / 工具', row: 4, kind: 'shared' },
  test: { label: '测试', row: 4, kind: 'shared' },
  tests: { label: '测试', row: 4, kind: 'shared' },
}

/**
 * 目录 → 分层。2026-10-30（质量重做）：节点可能到第三层
 * （`src/main/services`），不能只看最后一段 —— 否则 `services` 会掉进"未知层"。
 * 这里按**路径前缀**认层，子目录在层名后带上自己的名字（“主进程 / services”）。
 */
const SHORT: Record<string, string> = {
  renderer: '界面', preload: '桥', main: '主进程', cli: '命令行', shared: '共享',
  common: '共享', lib: '库', scripts: '脚本', test: '测试', tests: '测试',
}
/** 子目录短名（2026-10-30 视觉返工：214px 的方块装不下“渲染层（界面） / components”） */
const SUB_LABEL: Record<string, string> = {
  components: '组件', views: '视图', services: '服务', backup: '备份',
  mcp: 'MCP', llm: 'LLM', data: '数据', ui: 'UI', styles: '样式', composables: '组合式',
  shared: '共享', renderer: '界面', main: '主进程', preload: '桥', test: '测试', tests: '测试',
}
export function roleOfDir(dirPath: string): { label: string; row: number; kind: ArchNodeKind } {
  const seg = String(dirPath || '').split('/').filter(Boolean)
  const last = (seg[seg.length - 1] || '').toLowerCase()
  // 精确的顶层角色（保持原来的名字，截图/旧断言不变）
  if (ROLE[last] && seg.length <= 2) return ROLE[last]
  // 2026-10-30：仓库根可能带包名前缀（`desktop/src/main/services`）——
  // 认层要看 `src` 后面那一段，不能把 head 认成 `desktop`。
  const rootAt = seg.findIndex((d) => d === 'src' || d === 'app' || d === 'packages')
  const head = rootAt >= 0
    ? String(seg[rootAt + 1] || '').toLowerCase()
    : (['src', 'app', 'packages'].includes((seg[0] || '').toLowerCase())
      ? (seg[1] || '').toLowerCase()
      : (seg[0] || '').toLowerCase())
  if (ROLE[head]) {
    const base = ROLE[head]
    const sub = rootAt >= 0 ? seg.slice(rootAt + 2) : seg.slice(1)
    // 子目录用短名（“界面 / 组件”而不是“渲染层（界面） / components”）——
    // 方块只有 214px，长名字会被截成“渲染层（界面） / v…”，等于没说。
    const subText = sub.map((s) => SUB_LABEL[s] || s).join('/')
    return {
      label: sub.length ? `${SHORT[head] || base.label} / ${subText}` : base.label,
      row: base.row,
      kind: base.kind,
    }
  }
  if (last === 'desktop' && seg.length === 1) return { label: '桌面端（配置 / 测试）', row: 4, kind: 'layer' }
  if (last === 'src') return { label: '源码根', row: 4, kind: 'layer' }
  return { label: seg.slice(rootAt >= 0 ? rootAt + 1 : 0).join('/') || last || dirPath, row: 4, kind: 'layer' }
}

export const ARCH_EMPTY_TEXT = '这个项目没有可扫的代码目录 —— 缺什么下面逐条列了，缺不等于没有。'
export const ARCH_SYSTEM_EMPTY_TEXT = '这份仓库的文档里没有找到可画的系统证据 —— 缺什么下面逐条列了；没文档不等于没系统。'
export const ARCH_GAME_EMPTY_TEXT = '没有找到「游戏流程 / 核心循环」这类文档 —— 不按代码猜玩法。补一份 GDD / README，写清核心循环再来。'
export const ARCH_FLOW_EMPTY_TEXT = '没有扫到“界面 › 桥 / IPC 通道 › handler”能对上的运行期调用 —— 这个项目可能是纯静态的，数据流模式画不出请求链。'

/**
 * 事实 → 图。**不做任何猜测**：
 *  · 节点只从 `facts.dirs` 来（那些目录真的存在且真有代码文件）；
 *  · 边只从 `facts.imports` / `facts.ipc` 来（那两个数字真的从源码里数出来）；
 *  · 没有 entry 就写"没有识别到入口"，不补一个假的。
 */
export function buildArchGraph(facts: ArchScanFacts, opts: { strict?: boolean; maxNodes?: number } = {}): ArchGraph {
  const f = facts || ({} as ArchScanFacts)
  const project = f.project || { id: '', name: '', repo: '' }
  const missing: ArchMissing[] = []
  const evidence: string[] = []

  const dirs = (f.dirs || []).filter((d) => d && d.path && d.files > 0)
  const pkg = f.packageJson

  const hasPython = f.language === 'python' || f.language === 'mixed'
  if (!pkg && !hasPython) {
    missing.push({
      what: 'package.json',
      why: '没有它就读不出包名 / 入口 / 依赖 —— 这不是 Node 项目，或者仓库路径指错了',
    })
  }
  if (!dirs.length) {
    missing.push({
      what: '代码目录',
      why: '仓库里没有扫到 src/ 或已知的代码目录；节点只能来自真实目录，不许凭名字造',
    })
  }
  const entries = (f.entries || []).filter(Boolean)
  if (!entries.length) {
    missing.push({
      what: '入口文件',
      why: hasPython
        ? '找过 pyproject 的 scripts、__main__.py、manage.py、app.py，都没对上；图上不会硬画一个入口'
        : 'package.json 的 main/bin 与常见入口（src/main.ts、src/index.ts…）都没对上；图上不会硬画一个入口',
    })
  }
  const imports = (f.imports || []).filter((x) => x && x.count > 0)
  if (dirs.length && !imports.length && !(f.ipc && (f.ipc.handles > 0 || f.ipc.invokes > 0))) {
    missing.push({
      what: '可解析的连线',
      why: hasPython
        ? '没有扫到 Python 文件之间的目录级 import（可能都在同一目录，或用了相对/动态导入）—— 宁可只画方块，也不编箭头'
        : '没有扫到目录之间的 import，也没有 IPC 计数 —— 代码可能集中在少数目录里（或是 <script src> 这种非模块写法），目录级扫描画不出连线；宁可只画方块，也不编箭头。要更细的视图需要文件级图（另卡）',
    })
  }
  if (f.truncated) {
    missing.push({
      what: '完整文件列表',
      why: '文件太多，这次只扫了上限以内的部分；节点上的文件数是**下限**，不是全量',
    })
  }

  let nodes: ArchNode[] = []
  for (const d of dirs) {
    const role = roleOfDir(d.path)
    nodes.push({
      id: d.path,
      label: role.label,
      kind: role.kind,
      files: d.files,
      samples: (d.samples || []).slice(0, 5),
      note: `${d.path} · ${d.exts.join(' / ') || '代码'}`,
    })
  }
  // 入口单独成节点：它是"从哪进"的答案，混在目录里会被读成又一个模块
  if (entries.length) {
    nodes.push({
      id: '__entry__',
      label: '入口',
      kind: 'entry',
      files: entries.length,
      samples: entries.slice(0, 5),
      note: hasPython
        ? '从 pyproject scripts / __main__.py / manage.py / app.py 识别'
        : (pkg?.main
          ? '源码入口（构建产物已跳过）'
          : '从常见入口位置识别（package.json 没写 main）'),
    })
  }
  // 外部依赖：只列名字与个数，不画内部关系（我们没扫 node_modules）
  const deps = (pkg?.deps || []).slice()
  if (deps.length) {
    nodes.push({
      id: '__deps__',
      label: '外部依赖',
      kind: 'external',
      files: deps.length,
      samples: deps.slice(0, 8),
      note: '来自 package.json 的 dependencies / devDependencies（未扫 node_modules）',
    })
  }

  const nodeIds = new Set(nodes.map((n) => n.id))
  let edges: ArchEdge[] = []
  for (const im of imports) {
    if (!nodeIds.has(im.from) || !nodeIds.has(im.to) || im.from === im.to) continue
    // 严格模式（用户点“驳回重画”后）：只留 ≥2 条的 import，细碎连线不画 ——
    // 宁可少画，也不把图糊成一团。数量仍在证据里，不丢事实。
    if (opts.strict && im.count < 2) continue
    const viaLabel = im.via === 'python' ? 'Python import' : im.via === 'mixed' ? 'import（JS+Python）' : 'import'
    edges.push({
      from: im.from,
      to: im.to,
      kind: 'import',
      label: `${viaLabel} ×${im.count}`,
      count: im.count,
      samples: (im.samples || []).slice(0, 4),
    })
  }
  const ipc = f.ipc || ({} as ArchScanFacts['ipc'])
  const preloadNode = nodes.find((n) => /preload/i.test(n.id))
  const mainNode = nodes.find((n) => /(^|\/)main$/i.test(n.id)) || nodes.find((n) => /main/i.test(n.id))
  const rendererNode = nodes.find((n) => /renderer/i.test(n.id))
  if (preloadNode && mainNode && (ipc.handles > 0 || ipc.invokes > 0)) {
    edges.push({
      from: preloadNode.id,
      to: mainNode.id,
      kind: 'ipc',
      label: `IPC：${ipc.handles} 个 handle / ${ipc.invokes} 个 invoke`,
      count: ipc.handles + ipc.invokes,
      samples: [...(ipc.handleSamples || []), ...(ipc.invokeSamples || [])].slice(0, 4),
    })
  }
  if (rendererNode && preloadNode && ipc.bridgeUses > 0) {
    edges.push({
      from: rendererNode.id,
      to: preloadNode.id,
      kind: 'bridge',
      label: `桥调用 ×${ipc.bridgeUses}`,
      count: ipc.bridgeUses,
      samples: (ipc.bridgeSamples || []).slice(0, 4),
    })
  }

  // 2026-12-01（用户第 3 条「架构图绘制功能依旧等于不存在」）：
  // 目录级一条连线都没有时，退到**文件级视图** —— 节点 = 真实代码文件，
  // 连线 = HTML `<script src>` 加载 + 「符号在 A 声明、B 引用」。见 buildFileLevelGraph。
  // 只有扫描器真给了 fileView 才可能触发；没有事实就保持原样（宁可只画方块，不编箭头）。
  let fileNote: FileLevelNote | null = null
  if (!edges.length) {
    const fg = buildFileLevelGraph(f)
    if (fg) {
      nodes = fg.nodes
      edges = fg.edges
      fileNote = fg.note
      // 旧的两条缺失说明不再成立：文件级已经把「从哪进 / 谁连谁」画出来了
      for (const what of ['可解析的连线', '入口文件']) {
        const i = missing.findIndex((m) => m && m.what === what)
        if (i >= 0) missing.splice(i, 1)
      }
    }
  }

  if (pkg) {
    evidence.push(`package.json：${pkg.name || '(无包名)'}${pkg.version ? ' ' + pkg.version : ''}${pkg.main ? ' · main=' + pkg.main : ''}`)
  }
  if ((f.languageEvidence || []).length) evidence.push(...(f.languageEvidence || []))
  if (deps.length) evidence.push(`依赖清单：${deps.length} 个（只读 package.json，没扫 node_modules）`)
  if (dirs.length) evidence.push(`代码目录：${dirs.length} 个（文件数 = 实际数到的代码文件）`)
  if (imports.length) {
    const pyN = imports.filter((x) => x.via === 'python' || x.via === 'mixed').reduce((s, x) => s + x.count, 0)
    const jsN = imports.filter((x) => x.via === 'js' || x.via === 'mixed' || !x.via).reduce((s, x) => s + x.count, 0)
    const src = pyN && !jsN
      ? 'Python import（from/import 解析后聚合到目录）'
      : (pyN && jsN ? 'Python 与 JS import（分别解析后聚合到目录）' : '正则解析 import/require 后聚合到目录')
    evidence.push(`目录间 import：${imports.reduce((s, x) => s + x.count, 0)} 条（${src}）`)
  }
  if (ipc.handles || ipc.invokes) evidence.push(`IPC：ipcMain.handle/on ${ipc.handles} 处 · ipcRenderer.invoke/send ${ipc.invokes} 处`)
  if (ipc.bridgeUses) evidence.push(`渲染层过桥调用：window.tegula.* ${ipc.bridgeUses} 处`)
  if (fileNote) {
    evidence.push(`文件级视图：${fileNote.files} 个文件 + ${fileNote.groups} 个目录组 —— 目录级没有可解析的 import，这不是“没有依赖”，是目录粒度画不出来`)
    if (fileNote.loads) evidence.push(`加载关系：${fileNote.loads} 条（来自 HTML 的 <script src>，样例带 文件:行号）`)
    if (fileNote.refs) evidence.push(`跨文件引用：${fileNote.refs} 条（符号在 A 文件顶层声明、B 文件引用；按标识符边界计数，样例带行号）`)
    evidence.push(`文件级只画引用最多的 ${fileNote.files} 个文件，其余按目录合并成 ${fileNote.groups} 组` +
      (fileNote.entry ? `；入口 = ${fileNote.entry}` : '；没有 HTML 入口（只按跨文件引用画）'))
  }
  if ((f.ports || []).length) {
    evidence.push('端口：' + (f.ports || []).map((p) => `${p.port}（${p.source}）`).join(' · '))
  }
  evidence.push(`只读扫描：${Number(f.scannedFiles) || 0} 个文件${f.truncated ? '（已截断）' : ''}`)

  const title = (project.name || project.id || '项目') + ' · 架构图'
  const parts = [`${nodes.length} 个组件`, `${edges.length} 条连线`, `扫描 ${Number(f.scannedFiles) || 0} 个文件`]
  if (fileNote) parts.push('文件级')
  if (missing.length) parts.push(`缺 ${missing.length} 项依据`)
  const text = nodes.length
    ? parts.join(' · ')
    : ARCH_EMPTY_TEXT
  const subtitle = fileNote
    ? (fileNote.loads
      ? `文件级视图：节点 = 真实代码文件，连线 = HTML <script src> 加载 + 全局符号引用（逐条带行号） · ${project.repo || '(未登记仓库)'}`
      : `文件级视图：节点 = 真实代码文件，连线 = 跨文件符号引用（逐条带行号；没有 HTML 入口） · ${project.repo || '(未登记仓库)'}`)
    : (f.language === 'python'
      ? `证据来自源码里的真实 Python import 计数 · ${project.repo || '(未登记仓库)'}`
      : (f.language === 'mixed'
        ? `证据来自 package.json 与源码里的真实 Python / JS import 计数 · ${project.repo || '(未登记仓库)'}`
        : `证据来自 package.json 与源码里的真实 import / IPC 计数 · ${project.repo || '(未登记仓库)'}`))

  return {
    title,
    subtitle,
    nodes,
    edges,
    missing,
    evidence,
    text,
    scannedFiles: Number(f.scannedFiles) || 0,
    truncated: !!f.truncated,
    mode: 'code',
  }
}

/** 文件级视图的统计（只用于证据/ode 文案；不含任何推断） */
interface FileLevelNote {
  files: number
  groups: number
  loads: number
  refs: number
  entry: string
}

const FILE_VIEW_MAX_FILES = 10
const FILE_VIEW_MAX_PER_DIR = 5
const FILE_VIEW_MAX_EDGES = 40

function dirOfRel(rel: string): string {
  const seg = String(rel || '').split('/').filter(Boolean)
  return seg.length > 1 ? seg[0] : '(根目录)'
}
function baseOfRel(rel: string): string {
  const seg = String(rel || '').split('/').filter(Boolean)
  return seg[seg.length - 1] || String(rel || '')
}
function isVendorDir(dir: string): boolean {
  return /^(vendor|lib|libs|third[-_]?party)$/i.test(String(dir || ''))
}
function isToolDir(dir: string): boolean {
  return /^(scripts?|tools?|test|tests)$/i.test(String(dir || ''))
}

/**
 * 文件级视图（2026-12-01）。
 *
 * 触发条件由调用方把关：**目录级 0 条连线**且扫描器给了 `fileView`。
 * 这里只做三件事，全部可核对：
 *   ① 选节点：入口 HTML + 按「被引用 / 引用别人 / 体积」排出的前 10 个真实文件；
 *      没入选的按目录合并成「其余 N 个」组，文件数照实写。
 *   ② 画边：`<script src>` → load；跨文件符号引用 → ref。每条都带扫描器给的行号样例。
 *   ③ 分带：入口在顶，主代码目录在中间，脚本/外部库在底下 —— 行序是**显示选择**，不是调用关系。
 *
 * 不做什么：不按文件名猜模块、不把同目录文件硬连成一条线、不补不存在的入口。
 */
function buildFileLevelGraph(f: ArchScanFacts): { nodes: ArchNode[]; edges: ArchEdge[]; note: FileLevelNote } | null {
  const fv = f.fileView
  if (!fv) return null
  const loads = (fv.loads || []).filter((x) => x && x.count > 0)
  const refs = (fv.refs || []).filter((x) => x && x.count > 0)
  const files = (fv.files || []).filter((x) => x && x.path)
  if (!files.length || (!loads.length && !refs.length)) return null

  // 入口：加载脚本最多的 HTML（真实存在的文件）。没有 HTML 也不编一个 ——
  // 有些平铺 js 仓库靠别的方式加载（或用 `js/a.js` 互相引用），仍可按引用画文件级图。
  const loadTotal = new Map<string, number>()
  for (const l of loads) loadTotal.set(l.from, (loadTotal.get(l.from) || 0) + l.count)
  const entry = Array.from(loadTotal.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || ''

  // 权重：被引用（×3）> 引用别人（×1）> 被加载（×1）；同分看体积
  const score = new Map<string, number>()
  const bump = (p: string, n: number): void => { score.set(p, (score.get(p) || 0) + n) }
  for (const l of loads) bump(l.to, 1)
  for (const r of refs) { bump(r.from, r.count); bump(r.to, r.count * 3) }
  for (const x of files) bump(x.path, Math.log10(Math.max(1, Number(x.bytes) || 1)) * 0.5)

  const dirs = new Map<string, Array<{ path: string; bytes: number }>>()
  for (const x of files) {
    const d = dirOfRel(x.path)
    if (!dirs.has(d)) dirs.set(d, [])
    dirs.get(d)!.push(x)
  }
  const dirOrder = Array.from(dirs.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3)

  const nodes: ArchNode[] = []
  if (entry) {
    nodes.push({
      id: entry,
      label: baseOfRel(entry),
      kind: 'entry',
      files: 1,
      samples: [entry],
      note: `HTML 入口 · 按 <script src> 加载 ${loads.filter((l) => l.from === entry).length} 个脚本`,
      row: 0,
      rowTitle: '入口',
    })
  }

  const picked = new Set<string>()
  const groupIds = new Set<string>()
  const groupOfDir = new Map<string, string>()

  for (let di = 0; di < dirOrder.length; di++) {
    const dir = dirOrder[di][0]
    const list = dirOrder[di][1]
    const sorted = list.slice().sort((a, b) =>
      (score.get(b.path) || 0) - (score.get(a.path) || 0) || b.bytes - a.bytes)
    const vendor = isVendorDir(dir)
    // 2026-12-01：每个目录**各占一行**（3 + 序号）—— 以前用 min(di,1) 会把第二、第三个目录
    // 叠在同一行，`review-workbench` 就因此出现「最宽一层 10 块」，硬门 row-width 直接红。
    const row = vendor ? 5 : 3 + di
    const rowTitle = vendor ? '外部库' : isToolDir(dir) ? '脚本 / 工具' : `${dir} 目录`
    const room = Math.max(0, FILE_VIEW_MAX_FILES - picked.size)
    const take: Array<{ path: string; bytes: number }> =
      vendor ? [] : sorted.slice(0, Math.min(FILE_VIEW_MAX_PER_DIR, room))
    for (const x of take) {
      picked.add(x.path)
      const incoming = refs.filter((r) => r.to === x.path).reduce((s, r) => s + r.count, 0)
      nodes.push({
        id: x.path,
        label: baseOfRel(x.path),
        kind: 'layer',
        files: 1,
        samples: [x.path],
        note: `${dir}/ · ${x.bytes} 字节 · 被引用 ${incoming} 次`,
        row,
        rowTitle,
      })
    }
    const rest = sorted.filter((x) => !picked.has(x.path))
    if (rest.length) {
      const gid = (vendor ? '__vendor__' : `__rest__:${dir}`)
      groupIds.add(gid)
      groupOfDir.set(dir, gid)
      nodes.push({
        id: gid,
        label: vendor ? `${dir}（外部库）` : `${dir} · 其余 ${rest.length} 个文件`,
        kind: vendor ? 'external' : (isToolDir(dir) ? 'shared' : 'layer'),
        files: rest.length,
        samples: rest.slice(0, 4).map((x) => x.path),
        note: vendor
          ? `未展开的外部库文件（${rest.length} 个）；只列清单，不猜内部调用`
          : `按引用数挑前 ${take.length} 个画；其余 ${rest.length} 个未展开`,
        row,
        rowTitle,
      })
    }
  }
  // 没进前三个目录的文件：合并成一组，不能静默消失
  const shown = new Set<string>(picked)
  for (const dir of groupOfDir.keys()) {
    for (const x of (dirs.get(dir) || [])) shown.add(x.path)
  }
  const dropped = files.filter((x) => !shown.has(x.path))
  if (dropped.length) {
    const gid = '__rest__:other'
    groupIds.add(gid)
    nodes.push({
      id: gid,
      label: `其他目录 · ${dropped.length} 个文件`,
      kind: 'shared',
      files: dropped.length,
      samples: dropped.slice(0, 4).map((x) => x.path),
      note: '只展开文件数最多的前 3 个目录；其余按目录合并',
      row: 5,
      rowTitle: '其他',
    })
  }

  const nodeOfRel = (rel: string): string => {
    if (picked.has(rel)) return rel
    if (rel === entry) return entry
    const g = groupOfDir.get(dirOfRel(rel))
    if (g) return g
    return dropped.length ? '__rest__:other' : ''
  }

  const em = new Map<string, { from: string; to: string; kind: 'load' | 'ref'; count: number; samples: string[] }>()
  const addEdge = (from: string, to: string, kind: 'load' | 'ref', count: number, samples: string[]): void => {
    if (!from || !to || from === to || count <= 0) return
    const k = `${kind}|${from}|${to}`
    const cur = em.get(k)
    if (cur) {
      cur.count += count
      if (cur.samples.length < 4) cur.samples.push(...(samples || []).slice(0, 4 - cur.samples.length))
      return
    }
    em.set(k, { from, to, kind, count, samples: (samples || []).slice(0, 4) })
  }
  for (const l of loads) addEdge(entry, nodeOfRel(l.to), 'load', l.count, l.samples)
  for (const r of refs) addEdge(nodeOfRel(r.from), nodeOfRel(r.to), 'ref', r.count, r.samples)

  const all = Array.from(em.values())
  const loadEdges = all.filter((e) => e.kind === 'load').sort((a, b) => b.count - a.count)
  const refEdges = all.filter((e) => e.kind === 'ref').sort((a, b) => b.count - a.count)
  const keep = loadEdges.concat(refEdges).slice(0, FILE_VIEW_MAX_EDGES)
  const edges: ArchEdge[] = keep.map((e) => ({
    from: e.from,
    to: e.to,
    kind: e.kind,
    label: `${e.kind === 'load' ? '加载' : '引用'} ×${e.count}`,
    count: e.count,
    samples: e.samples.slice(0, 4),
  }))

  const note: FileLevelNote = {
    files: picked.size,
    groups: nodes.filter((n) => n.kind !== 'entry' && (groupIds.has(n.id) || n.id === '__rest__:other')).length,
    loads: loadEdges.length,
    refs: refEdges.length,
    entry,
  }
  return { nodes, edges, note }
}

/** 行序：图上从上到下（先界面后内核），入口与依赖各占一行 */
export function rowOfNode(n: ArchNode): number {
  // 2026-12-01：文件级视图自己排行（节点数少、按目录分带），不让 roleOfDir 硬套
  if (typeof n.row === 'number' && Number.isFinite(n.row)) return n.row
  if (n.kind === 'entry') return -1
  if (n.kind === 'external') return 5
  return roleOfDir(n.id).row
}

/** 分层标题（SVG 左侧的分层带用） */
export function rowLabel(row: number): string {
  return ({
    [-1]: '入口',
    0: '界面层',
    1: '桥接层',
    2: '主进程',
    3: '共享层',
    4: '工具 / 脚本',
    5: '外部依赖',
  } as Record<number, string>)[row] ?? `第 ${row} 层`
}

/**
 * 人工剔除若干节点（2026-10-30“画一笔都要审批”）：
 * 用户在图上看哪一块不对，就把它剔掉再重画 —— 不是假装修好了，而是**如实少画**。
 * 被剔除的节点连同它的连线一起消失；文字里明写剔了几块，不静默。
 */
export function filterArchGraph(graph: ArchGraph, excluded: string[]): ArchGraph {
  const drop = new Set((Array.isArray(excluded) ? excluded : []).map(String).filter(Boolean))
  if (!drop.size) return graph
  const nodes = (graph.nodes || []).filter((n) => !drop.has(n.id))
  const keep = new Set(nodes.map((n) => n.id))
  const edges = (graph.edges || []).filter((e) => keep.has(e.from) && keep.has(e.to))
  const text = `${nodes.length} 个组件 · ${edges.length} 条连线 · 扫描 ${graph.scannedFiles} 个文件` +
    ` · 已剔除 ${drop.size} 块`
  return { ...graph, nodes, edges, text }
}
