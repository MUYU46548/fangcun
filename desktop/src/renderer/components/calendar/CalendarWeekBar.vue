<script setup lang="ts">
import { CalendarDays } from 'lucide-vue-next'
/**
 * 日历页 · 周体检条（2026-12-19 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）
 *
 * 数字全部来自 shared 的 buildWeekPlan（纯函数，e2e-calendar 直接断言）：
 * 本周几件 / 今天几件 / 逾期几张 / 挤爆的那天。
 * 用户 2026-12-19 看过小样后定的口径：这里不再报“N 件还没排期”与“去排没排期的 N 件 →
 * （353 项挂顶部只会催人面对排不了的欠账）；未排期只在底部搜索条里。
 * 保留 .cal-weekbar / .cw-ico / .cw-txt / .cw-busy 钩子。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <section class="cal-weekbar mb-3 flex min-h-11 flex-wrap items-center justify-between gap-3 rounded-xl border border-solid border-[color:var(--ui-border)] bg-[color-mix(in_srgb,var(--ui-primary)_3%,var(--ui-card))] px-3 py-2 text-[14px] leading-none text-[var(--ui-foreground)]">
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <span class="cw-ico inline-flex h-6 w-6 flex-none items-center justify-center rounded-lg bg-[var(--ui-accent)] text-[12px] font-bold text-[var(--ui-primary)]"><CalendarDays :size="14" aria-hidden="true" /></span>
      <span class="cw-txt min-w-0 flex-1">{{ ctl.weekSummary }}</span>
    </div>
    <div class="flex flex-none items-center gap-2">
      <span v-if="ctl.week.busiest" class="cw-busy text-[12px] text-[var(--ui-muted-foreground)]">最挤：{{ ctl.week.busiest.dow }}（{{ ctl.week.busiest.count }} 件）</span>
    </div>
  </section>
</template>
