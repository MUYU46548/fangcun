<!--
  审批 / 验收 / 直接驳回 的裁决弹窗（2026-11-02 · App.vue 后三刀第一刀「浮层」续）

  **边界**：只搬模板。reviewModal / 理由 / “驳回之后”选项 / 两个动作仍在 App.vue，
  父组件用 `reviewCtl` 转接 —— 状态只有一份。
-->
<template>
  <div id="review-overlay" class="overlay" v-if="ctl.reviewModal" @mousedown.self="ctl.reviewModal = null">
    <div id="review-modal">
      <h3 v-if="ctl.reviewModal.kind === 'approval'"><Scale :size="16" aria-hidden="true" /> 审批裁决（批准转为待办 / 驳回）</h3>
      <h3 v-else-if="ctl.reviewModal.kind === 'direct'"><Undo2 :size="16" aria-hidden="true" /> 驳回任务</h3>
      <h3 v-else><CircleCheck :size="16" aria-hidden="true" /> 验收裁决</h3>
      <div class="review-info">
        <div class="review-task-title">{{ ctl.reviewModal.title }}</div>
        <div class="review-task-id">{{ ctl.reviewModal.id }}</div>
      </div>
      <label>{{ ctl.reviewModal.kind === 'direct'
        ? '驳回理由（可选 —— 写不清就点下面一个常用理由，或直接留空）'
        : '裁决意见（可选；驳回后仍会常驻在卡上，随时能改）' }}</label>
      <div class="review-presets">
        <Button v-for="p in ctl.reviewPresets" :key="p" type="button" class="rp" variant="ghost" size="tool"
          :class="{ on: ctl.reviewReason === p }" @click="ctl.reviewReason = ctl.reviewReason === p ? '' : p">{{ p }}</Button>
      </div>
      <textarea v-model="ctl.reviewReason" class="review-reason"
        :placeholder="ctl.reviewModal.kind === 'approval'
          ? '批准：为什么可以转正；驳回：缺什么、要改成什么样'
          : '驳回：哪里不行、要改什么；通过：验收依据 / 遗留事项'"></textarea>
      <div class="acts">
        <Button variant="ghost" size="tool" @click="ctl.reviewModal = null">取消</Button>
        <Button variant="danger" size="tool" class="danger" @click="ctl.rejectTask"><Undo2 :size="14" aria-hidden="true" /> 驳回</Button>
        <Button v-if="ctl.reviewModal.kind !== 'direct'" variant="success" size="tool" class="ok" @click="ctl.acceptTask"><CircleCheck :size="14" aria-hidden="true" />{{ ctl.reviewModal.kind === 'approval' ? '批准转正为待办' : '通过' }}</Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { CircleCheck, Scale, Undo2 } from 'lucide-vue-next'
import Button from './ui/Button.vue'
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点 */
const reviewCtl = ctl
</script>
