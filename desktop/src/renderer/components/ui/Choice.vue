<script setup lang="ts">
/**
 * UI 基座 · Choice（2026-12-17 · 卡 1217 收尾）
 *
 * 单选题的一个选项行（字母键 + 选项标题 + 代价说明）。规划页内联答题和问卷弹窗共用；
 * 选中态只走 --ui-primary，禁用态保持可读。根就是 <button>，data-* 透传（旧断言按 data-q-opt 点它）。
 */
import { cn } from './cn'

const props = defineProps<{
  k: string
  title: string
  desc?: string
  selected?: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ (e: 'select'): void }>()
</script>

<template>
  <button
    type="button"
    :disabled="props.disabled"
    :aria-pressed="!!props.selected"
    :class="
      cn(
        'flex cursor-pointer items-start gap-2 rounded-[8px] border border-[var(--ui-border)] bg-[var(--ui-card)] px-3 py-2 text-left font-[inherit] text-[var(--ui-foreground)] transition-colors hover:bg-[var(--ui-accent)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-primary)] disabled:cursor-default disabled:opacity-80 disabled:hover:bg-[var(--ui-card)]',
        props.selected && 'on border-[var(--ui-primary)] ring-1 ring-inset ring-[var(--ui-primary)]'
      )
    "
    @click="emit('select')"
  >
    <span class="flex h-5 w-5 flex-none items-center justify-center rounded-[4px] bg-[var(--ui-accent)] text-[12px] font-bold">{{ props.k }}</span>
    <span class="flex min-w-0 flex-col gap-1">
      <span class="text-[13px] leading-[1.5]">{{ props.title }}</span>
      <span v-if="props.desc" class="text-[13px] leading-[1.5] text-[var(--ui-muted-foreground)]">{{ props.desc }}</span>
    </span>
  </button>
</template>
