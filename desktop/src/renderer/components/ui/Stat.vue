<script setup lang="ts">
/**
 * UI 基座 · Stat（2026-12-17 · 卡 1217 收尾）
 *
 * 一个数 + 一句标签 + 可选说明。数字走 tabular-nums，语义色只走 --ui-success / --ui-destructive。
 * valueAttrs 让调用方把 data-* / is-bad 类挂到**数字本身**（旧断言按数字节点取 textContent）。
 */
import { cn } from './cn'

const props = defineProps<{
  value: string | number
  label: string
  hint?: string
  tone?: 'default' | 'good' | 'bad'
  size?: 'md' | 'lg'
  valueAttrs?: Record<string, any>
}>()
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1">
    <span
      :class="
        cn(
          'font-semibold leading-[1.15] tabular-nums text-[var(--ui-foreground)]',
          props.size === 'lg' ? 'text-[26px]' : 'text-[22px]',
          props.tone === 'good' && 'text-[var(--ui-success)]',
          props.tone === 'bad' && 'text-[var(--ui-destructive)]'
        )
      "
      v-bind="props.valueAttrs"
    >{{ props.value }}</span>
    <span class="text-[12px] leading-[1.4] text-[var(--ui-muted-foreground)]">{{ props.label }}</span>
    <span v-if="props.hint" class="text-[12px] leading-[1.5] text-[var(--ui-muted-foreground)]">{{ props.hint }}</span>
  </div>
</template>
