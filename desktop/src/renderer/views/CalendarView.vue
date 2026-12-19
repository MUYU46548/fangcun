<!--
  日历视图（2026-10-23 拆分第 1 批第 4 块；2026-12-19 UI 重做 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）

  **组件边界**：组件只负责“显示 + 收集意图”，**所有副作用上抛**给 App.vue：
    · assign-task  —— 要开“指派时间”弹窗（弹窗状态在父组件）
    · assign-todo  —— 同上，但入口是待办（父组件用 id 去找 due）
    · reschedule   —— 拖拽改期：组件算出"改到哪天"，落盘（IPC + toast + 重新加载 + 撤销条）留给父组件
    · open-card    —— 点任务条目 → 打开任务详情
    · open-log     —— 点日志条目 → 打开日志编辑

  ⚠ `<main id="board" class="calendar-view">` 由 CalendarShell 渲染：视图互斥与几何断言
    （`#board.calendar-view`）都按它选。
  ⚠ 这里（views/）不写 Tailwind utilities：content 只扫 components/，写了也不生成。
    所有样式都在 `components/calendar/*`（CalendarShell 覆盖旧 .cal* 规则）。

  2026-12-19 重做要点（用户看过 v1/v2 小样后的拍板）：
    · 月历一张纸 / 今天一处实心主色 / 过去不铺红 / 事件 28px 浅底药丸 + 彩点 / 大月份标题；
    · 未排期改成“搜索即排期”：底栏只有摘要 + 搜索框，输入才出前 8 条结果（不把 300+ 欠账铺出来）；
    · 冻结（保留卡不做）与待审批 / 草稿卡不进日历、不进未排期（沿用 isFrozenTask 口径）；
    · 改期必须能撤回：由 App.vue 的 doCalReschedule 挂全站撤销条（这里只负责 emit reschedule）。
-->
<template>
  <CalendarShell>
    <CalendarHeader :ctl="ctl" />
    <CalendarWeekBar :ctl="ctl" />
    <CalendarGrid :ctl="ctl" />
    <CalendarBacklog :ctl="ctl" />
  </CalendarShell>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import CalendarShell from '../components/calendar/CalendarShell.vue'
import CalendarHeader from '../components/calendar/CalendarHeader.vue'
import CalendarWeekBar from '../components/calendar/CalendarWeekBar.vue'
import CalendarGrid from '../components/calendar/CalendarGrid.vue'
import CalendarBacklog from '../components/calendar/CalendarBacklog.vue'
import { useCalendar } from '../composables/useCalendar'
import { localPriority } from '../../shared/priority'
import { isFrozenTask } from '../../shared/frozen'
// 挑卡的检索只有一个真源（2026-11-13 卡 2b1e3d59）
import { taskPick } from '../../shared/taskPick'
import { buildWeekPlan } from '../calendar'

const props = defineProps<{
  /** 顶栏筛选后的任务（日历跟着筛选走，这是既有行为） */
  tasks: any[]
  todos: any[]
  logs: any[]
}>()

const emit = defineEmits<{
  (e: 'assign-task', task: any): void
  (e: 'assign-todo', id: string): void
  (e: 'reschedule', payload: { id: string; kind: 'task' | 'todo' | 'log'; date: string }): void
  (e: 'open-card', task: any): void
  (e: 'open-log', id: string): void
}>()

/** 星期表头（只有这一处用，不必往 shared 挪） */
const CAL_DOW = ['一', '二', '三', '四', '五', '六', '日']
/** 未排期搜索最多列前 8 条（小样与卡 6e59f45b 的口径） */
const SEARCH_LIMIT = 8

/**
 * 日历只收“可排期的活”：冻结（保留卡、不派单、不计可执行未结）与待审批 / 草稿
 * （尚未批准）既不上月历，也不进未排期。用 shared/frozen 的同一口径，不另写标签判断。
 */
const calTasks = computed(() => (props.tasks || []).filter((t: any) => {
  if (isFrozenTask(t)) return false
  const s = String(t.status || t.fm?.status || '')
  return s !== '待审批' && s !== '草稿'
}))

const {
  calYear, calMonth, calDragOverDay, calShowTodos, calShowLogs,
  calCellExpanded, calCellShown, calCellMore, toggleCalCell,
  calMove, calToday, calGoto, calToggleTodos, calToggleLogs,
  calActiveTasks, calCells, calUnscheduled, calOtherMonths, calOtherTotal,
  prioColor, onCalDragStart, takeDrag, calISO,
} = useCalendar({
  activeTasks: () => calTasks.value,
  todos: () => props.todos,
  logs: () => props.logs,
  priority: localPriority,
})

/** 本周体检（周一起）：今天几件 / 本周几件 / 逾期 / 最挤的那天 —— 纯函数在 calendar.ts */
const week = computed(() => buildWeekPlan(calTasks.value, props.todos || []))
/** 体检条只说本周负荷；未排期不在顶部催人（用户 2026-12-19 看过小样） */
const weekSummary = computed(() => {
  const w = week.value
  const parts: string[] = [`本周排了 ${w.weekCount} 件`, `今天 ${w.todayCount} 件`]
  if (w.overdue.length) parts.push(`${w.overdue.length} 张已逾期`)
  if (w.heavyDays.length) parts.push(`${w.heavyDays.map((d) => d.dow).join('、')} 挤了 3 件以上`)
  return parts.join(' · ')
})

const monthNumber = computed(() => calMonth.value + 1)

/** 显示层把月格补满 7 的倍数（只为让“一张纸”完整；不改 calendar.ts 的月逻辑） */
const displayCells = computed(() => {
  const arr = [...calCells.value]
  while (arr.length % 7 !== 0) arr.push(null)
  return arr
})

/** 未排期的搜索词（v2 搜索即排期：空查询不出结果，输入才查 shared/taskPick） */
const unschedQuery = ref('')
const unschedMatches = computed(() => {
  const q = unschedQuery.value.trim()
  if (!q) return [] as any[]
  return taskPick(calUnscheduled.value as any[], { query: q, status: 'all' }).map((r: any) => r.task)
})
const unschedList = computed(() => unschedMatches.value.slice(0, SEARCH_LIMIT))

/** 优先级 → 药丸色调 class（只做展示分组，不判断数据；空优先级沿用 localPriority 的“中”） */
function prioTone(p: any): string {
  const s = localPriority(p)
  return s === '高' ? 'prio-high' : s === '中' ? 'prio-mid' : s === '低' ? 'prio-low' : ''
}

function onEventDragStart(e: DragEvent, ev: any): void {
  onCalDragStart(e, ev.id, ev.kind)
}
function onBacklogDragStart(e: DragEvent, id: string): void {
  onCalDragStart(e, id, 'task')
}
function setDragOver(day: number | null): void {
  calDragOverDay.value = day
}

/**
 * 点条目：按 kind 分三种去向。
 * 任务要传整个对象（父组件的 openCalAssignTask 要读 start/deadline），
 * 待办只传 id（父组件自己去 todos 里找 due）—— 这是两边函数签名的差异，不是我随手定的。
 */
function onCalEventClick(ev: any): void {
  if (ev.kind === 'todo') { emit('assign-todo', ev.id); return }
  if (ev.kind === 'log') { emit('open-log', ev.id); return }
  const t = calActiveTasks.value.find((x: any) => x.id === ev.id)
  if (t) emit('open-card', t)
}

/**
 * 拖拽落点：组件只算"改到哪天"，**不落盘** —— 落盘要 IPC + toast + 重新加载，
 * 全是父组件的能力。算日期必须在这里（要 calYear/calMonth）。
 */
function onCalDrop(e: DragEvent, cell: { day: number } | null): void {
  e.preventDefault()
  calDragOverDay.value = null
  if (!cell) return
  const drag = takeDrag()
  const id = drag?.id || e.dataTransfer?.getData('text/plain') || ''
  const kind = drag?.kind || 'task'
  if (!id) return
  emit('reschedule', { id, kind, date: calISO(new Date(calYear.value, calMonth.value, cell.day)) })
}

/**
 * 子组件唯一控制器（同待办页的单 reactive prop 打法）：useCalendar 的 ref / computed / 函数
 * + 本视图的未排期搜索状态。reactive 包一层后，子组件里写 ctl.xxx 就是解包后的值。
 */
const ctl = reactive({
  dows: CAL_DOW,
  year: calYear,
  month: monthNumber,
  showTodos: calShowTodos,
  showLogs: calShowLogs,
  move: calMove,
  today: calToday,
  toggleTodos: calToggleTodos,
  toggleLogs: calToggleLogs,
  week,
  weekSummary,
  cells: displayCells,
  dragOverDay: calDragOverDay,
  setDragOver,
  cellShown: calCellShown,
  cellMore: calCellMore,
  cellExpanded: calCellExpanded,
  toggleCell: toggleCalCell,
  onEventDragStart,
  onEventClick: onCalEventClick,
  onDrop: onCalDrop,
  prioColor,
  prioTone,
  unscheduledCount: computed(() => calUnscheduled.value.length),
  otherMonths: calOtherMonths,
  otherTotal: calOtherTotal,
  unschedQuery,
  unschedMatches,
  unschedList,
  searchLimit: SEARCH_LIMIT,
  pickTask: (t: any) => emit('assign-task', t),
  onBacklogDragStart,
  gotoMonth: calGoto,
})
</script>
