<script setup lang="ts">
/**
 * 待办页 · 批量操作栏（2026-12-19 · 待办页 UI 基座重做）
 *
 * 位置与形态沿用既有悬浮栏（.batch-bar 贴在底部），只把“批量删除”从裸
 * <button class="danger"> 换成 danger 基座；按钮文字与语义一字不改。
 */
import Button from '../ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <div class="batch-bar">
    <span class="batch-count">已选 {{ ctl.selectedTodoBatch.length }}</span>
    <Button variant="ghost" size="tool" @click="ctl.toggleSelectAllTodos">{{ ctl.selectedTodoBatch.length === ctl.filteredTodos.length ? '取消全选' : '全选' }}</Button>
    <Button variant="ghost" size="tool" title="批量标为已完成" @click="ctl.executeBatchTodoDone(true)">批量完成</Button>
    <Button variant="ghost" size="tool" title="批量标为未完成（勾错了批量改回来）" @click="ctl.executeBatchTodoDone(false)">取消完成</Button>
    <Button variant="danger" size="tool" title="批量删除（会二次确认，不可恢复）" @click="ctl.executeBatchTodoDelete">批量删除</Button>
    <Button variant="ghost" size="tool" title="退出多选模式并清空选择" @click="ctl.exitTodoBatch">取消</Button>
  </div>
</template>
