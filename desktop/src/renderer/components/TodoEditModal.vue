<template>
  <div id="todo-edit-overlay" class="overlay" v-if="ctl.todoEdit_" @mousedown.self="ctl.closeTodoEditor()">
    <Card id="todo-edit-modal" class="!rounded-2xl !p-5">
      <h3>{{ ctl.todoEdit_.id ? '编辑待办' : '新建待办' }}</h3>
      <label>内容</label>
      <textarea v-model="ctl.todoEdit_.title" class="tall" placeholder="待办内容（可以写长一点）"></textarea>
      <div class="te-row">
        <div>
          <label>项目</label>
          <select v-model="ctl.todoEdit_.project" class="focus-visible:!ring-2 focus-visible:!ring-[color:var(--ui-primary)]">
            <option value="">（不归属）</option>
            <option v-for="p in ctl.projects" :key="p.id" :value="p.id">{{ p.name || p.id }}</option>
          </select>
        </div>
        <div>
          <label>优先级</label>
          <select v-model="ctl.todoEdit_.priority" class="focus-visible:!ring-2 focus-visible:!ring-[color:var(--ui-primary)]">
            <option v-for="s in ['高', '中', '低']" :key="s" :value="s">{{ s }}</option>
          </select>
        </div>
        <div>
          <label>到期日</label>
          <Input type="date" v-model="ctl.todoEdit_.due" class="focus-visible:!ring-2 focus-visible:!ring-[color:var(--ui-primary)]" />
        </div>
        <div>
          <label>时间（可选）</label>
          <span class="te-time-wrap">
            <Input type="time" v-model="ctl.todoEdit_.dueTime" step="60" class="focus-visible:!ring-2 focus-visible:!ring-[color:var(--ui-primary)]" />
            <Button v-if="ctl.todoEdit_.dueTime" variant="bare" size="inline" class="te-time-clear !h-[30px] !w-6 !px-0"
              title="清空时间（回到只按天判定）" @click="ctl.todoEdit_.dueTime = ''"><X :size="16" aria-hidden="true" /></Button>
          </span>
        </div>
      </div>
      <div class="hint todo-edit-donehint" v-if="ctl.todoEdit_.done">这条已勾选完成 —— 仍然可以修改内容和到期日。</div>
      <div class="acts">
        <Button variant="ghost" size="md" @click="ctl.closeTodoEditor()">取消</Button>
        <Button variant="primary" size="md" :disabled="ctl.todoEditSaving" @click="ctl.saveTodoEdit">{{ ctl.todoEditSaving ? '保存中…' : '保存' }}</Button>
      </div>
    </Card>
  </div>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
/**
 * 待办编辑（2026-11-02 · App.vue 后三刀第一刀“浮层”；2026-12-19 基座重做）
 *
 * 只搬模板：todoEdit_ 是 ref，控制器 getter 返回 .value（对象本身），v-model 才写得进它的属性。
 * 到期时间是可选字段 —— 清空按钮把字段整个清成空串（不是存个空值），老行为保持不变。
 * 外壳换成 Card、动作换 Button、日期/时间换 Input；#todo-edit-modal 与全部既有钩子保留。
 */
import Button from './ui/Button.vue'
import Card from './ui/Card.vue'
import Input from './ui/Input.vue'

defineProps<{ ctl: any }>()
</script>
