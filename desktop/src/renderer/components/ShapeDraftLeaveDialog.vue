<!--
  筹划草稿离开提醒（2026-12-25 · 筹划 sh-20261223-20lqur）。

  离开筹划页时还有没发出的草稿：留下 / 发送 / 放弃。
  草稿已经先存进本机存储，所以“放弃”是明确丢弃，不是关掉弹窗。
-->
<template>
  <div v-if="shapeDraftLeave" class="overlay" data-shape-draft-leave @mousedown.self="choose('cancel')">
    <div class="sdl-box" role="alertdialog" aria-modal="true" aria-labelledby="shape-draft-leave-title">
      <h3 id="shape-draft-leave-title" class="sdl-title">筹划输入框里还有没发出的草稿</h3>
      <p class="sdl-copy">
        草稿已经先存在本机，不会丢。现在离开：留下（下次回来还在）、发送，还是放弃这份草稿？
      </p>
      <p class="sdl-preview">{{ preview }}</p>
      <div class="sdl-acts">
        <Button variant="ghost" size="tool" data-shape-draft-stay @click="choose('keep')">留下</Button>
        <Button variant="ghost" size="tool" data-shape-draft-discard @click="choose('discard')">放弃草稿</Button>
        <Button variant="primary" size="tool" data-shape-draft-send @click="choose('send')">发送</Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Button from './ui/Button.vue'
import { shapeDraft, shapeDraftLeave, resolveShapeDraftLeave } from '../composables/shapeDraft'

const preview = computed(() => {
  const t = String(shapeDraft.text || '').replace(/\s+/g, ' ').trim()
  return t.length > 80 ? t.slice(0, 80) + '…' : t
})
function choose(choice: 'keep' | 'send' | 'discard' | 'cancel'): void {
  resolveShapeDraftLeave(choice)
}
</script>

<style scoped>
.sdl-box {
  width: min(460px, 92vw);
  box-sizing: border-box;
  padding: 20px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
  color: var(--ui-foreground);
}

.sdl-title {
  margin: 0 0 8px;
  color: var(--ui-foreground);
  font-size: 16px;
  font-weight: 700;
  line-height: 1.4;
}

.sdl-copy {
  margin: 0 0 10px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.7;
}

.sdl-preview {
  margin: 0 0 14px;
  padding: 8px 10px;
  border-left: 3px solid var(--accent-soft, var(--ui-border));
  background: var(--tint-3);
  color: var(--ui-foreground);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
}

.sdl-acts {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
</style>
