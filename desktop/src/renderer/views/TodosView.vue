<!--
  待办视图（2026-12-19 · 待办页 UI 基座重做；原 2026-10-23 拆分第 1 批第 10 块）

  **组件边界**：只“显示 + 收集意图”，一个副作用都不留在这里。
  父组件把 `useTodos()` 的返回值、项目列表、以及五个既有能力
  （右键菜单 / 撤销已转出 / 转日志确认 / 指派日期 / 拖入导入 / 拖拽高亮）
  打包成一个 reactive 对象，作为唯一 prop `ctl` 传进来。

  ⚠ 用单个 reactive prop、而不是 40 个 props：
    · `useTodos()` 返回的是一堆 ref，直接当 prop 传进子组件时模板不会自动解包；
      父组件用 `reactive()` 包一层，属性访问即解包，子组件里写 `ctl.todoFilter` 就是值。
  ⚠ `<main id="board" class="todos-view">` 这层壳必须在根上（由 TodosShell 渲染）：
    视图互斥与几何断言（`#board.todos-view`）都按它选。
  ⚠ 这里不许写 Tailwind 工具类：content 只扫 `components/`；所有 utilities 放在
    `components/todo/*` 里（不能叫 components/todos：根 .gitignore 的 `todos/` 会把整目录忽略）。
-->
<template>
  <TodosShell class="todos-view"
    :class="{ 'drop-target': ctl.todoDragOver }"
    @dragenter.prevent="ctl.dragEnter('todo')"
    @dragover.prevent="ctl.dragPulse()"
    @dragleave="ctl.dragLeave('todo')"
    @drop="ctl.onTodoDrop"
  >
    <TodoHeader :ctl="ctl" />
    <TodoBatchBar v-if="ctl.todoBatchMode" :ctl="ctl" />

    <div class="todos-stats">
      共 {{ ctl.todos.length }} 条 · 未完成 {{ ctl.todoStats.active }} · 已完成 {{ ctl.todos.length - ctl.todoStats.active }}
      <span v-if="ctl.todoStats.overdue" class="todos-overdue-count">· 逾期 {{ ctl.todoStats.overdue }}</span>
      <span v-if="ctl.todoStats.hidden" class="todos-hidden">· 当前筛选遮住 {{ ctl.todoStats.hidden }} 条</span>
      <Button v-if="ctl.todoStats.hidden" class="todos-clear" variant="ghost" size="sm" @click="ctl.clearTodoFilters()">清除筛选</Button>
    </div>
    <div v-if="ctl.todoHealthIssue" class="todos-health">
      ⚠ 上次读取待办数据失败，坏文件已隔离保留（{{ ctl.todoHealthIssue.quarantined || ctl.todoHealthIssue.file }}）——
      原文件没有被覆盖，可以人工救回。错误：{{ ctl.todoHealthIssue.error }}
    </div>
    <div class="todos-note">您可以在此添加临时便签，仅供个人备忘使用。需要暂存或传递提示词的，请走“日志”页签。</div>
    <div v-if="ctl.todoDragOver" class="todo-drop-hint">松手导入：txt/md 每行一条待办</div>

    <div class="todos-list" :class="{ 'as-grid': ctl.todoView === 'grid', batching: ctl.todoBatchMode }">
      <EmptyState v-if="!ctl.filteredTodos.length" class="empty-state">
        <template #title><span class="empty-text">{{ ctl.todos.length ? '没有符合当前筛选的待办' : '暂无待办' }}</span></template>
        {{ ctl.todos.length ? '当前筛选把待办遮住了 —— 点“清除筛选”恢复完整列表。' : '点“＋ 新建待办”记下第一条；也可以把 txt / md 文件拖进来。' }}
        <template v-if="ctl.todos.length" #actions>
          <Button class="todos-clear" variant="ghost" size="sm" @click="ctl.clearTodoFilters()">清除筛选</Button>
        </template>
      </EmptyState>
      <!-- 待办行＝两行卡（2026-09-29 用户拍板：“待办行改成两行卡”）——
           上行：置顶徽标 + 标题；下行：优先级 / 项目 / 到期 · 右侧动作。
           卡片网格视图共用这一份 DOM（TodoRow），只换 grid 模板。 -->
      <TodoRow v-for="todo in ctl.filteredTodos" :key="todo.id" :ctl="ctl" :todo="todo" />
    </div>

    <!-- 已转出折叠入口：默认把重复源藏起来（不是删除），一键展开/收起 -->
    <div v-if="ctl.convertedTodosCount" class="todos-converted-fold">
      <Button variant="ghost" size="tool" @click="ctl.showConvertedTodos = !ctl.showConvertedTodos">
        {{ ctl.showConvertedTodos ? '收起已转出' : `已转出 ${ctl.convertedTodosCount} 条 · 展开` }}
      </Button>
      <span class="hint" v-if="!ctl.showConvertedTodos">转日志时勾了“顺手标已转出”的源折叠在这里 —— 不是删除</span>
    </div>
  </TodosShell>
</template>

<script setup lang="ts">
import Button from '../components/ui/Button.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import TodoBatchBar from '../components/todo/TodoBatchBar.vue'
import TodoHeader from '../components/todo/TodoHeader.vue'
import TodoRow from '../components/todo/TodoRow.vue'
import TodosShell from '../components/todo/TodosShell.vue'

/**
 * 唯一 prop：待办控制器（`useTodos()` 的返回值 + 几个父组件能力，父侧 `reactive()` 包过）。
 * 每个字段的语义见 `composables/useTodos.ts`；这里不重复解释，免得两处说法打架。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
</script>
