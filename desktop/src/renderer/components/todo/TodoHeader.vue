<script setup lang="ts">
import { ListChecks } from 'lucide-vue-next'
/**
 * 待办页 · 标题与工具行（2026-12-19 · 待办页 UI 基座重做）
 *
 * 控件仍是同一组、同一个 v-model、同一批文案；只把工具栏收成一张安静的卡面，
 * 主行动“＋ 新建待办”用 primary，其余是 ghost / 原生 select（基座没有 Select，不另造）。
 * 保留 .todos-header / .todos-ctrls / .todo-new / .batch-mode-btn / .todo-filter 钩子。
 */
import Button from '../ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>

<template>
  <header class="todos-header mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ui-border)] bg-[var(--ui-card)] px-4 py-3">
    <h3 class="!m-0 !text-[20px] !font-semibold !leading-[1.35] !text-[var(--ui-foreground)]">待办</h3>
    <div class="todos-ctrls flex min-w-0 flex-wrap items-center gap-2">
      <Button class="todo-new gap-1.5" variant="primary" size="tool" title="新建待办（可填项目、优先级、到期日）；也可以把 txt / md 文件拖进来" @click="ctl.openTodoCreator()">
        <svg class="h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
          <path d="M8 2.5v11M2.5 8h11" />
        </svg>
        <span>新建待办</span>
      </Button>
      <select v-model="ctl.todoProjectFilter" class="todo-filter h-8 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-card)] px-2.5 font-[inherit] text-[12px] text-[var(--ui-foreground)] transition-colors hover:border-[var(--ui-ring)]" title="按项目筛选（只影响显示）">
        <option value="__all__">全部项目</option>
        <option value="__none__">（不归属任何项目）</option>
        <option v-for="p in ctl.projects" :key="p.id" :value="p.id">{{ p.name || p.id }}</option>
      </select>
      <select v-model="ctl.todoFilter" class="todo-filter h-8 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-card)] px-2.5 font-[inherit] text-[12px] text-[var(--ui-foreground)] transition-colors hover:border-[var(--ui-ring)]" title="按完成状态筛选">
        <option value="all">全部状态</option>
        <option value="active">未完成</option>
        <option value="done">已完成</option>
      </select>
      <select v-model="ctl.todoPriorityFilter" class="todo-filter h-8 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-card)] px-2.5 font-[inherit] text-[12px] text-[var(--ui-foreground)] transition-colors hover:border-[var(--ui-ring)]" title="按优先级筛选">
        <option value="all">全部优先级</option>
        <option value="高">高</option>
        <option value="中">中</option>
        <option value="低">低</option>
      </select>
      <select v-model="ctl.todoSort" class="todo-filter h-8 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-card)] px-2.5 font-[inherit] text-[12px] text-[var(--ui-foreground)] transition-colors hover:border-[var(--ui-ring)]" title="排序方式">
        <option value="default">默认排序（未完成优先，再按优先级）</option>
        <option value="due">到期日近的在前</option>
        <option value="created">最新创建在前</option>
        <option value="priority">优先级从高到低</option>
        <option value="updated">最近更新在前</option>
      </select>
      <Button class="batch-mode-btn" variant="ghost" size="tool" :class="{ active: ctl.todoBatchMode }" @click="ctl.toggleTodoBatchMode"
        title="开启批量选择，点击卡片即勾选/取消">
        <span v-if="!ctl.todoBatchMode"><ListChecks :size="14" aria-hidden="true" /> 多选</span>
        <span v-else><ListChecks :size="14" aria-hidden="true" /> <i style="color:#fff">{{ ctl.selectedTodoBatch.length || 0 }}</i></span>
      </Button>
    </div>
  </header>
</template>
