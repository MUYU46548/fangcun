<script setup lang="ts">
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-vue-next'
/**
 * 日历页 · 页头（2026-12-19 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）
 *
 * 控件、文案、动作全部沿用旧组件：上月 / 下月 / 回到本月（基座 Button ghost tool）、
 * 显示待办 / 显示日志（原生 checkbox + label 胶囊）、拖动/指派提示（.cal-hint）。
 * 只把结构收成“大月份标题左置 + 安静工具栏右置 + 提示单独一行”。
 * 保留 .calhead / .m / .cal-chk / .cal-hint 钩子。
 *
 * 2026-12-19 用户补充：
 *   · 左上角“XXXX 年 XX 月”统一用大字（年份与月份同档 20px，不再年份小一号）；
 *   · 月份切换之外可自选年月：点标题打开小选择器（年份步进 + 12 个月按钮，当前月高亮），
 *     选择后调 useCalendar 既有的 calGoto(y, m)；点外面 / Esc / 选完即收起。
 * 新交互的测试钩子走 data-cal-*（不新增 style-less 的手搓类名）。
 */
import { ref } from 'vue'
import Button from '../ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl

const pickerOpen = ref(false)
const pickerYear = ref<number>(new Date().getFullYear())

function togglePicker(): void {
  pickerOpen.value = !pickerOpen.value
  if (pickerOpen.value) pickerYear.value = Number(ctl.year) || new Date().getFullYear()
}
function pickMonth(m: number): void {
  pickerOpen.value = false
  // calGoto 的第二参是 0 基月份（useCalendar 既有 API）
  ctl.gotoMonth(pickerYear.value, m - 1)
}
</script>

<template>
  <header class="calhead mb-2 flex flex-wrap items-start justify-between gap-3">
    <div class="relative" @keydown.esc="pickerOpen = false">
      <h1 class="m m-0 flex items-center gap-1 font-bold leading-[1.25] text-[var(--ui-foreground)]">
        <Button variant="bare" size="inline" data-cal-pick aria-haspopup="dialog" :aria-expanded="pickerOpen"
          class="px-1 text-[20px] font-bold leading-[1.25] text-[var(--ui-foreground)]"
          title="点击选择年月" @click="togglePicker">
          {{ ctl.year }} 年 {{ ctl.month }} 月
          <span class="ml-1 text-[12px] font-normal leading-none text-[var(--ui-muted-foreground)]"><ChevronDown :size="14" aria-hidden="true" /></span>
        </Button>
      </h1>

      <!-- 点外面关掉（透明遮罩，不抢视觉；Esc 也能收） -->
      <div v-if="pickerOpen" class="fixed inset-0 z-20" aria-hidden="true" @click="pickerOpen = false"></div>

      <div v-if="pickerOpen" data-cal-picker role="dialog" aria-label="选择年月"
        class="absolute left-0 top-full z-30 mt-1 w-[300px] rounded-xl border border-solid border-[color:var(--ui-border)] bg-[var(--ui-popover)] p-3">
        <div class="mb-2 flex items-center justify-between gap-2">
          <Button variant="ghost" size="tool" data-cal-year-prev aria-label="上一年" class="w-7 px-0" @click="pickerYear -= 1">‹</Button>
          <span class="text-[16px] font-semibold text-[var(--ui-foreground)]">{{ pickerYear }} 年</span>
          <Button variant="ghost" size="tool" data-cal-year-next aria-label="下一年" class="w-7 px-0" @click="pickerYear += 1">›</Button>
        </div>
        <div class="grid grid-cols-4 gap-2">
          <Button v-for="m in 12" :key="m" :variant="pickerYear === ctl.year && m === ctl.month ? 'primary' : 'ghost'"
            size="tool" :data-cal-month="m" class="w-full" @click="pickMonth(m)">{{ m }} 月</Button>
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-end gap-2">
      <Button variant="ghost" size="tool" @click="ctl.move(-1)"><ChevronLeft :size="14" aria-hidden="true" /> 上月</Button>
      <Button variant="ghost" size="tool" @click="ctl.move(1)">下月 <ChevronRight :size="14" aria-hidden="true" /></Button>
      <Button variant="ghost" size="tool" @click="ctl.today()">回到本月</Button>
      <label class="cal-chk ml-0 inline-flex h-7 cursor-pointer select-none items-center gap-2 rounded-full border border-solid border-[color:var(--ui-border)] bg-[var(--ui-card)] px-3 text-[12px] font-[inherit] leading-none text-[var(--ui-foreground)]">
        <input type="checkbox" class="h-4 w-4 accent-[color:var(--ui-primary)]" :checked="ctl.showTodos" @change="ctl.toggleTodos()" />
        显示待办
      </label>
      <!-- 2026-09-23（用户第 3 条）：日志上日历 -->
      <label class="cal-chk ml-0 inline-flex h-7 cursor-pointer select-none items-center gap-2 rounded-full border border-solid border-[color:var(--ui-border)] bg-[var(--ui-card)] px-3 text-[12px] font-[inherit] leading-none text-[var(--ui-foreground)]">
        <input type="checkbox" class="h-4 w-4 accent-[color:var(--ui-primary)]" :checked="ctl.showLogs" @change="ctl.toggleLogs()" />
        显示日志
      </label>
    </div>
    <span class="cal-hint ml-0 basis-full text-right text-[12px] leading-[1.5] text-[var(--ui-muted-foreground)]">拖动条目可改期；点条目可指派时间；时间段任务会横跨多天</span>
  </header>
</template>
