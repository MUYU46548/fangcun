<script setup lang="ts">
/**
 * 待办页 · 页面壳（2026-12-19 · 待办页 UI 基座重做）
 *
 * 照看板样板的做法：页面结构、文案和 DOM 钩子（.todos-header / .todo-item / .todos-stats…）
 * 都留在原处；样式统一从这一层用 Tailwind utilities 落到既有结构上，不改行为、不改数据。
 * 只做三件在旧页面上明显的事：内容收在一条可读的宽度里、标题行有明确层级、
 * 统计与说明退到次要层级；行与弹窗的细节在各自页面组件里。
 */
import { useAttrs } from 'vue'
import { cn } from '../ui/cn'

defineOptions({ inheritAttrs: false })
const attrs = useAttrs()
const { class: cls, ...rest } = attrs

const shell =
  // 内容宽度：1440 下不再从屏幕最左贴到最右；900 下仍是整宽
  '[&>div]:mx-auto [&>div]:flex [&>div]:min-h-0 [&>div]:w-full [&>div]:max-w-[1120px] [&>div]:flex-1 [&>div]:flex-col '
  // 列表行间距（旧 6px → 8px）
  + '[&_.todos-list]:gap-2 '
  // 统计行与说明：退到 12px 次要文字
  + '[&_.todos-stats]:mb-2 [&_.todos-stats]:mt-0 [&_.todos-stats]:flex [&_.todos-stats]:flex-wrap [&_.todos-stats]:items-center [&_.todos-stats]:gap-2 [&_.todos-stats]:text-[12px] [&_.todos-stats]:leading-none [&_.todos-stats]:text-[var(--ui-muted-foreground)] '
  + '[&_.todos-note]:mb-3 [&_.todos-note]:text-[13px] [&_.todos-note]:leading-[1.7] [&_.todos-note]:text-[var(--ui-muted-foreground)] '
  // 折叠已转出的提示：同一档次要文字
  + '[&_.todos-converted-fold]:mt-3 [&_.todos-converted-fold]:flex [&_.todos-converted-fold]:flex-wrap [&_.todos-converted-fold]:items-center [&_.todos-converted-fold]:gap-2 '
  + '[&_.todos-converted-fold_.hint]:text-[12px] [&_.todos-converted-fold_.hint]:text-[var(--ui-muted-foreground)] '
  // 键盘焦点：基座 Button / 原生 select 都看得见焦点环
  + '[&_button:focus-visible]:ring-2 [&_button:focus-visible]:ring-[color:var(--ui-primary)] [&_button:focus-visible]:ring-offset-1 '
  + '[&_select:focus-visible]:ring-2 [&_select:focus-visible]:ring-[color:var(--ui-primary)] '
  + '[&_input:focus-visible]:ring-2 [&_input:focus-visible]:ring-[color:var(--ui-primary)] '
  + '[&_textarea:focus-visible]:ring-2 [&_textarea:focus-visible]:ring-[color:var(--ui-primary)]'
</script>

<template>
  <main id="board" v-bind="rest" :class="cn(shell, cls as any)">
    <div><slot /></div>
  </main>
</template>
