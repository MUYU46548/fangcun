<script setup lang="ts">
/**
 * 看板页样板 · 页面壳（2026-12-19 · 卡 并行施工地基 4602a38b / UI 基座样板）
 *
 * 为什么是“壳”：BoardView.vue 里的三套摆法、折叠、拖拽、多选和一串 DOM 钩子
 * （#board .col > .card、.blgrp .brow、.pvwall .pvcard、h3 .grp-chk input）都是既有
 * 断言与真实行为的接口，不能顺手改；样式统一从这层组件用 Tailwind utilities 落到
 * 既有结构上（utilities 在 style.css 之后，且本文件在 components/ 下被 Tailwind 扫描）。
 *
 * 设计方向（照 docs/界面规范.md）：
 *   · 列是安静的凹槽，卡片是白纸：底色只取 --ui-* 令牌的 color-mix，不写色值；
 *   · 列头有细分隔线，计数退成小描边胶囊；卡片更松（12px 内距 + 12px 圆角）但密度不降；
 *   · 列表行维持 ≤40px 的一行一条；卡片墙只动圆角/内距，不碰优先级左缘色。
 * 不动：布局轴（#board 的 flex / overflow 规则）、DOM 钩子、文案、按钮语义。
 */
import { useAttrs } from 'vue'
import { cn } from '../ui/cn'

defineOptions({ inheritAttrs: false })
const attrs = useAttrs()

const shell =
  // ── 列视图 ─────────────────────────────────────────────────────────────
  '[&_.col]:rounded-2xl '
  + '[&_.col]:border-[color:var(--ui-border)] '
  + '[&_.col]:bg-[color-mix(in_srgb,var(--ui-card)_55%,var(--ui-background))] '
  + '[&_.col]:p-3 '
  + '[&_.col_h3]:mb-2 [&_.col_h3]:gap-2 [&_.col_h3]:border-b [&_.col_h3]:border-[color:var(--ui-border)] [&_.col_h3]:pb-2 [&_.col_h3]:font-semibold [&_.col_h3]:text-[14px] '
  + '[&_.col_h3_.status-label]:text-[14px] '
  + '[&_.col_h3_.n]:border [&_.col_h3_.n]:border-[color:var(--ui-border)] [&_.col_h3_.n]:bg-[var(--ui-card)] [&_.col_h3_.n]:text-[var(--ui-muted-foreground)] '
  + '[&_.card]:mb-2 [&_.card]:rounded-[14px] [&_.card]:border-[color:var(--ui-border)] [&_.card]:bg-[var(--ui-card)] [&_.card]:px-3 [&_.card]:py-2 '
  + '[&_.card:hover]:bg-[var(--ui-accent)] '
  + '[&_.card.selected]:bg-[var(--ui-accent)] '
  + '[&_.card_.ttl]:font-semibold '
  + '[&_.emptyhint]:rounded-xl [&_.emptyhint]:border-[color:var(--ui-border)] [&_.emptyhint]:bg-[color-mix(in_srgb,var(--ui-card)_55%,var(--ui-background))] [&_.emptyhint]:py-4 [&_.emptyhint]:text-[14px] [&_.emptyhint]:text-[var(--ui-muted-foreground)] '
  + '[&_.col.dragover]:border-[color:var(--ui-ring)] [&_.col.dragover]:bg-[var(--ui-accent)] '
  // ── 列表视图 ───────────────────────────────────────────────────────────
  + '[&_.blgrp]:rounded-2xl [&_.blgrp]:px-1 [&_.blgrp]:pb-1 '
  + '[&_.brow]:mb-1 [&_.brow]:rounded-[12px] [&_.brow]:border-[color:var(--ui-border)] [&_.brow]:bg-[var(--ui-card)] [&_.brow]:px-3 [&_.brow]:py-1 '
  + '[&_.brow:hover]:bg-[var(--ui-accent)] '
  + '[&_.brow.selected]:bg-[var(--ui-accent)] '
  + '[&_.brow_.ttl]:font-semibold '
  + '[&_.blgrp.dragover]:border-[color:var(--ui-ring)] [&_.blgrp.dragover]:bg-[var(--ui-accent)] '
  // ── 卡片墙 ─────────────────────────────────────────────────────────────
  + '[&_.pwg]:rounded-2xl [&_.pwg]:px-1 [&_.pwg]:pb-1 '
  + '[&_.pwg.dragover]:border-[color:var(--ui-ring)] [&_.pwg.dragover]:bg-[var(--ui-accent)] '
  + '[&_.pvcard]:rounded-[14px] [&_.pvcard]:border-l-[3px] [&_.pvcard]:p-3 '
  + '[&_.pvcard_.pwc-title]:font-semibold '
  + '[&_.pvcard:hover]:bg-[var(--ui-accent)] '
  // 归档 / 冻结角标统一成同一枚小胶囊；冻结徽章只在带 `冻结` 标签的卡上出现
  + '[&_.src-badge]:rounded-full [&_.src-badge]:border-[color:var(--ui-border)] [&_.src-badge]:bg-[var(--ui-muted)] [&_.src-badge]:px-2 [&_.src-badge]:py-1 [&_.src-badge]:text-[12px] [&_.src-badge]:font-semibold [&_.src-badge]:leading-none [&_.src-badge]:text-[var(--ui-muted-foreground)] '
  // ── 分区头胶囊（列表 / 卡片墙共用；列头 h3 不动）───────────────────────
  + '[&_.lpill]:h-7 [&_.lpill]:rounded-full [&_.lpill]:border-[color:var(--ui-border)] [&_.lpill]:bg-[var(--ui-card)] [&_.lpill]:px-3 [&_.lpill]:text-[14px] '
  + '[&_.lpill:hover]:bg-[var(--ui-accent)]'
</script>

<template>
  <main id="board" :class="cn(shell, attrs.class as any)">
    <slot />
  </main>
</template>
