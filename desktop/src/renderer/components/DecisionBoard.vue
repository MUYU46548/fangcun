<script setup lang="ts">
/**
 * 决策视图（shadcn-vue 口径落地版）
 * 卡 task-20261011-004 第 ④ 步第一单 · 2026-10-14（小样：docs/小样-决策视图改版-20261014/）
 *
 * 为什么单独成组件、不再写在 App.vue 里：
 *   ① `tailwind.config.js` 的 `content` **绝不能扫 App.vue** —— 它里面有 `.fixed`/`.hidden`/
 *      `.block` 这类与 Tailwind 工具类**同名**的老类名，一扫就凭空生成规则、全仓观感漂移
 *      （第 ① 步“产物 CSS 逐字节不变”就是被这个坑破的）。视图按组件边界切出去，
 *      新代码用 utilities、老代码一行不动。
 *   ② App.vue 是 14000 行单文件；视图边界清楚，将来才好逐个换手搓控件。
 *
 * 数据真身仍在主进程（`main/data/decisions.ts`，与 Python CLI 双腿同文件 decisions.md），
 * 这里只经 IPC 读写。三态（有效/已撤销/已合并）不挂任务状态机：决策不流转。
 * 三态配色走 `--badge-*-fg/bg` 令牌，由 `check-themes.cjs` 量对比度。
 *
 * ⚠ 测试钩子用 `data-dec="…"` 而不是"没有样式的类名"：类名只该承载样式，
 *   e2e 想找元素就找属性，改名/改样式不会互相绊倒。
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { TabsRoot, TabsList, TabsTrigger } from 'reka-ui'
import { parseDecisionLine } from '../../shared/decisionInput'
import { WORK_STATE_LABELS, type WorkDraft, type WorkState } from '../../shared/decisionWork'
import {
  DECISION_SCOPE_GLOBAL,
  buildProjectAlias,
  normalizeDecisionProjectForWrite,
  resolveDecisionScope,
  type ProjectRef,
} from '../../shared/decisionScope'
// 撤销条是全站一个（状态在 renderer/undo.ts）：子组件直接 offer，不用往上一层 emit
import { offerUndo } from '../undo'
import Button from './ui/Button.vue'
import Badge from './ui/Badge.vue'
import Card from './ui/Card.vue'
import Input from './ui/Input.vue'
import WorkOrderModal from './WorkOrderModal.vue'
import RootInterrogationModal from './RootInterrogationModal.vue'
import { Plus, ChevronDown, Compass } from 'lucide-vue-next'

interface Decision {
  id: string
  内容: string
  日期: string
  状态: string
  项目?: string
  出处?: string
  备注?: string
  /** ADR（2026-12-13）：取代了谁 / 被谁取代（旧记录只改状态与指针，正文不改） */
  取代?: string
  被取代?: string
  /** ADR amended：修正了谁 / 被谁部分修正；状态仍是有效，不是已取代 */
  修正?: string
  被修正?: string
  修正部分?: string
  被修正部分?: string
  /** 施工状态（主进程 `decision:list` 反推；老数据没有就是未开工） */
  work?: { state: WorkState; cardIds: string[] }
  /** AI 预写的施工单草稿（`task-data/workorders.json`） */
  draft?: WorkDraft | null
}

const emit = defineEmits<{
  (e: 'notify', msg: string, type: 'success' | 'error' | 'info'): void
  (e: 'clear-deck-focus'): void
}>()
/** 从问卷「去开施工单」跳来时，只看这一卷的决策（2026-11-28 暮雨：跳过去直接被淹没） */
const props = defineProps<{ focusDeck?: string }>()

/**
 * 筛选项 = 四态 + 全部；与主进程 `DECISION_STATUSES` 同一套词（改一处要改两处）。
 *
 * 2026-11-24：「待审批」排在最前（2026-11-23 问卷 K1：「决策应该有自己的审批入口」）。
 * 排最前的理由是它**需要你动手**——有效/已撤销/已合并都已定案，只有这一列在等人签。
 */
const FILTERS = ['全部', '待审批', '有效', '已撤销', '已过期', '已取代', '已合并']
/** 施工状态筛（2026-11-28）：与生命周期三态分开 —— 一边是“这条还算不算数”，一边是“有没有人干”。 */
const WORK_FILTERS: { k: '全部' | WorkState; label: string }[] = [
  { k: '全部', label: '全部' },
  { k: 'none', label: WORK_STATE_LABELS.none },
  { k: 'doing', label: WORK_STATE_LABELS.doing },
  { k: 'done', label: WORK_STATE_LABELS.done },
  { k: 'dropped', label: WORK_STATE_LABELS.dropped },
]
/** “项目筛选”里代表"没填项目"的那一项；数据支持（decisions.md 的项目列），界面补上 */
const NO_PROJECT = '（未归属）'
const ALL_PROJECTS = '全部项目'
/** 未登记项目的显示名（不是筛选值；筛选值用原始字符串本身） */
const UNREGISTERED = '未登记项目'

const items = ref<Decision[]>([])
/** 登记表（id / name）：决策里的 `项目` 可能写 id 也可能写中文名，要靠它归一 */
const registry = ref<ProjectRef[]>([])
const projectAlias = computed(() => buildProjectAlias(registry.value))
const projectMenuOpen = ref(false)
const projWrap = ref<HTMLElement | null>(null)

/** 一条决策的归属（全局 / 项目 id / 未登记），与上下文包同一份口径 */
function scopeOf(d: Decision) {
  return resolveDecisionScope(d.项目, projectAlias.value)
}
function projectLabelOf(d: Decision): string {
  const s = scopeOf(d)
  if (s.kind === 'global') return '全局'
  if (s.kind === 'unknown') return s.raw || UNREGISTERED
  const p = registry.value.find((x) => String(x.id || '') === s.id)
  return String(p?.name || p?.id || s.id)
}
const filter = ref('全部')
/** 施工状态筛（未开工/施工中/已落地/明确不做） */
const workFilter = ref<'全部' | WorkState>('全部')
const projFilter = ref(ALL_PROJECTS)
/** 只看某一卷问卷产生的决策（空 = 全部）；从问卷「去开施工单」跳过来时自动带上 */
const deckFilter = ref(String(props.focusDeck || '').trim())
watch(
  () => props.focusDeck,
  (v) => { deckFilter.value = String(v || '').trim() },
)
/** 开施工单：当前选中的决策（空 = 没开） */
const workOpen = ref(false)
const workDecisions = ref<Decision[]>([])
/** 根基拷问（2026-11-28）：只对当前筛选的项目生成 */
const rootIqOpen = ref(false)
const rootIqProject = ref('')
const smartText = ref('')
const newContent = ref('')
const newDate = ref('')
const newSource = ref('')
const newProject = ref('')
/** 「更多字段」是否展开（日期/项目/出处/贴一句话） */
const moreOpen = ref(false)
const busy = ref(false)
/** 当前打开状态菜单的决策 id（空 = 没开）；靠近底部的行向上弹，别掉出视口 */
const statusMenuFor = ref('')
const statusMenuUp = ref(false)
/**
 * S-02 ADR（2026-12-13）：取代不是“改个状态”，而是两头写指针。
 * 这里只给**一条**入口：选一条新决定 → 旧记录标已取代 + 被取代，新记录写取代。
 */
const supersedeFor = ref('')
const supersedeTarget = ref('')
/** S-02 amended：当前在给哪条决定写“部分推翻” */
const amendFor = ref('')
const amendTarget = ref('')
const amendPart = ref('')
const isNewFileDecision = (id: string): boolean => /^D-\d{8}-\d+$/.test(String(id || ''))
function supersedeCandidates(d: Decision): Decision[] {
  return items.value.filter((x) => x.id !== d.id
    && !isNewFileDecision(x.id)
    && (x.状态 === '有效' || x.状态 === '待审批'))
}
function openSupersede(d: Decision): void {
  amendFor.value = ''
  supersedeFor.value = d.id
  supersedeTarget.value = ''
}
async function doSupersede(d: Decision): Promise<void> {
  const target = String(supersedeTarget.value || '').trim()
  if (!target) return
  busy.value = true
  try {
    const r: any = await (window as any).tegula.decisionSupersede(d.id, target)
    if (r?.ok) {
      emit('notify', r.message || `已用 ${target} 取代 ${d.id}`, 'success')
      supersedeFor.value = ''
      supersedeTarget.value = ''
      await refresh()
    } else {
      emit('notify', r?.error || '取代失败', 'error')
    }
  } catch (e: any) {
    emit('notify', '取代异常：' + (e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}
function amendCandidates(d: Decision): Decision[] {
  return items.value.filter((x) => x.id !== d.id
    && !isNewFileDecision(x.id)
    && x.状态 === '有效')
}
function openAmend(d: Decision): void {
  supersedeFor.value = ''
  amendFor.value = d.id
  amendTarget.value = ''
  amendPart.value = ''
}
async function doAmend(d: Decision): Promise<void> {
  const target = String(amendTarget.value || '').trim()
  const part = String(amendPart.value || '').trim()
  if (!target || !part) return
  busy.value = true
  try {
    const r: any = await (window as any).tegula.decisionAmend(d.id, target, part)
    if (r?.ok) {
      emit('notify', r.message || `${d.id} 已被 ${target} 部分修正`, 'success')
      amendFor.value = ''
      amendTarget.value = ''
      amendPart.value = ''
      await refresh()
    } else {
      emit('notify', r?.error || '修正失败', 'error')
    }
  } catch (e: any) {
    emit('notify', '修正异常：' + (e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}
// `已取代` 不在这里：它必须同时写“被哪条取代”，只走“取代…”那一个入口。
const STATUSES = ['待审批', '有效', '已撤销', '已过期', '已合并']

/**
 * 「待审批提醒」开关（2026-12-09 · 卡 bc08cefc）。
 * 用户原话：「决策待批……永远不会通知我去看」。提醒现在由**主进程**发（通知中心 + 托盘气泡），
 * 所以开关也必须落在主进程认的偏好里（`decisionNotify`），关掉时当场把已有通知清掉。
 */
const notifyPending = ref(true)
async function loadNotifyPending(): Promise<void> {
  try {
    const p: any = await (window as any).tegula?.prefsGet?.()
    notifyPending.value = p?.decisionNotify !== false
  } catch { /* 读不到偏好就按开处理，不挡页面 */ }
}
async function saveNotifyPending(): Promise<void> {
  try {
    await (window as any).tegula?.prefsSet?.('decisionNotify', notifyPending.value)
    // 关掉 → 主进程同步时会把已有通知消解；打开 → 有待审批就补一条
    await (window as any).tegula?.decisionNotifyPending?.()
  } catch { /* 通知失败不影响决策数据 */ }
}

/* ── 生命周期管理（2026-10-17 暮雨：“决策卡当然需要有生命周期管理”）──────────
   三态本身是"还作不作数"，生命周期管的是**一条决策从记下到失效的整段**：
   ① 找得到（搜索）② 成批动（多选 + 批量改状态/删除）③ 看得见什么时候被动过（更新时刻）。
   刻意不做：状态流转图 / 审批流 / 关联任务 —— 那是项目管理，方寸不是那个东西。 */
/** 搜索：内容 / 出处 / 项目 / 备注，四个字段都认（记不住在哪写的时候就靠它） */
const query = ref('')
/** 多选模式下选中的 id */
const selected = ref<string[]>([])
const selectMode = ref(false)
const batchBusy = ref(false)
/** 批量删除的两段式：第一次点只把按钮换成"确认删除 N 条" */
const batchDeleteConfirm = ref(false)

/** 秒级 Unix 时间戳 → “10-15 14:32”；解析不出来给空串（不糊一个假时间） */
function relTime(raw: string): string {
  if (!raw) return ''
  const n = Number(raw)
  // 数据里是**秒级**时间戳（addDecision / setDecisionStatus 都是 Math.floor(Date.now()/1000)）
  const d = Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date(raw)
  if (isNaN(d.getTime())) return ''
  const p = (x: number) => String(x).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function matchesQuery(d: Decision): boolean {
  const q = query.value.trim().toLowerCase()
  if (!q) return true
  return [d.内容, d.出处, d.项目, d.备注, d.id]
    .some((v) => String(v || '').toLowerCase().indexOf(q) >= 0)
}

function toggleSelectMode(): void {
  selectMode.value = !selectMode.value
  if (!selectMode.value) selected.value = []
}

function toggleOne(id: string): void {
  const i = selected.value.indexOf(id)
  if (i >= 0) selected.value.splice(i, 1)
  else selected.value.push(id)
}

function toggleAllVisible(): void {
  const ids = filtered.value.map((d) => d.id)
  const allIn = ids.length > 0 && ids.every((id) => selected.value.indexOf(id) >= 0)
  selected.value = allIn ? [] : ids
}

/** 批量改状态：逐条走同一条 `decisionSetStatus`（留痕/日志与单条完全一致，不另开一条捷径） */
async function batchSetStatus(status: string): Promise<void> {
  const ids = [...selected.value]
  if (!ids.length || batchBusy.value) return
  batchBusy.value = true
  let ok = 0
  try {
    for (const id of ids) {
      try {
        const r: any = await window.tegula.decisionSetStatus(id, status)
        if (r?.ok) ok++
      } catch { /* 单条失败不打断整批 */ }
    }
  } finally {
    batchBusy.value = false
  }
  emit('notify', ok === ids.length ? `${ok} 条已设为“${status}”` : `${ok}/${ids.length} 条成功`, ok === ids.length ? 'success' : 'error')
  selected.value = []
  await refresh()
}

/** 批量删除：同样逐条走 `deleteDecision` —— 每条都会先留底，不会因为"批量的"就绕过 */
async function doBatchDelete(): Promise<void> {
  const ids = [...selected.value]
  if (!ids.length || batchBusy.value) return
  batchBusy.value = true
  let ok = 0
  try {
    for (const id of ids) {
      try {
        const r: any = await window.tegula.decisionDelete(id)
        if (r?.ok) ok++
      } catch { /* 同上 */ }
    }
  } finally {
    batchBusy.value = false
  }
  emit('notify', ok === ids.length ? `已删除 ${ok} 条（都留底在 decisions-deleted.md）` : `${ok}/${ids.length} 条成功`, ok === ids.length ? 'success' : 'error')
  selected.value = []
  batchDeleteConfirm.value = false
  await refresh()
}

/** 归全局的决策（空 / 全局）在筛选里单列 */
const GLOBAL_SCOPE = '__global__'

/** 现有条目里出现过的项目名（给筛选下拉与录入时的 datalist 用；不含"未归属"那一项） */
const knownProjects = computed(() => {
  const set = new Set<string>()
  for (const p of registry.value) if (p.name) set.add(String(p.name))
  // 没登记的旧写法（司天 / 绒花墨坊 / 龙猫…）也留着：录入时打这几个词还能认出来
  for (const d of items.value) {
    const raw = String(d.项目 || '').trim()
    if (raw) set.add(raw)
  }
  return [...set].sort()
})
/** 筛选项：只用登记表的 id/name，不再把历史别名（方寸 vs fangcun-base）铺成一堆 */
const projectOptions = computed(() => {
  const opts: Array<{ value: string; label: string }> = [{ value: ALL_PROJECTS, label: '全部项目' }]
  for (const p of registry.value) {
    const id = String(p.id || '').trim()
    if (id) opts.push({ value: id, label: String(p.name || id) })
  }
  if (items.value.some((d) => scopeOf(d).kind === 'global')) opts.push({ value: GLOBAL_SCOPE, label: '全局' })
  // 未登记的历史项目名：保留成独立筛选项，但标「未登记」，不假装它是登记过的项目
  const unknown = new Set(
    items.value.filter((d) => scopeOf(d).kind === 'unknown').map((d) => scopeOf(d).raw).filter(Boolean),
  )
  for (const raw of [...unknown].sort()) opts.push({ value: raw, label: `${raw}（未登记）` })
  return opts
})
const currentProjectLabel = computed(
  () => projectOptions.value.find((o) => o.value === projFilter.value)?.label || ALL_PROJECTS,
)

/** 项目筛 → 问卷卷筛 → 状态筛，三级串联（顺序不影响结果，但读取顺序要跟界面一致，好排查） */
const byProject = computed(() => {
  if (projFilter.value === ALL_PROJECTS) return items.value
  if (projFilter.value === GLOBAL_SCOPE) return items.value.filter((d) => scopeOf(d).kind === 'global')
  const registered = registry.value.some((p) => String(p.id || '') === projFilter.value)
  return items.value.filter((d) => {
    const s = scopeOf(d)
    return registered
      ? s.kind === 'project' && s.id === projFilter.value
      : s.kind === 'unknown' && s.raw === projFilter.value
  })
})
/** 只看某一卷的决策：`出处` 形如 `问卷 <deck> · S1`，用 includes 认；别按 `·` 切，卷名里可能带分隔符 */
const byDeck = computed(() => {
  const deck = deckFilter.value.trim()
  if (!deck) return byProject.value
  return byProject.value.filter((d) => String(d.出处 || '').includes(deck))
})
const byWork = computed(() => {
  if (workFilter.value === '全部') return byDeck.value
  return byDeck.value.filter((d) => (d.work?.state || 'none') === workFilter.value)
})
const filtered = computed(() =>
  (filter.value === '全部' ? byWork.value : byWork.value.filter((d) => d.状态 === filter.value))
    .filter(matchesQuery)
)
/**
 * 2026-12-27（用户 2026-12-26 第 3 条：切页签卡顿）：504 条决策全量渲染曾把
 * 决策页首屏铺成 1.5 万节点（profile 332ms 长任务）。先显示 80 条，剩下的“显示更多”；
 * 筛选 / 搜索条件一变就回到第一页，避免用户以为结果只有藏起来那些。
 */
const DECISION_PAGE_SIZE = 80
const visibleLimit = ref(DECISION_PAGE_SIZE)
const visibleFiltered = computed(() => filtered.value.slice(0, visibleLimit.value))
const hiddenDecisionCount = computed(() => Math.max(0, filtered.value.length - visibleFiltered.value.length))
watch([filter, workFilter, projFilter, deckFilter, query], () => {
  visibleLimit.value = DECISION_PAGE_SIZE
})

/** 空态得说清是"哪一层筛空了的" —— 只说"没有决策"会在项目筛空时骗人 */
const emptyHint = computed(() => {
  if (!items.value.length) return '还没有决策记录——定了大事，记一条，防它消失'
  if (!byProject.value.length) return `“${currentProjectLabel.value}”下还没有决策`
  if (deckFilter.value && !byDeck.value.length) return `《${deckFilter.value}》还没有落到决策记录`
  if (workFilter.value !== '全部' && !byWork.value.length) {
    return `当前筛法下没有「${WORK_STATE_LABELS[workFilter.value]}」的决策`
  }
  if (query.value.trim()) return `没有匹配“${query.value.trim()}”的决策（搜的是内容 / 出处 / 项目 / 备注）`
  return filter.value === '全部' ? '这里没有决策' : `“${currentProjectLabel.value}”下没有“${filter.value}”的决策`
})

/**
 * 决策提醒（2026-11-03 暮雨第 4 条：“现在没人提醒我记”）。
 * 不做红点/弹窗（那会变成噪音），只在页头说一句“最近一条是几天前”，
 * 并点明**作战计划裁决后可以一键记**——那是现在最自然的记账时机。
 */
const reminder = computed(() => {
  if (!items.value.length) return ''
  const d = new Date()
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  let latest: Decision | null = null
  let todayCount = 0
  for (const it of items.value) {
    const day = String(it.日期 || '')
    if (day === today) todayCount++
    if (!latest || day > String(latest.日期 || '')) latest = it
  }
  if (todayCount > 0) return `今天已记 ${todayCount} 条决策${latest ? ` · 最近 ${latest.id}` : ''}`
  const t = Date.parse(String(latest?.日期 || ''))
  if (!Number.isFinite(t)) return `${latest?.id || '最近一条'} 的日期认不出来 —— 计划卡裁决后可直接“记成决策卡”`
  const days = Math.max(0, Math.floor((Date.now() - t) / 86400000))
  return `最近一条决策 ${days} 天前（${latest?.id || '?'}）—— 计划卡裁决后可直接“记成决策卡”`
})

/** 计数跟着**当前项目筛与搜索词**走 —— 否则页签上的数字加起来对不上列表里的张数（界面说假话） */
function countOf(s: string): number {
  const base = byDeck.value.filter(matchesQuery)
  return s === '全部' ? base.length : base.filter((d) => d.状态 === s).length
}

/**
 * 贴一句话自动拆字段（开发清单第 5 条）。
 * 规则在 `shared/decisionInput.ts`（纯函数、有独立断言）；这里只负责**预填**：
 * 拆完不动“记下”——用户还能改。拆不出东西时也得说话，不许静默什么都不发生。
 */
function splitSmart(): void {
  const text = smartText.value.trim()
  if (!text) return
  const r = parseDecisionLine(text, { projects: knownProjects.value })
  newContent.value = r.内容 || text
  if (r.日期) newDate.value = r.日期
  if (r.项目) newProject.value = r.项目
  if (r.出处) newSource.value = r.出处
  emit(
    'notify',
    r.命中.length ? `已拆出：${r.命中.join('、')} —— 检查一下再点“记下”` : '没拆出别的字段，整句留在“内容”里',
    'info'
  )
}

function badgeOf(s: string): 'ok' | 'revoked' | 'merged' | 'neutral' | 'pending' {
  // 2026-11-24：「待审批」是**唯一需要人动手**的一档，给单独的颜色档，
  // 混进 neutral 会被当成"没填状态"，等人签的东西就沉下去了。
  if (s === '待审批') return 'pending'
  if (s === '有效') return 'ok'
  if (s === '已撤销') return 'revoked'
  if (s === '已合并') return 'merged'
  if (s === '已取代') return 'merged'
  if (s === '已过期') return 'neutral'
  return 'neutral'
}

/** 待审批的条数（K1：决策要有自己的审批入口 —— 这个数就是"有东西等你签"） */
const pendingCount = computed(() => items.value.filter((d) => d.状态 === '待审批').length)

async function refresh() {
  try {
    const [r, ps] = await Promise.all([
      window.tegula.decisionList(),
      Promise.resolve(window.tegula.loadProjects()).catch(() => []),
    ])
    if (r?.ok) items.value = r.items || []
    const list = Array.isArray(ps) ? ps : []
    registry.value = list.length
      ? list.map((p: any) => ({ id: String(p.id || ''), name: String(p.name || p.id || '') })).filter((p: ProjectRef) => p.id)
      : Array.from(new Set(items.value.map((d) => String(d.项目 || '').trim()).filter(Boolean)))
          .map((x) => ({ id: x, name: x }))
  } catch (e: any) {
    emit('notify', `读取决策记录失败：${e?.message || e}`, 'error')
  }
}

async function add() {
  const content = newContent.value.trim()
  if (!content || busy.value) return
  busy.value = true
  try {
    const r: any = await window.tegula.decisionAdd({
      内容: content,
      日期: newDate.value || new Date().toISOString().slice(0, 10),
      出处: newSource.value.trim(),
      项目: normalizeDecisionProjectForWrite(newProject.value.trim(), projectAlias.value),
    })
    if (r?.ok) {
      emit('notify', `已记 ${r.id}`, 'success')
      newContent.value = ''
      newSource.value = ''
      newProject.value = ''
      smartText.value = ''
      await refresh()
    } else {
      emit('notify', r?.error || '记失败', 'error')
    }
  } catch (e: any) {
    emit('notify', `记录异常：${e?.message || e}`, 'error')
  } finally {
    busy.value = false
  }
}

/** 从 `<select>` 的 change 事件取状态值：断言归脚本，模板不写 `as` */
function setStatusFromEvent(d: Decision, ev: Event): void {
  const el = ev.target as HTMLSelectElement | null
  void setStatus(d, el ? el.value : '')
}

async function setStatus(d: Decision, status: string) {
  if (busy.value || !status) return
  busy.value = true
  try {
    // ⚠ 字段名是中文 `状态`（见 interface Decision）—— 写成 d.status 会拿到 undefined，
    //   撤销条显示“原：未填”、撤回时把状态置空（2026-10-21 实测踩到并被断言抓到）
    const prev = d.状态
    const r: any = await window.tegula.decisionSetStatus(d.id, status)
    if (r?.ok) {
      emit('notify', r.message || `${d.id} 改为 ${status}`, 'info')
      // 三态下拉选错是常见误操作（尤其"已撤销"和"已合并"挨着）→ 当场给撤销（2026-10-21 · 1B 修正版）。
      // ⚠ 撤的是"改回原状态"，不是"删掉这条决策"——两件事别混。
      offerUndo(`${d.id} 改为 ${status}（原：${prev || '未填'}）`, async () => {
        const back: any = await window.tegula.decisionSetStatus(d.id, prev)
        if (!back || back.ok === false) throw new Error(back?.error || '这条决策已被改动，改不回去了')
        await refresh()
      }, undefined, async () => {
        // 重做 = 再改成用户刚选的那个状态（2026-11-28：撤销撤错了要能撤回来）
        const again: any = await window.tegula.decisionSetStatus(d.id, status)
        if (!again || again.ok === false) throw new Error(again?.error || '重做失败：状态又被改动了')
        await refresh()
      })
    } else emit('notify', r?.error || '改状态失败', 'error')
    await refresh() // 成功刷新；失败也刷新（把下拉回滚成服务端的真值）
  } catch (e: any) {
    emit('notify', `改状态异常：${e?.message || e}`, 'error')
    await refresh()
  } finally {
    busy.value = false
  }
}

/* ── 编辑 / 删除（2026-10-17 暮雨第 5 条）──────────────────────────────
   原状态：决策只能"新增一条"和"改三态"。写错一个字 → 只能撤销再重记，
   记错一条 → 永远留在库里。这就是他说的“失控感”。
   做法：编辑**就地展开**（不弹新窗：弹窗一多，改一句话要跨三层），
   删除走**两段式**（第一次点变成“确认 / 取消”，第二次才真删）——
   与全仓其它破坏性动作同一套交互，且删前主进程会先留底。 */
const editingId = ref('')
const pendingDeleteId = ref('')
const draft = ref({ 内容: '', 日期: '', 项目: '', 出处: '', 备注: '' })

function startEdit(d: Decision): void {
  pendingDeleteId.value = ''
  editingId.value = d.id
  draft.value = {
    内容: d.内容 || '',
    日期: d.日期 || '',
    项目: d.项目 || '',
    出处: d.出处 || '',
    备注: d.备注 || '',
  }
}

function cancelEdit(): void {
  editingId.value = ''
}

async function saveEdit(): Promise<void> {
  if (!editingId.value || busy.value) return
  if (!draft.value.内容.trim()) {
    emit('notify', '内容不能为空', 'error')
    return
  }
  busy.value = true
  try {
    const r: any = await window.tegula.decisionUpdate(editingId.value, {
      ...draft.value,
      项目: normalizeDecisionProjectForWrite(draft.value.项目, projectAlias.value),
    })
    if (r?.ok) {
      emit('notify', r.message || '已更新', 'success')
      editingId.value = ''
      await refresh()
    } else {
      emit('notify', r?.error || '保存失败', 'error')
    }
  } catch (e: any) {
    emit('notify', `保存异常：${e?.message || e}`, 'error')
  } finally {
    busy.value = false
  }
}

function askDelete(d: Decision): void {
  editingId.value = ''
  pendingDeleteId.value = d.id
}

async function confirmDelete(d: Decision): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const r: any = await window.tegula.decisionDelete(d.id)
    if (r?.ok) {
      emit('notify', r.message || `已删除 ${d.id}`, 'success')
      pendingDeleteId.value = ''
      await refresh()
    } else {
      emit('notify', r?.error || '删除失败', 'error')
    }
  } catch (e: any) {
    emit('notify', `删除异常：${e?.message || e}`, 'error')
  } finally {
    busy.value = false
  }
}

// ── 开施工单（2026-11-28）──────────────────────────────────────────────
function openWork(ds: Decision[]): void {
  const pick = ds.filter((d) => d.状态 === '有效')
  if (!pick.length) {
    emit('notify', '只有「有效」决策能开施工单', 'info')
    return
  }
  workDecisions.value = pick
  workOpen.value = true
}
/** 根基拷问只能对“一个具体项目”做；全部项目/全局/未登记时按钮置灰 */
const rootIqAvailable = computed(
  () => projFilter.value !== ALL_PROJECTS && projFilter.value !== GLOBAL_SCOPE && projFilter.value !== UNREGISTERED && projFilter.value !== NO_PROJECT,
)
const rootIqName = ref('')
function openRootIq(): void {
  if (!rootIqAvailable.value) return
  rootIqProject.value = projFilter.value
  rootIqName.value = currentProjectLabel.value
  rootIqOpen.value = true
}
function selectProject(value: string): void {
  projFilter.value = value
  projectMenuOpen.value = false
}
function toggleStatusMenu(d: Decision, e?: MouseEvent): void {
  const opening = statusMenuFor.value !== d.id
  statusMenuFor.value = opening ? d.id : ''
  if (opening && e) {
    const el = e.currentTarget as HTMLElement | null
    // 菜单约 120px 高；下方放不下就向上弹（否则最后几行点了像“没拉开”）
    statusMenuUp.value = !!el && el.getBoundingClientRect().bottom + 140 > window.innerHeight
  }
}
function chooseStatus(d: Decision, s: string): void {
  statusMenuFor.value = ''
  statusMenuUp.value = false
  if (s !== d.状态) void setStatus(d, s)
}
/** 没开工/明确不做的有效决策才给「开施工单」；已经关联卡的不重复开 */
function canOpenWork(d: Decision): boolean {
  return d.状态 === '有效' && (!d.work || d.work.state === 'none' || d.work.state === 'dropped')
}
/** 施工状态徽章只对“还算数”的决策显示；已撤销/已合并不硬塞「未开工」 */
function showWork(d: Decision): boolean {
  return d.状态 === '有效' || d.状态 === '待审批'
}
function onDocMouseDown(e: MouseEvent): void {
  if (projectMenuOpen.value) {
    const el = projWrap.value
    if (el && !el.contains(e.target as Node)) projectMenuOpen.value = false
  }
  if (statusMenuFor.value) {
    const menu = document.querySelector('[data-dec="status-menu"]')
    if (!menu || !menu.contains(e.target as Node)) statusMenuFor.value = ''
  }
}
function clearDeckFocus(): void {
  deckFilter.value = ''
  emit('clear-deck-focus')
}
function onWorkCreated(msg: string): void {
  workOpen.value = false
  workDecisions.value = []
  emit('notify', msg, 'success')
  void refresh()
}
function workBadgeOf(s: WorkState): 'ok' | 'pending' | 'neutral' | 'revoked' {
  if (s === 'done') return 'ok'
  if (s === 'doing') return 'pending'
  if (s === 'dropped') return 'revoked'
  return 'neutral'
}

// 进门即加载 —— 与 `loadViewData` 同一条纪律（状态字段懒加载 = 界面说假话）。
// 视图是 v-if 挂载：离开再回来会重新挂载，所以这里 onMounted 就等价于"每次进门拉一次"。
onMounted(() => {
  document.addEventListener('mousedown', onDocMouseDown)
  void loadNotifyPending()
  void refresh()
})
onUnmounted(() => {
  document.removeEventListener('mousedown', onDocMouseDown)
})
</script>

<template>
  <div class="mx-auto flex w-full max-w-[1080px] flex-col gap-4">
    <!-- 页头：标题 + 搜索 + 项目筛（只留一个记一条入口，在下面单行） -->
    <div class="flex flex-wrap items-center gap-3">
      <h3 class="m-0 text-[20px] font-bold tracking-[0.2px]">决策</h3>
      <span class="rounded-full bg-[var(--ui-muted)] px-2 py-1 text-[12px] font-medium text-[var(--ui-muted-foreground)]">{{ items.length }} 条</span>
      <span class="flex-1"></span>
      <Input
        v-model="query"
        data-dec="search"
        class="h-[var(--btn-h)] w-[240px] flex-none rounded-[var(--btn-r)]"
        placeholder="搜内容 / 出处 / 项目…"
        title="在内容、出处、项目、备注里搜"
      />
      <div ref="projWrap" class="relative flex-none">
        <Button
          variant="outline"
          size="tool"
          data-dec="proj-filter"
          :title="'按项目筛选（当前：' + currentProjectLabel + '）'"
          :aria-expanded="projectMenuOpen"
          @click="projectMenuOpen = !projectMenuOpen"
        >{{ currentProjectLabel }}<ChevronDown :size="12" class="ml-1 opacity-60" aria-hidden="true" /></Button>
        <div
          v-if="projectMenuOpen"
          data-dec="proj-menu"
          class="absolute left-0 top-[calc(100%+4px)] z-50 max-h-[320px] w-[220px] overflow-auto rounded-[var(--btn-r)] border border-[var(--ui-border)] bg-[var(--ui-card)] py-1 shadow-[var(--shadow)]"
        >
          <div
            v-for="o in projectOptions"
            :key="o.value"
            data-proj-option
            :data-value="o.value"
            role="option"
            :aria-selected="projFilter === o.value"
            class="cursor-pointer px-3 py-2 text-[14px] hover:bg-[var(--ui-accent)]"
            :class="projFilter === o.value ? 'bg-[var(--ui-accent)] font-semibold' : ''"
            @click="selectProject(o.value)"
          >{{ o.label }}</div>
        </div>
      </div>
      <!-- 2026-12-09（卡 bc08cefc）：与记忆页同一句「待审批提醒」——
           关掉只是不提醒，决策页「待审批」那一列照常在（不替用户隐藏东西）。 -->
      <label class="flex min-h-7 flex-none cursor-pointer items-center gap-2 py-1 text-[14px]"
        title="关掉后通知中心不再提醒「决策待审批」；决策页里的「待审批」一列照常在">
        <input type="checkbox" data-dec="notify-pending" v-model="notifyPending" @change="saveNotifyPending" />
        待审批提醒
      </label>
    </div>

    <!-- 生命周期 tabs -->
    <TabsRoot
      v-model="filter"
      class="inline-flex w-max gap-1 rounded-[var(--btn-r)] border border-[var(--ui-border)] bg-[var(--ui-muted)] p-1"
    >
      <TabsList class="inline-flex gap-1">
        <TabsTrigger
          v-for="s in FILTERS"
          :key="s"
          :value="s"
          data-dec="tab"
          class="inline-flex h-[28px] cursor-pointer appearance-none items-center gap-1 rounded-md border-0 border-solid bg-transparent px-3 text-[14px] font-medium text-[var(--ui-muted-foreground)] outline-none transition-colors hover:text-[var(--ui-foreground)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--ui-ring)_20%,transparent)] data-[state=active]:bg-[var(--ui-card)] data-[state=active]:font-semibold data-[state=active]:text-[var(--ui-primary)]"
        >
          {{ s }}<span class="text-[12px] font-normal text-[var(--ui-muted-foreground)]">{{ countOf(s) }}</span>
        </TabsTrigger>
      </TabsList>
    </TabsRoot>

    <!-- 施工状态 + 右侧动作：同一行，不再各占一层 -->
    <div class="flex flex-wrap items-center gap-2" data-dec="work-filter-row">
      <span class="mr-1 text-[12px] text-[var(--ui-muted-foreground)]">施工状态</span>
      <Button
        v-for="w in WORK_FILTERS"
        :key="'w-' + w.k"
        data-dec="work-filter"
        size="tool"
        variant="outline"
        :class="workFilter === w.k ? 'border-[var(--ui-primary)] bg-[var(--ui-accent)] text-[var(--ui-primary)]' : ''"
        @click="workFilter = w.k"
      >{{ w.label }}<span v-if="w.k !== '全部'" class="ml-1 text-[12px] font-normal opacity-70">{{ items.filter((d) => (d.work?.state || 'none') === w.k).length }}</span></Button>
      <span class="flex-1"></span>
      <Button
        data-dec="select-mode"
        size="tool"
        variant="outline"
        :class="selectMode ? 'border-[var(--ui-primary)] bg-[var(--ui-accent)] text-[var(--ui-primary)]' : ''"
        :title="selectMode ? '退出多选' : '多选：批量改状态 / 批量删除'"
        @click="toggleSelectMode"
      >{{ selectMode ? '退出多选' : '多选' }}</Button>
      <Button
        data-dec="root-iq"
        size="tool"
        variant="outline"
        :disabled="!rootIqAvailable"
        :title="rootIqAvailable ? '从方针卡 / 决策 / 未完成卡生成 5 个根基问题' : '先按项目筛选，再拷问这个项目'"
        @click="openRootIq"
      >拷问项目</Button>
    </div>

    <!-- 从问卷跳过来：只看这一卷的决策 -->
    <div v-if="deckFilter" data-dec="deck-filter"
      class="flex flex-wrap items-center gap-2 rounded-[var(--btn-r)] border border-[var(--ui-ring)] bg-[var(--ui-muted)] px-3 py-2 text-[14px]">
      <span class="font-semibold">只看问卷《{{ deckFilter }}》的决策</span>
      <span class="text-[var(--ui-muted-foreground)]">共 {{ byDeck.length }} 条 · 点每条的「开施工单」</span>
      <span class="flex-1"></span>
      <Button size="tool" variant="ghost" data-dec="deck-filter-clear" @click="clearDeckFocus">看全部决策</Button>
    </div>

    <!-- 批量栏 -->
    <div
      v-if="selectMode"
      data-dec="batch-bar"
      class="flex flex-wrap items-center gap-2 rounded-[var(--btn-r)] border border-[var(--ui-border)] bg-[var(--ui-card)] px-3 py-2"
    >
      <span class="text-[12px] font-semibold">已选 {{ selected.length }}</span>
      <Button size="tool" variant="outline" @click="toggleAllVisible">
        {{ filtered.length && selected.length === filtered.length ? '取消全选' : '全选当前' }}
      </Button>
      <Button size="tool" variant="primary" data-dec="open-selected" :disabled="!selected.length || batchBusy"
        @click="openWork(items.filter((d) => selected.includes(d.id)))">开施工单（{{ selected.length }}）</Button>
      <span class="flex-1"></span>
      <span class="text-[12px] text-[var(--ui-muted-foreground)]">批量设为</span>
      <Button size="tool" variant="ghost" :disabled="!selected.length || batchBusy" @click="batchSetStatus('有效')">有效</Button>
      <Button size="tool" variant="ghost" :disabled="!selected.length || batchBusy" @click="batchSetStatus('已撤销')">已撤销</Button>
      <Button size="tool" variant="ghost" :disabled="!selected.length || batchBusy" @click="batchSetStatus('已合并')">已合并</Button>
      <span class="mx-1 h-4 w-px bg-[var(--ui-border)]"></span>
      <template v-if="!batchDeleteConfirm">
        <Button size="tool" variant="danger" :disabled="!selected.length || batchBusy" @click="batchDeleteConfirm = true">删除所选</Button>
      </template>
      <template v-else>
        <span class="text-[12px] text-[var(--ui-muted-foreground)]">删除前每条都会留底到 decisions-deleted.md</span>
        <Button size="tool" variant="ghost" @click="batchDeleteConfirm = false">取消</Button>
        <Button size="tool" variant="danger" :disabled="batchBusy" @click="doBatchDelete">确认删除 {{ selected.length }} 条</Button>
      </template>
      <Button size="tool" variant="ghost" @click="toggleSelectMode">退出多选</Button>
    </div>

    <!-- 记一条：单行；日期/项目/出处收进“更多字段” -->
    <Card class="px-4 py-3">
      <div class="flex items-center gap-2">
        <span class="flex h-6 w-6 flex-none items-center justify-center rounded-lg bg-[var(--ui-muted)] text-[var(--ui-primary)]"><Plus :size="16" aria-hidden="true" /></span>
        <Input
          v-model="newContent"
          data-dec="add-input"
          class="min-w-0 flex-1"
          placeholder="记一条新决策（一句话，回车即记）"
          @keydown.enter="add"
        />
        <Button variant="ghost" size="tool" :title="moreOpen ? '收起日期 / 项目 / 出处' : '填日期 / 项目 / 出处，或贴一句话自动拆'" @click="moreOpen = !moreOpen">
          {{ moreOpen ? '收起' : '更多字段' }}
        </Button>
        <Button variant="primary" size="md" class="text-[14px]" data-dec="add" :disabled="busy || !newContent.trim()" @click="add">记下</Button>
      </div>
      <div v-show="moreOpen" class="mt-3 grid grid-cols-1 gap-2 border-t border-dashed border-[var(--ui-border)] pt-3 sm:grid-cols-3">
        <Input v-model="newDate" data-dec="add-date" type="date" class="w-full" title="哪天定的（默认今天）" />
        <Input v-model="newProject" data-dec="add-project" class="w-full" list="dec-proj-list" placeholder="项目（可留空）" title="这条决策属于哪个项目（可留空）" />
        <Input v-model="newSource" data-dec="add-source" class="w-full" placeholder="出处（如 10-14 群 18:40）" />
        <div class="flex items-center gap-2 sm:col-span-3">
          <Input v-model="smartText" data-dec="smart-input" class="min-w-0 flex-1" placeholder="贴一句话，自动拆出日期 / 项目 / 出处（回车即拆）" @keydown.enter="splitSmart" />
          <Button variant="outline" size="md" class="text-[14px]" :disabled="!smartText.trim()" @click="splitSmart">拆分</Button>
        </div>
        <datalist id="dec-proj-list">
          <option v-for="p in knownProjects" :key="p" :value="p" />
        </datalist>
      </div>
    </Card>

    <!-- 列表：紧凑行；编辑时就地展开表单 -->
    <div
      v-if="!filtered.length"
      class="flex flex-col items-center gap-3 py-12 text-[14px] text-[var(--ui-muted-foreground)]"
    >
      <Compass :size="24" class="opacity-55" aria-hidden="true" />
      <div>{{ emptyHint }}</div>
    </div>

    <div v-else data-dec="list" class="ui-elev-1 overflow-visible rounded-[14px] border border-[var(--ui-border)] bg-[var(--ui-card)]">
      <template v-for="d in visibleFiltered" :key="d.id">
        <div
          v-if="editingId === d.id"
          data-dec="edit-form"
          class="border-b border-[var(--ui-border)] bg-[var(--ui-muted)] px-4 py-3 first:rounded-t-[14px] last:rounded-b-[14px]"
        >
          <div class="flex flex-col gap-2">
            <Input v-model="draft.内容" data-dec="edit-content" class="w-full" placeholder="决策内容（一句话）" @keydown.enter="saveEdit" />
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input v-model="draft.日期" data-dec="edit-date" type="date" class="w-full" title="哪天定的" />
              <Input v-model="draft.项目" data-dec="edit-project" class="w-full" list="dec-proj-list" placeholder="项目（可留空）" />
              <Input v-model="draft.出处" data-dec="edit-source" class="w-full" placeholder="出处（可留空）" />
            </div>
            <textarea
              v-model="draft.备注"
              data-dec="edit-note"
              rows="2"
              class="w-full resize-y rounded-[var(--btn-r)] border border-[var(--ui-input)] bg-[var(--ui-card)] px-3 py-2 font-[inherit] text-[14px] leading-[1.6] text-[var(--ui-foreground)] outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--ui-ring)_20%,transparent)]"
              placeholder="备注（可留空，可多行）"
            ></textarea>
            <div class="flex items-center justify-end gap-2">
              <Button variant="ghost" size="tool" data-dec="edit-cancel" @click="cancelEdit">取消</Button>
              <Button variant="primary" size="tool" data-dec="edit-save" :disabled="busy" @click="saveEdit">保存</Button>
            </div>
          </div>
        </div>

        <div
          v-else
          data-dec="card"
          class="grid items-center gap-3 border-b border-[var(--ui-border)] px-4 py-3 transition-colors first:rounded-t-[14px] last:rounded-b-[14px] last:border-b-0 hover:bg-[var(--ui-muted)]"
          :class="[
            selectMode ? 'grid-cols-[120px_minmax(0,1fr)_112px_110px_360px]' : 'grid-cols-[72px_minmax(0,1fr)_112px_110px_360px]',
            d.状态 === '有效' ? '' : 'bg-[var(--ui-muted)]',
            selected.includes(d.id) ? 'bg-[var(--ui-accent)]' : '',
          ]"
        >
          <div class="flex items-center gap-2">
            <label v-if="selectMode" class="flex h-7 w-7 flex-none cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                data-dec="pick"
                class="h-4 w-4 cursor-pointer accent-[var(--ui-primary)]"
                :checked="selected.includes(d.id)"
                @change="toggleOne(d.id)"
              />
            </label>
            <Badge data-dec="badge" :variant="badgeOf(d.状态)">
              <span class="h-1.5 w-1.5 rounded-full bg-current"></span>{{ d.状态 }}
            </Badge>
          </div>

          <div class="min-w-0">
            <div
              class="truncate text-[14px] font-semibold leading-[1.5]"
              :class="d.状态 === '已撤销' ? 'line-through opacity-60' : d.状态 === '已合并' ? 'opacity-75' : ''"
            >{{ d.内容 }}</div>
            <div v-if="d.被取代 || d.取代" data-dec="supersede-link" class="mt-1 truncate text-[12px] text-[var(--ui-muted-foreground)]">
              <span v-if="d.被取代">已被 <b class="font-mono">{{ d.被取代 }}</b> 取代</span>
              <span v-if="d.取代" class="ml-2">取代了 <b class="font-mono">{{ d.取代 }}</b></span>
            </div>
            <div v-if="d.被修正 || d.修正" data-dec="amend-link" class="mt-1 truncate text-[12px] text-[var(--ui-muted-foreground)]">
              <span v-if="d.被修正">已被 <b class="font-mono">{{ d.被修正 }}</b> 修正：{{ d.被修正部分 }}</span>
              <span v-if="d.修正" class="ml-2">修正了 <b class="font-mono">{{ d.修正 }}</b>：{{ d.修正部分 }}</span>
            </div>
            <div class="mt-1 truncate text-[12px] text-[var(--ui-muted-foreground)]">
              <span class="rounded bg-[var(--ui-muted)] px-1 font-mono text-[12px] text-[var(--ui-primary)]">{{ d.id }}</span>
              <span class="mx-1 opacity-50">·</span>{{ d.日期 }}
              <span class="mx-1 opacity-50">·</span>{{ projectLabelOf(d) }}
              <template v-if="d.出处"><span class="mx-1 opacity-50">·</span>{{ d.出处 }}</template>
              <span v-if="relTime(d.更新)" class="ml-2 opacity-70">动于 {{ relTime(d.更新) }}</span>
            </div>
          </div>

          <div>
            <span
              v-if="showWork(d)"
              data-dec="work-badge"
              class="inline-flex h-6 items-center rounded-md px-2 text-[12px] font-semibold"
              :class="{
                'bg-[var(--ui-muted)] text-[var(--ui-muted-foreground)]': (d.work?.state || 'none') === 'none',
                'bg-[var(--badge-merged-bg)] text-[var(--badge-merged-fg)]': d.work?.state === 'doing',
                'bg-[var(--badge-ok-bg)] text-[var(--badge-ok-fg)]': d.work?.state === 'done',
                'bg-[var(--badge-revoked-bg)] text-[var(--badge-revoked-fg)]': d.work?.state === 'dropped',
              }"
            >{{ WORK_STATE_LABELS[d.work?.state || 'none'] }}<span v-if="d.work?.cardIds?.length"> · {{ d.work.cardIds.length }} 张</span></span>
          </div>

          <div class="relative">
            <Button
              variant="outline"
              size="tool"
              data-dec="status"
              :title="'改状态（当前：' + d.状态 + '）'"
              @click.stop="toggleStatusMenu(d, $event)"
            >{{ d.状态 }}<ChevronDown :size="12" class="ml-0.5 opacity-50" aria-hidden="true" /></Button>
            <div
              v-if="statusMenuFor === d.id"
              data-dec="status-menu"
              class="absolute right-0 z-50 w-[120px] overflow-hidden rounded-[var(--btn-r)] border border-[var(--ui-border)] bg-[var(--ui-card)] py-1 shadow-[var(--shadow)]"
              :class="statusMenuUp ? 'bottom-[calc(100%+4px)]' : 'top-[calc(100%+4px)]'"
            >
              <div
                v-for="s in STATUSES"
                :key="'st-' + s"
                data-dec="status-option"
                class="cursor-pointer px-3 py-2 text-[14px] hover:bg-[var(--ui-accent)]"
                :class="s === d.状态 ? 'font-semibold' : ''"
                @click="chooseStatus(d, s)"
              >{{ s }}</div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-end gap-1">
            <template v-if="pendingDeleteId === d.id">
              <span class="text-[12px] text-[var(--ui-muted-foreground)]">删除前留底</span>
              <Button variant="ghost" size="tool" data-dec="delete-cancel" @click="pendingDeleteId = ''">取消</Button>
              <Button variant="danger" size="tool" data-dec="delete-confirm" :disabled="busy" @click="confirmDelete(d)">确认删除</Button>
            </template>
            <template v-else>
              <template v-if="d.状态 === '待审批'">
                <Button variant="success" size="tool" data-dec="approve" :disabled="busy" @click="setStatus(d, '有效')">通过</Button>
                <Button variant="danger" size="tool" data-dec="reject" :disabled="busy" @click="setStatus(d, '已撤销')">驳回</Button>
              </template>
              <Button v-if="canOpenWork(d)" variant="outline" size="tool" class="border-[var(--ui-primary)] text-[var(--ui-primary)]" data-dec="open-work" @click="openWork([d])">开施工单</Button>
              <span v-else-if="d.work?.cardIds?.length" class="mr-1 text-[12px] text-[var(--ui-muted-foreground)]">已关联 {{ d.work.cardIds.length }} 张卡</span>
              <Button v-if="!isNewFileDecision(d.id) && d.状态 !== '已取代'" variant="outline" size="tool" data-dec="supersede" @click="openSupersede(d)">取代…</Button>
              <Button v-if="!isNewFileDecision(d.id) && d.状态 === '有效'" variant="outline" size="tool" data-dec="amend" @click="openAmend(d)">修正…</Button>
              <Button variant="outline" size="tool" data-dec="edit" @click="startEdit(d)">编辑</Button>
              <Button variant="outline" size="tool" data-dec="delete" @click="askDelete(d)">删除</Button>
            </template>
          </div>
        </div>
        <div
          v-if="supersedeFor === d.id"
          data-dec="supersede-panel"
          class="flex flex-wrap items-center gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-muted)] px-4 py-2 text-[12px] last:rounded-b-[14px] last:border-b-0"
        >
          <span class="text-[var(--ui-muted-foreground)]">用哪条新决定取代 {{ d.id }}？旧记录只改状态与“被取代”，正文不改。</span>
          <select
            v-model="supersedeTarget"
            data-dec="supersede-target"
            class="h-[28px] rounded-[var(--btn-r)] border border-[var(--ui-border)] bg-[var(--ui-card)] px-2 text-[12px] text-[var(--ui-foreground)]"
          >
            <option value="">选一条…</option>
            <option v-for="o in supersedeCandidates(d)" :key="o.id" :value="o.id">{{ o.id }} · {{ String(o.内容 || '').slice(0, 40) }}</option>
          </select>
          <Button variant="primary" size="tool" data-dec="supersede-confirm" :disabled="!supersedeTarget || busy" @click="doSupersede(d)">确认取代</Button>
          <Button variant="ghost" size="tool" data-dec="supersede-cancel" @click="supersedeFor = ''">取消</Button>
        </div>
        <div
          v-if="amendFor === d.id"
          data-dec="amend-panel"
          class="flex flex-wrap items-center gap-2 border-b border-[var(--ui-border)] bg-[var(--ui-muted)] px-4 py-2 text-[12px] last:rounded-b-[14px] last:border-b-0"
        >
          <span class="text-[var(--ui-muted-foreground)]">只推翻 {{ d.id }} 的哪一部分？旧记录状态仍是“有效”，正文不改。</span>
          <Input v-model="amendPart" data-dec="amend-part" class="w-[180px]" placeholder="例如：只推翻第 2 条" />
          <select
            v-model="amendTarget"
            data-dec="amend-target"
            class="h-[28px] rounded-[var(--btn-r)] border border-[var(--ui-border)] bg-[var(--ui-card)] px-2 text-[12px] text-[var(--ui-foreground)]"
          >
            <option value="">用哪条新决定修正…</option>
            <option v-for="o in amendCandidates(d)" :key="o.id" :value="o.id">{{ o.id }} · {{ String(o.内容 || '').slice(0, 40) }}</option>
          </select>
          <Button variant="primary" size="tool" data-dec="amend-confirm" :disabled="!amendTarget || !amendPart.trim() || busy" @click="doAmend(d)">确认修正</Button>
          <Button variant="ghost" size="tool" data-dec="amend-cancel" @click="amendFor = ''">取消</Button>
        </div>
      </template>
    </div>

    <div class="flex items-center gap-2 text-[12px] text-[var(--ui-muted-foreground)]">
      <span>显示 {{ visibleFiltered.length }} / {{ filtered.length }} 条{{ filtered.length !== items.length ? `（共 ${items.length} 条）` : '' }}</span>
      <span class="flex-1"></span>
      <Button
        v-if="hiddenDecisionCount > 0"
        data-dec="show-more"
        size="tool"
        variant="outline"
        @click="visibleLimit += DECISION_PAGE_SIZE"
      >显示更多（还有 {{ hiddenDecisionCount }} 条）</Button>
      <span v-if="reminder">{{ reminder }}</span>
    </div>

    <WorkOrderModal
      v-if="workOpen"
      :decisions="workDecisions"
      @close="workOpen = false; workDecisions = []"
      @created="onWorkCreated"
    />

    <RootInterrogationModal
      v-if="rootIqOpen"
      :project="rootIqProject"
      :project-name="rootIqName"
      @close="rootIqOpen = false"
      @toast="(m, k) => emit('notify', m, k || 'info')"
    />
  </div>
</template>
