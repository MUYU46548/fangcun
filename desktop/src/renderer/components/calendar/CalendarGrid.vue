<script setup lang="ts">
/**
 * 日历页 · 月历纸（2026-12-19 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）
 *
 * 一格不落一张圆角卡：所有天共用一张 7 列细线“日历纸”（.calgrid > .caldow-row +
 * .calcells）。每格仍然有 .calcell / .dnum / .cev / .span-* / .cal-cell-more 这些既有钩子，
 * 拖拽改期、格子内“+N 条 / 收起”、点击条目照旧由 CalendarView 的控制器接走。
 *
 * 视觉（都是 utilities，旧的 .cal* 规则由 CalendarShell 覆盖）：
 *   · 今天：实心主色日号圆 + 整格极淡主色 + 1px 主色内描边；
 *   · 过去：只把日号压成次要色（不再整格铺 --danger-soft）；
 *   · 事件：28px 高浅底药丸 + 彩点（任务=优先级色、待办=蓝、日志=紫）；
 *     跨天首/中/尾三段贴合，单天只圆角；
 *   · 空格也铺满 7 列，月历保持完整一张纸（显示层补齐，不改 calendar.ts 的月逻辑）。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <div class="calgrid">
    <!-- ⚠ preflight 关着：只设 border-b + border-solid 会让上/左/右三边回落成 medium 实线 -> 四边宽度显式钉死 -->
    <div class="caldow-row grid grid-cols-7 border-x-0 border-t-0 border-b border-solid border-[color:var(--ui-border)] bg-[var(--ui-muted)]">
      <div v-for="d in ctl.dows" :key="d" class="caldow flex h-9 items-center justify-center py-0 text-[12px] font-semibold leading-none text-[var(--ui-muted-foreground)]">{{ d }}</div>
    </div>
    <div class="calcells grid grid-cols-7 gap-px bg-[var(--ui-border)]">
      <div v-for="(cell, i) in ctl.cells" :key="i" class="calcell"
        :class="{ blank: !cell, today: cell && cell.isToday, past: cell && cell.isPast, dragover: cell && cell.day === ctl.dragOverDay, 'cal-wk': i % 7 >= 5 }"
        @dragover.prevent="cell && ctl.setDragOver(cell.day)"
        @dragleave="ctl.setDragOver(null)"
        @drop="ctl.onDrop($event, cell)"
      >
        <template v-if="cell">
          <div class="dnum">{{ cell.day }}</div>
          <!-- 2026-09-29 用户选“改法 A”（035 卡）：格子里最多 2 条 + “+N 条”。
               时间段任务不折（见 calCellShown），所以连续色带不会断头。 -->
          <div v-for="ev in ctl.cellShown(cell)" :key="ev.kind + ev.id + '-' + cell.day"
            class="cev"
            :class="['span-' + ev.span, ev.kind === 'todo' ? 'cev-todo' : ev.kind === 'log' ? 'cev-log' : 'cev-task', ev.kind === 'task' ? ctl.prioTone(ev.priority) : '']"
            draggable="true"
            :title="(ev.kind === 'todo' ? '待办：' : ev.kind === 'log' ? '日志：' : '任务：') + ev.title + (ev.rangeDays > 1 ? `（共 ${ev.rangeDays} 天）` : '')"
            @dragstart="ctl.onEventDragStart($event, ev)"
            @click="ctl.onEventClick(ev)"
          >
            <span class="pd" :style="{ background: ev.kind === 'todo' ? '#5b8dd6' : ev.kind === 'log' ? '#8b7fb8' : ctl.prioColor(ev.priority) }"></span>
            <span class="t">{{ ev.title }}</span>
          </div>
          <button v-if="ctl.cellMore(cell)" type="button" class="cal-cell-more inline-flex h-7 items-center self-start rounded-md px-1.5 font-[inherit] text-[12px] font-semibold leading-none text-[var(--ui-primary)] hover:bg-[var(--ui-accent)]"
            :title="`还有 ${ctl.cellMore(cell)} 条，点开就地铺满这一天`"
            @click.stop="ctl.toggleCell(cell)">+{{ ctl.cellMore(cell) }} 条</button>
          <button v-else-if="ctl.cellExpanded(cell)" type="button" class="cal-cell-more less inline-flex h-7 items-center self-start rounded-md px-1.5 font-[inherit] text-[12px] font-medium leading-none hover:bg-[var(--ui-accent)]"
            title="收回前面几条，只留 2 条"
            @click.stop="ctl.toggleCell(cell)">收起</button>
        </template>
      </div>
    </div>
  </div>
</template>
