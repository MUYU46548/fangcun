/**
 * Fangcun Desktop — Data Layer (TypeScript)
 * Migrated from tegula/core.py + tegula/safe_io.py
 * 
 * P1 Stability Fixes:
 * - Replaced handwritten YAML parser with js-yaml
 * - Removed hardcoded path fallback (E:\CODE\CangKu\fangcun)
 * - Added backup integrity checksums (sha256)
 * - Better renderTask using yaml.dump for proper serialization
 */

import * as fs from 'fs'
import * as path from 'path'
import * as crypto from 'crypto'
import { app } from 'electron'
import * as yaml from 'js-yaml'

// ── Paths ──────────────────────────────────────────────────────────────

let DATA_DIR: string
let TASK_DIR: string
let REGISTRY_PATH: string
let BACKUP_DIR: string
let ACTIVITY_LOG: string

export function initPaths(): void {
  const exeDir = path.dirname(app.getPath('exe'))
  const cwd = process.cwd()
  const userData = app.getPath('userData')

  // ── 用户显式指定的数据目录优先（2026-09-22 数据分裂事故）─────────
  // 背景：安装版探测链（cwd → 父目录 → exeDir → userData）在安装目录与仓库
  // 无父子关系时必然回退 userData，与 dev 会话 / Python CLI / Hermes agent
  // 使用的仓库根分叉 —— 用户在两边各写各的数据，表现为“数据丢了”。
  // 修复：设置里切换过数据目录后，把选择持久化到 userData/data-dir.json，
  // 启动时优先读取。探测链只作为首次启动的默认值。
  const dataDirConfigPath = path.join(userData, 'data-dir.json')
  try {
    if (fs.existsSync(dataDirConfigPath)) {
      const cfg = JSON.parse(fs.readFileSync(dataDirConfigPath, 'utf-8'))
      const saved = String(cfg?.dir || '').trim()
      if (saved && fs.existsSync(path.join(saved, 'registry.yaml'))) {
        DATA_DIR = saved
        TASK_DIR = path.join(DATA_DIR, 'task-data')
        REGISTRY_PATH = path.join(DATA_DIR, 'registry.yaml')
        BACKUP_DIR = path.join(DATA_DIR, 'backups')
        ACTIVITY_LOG = path.join(TASK_DIR, '.activity.log')
        fs.mkdirSync(TASK_DIR, { recursive: true })
        fs.mkdirSync(BACKUP_DIR, { recursive: true })
        invalidateTaskCache()
        return
      }
    }
  } catch { /* 配置损坏则回退探测链，不炸启动 */ }

  // Priority: cwd (dev) → parent dirs (monorepo) → exeDir (portable) → userData (installed)
  // Walk up from cwd to find registry.yaml or task-data (monorepo: desktop/ → project root)
  //
  // ⚠ task-data 必须用 lstat 判定为“真实目录”，不能跟随链接。
  // 原因（2026-09-22 定位）：dev 态 desktop/task-data 是指向项目根真身的 junction，
  // 若把"存在 task-data"当作数据根标志，探测会在 desktop/ 这一层就命中 →
  // DATA_DIR 锁死在 desktop/：registry.yaml 找不到，notifications/todos/policies/
  // backups 全落到 desktop/ 下，Electron 与 CLI 的数据根分叉。
  const looksLikeDataRoot = (dir: string): boolean => {
    if (!dir) return false
    if (fs.existsSync(path.join(dir, 'registry.yaml'))) return true
    try {
      return fs.lstatSync(path.join(dir, 'task-data')).isDirectory() // lstat 不跟随链接
    } catch {
      return false
    }
  }

  let baseDir: string
  let searchDir = cwd
  let found = false
  for (let i = 0; i < 5; i++) {
    if (looksLikeDataRoot(searchDir)) {
      baseDir = searchDir
      found = true
      break
    }
    const parent = path.dirname(searchDir)
    if (parent === searchDir) break
    searchDir = parent
  }
  if (!found) {
    // 打包/便携态：exe 同级有数据根标记就用 exe 目录，否则落到 userData
    baseDir = looksLikeDataRoot(exeDir) ? exeDir : userData
  }

  DATA_DIR = baseDir
  TASK_DIR = path.join(DATA_DIR, 'task-data')
  REGISTRY_PATH = path.join(DATA_DIR, 'registry.yaml')
  BACKUP_DIR = path.join(DATA_DIR, 'backups')
  ACTIVITY_LOG = path.join(TASK_DIR, '.activity.log')

  fs.mkdirSync(TASK_DIR, { recursive: true })
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  invalidateTaskCache()
}

export function setDataDir(newDir: string): void {
  if (!fs.existsSync(path.join(newDir, 'registry.yaml')) && !fs.existsSync(path.join(newDir, 'task-data'))) {
    throw new Error(`目标目录没有 registry.yaml 或 task-data: ${newDir}`)
  }
  DATA_DIR = newDir
  TASK_DIR = path.join(DATA_DIR, 'task-data')
  REGISTRY_PATH = path.join(DATA_DIR, 'registry.yaml')
  BACKUP_DIR = path.join(DATA_DIR, 'backups')
  ACTIVITY_LOG = path.join(TASK_DIR, '.activity.log')
  fs.mkdirSync(TASK_DIR, { recursive: true })
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  invalidateTaskCache()
  // 持久化用户选择（2026-09-22）：否则重启后又回到探测默认值，
  // 用户表现为“切了目录但数据又丢了”。写失败不炸（下次启动回退探测链）。
  try {
    const cfgPath = path.join(app.getPath('userData'), 'data-dir.json')
    atomicWrite(cfgPath, JSON.stringify({ dir: newDir, savedAt: new Date().toISOString() }, null, 2))
  } catch { /* 持久化失败不影响本次会话 */ }
}

export function getDataDir(): string { return DATA_DIR }
export function isFirstRun(): boolean {
  return !fs.existsSync(REGISTRY_PATH) && !fs.existsSync(path.join(TASK_DIR, '..', 'registry.yaml'))
}

// ── 数据目录搬迁 ─────────────────────────────────────────────────────────

/** 搬迁纳入的顶层内容。.trash / .backup / backups 属本地缓存与回收站，不随迁。 */
export const MIGRATABLE_ENTRIES = ['task-data', 'registry.yaml', 'docs'] as const

export interface DataDirInspection {
  dir: string
  exists: boolean
  hasRegistry: boolean
  hasTaskData: boolean
  hasDocs: boolean
  taskCount: number
  archivedCount: number
  /** 既无 registry.yaml 也无 task-data —— 可以安全迁入 */
  empty: boolean
  isCurrent: boolean
  /** 目标位于当前目录内部（会把数据复制进自己里面） */
  insideCurrent: boolean
  /** 当前目录位于目标内部（迁移后新旧数据混在一起） */
  containsCurrent: boolean
}

function countTaskFiles(dir: string): { total: number; archived: number } {
  let total = 0
  let archived = 0
  if (!fs.existsSync(dir)) return { total, archived }
  const walk = (d: string, inArchive: boolean) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) {
        if (e.name === '.trash' || e.name === '.backup') continue
        walk(p, inArchive || e.name === 'archive')
      } else if (e.name.endsWith('.md') && !e.name.startsWith('_')) {
        total++
        if (inArchive) archived++
      }
    }
  }
  walk(dir, false)
  return { total, archived }
}

/** 只读体检：判断一个目录能不能作为数据目录迁入，不做任何写入 */
export function inspectDataDir(dir: string): DataDirInspection {
  const target = path.resolve(dir)
  const current = DATA_DIR ? path.resolve(DATA_DIR) : ''
  const hasRegistry = fs.existsSync(path.join(target, 'registry.yaml'))
  const hasTaskData = fs.existsSync(path.join(target, 'task-data'))
  const counts = countTaskFiles(path.join(target, 'task-data'))

  const isInside = (parent: string, child: string): boolean => {
    if (!parent || !child || parent === child) return false
    const rel = path.relative(parent, child)
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
  }

  return {
    dir: target,
    exists: fs.existsSync(target),
    hasRegistry,
    hasTaskData,
    hasDocs: fs.existsSync(path.join(target, 'docs')),
    taskCount: counts.total,
    archivedCount: counts.archived,
    empty: !hasRegistry && !hasTaskData,
    isCurrent: !!current && target === current,
    insideCurrent: isInside(current, target),
    containsCurrent: isInside(target, current),
  }
}

export interface MigrateResult {
  ok: boolean
  from: string
  to: string
  copiedFiles: number
  copiedBytes: number
  copiedEntries: string[]
  skipped: string[]
  errors: string[]
}

function copyTree(src: string, dest: string, stats: { files: number; bytes: number }): void {
  fs.mkdirSync(dest, { recursive: true })
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '.trash' || e.name === '.backup') continue
    const s = path.join(src, e.name)
    const d = path.join(dest, e.name)
    if (e.isDirectory()) {
      copyTree(s, d, stats)
    } else if (e.isFile()) {
      fs.copyFileSync(s, d)
      stats.files++
      try {
        stats.bytes += fs.statSync(d).size
      } catch { /* 统计失败不影响复制 */ }
    }
  }
}

/**
 * 把当前数据目录内容**复制**到 targetDir。
 *
 * 只复制：不删源、不切指针 —— 备份与切换由调用方编排。
 * 用复制而非移动：源目录原样保留，出错时用户的数据还在，符合"破坏性操作先快照"的纪律。
 */
export function migrateDataDir(targetDir: string, opts: { allowExisting?: boolean } = {}): MigrateResult {
  const from = DATA_DIR
  const to = path.resolve(targetDir)
  const result: MigrateResult = {
    ok: false, from, to,
    copiedFiles: 0, copiedBytes: 0,
    copiedEntries: [], skipped: [], errors: [],
  }

  if (!from) {
    result.errors.push('当前数据目录未初始化')
    return result
  }
  if (to === path.resolve(from)) {
    result.errors.push('目标目录与当前数据目录相同')
    return result
  }
  const rel = path.relative(path.resolve(from), to)
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
    result.errors.push('目标目录位于当前数据目录内部，不能迁入')
    return result
  }

  const existing = fs.existsSync(path.join(to, 'registry.yaml')) || fs.existsSync(path.join(to, 'task-data'))
  if (existing && !opts.allowExisting) {
    result.errors.push('目标目录已存在方寸数据（registry.yaml 或 task-data），需显式确认才能覆盖式迁入')
    return result
  }

  try {
    fs.mkdirSync(to, { recursive: true })
    const stats = { files: 0, bytes: 0 }
    for (const entry of MIGRATABLE_ENTRIES) {
      const src = path.join(from, entry)
      if (!fs.existsSync(src)) {
        result.skipped.push(entry)
        continue
      }
      const dest = path.join(to, entry)
      if (fs.statSync(src).isDirectory()) {
        copyTree(src, dest, stats)
      } else {
        fs.copyFileSync(src, dest)
        stats.files++
        try {
          stats.bytes += fs.statSync(dest).size
        } catch { /* ignore */ }
      }
      result.copiedEntries.push(entry)
    }
    result.copiedFiles = stats.files
    result.copiedBytes = stats.bytes
    result.ok = result.errors.length === 0
  } catch (e) {
    result.errors.push(`复制失败：${(e as Error).message}`)
  }
  return result
}

export function createFreshSetup(targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true })
  TASK_DIR = path.join(targetDir, 'task-data')
  REGISTRY_PATH = path.join(targetDir, 'registry.yaml')
  BACKUP_DIR = path.join(targetDir, 'backups')
  ACTIVITY_LOG = path.join(TASK_DIR, '.activity.log')
  fs.mkdirSync(TASK_DIR, { recursive: true })
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  if (!fs.existsSync(REGISTRY_PATH)) {
    fs.writeFileSync(REGISTRY_PATH, '# 方寸 registry\nprojects:\n  - id: fangcun\n    name: 方寸\n    repo: .\n', 'utf-8')
  }
}

export function importFromPythonTegula(targetDir: string, pythonTegulaDir: string): void {
  const srcTask = path.join(pythonTegulaDir, 'task-data')
  const srcReg = path.join(pythonTegulaDir, 'registry.yaml')
  if (fs.existsSync(srcReg)) {
    fs.copyFileSync(srcReg, path.join(targetDir, 'registry.yaml'))
  }
  if (fs.existsSync(srcTask)) {
    fs.mkdirSync(targetDir, { recursive: true })
    const destTask = path.join(targetDir, 'task-data')
    fs.mkdirSync(destTask, { recursive: true })
    for (const f of fs.readdirSync(srcTask)) {
      if (f.endsWith('.md')) {
        fs.copyFileSync(path.join(srcTask, f), path.join(destTask, f))
      }
    }
  }
}

export function getTaskDir(): string { return TASK_DIR }
export function getRegistryPath(): string { return REGISTRY_PATH }

// ── Status Enum ─────────────────────────────────────────────────────────

/**
 * 合法状态（顺序即看板列顺序）。
 *
 * 「已取消」是 2026-11-23 K2 拍板的**第八个状态**（"已取消默认隐藏，多搞一个按钮当开关"）。
 * 它和「驳回」必须分开：驳回 = 被否决（要返工），已取消 = 不做了（终态）。
 * 判定口径见 `shared/cancelColumn.ts`；⚠ 与 Python `core.STATUSES` **必须逐字一致**
 * （verify.py 第 27 组会比对，改一处不改另一处会当场变红）。
 */
export const STATUSES = ['草稿', '待审批', '待办', '进行中', '待验收', '完成', '驳回', '已取消'] as const
export type Status = typeof STATUSES[number]

/**
 * 写盘前要**归一**的已知误写（2026-10-21，与 Python `core.STATUS_ALIASES` 逐字一致）。
 *
 * 为什么要有它：状态白名单此前只在体检（doctor / verify / `core.illegal_status`）里被用，
 * **写入路径一个校验都没有** —— 2026-10-19 那批从外部账本导进来的 7 张卡把“已完成”
 * 直接写进了 `状态:`，看板分组/统计全靠猜，直到 verify 变红才被发现。
 * 归一表只收语义无歧义的两种：`已完成`＝`完成`、`待处理`（日志页分区叫法）＝`待办`。
 * 未识别的非法值**不吞也不拦**（照写 + 警告）：硬抛会把批量导入/回写打断在半途，
 * 而"看得见的坏数据"比"导入失败一半"好收拾。
 */
export const STATUS_ALIASES: Record<string, Status> = { '已完成': '完成', '待处理': '待办' }

/** 已知误写 → 合法值；其余（含合法值 / 空串 / undefined）原样返回。 */
export function normalizeStatusAlias(s: unknown): any {
  const v = String(s ?? '').trim()
  return (STATUS_ALIASES as Record<string, string>)[v] || s
}

/** 写盘前的告警（不拦）：返回值给调用方决定要不要显性报出来。 */
export function isStatusLegal(s: unknown): boolean {
  const v = String(s ?? '').trim()
  return !v || (STATUSES as readonly string[]).includes(v)
}

// ── Priority Enum ───────────────────────────────────────────────────────

/**
 * 优先级取值。与 Python CLI（tegula/core.py parse_quick_add）及全部历史任务文件一致，用中文。
 * 不要在这里引入英文枚举 —— 曾经桌面版新建写 'normal'，导致看板按优先级分组时
 * 中文任务与英文任务分到两组，是明确的数据不一致。
 */
export const PRIORITIES = ['高', '中', '低'] as const
export type Priority = typeof PRIORITIES[number]

/** 历史别名 → 中文。MCP 工具文档、旧版桌面代码都写过英文值。 */
const PRIORITY_ALIASES: Record<string, Priority> = {
  '高': '高', '中': '中', '低': '低',
  high: '高', medium: '中', normal: '中', low: '低',
  urgent: '高', critical: '高', highest: '高',
  p0: '高', p1: '中', p2: '低', p3: '低',
  h: '高', m: '中', l: '低',
}

/**
 * 归一优先级：能识别的别名一律转成 高/中/低；
 * 无法识别时**原样返回**（不丢用户手写的值），空值返回 ''。
 */
export function normalizePriority(v: unknown): string {
  if (v === undefined || v === null) return ''
  const s = String(v).trim()
  if (!s) return ''
  return PRIORITY_ALIASES[s.toLowerCase()] || s
}

export function isKnownPriority(v: unknown): boolean {
  return (PRIORITIES as readonly string[]).includes(normalizePriority(v))
}

// ── Task Types ──────────────────────────────────────────────────────────

export interface TaskFrontmatter {
  id: string
  title?: string
  project?: string
  status?: Status
  priority?: string
  assignee?: string
  tags?: string[]
  created?: string
  updated?: string
  expected_update?: string  // optimistic lock
  blockers?: string[]
  /** 新建卡时回答的“在等谁”（2026-12-25）：显式“无”或原始答案；旧卡没有 = 未填 */
  waiting_on?: string
  /** 卡的 `阻塞` 字段每条的出处（JSON 字符串，键是阻塞卡 id）；旧卡没有 */
  blocker_sources?: string
  /** 规划附件（2026-12-06 · 卡 51fab4c5）：相对数据根的路径；文件本体在 task-data/plans/_attachments/ */
  attachments?: string[]
  /** 澄清卷名（2026-11-11 · 进队列锁）：声明了就必须过闸才能变「待办」 */
  clarify?: string
  [key: string]: unknown
}

export interface Task {
  id: string
  fm: TaskFrontmatter
  body: string
  path: string
  /**
   * 是否位于归档区（task-data/archive/）—— **由路径推导、由主进程统一盖章**。
   *
   * 归档的唯一权威定义是路径（见 AGENTS.md“归档视图语义铁律”）。此前渲染层拿
   * `t.archived` 画“📦 已归档”角标，而主进程从不赋这个字段 → 角标永远是假的；
   * 而 batchArchive 只改 status 不移动文件 → 造出“假归档”（用户 2026-09-25）。
   * 现在在 loadAllTasksRaw 里按路径盖一次章，角标 / 详情 / 归档视图三个消费方同源。
   */
  archived?: boolean
}

// ── Editable Field Specs ────────────────────────────────────────────────
//
// 新建 / 编辑表单的唯一事实来源。此前 openEdit 只读 6 个字段，导致
// assignee / deadline / batch / blockers / memo 没有任何编辑入口 ——
// 想改截止日期只能手改文件。新增字段时只改这里，表单自动跟随。

export interface TaskFieldSpec {
  key: string
  label: string
  type: 'text' | 'textarea' | 'select' | 'tags' | 'list' | 'date'
  options?: readonly string[]
  /** 选项来自运行时数据（目前仅 projects），渲染层负责填充 */
  optionsFrom?: 'projects'
  placeholder?: string
  hint?: string
  span: 'half' | 'full'
  /**
   * 条件显示（2026-10-13 暮雨第 3 条）。**必须是可序列化的声明，不能是函数** ——
   * 这份 spec 要过 IPC（`taskFieldSpecs`），函数过不去。
   *
   * 语义 = **任一命中即显示**（OR）：值非空 ｜ 标签里有 `tag` ｜ 标题以 `titlePrefix` 开头。
   * 用途：像“架构图”这种**只对一类卡有意义**的字段，别在每张卡的编辑器里都堆一个空文本框。
   * ⚠ 隐藏 ≠ 不保存：`saveEdit` 仍按**全量 spec** 收集，隐藏字段的已有值不会被清掉。
   */
  visibleWhen?: {
    /** 该字段当前值非空就显示（"填过就还在"，不会因为不满足其他条件而消失） */
    hasValue?: boolean
    /** 任务的标签里含有这个标签就显示 */
    tag?: string
    /** 任务标题以这个前缀开头就显示 */
    titlePrefix?: string
  }
}

export const TASK_FIELD_SPECS: readonly TaskFieldSpec[] = [
  { key: 'title', label: '标题', type: 'text', span: 'full', placeholder: '一句话说清要做什么' },
  { key: 'project', label: '项目', type: 'select', span: 'half', optionsFrom: 'projects',
    hint: '不选 = 未归属，照样能在看板上看见' },
  // 2026-10-31（暮雨第 2 条：“感觉很难填写，而且部分字段容易让人误解”）：
  // 字段一个没减（减了老卡就编辑不了），但每个会让人犹豫的都补一句"它到底影响什么"。
  // 判据：看这句 hint 之后，不会再去猜"选了这个会不会动到别的东西"。
  { key: 'status', label: '状态', type: 'select', span: 'half', options: STATUSES,
    hint: '新建一般选“待办”；“待审批”只给 AI 出的卡，点头才转正' },
  { key: 'priority', label: '优先级', type: 'select', span: 'half', options: PRIORITIES,
    hint: '只影响排序与“下一步”推荐，不影响能不能做' },
  { key: 'assignee', label: '指派', type: 'text', span: 'half', placeholder: 'dsh / human / 用户',
    hint: '写谁来做；留空 = 还没人领，agent 照样能取' },
  // 2026-09-22（用户第 6 条）：日历要能"指派时间或时间段"。
  // 单日截止用 deadline；开始+截止构成时间段，日历上画成跨天横条。
  { key: 'start', label: '开始', type: 'text', span: 'half', placeholder: 'YYYY-MM-DD（可选）',
    hint: '和“截止”都填 = 一段时间，日历上画成跨天横条' },
  { key: 'deadline', label: '截止', type: 'text', span: 'half', placeholder: 'MM-DD 或 YYYY-MM-DD',
    hint: '只填这个 = 单日截止；逾期会进“哪些逾期了”' },
  { key: 'batch', label: '批次', type: 'text', span: 'half', placeholder: '如 2026-Q3',
    hint: '同一批一起验收的卡共用一个名字；路线图按它分组' },
  { key: 'tags', label: '标签', type: 'tags', span: 'full', placeholder: '逗号分隔，如 ui, bug',
    hint: '自由分类，能搜能筛；不会变成页签' },
  { key: 'blockers', label: '阻塞', type: 'list', span: 'full', placeholder: '逗号分隔的任务 ID',
    hint: '只填“做完它才能开始”的卡 —— 填"相关"的卡会让阻塞页失真' },
  { key: 'waiting_on', label: '在等谁', type: 'text', span: 'full', placeholder: '新建卡时答的：无 / 任务:<id> / 项目:<名> / 外部:<事> / 人:<名>',
    hint: '新建卡必须回答一次；写“无”是显式答案。旧卡留空 = 未填，不批量补', visibleWhen: { hasValue: true } },
  { key: 'memo', label: '附言', type: 'textarea', span: 'full', placeholder: '给执行者的一句提醒',
    hint: '不进正文，只给执行的人看' },
  // 驳回理由（2026-10-30 暮雨第 2 条）：可选（有些卡一看就是错的，不必逼人写作文）、
  // 可编辑（点完还能改）、卡面与详情常驻（退回返工也不消失）。
  // 只在有值时出现 —— 没被驳回过的卡不该多一个空框。
  {
    key: 'reject_reason', label: '驳回理由', type: 'textarea', span: 'full',
    placeholder: '哪里不行 / 要改成什么样（可留空；留空也算一次驳回）',
    hint: '上一次驳回为什么退回来。可以改；退回返工后仍留在卡上，直到下一次裁决。',
    visibleWhen: { hasValue: true },
  },
  // 机制条款 3（2026-10-06 卡 003）：每轮返工收尾打一枚**归因**标签。
  // 不是追责，是让三个月后能回答“这三档各占多少”—— 哪一环在漏，看分布就知道。
  // 三档 + 空：留空 = 这一轮不算返工，或者还没顾上归因。旧卡没有这个键 → 不渲染、零影响。
  {
    key: 'attribution', label: '返工归因', type: 'select', span: 'half',
    options: ['', '需求没拟死', '选型没论证', '执行层改不对'],
    hint: '这一轮返工该怪哪一环？留空 = 不是返工 / 还没归因',
  },
  { key: 'body', label: '正文', type: 'textarea', span: 'full', placeholder: '支持 Markdown，- [ ] 为可勾选项' },
  // 架构图（2026-10-13 暮雨第 2 条 · 方案 A）：给项目说明卡挂一张分层架构图。
  // 值是 `LayerDiagramSpec` 的 **JSON 字符串**（见 desktop/src/shared/layerDiagram.ts）。
  // ⚠ 为什么用标量存 JSON、而不是 YAML 嵌套映射：Python 侧的 YAML 读法**读不了嵌套映射**
  //   （全仓只许 1 处的红线），用标量才两头都安全。留空 = 不画，旧卡零影响。
  {
    key: 'architecture', label: '架构图', type: 'textarea', span: 'full',
    placeholder: '{"lanes":[{"name":"客户端层","cards":[{"label":"Web App"}]}],"between":["HTTP / WSS"],"width":900}',
    hint: '留空 = 不画。填 JSON（层 / 卡片 / 层间协议），任务预览里会渲染成分层架构图。',
    // 只在“填过值”或“项目说明卡”（标签带 `项目说明` / 标题以“项目说明”开头）时出现 ——
    // 别的卡用不上它，别在每张卡的编辑器里都塞一个空文本框。
    visibleWhen: { hasValue: true, tag: '项目说明', titlePrefix: '项目说明' },
  },
]

/** 除 body 外可由表单直接写入 frontmatter 的字段 */
export const EDITABLE_FM_KEYS = TASK_FIELD_SPECS
  .map(f => f.key)
  .filter(k => k !== 'body')

/** Task → 表单值。数组字段转成逗号串，便于在单行输入框里编辑。 */
export function taskToFormValues(task: Task | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const spec of TASK_FIELD_SPECS) {
    if (spec.key === 'body') {
      out.body = task?.body ?? ''
      continue
    }
    const v = task ? (task.fm as Record<string, unknown>)[spec.key] : undefined
    if (spec.type === 'tags' || spec.type === 'list') {
      out[spec.key] = Array.isArray(v) ? v.join(', ') : (v === undefined || v === null ? '' : String(v))
    } else {
      out[spec.key] = v === undefined || v === null ? '' : String(v)
    }
  }
  return out
}

/**
 * 表单值 → frontmatter 补丁。
 * 只处理 EDITABLE_FM_KEYS 内的键；未出现在 values 里的字段不动（不会误清空）。
 */
export function formValuesToPatch(values: Record<string, string>): Partial<TaskFrontmatter> {
  const patch: Record<string, unknown> = {}
  for (const spec of TASK_FIELD_SPECS) {
    if (spec.key === 'body') continue
    const raw = values[spec.key]
    if (raw === undefined) continue
    const s = String(raw).trim()

    if (spec.type === 'tags' || spec.type === 'list') {
      patch[spec.key] = s ? s.split(',').map(x => x.trim()).filter(Boolean) : []
    } else if (spec.key === 'priority') {
      patch.priority = normalizePriority(s) || '中'
    } else {
      patch[spec.key] = s
    }
  }
  return patch as Partial<TaskFrontmatter>
}

// ── YAML Parser (js-yaml) ──────────────────────────────────────────────

// Chinese → English field name mapping (Python tegula compat)
export const FIELD_MAP: Record<string, string> = {
  '标题': 'title',
  '项目': 'project',
  '状态': 'status',
  '批次': 'batch',
  // “开始”与“截止”组成时间段（2026-09-22，用户第 6 条）。
  // Python 侧 MANAGED_KEYS 同步加入“开始”并在 render_task 里显式输出 ——
  // 否则桌面版写的时间段会被 Python 的 render_task 丢掉（受管键漏输出=静默丢字段）。
  '开始': 'start',
  '截止': 'deadline',
  '优先级': 'priority',
  '创建': 'created',
  '更新': 'updated',
  '来源': 'source',
  '指派': 'assignee',
  '验收': 'review',
  '阻塞': 'blockers',
  '在等谁': 'waiting_on',
  '阻塞出处': 'blocker_sources',
  '附言': 'memo',
  '资源': 'resources',
  '方案': 'plan',
  '结果记录': 'result_log',
  // 驳回理由（2026-10-30 暮雨第 2 条）：以前理由只追加在 `结果记录` 一段长文本里，
  // 驳回后再点“退回返工”，卡面就再也看不到为什么被退回来 —— 于是“驳回”等于没发生。
  // 现在独立成字段：可选、可编辑、卡面常驻、退回返工也不抹掉。
  '驳回理由': 'reject_reason',
  '驳回时间': 'reject_at',
  '派活时间': 'dispatch_time',
  // 认领（2026-10-22）：Python 侧 MANAGED_KEYS 同步加入并在 render_task 里显式输出 ——
  // 受管键漏输出 = Python 一写回就把桌面写的认领静默抹掉（这个坑“开始”字段踩过）。
  '认领人': 'claimed_by',
  '认领时间': 'claimed_at',
  'agent': 'agent',
  '验收清单': 'review_checklist',
  '预算': 'budget',
  'cron': 'cron',
  'context': 'context',
  'id': 'id',
  'tags': 'tags',
  // Python CLI（tegula/core.py MANAGED_KEYS）用中文键“标签”写 tags。
  // 漏掉这条映射会导致 Python 写的标签在桌面版读到 undefined —— 放在 'tags' 之后，
  // 保证 REVERSE_FIELD_MAP 反向映射回来是中文“标签”，与 Python 对齐。
  '标签': 'tags',
  'type': 'type',
  'plan_status': 'plan_status',
  '实际成本': 'actual_cost',
  // 2026-10-06 卡 003：返工归因在文件里存中文键（与 Python MANAGED_KEYS 对齐），
  // TS 内部用 attribution。⚠ 两侧同改：Python 侧 MANAGED_KEYS + render_task 显式输出行。
  '归因': 'attribution',
  // 架构图（2026-10-13 暮雨第 2 条 · 方案 A）：项目说明卡内嵌分层架构图。
  // ⚠ 两侧同改：Python MANAGED_KEYS + render_task 显式输出行。
  '架构': 'architecture',
  // 澄清卷（2026-11-11 · 进队列锁）：卡上写 `澄清: <卷名>` 表示“这张卡出自一次澄清”。
  // ⚠ 两侧同改：Python 侧 MANAGED_KEYS + render_task 显式输出 —— 否则 `tegula done` 一写回
  //   就把桌面/问卷写的卷名静默抹掉，卡于是“再也说不出自己该过哪个闸”。
  '澄清': 'clarify',
}

// English → Chinese field name mapping (for renderTask compat with Python CLI)
const REVERSE_FIELD_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(FIELD_MAP).map(([zh, en]) => [en, zh])
)

// Preferred output order for frontmatter fields
const FM_ORDER = [
  'id', 'title', 'project', 'status', 'priority', 'assignee', 'tags',
  'created', 'updated', 'blockers', 'waiting_on', 'blocker_sources', 'expected_update', 'batch', 'start', 'deadline',
  'source', 'review', 'memo', 'resources', 'plan', 'result_log',
  'reject_reason', 'reject_at', 'architecture',
  // 认领（2026-10-22 · 学信箱模式的 claim/ack）：与 dispatch_time 同属“机器写的时刻”，
  // 刻意**不进 TASK_FIELD_SPECS**（不给界面手改）—— 它们是机制字段，手改一个错时间戳
  // 会让租约判定错乱。要看的话界面读得到（fm 里就有），只是不给编辑框。
  // ⚠ 实测（2026-10-22）：这两个键**只是不在 FM_ORDER 里并不会丢** —— renderTask 后面
  //   还有一段"剩余未知字段原样输出"会兜住它们。列在这里是为了**输出顺序**（跟
  //   dispatch_time 挨着更易读）。真正决定"会不会丢"的是别名表里的中文键映射：
  //   少了 `'认领人': 'claimed_by'`，写回去会变成英文键，Python 侧就读不到。
  'dispatch_time', 'claimed_by', 'claimed_at', 'agent', 'review_checklist', 'budget', 'cron', 'context',
  'type', 'plan_status', 'attribution', 'clarify', 'attachments',
]

export function parseRegistry(includeReleased = true): any[] {
  if (!fs.existsSync(REGISTRY_PATH)) return []
  const content = fs.readFileSync(REGISTRY_PATH, 'utf-8')
  const data = yaml.load(content) as any
  if (!data) return []
  const projects = data.projects || []
  if (includeReleased && Array.isArray(data.released)) {
    return [...projects, ...data.released]
  }
  return projects
}

// ── Task File I/O ───────────────────────────────────────────────────────

export interface NewProjectFields {
  id: string
  name?: string
  repo?: string
  tasks?: string
  description?: string
}

/** YAML 标量安全序列化：含特殊字符时加引号，避免写出会被 yaml 误解析的值 */
function yamlScalar(v: unknown): string {
  const s = String(v ?? '').trim()
  if (!s) return '""'
  if (/[:#[\]{},"'&*!|>%@`]/.test(s) || /^\s|\s$/.test(s)) return JSON.stringify(s)
  return s
}

/**
 * 往 registry.yaml 追加一个项目。
 *
 * 用“文本块追加”而不是 yaml.load + yaml.dump 重写：
 * registry.yaml 是给人手改的，顶部有大段说明注释、每行还有自定义中文字段，
 * dump 重写会把注释全部丢掉、字段顺序打乱。这里只在 projects 段落末尾插一段，
 * 其余内容逐字节保留。
 *
 * 写前自校验：新内容必须能解析、且项目数恰好 +1、且新 id 可见 —— 任一不满足就放弃写入。
 */
export function addProjectToRegistry(fields: NewProjectFields): { ok: boolean; error?: string } {
  const id = String(fields.id || '').trim()
  if (!id) return { ok: false, error: '项目 ID 不能为空' }
  if (!/^[A-Za-z0-9._-]+$/.test(id)) {
    return { ok: false, error: '项目 ID 只能包含字母、数字、点、下划线和连字符' }
  }
  if (!fs.existsSync(REGISTRY_PATH)) {
    return { ok: false, error: '找不到 registry.yaml' }
  }

  const content = fs.readFileSync(REGISTRY_PATH, 'utf-8')
  let parsed: any
  try {
    parsed = yaml.load(content)
  } catch (e) {
    return { ok: false, error: `registry.yaml 解析失败：${(e as Error).message}` }
  }
  const existing = Array.isArray(parsed?.projects) ? parsed.projects : []
  if (existing.some((p: any) => String(p?.id) === id)) {
    return { ok: false, error: `项目 ID“${id}”已存在` }
  }

  const lines = [
    `  - id: ${yamlScalar(id)}`,
    `    name: ${yamlScalar(fields.name || id)}`,
    `    tasks: ${yamlScalar(fields.tasks || '')}`,
    `    repo: ${yamlScalar(fields.repo || '')}`,
    `    tools: []`,
    `    sources: []`,
  ]
  if (fields.description && String(fields.description).trim()) {
    lines.push(`    说明: ${yamlScalar(fields.description)}`)
  }
  const eol = content.includes('\r\n') ? '\r\n' : '\n'
  const block = lines.join(eol) + eol

  // 插到 released: 之前（若存在），否则追加到末尾。
  // ⚠ 2026-10-05 修：不能直接把插入点定在 `released:` 那一行 —— 它**上面紧邻的注释是在描述
  //   已发布段**（“# 已发布 / 历史项目…”），新项目插到注释下面会看起来像"已发布项目"
  //   （实际发生过：TEST/TEST2 落到那两条注释之后，Python 侧解析器又因此漏读）。
  //   所以从 released: 往上跳过紧邻的空行与注释，插在它们**之前**。
  // ⚠ 2026-11-21 真 bug（暮雨「无法新建项目」）：此前用 `split(/\r?\n/).join('\n')` 的长度
  //   反推插入偏移。Windows 上 registry.yaml 是 **CRLF**，join 成 LF 后每行少 1 个字符，
  //   偏移越往前越短 → 切片落在一行中间，写前自校验直接报
  //   `bad indentation of a mapping entry`，新项目写不进去。现在直接在**原串**上回退整行，
  //   不再重拼字符串，CRLF/LF 都不会偏。
  let next: string
  const releasedIdx = content.search(/^released:\s*$/m)
  if (releasedIdx < 0) {
    next = content.replace(/\s*$/, eol) + block
  } else {
    let insertAt = releasedIdx
    // 从 released: 行首往上退：紧邻的空行/注释不属于 projects 段，插在它们之前。
    // ⚠ 从 insertAt - 2 找上一行的换行：insertAt 本身就在行首，-1 会找到“紧贴它前面”
    //   那个换行，算出的 lineStart 还是 insertAt，循环原地打转（2026-11-21 首版就踩了）。
    while (insertAt > 0) {
      const prevNl = insertAt >= 2 ? content.lastIndexOf('\n', insertAt - 2) : -1
      const lineStart = prevNl + 1
      const line = content.slice(lineStart, insertAt).replace(/\r?\n$/, '')
      if (!line.trim() || line.trim().startsWith('#')) {
        insertAt = lineStart
        continue
      }
      break
    }
    next = content.slice(0, insertAt) + block + eol + content.slice(insertAt)
  }

  // 写前自校验 —— 宁可不写，也不破坏 registry.yaml
  try {
    const check = yaml.load(next) as any
    const after = Array.isArray(check?.projects) ? check.projects : []
    if (after.length !== existing.length + 1) {
      return { ok: false, error: '写入校验失败：项目数不符合预期，已放弃写入' }
    }
    if (!after.some((p: any) => String(p?.id) === id)) {
      return { ok: false, error: '写入校验失败：新项目未出现在解析结果中，已放弃写入' }
    }
  } catch (e) {
    return { ok: false, error: `写入内容无法解析，已放弃：${(e as Error).message}` }
  }

  atomicWrite(REGISTRY_PATH, next)
  logActivity('-', 'registry_add_project', id)
  return { ok: true }
}

/**
 * 从 registry.yaml **移除**一个项目的登记（2026-10-05 用户：“项目页签里似乎没有添加和删除项目的入口”）。
 *
 * 边界说死（避免变成"删数据"）：
 *   · **只动 registry.yaml 里的那一段文本块** —— 不删任务卡、不删方针卡、不碰项目仓库任何文件；
 *   · 删掉登记后，该项目下的任务卡会变成“未归属项目”（卡还在，只是不再挂在这个项目下）；
 *   · 与 add 对称：文本块删除（不 dump 重写，保留注释与字段顺序）+ 写前自校验。
 *
 * 写前自校验：新内容必须能解析、项目总数恰好 -1、该 id 不再出现 —— 任一不满足就放弃写入。
 */
export function removeProjectFromRegistry(id: string): { ok: boolean; error?: string } {
  const pid = String(id || '').trim()
  if (!pid) return { ok: false, error: '项目 ID 不能为空' }
  // 与 add 同一字符集约束（顺带保证下面拼正则时无注入）
  if (!/^[A-Za-z0-9._-]+$/.test(pid)) {
    return { ok: false, error: '项目 ID 含非法字符' }
  }
  if (!fs.existsSync(REGISTRY_PATH)) return { ok: false, error: '找不到 registry.yaml' }

  const content = fs.readFileSync(REGISTRY_PATH, 'utf-8')
  let parsed: any
  try {
    parsed = yaml.load(content)
  } catch (e) {
    return { ok: false, error: `registry.yaml 解析失败：${(e as Error).message}` }
  }
  const beforeP = Array.isArray(parsed?.projects) ? parsed.projects : []
  const beforeR = Array.isArray(parsed?.released) ? parsed.released : []
  const exists = [...beforeP, ...beforeR].some((p: any) => String(p?.id) === pid)
  if (!exists) return { ok: false, error: `registry.yaml 里没有项目“${pid}”` }

  // ── 文本块定位：从 `- id: <pid>` 那行起，到下一个同级列表项或下一个顶级键为止
  const lines = content.split(/\r?\n/)
  const reStart = new RegExp(`^\\s*-\\s*id:\\s*['"]?${pid.replace(/\./g, '\\.')}['"]?\\s*$`)
  const start = lines.findIndex((l) => reStart.test(l))
  if (start < 0) {
    return { ok: false, error: `定位不到项目“${pid}”的文本块（未做任何修改）` }
  }
  const indent = (lines[start].match(/^\s*/) || [''])[0].length
  let end = start + 1
  while (end < lines.length) {
    const l = lines[end]
    if (!l.trim()) { end++; continue }
    const li = (l.match(/^\s*/) || [''])[0].length
    // 同级（或更浅）的下一个列表项 → 本块结束
    if (/^\s*-/.test(l) && li <= indent) break
    // 顶级键（projects: / released: / members: ...）→ 本块结束
    if (li === 0) break
    end++
  }
  // 连带把块尾部紧邻的空行一起收掉，避免留下连续空行
  while (end < lines.length && !lines[end].trim()) end++

  const next = [...lines.slice(0, start), ...lines.slice(end)].join('\n')

  try {
    const check = yaml.load(next) as any
    const afterP = Array.isArray(check?.projects) ? check.projects : []
    const afterR = Array.isArray(check?.released) ? check.released : []
    if (afterP.length + afterR.length !== beforeP.length + beforeR.length - 1) {
      return { ok: false, error: '写入校验失败：项目数不符合预期，已放弃写入' }
    }
    if ([...afterP, ...afterR].some((p: any) => String(p?.id) === pid)) {
      return { ok: false, error: '写入校验失败：项目仍出现在解析结果中，已放弃写入' }
    }
  } catch (e) {
    return { ok: false, error: `写入内容无法解析，已放弃：${(e as Error).message}` }
  }

  atomicWrite(REGISTRY_PATH, next)
  logActivity('-', 'registry_remove_project', pid)
  return { ok: true }
}

// ── registry 项目**路径**两字段（2026-11-29 · 暮雨：「方寸根本无法对项目路径进行编辑」）──
/**
 * 为什么单独一组、不并进 `PROJECT_TEXT_FIELDS`：
 *   · 那三个是**文本**（状态/路线图/说明），怎么写都不会坏；
 *   · 这两个是**路径**（repo / app），写错了项目就连不上、按钮点了没反应 ——
 *     校验规则完全不同（绝对路径、不许 `..`），放一起会把两边都搅浑。
 *   · 旧契约「传 repo 必须拒绝」保持不变（`updateProjectFields` 一个字节没动），
 *     路径改走这个新函数 + 新 IPC，各自有各自的白名单和测试。
 */
export const PROJECT_PATH_FIELDS = ['repo', 'app'] as const
export type ProjectPathField = typeof PROJECT_PATH_FIELDS[number]

/** Windows 绝对路径（盘符或 UNC）。空串 = 清空，允许。 */
function isAbsolutePathLike(v: string): boolean {
  if (/^[A-Za-z]:[\\/]/.test(v)) return true
  if (/^\\\\[^\\]+\\/.test(v)) return true
  return false
}

function loadRegistryDoc(): { ok: boolean; error?: string; doc?: any; content?: string } {
  if (!fs.existsSync(REGISTRY_PATH)) return { ok: false, error: '找不到 registry.yaml' }
  const content = fs.readFileSync(REGISTRY_PATH, 'utf-8')
  try {
    return { ok: true, doc: yaml.load(content), content }
  } catch (e) {
    return { ok: false, error: `registry.yaml 解析失败：${(e as Error).message}` }
  }
}

/** 读一个项目的两个路径 + 它们**现在存不存在**（界面要能当场看出"这路径已经死了"） */
export function readProjectPaths(id: string): {
  ok: boolean
  error?: string
  paths?: Record<ProjectPathField, string>
  exists?: Record<ProjectPathField, boolean>
} {
  const pid = String(id || '').trim()
  if (!pid) return { ok: false, error: '项目 ID 不能为空' }
  const r = loadRegistryDoc()
  if (!r.ok || !r.doc) return { ok: false, error: r.error }
  const all = [...(Array.isArray(r.doc.projects) ? r.doc.projects : []), ...(Array.isArray(r.doc.released) ? r.doc.released : [])]
  const proj = all.find((x: any) => String(x?.id) === pid)
  if (!proj) return { ok: false, error: `registry.yaml 里没有项目“${pid}”` }
  const paths = { repo: String(proj.repo ?? ''), app: String(proj.app ?? '') }
  const exists = { repo: false, app: false }
  for (const k of PROJECT_PATH_FIELDS) {
    const v = paths[k].trim()
    try { exists[k] = !!v && fs.existsSync(v) } catch { exists[k] = false }
  }
  return { ok: true, paths, exists }
}

/**
 * 改 repo / app。与 `updateProjectFields` 同一套安全纪律：
 *   文本块级就地替换 → 写前用 yaml.load 自校验（能解析 + 项目总数不变 + 读回值 === 期望）→ 才落盘。
 * 另外两条：绝对路径才收（空串=清空）；不许含 `..`。
 */
export function updateProjectPaths(
  id: string,
  patch: Partial<Record<ProjectPathField, string>>,
): {
  ok: boolean
  error?: string
  before?: Record<ProjectPathField, string>
  changed?: ProjectPathField[]
} {
  const pid = String(id || '').trim()
  if (!pid) return { ok: false, error: '项目 ID 不能为空' }
  if (!/^[A-Za-z0-9._-]+$/.test(pid)) return { ok: false, error: '项目 ID 含非法字符' }
  if (!patch || typeof patch !== 'object') return { ok: false, error: '没有要改的路径' }

  const keys = Object.keys(patch) as ProjectPathField[]
  if (!keys.length) return { ok: false, error: '没有要改的路径' }
  const bad = keys.filter((k) => !(PROJECT_PATH_FIELDS as readonly string[]).includes(k))
  if (bad.length) {
    return { ok: false, error: `只允许改 repo / app，收到不认识的字段：${bad.join('、')}` }
  }

  const cleaned: Partial<Record<ProjectPathField, string>> = {}
  for (const k of keys) {
    const v = String(patch[k] ?? '').replace(/\r?\n/g, '').replace(/\u0000/g, '').trim()
    if (v && !isAbsolutePathLike(v)) return { ok: false, error: `${k} 必须是绝对路径（如 E:/CODE/xxx），或留空表示不填` }
    if (v.includes('..')) return { ok: false, error: `${k} 不许包含 ..` }
    cleaned[k] = v
  }

  const r = loadRegistryDoc()
  if (!r.ok || !r.doc || r.content === undefined) return { ok: false, error: r.error }
  const beforeP = Array.isArray(r.doc.projects) ? r.doc.projects : []
  const beforeR = Array.isArray(r.doc.released) ? r.doc.released : []
  const total = beforeP.length + beforeR.length
  const proj = [...beforeP, ...beforeR].find((x: any) => String(x?.id) === pid)
  if (!proj) return { ok: false, error: `registry.yaml 里没有项目“${pid}”` }

  const before = {} as Record<ProjectPathField, string>
  for (const k of keys) before[k] = String(proj[k] ?? '')

  const lines = r.content.split(/\r?\n/)
  const loc = locateProjectBlock(lines, pid)
  if (!loc) return { ok: false, error: `定位不到项目“${pid}”的文本块（未做任何修改）` }

  const fieldIndent = ' '.repeat(loc.indent + 2)
  const out = lines.slice()
  const changed: ProjectPathField[] = []
  for (const k of keys) {
    const val = String(cleaned[k] ?? '')
    if (val === before[k]) continue
    changed.push(k)
    const re = new RegExp(`^\\s{${loc.indent + 2}}${k}\\s*:`)
    let idx = -1
    for (let i = loc.start; i < loc.end; i++) {
      if (re.test(out[i])) { idx = i; break }
    }
    const line = `${fieldIndent}${k}: ${val}`
    if (idx < 0) return { ok: false, error: `项目块里找不到 ${k}: 这一行（未做任何修改）` }
    out[idx] = line
  }
  if (!changed.length) return { ok: true, before, changed: [] }

  const next = out.join('\n')
  try {
    const check = yaml.load(next) as any
    const afterP = Array.isArray(check?.projects) ? check.projects : []
    const afterR = Array.isArray(check?.released) ? check.released : []
    if (afterP.length + afterR.length !== total) {
      return { ok: false, error: '写入校验失败：项目数变了，已放弃写入' }
    }
    const p2 = [...afterP, ...afterR].find((x: any) => String(x?.id) === pid)
    if (!p2) return { ok: false, error: '写入校验失败：项目不见了，已放弃写入' }
    for (const k of changed) {
      if (String(p2[k] ?? '') !== String(cleaned[k] ?? '')) {
        return { ok: false, error: `写入校验失败：${k} 读回值对不上，已放弃写入` }
      }
    }
  } catch (e) {
    return { ok: false, error: `写入内容无法解析，已放弃：${(e as Error).message}` }
  }

  atomicWrite(REGISTRY_PATH, next)
  logActivity('-', 'registry_update_paths', `${pid}: ${changed.join(',')}`)
  return { ok: true, before, changed }
}

// ── registry 项目说明三字段（2026-10-22 · 施工单包 06“13 行写回”）───────────
/**
 * registry.yaml 里每个项目**可以手改的那三个中文标量**。
 *
 * 为什么只放这三个：06 单说死了“不动 members、id/name/tasks/repo/tools/sources、services”——
 * 白名单写在这里，调用方传别的键一律显式报错（宁可红，也不静默忽略一个用户以为改了的字段）。
 */
export const PROJECT_TEXT_FIELDS = ['状态', '路线图', '说明'] as const
export type ProjectTextField = typeof PROJECT_TEXT_FIELDS[number]

/** 定位某项目在 registry.yaml 里的文本块（行号区间，`end` 含块尾空行）。与 remove 同一套判据。 */
function locateProjectBlock(
  lines: string[],
  pid: string,
): { start: number; end: number; indent: number } | null {
  const reStart = new RegExp(`^\\s*-\\s*id:\\s*['"]?${pid.replace(/\./g, '\\.')}['"]?\\s*$`)
  const start = lines.findIndex((l) => reStart.test(l))
  if (start < 0) return null
  const indent = (lines[start].match(/^\s*/) || [''])[0].length
  let end = start + 1
  while (end < lines.length) {
    const l = lines[end]
    if (!l.trim()) { end++; continue }
    const li = (l.match(/^\s*/) || [''])[0].length
    if (/^\s*-/.test(l) && li <= indent) break
    if (li === 0) break
    end++
  }
  return { start, end, indent }
}

/** 读这三个字段的当前值（撤销要用“改之前是什么”，界面也要显示现状）。 */
export function readProjectFields(
  id: string,
): { ok: boolean; error?: string; fields?: Partial<Record<ProjectTextField, string>> } {
  const pid = String(id || '').trim()
  if (!fs.existsSync(REGISTRY_PATH)) return { ok: false, error: '找不到 registry.yaml' }
  let parsed: any
  try {
    parsed = yaml.load(fs.readFileSync(REGISTRY_PATH, 'utf-8'))
  } catch (e) {
    return { ok: false, error: `registry.yaml 解析失败：${(e as Error).message}` }
  }
  const all = [...(parsed?.projects || []), ...(parsed?.released || [])]
  const p = all.find((x: any) => String(x?.id) === pid)
  if (!p) return { ok: false, error: `registry.yaml 里没有项目“${pid}”` }
  const fields: Partial<Record<ProjectTextField, string>> = {}
  for (const f of PROJECT_TEXT_FIELDS) fields[f] = String(p[f] ?? '')
  return { ok: true, fields }
}

/**
 * 改 registry.yaml 里一个项目的 状态 / 路线图 / 说明。
 *
 * 纪律（与 add / remove 逐条对齐）：
 *   · **文本块级替换**，不 yaml.load + dump 重写 —— 顶部注释、字段顺序、别人的自定义字段逐字节保留；
 *   · 只改白名单里的键，传别的键 → 显式报错（不静默忽略）；
 *   · 写前自校验：能解析 + 项目总数不变 + 三字段读回值 === 期望值，任一不满足就**放弃写入**；
 *   · 返回 `before`（改之前的旧值）—— 撤销条要用它反推回滚，不靠"再猜一次原值"；
 *   · **绝不写空串覆盖成 ""**：传 `''` 是"清空这个字段"的显式意图，会写成 `""`，
 *     但调用方（界面的"没改就不提交"）负责不要顺手传空。
 */
export function updateProjectFields(
  id: string,
  patch: Partial<Record<ProjectTextField, string>>,
): {
  ok: boolean
  error?: string
  before?: Partial<Record<ProjectTextField, string>>
  changed?: ProjectTextField[]
} {
  const pid = String(id || '').trim()
  if (!pid) return { ok: false, error: '项目 ID 不能为空' }
  if (!/^[A-Za-z0-9._-]+$/.test(pid)) return { ok: false, error: '项目 ID 含非法字符' }
  if (!patch || typeof patch !== 'object') return { ok: false, error: '没有要改的字段' }

  const keys = Object.keys(patch)
  if (!keys.length) return { ok: false, error: '没有要改的字段' }
  const bad = keys.filter((k) => !(PROJECT_TEXT_FIELDS as readonly string[]).includes(k))
  if (bad.length) {
    return { ok: false, error: `只允许改 状态 / 路线图 / 说明，收到不认识的字段：${bad.join('、')}` }
  }

  if (!fs.existsSync(REGISTRY_PATH)) return { ok: false, error: '找不到 registry.yaml' }
  const content = fs.readFileSync(REGISTRY_PATH, 'utf-8')
  let parsed: any
  try {
    parsed = yaml.load(content)
  } catch (e) {
    return { ok: false, error: `registry.yaml 解析失败：${(e as Error).message}` }
  }
  const beforeP = Array.isArray(parsed?.projects) ? parsed.projects : []
  const beforeR = Array.isArray(parsed?.released) ? parsed.released : []
  const total = beforeP.length + beforeR.length
  const proj = [...beforeP, ...beforeR].find((p: any) => String(p?.id) === pid)
  if (!proj) return { ok: false, error: `registry.yaml 里没有项目“${pid}”` }

  const before: Partial<Record<ProjectTextField, string>> = {}
  for (const f of keys as ProjectTextField[]) before[f] = String(proj[f] ?? '')

  const lines = content.split(/\r?\n/)
  const loc = locateProjectBlock(lines, pid)
  if (!loc) return { ok: false, error: `定位不到项目“${pid}”的文本块（未做任何修改）` }

  const fieldIndent = ' '.repeat(loc.indent + 2)
  const out = lines.slice()
  const missing: string[] = []
  const changed: ProjectTextField[] = []

  for (const f of keys as ProjectTextField[]) {
    const val = String(patch[f] ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '')
    if (val === before[f]) continue
    changed.push(f)
    const re = new RegExp(`^\\s{${loc.indent + 2}}${f}\\s*:`)
    let idx = -1
    for (let i = loc.start; i < loc.end; i++) {
      if (re.test(out[i])) { idx = i; break }
    }
    const line = `${fieldIndent}${f}: ${yamlScalar(val)}`
    if (idx >= 0) out[idx] = line
    else missing.push(line)
  }

  if (!changed.length) return { ok: true, before, changed: [] }

  if (missing.length) {
    // 插到块内最后一个非空行之后（块尾空行留给下一个项目）
    let at = loc.end - 1
    while (at > loc.start && !out[at].trim()) at--
    out.splice(at + 1, 0, ...missing)
  }

  const next = out.join('\n')

  // 写前自校验 —— 宁可不写，也不破坏 registry.yaml
  try {
    const check = yaml.load(next) as any
    const afterP = Array.isArray(check?.projects) ? check.projects : []
    const afterR = Array.isArray(check?.released) ? check.released : []
    if (afterP.length + afterR.length !== total) {
      return { ok: false, error: '写入校验失败：项目数变了，已放弃写入' }
    }
    const p2 = [...afterP, ...afterR].find((p: any) => String(p?.id) === pid)
    if (!p2) return { ok: false, error: '写入校验失败：项目不见了，已放弃写入' }
    for (const f of changed) {
      const want = String(patch[f] ?? '').replace(/\r\n?/g, '\n')
      if (String(p2[f] ?? '') !== want) {
        return { ok: false, error: `写入校验失败：字段“${f}”读回值对不上，已放弃写入` }
      }
    }
  } catch (e) {
    return { ok: false, error: `写入内容无法解析，已放弃：${(e as Error).message}` }
  }

  atomicWrite(REGISTRY_PATH, next)
  logActivity('-', 'registry_update_fields', `${pid}: ${changed.join('、')}`)
  return { ok: true, before, changed }
}

// ── 项目竞品预置（2026-12-15 · 卡 299b3560）─────────────────────────────
export interface ProjectCompetitorInput {
  name: string
  url?: string
  focus?: string
}

/**
 * 改写 registry.yaml 里一个项目的 `competitors:` 段。
 *
 * 只用文本块替换：顶部注释、字段顺序、其他项目逐字节保留；写前解析校验
 * （项目数不变 + 竞品读回一致），任何一步不满足就放弃写入。
 * 只允许项目模板预置待填槽位，不替用户编真实竞品名。
 */
export function updateProjectCompetitors(
  id: string,
  competitors: ProjectCompetitorInput[],
): { ok: boolean; error?: string; before?: { name: string; url: string; focus: string }[]; changed?: boolean } {
  const pid = String(id || '').trim()
  if (!pid) return { ok: false, error: '项目 ID 不能为空' }
  if (!/^[A-Za-z0-9._-]+$/.test(pid)) return { ok: false, error: '项目 ID 含非法字符' }
  if (!Array.isArray(competitors)) return { ok: false, error: '竞品必须是数组' }
  const list = competitors.map((c) => ({
    name: String(c?.name || '').trim(),
    url: String(c?.url || '').trim(),
    focus: String(c?.focus || '').trim(),
  }))
  if (list.some((c) => !c.name)) return { ok: false, error: '每条竞品都必须有 name' }
  if (list.length > 50) return { ok: false, error: '竞品最多 50 条' }

  if (!fs.existsSync(REGISTRY_PATH)) return { ok: false, error: '找不到 registry.yaml' }
  const content = fs.readFileSync(REGISTRY_PATH, 'utf-8')
  let parsed: any
  try {
    parsed = yaml.load(content)
  } catch (e) {
    return { ok: false, error: `registry.yaml 解析失败：${(e as Error).message}` }
  }
  const beforeP = Array.isArray(parsed?.projects) ? parsed.projects : []
  const beforeR = Array.isArray(parsed?.released) ? parsed.released : []
  const total = beforeP.length + beforeR.length
  const proj = [...beforeP, ...beforeR].find((p: any) => String(p?.id) === pid)
  if (!proj) return { ok: false, error: `registry.yaml 里没有项目“${pid}”` }
  const before = Array.isArray(proj.competitors)
    ? proj.competitors.map((c: any) => ({
      name: String(c?.name || '').trim(),
      url: String(c?.url || '').trim(),
      focus: String(c?.focus || '').trim(),
    })).filter((c: any) => c.name)
    : []

  const lines = content.split(/\r?\n/)
  const loc = locateProjectBlock(lines, pid)
  if (!loc) return { ok: false, error: `定位不到项目“${pid}”的文本块（未做任何修改）` }
  const fieldIndent = ' '.repeat(loc.indent + 2)
  const reComp = new RegExp(`^\\s{${loc.indent + 2}}competitors\\s*:`)
  const generated: string[] = []
  if (list.length === 0) {
    generated.push(`${fieldIndent}competitors: []`)
  } else {
    generated.push(`${fieldIndent}competitors:`)
    for (const c of list) {
      generated.push(`${fieldIndent}  - name: ${yamlScalar(c.name)}`)
      generated.push(`${fieldIndent}    url: ${yamlScalar(c.url)}`)
      generated.push(`${fieldIndent}    focus: ${yamlScalar(c.focus)}`)
    }
  }

  const out = lines.slice()
  let idx = -1
  for (let i = loc.start; i < loc.end; i++) {
    if (reComp.test(out[i])) { idx = i; break }
  }
  if (idx >= 0) {
    let end = idx + 1
    while (end < loc.end) {
      const l = out[end]
      if (!l.trim()) { end++; continue }
      const li = (l.match(/^\s*/) || [''])[0].length
      if (li <= loc.indent + 2) break
      end++
    }
    out.splice(idx, end - idx, ...generated)
  } else {
    let at = loc.end - 1
    while (at > loc.start && !out[at].trim()) at--
    out.splice(at + 1, 0, ...generated)
  }
  const next = out.join('\n')

  try {
    const check = yaml.load(next) as any
    const afterP = Array.isArray(check?.projects) ? check.projects : []
    const afterR = Array.isArray(check?.released) ? check.released : []
    if (afterP.length + afterR.length !== total) {
      return { ok: false, error: '写入校验失败：项目数变了，已放弃写入' }
    }
    const p2 = [...afterP, ...afterR].find((p: any) => String(p?.id) === pid)
    if (!p2) return { ok: false, error: '写入校验失败：项目不见了，已放弃写入' }
    const got = Array.isArray(p2.competitors)
      ? p2.competitors.map((c: any) => ({
        name: String(c?.name || '').trim(),
        url: String(c?.url || '').trim(),
        focus: String(c?.focus || '').trim(),
      })).filter((c: any) => c.name)
      : []
    if (JSON.stringify(got) !== JSON.stringify(list)) {
      return { ok: false, error: '写入校验失败：竞品读回值对不上，已放弃写入' }
    }
  } catch (e) {
    return { ok: false, error: `写入内容无法解析，已放弃：${(e as Error).message}` }
  }

  const changed = JSON.stringify(before) !== JSON.stringify(list)
  if (changed) {
    atomicWrite(REGISTRY_PATH, next)
    logActivity('-', 'registry_update_competitors', `${pid}: ${list.length} 条`)
  }
  return { ok: true, before, changed }
}

export function parseTask(filePath: string): Task | null {
  if (!fs.existsSync(filePath)) return null

  const content = fs.readFileSync(filePath, 'utf-8')
  
  // Support mixed delimiters: ---...---, ===...===, ---...===, ===...---
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/) ||
                 content.match(/^===\r?\n([\s\S]*?)\r?\n===\r?\n([\s\S]*)$/) ||
                 content.match(/^---\r?\n([\s\S]*?)\r?\n===\r?\n([\s\S]*)$/) ||
                 content.match(/^===\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!fmMatch) return null

  const fmText = fmMatch[1]
  const body = fmMatch[2]

  // Parse YAML frontmatter
  let raw: any
  try {
    raw = yaml.load(fmText)
  } catch (e: any) {
    return null
  }
  if (!raw || typeof raw !== 'object') return null

  // Normalize Chinese field names to English
  const fm: TaskFrontmatter = { id: '' }
  for (const [rawKey, val] of Object.entries(raw)) {
    const key = FIELD_MAP[rawKey] || rawKey
    fm[key] = val as any
  }

  fm.id = String(fm.id || path.basename(filePath, '.md'))

  // 架构图值必须归一成**字符串**（2026-10-13 方案 A）。
  // 手写成 YAML 嵌套映射时 js-yaml 会给出对象 → 若原样写回，renderTask 会吐出一段嵌套映射
  // （全仓只许 1 处的红线）→ 这里统一 JSON.stringify 回标量，读进来就已是"安全的形状"。
  if (fm.architecture !== undefined && fm.architecture !== null && typeof fm.architecture !== 'string') {
    try { fm.architecture = JSON.stringify(fm.architecture) } catch { fm.architecture = '' }
  }

  // 优先级别名归一：normal/high/low → 高/中/低，避免分组时被当成未知值
  if (fm.priority !== undefined) {
    fm.priority = normalizePriority(fm.priority)
  }
  
  // Normalize Unix timestamps to ISO format
  if (fm.created && /^\d+$/.test(String(fm.created))) {
    fm.created = new Date(parseInt(String(fm.created)) * 1000).toISOString()
  }
  if (fm.updated && /^\d+$/.test(String(fm.updated))) {
    fm.updated = new Date(parseInt(String(fm.updated)) * 1000).toISOString()
  }
  
  return { id: fm.id, fm, body, path: filePath }
}

export function renderTask(task: Task): string {
  // Build ordered output map (Chinese keys for Python CLI compat)
  const ordered: Record<string, any> = {}
  
  // First, output fields in preferred order
  for (const enKey of FM_ORDER) {
    const v = task.fm[enKey]
    if (v === undefined || v === null || v === '') continue
    const zhKey = REVERSE_FIELD_MAP[enKey] || enKey
    ordered[zhKey] = v
  }
  
  // Then output any remaining unknown fields
  for (const [k, v] of Object.entries(task.fm)) {
    if (v === undefined || v === null || v === '') continue
    if (FM_ORDER.includes(k)) continue
    const zhKey = REVERSE_FIELD_MAP[k] || k
    ordered[zhKey] = v
  }

  // Serialize YAML with proper formatting
  const fmText = yaml.dump(ordered, {
    lineWidth: -1,
    noRefs: true,
    forceQuotes: false,
    flowLevel: -1,
  })

  return `---\n${fmText}---\n${task.body}`
}

// ── 任务读取缓存（按目录签名失效） ──────────────────────────────────────
/**
 * 压测结论（2026-09-18，scripts/test/bench-load.cjs）：
 * 原先每次读取都全量 readdir + readFileSync + yaml.load，无任何缓存。
 * 一次页面刷新等价 15 次全量扫描（active + archive + blockers + getProjectProgress×项目数），
 * 500 任务 805ms、1000 任务 1.5s、5000 任务 18.4s。
 *
 * 这里按“目录签名”缓存解析结果：每次调用只做一次 readdir + stat
 * （5000 文件约 30ms，对照完整加载 914ms），签名未变就直接复用已解析的任务。
 *
 * 为什么用签名而不是时间 TTL：TTL 会把“别人刚写的改动”挡在缓存外，形成静默读到旧数据。
 * 签名覆盖 文件名 + size + mtime，外部工具（Python CLI）写入、手动编辑、增删文件
 * 都能被检测到；桌面版自己的写操作还会走 atomicWrite 主动失效，双重保险。
 */
export type ScanMode = 'active' | 'all'

interface TaskCache { sig: string; tasks: Task[]; errors: string[] }
const _taskCaches: Partial<Record<ScanMode, TaskCache>> = {}
/**
 * 单文件解析缓存（2026-11-27 性能）：签名缓存失效时，不再把所有 330+ 个文件重读一遍，
 * 只重解析 **size / mtime 变了** 的那几个。
 *
 * 为什么必须做：agent 每写一张卡就会让签名变一次；旧实现一变就全量 `parseTask`，
 * 用户表现就是「点个页签卡一下」。这里按文件粒度兜住，语义不变（mtime 变了才重读）。
 * 缓存条目是只读 Task 对象，和签名缓存返回同一批对象，调用方本就当只读用。
 */
interface TaskFileCacheEntry { size: number; mtimeMs: number; task: Task | null }
const _taskFileCache = new Map<string, TaskFileCacheEntry>()

/**
 * 文件头是否像任务文件（以 --- 或 === 开头）。
 * 用来把“文件本身就是坏的”和“本来就不是任务文件”（如 docs 性质的 md）
 * 区分开 —— 前者要报警，后者跳过是正确行为。
 */
function looksLikeTaskFile(p: string): boolean {
  try {
    const fd = fs.openSync(p, 'r')
    const buf = Buffer.alloc(8)
    const n = fs.readSync(fd, buf, 0, 8, 0)
    fs.closeSync(fd)
    const head = buf.subarray(0, n).toString('utf-8')
    return head.startsWith('---') || head.startsWith('===')
  } catch {
    return false
  }
}

/**
 * 解析失败的任务文件（相对 task-data 的路径）。
 *
 * 为什么要有这个：parseTask 遇严格 YAML 解析失败返回 null，loadTasks 直接跳过 ——
 * 2026-09-18 就真实发生过 6 个任务因为标题含 `: ` 而在桌面版隐身数月无人察觉。
 * 静默跳过是最大问题，这里把它显性化，交给界面提示。
 */
export function getParseErrors(): string[] {
  // 先确保缓存与磁盘一致：签名没变就是白捡（复用），变了会自动重扫。
  // 不能只读上次的缓存 —— 那会让“文件已修好”仍然显示报错。
  loadAllTasksRaw('all')
  return _taskCaches.all ? _taskCaches.all.errors : []
}

const ARCHIVE_SEG_RE = /[\\/]archive[\\/]/i

/**
 * 清空任务列表缓存（active / all 两张表）。写操作后调用；签名机制本身也能兜住外部改动。
 *
 * ⚠ 2026-12-23 卡顿修复：**不再清 `_taskFileCache`**（单文件解析缓存）。
 * 以前每次写一张卡都整表清空，下一次 loadTasks('all') 得把 1200+ 张卡全部重新解析
 * （实测 650ms+，主进程整段卡死，连带打字/复制/切页都卡）。单文件缓存本身带
 * size + mtimeMs 校验：真改过的那一张会重新解析，没改过的复用上次结果。
 */
export function invalidateTaskCache(): void {
  delete _taskCaches.active
  delete _taskCaches.all
}

/**
 * 扫描任务目录（带签名缓存）。
 * mode='active' 时不进入 archive 目录（连签名都不覆盖它）——归档区的变动
 * 不会白白让活跃视图缓存失效。
 */
export function loadAllTasksRaw(mode: ScanMode = 'all'): Task[] {
  if (!fs.existsSync(TASK_DIR)) return []

  const skipArchive = mode === 'active'
  const files: Array<{ p: string; size: number; mtimeMs: number }> = []
  let h = 0x811c9dc5
  let count = 0
  const mix = (s: string) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
  }

  const walk = (dir: string) => {
    let entries: fs.Dirent[]
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === '.backup' || entry.name === '.trash') continue
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (skipArchive && entry.name === 'archive') continue
        mix('/' + entry.name + '/')
        walk(fullPath)
      } else if (entry.name.endsWith('.md') && !entry.name.startsWith('_')) {
        let st: fs.Stats
        try {
          st = fs.statSync(fullPath)
        } catch {
          continue
        }
        // 保留 mtimeMs 原始精度（NTFS 为 100ns）—— 同一毫秒内的重复写也能区分
        mix(entry.name + '|' + st.size + '|' + st.mtimeMs)
        files.push({ p: fullPath, size: st.size, mtimeMs: st.mtimeMs })
        count++
      }
    }
  }

  walk(TASK_DIR)

  const sig = (h >>> 0).toString(36) + ':' + count
  const cached = _taskCaches[mode]
  if (cached && cached.sig === sig) return cached.tasks

  const tasks: Task[] = []
  const errors: string[] = []
  // 同一 id 在**同一区域**里出现多份文件（`x.md` 与 `x.2.md` 并存 —— 旧版归档/删除改名留下的），
  // 会让板子上出现两张一模一样的卡，而且删除代码按 `${id}.md` 精确找文件、找不到那份 →
  // 看得见但删不掉（用户 2026-09-24“驳回和完成依旧是删不掉的”的真因之一）。
  // 这里按“id + 区域”去重，规范名 `${id}.md` 优先；跨区域（活跃 vs 归档）不去重：
  // 归档视图按路径判定，合并显示时由渲染层负责去重（活跃区为准）。
  const byKey = new Map<string, Task>()
  const dup: string[] = []
  for (const f of files) {
    // 单文件缓存命中：size + mtime 都没变 → 直接复用上次解析结果（不读文件内容）
    const hit = _taskFileCache.get(f.p)
    let task: Task | null
    if (hit && hit.size === f.size && hit.mtimeMs === f.mtimeMs) {
      task = hit.task
    } else {
      task = parseTask(f.p)
      _taskFileCache.set(f.p, { size: f.size, mtimeMs: f.mtimeMs, task })
    }
    if (task) {
      // 归档与否 = 路径说了算（唯一权威定义，见 AGENTS.md 归档视图语义铁律）。
      // 在这里统一盖章，避免"状态标签 / 路径标签 / archived 字段"三套并存互相打架。
      if (ARCHIVE_SEG_RE.test(f.p)) task.archived = true
      const key = task.id + (task.archived ? '|arch' : '|act')
      const prev = byKey.get(key)
      if (!prev) {
        byKey.set(key, task)
      } else {
        dup.push(path.relative(TASK_DIR, f.p))
        const canonical = (t: Task) => path.basename(t.path) === `${t.id}.md`
        if (canonical(task) && !canonical(prev)) byKey.set(key, task)
      }
    } else if (looksLikeTaskFile(f.p)) {
      // 有 frontmatter 却解析不出来 = 文件真的坏了，不能静默跳过
      errors.push(path.relative(TASK_DIR, f.p))
    }
  }
  if (dup.length) {
    // 同一 id 的多余副本不是“解析失败”，但必须留痕（落应用日志）：
    // 用户遇到“删不掉/显示两遍”时要能追到原因。不塞进 errors —— 那会让顶栏弹
    // 一个写着“解析失败”的红条，语义不符。
    try {
      console.warn(`[tasks] 同一任务存在多份副本，已按规范名取一份：${dup.join(', ')}`)
    } catch { /* 日志永不抛 */ }
  }
  // 缓存只增不减会随删卡慢慢涨；几千条以内无所谓，超了整表清空（下次全量重解析一次）
  if (_taskFileCache.size > 4000) _taskFileCache.clear()
  const deduped = [...byKey.values()]
  _taskCaches[mode] = { sig, tasks: deduped, errors }
  return deduped
}

export function loadTasks(view = 'active'): Task[] {
  if (view === 'archive') {
    return loadAllTasksRaw('all').filter(t => ARCHIVE_SEG_RE.test(t.path))
  }
  if (view === 'active') {
    return loadAllTasksRaw('active')
  }
  return loadAllTasksRaw('all')
}

// ── Atomic Write + Backup ───────────────────────────────────────────────

export function atomicWrite(filePath: string, content: string, mode?: number): void {
  const tmp = filePath + '.tmp'

  // Write to temp（mode 为可选透传：llm/backup 配置落盘带 0o600，语义不能丢；
  // 不传 mode 时调用形态与原来完全一致，既有调用方行为不变）
  if (mode === undefined) fs.writeFileSync(tmp, content, 'utf-8')
  else fs.writeFileSync(tmp, content, { encoding: 'utf-8', mode })

  // Verify read-back
  try {
    const read = fs.readFileSync(tmp, 'utf-8')
    if (!read) throw new Error('readback empty')
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch {}
    throw new Error(`Atomic write verification failed for ${filePath}: ${e}`)
  }

  // Rotate backup
  rotateBackup(filePath)

  // Atomic rename
  fs.renameSync(tmp, filePath)

  // 写后失效读取缓存 —— 否则同一毫秒内的“写→读”可能命中旧签名。
  // 只有 task-data/ 下的写入才需要动任务缓存：记忆/日志/配置也走这个通用写口，
  // 以前它们每写一次就把任务缓存整片打掉（审批一条记忆 → 下次读卡全量重扫），
  // 数据一多就卡成一片（2026-12-23 卡顿修复）。
  try {
    const full = path.resolve(filePath)
    const taskRoot = path.resolve(TASK_DIR)
    if (full === taskRoot || full.startsWith(taskRoot + path.sep)) invalidateTaskCache()
  } catch {
    invalidateTaskCache()
  }
}

// 与 Python write_task_file“写前备份→原子写”同语义的数据文件写入口：atomicWrite 本体（:1022）。
// ⚠ atomicWrite **内部已含** rotateBackup（写前备份 + 读回校验 + 原子改名）——
// 调用点直接用它即可，不要再旋转第二次：同一旧版本会占两个 keep-10 名额。
// 2026-10-18 纸面小修：曾有个零参数转发壳 atomicWriteBackup，名字让人误以为
// “atomicWrite 不带备份、这个才带”——纯属误导，已删除；6 个调用点全部直连 atomicWrite。
// 数据/配置落盘必须走这条带滚动备份的管线，禁止再手写 tmp+rename（源码守卫见 e2e-logs 族2b）。

export function rotateBackup(filePath: string): void {
  if (!fs.existsSync(filePath)) return

  const dir = path.dirname(filePath)
  const base = path.basename(filePath)
  // 2026-10-18：时间戳补到毫秒。原先是秒级 —— 同一秒内连写两次（批量操作、改完立刻撤回）
  // 会撞同一个文件名，`copyFileSync` 直接把上一份备份覆盖掉，“写前备份”静默少一版。
  // 固定 17 位、字典序即时间序，rotateBackup 末尾的“留最近 10 版”排序不受影响。
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').replace('.', '').slice(0, 17)
  const backupPath = path.join(dir, '.backup', `${base}.${stamp}.bak`)

  fs.mkdirSync(path.dirname(backupPath), { recursive: true })
  fs.copyFileSync(filePath, backupPath)

  // Cleanup old backups (keep last 10)
  const backupDir = path.dirname(backupPath)
  const backups = fs.readdirSync(backupDir)
    .filter(f => f.startsWith(base) && f.endsWith('.bak'))
    .sort()

  while (backups.length > 10) {
    const old = backups.shift()!
    try { fs.unlinkSync(path.join(backupDir, old)) } catch {}
  }
}

// ── ID Generation ───────────────────────────────────────────────────────

export function genId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\w一-鿿-]/g, '')
    .slice(0, 20)
  const hash = crypto.randomBytes(4).toString('hex')
  return `${slug || 'task'}-${hash}`
}

// ── Startup Self-Check ──────────────────────────────────────────────────

export interface SelfCheckResult {
  ok: boolean
  message: string
}

export function startupSelfCheck(): SelfCheckResult {
  if (!fs.existsSync(TASK_DIR)) {
    return { ok: false, message: `task-data directory missing: ${TASK_DIR}` }
  }
  if (!fs.existsSync(REGISTRY_PATH)) {
    return { ok: false, message: `registry.yaml missing: ${REGISTRY_PATH}` }
  }
  try {
    parseRegistry()
  } catch (e: any) {
    return { ok: false, message: `registry.yaml parse error: ${e.message}` }
  }
  try {
    const tasks = loadTasks('active')
    if (tasks.length === 0) {
      return { ok: false, message: `No tasks found in ${TASK_DIR}` }
    }
  } catch (e: any) {
    return { ok: false, message: `task-data read error: ${e.message}` }
  }
  return { ok: true, message: 'OK' }
}

// ── Activity Log ────────────────────────────────────────────────────────

export function logActivity(taskId: string, action: string, detail?: string): void {
  const entry = {
    ts: new Date().toISOString(),
    tid: taskId,
    action,
    detail,
  }
  const line = JSON.stringify(entry) + '\n'
  fs.appendFileSync(ACTIVITY_LOG, line, 'utf-8')
}

/**
 * 读**全部**活动日志（2026-11-03：路线图趋势要按天回算，不能只要最后 50 条）。
 * 老日志里混着非 JSON 行（历史手写/半截写入），**逐行 try/catch 跳过**，不让一行坏数据
 * 把整份趋势打空 —— 读日志的出口不允许因为一条坏行就什么都不返回。
 */
export function readActivityAll(): any[] {
  if (!fs.existsSync(ACTIVITY_LOG)) return []
  const out: any[] = []
  for (const line of fs.readFileSync(ACTIVITY_LOG, 'utf-8').split('\n')) {
    const t = line.trim()
    if (!t) continue
    try {
      const o = JSON.parse(t)
      if (o && typeof o === 'object') out.push(o)
    } catch { /* 坏行跳过，读到多少算多少 */ }
  }
  return out
}

export function readActivity(limit = 50): any[] {
  const all = readActivityAll()
  return limit > 0 ? all.slice(-limit) : all
}

// ── Checksum Utilities ──────────────────────────────────────────────────

export function computeChecksum(filePath: string): string {
  const content = fs.readFileSync(filePath)
  return crypto.createHash('sha256').update(content).digest('hex')
}

export function computeStringChecksum(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex')
}
