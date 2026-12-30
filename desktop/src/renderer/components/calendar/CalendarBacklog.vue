<script setup lang="ts">
import { ArrowRight, Search } from 'lucide-vue-next'
/**
 * 日历页 · 未排期底栏（2026-12-19 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）
 *
 * 用户 2026-12-19 拍板的 v2“搜索即排期”（小样 sample-v2-*.png）：
 *   · 平时只有一条摘要 + 一个搜索框，**一条未排期卡都不铺出来**；
 *   · 输入才弹出有界结果（最多前 8 条，按标题 / ID 搜，沿用 shared/taskPick 的唯一真源）；
 *   · 结果可拖到日期格（触发 CalendarView 的 onCalDragStart）或点击指派时间；
 *   · 其它月份收在结果浮层底部的跳转按钮里。
 * 旧钩子：.calunsched / .cal-more（字面必须留着，e2e-timefmt.cjs:152）/.cal-unsched-q /
 * .cal-empty / .cev.chip。用户点过的 2026-09-25“默认收起”意图仍成立：这里连展开列表都没有。
 */
import { ref } from 'vue'
import Button from '../ui/Button.vue'
import Input from '../ui/Input.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
const searchInput = ref<any>(null)
/** 其它月份（有日期的别的月份条目）的跳转清单；不输入搜索词也能直接展开 */
const otherOpen = ref(false)

/** 点摘要“未排期 N 项” = 把焦点送进搜索框（不铺列表） */
function focusSearch(): void {
  const el = searchInput.value?.$el || searchInput.value
  if (el && typeof el.focus === 'function') el.focus()
}
function jumpMonth(g: any): void {
  otherOpen.value = false
  ctl.gotoMonth(g.year, g.month)
}
</script>

<template>
  <section class="calunsched relative">
    <!-- 给读屏与真 Electron 的结构性标题（renderer-main 查 .calunsched h4） -->
    <h4 class="sr-only">未排期 · 未安排 · 无时间 / 其它月份</h4>
    <div class="flex min-h-11 flex-wrap items-center gap-2 rounded-xl border border-solid border-[color:var(--ui-border)] bg-[var(--ui-card)] px-4 py-2">
      <button type="button" class="cal-more" @click="focusSearch">未排期 <b>{{ ctl.unscheduledCount }}</b> 项</button>
      <span class="text-[12px] leading-none text-[var(--ui-muted-foreground)]">多数是长期欠账，排不上的不必勉强</span>
      <Button v-if="ctl.otherMonths.length" variant="ghost" size="tool" @click="otherOpen = !otherOpen">其它月份 <b>{{ ctl.otherTotal }}</b> 个</Button>
      <span class="flex-1"></span>
      <label class="relative flex min-w-[240px] flex-[0_1_320px] items-center">
        <span class="pointer-events-none absolute left-3 text-[13px] text-[var(--ui-muted-foreground)]"><Search :size="14" aria-hidden="true" /></span>
        <Input ref="searchInput" v-model="ctl.unschedQuery" class="cal-unsched-q h-9 min-w-0 max-w-none flex-1 rounded-lg pl-9 pr-3 text-[13px]"
          placeholder="搜未排期，拖到日期格上…" aria-label="搜索未排期任务" spellcheck="false" />
      </label>
    </div>

    <div v-if="ctl.unschedQuery.trim() || otherOpen" class="absolute bottom-full left-0 right-0 z-20 mb-2 rounded-2xl border border-solid border-[color:var(--ui-border)] bg-[var(--ui-popover)] p-4">
      <template v-if="ctl.unschedQuery.trim()">
        <div class="mb-2 flex flex-wrap items-center justify-between gap-3 text-[12px] leading-none text-[var(--ui-muted-foreground)]">
          <span>在 {{ ctl.unscheduledCount }} 项未排期里搜“{{ ctl.unschedQuery.trim() }}”</span>
          <span class="font-semibold text-[var(--ui-primary)]">命中 {{ ctl.unschedMatches.length }} 项<span v-if="ctl.unschedMatches.length > ctl.searchLimit">（只列前 {{ ctl.searchLimit }} 条）</span></span>
        </div>
        <div v-if="ctl.unschedList.length" class="grid grid-cols-2 gap-2">
          <span v-for="t in ctl.unschedList" :key="t.id" class="cev chip" :class="ctl.prioTone(t.priority)" draggable="true"
            :title="'拖动或点击指派时间：' + (t.title || t.id)"
            @dragstart="ctl.onBacklogDragStart($event, t.id)"
            @click="ctl.pickTask(t)">
            <span class="pd" :style="{ background: ctl.prioColor(t.priority) }"></span>
            <span class="t">{{ t.title || t.id }}</span>
          </span>
        </div>
        <div v-else class="cal-empty py-4 text-[13px] text-[var(--ui-muted-foreground)]">没搜到 —— 换个词</div>
        <!-- 2026-12-19 用户反馈：结果下方那条虚线框看着像旧决策页签的拖放区、和提示文字不搭
             → 不再画分隔框（preflight 关着时 border-dashed 会把四边都变虚线），只留一行安静的 12px 说明。 -->
        <div class="mt-2 flex flex-wrap items-center justify-between gap-3 text-[12px] leading-[1.5] text-[var(--ui-muted-foreground)]">
          <span v-if="ctl.unschedMatches.length > ctl.searchLimit">只显示前 {{ ctl.searchLimit }} 条；继续输入缩小范围</span>
          <span v-else>拖到日期格上排期，或点它指派时间</span>
          <span v-if="ctl.otherMonths.length" class="flex flex-wrap items-center gap-2">其它月份 <b>{{ ctl.otherTotal }}</b> 个
            <Button v-for="g in ctl.otherMonths" :key="g.key" variant="ghost" size="tool" @click="jumpMonth(g)">{{ g.label }} · {{ g.count }} 个 <ArrowRight :size="14" aria-hidden="true" /></Button>
          </span>
        </div>
      </template>
      <div v-else-if="ctl.otherMonths.length" class="flex flex-wrap items-center gap-2 text-[12px] text-[var(--ui-muted-foreground)]">
        <span>其它月份 <b>{{ ctl.otherTotal }}</b> 个：</span>
        <Button v-for="g in ctl.otherMonths" :key="g.key" variant="ghost" size="tool" @click="jumpMonth(g)">{{ g.label }} · {{ g.count }} 个 <ArrowRight :size="14" aria-hidden="true" /></Button>
      </div>
    </div>
  </section>
</template>
