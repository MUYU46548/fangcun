<!--
  花钱动作确认（2026-11-20 · 暮雨：「所有会调用外部agent产生真实费用的按钮…
  首次点击弹窗提示（可在设置中关闭，防止新手误触）」）

  **边界**：只讲清楚"这一步会花钱"并给取消出口；真正的调用/冷却/落卡仍在 App.vue。
  2026-12-14 起多一种形态：**重复派单确认**（`costAskForm.dup` 非空）——
  同一条日志已经派过（被 DSH 接单 / 还在队列里 / 回执读不到），再派必须问一句。
  那一种不显示“以后不再提示”（它不是费用提示，关掉费用提示也不该绕开它）。
  ⚠ 遮罩必须 `@mousedown.self`：弹窗里有 checkbox，拖选滑出遮罩不许误关。
  ⚠ 本组件的类名只复用全局 `.overlay/.hint/.chk/.acts`，不新增手搓按钮类
    （check-ui-freeze 会扫；新增 class 要登记理由，这里没必要）。
-->
<template>
  <div v-if="ctl.costAskForm" class="overlay" @mousedown.self="ctl.finishCostAsk(false)">
    <div id="cost-confirm-modal">
      <h3>{{ ctl.costAskForm.title }}</h3>
      <p class="hint">{{ ctl.costAskForm.detail }}</p>
      <div v-if="ctl.costAskForm.dup" class="hint" data-dup-log>
        本次要派的日志：<b>{{ ctl.costAskForm.dup.logTitle || '（无标题）' }}</b>
        （{{ ctl.costAskForm.dup.logId }}<template v-if="ctl.costAskForm.dup.project"> · 项目 {{ projectLabel(ctl.costAskForm.dup.project) }}</template>）
      </div>
      <!-- 重复派单的三种事实：已被接单 / 还在队列 / 读不到回执（读不到 ≠ 没派过） -->
      <div v-if="ctl.costAskForm.dup" class="hint hint-warn" data-dup-facts>
        <template v-if="ctl.costAskForm.dup.readError">
          读不到上次派出记录（{{ ctl.costAskForm.dup.error || '原因未知' }}）——
          无法判断是不是重复，继续前请自己确认。
        </template>
        <template v-else>
          这条日志已经派出过 <b>{{ ctl.costAskForm.dup.count }}</b> 次<template v-if="ctl.costAskForm.dup.lastAtText">，最近一次 {{ ctl.costAskForm.dup.lastAtText }}</template>。
          <template v-if="ctl.costAskForm.dup.status">那次现在：{{ ctl.costAskForm.dup.status }}。</template>
          <template v-if="ctl.costAskForm.dup.queued">另外，队列里还有一份没被取走的派单。</template>
        </template>
      </div>
      <div v-if="ctl.costAskForm.dup && ctl.costAskForm.dup.sessionId" class="hint" data-dup-session>
        会话 ID：<b>{{ ctl.costAskForm.dup.sessionId }}</b>（在 DSH 的会话列表里搜它，就能找到上次那一次）
      </div>
      <div v-if="ctl.costAskForm.dup && ctl.costAskForm.dup.conclusion" class="hint" data-dup-conclusion>
        上次结论：{{ ctl.costAskForm.dup.conclusion }}
      </div>
      <div v-if="!ctl.costAskForm.dup" class="hint hint-warn">
        <TriangleAlert :size="14" aria-hidden="true" /> 这会调用外部模型 / 开一个 DSH 会话，可能产生真实费用。方寸不预置端点、不代收费用；
        花销由你与模型服务方结算。
      </div>
      <!-- 2026-12-06（用户：「发送给 DSH 确认框看不到 DSH 设置 → 通用 → 权限默认档」）：
           这句话原来只写在 App.dispatchToDsh 的 detail 里，**日志页那条派单走的是另一个 detail**，
           于是用户在日志页永远看不到。放在这个组件里 = 所有花钱动作**共用一处**，
           以后再加派单入口也不可能漏（守卫 check-ui-copy 会钉这条字符串）。 -->
      <div v-if="!ctl.costAskForm.dup" class="hint hint-perm" data-cost-perm>
        <Lock :size="14" aria-hidden="true" /> 这一单的<b>操作权限</b>由 DSH 当前默认档决定，方寸读不到也不替它改：
        先到 DSH“设置 › 通用 › 权限默认档”确认是“工作区内修改”还是“完全权限”。
      </div>
      <label v-if="!ctl.costAskForm.dup" class="chk" title="关掉后可在 设置 › Agent ›“花钱动作前确认”重新打开">
        <input type="checkbox" v-model="ctl.costAskForm.noMore" />
        以后不再提示（可在设置里重新打开）
      </label>
      <div class="acts">
        <Button v-if="ctl.costAskForm.dup && ctl.costAskForm.dup.sessionId" variant="ghost" size="tool"
          title="复制上次那次会话的 ID —— 在 DSH 会话列表里搜它就能找到那次会话"
          data-dup-copy @click="ctl.copyDupSession()">复制会话 ID</Button>
        <Button v-if="ctl.costAskForm.dup && ctl.costAskForm.dup.sessionId" variant="ghost" size="tool"
          title="在资源管理器里指出这次会话的存档位置（只定位，不开会话）"
          data-dup-reveal @click="ctl.revealDupSession()">打开会话存档</Button>
        <Button variant="ghost" size="tool" @click="ctl.finishCostAsk(false)">取消</Button>
        <Button variant="primary" size="tool" @click="ctl.finishCostAsk(true)">{{ ctl.costAskForm.confirmText }}</Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Lock, TriangleAlert } from 'lucide-vue-next'
import Button from './ui/Button.vue'
import { projectLabel } from '../composables/useProjectNames'
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>
