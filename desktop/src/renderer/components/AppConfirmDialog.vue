<script setup lang="ts">
/**
 * 全站共享的应用内确认框（2026-12-23 · 卡 b2991aea）。
 * 照抄待办页 TodoConfirmDialog / 日志全组确认框的同一套 .overlay + Card + Button；
 * 状态在 appConfirm.ts 单例里，App.vue 常驻挂这一个即可。
 */
import Button from './ui/Button.vue'
import Card from './ui/Card.vue'
import { appConfirm_, resolveAppConfirm } from '../appConfirm'
</script>

<template>
  <div v-if="appConfirm_" class="overlay" data-app-confirm @mousedown.self="resolveAppConfirm(false)">
    <Card
      id="app-confirm-modal"
      role="alertdialog"
      aria-modal="true"
      :aria-label="appConfirm_.title"
      class="w-[min(440px,92vw)] !rounded-2xl !p-5"
    >
      <h3 class="!m-0 !text-[16px] !font-semibold !leading-[1.4] !text-[var(--ui-foreground)]">{{ appConfirm_.title }}</h3>
      <p class="mt-2 whitespace-pre-wrap text-[13px] leading-[1.7] text-[var(--ui-muted-foreground)]">{{ appConfirm_.message }}</p>
      <div class="mt-4 flex justify-end gap-2">
        <Button data-confirm-cancel variant="ghost" size="md" @click="resolveAppConfirm(false)">{{ appConfirm_.cancelText }}</Button>
        <Button
          data-confirm-ok
          :variant="appConfirm_.tone === 'danger' ? 'danger' : 'primary'"
          size="md"
          @click="resolveAppConfirm(true)"
        >{{ appConfirm_.confirmText }}</Button>
      </div>
    </Card>
  </div>
</template>
