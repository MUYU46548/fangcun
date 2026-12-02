/**
 * 架构图「图种」· 文档抽取（2026-12-02 · 卡 ec76ad12）
 *
 * 为什么要这一层：用户原话「一个游戏拿去画，根本看不出里面有什么系统，看不出怎么玩」。
 * 代码结构图只能画目录 / import —— 系统与玩法**写在文档里**，不在 import 里。
 *
 * 三条硬规矩（与 archGraph 同一套，写进函数而不是愿望里）：
 *  ① **只收文档里写明的东西**：
 *     · 功能条目 = README 里 `- **名字**：说明` 这种真条目（带 文档:行）；
 *     · 结构地图 = 方针卡/文档里 `| 模块 | 职责 |` 表格或 `- \`路径\` —— 职责` 条目；
 *     · 流程 = 「游戏流程 / 核心循环」小节里的有序列表。
 *     没有这些 → 0 个节点 + `missing`，**不按标题猜系统**。
 *  ② **关系不许升级**：A 的说明里出现 B 的名字，只能画「文中提到」，标签与 kind 都写死，
 *     绝不写成“依赖”。流程步骤用到某个系统也只写「流程用到」。
 *  ③ **纯函数**：不读盘、不联网、不碰 electron；读文件在 `main/services/projectArch.ts`。
 */
import {
  ARCH_GAME_EMPTY_TEXT,
  ARCH_SYSTEM_EMPTY_TEXT,
  type ArchDocFacts,
  type ArchDocItem,
  type ArchDocLink,
  type ArchDocStep,
  type ArchEdge,
  type ArchGraph,
  type ArchMissing,
  type ArchNode,
  type ArchScanFacts,
} from './archGraph'

/** 一份文档 → 标题小节（正文按“下一个任意级标题”切，够用且不猜层级） */
export interface ParsedSection {
  path: string
  line: number
  level: number
  title: string
  body: Array<{ line: number; text: string; code: boolean }>
}

const RE_HEADING = /^(#{1,4})\s+(.+?)\s*#*\s*$/
const RE_FENCE = /^\s*```/
const RE_BULLET_BOLD = /^\s*[-*]\s+\*\*(.+?)\*\*\s*[：:]\s*(.*)$/
const RE_BULLET_CODE = /^\s*[-*]\s+`([^`]+)`\s*(?:——|—|：|:)\s*(.+)$/
const RE_TABLE_ROW = /^\s*\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*$/
const RE_ORDERED = /^\s*(\d+)[.、)]\s+(.+)$/
const RE_INLINE_CODE = /`([^`]+)`（([^）]*)）/g

function clean(s: unknown): string {
  return String(s ?? '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
}

/** 去掉行内 `反引号`、末尾括号里的计数（`tegula/cli.py`（2785 行） → tegula/cli.py） */
function cleanLabel(raw: string): string {
  return clean(String(raw || '').replace(/`/g, '').replace(/（[^）]*）\s*$/, '').replace(/\([^)]*\)\s*$/, ''))
}

/** Markdown → 小节。代码块里的 `#` 不是标题；正文行带 code 标记，抽条目时跳过。 */
export function parseDocSections(path: string, text: string): ParsedSection[] {
  const lines = String(text || '').split(/\r?\n/)
  const out: ParsedSection[] = []
  let cur: ParsedSection | null = null
  let inFence = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (RE_FENCE.test(line)) {
      inFence = !inFence
      if (cur) cur.body.push({ line: i + 1, text: line, code: true })
      continue
    }
    const m = inFence ? null : RE_HEADING.exec(line)
    if (m) {
      cur = { path, line: i + 1, level: m[1].length, title: clean(m[2]), body: [] }
      out.push(cur)
      continue
    }
    if (cur) cur.body.push({ line: i + 1, text: line, code: inFence })
  }
  return out
}

/** 文档里哪些小节是“功能清单” */
export function isFeatureSection(title: string): boolean {
  return /(功能一览|功能特性|主要功能|核心功能|游戏特色|功能清单|能力清单|特色)/.test(String(title || ''))
}

/** 文档里哪些小节是“结构地图 / 模块清单” */
export function isStructureSection(title: string): boolean {
  return /(结构地图|模块清单|架构速查|项目结构|目录结构|模块划分|系统清单)/.test(String(title || ''))
}

/** 文档里哪些小节是“核心循环 / 游戏流程” */
export function isLoopSection(title: string): boolean {
  return /(游戏流程|核心循环|玩法流程|游戏循环|核心玩法)/.test(String(title || ''))
}

/** 系统小节（最后一级兜底：只在既没有功能清单也没有结构地图时用） */
export function isSystemSection(title: string): boolean {
  const t = String(title || '')
  if (/(更新日志|版本记录|版权|许可|致谢|目录|快速开始|环境要求|启动方式|调试|语法检查|快捷键|免责|声明|常见问题|FAQ)/i.test(t)) return false
  if (isLoopSection(t)) return false
  return /(系统|模块|机制|玩法|资源|数据|界面|音频|经济|战斗|关卡|结局|存档|网络|权限|安全|通知|审批|记忆|规划|任务|看板|导入|导出|同步|检索|统计|报表|监控|备份|设置|流程|架构)/.test(t)
}

function firstBodyLine(sec: ParsedSection): { line: number; text: string } | null {
  for (const b of sec.body) {
    const t = clean(b.text)
    if (!t || /^[>|]/.test(t) || /^[-*]$/.test(t)) continue
    return { line: b.line, text: t }
  }
  return null
}

function itemOf(path: string, line: number, label: string, note: string, text: string, idx = 0): ArchDocItem {
  return {
    id: `doc:${path}:${line}${idx > 0 ? '#' + (idx + 1) : ''}`,
    label: cleanLabel(label),
    note: clean(note).slice(0, 80),
    path,
    line,
    text: clean(text),
  }
}

/** 功能条目：`- **名字**：说明`。只认加粗条目 —— 普通列表多半是说明，不是系统。 */
export function featureItems(sec: ParsedSection): ArchDocItem[] {
  const out: ArchDocItem[] = []
  for (const b of sec.body) {
    if (b.code) continue
    const m = RE_BULLET_BOLD.exec(b.text)
    if (!m) continue
    const label = cleanLabel(m[1])
    const desc = clean(m[2])
    if (!label || label.length > 24) continue
    out.push(itemOf(sec.path, b.line, label, desc || sec.title, `${label}：${desc}`))
  }
  return out
}

/** 结构地图：表格行 + `- \`路径\` —— 职责` 条目；一行里列了 ≥3 个 `代码`（说明）时逐个展开。 */
export function structureItems(sec: ParsedSection): ArchDocItem[] {
  const out: ArchDocItem[] = []
  for (const b of sec.body) {
    if (b.code) continue
    const tm = RE_TABLE_ROW.exec(b.text)
    if (tm) {
      const first = cleanLabel(tm[1])
      const desc = clean(tm[2])
      if (!first || /^(模块|路径|项|名称|层|目录|文件)$/.test(first)) continue
      if (/^[-: ]+$/.test(tm[1]) || /^[-: ]+$/.test(tm[2])) continue
      if (first.length > 40) continue
      out.push(itemOf(sec.path, b.line, first, desc, `${first} ${desc}`))
      continue
    }
    const bm = RE_BULLET_CODE.exec(b.text)
    if (bm) {
      const desc = clean(bm[2])
      // 一行里塞了多个系统（记忆圣所的 `archive`（归档）`projects`（工程）…）→ 逐个展开，
      // 每个都带**同一行**的证据；不展开就只能画成一个叫“game-*.js”的方块，等于没画。
      const inline = Array.from(desc.matchAll(RE_INLINE_CODE))
      if (inline.length >= 3) {
        inline.forEach((m, i) => {
          const name = cleanLabel(m[1])
          if (!name) return
          out.push(itemOf(sec.path, b.line, name, clean(m[2]), `${name}：${clean(m[2])}`, i))
        })
        continue
      }
      const label = cleanLabel(bm[1])
      if (label && label.length <= 40) out.push(itemOf(sec.path, b.line, label, desc, `${label} ${desc}`))
    }
  }
  return out
}

/** 核心循环步骤：有序列表 `1. **名字** …` */
export function loopSteps(sec: ParsedSection): ArchDocStep[] {
  const out: ArchDocStep[] = []
  for (const b of sec.body) {
    if (b.code) continue
    const m = RE_ORDERED.exec(b.text)
    if (!m) continue
    const text = clean(m[2])
    if (!text) continue
    const bold = /\*\*(.+?)\*\*/.exec(b.text)
    // 第一步常写成「**新建游戏** → 选择存档位」，标题取加粗部分；没有加粗就截到第一个标点。
    const label = cleanLabel(bold ? bold[1] : text.split(/[，,。；;→]/)[0]).slice(0, 18)
    if (!label) continue
    out.push({ id: `step:${sec.path}:${b.line}`, label, text, path: sec.path, line: b.line })
  }
  return out
}

/** 词尾去掉这些后缀就得到“能被正文提到”的关键词（守护者系统 → 守护者） */
const KEY_SUFFIX = ['系统', '机制', '模块', '功能', '支持', '驱动', '博弈', '循环', '管理', '列表']

export function mentionKeys(label: string): string[] {
  const cleanLabelText = cleanLabel(label)
  const keys = new Set<string>([cleanLabelText])
  for (const suf of KEY_SUFFIX) {
    if (cleanLabelText.endsWith(suf) && cleanLabelText.length - suf.length >= 2) {
      keys.add(cleanLabelText.slice(0, cleanLabelText.length - suf.length))
    }
  }
  return Array.from(keys).filter((k) => k.length >= 2)
}

function countHits(text: string, key: string): number {
  if (!key) return 0
  let n = 0
  let at = 0
  while (at < text.length) {
    const i = text.indexOf(key, at)
    if (i < 0) break
    n++
    at = i + key.length
  }
  return n
}

/**
 * 从“条目 A 的说明里出现条目 B 的名字”算 mention。**只做字符串命中**：
 * 不推断因果、不补关系；命中不到就是没有。
 */
export function mentionLinks(items: ArchDocItem[], cap = 24): ArchDocLink[] {
  const links: ArchDocLink[] = []
  for (const a of items) {
    for (const b of items) {
      if (a.id === b.id) continue
      let hits = 0
      for (const key of mentionKeys(b.label)) hits += countHits(a.text, key)
      if (!hits) continue
      links.push({
        from: a.id,
        to: b.id,
        count: hits,
        samples: [`${a.path}:${a.line} · ${a.text.slice(0, 90)}`],
      })
      if (links.length >= cap) return links
    }
  }
  return links
}

/** 流程步骤文字里用到了哪个系统（同样只是字符串命中） */
export function stepUseLinks(steps: ArchDocStep[], items: ArchDocItem[], cap = 24): ArchDocLink[] {
  const links: ArchDocLink[] = []
  for (const s of steps) {
    for (const it of items) {
      let hits = 0
      for (const key of mentionKeys(it.label)) hits += countHits(s.text, key)
      if (!hits) continue
      links.push({
        from: s.id,
        to: it.id,
        count: hits,
        samples: [`${s.path}:${s.line} · ${s.text.slice(0, 90)}`],
      })
      if (links.length >= cap) return links
    }
  }
  return links
}

/** 文档事实装配：读盘在 main，这里只做“文本 → 条目”。 */
export function extractDocFacts(files: Array<{ path: string; text: string; bytes: number }>, skipped: Array<{ what: string; why: string }>, truncated = false): ArchDocFacts {
  const sources = files.map((f) => ({ path: f.path, lines: f.text.split(/\r?\n/).length, bytes: f.bytes }))
  const features: ArchDocItem[] = []
  const modules: ArchDocItem[] = []
  const steps: ArchDocStep[] = []
  const fallback: ArchDocItem[] = []
  let scannedBytes = 0

  for (const f of files) {
    scannedBytes += Number(f.bytes) || 0
    const sections = parseDocSections(f.path, f.text)
    for (const sec of sections) {
      if (isFeatureSection(sec.title)) {
        features.push(...featureItems(sec))
        continue
      }
      if (isStructureSection(sec.title)) {
        modules.push(...structureItems(sec))
        continue
      }
      if (isLoopSection(sec.title)) {
        steps.push(...loopSteps(sec))
        continue
      }
      if (isSystemSection(sec.title)) {
        const first = firstBodyLine(sec)
        if (first) {
          fallback.push(itemOf(sec.path, sec.line, sec.title, first.text, `${sec.title}：${first.text}`))
        }
      }
    }
  }

  // 同名条目去重：README 排在前面（扫描器已按优先级排序），保留第一份证据。
  const uniq = (list: ArchDocItem[]): ArchDocItem[] => {
    const seen = new Set<string>()
    const out: ArchDocItem[] = []
    for (const it of list) {
      const k = it.label.trim()
      if (!k || seen.has(k)) continue
      seen.add(k)
      out.push(it)
    }
    return out
  }
  const feat = uniq(features)
  const mods = uniq(modules)
  const fbs = uniq(fallback)
  // 关系只在**实际会画的那一批**条目里算（否则会画出指向不存在节点的边）
  const relationBase = feat.length >= 2 ? feat : mods.length >= 2 ? mods : fbs
  return {
    sources,
    features: feat,
    modules: mods,
    steps: dedupeSteps(steps),
    mentions: mentionLinks(relationBase),
    stepUses: stepUseLinks(dedupeSteps(steps), relationBase),
    skipped: (skipped || []).slice(0, 12),
    scannedBytes,
    truncated: !!truncated,
  }
}

function dedupeSteps(steps: ArchDocStep[]): ArchDocStep[] {
  const seen = new Set<string>()
  const out: ArchDocStep[] = []
  for (const s of steps) {
    const k = `${s.path}:${s.line}`
    if (seen.has(k)) continue
    seen.add(k)
    out.push(s)
  }
  return out
}

function docNode(item: ArchDocItem, row: number, rowTitle: string, kind: 'layer' | 'shared'): ArchNode {
  return {
    id: item.id,
    label: item.label,
    kind,
    files: 1,
    samples: [`${item.path}:${item.line} · ${item.text.slice(0, 120)}`],
    note: item.note || '来自文档条目',
    row,
    rowTitle,
  }
}

function docEdge(link: ArchDocLink, kind: 'mention' | 'use' | 'step', label: string): ArchEdge {
  return {
    from: link.from,
    to: link.to,
    kind,
    label: `${label} ×${link.count}`,
    count: link.count,
    samples: link.samples.slice(0, 3),
  }
}

function sourcesText(docs: ArchDocFacts, cap = 8): string {
  const list = docs.sources.slice(0, cap).map((s) => `${s.path}（${s.lines} 行）`)
  return list.join(' · ') + (docs.sources.length > cap ? ` · …等 ${docs.sources.length} 份` : '')
}

/** 功能系统模式：文档条目清单；关系只画“文中提到”。 */
export function buildSystemGraph(facts: ArchScanFacts): ArchGraph {
  const docs = facts.docs || { sources: [], features: [], modules: [], steps: [], mentions: [], stepUses: [], skipped: [], scannedBytes: 0, truncated: false }
  const project = facts.project || { id: '', name: '', repo: '' }
  const sourceItems = docs.features.length >= 2 ? docs.features : docs.modules.length >= 2 ? docs.modules : []
  const sourceKind: 'feature' | 'module' | 'none' = docs.features.length >= 2 ? 'feature' : docs.modules.length >= 2 ? 'module' : 'none'
  const missing: ArchMissing[] = []
  const evidence: string[] = []

  const all = sourceItems.slice(0, 16)
  const dropped = Math.max(0, sourceItems.length - all.length)
  const nodes: ArchNode[] = all.map((it, i) => {
    const row = Math.floor(i / 5)
    return docNode(it, row, `系统（文档 ${row + 1}）`, sourceKind === 'feature' ? 'layer' : 'shared')
  })
  const ids = new Set(nodes.map((n) => n.id))
  const edges: ArchEdge[] = []
  for (const link of docs.mentions || []) {
    if (!ids.has(link.from) || !ids.has(link.to)) continue
    edges.push(docEdge(link, 'mention', '文中提到'))
  }

  if (!docs.sources.length) {
    missing.push({ what: '可读文档', why: '没扫到 README / 设计文档 / 方针卡 —— 系统条目只能从文档来，不从目录名猜' })
  }
  if (!nodes.length) {
    missing.push({
      what: '系统条目',
      why: '文档里没有「功能一览 / 游戏特色」这类 `- **名字**：说明` 条目，也没有「结构地图」小节 —— 不按标题猜系统',
    })
  }
  if (nodes.length && !edges.length) {
    missing.push({
      what: '关系证据',
      why: '文档只列出系统，没有写出谁依赖谁；这张图只画清单，不编关系（连线只在“说明里出现另一个名字”时出现）',
    })
  }
  if (dropped > 0) {
    missing.push({ what: `其余 ${dropped} 个系统条目`, why: '一张图最多画 16 块；先画文档里靠前的，剩下的没删、只是没画' })
  }
  if (docs.truncated) {
    missing.push({ what: '完整文档列表', why: '文档太多 / 太大，这次只读了上限以内的部分' })
  }

  if (docs.sources.length) evidence.push(`文档来源（${docs.sources.length} 份）：${sourcesText(docs)}`)
  if (sourceKind === 'feature') evidence.push(`系统条目：${docs.features.length} 条，来自“功能一览 / 游戏特色”这类小节（只认加粗条目）`)
  if (sourceKind === 'module') evidence.push(`系统条目：${docs.modules.length} 条，来自“结构地图 / 模块清单”里的表格或条目（包括一行列出多个系统时的逐个展开）`)
  if (docs.modules.length && sourceKind === 'feature') evidence.push(`另有结构地图条目 ${docs.modules.length} 条（本轮以功能条目为主，没有混画）`)
  if (edges.length) evidence.push(`文中关系：${edges.length} 条 —— 只表示“A 的说明里出现了 B 的名字”，**不是依赖**`)
  if ((docs.stepUses || []).length) evidence.push(`文档里另有 ${docs.stepUses.length} 处“流程步骤提到系统”，玩法循环模式会用到`)
  if (dropped > 0) evidence.push(`被上限挡住的条目：${dropped} 条（未删除，只是没画）`)
  for (const s of docs.skipped || []) evidence.push(`跳过 ${s.what}：${s.why}`)
  evidence.push(`只读：这份图只读了 ${docs.sources.length} 份文档，没有改任何文件`)

  const target = project.name || project.id || '项目'
  const title = `${target} · 功能系统（文档）`
  const subtitle = sourceKind === 'feature'
    ? `系统条目来自 README / 设计文档的“功能一览”类小节，逐条带 文档:行；连线 = 文中提到，不代表依赖`
    : sourceKind === 'module'
      ? `系统条目来自“结构地图 / 模块清单”，逐条带 文档:行；连线 = 文中提到，不代表依赖`
      : `没有系统条目 —— 缺什么已逐条列出`
  const parts = [`${nodes.length} 个系统`, `${edges.length} 条文中关系`]
  if (docs.sources.length) parts.push(`读 ${docs.sources.length} 份文档`)
  if (missing.length) parts.push(`缺 ${missing.length} 项依据`)
  return {
    title,
    subtitle,
    nodes,
    edges,
    missing,
    evidence,
    text: nodes.length ? `${subtitle.split('；')[0]} · ${parts.join(' · ')}` : ARCH_SYSTEM_EMPTY_TEXT,
    scannedFiles: docs.sources.length,
    truncated: !!docs.truncated,
    mode: 'system',
  }
}

/** 玩法循环模式：上排 = 文档写明的流程步骤，下排 = 该系统条目；连线 = 下一步 / 流程用到。 */
export function buildGameGraph(facts: ArchScanFacts): ArchGraph {
  const docs = facts.docs || { sources: [], features: [], modules: [], steps: [], mentions: [], stepUses: [], skipped: [], scannedBytes: 0, truncated: false }
  const project = facts.project || { id: '', name: '', repo: '' }
  const missing: ArchMissing[] = []
  const evidence: string[] = []
  const steps = (docs.steps || []).slice(0, 12)
  // 2026-12-02：**没有核心循环就不画系统清单**。卡上的判据写得很死：
  // “仓库里没有任何 GDD/配置/口述 → 输出「缺什么」，0 个系统节点”。
  // 否则一个纯代码项目点“玩法循环”会看到一张“功能一览”—— 看起来像玩法，其实不是。
  const items = steps.length ? (docs.features.length >= 2 ? docs.features : docs.modules).slice(0, Math.max(0, 16 - steps.length)) : []

  const nodes: ArchNode[] = []
  steps.forEach((s, i) => {
    nodes.push({
      id: s.id,
      label: `${i + 1} ${s.label}`,
      kind: 'layer',
      files: 1,
      samples: [`${s.path}:${s.line} · ${s.text.slice(0, 120)}`],
      note: s.text.slice(0, 80),
      row: Math.floor(i / 5),
      rowTitle: `核心循环 ${Math.floor(i / 5) + 1}`,
    })
  })
  items.forEach((it, j) => {
    const row = 3 + Math.floor(j / 5)
    nodes.push({
      id: it.id,
      label: it.label,
      kind: 'shared',
      files: 1,
      samples: [`${it.path}:${it.line} · ${it.text.slice(0, 120)}`],
      note: it.note || '来自文档系统条目',
      row,
      rowTitle: `系统 ${Math.floor(j / 5) + 1}`,
    })
  })
  const ids = new Set(nodes.map((n) => n.id))
  const edges: ArchEdge[] = []
  for (let i = 0; i + 1 < steps.length; i++) {
    if (!ids.has(steps[i].id) || !ids.has(steps[i + 1].id)) continue
    edges.push({
      from: steps[i].id,
      to: steps[i + 1].id,
      kind: 'step',
      label: '下一步',
      count: 1,
      samples: [`${steps[i].path}:${steps[i].line} · ${steps[i].text.slice(0, 80)}`],
    })
  }
  for (const link of docs.stepUses || []) {
    if (!ids.has(link.from) || !ids.has(link.to)) continue
    edges.push(docEdge(link, 'use', '流程用到'))
  }

  if (!steps.length) {
    missing.push({
      what: '核心循环',
      why: '文档里没有「游戏流程 / 核心循环 / 玩法流程」小节，也没有有序步骤 —— 不按代码猜玩法；补一份 GDD / README 再来',
    })
  }
  if (steps.length && !items.length) {
    missing.push({ what: '系统条目', why: '文档里没有「功能一览 / 游戏特色」这类条目，所以只画了核心循环，没画系统' })
  }
  if (!docs.sources.length) {
    missing.push({ what: '可读文档', why: '没扫到 README / 设计文档 —— 玩法只能从文档或用户口述来，不从代码猜' })
  }
  if (docs.truncated) {
    missing.push({ what: '完整文档列表', why: '文档太多 / 太大，这次只读了上限以内的部分' })
  }

  if (docs.sources.length) evidence.push(`文档来源（${docs.sources.length} 份）：${sourcesText(docs)}`)
  if (steps.length) evidence.push(`核心循环：${steps.length} 步，来自文档里的有序列表（逐条带 文档:行）`)
  if (items.length) evidence.push(`系统条目：${items.length} 条，来自“功能一览 / 游戏特色”或结构地图`)
  if (edges.filter((e) => e.kind === 'use').length) evidence.push(`流程用到：${edges.filter((e) => e.kind === 'use').length} 条 —— 步骤文字里真的出现了该系统名`)
  for (const s of docs.skipped || []) evidence.push(`跳过 ${s.what}：${s.why}`)
  evidence.push('只读：没有执行游戏、没有读存档、没有改任何文件')

  const target = project.name || project.id || '项目'
  const title = `${target} · 玩法循环（文档）`
  const subtitle = steps.length
    ? `核心循环 ${steps.length} 步来自文档；连线 = 下一步 / 步骤文字里用到的系统（逐条带 文档:行）`
    : '没有核心循环材料 —— 缺什么已逐条列出；不按代码猜玩法'
  const parts = [`${steps.length} 步核心循环`, `${items.length} 个系统`, `${edges.length} 条连线`]
  if (missing.length) parts.push(`缺 ${missing.length} 项依据`)
  return {
    title,
    subtitle,
    nodes,
    edges,
    missing,
    evidence,
    text: nodes.length ? `玩法来自文档 · ${parts.join(' · ')}` : ARCH_GAME_EMPTY_TEXT,
    scannedFiles: docs.sources.length,
    truncated: !!docs.truncated,
    mode: 'game',
  }
}
