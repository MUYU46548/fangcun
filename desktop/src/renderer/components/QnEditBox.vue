<script setup lang="ts">
/**
 * 问卷的“改一句 / 反问 / 作废”输入框（2026-12-14 · 卡 22149a16 拆组件第四刀·上半）
 *
 * 为什么它要单独成组件：textarea 的初值靠 `el.value = seed` 直接写 DOM（2026-11-26 的
 * 卡顿修复就是**不许**把它做成每键改 ref 的受控框）。这个 DOM 引用跟着盒子走 ——
 * 盒子在哪儿、填充逻辑就在哪儿，父组件不再需要 `editOneEl/editAllEl/fillEditArea`。
 *
 * 输入只往上抛 `input` 事件（父组件照旧 350ms 防抖落盘），本组件不持有答案。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import Button from './ui/Button.vue'

const props = withDefaults(defineProps<{
  kind: 'askback' | 'amend' | 'void'
  /** 打开时的初值（父组件在 startEdit/startVoid 里写好） */
  seed: string
  rows?: number
  confirmLabel?: string
}>(), { rows: 3, confirmLabel: '确定' })

const emit = defineEmits<{
  (e: 'input', text: string): void
  (e: 'confirm'): void
  (e: 'cancel'): void
}>()

const el = ref<HTMLTextAreaElement | null>(null)
function fill(): void {
  if (el.value) el.value = props.seed
}
onMounted(() => nextTick(fill))
// 同一实例切换题目/模式时 seed 会变；变一次填一次，但输入过程中 seed 不动，不会被清空。
watch(() => props.seed, () => nextTick(fill))

function onInput(ev: Event): void {
  emit('input', (ev.target as HTMLTextAreaElement).value)
}

const hint = computed(() => {
  if (props.kind === 'askback') return '这题问错了 —— 说一句真正该问的（会回给 agent 重写这一题；留空 = 否决）'
  if (props.kind === 'void') return '作废这一项：当时答得对、现在不作数了。必须写原因（三个月后只有这句话能解释）'
  return '选项都不对？补一句（会原样落进 decision-log）'
})
</script>

<template>
  <div class="qn-edit" :class="{ ask: kind === 'askback' }">
    <div class="qe-hint">{{ hint }}</div>
    <textarea ref="el" :rows="rows" @input="onInput"></textarea>
    <div class="qe-row">
      <Button variant="ghost" size="tool" @click="emit('cancel')">取消</Button>
      <Button variant="primary" size="tool" class="pri" @click="emit('confirm')">{{ confirmLabel }}</Button>
    </div>
  </div>
</template>

<style scoped>
/* 2026-12-14：从 QuestionnaireModal.vue 原样搬来 —— 数值逐字照抄。 */
.qn-edit { margin-top: 9px; border: 1px solid var(--accent-soft); background: var(--tint); border-radius: 10px; padding: 9px 10px; }
.qn-edit.ask { border-color:var(--warning-line); background:var(--warning-soft); }
.qe-hint { font-size: 12px; color: var(--muted); margin-bottom: 6px; line-height: 1.7; }
.qn-edit.ask .qe-hint { color: var(--warning); }
.qn-edit textarea { width: 100%; border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px; font: inherit; font-size: 14px; color: var(--ink); background: var(--card); outline: none; resize: vertical; }
.qe-row { display: flex; gap: 7px; justify-content: flex-end; margin-top: 7px; }
.qe-row button { font-size: 12px; }
</style>
