<script setup lang="ts">
/**
 * UI 基座 · Tabs（2026-12-17 · 卡 1217 收尾）
 *
 * 规划页此前用 50 行手搓 CSS + 裸 <button>；现在页签只有这一套。
 * 保留 `on` 类与计数徽标（旧断言按 `[data-planning-tabs] button` 与 `button.on` 选），
 * 但样式与焦点态都在基座里，调用方只能传 items / modelValue。
 */
import { cn } from './cn'

export interface TabItem {
  id: string
  label: string
  count?: number
}

const props = defineProps<{
  items: TabItem[]
  modelValue: string
  itemClass?: string
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()
</script>

<template>
  <div class="mb-4 flex flex-wrap items-center gap-1 border-b border-[var(--ui-border)] pb-2" role="tablist">
    <button
      v-for="it in props.items"
      :key="it.id"
      type="button"
      role="tab"
      :aria-selected="props.modelValue === it.id"
      :class="
        cn(
          'inline-flex min-h-[32px] cursor-pointer items-center gap-1.5 rounded-[8px] border-0 bg-transparent px-3 py-1.5 font-[inherit] text-[13px] leading-none text-[var(--ui-muted-foreground)] transition-colors hover:bg-[var(--ui-accent)] hover:text-[var(--ui-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-primary)]',
          props.modelValue === it.id && 'on bg-[var(--ui-primary)] font-semibold text-[var(--ui-primary-foreground)] hover:bg-[var(--ui-primary)] hover:text-[var(--ui-primary-foreground)]',
          props.itemClass
        )
      "
      @click="emit('update:modelValue', it.id)"
    >
      {{ it.label }}
      <span
        v-if="it.count"
        :class="
          cn(
            'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11.5px] font-semibold leading-none tabular-nums',
            props.modelValue === it.id
              ? 'bg-[var(--ui-primary-foreground)] text-[var(--ui-primary)]'
              : 'bg-[var(--ui-accent)] text-[var(--ui-muted-foreground)]'
          )
        "
      >{{ it.count }}</span>
    </button>
  </div>
</template>
