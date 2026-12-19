<script setup lang="ts">
/**
 * 日历页 · 页面壳（2026-12-19 · 卡 日历页-ui-重做--同类产品参考与日历-6e59f45b）
 *
 * 照待办页样板的做法：页面结构、文案与 DOM 钩子（#board.calendar-view / .calhead /
 * .calgrid / .calcell / .cev / .cal-more…）都不动；样式从这一层用 Tailwind utilities
 * 落到旧结构上（utilities 在 app.css 之后，且本文件在 components/ 下被 Tailwind 扫描）。
 *
 * 设计方向（同类产品调研 + 用户 2026-12-19 看过的 v2 小样）：
 *   · 月历是一张“日历纸”：细线分隔、周末淡底、星期行 12px 弱化；不再每格一张圆角卡；
 *   · 今天只亮一处：日号实心主色圆 + 整格极淡主色；过去日只压暗日号，不铺 --danger-soft 红墙；
 *   · 事件是 28px 浅底药丸 + 彩点（任务=优先级色、待办=蓝、日志=紫），跨天是连续条；
 *   · 未排期是一条摘要 + 搜索框（搜索即排期，不把几百条欠账铺出来）；
 *   · 不动数据字段、行为、按钮语义、既有钩子（除用户点过头的未排期形态）。
 */
import { useAttrs } from 'vue'
import { cn } from '../ui/cn'

defineOptions({ inheritAttrs: false })
const attrs = useAttrs()
const { class: cls, ...rest } = attrs

const shell =
  // ── 页面：四边 16（覆盖旧 CSS 的 padding:14px）；内容 1120 居中 ──
  // ⚠ 内层 div 不给 flex-1 / min-h-0：900×700 下日历高于视口时，内层会被压成视口高、
  //   子项（月历纸）被 flex 压缩并 clip 掉 28–31 那几行；交给 .calendar-view 自己纵向滚动。
  'p-4 '
  + '[&>div]:mx-auto [&>div]:flex [&>div]:w-full [&>div]:max-w-[1120px] [&>div]:flex-col '
  // ── 页头 ──
  + '[&_.calhead]:mb-2 [&_.calhead]:flex [&_.calhead]:flex-wrap [&_.calhead]:items-start [&_.calhead]:justify-between [&_.calhead]:gap-3 '
  + '[&_.calhead_.m]:min-w-0 [&_.calhead_.m]:text-[20px] [&_.calhead_.m]:leading-[1.25] '
  + '[&_.cal-chk]:ml-0 '
  + '[&_.cal-hint]:ml-0 [&_.cal-hint]:basis-full [&_.cal-hint]:text-right [&_.cal-hint]:text-[12px] [&_.cal-hint]:leading-[1.5] [&_.cal-hint]:text-[var(--ui-muted-foreground)] '
  // ── 周体检条：安静的浅底卡面（颜色走 --ui-*）──
  + '[&_.cal-weekbar]:mt-0 [&_.cal-weekbar]:mb-3 [&_.cal-weekbar]:min-h-11 [&_.cal-weekbar]:gap-3 [&_.cal-weekbar]:rounded-xl [&_.cal-weekbar]:border [&_.cal-weekbar]:border-solid [&_.cal-weekbar]:border-[color:var(--ui-border)] [&_.cal-weekbar]:bg-[color-mix(in_srgb,var(--ui-primary)_3%,var(--ui-card))] [&_.cal-weekbar]:px-3 [&_.cal-weekbar]:py-2 [&_.cal-weekbar]:text-[14px] [&_.cal-weekbar]:leading-none [&_.cal-weekbar]:text-[var(--ui-foreground)] '
  + '[&_.cal-weekbar_.cw-txt]:min-w-0 [&_.cal-weekbar_.cw-txt]:flex-1 '
  // ── 月历纸 ──
  + '[&_.calgrid]:block [&_.calgrid]:w-full [&_.calgrid]:overflow-hidden [&_.calgrid]:rounded-2xl [&_.calgrid]:border [&_.calgrid]:border-solid [&_.calgrid]:border-[color:var(--ui-border)] [&_.calgrid]:bg-[var(--ui-card)] [&_.calgrid]:gap-0 '
  + '[&_.caldow]:h-9 [&_.caldow]:py-0 [&_.caldow]:text-[12px] [&_.caldow]:font-semibold [&_.caldow]:leading-none [&_.caldow]:text-[var(--ui-muted-foreground)] '
  + '[&_.calcells]:grid [&_.calcells]:grid-cols-7 [&_.calcells]:gap-px [&_.calcells]:bg-[var(--ui-border)] '
  + '[&_.calcell]:flex [&_.calcell]:min-h-[100px] [&_.calcell]:min-w-0 [&_.calcell]:flex-col [&_.calcell]:gap-1 [&_.calcell]:overflow-hidden [&_.calcell]:rounded-none [&_.calcell]:border-0 [&_.calcell]:bg-[var(--ui-card)] [&_.calcell]:p-2 '
  + '[&_.calcell.past]:bg-[var(--ui-card)] '
  + '[&_.calcell.blank]:bg-[var(--ui-card)] '
  // ⚠ 今天格用纯卡面底（加极淡主色底会让格内 12px 的“+N 条”主色文字掉到 4.19 对比度，
  //   真 Electron 对比度守卫实测红）：今天的辨识靠实心日号圆 + 1px 主色内描边。
  + '[&_.calcell.today]:!bg-[var(--ui-card)] [&_.calcell.today]:shadow-[inset_0_0_0_1px_var(--ui-primary)] '
  + '[&_.calcell.dragover]:bg-[var(--ui-accent)] '
  + '[&_.calcell.cal-wk]:bg-[color-mix(in_srgb,var(--ui-primary)_3%,var(--ui-card))] '
  + '[&_.calcell.past.cal-wk]:bg-[color-mix(in_srgb,var(--ui-primary)_3%,var(--ui-card))] '
  // 日号：未来是主墨色、过去只压到次要墨色；今天交给旧规则的实心主色圆
  + '[&_.dnum]:mb-0 [&_.dnum]:inline-flex [&_.dnum]:h-[22px] [&_.dnum]:w-[22px] [&_.dnum]:items-center [&_.dnum]:justify-center [&_.dnum]:rounded-full [&_.dnum]:text-[12px] [&_.dnum]:font-semibold [&_.dnum]:leading-none [&_.dnum]:text-[var(--ui-foreground)] '
  // 事件药丸：28px 高、13px、彩点（.pd 的内联色沿用旧实现）
  + '[&_.cev]:mb-0 [&_.cev]:flex [&_.cev]:h-7 [&_.cev]:min-h-7 [&_.cev]:min-w-0 [&_.cev]:items-center [&_.cev]:gap-2 [&_.cev]:overflow-hidden [&_.cev]:whitespace-nowrap [&_.cev]:rounded-lg [&_.cev]:border [&_.cev]:border-solid [&_.cev]:border-[color:var(--ui-border)] [&_.cev]:bg-[var(--ui-card)] [&_.cev]:px-2 [&_.cev]:py-0 [&_.cev]:text-[13px] [&_.cev]:font-semibold [&_.cev]:leading-none [&_.cev]:text-[var(--ui-foreground)] [&_.cev]:cursor-pointer [&_.cev]:transition-[filter] '
  + '[&_.cev:hover]:brightness-[1.02] '
  + '[&_.cev.cev-todo]:bg-[var(--info-soft)] [&_.cev.cev-todo]:border-[color:var(--info-line)] '
  + '[&_.cev.cev-log]:bg-[color-mix(in_srgb,var(--ui-primary)_8%,var(--ui-card))] [&_.cev.cev-log]:border-[color:color-mix(in_srgb,var(--ui-primary)_28%,var(--ui-card))] '
  + '[&_.cev.prio-high]:bg-[color-mix(in_srgb,var(--ui-destructive)_8%,var(--ui-card))] [&_.cev.prio-high]:border-[color:color-mix(in_srgb,var(--ui-destructive)_28%,var(--ui-card))] '
  + '[&_.cev.prio-mid]:bg-[color-mix(in_srgb,var(--ui-warning)_10%,var(--ui-card))] [&_.cev.prio-mid]:border-[color:color-mix(in_srgb,var(--ui-warning)_30%,var(--ui-card))] '
  + '[&_.cev.prio-low]:bg-[color-mix(in_srgb,var(--ui-success)_10%,var(--ui-card))] [&_.cev.prio-low]:border-[color:color-mix(in_srgb,var(--ui-success)_30%,var(--ui-card))] '
  // 跨天：首尾只切一侧圆角，中间段贴合到格子边；中/尾段不重复印标题与彩点
  + '[&_.cev.span-start]:rounded-r-none [&_.cev.span-start]:border-r-0 [&_.cev.span-start]:-mr-2 [&_.cev.span-start]:pr-2 '
  + '[&_.cev.span-mid]:rounded-none [&_.cev.span-mid]:border-x-0 [&_.cev.span-mid]:-mx-2 '
  + '[&_.cev.span-end]:rounded-l-none [&_.cev.span-end]:border-l-0 [&_.cev.span-end]:-ml-2 [&_.cev.span-end]:pl-2 '
  + '[&_.cev.span-mid_.pd]:hidden [&_.cev.span-end_.pd]:hidden [&_.cev.span-mid_.t]:hidden [&_.cev.span-end_.t]:hidden '
  // ── 未排期底栏：旧 .cal-more 胶囊的影子全拿掉，变成安静的摘要按钮 ──
  + '[&_.calunsched]:mt-3 '
  + '[&_.cal-more]:inline-flex [&_.cal-more]:h-auto [&_.cal-more]:items-center [&_.cal-more]:gap-2 [&_.cal-more]:rounded-none [&_.cal-more]:border-0 [&_.cal-more]:bg-transparent [&_.cal-more]:p-0 [&_.cal-more]:text-[14px] [&_.cal-more]:font-semibold [&_.cal-more]:leading-none [&_.cal-more]:text-[var(--ui-foreground)] [&_.cal-more]:cursor-pointer [&_.cal-more]:transition-none '
  + '[&_.cal-more_b]:font-bold [&_.cal-more_b]:text-[var(--ui-foreground)] '
  + '[&_.cal-more:hover]:text-[var(--ui-foreground)] '
  + '[&_.cal-empty]:text-[13px] [&_.cal-empty]:text-[var(--ui-muted-foreground)] '
  // ── 焦点：新组件里的原生按钮 / 输入框都要看得见焦点环 ──
  + '[&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-[color:var(--ui-primary)] [&_button:focus-visible]:ring-offset-1 '
  + '[&_input:focus-visible]:outline-none [&_input:focus-visible]:ring-2 [&_input:focus-visible]:ring-[color:var(--ui-primary)]'
</script>

<template>
  <main id="board" v-bind="rest" :class="cn('calendar-view', shell, cls as any)">
    <div><slot /></div>
  </main>
</template>
