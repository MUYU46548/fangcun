<script setup lang="ts">
/**
 * 日志页 · 全组完成确认框（2026-12-23）
 *
 * 照抄待办页 TodoConfirmDialog 的应用内确认框（同一套 .overlay + Card + Button，
 * 不用原生 window.confirm）。只显示 useLogGroups 里挂着的待确认请求，
 * 确认与否交给 resolveLogGroupComplete()。
 */
import Button from './ui/Button.vue'
import Card from './ui/Card.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <div v-if="ctl.logGroupConfirm_" class="overlay" data-log-group-confirm @mousedown.self="ctl.resolveLogGroupComplete(false)">
    <Card
      id="log-group-confirm-modal"
      role="alertdialog"
      aria-modal="true"
      :aria-label="ctl.logGroupConfirm_.title"
      class="w-[min(440px,92vw)] !rounded-2xl !p-5"
    >
      <h3 class="!m-0 !text-[16px] !font-semibold !leading-[1.4] !text-[var(--ui-foreground)]">{{ ctl.logGroupConfirm_.title }}</h3>
      <p class="mt-2 whitespace-pre-wrap text-[13px] leading-[1.7] text-[var(--ui-muted-foreground)]">{{ ctl.logGroupConfirm_.message }}</p>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="md" @click="ctl.resolveLogGroupComplete(false)">取消</Button>
        <Button variant="primary" size="md" @click="ctl.resolveLogGroupComplete(true)">{{ ctl.logGroupConfirm_.confirmText }}</Button>
      </div>
    </Card>
  </div>
</template>
