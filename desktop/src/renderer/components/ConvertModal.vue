<!--
  日志 ⇄ 待办 转换确认（2026-11-02 · App.vue 后三刀第一刀「浮层」续）

  **边界**：只搬模板。状态与动作仍在 `useLogConvert`，父组件用 `convertCtl` 转接。
  ⚠ 遮罩用 `@mousedown.self`（不是 `@click.self`）—— 拖选文字滑出弹窗时不许被当成“点了遮罩”。
-->
<template>
  <div v-if="ctl.convAsk_" class="overlay" @mousedown.self="ctl.convAsk_ = null">
    <div id="conv-modal" role="dialog" aria-modal="true" :aria-label="ctl.convAsk_.kind === 'log2todo' ? '日志 → 待办' : '待办 → 日志'">
      <h3>{{ ctl.convAsk_.kind === 'log2todo' ? '日志 → 待办' : '待办 → 日志' }}</h3>
      <div class="conv-src">源：{{ ctl.convAsk_.kind === 'log2todo' ? '日志' : '待办' }}“{{ ctl.convAsk_.src.title || ctl.convAsk_.src.id }}”</div>
      <div class="hint">会新建一条{{ ctl.convAsk_.kind === 'log2todo'
        ? '待办：标题取日志“下一步”的第一条（没有时改用日志标题），正文和下一步一起带过去，项目与优先级沿用源日志。同一条日志限转一次。'
        : '日志，保留标题、项目、优先级等字段，到期日期写入正文首行。同一条待办限转一次。' }}</div>
      <label class="conv-opt">
        <input type="checkbox" v-model="ctl.convAsk_.archive" />
        <span>{{ ctl.convAsk_.kind === 'log2todo' ? '将源日志归档' : '将源标记为“已转出”' }}
          <i>{{ ctl.convAsk_.kind === 'log2todo'
            ? '源日志会移到“已归档”分区，不再重复显示在列表里，随时可以找回。'
            : '源待办会移到页面底部的“已转出”区域，随时可以展开查看或撤销。' }}</i></span>
      </label>
      <div class="hint conv-default">不勾选时，源保持不变，两边都能看到。</div>
      <div class="acts">
        <Button variant="ghost" size="md" @click="ctl.convAsk_ = null">取消</Button>
        <Button variant="primary" size="md" @click="ctl.runConvert">转换</Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from './ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点：convertCtl 的键必须与 App.vue 里同名控制器一致 */
const convertCtl = ctl
</script>
