<script setup lang="ts">
/**
 * UI 基座 · PageHeader（2026-12-17 · 卡 1217 收尾）
 *
 * 一页只出现一次：标题 + 一句说明 + 右侧动作。标题 20px / 说明 13px，正文不再手搓字号。
 * 只做版式，不接管动作 —— 按钮仍由调用方用共享 Button 放进默认 slot。
 */
defineProps<{
  title: string
  description?: string
}>()
</script>

<template>
  <header class="mb-4 flex flex-wrap items-start justify-between gap-3">
    <div class="min-w-0">
      <h1 class="m-0 font-[inherit] text-[20px] font-semibold leading-[1.35] text-[var(--ui-foreground)]">{{ title }}</h1>
      <p v-if="description" class="mb-0 mt-1 max-w-[760px] font-[inherit] text-[13px] leading-[1.65] text-[var(--ui-muted-foreground)]">{{ description }}</p>
    </div>
    <div class="flex flex-none items-center gap-2"><slot /></div>
  </header>
</template>
