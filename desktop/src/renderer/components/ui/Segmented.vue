<script setup lang="ts">
/**
 * UI 基座 · Segmented（2026-12-17 · 卡 1217 收尾）
 *
 * 页内筛选（例如任务表的“全部 / 进行中 / 待办”）。比一排白框按钮安静一档，
 * 仍保留 `on` 类与 itemClass 钩子，旧断言不用改选择器。
 */
import { cn } from './cn'

export interface SegmentItem {
  id: string
  label: string
  count?: number
}

const props = defineProps<{
  items: SegmentItem[]
  modelValue: string
  itemClass?: string
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()
</script>

<template>
  <div class="inline-flex flex-wrap items-center gap-1 rounded-[8px] border border-[var(--ui-border)] bg-[var(--ui-muted)] p-1">
    <button
      v-for="it in props.items"
      :key="it.id"
      type="button"
      :aria-pressed="props.modelValue === it.id"
      :class="
        cn(
          'inline-flex min-h-[28px] cursor-pointer items-center gap-1 rounded-[6px] border-0 bg-transparent px-2.5 font-[inherit] text-[12.5px] leading-none text-[var(--ui-muted-foreground)] transition-colors hover:text-[var(--ui-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ui-primary)]',
          props.modelValue === it.id && 'on ui-elev-1 bg-[var(--ui-card)] font-semibold text-[var(--ui-foreground)]',
          props.itemClass
        )
      "
      @click="emit('update:modelValue', it.id)"
    >
      {{ it.label }}
      <span v-if="it.count" class="tabular-nums">{{ it.count }}</span>
    </button>
  </div>
</template>
