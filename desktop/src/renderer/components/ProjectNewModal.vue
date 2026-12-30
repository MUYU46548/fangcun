<!--
  新建项目（2026-11-02 · App.vue 后三刀第一刀「浮层」续）

  **边界**：只搬模板。projForm / 写入自校验 / 脏检查仍在 App.vue，父组件用 `projCtl` 转接。
-->
<template>
  <div v-if="ctl.projForm" class="overlay" @mousedown.self="ctl.closeProjForm()">
    <div id="proj-new-modal">
      <h3>新建项目</h3>
      <p v-if="ctl.projForm && ctl.projForm.shapeId" class="hint" data-proj-from-shape>
        来自一份已签收的筹划：“{{ ctl.projForm.name || ctl.projForm.id }}”。ID / 名称 / 说明已预填；仓库路径按实际填。登记后筹划会挂到这个项目上。
      </p>
      <label>项目 ID <span class="req">*</span></label>
      <input v-model="ctl.projForm.id" data-proj-field="id" placeholder="英文标识，如 novel-forge" />
      <label>显示名称</label>
      <input v-model="ctl.projForm.name" data-proj-field="name" placeholder="留空则与 ID 相同" />
      <label>仓库路径</label>
      <input v-model="ctl.projForm.repo" placeholder="E:/CODE/CangKu/xxx（项目仓库根目录：派活定位、读文档都从这儿找）" />
      <label>说明</label>
      <input v-model="ctl.projForm.description" data-proj-field="description" placeholder="一句话说明（可选）" />
      <!-- 2026-12-15（用户）：“这玩意应该进项目规划里，怎么变成新建项目的一部分了？”
           五套项目管理模板已搬回规划页（资料 → 项目模板）；新建项目只登记项目本身。 -->
      <div class="hint">
        项目登记进 <code>registry.yaml</code>。写入前会自校验（内容可解析 · 项目数 +1 · 新 ID 可见），
        任一不满足即放弃写入；文件原有注释与字段原样保留。
      </div>
      <div class="acts">
        <Button variant="ghost" size="tool" class="ghost" @click="ctl.closeProjForm()">取消</Button>
        <Button variant="primary" size="tool" class="pri" :disabled="ctl.projCreating" @click="ctl.confirmNewProject">{{ ctl.projCreating ? '写入中…' : '登记项目' }}</Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from './ui/Button.vue'
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点 */
const projCtl = ctl
</script>
