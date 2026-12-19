<script setup lang="ts">
/**
 * 日历页 · 页头（2026-12-19 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）
 *
 * 控件、文案、动作全部沿用旧组件：上月 / 下月 / 回到本月（基座 Button ghost tool）、
 * 显示待办 / 显示日志（原生 checkbox + label 胶囊）、拖动/指派提示（.cal-hint）。
 * 只把结构收成“大月份标题左置 + 安静工具栏右置 + 提示单独一行”。
 * 保留 .calhead / .m / .cal-chk / .cal-hint 钩子。
 */
import Button from '../ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <header class="calhead mb-2 flex flex-wrap items-start justify-between gap-3">
    <h1 class="m m-0 flex items-baseline gap-2 font-bold leading-[1.25] text-[var(--ui-foreground)]">
      <span class="text-[13px] font-semibold text-[var(--ui-muted-foreground)]">{{ ctl.year }} 年</span>
      <span class="text-[20px] font-bold">{{ ctl.month }} 月</span>
    </h1>
    <div class="flex flex-wrap items-center justify-end gap-2">
      <Button variant="ghost" size="tool" @click="ctl.move(-1)">◀ 上月</Button>
      <Button variant="ghost" size="tool" @click="ctl.move(1)">下月 ▶</Button>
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
