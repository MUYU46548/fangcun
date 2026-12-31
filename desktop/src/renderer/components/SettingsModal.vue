<!--
  设置弹窗（2026-11-02 · App.vue 后三刀第一刀「浮层」收尾）

  **边界**：只搬外壳与七个分类的挂载。各分类内部状态仍在自己的组件 / composable 里；
  外壳状态（当前分类、数据目录、日志清理 / 看板归档、导出导入）由父组件 `settingsCtl` 转接。

  ⚠ 分类页签是**侧边栏**（2026-10-03 用户口径）：折叠解决“太长”，侧边栏解决“找不到”。
  ⚠ `font-[inherit]` 由 components/settings 内部负责，这里不新增裸按钮样式。
-->
<template>
  <div id="soverlay" class="overlay" v-if="ctl.showSettings_" @mousedown.self="ctl.showSettings_ = false">
    <div id="smodal">
      <nav class="settings-nav">
        <div class="settings-nav-title">设置</div>
        <button v-for="t in ctl.settingsTabs" :key="t.id" class="settings-nav-btn"
                :class="{ on: ctl.settingsTab === t.id }" @click="ctl.selectSettingsTab(t.id)">
          <span class="sn-ico"><component :is="TAB_ICON[t.id]" :size="16" aria-hidden="true" /></span><span class="sn-name">{{ t.name }}</span>
        </button>
      </nav>
      <div class="settings-body">
      <!-- 设置搜索（2026-11-29）：暮雨「设置藏太深了，找了超过五分钟才找到」。
           不另做索引后台：这张表就是索引，命中后直接切到分类并滚到那一节。 -->
      <div class="settings-search">
        <input id="settings-search" class="retain-input" v-model="searchQ"
          placeholder="搜设置：派单 / 花钱 / 冷却 / 备份 / 主题…" aria-label="搜索设置" />
        <div id="settings-search-hits" class="settings-search-hits" v-if="searchQ.trim()">
          <Button v-for="h in searchHits" :key="h.tab + h.label" variant="ghost" size="tool"
            @click="goHit(h)">
            <span class="sn-name">{{ tabName(h.tab) }}</span> · {{ h.label }}
          </Button>
          <div class="hint" v-if="!searchHits.length">
            没找到「{{ searchQ.trim() }}」—— 试试「派单」「花钱」「备份」「主题」「记忆」。
          </div>
        </div>
      </div>
      <GeneralSettings :active="ctl.settingsTab === 'general'" />
      <div class="sect" id="set-data-dir" v-show="ctl.settingsTab === 'data'">
        <h4>数据目录</h4>
        <div class="hint">{{ ctl.dataDir }}</div>
        <div class="sect-btns">
          <Button variant="ghost" size="tool" @click="ctl.changeDataDir">修改目录…</Button>
          <Button variant="ghost" size="tool" @click="ctl.openDataDir">打开目录</Button>
        </div>
      </div>
      <!-- 整理体检 + 大附件：已切到 components/DataHygienePanel.vue
           （App.vue 拆分第一刀，2026-10-30）。两块都是只读通道 + 两个跳转事件，
           边界干净；破坏性动作（删附件）仍只在主进程一条通道里，组件只负责确认与刷新。 -->
      <DataHygienePanel v-show="ctl.settingsTab === 'data'" :toast="ctl.showToast"
        @goto-never-read="ctl.gotoNeverRead" @goto-rejected="ctl.gotoRejected"
        @goto-stalled="ctl.gotoStalled" />
      <DiagSettings :active="ctl.settingsTab === 'diag'" />
      <div class="sect" id="set-log-retain" v-show="ctl.settingsTab === 'data'">
        <h4>日志清理</h4>
        <div class="hint">已完成日志保留这么多天；到期后「清理超期」只标归档，不删文件。逐条完成时填的天数优先。</div>
        <div class="sect-btns retain-row">
          <input type="number" min="0" step="1" class="retain-input"
            v-model.number="ctl.logRetainDefault" @change="ctl.onLogRetainDefaultChange" />
          <span class="hint">天（0 = 永不清理）</span>
        </div>
      </div>
      <!-- 2026-10-03 卡 012：看板已完成任务自动归档（仿日志清理；**默认关闭**） -->
      <div class="sect" id="set-board-archive" v-show="ctl.settingsTab === 'data'">
        <h4>看板归档</h4>
        <div class="hint">已完成且这么多天没更新的任务移进归档区（在「归档」里，可还原，文件不删）。0 = 关闭。</div>
        <div class="sect-btns retain-row">
          <input type="number" min="0" step="1" class="retain-input"
            v-model.number="ctl.archiveDays" @change="ctl.onArchiveDaysChange" />
          <span class="hint">天（0 = 关闭）</span>
        </div>
        <label class="chk">
          <input type="checkbox" v-model="ctl.archiveAuto" @change="ctl.onArchiveAutoChange" />
          启动方寸时自动执行（默认关；开了它才会在启动时动文件）
        </label>
        <div class="sect-btns" v-if="ctl.archiveDays > 0">
          <Button variant="ghost" size="tool" @click="ctl.refreshArchiveOverdue()">刷新超期清单</Button>
          <Button variant="ghost" size="tool" :disabled="ctl.archiveOverdue.count === 0" @click="ctl.runArchiveOverdue()">
            立即归档超期的 {{ ctl.archiveOverdue.count }} 个
          </Button>
        </div>
      </div>
      <AgentSettings :active="ctl.settingsTab === 'agent'" />
      <ProjectSettings :active="ctl.settingsTab === 'projects'" />
      <!-- 备份与恢复：已切到 components/settings/BackupSettings.vue（拆分第六刀）
           状态在 useBackup 单例里，App 与这里共用同一份。 -->
      <BackupSettings v-show="ctl.settingsTab === 'backup'" />

      <!-- 底部动作条：与"当前在哪个分类"无关（导出/导入/关闭随时可用），所以挂在 body 末尾 -->
      <div class="settings-foot">
        <Button variant="ghost" size="tool" @click="ctl.exportTasksToFile">导出任务 JSON</Button>
        <Button variant="ghost" size="tool" @click="ctl.importTasksFromFile">导入任务 JSON</Button>
        <Button variant="primary" size="tool" class="pri" @click="ctl.showSettings_ = false">关闭</Button>
      </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Activity, Bot, FolderOpen, Package, Settings, ShieldCheck } from 'lucide-vue-next'
import GeneralSettings from './settings/GeneralSettings.vue'
// UI 基座 Button（2026-11-17 A1 批量迁移）
import Button from './ui/Button.vue'
import DiagSettings from './settings/DiagSettings.vue'
import AgentSettings from './settings/AgentSettings.vue'
import ProjectSettings from './settings/ProjectSettings.vue'
import BackupSettings from './settings/BackupSettings.vue'
import DataHygienePanel from './DataHygienePanel.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 设置分类图标（2026-12-30：原先是 emoji 字符，按 id 映射到 lucide —— 不放进 reactive 的 ctl 里） */
const TAB_ICON: Record<string, any> = { general: Settings, data: FolderOpen, agent: Bot, projects: Package, backup: ShieldCheck, diag: Activity }
/** 拆分守卫反查锚点 */
const settingsCtl = ctl

/**
 * 设置搜索索引（2026-11-29）。
 *
 * 为什么手写一张表、不扫 DOM：设置分散在 7 个组件里，很多项藏在 `v-show` 后面，
 * 进页面时根本不在文档流；扫 DOM 只能找到“当前分类”。这张表是**跨分类**的，
 * 命中后切分类 + 滚到 `anchor`。新增设置时记得往这里加一行（测试会盯关键几项）。
 */
interface SettingHit { tab: string; anchor: string; label: string; kw: string }
const SETTINGS_INDEX: SettingHit[] = [
  { tab: 'agent', anchor: 'set-cost-confirm', label: '花钱动作前确认', kw: '花钱 费用 确认 弹窗 成本 模型 DSH' },
  { tab: 'agent', anchor: 'set-dsh-dispatch', label: 'DSH 派单（启用 / 冷却 / 日上限 / 在途）', kw: '派单 冷却 日上限 在途 并发 会话 花费 启用' },
  { tab: 'general', anchor: 'set-startup', label: '开机自动启动', kw: '开机 启动 自启 自动 登录' },
  { tab: 'general', anchor: 'set-theme', label: '外观主题', kw: '主题 皮肤 颜色 外观 亮色 黛粉' },
  { tab: 'general', anchor: 'set-appearance', label: '外观形态（扁平 / 阴影）', kw: '外观 扁平 阴影 投影 卡' },
  { tab: 'general', anchor: 'set-memory', label: '记忆（开关 / 预算 / 待审批提醒）', kw: '记忆 预算 注入 简报 提醒 待审批 core' },
  { tab: 'general', anchor: 'set-shape-log', label: '日志（筹划派单自动生成 / 关闭）', kw: '日志 筹划 派单 自动 接力 徽章 验收' },
  { tab: 'data', anchor: 'set-data-dir', label: '数据目录（修改 / 打开）', kw: '数据 目录 路径 迁移 打开 修改' },
  { tab: 'data', anchor: 'set-log-retain', label: '日志清理保留天数', kw: '日志 清理 保留 归档 超期 天数' },
  { tab: 'data', anchor: 'set-board-archive', label: '看板归档', kw: '看板 归档 保留 自动 天数' },
  { tab: 'projects', anchor: '', label: '项目列表 / 项目方针', kw: '项目 登记 方针 结构地图 列表' },
  { tab: 'backup', anchor: '', label: '备份与恢复（Git / restic / 远端）', kw: '备份 恢复 git restic 远端 还原' },
  { tab: 'diag', anchor: '', label: '诊断（自检 / 技能副本 / 活动日志）', kw: '诊断 自检 技能 副本 日志 健康' },
]
const searchQ = ref('')
const searchHits = computed<SettingHit[]>(() => {
  const tokens = searchQ.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return []
  return SETTINGS_INDEX.filter((h) => {
    const hay = `${h.label} ${h.kw}`.toLowerCase()
    return tokens.every((t) => hay.includes(t))
  })
})
function tabName(id: string): string {
  const t = ctl.settingsTabs.find((x: any) => x.id === id)
  return t ? t.name : id
}
function goHit(h: SettingHit): void {
  ctl.selectSettingsTab(h.tab)
  searchQ.value = ''
  if (!h.anchor) return
  void nextTick(() => {
    const el = document.getElementById(h.anchor)
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}
</script>
