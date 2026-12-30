<template>
    <main id="board" class="launchpad">
      <div class="lp-header">
        <h3>启动台</h3>
        <div class="lp-ctrls">
          <Button variant="ghost" size="tool" @click="ctl.openAddApp">+ 添加应用</Button>
          <Button variant="ghost" size="tool" @click="ctl.openConfigPath">打开配置</Button>
          <Button variant="ghost" size="tool" @click="ctl.refreshApps"><LoaderCircle :size="14" aria-hidden="true" /> 刷新</Button>
        </div>
      </div>
      <!-- 2026-10-16 用户第 2 条：这里是**快捷入口**，不是服务管理。
           用户原话给的类比就是“steam 启动非 steam 游戏”——你登记一个你常用的东西，
           点一下就开；方寸不提供它、不监控它、更不关心它内部开了什么端口。
           ⚠ 所以卡片上**没有端口那一行**：那是“服务/端口”页的事，见那边。 -->
      <div class="lp-note">
        这就是快捷入口：登记一个你常用的应用或命令，<b>点一下就开</b>。
        方寸只管把它拉起来，不管它内部怎么跑。
        <br />
        <!-- 2026-11-11 卡 564d7ba9：启动方式按类型分，用户有权知道脚本会挂在方寸进程树里 -->
        <span class="lp-exectip">
          启动方式：<b>.exe / .lnk / 文件夹</b> 交给系统（explorer）启动，不挂在方寸的进程树里；
          <b>.bat / .cmd / .ps1</b> 由方寸派生的 cmd / powershell 执行 —— <b>会出现在方寸的进程树里</b>。
        </span>
      </div>
      <div class="lp-grid" v-if="ctl.launchpadApps.length">
        <!-- 右键菜单（2026-10-17 暮雨：“不能右键卡片进行编辑和删除”）：编辑原先只能从卡片上的
             ✏️ 进、删除更藏在编辑弹窗里，两条路都要先点开一层。右键是直达。
             ⚠ 菜单组件不产生包裹元素（ContextMenuRoot），`.lp-grid` 的网格布局一个像素不动。 -->
        <AppCardMenu
          v-for="app in ctl.launchpadApps"
          :key="app.id"
          :app="app"
          @pick="ctl.onAppMenuPick"
        >
          <div
            class="lp-card"
            :title="'点卡片启动：' + (app.cmd || app.path)"
            @click="ctl.launchAppClick(app)"
          >
            <div class="lp-icon">{{ app.name.charAt(0) }}</div>
            <div class="lp-info">
              <div class="lp-name">{{ app.name }}</div>
              <div class="lp-desc">{{ app.description || app.path }}</div>
            </div>
            <div class="lp-actions">
              <!-- 2026-11-11（U1=A：手搓件换到基座）：三个卡片动作改用 ui/Button。
                   类名保留 —— e2e 与右键菜单按 `.lp-edit/.lp-open/.lp-del` 选元素，换组件不该改选择器。 -->
              <Button class="lp-edit" variant="ghost" size="sm" title="编辑这条登记（名称 / 路径 / 参数 / 备注）" @click.stop="ctl.openEditApp(app)"><Pencil :size="14" aria-hidden="true" /> 编辑</Button>
              <Button class="lp-open" variant="ghost" size="sm" title="在资源管理器里打开它所在的文件夹" @click.stop="ctl.openAppFolder(app)"><FolderOpen :size="16" aria-hidden="true" /></Button>
              <Button class="lp-del" variant="ghost" size="sm" title="只删掉这条登记，磁盘上的应用文件不受影响" @click.stop="ctl.askRemoveApp(app)"><Trash2 :size="16" aria-hidden="true" /></Button>
            </div>
          </div>
        </AppCardMenu>
      </div>
      <div class="empty-state" v-else>
        <div class="empty-icon"><Rocket :size="24" aria-hidden="true" /></div>
        <div class="empty-text">还没有登记任何应用 —— 点右上角“+ 添加应用”，
          填上名字和一个程序/脚本的路径就行（想做启动台里的那个"快捷方式"）。</div>
      </div>
    </main>
</template>

<script setup lang="ts">
import { FolderOpen, LoaderCircle, Pencil, Rocket, Trash2 } from 'lucide-vue-next'
import AppCardMenu from '../components/AppCardMenu.vue'
// U1=A（2026-11-11 拍板）：手搓按钮逐步换到 ui 基座；本页三个卡片动作是第一批
import Button from '../components/ui/Button.vue'

/**
 * 启动台（2026-11-03 · App.vue 拆分「视图刀」）
 *
 * 只搬模板：登记 / 启动 / 右键菜单动作仍在 App.vue。
 * 边界不变：这是快捷入口，不是服务管理，卡片上没有端口那一行。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点 */
const launchpadCtl = ctl
</script>

<style scoped>
/* 启动方式提示（2026-11-11 卡 564d7ba9）：一行小字，说清哪类会挂在方寸进程树里 */
.lp-exectip { display: block; margin-top: 4px; font-size: 12px; opacity: .75; line-height: 1.7; }
</style>
