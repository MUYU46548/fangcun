<template>
  <div v-if="ctl.aboutOpen" class="overlay" @mousedown.self="ctl.aboutOpen = false">
    <div id="about-modal">
      <h3>关于方寸</h3>
      <div class="about-brand">
        <img class="about-logo" :src="logoSrc" alt="方寸" width="44" height="44" />
        <div>
          <b>方寸 tegula</b><span class="about-ver">v{{ ctl.appVersion || '…' }}</span>
          <div class="about-sub">本地优先的 agent 任务调度台 · 数据在你自己手里</div>
        </div>
      </div>
      <p class="about-intro">
        把“任务收口 + 方针载体”做在一处：任务卡、执行日志、项目方针、决策记录都是本机 Markdown 明文，
        agent 通过 MCP 读写同一份台账 —— <b>你点头才算数</b>，agent 不能背着你往里塞东西。
        模型能力全走 DSH 桌面版；方寸不保存 Key/端点、自己不调模型。用量与成本页照常保留。
      </p>
      <div class="about-rows">
        <div><span class="k">版本</span><span class="v">{{ ctl.appVersion || '读取中…' }}</span></div>
        <div><span class="k">作者</span><span class="v">MUYU46548</span></div>
        <div><span class="k">许可证</span><span class="v">MIT · 界面图标 Lucide（ISC）· 免费开源，按“现状”提供</span></div>
        <div><span class="k">数据目录</span><span class="v about-path" :title="ctl.dataDir">{{ ctl.dataDir || '—' }}</span></div>
        <div><span class="k">当前视图</span><span class="v">{{ ctl.curViewLabel }} · {{ ctl.countText }}</span></div>
      </div>
      <div class="about-links">
        <Button variant="ghost" @click="ctl.aboutGoHelp"><BookOpen :size="14" aria-hidden="true" /> 使用手册</Button>
        <Button variant="ghost" @click="ctl.aboutGoDisclaimer"><FileText :size="14" aria-hidden="true" /> 免责声明与用户协议</Button>
        <Button variant="ghost" @click="ctl.aboutGoSettings"><Settings :size="14" aria-hidden="true" /> 设置</Button>
        <Button variant="ghost" @click="ctl.bkOpenDir">打开备份目录</Button>
        <Button variant="ghost" @click="ctl.openAppLogDir">打开日志目录</Button>
      </div>
      <p class="about-note">
        数据是你的：任务就是 <code>task-data/</code> 里的 Markdown 文件，不进 git；
        删除只移入 <code>.trash/</code>；本地备份在 <code>backups/</code>。
        <br />
        © 2026 MUYU46548 · MIT License；界面图标来自 Lucide（ISC，原文见 THIRD-PARTY-NOTICES.md）。使用前请读一遍免责声明：AI 会产生费用、
        备份可能失败、最终的数据保管责任在你自己。
      </p>
      <div class="acts">
        <Button variant="primary" size="md" @click="ctl.aboutOpen = false">关闭</Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { BookOpen, FileText, Settings } from 'lucide-vue-next'
/**
 * 关于方寸（2026-11-02 · App.vue 后三刀的第一刀「浮层」）
 *
 * 切分口径：只搬模板，不动任何逻辑 —— 状态与动作仍住在 App.vue，
 * 通过 `ctl` 传进来（照 `LogPurgeModal` / `TaskPreview` 已有的做法）。
 * 样式没动：`#about-modal` 这些 id 选择器还在 app.css 里，组件内保留同一组 id。
 */
defineProps<{ ctl: any }>()

/**
 * 2026-12-18（用户：关于页 LOGO 还是错的）：
 * 用真实品牌图标，不再手写一个“方”字冒充品牌。
 * 路径在运行时按页面基址拼（不用 Vite 的 import.meta）：无头网页用例把构建产物
 * 以内联 classic script 注入，import.meta 会让整页白屏；同时这也保证 dev / file:// /
 * app.asar 三种加载方式都指向同目录的 icon.png。
 */
import Button from './ui/Button.vue'

const logoSrc = new URL('icon.png', document.baseURI).href
</script>
