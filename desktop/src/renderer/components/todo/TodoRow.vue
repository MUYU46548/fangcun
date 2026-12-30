<script setup lang="ts">
import { ArrowRight, Calendar, Pencil, Pin, Undo2 } from 'lucide-vue-next'
/**
 * 待办页 · 一行（2026-12-19 · 待办页 UI 基座重做）
 *
 * 两行卡的形状沿用（上行标题、下行元信息、右侧动作区）——那是用户 2026-09-29 拍过的版式，
 * 也是既有几何断言的接口。这里只把卡片/徽章/按钮换成基座，把行内距收到 4 的倍数。
 * 状态类（done / prio / pinned / selected）仍由 .todo-item 的状态规则负责，不在本组件
 * 里用更强选择器把它们盖掉。
 */
import { toRef } from 'vue'
import { localPriority } from '../../../shared/priority'
import { isOverdue } from '../../../shared/time'
import Badge from '../ui/Badge.vue'
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'

const props = defineProps<{ ctl: any; todo: any }>()
const ctl = props.ctl
const todo = toRef(props, 'todo')
</script>

<template>
  <Card
    :class="[
      'todo-item gap-x-3 gap-y-1 rounded-xl px-3 py-2',
      {
        done: todo.done,
        prio: localPriority(todo.priority) === '高',
        pinned: todo.pinned,
        selected: ctl.todoBatchMode && ctl.selectedTodoBatch.includes(todo.id)
      }
    ]"
    @click="ctl.onTodoItemClick(todo)"
    @contextmenu.prevent="ctl.openTodoMenu($event, todo)"
  >
    <input
      type="checkbox"
      class="todo-chk"
      :aria-label="ctl.todoBatchMode ? '选择这条待办' : (todo.done ? '标记未完成' : '标记完成')"
      :checked="ctl.todoBatchMode ? ctl.selectedTodoBatch.includes(todo.id) : todo.done"
      @click.stop
      @change="ctl.todoBatchMode ? ctl.toggleTodoBatchSelect(todo.id) : ctl.toggleTodo(todo.id)"
    />
    <div class="todo-body">
      <div class="todo-line">
        <span v-if="todo.pinned" class="todo-pin" title="已置顶"><Pin :size="14" aria-hidden="true" /></span>
        <span class="todo-title text-[14px] font-semibold" role="button" tabindex="0"
          @click.stop="ctl.todoBatchMode ? ctl.toggleTodoBatchSelect(todo.id) : ctl.openTodoEditor(todo)"
          @keydown.enter.prevent="ctl.todoBatchMode ? ctl.toggleTodoBatchSelect(todo.id) : ctl.openTodoEditor(todo)"
          @keydown.space.prevent="ctl.todoBatchMode ? ctl.toggleTodoBatchSelect(todo.id) : ctl.openTodoEditor(todo)"
          title="点击编辑：内容 / 项目 / 优先级 / 到期日（多选模式下 = 勾选）">{{ todo.title }}</span>
      </div>
      <div class="todo-line metas">
        <Badge
          variant="neutral"
          class="todo-prio !rounded-md !px-2 !py-[2px] !text-[12px] !font-semibold !leading-none"
          :class="'prio-' + ctl.prioClass(todo.priority)"
        >{{ localPriority(todo.priority) }}</Badge>
        <span v-if="todo.project" class="todo-project inline-flex h-6 items-center rounded-full border border-[var(--ui-border)] bg-[var(--ui-muted)] px-2 text-[12px] text-[var(--ui-muted-foreground)]">{{ (ctl.projects.find(p => p.id === todo.project)?.name) || todo.project }}</span>
        <Badge v-if="todo.fromLog" variant="neutral"
          class="todo-from !rounded-md !px-2 !py-[2px] !text-[12px] !font-semibold !leading-none"
          :title="'由日志 ' + todo.fromLog + ' 转来（源日志保留）'">⤴ 日志</Badge>
        <Badge v-if="todo.converted" variant="neutral"
          class="todo-converted !rounded-md !px-2 !py-[2px] !text-[12px] !font-semibold !leading-none"
          :title="'已转为日志 ' + todo.converted + '，收在页面底部的“已转出”区域'">⤴ 已转出</Badge>
        <Button v-if="todo.converted" variant="ghost" size="sm" class="todo-conv-undo"
          aria-label="撤销已转出标记"
          title="撤销“已转出”标记，恢复到普通待办" @click.stop="ctl.undoConverted(todo)"><Undo2 :size="14" aria-hidden="true" /> 撤销</Button>
        <span v-if="todo.due || todo.dueTime" class="todo-due inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[12px]" :class="{ overdue: isOverdue(todo) }"
              :title="ctl.todoDueTitle(todo)">
          <Calendar :size="14" aria-hidden="true" /> {{ todo.due || '今天' }}<template v-if="todo.dueTime"> {{ todo.dueTime }}</template><template v-if="isOverdue(todo)"> · {{ ctl.overdueLabel(todo) }}</template>
        </span>
      </div>
    </div>
    <div class="todo-acts" v-show="!ctl.todoBatchMode">
      <Button variant="ghost" size="sm" class="todo-assign px-2" aria-label="指派到期日" title="指派到期日（会显示在日历上）"
        @click.stop="ctl.openCalAssignTodo(todo.id)"><Calendar :size="12" aria-hidden="true" /></Button>
      <Button variant="ghost" size="sm" class="todo-edit px-2" aria-label="编辑这条待办" title="编辑（已完成也能改）"
        @click.stop="ctl.openTodoEditor(todo)"><Pencil :size="12" aria-hidden="true" /></Button>
      <Button variant="ghost" size="sm" class="todo-conv px-2" title="转成执行日志（会先确认；同一条待办只能转一次）"
        @click.stop="ctl.askConvertTodo(todo)"><ArrowRight :size="14" aria-hidden="true" /> 日志</Button>
      <Button variant="ghost" size="sm"
        class="todo-del px-2 hover:border-[var(--danger-line)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
        aria-label="删除这条待办" title="删除这条待办（会先确认；删掉不进回收站）"
        @click.stop="ctl.askDeleteTodo(todo)">×</Button>
    </div>
  </Card>
</template>
