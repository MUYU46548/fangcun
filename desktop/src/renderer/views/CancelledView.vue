<!--
  已取消（2026-11-27 · 暮雨：「在好好的整块平面旁边突然冒出来一块有没有毛病？哪怕单独开一个页面呢？」）

  设计口径：
  · 看板**永远只有**未结状态那几列，不再往旁边挤一列「已取消」；
  · 2026-11-28 改判（暮雨：「这玩意本来就是看板的子页面，早就应该到看板里呆着了」）：
    它不是顶栏页签，是**看板页头 `.board-subnav` 里的子页**（看板 | 已取消 N）；
  · 它既不是完成也不是驳回：点「还原到待办」就走 unarchiveTask（文件不删、留痕）。
-->
<template>
  <main id="board" class="cancelled-view">
    <div class="cancel-inner">
      <div class="cancel-head">
        <h3>已取消</h3>
        <span class="cancel-count">{{ items.length }} 张</span>
        <span class="cancel-note">已取消不是完成，也不是驳回：这些卡随时可以还原回「待办」。</span>
      </div>

      <div v-if="!items.length" class="empty-state">
        <div class="empty-icon"><Ban :size="24" aria-hidden="true" /></div>
        <div class="empty-text">没有已取消的卡</div>
      </div>

      <div v-else class="cancel-list">
        <div v-for="t in items" :key="t.id" class="cancel-item">
          <div class="cancel-main">
            <div class="cancel-line1">
              <span class="cancel-title">{{ t.title || '(无标题)' }}</span>
              <span v-if="t.priority" class="cancel-pri">{{ t.priority }}</span>
            </div>
            <div class="cancel-line2">
              <span v-if="t.project" class="cancel-proj">{{ projectNameOf(t.project) }}</span>
              <span v-if="t.updated" class="cancel-updated">更新 {{ t.updated }}</span>
              <span class="cancel-id">{{ t.id }}</span>
            </div>
          </div>
          <div class="cancel-acts">
            <Button size="tool" variant="ghost" @click="$emit('open', t)">打开</Button>
            <Button size="tool" variant="primary" @click="$emit('restore', t)">还原到待办</Button>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Ban } from 'lucide-vue-next'
import Button from '../components/ui/Button.vue'
import { CANCEL_STATUS } from '../../shared/cancelColumn'

const props = defineProps<{
  tasks: any[]
  projectNameOf: (id: string) => string
}>()

defineEmits<{
  (e: 'open', t: any): void
  (e: 'restore', t: any): void
}>()

const items = computed(() =>
  (props.tasks || []).filter((t) => t && String(t.status) === CANCEL_STATUS),
)
</script>
