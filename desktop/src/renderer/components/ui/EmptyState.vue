<script setup lang="ts">
/**
 * UI 基座 · EmptyState（2026-12-17 · 卡 1217 收尾）
 *
 * 空态不是一句 12px 的灰字，也不是“0”：标题说清缺什么、正文说清去哪补，
 * 需要动作时给一个按钮槽。缺数据时调用方应说“读不到”，不要伪造 0。
 */
</script>

<template>
  <div class="flex flex-col items-start gap-1 rounded-[10px] border border-dashed border-[var(--ui-border)] bg-[var(--ui-muted)] px-4 py-5">
    <div class="text-[13px] font-semibold text-[var(--ui-foreground)]"><slot name="title" /></div>
    <div v-if="$slots.default" class="text-[13px] leading-[1.6] text-[var(--ui-muted-foreground)]"><slot /></div>
    <div v-if="$slots.actions" class="mt-2 flex flex-wrap items-center gap-2"><slot name="actions" /></div>
  </div>
</template>
