<!--
  新建项目（2026-11-02 · App.vue 后三刀第一刀「浮层」续）

  **边界**：只搬模板。projForm / 写入自校验 / 脏检查仍在 App.vue，父组件用 `projCtl` 转接。
-->
<template>
  <div v-if="ctl.projForm" class="overlay" @mousedown.self="ctl.closeProjForm()">
    <div id="proj-new-modal">
      <h3>新建项目</h3>
      <label>项目 ID <span class="req">*</span></label>
      <input v-model="ctl.projForm.id" data-proj-field="id" placeholder="英文标识，如 novel-forge" />
      <label>显示名称</label>
      <input v-model="ctl.projForm.name" data-proj-field="name" placeholder="留空则与 ID 相同" />
      <label>仓库路径</label>
      <input v-model="ctl.projForm.repo" placeholder="E:/CODE/CangKu/xxx（项目仓库根目录：派活定位、读文档都从这儿找）" />
      <label>说明</label>
      <input v-model="ctl.projForm.description" data-proj-field="description" placeholder="一句话说明（可选）" />
      <label>从模板创建 <span class="hint-inline">可选；选中后登记时自动写骨架</span></label>
      <div class="proj-tpl-grid">
        <button
          v-for="t in PROJECT_TEMPLATES"
          :key="t.id"
          type="button"
          class="proj-tpl"
          :class="{ on: ctl.projForm.templateId === t.id }"
          :data-proj-template="t.id"
          @click="ctl.pickProjectTemplate(t)"
        >
          <b>{{ t.name }}</b>
          <span>{{ t.summary }}</span>
        </button>
      </div>
      <div v-if="selectedTemplate" class="hint" data-proj-template-preview>
        骨架：{{ selectedTemplate.sections.map((s) => s.title).join(' / ') }}
      </div>
      <div class="hint">
        项目登记进 <code>registry.yaml</code>。写入前会自校验（内容可解析 · 项目数 +1 · 新 ID 可见），
        任一不满足即放弃写入；文件原有注释与字段原样保留。
      </div>
      <div class="acts">
        <button class="ghost" @click="ctl.closeProjForm()">取消</button>
        <button class="pri" :disabled="ctl.projCreating" @click="ctl.confirmNewProject">{{ ctl.projCreating ? '写入中…' : '登记项目' }}</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { PROJECT_TEMPLATES } from '../../shared/projectTemplates'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
const selectedTemplate = computed(() => PROJECT_TEMPLATES.find((t) => t.id === ctl.projForm?.templateId) || null)
/** 拆分守卫反查锚点 */
const projCtl = ctl
</script>

<style scoped>
.hint-inline { font-size: 11px; font-weight: 400; color: var(--ui-muted-foreground); }
.proj-tpl-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 4px 0 8px; }
.proj-tpl {
  display: flex; flex-direction: column; gap: 2px; padding: 8px; text-align: left;
  border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card); cursor: pointer;
}
.proj-tpl:hover { background: var(--ui-accent); }
.proj-tpl.on { border-color: var(--ui-primary); box-shadow: inset 0 0 0 1px var(--ui-primary); }
.proj-tpl b { font-size: 12.5px; color: var(--ui-foreground); }
.proj-tpl span { font-size: 11px; color: var(--ui-muted-foreground); }
@media (max-width: 640px) { .proj-tpl-grid { grid-template-columns: 1fr; } }
</style>
