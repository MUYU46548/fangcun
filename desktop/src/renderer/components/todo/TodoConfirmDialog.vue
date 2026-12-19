<script setup lang="ts">
/**
 * 待办页 · 应用内确认框（2026-12-19 返工）
 *
 * 替代删除 / 批量删除 / 放弃未保存修改 / 跳过重复导入时的原生 window.confirm：
 * 原生框像另一个软件，与全站的 `.overlay` + Card + Button 弹窗不是一套。
 * 只显示 controller 里挂着的待确认动作，执行与否交给 `resolveTodoConfirm()`。
 */
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <div class="overlay" data-todo-confirm @mousedown.self="ctl.resolveTodoConfirm(false)">
    <Card
      id="todo-confirm-modal"
      role="alertdialog"
      aria-modal="true"
      :aria-label="ctl.todoConfirm_.title"
      class="w-[min(440px,92vw)] !rounded-2xl !p-5"
    >
      <h3 class="!m-0 !text-[16px] !font-semibold !leading-[1.4] !text-[var(--ui-foreground)]">{{ ctl.todoConfirm_.title }}</h3>
      <p class="mt-2 whitespace-pre-wrap text-[13px] leading-[1.7] text-[var(--ui-muted-foreground)]">{{ ctl.todoConfirm_.message }}</p>
      <div class="mt-4 flex justify-end gap-2">
        <Button variant="ghost" size="md" @click="ctl.resolveTodoConfirm(false)">{{ ctl.todoConfirm_.cancelText || '取消' }}</Button>
        <Button
          :variant="ctl.todoConfirm_.tone === 'danger' ? 'danger' : 'primary'"
          size="md"
          @click="ctl.resolveTodoConfirm(true)"
        >{{ ctl.todoConfirm_.confirmText }}</Button>
      </div>
    </Card>
  </div>
</template>
