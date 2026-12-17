<script setup lang="ts">
/**
 * UI 基座 · Callout（2026-12-17 · 卡 1217 收尾）
 *
 * 一条要人注意的东西：下一步 / 警告 / 错误。左侧 3px 语义色 + 一档浅底，
 * 标题 14px、正文 13px，动作区固定右侧。调用方只选 tone，不再各写一套边框底色。
 */
import { cn } from './cn'

const props = defineProps<{
  tone?: 'primary' | 'info' | 'warning' | 'danger' | 'success'
  eyebrow?: string
}>()

const toneBorder = {
  primary: 'border-[var(--ui-primary)]',
  info: 'border-[var(--ui-border)]',
  warning: 'border-[var(--ui-warning)]',
  danger: 'border-[var(--ui-destructive)]',
  success: 'border-[var(--ui-success)]',
} as const

const toneAccent = {
  primary: 'text-[var(--ui-primary)]',
  info: 'text-[var(--ui-muted-foreground)]',
  warning: 'text-[var(--ui-warning)]',
  danger: 'text-[var(--ui-destructive)]',
  success: 'text-[var(--ui-success)]',
} as const
</script>

<template>
  <aside
    :class="
      cn(
        'flex flex-wrap items-start gap-3 rounded-[10px] border border-l-[3px] bg-[var(--ui-card)] px-4 py-3',
        toneBorder[props.tone || 'info']
      )
    "
  >
    <div class="min-w-0 flex-1">
      <div v-if="props.eyebrow" :class="cn('mb-1 text-[12px] font-semibold leading-none', toneAccent[props.tone || 'info'])">{{ props.eyebrow }}</div>
      <div v-if="$slots.title" class="text-[14px] font-semibold leading-[1.5] text-[var(--ui-foreground)]"><slot name="title" /></div>
      <div v-if="$slots.default" class="mt-1 text-[13px] leading-[1.6] text-[var(--ui-muted-foreground)]"><slot /></div>
    </div>
    <div v-if="$slots.actions" class="flex flex-none items-center gap-2"><slot name="actions" /></div>
  </aside>
</template>
