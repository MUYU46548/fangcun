<script setup lang="ts">
/**
 * 问卷卷胶囊（2026-12-17 · 卡 1217 收尾）
 *
 * 规划页问卷页签的卷切换；拼上“已批准 / 已作废 / 已答数”状态。
 * 从 PlanningView 的手搓 .plp-deck 收进来，状态色仍走 --ui-* 令牌。
 */
import { cn } from './ui/cn'

const props = defineProps<{
  label: string
  state: 'approved' | 'void' | 'open'
  stateText: string
  active?: boolean
}>()
const emit = defineEmits<{ (e: 'pick'): void }>()
</script>

<template>
  <button
    type="button"
    class="deck-chip"
    :aria-pressed="!!props.active"
    :class="
      cn(
        'inline-flex min-h-[30px] max-w-[320px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--ui-border)] bg-[var(--ui-card)] px-2 py-1 font-[inherit] text-[13px] text-[var(--ui-foreground)] transition-colors hover:bg-[var(--ui-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ui-primary)]',
        props.active && 'on border-[var(--ui-primary)] ring-1 ring-inset ring-[var(--ui-primary)]'
      )
    "
    @click="emit('pick')"
  >
    <span class="truncate">{{ props.label }}</span>
    <span
      :class="
        cn(
          'flex-none rounded-full px-1.5 text-[12px] leading-[1.4]',
          props.state === 'approved'
            ? 'bg-[var(--ui-success)] text-[var(--ui-success-foreground)]'
            : props.state === 'void'
              ? 'bg-[var(--ui-destructive)] text-[var(--ui-destructive-foreground)]'
              : 'bg-[var(--ui-accent)] text-[var(--ui-muted-foreground)]'
        )
      "
    >{{ props.stateText }}</span>
  </button>
</template>
