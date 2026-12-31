<!--
  通知中心（2026-10-31 · 渲染层拆分“领域刀”第二块）

  **边界**：与 `BoardView.vue` / `TripBoardView.vue` 同一套 —— 组件只“显示 + 收集意图”，
  状态与动作全部来自 `composables/useNotifications.ts`（拆分第五刀就已搬好）。
  父组件把那一坨用 `reactive()` 包成 `notificationsCtl` 传进来，组件 `toRef` 接状态、解构接动作。

  ⚠ `v-if="ncOpen"` 在父组件那侧：本组件只在打开时挂载，关闭即卸载（与搬出前一致）。
  ⚠ 根节点必须仍是 `.nc-wrap`（遮罩层）：`@mousedown.self` 的关闭手势按它判定。
-->
<template>
  <div class="nc-wrap" @mousedown.self="closePanel">
    <div class="nc-panel">
      <header class="nc-head">
        <div class="nc-head-title">
          <h1>通知中心 <span v-if="ncUnread > 0" class="nc-count">{{ ncUnread }}</span></h1>
          <p>{{ ncHeadSub }}</p>
        </div>
        <div class="nc-head-act">
          <!-- 2026-11-11（U1=A / 拍板 A：“通知中心改成主界面那套”）：
               原来这里是 30×30 的 nc-icon-btn + 深墨实心 nc-btn-primary —— 那是一套“临时原型”的视觉，
               与方寸的 ghost/primary 不是同一个模子。现在全部换成 ui/Button：
               图标钮 = ghost + sm(24)、主按钮 = primary + sm；原来 `.nc-icon-btn` 的转动动画改挂 `.nc-ico-spin`。 -->
          <Button variant="ghost" size="sm" title="刷新" @click="ncRefresh">
            <span class="nc-ico" :class="{ 'nc-ico-spin': ncLoading }"><LoaderCircle :size="16" aria-hidden="true" /></span>
          </Button>
          <Button variant="primary" size="sm" :disabled="ncUnread === 0" @click="ncMarkAllRead"><Check :size="14" aria-hidden="true" /> 全部标为已读</Button>
          <Button variant="ghost" size="sm" title="关闭" @click="closePanel"><X :size="16" aria-hidden="true" /></Button>
        </div>
      </header>

      <div class="nc-filters">
        <div class="nc-seg">
          <button class="nc-filter font-[inherit]" :class="{ on: ncFilter === 'all' }" @click="ncSetFilter('all')">全部<span class="n">{{ ncCounts.all }}</span></button>
          <button class="nc-filter font-[inherit]" :class="{ on: ncFilter === 'unread' }" @click="ncSetFilter('unread')">未读<span class="n">{{ ncCounts.unread }}</span></button>
          <button class="nc-filter font-[inherit]" :class="{ on: ncFilter === 'read' }" @click="ncSetFilter('read')">已读<span class="n">{{ ncCounts.read }}</span></button>
        </div>
        <!-- 2026-11-21：按类型筛 —— “没用的通知一堆”时至少能只看一类；不持久化，重开面板回全部。 -->
        <select class="nc-type-sel" :value="ncType" title="只看某一类通知" @change="ncSetType($event.target.value)">
          <option value="">全部类型</option>
          <option v-for="t in ncTypes" :key="t.id" :value="t.id">{{ t.label }}（{{ t.n }}）</option>
        </select>
        <!-- 2026-11-21：分类订阅开关（持久化到 prefs） -->
        <Button class="nc-sub-toggle" variant="ghost" size="sm" :class="{ on: ncSubOpen }" title="选择要接收哪些类型的通知" @click="ncSubOpen = !ncSubOpen">
          订阅<span v-if="ncHidden.length" class="n">{{ ncHidden.length }}</span>
        </Button>
        <!--
          2026-11-24（暮雨：“本来就是 AI 自己的问题，要弹也是去弹给 AI 看”）
          默认只列「你能动手」的通知；agent 自己的活折起来。这条开关是**折叠的唯一出口**
          —— 没有它，那些条目就等于被藏死（那是另一种“什么都做不了”）。
        -->
        <Button class="nc-agent-toggle" variant="ghost" size="sm" :class="{ on: ncShowAgent }"
          :title="ncShowAgent ? '收起 AI 自己的活（默认不看）' : 'AI 自己的活默认折起 —— 点开看全（派单任务书里也会带上）'"
          @click="ncShowAgent = !ncShowAgent">
          {{ ncShowAgent ? '只看该我做' : (ncAgentOwnedCount ? `也看 AI 的活（${ncAgentOwnedCount}）` : '也看 AI 的活') }}
        </Button>
      </div>

      <div v-if="ncSubOpen" class="nc-sub-panel">
        <div class="nc-sub-head">
          通知分类订阅
          <span>关掉的类型不进入未读计数；历史仍保留，随时可恢复</span>
        </div>
        <div class="nc-sub-grid">
          <label v-for="t in ncAllTypes" :key="t.id" class="nc-sub-item" :class="{ off: ncHidden.includes(t.id) }">
            <input type="checkbox" :checked="!ncHidden.includes(t.id)"
              @change="ncToggleType(t.id, $event.target.checked)" />
            <span class="lbl">{{ t.label }}</span>
            <span class="n">{{ t.n }}</span>
          </label>
        </div>
        <div class="nc-sub-sep">按项目（关掉某个项目的通知；全局通知不受影响）</div>
        <div v-if="ncProjects.length" class="nc-sub-grid nc-sub-projects">
          <label v-for="p in ncProjects" :key="p.id" class="nc-sub-item" :class="{ off: ncHiddenProjects.includes(p.id) }">
            <input type="checkbox" :checked="!ncHiddenProjects.includes(p.id)"
              @change="ncToggleProject(p.id, $event.target.checked)" />
            <span class="lbl" :title="p.id">{{ p.name }}</span>
          </label>
        </div>
        <div v-else class="nc-sub-empty">还没有可订阅的项目</div>
        <div class="nc-sub-foot">
          <span v-if="ncHidden.length || ncHiddenProjects.length">
            已关 {{ ncHidden.length }} 类<template v-if="ncHiddenProjects.length"> · {{ ncHiddenProjects.length }} 个项目</template>
            · {{ ncCounts.hidden }} 条不计数
          </span>
          <span v-else>全部类型与项目都接收</span>
          <Button variant="ghost" size="sm" @click="ncResetSubs">全部恢复</Button>
        </div>
      </div>

      <div class="nc-list">
        <div v-for="n in ncVisible" :key="n.id" class="nc-item"
          :class="[n.read ? 'read' : 'unread', 'nc-lv-' + (n.level || 'info'), { go: !!ncTargetOf(n) }]"
          :title="ncTargetOf(n) || '标为已读'"
          @click="ncClickItem(n)">
          <div class="nc-av" :class="'nc-av-' + (NC_TYPE_META[n.type]?.icon || 'system')">
            <component :is="AV_ICON[NC_TYPE_META[n.type]?.icon || 'system'] || Bell" :size="16" aria-hidden="true" />
          </div>
          <div class="nc-body">
            <div class="nc-meta">
              <span class="nc-tag" :class="'nc-t-' + (NC_TYPE_META[n.type]?.icon || 'system')">{{ NC_TYPE_META[n.type]?.label || n.type }}</span>
              <span v-if="n.level === 'error'" class="nc-prio">紧急</span>
              <span v-else-if="n.level === 'warning'" class="nc-prio warn">注意</span>
            </div>
            <div class="nc-row1">
              <div class="nc-title">{{ n.title }}</div>
              <div class="nc-time">{{ ncRelTime(n.updatedAt) }}</div>
            </div>
            <div v-if="n.body" class="nc-content">{{ n.body }}</div>
          </div>
          <!-- 2026-10-01 用户第 1 条：能跳的行给个明确信号，别让人点了以为是死按钮 -->
          <span v-if="ncTargetOf(n)" class="nc-go" aria-hidden="true"><ArrowRight :size="14" aria-hidden="true" /></span>
          <div class="nc-acts">
            <!-- 同上（拍板 A）：行尾两枚也换成基座 ghost + sm。
                 `keep` / `danger` 两个**语义修饰类**保留 —— `.nc-act.keep` / `.nc-act.danger:hover`
                 是 (0,2,0)，比基座的 utility 高，所以“✓ 成功色 / 🗑 悬停才红”这两条语义不会丢。
                 `.nc-act` 自己那条规则已裁成只剩颜色（尺寸/底/框交给基座）。 -->
            <Button class="nc-act keep" variant="ghost" size="sm" :title="'标为已读'" @click.stop="ncToggleRead(n)"><Check :size="16" aria-hidden="true" /></Button>
            <Button class="nc-act danger" variant="ghost" size="sm" title="删除通知" @click.stop="ncDelete(n)"><Trash2 :size="16" aria-hidden="true" /></Button>
          </div>
        </div>
        <div v-if="ncVisible.length === 0" class="nc-empty">
          <div class="nc-empty-ic"><Bell :size="20" aria-hidden="true" /></div>
          <h3>{{ ncFilter === 'unread' ? '没有未读通知' : '暂无通知' }}</h3>
          <p>只提醒“你能动手”的事：等你拍板（待验收）、待办到期、任务逾期、没人接手、阻塞链断裂、解析失败、备份失败</p>
        </div>
      </div>

      <!-- P0-5：删过通知 = 静音 7 天，必须看得见、能恢复（此前 listMuted 全无入口） -->
      <div v-if="ncMuted.length" class="nc-muted">
        <span>被忽略 {{ ncMuted.length }} 条（7 天后自动恢复）</span>
        <Button variant="ghost" size="sm" @click="ncUnmuteAll">全部恢复 <ArrowRight :size="14" aria-hidden="true" /></Button>
      </div>
      <div v-if="ncHidden.length" class="nc-muted">
        <span>已关 {{ ncHidden.length }} 类通知（{{ ncCounts.hidden }} 条不计入未读）</span>
        <Button variant="ghost" size="sm" @click="ncSubOpen = true">管理订阅 <ArrowRight :size="14" aria-hidden="true" /></Button>
      </div>
      <footer class="nc-foot">
        <div class="stat">共 <b>{{ ncCounts.all }}</b> 条 · 未读 <b>{{ ncCounts.unread }}</b> 条</div>
        <!-- P0-4：扫描器状态 —— "停摆"与"扫不到"此前在界面上长得一模一样 -->
        <div class="nc-scan" :title="String(ncStatus?.lastScanAt || '')">{{ ncStatusText }}</div>
        <Button variant="ghost" size="sm" @click="ncClearAll">清空历史 <ArrowRight :size="14" aria-hidden="true" /></Button>
      </footer>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ArrowRight, Bell, CalendarDays, Check, CircleCheck, ClipboardList, HardDrive, LoaderCircle, ShieldAlert, Trash2, X } from 'lucide-vue-next'
import { toRef } from 'vue'
// 2026-11-11（拍板 A）：通知中心整体改用 ui 基座 —— 它原来是从一个临时原型移植进来的，
// 30×30 图标 / 深墨主按钮 / accent 文字链接都是那套原型的尺寸，与方寸的 ghost/primary 不是同一个模子。
import Button from './ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl

// ── 状态 / 派生 ─────────────────────────────────────────────────────────
const NC_TYPE_META = toRef(ctl, 'NC_TYPE_META')
/** 2026-12-30：通知头像图标按类型分类映射（原先 NC_TYPE_META.glyph 是 emoji 字符） */
const AV_ICON: Record<string, any> = { calendar: CalendarDays, task: ClipboardList, approve: CircleCheck, security: ShieldAlert, storage: HardDrive }
const ncUnread = toRef(ctl, 'ncUnread')
const ncHeadSub = toRef(ctl, 'ncHeadSub')
const ncLoading = toRef(ctl, 'ncLoading')
const ncFilter = toRef(ctl, 'ncFilter')
const ncType = toRef(ctl, 'ncType')
const ncTypes = toRef(ctl, 'ncTypes')
const ncHidden = toRef(ctl, 'ncHidden')
const ncHiddenProjects = toRef(ctl, 'ncHiddenProjects')
const ncProjects = toRef(ctl, 'ncProjects')
const ncSubOpen = toRef(ctl, 'ncSubOpen')
const ncAllTypes = toRef(ctl, 'ncAllTypes')
const ncCounts = toRef(ctl, 'ncCounts')
const ncVisible = toRef(ctl, 'ncVisible')
const ncMuted = toRef(ctl, 'ncMuted')
const ncStatus = toRef(ctl, 'ncStatus')
const ncStatusText = toRef(ctl, 'ncStatusText')
// 2026-11-24：AI 自己的活默认折起（见 useNotifications 里 ncShowAgent 的注释）
const ncShowAgent = toRef(ctl, 'ncShowAgent')
const ncAgentOwnedCount = toRef(ctl, 'ncAgentOwnedCount')

// ── 动作 ────────────────────────────────────────────────────────────────
const {
  ncRefresh, ncMarkAllRead, closePanel, ncSetFilter, ncSetType, ncToggleType, ncToggleProject, ncResetSubs, ncTargetOf, ncClickItem,
  ncRelTime, ncToggleRead, ncDelete, ncUnmuteAll, ncClearAll,
} = ctl
</script>
