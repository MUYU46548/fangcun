<template>
  <div id="app"
    @click="onAppClick"
    @mouseleave="onCardLeave"
    @dragenter.prevent="dragEnter('global')"
    @dragover.prevent="dragPulse()"
    @dragleave="dragLeave('global')"
    @drop="onAppDrop"
  >
    <!-- 装饰光斑已按 2026-12-29 问卷 N2=A 移除（不再挂两团固定光斑） -->
    <!-- 卡片悬停轻提示（2026-09-28 密度方案 B 的配套）。
         为什么不是"鼠标悬停滚动"：字在动的东西没法读，鼠标一进就动、扫一遍看板时全在动，
         而且卡片本身可拖拽，两者会打架。
         这里的做法是**只在标题真的被截断时**才出现（scrollWidth > clientWidth），
         延迟 **150ms**（不是 1–2 秒：那会让"想确认一下"变成"等一下"，扫视时等于什么都没有），
         内容是“完整标题 + 正文摘要 + 项目/截止/优先级/标签”= 半张详情卡，
         所以悬停不只是补文字，是**免点击预览**。
         铁律：position:fixed + pointer-events:none（不参与布局、不吃命中），拖拽中一律不显示。 -->
    <div v-if="cardTip" class="card-tip" :style="cardTipStyle">
      <div class="card-tip-title">{{ cardTip.title }}</div>
      <div v-if="cardTip.body" class="card-tip-body">{{ cardTip.body }}</div>
      <div class="card-tip-meta">
        <span class="st" :class="'st-' + cardTip.statusClass">{{ cardTip.status }}</span>
        <span v-if="cardTip.projName" class="card-proj">{{ cardTip.projName }}</span>
        <span v-if="cardTip.due" class="card-date" :class="{ over: cardTip.overdue }"><Calendar :size="12" aria-hidden="true" /> {{ cardTip.due }}</span>
        <span v-if="cardTip.priority" class="card-tip-pri">{{ cardTip.priority }}</span>
      </div>
      <div class="ptags" v-if="cardTip.tags.length">
        <span class="ptag" v-for="tag in cardTip.tags" :key="tag">{{ tag }}</span>
      </div>
    </div>

    <!-- 全局拖放兜底提示：拖到不支持导入的页签时不再是"毫无反应"（用户第 4 条）
         固定定位 + pointer-events:none —— 绝不参与布局，否则会与拖拽事件自激闪烁。
         2026-09-28：文案与 onAppDrop 的 toast 对齐 —— 此前这里只写了“待办”“日志”，
         漏了明明支持导入的“技能”页（两个提示互相矛盾）。 -->
    <div v-if="globalDropHint" class="drop-hint global">
       当前页签不支持导入文件 —— 请到“待办”“日志”或“接入”页签再拖入
    </div>

    <!-- Top bar -->
    <header id="bar">
      <!-- 2026-09-25（用户第 12 条）：
           ① 左侧方形 LOGO（另一款产品款自有产品款产品有、方寸没有）→ 点开“关于”；
           ② 那个“神秘数字”加了说明与准确性修复，见 countText / countTitle。 -->
      <span class="title">
        <button class="brand" title="关于方寸" @click="openAbout">寸</button>
        方寸 tegula<small id="count" :title="countTitle">{{ countText }}</small>
      </span>
      <!-- 左侧按钮组（2026-10-12 暮雨圈选：“放顶栏左侧，参考 Edge”）——
           Edge 左上角就是“← 前进/后退 · ⟳ 刷新 · ⌂ 首页”这一束。
           ⚠ 三个新按钮**必须是图标**，这不是审美选择而是几何必需：
             带文字版本在 1080 窄窗下横向溢出（小样实测需 1023px / 只有 999px）。
           ⚠ “← 返回”**不许再挂 v-if**：它此前是 v-if="canGoBack" ——
             没有历史时整个不在 DOM 里，用户报“返回按钮没了”就是这个（不是被挤走）。
             现在常驻 + 无历史时 disabled 置灰：位置稳定、还能看出"现在退不了"。 -->
      <span class="navgroup">
        <Button variant="ghost" size="tool" class="ghost nav-back" :class="{ disabled: !canGoBack }"
          :disabled="!canGoBack"
          :title="backTitle"
          @click="goBack"><ArrowLeft :size="14" aria-hidden="true" /> 返回</Button>
        <!-- 撤销（2026-11-28 暮雨：“全世界几百万软件都把撤销和主页、返回并排放”）：
             入口固定在这一组里，不再只靠左下角的小胶囊。没有可撤动作时置灰（和“返回”同一套语义）。
             ⚠ 2026-11-28 暮雨：数字角标太显眼，像通知，误点了一次 —— 去掉角标；
               右键 = 撤销“撤销上一步”（重做）；没有可撤时左键也会变成重做。 -->
        <Button variant="ghost" size="tool" class="ghost nav-back undo-top" :class="{ disabled: !undoCount && !redoCount }"
          :disabled="!undoCount && !redoCount"
          :title="undoCount
            ? ('撤销上一步（Ctrl+Z）：' + ((undoBar && undoBar.label) || '') + (redoCount ? '；右键重做' : ''))
            : (redoCount ? ('重做上一步撤销（Ctrl+Y / 右键）：' + ((redoBar && redoBar.label) || '')) : '撤销：现在没有可撤的动作')"
          @contextmenu.prevent="runRedo()"
          @click="undoCount ? runUndo() : runRedo()"><Undo2 v-if="undoCount || !redoCount" :size="14" aria-hidden="true" /><Redo2 v-else :size="14" aria-hidden="true" />{{ undoCount ? '撤销' : (redoCount ? '重做' : '撤销') }}</Button>
        <span class="navgroup-sep"></span>
        <Button variant="ghost" size="tool" class="ghost nav ico" title="首页：回到看板，并清掉搜索与筛选"
          @click="goHome"><Home :size="16" aria-hidden="true" /></Button>
        <Button variant="ghost" size="tool" class="ghost nav ico" :title="'帮助手册：每个页签干什么、筛选语法、快捷键、备份恢复'"
          @click="goHelp">?</Button>
        <!-- 全局搜索（2026-12-11）：四类一起搜。图标形态是几何必需（窄窗会横向溢出）。 -->
        <Button variant="ghost" size="tool" class="ghost nav ico" title="全局搜索（Ctrl+K）：卡 / 日志 / 记忆 / 决策一起搜"
          @click="openGlobalSearch()"><Search :size="16" aria-hidden="true" /></Button>
        <!-- 问卷（2026-11-05）：暮雨“问卷从哪进” —— 放在导航组里，和 ⌂ / ? 同级。
             有没批准的卷就带角标，否则和平常按钮一样（不制造存在感焦虑）。 -->
        <Button variant="ghost" size="tool" class="ghost nav qn-entry" :title="'问卷：agent 写好的问卷在这里答（点选 / 否决 / 反问），批准后才落决策卡'"
          @click="qnOpen = true">问卷<span v-if="qnPending" class="qn-badge">{{ qnPending }}</span></Button>
        <!-- 2026-10-16 用户第 9 条：“同步的时候整个方块都在旋转”——
             真因是动画加在 button 本身（.ico.syncing），边框与底色跟着一起转。
             现在图标单独包一层 span，只有图标转，按钮本体不动。 -->
        <!-- 2026-10-25 卡 004：不再只是一个转圈的图标 —— 长成**状态胶囊**：
             `推送 3s` → `已同步`（3 秒后回图标）。阶段由主进程真报到哪一步算哪一步，
             秒数是本地真实计时；**不编百分比**（git 不给字节进度，编一个就是假成功）。
             2026-12-30：同步中的字符 ⟳ 太抽象 —— 改 lucide 图标，忙态 LoaderCircle 正经转圈。 -->
        <Button variant="ghost" size="tool" class="ghost nav ico sync-btn" :class="syncBtnClass"
          :disabled="syncBusy"
          :title="syncTooltip"
          @click="runSync">
          <span class="ico-glyph">
            <LoaderCircle v-if="syncBusy" :size="16" aria-hidden="true" />
            <Check v-else-if="syncFinal === true" :size="16" aria-hidden="true" />
            <TriangleAlert v-else-if="syncFinal === false" :size="16" aria-hidden="true" />
            <RefreshCw v-else :size="16" aria-hidden="true" />
          </span>
          <span v-if="syncCapsule" class="sync-cap-txt">{{ syncCapsule }}</span>
        </Button>
      </span>
      <span v-if="parseErrors.length" class="parse-warn" :title="parseErrors.join('\n')" @click="showParseErrors">
        <TriangleAlert :size="14" aria-hidden="true" /> {{ parseErrors.length }} 个文件无法解析
      </span>
      <span class="ctrls">
        <!-- 看板专属控件（2026-09-26 用户第 1 条）：它们只对看板/归档有意义。
             原来无条件渲染 → 在回收站/技能/日志/待办等页签上全是"点了没反应"的按钮。 -->
        <template v-if="isBoardView">
        <!-- 筛选栏（2026-10-11 用户圈选“方案 B · 条件标签化”）
             原话：“看板依旧是筛选噩梦，虽然我已经知道在哪里调了，但是点起来很难受，不自然。”
             两处病根：① 一行八个控件平铺、主次不分；② **全是原生 select** —— 要“点开 → 再点一项”，
             选完看不到现在生效的是什么，撤销还得重新点开选回“全部”。
             现在：主行只留“搜索 + ＋筛选”；生效条件变成可点 ✕ 的小标签；
             分组/排序各是一个只显示当前值的小按钮，点开的是**同一个内联面板**（不做嵌套下拉）；
             面板里的选项**本身就是按钮** —— 一次点击就生效，这就是"不难受"的全部来源。
             ⚠ curProj / curStatus / dueFilter / searchIncludeArchive **仍不写 prefs**（筛选是临时的）。 -->
        <div class="fbar">
          <!-- ⚠ 2026-10-12 二次修正：搜索框**固定 260px**，不再 `flex: 1`。
               上一轮为了填满 space-between 留下的空白，把搜索框写成 `flex: 1 1 220px`
               —— 它把**全部余量吸走**，暮雨原话“搜索框未免太长太恐怖了，人家浏览器顶上写链接
               才需要那么长”（实测 877px）。
               现在余量交给下面这个 `.fbar-grow` 撑杆：搜索框保持 260，**筛选/分组/排序继续贴右端**。 -->
          <input v-model="searchQuery" class="search fbar-search"
            placeholder="搜索…（#标签 @项目 due:01-15）"
            @keydown.enter="executeNaturalQuery" />
          <span class="fbar-grow"></span>

          <!-- 折叠/展开是**同一个开关的两种状态**（2026-09-28 用户第 3 条）——
               “折叠全部 / 展开”并排放两个按钮，永远有一个无效，用户原话“臃肿无比”。
               ⚠ 2026-10-12 二次修正：上一轮把它收成**纯符号 ⊟**，暮雨原话
               “折叠全部按钮的文本都没了，根本认不出来”—— 收过头了。
               现在**文字回来**（“⊟ 折叠”/“⊞ 展开”，图标只当引子），仍是一个开关。
               ⚠ 2026-11-05 第 7 条：**挪到“＋ 筛选”左边**。原话：“筛选和右边按钮放在一起更顺手，
                 中间被折叠挡着记忆和理解成本无形中增加了” —— 折叠是“看”的辅助（把长单子压短），
                 筛选/分组/排序是同一组“看什么的参数”，这三个必须连在一起。 -->
          <Button variant="ghost" size="tool" class="ghost" id="btn-fold-all"
            :title="allGroupsCollapsed ? '展开全部：还原所有分组的卡片' : '折叠全部：只看分组名和数量，长单子立刻变短'"
            @click="toggleAllCollapsed()">{{ allGroupsCollapsed ? '⊞ 展开' : '⊟ 折叠' }}</Button>

          <!-- ⚠ 下面五个入口各自包一个 `PopoverRoot`：reka-ui 负责**打开/关闭/定位/无障碍**，
               我们只负责"里面长什么样"。上一版手搓的遮罩 + getBoundingClientRect 定位已删。 -->
          <PopoverRoot :open="fbarPanel === 'filter'" @update:open="onPanelOpen('filter', $event)">
            <PopoverTrigger as-child>
              <button class="fbar-btn fbar-filter-btn" :class="{ on: fbarPanel === 'filter' }"
                :title="'筛掉不看的：' + (activeFilterChips.length ? activeFilterChips.map(c => c.label).join(' · ') : '当前没有任何筛选')">
                <Plus :size="14" aria-hidden="true" /> 筛选<span v-if="activeFilterChips.length" class="fbar-n">{{ activeFilterChips.length }}</span>
              </button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent class="fpop" align="end" :side-offset="6" :collision-padding="8"
                update-position-strategy="always">
                <div class="fpop-h">
                  <b>筛选</b><span class="fpop-grow"></span>
                  <button class="fpop-close" title="收起（Esc / 点外面也行）" @click="closeFbar()"><X :size="16" aria-hidden="true" /></button>
                </div>
                <div class="fpop-row">
                  <span class="fpop-row-label">项目</span>
                  <button class="fpop-opt" :class="{ on: !curProjs.length }" @click="clearProjFilter()">全部</button>
                  <button v-for="p in projects" :key="'fp-' + p.id" class="fpop-opt"
                    :class="{ on: curProjs.includes(p.id) }"
                    :title="curProjs.includes(p.id) ? '再点一次取消这个项目（可以同时选多个）' : '选中这个项目（可以同时选多个）'"
                    @click="toggleProjFilter(p.id)">{{ p.name || p.id }}</button>
                </div>
                <div class="fpop-row">
                  <span class="fpop-row-label">状态</span>
                  <button class="fpop-opt" :class="{ on: !curStatus }" @click="curStatus = ''">全部</button>
                  <button v-for="s in taskStatuses" :key="'fs-' + s" class="fpop-opt"
                    :class="{ on: curStatus === s }" @click="curStatus = s">{{ s }}</button>
                </div>
                <div class="fpop-row">
                  <span class="fpop-row-label">到期</span>
                  <button class="fpop-opt" :class="{ on: !dueFilter }" @click="dueFilter = ''">不限</button>
                  <button v-for="d in DUE_OPTIONS" :key="'fd-' + d.v" class="fpop-opt"
                    :class="{ on: dueFilter === d.v }" @click="dueFilter = d.v">{{ d.label }}</button>
                </div>
                <!-- “读取情况”（卡 20261025-006 第三件）——“哪些待办其实没人碰过”的出口。
                     为什么放在筛选里而不是另开一页：筛完的看板**本身就是清单**（能点开、能批量归档），
                     再弹一个只读清单等于同一批数据两套装法。
                     ⚠ 口径必须跟数字在一起（同卡 005 第①条）：这里只统计 **agent 经 MCP 读卡**，
                       你自己在界面里点开一张卡**不算**被读过 —— 不说清就会被当成假话。 -->
                <div class="fpop-row">
                  <span class="fpop-row-label">读取</span>
                  <button class="fpop-opt" :class="{ on: !readFilter }" @click="readFilter = ''">不限</button>
                  <button class="fpop-opt" :class="{ on: readFilter === 'never' }"
                    :title="neverReadHint" @click="readFilter = 'never'">{{ neverReadLabel }}</button>
                </div>
                <div class="fpop-note">{{ neverReadHint }}</div>
                <!-- “含归档”只在活跃视图有意义（归档视图里它只会造成"同一批是不是重复出现"的困惑）——
                     2026-09-25 决定：归档视图下直接不给这个选项。 -->
                <div class="fpop-row" v-if="curView !== 'archive'">
                  <span class="fpop-row-label">范围</span>
                  <button class="fpop-opt" :class="{ on: !searchIncludeArchive }" @click="searchIncludeArchive = false">只看活跃</button>
                  <button class="fpop-opt" :class="{ on: searchIncludeArchive }" @click="searchIncludeArchive = true">含归档</button>
                </div>
                <div class="fpop-foot">
                  <button class="fpop-clear" :disabled="!activeFilterChips.length" @click="clearAllFilters()">清除全部筛选</button>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>

          <!-- 折叠/展开已挪到“＋ 筛选”左边（2026-11-05 第 7 条），见上。 -->

          <!-- ⚠ 2026-10-12“看”与“做”分两层（暮雨圈选 丙）：
               “项目”“状态”两个**独立入口撤掉了** —— 它们的功能本来就在上面的筛选浮层里，
               当前值由“生效中”标签承担，所以**点击次数不变、信息不丢**，只是少两个按钮。
               它们原先的类名锚点 .proj-select / .st-filter 随之退休（断言改走筛选浮层）。 -->
          <PopoverRoot :open="fbarPanel === 'group'" @update:open="onPanelOpen('group', $event)">
            <PopoverTrigger as-child>
              <button class="fbar-btn fbar-group-btn" :class="{ on: fbarPanel === 'group' }"
                :title="'怎么分组：' + optLabel(GROUP_OPTIONS, groupMode)">
                <Hash :size="14" aria-hidden="true" /> {{ optLabel(GROUP_OPTIONS, groupMode) }} <span class="fbar-caret"><ChevronDown :size="14" aria-hidden="true" /></span></button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent class="fpop fpop-narrow" align="end" :side-offset="6" :collision-padding="8"
                update-position-strategy="always">
                <div class="fpop-row">
                  <button v-for="o in GROUP_OPTIONS" :key="'pg-' + o.v" class="fpop-opt"
                    :class="{ on: groupMode === o.v }" @click="groupMode = o.v">{{ o.label }}</button>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>

          <!-- ⚠ 2026-11-28：「已取消」入口**已从这条筛选栏移走**（暮雨：「已取消三个字放在上面
               就很严重，会让人看不懂又不敢点」）。它现在是看板页头里的子页切换
               （见下方 `.board-subnav`）—— 那里有「看板 | 已取消 N」两个同类项并排，
               语义是“看哪一页”，不是“执行取消”。 -->

          <PopoverRoot :open="fbarPanel === 'sort'" @update:open="onPanelOpen('sort', $event)">
            <PopoverTrigger as-child>
              <button class="fbar-btn fbar-sort-btn" :class="{ on: fbarPanel === 'sort' }"
                :title="'怎么排：' + optLabel(SORT_OPTIONS, sortMode)">
                <ArrowUpDown :size="14" aria-hidden="true" /> {{ optLabel(SORT_OPTIONS, sortMode) }} <span class="fbar-caret"><ChevronDown :size="14" aria-hidden="true" /></span></button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent class="fpop fpop-narrow" align="end" :side-offset="6" :collision-padding="8"
                update-position-strategy="always">
                <div class="fpop-row">
                  <button v-for="o in SORT_OPTIONS" :key="'po-' + o.v" class="fpop-opt"
                    :class="{ on: sortMode === o.v }" @click="sortMode = o.v">{{ o.label }}</button>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </PopoverRoot>
        </div>

        <!-- 生效条件（方案 B 的全部价值）：现在筛了什么一眼可见，点 ✕ 就撤，不用回头翻下拉。 -->
        <div class="fbar-chips" v-if="activeFilterChips.length">
          <span class="fbar-chips-label">生效中</span>
          <span v-for="c in activeFilterChips" :key="'fc-' + c.key" class="fbar-chip">
            {{ c.label }}
            <button class="fbar-x" :title="'撤掉这个筛选：' + c.label" @click="clearFilterChip(c.key)"><X :size="16" aria-hidden="true" /></button>
          </span>
          <Button variant="ghost" size="tool" class="ghost fbar-clear" @click="clearAllFilters()">清除全部</Button>
        </div>

        </template>
      </span>
    </header>

    <!-- 2026-12-09（用户拍板：「只留问卷的角标，其他全进待我处理入口」）：
         原来这里还有一条「记忆待审批」跨页置顶横幅 + 顶栏记忆/决策页签角标，
         四五个口子一起报警。现在统一收进右上角「待我处理」一个入口，
         页面上只留问卷角标（它是唯一"不点开就真的会漏掉"的那类）。 -->

    <!-- View tabs -->
    <!-- ⚠ 2026-10-12“看”与“做”分两层（暮雨圈选 丙）：
         顶栏只留**看与筛**（搜索/筛选/分组/排序/折叠）；**写操作与全局图标搬到这一行右端** ——
         这一行本来就空着大半，搬过来既不增行数、也不改任何功能的点击次数。
         搬过来的按钮 `v-if` 条件原样保留（新建/任务多选仍只在任务视图出现）。 -->
    <nav id="views" :class="{ 'batch-on': batchMode }">
      <button
        v-for="v in visibleViews"
        :key="v.id"
        class="vbtn"
        :class="{ on: curView === v.id || (v.id === 'active' && curView === 'cancelled') }"
        :data-log-badge="v.id === 'logs' && pendingDispatches.length ? String(pendingDispatches.length) : null"
        :title="v.id === 'logs' && pendingDispatches.length
          ? pendingDispatches.length + ' 份派单还在队列里（DSH 没开，没人取）—— 点进来看看'
          : null"
        @click="switchView(v.id)"
      >
        {{ v.label }}
      </button>
      <!-- 更多（2026-10-25 暮雨：“帮我搞个更多菜单，该折叠的就折叠”）——
           默认收起 7 个低频页签（问答 / 想法 / 阻塞 / 启动台 / 技能 / 插件 / 服务）；
           它们在设置里可自己勾（至少留 7 个在外面）。
           ⚠ 2026-12-07：`roadmap`（已改名「规划」）提进「日常」，不再在这里。
           ⚠ 停在被收起的页签里时，这个按钮显示**那一页的名字**并高亮 ——
             否则会出现"人在技能页、顶栏却没有任何高亮"的鬼状态。 -->
      <PopoverRoot v-if="moreViews.length" v-model:open="moreOpen">
        <PopoverTrigger as-child>
          <button class="vbtn more-btn" :class="{ on: curViewInMore }"
            :title="curViewInMore
              ? '你现在在“' + curViewLabel + '”—— 它是被收起的页签；点这里换别的'
              : '还有 ' + moreViews.length + ' 个页签收在这里：' + moreViews.map(v => v.label).join(' / ')">
            {{ curViewInMore ? curViewLabel : '更多' }}<span class="more-caret"><ChevronDown :size="16" aria-hidden="true" /></span>
          </button>
        </PopoverTrigger>
        <PopoverPortal>
          <!-- 2026-10-25 第二轮：暮雨拿系统菜单截图对比后否掉了第一版 ——
               “底下那坨文本把框挤长而且完全没必要”。所以：
               ① 去掉标题栏（“收起的页签”+ ✕）② 去掉底部说明段落
               ③ 说明改成一条**真能点**的菜单项“顶栏页签设置…”——
                  菜单里每一行都该能点，纯文本不该出现在下拉里。 -->
          <PopoverContent class="more-pop" align="start" :side-offset="6" :collision-padding="8"
            update-position-strategy="always">
            <button v-for="v in moreViews" :key="'mv-' + v.id" class="more-opt"
              :class="{ on: curView === v.id }" @click="pickMoreView(v.id)">
              <span class="more-tick"><Check v-if="curView === v.id" :size="14" aria-hidden="true" /></span>
              <span class="more-txt">{{ v.label }}</span>
            </button>
            <div class="more-sep"></div>
            <button class="more-opt more-set" @click="openViewsSetting">
              <span class="more-tick"><LayoutGrid :size="16" aria-hidden="true" /></span>
              <span class="more-txt">顶栏工作区…</span>
            </button>
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
      <span class="views-grow"></span>
        <Button v-if="isTaskView" variant="primary" size="tool" class="pri" title="新建任务（走完整表单）" @click="openNew">+ 新建</Button>
        <!-- 2026-11-28 暮雨：“带保存图标的『备份』按钮太容易误导 —— 10000 人里 9999 个会觉得它是保存；
             但方寸没有任何保存功能，只有本地备份和 git 同步。” 不再用 💾（软盘 = 全世界的保存符），
             直接写“备份”两个字；状态点/转圈照旧。 -->
        <Button variant="ghost" size="tool" class="ghost backup-btn" :class="bkDotClass" :title="bkTooltip" @click="showBackup">
          <span v-if="bkBusy" class="bk-spin"><LoaderCircle :size="16" aria-hidden="true" /></span>
          <span v-else class="bk-txt">备份</span>
          <span v-if="bkAlert" class="bk-alert-dot"></span>
        </Button>
        <Button v-if="ncReady" variant="ghost" size="tool" class="ghost nc-bell" title="通知中心" @click.stop="ncToggle">
          <span><Bell :size="16" aria-hidden="true" /></span>
          <!-- 2026-12-09：未读数不再挂在铃铛上（用户：「防止通知和待我处理双重干扰」）。
               数已经进「待我处理」那一行，点它一样能到通知中心 —— 同一个数字只说一次。 -->
        </Button>
        <!-- 架构图草稿收件箱（2026-12-06 · 用户：「天天提示我有 DSH 草稿还没收，根本没做收件箱入口」）：
             原来只有**打开架构图面板**时顶部才浮一条「收这张草稿」，还只能收第一张。
             现在顶栏常驻一枚「草稿 N」：点开是全部待收草稿的清单，逐张收；
             0 张时整个入口不出现（不拿 0 占位）。 -->
        <PopoverRoot v-if="archInbox.length" v-model:open="archInboxOpen">
          <PopoverTrigger as-child>
            <Button variant="ghost" size="tool" class="arch-inbox-chip" data-arch-inbox-chip
              :title="archInbox.length + ' 张 DSH 交回的架构草稿还没收 —— 点开逐张收（关窗口也不丢）'">
              草稿 <span class="arch-inbox-n">{{ archInbox.length }}</span>
            </Button>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent class="arch-inbox-pop" align="end" :side-offset="6" :collision-padding="8">
              <div class="aip-head">DSH 交回的架构草稿（收下 = 打开看这张图并标记已收）</div>
              <button v-for="d in archInbox" :key="d.nonce || d.file" class="aip-row" :data-aip-row="d.nonce || d.file"
                @click="archInboxOpen = false; adoptArchDraft(d)">
                <span class="aip-title">{{ d.title || d.nonce }}</span>
                <span class="aip-go">收 <ArrowRight :size="14" aria-hidden="true" /></span>
              </button>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <!-- 待我处理（2026-12-03）：四类“还等你动手”的东西汇成一个数字。
             0 条时整个入口不出现 —— 不拿“0”占位，那会被读成“这里有东西要看”。 -->
        <PopoverRoot v-if="todoTotal > 0" v-model:open="todoOpen">
          <PopoverTrigger as-child>
            <Button variant="ghost" size="tool" class="todo-chip" data-todo-chip
              :title="'还有 ' + todoTotal + ' 件等你处理' + (todoSignTotal ? '（其中 ' + todoSignTotal + ' 件等你签字）' : '') + '：' + todoRows.map((r) => r.label + ' ' + r.n).join(' / ')">
              待我处理 <span class="todo-total">{{ todoTotal }}</span>
            </Button>
          </PopoverTrigger>
          <PopoverPortal>
            <PopoverContent class="todo-pop" align="end" :side-offset="6" :collision-padding="8">
              <div class="todo-head">这些都在等你动手</div>
              <!-- 2026-12-26（卡 f92cc012）：签字单独一组 —— 用户 11-16 原话“我根本不知道签字环节在哪里”。
                   四种签字真身各一处，这里只列数 + 一跳，不替他决定先签哪个。 -->
              <template v-if="todoSignRows.length">
                <div class="todo-sec" data-todo-sec="sign"><TriangleAlert :size="14" aria-hidden="true" /> 等你签字（点进去直接签）</div>
                <button v-for="row in todoSignRows" :key="row.id" class="todo-row todo-row-sign"
                  :data-todo-row="row.id" @click="goTodo(row.id)">
                  <span class="todo-n">{{ row.n }}</span>
                  <span class="todo-t">{{ row.label }}</span>
                  <span class="todo-go">去签字 <ArrowRight :size="14" aria-hidden="true" /></span>
                </button>
              </template>
              <template v-if="todoHandleRows.length">
                <div v-if="todoSignRows.length" class="todo-sec" data-todo-sec="handle">还有这些等你处理</div>
                <button v-for="row in todoHandleRows" :key="row.id" class="todo-row" :data-todo-row="row.id"
                  @click="goTodo(row.id)">
                  <span class="todo-n">{{ row.n }}</span>
                  <span class="todo-t">{{ row.label }}</span>
                  <span class="todo-go">处理 <ArrowRight :size="14" aria-hidden="true" /></span>
                </button>
              </template>
            </PopoverContent>
          </PopoverPortal>
        </PopoverRoot>
        <Button variant="ghost" size="tool" title="诊断日志（应用日志文件尾部 + 打开目录）" @click="toggleAppLogPanel"><ClipboardList :size="16" aria-hidden="true" /></Button>
        <!-- 2026-10-25：页签行已经满了（10 个页签 + 新建/备份/通知/日志/多选/⚙/刷新），
             这三个低频操作打包成一组 ——
             换行时**整组一起下去**，不会出现“刷新”孤零零掉到第三行开头那种样子。 -->
        <span class="views-ops">
        <!-- 任务多选同样只在看板/归档有意义（批量改状态/归档作用于看板列） -->
        <Button v-if="isBoardView" variant="ghost" size="tool" class="ghost batch-mode-btn" :class="{ active: batchMode }" @click="toggleBatchMode">
          <span v-if="!batchMode"><ListChecks :size="14" aria-hidden="true" /> 任务多选</span>
          <span v-else><ListChecks :size="16" aria-hidden="true" /> <i style="color:#fff">{{ selectedBatch.length || 0 }}</i></span>
        </Button>
        <!-- ⚠ 2026-11-18 实测（截图目检）：**不要**再往这一行右侧加一枚独立按钮。
             第一稿加过「▦ 日常」，结果这一行已经排满 10 个页签 + 新建/备份/通知/日志/多选/⚙/刷新，
             它被挤到视口外（截图里根本看不见）—— 又是"加了个入口等于没加"。
             入口留在「更多 ▾」里（那条菜单永远可见），设置页也有一个。
             ↑ 教训记在这里，别再手滑把 ⚙ 也一起注释掉（本轮已犯过一次，39 条断言全红）。 -->
        <Button variant="ghost" size="tool" title="设置" aria-label="设置" @click="showSettings"><Settings :size="16" aria-hidden="true" /></Button>
        <!-- 重读全部数据（2026-10-25 暮雨：“顶栏加一个真的『重读全部数据』，而且要明确写"刷新"，
             不然用户会以为是第二个同步按钮”）。
             ⚠ 三条硬要求：
               ① **文字必须写“刷新”**，不能只有 ⟳ —— 左上那个 ⟳ 是“自仓 git 同步”，纯图标一定被认成一样的东西；
               ② 转的是**字符**不是按钮本体（check-button-styles ④ 守着）；
               ③ 外部改动（agent 经 MCP 写卡、手改 md）只有点这里才会反映到界面 —— 这是它存在的唯一理由。
             位置刻意放最右：页签行本来就在临界点，放中间会把“☑ 任务多选”和 ⚙ 拆成孤儿。 -->
        <Button variant="ghost" size="tool" class="ghost refresh-all" :class="{ busy: refreshBusy }" :disabled="refreshBusy"
          :title="'重读全部数据：任务 / 项目 / 日志 / 待办 / 想法 / 方针 / 阻塞链 / 通知\n（这不是同步 —— 同步是左上那个 ，它只拉方寸自己的 git 仓库）'"
          @click="refreshAllData">
          <span class="ico-glyph" :class="{ spinning: refreshBusy }"><LoaderCircle :size="16" aria-hidden="true" /></span>
          <span class="refresh-all-txt">{{ refreshBusy ? '刷新中' : '刷新' }}</span>
        </Button>
        </span>
    </nav>

    <!-- 错误条（2026-09-22，用户第 8 条）：任何失败都在这里有痕迹。
         main.ts 的 window.onerror / unhandledrejection 上报广播过来，
         由主进程落盘到 userData/logs，这里给一个用户可见的出口。 -->
    <div v-if="appErrors.length" class="errbar">
      <span class="errbar-ico"><TriangleAlert :size="16" aria-hidden="true" /></span>
      <span class="errbar-msg" :title="appErrors.map(e => '[' + e.scope + '] ' + e.message).join('\n')">
        {{ appErrors[appErrors.length - 1].message }}
        <b v-if="appErrors.length > 1">（共 {{ appErrors.length }} 条）</b>
      </span>
      <Button variant="ghost" size="tool" @click="toggleAppLogPanel">{{ appErrOpen ? '收起' : '查看日志' }}</Button>
      <Button variant="ghost" size="tool" @click="openAppLogDir">打开日志目录</Button>
      <Button variant="ghost" size="tool" title="清空错误条（日志文件不受影响）" @click="appErrors = []">忽略</Button>
    </div>
    <div v-if="appErrOpen" class="errpanel">
      <div class="errpanel-head">
        <span>日志文件：<code>{{ appLogFile || '（未取到）' }}</code></span>
        <Button variant="ghost" size="tool" @click="copyAppLogPath">复制路径</Button>
        <Button variant="ghost" size="tool" @click="openAppLogDir">打开目录</Button>
        <!-- 收起按钮必须长在这里：上一条“忽略”会清空 appErrors，而“收起”原先只存在于
             errbar 里（v-if="appErrors.length"）—— 一按忽略，errbar 整条消失，
             日志抽屉就再也关不掉了（用户 2026-09-25 第 4 条）。 -->
        <Button variant="ghost" size="tool" title="关闭日志抽屉" @click="appErrOpen = false">收起</Button>
      </div>
      <pre class="errpanel-body">{{ appLogTail.join('\n') || '（日志为空）' }}</pre>
    </div>

    <!-- Batch action bar：固定悬浮在内容区顶部居中，紧邻右上角批量按钮的视线范围 -->
    <div v-if="batchMode" class="batch-bar">
      <span class="batch-count">已选 {{ selectedBatch.length }}</span>
      <span v-if="isBoardView" class="batch-hint">点看板上的状态栏 = 整组选中，再点一下取消</span>
      <Button variant="ghost" size="tool" class="ghost" @click="toggleSelectAll">{{ selectedBatch.length === filteredTasks.length ? '取消全选' : '全选' }}</Button>
      <div class="batch-actions">
        <Button variant="ghost" size="tool" class="ghost" @click="batchSetStatus('待办')">待办</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="batchSetStatus('进行中')">进行中</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="batchSetStatus('待验收')">待验收</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="batchSetStatus('完成')">完成</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="batchSetStatus('驳回')">驳回</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="executeBatchArchive">归档</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="openBatchPostpone"><Calendar :size="14" aria-hidden="true" /> 改期</Button>
        <Button variant="danger" size="tool" class="danger" title="批量删除（会二次确认，进入 trash 可人工找回）" @click="executeBatchDelete">删除</Button>
      </div>

      <!-- 批量改期面板（2026-10-18 Bundle A“超期任务批量改期”）。典型路径：
           顶栏日期筛选选“超期”→ 批量模式 → 全选 → 📅 改期 —— 堆了一堆过期的卡一次推走。
           写入沿用既有 batchEdit → updateTask（fm.deadline 直改 + 乐观锁 + logActivity 逐条留痕），
           不加新 IPC；改完 isOverdue 按 deadline 重算，卡面“逾期 N 天”标识自动消失。
           改期不是破坏性动作（随时可再改回），不做二次确认；超期筛选本身不含终态卡。 -->
      <div v-if="batchPostponing" class="bp-panel">
        <span class="bp-label">把选中的 {{ selectedBatch.length }} 个任务改期到</span>
        <input type="date" v-model="batchPostponeDate" class="log-filter bp-date" title="目标截止日" />
        <Button variant="ghost" size="tool" class="ghost" @click="batchPostpone(batchPostponeShift(7))">+7 天</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="batchPostpone(batchPostponeShift(30))">+30 天</Button>
        <Button variant="success" size="tool" class="ok" title="把选中任务的截止日改成上面选的日期" @click="batchPostpone(batchPostponeDate)">确定改期</Button>
        <Button variant="ghost" size="tool" class="ghost" @click="batchPostponing = false">收起</Button>
      </div>

      <Button variant="ghost" size="tool" class="ghost" @click="selectedBatch = []; batchMode = false">取消</Button>
    </div>

    <!-- 归档区按状态快选（2026-10-17 暮雨第 1 条；第 2 条重做交互）：
         “我想一键全选已完成的归档任务，然后删掉它们”—— 原来要先开多选、再逐个点，
         上百张卡根本点不完。这里把"选"这一步按状态批量做掉；"删"仍然留给批量栏，
         破坏性动作不做成一键（多一步是刻意的）。
         2026-10-17 暮雨第 2 条：首版点一个状态会**冲掉**上一组的选择（selectedBatch = ids 整桶替换），
         用户原话“每次至多只能批量选一组，其他的都被自动取消勾选”。改成了全世界通用（邮箱 / 网盘 / Wiki）
         的那套语言：① 开头一个方框，点一下全选当前看到的、再点一下全不选，部分选中时框呈横线（indeterminate）；
         ② 状态按钮改成**叠加勾选**：点“完成”再点“待办”= 两组都在选，再点一下“完成”= 只取消完成组；
         ③ 该组全在选时按钮点亮，一眼能看出选了哪几组。 -->
    <div v-if="curView === 'archive' && filteredTasks.length" class="aq-bar">
      <label class="aq-master" title="点一下 = 全选当前看到的任务；再点一下全部取消。部分选中时框里呈横线（和邮箱一样）">
        <input type="checkbox"
          :checked="archiveAllSelected"
          :indeterminate="archiveSomeSelected"
          @change="toggleArchiveSelectAll" />
        <span>全选</span>
      </label>
      <span class="aq-label">按状态快选</span>
      <Button
        variant="ghost"
        size="tool"
        v-for="s in STATUSES"
        :key="'aq-' + s"
        class="ghost aq-btn"
        :class="{ on: archiveStatusAllSelected(s) }"
        :disabled="archiveStatusCount(s) === 0"
        :title="archiveStatusCount(s)
          ? (archiveStatusAllSelected(s) ? `再点一下 = 取消这 ${archiveStatusCount(s)} 个“${s}”（其他选择保留）` : `把这 ${archiveStatusCount(s)} 个“${s}”加进选择（不影响已选的）`)
          : `归档区里没有“${s}”任务`"
        @click="selectArchiveByStatus(s)"
      >{{ s }}<i class="aq-n">{{ archiveStatusCount(s) }}</i></Button>
      <span class="aq-hint">选择可叠加：点完一个状态再点下一个，已选的不丢；选完用上方批量栏的“删除”清掉</span>
    </div>

    <!-- Archive hint -->
    <div v-if="curView === 'archive' && showArchiveHint" class="archive-hint">
      <span><ClipboardList :size="14" aria-hidden="true" /> 归档视图：这里只显示已经移进归档文件夹（<code>task-data/archive/</code>）的任务 —— 算不算归档，只看文件在不在这儿，不看任务状态。归档只能由你亲自决定，方寸不会自动执行。</span>
      <Button variant="ghost" size="tool" @click="closeArchiveHint">知道了</Button>
    </div>


    <!-- 视图切换器（页头，2026-09-28 用户第 ① 条 + 卡 033）。
         刻意**不塞进顶栏**：顶栏已经有 9 个控件，再加一个横排按钮组只会更挤。
         页头只有一行，左边是"换一种摆法"，右边用一句话说明这个摆法擅长什么 ——
         用户不必先点一遍才知道两个视图差在哪。
         ⚠ 2026-11-28：看板子页（看板 / 已取消）也住这一行。暮雨原话：
            「已取消现在的位置太尴尬了……这玩意本来就是看板的子页面，早就应该到看板里呆着了」。
            所以它从顶栏页签搬到这里：**和「看板」并排**，语义是“看哪一页”，
            不是筛选栏里一个孤零零的「已取消」按钮（那个会被读成“执行取消”）。 -->
    <div v-if="viewOptions.length || isBoardSubpage" class="pagehead"
      :class="{ 'board-head': isBoardView || isBoardSubpage }">
      <div v-if="isBoardSubpage" class="viewsw board-subnav" role="group" aria-label="看板子页">
        <button class="vsb" :class="{ on: curView === 'active' }"
          title="看板：所有状态列（已取消除外），拖卡片即改状态"
          @click="switchView('active')">看板</button>
        <button class="vsb" :class="{ on: curView === 'cancelled' }"
          :title="cancelledCount
            ? '已取消的卡（' + cancelledCount + ' 张）—— 这些卡决定不做了，随时可以还原'
            : '已取消的卡 —— 这里现在没有卡（不是“取消失败”）'"
          @click="switchView('cancelled')">已取消<template v-if="cancelledCount"><span class="bsub-n">{{ cancelledCount }}</span></template></button>
      </div>
      <span v-if="isBoardSubpage && viewOptions.length" class="pagehead-sep" aria-hidden="true"></span>
      <div v-if="viewOptions.length" class="viewsw">
        <button
          v-for="o in viewOptions"
          :key="o.v"
          class="vsb"
          :class="{ on: currentViewMode === o.v }"
          @click="setViewMode(o.v)"
        >{{ o.label }}</button>
      </div>
      <!-- 卡片墙专用开关（2026-10-10 用户要求）：一张卡的信息再多，一百多张平铺也是压迫。
           默认关（不动旧行为）；只作用于卡片墙，列 / 列表两种摆法不受影响。
           开关状态与分区折叠都记进 prefs，下次打开还是你上次那样。 -->
      <label v-if="isBoardView && boardView === 'cards'" class="pvw-switch"
        title="只显示状态不是“完成 / 驳回”的任务；被过滤空的整个分区会一起收起。这个开关只影响信息卡墙。">
        <input type="checkbox" class="pvw-switch-chk" :checked="cardWallOpenOnly"
          @change="toggleCardWallOpenOnly($event)" />
        <span>只看未完成</span>
      </label>
      <span class="pagehead-hint">{{ pageheadHint }}</span>
    </div>

    <!-- 看板横幅（超期归档 + 驳回返工台 + 待验收欠条）：已切到 components/BoardBanners.vue
         （App.vue 拆分第二刀，2026-10-30）。状态仍在 App，组件只接 props / 发事件。 -->
    <BoardBanners v-if="curView === 'active'"
      :archive-days="archiveDays" :archive-overdue="archiveOverdue"
      :review-pending="reviewPending" :review-open="reviewOpen" :review-hidden="reviewHidden"
      @archive-now="runArchiveOverdue()"
      @archive-skip="archiveOverdue = { count: 0, items: [] }"
      @toggle-review="reviewOpen = !reviewOpen" @hide-review="reviewHidden = true"
      @accept-card="reviewVerdict($event, 'accept')" @reject-card="reviewVerdict($event, 'reject')" />

    <!-- 成本（2026-11-28）：单开一页。原来是问答页最底下那张报表 —— 用户找账要翻到底，
         问答页也被报表撑长。数据/口径仍走同一个 composable（`askCtl`），只是换个页放。 -->
    <CostView v-if="curView === 'cost'" :key="viewEpoch" :ctl="askCtl" />

    <!-- 推荐执行（2026-12-06）：跨项目短清单 —— 一条推荐先做 + 最多 3 条建议事项 + 在等谁 + 这次不看。
         数据自取（loadTasks / getBlockerChains / plansGet / blockersOverview），不新增数据模型；
         点击只往回发意图：开卡 / 去作战计划 / 去阻塞页。 -->
    <TodayView v-if="curView === 'today'" :key="viewEpoch"
      @open-task="openTaskById" @goto-plan="gotoPlanFromBand" @goto-blockers="switchView('blockers')" />

    <BoardView v-if="curView === 'active' || curView === 'archive'" :key="viewEpoch" :ctl="boardViewCtl" />

    <!-- 已取消（2026-11-27）：独立页面，不再往看板旁边挤一列。
         2026-11-28：从顶栏页签降为**看板子页**（入口在看板页头的「看板 | 已取消」切换）。 -->
    <CancelledView v-else-if="curView === 'cancelled'" :key="viewEpoch" :tasks="tasks"
      :project-name-of="projectNameOf" @open="openCancelledTask" @restore="restoreTask" />

    <!-- Project view -->
    <ProjectsView v-else-if="curView === 'projects'" :key="viewEpoch" :ctl="projectsCtl" />

    <!-- 技能安装专区（2026-09-26 卡 038）：不做插件市场，就是一块“看得见 + 能复制”的说明面板 -->
    <!-- 技能安装专区（2026-10-23 拆成组件 · 拆分计划第 1 批第 6 块）。
         四个注入项都不是数据，而是这一页没有的能力：提示条 / 复制 / 拖拽心跳 / 心跳状态。 -->
    <SkillsView v-else-if="curView === 'skills'" :key="viewEpoch"
      :toast="showToast" :copy="copyWithToast" :pulse="dragPulse" :drag-alive="dragAlive"
      :goto="navigateTo" />

    <!-- 插件（2026-11-20）：DSH 插件 + MCP 接入材料。整页只读、只给材料，
         数据由组件自己 onMounted 拉（两条通道：mcpDshPlugin / mcpInfo）。 -->
    <PluginsView v-else-if="curView === 'plugins'" :key="viewEpoch" :toast="showToast" :app-version="appVersion" />

    <!-- 服务 / 端口（2026-09-26 卡 006）：用户选的是 A 档 —— 只读监控 + 冲突预警，绝不杀进程 -->
    <!-- 服务/端口（2026-10-23 拆成组件 · 拆分计划第 1 批第 5 块）。
         它自己 onMounted 加载；toast 由本文件注入（提示条是全站状态，不归这一页）。 -->
    <ServicesView v-else-if="curView === 'services'" :key="viewEpoch" :toast="showToast" />

    <!-- 回收站（2026-09-26 卡 034）：数据一直在 task-data/.trash，此前缺的只是界面入口 -->
    <!-- 回收站（2026-10-23 拆成组件 · 拆分计划第 1 批第 8 块）。
         视图 + 两个弹窗 + 240 行脚本整块搬；它自己 onMounted 加载，toast 由本文件注入。 -->
    <TrashView v-else-if="curView === 'trash'" :key="viewEpoch" :toast="showToast" />


    <!-- Blockers view: 2026-09-23 改为按阻塞源分组（用户第 4 条） -->
    <!-- 阻塞源（2026-10-22 拆成组件 · 拆分计划第 1 批第 2 块：只吃一个数据源、零交互）。
         为什么不是方案原定的 calendar —— 见 BlockersView.vue 头部的实测。 -->
    <BlockersView v-else-if="curView === 'blockers'" :key="viewEpoch" :chains="blockerChains"
      @open-task="openTaskById" @finish-task="finishTaskById"
      @dispatch-task="dispatchTaskToDsh" @open-plan="openPlanFromBlocker" />

    <!-- 决策卡（2026-10-12 AI 规划包第 3 件；2026-10-14 术语白话化 + UI 基座第 ④ 步第一单）：
         定下来的事都在这——事情 / 哪天定的 / 还算不算数 / 出处。数据 = task-data/decisions.md
         （与 Python CLI 双腿同文件）；三态不挂任务状态机：决策不流转。
         整块视图已切到组件 `components/DecisionBoard.vue`（shadcn-vue 口径）——
         ⚠ 不写在 App.vue 里的原因是硬的：`tailwind.config.js` 的 `content` **不能扫 App.vue**
           （`.fixed`/`.hidden` 这类同名老类名会凭空生成规则、全仓观感漂移）。 -->
    <DecisionBoard :key="viewEpoch"
      v-else-if="curView === 'decisions'"
      id="board"
      class="decisions-view"
      :focus-deck="decisionFocusDeck"
      @clear-deck-focus="decisionFocusDeck = ''"
      @notify="showToast"
    />

    <!-- 帮助手册（2026-10-12 暮雨第 4 条：“想加其他主按钮，比如首页、帮助手册、同步”）——
         做**视图内**的离线手册页，不引外部 HTML 文件：
         ① 与其它视图同一套渲染与主题，暗色/亮色自动跟随，不用再维护第二份样式；
         ② 打包不用管额外静态资源路径（file:// 下引外部 HTML 最容易踩路径坑）；
         ③ 内容全部是静态事实，**不假装**能调什么 —— 数据是你自己的，手册只说"在哪里、怎么用"。
         ⚠ 界面文案不得带 Markdown 标记（`.、`**`、反引号）—— `check-ui-copy` 会判红，
           要展示键名/路径就用 `<code>`。 -->
    <!-- 帮助手册（2026-10-22 拆成组件 · 拆分计划第 1 批第 1 块：纯静态、零状态、真好验）。
         样式仍在下面全局 <style> 里，组件不带样式 —— 所以拆完像素不变。 -->
    <HelpView v-else-if="curView === 'help'" :key="viewEpoch" :version="appVersion" @home="goHome" @about="openAbout" />

    <!-- Todos view -->
    <!-- 想法（2026-10-22 · 念头没有家）：随手记一句，之后决定 做 / 搁置 / 不做。
         刻意做得很轻 —— 没有优先级、没有截止日、不归属项目、不进逾期、不进待办。
         一旦给它加上这些，它就又变成待办了（那正是"放不下"的原因）。 -->
    <IdeasView v-else-if="curView === 'ideas'" :key="viewEpoch" :ctl="ideasCtl" />

    <!-- 记忆（2026-11-17）· 暮雨：“界面和 MCP 工具必做”
         只读：写走 agent 落盘。界面上不给“新建记忆” —— 一给就会诱导写摘要，
         而摘要恰好破坏这条记忆的价值（原文逐字才是价值本体）。 -->
    <MemoryView v-else-if="curView === 'memory'" :key="viewEpoch" :focus-pending="memFocusNonce"
      :focus-project="memProjectFocus" :focus-project-nonce="memProjectFocusNonce" />

    <!-- 待办（2026-10-23 拆成组件 · 拆分计划第 1 批第 10 块）。
         数据与动作在 composables/useTodos.ts，模板在 views/TodosView.vue；
         `#board.todos-view` 这层壳由组件根元素带着（视图互斥与几何断言都按它选）。 -->
    <TodosView v-else-if="curView === 'todos'" :key="viewEpoch" :ctl="todoViewCtl" />

    <!-- 转换确认（2026-10-09 用户第 1 条）：把“源怎么办”从隐含约定变成看得见的勾选项。
         默认不勾 = 源原样保留（卡 004 铁律）；勾了才顺手收掉重复源 ——
         日志侧 = 现成“已归档”分区（可找回），待办侧 = 折叠“已转出”（可撤销）。 -->
    <ConvertModal v-if="convAsk_" :ctl="convertCtl" />

    <!-- 待办编辑弹窗（2026-09-25 第 12、14 条）：大框，写长内容不憋屈；已完成也能改 -->
    <TodoEditModal v-if="todoEdit_" :ctl="todoCtl" />
    <!-- 待办确认框（2026-12-19 返工）：替代原生 window.confirm，样式与全站弹窗一致 -->
    <TodoConfirmDialog v-if="todoConfirm_" :ctl="todoViewCtl" />

    <!-- Logs view
         ⚠ `v-if` 而**不是** `v-else-if` —— 这是硬约束，别改回去。
         下面 convAsk_ / todoEdit_ 两个 `.overlay` 带 v-if，**插在本行之前**：
         写成 v-else-if 时 Vue 会把它们当成链的上一环，于是
         “待办编辑弹窗开着”就等价于“日志页不渲染”—— 用户点页签看到的是**空白**。
         2026-10-14 真点击 e2e 解锁后实测到的（此前这一层恒 SKIP，从没验过）。 -->
    <!-- 执行日志（2026-10-23 拆成组件 · 拆分计划第 1 批第 11 块）。
         模板在 views/LogsView.vue；状态与动作、以及**所有日志弹窗**都还在本文件 ——
         弹窗必须能在任何视图下打开（从日历点一条日志就会调 openLog，那时 curView 不是 logs，
         弹窗若跟着组件走就会被 v-if 挡掉，点了什么也不会发生）。
         `#board.logs-view` 这层壳由组件根元素带着（视图互斥与几何断言都按它选）。 -->
    <LogsView v-if="curView === 'logs'" :key="viewEpoch" :ctl="logsViewCtl" />

    <!-- Launchpad view -->
    <LaunchpadView v-if="curView === 'launchpad'" :key="viewEpoch" :ctl="launchpadCtl" />

    <!-- 任务卡右键菜单（2026-10-14 第 ④ 步第二单）：
         已经变成**每张卡自己带的 reka-ui ContextMenu** —— 见 `components/TaskCardMenu.vue`。
         这里原先那份手搓浮层（`.ctx-backdrop` + `.ctx-menu` + `left: clientX/top: clientY`）整块删掉：
         它不翻转（贴边右键出屏）、没 Esc、并且菜单开着时全屏盖一层透明遮罩挡住 hover 与滚动。
         ⚠ ContextMenuRoot 不产生包裹元素，所以卡片 DOM 与布局一个像素没动。 -->

    <!--
      日志 / 待办右键菜单（2026-09-26 卡 037 第一批 · 用户口径）
      规格铁律（用户原话）：菜单是“出口加速器”，不是“入口加字段”；一层封顶、单项 ≤7；
      破坏性动作（删除）放最末且二次确认；任何“发给 AI / 智能总结”永不进菜单。
    -->
    <div v-if="ctxOther" class="ctx-backdrop" @click="closeOtherMenu" @contextmenu.prevent="closeOtherMenu"></div>
    <div v-if="ctxOther" class="ctx-menu ctx-other" :style="{ left: ctxOther.x + 'px', top: ctxOther.y + 'px' }">
      <template v-if="ctxOther.kind === 'log'">
        <div class="ctx-title">{{ ctxOther.item.title || ctxOther.item.id }}</div>
        <!-- 编辑（2026-10-11 用户：“直接右键日志居然不能编辑”）——
             任务卡菜单与待办菜单都有编辑，**只有日志漏了**，而它恰恰是最高频的动作。
             放最前面（原本第一项是“复制全文”）。 -->
        <Button variant="ghost" size="tool" @click="ctxOtherRun(editLogFromMenu)"><Pencil :size="14" aria-hidden="true" /> 编辑</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(copyLogFull)"><FileText :size="14" aria-hidden="true" /> 复制全文</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(copyLogMeta)"><Tag :size="14" aria-hidden="true" /> 复制带元信息（日期 + 项目）</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(copyAndDispatchLog)"><Upload :size="14" aria-hidden="true" /> 复制并标记已派</Button>
        <div class="ctx-sep"></div>
        <!-- “进行中”是手动开关（2026-09-28）：右键里也放一份，不进编辑页就能打/撤 -->
        <Button variant="ghost" size="tool" @click="ctxOtherRun(toggleLogRunning)"><Pause v-if="ctxOther.item.running" :size="14" aria-hidden="true" /><Play v-else :size="14" aria-hidden="true" />{{ ctxOther.item.running ? '撤销“进行中”' : '标为“进行中”' }}</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(toggleLogPin)"><Pin :size="14" aria-hidden="true" />{{ ctxOther.item.pinned ? '取消置顶' : '置顶' }}</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(changeLogProject)"><Tag :size="14" aria-hidden="true" /> 改项目归属…</Button>
        <!-- 归档从右键里撤掉（2026-10-11）：加“编辑”后菜单到了 9 项，**超了当初定的“单项 ≤7”**。
             归档只是一个状态变更，日志卡本身就有入口，右键这份是重复的；
             复制类那两项各有各的场景，不该动。 —— 保持 7 项 + 破坏性动作单列。 -->
        <div class="ctx-sep"></div>
        <Button variant="ghost" size="tool" class="danger" @click="ctxOtherRun(runDestroyLog)"><Trash2 :size="14" aria-hidden="true" /> 彻底删除（二次确认）</Button>
      </template>
      <!-- 看板分区空白右键（2026-10-17 暮雨第 3 条）：只有“新建”一项 ——
           列级要不出别的动作（改状态/删除都是卡片级的事），一层的菜单不凑数。 -->
      <template v-else-if="ctxOther.kind === 'column'">
        <div class="ctx-title">{{ ctxOther.item.status }}</div>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(newTaskInColumn)"><Plus :size="14" aria-hidden="true" /> 在此列新建任务</Button>
      </template>
      <template v-else>
        <div class="ctx-title">{{ ctxOther.item.title || '(无标题)' }}</div>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(toggleTodoPin)"><Pin :size="14" aria-hidden="true" />{{ ctxOther.item.pinned ? '取消置顶' : '置顶' }}</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(copyTodoText)"><FileText :size="14" aria-hidden="true" /> 复制内容</Button>
        <Button variant="ghost" size="tool" @click="ctxOtherRun(editTodoFromMenu)"><Pencil :size="14" aria-hidden="true" /> 编辑</Button>
        <div class="ctx-sep"></div>
        <Button variant="ghost" size="tool" class="danger" @click="ctxOtherRun(deleteTodoFromMenu)"><Trash2 :size="14" aria-hidden="true" /> 删除待办</Button>
      </template>
    </div>

    <!-- 改项目归属（卡 037 右键菜单）—— 应用内轻浮层，不用 Electron 不实现的 prompt -->
    <LogProjectPicker v-if="logProjectPicker" :ctl="logProjectCtl" />

    <!-- 按日期清理回收站（2026-10-17 暮雨第 2 条：“我可以选择特定日期，删除此之前的所有内容”）。
         与“清理已归档日志”同一套交互：先预览命中条数，再确认；差别是这里的删除**不可撤销**
         （删的是回收站里的文件本身），所以文案必须把这件事说满，不能含糊。 -->
    <!-- 回收站“按日期清理”弹窗已搬进 views/TrashView.vue -->


    <LogPurgeModal v-if="logPurgeOpen" :ctl="logPurgeCtl" />

    <!-- Review modal（2026-10-25：待审批 / 待验收共用，文案按 kind 切换） -->
    <ReviewModal v-if="reviewModal" :ctl="reviewCtl" />

    <!-- 关于（左上角方形 LOGO 入口）2026-09-25 用户第 12 条：另一款自有产品有、方寸没有
         2026-10-31（暮雨第 10 条）：原来只有版本号 + 一句"数据是你的"，没有简介、作者、版权、
         免责声明、使用手册入口 —— “但凡抄自家产品隔壁同类产品和另一款产品款自有产品款产品都不至于这么惨”。
         现在补齐：是什么 / 谁做的 / 什么许可 / 会花钱的地方 / 三个配套入口。 -->
    <AboutModal v-if="aboutOpen" :ctl="aboutCtl" />


    <!-- 绑定附属日志（2026-10-30 暮雨第 4 条；第 2 条二次返工）：
         一篇主日志带若干附属，关系落盘。候选来自**全量日志**，弹窗自己有
         关键词 / 项目 / 状态 / Agent / 优先级 / 日期六个可叠加条件 ——
         不再受主界面筛选影响，也不再是一张没有查询能力的裸名单。 -->
    <LogAttachModal v-if="logAttachTarget" :ctl="logAttachCtl" />

    <LogPreviewModal v-if="logPreview" :ctl="logPreviewCtl" />

    <!-- 回收站正文预览（2026-09-26 用户：“每个卡片都是不能点的死卡”）-->
    <!-- 回收站正文预览弹窗已搬进 views/TrashView.vue（与它的视图同一处） -->


    <!-- Task preview modal -->
    <TaskPreview v-if="previewTask" :ctl="taskPreviewCtl" />

    <!-- Roadmap view -->
    <!-- Calendar view -->
    <!-- 日历（2026-10-23 拆成组件 · 拆分计划第 1 批第 4 块）。
         状态与算法在第 3 块已进 composables/useCalendar.ts，组件自己调它 ——
         这里只需给三份数据 + 接五个动作（组件只收集意图，落盘/开弹窗都留在本文件）。 -->
    <CalendarView v-if="curView === 'calendar'" :key="viewEpoch"
      :tasks="filteredTasks" :todos="todos" :logs="logs"
      @assign-task="openCalAssignTask"
      @assign-todo="openCalAssignTodo"
      @reschedule="doCalReschedule"
      @open-card="openCard"
      @open-log="openLogById" />

    <!-- 路线图（2026-10-23 拆成组件 · 拆分计划第 1 批第 7 块）。
         它自己 onMounted 拉 roadmap + 里程碑；零交互（唯一按钮是页内“⟳ 刷新”）。 -->
    <!-- 规划页（2026-12-19 重做）：只留一个入口 —— 本地项目现状 + “让 DSH 做规划”。
         规划是一次 DSH 会话里的对话：不出现模式选择、待答问题、确认、导出这些把会话搬回方寸的东西。 -->
    <PlanningHomeView v-if="curView === 'roadmap'" :key="viewEpoch" :projects="projectStats"
      :mode="planMode" :ctl="projectsCtl" :shape-focus="shapeFocus" :plan-focus="planFocus" :law-focus="lawFocus"
      @plan-chat="dispatchPlanningChat"
      @plan-answer-ask="dispatchPlanAnswer"
      @open-task="openTaskById"
      @open-file="openPlanningFile"
      @execute-decision="dispatchPlanningDecision"
      @open-questions="openQuestionnaire"
      @open-legacy-plan="openLegacyPlanFromPlanning" @notify="showToast" />

    <!-- Edit modal -->
    <TaskEditModal v-if="editTask_" :ctl="taskEditCtl" />

    <!-- Log edit modal -->
    <!-- Policy edit modal -->
    <PolicyEditModal v-if="policyEdit_" :ctl="policyCtl" />

    <!-- 顶部工具栏工作区（2026-11-18）：三套预设 + 可拖拽自定义画布（保存/取消/上下限） -->
    <ViewLayoutModal v-if="viewLayoutOpen" :layout="viewLayout" :views="views" :presets="VIEW_PRESETS"
      @save="onViewLayoutSave" @close="closeViewLayout" @reset="onViewLayoutReset" />

    <!-- 结构地图一览（029）：**这是“结构地图在哪”的答案**。
         列出每个登记项目的状态 + 最后核实日期，点一行直接进方针卡改。 -->
    <!-- 方寸自绘架构图（2026-10-30，卡 task-20261030-002）：只读扫源码出的图。
         与“架构图”按钮（打开 archify 产物）并存：一个是看别人画的，一个是自己扫的。 -->
    <div id="arch-overlay" class="overlay" v-if="archOpen && archGraph" @mousedown.self="archOpen = false">
      <!-- 2026-12-06：这里原来浮一条「有 N 张 DSH 草稿还没收 / 收这张草稿」——
           它压在图种按钮上（用户截图里就是叠着的），而且只能收第一张。
           现在收件箱挪到顶栏常驻「草稿 N」里（点开逐张收），这里不再盖东西。 -->
      <ArchDiagram :graph="archGraph" :review="archReview" :repairs="archRepairs" :rejects="archRejects"
        :busy="archBusy" :elapsed="archElapsed" :version="archVersion" :approved="archApproved"
        :phase="archPhase" :last-run="archLast" :generated-at="archGeneratedAt" :mode="archMode"
        :artifact="archArtifactPath"
        :excluded="archExcluded.map(x => x.id)" :excluded-info="archExcluded"
        @close="archOpen = false" @export="exportSelfArch" @cancel="cancelSelfArch" @refresh="refreshSelfArch"
        @save-artifact="saveArchArtifact" @open-artifact="openArchArtifact"
        @exclude="excludeArchNode" @restore="restoreArchNode" @mode="switchArchMode"
        @approve="approveArch" @reject="rejectArch" @generate="generateSelfArch()" />
    </div>

    <QuestionnaireModal v-if="qnOpen" :initial-deck="qnFocusDeck"
      @close="qnOpen = false; qnFocusDeck = ''; refreshQnPending()"
      @open-work-orders="onOpenWorkOrders"
      @continue-plan="continuePlanFromDeck"
      @toast="(m, k) => showToast(m, k === 'error' ? 'error' : k === 'success' ? 'success' : 'info')" />

    <SMapModal :ctl="smapCtl" />

    <LogEditModal v-if="logEdit_" :ctl="logEditCtl" />

    <!-- 接力对话框（已搬进 components/RelayModal.vue） -->
    <RelayModal v-if="relay_" :ctl="relayCtl" />

    <!-- 全站共享应用内确认框（2026-12-23 · 卡 b2991aea）：替代各页签原生 window.confirm -->
    <AppConfirmDialog />
    <ShapeDraftLeaveDialog />

    <!-- 全组完成二次确认（2026-12-23）：照抄待办页 TodoConfirmDialog 的应用内确认框 -->
    <LogGroupConfirmDialog v-if="logGroupConfirm_" :ctl="logGroupConfirmCtl" />

    <!-- 指派时间（2026-09-22，用户第 6 条）：任务可设开始+截止时间段，待办只有到期日 -->
    <CalAssignModal v-if="calAssign_" :ctl="calCtl" />

    <!-- App edit modal (Launchpad) -->
    <!-- Data directory migrate modal -->
    <MigrateModal v-if="migrateTarget" :ctl="migrateCtl" />

    <!-- New project modal -->
    <ProjectNewModal v-if="projForm" :ctl="projCtl" />

    <!-- ══ AI 规划弹窗已删（2026-11-20 · D-149）：全走 DSH 调用，桌面 GUI 不再调模型。
         MCP 的 plan_draft 保留作其他平台弱支持（D-153），与这里无关。
         规划的正路：项目页「让 DSH 做规划」。 -->

    <!-- ══ 文档拆卡弹窗（2026-10-17 四件补立项之二）：粘贴文档全文 → AI 拆成待审批卡。
         同 mousedown.self 守卫（textarea 拖选滑出遮罩不误关）；同“待审批+ai-doc 审计”红线。
         ⚠ 2026-11-20 D-150：下一步改成 DSH 派单（不再调方寸模型），别顺手删。 -->
    <AiDocModal v-if="aiDocForm" :ctl="aiDocCtl" />

    <!-- ══ 花钱动作确认（2026-11-20）：调用 DSH / 模型前先讲清"可能产生真实费用"。
         可在弹窗里勾"不再提示"，也可在 设置 → Agent 里重新打开。
         视觉上这类按钮另带 `data-cost`（金色边 + ¥ 角标，见 app.css）。 -->
    <CostConfirmModal v-if="costAskForm" :ctl="costAskCtl" />

    <!-- ══ 规划管理弹窗（2026-10-16 第 1 项）：项目详情“🗂 规划”的入口。
         接 createPlan/listPlans/getPlan/decidePlanPoint 四条通道。
         决策点选定即留痕（选项+时间落任务文件）；再点其他选项=改选，留痕覆盖（decidedAt 刷新）。 -->
    <PlansModal v-if="plansModal" :ctl="plansCtl" />

    <AppEditModal v-if="editApp_" :ctl="appEditCtl" />

    <!-- 免责与知情声明（2026-10-16 暮雨第 1 条）。
         ⚠ 放在视图 `v-if/v-else-if` 链**之外**（链中间插一个带 v-if 的弹窗，会让它后面的
           视图整页不渲染 —— 这条踩过）。强制模式由组件自己锁死：不给遮罩关闭、拦 ESC、
           focus trap；这里只负责 open / mode / ack 三件事。 -->
    <DisclaimerDialog :open="disclaimerOpen" :mode="disclaimerMode" :acked-at="disclaimerAckedAt"
                      @close="disclaimerOpen = false" @ack="onDisclaimerAck" />

    <!-- ═══════════ Notification Center（通知中心，原型规格移植） ═══════════ -->
    <!-- 通知中心（2026-10-31 拆成 components/NotificationCenter.vue；状态仍在 useNotifications） -->
    <NotificationCenter v-if="ncOpen" :ctl="notificationsCtl" />

    <SettingsModal :ctl="settingsCtl" />

    <!-- ⚠ 2026-11-05 第 5 条：撤销条已挪到**左下角**，不再与 toast 抢顶部中心，
         `has-undo` 那个“下移一格”的开关随之退休。 -->
    <div id="toast" role="status" aria-live="polite" :class="[toast.type, { show: toast.show }]">{{ toast.msg }}</div>

    <!-- 撤销条（2026-10-21 暮雨报障：“点错了日志，把另一个日志点了完成，虽然撤销按钮在，
         但快捷键无用。左上角只有返回，没有撤销按钮”）。
         根因不是"没有撤销能力"，而是**撤销入口跟着卡片走**：一旦状态改成完成/归档，
         那条日志就滑到别的分区、甚至不在当前屏，人只能回头翻。误操作的回路必须
         **留在原地、留在眼前** —— 所以状态类动作成功后在这里挂一条，点一下就回去；
         Ctrl+Z 等价于点它（只在焦点不在输入框里时接管，见 onShortcutKeydown）。
         ⚠ 2026-11-01 暮雨第 2 条：“一直挂在顶上很烦，放个 5 秒就差不多了”——
           横幅只展开 5 秒（见 undo.ts 的 UNDO_BAR_MS），之后收成角上小胶囊；
           **撤销栈不丢**，Ctrl+Z 与历史面板照旧可用（"误点十分钟也该撤得回来"是 10-30 定的口径）。 -->
    <div id="undo-bar" v-if="undoBar && undoBarVisible" role="status" aria-live="polite">
      <span class="ub-text">{{ undoBar.label }}</span>
      <button v-if="undoCount > 1" class="ub-count" title="查看全部可撤动作（可以一次退回好几步）"
        @click="undoHistOpen = !undoHistOpen">共 {{ undoCount }} 步</button>
      <span class="ub-key" title="键盘快捷键：Ctrl+Z（焦点在输入框里也照样撤这一步数据动作）">Ctrl+Z</span>
      <button class="ub-btn" title="撤回上一步（同 Ctrl+Z）" @click="runUndo"><Undo2 :size="14" aria-hidden="true" /> 撤销</button>
      <button v-if="redoCount" class="ub-btn" title="重做上一步撤销（同 Ctrl+Y / 右键撤销按钮）" @click="runRedo"><Redo2 :size="14" aria-hidden="true" /> 重做</button>
      <button class="ub-x" title="不再提示这些可撤动作（不会替你撤回）" @click="dismissUndo"><X :size="16" aria-hidden="true" /></button>
    </div>
    <!-- 收起后的极小入口：撤销入口已固定在顶栏（← 返回 旁边），这里不再保留左下角小胶囊；
         条子收起后 Ctrl+Z 与顶栏「↩ 撤销」照旧可用（2026-11-28）。 -->
    <!-- 撤销历史（2026-10-30 暮雨第 5 条）：不只是"上一笔" —— 点哪一条就退到那一步之前。 -->
    <div id="undo-hist" v-if="undoHistOpen && undoCount" role="dialog" aria-label="可撤动作">
      <div class="uh-head">可撤动作（{{ undoCount }}）<span>点一条 = 把它及之后一起撤掉</span></div>
      <button v-for="h in undoHistory" :key="'uh-' + h.index" class="uh-row" @click="undoTo(h.index)">
        <span class="uh-i">{{ h.index + 1 }}</span>
        <span class="uh-l">{{ h.label }}</span>
        <span class="uh-t">{{ h.at ? new Date(h.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : '' }}</span>
      </button>
      <div class="uh-foot">
        <Button variant="ghost" size="tool" @click="undoHistOpen = false">收起</Button>
        <Button variant="danger" size="tool" class="danger" @click="dismissUndo(); undoHistOpen = false">全部忘掉（不撤回）</Button>
      </div>
    </div>

    <!-- Drag status picker -->
    <div class="drag-status-picker" v-if="draggingId" :style="pickerStyle">
      <div class="sp-title">拖到目标状态</div>
      <div
        v-for="s in STATUSES"
        :key="s"
        class="sp-bucket"
        :class="{ dragover: dragoverCol === s }"
        @dragover.prevent="dragoverCol = s"
        @drop="onDrop($event, s)"
      >
        <span class="sp-dot" :style="{ background: statusColor(s) }"></span>
        {{ s }}
      </div>
    </div>

    <!-- 全局搜索（2026-12-11）：Ctrl+K / 顶栏 🔍 打开；四源只读，关闭只改布尔 -->
    <GlobalSearchModal :open="gsOpen" :project="gsProject" @close="gsOpen = false" @open-hit="onGlobalHit" />

    <!-- First-run wizard -->
    <SetupWizard :ctl="wizardCtl" />
  </div>
</template>

<script setup lang="ts">
import { ArrowLeft, ArrowRight, ArrowUpDown, Bell, Calendar, Check, ChevronDown, ClipboardList, FileText, Hash, Home, LayoutGrid, ListChecks, LoaderCircle, Pause, Pencil, Pin, Play, Plus, Redo2, RefreshCw, Search, Settings, Tag, Trash2, TriangleAlert, Undo2, Upload, X } from 'lucide-vue-next'
import { askConfirm } from './appConfirm'
import { ref, computed, onMounted, onUnmounted, reactive, watch, nextTick, provide } from 'vue'
// parseCalDate 必须留着：openCalAssignTodo（在 App.vue，它开的是本文件的弹窗）用它把待办 due 转成日期。
// ⚠ 2026-10-23 抽 composable 时把它一起删了 → 只在“点待办上的 📅”这条路径炸 ReferenceError，
//   无头断言（当时没点过那个按钮）全绿、真 Electron 真点击当场红 2 条。两层都要跑的原因就是这个。
// ⚠ import 必须是**单行**：模板绑定守卫的正则是 /import[ \t]+([^'"]+?)[ \t]+from/
//   （`[ \t]` 不跨行），多行花括号写法它抓不到名字 → 把 parseCalDate 判成“调用了但未定义”。
import { parseCalDate, calISO, dayStart, addDays, rangeLabel, shiftRange } from './calendar'
import { toPlain } from '../shared/plain'
// 2026-12-05（卡 `续作单上下文再精简…703cee59`）：日志续作单的正文规则（纯函数，可机判）
import { buildLogDispatchMessage } from '../shared/logDispatchMessage'
import { SHAPE_DOC_SECTIONS, shapeUsableNextSteps } from '../shared/shapePlanning'
import { shouldMarkLogRunning } from '../shared/dispatchDelivery'
import { NO_PROJECT_ID } from '../shared/blockerWait'
import { guardShapeDraftLeave } from './composables/shapeDraft'
// 2026-12-21（拷问第二刀）：用户点“深入拷问”才拼这份任务书并开单独 DSH 会话（二次意见）
import { buildDeepInterrogationPrompt } from '../shared/interrogationDeep'
// UI 基座 Button（2026-11-17 A1）：老 .ghost 的默认档 = size "tool"（28/8/12px/内距 14）
import Button from './components/ui/Button.vue'
// Ctrl+Z 的归属判定（2026-11-12 第 3 条）：可编辑文本里撤字、其它地方撤数据动作。
import { decideUndoKey, isEditableTarget } from '../shared/undoKey'
// 核心判词词表与判定（唯一真源；界面与闸都从这里取，不许各自写死）
import { isUnjudged } from '../shared/coreVerdict'
// 撤销条中枢（全站一个）：日志/待办/决策都在改数据，谁改谁 offer，条子只此一条
import { undoBar, undoBarVisible, undoCount, undoHistory, redoBar, redoCount, offerUndo, dismissUndo, runUndo as runUndoCore, runUndoTo as runUndoToCore, runRedo as runRedoCore } from './undo'
// “整段被一对括号包住 = 模板占位”的单一来源（与契约读取、Python 侧同一规则）
import { statusClass } from '../shared/status'
import { renderBody } from './markdown'
import { readUiPref, saveUiPref } from './prefs'
// 「已取消」列的开关与终态口径（2026-11-24 K2）：判定只此一份，别处 import
import { CANCEL_STATUS, isClosedStatus } from '../shared/cancelColumn'
import { isFrozenTask } from '../shared/frozen'
// 2026-11-28：问卷「待答」口径只有一份（`shared/deckGroups.isPendingDeck`）。
// 这里原来自己写 `!approved && total > 0`，漏了 voided / replacedBy / archived ——
// 一卷已被作废的问卷让顶栏「问卷 1」挂了一整天（暮雨：「都没问卷了还显示一个 1」）。
import { isPendingDeck } from '../shared/deckGroups'
// 顶部工具栏工作区（2026-11-18）：布局算法是纯函数，放 shared 里好断言
// ⚠ import 必须单行（模板绑定守卫的正则不跨行）
import { MAX_VISIBLE, MIN_VISIBLE, PRESETS as VIEW_PRESETS, applyPreset, canonicalLayout, defaultLayout, describeLayout, normalizeLayout, resolveOrder, splitVisible, toggleVisible, type ViewLayout } from '../shared/viewLayout'
import { makeDirtyGuard, snapOf } from './dirtyGuard'
import { useTodos } from './composables/useTodos'
import { projectLabel } from './composables/useProjectNames'
import { useNotifications } from './composables/useNotifications'
import { useBoardColumns } from './composables/useBoardColumns'
import { useTripBoard } from './composables/useTripBoard'
import { useLogsView } from './composables/useLogsView'
import { useLogAttachments } from './composables/useLogAttachments'
import { useLogMaintenance } from './composables/useLogMaintenance'
import { useLogEditGuard } from './composables/useLogEditGuard'
import { useLogHistory } from './composables/useLogHistory'
import { useLogEditorSave } from './composables/useLogEditorSave'
import { useLogStatusActions } from './composables/useLogStatusActions'
import { useLogImport } from './composables/useLogImport'
import { useLogEditorOpen } from './composables/useLogEditorOpen'
import { useLogConvert } from './composables/useLogConvert'
import { useContextMenus } from './composables/useContextMenus'
import { useLogAux } from './composables/useLogAux'
import { useLogGroups } from './composables/useLogGroups'
import { useBackup } from './composables/useBackup'
import { useAsk } from './composables/useAsk'
import ArchDiagram from './components/ArchDiagram.vue'
import GlobalSearchModal from './components/GlobalSearchModal.vue'
import BoardBanners from './components/BoardBanners.vue'
import NotificationCenter from './components/NotificationCenter.vue'
import TaskPreview from './components/TaskPreview.vue'
import AboutModal from './components/AboutModal.vue'
import LogProjectPicker from './components/LogProjectPicker.vue'
import PolicyEditModal from './components/PolicyEditModal.vue'
import ViewLayoutModal from './components/ViewLayoutModal.vue'
import CalAssignModal from './components/CalAssignModal.vue'
import MigrateModal from './components/MigrateModal.vue'
import TodoEditModal from './components/TodoEditModal.vue'
import TodoConfirmDialog from './components/todo/TodoConfirmDialog.vue'
import SetupWizard from './components/SetupWizard.vue'
import LogEditModal from './components/LogEditModal.vue'
import RelayModal from './components/RelayModal.vue'
import LogPurgeModal from './components/LogPurgeModal.vue'
import LogPreviewModal from './components/LogPreviewModal.vue'
// 后三刀第一刀「浮层」收尾（2026-11-02/03）：剩下的弹窗全部只搬模板，
// 状态与动作仍住本文件；组件用 `xxxCtl` 转接，状态只有一份。
import ConvertModal from './components/ConvertModal.vue'
import ReviewModal from './components/ReviewModal.vue'
import LogAttachModal from './components/LogAttachModal.vue'
import TaskEditModal from './components/TaskEditModal.vue'
import SMapModal from './components/SMapModal.vue'
import ProjectNewModal from './components/ProjectNewModal.vue'
import AiDocModal from './components/AiDocModal.vue'
import CostConfirmModal from './components/CostConfirmModal.vue'
import AppConfirmDialog from './components/AppConfirmDialog.vue'
import ShapeDraftLeaveDialog from './components/ShapeDraftLeaveDialog.vue'
import LogGroupConfirmDialog from './components/LogGroupConfirmDialog.vue'
import QuestionnaireModal from './components/QuestionnaireModal.vue'
import PlansModal from './components/PlansModal.vue'
import AppEditModal from './components/AppEditModal.vue'
import SettingsModal from './components/SettingsModal.vue'
import type { ArchGraph, ArchMode } from '../shared/archGraph'
import { filterArchGraph } from '../shared/archGraph'
import { evaluateArchGraph, type ArchReview } from '../shared/archValidate'
import TodosView from './views/TodosView.vue'
// 推荐执行（2026-12-06 · 卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）：
// 「今天该做什么」的跨项目短清单 —— 一条推荐先做 + 3 条建议事项 + 在等谁 + 这次不看。
// 排序口径在 shared/todayBrief.ts（纯函数），页面只取数、摆样子、把点击交回来。
import TodayView from './views/TodayView.vue'
import LogsView from './views/LogsView.vue'
import CalendarView from './views/CalendarView.vue'
import BoardView from './views/BoardView.vue'
import ServicesView from './views/ServicesView.vue'
import SkillsView from './views/SkillsView.vue'
// 插件（2026-11-20 · 暮雨：“插件的分量已经很重了，我觉得完全可以从技能分立出去单干”）——
// DSH 插件状态 + MCP 接入材料从技能页整块搬走，技能页只剩“提示词”。
import PluginsView from './views/PluginsView.vue'
import PlanningHomeView from './views/PlanningHomeView.vue'
import TrashView from './views/TrashView.vue'
// 已取消（2026-11-27）：独立页面 —— 不再往看板旁边挤一列
// 2026-11-28：它成为**看板的子页**（顶栏不再有它的页签，入口在看板页头 `.board-subnav`）
import CancelledView from './views/CancelledView.vue'
// 视图刀（2026-11-03）：项目页 / 问答 / 念头 / 启动台四块模板各自成组件。
// 内部子视图（在途 / 作战计划 / 梯度榜 / 对不上 / 需求矩阵）由 ProjectsView 自己引。
import ProjectsView from './views/ProjectsView.vue'
// 成本（2026-11-28）：AI 花销 / 用量 / 预算 / 跨渠道从问答页搬出来单开一页。
// 暮雨：「成本控制（AI 花销）藏在一个叫“问答”的东西里，简直有什么大病。」
import CostView from './views/CostView.vue'
import IdeasView from './views/IdeasView.vue'
import MemoryView from './views/MemoryView.vue'
import LaunchpadView from './views/LaunchpadView.vue'
import { localPriority, priorityLabel } from '../shared/priority'
import { buildBlockerIndex, boardCardMeta, openOnly } from '../shared/boardCards'
import type { BoardCardMeta } from '../shared/boardCards'
import { copyText } from '../shared/clipboard'
import { toggleCollapsed, isCollapsed } from '../shared/grouping'
// 挑卡的检索只有一个真源（2026-11-13 卡 2b1e3d59）：多词 AND / 匹配面 / 相关度三件一起统一，
// 三处入口（日志关联任务 / 阻塞选择器 / 日历未排期）都调它。
import { taskPick } from '../shared/taskPick'
// 同步按钮的阶段/秒数文案是纯函数（shared/syncPhase.ts）—— 放在 shared 里才能喂假秒数断言，
// 不用在测试里真等 15 秒去验"网络慢"那一档。
import { syncCapsuleText, syncDoneText, syncPhaseLabel, isSyncPhase } from '../shared/syncPhase'
import { buildDispatchResult, arsenalStatus } from '../shared/arsenal'
import { clarifyOf } from '../shared/clarify'
import { buildPlanTaskBook, planAttachmentsSection, type PlanAttachmentRef } from '../shared/planDispatch'
import { planAnswerDispatchMarker, planWaitTarget } from '../shared/planAnswer'
// 2026-12-06（P22）：卷批准后「继续上次规划」—— 记录键与 14 天口径在 shared 一处
// 2026-12-06（P23）：已冻结阶段卡 → 这一格的施工单（只带这一格，纯文本生成）
import { buildStageTaskBook } from '../shared/stageDispatch'
// 2026-12-06（P25）：阶段单带「项目记忆 / 已拍板」——决策归属与主进程同一份判法
import { decisionMatchesProject } from '../shared/decisionScope'
// 分层架构图纯函数（2026-10-13 方案 A）：值来自任务 frontmatter 的 `架构`（JSON 字符串）。
// 与 blockers/boardCards 同款 —— 算法在 shared/，组件只接线。
import { buildLayerDiagram } from '../shared/layerDiagram'
// ⚠ 2026-10-16：`describeLaunchCommand` / `explainStartObserved` 的导入已随
//   “服务页应用分区 + 启动台端口行”一起删掉（那两处是唯一调用方）。
//   纯函数本体仍在 `shared/launchpadDiag.ts`（`e2e-launchpad-diag` 仍在测）。
import { formatDate, formatDateTime, relativeTime, relTimeShort, parseTime, daysSince, parseDueAt, formatDueTime, daysSinceDue, isOverdue } from '../shared/time'
// 读卡口径的文案与结构（卡 20261025-006 第三件）—— 文案跟判定同源，避免界面自己写一套口径。
import { pickPendingReview, lastRejectReason } from '../shared/rework'
import { neverReadSummary } from '../shared/neverRead'
import type { NeverReadResult } from '../shared/neverRead'

// 成熟原语（2026-10-11 用户第 2 条：“市面上一堆现成UI…不要每次都从头造轮子”）：
// 筛选浮层改用 reka-ui（Radix Vue 的继任者）的 Popover —— 它自带 **floating-ui 定位**
// （flip/shift 防越界）、**点外面关闭**、**Esc 关闭**、**焦点归还**、aria 关联。
// 我上一版手搓的 backdrop + getBoundingClientRect 定位全部删掉。
// ⚠ Popover 这里**只借行为**，样式仍走本仓既有的 class。
//
// ⚠ 当初这里写着“不引 Tailwind —— 那是一次全仓 CSS 重构，另立卡”。现在那张卡来了：
//   UI 基座（卡 task-20261011-004，shadcn-vue + Tailwind，第 ② 步的 `--ui-*` 映射已落地）。
//   口径没变的是**做法**：App.vue 自己**仍然一行 utilities 都不用**（`.fixed`/`.hidden` 这类
//   同名老类名会让 Tailwind 凭空生成规则），新界面一律切到 `components/` 下的组件里去用。
import { PopoverRoot, PopoverTrigger, PopoverPortal, PopoverContent } from 'reka-ui'
import DecisionBoard from './components/DecisionBoard.vue'
import HelpView from './views/HelpView.vue'
import BlockersView from './views/BlockersView.vue'
// 任务卡右键菜单（2026-10-14 第 ④ 步第二单）：换掉手搓的 `.ctx-backdrop` + `.ctx-menu` + 指针坐标定位，
// 改用 reka-ui 的 ContextMenu 原语（自带 flip/shift 防越界、Esc、方向键、role=menu、焦点归还）。
import TaskCardMenu from './components/TaskCardMenu.vue'
// 启动台卡片右键菜单（2026-10-17 暮雨：“不能右键卡片进行编辑和删除”）
import AppCardMenu from './components/AppCardMenu.vue'
// 免责与知情声明（2026-10-16 暮雨第 1 条：“希望你还记得要学另一款自有产品写那些需要用户
// 首次强制同意确认的免责声明，主要是涉及到钱是非多”）—— 文案在 ./disclaimer.ts（单一事实源），
// 弹窗本体在 components/ 下（那儿才准用 utilities）。
import DisclaimerDialog from './components/DisclaimerDialog.vue'
import { fetchLicenseState, ackLicense } from './disclaimer'

const STATUSES = ['草稿', '待审批', '待办', '进行中', '待验收', '完成', '驳回', '已取消'] as const
type Status = typeof STATUSES[number]

// ── 任务表单元数据 ───────────────────────────────────────────────────
// 字段清单与枚举的唯一来源在主进程（data/index.ts 的 TASK_FIELD_SPECS）。
// 这里保留一份内置兜底，仅用于 IPC 未就绪的极端情况，正常启动会被覆盖。
const PRIORITIES = ['高', '中', '低'] as const
const taskFieldSpecs = ref<any[]>([])
const taskStatuses = ref<string[]>([...STATUSES])
const taskPriorities = ref<string[]>([...PRIORITIES])

async function loadTaskMeta() {
  try {
    const specs: any = await window.tegula.taskFieldSpecs()
    if (Array.isArray(specs) && specs.length) taskFieldSpecs.value = specs
    const enums: any = await window.tegula.taskEnums()
    if (Array.isArray(enums?.statuses) && enums.statuses.length) taskStatuses.value = enums.statuses
    if (Array.isArray(enums?.priorities) && enums.priorities.length) taskPriorities.value = enums.priorities
  } catch {
    // 拉取失败：走下面的最小兜底
  }
  if (!taskFieldSpecs.value.length) {
    taskFieldSpecs.value = [
      { key: 'title', label: '标题', type: 'text', span: 'full' },
      { key: 'project', label: '项目', type: 'select', span: 'half', optionsFrom: 'projects' },
      { key: 'status', label: '状态', type: 'select', span: 'half', options: taskStatuses.value },
      { key: 'priority', label: '优先级', type: 'select', span: 'half', options: taskPriorities.value },
      { key: 'tags', label: '标签', type: 'tags', span: 'full' },
      { key: 'body', label: '正文', type: 'textarea', span: 'full' },
    ]
  }
}

interface Task {
  id: string
  title?: string
  status?: string
  project?: string
  priority?: string
  tags?: string[]
  body?: string
  created?: string
  updated?: string
  blockers?: string[]
  batch?: string
  /** 返工归因（2026-10-06 卡 003）：三档 + 空，见主进程 TASK_FIELD_SPECS */
  attribution?: string
  /** 架构图（2026-10-13 方案 A）：LayerDiagramSpec 的 JSON 字符串，见 shared/layerDiagram.ts */
  architecture?: string
  _archived?: boolean
}

interface Project {
  id: string
  name?: string
  repo?: string
  ['状态']?: string
  ['路线图']?: string
  /** 13 份项目说明转正（2026-10-16 批次第 2 项）：registry 透传，详情页一句话定位 */
  ['说明']?: string
}

// ── 推进条：已删除（2026-12-09）。
// 用户原话：「删除，本来就是废物功能，点进去什么都做不了，而且照样不知道项目做到哪里。」
// 连同「更多 ▾ → 显示推进条」入口、prefs 键 `fc_progress_strip_hidden` 一起下线；
// 只留一半在页面上，只会变成新的噪音。

// ── State ───────────────────────────────────────────────────────────────

const tasks = ref<Task[]>([])
const projects = ref<Project[]>([])
const blockers = ref<any[]>([])
const curView = ref('active')
/**
 * 全局搜索面板（2026-12-11）：Ctrl+K / 顶栏 🔍。
 * 只读 —— 后端四源取数不写任何文件（services/globalSearch.ts）；关闭只改这个布尔。
 */
const gsOpen = ref(false)
/** 项目内搜索的作用域；空 = 全库。从顶部 🔍 打开时清空。 */
const gsProject = ref('')

function openGlobalSearch(): void {
  gsProject.value = ''
  gsOpen.value = true
}

/**
 * 项目筛选（2026-11-05 暮雨第 14 条：从**单选改成多选**）。
 *
 * 原话：“突然发现项目不能多选，筛选时只能选一个。是否是有意为之？”
 * 答：不是有意为之，是历史实现（一个字符串 ref 一直没动）。而“项目”本身就是
 * 天然的隔离单元 —— 想看两个项目的活儿时必须来回切，切一次还得重新记上一轮筛了什么。
 *
 * 语义两条，都要写清楚：
 *   · **空数组 = 全部**（不是“一个都没选”）。否则第一次进来会一张卡都看不见，
 *     那种“默认什么都看不到”的坑，比单选更糟；
 *   · 顺序 = 点选的先后（日志导入 / 新建日志拿第一个当默认项目，见下方 curProj）。
 */
const curProjs = ref<string[]>([])
/** 只读派生：日志导入、新建日志用它当“默认项目”（多选时取第一个选中的） */
const curProj = computed(() => curProjs.value[0] || '__all__')
/** 状态筛选（2026-10-10 用户要求）。与项目筛选 **正交叠加**、可同时生效；
 *  与 curProj / dueFilter 一致**不持久化** —— 筛选是临时的。 */
const curStatus = ref('')
const groupMode = ref('status')

// ── 顶栏计数 + 关于（2026-09-25 用户第 12 条）────────────────────────────
// “左上角神秘数字，有时 38，有时 39，有时 1”的真因：
//   它是 `{{ tasks.length }}`，而 tasks 由 loadAll() 按**当前视图**拉一份；
//   切到日志 / 待办 / 启动台 / 阻塞 / 路线图这些**不调 loadAll** 的页签时它不会更新
//   → 数字停在上一个视图的旧值（且从不说明是什么）。这里记下计数属于哪个视图，
//   不属于当前视图就不再冒充“本页的条数”。
const countView = ref('')
const countText = computed(() =>
  countView.value === curView.value ? `${tasks.value.length} 条` : '—')
const countTitle = computed(() => {
  // 2026-11-28：已取消不在 `views`（它是看板子页），但这里仍要查到人话名字 —— 用 ALL_VIEWS。
  const label = ALL_VIEWS.find(v => v.id === curView.value)?.label || curView.value
  return countView.value === curView.value
    ? `${label}页签内 ${tasks.value.length} 条任务。归档任务不计入，除非勾选顶栏“含归档”。`
    : '这个页签不加载任务列表，所以不显示条数（此前会残留上一个页签的旧数字）'
})

// 顶栏控件的作用域（2026-09-26 用户第 1 条回执）
// 顶栏原来是**无条件渲染**的：切到回收站/技能/日志/待办后，“全部项目 / 按状态 /
// 折叠全部 / 展开 / 搜索 / 全部时间 / 活跃优先 / 任务多选”全是看板专属 —— 点了没有任何
// 作用。用户的原话是“右边一堆看起来能点的 UI，但实际什么都不能点”。
// 这里按视图收口：看板专属只在看板/归档出现；“+ 新建”只在有"任务"这个对象的视图出现。
const isBoardView = computed(() => curView.value === 'active' || curView.value === 'archive')
/** 看板子页（2026-11-28）：看板本身 + 已取消。只有这两个视图共用页头那条子页切换。
 *  ⚠ 归档仍走顶栏自己的页签（它是另一块地方：文件在 archive/ 里，不只是状态不同）。 */
const isBoardSubpage = computed(() => curView.value === 'active' || curView.value === 'cancelled')
const isTaskView = computed(() =>
  ['active', 'archive', 'projects', 'blockers', 'roadmap', 'calendar'].includes(curView.value))

const aboutOpen = ref(false)
/**
 * 关于弹窗的控制器（2026-11-02 · 后三刀第一刀「浮层」）。
 * 只做转接：模板搬进 AboutModal.vue，状态与动作仍在这里 —— 不复制任何逻辑。
 * aboutOpen 用 getter/setter，组件内部 `ctl.aboutOpen = false` 才能真的关掉。
 */
const aboutCtl = reactive({
  get aboutOpen() { return aboutOpen.value },
  set aboutOpen(v: boolean) { aboutOpen.value = v },
  get appVersion() { return appVersion.value },
  get dataDir() { return dataDir.value },
  get curViewLabel() { return curViewLabel.value },
  get countText() { return countText.value },
  aboutGoHelp, aboutGoDisclaimer, aboutGoSettings,
  // ⚠ 这两个必须用 getter：`bkOpenDir` 来自后面 useBackup() 的解构（本文件 3,400 行附近），
  //   直接写属性简写会在定义处立即求值 → TDZ 报错（build 不拦，运行时才炸）。
  get bkOpenDir() { return bkOpenDir },
  openAppLogDir,
})
function openAbout(): void {
  aboutOpen.value = true
  if (!appVersion.value) void loadAppVersion()
}
/** 关于页的三个配套入口（2026-10-31 第 10 条）：手册 / 免责声明 / 设置 —— 以前一个都没有。 */
function aboutGoHelp(): void {
  aboutOpen.value = false
  switchView('help')
}
function aboutGoDisclaimer(): void {
  aboutOpen.value = false
  openDisclaimer('view')
}
function aboutGoSettings(): void {
  aboutOpen.value = false
  showSettings_.value = true
}

// 硬件加速开关（2026-09-25 用户第 1/3/9 条的人工验证杠杆）。真身 prefs.json，
// 主进程在 app ready 之前同步读它决定是否 disableHardwareAcceleration() → 必须重启生效。
const disableGpu = ref(readUiPref<boolean>('fc_disable_gpu', false))
function onDisableGpuChange(): void {
  saveUiPref('fc_disable_gpu', disableGpu.value)
  showToast(disableGpu.value ? '已关闭硬件加速 —— 请重启方寸后生效' : '已恢复硬件加速 —— 请重启方寸后生效', 'info')
}

// 已完成日志的默认保留天数（2026-09-29 用户第 6 条：“设置里可以提供更多选项，
// 比如已完成日志的自动清理日期可自定义”）。0 = 永不清理；真身 prefs.json，与其它偏好同一套。
const logRetainDefault = ref(readUiPref<number>('fc_log_retain_days', 7))
function onLogRetainDefaultChange(): void {
  const n = Math.floor(Number(logRetainDefault.value))
  logRetainDefault.value = Number.isFinite(n) && n >= 0 ? n : 7
  saveUiPref('fc_log_retain_days', logRetainDefault.value)
}

// ── 已完成任务自动归档（2026-10-03 卡 task-20261003-012）────────────────
// 仿日志清理：一个保留天数 + 一批“已超期”的清单 + 用户点按钮执行。
// ⚠ 默认天数取 **0**（关闭），不是 7 —— 归档会**移动任务文件**，
//   绝不能对从没表过态的机器悄悄生效（日志清理改的是状态字段，量级不同）。
const archiveDays = ref(readUiPref<number>('fc_archive_days', 0))
const archiveAuto = ref(readUiPref<boolean>('fc_archive_auto', false))
const archiveOverdue = ref<{ count: number; items: { id: string; title: string; updated: string }[] }>({ count: 0, items: [] })

function onArchiveDaysChange(): void {
  const n = Math.floor(Number(archiveDays.value))
  archiveDays.value = Number.isFinite(n) && n >= 0 ? n : 0
  saveUiPref('fc_archive_days', archiveDays.value)
  void refreshArchiveOverdue()
}
function onArchiveAutoChange(): void {
  saveUiPref('fc_archive_auto', archiveAuto.value)
}

/** 查“超期的已完成任务”有几条（功能关闭时恒 0，不打扰） */
async function refreshArchiveOverdue(): Promise<void> {
  if (!(Number(archiveDays.value) > 0)) { archiveOverdue.value = { count: 0, items: [] }; return }
  try {
    const r: any = await (window as any).tegula?.tasksOverdue?.(archiveDays.value)
    archiveOverdue.value = { count: Number(r?.count || 0), items: Array.isArray(r?.items) ? r.items : [] }
  } catch { archiveOverdue.value = { count: 0, items: [] } }
}

/** 执行归档。auto=true（启动时自动执行）**不弹确认**——那是用户自己开的开关 */
async function runArchiveOverdue(auto = false): Promise<void> {
  const d = Number(archiveDays.value)
  if (!(d > 0)) { if (!auto) showToast('保留天数填 0 = 功能关闭，不执行', 'info'); return }
  if (!auto && archiveOverdue.value.count > 0) {
    const yes = await askConfirm(
      `把 ${archiveOverdue.value.count} 个“已完成超过 ${d} 天没动过”的任务移进归档区？\n\n` +
      `· 文件移动到 task-data/archive/，可在“归档”视图看到、可随时还原\n` +
      `· 不删除任何东西`,
    )
    if (!yes) return
  }
  const r: any = await (window as any).tegula?.tasksArchiveOverdue?.(d)
  if (!r || r.ok === false) { showToast(`归档失败：${(r && r.message) || '未知原因'}`, 'error'); return }
  const ok = (r.archived || []).length
  const bad = (r.failed || []).length
  if (ok || bad) showToast(`已归档 ${ok} 个已完成任务${bad ? `（${bad} 个失败）` : ''}`, bad ? 'error' : 'success')
  else if (!auto) showToast('没有超期的已完成任务', 'info')
  await loadAll()
  await refreshArchiveOverdue()
}

// 看板横幅上的时钟：待验收欠条按“等了多少天”排序，每轮刷新时前进。
// ⚠ 2026-11-08 暮雨：“返工台横幅没有一丁点作用，纯烦人，整个删掉。”
//   驳回卡本身仍在看板里（状态=驳回），体检里也仍统计“被驳回后没人管”，
//   只是不再有一条常驻横幅天天提醒他“你欠一个决定”。
// ── 待验收欠条（2026-10-31 暮雨第 5 条：“没做完的东西叫我怎么待验收？我不是只能一直挂在那里？”）
// 与返工台同一套思路：**让"欠你一个签字"的东西自己冒出来**，而不是等用户翻到那一列。
// 判据在 shared/rework.ts 的 pickPendingReview（界面不重算）；这里只管开关与两个出口。
/** 横幅共用一个时钟：每轮刷新前进，避免“等了多少天”自己算 */
const bannerNow = ref(Date.now())
const reviewOpen = ref(false)
const reviewHidden = ref(false)
const reviewPending = computed(() => pickPendingReview(tasks.value as any[], bannerNow.value))
/** 从欠条里直接裁决：走与卡片上“通过/驳回”同一个入口（reviewModal），不另开一条通道 */
function reviewVerdict(id: string, intent: 'accept' | 'reject'): void {
  const t = tasks.value.find(x => x.id === id)
  if (!t) { showToast('这张卡已经不在了（可能刚被别处改过）', 'error'); return }
  openReview(t, intent)
}

// ── 整理体检的跳转（2026-10-30）：面板本身已切到 components/DataHygienePanel.vue，
// 这里只留"回到看板"的两个动作 —— 打开哪个视图、筛选谁，是 App 的状态。
/** 体检 → 回看板把“没人碰过”筛出来（筛完的板子本身就是清单，不另开只读页） */
async function gotoNeverRead(): Promise<void> {
  showSettings_.value = false
  readFilter.value = 'never'
  switchView('active')
  await loadNeverRead()
}

/** 体检 → 回看板只看驳回的卡（2026-11-08：返工台横幅整个删了，出口改成筛选） */
function gotoRejected(): void {
  showSettings_.value = false
  curStatus.value = '驳回'
  switchView('active')
}

/**
 * 体检 → 回看板筛出“挂着进行中”的卡（2026-11-05）。
 *
 * 为什么这条从通知中心挪到这里：它宣称的判断超出了方寸能看见的范围 ——
 * 方寸只知道"任务文件没被写"，而没被写可能是"干完了没关单"、"在忙别的"、"真没人做"，
 * 三种情况下要做的事完全不同。放在体检里，是"你主动点开核一下"，不是"系统替你下结论"。
 */
function gotoStalled(): void {
  showSettings_.value = false
  curStatus.value = '进行中'
  switchView('active')
}

// ── 主题（2026-09-29 用户第 4 条：“多主题颜色外观并不存在…参考另一款自有产品做一下”）──
// 做法照抄另一款自有产品：一套浅色主题只换令牌，挂 <html data-theme>；只做浅色（另一款产品同款硬规矩）。
// 真身 prefs.json（fc_theme）；这里在挂载前先贴一次，避免开屏闪一下默认色。
const THEME_LIST = [
  { id: 'default', name: '雾灰紫', dot: '#705fab' },
  { id: 'pink',    name: '黛粉',   dot: '#ac4657' },
  { id: 'blue',    name: '湖蓝',   dot: '#3668ab' },
  { id: 'green',   name: '青竹',   dot: '#377457' },
  { id: 'orange',  name: '暖橙',   dot: '#975c21' },
  { id: 'gray',    name: '素灰',   dot: '#65687b' },
  // 2026-12-03：深色一整套（跟六套浅色一一对应，只换令牌值，不加选择器）。
  { id: 'dark',       name: '深空', dot: '#9b8bf0' },
  { id: 'nightpink',  name: '深黛', dot: '#f08fa4' },
  { id: 'nightblue',  name: '深湖', dot: '#7aa7e6' },
  { id: 'nightgreen', name: '深竹', dot: '#8fd39a' },
  { id: 'nightorange',name: '深橙', dot: '#e6a76a' },
  { id: 'nightgray',  name: '深灰', dot: '#c3c6d2' },
]

/**
 * 暗色主题清单（2026-11-22 · 用户：「界面三件主题亮暗两排方寸也可以做啊」）
 *
 * 2026-12-30 复核：现行是 **6 套浅色 + 6 套深色**（THEME_LIST / DARK_THEME_IDS 六项），
 * 界面按这一份清单分两排；是不是深色只认 data-mode，不再复制六套 id。
 *
 * 以后再加暗色主题，**四处必须同时改**：
 *   ① `THEME_LIST` 登记 id/name/dot；② `styles/app.css` 加 `:root[data-theme='x']` 令牌块；
 *   ③ 把 id 加进这个清单（否则它会落进"亮色"那排）；④ 跑 `check-themes`（它现在只许浅色，
 *      加暗色时守卫要按 `dark` 分开量）。
 * ⚠ 加之前先做另一件事：把界面里写死的白底换成 `var(--card)`（`app.css` 里 ~125 处），
 *   否则暗色主题下是"白底 + 浅色字"，直接看不见 —— 这是墨坊当年踩过的坑。
 */
const DARK_THEME_IDS: string[] = ['dark', 'nightpink', 'nightblue', 'nightgreen', 'nightorange', 'nightgray']
const lightThemes = computed(() => THEME_LIST.filter(t => !DARK_THEME_IDS.includes(t.id)))
const darkThemes = computed(() => THEME_LIST.filter(t => DARK_THEME_IDS.includes(t.id)))
const theme = ref(readUiPref<string>('fc_theme', 'default'))
function applyTheme(id: string): void {
  theme.value = THEME_LIST.some(t => t.id === id) ? id : 'default'
  if (theme.value === 'default') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme.value
  // 2026-12-03：亮/暗两排各自多套，但「是不是深色」只有一条判据 —— 挂 data-mode，
  // 深色专属的少数几处（比如背景光斑）只写一条规则，不用把六套 id 全抄一遍。
  document.documentElement.dataset.mode = DARK_THEME_IDS.includes(theme.value) ? 'dark' : 'light'
}
function setTheme(id: string): void {
  applyTheme(id)
  saveUiPref('fc_theme', theme.value)
  const name = THEME_LIST.find(t => t.id === theme.value)?.name || '雾灰紫'
  showToast(`已切换主题：${name}`, 'success')
}
applyTheme(theme.value)

// ── 全局外观：扁平 / 阴影（2026-10-30，卡 task-20261030-004）────────────
// 与主题正交：主题换色，外观换"有没有影子"。默认 flat（用户：“我更喜欢扁平化圆角”）。
// 落 prefs.json（fc_appearance），换 origin 也不会丢 —— 与主题同一套真身。
const APPEARANCE_LIST = [
  { id: 'flat', name: '扁平', hint: '零阴影 · 默认，也是用户明确喜欢的那套' },
  { id: 'shadow', name: '阴影', hint: '三档高度（贴地 / 浮起 / 弹层），卡片和弹层浮起来' },
]
const appearance = ref(readUiPref<string>('fc_appearance', 'flat'))
function applyAppearance(id: string): void {
  appearance.value = APPEARANCE_LIST.some(a => a.id === id) ? id : 'flat'
  document.documentElement.dataset.appearance = appearance.value
}
function setAppearance(id: string): void {
  applyAppearance(id)
  saveUiPref('fc_appearance', appearance.value)
  const name = APPEARANCE_LIST.find(a => a.id === appearance.value)?.name || '扁平'
  showToast(`已切换外观：${name}`, 'success')
}
applyAppearance(appearance.value)

// ── 板面偏好：分组方式 + 分组折叠状态 ────────────────────────────────────
// 2026-09-25 用户反馈“像没有尽头的单子”→ 分组要有**人名**（不是 fangcun-base 这种 id）+ 可折叠。
// 真身存主进程 prefs.json（与 014 同一套），localStorage 只当读缓存。
// readUiPref / saveUiPref 已抽到 renderer/prefs.ts（2026-10-23）—— 组合式函数也要用。
/**
 * 终态分组默认折叠（2026-09-28 密度方案 B）。
 *
 * 依据：方寸自己的哲学是“颜色只留给要注意的事”“已归档默认收起”——
 * **完成/驳回是终态，平时不需要看**，它们却常常是最长的一列（14 张能顶满一屏，
 * 把真正在动的活卡挤到看不见）。所以首次运行就把这两列收起来，需要时点列头展开。
 * 用户手动展开过就记进真身（`fc_collapsed_groups`），不会被默认值盖回去。
 * ⚠ 这只在“按状态”分组下有意义：按项目/优先级分组时列 key 是项目 id，
 *   默认值匹配不上，等于不折叠（那是正确行为 —— 那些列里混着终态和非终态）。
 */
/** 默认折叠的分区（2026-11-08 改）：原先 完成 + 驳回 一起折叠。
 *  返工台横幅删掉之后，再把「驳回」折叠着 = 驳回卡永远看不见 —— 那正是当初加横幅的原因。
 *  所以只折叠「完成」（做完的不占屏），驳回保持可见。 */
const DEFAULT_COLLAPSED_GROUPS: string[] = ['完成']
const collapsedGroups = ref<string[]>(readUiPref<string[]>('fc_collapsed_groups', DEFAULT_COLLAPSED_GROUPS))
const groupModeApplied = ref(false)

/**
 * 设置页分类导航（2026-10-03 用户：设置项不该挤在一条长名单里，要"像各大软件那样用侧边栏页签分类"）。
 *
 * 上一版做的“点标题折叠”（`fc_settings_collapsed`）被这个取代：折叠解决的是"太长"，
 * 侧边栏解决的是"找不到"—— 后者才是真正的诉求，两套并存只会更乱。
 *
 * 当前分类记进真身（`fc_settings_tab`），下次打开还停在那一页。
 * ⚠ 只认这里列出的 id（prefs.json 可以手改，写进一个不存在的分类名会让右侧空白）。
 */
const SETTINGS_TABS = [
  { id: 'general', name: '通用' },
  { id: 'data', name: '数据与归档' },
  { id: 'agent', name: 'Agent' },
  { id: 'projects', name: '项目' },
  { id: 'backup', name: '备份与恢复' },
  { id: 'diag', name: '诊断' },
] as const
const settingsTabs = SETTINGS_TABS
const settingsTab = ref<string>(readUiPref<string>('fc_settings_tab', 'general'))
function selectSettingsTab(id: string): void {
  if (!SETTINGS_TABS.some(t => t.id === id)) return
  settingsTab.value = id
  saveUiPref('fc_settings_tab', id)
  // 诊断页里的三块（自检 / 技能副本 / 活动日志）进门就拉 —— 同“凡界面要显示的派生状态，
  // 进门就得加载”那条纪律（否则用户不点按钮就是一片空白，看着像坏了）。
  if (id === 'diag') void loadDiag()
}

// ── 念头长度上限（2026-10-25 暮雨）─────────────────────────────────────
// ⚠ 三个常量与主进程 `services/ideas.ts` 的 IDEA_TEXT_MIN / DEFAULT / HARD_MAX
//   **必须逐字一致**（`e2e-ideas-flow` 有一条源码守卫专门比对两边，改一边忘了另一边会红）。
//   主进程才是真守门人：prefs.json 可以手改，它会再夹一次，这里只是给人看的量程。
const IDEA_TEXT_MIN = 1000
const IDEA_TEXT_DEFAULT = 10000
const IDEA_TEXT_HARD_MAX = 20000
const ideaMaxChars = ref<number>(readUiPref<number>('fc_idea_max_chars', IDEA_TEXT_DEFAULT))
function onIdeaMaxChange(): void {
  // 滑块本身量程已经在 min~max 内，但手改的 localStorage / prefs 可能越界 → 存之前夹一次
  const n = Number(ideaMaxChars.value)
  const fixed = Number.isFinite(n)
    ? Math.min(IDEA_TEXT_HARD_MAX, Math.max(IDEA_TEXT_MIN, Math.floor(n)))
    : IDEA_TEXT_DEFAULT
  ideaMaxChars.value = fixed
  saveUiPref('fc_idea_max_chars', fixed)
}

// ── 诊断页三块（2026-10-11，卡 20261006-002 E 组死通道接回）────────────────
// `selfCheck` / `skillsCheck` / `loadActivity` 三条通道一直躺在主进程里，界面从来没有入口。
const diagSelf = ref<any>(null)
const diagSkills = ref<any>(null)
const diagActivity = ref<any[]>([])
const diagBusy = ref(false)

async function runSelfCheck(): Promise<void> {
  diagBusy.value = true
  try {
    diagSelf.value = await (window as any).tegula.selfCheck()
  } catch (e: any) {
    diagSelf.value = { ok: false, message: '自检调用失败：' + (e?.message || e) }
  } finally { diagBusy.value = false }
}

async function checkSkillsCopies(): Promise<void> {
  diagBusy.value = true
  try {
    diagSkills.value = await (window as any).tegula.skillsCheck()
  } catch (e: any) {
    diagSkills.value = { targetId: '', targetName: '', needsInstall: false, skills: [] }
    showToast('技能检查失败：' + (e?.message || e), 'error')
  } finally { diagBusy.value = false }
}

async function loadDiagActivity(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.loadActivity(50)
    diagActivity.value = (Array.isArray(r) ? r : []).slice().reverse()   // 最新在上
  } catch { diagActivity.value = [] }
}

/** 诊断页整体进门加载：自检 + 技能副本 + 活动日志 */
async function loadDiag(): Promise<void> {
  await Promise.all([runSelfCheck(), checkSkillsCopies(), loadDiagActivity()])
}

/** 与主进程 prefs.json 对齐（真身优先；真身空而缓存有值 → 迁移一次） */
async function syncBoardPrefs(): Promise<void> {
  try {
    const p: any = await window.tegula.prefsGet()
    if (typeof p?.fc_board_group_mode === 'string' && p.fc_board_group_mode) {
      groupMode.value = p.fc_board_group_mode
    } else {
      saveUiPref('fc_board_group_mode', groupMode.value)
    }
    if (Array.isArray(p?.fc_collapsed_groups)) {
      collapsedGroups.value = p.fc_collapsed_groups
    } else {
      saveUiPref('fc_collapsed_groups', collapsedGroups.value)
    }
    // 设置页当前分类（卡 013 改为侧边栏分类）：白名单字面量校验，坏值回退 'general'
    if (typeof p?.fc_settings_tab === 'string' && SETTINGS_TABS.some(t => t.id === p.fc_settings_tab)) {
      settingsTab.value = p.fc_settings_tab
    } else {
      saveUiPref('fc_settings_tab', settingsTab.value)
    }
    // 日志分区折叠状态（2026-09-28：取代旧的 fc_log_archive_open 单分区开关）。
    // ⚠ 这里在 syncBoardPrefs 里读，而 collapsedLogGroups 在文件下方才声明 ——
    //    所以只能在这里做**赋值**，不能在声明前调用它的读写函数（TDZ）。
    if (Array.isArray(p?.fc_log_group_collapsed)) {
      collapsedLogGroups.value = p.fc_log_group_collapsed
    } else {
      saveUiPref('fc_log_group_collapsed', collapsedLogGroups.value)
    }
    // “含归档”开关同样入真身（2026-09-25 用户第 9 条）
    if (typeof p?.fc_include_archive === 'boolean') {
      searchIncludeArchive.value = p.fc_include_archive
    } else {
      saveUiPref('fc_include_archive', searchIncludeArchive.value)
    }
    // 硬件加速开关（用户第 1/3/9 条的人工验证杠杆）
    if (typeof p?.fc_disable_gpu === 'boolean') {
      disableGpu.value = p.fc_disable_gpu
    } else {
      saveUiPref('fc_disable_gpu', disableGpu.value)
    }
    // 多视图选择（2026-09-28）：与分组方式同一套，真身优先、缓存兜底。
    // ⚠ 这里只认**白名单里的字面量**：prefs.json 是可以手改的，写进一个不存在的视图名
    //   会让界面渲染成"两个按钮都不高亮、内容还是默认那个"的诡异状态。
    if (p?.fc_board_view === 'cols' || p?.fc_board_view === 'list' || p?.fc_board_view === 'cards') {
      boardView.value = p.fc_board_view
    } else {
      saveUiPref(BOARD_VIEW_KEY, boardView.value)
    }
    if (p?.fc_todo_view === 'list' || p?.fc_todo_view === 'grid') {
      todoView.value = p.fc_todo_view
    } else {
      saveUiPref(TODO_VIEW_KEY, todoView.value)
    }
    // 卡片墙“只看未完成”（2026-10-10）：同上面几条，只认布尔真身，坏值回落并补写。
    // ⚠ 位置**刻意放在 fc_todo_view 之后** —— e2e-prefs 的 E5 用“`'cols'` 到 `'list'` 之间
    //   不超过 400 字”这条宽松距离检查，来确认这两个键确实都在 syncBoardPrefs 里被读；
    //   把新键插在它们中间会把那个窗口撑爆（本轮实测就红过一次，不是测试太严，是它挡对了）。
    if (typeof p?.fc_card_wall_open_only === 'boolean') {
      cardWallOpenOnly.value = p.fc_card_wall_open_only
    } else {
      saveUiPref(CARD_WALL_OPEN_ONLY_KEY, cardWallOpenOnly.value)
    }
    // 2026-12-05（用户：「烦人的卡人东西，永远消不掉」）：推进条的「收起」要以主进程 prefs 为准。
    // localStorage 会随 dev host / file:// origin 变化被清空，只看它就会"这次收了、下次又回来"。
    // 2026-12-09：推进条整个删掉了（用户拍板），这段回填随之作废。
    // 看板排序方式（2026-09-29：它此前是个**死控件**，顺手接上后同样要进真身）
    if (p?.fc_board_sort === 'active' || p?.fc_board_sort === 'updated' || p?.fc_board_sort === 'created') {
      sortMode.value = p.fc_board_sort
    } else {
      saveUiPref('fc_board_sort', sortMode.value)
    }
    // 主题（2026-09-29 用户第 4 条）
    if (typeof p?.fc_theme === 'string' && THEME_LIST.some(t => t.id === p.fc_theme)) {
      if (p.fc_theme !== theme.value) applyTheme(p.fc_theme)
    } else {
      saveUiPref('fc_theme', theme.value)
    }
    // 全局外观（2026-10-30 卡 004）：只认两档；坏值回落 flat 并补写
    if (typeof p?.fc_appearance === 'string' && APPEARANCE_LIST.some(a => a.id === p.fc_appearance)) {
      if (p.fc_appearance !== appearance.value) applyAppearance(p.fc_appearance)
    } else {
      saveUiPref('fc_appearance', appearance.value)
    }
    // 顶部工具栏工作区（2026-11-18）：新键 `fc_view_layout` 优先；
    // 没有就退回老键 `fc_views_collapsed`（升级上来的用户只有它，不该被抹成默认）。
    // 无论是哪种来源，都过一遍 normalizeLayout —— 手改坏的 id / 越界数量当场夹回来。
    if (p?.fc_view_layout || Array.isArray(p?.fc_views_collapsed)) {
      const next = normalizeLayout(p?.fc_view_layout, views.map(v => v.id), p?.fc_views_collapsed)
      if (JSON.stringify(next) !== JSON.stringify(viewLayout.value)) viewLayout.value = next
      // 迁移：从老键读出来的，立刻补写成新键（否则下次还得再走一次兼容分支）
      if (!p?.fc_view_layout) saveUiPref(VIEW_LAYOUT_KEY, toPlain(next))
    } else {
      saveUiPref(VIEW_LAYOUT_KEY, toPlain(viewLayout.value))
    }
    // 念头长度上限（2026-10-25）：真身优先；手改出来的越界值当场夹回量程，再补写回去
    // —— 不夹的话设置页滑块会显示一个拉不到的数，用户以为坏了。
    if (typeof p?.fc_idea_max_chars === 'number' && Number.isFinite(p.fc_idea_max_chars)) {
      ideaMaxChars.value = Math.min(IDEA_TEXT_HARD_MAX,
        Math.max(IDEA_TEXT_MIN, Math.floor(p.fc_idea_max_chars)))
    } else {
      saveUiPref('fc_idea_max_chars', ideaMaxChars.value)
    }
    // 已完成日志默认保留天数（2026-09-29 用户第 6 条）
    if (typeof p?.fc_log_retain_days === 'number' && Number.isFinite(p.fc_log_retain_days) && p.fc_log_retain_days >= 0) {
      logRetainDefault.value = Math.floor(p.fc_log_retain_days)
    } else {
      saveUiPref('fc_log_retain_days', logRetainDefault.value)
    }
    // 看板已完成任务自动归档（卡 012）：天数 + 启动自动执行开关
    if (typeof p?.fc_archive_days === 'number' && Number.isFinite(p.fc_archive_days) && p.fc_archive_days >= 0) {
      archiveDays.value = Math.floor(p.fc_archive_days)
    } else {
      saveUiPref('fc_archive_days', archiveDays.value)
    }
    if (typeof p?.fc_archive_auto === 'boolean') {
      archiveAuto.value = p.fc_archive_auto
    } else {
      saveUiPref('fc_archive_auto', archiveAuto.value)
    }
    // 在途一屏设置（2026-10-05 Q2）：模式 / 判据 / 手动清单 / 列 / 健康度覆盖。
    // ⚠ 与既有多视图同一纪律：**白名单字面量校验**——prefs.json 可手改，写进一个不认识的值
    //   会让界面进入"按钮都不高亮、内容却是默认那个"的诡异状态。
    if (p?.fc_trip_mode === 'auto' || p?.fc_trip_mode === 'manual') {
      tripMode.value = p.fc_trip_mode
    } else {
      saveUiPref('fc_trip_mode', tripMode.value)
    }
    if ((TRIP_CRITERIA_OPTIONS as readonly { v: string }[]).some(o => o.v === p?.fc_trip_criteria)) {
      tripCriteria.value = p.fc_trip_criteria
    } else {
      saveUiPref('fc_trip_criteria', tripCriteria.value)
    }
    if (Array.isArray(p?.fc_trip_projects) && p.fc_trip_projects.every((x: unknown) => typeof x === 'string')) {
      tripManualIds.value = p.fc_trip_projects
    } else {
      saveUiPref('fc_trip_projects', tripManualIds.value)
    }
    if (Array.isArray(p?.fc_trip_cols) && p.fc_trip_cols.length > 0
        && p.fc_trip_cols.every((x: unknown) => (TRIP_COL_OPTIONS as readonly { v: string }[]).some(o => o.v === x))) {
      tripCols.value = p.fc_trip_cols
      // 2026-10-22 · 03 任务三：新增“欠着什么”列（四栏台账的第四栏）。
      // 老 prefs 里当然没有它 —— 那是"用户从没见过这一列"，不是"用户关掉了它"。
      // 所以补一次，并打版本标记：之后用户再关掉，就不会被重新打开（不覆盖用户的选择）。
      const COLS_MIGRATION = 'owe-v1'
      if (p?.fc_trip_cols_migrated !== COLS_MIGRATION) {
        if (!tripCols.value.includes('owe')) tripCols.value = [...tripCols.value, 'owe']
        saveUiPref('fc_trip_cols', tripCols.value)
        saveUiPref('fc_trip_cols_migrated', COLS_MIGRATION)
      }
    } else {
      saveUiPref('fc_trip_cols', tripCols.value)
    }
    if (p?.fc_health_overrides && typeof p.fc_health_overrides === 'object' && !Array.isArray(p.fc_health_overrides)) {
      tripHealthOverrides.value = p.fc_health_overrides
    }
    // 项目页签摆法（2026-09-29 用户：“两种视图都要，做成用户可自选切换选项”）
    // ⚠ 白名单是**持久化的闸门**：新增摆法忘了加进来，重启后会静默退回默认摆法
    //   （trip 之外，tier / mismatch / rice 都曾踩在这种"加了视图没加白名单"的坑上）。
    // 2026-12-11 H3：旧 plan 摆法不再合法；老 prefs 里如果存过 plan，静默回“概览卡”，
    // 不再把人带回一个已经拿掉入口的归档页。
    // 2026-12-22：筹划曾被放到项目页（0.10.14），用户否掉并定到规划页 —— 项目页恢复项目墙默认；
    //   prefs 里残留的 'shape' 已不在 PV_VIEWS，落回项目墙。
    if (p?.fc_pv_view === 'plan') {
      pvView.value = 'overview'
      saveUiPref(PV_VIEW_KEY, 'overview')
    } else if (typeof p?.fc_pv_view === 'string'
      && (PV_VIEWS as string[]).includes(p.fc_pv_view)) {
      pvView.value = p.fc_pv_view
    } else {
      if (!(PV_VIEWS as string[]).includes(pvView.value)) pvView.value = 'tiles'
      saveUiPref(PV_VIEW_KEY, pvView.value)
    }
    // 规划页一级子页签：筹划（默认）/ 项目规划。与其它偏好同一条路径写进真身。
    if (p?.fc_plan_mode === 'shape' || p?.fc_plan_mode === 'project') {
      planMode.value = p.fc_plan_mode
    } else {
      saveUiPref(PLAN_MODE_KEY, planMode.value)
    }
    groupModeApplied.value = true
  } catch { /* 读不到就用缓存/默认值 */ }
}

/** 点分组标题 = 折叠/展开（状态写回真身，重启后保留） */
function toggleGroup(key: string): void {
  collapsedGroups.value = toggleCollapsed(collapsedGroups.value, key)
  saveUiPref('fc_collapsed_groups', collapsedGroups.value)
}
function groupCollapsed(key: string): boolean {
  return isCollapsed(collapsedGroups.value, key)
}
/**
 * 一键全折叠 / 全展开（2026-09-28 用户第 3 条改成**单按钮开关**）。
 *
 * 原来界面上并排放着“折叠全部”和“展开”两个按钮，**其中必定有一个是无效按钮**
 * （已经全折叠时点“折叠全部”什么都不发生，反之亦然）—— 用户原话“臃肿无比”。
 * 现在按钮的文案与动作都由 `allGroupsCollapsed` 决定，界面上永远只有一个。
 */
function toggleAllCollapsed(): void {
  const next = !allGroupsCollapsed.value
  collapsedGroups.value = next ? columns.value.map(c => c.key) : []
  saveUiPref('fc_collapsed_groups', collapsedGroups.value)
}
const allGroupsCollapsed = computed(() =>
  columns.value.length > 0 && columns.value.every(c => groupCollapsed(c.key)))

// ── 多视图切换（2026-09-28 用户第 ① 条后半句 + 卡 033）────────────────────
// 用户原话：“尝试多种视图可选（用户自己切换，旧的视图可以保留）”；
// 033 验收驳回原话：“我要的方块卡片式视图和其他视图也没出现，多视图根本没做。”
//
// 三条口径（小样 references/multi-view-sample-20260928.html，用户已点头按小样做）：
//   ① **旧视图永远是默认**（看板=列视图 / 待办=清单）—— 新视图是"换一种摆法看同一批数据"，
//      不是替换。谁都不必因为多了个选项而重新学一遍界面。
//   ② 选择写进**真身 prefs.json**（与 `fc_board_group_mode` 同一套机制），换 origin 不丢。
//   ③ 切换器放**页头**，不塞进已经够挤的顶栏（顶栏现有 9 个控件）。
//
// ⚠ 这里是"同一批 columns / 同一份折叠状态"换个摆法，**不重算数据**：
//   列表视图读的就是 columns.value，折叠读的就是 collapsedGroups —— 两个视图之间
//   来回切不会出现"条数不一样 / 折叠状态丢失"。
const BOARD_VIEW_KEY = 'fc_board_view'
const TODO_VIEW_KEY = 'fc_todo_view'
const PV_VIEW_KEY = 'fc_pv_view'
// 2026-10-10 加第三摆法“信息卡墙”（cards，卡 20261010-003）：
// 用户原话“现有两个视图都走了窄化横条路线，少了点掌控感”+“需要能显示看板任务ID”。
// 形态是用户从小样里点的候选 A（信息卡墙），不是我们替他定的。
type BoardViewMode = 'cols' | 'list' | 'cards'
const boardView = ref<BoardViewMode>(readUiPref<BoardViewMode>(BOARD_VIEW_KEY, 'cols'))

// 信息卡墙的两个派生值（2026-10-10，卡 20261010-003）。
// ⚠ 派生逻辑本体在 `shared/boardCards.ts`（纯函数，`dist/shared/boardCards.js` 可被 node 直接
//   断言，见 scripts/test/e2e-board-cards.cjs）—— 这里只负责接线，不在这里写算法。
// ⚠ computed 是惰性的：filteredTasks / blockers 定义在本文件更靠后的位置也不会 TDZ 报错
//   （第一次求值发生在渲染时，届时所有顶层 const 都已就绪）。
// ── 卡片墙“只看未完成”开关（2026-10-10 用户要求）──────────────────────────
// 默认**关** —— 项目铁律“加视图 / 加选项一律新增可选、旧行为保留”。
// 只作用于卡片墙，不动列 / 列表两种摆法；选择进 prefs 真身（换 origin 不丢）。
const CARD_WALL_OPEN_ONLY_KEY = 'fc_card_wall_open_only'
const cardWallOpenOnly = ref<boolean>(readUiPref<boolean>(CARD_WALL_OPEN_ONLY_KEY, false))
watch(cardWallOpenOnly, (v) => saveUiPref(CARD_WALL_OPEN_ONLY_KEY, v))

/**
 * 卡片墙用的分组 —— 在 `columns` 之上做一层**只读**过滤。
 * ⚠ 绝不能改 `columns` 本身：列 / 列表两种摆法共用它，动了会连带改掉它们的显示。
 * ⚠ 开关打开时被过滤空的组**整组收掉**（留一个空组头比直接隐藏更让人困惑）。
 * ⚠ 判据本体仍在 shared/boardCards.ts（openOnly / isOpenTask），这里只接线。
 */
const cardWallGroups = computed(() =>
  columns.value
    .map((c) => ({ ...c, tasks: cardWallOpenOnly.value ? openOnly(c.tasks) : c.tasks }))
    .filter((c) => !cardWallOpenOnly.value || c.tasks.length > 0))

/** 卡片墙要算元数据的任务：三种摆法共用同一份 columns（摊平只为一次算好元数据） */
const cardWallTasks = computed(() => cardWallGroups.value.flatMap((c) => c.tasks))
/** 按 id 索引的卡片元数据：一次算好给模板取，避免模板里每帧重复调纯函数 */
const cardWallMeta = computed<Record<string, BoardCardMeta>>(() => {
  const idx = buildBlockerIndex(blockers.value as any)
  const m: Record<string, BoardCardMeta> = {}
  for (const t of cardWallTasks.value) m[(t as any).id] = boardCardMeta(t, idx)
  return m
})
/** 模板取卡片元数据的小助手：查不到给一份空 meta（界面据此整格不渲染），
    模板里就不用写一长串 `|| {}` —— 也免得守卫把这种表达式当成可疑标识符。 */
const EMPTY_CARD_META: BoardCardMeta = {
  id: '', tone: '', priority: '', blockedBy: 0, blocks: 0, blocked: false,
}
function cw(t: any): BoardCardMeta {
  return cardWallMeta.value[(t && t.id) || ''] || EMPTY_CARD_META
}
/** 模板里的 `@change` 拿不到 TS 断言（Vue 模板表达式不吃 `as`），所以这里做窄化。
    落盘交给 `watch(cardWallOpenOnly)` —— 与项目里其他偏好同一条路径。 */
function toggleCardWallOpenOnly(e: Event): void {
  const el = e.target as HTMLInputElement
  cardWallOpenOnly.value = !!(el && el.checked)
}

const todoView = ref<'list' | 'grid'>(readUiPref<'list' | 'grid'>(TODO_VIEW_KEY, 'list'))
// 项目页签的摆法（2026-09-29 用户口径：“项目页签两种视图都要，做成用户可自选切换选项”；
//   2026-10-05 Q2 新增第四种“在途一屏”—— 立项契约 ② 验收线之①）。
// ⚠ 默认仍是**旧的项目墙** —— 方寸铁律“加视图一律新增可选、旧的保留、旧视图永远是默认”。
const pvView = ref<'tiles' | 'overview' | 'master' | 'trip' | 'tier' | 'mismatch' | 'rice' | 'layer' | 'competitor' | 'plan' | 'qa'>(
  readUiPref<'tiles' | 'overview' | 'master' | 'trip' | 'tier' | 'mismatch' | 'rice' | 'layer' | 'competitor'>(PV_VIEW_KEY, 'tiles'))
/** 项目页签全部摆法的合法取值（切视图时校验用；顺带让 setViewMode 保持紧凑） */
const PV_VIEWS: string[] = ['tiles', 'overview', 'master', 'trip', 'tier', 'mismatch', 'rice', 'layer', 'competitor', 'qa']
const PLAN_MODE_KEY = 'fc_plan_mode'
// 2026-12-22 用户拍板：筹划是规划页首个子页签（默认）；原“选项目 + 让 DSH 做规划”收进第二个子页签“项目规划”。
const planMode = ref<'shape' | 'project' | 'law'>(readUiPref<'shape' | 'project' | 'law'>(PLAN_MODE_KEY, 'shape'))
/** 2026-12-29：项目页“项目约法 →”跳过来时要选中的项目 */
const lawFocus = ref<{ id: string; n: number } | null>(null)
/** 从日志卡“筹划”徽章跳过来时要选中的筹划 id；n 每次自增，重复点同一条也能触发 */
const shapeFocus = ref<{ id: string; n: number } | null>(null)
/** 2026-12-29：从“等规划”阻塞点“开规划”带到规划页的上下文（项目 + 那句问题 + 旗 id） */
const planFocus = ref<{ id: string; n: number; question?: string; flagId?: string } | null>(null)

/**
 * 2026-12-25：日志卡片标题行的“筹划”徽章点一下 → 切到规划页·筹划并选中这张筹划。
 * 用递增的 nonce 而不是裸 id：同一张筹划连着点两次也能触发 ShapeView 重新选中。
 */
function openShapeFromLog(id: string): void {
  const sid = String(id || '').trim()
  if (!sid) return
  planMode.value = 'shape'
  saveUiPref(PLAN_MODE_KEY, 'shape')
  shapeFocus.value = { id: sid, n: (shapeFocus.value?.n || 0) + 1 }
  curView.value = 'roadmap'
}

/**
 * 2026-12-29：阻塞页“等规划”行点“开规划” → 切到规划页·项目规划，选中项目并预填那句
 * “缺什么规划”。不自动派单、不自动开记录；用户点“开规划”才走总闸与费用确认。
 */
function openPlanFromBlocker(p: { projectId?: string; question?: string; flagId?: string }): void {
  const pid = String(p?.projectId || '').trim()
  if (!pid) return
  planMode.value = 'project'
  saveUiPref(PLAN_MODE_KEY, 'project')
  planFocus.value = {
    id: pid,
    n: (planFocus.value?.n || 0) + 1,
    question: String(p?.question || ''),
    flagId: String(p?.flagId || ''),
  }
  curView.value = 'roadmap'
}

/**
 * 2026-12-29：项目页“项目约法 →” → 切到规划页·项目约法并选中该项目（不派单、不改数据）。
 */
function openProjectLaw(projectId?: string): void {
  const pid = String(projectId || pvSelected.value || pvCurrent.value?.id || projectStats.value[0]?.id || '').trim()
  if (pid) {
    pvSelected.value = pid
    lawFocus.value = { id: pid, n: (lawFocus.value?.n || 0) + 1 }
  }
  planMode.value = 'law'
  saveUiPref(PLAN_MODE_KEY, 'law')
  curView.value = 'roadmap'
}


/** 当前页签可选的视图（空数组 = 这个页签没有多视图，页头整条不渲染） */
const viewOptions = computed<Array<{ v: string; label: string; hint: string }>>(() => {
  if (isBoardView.value) return [
    { v: 'cols', label: '列视图', hint: '按列摊开，可拖拽改状态；列多时要横向滚' },
    { v: 'list', label: '列表视图', hint: '单列纵排 + 状态分区，不横滚，一屏看得多半；分区头仍可折叠、可拖入改状态' },
    { v: 'cards', label: '信息卡墙', hint: '一张卡把信息一次给全：任务 ID / 优先级 / 阻塞；一屏约 9~12 张，不横滚，点 ID 可复制' },
  ]
  if (curView.value === 'todos') return [
    { v: 'list', label: '清单', hint: '清单视图，便于快速核对待办事项，逐条清点。' },
    { v: 'grid', label: '卡片网格', hint: '方块卡片视图，便于快速浏览与布局。' },
  ]
  if (curView.value === 'projects') return [
    { v: 'tiles', label: '项目墙', hint: '现状：一格一个项目，四个数字（进行中/总数/完成率/最近活动）' },
    { v: 'overview', label: '概览卡', hint: '状态分布条 + 最近动态 + 阻塞/方针/结构地图缺口，一眼看出项目卡在哪' },
    { v: 'master', label: '主从', hint: '左侧常驻项目列表（带迷你进度），右侧摊开所选项目的详情；项目多了更顺手' },
    { v: 'trip', label: '在途一屏', hint: '一行一个在途项目：终态 / 当前步骤 / 下一步 / 卡在谁 / 健康度；缺值写“未填”，不编内容' },
    // 2026-10-25 暮雨：“放进项目页签里面就好。这玩意纯属小玩具”+“我丢的参考图里的梯度榜”
    { v: 'tier', label: '梯度榜', hint: '手动把项目拖进不同档位（核心/次优先/排队/搁置…）；只给自己看，不改看板与一屏' },
    // 2026-10-27 REV-008 一期 R4：让状态不一致的地方可见（2026-10-30 暮雨第 1 条改名：
    // “对不上”不是人话，统一叫“状态提醒”）
    // 2026-11-17（暮雨第 2 次提，同一句话）：「给我说中文」—— label 早改对了，**hint 正文里还留着
    //   “不一致”**。这次连正文一起改成人话，并由 check-ui-copy 的黑话词表钉住（否则下次还会写回去）。
    { v: 'mismatch', label: '状态提醒', hint: '这几处该对一下：项目状态说的和仓库里实际的不一样、卡里提到的文件已经没了、标了完成却没写怎么验收；只提醒，不阻挡' },
    // 2026-10-28：需求矩阵（RICE）—— 散点 + 表格；分数只存四个原始分，总分现算
    { v: 'rice', label: '需求优先级矩阵', hint: '只排先后，不替你做决定：横轴“要做几天”、纵轴“优先级分”，气泡越大用得越多；改一格立即重排，“采纳 / 砍掉”你点。' },
    // 2026-10-31（0.6.0 P1）：作战计划 —— 第 8 种摆法，裁决第一次有地方发生
    // 2026-12-11 H3：旧“作战计划”子页签已从项目页彻底移除。历史页仍在源码里（PlanView），
    //   但用户没有入口；旧入口改跳顶部“规划”页，并带上要看的项目。
    // 2026-11-16（骨架继承试点第一批）：层厚度 —— 第 9 种摆法。
    // 暮雨：「横比表和单项目报告都要，因为用户根本没空去数目录半小时」。
    { v: 'layer', label: '层厚度', hint: '只读扫盘：十几个项目横着比（谁在写业务、谁在堆测试），单项目看“层 › 文件数 › 行数 › 占比”，并回答“号称是 A 但 88% 在 B”；排除了什么全部摊开写' },
    // 2026-11-17：第 10 种摆法 —— 竞品。此前只有 CLI、没有界面（用户根本不知道有这功能）。
    { v: 'competitor', label: '竞品', hint: '按项目登记“看谁、看它的什么”；方寸不联网，点“生成采集任务单”交给 agent 去采，采完放回目录就会出现在这里' },
    // 2026-12-23：项目问答 —— 问这个项目做到哪了 / 还差什么；后台 DSH agent 读真实产物，
    // 答案带证据贴回问题卡并标“新”。不做全局问答入口（用户签收筹划 sh-20261222-5veoec）。
    { v: 'qa', label: '？ 问答', hint: '问这个项目做到哪了 / 还差什么；后台 DSH agent 读真实代码、仓库、测试、会话，答案带证据贴回问题卡并标“新”' },
  ]
  if (curView.value === 'roadmap') return [
    { v: 'shape', label: '筹划', hint: '说一句话，把想法问清楚；对话在 DSH，这里接说明、表、签收和派单。' },
    { v: 'project', label: '项目规划', hint: '选一个项目，写一句问题点“开规划”：DSH 跑项目、截真画面、带证据出答卷；答卷可签收 / 打回 / 转任务卡。' },
    { v: 'law', label: '项目约法', hint: '硬规范 + 立项契约 + 项目方针并排看；规划提的更新建议点采纳才记进约法台账。' },
  ]
  return []
})
const currentViewMode = computed(() =>
  curView.value === 'todos' ? todoView.value
    : curView.value === 'projects' ? pvView.value
      : curView.value === 'roadmap' ? planMode.value
        : boardView.value)
const viewHint = computed(() =>
  viewOptions.value.find(o => o.v === currentViewMode.value)?.hint || '')
/** 页头那句说明：已取消子页没有“摆法”，要有自己的一句 —— 否则右侧一片空白。 */
const pageheadHint = computed(() =>
  curView.value === 'cancelled'
    ? '这些卡已经决定不做了 —— 不是完成、也不是驳回；随时可以还原回「待办」，不算逾期也不催你'
    : viewHint.value)

/** 切视图：只改"摆法"，数据与筛选一律不动 */
async function setViewMode(v: string): Promise<void> {
  // 2026-11-29（暮雨：「鼠标悬浮消不掉」）：换摆法必然重排卡，指针下的那张卡会被替换掉，
  // 而 mouseleave 只在**同一个元素**离开时触发 → 浮层就留在屏幕上。换摆法时先主动清一次。
  onCardLeave()
  if (curView.value === 'todos') {
    todoView.value = v === 'grid' ? 'grid' : 'list'
    saveUiPref(TODO_VIEW_KEY, todoView.value)
  } else if (curView.value === 'projects') {
    pvView.value = PV_VIEWS.includes(v) ? (v as any) : 'tiles'
    saveUiPref(PV_VIEW_KEY, pvView.value)
  } else if (isBoardView.value) {
    boardView.value = v === 'list' ? 'list' : v === 'cards' ? 'cards' : 'cols'
    saveUiPref(BOARD_VIEW_KEY, boardView.value)
  } else if (curView.value === 'roadmap') {
    // 2026-12-25（筹划 sh-20261223-20lqur）：离开筹划输入框前，有没发出的草稿先提醒。
    if (planMode.value === 'shape' && v !== 'shape') {
      if (!(await guardShapeDraftLeave())) return
    }
    planMode.value = v === 'project' ? 'project' : v === 'law' ? 'law' : 'shape'
    saveUiPref(PLAN_MODE_KEY, planMode.value)
  }
}

// ── 卡片悬停轻提示（2026-09-28 密度方案 B 的配套）─────────────────────
// 紧凑单行卡的代价是长标题被省略号吃掉。补救方案见模板里的注释：
// 不做悬停滚动、不做 1–2 秒延迟浮层，只做“真的被截断 + 150ms + 半张详情卡”。
const CARD_TIP_DELAY_MS = 150
type CardTip = {
  x: number; y: number; up: boolean
  title: string; body: string; status: string; statusClass: string
  /** 已经过 `projShort` 解析的显示名（不是 project id —— 卡上不印内部 slug） */
  projName: string; due: string; overdue: boolean; priority: string; tags: string[]
}
const cardTip = ref<CardTip | null>(null)
let cardTipTimer: ReturnType<typeof setTimeout> | null = null

/** 贴住卡片下沿；右侧/下侧空间不够就翻到左边/上方（不越界） */
const cardTipStyle = computed(() => {
  const t = cardTip.value
  if (!t) return {}
  const x = Math.max(8, Math.min(t.x, window.innerWidth - 352))
  return t.up
    ? { left: x + 'px', bottom: (window.innerHeight - t.y + 8) + 'px' }
    : { left: x + 'px', top: (t.y + 6) + 'px' }
})

function onCardEnter(e: MouseEvent, t: any): void {
  // 拖拽中绝不弹：拖着卡片划过一整列时，浮层会一路跟着闪
  // ⚠ **必须是 `draggingId.value`**：`draggingId` 是 `ref<string|null>`，
  //   裸写 `if (draggingId)` 判断的是那个 ref 对象 —— 恒为真，于是这条守卫
  //   把**每一次悬停**都挡掉了，浮层永远不出现（2026-09-28 用户实测“②看不见”的真因）。
  //   这类“ref 裸用当布尔”tsc 抓不到，已加静态守卫 ⑧（check-template-bindings.cjs）。
  if (draggingId.value) return
  const el = e.currentTarget as HTMLElement | null
  const head = el ? (el.querySelector('.ttl') as HTMLElement | null) : null
  // **只在真的被截断时才提示** —— 没被截断的卡永远不会弹出任何东西，界面更安静
  if (!head || head.scrollWidth <= head.clientWidth + 1) return
  const r = el!.getBoundingClientRect()
  const due = String(t.deadline || t.due || '').trim()
  if (cardTipTimer) clearTimeout(cardTipTimer)
  cardTipTimer = setTimeout(() => {
    cardTipTimer = null
    cardTip.value = {
      x: r.left,
      y: r.bottom,
      up: r.bottom + 170 > window.innerHeight,
      title: String(t.title || t.id || ''),
      body: truncate(String(t.body || '').replace(/\s+/g, ' '), 220),
      status: String(t.status || ''),
      statusClass: statusClass(t.status),
      projName: t.project ? projShort(t.project) : '',
      due: shortDue(due),
      overdue: isOverdue(t),
      priority: String(t.priority || ''),
      tags: Array.isArray(t.tags) ? t.tags.slice(0, 6) : [],
    }
  }, CARD_TIP_DELAY_MS)
}
function onCardLeave(): void {
  if (cardTipTimer) { clearTimeout(cardTipTimer); cardTipTimer = null }
  cardTip.value = null
}

/** 截止日压成 MM-DD（卡上只有一行的宽度预算） */
function shortDue(v: any): string {
  const s = String(v == null ? '' : v).trim()
  if (!s) return ''
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (ymd) return `${ymd[2]}-${ymd[3]}`
  if (/^\d{2}-\d{2}$/.test(s)) return s
  const t = Date.parse(s)
  if (Number.isFinite(t)) {
    const d = new Date(t)
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }
  return s.slice(0, 10)
}

/** 项目名压短（卡右侧只有 ~68px）。
 *  ⚠ 必须过 `normProject`：任务 frontmatter 的“项目”是**数组**（`[fangcun-base]`），
 *  直接拿 `t.project` 去比项目 id 永远匹配不上 —— 那样卡上就"看不见所属项目"（用户 2026-09-28 反馈）。 */
function projShort(id: any): string {
  const key = normProject(id)
  if (!key) return '未归属'
  const name = projects.value.find((p: any) => p.id === key)?.name || key
  return name.length > 7 ? name.slice(0, 7) + '…' : name
}

/** 卡上的日期：优先截止日（可行动的信息），没有就退到“更新”—— 保证卡上永远看得见一个日期 */
function cardDate(t: any): { text: string; over: boolean; kind: 'due' | 'updated' } {
  const due = String(t?.deadline || t?.due || '').trim()
  if (due) return { text: shortDue(due), over: isOverdue(t), kind: 'due' }
  const up = String(t?.updated || '').trim()
  if (up) return { text: '更新 ' + shortDue(up), over: false, kind: 'updated' }
  return { text: '', over: false, kind: 'updated' }
}

// 切换分组方式也记进真身：下次打开还是你上次用的那种分组
watch(groupMode, v => saveUiPref('fc_board_group_mode', v))
// 排序方式进真身（与分组方式同一套机制）：换 origin / 重启后仍是你上次选的那个
const sortMode = ref<string>(readUiPref<string>('fc_board_sort', 'active'))
watch(sortMode, v => saveUiPref('fc_board_sort', v))
const showArchiveHint = ref(!localStorage.getItem('fc_archive_hint_seen'))
function closeArchiveHint() {
  showArchiveHint.value = false
  localStorage.setItem('fc_archive_hint_seen', '1')
}
const searchQuery = ref('')
// 解析失败的任务文件（主进程收集）。以前 parseTask 失败是静默跳过 ——
// 2026-09-18 真实发生过 6 个任务因标题含 ": " 而在看板上隐身数月。
const parseErrors = ref<string[]>([])
// 2026-09-25（用户第 9 条）：默认**不勾**“含归档”。
// 归档任务混进主视图只增加视觉压迫感；要看归档本来就有独立视图与可折叠分区。
// 用户的选择写进真身 prefs.json（localStorage 只是读缓存）。
const searchIncludeArchive = ref(readUiPref<boolean>('fc_include_archive', false))
const dueFilter = ref('')
const isNaturalQuery = ref(false)

// ── 筛选栏（2026-10-11 用户圈选“方案 B · 条件标签化”）────────────────────
// 三件事取代了原先那一排原生 select：
//   ① 主行只留“搜索 + ＋筛选”；② 生效条件变成可点 ✕ 的标签；③ 分组/排序点开同一个内联面板。
// ⚠ 这些入口用的仍是**原来那几个 ref**（curProj/curStatus/dueFilter/searchIncludeArchive/
//   groupMode/sortMode）—— 换的是操作手感，不是数据流；筛选仍然不写 prefs。
const FBAR_PANEL_TITLE: Record<string, string> = {
  filter: '筛选', proj: '按项目', status: '按状态', group: '分组方式', sort: '排序方式',
}
// ⚠ 用“数组 + 查找”而不是 `Record<...>` 映射：模板里 `v-for="(label, v) in MAP"` 需要写
//   `groupMode = v as any` 这种 TS 断言，而 `check-template-bindings` 会把 `as` / `any`
//   当成"模板引用了未声明的标识符"直接判红（实测）。数组写法没有断言，也就没这个问题。
const GROUP_OPTIONS: { v: string; label: string }[] = [
  { v: 'status', label: '按状态' },
  { v: 'project', label: '按项目' },
  { v: 'priority', label: '按优先级' },
]
const SORT_OPTIONS: { v: string; label: string }[] = [
  { v: 'active', label: '活跃优先' },
  { v: 'updated', label: '最近更新' },
  { v: 'created', label: '创建时间' },
  { v: 'prio', label: '优先级' },
]
const DUE_OPTIONS: { v: string; label: string }[] = [
  { v: 'overdue', label: '已逾期' },
  { v: 'today', label: '今天到期' },
  { v: 'week', label: '本周到期' },
]
/** 取选项的显示名（找不到就给原值 —— 宁可显示怪值，也不显示空白） */
function optLabel(opts: { v: string; label: string }[], v: string): string {
  return (opts.find(o => o.v === v) || { label: v }).label
}
type FbarPanel = 'filter' | 'proj' | 'status' | 'group' | 'sort'
/**
 * 当前打开的是哪一块（'' = 收着）。同一时间只开一块。
 *
 * ⚠ 这里**只管状态**，打开/关闭/定位/焦点全交给 reka-ui 的 Popover（2026-10-11 改）：
 *   第一版手搓内联面板 → 一点就把顶栏撑成三大行（用户：“太雷霆了，一点美感都没有”）；
 *   第二版手搓 backdrop + getBoundingClientRect 定位 → 能用了，但**还是在造轮子**；
 *   现在这版把这两块都删了，只留一个字符串状态。
 */
const fbarPanel = ref<'' | FbarPanel>('')

/** reka-ui 的 `update:open` 回传（点外面 / Esc / 再点触发按钮都会走到这里） */
function onPanelOpen(p: FbarPanel, v: boolean): void {
  if (v) {
    fbarPanel.value = p
    // 打发开筛选的那一刻重拉一次读卡记录（卡 20261025-006 第三件）：
    // 这个数字会因 agent 读卡随时变，进门时那份已经旧了 —— 而且面板里就要显示它，
    // 所以"打开时刷新"比"进视图时刷新"更贴合它被看的时机。
    if (p === 'filter') void loadNeverRead()
  }
  else if (fbarPanel.value === p) fbarPanel.value = ''
}

// ── 读取情况：“哪些待办其实没人碰过”（卡 20261025-006 第三件）────────────
// 数据来自 `mcp-usage.jsonl`（**agent 经 MCP 读卡**），不是"你在界面点开过"的记录 —— 口径见 shared/neverRead.ts。
// 三条不许踩：① 读不到就说读不到，绝不把"没数据"画成"全部没人碰过"；
//            ② 完成/驳回不进清单（那是主进程的判定，界面不重算）；
//            ③ 数字旁边必须有口径文案（`neverReadHint`），否则这个数会被当成别的东西。
const readFilter = ref<'' | 'never'>('')
const neverRead = ref<NeverReadResult | null>(null)
/** 是否已尝试过加载 —— 用来区分“还没拉”与“拉到了 0 张” */
const neverReadLoaded = ref(false)
const neverReadIds = computed(() => new Set((neverRead.value?.rows || []).map(r => r.id)))
const neverReadLabel = computed(() => {
  const r = neverRead.value
  return r ? `没人碰过 ${r.count}` : '没人碰过'
})
const neverReadHint = computed(() => {
  const r = neverRead.value
  if (!r) {
    return neverReadLoaded.value
      ? '读卡记录读不出来 —— 这不等于“都有人读过”'
      : '正在读读卡记录…'
  }
  return neverReadSummary(r)
})

async function loadNeverRead(days = 30): Promise<void> {
  try {
    const api = (window as any).tegula
    if (!api?.usageNeverRead) throw new Error('preload 里没有 usageNeverRead')
    const r: any = await api.usageNeverRead(days)
    if (!r?.ok) throw new Error(r?.message || '主进程没返回结果')
    neverRead.value = r as NeverReadResult
  } catch {
    neverRead.value = null
  } finally {
    neverReadLoaded.value = true
  }
}
/** 换视图一定收起来（否则它会跟着跑到别的页签上，像一块甩不掉的浮层） */
function closeFbar(): void { fbarPanel.value = '' }

const curProjLabel = computed(() => {
  const ids = curProjs.value
  if (!ids.length) return '全部项目'
  const names = ids.map((id) => {
    const p = projects.value.find(x => x.id === id)
    return p ? (p.name || p.id) : id
  })
  // 选得不多就全列出来（"看的是哪两个项目"这件事必须一眼可见）；
  // 选多了才收成"N 个项目"，否则一条 chip 能把整行挤爆。
  return names.length <= 2 ? names.join(' + ') : `${names[0]} 等 ${names.length} 个项目`
})

/** 点一下项目 = 加进筛选；再点一下 = 取消（多选，2026-11-05 第 14 条） */
function toggleProjFilter(id: string): void {
  const cur = curProjs.value
  curProjs.value = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]
}

/** “全部”= 清空选择（空数组就是全部，见 curProjs 的注释） */
function clearProjFilter(): void {
  curProjs.value = []
}

/**
 * 生效中的筛选条件（按顺序：项目 → 状态 → 到期 → 含归档）。
 * 这是方案 B 的核心：**"现在筛了什么"必须一眼可见** —— 老版的答案藏在四个下拉各自的
 * 显示值里，用户得挨个看过去，那就是"点起来很难受、不自然"的一半来源。
 *
 * ⚠ 项目改成多选之后（2026-11-05 第 14 条），**每个项目各占一条 chip**：
 *   一条 chips 里塞"甲 + 乙"就没法单独撤掉其中一个，又回到"要重新点开面板"的老路。
 */
const activeFilterChips = computed(() => {
  const out: { key: string; label: string }[] = []
  for (const id of curProjs.value) {
    const p = projects.value.find(x => x.id === id)
    out.push({ key: 'proj:' + id, label: p ? (p.name || p.id) : id })
  }
  if (curStatus.value) out.push({ key: 'status', label: curStatus.value })
  const due = DUE_OPTIONS.find(d => d.v === dueFilter.value)
  if (due) out.push({ key: 'due', label: due.label })
  if (readFilter.value === 'never') out.push({ key: 'read', label: '没人碰过' })
  if (searchIncludeArchive.value) out.push({ key: 'archive', label: '含归档' })
  return out
})

/** 点标签上的 ✕ = 撤掉这一条（就地生效，不需要再打开任何面板） */
function clearFilterChip(key: string): void {
  if (key === 'proj') curProjs.value = []
  else if (key.startsWith('proj:')) curProjs.value = curProjs.value.filter(x => x !== key.slice(5))
  else if (key === 'status') curStatus.value = ''
  else if (key === 'due') dueFilter.value = ''
  else if (key === 'read') readFilter.value = ''
  else if (key === 'archive') searchIncludeArchive.value = false
}

/** 一次撤掉全部（只清"筛什么"，不动分组/排序 —— 那是"怎么排"，不是筛选） */
function clearAllFilters(): void {
  curProjs.value = []
  curStatus.value = ''
  dueFilter.value = ''
  readFilter.value = ''
  searchIncludeArchive.value = false
}
const naturalResults = ref<Task[]>([])

// First-run wizard state
const showWizard = ref(false)
const wizardStep = ref(0)
const wizardInitMode = ref<'fresh' | 'import'>('fresh')
const wizardDataDir = ref('')
const wizardPythonDir = ref('')
const wizardFinishing = ref(false)
const wizardSteps = [
  { title: '选择数据目录' },
  { title: '初始化方式' },
  { title: '确认配置' },
]
/** 首次启动向导控制器（后三刀第一刀「浮层」）：wizardStep 要能自减，所以 setter 必须有 */
const wizardCtl = reactive({
  get showWizard() { return showWizard.value },
  get wizardStep() { return wizardStep.value },
  set wizardStep(v: number) { wizardStep.value = v },
  get wizardInitMode() { return wizardInitMode.value },
  set wizardInitMode(v: 'fresh' | 'import') { wizardInitMode.value = v },
  get wizardDataDir() { return wizardDataDir.value },
  get wizardPythonDir() { return wizardPythonDir.value },
  get wizardFinishing() { return wizardFinishing.value },
  get wizardSteps() { return wizardSteps },
  get wizardCanNext() { return wizardCanNext.value },
  wizardNext,
  wizardFinish,
  browseWizardDir,
  browsePythonDir,
})

const wizardCanNext = computed(() => {
  if (wizardStep.value === 0) return wizardDataDir.value.trim().length > 0
  if (wizardStep.value === 1 && wizardInitMode.value === 'import') return wizardPythonDir.value.trim().length > 0
  return true
})

watch(searchIncludeArchive, v => { saveUiPref('fc_include_archive', v); loadAll() })
const draggingId = ref<string | null>(null)
/** 多选拖拽（2026-11-21）：选中 N 张后拖其中一张，N 张一起走；单选时就是 [id] */
const draggingIds = ref<string[]>([])
const dragoverCol = ref<string | null>(null)
const previewTask = ref<Task | null>(null)

/** 架构图（2026-10-13 暮雨第 2 条 · 方案 A）：把预览任务 frontmatter 里的 `架构`
 *  （LayerDiagramSpec 的 JSON 字符串）交给纯函数画成 SVG。
 *  四态：none = 没填（整块不渲染、旧卡零影响）｜ok｜archify｜bad = JSON 坏了 → 界面说人话，不静默留白。 */
const previewArch = computed<{
  state: 'none' | 'ok' | 'archify' | 'bad'; svg: string; error?: string;
  archify?: { type: string; views: number; counts: string }
}>(() => {
  const raw = String((previewTask.value as any)?.architecture || '').trim()
  if (!raw) return { state: 'none', svg: '' }
  let spec: any
  try {
    spec = JSON.parse(raw)
  } catch (e: any) {
    return { state: 'bad', svg: '', error: e?.message || String(e) }
  }
  // archify 技能卡（2026-10-14 清单第 9 条导入进来的）：**它和方寸的分层图不是一回事**。
  // 刻意**不硬转** —— 硬转会丢信息、语义也会错（archify 有 5 种图型，方寸只有分层图）。
  // 更不许报“JSON 读不出来”：那是**误导**，JSON 明明是好的，只是格式不同。
  if (spec && typeof spec === 'object' && spec.diagram_type && spec.schema_version !== undefined) {
    const ks = ['components', 'nodes', 'steps', 'stages', 'states', 'participants']
      .filter(k => Array.isArray(spec[k]) && spec[k].length)
    return {
      state: 'archify', svg: '',
      archify: {
        type: String(spec.diagram_type),
        views: Array.isArray(spec.meta?.views) ? spec.meta.views.length : 0,
        counts: ks.map(k => `${k} ${spec[k].length}`).join(' · '),
      },
    }
  }
  try {
    return { state: 'ok', svg: buildLayerDiagram(spec) }
  } catch (e: any) {
    return { state: 'bad', svg: '', error: e?.message || String(e) }
  }
})

/**
 * 表单里**实际显示**的字段（2026-10-13 暮雨第 3 条）。
 *
 * 主进程的 spec 可以带 `visibleWhen`（可序列化声明，过得了 IPC）。语义是**任一命中即显示**：
 * ① 该字段当前值非空  ② 任务标签里有 `tag`  ③ 标题以 `titlePrefix` 开头。
 * 给“架构图”这类**只对一类卡有意义**的字段用 —— 别的卡不必看一个空文本框。
 *
 * ⚠ 隐藏 ≠ 丢值：`saveEdit` 仍按**全量** taskFieldSpecs 收集 patch，这里只管"显示不显示"。
 */
const visibleFieldSpecs = computed(() => {
  const e: any = editTask_.value || {}
  // ⚠ tags 在表单里是**逗号串**（taskToFormValues 把数组 join 了），不是数组 —— 两种都认。
  const rawTags = e.tags
  const tagList = (Array.isArray(rawTags) ? rawTags.join(',') : String(rawTags || ''))
    .split(/[,，]/).map((s: string) => s.trim()).filter(Boolean)
  const title = String(e.title || '')
  return (taskFieldSpecs.value as any[]).filter((spec: any) => {
    const w = spec.visibleWhen
    if (!w) return true
    if (w.hasValue && String(e[spec.key] ?? '').trim()) return true
    if (w.tag && tagList.includes(w.tag)) return true
    if (w.titlePrefix && title.startsWith(w.titlePrefix)) return true
    return false
  })
})
const editTask_ = ref<any>(null)
// 任务卡历史版本（2026-10-18 卡 001；2026-10-31 收口）：列表 / 单版预览 / 恢复
const taskHistoryOpen = ref(false)
const taskVersions = ref<any[]>([])
const taskVersionPreview = ref<any>(null)
const taskVersionBusy = ref(false)
// 启动台“添加/编辑应用”模态的开关 + 表单载体。
// ⚠ 此前 template（v-if / v-model / 取消按钮）与 openAddApp / saveEditApp 全都在用它，
// 唯独这里没声明 → 点“+ 添加应用”立刻 ReferenceError，界面毫无反应；
// v-if 恒为 undefined 也让模态永不出现。同一个按钮因此被反复报修（"第六次了"），
// 而历次修复都在改 CSS / dialog / 原子写 —— 没碰到真因。
const editApp_ = ref<any>(null)
const showSettings_ = ref(false)

// ── 备份 / Git / 导出：已切到 composables/useBackup.ts（拆分第四刀，2026-10-30）──
// 状态仍由 composable 持有，这里只解构使用；调用方注入 showToast。
const backup = useBackup({ toast: showToast })
const {
  backupInfo, bkForm, bkSize, bkMsg, bkMsgType, bkBusy, bkTesting, bkTab, bkLocal, bkRemote, bkStatus, bkState, bkShowLog, bkLogLines, bkVerifyResult, bkCurrentList, bkAlert, bkDotClass, bkStatusText, bkTooltip, bkFmt, bkInitBackup, bkRefreshStatus, bkLoadConfig, bkLoadSizeReport, bkMB, bkLoadList, bkSwitchTab, bkRefreshList, bkSaveConfig, bkSaveSlim, bkSaveAndRun, bkRunLocalOnly, bkTestRemote, bkRestore, bkOpenDir, bkToggleLog, bkPickDir, gitRemote, gitBranch, gitToken, gitHasToken, gitBusy, gitMsg, gitMsgType, loadGitStatus, gitSaveConfig, gitForgetToken, gitTest, gitPushNow, bkCopyResticScript, bkExportTo, bkInspected, bkInspectRow, bkVerifyPackage, bkRestoreFromFile
} = backup


const batchMode = ref(false)
const selectedBatch = ref<string[]>([])

/** 项目结构图模态（2026-10-29 暮雨第 2 条）：null = 没开 */
// trashBatchMode / selectedTrashBatch 已随回收站组件搬走（2026-10-23）
const dataDir = ref('')

// ── 分区头整组选择（2026-10-25 暮雨第 11 条）──────────────────────────────
// “一堆空草稿想全部归档，发现不能一键选所有草稿，只能一个个点”。
// 归档视图早有“按状态快选”，但看板没有 —— 整理时反而要绕四步。
// 现在列 / 列表 / 卡片三种视图的分区头各有一个框，语义与邮箱一致：
// 全选态打勾、部分选中打横线（indeterminate）、点一下选中整组、再点只取消这组。
function groupAllSelected(col: { tasks: Array<{ id: string }> }): boolean {
  return col.tasks.length > 0 && col.tasks.every((t) => selectedBatch.value.includes(t.id))
}
function groupSomeSelected(col: { tasks: Array<{ id: string }> }): boolean {
  const n = col.tasks.filter((t) => selectedBatch.value.includes(t.id)).length
  return n > 0 && n < col.tasks.length
}
function toggleGroupSelect(col: { tasks: Array<{ id: string }> }): void {
  const ids = col.tasks.map((t) => t.id)
  if (ids.every((id) => selectedBatch.value.includes(id))) {
    // 整组取消：只摘掉这组，别的组的选择保留（与归档区“可叠加”同口径）
    selectedBatch.value = selectedBatch.value.filter((id) => !ids.includes(id))
  } else {
    selectedBatch.value = Array.from(new Set([...selectedBatch.value, ...ids]))
  }
}


// ── Review ─────────────────────────────────────────────────────────
const reviewModal = ref<{ id: string; title: string; kind: 'approval' | 'acceptance' | 'direct'; intent?: 'accept' | 'reject' } | null>(null)
const launchpadApps = ref<any[]>([])
// 待办：数据 / 筛选 / 排序 / 多选 / 编辑弹窗在 composables/useTodos.ts（2026-10-23 · 拆分第 9 块）。
// 模板在 views/TodosView.vue（第 10 块）。
// `todos` 这个 ref 全文件 60 处共用（日历 / 在途一屏 / 日志转待办 / 项目统计），
// 所以**不能**把状态交给组件自持：先抽组合式函数（第 9 块，零行为变化），再搬模板（第 10 块）。
// ⚠ 这里保留 `todosApi` 这个整体引用 —— 视图组件要拿它的全部返回值当控制器（见文件末尾 todoViewCtl）。
const todosApi = useTodos({ toast: showToast, offerUndo })
const {
  todos, todoFilter, todoProjectFilter, todoSort, showConvertedTodos,
  convertedTodosCount, filteredTodos, todoStats, todoHealthIssue,
  todoConfirm_,
  todoProjectFilterProject, clearTodoFilters, overdueDays, prioClass, loadTodos,
  importTextLinesAsTodos, toggleTodo, askDeleteTodo,
  todoBatchMode, selectedTodoBatch, toggleTodoBatchMode, toggleTodoBatchSelect,
  onTodoItemClick, toggleSelectAllTodos, exitTodoBatch,
  executeBatchTodoDone, executeBatchTodoDelete,
  todoEdit_, todoEditSaving, openTodoEditor, closeTodoEditor, openTodoCreator, saveTodoEdit,
} = todosApi

/** 待办编辑弹窗控制器（后三刀第一刀「浮层」）：todoEdit_ 是 ref，getter 返回 .value，v-model 才写得进属性 */
const todoCtl = reactive({
  get todoEdit_() { return todoEdit_.value },
  set todoEdit_(v: any) { todoEdit_.value = v },
  get todoEditSaving() { return todoEditSaving.value },
  get projects() { return projects.value },
  closeTodoEditor,
  saveTodoEdit,
})
const launchpadConfigPath = ref('')
const blockerChains = ref<any[]>([])
/** 阻塞链是否真的读到过 —— 没读到不许显示成「没被挡」 */
const blockersLoaded = ref(false)
// 阻塞链的派生量（totalBlockedTasks / blockerImpact / blockerAdvice / blockerImpactById）
// 已于 2026-10-23 随“阻塞源”搬进 views/BlockersView.vue —— 这四个在这里**零引用**，
// 是第 2 块搬完留下的死代码（守卫只查模板引用，查不到这种脚本内自循环的死簇）。
const projectProgress = ref<Record<string, any>>({})

// ── 通知中心：已切到 composables/useNotifications.ts（拆分第五刀，2026-10-30）──
const notifications = useNotifications({
  toast: showToast,
  navigateTo,
  openCard,
  showParseErrors,
  openSettings: () => { showSettings_.value = true },
  // 问卷待答通知 → 打开问卷页并定位到那一卷（2026-11-11）
  openQuestionnaire: (deck?: string) => { qnFocusDeck.value = String(deck || ''); qnOpen.value = true },
  // 已批准未开单 → 去决策页（2026-11-28 起不再「落卡」）
  openDecisions: () => { switchView('decisions') },
  // 草案待提成 → 切到项目页并打开那一项目的作战计划（2026-11-11 · 0.7.0 规划根基）
  // ⚠ 目标对象 `{id, name}` 就够了：openPlans 只用来拉那一份计划卡。
  openPlanDrafts: async (projectId?: string) => {
    const id = String(projectId || '').trim()
    if (!id) return
    openLegacyPlanFromPlanning(id)
  },
  // 结构地图该核实 → 打开地图弹窗（那里逐项目一行，「最后核实」日期就在行上）
  openStructMap: () => { void openStructMap() },
  // 记忆待审批 → 记忆页 + 待审批筛选（2026-11-20）
  openMemoryPending: () => { goMemoryPending() },
  // 项目记忆草稿 → 记忆页“项目记忆”子页签（2026-12-13）
  openProjectMemoryDraft: () => { goProjectMemoryDraft() },
})
const {
  NC_TYPE_META, ncOpen, ncReady, ncLoading, ncUnread, ncItems, ncHidden, ncHiddenProjects, ncShowAgent, isAgentOwned,
  ncFilter, ncCounts, ncVisible, ncHeadSub, ncRelTime, ncStatus, ncMuted, ncStatusText, ncLoad, ncUnmuteAll, ncRefresh, ncToggle, closePanel, ncSetFilter, ncTargetOf, ncClickItem, ncToggleRead, ncMarkAllRead, ncDelete, ncClearAll, ncInit
} = notifications

// 全局快捷键（Ctrl+Z 撤上一笔状态动作 / Ctrl+S 点弹窗主按钮）。
// ⚠ 它**不属于通知**：撤的是 App 的 undoBar + runUndo，搬进 useNotifications 会引用不到。
function onShortcutKeydown(e: KeyboardEvent): void {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  // ── 全局搜索（2026-12-11）：Ctrl+K ────────────────────────────────
  // 焦点在输入框里也接管：正在看板搜索框里找东西时按 Ctrl+K 扩到四类一起搜，是常态用法。
  // 代价是输入框内打不出 Ctrl+K 的组合字符 —— 中文输入法用不上它，可接受。
  if (e.key === 'k' || e.key === 'K') {
    e.preventDefault()
    if (gsOpen.value) gsOpen.value = false
    else openGlobalSearch()
    return
  }
  // ── 重做（2026-11-28）：Ctrl+Y / Ctrl+Shift+Z；与 Ctrl+Z 同一套“编辑框内放行原生”规则 ──
  const isRedo = (e.shiftKey && (e.key === 'z' || e.key === 'Z')) || e.key === 'y' || e.key === 'Y'
  if (isRedo) {
    if (isEditableTarget(document.activeElement as any)) return
    e.preventDefault()
    void runRedo()
    return
  }
  if (e.shiftKey) return
  // ── Ctrl+Z：撤回上一笔状态动作（撤销条同源）─────────────────────────
  if (e.key === 'z' || e.key === 'Z') {
    // 2026-10-21 暮雨实测：原来"焦点在输入框就一律放行"—— 他点完完成、焦点落在某处，
    //   按 Ctrl+Z 完全没反应，于是判定"快捷键无用"。当时的修法是**只要撤销条在就接管，
    //   不管焦点在哪**。代价没算清，2026-11-12 第 3 条报了出来：
    //   “编辑日志文本时，有时想撤销错误的粘贴，结果好像自动撤销了一条日志操作”。
    // 所以现在是两条并存的规则（判据在 `shared/undoKey.ts`，纯函数、可单测）：
    //   ① 焦点在**可编辑文本**里（textarea / 文本型 input / contenteditable）→ 撤字，放行原生；
    //   ② 其它任何地方（按钮 / 卡片 / 空白）→ 撤数据动作（10-21 那次报障的场景不再复发）。
    const owner = decideUndoKey(!!undoBar.value, isEditableTarget(document.activeElement as any))
    if (owner !== 'data') return
    e.preventDefault()
    void runUndo()
    return
  }
  if (e.key !== 's' && e.key !== 'S') return
  // 无论有没有弹窗都拦掉默认行为：Chromium 的 Ctrl+S 是“保存网页”，在 Electron 里
  // 可能弹出保存对话框，比什么都不做更烦人。
  e.preventDefault()
  const overlays = Array.from(document.querySelectorAll<HTMLElement>('.overlay'))
    .filter(el => window.getComputedStyle(el).display !== 'none')
  const top = overlays[overlays.length - 1]
  if (!top) return
  const btn = top.querySelector<HTMLButtonElement>('.acts button.pri')
  if (btn && !btn.disabled) btn.click()
}

const toast = reactive({ show: false, msg: '', type: 'info' })



// Logs polling: refresh logs list every 5s when viewing logs
watch(curView, (val) => {
  if (val === 'logs') {
    loadLogs()
    logPollingTimer = setInterval(loadLogs, 5000)
  } else {
    if (logPollingTimer) {
      clearInterval(logPollingTimer)
      logPollingTimer = null
    }
  }
  // 决策视图（2026-10-14）：不再在这里拉数据 —— 视图是 v-if 挂载的组件，
  // 它自己的 onMounted 就是"每次进门拉一次"，两处都写等于两份真相。
})

// ── 随问（2026-10-22 · 03 任务一/二/三；2026-11-03 整块搬进 useAsk）────────
// 结构化问答 / 随纠 / 出单 / 月报表 / 跨渠道 token / 余额口径全在 composable，
// 这里只把依赖传进去；模板在 views/AskView.vue，进门由它自己 onMounted 拉一次。
const ask = useAsk({ projects, loadAll, showToast, offerUndo, aiUsageTail, costAsk })
// 显式解构：`askCtl` 要给 `views/AskView.vue` 当 prop，而拆分守卫是按源码文本数键的
// （展开 `...ask` 它看不见 —— 会把这些键全判成“控制器里没有”）。
const {
  askQ, askBusy, askAns, askGroups,
  runAsk, askQuick, askToDshPackage,
  askDshProject, askDshBusy, askDshProjects, askToDsh, askDshMode,
  correctOpen, correctText, correctBusy, correctErr, openCorrect, closeCorrect, runCorrect,
  batchBusy, runBatch,
  usageMonths, usageLoading, usageReadError, chanReport, chanDays, chanPick, chanReadError, chanLoading, loadChannels,
  balanceStatus, providerLabel, balanceObserving, refreshBalance, fmtCost, initAsk, initCost,
} = ask

/** 模型单价表（2026-10-25 卡 005 B 档）：**空表 = 一律未折算**，方寸不预置任何默认价 */
const priceRows = ref<Array<{ model: string; in: string; out: string }>>([])
const priceSaving = ref(false)
const priceMsg = ref('')

/** 定点字符串 → 输入框里好看的形式：`2.00000000` → `2`、`0.50000000` → `0.5` */
function trimFixed(v: unknown): string {
  const s = String(v ?? '').trim()
  if (!s || s.indexOf('.') < 0) return s
  return s.replace(/0+$/, '').replace(/\.$/, '')
}

async function loadPrices(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.llmGetPrices()
    priceRows.value = (Array.isArray(r?.rows) ? r.rows : []).map((x: any) => ({
      model: String(x?.model || ''), in: trimFixed(x?.in), out: trimFixed(x?.out),
    }))
    priceMsg.value = r?.warn || ''
  } catch {
    priceRows.value = []
  }
}

function addPriceRow(): void {
  priceRows.value.push({ model: '', in: '', out: '' })
}

async function savePrices(): Promise<void> {
  if (priceSaving.value) return
  priceSaving.value = true
  priceMsg.value = ''
  try {
    // ⚠ 过桥必须给裸对象：`priceRows.value` 是 Vue 响应式代理，contextBridge 走结构化克隆会抛
    //   “An object could not be cloned”。这是本项目第四次踩（前三次：tiers / 偏好 / IPC 载荷）——
    //   假 preload 的 cloneGuard 当场把它抓成红，否则界面上只会看到"保存失败"。
    const r: any = await (window as any).tegula.llmSetPrices(toPlain(priceRows.value))
    if (!r?.ok) { priceMsg.value = r?.error || '保存失败'; showToast('单价保存失败：' + (r?.error || '未知原因'), 'error'); return }
    // 界面显示的必须是**真存下来的那份**（清洗会丢空名行、非法价行）
    priceRows.value = (r.rows || []).map((x: any) => ({ model: String(x.model), in: String(x.in), out: String(x.out) }))
    priceMsg.value = `已保存 ${priceRows.value.length} 个模型的单价`
    showToast('单价已保存', 'success')
  } catch (e: any) {
    priceMsg.value = e?.message || String(e)
    showToast('单价保存失败：' + priceMsg.value, 'error')
  } finally {
    priceSaving.value = false
  }
}

const views = [
  { id: 'active', label: '看板' },
  // 成本（2026-11-28 · 暮雨：「成本控制（AI 花销）藏在一个叫“问答”的东西里，简直有什么大病。
  // 这种东西才值得单开一个页签」）—— 花销是用量的事，不是查询的事；两件事混在一页，
  // 用户既找不到账，也读不懂问答那一屏为什么那么长。
  { id: 'cost', label: '成本' },
  { id: 'todos', label: '待办' },
  // 想法（2026-10-22 · 暮雨：“随手记一个念头，之后决定做/不做/搁置，现有待办/日志/任务都放不下”）
  // 页面紧挨“待办”：两者是同一件事的两个阶段（念头 → 要做的事）
  { id: 'ideas', label: '想法' },
  // 记忆（2026-11-17）：放"想法"旁边 —— 两者都是"不发生就没了"的东西，
  // 但想法是"还没做"，记忆是"已经发生过"。别混成一类。
  { id: 'memory', label: '记忆' },
  { id: 'logs', label: '日志' },
  { id: 'projects', label: '项目' },
  // 推荐执行（2026-12-06 · 用户拍板把「今天」改名并重做；位置也由用户定：
  // 「别给我扔在工具栏左边第一位，放在项目和日历中间。第一位放看板是无懈可击的」）。
  { id: 'today', label: '推荐执行' },
  { id: 'blockers', label: '阻塞' },
  // 2026-12-07 改名：路线图 → 规划。
  // 用户：「如果路线图真的变成规划，它值得这个位置」。
  // 它本来就叫 RoadmapView，内容是各项目阶段里程碑完成度 + 14 天趋势，
  // 叫「路线图」没人把它和"项目规划"对上号 —— 于是被当成看过的旧页面藏在「更多」里。
  // ⚠ id 仍是 `roadmap`（prefs 里存的是 id，改 id 会让老布局全部失效）。
  { id: 'roadmap', label: '规划' },
  { id: 'calendar', label: '日历' },
  { id: 'archive', label: '归档' },
  // 已取消（2026-11-27 先立成独立页；2026-11-28 暮雨：「这玩意本来就是看板的子页面，
  // 早就应该到看板里呆着了」）—— 所以它**不在这张顶栏页签表里**，而是看板页里的子页
  // （见模板 `.board-subnav`）。它仍需出现在 ALL_VIEWS：标签/返回/统计要按 id 查得到。
  { id: 'trash', label: '回收站' },
  { id: 'launchpad', label: '启动台' },
  { id: 'decisions', label: '决策' },
  { id: 'skills', label: '接入' },
  // 插件（2026-11-20）：紧挨“技能”放 —— 两者最容易被混为一谈，摆在一起才好对照
  // （技能 = 提示词，复制过去 agent 自己装；插件 = 常驻通道，装错了是“连不上”）。
  { id: 'plugins', label: '插件' },
  { id: 'services', label: '服务' },
]
/** 视图表（含**非页签**视图）—— 2026-10-12：`help` 只走顶栏“?”入口，
    不在页签行里再放一个重复的（页签行已经 13 个）。
    2026-11-28：`cancelled` 同理 —— 它是看板的子页（看板页头 `.board-subnav`），
    不占顶栏页签；但 `curViewLabel` / 返回 / 计数都按 id 查表，所以必须在这里。
    ⚠ 这里**不是**页签表：`views` 才决定顶栏显示与工作区布局。 */
const ALL_VIEWS = [...views, { id: 'help', label: '帮助手册' }, { id: 'cancelled', label: '已取消' }]

// ── 顶栏“更多”：低频页签折叠（2026-10-25 暮雨 → 2026-11-18 升级成工作区）─────────
// 原话（10-25）：“帮我搞个更多菜单，该折叠的就折叠。我认为"技能""服务""启动台"都可以收起来，
//        至少对我而言是低频功能。或者后续改成用户可以自己设置哪些功能折叠，最少维持 7 个功能按钮在场。”
// 原话（11-18）：“依然很臃肿……提供 2-3 种预设工作区……另外留一个自定义模式，让用户自己排序或折叠
//        （有最少按钮和最多按钮限制）……做个可视化拖拽排序……单独弄个小画布，可以保存可以取消。”
//
// 所以现在有**两层**：① 三套预设一键换（日常/专注/全量）；② 自定义画布能拖能点、能保存能取消。
// 布局算法全在 `../shared/viewLayout`（纯函数，Node 里可直接断言），这里只做接线。
// ⚠ 老键 `fc_views_collapsed` 仍然读：升级上来的用户只有它，不该被抹成默认。
const VIEW_LAYOUT_KEY = 'fc_view_layout'
/** @deprecated 老键，只读不写（读取时作为 legacy 传进 normalizeLayout） */
const VIEWS_COLLAPSED_KEY = 'fc_views_collapsed'
/** 顶栏至少留几个页签在外面（暮雨定的下限，也是护栏） */
const VIEWS_MIN_VISIBLE = MIN_VISIBLE
/** 顶栏最多几个（2026-11-18 新增上限：再多就挤爆页面） */
const VIEWS_MAX_VISIBLE = MAX_VISIBLE
/** 默认收起：2026-12-03 起「日常」= 10 个在外，其余 8 个（问答/想法/阻塞/路线图/启动台/技能/插件/服务）收起 */

const viewLayout = ref<ViewLayout>(canonicalLayout(normalizeLayout(
  readUiPref<unknown>(VIEW_LAYOUT_KEY, null),
  views.map(v => v.id),
  // 2026-11-27：老键只在**真的存在**时当 legacy；没存过就交给 normalizeLayout 走 defaultLayout()。
  // 以前这里塞 DEFAULT_HIDDEN 当兜底 → 新用户也走"老键迁移"分支，初始只收 4 个，
  // 与「日常」预设不是同一套 —— 这就是"日常不太固定"的真因。
  readUiPref<unknown>(VIEWS_COLLAPSED_KEY, null),
), views.map(v => v.id)))
const moreOpen = ref(false)
/** 自定义画布开着没有 */
const viewLayoutOpen = ref(false)
/** 页签的表（`views` 是数组，画布要按 id 查名字） */
const viewSeq = computed(() => resolveOrder(viewLayout.value, views.map(v => v.id)))
const viewSplit = computed(() => splitVisible(viewLayout.value, views.map(v => v.id)))
/** 顶栏上直接显示的页签（按用户排的顺序） */
const visibleViews = computed(() =>
  viewSplit.value.visible.map(id => views.find(v => v.id === id)!).filter(Boolean))
/** 收在“更多”里的页签 */
const moreViews = computed(() =>
  viewSplit.value.hidden.map(id => views.find(v => v.id === id)!).filter(Boolean))
/** 当前停在被折叠的页签里？（决定“更多”按钮显不显示它的名字） */
const curViewInMore = computed(() => moreViews.value.some(v => v.id === curView.value))

function pickMoreView(id: string): void {
  moreOpen.value = false
  switchView(id)
}

/**
 * 把一套布局落盘。**只在用户按了保存/预设时才调** ——
 * 画布里拖到一半反悔按取消，不产生任何写入（那就该真的没有痕迹）。
 */
function commitViewLayout(next: ViewLayout): void {
  const ids = views.map(v => v.id)
  // 2026-11-27：preset 必须与内容一致 —— 被改过的布局不许再自称「日常」。
  const clean = canonicalLayout(normalizeLayout(next, ids), ids)
  viewLayout.value = clean
  saveUiPref(VIEW_LAYOUT_KEY, toPlain(clean))
}

function openViewLayout(): void {
  moreOpen.value = false
  viewLayoutOpen.value = true
}

function closeViewLayout(): void {
  viewLayoutOpen.value = false
}

/** 画布按了「保存」 */
function onViewLayoutSave(next: ViewLayout): void {
  commitViewLayout(next)
  viewLayoutOpen.value = false
  showToast(`顶部工具栏已换：${describeLayout(viewLayout.value)}（顶栏 ${views.length - viewLayout.value.hidden.length} 个）`, 'success')
}

/** 画布按了「恢复默认（日常）」—— 只是把草稿换掉，仍要按保存 */
function onViewLayoutReset(): void {
  viewLayoutOpen.value = false
  commitViewLayout(defaultLayout())
  showToast('已恢复默认：日常工作区', 'success')
}

/** 直接套一套预设（设置页与「更多」菜单里的快捷入口都走这里） */
function applyViewPreset(id: string): void {
  const r = applyPreset(id, views.map(v => v.id))
  if (!r.ok) { showToast(r.error, 'error'); return }
  commitViewLayout(r.layout)
  showToast(`已切到「${describeLayout(r.layout)}」工作区`, 'success')
}

/**
 * 勾/取消勾一个页签在顶栏的可见性（设置页那排复选框仍保留 —— 它比画布快）。
 * 护栏：顶上至少 `MIN_VISIBLE`、至多 `MAX_VISIBLE`。
 */
function onViewVisibleChange(id: string, ev: Event): void {
  const wantVisible = (ev.target as HTMLInputElement).checked
  const cur = viewLayout.value.hidden.includes(id)
  // 状态没变（复选框被 :checked 回弹）就不折腾
  if (wantVisible === !cur) return
  const r = toggleVisible(viewLayout.value, id, views.map(v => v.id))
  if (!r.ok) {
    // 说清为什么不行 + 现在几个 —— 直接拒绝，不改状态（复选框由 :checked 回弹）
    showToast(r.error, 'error')
    return
  }
  commitViewLayout(r.layout)
}

function onViewVisibleToggle(id: string): void {
  const r = toggleVisible(viewLayout.value, id, views.map(v => v.id))
  if (!r.ok) { showToast(r.error, 'error'); return }
  commitViewLayout(r.layout)
}

/**
 * 从“更多”菜单直达画布。
 * 2026-10-25：原来那段说明是**纯文本**摆在菜单底部（把浮层撑长，暮雨否掉）；
 * 2026-11-18：那条菜单项现在打开的是**拖拽画布**，不再是设置页里的一排复选框。
 */
function openViewsSetting(): void {
  openViewLayout()
}

function resetCollapsedViews(): void {
  commitViewLayout(defaultLayout())
  showToast('已恢复默认：日常工作区', 'success')
}
/** 当前工作区叫什么（顶栏画布按钮与设置页共用一份文案） */
const curLayoutName = computed(() => describeLayout(viewLayout.value))
/** 关于页等地方显示中文页签名 —— 直接把 curView（active/projects…）印给用户是术语 */
const curViewLabel = computed(() => ALL_VIEWS.find(v => v.id === curView.value)?.label || curView.value)

const pickerStyle = {
  right: '20px',
  top: '50%',
  transform: 'translateY(-50%)',
}

// ── Computed ────────────────────────────────────────────────────────────

const boardClass = computed(() => ({
  pv: curView.value === 'projects',
  'board-page': isBoardView.value,
  'batch-mode': batchMode.value,
  // 列表视图（2026-09-28）：把 #board 从"横向排的列"换成"纵向滚动的分区"。
  // ⚠ 必须是**类**而不是 v-if 换 main —— main#board 是 flex 容器，
  //   两种摆法共用同一个容器才能保住 flex:1 + overflow 的滚动行为。
  'list-mode': isBoardView.value && boardView.value === 'list',
  // 信息卡墙（2026-10-10，卡 20261010-003）：与列表视图同理，共用 #board 容器，
  // 只换排列方向与滚动轴（横排 → 纵滚的网格）。
  'cards-mode': isBoardView.value && boardView.value === 'cards',
}))

// Normalize project field: array → first element, or empty string
function normProject(p: any): string {
  if (!p) return ''
  if (Array.isArray(p)) return p[0] || ''
  return p
}

// filteredTasks defined after archiveTask below

/** 项目 id → 显示名（找不到就回退 id，绝不留空标题） */
function projectNameOf(id: string): string {
  if (!id) return ''
  const p: any = (projects.value as any[]).find(x => x && x.id === id)
  return (p && (p.name || p.id)) || id
}

// ── 项目页签两种新摆法的数据（2026-09-29）────────────────────────────────
// 003 卡的驳回原话是“只是个大号看板入口，不是项目管理”。缺的不是数字，
// 是**关系**：任务卡在哪个状态、最近谁动过、有没有阻塞、方针与结构地图缺不缺。
// 这三份派生数据只服务于概览卡/主从，不进 projectStats（那是项目墙在用的，口径不能动）。

/** 每个项目的状态分布（概览卡的状态条 + 图例），与“总任务”同口径：只算活跃任务 */
const pvBreakdown = computed<Record<string, Array<{ status: string; n: number; cls: string }>>>(() => {
  const out: Record<string, Array<{ status: string; n: number; cls: string }>> = {}
  for (const p of projects.value) {
    const m = new Map<string, number>()
    for (const t of tasks.value) {
      if (normProject(t.project) !== p.id) continue
      const s = t.status || '未标记'
      m.set(s, (m.get(s) || 0) + 1)
    }
    out[p.id] = [...m.entries()]
      .map(([status, n]) => ({ status, n, cls: statusClass(status) }))
      .sort((a, b) => b.n - a.n)
  }
  return out
})

/** 每个项目最近动过的那条任务（“最近：<相对时间> · <标题>”） */
const pvLatest = computed<Record<string, Task | null>>(() => {
  const out: Record<string, Task | null> = {}
  for (const p of projects.value) {
    let best: Task | null = null
    for (const t of tasks.value) {
      if (normProject(t.project) !== p.id) continue
      if (!t.updated) continue
      if (!best || Number(parseTime(t.updated)) > Number(parseTime(best.updated))) best = t
    }
    out[p.id] = best
  }
  return out
})

/**
 * 每个项目头上压着几条阻塞（阻塞源按它自己所属的项目计）。
 *
 * ⚠ 数据源从 `blockerChains` 换成 `blockers`（findBlockers）：前者只在
 * loadViewData('blockers') 时才加载 —— 用户没进过“阻塞”页签时它恒为空，
 * 项目页的“⚠ N 个阻塞源”于是永远不显示（假 0）。findBlockers 走 loadAll
 * 每次都拉，且返回形状同源（ipc.ts 把 getBlockerChains().map 成 {id,title,blockers}）。
 */
const pvBlocked = computed<Record<string, number>>(() => {
  const byId = new Map(tasks.value.map(t => [t.id, t]))
  const out: Record<string, number> = {}
  for (const c of blockers.value) {
    const t = byId.get(c.id)
    const pid = t ? normProject(t.project) : ''
    if (pid) out[pid] = (out[pid] || 0) + 1
  }
  return out
})

/** 状态条/图例的底色 —— 与 statusClass 同一套语汇，颜色按"冷→暖→收口"排 */
const STATUS_SEG_COLOR: Record<string, string> = {
  draft: '#c3bce0', review: '#b8a6d9', todo: '#9ca3af', doing: '#6366f1',
  verify: '#d9a44a', done: '#54814b', reject: '#b44141',
}
function statusSegColor(cls: string): string {
  return STATUS_SEG_COLOR[cls] || '#c3bce0'
}

/** 状态条一格的宽度（按任务数占比）；没有任务时给 0，条子自然空着 */
function segWidth(n: number, total: number): string {
  return total > 0 ? (n / total * 100).toFixed(2) + '%' : '0%'
}

/** 项目完成进度（0~100）—— 主从/概览共用；progress 还没读回来时是 0 而不是 NaN */
function projectPercent(id: string): number {
  const pp = (projectProgress.value || {})[id]
  return pp && Number.isFinite(pp.percent) ? pp.percent : 0
}

/** 详情页完成度百分比：与状态分布条同源（projectStats 的任务计数），0 卡时为 0（界面显示空态环） */
const pvPct = computed(() => {
  const p = pvCurrent.value
  if (!p || !p.taskCount) return 0
  return Math.round((p.completedTasks / p.taskCount) * 100)
})

/** 主从视图左侧选中的项目（默认第一个；不写 prefs —— 记一个可能消失的项目 id 没意义） */
const pvSelected = ref<string>('')
const pvCurrent = computed(() =>
  projectStats.value.find(p => p.id === pvSelected.value) || projectStats.value[0] || null)

/**
 * 项目三字段（状态 / 路线图 / 说明）的就地编辑态（2026-10-22 · 施工单包 06）。
 *
 * 为什么不做成弹窗 / 设置页：06 单红线“一个入口一个动作，不加设置页不加确认弹窗链”。
 * 打开时把**打开那一刻**的值另存一份（`noteEditBase`）—— 保存只提交真改过的字段；
 * 撤销靠主进程回传的 `before` 再写回一次，全程不需要前端猜原值。
 */
const noteEdit = ref<{ id: string; name: string; 状态: string; 路线图: string; 说明: string; repo: string; app: string } | null>(null)
const noteEditBase = ref<Record<string, string>>({})
const noteSaving = ref(false)
const NOTE_FIELDS: readonly string[] = ['状态', '路线图', '说明']
/** 2026-11-29：路径字段与文本字段分开走（校验规则不同）。存在性只用于界面提示。 */
const PATH_FIELDS: readonly string[] = ['repo', 'app']
const pathExists = ref<Record<string, boolean>>({})

/**
 * 移除项目登记（2026-10-05 用户：“项目页签里似乎没有添加和删除项目的入口”）。
 *
 * 边界说死：**只从 registry.yaml 删掉那一条登记** —— 任务卡、方针卡、项目仓库文件一个都不动；
 * 删完该项目下的卡变成“未归属项目”。破坏性 + 影响面不可猜 → 二次确认里逐条写明。
 * （随时可在“＋ 添加项目”重新登记回来，所以这不是不可逆操作。）
 */
async function removeProject(p: any): Promise<void> {
  const nm = p?.name || p?.id || ''
  const n = p?.taskCount != null
    ? p.taskCount
    : (Number(p?.counts?.todo || 0) + Number(p?.counts?.doing || 0) + Number(p?.counts?.review || 0))
  const msg = `移除项目登记“${nm}”？\n\n`
    + `· 只从 registry.yaml 删掉这一条登记\n`
    + `· 任务卡（${n} 张）全部保留 —— 只是变成“未归属项目”\n`
    + `· 方针卡与项目文件夹里的文件，一个字节都不动\n\n`
    + `（随时可以在项目页签“+ 添加项目”重新登记回来）`
  if (!await askConfirm(msg)) return
  try {
    const res: any = await (window as any).tegula.registryRemoveProject(p.id)
    if (!res?.ok) { showToast('移除失败：' + (res?.error || '未知错误'), 'error'); return }
    showToast(`已移除项目登记“${nm}”—— 还能在“+ 添加项目”里重新登记`, 'success')
    await loadAll()
    if (pvView.value === 'trip') await loadTripBoard()
  } catch (e: any) {
    showToast('移除异常：' + (e?.message || e), 'error')
  }
}

// ── 项目三字段就地编辑（2026-10-22 · 施工单包 06）────────────────────────
/**
 * 打开编辑：值从主进程读（`registry:readFields`），不从界面缓存抄 ——
 * 详情页的 `pvCurrent` 是**任务统计派生**的，字段可能已经过时（别让"打开就看到旧值"再犯一次）。
 */
async function openNoteEdit(p: any): Promise<void> {
  if (!p?.id) return
  try {
    const r: any = await (window as any).tegula.registryReadFields(p.id)
    if (!r?.ok) {
      showToast(`读不到“${p.name || p.id}”这三个字段：${r?.error || '未知原因'}`, 'error')
      return
    }
    const f = r.fields || {}
    const pr: any = await (window as any).tegula.registryReadPaths(p.id)
    const paths = (pr && pr.paths) || {}
    pathExists.value = (pr && pr.exists) || {}
    noteEditBase.value = {
      状态: String(f['状态'] || ''),
      路线图: String(f['路线图'] || ''),
      说明: String(f['说明'] || ''),
      repo: String(paths.repo || ''),
      app: String(paths.app || ''),
    }
    noteEdit.value = {
      id: p.id,
      name: p.name || p.id,
      状态: noteEditBase.value['状态'],
      路线图: noteEditBase.value['路线图'],
      说明: noteEditBase.value['说明'],
      repo: noteEditBase.value['repo'],
      app: noteEditBase.value['app'],
    }
  } catch (e: any) {
    showToast('读取异常：' + (e?.message || e), 'error')
  }
}

function cancelNoteEdit(): void {
  noteEdit.value = null
  noteEditBase.value = {}
}

/**
 * 保存：**只提交真改过的字段**（06 单要求 —— 没改就不提交，避免把没展示过的空值顺手写回去）。
 * 成功后挂撤销条：撤销 = 拿主进程回传的 `before` 再写一次，一步退回去。
 */
async function saveNoteEdit(): Promise<void> {
  const f = noteEdit.value
  if (!f || noteSaving.value) return
  const changed = NOTE_FIELDS.filter(k => String((f as any)[k] || '') !== String(noteEditBase.value[k] || ''))
  const changedPaths = PATH_FIELDS.filter(k => String((f as any)[k] || '').trim() !== String(noteEditBase.value[k] || '').trim())
  if (!changed.length && !changedPaths.length) {
    showToast('没改任何字段，没什么可保存的')
    cancelNoteEdit()
    return
  }
  noteSaving.value = true
  try {
    const patch: Record<string, string> = {}
    for (const k of changed) patch[k] = String((f as any)[k] || '')
    const pathPatch: Record<string, string> = {}
    for (const k of changedPaths) pathPatch[k] = String((f as any)[k] || '').trim()
    // 文本走三字段通道、路径走路径通道：两条通道各有各的白名单与校验
    let r: any = { ok: true, before: {} }
    if (changed.length) {
      r = await (window as any).tegula.registryUpdateFields(f.id, toPlain(patch))
      if (!r?.ok) { showToast(`没保存成：${r?.error || '未知原因'}`, 'error'); return }
    }
    let pr: any = { ok: true, before: {} }
    if (changedPaths.length) {
      pr = await (window as any).tegula.registryUpdatePaths(f.id, toPlain(pathPatch))
      if (!pr?.ok) { showToast(`路径没保存成：${pr?.error || '未知原因'}`, 'error'); return }
    }
    const before = r.before || {}
    const beforePaths = pr.before || {}
    const nm = f.name
    const id = f.id
    const labels = [...changed, ...changedPaths.map(k => (k === 'repo' ? '仓库路径' : '启动程序'))]
    cancelNoteEdit()
    projects.value = await (window as any).tegula.loadProjects()
    offerUndo(`已改“${nm}”的${labels.join(' / ')}`, async () => {
      if (changed.length) {
        const back: any = await (window as any).tegula.registryUpdateFields(id, toPlain(before))
        if (!back?.ok) throw new Error(back?.error || '这些字段已被改动，改不回去了')
      }
      if (changedPaths.length) {
        const backP: any = await (window as any).tegula.registryUpdatePaths(id, toPlain(beforePaths))
        if (!backP?.ok) throw new Error(backP?.error || '这些路径已被改动，改不回去了')
      }
      projects.value = await (window as any).tegula.loadProjects()
    })
  } catch (e: any) {
    showToast('保存异常：' + (e?.message || e), 'error')
  } finally {
    noteSaving.value = false
  }
}


// ── 在途一屏（2026-10-31 · 状态/动作已整体搬进 composables/useTripBoard.ts）──────
// App 只留“项目页还要用的那几个”：偏好同步（syncBoardPrefs）读的五个 ref、
// 主从详情页的 msGitRow / loadTripBoard、以及移除项目后按需刷新。
const tripBoard = useTripBoard({ pvCurrent, pvSelected, pvView, showToast, copyWithToast })
const {
  TRIP_CRITERIA_OPTIONS, TRIP_COL_OPTIONS,
  tripMode, tripCriteria, tripManualIds, tripCols, tripHealthOverrides,
  msGitRow, loadTripBoard,
} = tripBoard

const projectStats = computed(() => {
  return projects.value.map(p => {
    const projTasks = tasks.value.filter(t => normProject(t.project) === p.id)
    const active = projTasks.filter(t => t.status !== '完成' && t.status !== '驳回')
    const completed = projTasks.filter(t => t.status === '完成')
    let lastActivity: string | null = null
    for (const t of projTasks) {
      if (t.updated && (!lastActivity || t.updated > lastActivity)) {
        lastActivity = t.updated
      }
    }
    return {
      id: p.id,
      name: p.name || p.id,
      // 概览卡要显示工作目录（registry 里登记的那个）——项目墙不用它，但同一份数据顺手带上
      repo: p.repo || '',
      // 说明（2026-10-16 批次第 2 项）：13 份项目说明转正，详情页一句话定位
      note: p['说明'] || '',
      // 2026-10-22 · 06 单：状态 / 路线图 与说明一起在详情页显示并可就地改
      statusNow: p['状态'] || '',
      roadmap: p['路线图'] || '',
      taskCount: projTasks.length,
      activeTasks: active.length,
      completedTasks: completed.length,
      lastActivity,
      health: computeHealth(projTasks, lastActivity),
    }
  })
})

// ── Functions ───────────────────────────────────────────────────────────

function computeHealth(tasks: Task[], lastActivity: string | null): string {
  if (tasks.length === 0) return 'idle'
  if (!lastActivity) return 'dormant'
  const days = daysSince(lastActivity)
  if (!Number.isFinite(days)) return 'dormant'
  if (days > 30) return 'dormant'
  if (days > 7) return 'stuck'
  return 'active'
}

function healthLabel(h: string): string {
  return { active: '活跃', stuck: '停滞', dormant: '休眠', idle: '空闲' }[h] || h
}

function isActiveStatus(s: string): boolean {
  return ['进行中', '待验收', '待审批', '待办'].includes(s)
}

function isStale(t: Task): boolean {
  if (!t.updated) return false
  const days = daysSince(t.updated)
  return Number.isFinite(days) && days > 14 && isActiveStatus(t.status || '')
}

// isOverdue 已移到 shared/time.ts（2026-10-23）—— 待办与看板共用同一个逾期判据。

/** 待办到期提示（title）：把"日期 + 可选时间 + 逾期情况"一次说清，别让用户猜。 */
function todoDueTitle(t: any): string {
  const when = [
    t.due ? '到期日：' + t.due : (t.dueTime ? '到期日：未填（时间挂今天）' : ''),
    t.dueTime ? '时间：' + t.dueTime : '',
  ].filter(Boolean).join(' · ')
  if (!when) return '没有设到期'
  if (!isOverdue(t)) return when
  // 有时分时按小时/分钟说，比"逾期 0 天"诚实
  if (t.dueTime) {
    const at = parseDueAt(t.due, t.dueTime)
    const mins = Math.floor((Date.now() - at) / 60000)
    return when + (mins < 60 ? `（已过 ${mins} 分钟）` : `（已过 ${Math.floor(mins / 60)} 小时）`)
  }
  return when + `（已逾期 ${overdueDays(t)} 天）`
}

// statusClass 已移到 shared/status.ts（阻塞视图组件要共用同一份映射，不许两份）

function statusColor(s: string): string {
  return {
    草稿: '#9ca3af', 待审批: '#f59e0b', 待办: '#6366f1',
    进行中: '#d9a44a', 待验收: '#e8a34a', 完成: '#5e9154', 驳回: '#c96a6a',
  }[s] || '#9ca3af'
}

function truncate(s: string, n: number): string {
  return s?.length > n ? s.slice(0, n) + '...' : s || ''
}

// formatDate / relativeTime 已抽到 shared/time.ts（统一兼容 ISO / 秒级数字 / MM-DD，坏输入给 '—'）

// ── Data loading ────────────────────────────────────────────────────────

async function loadLaunchpad() {
  try {
    launchpadApps.value = await window.tegula.launchpadLoadApps()
    launchpadConfigPath.value = await window.tegula.launchpadGetConfigPath()
  } catch {
    launchpadApps.value = []
  }
}

/**
 * 阻塞链数据。
 *
 * 2026-09-22 补：`loadViewData('blockers')` 一直在调用它，但**这个函数从未被定义** ——
 * 点“阻塞”页签直接 `Uncaught ReferenceError: loadBlockerChains is not defined`，
 * 页面停在上一个视图，且不弹任何错。tsc / vite / stub e2e / IPC 对账全都抓不到
 * （函数体里的未定义名要等运行到那一行才抛），已由 `check-template-bindings.cjs`
 * 新增的“② 调用了但未定义”检查兜住。
 */
async function loadBlockerChains() {
  try {
    blockerChains.value = await window.tegula.getBlockerChains()
  blockersLoaded.value = true
  } catch {
    blockerChains.value = []
  }
}

// ── 数据目录迁移 ─────────────────────────────────────────────────────
const migrateTarget = ref<any>(null)
/** 切换数据目录弹窗控制器（后三刀第一刀「浮层」） */
const migrateCtl = reactive({
  get migrateTarget() { return migrateTarget.value },
  set migrateTarget(v: any) { migrateTarget.value = v },
  get dataDir() { return dataDir.value },
  get migrateBusy() { return migrateBusy.value },
  confirmMigrate,
})
const migrateBusy = ref(false)

// ── 新建规划 / 新建项目（替代 Electron 未实现的 window.prompt） ────────
// 2026-12-15（用户：“这玩意应该进项目规划里，怎么变成新建项目的一部分了？”）：
// 新建项目只登记项目本身；S-03 的五套项目管理模板是**规划**侧的东西，已从弹窗与登记流程移除。
const projForm = ref<{ id: string; name: string; repo: string; description: string; shapeId?: string } | null>(null)
const projCreating = ref(false)

/**
 * 切换数据目录。
 *
 * 旧实现是 `prompt('输入新数据目录路径')` —— Electron 未实现 window.prompt()，
 * 调用即抛错且无 try/catch，点这个按钮什么都不会发生。而且它只切指针不搬数据。
 * 现在：目录选择对话框 → 只读体检 → 自建模态确认 → 备份+复制+切指针。
 */
async function changeDataDir() {
  const picked = await window.tegula.browseDirectory()
  if (!picked) return

  const r = await window.tegula.dataInspect(picked)
  if (!r.ok) {
    showToast('检查目录失败：' + (r.error || '未知错误'), 'error')
    return
  }
  const info = r.info
  if (info.isCurrent) {
    showToast('这就是当前数据目录', 'info')
    return
  }
  if (info.insideCurrent) {
    showToast('目标不能位于当前数据目录内部', 'error')
    return
  }
  // 目标已有方寸数据：让用户选“仅切换指向”还是“复制式迁移”。
  // 2026-09-22 数据分裂事故：仓库根与 %APPDATA% 各有一份数据时，
  // 覆盖式迁移会拿旧数据盖掉新数据 —— 必须给“仅切换”出路。
  if (!info.empty) {
    if (await askConfirm(`目标目录已有方寸数据（${info.taskCount} 个任务文件）。\n\n【确定】= 仅切换指向（推荐，两边数据都已各自保留，不复制不覆盖）\n【取消】= 返回，改用下方“覆盖式迁入”流程`)) {
      try {
        const sr = await window.tegula.setDataDir(info.dir)
        if (!sr.ok) { showToast('切换失败：' + sr.error, 'error'); return }
        dataDir.value = info.dir
        showToast('已切换数据目录（仅指向，未复制）：' + info.dir, 'success')
        await loadAll()
      } catch (e: any) {
        showToast('切换异常：' + (e?.message || e), 'error')
      }
      return
    }
    // 用户选了取消 → 走原有覆盖式迁移确认弹窗
  }
  migrateTarget.value = info
}

async function confirmMigrate() {
  const info = migrateTarget.value
  if (!info || migrateBusy.value) return
  migrateBusy.value = true
  try {
    const r = await window.tegula.dataMigrate(info.dir, { allowExisting: !info.empty })
    if (!r.ok) {
      showToast('迁移失败：' + (r.error || '未知错误'), 'error')
      return
    }
    dataDir.value = r.to
    migrateTarget.value = null
    await loadAll()
    showToast(`已迁移 ${r.migrated.copiedFiles} 个文件到新目录（原目录已保留）`, 'success')
  } finally {
    migrateBusy.value = false
  }
}

async function openDataDir() {
  await window.tegula.launchpadOpenFolder(dataDir.value)
}

/** 视图历史栈 + 返回（左上角“← 返回”走这里）。
 *  此前所有视图切换都是裸赋值 `curView.value = v`，从项目页点进某个项目后
 *  没有任何后退入口 —— 只能再点一次左侧页签绕回去。 */
const viewHistory = ref<string[]>([])
const canGoBack = computed(() => viewHistory.value.length > 0
  // 项目页的二级摆法也算“有上一级”（先回项目墙，再回页签历史）
  || (curView.value === 'projects' && pvView.value !== 'tiles'))
/** 返回按钮的 title 要说清这一下回哪：项目二级摆法回项目墙，其余回上一页签 */
const backTitle = computed(() => {
  if (curView.value === 'projects' && pvView.value !== 'tiles') return '返回项目墙'
  return canGoBack.value ? '返回上一个视图' : '返回：还没有可回退的视图'
})

/** 视图数据加载（切换与返回共用，避免两处逻辑漂移） */
function loadViewData(v: string) {
  if (v === 'today') {
    // 推荐执行（2026-12-06）：数据由组件自己 onMounted 拉（任务 / 阻塞链 / 计划 / 挂旗）。
    // ⚠ 必须显式列出来 —— 掉到 else 会白跑一次 loadAll（同 memory / cost 那条教训）。
  } else if (v === 'launchpad') {
    loadLaunchpad()
  } else if (v === 'blockers') {
    loadBlockerChains()
  } else if (v === 'roadmap') {
    // 数据由组件自己 onMounted 拉（views/PlanningHomeView.vue）——这里显式空着，别掉到 else 白跑 loadAll
  } else if (v === 'todos') {
    loadTodos()
  } else if (v === 'ideas') {
    // 进页面就取：想法是这一页的全部内容，不加载等于开出一张白纸
    loadIdeas()
  } else if (v === 'memory') {
    // 记忆页（2026-11-17）：数据由组件自己 onMounted 拉（views/MemoryView.vue，只读 4 条通道）。
    // ⚠ 这里必须**显式**列出来。漏了它会掉到最后的 else → `loadAll()` 白跑一遍全量扫描
    //   （365 张卡 ≈ 130ms 同步 IO），而记忆页**一个字段都用不上**它。
    //   2026-11-17 实测：暮雨报「点记忆页几乎整个方寸卡死，狂点好几下才进去」——
    //   一半是 policy:driftAll 冻住主进程（见 services/structureDrift.ts 文件头），
    //   另一半就是这个白跑：垫在真正的 memorySearch 前面，让"点一下"看起来像没反应。
    //   （同 help / decisions / services 那几条教训：显式列出来，别掉到 else。）
  } else if (v === 'logs') {
    loadLogs()
  } else if (v === 'cost') {
    // 成本页的数据由 CostView 自己 onMounted 拉（月报表 / 跨渠道）——
    // 显式列出来，别掉到 else 白跑一次全量扫描（同 help / decisions / memory 那条教训）。
  } else if (v === 'trash') {
    // 回收站不加载任务列表（顶栏计数显示“—”是刻意的，见 countText 注释）；
    // 列表本身由组件 onMounted 拉（views/TrashView.vue）
  } else if (v === 'skills') {
    // 数据由组件自己 onMounted 拉（views/SkillsView.vue）—— 这里显式空着，别掉到 else 白跑 loadAll
  } else if (v === 'plugins') {
    // 数据由组件自己 onMounted 拉（views/PluginsView.vue，两条通道 mcpDshPlugin / mcpInfo）
    // —— 同上，显式列出来，别掉到 else 白跑一次全量扫描。
  } else if (v === 'services') {
    // 数据由组件自己 onMounted 拉（views/ServicesView.vue）—— 这里显式空着，别掉到 else 白跑 loadAll
  } else if (v === 'help') {
    // 帮助手册是纯静态页：不拉任何数据（走了 else 分支会白跑一次 loadAll）。
  } else if (v === 'decisions') {
    // 决策视图的数据由组件自己 onMounted 拉（`components/DecisionBoard.vue`）。
    // 这里必须**显式**列出来：掉到 else 会白跑一次 loadAll（同 help 那条教训）。
  } else if (v === 'calendar') {
    // 日历要看任务 + 待办两条数据源（2026-09-22，用户第 6 条：此前完全不拉待办）
    loadAll()
    loadTodos()
  } else if (v === 'projects') {
    // 2026-09-29 补：**项目页签此前从不加载方针状态** —— `loadPolicyMap()` 只在打开设置页
    // 和结构地图一览时调过。于是项目卡上那句三态文案（已立 / 待填 / ＋立方针）在没开过设置的
    // 会话里**永远显示"＋ 立项目方针"**，概览卡上的“方针：未立”同源。
    // 这不是显示瑕疵，是**界面在说假话**（明明立了方针却报未立），所以进门就刷一次。
    loadAll()
    loadPolicyMap()
    // 监控台要显示的“最近执行日志 / 僵尸卡”（2026-10-11，P0 两件）—— 同一条纪律：
    // **凡界面要显示的派生状态，进门就得加载**。否则用户不先进一次日志页，监控台那两格就是空的
    // （“状态字段懒加载 = 界面说假话”这条教训 2026-09-29 已经吃过一次）。
    void loadLogs()
    void loadStalled()
    // 建议动作 / 可并行机会（死通道 A 组收口）＋ 跨项目建议：进门就拉 —— 同一条纪律，别等用户点
    void loadPvInsights()
    void loadCrossSuggest()
    // 在途一屏（Q2）：进门就按需拉一次 —— 同 2026-09-29 那条教训（状态字段懒加载 = 界面说假话），
    // 只在用户已经切到这一摆法时才拉，省得每次进项目页都付一次 git 的钱。
    if (pvView.value === 'trip') void loadTripBoard()
    // 自仓同步状态（2026-10-21 · W1-1C）：同一条纪律 —— 进门就拉，别让“待同步”等到用户点刷新
    void loadSelfSync()
    // 路线文档实况（W1-批次 2）：进门重拉一次（主进程按 仓库+日期 缓存，命中不跑 git，很便宜）。
    // ⚠ 光靠 pvCurrent.id 的 watcher 不够：同一个项目重进页面时 id 没变，watcher 不触发 ——
    //   那就会一直显示进页面那一刻的旧值（"状态字段懒加载"的变体）。
    void loadProjectDocs()
  } else if (v === 'active' || v === 'archive') {
    loadAll()
    // 读卡记录进门就拉（卡 20261025-006 第三件）—— 同"派生状态懒加载 = 界面说假话"那条纪律：
    // 筛选浮层里那个“没人碰过 N”不能等到用户点开面板才有数字。
    void loadNeverRead()
  } else {
    loadAll()
  }
}

/** 唯一跳转入口：入栈 + 加载。所有视图跳转都必须走它，否则“返回”会丢来源 */
async function navigateTo(v: string): Promise<void> {
  // 2026-12-25（筹划 sh-20261223-20lqur）：离开筹划输入框前，有没发出的草稿先提醒（先存后提醒）。
  if (curView.value === 'roadmap' && planMode.value === 'shape' && v !== 'roadmap') {
    if (!(await guardShapeDraftLeave())) return
  }
  if (v !== curView.value) {
    viewHistory.value.push(curView.value)
    if (viewHistory.value.length > 20) viewHistory.value.shift()
  }
  // 收起所有浮层（2026-09-26 实测）：手搓菜单只认自己那层遮罩的点击，
  // 键盘/程序化跳转时会把上一个页签的菜单留在屏幕上，像"卡住的浮层"。
  // ⚠ 任务卡菜单（2026-10-14 起）已换成 reka-ui ContextMenu：它挂在**每张卡**上，
  //   卡片随视图切换卸载 → 菜单自己就没了，不需要在这里手动收。
  closeOtherMenu()
  closeFbar()          // 筛选面板同理：它是挂在这块地方的内联面板，换页签必须收起来
  curView.value = v
  loadViewData(v)
}

function switchView(v: string) {
  navigateTo(v)
}

/** 返回上一个视图（出栈，不再入栈） */
async function goBack(): Promise<void> {
  // 2026-12-01（用户第 2 条）：项目页的二级摆法（主从 / 概览 / 作战计划…）先回项目墙，
  // 不要一步跳出项目页 —— 历史栈只记**页签**，不记二级视图，旧实现会直接弹到更早的看板。
  if (curView.value === 'projects' && pvView.value !== 'tiles') {
    setViewMode('tiles')
    return
  }
  const prev = viewHistory.value[viewHistory.value.length - 1]
  if (!prev) return
  if (curView.value === 'roadmap' && planMode.value === 'shape' && prev !== 'roadmap') {
    if (!(await guardShapeDraftLeave())) return
  }
  viewHistory.value.pop()
  curView.value = prev
  loadViewData(prev)
}

// ── 顶栏左侧按钮组（2026-10-12 暮雨第 4 条：首页 / 帮助手册 / 同步）───────────
/** ⌂ 首页：回看板 + 清掉搜索与筛选 —— 一记干净的复位。
 *  ⚠ “复位”必须**真的复位**：只切视图而留着筛选，用户会以为"点了没反应"
 *    （上一个视图筛了什么，回看板还筛着什么）。 */
function goHome(): void {
  searchQuery.value = ''
  curProjs.value = []
  curStatus.value = ''
  dueFilter.value = ''
  navigateTo('active')
}

/** ? 帮助：切到帮助手册视图（视图内渲染，不引外部 HTML） */
function goHelp(): void {
  navigateTo('help')
}

/** ⟳ 同步：一键 Git 推送（复用既有 backup:gitPush 通道）。
 *  暮雨 2026-10-12：“只做按钮，状态由它自己报”—— 所以不做配置向导，
 *  但**也不许静默失败**：未配置 / 失败都要在按钮的 title 与提示条上说清。
 *
 *  2026-10-25 卡 004（暮雨第 8 条）：“Git 同步转圈依然很抽象…全世界那么多软件
 *  没见过这样整个按钮拿去旋转的”。这一轮把按钮改成**状态胶囊**：
 *    idle RefreshCw → busy LoaderCircle 旋转 + `推送 3s`（阶段来自主进程真实上报）
 *    → Check `已同步`（3 秒后回图标）
 *  两条不肯让步的：① 不编百分比；② 阶段不许渲染层按时间猜。
 *  2026-12-30 用户：“同步方寸数据时那个旋转小图标太抽象了让人想笑…用正经动画”：
 *    字符 ⟳ 换成 lucide 图标，忙态用 LoaderCircle（与刷新按钮同一种转圈）。 */
const syncBusy = ref(false)
const syncResult = ref<{ ok: boolean; msg: string; at: number } | null>(null)
/** 主进程上报的当前阶段（认不出就留空 → 界面显示“同步中”而不是瞎编一个阶段） */
const syncPhase = ref<string>('')
/** 本地真实计时（毫秒） */
const syncElapsedMs = ref(0)
/** 结束态：true/false 停留 3 秒后回图标 */
const syncFinal = ref<boolean | null>(null)
let syncT0 = 0
let syncSecTimer: number | null = null
let syncRevertTimer: number | null = null
let syncOffProgress: null | (() => void) = null

const syncCapsule = computed(() => {
  if (syncBusy.value) return syncCapsuleText(syncPhase.value, syncElapsedMs.value)
  if (syncFinal.value !== null) return syncDoneText(syncFinal.value)
  return ''
})
const syncBtnClass = computed(() => ({
  syncing: syncBusy.value,
  cap: syncCapsule.value !== '',
  'sync-ok': syncFinal.value === true,
  'sync-bad': syncFinal.value === false,
}))
const syncTooltip = computed(() => {
  if (syncBusy.value) {
    const secs = Math.floor(syncElapsedMs.value / 1000)
    return `正在${syncPhaseLabel(syncPhase.value)}… 已 ${secs} 秒（推到 Git 仓库）`
  }
  const r = syncResult.value
  if (!r) return '同步：把数据一键推送到你配好的 Git 仓库'
  return '同步' + (r.ok ? '成功' : '失败') + '：' + r.msg + '（' + formatDateTime(new Date(r.at).toISOString()) + '）'
})

/** 收计时器与阶段订阅 —— 三条出清路径（成功/失败/组件走了）都得过这里，别越挂越多 */
function stopSyncTimers(): void {
  if (syncSecTimer !== null) { window.clearInterval(syncSecTimer); syncSecTimer = null }
  if (syncOffProgress) { try { syncOffProgress() } catch { /* 桥已断 */ } syncOffProgress = null }
}

async function runSync(): Promise<void> {
  if (syncBusy.value) return
  // 上一轮的结束态可能还挂着（3 秒窗口内又点了一次）—— 先清掉，别顶着“已同步”开始新一轮
  if (syncRevertTimer !== null) { window.clearTimeout(syncRevertTimer); syncRevertTimer = null }
  syncFinal.value = null
  syncPhase.value = ''
  syncElapsedMs.value = 0
  syncT0 = Date.now()
  syncBusy.value = true
  // 500ms 一跳：秒数要"看得出在动"，但不必每帧重渲染
  syncSecTimer = window.setInterval(() => { syncElapsedMs.value = Date.now() - syncT0 }, 500)
  // 订阅阶段流。旧主进程没有这条通道 → 不报错、也不编阶段，界面老老实实是“同步中 + 秒数”
  try {
    const api: any = window as any
    if (typeof api?.tegula?.onSyncProgress === 'function') {
      syncOffProgress = api.tegula.onSyncProgress((p: any) => {
        if (isSyncPhase(p?.phase)) syncPhase.value = String(p.phase)
      })
    }
  } catch { syncOffProgress = null }
  try {
    const r: any = await (window as any).tegula.backupGitPush()
    // 主进程返回形状不统一（有 ok/message，也有 {error}）：两种都认，别把失败说成成功。
    const ok = r?.ok === true
    const msg = r?.message || r?.error || (ok ? '已推送' : '未推送（可能还没配好仓库）')
    syncResult.value = { ok, msg, at: Date.now() }
    showToast((ok ? '同步成功：' : '同步未完成：') + msg, ok ? 'success' : 'error')
    syncFinal.value = ok
  } catch (e: any) {
    const msg = e?.message || String(e)
    syncResult.value = { ok: false, msg, at: Date.now() }
    showToast('同步失败：' + msg, 'error')
    syncFinal.value = false
  } finally {
    syncBusy.value = false
    stopSyncTimers()
    // 结束态留 3 秒给人看见，再回图标（不回的话按钮永远停在“已同步”，看不出是新的一次）
    syncRevertTimer = window.setTimeout(() => {
      syncFinal.value = null
      syncPhase.value = ''
      syncRevertTimer = null
    }, 3000)
  }
}

/** 跨项目建议（卡住 / 空闲项目），项目页顶部那条 */
const crossSuggest = ref<string[]>([])

async function loadCrossSuggest(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.suggestCrossProject()
    crossSuggest.value = Array.isArray(r) ? r : []
  } catch { crossSuggest.value = [] }
}

// 路线图的三个东西（roadmapData / roadmapMilestones / loadRoadmap / roadmapHealthLabel）
// 已于 2026-10-23 整块搬进 views/RoadmapView.vue（拆分第 1 批第 7 块）。

async function loadProjectProgressMap() {
  try {
    // 一次 IPC 拿全部项目进度。原先逐项目 await = 项目数 × 全量扫描，
    // 12 个项目在 5000 任务档要 13.9s（压测数据），现在是 1 次扫描。
    projectProgress.value = await window.tegula.allProjectProgress()
  } catch {
    projectProgress.value = {}
  }
}

// 回收站整块（视图 + 两个弹窗 + 240 行脚本）已于 2026-10-23 搬进 views/TrashView.vue。

// 技能安装专区（技能清单 / 装到 Hermes / 导入外部技能 / 装到别的 agent / MCP 接入材料）
// 已于 2026-10-23 整块搬进 views/SkillsView.vue（拆分第 1 批第 6 块）。
// 它要四个注入项：toast / copy（copyWithToast）/ pulse（拖拽心跳）/ dragAlive（遮罩跟心跳一起消失）——
// 后两个必须由本文件给：心跳是 todo/log/skills 三个投放区共用的，各造一份会"那边拖完这边遮罩留着"。

// ── 服务 / 端口（2026-09-26 卡 006）────────────────────────────────────
// 用户选的口径是 A 档：**只读监控 + 冲突预警**。这里没有任何"结束进程"入口 ——
// 别顺手加，那是用户明确排除的（且本仓有铁律：不许按镜像名批量杀进程）。
// 服务/端口页的状态与逻辑已整块搬进 views/ServicesView.vue（2026-10-23 · 第 5 块）。
// 这块引用全在本页、零弹窗、唯一外部能力是 showToast（用 prop 传进去）。
// ⚠ 它自己 onMounted 里加载 —— 下面 loadViewData 的 'services' 分支必须显式空掉，
//   否则切页会拉两遍（同 help / decisions 那两条教训）。


// ── 顶栏“刷新”：重读全部数据（2026-10-25 暮雨）──────────────────────────
// 为什么要它：方寸的数据是**白盒文件**（task-data/*.md、日志、待办 json）——
// agent 经 MCP 写卡、你手改 md、git pull 下来别人的提交，这些改动界面根本不会自己知道。
// 以前只能靠"切个视图"或"做一次操作"碰运气触发重读；碰不到就一直看着旧数据（= 界面说假话）。
const refreshBusy = ref(false)
/**
 * 当前页的重挂计数（2026-12-12 · 用户：“有些东西根本不是延迟，而是不点其他页签再点回来永不刷新，
 * 点刷新也没用”）。原因：记忆 / 规划 / 成本 / 技能 / 插件 / 服务 / 日历 / 回收站这些页的数据
 * 是**各页 onMounted 自己拉**的，而顶栏“刷新”只重读 App 自己那几份（任务/项目/日志/待办/想法/
 * 方针/阻塞/通知）—— 于是这些页的“刷新”等于没点，只有切走再回来（组件重挂）才会重读。
 * 这里把它变成真刷新：刷新时 +1，页签上的 :key 变了就重挂一次，等价于“切走再回来”，
 * 但不用真切页签、也不会丢当前页签。
 */
const viewEpoch = ref(0)
async function refreshAllData(): Promise<void> {
  if (refreshBusy.value) return
  refreshBusy.value = true
  const t0 = Date.now()
  const failed: string[] = []
  // ⚠ 一步一记账：某一份数据坏了不该让整套刷新失败，但也**不许静默跳过**（最后点名）。
  const step = async (name: string, fn: () => any): Promise<void> => {
    try { await fn() } catch (e: any) { failed.push(`${name}（${e?.message || e}）`) }
  }
  try {
    await step('任务与项目', () => loadAll())
    await step('日志', () => loadLogs())
    await step('待办', () => loadTodos())
    await step('想法', () => loadIdeas())
    await step('方针与结构地图', () => loadPolicyMap())
    await step('阻塞链', () => loadBlockerChains())
    // 2026-12-13（审计第 1 步）：项目页的监控台派生数据不在 loadAll 里；
    // 顶栏刷新必须重读，不能靠“切走再回来”。只在项目页做，别让别的页白付 IPC。
    if (curView.value === 'projects') {
      await step('项目页派生数据', async () => {
        await Promise.all([
          loadStalled(),
          loadPvInsights(),
          loadCrossSuggest(),
          loadSelfSync(),
          loadProjectDocs(),
          pvView.value === 'trip' ? loadTripBoard() : Promise.resolve(),
          // 项目页“问答”子视图的数据不来自 loadAll：顶栏刷新也要直接重读，
          // 不能等它自己的 5 秒轮询（轮询断网时还会延后，用户点刷新却以为没反应）。
          pvView.value === 'qa' ? loadQa() : Promise.resolve(),
        ])
      })
    }
    // 2026-12-27：启动台数据只在切页签时拉过；顶栏刷新漏了它，用户只能切走再回来。
    if (curView.value === 'launchpad') await step('启动台', () => loadLaunchpad())
    // “没人碰过 N”也在筛选浮层里显示；刷新时重读，避免它停在旧数。
    if (curView.value === 'active' || curView.value === 'archive') await step('读卡记录', () => loadNeverRead())
    await step('通知中心', () => ncLoad())
    await step('待处理角标', async () => {
      await Promise.all([
        refreshQnPending(),
        refreshDecPending(),
        refreshMemoPending(),
        refreshProjectMemPending(),
        refreshPendingDispatches(),
        loadArchInbox(),
      ])
    })
    await step('阶段卡待裁决', () => refreshSignStages())
    // 各页自己拉的数据（记忆/规划/成本/技能/插件/服务/日历/回收站…）：重挂当前页才会重读。
    viewEpoch.value++
    const ms = Date.now() - t0
    if (failed.length) showToast(`刷新完成，但 ${failed.length} 项失败：${failed.join('；')}`, 'error')
    else showToast(`已重读全部数据（${ms}ms）`, 'success')
  } finally {
    refreshBusy.value = false
  }
}

let loadAllSeq = 0
async function loadAll() {
  // 2026-11-21（卡 ae6b82cd「归档后卡片仍留在看板」）：
  // loadAll 是异步的，归档/删除/切页签/扫描器会同时发起多次；没有序号时，
  // **更早发起、更晚返回**的那次会用旧数组覆盖新结果，表现就是“已归档还在看板，
  // 切个页签才消失”。只认最后一次发起的加载。
  const seq = ++loadAllSeq
  const view = curView.value
  const [t, p, b, dd] = await Promise.all([
    window.tegula.loadTasks(view),
    window.tegula.loadProjects(),
    window.tegula.findBlockers(),
    window.tegula.getDataDir(),
  ])
  if (seq !== loadAllSeq) return
  tasks.value = t
  countView.value = view   // 顶栏计数只对“本次加载的视图”负责（用户第 12 条）
  projects.value = p
  blockers.value = b
  dataDir.value = dd
  // also load progress for task preview
  await loadProjectProgressMap()
  if (seq !== loadAllSeq) return
  if (searchIncludeArchive.value) {
    try {
      const arch = await window.tegula.loadTasks('archive')
      if (seq !== loadAllSeq) return
      archivedTasks.value = arch.map((a: Task) => ({ ...a, _archived: true }))
    } catch { if (seq === loadAllSeq) archivedTasks.value = [] }
  } else {
    archivedTasks.value = []
  }
  // 解析失败的文件必须显性可见 —— 静默跳过才是任务"人间蒸发"的根因
  try {
    const errs = await window.tegula.parseErrors()
    if (seq === loadAllSeq) parseErrors.value = errs
  } catch {
    if (seq === loadAllSeq) parseErrors.value = []
  }
  // 返工台的天数按"现在"算（不要用挂载那一刻的 now，否则开一天窗口会显示旧天数）
  bannerNow.value = Date.now()
}

function showParseErrors() {
  alert(
    `以下任务文件无法解析，已从看板中跳过：\n\n${parseErrors.value.join('\n')}\n\n` +
    `常见原因：标题含 ": "（如 "fix: xxx"）、字段值以 [ 或 # 开头、字段值含换行。\n` +
    `修复：python scripts/fix-bad-frontmatter.py（先跑预演，确认后加 --apply）`
  )
}


function batchSetStatus(status: string) {
  if (selectedBatch.value.length === 0) return
  executeBatchStatus(status)
}

async function executeBatchStatus(status: string) {
  const ids = [...selectedBatch.value]
  // 批量改状态最容易"手滑一整屏"：先记下每张卡的原来那一格（2026-10-30 第 5 条）
  const before = new Map<string, string>()
  for (const id of ids) {
    const s = String((tasks.value.find((x: any) => x.id === id) || {}).status || '')
    if (s) before.set(id, s)
  }
  const result = await window.tegula.batchEdit(ids, { status })
  if (result.fails.length === 0) {
    showToast(`已将 ${result.ok} 个任务设为“${status}”`, 'success')
  } else {
    showToast(`${result.ok} 成功，${result.fails.length} 失败`, 'error')
  }
  if (before.size) {
    offerUndo(`批量设为“${status}”（${before.size} 个）`, async () => {
      let ok = 0
      for (const [id, prev] of before) {
        try {
          const r: any = await window.tegula.moveStatus(id, prev)
          if (r?.ok) ok++
        } catch { /* 单条失败不中断 */ }
      }
      await loadAll()
      if (ok !== before.size) showToast(`只撤回了 ${ok}/${before.size} 个（其余可能已被改动）`, 'error')
      else showToast(`已撤回：${ok} 个回到原状态`, 'success')
    }, undefined, async () => {
      const again = await window.tegula.batchEdit(ids, { status })
      await loadAll()
      if (again.fails.length) showToast(`重做：${again.ok} 成功，${again.fails.length} 失败`, 'error')
      else showToast(`已重做：${again.ok} 个设为“${status}”`, 'success')
    })
  }
  selectedBatch.value = []
  batchMode.value = false
  naturalResults.value = []
  isNaturalQuery.value = false
  loadAll()
}

/* ── 批量改期（2026-10-18 Bundle A“超期任务批量改期”）────────────────────
 * 典型路径：顶栏日期筛选“超期”→ 批量模式 → 全选 → 📅 改期 → 一次推走。
 * 通道沿用 batchEdit → updateTask：fm.deadline 直改、乐观锁防并发、logActivity 逐条留痕。
 * 改期可随时再改回，非破坏性，不做二次确认；超期筛选（dueFilter='overdue'）本身
 * 就不含完成/驳回卡，这里不再重复拦终态。日期只认本地日历日 YYYY-MM-DD
 * （calISO，不走 toISOString 免时区把日期挪一天）。 */
const batchPostponing = ref(false)
const batchPostponeDate = ref('')

function openBatchPostpone() {
  batchPostponing.value = true
  // 预填“今天 + 7”：最高频动作是把一堆过期卡整体推一周，别让用户每次从空日期选起
  batchPostponeDate.value = calISO(addDays(new Date(), 7))
}

/** 本地日历日 +N 天 → 'YYYY-MM-DD' */
function batchPostponeShift(n: number): string {
  return calISO(addDays(new Date(), n))
}

async function batchPostpone(dateStr: string) {
  const s = String(dateStr || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    showToast('先选一个日期再确定', 'error')
    return
  }
  if (selectedBatch.value.length === 0) return
  const ids = [...selectedBatch.value]
  const result = await window.tegula.batchEdit(ids, { deadline: s })
  if (result.fails.length === 0) {
    showToast(`已把 ${result.ok} 个任务的截止日改到 ${s}`, 'success')
  } else {
    showToast(`${result.ok} 个成功，${result.fails.length} 个失败（如：${result.fails[0]?.error || '未知'}）`, 'error')
  }
  batchPostponing.value = false
  selectedBatch.value = []
  batchMode.value = false
  naturalResults.value = []
  isNaturalQuery.value = false
  loadAll()
}

/** 归档区里某个状态有几条（只数**当前列表里看得见的** —— 用户看到的和选中必须同一批） */
function archiveStatusCount(status: string): number {
  return filteredTasks.value.filter(t => String(t.status || '') === status).length
}

/** 该状态的卡是否**全部**都在选择集里 —— 快选按钮点亮就靠它（点亮 = 再点一下是取消这一组） */
function archiveStatusAllSelected(status: string): boolean {
  const ids = filteredTasks.value
    .filter(t => String(t.status || '') === status)
    .map(t => t.id)
  return ids.length > 0 && ids.every(id => selectedBatch.value.includes(id))
}

/**
 * 一键选中归档区里某个状态的全部任务（2026-10-17 暮雨第 1 条；第 2 条改**叠加**语义）。
 * 首版是 `selectedBatch.value = ids` 整桶替换 —— 点“完成”再点“待办”，完成那组就被冲掉了，
 * 用户原话“每次至多只能批量选一组，其他的都被自动取消勾选”。邮箱/网盘的通用语言是：
 * 勾选是叠加的，点同一个组两下 = 取消该组，其他组原样保留。照这个改。
 * ⚠ 只动**当前筛选后可见**的那批：搜索框或项目筛选还在生效时，选中范围必须与眼前一致，
 *   否则用户会删掉自己没看见的东西。
 */
function selectArchiveByStatus(status: string): void {
  const ids = filteredTasks.value
    .filter(t => String(t.status || '') === status)
    .map(t => t.id)
  if (!ids.length) return
  if (archiveStatusAllSelected(status)) {
    // 再点一下 = 只取消这一组；上一批选的其他状态原样保留
    selectedBatch.value = selectedBatch.value.filter(id => !ids.includes(id))
    showToast(`已取消选中全部“${status}”任务（其他选择保留）`, 'info')
    return
  }
  batchMode.value = true
  const add = ids.filter(id => !selectedBatch.value.includes(id))
  selectedBatch.value = [...selectedBatch.value, ...add]
  showToast(`已选中 ${selectedBatch.value.length} 个任务 —— 用上方批量栏删除或改状态（再点“${status}”可取消这组）`, 'success')
}

/** 邮箱式全选方框（2026-10-17 暮雨第 2 条）：三态 —— 全选（勾）/ 部分选中（横线 indeterminate）/ 空。
 *  范围 = 当前筛选后可见的归档任务，与快选按钮同一口径（看到的和选中的必须是同一批）。 */
const archiveAllSelected = computed(() =>
  filteredTasks.value.length > 0 &&
  filteredTasks.value.every(t => selectedBatch.value.includes(t.id)))
const archiveSomeSelected = computed(() =>
  !archiveAllSelected.value &&
  filteredTasks.value.some(t => selectedBatch.value.includes(t.id)))
function toggleArchiveSelectAll(): void {
  const ids = filteredTasks.value.map(t => t.id)
  if (archiveAllSelected.value) {
    // 全不选：只摘掉可见的这批，不动用户在别的视图攒下的选择（口径与快选一致）
    selectedBatch.value = selectedBatch.value.filter(id => !ids.includes(id))
  } else {
    batchMode.value = true
    selectedBatch.value = Array.from(new Set([...selectedBatch.value, ...ids]))
  }
}

async function executeBatchArchive() {  const ids = [...selectedBatch.value]
  if (ids.length === 0) return
  if (!await askConfirm(`批量归档 ${ids.length} 个任务？`)) return
  const result = await window.tegula.batchArchive(ids)
  if (result.fails.length === 0) {
    showToast(`已归档 ${result.ok} 个任务`, 'success')
  } else {
    showToast(`${result.ok} 成功，${result.fails.length} 失败`, 'error')
  }
  selectedBatch.value = []
  batchMode.value = false
  tasks.value = tasks.value.filter((x: any) => !ids.includes(x.id))
  void loadAll()
}

async function executeBatchDelete() {
  const ids = [...selectedBatch.value]
  if (ids.length === 0) return
  if (!await askConfirm(`批量删除 ${ids.length} 个任务？\n\n会移进回收站（task-data/.trash），需要时能还原。`)) return
  const result = await window.tegula.batchDelete(ids)
  if (result.fails.length === 0) {
    showToast(`已删除 ${result.ok} 个任务`, 'success')
  } else {
    showToast(`${result.ok} 成功，${result.fails.length} 失败`, 'error')
  }
  selectedBatch.value = []
  batchMode.value = false
  tasks.value = tasks.value.filter((x: any) => !ids.includes(x.id))
  void loadAll()
}

// ── Natural Query ─────────────────────────────────────────────────────

async function executeNaturalQuery() {
  const q = searchQuery.value.trim()
  if (!q) {
    isNaturalQuery.value = false
    naturalResults.value = []
    return
  }
  // 把“含归档”开关传下去 —— 此前自然查询在主进程硬跳过 archive，勾了也搜不到
  const result = await window.tegula.naturalQuery(q, { includeArchive: searchIncludeArchive.value })
  if (result.error) {
    showToast(result.error, 'error')
    return
  }
  naturalResults.value = result.tasks
  isNaturalQuery.value = true
}

/**
 * 清空搜索框 = 退出自然查询（2026-10-23 修，被断言抓出来的真 bug）。
 *
 * 原行为：只有“光标在框里再按一次回车”才会走到上面那个 `if (!q)` 分支重置。
 * 用户按 Esc 或直接删掉关键字后，`isNaturalQuery` 还挂着 true、`naturalResults` 还非空，
 * 于是 `filteredTasks` 第一行直接把板子锁死在"自然查询那几张卡"上 ——
 * 界面上**没有任何提示**，看起来就像"别的卡被删了"。这类静默收窄最难排查。
 */
watch(searchQuery, (v) => {
  if (!String(v || '').trim() && isNaturalQuery.value) {
    isNaturalQuery.value = false
    naturalResults.value = []
  }
})

// ── Task operations ─────────────────────────────────────────────────────

function emptyTaskForm(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const spec of taskFieldSpecs.value) {
    out[spec.key] = spec.key === 'status' ? '待办' : spec.key === 'priority' ? '中' : ''
  }
  return out
}

/** spec 的选项：静态 options，或运行时从 projects 生成 */
function specOptions(spec: any): Array<{ value: string; label: string }> {
  if (spec.optionsFrom === 'projects') {
    return [
      { value: '', label: '未归属' },
      ...projects.value.map((p: any) => ({ value: p.id, label: p.name || p.id })),
    ]
  }
  // 空字符串选项给一个可读标签：像“返工归因”这种"留空 = 不是返工"的字段，
  // 直接渲染会得到一个空白选项，人不知道那是"不填"还是"没加载出来"。
  return (spec.options || []).map((o: string) => ({ value: o, label: o || '（留空）' }))
}

function openNew() {
  editTask_.value = emptyTaskForm()
  blockerQuery.value = ''
  taskEditSnap = snapOf(editTask_.value)   // P0-1：关窗按“改没改”判
}

// ── 快速记（2026-11-28 移除）─────────────────────────────────────────────
// 用户原话：「快速记可以去除，我自己都从来不用，也想不出任何用途。」
// 看板是全给 AI 写的，用户写的东西一律走日志；「快速记」直接往看板塞手写卡，
// 和这条工作流相反，而且与「＋ 新建」重复。按钮 / 弹窗 / 桌面 quickAdd 通道一起清，
// 不留死通道。Python CLI 的 parse_quick_add 是另一条入口，不受影响。

async function openEdit(t: Task) {
  // 表单值统一从主进程取：字段清单在主进程，前端不重复维护字段映射
  let values: Record<string, string>
  try {
    values = await window.tegula.taskFormValues(t.id)
  } catch {
    values = emptyTaskForm()
  }
  editTask_.value = { ...values, id: t.id }
  blockerQuery.value = ''
  resetTaskHistory()
  taskEditSnap = snapOf(editTask_.value)   // P0-1：打开即存快照，否则一动不动也会被追问
  previewTask.value = null
}

/**
 * 表单里是否有内容需要挽留 —— **只作兜底**（没有快照时的老逻辑）。
 * 2026-10-01 P0-1：它判的是“字段里有没有字”，两头都错，正式口径已改成快照比对。
 */
function isDirtyFields(o: any, keys: string[]): boolean {
  return !!o && keys.some(k => String(o[k] ?? '').trim())
}

/**
 * 编辑器表单快照（2026-10-01 P0-1）。
 *
 * 旧的 `isDirtyFields` 判“字段里有没有字”，导致两头都错：
 *   ① 编辑已有日志 → title/content 天然非空 → 一动不动也弹“尚未保存”
 *      （确认疲劳 → 用户学会无脑回车，真丢数据时同样一笔带过）；
 *   ② 新建日志只改项目 / 执行 Agent 下拉 → 三键全空 → **静默关闭**，改动直接丢。
 * 正确口径 = 打开时存快照、关闭时逐字节比对 —— 与接力对话框的 `_init` 快照
 * （relayChanges，开发日志 2026-09-30 卡 006）是同一范式，不另发明。
 */
let taskEditSnap: string | null = null
function taskEditDirty(): boolean {
  if (taskEditSnap !== null) return snapOf(editTask_.value) !== taskEditSnap
  return isDirtyFields(editTask_.value, ['title', 'blockers', 'memo', 'body', 'tags'])
}

/** 关闭任务编辑器：**改过**才问（遮罩按下 @mousedown.self 也走这里）。 */
async function closeTaskEditor() {
  if (taskEditDirty() && !await askConfirm('编辑内容尚未保存，确定关闭并丢弃吗？')) return
  editTask_.value = null
  taskEditSnap = null
}

// makeDirtyGuard / snapOf 已抽到 renderer/dirtyGuard.ts（2026-10-23）—— 组合式函数也要用。
const policyGuard = makeDirtyGuard()
const projGuard = makeDirtyGuard()
const appGuard = makeDirtyGuard()
// todoGuard 已随待办编辑弹窗搬进 composables/useTodos.ts（2026-10-23）

async function closePolicyEditor() {
  if (policyGuard.dirty(policyEdit_.value) && !await askConfirm('方针卡尚未保存，确定关闭并丢弃吗？')) return
  policyEdit_.value = null
  policyGuard.clear()
}

async function closeProjForm() {
  if (projGuard.dirty(projForm.value) && !await askConfirm('项目信息尚未保存，确定关闭并丢弃吗？')) return
  projForm.value = null
  projGuard.clear()
}

async function closeAppEditor() {
  if (appGuard.dirty(editApp_.value) && !await askConfirm('应用信息尚未保存，确定关闭并丢弃吗？')) return
  editApp_.value = null
  appGuard.clear()
}

// ── 阻塞字段的选择器 ────────────────────────────────────────────────────
// 表单里 blockers 存的是逗号分隔字符串（见 data/index.ts 的 taskToFormValues），
// 这里给出“id 数组”视图与候选列表 —— 用户不该被要求手打任务 ID。

/** 已选依赖（id 数组视图） */
const blockerList = computed<string[]>(() => {
  const raw = String(editTask_.value?.blockers ?? '')
  return raw.split(',').map(s => s.trim()).filter(Boolean)
})

/**
 * 候选任务：跟随表单里所选的项目，排除自己与已选中的。
 * 2026-10-31：排序改成**最近更新优先** —— 找的多半是刚在动的那张，而不是列表里最早的那张。
 */
const blockerCandidates = computed<any[]>(() => {
  const e = editTask_.value
  if (!e) return []
  const proj = String(e.project ?? '').trim()
  const chosen = new Set(blockerList.value)
  return tasks.value
    .filter((t: any) => t.id !== e.id && !chosen.has(t.id))
    .filter((t: any) => {
      if (!proj) return true
      const p = t.project
      return Array.isArray(p) ? p.includes(proj) : p === proj
    })
    .slice()
    .sort((a: any, b: any) => String(b.updated || '').localeCompare(String(a.updated || '')))
    .slice(0, 300)
})

/** 搜索词（2026-10-31：原生 select 装几百项等于没有筛选） */
const blockerQuery = ref('')

/** 已有批次名的候选（给“批次”框做 datalist）：只认现存的，别再顺手造新名字 */
const batchOptions = computed<string[]>(() => {
  const set = new Set<string>()
  for (const t of tasks.value as any[]) {
    const b = String(t?.batch ?? '').trim()
    if (b && b !== '未分类') set.add(b)
  }
  return Array.from(set).sort()
})

/**
 * 搜索结果：标题 / ID / 状态都能搜；不输入时只露 8 张。
 *
 * 2026-11-13（卡 2b1e3d59）：匹配逻辑换成 `shared/taskPick` —— 这里原来自己写了一份
 * 多词 AND，行为是对的，但**日志关联任务那边没抄它**，还各写了一套更弱的（整串子串比）。
 * 三处各写一份的代价就是"抄都抄不好"。现在挑卡只有一个真源，多词/相关度/匹配面三件一起统一。
 */
const blockerPickList = computed<any[]>(() => {
  const q = blockerQuery.value.trim()
  const list = blockerCandidates.value
  if (!q) return list.slice(0, 8)
  return taskPick(list, { query: q, limit: 20, status: 'all' }).map(r => r.task)
})

function taskTitleById(id: string): string {
  const t = tasks.value.find((x: any) => x.id === id) as any
  return t ? (t.title || id) : `${id}（不在当前视图）`
}

function setBlockers(ids: string[]) {
  if (editTask_.value) editTask_.value.blockers = ids.join(', ')
}

/** 选中一张：加进依赖并清空搜索（否则会挡住下一张） */
function pickBlocker(id: string) {
  if (!id) return
  setBlockers([...blockerList.value, id])
  blockerQuery.value = ''
}

function removeBlocker(id: string) {
  setBlockers(blockerList.value.filter(x => x !== id))
}

async function saveEdit() {
  const e = editTask_.value
  if (!e) return
  if (!String(e.title || '').trim()) {
    showToast('标题不能为空', 'error')
    return
  }

  const patch: any = {}
  for (const spec of taskFieldSpecs.value) {
    if (spec.key === 'body') continue
    const raw = String(e[spec.key] ?? '').trim()
    if (spec.type === 'tags' || spec.type === 'list') {
      patch[spec.key] = raw ? raw.split(',').map((s: string) => s.trim()).filter(Boolean) : []
    } else {
      patch[spec.key] = raw
    }
  }
  const payload = { ...patch, body: e.body ?? '' }

  try {
    if (e.id) {
      // 2026-10-30 暮雨第 5 条：编辑保存也要能撤（不是所有改动都叫"改状态"）。
      const cur: any = tasks.value.find((x: any) => x.id === e.id)
      const prev: any = {}
      if (cur) {
        for (const spec of taskFieldSpecs.value) {
          if (spec.key === 'body') { prev.body = cur.body ?? ''; continue }
          const v = cur[spec.key] ?? cur.fm?.[spec.key]
          if (spec.type === 'tags' || spec.type === 'list') {
            prev[spec.key] = Array.isArray(v) ? v.slice() : (v ? String(v).split(',').map((s: string) => s.trim()).filter(Boolean) : [])
          } else {
            prev[spec.key] = v === undefined || v === null ? '' : String(v)
          }
        }
      }
      await window.tegula.editTask(e.id, payload)
      if (cur) {
        offerUndo(`已编辑任务“${e.title || e.id}”`, async () => {
          const r: any = await window.tegula.editTask(e.id, prev)
          if (!r?.ok) throw new Error(r?.error || '写回失败')
          await loadAll()
          showToast('已撤回这次编辑', 'success')
        })
      }
    } else {
      await window.tegula.newTask(payload)
    }
  } catch (err: any) {
    showToast('保存失败：' + (err?.message || '未知错误'), 'error')
    return
  }
  editTask_.value = null
  showToast(e.id ? '已更新' : '已创建', 'success')
  loadAll()
}

function resetTaskHistory(): void {
  taskHistoryOpen.value = false
  taskVersions.value = []
  taskVersionPreview.value = null
  taskVersionBusy.value = false
}

async function toggleTaskHistory(): Promise<void> {
  if (taskHistoryOpen.value) { taskHistoryOpen.value = false; return }
  const e = editTask_.value
  if (!e?.id) return
  taskHistoryOpen.value = true
  taskVersionPreview.value = null
  taskVersionBusy.value = true
  try {
    const vs: any = await window.tegula.tasksVersions(e.id)
    taskVersions.value = Array.isArray(vs) ? vs : []
  } catch (err: any) {
    taskVersions.value = []
    showToast(`读取历史版本失败：${err?.message || err}`, 'error')
  } finally {
    taskVersionBusy.value = false
  }
}

async function previewTaskVersion(v: any): Promise<void> {
  const e = editTask_.value
  if (!e?.id || !v?.file) return
  taskVersionBusy.value = true
  try {
    const r: any = await window.tegula.tasksVersionGet(e.id, v.file)
    if (!r?.ok) { showToast(`预览失败：${r?.error || '未知原因'}`, 'error'); return }
    taskVersionPreview.value = r.data
  } catch (err: any) {
    showToast(`预览异常：${err?.message || err}`, 'error')
  } finally {
    taskVersionBusy.value = false
  }
}

async function restoreTaskVersionItem(v: any): Promise<void> {
  const e = editTask_.value
  if (!e?.id || !v?.file) return
  const when = v.at ? formatDateTime(v.at) : '这个版本'
  const dirtyTip = taskEditDirty() ? '\n\n注意：表单里还没保存的改动会被这一版覆盖。' : ''
  if (!await askConfirm(`恢复到“${v.title || '(无标题)'}”（${when}）？\n\n卡片字段与正文都会回到那一版。\n当前版本会先自动备份，撤错了可以再恢复回来。${dirtyTip}`)) return
  try {
    const r: any = await window.tegula.tasksRestoreVersion(e.id, v.file)
    if (!r?.ok) { showToast(`恢复失败：${r?.error || '未知原因'}`, 'error'); return }
    const fresh: any = await window.tegula.taskFormValues(e.id)
    editTask_.value = { ...fresh, id: e.id }
    taskEditSnap = snapOf(editTask_.value)
    taskHistoryOpen.value = false
    taskVersionPreview.value = null
    showToast(`已恢复（回到 ${when} 那一版）`, 'success')
    await loadAll()
  } catch (err: any) {
    showToast(`恢复异常：${err?.message || err}`, 'error')
  }
}

async function deleteTask(id: string) {
  if (!await askConfirm('确定删除此任务？\n会移入 task-data/.trash，可人工找回。')) return
  // 主进程这次可能抛异常（历史上：目标同名文件已存在于 .trash → renameSync 抛 →
  // 这里没有 try/catch → 按钮点了完全没反应，用户 2026-09-25 第 5 条）。
  // 任何失败都必须变成看得见的一句话 + 日志留痕。
  const snap = snapOfTask(id)
  const title = String(tasks.value.find((x: any) => x.id === id)?.title || id)
  try {
    const result = await window.tegula.deleteTask(id)
    if (result) {
      previewTask.value = null
      showToast('已删除', 'success')
      loadAll()
      // 任务删除是**软删**（进 .trash），所以可撤；真正不可撤的是二次确认过的“彻底删除”。
      if (snap) {
        offerUndo(`已删除“${title}”`, async () => {
          const r: any = await window.tegula.trashRestore(`${id}.md`)
          if (!r?.ok) throw new Error(r?.error || '回收站里找不到这个文件')
          await loadAll()
          await restoreTaskSnap(id, snap)
          showToast('已从回收站还原', 'success')
        })
      }
    } else {
      const msg = `删除失败：任务不存在（${id}）`
      showToast(msg, 'error')
      appErrors.value.push({ scope: 'deleteTask', message: msg, at: Date.now() })
    }
  } catch (e: any) {
    const msg = `删除“${id}”失败：${e?.message || e}`
    showToast(msg, 'error')
    appErrors.value.push({ scope: 'deleteTask', message: msg, at: Date.now() })
  }
}

/**
 * 结构地图「签字并应用」（2026-11-21 · 交接文档下一刀 #2）。
 *
 * 此前：用户要把卡手动拖到「完成」= 签字，再让 agent 调 `smap_apply` 才真正写进方针卡。
 * 两步都是用户的手，却没有任何界面把第二步接上。现在一个按钮做完：
 *   ① 卡不是完成 → 先 `moveStatus(完成)`（这就是签字；不写结论、不填理由，与手动拖一致）；
 *   ② 调主进程 `smap:apply` —— 与 MCP `smap_apply` 共用同一份 service（写前备份 + 读回校验）。
 * 如果 ①成功 ②失败：卡已经是完成（签字已发生），报错让用户修好后重试，不偷偷回滚签字。
 */
async function signAndApplySmap(t: Task): Promise<void> {
  if (!t?.id) return
  const wasDone = t.status === '完成'
  const ok = await askConfirm(wasDone
    ? `把这张卡里的结构地图写入「${t.project || '项目'}」方针卡？\n\n写前自动备份，写后读回校验；只替换「## 结构地图」一节。`
    : `签字并应用结构地图？\n\n这会先把这张卡标为「完成」（= 你的签字），再把地图写入「${t.project || '项目'}」方针卡；写前备份，写后读回校验。`)
  if (!ok) return
  if (!wasDone) {
    const r: any = await window.tegula.moveStatus(t.id, '完成')
    if (!r || r.ok === false) {
      showToast(`签字失败：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
  }
  const a: any = await window.tegula.smapApply(t.id)
  if (!a || a.ok === false) {
    showToast(`结构地图没写进去：${(a && a.error) || '未知原因'}（卡已签字，修好后可再应用一次）`, 'error')
    await loadAll()
    return
  }
  previewTask.value = null
  showToast(`已写入「${projectLabel(a.project)}」的结构地图（${a.bytes || 0} 字节）—— 写前已备份，写后读回一致`, 'success')
  await loadAll()
}

async function archiveTask(t: Task) {  if (!await askConfirm(`确认归档“${t.title}”？\n归档后任务将进入归档视图，此操作不可自动逆转。`)) return
  const snap = snapOfTask(t.id)
  const result = await window.tegula.archiveTask(t.id)
  if (result.ok) {
    previewTask.value = null
    showToast('已归档', 'success')
    // 先本地摘掉再后台刷新：即使刷新被更早的加载覆盖，用户也不会再看到这张卡。
    tasks.value = tasks.value.filter((x: any) => x.id !== t.id)
    archivedTasks.value = archivedTasks.value.filter((x: any) => x.id !== t.id)
    void loadAll()
    if (snap && !snap.archived) {
      offerUndo(`已归档“${t.title}”`, async () => {
        await restoreTaskSnap(t.id, snap)
        showToast('已撤回：回到归档之前', 'success')
      })
    }
  } else {
    showToast(`归档失败: ${result.error || '未知错误'}`, 'error')
  }
}

/** 非终态直达完成/驳回：挂死任务（如超时未回写）没有验收方可走，必须给终结入口 */
async function forceCloseTask(t: Task, status: '完成' | '驳回') {
  // 2026-10-30（暮雨第 2 条）：直达“驳回”也必须有地方写理由（可选），否则又回到
  // "点完再也看不见为什么"。所以驳回统一走裁决框；完成仍是一步直达。
  if (status === '驳回') { openDirectReject(t); return }
  const word = '标记完成'
  // ⚠ 2026-10-25：原文案写“留痕于结果记录”——**这是假话**。本函数只调 moveStatus，
  // 结果记录一个字都不写（只有活动日志会记一条状态变更）。用户看不到结论栏有任何东西。
  // 现在如实说清：直达 = 不写结论；要留结论请走上面的“审批裁决 / 验收裁决”。
  if (!await askConfirm(`确认将“${t.title}”直接${word}？\n\n这是跳过裁决的直接改状态：不写结论、不填理由。\n要留下理由与依据，请用“审批裁决 / 验收裁决”。`)) return
  const snap = snapOfTask(t.id)
  const result = await window.tegula.moveStatus(t.id, status)
  if (result.ok) {
    previewTask.value = null
    showToast(`已${word}`, 'success')
    loadAll()
    if (snap) {
      offerUndo(`已${word}“${t.title}”`, async () => {
        await restoreTaskSnap(t.id, snap)
        showToast('已撤回', 'success')
      }, undefined, async () => {
        const again = await window.tegula.moveStatus(t.id, status)
        if (!again?.ok) throw new Error(again?.error || '重做失败：这张卡已被改动')
        loadAll()
      })
    }
  } else {
    showToast(`${word}失败: ${result.error || '未知错误'}`, 'error')
  }
}

async function restoreTask(t: Task) {
  const wasRejected = t.status === '驳回' || !!String((t as any).reject_reason || (t as any).reject_at || '').trim()
  if (!await askConfirm(`确认还原“${t.title}”？\n任务将回到“待办”状态；若已归档，会一并移回活跃区。`)) return
  const snap = snapOfTask(t.id)
  const result = await window.tegula.unarchiveTask(t.id)
  if (result.ok) {
    previewTask.value = null
    showToast(wasRejected
      ? '已退回待办：agent 下次取活会先读到驳回理由并优先返工'
      : '已还原', 'success')
    loadAll()
    if (snap) {
      offerUndo(`已退回“${t.title}”`, async () => {
        await restoreTaskSnap(t.id, snap)
        showToast('已撤回：回到“' + snap.status + '”', 'success')
      })
    }
  } else {
    showToast(`还原失败: ${result.error || '未知错误'}`, 'error')
  }
}

function onBodyChange(e: Event) {
  const target = e.target as HTMLInputElement
  if (target.tagName === 'INPUT' && target.type === 'checkbox') {
    toggleCheck(target)
  }
}

function toggleCheck(el: HTMLInputElement) {
  const li = el.closest('li')
  if (!li || !previewTask.value) return
  const body = previewTask.value.body || ''
  // CRLF defense: strip trailing CR from each line before matching
  const lines = body.split('\n').map(l => l.replace(/\r$/, ''))
  const liText = (li.textContent || '').replace(/^\s+|\s+$/g, '').replace(/^-\s*\[[ x]\]\s*/, '')
  const lineIdx = lines.findIndex(l => {
    const m = l.match(/^- \[[ x]\]s*(.*)$/)
    return m && m[1].trim() === liText.trim()
  })
  if (lineIdx === -1) return
  const checked = el.checked
  lines[lineIdx] = `- [${checked ? 'x' : ' '}] ${liText}`
  const newBody = lines.join('\n')
  previewTask.value = { ...previewTask.value, body: newBody }
  // 勾选即时反馈：同步看板列表里的同一任务，不等 500ms debounce 落盘
  const idx = tasks.value.findIndex(t => t.id === previewTask.value!.id)
  if (idx !== -1) tasks.value[idx] = { ...tasks.value[idx], body: newBody }
  saveCheckChange(previewTask.value.id, newBody)
}

const _checkSaveTimers: Record<string, number> = {}
/** 待落盘的勾选内容：即使定时器被清掉，这里仍保有最新 body */
const _pendingCheckSaves: Record<string, string> = {}
const taskLogs = ref<any[]>([])

/** 反向索引：该任务的关联日志（含已完成 / 已归档） */
async function loadLogsForTask(taskId: string) {
  if (!taskId) {
    taskLogs.value = []
    return
  }
  try {
    taskLogs.value = await window.tegula.logsForTask(taskId)
  } catch {
    taskLogs.value = []
  }
}

/** 一键完成日志：不走“填保留天数”模态，按设置里的默认保留天数完成（2026-09-29 用户第 6 条）
 *
 *  ⚠ 这是**无二次确认**的路径（任务详情里的“关联日志”列表行尾那个 ✓）：误点一下就完成。
 *  2026-10-21 暮雨第 1 条报的正是这个 —— 所以完成后必须当场给撤销条，
 *  不能只指望人回头去日志页的分区里翻那条卡（那时它已经不在眼前了）。
 */
async function quickCompleteLog(log: any) {
  if (log?.fromShape) {
    const ok = await askConfirm({
      title: '完成筹划日志',
      message: `这条日志关联筹划 ${String(log.fromShape)}。\n完成日志不会自动验收筹划（要验收请在规划页点“验收这份筹划”）。\n继续完成这条日志？`,
      confirmText: '继续完成',
      cancelText: '先不完成',
    })
    if (!ok) return
  }
  const days = logRetainDefault.value
  try {
    const r = await window.tegula.logsComplete(log.id, days, '')
    if (r && !r.ok) {
      showToast(`完成失败：${r.error || '未知原因'}`, 'error')
      return
    }
    offerLogReopenUndo(days > 0 ? `已完成（保留 ${days} 天）：${log.title || log.id}` : `已完成（永不清理）：${log.title || log.id}`, [log.id], [log])
    await loadLogs()
    await loadLogsForTask(previewTask.value?.id || '')
  } catch (e: any) {
    const msg = e?.message || e
    showToast('完成失败：' + msg, 'error')
  }
}






async function persistCheckBody(id: string, body: string): Promise<boolean> {
  try {
    await window.tegula.editTask(id, { body })
  } catch (e: any) {
    showToast('勾选保存失败：' + (e?.message || '未知错误'), 'error')
    return false
  }
  // 所有勾选框都已勾选 → 自动标记完成
  const hasCheckbox = /^- \[[ x]\]/gm.test(body)
  const hasUnchecked = /^- \[ \]/gm.test(body)
  if (hasCheckbox && !hasUnchecked) {
    try {
      await window.tegula.moveStatus(id, '完成')
    } catch {
      // 状态推进失败不应吞掉正文已保存的事实
    }
  }
  return true
}

function saveCheckChange(id: string, body: string) {
  const prev = _checkSaveTimers[id]
  if (prev) clearTimeout(prev)
  _pendingCheckSaves[id] = body
  _checkSaveTimers[id] = window.setTimeout(() => { void flushCheckSaves(id) }, 500)
}

/**
 * 立即落盘待保存的勾选（省略 id 则全部）。
 * 关闭详情面板、切换任务、应用退出前都会调用 —— 旧实现只在 500ms 定时器里保存，
 * 用户勾完立刻关面板就会丢。
 */
async function flushCheckSaves(id?: string): Promise<boolean> {
  const ids = id ? [id] : Object.keys(_pendingCheckSaves)
  let wrote = false
  for (const tid of ids) {
    const body = _pendingCheckSaves[tid]
    if (body === undefined) continue
    const timer = _checkSaveTimers[tid]
    if (timer) { clearTimeout(timer); delete _checkSaveTimers[tid] }
    delete _pendingCheckSaves[tid]
    if (await persistCheckBody(tid, body)) wrote = true
  }
  return wrote
}

// 面板关闭或切换任务时自动 flush 上一个任务 —— 比逐个改调用点可靠
watch(
  () => previewTask.value?.id ?? null,
  async (nextId: string | null, prevId: string | null) => {
    if (prevId && prevId !== nextId && _pendingCheckSaves[prevId] !== undefined) {
      const wrote = await flushCheckSaves(prevId)
      if (wrote) loadAll()
    }
  }
)

// 关窗前尽力落盘（此时无法 await，但已发出的 IPC 通常能写完）
window.addEventListener('beforeunload', () => { void flushCheckSaves() })

// renderBody 已抽到 renderer/markdown.ts（2026-10-23）—— 回收站组件也要用它，一份就够。

const archivedTasks = ref<Task[]>([])


/**
 * 展示层优先级兜底归一。主进程 parseTask 已做过归一，这里只防历史数据里的英文残留。
 * 不要在别处再写一套映射 —— 优先级别名表在主进程 data/index.ts。
 */
// localPriority / priorityLabel 已抽到 shared/priority.ts（2026-10-23）——
// 日历组件里的 prioColor 也要用同一份映射，各写一套迟早出现"看板是红、日历是灰"。

/** 日志优先级徽章的 class key（卡 001）。ASCII 而不是直接拼中文：CSS 选择器里中文虽合法，
 *  但转义/编码链上多一个可出错的环节，值域也只需三档映射。空/未知一律给 'low'（灰、不抢眼）。 */
function logPrioKey(p: any): string {
  const v = localPriority(p)
  return v === '高' ? 'high' : v === '中' ? 'mid' : 'low'
}

/** 详情面板里的时间展示：有开始+截止就是一个时间段（2026-09-22，用户第 6 条） */
function previewTimeLabel(t: any): string {
  return rangeLabel(t?.start ?? t?.fm?.start, t?.deadline ?? t?.fm?.deadline)
}
const filteredTasks = computed(() => {
  if (isNaturalQuery.value && naturalResults.value.length > 0) {
    return naturalResults.value
  }
  let result = [...tasks.value]
  // “含归档”只服务于活跃视图与搜索：归档视图的 tasks.value 本身就是 loadTasks('archive') 的结果，
  // 再把 archivedTasks 拼进来 = 同一批任务各出现两次（用户 2026-09-25：“归档页签内是否勾选含归档
  // 会出现不同显示效果，不是应该只显示归档内容吗”）。
  if (curView.value !== 'archive' && searchIncludeArchive.value && archivedTasks.value.length > 0) {
    // 同 id 的归档副本不能再拼一次 —— archive/ 里出现与活跃区同 id 的副本时（历史遗留、手工拷贝），
    // 勾“含归档”会让同一张卡在板子上显示两遍。以活跃区为准（活跃那份才是可操作的真身）。
    const activeIds = new Set(result.map(t => t.id))
    result = [...result, ...archivedTasks.value.filter(a => !activeIds.has(a.id))]
  }
  // 项目筛选（2026-11-05 第 14 条：多选）。空数组 = 全部，见 curProjs 注释。
  if (curProjs.value.length) {
    const picked = new Set(curProjs.value)
    result = result.filter(t => picked.has(normProject(t.project)))
  }
  // 状态筛选（2026-10-10）：与项目筛选**叠加**，不是二选一 —— 改在这里一处收口，
  // 列 / 列表 / 信息卡墙三种摆法一起生效（它们都读 filteredTasks）。
  if (curStatus.value) {
    result = result.filter(t => String(t.status || '') === curStatus.value)
  }
  if (searchQuery.value) {
    const q = searchQuery.value
    // Auto-detect natural query syntax (#tag @project)
    if (q.includes('#') || q.includes('@')) {
      const nq = naturalResults.value
      if (isNaturalQuery.value && nq.length > 0) {
        const nqIds = new Set(nq.map(t => t.id))
        result = result.filter(t => nqIds.has(t.id))
        return result
      }
    }
    const lq = q.toLowerCase()
    result = result.filter(t =>
      t.title?.toLowerCase().includes(lq) ||
      t.id?.toLowerCase().includes(lq) ||
      normProject(t.project).toLowerCase().includes(lq) ||
      t.tags?.join(' ').toLowerCase().includes(lq)
    )
  }
  if (dueFilter.value) {
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    // 日期算术统一走 calendar.ts（addDays 用本地日历日构造，天然免疫 DST/时区偏移）
    const weekLater = addDays(today, 7)
    result = result.filter(t => {
      const due = (t as any).deadline || t.fm.deadline
      if (!due) return false
      const dueDate = new Date(due)
      if (isNaN(dueDate.getTime())) return false
      if (dueFilter.value === 'overdue') return dueDate < today && t.status !== '完成' && t.status !== '驳回'
      if (dueFilter.value === 'today') return dueDate >= today && dueDate < addDays(today, 1)
      if (dueFilter.value === 'week') return dueDate >= today && dueDate <= weekLater
      return true
    })
  }
  // 0 引用筛选（卡 20261025-006 第三件）：口径由主进程按 shared/neverRead.ts 裁好，
  // 这里只做集合命中 —— 界面**不重算**"算不算未完成"，免得两边各有一套规矩。
  // ⚠ 读不到读卡记录时 neverReadIds 是空的：筛出来是**空板 + 生效标签**，
  //   而不是"全部合格"。空板会被 `neverReadHint` 那句"读不出来"解释掉。
  if (readFilter.value === 'never') {
    const ids = neverReadIds.value
    result = result.filter(t => ids.has(t.id))
  }
  return applySortMode(result)
})

// 看板列（2026-10-30 · 渲染层拆分第二批第一刀）：
// 分组规则已抽到 shared/grouping.ts::buildBoardColumns（纯函数，e2e-grouping 断言），
// 这里只把 ref 接进去。⚠ 必须放在 filteredTasks 之后 —— 传的是 ref 本体，
// 在它初始化前调用会撞 TDZ（整块看板直接渲染不出来）。模板搬迁（views/BoardView.vue）是下一刀。
const columnsRaw = useBoardColumns({
  tasks: filteredTasks,
  mode: groupMode,
  statuses: STATUSES,
  priorities: taskPriorities,
  nameOf: projectNameOf,
})

/**
 * 「已取消」这一列默认隐藏（2026-11-23 问卷 K2 拍板）。
 *
 * 暮雨原话：「已取消默认隐藏，多搞一个按钮当开关，**不影响当前看板已经完美的整屏全状态布局**。」
 *
 * 所以在**列产出之后**再过滤，而不是从 STATUSES 里去掉：
 *   · STATUSES 留着它 → 任务表单里选得到、按状态筛得到、拖拽能拖进去；
 *   · 只影响**看板上摆几列** → 默认七列，布局一个像素都不动。
 *
 * ⚠ 不能只过滤"空列"：那样一旦有一张已取消的卡，列就自己冒出来了，
 *   用户会以为看板在随机变宽。开关就是开关，与数据里有没有卡无关。
 */
const columns = computed(() => (
  columnsRaw.value.filter((c) => c.key !== CANCEL_STATUS)
))
/** 已取消的卡数（2026-11-27 起挂在入口上）：别让用户猜「里面到底有没有东西」。
 *  用全量 tasks 而不是 columnsRaw —— columnsRaw 受看板筛选影响，数字会跟着搜索/项目变，
 *  而「已取消」子页显示的是全部已取消（与看板的筛选互不相干）。
 *  2026-11-28：入口在看板页头的 `.board-subnav`（不再是筛选栏那个「👁 已取消」按钮）。 */
const cancelledCount = computed(() =>
  (tasks.value || []).filter((t: any) => String(t.status) === CANCEL_STATUS).length,
)

/**
 * 顶栏“活跃优先 / 最近更新 / 创建时间”排序 —— 2026-09-29 修。
 *
 * 真因：`sortMode` 此前**只在模板里绑了 v-model，全代码零引用** ——
 * 下拉换了没有任何反应，是典型的"看起来能点、实际什么都不会发生"的死控件
 * （和 check-template-bindings 专抓的那类僵尸是同一族，只不过死的是 ref 不是函数）。
 *
 * ⚠ 时间必须过 `parseTime()`：数据里同时存在 ISO（桌面版写）与**秒级 Unix 数字**
 * （Python 版写），直接字符串比较会让"1790578721"整段排在"2026-09-28T…"前面。
 * 解析不出来的排最后（NaN 不参与比较，避免顺序随机跳）。
 */
function applySortMode(list: Task[]): Task[] {
  const mode = sortMode.value
  if (mode === 'prio') {
    // 2026-10-01 用户第 2 条：优先级排法。localPriority 把 high/critical/高 归一成同一个刻度；
    // 同优先级**保持原序**（V8 sort 稳定），不擅自二次排序 —— 排完仍是"活跃优先"那套底序。
    const rank = (t: any) => {
      const p = localPriority(t?.priority ?? (t as any)?.fm?.priority)
      return p === '高' ? 0 : p === '低' ? 2 : 1
    }
    return [...list].sort((a, b) => rank(a) - rank(b))
  }
  if (mode !== 'updated' && mode !== 'created') return list // 'active' = 后端给的活跃优先序，不动
  const key = (t: any) => parseTime(t?.[mode] ?? t?.fm?.[mode])
  return [...list].sort((a, b) => {
    const ta = key(a)
    const kb = key(b)
    const na = Number.isFinite(ta)
    const nb = Number.isFinite(kb)
    if (!na && !nb) return 0
    if (!na) return 1
    if (!nb) return -1
    return kb - ta
  })
}

function openCard(t: Task) {
  if (!blockersLoaded.value) void loadBlockerChains()
  previewTask.value = t
  void loadPreviewWaiting(t.id)
  loadLogsForTask(t.id)
  void loadTaskCommits(t.id)
}

/**
 * 按 id 直接标完成（2026-10-31 第二轮）。
 * 阻塞页的“标完成”用它：这张卡通常就是"做完它后面的才解锁"，
 * 所以让它在原地一步解掉，而不是打开卡片再找按钮（用户原话："点进去实际上什么都处理不了"）。
 * 确认与留痕全走 forceCloseTask 那一条，不另开通道。
 */
async function finishTaskById(id: string): Promise<void> {
  const t = tasks.value.find(x => x.id === id)
  if (t) { await forceCloseTask(t, '完成'); return }
  try {
    const remote: any = await window.tegula.getTask(id)
    if (!remote) { showToast(`任务 ${id} 已不在活跃区（可能被删除或已归档）`, 'error'); return }
    await forceCloseTask(remote, '完成')
  } catch (e: any) {
    showToast('改状态失败：' + (e?.message || e), 'error')
  }
}

/**
 * 按 id 打开一张卡（2026-10-31）。
 * 阻塞页 / 路线图以前是纯只读的：看得到"这张卡挡着别人"或"它是下一步"，
 * 但点不动 —— 得自己回看板找。这条通道让只读页有出口。
 * 口径：任务不在活跃区（被删/归档）就**如实说**，不假装打开一张空卡。
 */
/** 已取消页的「打开」：留在原页面弹卡，不跳回看板（它本来就是个独立页）。 */
function openCancelledTask(t: any): void {
  openCard(t)
}

async function openTaskById(id: string): Promise<void> {
  const local = tasks.value.find(t => t.id === id)
  if (local && (curView.value === 'active' || curView.value === 'archive')) {
    openCard(local)
    return
  }
  try {
    const t: any = await window.tegula.getTask(id)
    if (!t) { showToast(`任务 ${id} 已不在活跃区（可能被删除或已归档）`, 'error'); return }
    navigateTo('active')
    openCard(t)
  } catch (e: any) {
    showToast('打开任务失败：' + (e?.message || e), 'error')
  }
}

/**
 * Git 联动（卡 20260925-017，2026-10-06）—— 任务详情里的“相关提交”。
 *
 * 只读：主进程跑 `git log`（时间窗 + 提到本卡 ID 的），**不写任何仓库、不改这张卡**。
 * 读不到时**照实说**（没归属项目 / 没登记工作目录 / 不是 git 仓库），不给一句空话糊过去。
 */
const taskCommits = ref<any>(null)
const taskCommitsLoading = ref(false)
async function loadTaskCommits(taskId: string): Promise<void> {
  taskCommits.value = null
  taskCommitsLoading.value = true
  try {
    const api: any = (window as any).tegula
    const r = api?.gitTaskCommits ? await api.gitTaskCommits(taskId) : null
    taskCommits.value = r && r.ok !== false
      ? r
      : { repo: '', commits: [], mentioned: [], note: r?.error || '这台机器上的方寸没有这条通道（需要完全退出再打开，让后台一起更新）' }
  } catch (e: any) {
    taskCommits.value = { repo: '', commits: [], mentioned: [], note: '读取失败：' + (e?.message || e) }
  } finally {
    taskCommitsLoading.value = false
  }
}

/** 复制文本并给出**真实**结果提示（三层兜底见 shared/clipboard.ts）。
 *  为什么要有它：以前只挂 try/catch + 成功 toast，navigator.clipboard 静默 reject 时
 *  用户看到“已复制”但粘出来是旧内容（2026-09-25 报修）。 */
async function copyWithToast(text: unknown, okMsg: string): Promise<boolean> {
  const r = await copyText(text)
  // 用 warn 而非 log：主进程只转发 level>=2 的渲染层 console（见 src/index.ts console-message）
  console.warn('[renderer:copy] via=' + r.via + ' ok=' + r.ok + (r.error ? ' err=' + r.error : ''))
  if (r.ok) showToast(okMsg, 'success')
  else showToast('复制失败：' + (r.error || '未知原因'), 'error')
  return r.ok
}

async function copyId(id: string) {
  await copyWithToast(id, '已复制 ID')
}

/**
 * 复制 agent 上下文包（2026-10-22）。
 *
 * 缺什么要**当场说出来**：包里少了契约/方针/决策，agent 就会以为"这项目没这些规矩"，
 * 那比不给它包还危险。所以缺项单独一条 toast（error 色），不混在"已复制"里。
 */
async function copyContextPack(p: any): Promise<void> {
  if (!p?.id) return
  try {
    const r: any = await (window as any).tegula.contextPack(p.id)
    if (!r || r.ok === false) {
      showToast(`生不成上下文包：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    const ok = await copyWithToast(String(r.text || ''), `已复制“${p.name || p.id}”的上下文包（${r.chars || 0} 字）`)
    if (ok && Array.isArray(r.missing) && r.missing.length) {
      showToast(`这包缺：${r.missing.join('、')} —— 别拿空白当结论`, 'error')
    }
  } catch (e: any) {
    showToast('生成异常：' + (e?.message || e), 'error')
  }
}

/**
 * 派单按钮冷却（2026-11-20 · 暮雨）：
 * 「规划类派活类任务的按钮有没有冷却机制？比如点一次倒计时 10s，
 *   防止用户狂点开一堆会话浪费钱。」
 *
 * 为什么必须有：点一次 = 一份派单文件 = 插件每 8 秒消费一份 = DSH 里真开一个
 * 模型会话（还带着上万字上下文）。连点 N 次就是 N 个会话，钱按会话烧。
 *
 * ⚠ 这一层只管**按钮手滑**；真正防滥用（agent 不能直调、插件消费前要用户确认、
 *   日上限）在卡「派单防滥用…」里。冷却时长以主进程返回值 `cooldownMs` 为准 ——
 *   两边各写一个数，迟早一个 10 秒一个 30 秒，界面就在说假话。
 */
const dispatchCooldownUntil = reactive<Record<string, number>>({})
const dispatchSending = reactive<Record<string, boolean>>({})
/** 日志「发送给 DSH」的在途标记（按日志 id；防连点） */
const logDispatchSending = reactive<Record<string, boolean>>({})
/** 派单排队计时用的"现在"（与冷却共用同一个时钟，30 秒一跳就够） */
const dispatchClock = ref(Date.now())
let dispatchClockTimer: ReturnType<typeof setInterval> | null = null

/**
 * 队列里**还躺着、没人取走**的派单（2026-12-03 · 暮雨：
 * 「不开 DSH 派单…日志本身也没有任何标记，鬼知道到底派出去没有？」）。
 *
 * 状态源是主进程读 `.dispatch-dsh/` 里的文件本身（消费方取走即删），
 * 所以它不会过期、也没有第二份状态可以对不上。
 * 20 秒轮询 + 进日志页/派完单立刻刷 —— 宁可多读一次目录，也不要让界面说"没事发生"。
 */
const pendingDispatches = ref<any[]>([])
let pendingDispatchTimer: ReturnType<typeof setInterval> | null = null
async function refreshPendingDispatches(): Promise<void> {
  const tegula = (window as any).tegula
  if (typeof tegula?.dispatchPending !== 'function') { pendingDispatches.value = []; return }
  try {
    const r: any = await tegula.dispatchPending()
    pendingDispatches.value = r && r.ok !== false && Array.isArray(r.items) ? r.items : []
  } catch { /* 读不到就保留上一次的（宁可不更新，也不要假装队列空了） */ }
}

/**
 * 撤回队列里一份还没被 DSH 取走的派单（2026-12-16 · 用户：“在队列里不能撤回，
 * 属于设计失误”）。
 *
 * 队列本身是状态源：主进程删掉文件后立即重读，不靠 8 秒轮询自己发现。
 * 已经被取走/已经开成会话的派单不在这个动作里 —— 主进程读不到文件会如实报
 * “已经不在队列里”，不冒充撤回成功。
 */
async function cancelPendingDispatch(item: any): Promise<boolean> {
  const file = String(item?.file || '').trim()
  if (!file) return false
  const tegula = (window as any).tegula
  if (typeof tegula?.dispatchCancel !== 'function') {
    showToast('这个版本还没有撤回队列的通道；先别手动删队列文件', 'error')
    return false
  }
  try {
    const r: any = await tegula.dispatchCancel(file)
    if (!r || r.ok === false) {
      showToast(String(r?.error || '撤回失败'), 'error')
      await refreshPendingDispatches()
      return false
    }
    pendingDispatches.value = (pendingDispatches.value || [])
      .filter((x: any) => String(x?.file || '') !== file)
    showToast('已从队列撤回这份派单', 'success')
    await refreshPendingDispatches()
    return true
  } catch (e: any) {
    showToast('撤回失败：' + (e?.message || e), 'error')
    await refreshPendingDispatches()
    return false
  }
}
/** 这条日志有没有一份还在排队的派单（按 logId 对；旧文件没 logId → 挂不上，不猜） */
function pendingByLog(log: any): any {
  const id = String(log?.id || '')
  if (!id) return null
  return (pendingDispatches.value || []).find((p: any) => String(p?.logId || '') === id) || null
}
/** 已等多久（人话）；认不出时间 → 空串（绝不编 0） */
function pendingAgeText(item: any): string {
  const ms = Number(item && item.ageMs)
  if (!Number.isFinite(ms) || ms < 0) return ''
  const min = Math.floor(ms / 60000)
  if (min < 1) return '不到 1 分钟'
  if (min < 60) return min + ' 分钟'
  const h = Math.floor(min / 60)
  if (h < 24) return h + ' 小时'
  return Math.floor(h / 24) + ' 天'
}

/**
 * 派单总闸（2026-11-21 · 卡 `…闸要下在-e4264e6c`）。
 *
 * 真源是主进程 `dispatch:settings`（= `<数据根>/.dispatch-dsh/dispatch-settings.json`）。
 * 渲染层**只渲染它返回的四项**，不自己维护"开没开"的第二份状态 ——
 * 否则界面说"开着"、主进程说"关着"，用户点一次才发现。
 *
 * 默认 `enabled:false`：没打开之前，三个入口全置灰并写明原因（不是点了没反应）。
 */
const dispatchHealth = ref<any>(null)
const dispatchEnabled = computed(() => dispatchHealth.value?.settings?.enabled === true)
function dispatchDisabledText(): string {
  return '未启用 DSH 派单'
}
function dispatchDisabledHint(): string {
  return 'DSH 派单未启用：到 设置 › Agent › DSH 派单 打开后才开得出会话'
}
async function refreshDispatchGate(): Promise<void> {
  const tegula = (window as any).tegula
  if (typeof tegula?.dispatchSettingsGet !== 'function') {
    // 老版本 preload：按"关"处理（宁可不发，也不许在没有闸的版本上偷偷开会话）
    dispatchHealth.value = null
    return
  }
  try {
    const r: any = await tegula.dispatchSettingsGet()
    if (r && r.ok !== false) dispatchHealth.value = r
  } catch { /* 读不到按关处理；设置页会显示读失败原因 */ }
}
async function saveDispatchSettings(patch: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const tegula = (window as any).tegula
  if (typeof tegula?.dispatchSettingsSet !== 'function') {
    return { ok: false, error: '这个版本还没有派单设置通道 —— 请更新方寸后再试' }
  }
  try {
    const r: any = await tegula.dispatchSettingsSet(patch)
    await refreshDispatchGate()
    if (!r || r.ok === false) return { ok: false, error: String(r?.error || '保存失败') }
    return { ok: true }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** 冷却还剩几秒（0 = 可点）。模板调用它会跟着 dispatchClock 每 500ms 刷新。 */
function dispatchCoolLeft(p: any): number {
  const pid = String(p?.id || '')
  if (!pid) return 0
  const left = (dispatchCooldownUntil[pid] || 0) - dispatchClock.value
  return left > 0 ? Math.ceil(left / 1000) : 0
}

/** 这一单的 IPC 还没回来（连点时除了冷却，这一条也要挡）。 */
function dispatchSendingNow(p: any): boolean {
  return !!dispatchSending[String(p?.id || '')]
}

/** 按钮上写什么：发送中… / 未启用 / 冷却中 Ns / 原来的字。 */
function dispatchButtonText(p: any, idle: string): string {
  if (dispatchSendingNow(p)) return '发送中…'
  if (!dispatchEnabled.value) return dispatchDisabledText()
  const left = dispatchCoolLeft(p)
  return left > 0 ? `冷却中 ${left}s` : idle
}

/** 给冷却计时器上弦（只在真的派出去之后调用）。 */
function armDispatchCooldown(pid: string, ms: number): void {
  const wait = Math.max(0, Number(ms) || 0)
  if (!pid || wait <= 0) return
  dispatchCooldownUntil[pid] = Date.now() + wait
  dispatchClock.value = Date.now()
  if (dispatchClockTimer) return
  dispatchClockTimer = setInterval(() => {
    dispatchClock.value = Date.now()
    const alive = Object.keys(dispatchCooldownUntil)
      .some((k) => dispatchCooldownUntil[k] > dispatchClock.value)
    if (alive) return
    if (dispatchClockTimer) { clearInterval(dispatchClockTimer); dispatchClockTimer = null }
  }, 500)
}

/**
 * 把项目的上下文包**发送给 DSH**（2026-11-17 · 暮雨：「管子现在就做，它是其他一切的前提」）。
 *
 * ⚠ 文案口径：**UI 上是「发送给 DSH」，不是「派给 DSH」**。
 * 暮雨 2026-11-17 定过：「🧠 派给 DSH 按钮太丑了，改成『发送给DSH』都能让人看懂」。
 * 本文档注释与 `renderer/views/ProjectsView.vue`、`test/renderer-web-assert.js` 说的是同一件事。
 * （`context:dispatchDsh` 这个 IPC 通道名是内部标识，沿用旧名，不改。）
 *
 * 与 `copyContextPack` 的区别**不是话术，是它真的会发出去**：
 *   方寸只落一份派单文件（`<数据根>/.dispatch-dsh/`），插件在 DSH 进程里看见就用它开新会话。
 *
 * 为什么不做成"方寸直接启动 DSH"：方寸连 DSH 装没装都只在只读探测，
 * 主进程去 spawn 一个 GUI 应用会踩一串环境坑（PATH / 单实例锁 / 谁来收结果）。
 * **让插件做**：它本来就在 DSH 里跑着，天然知道 profile、也知道干完怎么回写方寸。
 *
 * 缺什么要当场说出来（与上下文包同一口径）：包里缺契约/方针/决策，
 * agent 就会以为"这项目没这些规矩"，那比不给它包更危险。
 *
 * @param kind `work`（默认，让 agent 开工干活）| `plan`（让 agent 做规划）
 *
 * 2026-11-17 暮雨定案：「以后可以直接在 DSH 里派活做规划」——
 * 所以这一步多了 `plan` 用例。不给 kind 时行为与之前**逐字一致**（work）。
 *
 * 2026-11-20 加冷却：冷却内直接 return，**连 IPC 都不发**；主进程也有一道同样的闸
 * （渲染层状态丢了 —— 热重载、重开窗口 —— 时以它为准）。
 */
async function dispatchToDsh(
  p: any,
  kind: 'work' | 'plan' = 'work',
  /** 带任务书的派单（2026-11-20 D-150）；空串 = 老行为（只发上下文包） */
  message = '',
  /** `confirmed` = 调用方已经是一个确认界面（规划弹窗），不再叠 costAsk */
  /** `receipt` = 这一单为哪一阶段派的（2026-12-08 · 卡 1207-1 派单回执）；只有阶段派单才传 */
  opts?: {
    confirmed?: boolean
    receipt?: { stageId?: string; planFile?: string }
    /** 不挂项目的筹划开工：走 DSH 默认工作区，账/冷却记“无项目”桶 */
    noProject?: boolean
    /** 下面三句只给“本来就是确认界面”之外的调用方换文案；不传则与旧话术逐字一致 */
    titleText?: string
    detailText?: string
    confirmText?: string
    whatText?: string
    /** 派单成功后回调（不含确认/失败路径）；用于筹划派单自动记日志等后置动作 */
    onSuccess?: (r: any) => void | Promise<void>
  },
): Promise<boolean> {
  if (!p?.id) return false
  const pid = String(p.id)
  const tegula = (window as any).tegula
  // 老版本（没这个通道）要说清楚，不许静默失败
  if (typeof tegula?.dispatchDsh !== 'function') {
    showToast('这个版本还没有「发送给 DSH」通道 —— 请更新方寸后再试', 'error')
    return false
  }
  // ⓪ 总闸（2026-11-21）：默认关。没打开之前**连花钱确认都不弹** ——
  //    弹了再拒，用户会以为是故障；这里必须说清是"还没启用"。
  if (!dispatchEnabled.value) {
    showToast(dispatchDisabledHint(), 'error')
    void refreshDispatchGate()
    return false
  }
  // ① 冷却 / 在途：都是"别再发第二单"，说法分开（一个是等，一个是刚发出去还没回）
  const left = dispatchCoolLeft(p)
  if (left > 0) {
    showToast(`「${p.name || pid}」还在冷却：${left} 秒后才能再派 —— 防连点开一堆会话`, 'error')
    return false
  }
  if (dispatchSending[pid]) {
    showToast('上一单还在发送，别连点 —— 一次只开一个会话', 'error')
    return false
  }
  dispatchSending[pid] = true
  try {
    // 花钱动作确认（2026-11-20）：首次/每次可关。默认开，勾"不再提示"或设置里关。
    // 2026-11-26：规划弹窗自己就是确认界面（带模式/范围/费用说明），不再叠第二个弹窗。
    const go = opts?.confirmed ? true : await costAsk({
      title: opts?.titleText || (kind === 'plan' ? `让 DSH 做规划：${p.name || pid}` : `发送给 DSH：${p.name || pid}`),
      detail: opts?.detailText || (kind === 'plan'
    ? '这会写一份规划派单，并在 DSH 里开一个“规划 · 项目”会话：DSH 会用你配置的模型读这个项目，在会话里直接问你，聊成的结论写成任务卡或待审批决定。可能产生真实费用。'
          + '派单默认是关的，冷却 / 日上限 / 在途在 设置 › Agent › DSH 派单 里。'
          + '注意：这一单的操作权限由 DSH 当前默认权限档决定（方寸读不到它在旧插件里的值）；'
          + '发送前请先在 DSH“设置 › 通用 › 权限默认档”确认是“工作区内修改”还是“完全权限”。'
        : '这会写一份上下文包派单，并在 DSH 里开一个新会话；DSH 会用你配置的模型开工，可能产生真实费用。'
          + '派单默认是关的，冷却 / 日上限 / 在途在 设置 › Agent › DSH 派单 里。'
          + '注意：这一单的操作权限由 DSH 当前默认权限档决定（方寸读不到它在旧插件里的值）；'
          + '发送前请先在 DSH“设置 › 通用 › 权限默认档”确认是“工作区内修改”还是“完全权限”。'),
      confirmText: opts?.confirmText || (kind === 'plan' ? '继续（会开 DSH 规划会话）' : '继续（会开 DSH 会话）'),
    })
    if (!go) return false
    // 2026-12-02：脏工作区不再拦（用户工作流：没提交也要派，让 AI 检查再提交）。
    // 安全闸只剩 detached HEAD / 快照失败等“真不能开工”的情形，由主进程原样返回报错。
    const sendOpts = {
      ...(opts?.receipt ? { receipt: opts.receipt } : {}),
      ...(opts?.noProject ? { noProject: true } : {}),
    }
    const send = () => message.trim() && typeof tegula.dispatchMessageDsh === 'function'
      // 第 5 个参数只放 receipt（2026-12-08 · 卡 1207-1）：主进程据此把这一单记到阶段上。
      // 不传 receipt 时与之前逐字一致（项目级派单不带阶段）。
      ? tegula.dispatchMessageDsh(pid, kind, message, undefined, Object.keys(sendOpts).length ? sendOpts : undefined)
      : tegula.dispatchDsh(pid, kind)
    const r: any = await send()
    if (!r || r.ok === false) {
      // 主进程的冷却闸（渲染层状态与它不一致时以它为准，并据此起倒计时）
      if (r && r.cooling && Number(r.leftMs) > 0) {
        armDispatchCooldown(pid, Number(r.leftMs))
        showToast(`还在冷却：${Math.ceil(Number(r.leftMs) / 1000)} 秒后才能再派 —— 防连点开一堆会话`, 'error')
        return false
      }
      // 总闸被关 / 日上限 / 在途满：都带原因码，别只说"发送失败"
      if (r && r.disabled) {
        await refreshDispatchGate()
        showToast(String(r.error || dispatchDisabledHint()), 'error')
        return false
      }
      if (r && r.reason === 'daily-cap') {
        await refreshDispatchGate()
        showToast(String(r.error || `今天已派出 ${r.today}/${r.dailyCap} 单`), 'error')
        return false
      }
      if (r && r.reason === 'concurrency') {
        showToast(String(r.error || '在途派单会话已满'), 'error')
        return false
      }
      showToast(`发送失败：${(r && r.error) || '未知原因'}`, 'error')
      return false
    }
    const what = opts?.whatText || (kind === 'plan' ? '规划任务' : '上下文包')
    // 倒计时长度以主进程为准（见函数头注释）；0 = 不冷却
    const coolMs = Math.max(0, Number(r.cooldownMs) || 0)
    armDispatchCooldown(pid, coolMs)
    // 2026-11-24（暮雨第 8 条：「DSH 未启动时会不会卡着骗用户已成功？」）：
    // 措辞以主进程的 `deliveryHint` 为准（它基于真探测：DSH 进程 + 插件），
    // 拿不到就退回"已排队"，**绝不**再说"会冒出一个新会话"。
    // 2026-12-02：toast 只有一条、后到的会顶掉前面的 —— 所以这里**合成一条**。
    // 2026-12-05：只留用户此刻能行动的信息；缺项由任务书包尾负责（agent 看得到），
    // 不再往用户脸上弹「这包缺… agent 会以为…」。
    const hint = String(r.deliveryHint || '').trim()
    const queuedOnly = r.delivery !== 'will-consume' && r.delivery !== 'sent'
    const head = queuedOnly
      ? `已排队：${p.name || p.id} · ${what}`
      : `已发给 DSH：${p.name || p.id} · ${what}（${r.chars || 0} 字）`
    const bits = [head]
    if (hint) bits.push(hint)
    if (r.preflightSnapshot) bits.push('已做写前快照')
    const overlap = Array.isArray(r.fileOverlap) ? r.fileOverlap : []
    if (overlap.length) {
      bits.push(`注意：这些文件已有未提交改动：${overlap.slice(0, 6).join('、')}`
        + `${overlap.length > 6 ? ` 等 ${overlap.length} 个` : ''} —— 先确认分工，别一起提交`)
    }
    // ⚠ 2026-12-08：这里原来传的是 `'ok'` —— **`#toast.ok` 这个 class 根本没有 CSS**，
    //    于是这条 toast 没背景、没边框、没色条，只剩一行字直接压在下面的按钮上
    //    （暮雨的截图里「标为进行中 / 完成 / 彻底删除」和回执文字叠成一团）。
    //    合法值只有 success / error / info（见 `showToast` 签名与 app.css 的 #toast.* 三条）。
    showToast(bits.join('；'), queuedOnly ? 'info' : (overlap.length ? 'error' : 'success'))
    if (opts?.onSuccess) {
      try { await opts.onSuccess(r) } catch (e: any) { showToast('派单已发出，但后置记录失败：' + (e?.message || e), 'error') }
    }
    void refreshDispatchGate()
    // 2026-12-03：队列里现在多了一份（或已被取走）—— 立刻重读，让日志页/卡面马上有数
    void refreshPendingDispatches()
    return true
  } catch (e: any) {
    showToast('发送异常：' + (e?.message || e), 'error')
    return false
  } finally {
    dispatchSending[pid] = false
  }
}

/**
 * 2026-12-19（规划重做）：规划页唯一入口“让 DSH 做规划”。
 * 走现有派单总闸 / 冷却 / 费用确认；正文带 `fc-plan mode: chat`，插件据此开/续一个
 * “规划 · 项目”会话：DSH 先读项目上下文，再在会话里用大白话和用户聊；聊成的结论由它
 * 用 fangcun_write 写成任务卡或待审批决定。方寸这边不控制回合、不显示待答、不等回答。
 * 用户想先问什么，就作为 `focus` 一起带过去（单行、≤500 字；剥掉会破坏标记的字符）。
 */
async function dispatchPlanningChat(p: { id: string; name?: string; question?: string; attachments?: PlanAttachmentRef[] }): Promise<void> {
  if (!p?.id) return
  const pid = String(p.id)
  const question = String(p.question || '')
    .replace(/\r?\n/g, ' ')
    .replace(/-->/g, ' ')
    .replace(/<!--/g, ' ')
    .trim()
    .slice(0, 500)
  const marker = [
    '<!-- fc-plan v1',
    'mode: chat',
    ...(question ? [`focus: ${question}`] : []),
    '-->',
  ].join('\n')
  // 2026-12-23（补回附件选择器）：附件段接在标记之后，插件剥标记后留在 preface 里进 DSH 首条消息。
  const attachSection = planAttachmentsSection(Array.isArray(p.attachments) ? p.attachments : [])
  const pre = attachSection ? `${marker}\n\n${attachSection}` : marker
  await dispatchToDsh({ id: pid, name: p.name || pid }, 'plan', pre, { confirmed: false })
}

/**
 * 2026-12-28：规划答卷（mode: answer）。
 * 建一份答卷记录 → 走 dispatchToDsh（总闸 / 冷却 / 费用确认一条不落）→ 派单正文只带 marker，
 * 插件按记录 id 开“规划答卷 · 项目”会话；成功标已派单，失败把原因留给人看。
 */
async function dispatchPlanAnswer(p: { id: string; name?: string; question?: string; recordId?: string; flagId?: string; attachments?: PlanAttachmentRef[] }): Promise<void> {
  const pid = String(p?.id || '').trim()
  if (!pid) return
  const api: any = (window as any).tegula
  const projectName = String(p.name || pid)
  const question = String(p.question || '').replace(/\r\n?/g, '\n').trim()
  const attachmentPaths = (Array.isArray(p.attachments) ? p.attachments : [])
    .filter((x) => x && !x.missing)
    .map((x) => String(x.abs || '').trim())
    .filter(Boolean)
  let rid = String(p.recordId || '').trim()
  try {
    if (rid) {
      const cur: any = await api?.planAnswerRead?.(rid)
      if (!cur || cur.ok === false || !cur.record?.id) {
        showToast('读不到这份规划答卷：' + (cur?.error || '未知原因'), 'error')
        return
      }
      if (String(cur.record.status || '') !== 'asking') {
        showToast('这份答卷不在“等回答”状态，不能重发派单', 'info')
        return
      }
    } else {
      if (!question) { showToast('先写一句想让这个项目回答的问题', 'info'); return }
      const created: any = await api?.planAnswerCreate?.(pid, question, String(p.flagId || ''), attachmentPaths)
      if (!created || created.ok === false || !created.record?.id) {
        showToast('规划答卷没建起来：' + (created?.error || '未知原因'), 'error')
        return
      }
      if (created.duplicate === true) {
        const dup = created.record
        const failedAsking = String(dup.status || '') === 'asking' && !!String(dup.error || '').trim()
        if (!failedAsking) {
          showToast(`这个问题已经有一份规划答卷（${dup.id}）—— 不重复开规划`, 'info')
          return
        }
        rid = String(dup.id)
      } else {
        rid = String(created.record.id)
      }
    }
  } catch (e: any) {
    showToast('建规划答卷失败：' + String((e && e.message) || e), 'error')
    return
  }
  const marker = planAnswerDispatchMarker(rid)
  const ok = await dispatchToDsh({ id: rid, name: projectName }, 'plan', marker, {
    confirmed: false,
    titleText: `开规划答卷：${projectName}`,
    detailText: '这会开一个 DSH 规划答卷会话：它先用选项问你需求澄清（一次一件），再读这个项目的运行 / 预览配方和项目标准，跑项目、截当前真画面、读相关代码，'
      + '带证据说哪里怪；再摆 2–4 个“改成什么样算好”的样子让你选，选完把完整答卷写回方寸。可能产生真实模型费用。'
      + '派单默认是关的，冷却 / 日上限 / 在途在 设置 › Agent › DSH 派单 里。',
    confirmText: '继续（会开 DSH 规划答卷会话）',
    whatText: '规划答卷会话',
    onSuccess: async () => {
      try {
        const r: any = await api?.planAnswerMarkDispatched?.(rid)
        if (r && r.ok === false) showToast('已发出，但答卷状态没标上：' + (r.error || '未知原因'), 'error')
      } catch (e: any) {
        showToast('已发出，但答卷状态没标上：' + String((e && e.message) || e), 'error')
      }
    },
  })
  if (!ok) {
    try {
      await api?.planAnswerFail?.(rid, '派单没发出去（可能取消了费用确认，或被总闸 / 冷却 / 日上限拒绝）')
    } catch { /* 状态没标上不挡住错误已经弹过 */ }
  }
}

/**
 * 2026-12-22：筹划（mode: shape）—— 从一句话起家，不用先有项目 / 卡。
 * 记录 id 直接当派单的 project 标识：主进程的 `dispatchMessageToDsh` 对 shape 分支
 * 不拼上下文包、不读卡；DSH 插件按 `task-data/筹划/<id>.json` 开筹划会话。
 */
async function shapeAutoLogEnabled(): Promise<boolean> {
  try {
    const p: any = await (window as any).tegula?.prefsGet?.()
    return p?.shapeDispatchLog !== false
  } catch { return true }
}

async function shapeLogsOf(id: string): Promise<any[]> {
  const api: any = (window as any).tegula
  if (!id || typeof api?.shapeLogs !== 'function') return []
  try {
    const r: any = await api.shapeLogs(id)
    if (r && r.ok === false) return []
    return Array.isArray(r?.logs) ? r.logs : (Array.isArray(r) ? r : [])
  } catch { return [] }
}

/** 自动派单日志里写的是占位句，不是真的“下一步”；接力派单时不能把它当成上一轮交接。 */
function shapeNextStepsOf(prev: any): string {
  return shapeUsableNextSteps(prev?.nextSteps)
}

/**
 * 2026-12-25（问卷 1225-筹划日志与验收联动：S1 A / S2 A / S3 配合接力 / S4 A / S5 A）。
 * 筹划派单成功后由方寸自动写一条关联日志：
 *   · 标题不带“（筹划）”前缀（标识走日志卡片标题行的独立徽章，fromShape）
 *   · continueFrom 指向上一条关联日志 —— 同一筹划多次派单形成接力链
 *   · 只在派单成功后写；派单取消/失败不落空日志
 *   · 日志完成不自动验收筹划（验收只由用户在筹划页点）
 */
async function createShapeDispatchLog(rec: any, kind: 'talk' | 'work' | 'external', r: any, prev: any | null): Promise<string> {
  const api: any = (window as any).tegula
  if (typeof api?.logsCreate !== 'function') return ''
  const shapeId = String(rec?.id || '').trim()
  if (!shapeId) return ''
  const shapeTitle = String(rec?.title || shapeId)
  const project = String(rec?.project || '')
  const title = kind === 'talk'
    ? `谈筹划：${shapeTitle}`
    : kind === 'external'
      ? (prev ? `开工接力（其他 AI）：${shapeTitle}` : `开工（其他 AI）：${shapeTitle}`)
      : (prev ? `开工接力：${shapeTitle}` : `开工：${shapeTitle}`)
  const lines: string[] = []
  if (kind === 'talk') {
    lines.push('由筹划页派给 DSH 开始对话。', '', `筹划：${shapeTitle}（${shapeId}）`,
      `筹划记录：task-data/筹划/${shapeId}.json`, '', '等待 DSH 在筹划会话里把说明写回。')
  } else if (kind === 'external') {
    lines.push(prev ? '由筹划页复制开工提示词，派给其他 AI（接力上一轮）。' : '由筹划页复制开工提示词，派给其他 AI。', '',
      `筹划：${shapeTitle}（${shapeId}）`,
      `项目：${project || '未挂项目（走 DSH 默认工作区）'}`,
      `筹划说明：task-data/筹划/${shapeId}.md`)
    if (prev) {
      const pNext = shapeNextStepsOf(prev)
      lines.push(`上一轮日志：${prev.id}（${prev.title || ''}）`)
      if (pNext) lines.push('', '上一轮写回的下一步：', pNext)
    }
    lines.push('', '这一轮由其他 AI 执行；做完后把结果和下一步写回本日志，回来在筹划页验收。')
  } else {
    lines.push(prev ? '由筹划页派给 DSH 开工（接力上一轮）。' : '由筹划页派给 DSH 开工。', '',
      `筹划：${shapeTitle}（${shapeId}）`,
      `项目：${project || '未挂项目（走 DSH 默认工作区）'}`,
      `筹划说明：task-data/筹划/${shapeId}.md`)
    if (prev) {
      const pNext = shapeNextStepsOf(prev)
      lines.push(`上一轮日志：${prev.id}（${prev.title || ''}）`)
      if (pNext) lines.push('', '上一轮写回的下一步：', pNext)
    }
    lines.push('', '按筹划说明里的验收标准推进；这一轮没做完，就把下一步写回本日志，下一次派单会接着它走。')
  }
  const created: any = await api.logsCreate(title, project, lines.join('\n'), undefined, {
    fromShape: shapeId,
    ...(prev?.id ? { continueFrom: String(prev.id) } : {}),
    agentName: kind === 'external' ? '其他 AI' : 'DSH',
    nextSteps: kind === 'talk'
      ? '等在 DSH 里把说明问完并写回；回来在筹划页签收这份筹划。'
      : kind === 'external'
        ? '其他 AI 做完后，把结果和下一步写回本日志；回来在筹划页验收。'
        : '这一轮没做完的下一步写在这里；下一次“继续派 DSH 开工”会接着它走。',
  })
  if (!created?.ok || !created?.data?.id) return ''
  if (shouldMarkLogRunning(r?.delivery)) {
    try { await api.logsSetRunning?.(created.data.id, true) } catch { /* 标不上不算建日志失败 */ }
  }
  try { await loadLogs() } catch { /* 日志页下一次刷新会重读 */ }
  return String(created.data.id || '')
}

async function dispatchShape(record: any): Promise<boolean> {
  const rid = String(record?.id || '').trim()
  if (!rid) return false
  if (String(record?.status || '') === 'rejected') {
    showToast('这份筹划已判否关张，不能再发起对话', 'error')
    return false
  }
  if (String(record?.status || '') === 'accepted') {
    showToast('这份筹划已验收；要接着谈，请先在筹划页撤回验收', 'error')
    return false
  }
  const shape = {
    id: rid,
    title: String(record?.title || rid),
    project: String(record?.project || ''),
  }
  const marker = [
    '<!-- fc-plan v1',
    'mode: shape',
    `id: ${rid}`,
    '-->',
  ].join('\n')
  const autoLog = await shapeAutoLogEnabled()
  // 关掉自动生成日志只表示“不再写新徽章日志”，不影响接上已有的日志链尾（长任务接力要用）。
  const prevLogs = await shapeLogsOf(rid)
  const prev = prevLogs.length ? prevLogs[prevLogs.length - 1] : null
  let logErrShown = false
  const ok = await dispatchToDsh({ id: rid, name: String(record?.title || rid) }, 'plan', marker, {
    confirmed: false,
    titleText: `让 DSH 把这件事想清楚：${String(record?.title || rid)}`,
    detailText: '这会开一个 DSH 筹划会话：它只围绕你刚写的一句话和你点选的答案，一次一问、给你几个样子挑；'
      + '不会读任务卡、问卷或旧答，也不会替你签收。想清楚后你说“行了”，它把说明和一眼全的表放进方寸。'
      + '可能产生真实模型费用。派单默认是关的，冷却 / 日上限 / 在途在 设置 › Agent › DSH 派单 里。',
    confirmText: '继续（会开 DSH 筹划会话）',
    whatText: '筹划会话',
    onSuccess: async (r: any) => {
      if (!autoLog) return
      const logId = await createShapeDispatchLog(shape, 'talk', r, prev)
      if (!logId && !logErrShown) {
        logErrShown = true
        showToast('筹划对话已发出，但自动日志没写成（可以在日志页手工补一条）', 'error')
      }
    },
  })
  if (ok) {
    try {
      const r: any = await (window as any).tegula?.shapeMarkTalking?.(rid)
      if (r && r.ok === false) showToast('已发出，但筹划状态没标上：' + (r.error || '未知原因'), 'error')
    } catch (e: any) {
      showToast('已发出，但筹划状态没标上：' + (e?.message || e), 'error')
    }
  }
  return ok
}

/**
 * 2026-12-22：按已签收的筹划开工。这是真正的“派活”——走 work 派单，
 * 目标必须是已经用这份筹划立过项的项目；任务书 2026-12-27 起只带：
 * 项目 / 仓库 / 一句任务、开工简报、验收标准原文、可选接力附言。
 */
async function dispatchShapeWork(record: any, opts: { relayFull?: boolean } = {}): Promise<boolean> {
  const rec = record && typeof record === 'object' ? record : {}
  const id = String(rec.id || '').trim()
  const project = String(rec.project || '').trim()
  if (!id) {
    showToast('缺筹划 id，派不出去', 'error')
    return false
  }
  if (rec.status === 'accepted') {
    showToast('这份筹划已验收；要接着做，请先在筹划页撤回验收', 'error')
    return false
  }
  if (rec.status === 'rejected') {
    showToast('这份筹划已判否关张，不能再派单', 'error')
    return false
  }
  if (rec.status !== 'signed' && rec.status !== 'project' && rec.status !== 'dispatched') {
    showToast('先签收这份筹划，再派给 AI 开工', 'error')
    return false
  }
  const api: any = (window as any).tegula
  let wp: any = null
  try {
    wp = await api?.shapeWorkPrompt?.(id, { includeFull: opts.relayFull === true })
  } catch (e: any) {
    wp = { ok: false, error: String((e && e.message) || e) }
  }
  if (!wp || wp.ok === false || !wp.text) {
    showToast('生成开工提示词失败：' + ((wp && wp.error) || '未知原因'), 'error')
    return false
  }
  const continuing = rec.status === 'dispatched'
  const autoLog = await shapeAutoLogEnabled()
  // 同上：关自动日志仍要读已有链尾，否则“继续派单”会丢掉上一轮写回的下一步。
  const prevLogs = await shapeLogsOf(id)
  const prev = prevLogs.length ? prevLogs[prevLogs.length - 1] : null
  // 2026-12-27 精简：提示词由主进程统一生成（开工简报 + 验收原文 + 默认只带下一步的接力附言）。
  // 附全文（上一轮执行内容）默认关，只有用户勾选 relayFull 才带。
  const message = String(wp.text)
  // 2026-12-25（筹划 sh-20261223-20lqur）：挂空不拦，走 DSH 默认工作区；
  // 总闸 / 冷却 / 在途 / 日上限照全局，用量记“无项目”桶。
  const noProject = !project
  const targetId = project || NO_PROJECT_ID
  let logErrShown = false
  const ok = await dispatchToDsh({ id: targetId, name: noProject ? NO_PROJECT_ID : String(rec.title || project) }, 'work', message, {
    confirmed: false,
    noProject,
    titleText: `${continuing ? '继续按筹划开工（接力）' : '按筹划开工'}：${String(rec.title || id)}`,
    detailText: (continuing
      ? '这次是接力派单：任务书带开工简报、验收标准原文和上一轮日志的“下一步”（上一轮全文默认不带，要带请在筹划页勾选）；'
        + '仍受总闸 / 冷却 / 在途 / 日上限约束；'
      : (noProject
      ? '这份筹划没有挂项目：这会在 DSH 里开一个开工会话，工作区用 DSH 默认工作区；'
      : '这会带上这份筹划的开工简报和验收标准原文，在 DSH 里开一个开工会话。'))
      + '仍受总闸 / 冷却 / 在途 / 日上限约束；'
      + (noProject ? '用量记入“无项目”桶。' : '')
      + '可能产生真实费用。派单默认是关的，冷却 / 日上限 / 在途在 设置 › Agent › DSH 派单 里。'
      + '注意：这单的操作权限由 DSH 当前默认权限档决定。',
    confirmText: '继续（会开 DSH 开工会话）',
    whatText: continuing ? '筹划接力开工' : '筹划开工',
    onSuccess: async (r: any) => {
      if (!autoLog) return
      const logId = await createShapeDispatchLog(rec, 'work', r, prev)
      if (!logId && !logErrShown) {
        logErrShown = true
        showToast('筹划开工已发出，但自动日志没写成（可以在日志页手工补一条）', 'error')
      }
    },
  })
  if (ok) {
    try {
      const r: any = await api?.shapeMarkDispatched?.(id, '', 'DSH')
      if (r && r.ok === false) showToast('已发出，但筹划状态没标上：' + (r.error || '未知原因'), 'error')
    } catch (e: any) {
      showToast('已发出，但筹划状态没标上：' + (e?.message || e), 'error')
    }
  }
  return ok
}

/**
 * 2026-12-27（用户追加）：非 DSH 派单不能只“复制开工提示词”。
 * 用户把提示词复制给别的 AI 后，方寸必须知道活已经开始：标为已派单，并建一条关联日志
 * （from_shape + continueFrom，执行 Agent 记作“其他 AI”）。已派单状态只重新复制，不重复建日志。
 */
async function dispatchShapeExternal(record: any, opts: { relayFull?: boolean } = {}): Promise<boolean> {
  const rec = record && typeof record === 'object' ? record : {}
  const id = String(rec.id || '').trim()
  const api: any = (window as any).tegula
  if (!id) {
    showToast('缺筹划 id，派不出去', 'error')
    return false
  }
  if (rec.status === 'accepted') {
    showToast('这份筹划已验收；要接着做，请先在筹划页撤回验收', 'error')
    return false
  }
  if (rec.status === 'rejected') {
    showToast('这份筹划已判否关张，不能再派单', 'error')
    return false
  }
  if (rec.status !== 'signed' && rec.status !== 'project' && rec.status !== 'dispatched') {
    showToast('先签收这份筹划，再派给其他 AI 开工', 'error')
    return false
  }
  let wp: any = null
  try {
    wp = await api?.shapeWorkPrompt?.(id, { includeFull: opts.relayFull === true })
  } catch (e: any) {
    wp = { ok: false, error: String((e && e.message) || e) }
  }
  if (!wp || wp.ok === false || !wp.text) {
    showToast('生成开工提示词失败：' + ((wp && wp.error) || '未知原因'), 'error')
    return false
  }
  const text = String(wp.text)
  const copied = await copyText(text)
  if (!copied.ok) {
    showToast('复制开工提示词失败：' + (copied.error || '未知原因') + '（没有把这次开工记进方寸）', 'error')
    return false
  }
  if (rec.status === 'dispatched') {
    showToast('已复制开工提示词。这份筹划已经派过单，本轮不重复建日志；要开新一轮可在筹划页续写日志或继续派单。', 'info')
    return true
  }
  // 2026-12-27（问卷 1227 S5=B）：复制后先弹确认，确认才把这次开工记进方寸；
  // 取消只保留剪贴板里的提示词，不写任何数据。
  const recordYes = await askConfirm({
    title: '把这次开工记进方寸？',
    message: `已复制开工提示词（${text.length} 字）。\n\n`
      + '要把这次开工记进方寸吗？确认后会：\n'
      + '· 把筹划标为“已派单”\n'
      + '· 建一条关联日志（执行 AI 记作“其他 AI”，进行中）\n\n'
      + '取消：只保留剪贴板里的提示词，不写任何数据。',
    confirmText: '记进方寸',
    cancelText: '只复制，不记',
  })
  if (!recordYes) {
    showToast('已复制开工提示词；没有标已派单，也没建日志。', 'info')
    return false
  }
  const prevLogs = await shapeLogsOf(id)
  const prev = prevLogs.length ? prevLogs[prevLogs.length - 1] : null
  const autoLog = await shapeAutoLogEnabled()
  let logId = ''
  if (autoLog) {
    try {
      logId = await createShapeDispatchLog(rec, 'external', { delivery: 'sent' }, prev)
    } catch { logId = '' }
  }
  try {
    const r: any = await api?.shapeMarkDispatched?.(id, '', '其他 AI')
    if (r && r.ok === false) showToast('已复制，但筹划状态没标上：' + (r.error || '未知原因'), 'error')
  } catch (e: any) {
    showToast('已复制，但筹划状态没标上：' + (e?.message || e), 'error')
  }
  if (logId) {
    showToast(`已复制开工提示词（${text.length} 字），标为已派单，并建了关联日志 ${logId}（执行 AI 记作“其他 AI”）。`, 'success')
  } else if (!autoLog) {
    showToast('已复制开工提示词，标为已派单。设置里关了“筹划派单自动生成日志”，所以没建日志。', 'info')
  } else {
    showToast('已复制开工提示词，标为已派单，但自动日志没写成（可以在日志页手工补一条）。', 'error')
  }
  return true
}

/**
 * 2026-12-20（卡 212dd88b）：规划页“决定 → 执行”按钮。
 * 拍板决定已经有“怎么验 / 绿了”之后，用户点执行 → 走同一条 DSH 派单通道
 * （总闸 / 冷却 / 费用确认一处不落；不传 confirmed）。它派的是 work 单，让 DSH 按决定推进。
 */
async function dispatchPlanningDecision(p: {
  id: string; name?: string; decisionId?: string; decisionTitle?: string
}): Promise<void> {
  if (!p?.id) return
  const pid = String(p.id)
  const did = String(p.decisionId || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80)
  const title = String(p.decisionTitle || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200)
  const message = [
    `【决定执行】按已拍板的决定 ${did || '(未写编号)'}“${title}”往前做。`,
    '先读决定原文与项目现状，按决定内容推进；改卡用 fangcun_write；完成 / 驳回是用户签字，不要设。',
  ].join('\n')
  await dispatchToDsh({ id: pid, name: p.name || pid }, 'work', message, { confirmed: false })
}

/** 规划页点“打开资源日历 / 打开配置”：只走主进程 openFile，不在渲染层拼 Shell。 */
function openPlanningFile(path: string): void {
  const p = String(path || '').trim()
  if (!p) { showToast('这个文件路径是空的，打不开', 'error'); return }
  const api: any = (window as any).tegula
  if (typeof api?.openFile !== 'function') { showToast('这个版本没有打开文件通道', 'error'); return }
  try {
    void api.openFile(p)
  } catch (e: any) {
    showToast('打开文件失败：' + (e?.message || e), 'error')
  }
}

// ── 旧规划页 / 旧派单弹窗退场（2026-12-23 · 卡 6a9f8c49 第二刀）────────────────
// 旧 `PlanningView.vue`、`PlanningControlConsole.vue`、`PlanDispatchDialog.vue` 的
// 入口/状态/发送函数已全部物理移除；规划页现在只有“让 DSH 做规划”→ mode: chat 一条路。

/** 项目页「规划」→「去问卷页」：打开问卷弹窗（列表里能看到这个项目的卷）。 */
function openQuestionnaire(): void {
  qnFocusDeck.value = ''
  qnOpen.value = true
}

/**
 * P22：从已批准问卷「继续上次规划」（2026-12-06 · 问卷 S3=A）。
 *
 * 只给按钮：点了才花 token。靶子用**上次记录下来的两问**，不重新问一遍；
 * 派单仍走 dispatchToDsh（冷却 / 费用确认 / 总闸 / 写前快照一处不落）。
 * 边界：只做全项目规划（那才是"卷 → 阶段卡"那条路）；定向规划的产物是备忘，不走这里。
 */
async function continuePlanFromDeck(payload: { project?: string; decision?: string; better?: string }): Promise<void> {
  const pid = String(payload?.project || '').trim()
  const decision = String(payload?.decision || '').trim()
  const better = String(payload?.better || '').trim()
  if (!pid) { showToast('这卷没写项目归属 —— 不知道该往哪个项目派规划', 'error'); return }
  if (!decision || !better) { showToast('上次规划没记靶子 —— 回项目页点「让 DSH 做规划」重填两问', 'error'); return }
  let taskBook = ''
  try {
    taskBook = buildPlanTaskBook({ project: pid, projectName: pid, mode: 'full', decision, better })
  } catch (e: any) {
    showToast('没生成任务书：' + (e?.message || e), 'error')
    return
  }
  await dispatchToDsh({ id: pid, name: pid }, 'plan', taskBook)
}

/**
 * 已冻结阶段卡「交给 DSH 做这一格」（2026-12-06 · P23 · 问卷 S2=A）。
 *
 * 任务书由 `shared/stageDispatch` 生成：只带这一格（范围 / 技术方案 / 照抄点 / 判据原文），
 * 不重抄整份计划；上下文包、冷却、费用确认、写前快照仍走 `dispatchToDsh` 那一条路 ——
 * 不新开派单通道，也不在界面里另算一遍冷却。
 *
 * 边界：不自动改阶段状态（派单只发意图；"确认这一段做完"仍由用户点）。
 */
async function dispatchStage(payload: { file?: string; project?: string; stage?: any }): Promise<void> {
  const project = String(payload?.project || '').trim()
  const stage = payload?.stage || {}
  if (!project) { showToast('这一格不知道属于哪个项目 —— 先看计划卡文件名', 'error'); return }
  if (!stage?.id) { showToast('这一格缺阶段 id —— 没发，先查计划卡', 'error'); return }
  let book = ''
  // 2026-12-06（P25）：阶段单带「项目记忆 / 已拍板」—— 只带 claim 与决策 id，
  // 不带证据正文；读失败与“没有”分开标，不许把读失败写成“无相关记忆”。
  let memories: string[] = []
  let memoryUnavailable = false
  try {
    const br: any = await (window as any).tegula?.memoryBriefing?.(project, { limit: 5 })
    memories = (Array.isArray(br?.items) ? br.items : [])
      .slice(0, 5)
      .map((x: any) => `${String(x?.claim || x?.title || '')}（${String(x?.id || '')}）`)
      .filter((s: string) => s.trim() && !s.startsWith('（'))
  } catch { memoryUnavailable = true }
  let decisions: string[] = []
  let decisionsUnavailable = false
  try {
    const r: any = await (window as any).tegula?.decisionList?.()
    const list = Array.isArray(r?.items) ? r.items : (Array.isArray(r) ? r : [])
    const alias = new Map<string, string>()
    for (const p of projects.value || []) alias.set(String((p as any).id), String((p as any).name || (p as any).id))
    decisions = list
      .filter((d: any) => String(d?.状态 || d?.status || '') === '有效'
        && decisionMatchesProject(d?.项目, project, alias))
      .sort((a: any, b: any) => String(b?.日期 || '').localeCompare(String(a?.日期 || '')))
      .slice(0, 2)
      .map((d: any) => String(d?.id || ''))
      .filter(Boolean)
  } catch { decisionsUnavailable = true }
  try {
    book = buildStageTaskBook({
      project,
      projectName: project,
      planFile: String(payload?.file || ''),
      stageId: String(stage.id),
      title: String(stage.title || ''),
      what: String(stage.what || ''),
      approach: Array.isArray(stage.approach) ? stage.approach : [],
      copyRows: Array.isArray(stage.copyRows) ? stage.copyRows : [],
      criteria: Array.isArray(stage.criteria) ? stage.criteria : [],
      memories,
      memoryUnavailable,
      decisions,
      decisionsUnavailable,
    })
  } catch (e: any) {
    showToast('没生成施工单：' + (e?.message || e), 'error')
    return
  }
  // 2026-12-08（卡 1207-1 派单回执）：第 4 个参数带「这一单为哪一阶段派的」——
  // 只有阶段派单才传；回执索引据此把「派单 → 会话 → 结论」接回那一行阶段。
  // ⚠ 注释里不写那个函数名、调用也保持**单行**：静态守卫按行逐字扫，认名字不认注释。
  const receiptOpt = { receipt: { stageId: String(stage.id), planFile: String(payload?.file || '') } }
  await dispatchToDsh({ id: project, name: project }, 'work', book, receiptOpt)
}

/**
 * 日志页「发送给 DSH」（2026-11-21 暮雨：「后续在日志里加个按钮我顺手测就行」）。
 *
 * 与项目卡的「发送给 DSH」走同一条派单通道（`context:dispatchMessage`），
 * 区别只在任务书由**这条日志的「下一步」+ 正文节选**拼成 —— 这样测派单不用等一张任务卡。
 *
 * 边界：
 * - 日志必须已有项目归属（上下文包按项目拼；没项目就明说，不瞎猜一个项目）；
 * - 花钱确认仍走 `costAsk`（默认开，关掉过就不再问）；
 * - 不写日志、不改日志状态；只读它的字段拼一段任务书。
 */
/**
 * 日志页「发送给 DSH」的按钮文字（2026-11-21 · 卡 b71e7c6b）：
 * 与项目页共用同一套冷却状态（`dispatchCooldownUntil` 按项目算），
 * 点一次立刻「冷却中 Ns」+ disabled —— 不许"点了没反应"。
 */
function logDispatchButtonText(log: any): string {
  if (logDispatchSending[String(log?.id || '')]) return '发送中…'
  if (!dispatchEnabled.value) return dispatchDisabledText()
  const pid = String(log?.project || '')
  const left = pid ? dispatchCoolLeft({ id: pid }) : 0
  // 2026-11-23（卡 5c315cb7）：去掉 `🚀`。`ProjectsView.vue:376` 2026-11-17 就定了
  // 「去掉 emoji：它不解释任何事，只占位」，但那条决定**只在项目页执行过**，
  // 日志页这里一直带着火箭。同一件事三种写法（26/28px、有/无 ¥、有/无 emoji）就是这么长出来的。
  return left > 0 ? `冷却中 ${left}s` : '发送给 DSH'
}

/**
 * 这条日志“以前派过没有”（2026-12-14 · 用户：“点错了排了一个同样的方寸日志，浪费了钱而且无任何提示”）。
 *
 * 返回 null = 没有历史、不在队列里、回执也读得到 → 走原来的费用确认；
 * 非 null = 要过一道重复确认（已被接单 / 还在排队 / 回执读不到，三种状态分别写清楚）。
 * 只读，不在这里发任何单。
 */
async function buildDupFacts(log: any): Promise<DupDispatchFacts | null> {
  const id = String(log?.id || '')
  if (!id) return null
  const tegula = (window as any).tegula
  const queued = !!pendingByLog(log)
  let prior: any = null
  let readError = ''
  if (typeof tegula?.dispatchLogPrior === 'function') {
    try {
      const r: any = await tegula.dispatchLogPrior(id)
      if (r && r.ok === false) readError = String(r.error || '原因未知')
      else prior = r || {}
    } catch (e: any) {
      readError = String(e?.message || e || '原因未知')
    }
  }
  const accepted = prior && prior.lastAccepted && prior.lastAccepted.sessionId ? prior.lastAccepted : null
  const last = prior && prior.last ? prior.last : null
  const count = Number(prior && prior.count) || 0
  // 2026-12-16（用户：我派出去的是司天日志，方寸日志误报）：
  // 回执必须属于**这条**日志才拿来当“派过”的证据。主进程已经按 logId 过滤；
  // 这里再验一次行上的 logId（老回执没写 logId 时不猜），任何串到别的日志的记录都忽略 ——
  // 宁可走原来的费用确认，也不许把别的日志的派单记录说成这条“派过了”。
  const belongs = (row: any): boolean => {
    if (!row || typeof row !== 'object') return false
    const rid = String(row.logId || '').trim()
    return !rid || rid === id
  }
  const acceptedOwn = belongs(accepted) ? accepted : null
  const lastOwn = belongs(last) ? last : null
  if (!acceptedOwn && !lastOwn && !queued && !readError) return null
  const row: any = acceptedOwn || lastOwn || {}
  return {
    // 回执行全部对不上这条日志时，count 也不能信（它本来也来自同一批坏数据）；
    // 只剩“队列里有一份这条日志的派单”时才报 1。
    count: (acceptedOwn || lastOwn) ? (count || (queued ? 1 : 0)) : (queued ? 1 : 0),
    lastAtText: row.at ? formatDateTime(row.at) : '',
    status: row.sessionId
      ? String(row.status || '')
      : (row.at ? '排队中（没人取走）' : ''),
    sessionId: String(row.sessionId || ''),
    conclusion: String(row.conclusion || '').slice(0, 160),
    queued,
    readError: !!readError,
    error: readError,
    logId: id,
    logTitle: String(log?.title || ''),
    project: String(log?.project || ''),
  }
}

async function dispatchLogToDsh(log: any): Promise<void> {
  const id = String(log?.id || '')
  const pid = String(log?.project || '').trim()
  if (!id) return
  if (!pid) {
    showToast('这条日志没写项目归属 —— 先编辑它选一个项目，再发送给 DSH', 'error')
    return
  }
  const tegula = (window as any).tegula
  if (typeof tegula?.dispatchMessageDsh !== 'function') {
    showToast('这个版本还没有「带任务书的 DSH 派单」通道 —— 请更新方寸后再试', 'error')
    return
  }
  // 总闸（2026-11-21）：默认关 —— 日志页这个入口也必须一起置灰，
  // 不能出现"项目页发不出去、日志页却能发"的第二条路。
  if (!dispatchEnabled.value) {
    showToast(dispatchDisabledHint(), 'error')
    void refreshDispatchGate()
    return
  }
  // 冷却按项目算，与项目页共用同一个倒计时（卡 b71e7c6b：日志页此前没有这道 UI 反馈）。
  const left = dispatchCoolLeft({ id: pid })
  if (left > 0) {
    showToast(`「${pid}」还在冷却：${left} 秒后才能再派`, 'error')
    return
  }
  if (logDispatchSending[id]) {
    showToast('这条日志上一单还在发送，别连点', 'error')
    return
  }
  logDispatchSending[id] = true
  try {
    // 2026-12-14（用户：重复派单没确认）：先问主进程这条日志以前派过没有。
    // 已被接单 / 还在队列 / 回执读不到 → 过一道不受“花钱确认”偏好影响的重复确认；
    // 没有历史才走原来的费用确认（两件事不叠成两个弹窗）。
    const dup = await buildDupFacts(log)
    if (dup) {
      const goDup = await dupAsk(dup)
      if (!goDup) return
    } else {
      const go = await costAsk({
        title: `发送给 DSH：日志“${log.title || id}”`,
        detail: '会把这条日志的“下一步”+ 正文节选写成任务书，并在 DSH 里开一个新会话；DSH 会用你配置的模型继续做，可能产生真实费用。',
        confirmText: '继续（会开 DSH 会话）',
      })
      if (!go) return
    }
    // 2026-12-05（卡 `续作单上下文再精简…703cee59`）：正文规则抽到 shared ——
    // 有「下一步」时正文不进包（实测占一单 43%），只有在没有下一步时才带 ≤800 字节选。
    const msg = buildLogDispatchMessage({
      id,
      title: log.title,
      project: pid,
      agentName: log.agentName,
      taskIds: log.taskIds,
      nextSteps: log.nextSteps,
      content: log.content,
    })
    // 2026-11-24（暮雨第 1 条）：带上 logId —— 派单成功后主进程会把**这一条**日志标进行中。
    // 2026-12-02：脏工作区不再拦，直接发；allowDirty 不再需要界面确认。
    const sendLog = () => tegula.dispatchMessageDsh(pid, 'work', msg, id)
    const r: any = await sendLog()
    if (!r || r.ok === false) {
      if (r && r.disabled) {
        await refreshDispatchGate()
        showToast(String(r.error || dispatchDisabledHint()), 'error')
        return
      }
      if (r && r.cooling && Number(r.leftMs) > 0) {
        // 与项目页同一套：主进程说还要等，就把倒计时接到按钮上（不是只弹一句）
        armDispatchCooldown(pid, Number(r.leftMs))
        showToast(`还在冷却：${Math.ceil(Number(r.leftMs) / 1000)} 秒后才能再派`, 'error')
        return
      }
      if (r && (r.reason === 'daily-cap' || r.reason === 'concurrency')) {
        await refreshDispatchGate()
        showToast(String(r.error || '派单被限流拦下'), 'error')
        return
      }
      showToast(`发送失败：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    // 成功：按主进程给的冷却时长起倒计时（0 = 不冷却，就不显示）
    armDispatchCooldown(pid, Math.max(0, Number(r.cooldownMs) || 0))
    // 2026-11-24（暮雨第 1 条）：派单成功 → 这条日志自动「进行中」。
    // 界面要跟着刷一次，否则用户看到的是"派了，状态没动"，会以为没生效。
    if (r.logRunning) await loadLogs()
    void refreshDispatchGate()
    // 2026-12-02：toast 只有一条、后到的会顶掉前面的 —— 原来这里先弹“DSH 没开”
    // 再弹“日志已标进行中”，绿字把最重要的话冲掉了。现在合成一条。
    // 2026-12-05（卡 `派单反馈两处收口…9193a800`）：只留**用户此刻能行动**的三类 ——
    // 发没发出去 / DSH 会不会取 / 日志状态；`missing`（缺关联卡）是给 agent 的自检信息
    // （任务书包尾已经写了），用户在这一刻改不了，不再弹。
    const logHint = String(r.deliveryHint || '').trim()
    const logQueued = r.delivery !== 'will-consume' && r.delivery !== 'sent'
    // 2026-12-07（暮雨：「凡是涉及视觉的东西永远丑而且不自知」）：
    // 原来五件事用「；」串成一句 60+ 字的长带，用户反馈的截图里就是一条加粗长条压着顶栏。
    // 人真正需要的只有**一件**：发出去了没有 + 日志现在什么状态。其余都是次要补充。
    // 所以：主句一句话说清"发到哪 + 这条日志现在什么状态"，字数与提示降为第二行、更小更淡。
    const title = `日志「${log.title || id}」的下一步`
    const head = logQueued
      ? `已排队：${title}`
      : `已发给 DSH：${title}`
    const state = logQueued
      ? '日志等真开工再标'
      : (r.logRunning ? '日志已标「进行中」' : (r.logRunningError ? '日志没标上' : ''))
    // 第二行只放"补充事实"：多少字 / DSH 取不取 / 写前快照。
    const sub = []
    if (!logQueued && (r.chars || msg.length)) sub.push(`${r.chars || msg.length} 字`)
    if (logHint) sub.push(logHint)
    if (r.preflightSnapshot) sub.push('已做写前快照')
    const overlap = Array.isArray(r.fileOverlap) ? r.fileOverlap : []
    if (overlap.length) {
      sub.push(`注意：这些文件已有未提交改动：${overlap.slice(0, 6).join('、')}`
        + `${overlap.length > 6 ? ` 等 ${overlap.length} 个` : ''} —— 先确认分工，别一起提交`)
    }
    const first = state ? `${head} · ${state}` : head
    showToast(sub.length ? `${first}\n${sub.join(' · ')}` : first,
      logQueued ? 'info' : (overlap.length ? 'error' : 'success'))
    // 2026-12-03：排队/被取走都立刻反映到卡面（toast 会消失，卡面不会）
    await refreshPendingDispatches()
  } catch (e: any) {
    showToast('发送异常：' + (e?.message || e), 'error')
  } finally {
    logDispatchSending[id] = false
  }
}

/**
 * 复制开工简报（2026-11-16 · 治病①「没有记忆」的入口）。
 *
 * 它回答三个问题：**上次做到哪 / 这次先做什么 / 有哪些规矩别犯**。
 * 判据（卡 `最高优先级ai-施工的五种病…`）：**≤ 8KB** —— 塞得多不算本事。
 *
 * ⚠ 两件必须当场说出来，不许混在"已复制"里：
 *   ① **超预算**：>8KB 就等于又回到"塞几千 M 上下文"那条死路；
 *   ② **某格算不出**：「算不出」≠「没有」，agent 拿它当"这项目没活"就糟了。
 */
async function copyBrief(p: any): Promise<void> {
  if (!p?.id) return
  try {
    const r: any = await (window as any).tegula.brief(p.id)
    if (!r || r.ok === false) {
      showToast(`生不成开工简报：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    const md = String(r.markdown || '')
    const ok = await copyWithToast(md, `已复制“${p.name || p.id}”的开工简报（${r.bytes || md.length} 字节）`)
    if (!ok) return
    if (r.overBudget) {
      showToast(`这份简报 ${r.bytes} 字节，超了 ${r.budget} 上限 —— 塞得多不算本事`, 'error')
    }
    // 「算不出」的格单独报：那不是"没有活"，是缺数据
    const missing = md.split('\n')
      .filter((l: string) => l.includes('算不出'))
      .map((l: string) => l.trim().replace(/^-\s*/, '').slice(0, 60))
    if (missing.length) {
      showToast(`简报里有 ${missing.length} 格算不出：${missing[0]} —— 别拿空白当结论`, 'error')
    }
  } catch (e: any) {
    showToast('生成异常：' + (e?.message || e), 'error')
  }
}

/**
 * 打开任务的 markdown 文件（系统默认程序）。
 * 后端 `openFile` 通道一直都在，只是没有入口 —— 同 openReview 那一类。
 * 2026-11-05：主进程侧改成「绝对路径 / 数据根 / 项目仓库跟」三级解析 + 可执行文件只定位，
 * 所以这里要把 `needsReveal` 说明白，不能只吐一句“打开失败”。
 */
async function openTaskFile(t: any): Promise<void> {
  const p = t?.path
  if (!p) {
    showToast('拿不到这个任务的文件路径', 'error')
    return
  }
  try {
    const r: any = await window.tegula.openFile(p)
    if (r && r.ok === false) {
      showToast(r.needsReveal ? `${r.error}（已在文件夹中定位）` : '打开失败：' + (r.error || ''), 'error')
    }
  } catch (e: any) {
    showToast('打开失败：' + (e?.message || e), 'error')
  }
}

/**
 * 正文里的链接点击（2026-11-05 暮雨第 10 条）。
 *
 * 现场原话：“依然打不开日志里的文件（蓝色链接），点开方寸直接白屏永久卡死，必须大退。”
 * 根因在渲染层：`.markdown` 是 `v-html` 出来的 `<a href>`，**点它 = 让整个窗口导航到那个地址**。
 * 相对路径会落到 file:// 的一张白纸、https 会把方寸整个换掉 —— 两种都是白屏，而且
 * Vue 应用已经不在这个文档里了，连“返回”都没得按。
 *
 * 这里统一接管（主进程另有 will-navigate 兜底，防漏网）：
 *   · http(s) → 交给系统默认浏览器；
 *   · 其它（相对/绝对路径、file://）→ 交给主进程解析并打开；
 *   · 打不开**必须明说**，静默等于让用户以为链接是坏的。
 * ⚠ `preventDefault()` 一定要在 await 之前 —— 晚一步窗口就已经开始导航了。
 */
async function onAppClick(e: MouseEvent): Promise<void> {
  const el = e.target as HTMLElement | null
  const a = (el?.closest ? el.closest('a') : null) as HTMLAnchorElement | null
  if (!a) return
  // 只接管“正文/预览”这类只读容器：卡片、工具栏里的 a 不动
  if (!a.closest('.markdown, .body-text')) return
  e.preventDefault()
  e.stopPropagation()
  const raw = String(a.getAttribute('href') || '').trim()
  if (!raw || raw.startsWith('#')) return
  if (/^https?:\/\//i.test(raw)) {
    try {
      const r: any = await window.tegula.launchpadOpenUrl(raw)
      if (r && r.ok === false) showToast('打开链接失败：' + (r.message || ''), 'error')
    } catch (err: any) {
      showToast('打开链接失败：' + (err?.message || err), 'error')
    }
    return
  }
  try {
    const r: any = await window.tegula.openFile(raw)
    if (r && r.ok === false) {
      showToast(r.needsReveal ? `${r.error}（已在文件夹中定位）` : String(r.error || '打开失败'), 'error')
    }
  } catch (err: any) {
    showToast('打开失败：' + (err?.message || err), 'error')
  }
}

// ── 任务卡右键菜单（2026-10-14 第 ④ 步第二单：改成组件）─────────────────
// 用户反馈“方寸内右键没什么用”→ 卡上放高频操作，省得先点开详情面板再翻按钮。
// 菜单本体（含渲染与浮层行为）已搬进 `components/TaskCardMenu.vue`（reka-ui ContextMenu）；
// 这里只留"点了哪一项 → 调哪个动作"的映射 —— 动作都在本文件里，组件不该知道怎么改数据。
// ⚠ 组件通过 `@pick` 回一个 `{ task, action }`（**不是** `@pick="(a) => f(t, a)"`：
//   模板里写箭头函数会让 `check-template-bindings` 把参数当成"未声明的标识符"。
//   回一个对象 = 组件知道"哪张卡"，App 只需要知道"哪件事"。
function onCardMenuPick(p: { task: Task; action: string }): void {
  const t = p.task
  switch (p.action) {
    case 'view': void openCard(t); break
    case 'edit': void openEdit(t); break
    case 'review': void openReview(t); break
    case 'assignTime': void openCalAssignTask(t); break
    case 'copyId': void copyTaskId(t); break
    case 'copyTitle': void copyTaskTitle(t); break
    case 'copyDispatch': void copyTaskAsDispatch(t); break
    case 'archive': void archiveTask(t); break
    case 'delete': void deleteTaskById(t); break
    default:
      // 菜单里没有的项：不静默 —— 打出来，免得将来加了菜单项忘了接动作
      showToast(`右键菜单动作未接线：${p.action}`, 'error')
  }
}

async function copyTaskId(t: Task) {
  await copyWithToast(t.id, '已复制 ID：' + t.id)
}

async function copyTaskTitle(t: Task) {
  await copyWithToast(t.title || t.id, '已复制标题')
}

/**
 * 弹药库（卡 031）：把这张卡拼成一份“派工单”文本并复制。
 *
 * 三段拼接，**零智能**：卡内容原文照贴 + 六字段骨架（已知的填上、判据留空）+ 纪律段。
 * 只复制，不派发 —— 派发永远留人手。模板在 `shared/arsenal.ts`（卡片模板文本，不进 JSON）。
 */
/**
 * 派工单正文 + 澄清闸（2026-12-06 抽出来）。
 *
 * 为什么抽：以前只有「复制为派工单」一条路，闸与拼装都长在它里面；
 * 阻塞页要加一个**真的送出去**的「派单」按钮，如果照抄一份，就变成两份澄清闸 ——
 * 迟早一边拦一边放。现在两条路共用这一个函数，闸只有一份。
 */
async function buildTaskDispatch(t: Task): Promise<
  { ok: true; text: string; clarify: string } | { ok: false; error: string }
> {
  if (isFrozenTask(t)) return { ok: false, error: '这张卡已冻结（标签 冻结）—— 先解冻（去掉标签）再派' }
  const key = normProject((t as any).project)
  const proj: any = (projects.value as any[]).find((p) => p && p.id === key)
  // 2026-11-09（S3=B）：派工单也在澄清闸里。卡上没写 `澄清: <卷>` = 不许派；
  // 写了也要真过闸（卷存在 / 已批准 / 没未答活题 / 题库没有待答旧题）。
  // 2026-11-11：认卷的三种写法收进 `shared/clarify.ts` —— 主进程与界面同一个函数。
  const clarify = clarifyOf({ fm: (t as any).fm, body: (t as any).body })
  if (!clarify) return { ok: false, error: '这张卡没有附澄清问卷（卡上要写 澄清: <卷名>）—— 没问过就派 = 把猜测当执行' }
  const ctx: any = await (window as any).tegula.questionnaireDispatchContext(clarify, key)
  if (!ctx || !ctx.gate || ctx.gate.ok === false) {
    return { ok: false, error: `澄清问卷「${clarify}」没通过检查：${ctx?.gate?.error || '未知原因'}` }
  }
  const acceptance = String((t as any).fm?.验收判据 || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const built = buildDispatchResult({
    id: t.id,
    title: t.title,
    body: (t as any).body || '',
    status: t.status,
    path: (t as any).path || '',
    priority: (t as any).priority || '',
    tags: Array.isArray((t as any).tags) ? (t as any).tags : [],
    // 2026-11-15：设计类卡要带前端施工纪律 R1–R5（与 CLI 任务书同一套认法：
    // 只看 type 与标签，不猜标题）。少传这一个字段 = 派工单永远不给纪律。
    type: String((t as any).fm?.type || (t as any).type || ''),
    projectRoot: proj?.repo || '',
    projectName: proj?.name || key || '',
    acceptance,
    clarify,
    rulings: Array.isArray(ctx.rulings) ? ctx.rulings : [],
    strict: true,
  })
  if (!built.ok || !built.text) return { ok: false, error: built.error || '派工单没成型' }
  return { ok: true, text: built.text, clarify }
}

/**
 * 把某张任务卡**真的派出去**（2026-12-06 · 阻塞页「在等谁」行上的那个按钮）。
 *
 * 走的仍是 `dispatchToDsh` 那一条：总闸（默认关）/ 冷却 / 在途 / 日上限 / 花钱确认 /
 * 写前快照 / 交付口径（DSH 没开就说"排队等打开"，不说"已发送"）—— 一条都不另写。
 * 与「复制为派工单」的区别只有最后一步：这里发出去，那边只复制文本。
 */
async function dispatchTaskToDsh(id: string): Promise<void> {
  const t = (tasks.value as Task[]).find((x) => x.id === id)
  if (!t) { showToast(`找不到这张卡（${id}）—— 可能已归档或删了，没派`, 'error'); return }
  const key = normProject((t as any).project)
  if (!key) { showToast('这张卡没写项目 —— 派单要落到某个项目的仓库里，先补项目再派', 'error'); return }
  try {
    const built = await buildTaskDispatch(t)
    if (!built.ok) { showToast('不许派：' + built.error, 'error'); return }
    await dispatchToDsh({ id: key, name: projectNameOf(key) || key }, 'work', built.text)
  } catch (e: any) {
    showToast('拼派工单失败：' + (e?.message || e), 'error')
  }
}

/**
 * 深入拷问（2026-12-21 · 拷问第二刀 · 已批准问卷 Q2=A）。
 *
 * 只有用户点了详情里的“深入拷问”才走这里：用现有派单管子开一个**单独 DSH 会话**，
 * 仍过总闸/冷却/费用确认（dispatchToDsh 里那一套）；未点不自动起会话、不发提示词。
 * 会话由插件绑定为 interrogator（只读、二次意见），不能改卡/改状态/改文件。
 */
async function startDeepInterrogation(t: any): Promise<void> {
  const key = normProject(t?.project)
  if (!key) {
    showToast('这张卡没写项目 —— 深入拷问要落到某个项目的仓库里，先补项目', 'error')
    return
  }
  let message = ''
  try {
    message = buildDeepInterrogationPrompt({
      id: String(t?.id || ''),
      title: String(t?.title || ''),
      status: String(t?.status || ''),
      project: t?.project,
      body: String(t?.body || ''),
      resultLog: String(t?.resultLog || t?.result_log || t?.fm?.result_log || ''),
    })
  } catch (e: any) {
    showToast('拼深入拷问任务书失败：' + (e?.message || e), 'error')
    return
  }
  await dispatchToDsh({ id: key, name: projectNameOf(key) || key }, 'work', message)
}

async function copyTaskAsDispatch(t: Task): Promise<void> {
  try {
    const built = await buildTaskDispatch(t)
    if (!built.ok) { showToast('不许派：' + built.error, 'error'); return }
    const text = built.text
    // 留痕：日志里能查到“点了哪条、复制了多长”（渲染层 console 会转发进应用日志）
    const st = arsenalStatus({ status: t.status, path: (t as any).path || '' })
    console.warn('[renderer:copy] arsenal dispatch id=' + t.id + ' state=' + st + ' len=' + text.length)
    await copyWithToast(text, `已复制为派工单（弹药库状态：${st}）—— 澄清卷：${built.clarify}`)
  } catch (e: any) {
    showToast('拼派工单失败：' + (e?.message || e), 'error')
  }
}

function deleteTaskById(t: Task) {
  deleteTask(t.id)
}

async function copyTaskClick(id: string) {
  if (!await askConfirm('复制此任务？')) return
  const result = await window.tegula.copyTask(id)
  if (result.ok) {
    showToast('已复制', 'success')
    loadAll()
  } else {
    showToast('复制失败', 'error')
  }
}

// ── Todos ─────────────────────────────────────────────────────────

// ── Policies（项目方针 / 项目章程）────────────────────────────────────
// 2026-09-25 第 7 条：登记 13 个项目里只有 1 个有方针卡 —— 用户看不到"谁缺"，也没法批量补。
// 这里区分三态：**已填**（有内容）/ **骨架**（文件在但内容空）/ **缺失**（连文件都没有）。
const policyMap = ref<Record<string, boolean>>({})
/** 文件是否存在（可能只是空骨架） */
const policyExistsMap = ref<Record<string, boolean>>({})
const policyEdit_ = ref<any>(null)

// 029：结构地图缺口（方针卡已填但没“结构地图”节）—— 与章程缺口同一机制。
const policyMapHasStructure = ref<Record<string, boolean>>({})
/** 每张卡结构地图里的“最后核实”日期（YYYY-MM-DD），没写就是空串 */
const policyVerifiedMap = ref<Record<string, string>>({})
/** 结构漂移判定（主进程算）：project → { stale, reason } */
const policyDriftMap = ref<Record<string, { stale: boolean; reason: string }>>({})

const charterStats = computed(() => {
  const total = projects.value.length
  let filled = 0, skeleton = 0, missing = 0, mapMissing = 0, mapReady = 0
  for (const p of projects.value) {
    if (policyMap.value[p.id]) filled++
    else if (policyExistsMap.value[p.id]) skeleton++
    else missing++
    // 空骨架必然也没有结构地图（同一个缺口），所以只对“已填”的项目算地图缺口
    if (policyMap.value[p.id] && !policyMapHasStructure.value[p.id]) mapMissing++
    if (policyMap.value[p.id] && policyMapHasStructure.value[p.id]) mapReady++
  }
  return { total, filled, skeleton, missing, mapMissing, mapReady }
})

/** 从结构地图正文里抠出“最后核实：YYYY-MM-DD” */
function extractVerified(text: string): string {
  const m = /最后核实[：:]\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/.exec(String(text || ''))
  return m ? m[1] : ''
}

/**
 * 这个项目有几张「结构地图更新」提议卡在等签字（2026-11-08）。
 *
 * 暮雨原话“结构地图……没有任何按钮”。现在 AI 只能**提议**（`smap_propose` 落待审批卡），
 * 但提议如果只躺在看板里，他翻到才发现 —— 所以结构地图面板必须自己说出来“有几张在等你”。
 * 判据：状态=待审批 + tags 含「结构地图」+ 项目归一到这个项目（项目字段可能是数组）。
 */
function pendingMapProposals(pid: string): Task[] {
  return tasks.value.filter(t => {
    if (String(t.status || '') !== '待审批') return false
    if (!Array.isArray(t.tags) || t.tags.indexOf('结构地图') < 0) return false
    return normProject(t.project) === pid
  })
}

/** 从结构地图面板直接跳到那张提议卡（不新开页、不复制视图） */
function openMapProposal(pid: string): void {
  const t = pendingMapProposals(pid)[0]
  if (!t) { showToast('这张提议卡可能刚被别处改过', 'error'); return }
  smapOpen.value = false
  void openTaskById(t.id)
}

async function loadPolicyMap() {
  const filled: Record<string, boolean> = {}
  const exists: Record<string, boolean> = {}
  const hasMap: Record<string, boolean> = {}
  const verified: Record<string, string> = {}
  const driftRows: Array<{ project: string; repo: string; since: string }> = []
  for (const p of projects.value) {
    try {
      const r: any = await window.tegula.policyGet(p.id)
      const pol = r && r.policy ? r.policy : null
      exists[p.id] = !!pol
      filled[p.id] = !!(pol && (pol.mission || pol.goal || pol.scenario || pol.boundary))
      const mapText = String((pol && pol.structureMap) || '')
      // 只有**真填过**才算有内容。
      // ⚠ 2026-11-18 修正：原来只认 `（待填` 那种骨架 —— 但 11-16 有一次批量保存给
      //   13 份「- 模块清单：待填」的空壳**盖上了当天的日期章**，于是这个正则失灵：
      //   界面上 13 个空项目显示成"结构地图已核实"，而 MCP 侧照样判它们缺。
      //   现在与主进程（`mcp/tools.ts` 的 `模块清单：待填`）**同一口径**：
      //   只要模块清单/主数据流还是"待填"或空冒号，就不算有内容。
      hasMap[p.id] = !!mapText.trim()
        && !/最后核实[：:]\s*（待填/.test(mapText)
        && !/-\s*模块清单[：:]\s*(待填)?\s*$/m.test(mapText)
        && !/-\s*主数据流[：:]\s*(待填)?\s*$/m.test(mapText)
      verified[p.id] = extractVerified(mapText)
      // 有日期的项目才值得算“结构大改”（没日期的已经是 stale，不必再问 git）
      if (verified[p.id]) driftRows.push({ project: p.id, repo: String((p as any).repo || ''), since: verified[p.id] })
    } catch { exists[p.id] = false; filled[p.id] = false; hasMap[p.id] = false; verified[p.id] = '' }
  }
  policyMap.value = filled
  policyExistsMap.value = exists
  policyMapHasStructure.value = hasMap
  policyVerifiedMap.value = verified
  // 「结构大改就过期」的判定在主进程（要 spawn git，渲染层不能干这个）。
  // 异步回填 + 主进程 10 分钟缓存：面板先出，理由到了再补一行。
  if (driftRows.length) {
    void Promise.resolve((window as any).tegula.policyDriftAll(driftRows)).then((r: any) => {
      const m: Record<string, { stale: boolean; reason: string }> = {}
      for (const row of (r && r.rows) || []) {
        if (row && row.project) m[row.project] = { stale: !!row.stale, reason: String(row.reason || '') }
      }
      policyDriftMap.value = m
    }).catch(() => { /* 算不出来就当没有；面板不因此报错 */ })
  } else {
    policyDriftMap.value = {}
  }
}

// ── 结构地图一览（029 的入口）──────────────────────────────────────────
const smapOpen = ref(false)

/** 一览行：**缺的排前面**（那才是要动的），同组按项目登记顺序 */
const smapRows = computed(() => {
  const rows = projects.value.map(p => ({
    id: p.id,
    name: p.name || p.id,
    hasPolicy: !!policyExistsMap.value[p.id],
    has: !!policyMapHasStructure.value[p.id],
    verified: policyVerifiedMap.value[p.id] || '',
    // 有几张提议卡在等他签字（2026-11-08）—— 面板必须自己说出来，不能只躺在看板里
    pending: pendingMapProposals(p.id).length,
    // 结构大改（新增/删掉模块目录）也会让地图失效 —— 理由要在行里说出来
    staleReason: policyDriftMap.value[p.id] && policyDriftMap.value[p.id].stale ? policyDriftMap.value[p.id].reason : '',
  }))
  // 有待签字的排最前（那才是要动的），其次缺地图的，最后齐全的
  return [
    ...rows.filter(r => r.pending > 0),
    ...rows.filter(r => r.pending === 0 && !r.has),
    ...rows.filter(r => r.pending === 0 && r.has),
  ]
})

async function openStructMap() {
  smapOpen.value = true
  await loadPolicyMap()   // 打开前刷一次，日期不会过期
}

async function openPolicyFromSmap(projectId: string) {
  smapOpen.value = false
  await openPolicyEdit(projectId)
}

/**
 * 把“最后核实”那行改成今天（029 的核心纪律：地图必须有人签日期）。
 * 没有这一行就补在最前面 —— 手改日期最容易忘，给一个按钮。
 */
/** 项目方针编辑弹窗控制器（后三刀第一刀「浮层」）：getter 返回对象本身，v-model 才能写回它的属性 */
const policyCtl = reactive({
  get policyEdit_() { return policyEdit_.value },
  closePolicyEditor,
  stampStructureMap,
  savePolicyEdit,
})

function stampStructureMap() {
  const e = policyEdit_.value
  if (!e) return
  const today = new Date()
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const line = `> 最后核实：${iso}`
  const cur = String(e.structureMap || '')
  e.structureMap = /最后核实[：:]/.test(cur)
    ? cur.replace(/^([ \t]*>[ \t]*最后核实[：:])[^\n]*/m, line)
    : (cur.trim() ? `${line}\n${cur}` : `${line}\n- 模块清单：\n- 主数据流：`)
  showToast(`已标记最后核实 ${iso}（记得点保存）`, 'success')
}

/** 一键为“连文件都没有”的项目建立章程骨架（四个小节留空，等用户填；空骨架对 agent 等同未立） */
async function fillMissingCharters() {
  const targets = projects.value.filter(p => !policyMap.value[p.id] && !policyExistsMap.value[p.id])
  if (!targets.length) { showToast('所有项目都已有章程文件了', 'info'); return }
  let done = 0
  for (const p of targets) {
    try {
      const r: any = await window.tegula.policySave({
        projectId: p.id, mission: '', goal: '', scenario: '', boundary: '',
      })
      if (r && r.ok) done++
    } catch { /* 单个失败不中断其它项目 */ }
  }
  showToast(`已为 ${done} 个项目建立章程骨架（内容待填）`, done ? 'success' : 'error')
  await loadPolicyMap()
}

async function openPolicyEdit(projectId: string) {
  const proj = projects.value.find(p => p.id === projectId)
  let mission = '', goal = '', scenario = '', boundary = '', structureMap = '', coreVerdict = '', projectFacts = ''
  try {
    const r = await window.tegula.policyGet(projectId)
    // 029：结构地图一并读进来 —— 此前只读四字段，界面上**根本看不到**结构地图（用户“找不到在哪里”）
    // 2026-11-12：核心判词同理 —— 不读进来，弹窗每次打开都是空框，
    //   人以为自己没写过（或者以为写了没保存）。读不全就是静默丢。
    // 2026-11-25：项目事实同理（用户：「没有项目事实这一段，这本身又是一个缺陷」）。
    if (r.ok && r.policy) ({ mission, goal, scenario, boundary, structureMap, coreVerdict, projectFacts } = r.policy)
  } catch { /* 未立则空表单 */ }
  policyEdit_.value = {
    id: projectId, name: proj?.name || projectId, mission, goal, scenario, boundary,
    structureMap: structureMap || '',
    projectFacts: projectFacts || '',
    // 骨架提示不算判词：判定收在 shared/coreVerdict#isUnjudged（此前这里自己写了一正则，
    // 与 planDraftInput.ts 那份重复）
    coreVerdict: isUnjudged(coreVerdict) ? '' : (coreVerdict || ''),
  }
  policyGuard.open(policyEdit_.value)
}

/**
 * 「从 README 取一句」填进使命框（2026-11-14 · 长 Loop P1-2）。
 *
 * 只**填输入框**，不保存 —— 使命是用户对项目的定义，不是仓库的。
 * 取到的原文一并显示在下面（`__missionSource`），让人能核"它有没有被改写"。
 *
 * ⚠ 字段名带 `__`：它只是**这张表单的临时态**，不进方针卡。
 *   `savePolicyEdit` 按字段名逐个发，不会把 `__` 开头的带出去。
 */
async function draftMissionNow() {
  const e = policyEdit_.value
  if (!e) return
  try {
    const r: any = await (window.tegula as any).policyMissionDraft(e.id)
    if (!r || !r.ok) { showToast('读不到 README：' + ((r && r.error) || '未知原因')); return }
    const d = r.draft || {}
    if (!d.draft) {
      // 抽不出来就**如实说为什么**，不许静默什么都不干（那会让人以为按钮坏了）
      showToast(d.reason || '这个仓库里没有能当使命的句子')
      return
    }
    e.mission = d.draft
    e.__missionSource = d.sourceText || ''
    e.__missionSourceFile = d.sourceFile || ''
    if (d.reason) showToast(d.reason)
  } catch (err: any) {
    showToast('起草失败：' + String((err && err.message) || err))
  }
}

async function savePolicyEdit() {
  const e = policyEdit_.value
  if (!e) return
  try {
    // 029：结构地图必须一起发 —— 不传 = 主进程沿用文件里已有的（安全），
    // 但用户在这张表单里改的内容也就丢了。所以要显式带上。
    // 2026-11-12：核心判词同理。**而且这里传 '' 是故意的** ——
    //   人点「未判（清空）」时要把判词真的清掉；传 undefined 会被主进程当成"没传"而沿用旧值，
    //   于是判词永远撤不掉（这个 bug 实测踩到过，见 e2e-core-verdict）。
    const r = await window.tegula.policySave({
      projectId: e.id, mission: e.mission, goal: e.goal, scenario: e.scenario,
      boundary: e.boundary, structureMap: e.structureMap,
      coreVerdict: String(e.coreVerdict ?? ''),
      // 2026-11-25：项目事实必须一起发。传 '' = 人把这一节清空了（主进程会整节不写），
      //   传 undefined = 沿用旧值 —— 所以这里**永远传字符串**，否则"清空"这个动作做不到。
      projectFacts: String(e.projectFacts ?? ''),
    })
    if (r.ok) {
      showToast('方针卡已保存', 'success')
      policyEdit_.value = null
      loadPolicyMap()
    } else {
      showToast('保存失败：' + (r.error || '未知错误'), 'error')
    }
  } catch (err: any) {
    showToast('保存失败：' + (err.message || err), 'error')
  }
}

async function copyPolicyText(projectId: string) {
  try {
    const r = await window.tegula.policyText(projectId)
    if (r.ok) {
      await copyWithToast(r.text, '方针已复制，可直接粘给 agent')
    } else {
      showToast(r.error || '复制失败', 'error')
    }
  } catch (err: any) {
    showToast('复制失败：' + (err.message || err), 'error')
  }
}

// ── Calendar view ──────────────────────────────────────────────────────
// 2026-09-21 从老版 board.html 移植；2026-09-22 重做（用户第 6 条）。原文四条抱怨：
//   ① “连一个指派时间或时间段的按钮都没有” —— 只能拖已排期任务改截止，没有任何指派入口
//   ② “未能和看板上的任务或待办真正联动”   —— 旧实现只读 filteredTasks，完全不看待办
//   ③ “貌似根本不支持跨月”                —— 非本月的任务全被丢进“未安排（…本月之外）”
//   ④ “时间或时间段”                      —— 只有单日 deadline，没有区间概念
// 现在：start + deadline 组成时间段（跨天画成连续色带）；待办按 due 上日历；
//       任务卡右键 / 任务详情 / 待办项 / 未安排条目四处都有“指派时间”；
//       未安排拆成“无日期”与“其它月份（可一键跳转）”，跨月不再是一锅粥。
// 日历：状态与算法在 composables/useCalendar.ts（第 3 块），模板在 views/CalendarView.vue（第 4 块）。
// 这个文件里只剩两件父组件的活儿：**“指派时间”弹窗**（模板在本文件）与**拖拽落盘**
// （要 IPC + toast + 重新加载）。CAL_DOW 跟着进组件了（只有日历用）。
// ⚠ taskStart/taskDue 在这里再定义一份小的：弹窗要按同一套字段回退（t.start ?? t.fm.start）
//   读时间。各写一套的话，日历画出来的时间和弹窗里显示的时间迟早对不上。
const taskStart = (t: any): Date | null => parseCalDate(t?.start ?? t?.fm?.start)
const taskDue = (t: any): Date | null => parseCalDate(t?.deadline ?? t?.fm?.deadline)

// ── 指派时间（模态：开始 + 截止 / 待办只有到期日）──────────────────────
const calAssign_ = ref<{
  id: string; title: string; isTodo: boolean; start: string; end: string
} | null>(null)

/** 指派时间弹窗控制器（后三刀第一刀「浮层」）：calAssign_ 是 ref，getter 返回 .value，v-model 才写得进属性 */
const calCtl = reactive({
  get calAssign_() { return calAssign_.value },
  set calAssign_(v: any) { calAssign_.value = v },
  calQuickSet, calClearDates, saveCalAssign,
})

function openCalAssignTask(t: any) {
  const s = taskStart(t), e = taskDue(t)
  calAssign_.value = {
    id: t.id, title: t.title || t.id, isTodo: false,
    start: s ? calISO(s) : '',
    end: e ? calISO(e) : '',
  }
}

function openCalAssignTodo(id: string) {
  const td = todos.value.find(x => x.id === id)
  if (!td) return
  const d = parseCalDate(td.due)
  calAssign_.value = {
    id: td.id, title: td.title, isTodo: true, start: '',
    end: d ? calISO(d) : '',
  }
}

function calQuickSet(days: number) {
  const a = calAssign_.value
  if (!a) return
  const target = calISO(addDays(new Date(), days))
  if (a.isTodo) { a.end = target; return }
  if (!a.start) { a.end = target } else { a.end = target; if (a.start > a.end) a.start = a.end }
}

function calClearDates() {
  const a = calAssign_.value
  if (!a) return
  a.start = ''
  a.end = ''
}

async function saveCalAssign() {
  const a = calAssign_.value
  if (!a) return
  if (a.start && a.end && a.end < a.start) {
    showToast('截止不能早于开始', 'error')
    return
  }
  try {
    if (a.isTodo) {
      const r: any = await window.tegula.todosUpdate(a.id, { due: a.end || '' })
      if (!r || r.ok === false) { showToast('指派失败：' + (r?.error || '未知原因'), 'error'); return }
      showToast(a.end ? `待办到期日已设为 ${a.end}` : '已清除待办到期日', 'success')
      await loadTodos()
    } else {
      const r: any = await window.tegula.editTask(a.id, { start: a.start, deadline: a.end })
      if (!r || r.ok === false) { showToast('指派失败：' + (r?.error || '未知原因'), 'error'); return }
      const label = a.start && a.end ? `${a.start} 至 ${a.end}` : (a.end || a.start || '已清除')
      showToast(`时间已设为 ${label}`, 'success')
      loadAll()
    }
    calAssign_.value = null
  } catch (e: any) {
    showToast('指派失败：' + (e?.message || e), 'error')
  }
}

// ── 日历的两个副作用入口（组件 emit 过来，落盘/开窗留在本文件）─────────────
// 组件只负责"显示 + 收集意图"：点条目 / 拖拽都只 emit 一个 id 加一个目标日期，
// 真正要 window.tegula + toast + loadTodos/loadLogs 的部分全在这里。

/**
 * 全局搜索结果点击（2026-12-11）：跳到原页并打开那一条。
 * 卡 → 卡详情；日志 → 日志编辑框；记忆 / 决策 → 切到那一页并说清怎么定位。
 * 找不到就明说（可能已归档），不假装打开成功。
 */
async function onGlobalHit(hit: any): Promise<void> {
  gsOpen.value = false
  const id = String(hit?.id || '')
  if (!id) return
  const kind = String(hit?.kind || '')
  if (kind === 'task') {
    await openTaskById(id)
    return
  }
  if (kind === 'log') {
    if (curView.value !== 'logs') switchView('logs')
    if (!logs.value.some((l: any) => l.id === id)) {
      try { await loadLogs() } catch { /* 读不到就按下面的“明说”处理 */ }
    }
    const log = logs.value.find((l: any) => l.id === id)
    if (log) openLog(log)
    else showToast('这条日志没在当前列表里（可能已归档）；到日志页搜 ' + id + ' 能找到', 'info')
    return
  }
  if (kind === 'memory') {
    switchView('memory')
    showToast('已切到记忆页：在页内搜 ' + id + ' 就是这一条', 'info')
    return
  }
  switchView('decisions')
  showToast('已切到决策页：在页内搜 ' + id + ' 就是这一条', 'info')
}

/** 点日历上的日志条目 → 打开日志编辑框（组件只 emit id，openLog 要整个 log 对象） */
function openLogById(id: string): void {
  const log = logs.value.find((l: any) => l.id === id)
  if (log) openLog(log)
}

/**
 * 拖拽落盘（2026-10-23 从 onCalDrop 改过来：日期在组件里算完了，这里只负责写盘）。
 * ⚠ 找任务用 `filteredTasks` 而不是日历那份 `calActiveTasks` —— 后者已经进 composable，
 *   而这里只需要读 start/deadline，筛选后的集合足够（日历本来也只显示这些）。
 */
async function doCalReschedule(p: { id: string; kind: 'task' | 'todo' | 'log'; date: string }): Promise<void> {
  const { id, kind, date: target } = p
  if (!id || !target) return
  try {
    if (kind === 'todo') {
      // 2026-12-19 用户：“改期必须要能撤回”——改期成功后挂全站撤销条，写回改期前的值
      const prev = (todos.value as any[]).find((x: any) => x.id === id) || null
      const prevDue = prev ? String(prev.due || '') : ''
      const r: any = await window.tegula.todosUpdate(id, { due: target })
      if (!r || r.ok === false) { showToast('改期失败：' + (r?.error || '未知原因'), 'error'); return }
      showToast(`待办到期日已改为 ${target}`, 'success')
      offerUndo(`已改期“${(prev && prev.title) || id}”到 ${target}`, async () => {
        const back: any = await window.tegula.todosUpdate(id, { due: prevDue })
        if (!back || back.ok === false) throw new Error(back?.error || '写回失败')
        await loadTodos()
        showToast('已撤回改期', 'success')
      })
      await loadTodos()
      return
    }
    // 2026-09-23（用户第 3 条）：日志拖拽改期
    if (kind === 'log') {
      const prevLog = (logs.value as any[]).find((x: any) => x.id === id) || null
      const prevDate = prevLog ? String(prevLog.logDate || '') : ''
      const r: any = await window.tegula.logsUpdate(id, { logDate: target })
      if (r && r.ok === false) { showToast('改期失败：' + (r?.error || '未知原因'), 'error'); return }
      showToast(`日志日期已改为 ${target}`, 'success')
      offerUndo(`已改期日志“${(prevLog && prevLog.title) || id}”到 ${target}`, async () => {
        const back: any = await window.tegula.logsUpdate(id, { logDate: prevDate })
        if (back && back.ok === false) throw new Error(back?.error || '写回失败')
        await loadLogs()
        showToast('已撤回改期', 'success')
      })
      await loadLogs()
      return
    }
    const t = filteredTasks.value.find((x: any) => x.id === id)
    const s = t ? taskStart(t) : null
    const ed = t ? taskDue(t) : null
    // 撤销写回用“改期前的原始字符串”（没有就空串 = 清掉该字段）
    const prevStart = t ? String(t.start ?? t.fm?.start ?? '') : ''
    const prevDeadline = t ? String(t.deadline ?? t.fm?.deadline ?? '') : ''
    let patch: Record<string, string>
    let msg: string
    let label: string
    if (s && ed) {
      // 时间段整体平移：保持长度，把“开始”落到目标日（算术在 calendar.ts，可单测）
      const shifted = shiftRange(calISO(s), calISO(ed), target)
      patch = { start: shifted.start, deadline: shifted.end }
      msg = `时间段已移到 ${shifted.start} 至 ${shifted.end}`
      label = `已改期“${(t && t.title) || id}”到 ${shifted.start} 至 ${shifted.end}`
    } else {
      patch = { deadline: target }
      msg = `截止已改为 ${target}`
      label = `已改期“${(t && t.title) || id}”到 ${target}`
    }
    const r: any = await window.tegula.editTask(id, patch)
    if (r && r.ok) {
      showToast(msg, 'success')
      offerUndo(label, async () => {
        const back: any = await window.tegula.editTask(id, { start: prevStart, deadline: prevDeadline })
        if (!back?.ok) throw new Error(back?.error || '写回失败')
        await loadAll()
        showToast('已撤回改期', 'success')
      })
      loadAll()
    } else {
      showToast('改期失败：' + (r?.error || '未知原因'), 'error')
    }
  } catch (err: any) {
    showToast('改期失败：' + (err?.message || err), 'error')
  }
}

// ── 想法（2026-12-23 重做 · 按用户签收的筹划 sh-20261222-5veoec）──────────
// 状态与动作的真相在主进程 services/ideas.ts：刚记下 / 筹划中 / 有稿待签收 / 已签收 / 丢弃。
// 筹划在 DSH 面板做；出稿自动回写这条想法；签收只签这条，不自动立项 / 建卡 / 派活。
const ideas = ref<any[]>([])
const ideaDraft = ref('')
const ideaBusy = ref(false)
const ideaProject = ref('')
const ideaEditId = ref('')
const ideaEditText = ref('')
const ideaEditBusy = ref(false)
const ideaFilter = ref('')
const ideaOpenId = ref('')
const ideaShape = ref<any>(null)
const ideaDetailBusy = ref(false)
const ideaDetailError = ref('')
const projectOptions = computed(() => projectStats.value.map((p: any) => ({ id: p.id, name: p.name || p.id })))
const IDEA_FILTERS = ['刚记下', '筹划中', '有稿待签收', '已签收', '丢弃']
const IDEA_SHAPE_LABEL: Record<string, string> = {
  draft: '还没发起', talking: '已发起（在 DSH 里问）', ready: '出稿待签收',
  signed: '已签收', project: '已立项', dispatched: '已派单',
  accepted: '已验收', rejected: '已判否',
}

const ideaFilterOptions = computed(() => {
  const counts: Record<string, number> = {}
  for (const i of ideas.value) counts[i.status] = (counts[i.status] || 0) + 1
  return [
    { value: '', label: '全部', count: ideas.value.length },
    ...IDEA_FILTERS.map((s) => ({ value: s, label: s, count: counts[s] || 0 })),
  ]
})
const ideasShown = computed(() => (ideaFilter.value
  ? ideas.value.filter((i) => i.status === ideaFilter.value)
  : ideas.value))

const ideaShapeView = computed(() => {
  const r = ideaShape.value
  if (!r) return null
  const answered = (Array.isArray(r.rounds) ? r.rounds : [])
    .filter((x: any) => x && x.answer && x.answer.kind).length
  const doc = r.doc || null
  return {
    ...r,
    roundsAnswered: answered,
    statusLabel: IDEA_SHAPE_LABEL[String(r.status || '')] || String(r.status || ''),
    docSections: doc
      ? SHAPE_DOC_SECTIONS.map((s: any) => ({ title: s.title, body: String(doc[s.key] || '').trim() }))
      : [],
    openItems: Array.isArray(r.open) ? r.open : [],
  }
})
const ideaShapeReady = computed(() => !!(ideaShape.value && ideaShape.value.doc && ideaShape.value.sheet))

/** 状态 → CSS 后缀（不许在模板里现编映射） */
function ideaStatusKey(s: string): string {
  return ({ 筹划中: 'plan', 有稿待签收: 'ready', 已签收: 'done', 丢弃: 'drop' } as Record<string, string>)[s] || 'new'
}

async function loadIdeas(): Promise<void> {
  try {
    ideas.value = await window.tegula.ideasList()
  } catch {
    ideas.value = []
  }
}

/** 记一条。空内容按钮本来就是禁用的，这里再挡一次是因为回车也能提交 */
async function saveIdea(): Promise<void> {
  const t = ideaDraft.value.trim()
  if (!t || ideaBusy.value) return
  ideaBusy.value = true
  try {
    const r: any = await window.tegula.ideasAdd(t, ideaProject.value ? { project: ideaProject.value } : undefined)
    if (!r || r.ok === false) {
      showToast(`没记上：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    // 只有真存下了才清空输入 —— 失败还清空，用户写的那句就没了（还得重打一遍）
    ideaDraft.value = ''
    await loadIdeas()
    // 重复不再另发 toast（本来就该悄无声息地不重复），只在真新增时给一句
    if (!r.duplicate) showToast('记下了', 'success')
  } catch (e: any) {
    showToast('记录异常：' + (e?.message || e), 'error')
  } finally {
    ideaBusy.value = false
  }
}

function setIdeaFilter(v: string): void {
  ideaFilter.value = v
}

/** 丢弃（不删数据；原话与筹划关联都保留）。 */
async function discardIdea(i: any): Promise<void> {
  if (ideaBusy.value) return
  ideaBusy.value = true
  try {
    const r: any = await window.tegula.ideasDiscard(toPlain(i.id))
    if (!r || r.ok === false) {
      showToast(`没丢弃：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    await loadIdeas()
    showToast('已丢弃（原话还在，只是不再管它）', 'success')
  } catch (e: any) {
    showToast('改动异常：' + (e?.message || e), 'error')
  } finally {
    ideaBusy.value = false
  }
}

/** 读这条想法对应的筹划记录（看稿 / 看进度用；真相只有筹划记录一份）。 */
async function loadIdeaShape(i: any): Promise<void> {
  ideaDetailError.value = ''
  if (!i || !i.shapeId) { ideaShape.value = null; return }
  try {
    const r: any = await window.tegula.ideasShape(toPlain(i.id))
    if (r && r.ok) ideaShape.value = r.record || null
    else { ideaShape.value = null; ideaDetailError.value = (r && r.error) || '读不到筹划记录' }
  } catch (e: any) {
    ideaShape.value = null
    ideaDetailError.value = e?.message || String(e)
  }
}

/** 点开详情：看原话、筹划进度与稿入口。 */
async function openIdea(i: any): Promise<void> {
  if (ideaOpenId.value === i.id) { ideaOpenId.value = ''; return }
  ideaOpenId.value = String(i.id || '')
  ideaShape.value = null
  ideaDetailBusy.value = true
  try { await loadIdeaShape(i) } finally { ideaDetailBusy.value = false }
}

/**
 * 发起 / 继续筹划：先落一条筹划记录（task-data/筹划/<id>.json），
 * 再走现有 DSH 派单管开筹划会话（带上想法原文）；对话在 DSH 面板里。
 */
async function startIdea(i: any): Promise<void> {
  if (ideaBusy.value) return
  ideaBusy.value = true
  try {
    const started: any = await window.tegula.ideasStartShape(toPlain(i.id))
    if (!started || started.ok === false) {
      showToast(`没法发起筹划：${(started && started.error) || '未知原因'}`, 'error')
      return
    }
    const shapeId = String(started.shapeId || '')
    let rec: any = null
    try {
      const sr: any = await (window.tegula as any).shapeRead?.(shapeId)
      rec = sr && sr.ok ? sr.record : null
    } catch { rec = null }
    if (rec && (rec.status === 'ready' || rec.status === 'signed' || rec.status === 'project' || rec.status === 'dispatched')) {
      await loadIdeas()
      ideaOpenId.value = String(i.id || '')
      ideaShape.value = rec
      return
    }
    if (!rec) {
      try { await (window.tegula as any).ideasPlanResult?.(toPlain(i.id), false, '筹划记录读不到，没开 DSH 会话') } catch { /* 记不上不影响结果 */ }
      showToast('筹划记录读不到，没开 DSH 会话', 'error')
      return
    }
    const ok = await dispatchShape(rec)
    try {
      await (window.tegula as any).ideasPlanResult?.(toPlain(i.id), ok, ok ? '' : '筹划分单没发出去（可能取消了费用确认，或 DSH 派单总闸关着）')
    } catch { /* 记不上不影响结果 */ }
    await loadIdeas()
    ideaOpenId.value = String(i.id || '')
    ideaShape.value = rec
    if (ok) showToast('已交给 DSH 筹划 —— 在面板里答到“行了”才出稿', 'success')
    else showToast('筹划记录已建好，但 DSH 会话没开出去 —— 修好后点“继续”', 'error')
  } catch (e: any) {
    showToast('发起筹划异常：' + (e?.message || e), 'error')
  } finally {
    ideaBusy.value = false
  }
}

/** 在方寸签收：只签这条想法 + 对应筹划记录；不挂项目 / 不建卡 / 不派活。 */
async function signIdea(i: any): Promise<void> {
  if (ideaBusy.value) return
  ideaBusy.value = true
  try {
    const r: any = await window.tegula.ideasSign(toPlain(i.id))
    if (!r || r.ok === false) {
      showToast(`没法签收：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    await loadIdeas()
    await loadIdeaShape(r.idea || i)
    showToast('已签收（只签这条想法，没有自动立项 / 建卡 / 派活）', 'success')
  } catch (e: any) {
    showToast('签收异常：' + (e?.message || e), 'error')
  } finally {
    ideaBusy.value = false
  }
}

/**
 * 删除 + 撤销。
 * 主进程把被删的那条**原样**回传，撤销就是把它插回去（原 id、原 createdAt）——
 * 撤销的语义是"当没删过"，不是"重新记一条"。
 */
async function removeIdea(i: any): Promise<void> {
  if (ideaBusy.value) return
  ideaBusy.value = true
  try {
    const r: any = await window.tegula.ideasDelete(toPlain(i.id))
    if (!r || r.ok === false) {
      showToast(`没删成：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    await loadIdeas()
    offerUndo(`删掉“${firstLineOf(i.text)}”`, async () => {
      const back: any = await window.tegula.ideasRestore(toPlain(r.removed))
      if (!back || back.ok === false) throw new Error(back?.error || '恢复不了')
      await loadIdeas()
    })
  } catch (e: any) {
    showToast('删除异常：' + (e?.message || e), 'error')
  } finally {
    ideaBusy.value = false
  }
}

function startEditIdea(i: any): void {
  if (!i || ideaEditBusy.value) return
  ideaEditId.value = String(i.id || '')
  ideaEditText.value = String(i.text || '')
}
function cancelEditIdea(): void {
  if (ideaEditBusy.value) return
  ideaEditId.value = ''
  ideaEditText.value = ''
}
async function saveEditIdea(i: any): Promise<void> {
  if (!i || ideaEditBusy.value) return
  const t = ideaEditText.value.trim()
  if (!t) { showToast('内容不能清空 —— 想删就点 ×', 'error'); return }
  ideaEditBusy.value = true
  try {
    const before = String(i.text || '')
    const r: any = await window.tegula.ideasUpdateText(toPlain(i.id), t)
    if (!r || r.ok === false) {
      showToast(`没改成：${(r && r.error) || '未知原因'}`, 'error')
      return
    }
    ideaEditId.value = ''
    ideaEditText.value = ''
    await loadIdeas()
    offerUndo(`改“${firstLineOf(before)}”`, async () => {
      const back: any = await window.tegula.ideasUpdateText(toPlain(i.id), before)
      if (!back || back.ok === false) throw new Error((back && back.error) || '改不回去了')
      await loadIdeas()
    })
  } catch (e: any) {
    showToast('改动异常：' + (e?.message || e), 'error')
  } finally {
    ideaEditBusy.value = false
  }
}

// ── 项目问答（2026-12-23 · 用户签收筹划 sh-20261222-5veoec）──────────────
// 在项目页“问答”区提问；记录落盘，后台 DSH agent 查完写回；答案标“新”，证据可点开。
const qaList = ref<any[]>([])
const qaDraft = ref('')
const qaBusy = ref(false)
const qaError = ref('')
const qaOpenId = ref('')
let qaPollTimer: any = null

function qaStatusKey(s: string): string {
  return ({ 在查: 'wait', 有答案: 'answer', 查不了: 'fail', 没查完: 'partial' } as Record<string, string>)[s] || 'wait'
}

async function loadQa(): Promise<void> {
  const pid = String(pvCurrent.value?.id || '')
  if (!pid) { qaList.value = []; return }
  try {
    const r: any = await window.tegula.qaList(pid)
    if (r && r.ok !== false) qaList.value = Array.isArray(r.records) ? r.records : []
  } catch { /* 读不到先保留旧列表，下一拍再读 */ }
}

function openProjectQa(p: any): void {
  if (!p || !p.id) return
  pvSelected.value = String(p.id)
  pvView.value = 'qa'
  void loadQa()
}

watch([pvView, pvSelected], ([v]) => {
  if (curView.value === 'projects' && v === 'qa') void loadQa()
})

async function qaAsk(): Promise<void> {
  const q = qaDraft.value.trim()
  const pid = String(pvCurrent.value?.id || '')
  if (!q || !pid || qaBusy.value) return
  qaBusy.value = true
  qaError.value = ''
  try {
    const r: any = await window.tegula.qaAsk(pid, q)
    if (!r || r.ok === false) {
      qaError.value = (r && r.error) || '提交失败'
      showToast('没提交上：' + qaError.value, 'error')
      return
    }
    qaDraft.value = ''
    await loadQa()
    const rec = r.record || {}
    qaOpenId.value = String(rec.id || '')
    if (rec.status === '没查完') {
      showToast('问题记下了，但没交给 DSH：' + (rec.error || '派单没发出去') + '（展开点“重查”）', 'error')
    } else if (r.dispatch && r.dispatch.ok === false) {
      showToast('问题记下了，但派单没发出去：' + (r.dispatch.error || '未知原因'), 'error')
    } else {
      showToast('已提交，后台在查 —— 可以离开，答案回来会标“新”', 'success')
    }
  } catch (e: any) {
    qaError.value = e?.message || String(e)
    showToast('提交异常：' + qaError.value, 'error')
  } finally {
    qaBusy.value = false
  }
}

async function qaToggle(q: any): Promise<void> {
  if (!q || !q.id) return
  if (qaOpenId.value === q.id) { qaOpenId.value = ''; return }
  qaOpenId.value = String(q.id)
  if (q.isNew) {
    try {
      const r: any = await window.tegula.qaSeen(toPlain(q.id))
      if (r && r.ok !== false) await loadQa()
    } catch { /* 标不上“已看”不影响看答案 */ }
  }
}

async function qaRequery(q: any): Promise<void> {
  if (!q || !q.id || qaBusy.value) return
  qaBusy.value = true
  try {
    const r: any = await window.tegula.qaRequery(toPlain(q.id))
    if (!r || r.ok === false) {
      showToast('重查失败：' + ((r && r.error) || '未知原因'), 'error')
      return
    }
    await loadQa()
    const rec = r.record || {}
    if (rec.status === '没查完') showToast('又没交给 DSH：' + (rec.error || '派单没发出去'), 'error')
    else showToast('已重新交给后台 agent 查', 'success')
  } catch (e: any) {
    showToast('重查异常：' + (e?.message || e), 'error')
  } finally {
    qaBusy.value = false
  }
}

async function qaDismiss(q: any): Promise<void> {
  if (!q || !q.id) return
  try {
    const r: any = await window.tegula.qaClose(toPlain(q.id))
    if (r && r.ok === false) { showToast('关闭失败：' + (r.error || '未知原因'), 'error'); return }
    await loadQa()
  } catch (e: any) {
    showToast('关闭异常：' + (e?.message || e), 'error')
  }
}

/** 点证据 → 打开原文（文件按项目仓库根解析）；没有文件路径的只给文字提示。 */
async function qaOpenEvidence(q: any, ev: any): Promise<void> {
  const p = String(ev?.path || '').trim()
  if (!p) {
    const text = String(ev?.quote || ev?.commit || ev?.cmd || ev?.note || ev?.label || '').trim()
    if (text) showToast('这条证据没有文件路径：' + text.slice(0, 120), 'info')
    return
  }
  let target = p
  if (!/^[A-Za-z]:[\\/]|^\//.test(p)) {
    const proj = (projectStats.value || []).find((x: any) => String(x.id) === String(q?.project || ''))
    const repo = String((proj && proj.repo) || '').trim()
    if (repo) target = repo.replace(/[\\/]+$/, '') + '/' + p
  }
  try {
    const r: any = await window.tegula.openFile(target)
    if (r && r.ok === false) showToast('打不开：' + (r.error || r.hint || '未知原因'), 'error')
  } catch (e: any) {
    showToast('打不开：' + (e?.message || e), 'error')
  }
}

/** 取第一行（toast / 撤销条上只放一行，多行会把条子撑高） */
function firstLineOf(t: string): string {
  const s = String(t || '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || ''
  return s.length > 24 ? s.slice(0, 24) + '…' : s
}

// “+ 添加”小框已于 2026-09-29 移除（用户第 1 条）：新建只留一个入口 = openTodoCreator() 大框。

// ── 拖拽提示的稳定显示（2026-09-22，用户第 4/5 条）──────────────────────
// 症状：拖动文件时“松手导入…”提示高频闪烁、按不住。
// 两个真因，都得治：
//   ① 提示是 v-if 的**流内元素** —— 它一出现就把下方内容顶下去，
//      光标位置相对内容变了 → 触发 dragleave → 提示消失 → dragover 又出现… 自激振荡；
//   ② 把 dragover/dragleave 直接映射成 boolean，而 dragleave 在容器内
//      子元素之间切换时也会来一发。
// 处置：提示改成 position:fixed 悬浮层 + pointer-events:none（不参与布局与命中），
//       进出用 dragenter/dragleave **深度计数**，drop/dragend 统一归零。
const dragDepth = reactive<Record<'todo' | 'log' | 'global', number>>({ todo: 0, log: 0, global: 0 })

// ── 心跳兜底（2026-09-27 用户：“那个怪异遮罩挡字的问题好像一直没修”）────────
// 症状：提示偶尔**永久留在屏幕上盖住正文**。.drop-hint.global / .todo-drop-hint 是 97% 不透明
//       的整条色块（顶部居中，正压着内容第一行），一旦留下，不重新拖一次文件就再也不消失。
// 真因：可见性只看 dragenter/dragleave 的**深度计数**，而拖拽的三种收场里两种拿不到配平事件：
//   ① 按 Esc 取消；② 松手在窗口外 / 拖出窗口 —— 这两种**都不会有 drop**；
//   而 OS 级文件拖拽的 dragend 只发给拖动**源**（资源管理器），页面永远收不到 ——
//   所以下面 onMounted 里那两个 window 'dragend'/'drop' 监听对文件拖拽形同虚设。
//   且计数泄漏后没有任何东西会把它拉回去 ⇒ 遮罩常驻。
// 处置：计数继续负责“精确进出”，另加一条**心跳**：任何拖拽事件都刷新时间戳，
//   静默超过 DRAG_IDLE_MS 就整体归零（真拖拽时 dragover 每 ~350ms 必来一次，不会误杀）。
const DRAG_IDLE_MS = 700
/** 拖拽是不是**真的还在进行**：待办/日志/全局/技能四类提示一律以它为准 */
const dragAlive = ref(false)
let dragLastAt = 0
let dragTimer: ReturnType<typeof setTimeout> | null = null

function dragPulse(): void {
  dragLastAt = Date.now()
  dragAlive.value = true
  if (!dragTimer) dragTimer = setTimeout(dragIdleCheck, 250)
}
function dragIdleCheck(): void {
  dragTimer = null
  if (Date.now() - dragLastAt > DRAG_IDLE_MS) { dragResetAll(); return }
  dragTimer = setTimeout(dragIdleCheck, 250)
}

function dragEnter(zone: 'todo' | 'log' | 'global'): void {
  dragPulse()
  dragDepth[zone] = (dragDepth[zone] || 0) + 1
}
function dragLeave(zone: 'todo' | 'log' | 'global'): void {
  dragPulse()
  dragDepth[zone] = Math.max(0, (dragDepth[zone] || 0) - 1)
}
function dragResetAll(): void {
  dragDepth.todo = 0
  dragDepth.log = 0
  dragDepth.global = 0
  dragAlive.value = false
  dragLastAt = 0
  if (dragTimer) { clearTimeout(dragTimer); dragTimer = null }
}

/** 自己有投放区、能收文件的页签 —— 全局兜底提示要避开它们。
 *  漏了技能页会把“本页不支持导入”的假提示盖在一个**明明支持导入**的页面上（2026-09-27 实测）。 */
const DROP_IMPORT_VIEWS: string[] = ['todos', 'logs', 'skills']

const todoDragOver = computed(() => dragAlive.value && dragDepth.todo > 0)
const logDragOver = computed(() => dragAlive.value && dragDepth.log > 0)
/** 当前页签不支持导入时，全局兜底提示（明确告诉用户去哪，而不是毫无反应） */
const globalDropHint = computed(() =>
  dragAlive.value && dragDepth.global > 0 && !DROP_IMPORT_VIEWS.includes(curView.value))

/** 拖到不支持导入的页签：给一句明确指引，并重置计数 */
function onAppDrop(e: DragEvent): void {
  dragResetAll()
  if (DROP_IMPORT_VIEWS.includes(curView.value)) return
  e.preventDefault()
  showToast('当前页签不支持导入文件 —— 请到“待办”“日志”或“接入”页签再拖入', 'info')
}

function onTodoDrop(e: DragEvent) {
  e.preventDefault()
  dragResetAll()
  const files = Array.from(e.dataTransfer?.files || [])
  if (!files.length) return
  void importTextLinesAsTodos(files)
}

/**
 * 拖入 txt/md 逐行建待办（2026-09-22 加重名/重复处置）。
 * 用户第 4 条：同名/重复内容**没有任何提示**，且会重复生成。
 * 现在：批内去重 + 与现存待办比对，重复的集中问一次，再报"写入 N 条 / 跳过 M 条重复"。
 */
// ── Logs ───────────────────────────────────────────────────────────
// 日志页状态 / 纯派生 / 取数已搬进 composables/useLogsView.ts（2026-10-31）。
// 这里解构出同名绑定：模板与既有函数一个字都不用改，状态仍只有一份。
const {
  logs, logSearchInput, logProjectFilter, logAgentFilter, logDateFrom, logDateTo,
  logSort, logBatchMode, selectedLogBatch, logsViewMode, collapsedLogGroups,
  logMoreFilterOpen, logMoreFilterCount,
  filteredLogs, visibleLogs, groupedLogs, renderSections,
  logGroupChildren, logGroupParent, logNestedChildIds, logShapeOf,
  loadLogs, executeLogSearch, toggleLogMoreFilter, clearLogMoreFilters,
  setLogsViewMode, toggleLogGroup, isLogGroupCollapsed, logGroupKey,
  logStatusLabel, logStatusClass,
  logHasGroup, logGroupHiddenCount, logGroupStat, logGroupAllRunning, logRunningLabel,
  logRunningRestoreLabel,
  toggleLogBatchMode,
} = useLogsView()

const logEdit_ = ref<any>(null)
// 日志历史版本（2026-10-18 卡 001；2026-10-31 收口）：列表 / 单版预览 / 恢复

// ── 监控台的两块派生数据（2026-10-11，监控台 P0 两件）──────────────────────
/**
 * 僵尸卡：`状态=进行中` **且**任务文件自上次写入起 ≥N 小时没变。
 * 判据本体在主进程 `findStalledTasks`（与通知中心 `task-stalled` **同源**），这里只接线。
 * ⚠ 别拿 `findTimeoutTasks` 当它用 —— 那个只算“派活 → 现在”，与文件有没有变毫无关系。
 */
const STALLED_HOURS = 24
const stalledTasks = ref<{ id: string; title: string; hours: number }[]>([])
async function loadStalled(): Promise<void> {
  try {
    const r = await (window as any).tegula.stalledTasks(STALLED_HOURS)
    stalledTasks.value = Array.isArray(r) ? r : []
  } catch { stalledTasks.value = [] }
}

/** 监控台的“最近执行日志”：当前项目的最近 5 条（日志由 loadLogs 拉，见 loadViewData('projects')） */
const msLogs = computed(() => {
  const p = pvCurrent.value
  if (!p) return []
  return logs.value
    .filter(l => String(l.project || '') === p.id)
    .sort((a, b) => String(b.logDate || b.created || '').localeCompare(String(a.logDate || a.created || '')))
    .slice(0, 5)
})

/** 监控台的“僵尸卡”：停滞清单里属于当前项目的。
 *  ⚠ `findStalledTasks` 不返回 project —— 这里用任务表 join，不去改主进程语义。 */
const msStalled = computed(() => {
  const p = pvCurrent.value
  if (!p) return []
  const ids = new Set(tasks.value.filter(t => normProject((t as any).project) === p.id).map(t => t.id))
  return stalledTasks.value.filter(s => ids.has(s.id))
})

// ── 自仓启动同步状态（2026-10-21 · W1-1C）────────────────────────────────
/**
 * 主进程启动时对**方寸自仓**跑一次 `git pull --ff-only`，这里只读它报的状态。
 * 为什么不是"加个同步按钮"：用户零动作原则 —— 自动就够，按钮只会多一处要维护的失败面。
 * 为什么只在"没跟上"时显示：正常态显示“已是最新”纯属噪音（用户不关心 git 的事）。
 * ⚠ 非 git 仓库（安装版）/ 从未跑过 → **不显示任何东西**，不拿“未知”冒充状态。
 */
const selfSync_ = ref<any>(null)
async function loadSelfSync(): Promise<void> {
  const api: any = (window as any).tegula
  if (!api || typeof api.selfSyncStatus !== 'function') return  // 旧主进程：不显示，不报假
  try {
    selfSync_.value = await api.selfSyncStatus()
  } catch {
    selfSync_.value = null
  }
}

/**
 * 自仓同步那一行字。**正常态也显示**（2026-10-21 暮雨实测后改）。
 *
 * 原来只在"没跟上"时渲染 —— 结果他安装后想确认"到底同步没同步"，界面上什么都没，
 * 只能来问我"待同步在哪看"。状态这种东西**看不见就等于不存在**：
 * 常驻一行 11px 灰字（"同步：已是最新（今天 19:53）"），异常才变色。
 * 只有 skipped（安装版数据根不是 git 仓库）不显示 —— 那是常态，报出来就是噪音。
 */
const selfSyncLine = computed<null | { tone: 'ok' | 'warn'; text: string }>(() => {
  const s = selfSync_.value
  if (!s || !s.state || s.state === 'skipped') return null
  if (s.state === 'running') return { tone: 'ok', text: '同步：正在拉…' }
  const d = s.at ? new Date(s.at) : null
  const hhmm = d && !Number.isNaN(d.getTime())
    ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    : ''
  if (s.state === 'ok') return { tone: 'ok', text: `同步：已是最新${hhmm ? `（今天 ${hhmm}）` : ''}` }
  if (s.state === 'behind') return { tone: 'warn', text: `待同步：${s.message || '本地有改动或与远端分叉'}` }
  return { tone: 'warn', text: `同步没跑成：${s.message || '未知原因'}` }
})

// ── 路线文档实况（2026-10-21 · W1-批次 2）────────────────────────────────
/**
 * 把仓库里的 README / ROADMAP 自动读回来，与**手写**的“说明 / 路线图”并列摆着。
 *
 * 口径（暮雨 2026-10-21 定的）：README 与 ROADMAP 都算路线文档，但 README 偏"给用户看的
 * 展示公告"，所以这里 README 只取**一句话摘要**；ROADMAP 才是"接下来做什么"的正主。
 *
 * 为什么不覆盖手写值：手写那一栏是人的判断，自动那一栏是仓库的现状 —— 两者不一致本身
 * 就是信息（要么手写忘了更新，要么文档没跟上）。代码只负责把两边都摆出来，不替人裁决。
 * ⚠ 一天一批由**主进程缓存**，所以这里每次切项目都调也不贵（命中缓存不跑 git）。
 */
const msDocs = ref<any>(null)
/** 哪一份文档被点开了（roadmap / readme）—— 默认都收起：两行摘要，点开看前 1200 字 */
const docOpen = ref<Record<string, boolean>>({ roadmap: false, readme: false })
function toggleDoc(k: string): void {
  docOpen.value = { ...docOpen.value, [k]: !docOpen.value[k] }
}
async function loadProjectDocs(): Promise<void> {
  const p = pvCurrent.value
  const api: any = (window as any).tegula
  if (!p || !api || typeof api.projectDocs !== 'function') { msDocs.value = null; return }
  try {
    msDocs.value = await api.projectDocs(p.id)
  } catch {
    msDocs.value = null   // 读不到就整块不渲染，不糊一个"没有进展"的假结论
  }
}

// ── 监控台“建议动作 / 可并行机会”（2026-10-11，死通道 A 组收口）──────────────
// 这两条 IPC（`suggestActions` / `detectParallelOpportunities`）在主进程 `ipc.ts` 与
// preload 里存在已久，但**渲染层从来没调用过** —— 典型的"死通道"
// （`check-ipc-parity` 第 ⑤ 类"死通道"扫出来的；C 组先接体量最小的这两个）。
const pvSuggest = ref<string[]>([])
const pvParallel = ref<any[]>([])
/** 只显示与当前项目有关的（跨项目并行 + 本项目批次并行），别把别项目的建议塞进来 */
const pvParallelMine = computed(() => {
  const p = pvCurrent.value
  return pvParallel.value.filter(o => o && (o.type === 'parallel' || o.project === p?.id))
})

async function loadPvInsights(): Promise<void> {
  const p = pvCurrent.value
  if (p) {
    try {
      const r = await (window as any).tegula.suggestActions(p.id)
      pvSuggest.value = Array.isArray(r) ? r : []
    } catch { pvSuggest.value = [] }
  } else {
    pvSuggest.value = []
  }
  try {
    const r = await (window as any).tegula.detectParallelOpportunities()
    pvParallel.value = Array.isArray(r) ? r : []
  } catch { pvParallel.value = [] }
}

// 换项目就重算建议（不然切了项目还显示上一个项目的建议 = 界面说假话）。
// ⚠ 盯 `pvCurrent.id` 而不是 `pvSelected`：项目列表是异步 loadAll() 拉回来的，
//   进门那一刻 pvCurrent 还是 null（选中项回落 projectStats[0]）—— 只盯 pvSelected
//   会漏掉"列表到货"这一跳，于是刚进项目页时建议那格永远是空的（懒加载 = 说假话的变体）。
watch(() => pvCurrent.value?.id, () => {
  void loadPvInsights()
  // 换项目就要换文档实况（同一个 watch 里接：只盯 id 的那一套口径别再抄第二份）
  void loadProjectDocs()
}, { immediate: true })

/** 从监控台跳日志页签，并**预置该项目筛选**（不是干跳） */
function openProjectLogs(): void {
  const p = pvCurrent.value
  if (!p) return
  logProjectFilter.value = p.id
  switchView('logs')
}

/**
 * 每日推进面 → 项目页「作战计划」（2026-11-03 暮雨第 3 条：“第一次找那个地方找了好久”）。
 * 计划文件名就是项目 id（`task-data/plans/<项目id>.md`），据此选中项目；
 * 不直接改 PlanView 的内部状态 —— 切过去它会自己读计划卡。
 */
function gotoPlanFromBand(payload: { file?: string; pendingCount?: number } = {}): void {
  const base = String(payload.file || '').split(/[\\/]/).pop()?.replace(/\.md$/i, '') || ''
  // 2026-12-11 H3：项目页不再有“作战计划”子页签；阶段裁决/推进这类动作
  // 仍需要旧页承载，所以直接进“归档页”，入口由顶部规划页脚提供。
  openLegacyPlanFromPlanning(base)
}
/** 接力对话框（2026-09-29 方案二）：源日志 + 预填字段 + 两个出清开关 */
const relay_ = ref<any>(null)
/** 关闭防丢确认条（2026-09-30 卡 006）：有未创建改动时点遮罩/“取消”→ 先出条，点“丢弃”才真关。
 *  不再用原生 window.confirm —— 用户实测两次“防护未生效”，对话框内的条子躲不掉也误点不了。 */
const relayDiscard_ = ref(false)
/** 确认条上列出到底改了什么，让用户判断值不值得丢 */
const relayDirtyHint = computed(() => relayChanges(relay_.value).join('、') || '（改动未识别）')
/** 确认条本身 —— 接力对话框内容长（88vh 内可滚动），条子可能在折叠线下方，
 *  出现时必须把它滚进视野并把焦点放在“继续填写”上（默认动作 = 留下，回车不会误丢）。
 *  ⚠ 模板已搬进 RelayModal：不再用 ref，按弹窗内唯一钩子查。 */
// Agent 预设列表（设置页可增删）。
// 014（2026-09-25）：真身放**主进程 prefs.json**，localStorage 只当读缓存 ——
// localStorage 绑定 origin，dev 换 host（localhost→127.0.0.1）或打包版 file:// 都会把预设清空。
const DEFAULT_AGENT_PRESETS = ['dsh', 'opencode', 'codex', 'deepseek', 'claude']
function readAgentPresetsCache(): string[] | null {
  try {
    const v = localStorage.getItem('fc_agent_presets')
    const arr = v ? JSON.parse(v) : null
    return Array.isArray(arr) ? arr : null
  } catch { return null }
}
const agentPresets = ref<string[]>(readAgentPresetsCache() || DEFAULT_AGENT_PRESETS)
const newAgentName = ref('')

/** 启动时与主进程对齐：真身有值就用它；真身空但缓存有值 → 把老数据迁上去（不丢用户资产）。 */
async function syncAgentPresets(): Promise<void> {
  try {
    const p: any = await window.tegula.prefsGet()
    const stored = p?.fc_agent_presets
    if (Array.isArray(stored) && stored.length) {
      agentPresets.value = stored
      return
    }
    const cached = readAgentPresetsCache()
    if (cached && cached.length) {
      agentPresets.value = cached
      await window.tegula.prefsSet('fc_agent_presets', cached) // 一次性迁移
    }
  } catch { /* 读不到就继续用缓存/默认值，不打断启动 */ }
}

function saveAgentPresets(): void {
  try { localStorage.setItem('fc_agent_presets', JSON.stringify(agentPresets.value)) } catch { /* 缓存写失败无所谓 */ }
  try { window.tegula.prefsSet('fc_agent_presets', toPlain(agentPresets.value))?.catch?.(() => {}) } catch { /* 真身写失败已在主进程记日志 */ }
}

function addAgentPreset() {
  const name = newAgentName.value.trim()
  if (!name) return
  if (agentPresets.value.includes(name)) { showToast('已存在', 'info'); return }
  agentPresets.value.push(name)
  saveAgentPresets()
  newAgentName.value = ''
  showToast('已添加', 'success')
}

function removeAgentPreset(index: number) {
  const removed = agentPresets.value[index]
  agentPresets.value.splice(index, 1)
  saveAgentPresets()
  // 如果当前筛选用的是被删的预设，清掉
  if (logAgentFilter.value === removed) logAgentFilter.value = ''
  showToast('已删除', 'info')
}
let logPollingTimer: ReturnType<typeof setInterval> | null = null

/**
 * 过滤后的日志（2026-09-28 用户第 5 条）。
 *
 * **状态筛选下拉被删掉了** —— 用户原话“那些筛选实际上除了把信息搞得支离破碎以外
 * 没什么作用”。原因很清楚：状态下拉是一个"单值"控件，而人需要同时看到
 * “谁在跑 / 谁没跑 / 谁跑完了”这三件事，单选必然把画面切碎。
 * 现在状态由**分区**表达（`groupedLogs`），筛选只负责**缩小数据集**
 * （搜索词 / 项目 / Agent / 日期），两者不再打架。
 */
/**
 * 日志排序（2026-10-01 用户第 2 条）：此前只有后端给的“文件名倒序”= 创建倒序，
 * 连"最早的排前面"都做不到。这里在渲染层排 —— 数据一次取回（≤ 50 条/页），
 * 不再往数据层加第二个排序入口（同一条取数路径的原则，见 loadLogs 注释）。
 * 置顶分组不受影响：pinned 是在分组阶段单独拎出来的（logGroups 里）。
 */
/** 日志复制 / 置顶 / 改归属 */
const {
  logProjectPicker, logFullText, logMetaText, copyLogFull, copyLogMeta, copyAndDispatchLog,
  toggleLogPin, changeLogProject, applyLogProject, copyLogAsPrompt, copyLogsAsPrompt,
} = useLogAux({ showToast, loadLogs, copyWithToast })

/** 日志改项目归属弹窗控制器（后三刀第一刀「浮层」）—— 状态全部来自 useLogAux，这里只转接 */
const logProjectCtl = reactive({
  get logProjectPicker() { return logProjectPicker.value },
  set logProjectPicker(v: any) { logProjectPicker.value = v },
  get projects() { return projects.value },
  applyLogProject,
})

const {
  logAttachTarget, logAttachPick, logAttachBusy, logAttachAll, logAttachLoading,
  logAttachQuery, logAttachProject, logAttachStatus, logAttachAgent, logAttachPrio,
  logAttachDateFrom, logAttachDateTo, logAttachShowBlocked,
  logAttachProjects, logAttachAgents, logAttachRows, logAttachBlockedCount, logAttachPickedOutside,
  logAttachStatusOf, logAttachOwnerOf, logAttachMatches,
  openLogAttach, toggleLogAttachPick, selectAllLogAttachFiltered, clearLogAttachPick,
  clearLogAttachFilters, saveLogAttach,
  logGroupMemberIds, toggleLogGroupRunning, completeLogGroupItem, copyLogGroupAsPrompt,
  logGroupConfirm_, resolveLogGroupComplete,
} = useLogGroups({
  logs, projects, agentPresets, showToast, loadLogs, offerUndo, logRetainDefault, copyLogsAsPrompt,
})
const {
  toggleSelectAllLogs, executeBatchLogComplete, executeBatchLogArchive, executeBatchLogDestroy, executeBatchLogPriority,
  logPurgeOpen, logPurgeDate, logPurgePreview, logPurgeBusy,
  openLogPurge, closeLogPurge, resetLogPurgePreview, runLogPurgePreview, executeLogPurge,
} = useLogMaintenance({
  selectedLogBatch, visibleLogs, logBatchMode, toast: showToast,
  reload: loadLogs, offerLogReopenUndo,
})
function onLogCardClick(log: any) {
  if (logBatchMode.value) {
    const idx = selectedLogBatch.value.indexOf(log.id)
    if (idx >= 0) selectedLogBatch.value.splice(idx, 1)
    else selectedLogBatch.value.push(log.id)
  } else {
    // 2026-09-25（用户第 13 条）：单击 = 只读预览（Markdown 渲染），与任务卡一致；
    // 编辑走卡片操作行的“✏️ 编辑”或预览里的按钮。
    openLogPreview(log)
  }
}

// ── 日志只读预览（2026-09-25 用户第 13 条）──────────────────────────────
const logPreview = ref<any>(null)
function openLogPreview(log: any): void { logPreview.value = { ...log } }
function openLogFromPreview(): void {
  const l = logPreview.value
  logPreview.value = null
  if (l) openLog(l)
}

const {
  logPendingPaths, logPendingData, logPendingCount, logAttachDragOver,
  isImageRel, attachName, attachSrc, attachPickOrAdd, pendingBaseName, resetPendingAttach,
  onLogAttachDragEnter, onLogAttachDragLeave, onLogAttachDrop, onLogPaste,
  flushPendingAttach, attachAdd, attachRemove, attachOpen, attachOpenHint,
} = useLogAttachments({ logs, logPreview, logEdit_, toast: showToast })
const logCompleting = ref(false)
const logArchiveMode = ref(false)
const logRetainDays = ref(String(logRetainDefault.value))
const logNote = ref('')

/** 日志编辑器防丢守卫（快照 / 判脏 / 警告条 / 关窗出清）—— 详见 composables/useLogEditGuard.ts */
const {
  logDiscard_, logEditDirty, closeLogEditor, closeLogNow, discardLogEdit, markLogSnap, logDirtyNames,
} = useLogEditGuard({
  logEdit_, logCompleting, logArchiveMode, logRetainDays, logNote,
  logBatchMode, logPendingCount, resetPendingAttach, normalizeLogTaskIds,
})

/** 日志历史版本面板（列表 / 逐版预览 / 恢复任意一版） */
const {
  logHistoryOpen, logVersions, logVersionPreview, logVersionBusy,
  versionSizeText, resetLogHistory, toggleLogHistory, previewLogVersion, restoreLogVersionItem,
} = useLogHistory({
  logEdit_, showToast, logEditDirty, markLogSnap, normalizeLogTaskIds, loadLogs,
})

/** 日志保存 / 保存修改（字段集单源 + 完成归档先回写 + 附件 flush） */
const { saveLogEdit, saveLogFieldsOnly } = useLogEditorSave({
  logEdit_, logCompleting, logArchiveMode, logRetainDays, logRetainDefault, logNote,
  logPendingCount, normalizeLogTaskIds, flushPendingAttach, resetPendingAttach,
  closeLogNow, offerLogReopenUndo, toast: showToast,
  // 2026-11-21（P0-1 检索组 #5）：任务详情右侧“关联日志”是另一份数据（logsForTask），
  // 不跟着 loadLogs 刷；改完关联任务/正文后必须一起重读，否则面板还显示旧关系。
  reload: async () => { await loadLogs(); await loadLogsForTask(previewTask.value?.id || '') },
})

/** 日志状态动作：进行中 / 完成入口 / 归档入口 / 撤销 / 销毁 */
const { toggleLogRunning, completeLogItem, archiveLogItem, reopenLogItem, destroyLogItem } = useLogStatusActions({
  logs, logEdit_, logBatchMode, logCompleting, logArchiveMode, logRetainDays, logRetainDefault, logNote,
  previewTask, resetLogHistory, markLogSnap, normalizeLogTaskIds,
  showToast, loadLogs, loadLogsForTask, offerUndo, offerLogReopenUndo,
  toggleLogGroupRunning, logHasGroup, logGroupAllRunning,
})

/** 日志导入（选文件 / 拖入；按文件名 + 内容指纹判重） */
const { importTextFilesAsLogs, importLogFile, onLogDrop } = useLogImport({
  curProj, projects, showToast, reload: loadLogs, resetDrag: dragResetAll,
})

/** 打开日志编辑器 + 关联任务候选/回显 */
const {
  openLog, openNewLog, openLogForTask,
  logTaskOpen, logTaskQuery, logTaskExtra, logTaskOptions, logTaskMoreHidden,
  logTaskScope, logTaskOpenOnly, logTaskStatus, logTaskShowAll, logTaskTotal, logTaskDoneHidden,
  logTaskGroups, logTaskExpanded, toggleLogTaskGroup, pickFirstLogTask,
  logTaskSearching, logTaskFlat,
  logTaskPanelOpen, logTaskStatuses, logTaskPrios, logTaskTags,
  logTaskProjects, logTaskProjectFacets, setLogTaskScope,
  logTaskFacets, logTaskFilterCount, clearLogTaskFilters, toggleIn,
  taskTitleOf, unlinkLogTask, addLogTaskExtra,
} = useLogEditorOpen({
  tasks, archivedTasks, projects, curProj,
  logEdit_, logCompleting, logArchiveMode, logRetainDays, logRetainDefault, logNote,
  previewTask, resetLogHistory, resetPendingAttach, markLogSnap,
  normalizeLogTaskIds, normProject,
})

/** 日志 ⇄ 待办互转（双向、防重、来源字段、转出折叠/撤销） */
const { convAsk_, askConvertLog, askConvertTodo, runConvert, undoConverted } = useLogConvert({
  showToast, loadLogs, loadTodos,
})

/** 日志 ID 缩写：`log_20260927…c73e`（卡面链标签用，完整 ID 挂 title） */
function shortLogId(id: string): string {
  const s = String(id || '')
  return s.length > 22 ? `${s.slice(0, 14)}…${s.slice(-4)}` : s
}

/**
 * 接力对话框（2026-09-29 方案二）。
 * 预填规则（2026-10-03 再收窄）：**标题不再预填** —— 用户原话“日志接力自动沿用上次日志
 * 的标题，容易产生歧义，我希望每个日志可以创建新标题”（源标题在顶部“源”条里看得到）；
 * 项目/任务继承源；Agent 拆两字段：上次的执行 Agent 继承源（可改可补）、本次默认沿用源。
 * （2026-10-02 曾定“标题 = 源标题让人一眼看出要改”，被 10-03 口径覆盖。）
 * **下一步不再预填**（用户：“下一步依旧每次都直接挪用上次的输入结果”）——
 * 与执行内容同口径留空，要源里的原文点“带入源的下一步”按钮主动取。
 * 勾选默认 = 未完成的关联任务进新日志、源日志归档出清、源任务不动。
 */
function openRelay(src: any): void {
  if (!src) return
  const all = [...tasks.value, ...archivedTasks.value]
  const srcIds: string[] = Array.isArray(src.taskIds) && src.taskIds.length
    ? src.taskIds.filter(Boolean)
    : (src.taskId ? [String(src.taskId)] : [])
  const candidates = srcIds.map(id => {
    const t = all.find(x => x.id === id)
    return { id, title: t?.title || '(不在任务列表中)', status: t?.status || '未知' }
  })
  relay_.value = {
    src,
    // 2026-10-03 反馈2（卡 task-20261003-002）：标题**不再沿用源** —— 留空强制给新日志起新标题
    title: '',
    project: src.project || '',
    // 2026-10-02 用户“下一步依旧每次都直接挪用上次的输入结果”：**默认留空**，
    // 源的下一步要点“带入源的下一步”才进来（见 bringSourceNextSteps）。
    nextSteps: '',
    // 2026-09-30 卡 004：执行内容**不继承源**（源的正文属于上一段），留空给用户贴本次汇总
    content: '',
    taskCandidates: candidates,
    taskIds: candidates.filter(c => c.status !== '完成' && c.status !== '驳回').map(c => c.id),
    // 上次的执行 Agent（反馈1）：源自己记录的执行者 = 上一段的执行者；源没记就留空给用户补
    prevAgentName: src.agentName || src.prevAgentName || '',
    // 本次执行 Agent：默认沿用源（同一 agent 继续跑），可改
    agentName: src.agentName || '',
    // 2026-10-30（暮雨第 6 条）：会话 ID 创建时就能填，不再"建完再点编辑"。
    // **不继承源** —— 源里那个 ID 属于上一段会话，继承过来就是假账。
    sessionId: '',
    // 卡 001：优先级随接力继承（下一段跟上一段一样要紧）；2026-12-06 起对话框里可直接改
    // （暮雨：「日志接力不能改优先级……还在逼我先创建再改」），不想要就在框里选，不必建完再编辑。
    priority: src.priority || '',
    archiveSource: true,
    completeSourceTasks: false,
    // 打开瞬间的快照：关闭前逐字段比对（卡 006）。此前只比对三个文本框，
    // 只改过下拉/勾选就判“没改”→ 点遮罩直接静默关，用户报“数据全丢”。
    _init: null as any,
  }
  const r = relay_.value
  r._init = {
    title: String(r.title || '').trim(),
    project: String(r.project || '').trim(),
    nextSteps: String(r.nextSteps || '').trim(),
    content: String(r.content || '').trim(),
    agentName: String(r.agentName || '').trim(),
    prevAgentName: String(r.prevAgentName || '').trim(),
    sessionId: String(r.sessionId || '').trim(),
    // 优先级也进快照（2026-12-06）：只改了优先级就点遮罩/取消时，必须出防丢条 ——
    // 否则"改完被静默丢掉"会让人以为它没生效，又退回"先创建再改"。
    priority: String(r.priority || '').trim(),
    taskIds: [...(r.taskIds || [])].sort().join(','),
    archiveSource: !!r.archiveSource,
    completeSourceTasks: !!r.completeSourceTasks,
  }
  relayDiscard_.value = false
  logBatchMode.value = false
}

/**
 * “带入源的下一步”（2026-10-02）：源日志的“下一步”不再自动挪用，改成**点了才带**。
 * 三条边界：① 源本来就是空的 → 明说，不装作带入了；② 框里已有内容且与源不同 → **绝不覆盖**
 * （会静默吃掉用户刚写的东西，正是本卡要治的病）；③ 带入后与打开快照不同 → 关闭时会走防丢确认条。
 */
function bringSourceNextSteps(): void {
  const r = relay_.value
  if (!r) return
  const srcNext = String(r.src?.nextSteps || '').trim()
  if (!srcNext) {
    showToast('源日志的“下一步”本来就是空的', 'info')
    return
  }
  const cur = String(r.nextSteps || '').trim()
  if (cur && cur !== srcNext) {
    showToast('本框已有内容，未覆盖 —— 想带入请先清空', 'info')
    return
  }
  r.nextSteps = r.src.nextSteps
}

/**
 * 改了哪些字段（相对打开时的快照 `_init`）：空数组 = 什么都没动，可以随手关。
 * 覆盖**全部**可编辑字段（文本 + 下拉 + 勾选 + 出清开关），不只看有没有字。
 */
function relayChanges(r: any): string[] {
  const ini = r?._init
  if (!ini || typeof ini !== 'object') return []
  const t = (v: any) => String(v ?? '').trim()
  const ch: string[] = []
  if (t(r.title) !== ini.title) ch.push('标题')
  if (t(r.project) !== ini.project) ch.push('项目')
  if (t(r.content) !== ini.content) ch.push('执行内容')
  if (t(r.nextSteps) !== ini.nextSteps) ch.push('下一步')
  if (t(r.prevAgentName) !== ini.prevAgentName) ch.push('上次执行 Agent')
  if (t(r.agentName) !== ini.agentName) ch.push('本次执行 Agent')
  if (t(r.sessionId) !== ini.sessionId) ch.push('会话 ID')
  if (t(r.priority) !== ini.priority) ch.push('优先级')
  if ([...(r.taskIds || [])].sort().join(',') !== ini.taskIds) ch.push('关联任务')
  if (!!r.archiveSource !== ini.archiveSource) ch.push('源归档开关')
  if (!!r.completeSourceTasks !== ini.completeSourceTasks) ch.push('源任务置完成开关')
  return ch
}

/**
 * “带入源的会话 ID”（2026-11-03 暮雨第 1 条）。
 * 新日志还没创建时不存在“本次会话 ID”，实际要填的多半是上一段（甚至几段）会话的 ID ——
 * 这一格只用于倒查，所以给一个**主动取**的按钮，默认仍留空（不替用户假设）。
 * 与“带入源的下一步”同边界：源没有就明说；框里已有同一个 ID 就不重复加。
 */
function bringSourceSessionId(): void {
  const r = relay_.value
  if (!r) return
  const srcId = String(r.src?.sessionId || '').trim()
  if (!srcId) {
    showToast('源日志没有记会话 ID', 'info')
    return
  }
  const cur = String(r.sessionId || '').trim()
  const existing = cur.split(/[\s,，]+/).filter(Boolean)
  if (existing.includes(srcId)) {
    showToast('源会话 ID 已经在框里了', 'info')
    return
  }
  r.sessionId = cur ? `${cur} ${srcId}` : srcId
}

/**
 * 关闭接力对话框：有未创建的改动先出**对话框内的确认条**（2026-09-30 卡 006）。
 * 遮罩按下（@mousedown.self）、“取消”、全局 Esc（会替我们点“取消”）都走这里。
 * 第一次点 = 出条不关；条子出着时再点 = 仍不关（要关必须点条上的“丢弃并关闭”）。
 * 诊断痕迹：渲染层只有 console.warn 会进应用日志，这里必须留痕，
 * 否则下次再有人说“防护没生效”时无从判断是没点到还是没拦住。
 */
function closeRelay(): void {
  const r = relay_.value
  if (!r) return
  const ch = relayChanges(r)
  if (ch.length) {
    if (!relayDiscard_.value) {
      // 卡 006 补（2026-10-01）：接力框 88vh 内可滚动，确认条可能在折叠线下方 ——
      // 出现时必须滚进视野 + 焦点落到“继续填写”，否则用户点外面只会看到"没反应"，
      // 又要报一次“防护未生效”。
      relayDiscard_.value = true
      nextTick(() => {
        const bar = document.querySelector('#relay-modal .relay-discard') as HTMLElement | null
        if (!bar) return
        try { bar.scrollIntoView({ block: 'nearest' }) } catch { /* 老 Chromium：不支持 options */ }
        const keep = bar.querySelector('button') as HTMLButtonElement | null
        keep?.focus()
      })
      console.warn(`[relay] 关闭被拦下：未创建的改动（${ch.join('、')}），等用户选择丢弃或继续填写`)
    }
    return
  }
  relay_.value = null
  relayDiscard_.value = false
}

/** 用户在确认条上明确点了“丢弃并关闭”——这才是唯一丢弃入口 */
function discardRelay(): void {
  console.warn(`[relay] 用户确认丢弃未创建的接力内容（${relayChanges(relay_.value).join('、') || '无'}）`)
  relay_.value = null
  relayDiscard_.value = false
}

/**
 * 执行接力：**先建新日志，再动源**（顺序是安全约束 —— 先归档源、新建失败 = 源没了后继也没了）。
 * 四件事：① 建新日志（继承下一步/项目/任务/Agent + 写 续自）
 *        ② 源日志归档出清（不带 note：不覆盖源的“完成确认”，链关系已由 续自 记录）
 *        ③ 源关联任务置完成（可选，跳过已是终态的）
 *        ④ 立即标“进行中”（可选，走唯一写入路径 logsSetRunning）
 */
async function executeRelay(startRunning: boolean): Promise<void> {
  const r = relay_.value
  if (!r) return
  const title = String(r.title || '').trim()
  if (!title) {
    showToast('标题不能为空', 'error')
    return
  }
  const src = r.src
  try {
    const created: any = await window.tegula.logsCreate(title, r.project, r.content || '', (r.taskIds || [])[0] || undefined, {
      // 2026-09-30 用户第 2 条（卡 task-20260930-003）：r = relay_.value 是 Vue 响应式代理，
      // r.taskIds 是**裸代理数组** —— 直接塞进 IPC 载荷在 contextBridge 那跳必抛
      // “An object could not be cloned”，两个创建按钮全炸。展开成普通数组再传。
      taskIds: [...(r.taskIds || [])],
      agentName: r.agentName || '',
      prevAgentName: r.prevAgentName || '',
      sessionId: r.sessionId || '',
      nextSteps: r.nextSteps || '',
      continueFrom: src.id,
      logDate: '',
      priority: r.priority || '',
    })
    if (!created?.ok) {
      showToast(`创建失败：${created?.error || '未知原因'}`, 'error')
      return
    }
    const newId = created.data?.id || ''
    const problems: string[] = []
    // 2026-11-25：把拖入 / 粘贴进来的待挂附件挂到**新日志**上。
    //   顺序不能反：日志还不存在时挂不上（这也是"逼我先创建再改一次"的那条路的由来）。
    //   ⚠ 没全挂上要**如实说**，且清单不能静默丢 —— 留在待挂里，再点一次还能挂。
    if (newId && logPendingCount.value > 0) {
      const allAttached = await flushPendingAttach(newId)
      if (!allAttached) problems.push(`附件没全挂上（待挂清单还在，可再点一次挂）`)
    }
    if (r.archiveSource) {
      const a: any = await window.tegula.logsArchive(src.id)
      if (!a?.ok) problems.push(`源日志归档失败：${a?.error || '未知原因'}`)
    }
    if (r.completeSourceTasks) {
      const all = [...tasks.value, ...archivedTasks.value]
      const srcIds: string[] = Array.isArray(src.taskIds) && src.taskIds.length ? src.taskIds.filter(Boolean) : (src.taskId ? [String(src.taskId)] : [])
      for (const id of srcIds) {
        const t = all.find(x => x.id === id)
        if (!t || t.status === '完成' || t.status === '驳回') continue
        try {
          const mv: any = await window.tegula.moveStatus(id, '完成')
          if (mv && mv.ok === false) problems.push(`任务 ${id} 置完成失败：${mv.error || ''}`)
        } catch (e: any) {
          problems.push(`任务 ${id} 置完成失败：${e?.message || e}`)
        }
      }
    }
    if (startRunning && newId) {
      const run: any = await window.tegula.logsSetRunning(newId, true)
      if (!run?.ok) problems.push(`标“进行中”失败：${run?.error || '未知原因'}`)
    }
    relay_.value = null
    relayDiscard_.value = false
    await loadLogs()
    if (problems.length) {
      showToast(`已创建 ${newId}，但：${problems.join('；')}`, 'error')
    } else {
      showToast(startRunning ? `已接力开跑：${newId}` : `已创建：${newId}`, 'success')
    }
  } catch (err: any) {
    showToast(`接力失败：${err.message || err}`, 'error')
  }
}

/** 把日志的关联任务归一成字符串数组（2026-09-25 用户第 2 条：支持多个） */
function normalizeLogTaskIds(log: any): string[] {
  if (Array.isArray(log?.taskIds) && log.taskIds.length) return log.taskIds.filter(Boolean)
  if (Array.isArray(log?.tasks) && log.tasks.length) return log.tasks.map((x: any) => String(x)).filter(Boolean)
  return log?.taskId ? [String(log.taskId)] : []
}

/**
 * 日志卡面上要显示的关联任务 id 列表（2026-11-13 卡 2b1e3d59）。
 *
 * 存在的理由：日志页此前只渲染 `log.taskId` —— 而它恒等于 `taskIds[0]`（logs.ts:285），
 * 于是一条挂了 7 张卡的日志，卡面上只看得见 1 个 📍，另外 6 张在日志页**根本不存在**。
 * 「便于日志↔任务互跳」这半句话，从日志页往回走的那一头一直是断的。
 */
function logTaskIdsOf(log: any): string[] {
  return normalizeLogTaskIds(log)
}

/**
 * 把一条日志复制成可直接粘给 agent 的提示词块。
 * 后端 `logs:inject`（返回"上次执行日志"格式的文本）早就写好并注册了通道，
 * 但界面从来没有入口 —— 而"日志 → 提示词"正是方寸定位里的核心动作。
 */
const {
  ctxOther, openColumnMenu, newTaskInColumn, openLogMenu, editLogFromMenu,
  openTodoMenu, closeOtherMenu, ctxOtherRun, runDestroyLog,
} = useContextMenus({ curView, openNew, editTask_, openLog, destroyLogItem })
async function toggleTodoPin(todo: any): Promise<void> {
  const t: any = window.tegula
  if (typeof t.todosSetPinned !== 'function') { showToast('当前主进程是旧版本，没有置顶通道', 'error'); return }
  const r: any = await t.todosSetPinned(todo.id, !todo.pinned)
  if (r && r.ok) {
    showToast(todo.pinned ? '已取消置顶' : '已置顶', 'success')
    await loadTodos()
  } else {
    showToast(`置顶失败：${(r && r.error) || '未知原因'}`, 'error')
  }
}

async function copyTodoText(todo: any): Promise<void> {
  await copyWithToast(String(todo.title || ''), '已复制待办内容')
}

function editTodoFromMenu(todo: any): void { openTodoEditor(todo) }

function deleteTodoFromMenu(todo: any): void {
  askDeleteTodo(todo)
}

/**
 * 打开项目架构图（2026-10-29 暮雨第 2 条；2026-10-30 改名）。
 *
 * 数据真身在主进程（services/projectDiagram → 找仓库 docs/ 里的 archify 产物），这里只负责打开。
 * 失败必须说出来：没登记仓库 / 目录里没有产物 —— 不许给一张空图糊弄过去。
 * ⚠ 这不是"用任务数据画一张图"（那是大号看板，已被否）；也不是方寸自绘 —— 自绘是目标，还没做。
 */
async function openProjectDiagram(p: any): Promise<void> {
  const id = String(p?.id || p?.name || '')
  try {
    const r: any = await (window as any).tegula.projectDiagram(id)
    if (!r || r.ok === false) {
      // 2026-11-29（暮雨：「架构图用不了，叫我用第三方技能生成」）：
      // 仓库里没有现成 HTML 不是死路 —— 直接改用方寸自绘（与「✎ 绘制架构图」同一套扫描），
      // 不再把人指去装第三方技能。
      if (r && r.code === 'no-artifact') {
        showToast(String(r.error || '没有现成架构图，改用方寸自绘'), 'info')
        await openSelfArch(p)
        return
      }
      showToast(String(r?.error || '没找到这个项目的架构图'), 'error')
      return
    }
    const suffix = r.stabilized === false ? '（稳定补丁没打上，打开的是原图）' : '（稳定副本 · 原图未改动）'
    showToast('已用浏览器打开架构图' + suffix + '：' + String(r.rel || r.path || ''), 'success')
  } catch (e: any) {
    showToast('打开架构图失败：' + (e?.message || e), 'error')
  }
}

// ── 方寸绘制架构图（2026-10-30，卡 task-20261030-002；同日按第 3 条重做）────
// 与上面那个“架构图”的分工写在按钮 title 里：这里扫源码自己画，不碰 archify 产物。
// 图模型来自主进程只读扫描（services/projectArch.ts）；这里负责开面板、校验展示、
// 逐块剔除、驳回重画与导出。**没点“通过”不许导出**（导出通道也会再核一遍校验）。
const archOpen = ref(false)
/** 草稿收件箱（2026-11-29）：DSH 交回的架构图草稿卡，窗口关掉也不会丢 */
const archInbox = ref<any[]>([])
async function loadArchInbox(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.archInbox()
    archInbox.value = (r && r.items) || []
  } catch {
    archInbox.value = []
  }
}
/** 收一张草稿：把卡里的 JSON 当成本次派单的回复，走同一条证据审计 */
async function adoptArchDraft(item: any): Promise<void> {
  const pid = String(item?.project || archProjectId.value || '')
  if (!pid) { showToast('这张草稿卡没写项目，收不了（手动改一下卡的「项目」再收）', 'error'); return }
  archBusy.value = true
  archPhase.value = '收草稿'
  startArchClock()
  try {
    const r: any = await (window as any).tegula.archAdopt(item.nonce, pid)
    if (!r?.ok) { showToast(String(r?.error || '收草稿失败'), 'error'); return }
    archProjectId.value = pid
    // 草稿只可能是代码结构图（生成链路只支持 code），收下后把模式拨回 code，
    // 否则面板上选着“功能系统”却显示一张 DSH 代码图。
    archMode.value = 'code'
    archSource.value = r.source === 'ai' ? 'ai' : 'scan'
    archGraph.value = r.graph
    archBaseGraph.value = r.graph
    archReview.value = r.review || evaluateArchGraph(r.graph)
    archRepairs.value = Array.isArray(r.repairs) ? r.repairs : []
    archOpen.value = true
    applyArchFilter()
    showToast(r.source === 'ai' ? '草稿收下了，逐条过审通过' : '草稿没过审，已按扫描图处理', r.source === 'ai' ? 'success' : 'info')
    await loadArchInbox()
  } catch (e: any) {
    showToast('收草稿异常：' + (e?.message || e), 'error')
  } finally {
    stopArchClock()
    archBusy.value = false
  }
}
/** 问卷弹窗（2026-11-05）：组件自包含，App 只管开关与“有没有待答”的角标 */
const qnOpen = ref(false)
/** 点「问卷待答」通知时定位到哪一卷（空 = 打开列表；2026-11-11） */
const qnFocusDeck = ref('')
const qnPending = ref(0)
/** 从问卷「去开施工单」跳过来时，决策页只看这一卷的决策（2026-11-28 暮雨：跳过去直接被淹没） */
const decisionFocusDeck = ref('')
// 离开决策页就清掉卷过滤；否则下次从导航回决策页，会莫名其妙只剩一卷
watch(curView, (v) => {
  if (v !== 'decisions') decisionFocusDeck.value = ''
  // 2026-12-03：切页签时补刷一次决策角标 —— 在决策页批完/新提议后，别的页签上的数字要跟着变
  if (v !== 'decisions') void refreshDecPending()
  // 2026-12-03：进日志页立刻读队列（别的页签上不需要实时，但一进门必须是最新的）
  if (v === 'logs') void refreshPendingDispatches()
})
async function refreshQnPending(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.questionnaireList()
    const list = Array.isArray(r?.decks) ? r.decks : []
    // 口径与问卷弹窗的「待答」完全一致（2026-11-28）：没批准、没作废、没被取代、没归档。
    // `total > 0` 额外排除解析不出题的坏卷 —— 那种卷点开也是空的，不该顶个角标。
    qnPending.value = list.filter((d: any) => Number(d?.total) > 0 && isPendingDeck(d)).length
  } catch { qnPending.value = 0 }
}
/**
 * 决策待审批条数（2026-12-03 · 暮雨第 5 条）。
 * 口径与决策页「待审批」那一列**同一份数据**（`decision:list` 的 `items`），
 * 只数 `状态 === '待审批'`；读失败置 0 —— 不编一个数出来（缺数据 ≠ 没有，但角标只能显示数）。
 */
const decPending = ref(0)
async function refreshDecPending(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.decisionList()
    const list = Array.isArray(r?.items) ? r.items : (Array.isArray(r) ? r : [])
    decPending.value = list.filter((d: any) => String(d?.状态 || d?.status || '') === '待审批').length
  } catch { decPending.value = 0 }
}
// ── 等你签字（2026-12-26 · 卡 f92cc012：“我根本不知道签字环节在哪里”）──────────
// 四处签字入口散在各页（待验收卡 / 待审批卡 / 结构地图提案 / 作战计划阶段卡），
// 顶栏“待我处理”原来一种都不列 —— 用户得自己翻看板、翻项目页内层视图。
// 这里统一成“等你签字”分组：数直接从真身算（待验收/待审批/结构地图读 tasks 同看板；
// 阶段卡读 plansGet 同作战计划页），点一行按各自真身的口径筛选或直达，不另算一套。
const signPendingStages = ref(0)
const signFirstPlanProject = ref('')
/** 阶段卡“待裁决”口径与 PlanView 的待裁决清单一致 */
function stageIsPending(status: unknown): boolean {
  const s = String(status || '')
  return s === '待裁决' || s === '待裁决（未冻结）' || s === '未冻结'
}
async function refreshSignStages(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.plansGet?.()
    const docs: any[] = Array.isArray(r?.docs) ? r.docs : []
    let n = 0
    let first = ''
    for (const d of docs) {
      for (const s of (Array.isArray(d?.stages) ? d.stages : [])) {
        if (!stageIsPending(s?.status)) continue
        n += 1
        // 计划文件名就是项目 id（task-data/plans/<项目id>.md）；文档自带 project 时优先用它
        if (!first) first = String(d?.project || d?.file || '').replace(/\.md$/i, '')
      }
    }
    signPendingStages.value = n
    signFirstPlanProject.value = first
  } catch { signPendingStages.value = 0; signFirstPlanProject.value = '' }
}
/** 结构地图提卡片 = 状态待审批 + 标签含“结构地图”（与结构地图面板的 pendingMapProposals 同口径） */
function isSmapProposalCard(t: any): boolean {
  return String(t?.status || '') === '待审批' && Array.isArray(t?.tags) && t.tags.indexOf('结构地图') >= 0
}
const signReviewTasks = computed(() => tasks.value.filter((t: any) => String(t?.status || '') === '待验收'))
const signApproveTasks = computed(() => tasks.value.filter((t: any) => String(t?.status || '') === '待审批' && !isSmapProposalCard(t)))
const signSmapTasks = computed(() => tasks.value.filter((t: any) => isSmapProposalCard(t)))
// ── 待我处理（2026-12-03 · 暮雨：「待审批 1 张备忘是什么？根本不知道在哪里。看板里没有」
//    「决策待批…永远不会通知我去看，我根本不知道里面已经攒了三条」）──────────────
// 四类“还等你动手”的东西，各自的数据源都现成；这里只做**汇总 + 一跳**，不另算口径：
//   记忆待批 = memoryOverview().pending（与记忆页签角标同一个数）
//   决策待批 = decisionList 里 状态==='待审批'（与决策页「待审批」列同一份）
//   问卷待答 = questionnaireList 里待答卷（与问卷按钮角标同一个数）
//   规划备忘 = plansMemos 里 memoStatus==='待读'（与作战计划页「N 条待读」同一个数）
const todoOpen = ref(false)
/** 架构草稿收件箱浮层（2026-12-06）：顶栏那枚「草稿 N」 */
const archInboxOpen = ref(false)
const memoPending = ref(0)
const memoFirstProject = ref('')
async function refreshMemoPending(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.plansMemos?.()
    const list = Array.isArray(r?.memos) ? r.memos : []
    const pending = list.filter((m: any) => String(m?.memoStatus || '') === '待读')
    memoPending.value = pending.length
    memoFirstProject.value = String(pending[0]?.project || '')
  } catch { memoPending.value = 0; memoFirstProject.value = '' }
}
// 2026-12-13（用户：“项目记忆变草稿了也不提醒我”）：生成器把有效页改回草稿后，
// 只有记忆页“项目记忆”子页签里有个计数 —— 顶栏一声不响。这里把它并进“待我处理”，
// 点一行直达那个项目的项目记忆页。
const pmDraft = ref(0)
const pmDraftFirstProject = ref('')
async function refreshProjectMemPending(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.memoryProjectList?.()
    const items: any[] = Array.isArray(r?.items) ? r.items : []
    const drafts = items.filter((x) => String(x?.status || '') === '草稿')
    pmDraft.value = drafts.length
    pmDraftFirstProject.value = String(drafts[0]?.project || '')
  } catch { pmDraft.value = 0; pmDraftFirstProject.value = '' }
}
/**
 * 2026-12-13（用户：“这两玩意的重叠问题一直没解决”）：
 * 通知中心本来就在推这四类；它们各自已经有“待我处理”的一行。
 * 再算进“未读通知”就是把同一件事报两遍 —— 这里按类型扣掉。
 */
const TODO_NOTIFY_TYPES = ['memory-pending', 'decision-pending', 'questionnaire-pending', 'plan-draft']
const ncUnreadOther = computed(() => {
  const total = Number(ncUnread.value || 0)
  const items = Array.isArray(ncItems.value) ? ncItems.value : []
  // 列表还没拉到时（启动瞬间）不吞数字：先按全部算，列表到了再收敛。
  if (!items.length) return total
  const hidden = new Set<string>([
    ...(Array.isArray(ncHidden.value) ? ncHidden.value : []),
    ...(Array.isArray(ncHiddenProjects.value) ? ncHiddenProjects.value : []),
  ].map(String))
  const dup = items.filter((n: any) => {
    if (n?.read) return false
    const type = String(n?.type || '')
    if (!TODO_NOTIFY_TYPES.includes(type)) return false
    if (hidden.has(type) || (n?.project && hidden.has(String(n.project)))) return false
    return ncShowAgent.value || !isAgentOwned(n)
  }).length
  return Math.max(0, total - dup)
})
/** 只列还有数的；为 0 的那类不出现（不拿“0 条”占位，那会被读成“这里有东西”） */
const todoRows = computed(() => ([
  { id: 'signReview', label: '待验收卡 · 等你签字', n: signReviewTasks.value.length, sign: true },
  { id: 'signApprove', label: '待审批卡 · 等你签字', n: signApproveTasks.value.length, sign: true },
  { id: 'signSmap', label: '结构地图提案 · 等你签字', n: signSmapTasks.value.length, sign: true },
  { id: 'signStage', label: '阶段卡待裁决 · 等你签字', n: Number(signPendingStages.value || 0), sign: true },
  { id: 'memory', label: '记忆待审批', n: Number(memPending.value || 0) },
  { id: 'projectMemory', label: '项目记忆待通过', n: Number(pmDraft.value || 0) },
  { id: 'decisions', label: '决策待审批', n: Number(decPending.value || 0) },
  { id: 'questionnaire', label: '问卷待答', n: Number(qnPending.value || 0) },
  { id: 'memo', label: '规划备忘待读', n: Number(memoPending.value || 0) },
  // 2026-12-09：铃铛不再挂数字，未读改从这里进 —— 同一个数字只说一次。
  // 2026-12-13：只算**不在这四类里**的未读，别把记忆/决策/问卷/备忘再算一遍。
  { id: 'notify', label: '其他未读通知', n: Number(ncUnreadOther.value || 0) },
]).filter((r) => r.n > 0))
/** 签字行与处理行分开渲染：签字单独一组（排最前），但总数仍由 todoRows 求和，口径不分叉 */
const todoSignRows = computed(() => todoRows.value.filter((r: any) => r.sign))
const todoHandleRows = computed(() => todoRows.value.filter((r: any) => !r.sign))
const todoSignTotal = computed(() => todoSignRows.value.reduce((s: number, r: any) => s + r.n, 0))
/** 总数由行求和：不再另算一套口径，免得行和角标对不上。 */
const todoTotal = computed(() => todoRows.value.reduce((s, r) => s + r.n, 0))
function goTodo(id: string): void {
  todoOpen.value = false
  // ── 等你签字（2026-12-26）：点一行 = 按那处真身的口径直达，能签的地方就在那里 ──
  // 2026-12-27（用户：“不要自动筛选待验收，实际用起来烦死了，而且和习惯不符”）：
  // 待验收卡只切到看板，不设 curStatus；筛选仍由用户自己选，不再冒出筛选计数紫点。
  if (id === 'signReview') { navigateTo('active'); return }
  if (id === 'signApprove') { curStatus.value = '待审批'; navigateTo('active'); return }
  if (id === 'signSmap') {
    const list = signSmapTasks.value
    if (list.length === 1) { openCard(list[0]); return }
    void openStructMap(); return
  }
  if (id === 'signStage') {
    if (signFirstPlanProject.value) openPlans({ id: signFirstPlanProject.value })
    else switchView('projects')
    return
  }
  if (id === 'memory') { memFocusNonce.value++; switchView('memory'); return }
  if (id === 'projectMemory') { goProjectMemoryDraft(); return }
  if (id === 'decisions') { switchView('decisions'); return }
  if (id === 'questionnaire') { qnOpen.value = true; return }
  if (id === 'notify') { ncToggle(); return }
  if (id === 'memo') {
    // 备忘住在「项目 → 作战计划」；有项目就直达那一页，没有就回项目页（不猜一个项目）
    if (memoFirstProject.value) openPlans({ id: memoFirstProject.value })
    else navigateTo('projects')
  }
}
/** 项目记忆草稿 → 记忆页项目记忆子页签（有草稿就选第一个，没有就只切页） */
function goProjectMemoryDraft(): void {
  openProjectMemory(pmDraftFirstProject.value)
}
/** 问卷「去开施工单」：把这一卷的名字带给决策页做过滤，别让用户在全量决策里找 */
function onOpenWorkOrders(deck: string): void {
  qnOpen.value = false
  qnFocusDeck.value = ''
  void refreshQnPending()
  decisionFocusDeck.value = String(deck || '').trim()
  switchView('decisions')
}
// ── 记忆待审批 · 置顶 / 角标 / 系统通知（2026-11-20）──────────────────────
const memPending = ref(0)
const memPendingLatest = ref<any>(null)
/** 点「去审批」时自增，MemoryView 监听它并切到“待审批”筛选 */
const memFocusNonce = ref(0)
/** 项目页“项目记忆 →”：带上项目 id + 自增序号，MemoryView 切到项目记忆子页签并选中它 */
const memProjectFocus = ref('')
const memProjectFocusNonce = ref(0)
/** 上次通知过的最新待审批文件；同一份不重复弹 */
const memNotifyKey = ref('')
let memPollTimer: any = null
/** 问卷角标轮询（2026-11-28）：新卷可能是 agent 从 MCP 写的，界面不刷新就看不到。
 *  15 秒一次 + 窗口聚焦时补一次；不再只依赖“启动时 / 关弹窗时”两个点。 */
let qnPollTimer: any = null
function onWindowFocusQn(): void { void refreshQnPending() }

/**
 * 切回方寸时补一次「派单队列 + 日志」（2026-12-06 · 暮雨：「DSH 开工后日志仍是待处理」）。
 *
 * 窗口在后台（被 DSH 盖住）时，Chromium 会把 setInterval 节流到 ~60 秒一次 ——
 * 而"派完单切去 DSH 看活、再切回来查状态"正是这条链路最常见的用法。
 * 主进程看门狗负责把状态写对（不受节流）；这里负责**切回来立刻看见**，不等下一拍。
 */
function onWindowFocusLogs(): void {
  void refreshPendingDispatches()
  if (curView.value === 'logs') void loadLogs()
}

async function loadMemoryPending(): Promise<void> {
  try {
    const ov: any = await (window as any).tegula?.memoryOverview?.()
    const n = Number(ov?.pending) || 0
    const latest = ov?.pendingLatest || null
    const prev = memPending.value
    const prevKey = memNotifyKey.value
    memPending.value = n
    memPendingLatest.value = latest
    if (n > 0 && (n > prev || (n === prev && latest?.file && latest.file !== prevKey))) {
      const key = String(latest?.file || `count-${n}`)
      if (n > prev || key !== prevKey) {
        memNotifyKey.value = key
        try {
          const pref: any = await (window as any).tegula?.prefsGet?.()
          if (pref?.memoryNotify !== false) await (window as any).tegula?.memoryNotifyPending?.()
        } catch { /* 通知通道失败不挡界面 */ }
      }
    }
    if (n === 0) { memNotifyKey.value = '' }
  } catch { /* 记忆服务不可用不挡主界面 */ }
}

function goMemoryPending(): void {
  memFocusNonce.value++
  switchView('memory')
}

/** 项目页的“项目记忆 →”：项目记忆住记忆页，不占项目页子页签 */
function openProjectMemory(id: string): void {
  memProjectFocus.value = String(id || '')
  memProjectFocusNonce.value++
  switchView('memory')
}

/** 2026-12-11 H3：旧“作战计划”入口统一走归档页；顶部规划页仍从导航进入。 */
function openLegacyPlanFromPlanning(id: string): void {
  pvSelected.value = String(id || '').trim()
  pvView.value = 'plan'
  navigateTo('projects')
}

const archBusy = ref(false)
/**
 * 生成已耗时（秒）—— 只报**真数字**，不编百分比（模型不回传进度，编一个就是假成功）。
 * 2026-11-05 暮雨第 2 条：“生成过程可能耗时很长（没其他提示，挂着窗口干等）”。
 */
const archElapsed = ref(0)
let archClock: ReturnType<typeof setInterval> | null = null
function startArchClock(): void {
  archElapsed.value = 0
  if (archClock) clearInterval(archClock)
  archClock = setInterval(() => { archElapsed.value += 1 }, 1000)
}
function stopArchClock(): void {
  if (archClock) { clearInterval(archClock); archClock = null }
}
const archGraph = ref<ArchGraph | null>(null)
const archBaseGraph = ref<ArchGraph | null>(null)
const archReview = ref<ArchReview | null>(null)
const archRepairs = ref<string[]>([])
const archProjectId = ref('')
/** 当前图种（2026-12-02 · 卡 ec76ad12）：code / dataflow / system / game。
 *  一张图只回答一类问题；换项目不重置（这是“我这次想看什么图”的选择，不是项目属性）。 */
const archMode = ref<ArchMode>('code')
/** 生成进度（第几次 / 在干嘛）—— 11-03 驳回"挂着窗口干等"，这条是正面回答 */
const archPhase = ref('')
/** 上次生成结果（落盘，重开面板能查到"上次怎么了"） */
const archLast = ref<any>(null)
let archProgressOff: null | (() => void) = null
/** 这张图是哪来的：ai = 模型画且过审；scan = 降级扫描图（2026-11-02） */
const archSource = ref<'' | 'ai' | 'scan'>('')
const archVersion = ref(1)
const archApproved = ref(false)
/** 回放的图是哪次落盘的（2026-11-30）：非空就必须在面板上显示时间，旧图不许冒充现状 */
const archGeneratedAt = ref('')
/**
 * 这张图的 HTML 存在哪（2026-12-07）。
 *
 * 暮雨：「我还是不知道画完的图在哪里，什么都看不到……每次点进去只叫我重新画。」
 * 原来「通过」只是这个文件里的一个 ref（`archApproved`），关窗即丢，而导出又要求先通过 ——
 * 于是画完关窗再进来，永远只剩“请再画一次”。
 * 现在：图一生成就自动落盘成 HTML，路径显示在面板上，一点就能打开。
 */
const archArtifactPath = ref('')
const archStrict = ref(false)
const archExcluded = ref<Array<{ id: string; label: string }>>([])
const archRejects = ref<string[]>([])

/** 把人工剔除应用到底图，并重跑校验（纯函数，不重新扫盘） */
function applyArchFilter(): void {
  const base = archBaseGraph.value
  if (!base) return
  const g = filterArchGraph(base, archExcluded.value.map((x) => x.id))
  archGraph.value = g
  archReview.value = evaluateArchGraph(g)
  archApproved.value = false
}

/** 让 DSH 画图（2026-11-22 · D4「全走 DSH」的真落地）。三条口径与主进程一致：
 *  · 点一下 = 写一份签名派单文件，DSH 开会话读仓库、建草稿卡；方寸进程内零模型调用；
 *  · 回来必须自报来源：ai = DSH 生成且逐条过审；scan = 扫描图；
 *  · 降级不是错误，是"这次没画成"，要说清为什么（派单被拒 / 等不到 / 审计没过）。 */
async function generateSelfArch(feedback = ''): Promise<void> {
  const id = archProjectId.value
  if (!id || archBusy.value) return
  if (archMode.value !== 'code') {
    showToast('这个图种不派单：功能系统 / 玩法循环只按文档、数据流只按调用事实本地出图', 'info')
    return
  }
  archBusy.value = true
  // 派单 + 等草稿要走 DSH 会话，通常以分钟计；按钮上的计时用真数字，不编百分比
  archPhase.value = '生成中…'
  // 进度订阅只挂一次（重开面板不再叠加监听）；按当前项目过滤，避免 A 的进度串到 B
  if (!archProgressOff) {
    archProgressOff = (window as any).tegula.onArchProgress((p: any) => {
      if (p && p.projectId === archProjectId.value) archPhase.value = String(p.text || '')
      // 2026-11-29：派单成功就把人放走 —— 之前要盯着按钮等十几分钟。
      // 2026-12-02：按主进程的 delivery 说话 —— DSH 没开时只能说“已排队”，不许说“已在运行”。
      if (p && p.phase === 'dispatched') {
        showToast(String(p.text || '已发出去 —— 可以去做别的事，回来收图就行'),
          p.delivery === 'queued' ? 'info' : 'success')
      }
    })
  }
  startArchClock()
  try {
    const r: any = await (window as any).tegula.archGenerate(id, feedback, archMode.value)
    if (!r?.ok) { showToast(String(r?.error || '生成失败'), 'error'); return }
    archBaseGraph.value = r.graph
    archGraph.value = r.graph
    archSource.value = r.source === 'ai' ? 'ai' : 'scan'
    archGeneratedAt.value = ''
    archReview.value = evaluateArchGraph(r.graph)
    applyArchFilter()
    // 面板在生成期间被关掉时，结果不能就这么消失 —— 至少留一句话说清"图已经有了、去哪儿看"
    const gone = !archOpen.value ? '（面板已关：重新点“结构地图”就能看到这张图）' : ''
    if (r.cancelled) {
      showToast('已取消等待 —— 没有生成图；如果派单已经发出去，DSH 会话可能还在跑（方寸停不了它）' + gone, 'info')
    } else if (r.source === 'ai' && r.usable === false) {
      // 2026-11-30：证据审计过了 ≠ 图能用。0 连线的草稿在旧代码里会被说成"生成成功"，
      // 用户看到的就是「莫名其妙告诉我通过」。这里把质量结论原样报出来。
      const n = Number(r.review && r.review.errors) || 0
      showToast(`DSH 交回了草稿，但质量硬门没过（${n} 项）—— 这张图不能导出；可驳回重画或点开看缺项` + gone, 'error')
    } else if (r.source === 'ai') {
      showToast(`DSH 生成图：${r.attempts || 1} 次过审${r.repaired ? '（输出被截断，按完整节点收尾）' : ''}` + gone, 'success')
    } else if (String(r.reason || '').indexOf('全走 DSH') >= 0) {
      // 没有 dispatch 通道（MCP / 老调用方）的正常态 —— 不是失败，是"只出扫描图"
      showToast('已按源码重扫：这是扫描图（生成请在项目卡里点「让 DSH 画图」）' + gone, 'success')
    } else {
      // 失败要说清"坏在哪一步"，不是笼统一句"生成失败"（11-03 驳回）
      const k = String(r.failKind || '')
      const why = k === 'not_json' ? 'DSH 没按要求给 JSON'
        : k === 'truncated' ? 'DSH 的输出被截断（话没说完）'
          : k === 'no_content' ? 'DSH 一个字都没返回'
            : k === 'audit_rejected' ? '证据审计没过（节点/连线指不回事实）'
              : k === 'timeout' ? '等不到 DSH 的草稿卡（会话可能没起来 / 还在跑）'
                : k === 'no_dsh' ? 'DSH 派单总闸没开（设置 › Agent › DSH 派单）'
                  : k === 'dispatch_failed' ? '派单没写出去（冷却 / 上限 / 没开 DSH）'
                    : k === 'cancelled' ? '已取消等待'
                      : k === 'call_failed' ? '调用模型失败' : '这次没画成'
      showToast(`已降级为扫描图：${why}${r.reason ? ' —— ' + r.reason : ''}` + gone, 'info')
    }
  } catch (e: any) {
    showToast('生成异常：' + (e?.message || e), 'error')
  } finally {
    archBusy.value = false
    archPhase.value = ''
    stopArchClock()
    // 2026-12-07：生成完**自动把图存成文件**，再把路径交给面板显示。
    // 原来图只活在内存 + JSON 回放里，「通过」又是个 ref，关窗就没了 —— 于是永远只剩"再画一次"。
    // 这一步不花 token、不弹框，只是把已有的图写出去；失败也不该盖住生成结果。
    try { await saveArchArtifact({ silent: true }) } catch { /* 存文件失败不挡生成结果 */ }
    void loadArchLast(id, 'code')
  }
}

/** 取消等待：主进程在轮询里检查；已经派出去的 DSH 会话停不了（如实说，别让用户以为两边都停了） */
async function cancelSelfArch(): Promise<void> {
  const id = archProjectId.value
  if (!id) return
  archPhase.value = '正在取消…'
  try { await (window as any).tegula.archCancel(id) } catch { /* 取消失败 → 让它自己跑完 */ }
}

/** 2026-11-30：回放的图可能比代码旧 —— 给一条**明说会替换**的重扫出口（不花 token、不落盘） */
async function refreshSelfArch(): Promise<void> {
  const id = archProjectId.value
  if (!id || archBusy.value) return
  archBusy.value = true
  try {
    const r: any = await (window as any).tegula.archGet(id, { fresh: true, mode: archMode.value })
    if (!r?.graph) { showToast(String(r?.error || '重扫失败'), 'error'); return }
    archBaseGraph.value = r.graph
    archGraph.value = r.graph
    archReview.value = r.review || evaluateArchGraph(r.graph)
    archRepairs.value = []
    archExcluded.value = []
    archApproved.value = false
    archGeneratedAt.value = ''
    archSource.value = 'scan'
    showToast('已按当前代码重扫（这是临时图；要留存的图请点「让 DSH 画图」）', 'success')
  } catch (e: any) {
    showToast('重扫失败：' + (e?.message || e), 'error')
  } finally {
    archBusy.value = false
  }
}

/** 上次生成结果（关窗/切页后回来能查到"上次怎么了"）；按图种分开看 */
async function loadArchLast(id: string, mode: ArchMode = archMode.value): Promise<void> {
  try {
    const r: any = await (window as any).tegula.archLastRun(id, mode)
    archLast.value = r && r.ok && !r.none ? r : null
  } catch { archLast.value = null }
}

/** 2026-12-07：把当前这张图**落成可双击的 HTML**，并把路径显示出来。
 *  为什么不让用户选位置：弹保存框 = 又要他点一次 + 又要他记路径 —— 他要的是“图在哪”。
 *  项目仓库那份仍走「导出 HTML…」（用户自己选，属于交付）；这里落在方寸数据目录，属于回放。 */
async function saveArchArtifact(opts: { silent?: boolean } = {}): Promise<void> {
  const id = archProjectId.value
  if (!id || archBusy.value) return
  try {
    const r: any = await (window as any).tegula.archSaveArtifact(id, { mode: archMode.value })
    if (!r || r.ok === false) {
      if (!opts.silent) showToast(String(r?.error || '保存失败'), 'error')
      return
    }
    archArtifactPath.value = String(r.path || '')
    if (!opts.silent) showToast('图已存成文件：' + archArtifactPath.value, 'success')
  } catch (e: any) {
    if (!opts.silent) showToast('保存失败：' + (e?.message || e), 'error')
  }
}

/** 打开已经落盘的那张图（用系统默认浏览器） */
async function openArchArtifact(): Promise<void> {
  const id = archProjectId.value
  if (!id) return
  try {
    const r: any = await (window as any).tegula.archOpenArtifact(id, { mode: archMode.value })
    if (!r || r.ok === false) {
      showToast(String(r?.error || '打不开这个文件'), 'error')
      return
    }
    if (r.path) archArtifactPath.value = String(r.path)
  } catch (e: any) {
    showToast('打不开：' + (e?.message || e), 'error')
  }
}

/** 2026-12-07：把「上次存的图在哪」读出来。非阻塞 —— 面板先开，路径晚一帧到没关系。 */
async function loadArchArtifactPath(id: string, mode: ArchMode = archMode.value): Promise<void> {
  try {
    const last: any = await (window as any).tegula.archLastRun(id, mode)
    archArtifactPath.value = last && last.ok && last.artifact ? String(last.artifact) : ''
  } catch { archArtifactPath.value = '' }
}

async function openSelfArch(p: any, opts: { keepExcluded?: boolean } = {}): Promise<void> {
  const id = String(p?.id || p?.name || '').trim()
  if (!id) return
  if (archProjectId.value !== id || !opts.keepExcluded) {
    archExcluded.value = []
    archVersion.value = 1
    archRejects.value = []
    archStrict.value = false
  }
  archProjectId.value = id
  archBusy.value = true
  void loadArchLast(id, archMode.value)
  void loadArchArtifactPath(id, archMode.value)
  void loadArchInbox()
  try {
    const r: any = await (window as any).tegula.archGet(id, { strict: archStrict.value, mode: archMode.value })
    if (r?.graph) {
      archBaseGraph.value = r.graph
      archRepairs.value = Array.isArray(r.repairs) ? r.repairs : []
      archReview.value = r.review || evaluateArchGraph(r.graph)
      archGraph.value = r.graph
      // 2026-11-30：回放上次落盘的图；必须把"哪次落盘"带出去，旧图不许冒充现状
      archGeneratedAt.value = r.cached ? String(r.generatedAt || '') : ''
      archSource.value = r.source === 'ai' ? 'ai' : 'scan'
      applyArchFilter()
      archOpen.value = true
      // 2026-12-07：回放时把「这张图的文件在哪」也带出来 —— 上次存过就直接能打开。
      // ⚠ 必须**不阻塞**面板打开（和上面 `void loadArchLast` 同一模式）：
      //   在这里 await 会把 busy=false 与 archOpen=true 拆成两帧，面板先出现、按钮还是"生成中"。
      // 回放一张**已经有图**的记录时顺手补存一份文件：老记录（这版之前生成的）本来就没有 HTML，
      // 若只路径回放，面板上会一直写着"还没存成文件"，等于没回答"图在哪"。
      void (async () => {
        await loadArchArtifactPath(id, archMode.value)
        if (!archArtifactPath.value && r.cached) {
          try { await saveArchArtifact({ silent: true }) } catch { /* 补存失败不挡看图 */ }
        }
      })()
      if (r.ok === false) showToast(String(r.error || '图没生成完整，缺什么已在面板里列出'), 'info')
      return
    }
    showToast(String(r?.error || '扫不出这个项目的架构图'), 'error')
  } catch (e: any) {
    showToast('生成架构图失败：' + (e?.message || e), 'error')
  } finally {
    archBusy.value = false
  }
}

/** 切图种（2026-12-02 · 卡 ec76ad12）：换模式 = 换一套证据，必须重新取图；
 *  不沿用上一张图的剔除列表（节点 id 都不是同一批），但**不丢用户选的模式**。 */
async function switchArchMode(m: ArchMode): Promise<void> {
  const id = archProjectId.value
  if (!id || archBusy.value || archMode.value === m) return
  archMode.value = m
  archBusy.value = true
  archPhase.value = '按新图种重扫'
  archExcluded.value = []
  archRepairs.value = []
  archRejects.value = []
  archVersion.value = 1
  archApproved.value = false
  archStrict.value = false
  archGeneratedAt.value = ''
  archSource.value = 'scan'
  try {
    const r: any = await (window as any).tegula.archGet(id, { mode: m })
    if (r?.graph) {
      archBaseGraph.value = r.graph
      archGraph.value = r.graph
      archReview.value = r.review || evaluateArchGraph(r.graph)
      archGeneratedAt.value = r.cached ? String(r.generatedAt || '') : ''
      archSource.value = r.source === 'ai' ? 'ai' : 'scan'
      applyArchFilter()
      if (r.ok === false) showToast(String(r.error || '这个图种没画出节点'), 'info')
    } else {
      showToast(String(r?.error || '这个图种没画出节点'), 'info')
    }
    void loadArchLast(id, m)
  } catch (e: any) {
    showToast('切换图种失败：' + (e?.message || e), 'error')
  } finally {
    archBusy.value = false
    archPhase.value = ''
  }
}

/** 这一笔画得不认可：从图里剔掉（只影响这张图，不改仓库、不改数据） */
function excludeArchNode(id: string): void {
  const n = archBaseGraph.value?.nodes.find((x) => x.id === id)
  if (!n) return
  if (!archExcluded.value.some((x) => x.id === id)) archExcluded.value.push({ id, label: n.label })
  applyArchFilter()
  showToast(`已剔除“${n.label}”—— 校验已按新图重跑`, 'success')
}
function restoreArchNode(id: string): void {
  archExcluded.value = archExcluded.value.filter((x) => x.id !== id)
  applyArchFilter()
}

function approveArch(): void {
  if (!archReview.value?.ok) { showToast('校验没过，先重画或剔除问题块', 'error'); return }
  archApproved.value = true
  showToast('已通过这张图 —— 现在可以导出', 'success')
}

/** 驳回：记下理由 → **真的重新派给 DSH** 画一版（不是本地拿旧图收紧） */
async function rejectArch(reason: string): Promise<void> {
  const why = String(reason || '').trim() || '（没写理由）'
  archRejects.value.push(why)
  archStrict.value = true
  archVersion.value += 1
  archApproved.value = false
  showToast(`已驳回第 ${archVersion.value - 1} 版，带着理由让 DSH 重画第 ${archVersion.value} 版…`, 'info')
  await generateSelfArch(why)
}

async function exportSelfArch(): Promise<void> {
  if (!archProjectId.value) return
  if (!archApproved.value) { showToast('先点“通过这张图”再导出', 'info'); return }
  archBusy.value = true
  try {
    const r: any = await (window as any).tegula.archExport(archProjectId.value, {
      strict: archStrict.value,
      mode: archMode.value,
      excluded: archExcluded.value.map((x) => x.id),
    })
    if (r?.canceled) return
    if (!r || r.ok === false) {
      showToast(String(r?.error || '导出失败'), 'error')
      return
    }
    showToast('已导出：' + String(r.path || ''), 'success')
  } catch (e: any) {
    showToast('导出失败：' + (e?.message || e), 'error')
  } finally {
    archBusy.value = false
  }
}

/**
 * 多条日志 → 一份开工单（2026-10-29 暮雨第 6 条）。
 *
 * 真实用法：一条主日志讲这一轮干了什么，另几条是并行通道的进度通知；
 * 只灌主日志，agent 就漏掉并行的另一半 —— 这不是"想要的新功能"，是使用中长出来的需求。
 * 顺序即语义：**先勾选的那条是主日志**，其余会被标成“并行日志”（拼接在 services/logs.injectLogs）。
 */
async function executeLogCleanup() {
  try {
    const result = await window.tegula.logsCleanup()
    const n = Array.isArray(result) ? result.length : 0
    if (n) {
      showToast(`已将 ${n} 条超期日志标为“已归档”（仅改状态，文件未删）`, 'success')
    } else {
      showToast('没有超期日志：需先点“完成”并填保留天数，到期后才会被清理', 'info')
    }
    await loadLogs()
  } catch (e: any) {
    showToast('清理失败：' + (e?.message || e), 'error')
  }
}

// ── Review ─────────────────────────────────────────────────────────

const reviewReason = ref('')
/** 常用驳回理由（2026-10-30 暮雨第 2 条）：不是替他下判断，只是省掉"写作文"这一步 */
const reviewPresets = [
  '看不懂这张卡在说什么',
  '方向就是错的',
  '不需要了 / 先放下',
  '和已有任务重复',
  '验收线不成立',
]

function openReview(t: Task, intent: 'accept' | 'reject' = 'accept') {
  // 待审批 = 审批裁决（批准转正待办 / 驳回）；其余（待验收）= 验收裁决（通过 / 驳回）
  // 2026-10-30（暮雨第 3 条）：卡上直接给“通过 / 驳回”两个入口，靠 intent 决定打开后焦点在哪。
  reviewModal.value = {
    id: t.id,
    title: t.title || t.id,
    kind: t.status === '待审批' ? 'approval' : 'acceptance',
    intent,
  }
  reviewReason.value = ''
  previewTask.value = null
  nextTick(() => {
    const box = document.getElementById('review-modal')
    if (!box) return
    if (intent === 'reject') {
      const ta = box.querySelector('textarea') as HTMLTextAreaElement | null
      ta?.focus()
    } else {
      const ok = box.querySelector('.acts .ok') as HTMLButtonElement | null
      ok?.focus()
    }
  })
}

/**
 * 直接驳回（2026-10-30 暮雨第 2 条）—— 任何非终态卡都能退，不要求它先到“待验收”。
 * 与 openReview 的区别只在 kind：这里没有“通过”按钮，也不会写审批/验收措辞。
 */
function openDirectReject(t: Task): void {
  reviewModal.value = { id: t.id, title: t.title || t.id, kind: 'direct', intent: 'reject' }
  reviewReason.value = ''
  previewTask.value = null
  nextTick(() => {
    const ta = document.querySelector('#review-modal textarea') as HTMLTextAreaElement | null
    ta?.focus()
  })
}

// ── 驳回理由就地编辑（2026-10-30 暮雨第 2 条：不可编辑 / 点完看不见）──
const rejectEdit = ref(false)
const rejectEditText = ref('')
const rejectSaving = ref(false)
/** 驳回理由：新卡读独立字段；老卡没有这个字段，回退到结果记录里最后一条驳回（不然会误报"没写理由"） */
function rejectReasonOf(t: any): string {
  if (!t) return ''
  const direct = String(t.reject_reason ?? t.fm?.reject_reason ?? '').trim()
  if (direct) return direct
  return lastRejectReason(t.result_log ?? t.fm?.result_log ?? '')
}
// 换一张卡时收起上一条的就地编辑态（否则会把 A 的理由框带到 B 上）
watch(() => previewTask.value?.id, () => { rejectEdit.value = false; rejectEditText.value = '' })

function startRejectEdit(): void {
  rejectEditText.value = rejectReasonOf(previewTask.value)
  rejectEdit.value = true
}

async function saveRejectEdit(): Promise<void> {
  const t = previewTask.value
  if (!t) return
  rejectSaving.value = true
  try {
    const r: any = await window.tegula.editTask(t.id, { reject_reason: rejectEditText.value })
    if (!r?.ok) { showToast(`保存失败：${r?.error || '未知原因'}`, 'error'); return }
    // 主进程只回 ok；预览这里的值与列表都刷新一次（不拿本地串假装保存成功）
    ;(previewTask.value as any).reject_reason = rejectEditText.value
    rejectEdit.value = false
    showToast('驳回理由已更新（状态没动）', 'success')
    loadAll()
  } catch (e: any) {
    showToast(`保存异常：${e?.message || e}`, 'error')
  } finally {
    rejectSaving.value = false
  }
}

async function acceptTask() {
  if (!reviewModal.value) return
  // 2026-09-25（用户第 7 条）：通过也带上结论 → 主进程写入结果记录留痕
  const isApproval = reviewModal.value.kind === 'approval'
  const id = reviewModal.value.id
  const title = reviewModal.value.title
  const snap = snapOfTask(id)
  const result = await window.tegula.reviewAccept(id, reviewReason.value)
  if (result.ok) {
    showToast(isApproval ? '已批准 —— 已转正为“待办”' : '已通过', 'success')
    reviewModal.value = null
    loadAll()
    // 2026-10-30 暮雨第 5 条：误点“通过”必须能一键撤回（含结果记录，不只是改状态）
    if (snap) {
      offerUndo(`已通过“${title}”`, async () => {
        await restoreTaskSnap(id, snap)
        showToast('已撤回：回到点“通过”之前的状态', 'success')
      })
    }
  } else {
    showToast(result.error || '操作失败', 'error')
  }
}

async function rejectTask() {
  if (!reviewModal.value) return
  // 2026-10-30 暮雨第 2 条：理由**可选**。留空也是一次有效驳回，卡上会标“没写理由”。
  const kind = reviewModal.value.kind
  const id = reviewModal.value.id
  const title = reviewModal.value.title
  // 2026-11-21 暮雨：「退回待办已经没有任何意义，驳回就是驳回。」
  // 不再搬状态：驳回后 AI 直接读这张卡（next/list_tasks 已把驳回列入可执行）。
  const snap = snapOfTask(id)
  const result: any = kind === 'direct'
    ? await window.tegula.rejectTaskDirect(id, reviewReason.value)
    : await window.tegula.reviewReject(id, reviewReason.value)
  if (result.ok) {
    showToast('已驳回 —— AI 下次取活会直接读这张卡和理由返工', 'success')
    reviewModal.value = null
    loadAll()
    if (snap) {
      offerUndo(`已驳回“${title}”`, async () => {
        await restoreTaskSnap(id, snap)
        showToast('已撤回：这张卡回到驳回之前', 'success')
      })
    }
  } else {
    showToast(result.error || '操作失败', 'error')
  }
}

// ── Drag and drop ───────────────────────────────────────────────────────

function onDragStart(e: DragEvent, id: string) {
  draggingId.value = id
  // 2026-11-21：多选态拖其中一张 = 整组一起走（此前只动被拖那张）。
  // 只在“批量模式 + 被拖的这张确实在选中集里 + 选中多于一张”时成组；否则维持单选。
  draggingIds.value = (batchMode.value && selectedBatch.value.includes(id) && selectedBatch.value.length > 1)
    ? [...selectedBatch.value]
    : [id]
  // 拖拽一开始就把悬停浮层收掉：否则它会挂在屏幕上跟着拖（浮层只在 hover 里生成，
  // 但拖拽期间鼠标会离开卡、也可能不触发 mouseleave，干脆在这里主动清一次）
  onCardLeave()
  e.dataTransfer?.setData('text/plain', id)
  // 1x1 透明像素作为拖拽图像，消除系统默认的半透明"分身"幻影
  const img = new Image()
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setDragImage(img, 0, 0)
  }
}

function onDragOver(e: DragEvent, status: string) {
  dragoverCol.value = status
  if (e.dataTransfer) {
    e.dataTransfer.dropEffect = 'move'
  }
}

async function onDrop(e: DragEvent, status: string) {
  e.preventDefault()
  const id = draggingId.value || e.dataTransfer?.getData('text/plain')
  const ids = draggingIds.value.length ? [...draggingIds.value] : (id ? [String(id)] : [])
  const primary = id ? String(id) : (ids[0] || '')
  if (ids.length > 1) {
    // 多选拖拽（2026-11-21）：一次 batchEdit 把整组移到目标列；可整体撤销。
    const snaps = ids.map((x) => ({ id: x, snap: snapOfTask(x) })).filter((x) => x.snap)
    try {
      const result: any = await window.tegula.batchEdit(ids, { status })
      const fails = Array.isArray(result?.fails) ? result.fails : []
      if (fails.length === 0) {
        showToast(`已移动 ${ids.length} 张到“${status}”`, 'success')
      } else {
        showToast(`已移动 ${ids.length - fails.length} 张，${fails.length} 张失败`, 'error')
      }
      if (snaps.length) {
        offerUndo(`把 ${ids.length} 张拖到“${status}”`, async () => {
          for (const s of snaps) await restoreTaskSnap(s.id, s.snap)
          showToast('已撤回：整组回到拖拽前', 'success')
        })
      }
      selectedBatch.value = []
    } catch (err) {
      showToast(`批量移动失败: ${err}`, 'error')
    }
  } else if (primary) {
    const snap = snapOfTask(primary)
    const title = String(tasks.value.find((x: any) => x.id === primary)?.title || primary)
    try {
      const result = await window.tegula.moveStatus(primary, status)
      if (result.ok) {
        showToast(`已移动到“${status}”`, 'success')
        // 拖拽最容易手滑跨列：可撤（2026-10-30 暮雨第 5 条）
        if (snap && snap.status !== status) {
          offerUndo(`“${title}”拖到“${status}”`, async () => {
            await restoreTaskSnap(primary, snap)
            showToast(`已撤回：回到“${snap.status}”`, 'success')
          })
        }
      } else {
        showToast(`移动失败: ${result.error || '未知错误'}`, 'error')
      }
    } catch (err) {
      showToast(`移动失败: ${err}`, 'error')
    }
  }
  draggingId.value = null
  draggingIds.value = []
  dragoverCol.value = null
  void loadAll()
}

// ── Batch mode ──────────────────────────────────────────────────────────

function toggleBatchMode() {
  batchMode.value = !batchMode.value
  if (!batchMode.value) selectedBatch.value = []
}

function toggleBatchSelect(id: string) {
  const idx = selectedBatch.value.indexOf(id)
  if (idx >= 0) selectedBatch.value.splice(idx, 1)
  else selectedBatch.value.push(id)
}

function toggleSelectAll() {
  if (selectedBatch.value.length === filteredTasks.value.length) {
    selectedBatch.value = []
  } else {
    selectedBatch.value = filteredTasks.value.map(t => t.id)
  }
}

// ── Project view ────────────────────────────────────────────────────────

/**
 * 点项目卡/项目名 = 进这个项目的详情（卡 006 拍板 A）。
 * 之前是 `curProj + navigateTo('active')` —— Quartz 这类 0 卡项目点进去必然是空看板，
 * 用户原话“点『调整某项目』应到项目详情/配置，不是空看板”。
 * ⚠ 只切内存不写 prefs：摆法是用户偏好，点卡是浏览动作（同 tripOpenRow 的裁决）。
 */
function openProject(p: any) {
  pvSelected.value = p.id
  pvView.value = 'master'
  if (curView.value !== 'projects') navigateTo('projects')
}

/**
 * “📦 任务 / 看任务”按钮的去向 —— 语义就是去看任务列表，
 * 保留原“跳看板”的行为。点卡进详情、点按钮进看板，两条路分开。
 */
function openProjectTasks(p: any) {
  // 从项目页跳过来 = 只看这一个项目（把之前攒的多选覆盖掉，不然会莫名其妙看到别的项目）
  curProjs.value = [p.id]
  navigateTo('active')
}

function openProjectInSettings(p: Project) {
  // 详情渲染在项目页签里，不关设置会被遮罩整个挡住
  showSettings_.value = false
  pvSelected.value = p.id
  pvView.value = 'master'
  if (curView.value !== 'projects') navigateTo('projects')
  showToast(`已打开项目详情：${p.name || p.id}`, 'info')
}

// ── AI 规划弹窗已删（2026-11-20 · D-149）────────────────────────────────
// 定案：全走 DSH 调用，桌面 GUI 不再用方寸内置模型做规划；MCP 的 plan_draft
// 保留作其他平台弱支持（D-153），不在本文件里。
// 整条退役：项目页「✨ AI 规划」入口、弹窗、`llm:planToDraft` /
// `llm:draftProjectBrief` 两个 IPC 一起删了 —— 不做“只删界面、后端留个口”的半截退役。
// 规划正路：项目页「让 DSH 做规划」（派单通道 `context:dispatchDsh`）。
/** 花销可见（方案红线）：把主进程回传的 usage 拼成人话，null 全缺返回空串不凑数 */
function aiUsageTail(u: any): string {
  if (!u) return ''
  const parts: string[] = []
  if (typeof u.promptTokens === 'number') parts.push(`入 ${u.promptTokens}`)
  if (typeof u.completionTokens === 'number') parts.push(`出 ${u.completionTokens}`)
  if (typeof u.totalTokens === 'number') parts.push(`共 ${u.totalTokens}`)
  return parts.length ? ` · tokens ${parts.join('/')}` : ''
}

// ── 文档拆卡 UI（2026-10-17 四件补立项之二；2026-11-20 D-150 改 DSH 派单）──
// 方寸不再调自己的模型：只把「任务书 + 文档原文」写成派单，DSH 里开会话去拆。
const aiDocForm = ref<{ id: string; name: string; doc: string } | null>(null)
const aiDocBusy = ref(false)

function openAiDoc(p: any) {
  aiDocForm.value = { id: p.id, name: p.name || p.id, doc: '' }
}

function closeAiDoc() {
  if (aiDocBusy.value) return
  aiDocForm.value = null
}

/** 粘贴文档 → 写一份 DSH 派单（D-150）。成功即关窗；DSH 里会冒出新会话。 */
async function runDocToDsh() {
  const f = aiDocForm.value
  if (!f || aiDocBusy.value || !f.doc.trim()) return
  if (!(await costAsk({
    title: '文档拆卡',
    detail: '这会写一份派单，并在 DSH 里开一个新会话；DSH 会用你配置的模型拆卡，可能产生真实费用。',
    confirmText: '继续（会开 DSH 会话）',
  }))) return
  aiDocBusy.value = true
  try {
    const msg = [
      '【这次要做的事】把下面这份文档拆成最多 20 张“待审批”任务卡。',
      '每张卡写清：标题、优先级（高/中/低）、标签、方案、结果记录里的验收判据；',
      '背景、感想、已完成事项跳过；不要重复项目里已有的未完成卡；',
      '用 fangcun_write 落成“待审批”，不要设完成/驳回。',
      '',
      '【文档原文开始】',
      f.doc.trim(),
      '【文档原文结束】',
    ].join('\n')
    const r: any = await window.tegula.dispatchMessageDsh(f.id, 'work', msg)
    if (r?.ok) {
      showToast(`已把文档拆卡任务发给 DSH（${r.chars || 0} 字派单）—— DSH 里会冒出新会话`, 'success')
      aiDocForm.value = null
    } else {
      showToast(r?.error || '派单失败', 'error')
    }
  } catch (e: any) {
    showToast(`派单失败：${e?.message || e}`, 'error')
  } finally {
    aiDocBusy.value = false
  }
}

// ── 挂机提醒设置（2026-10-17 四件补立项④）──────────────────────────────
// 判定与弹窗全在主进程（main/services/idleReminder.ts，powerMonitor 空闲检测）；
// 这里只是 prefs 读写壳。保存即时生效（主进程每轮轮询现读 prefs.json，无需重启）。
const idleCfg = ref<{ enabled: boolean; thresholdMin: number }>({ enabled: true, thresholdMin: 30 })
const idleSaving = ref(false)

/** AI 用量（2026-10-17 第 10 条）：null = 还没查过（界面要说"还没查过"，不是显示 0 装成"花销为 0"） */
const usageStats_ = ref<any>(null)

async function loadUsageStats(days = 30): Promise<void> {
  try {
    const r: any = await window.tegula.llmUsageStats?.(days)
    if (r) {
      usageStats_.value = r
    } else {
      showToast('主进程没有返回用量数据（主进程可能是旧版本，请托盘退出后重启）', 'error')
    }
  } catch (e: any) {
    showToast(`读取用量失败：${e?.message || e}`, 'error')
  }
}

async function idleLoad() {
  try {
    const p: any = await window.tegula.prefsGet()
    const v = p?.idleReminder || {}
    idleCfg.value = {
      enabled: v?.enabled !== false,
      thresholdMin: Math.max(5, Number(v?.thresholdMin) || 30),
    }
  } catch { /* 缺省兜底：开+30 分钟 */ }
}

async function idleSave() {
  if (idleSaving.value) return
  idleSaving.value = true
  try {
    const thresholdMin = Math.max(5, Math.round(Number(idleCfg.value.thresholdMin) || 30))
    idleCfg.value.thresholdMin = thresholdMin
    await window.tegula.prefsSet('idleReminder', { enabled: idleCfg.value.enabled, thresholdMin })
    showToast(`挂机提醒已${idleCfg.value.enabled ? '保存' : '关闭'}（${idleCfg.value.enabled ? `离开 ${thresholdMin} 分钟后提醒` : '不再轮询'}，即时生效）`, 'success')
  } catch (e: any) {
    showToast(`保存失败：${e?.message || e}`, 'error')
  } finally {
    idleSaving.value = false
  }
}

// ── 规划管理（2026-10-16 第 1 项）：接 createPlan/listPlans/getPlan/decidePlanPoint 四条通道。
//    后端 10-11 起全就绪（main+preload），渲染层此前零调用=死通道；本窗补上开关。
const plansModal = ref<{ id: string; name: string } | null>(null)
const planList = ref<any[]>([])
const planListBusy = ref(false)
const planDetail = ref<{ id: string; plan: any } | null>(null)
const planCreating = ref(false)
const planForm = ref<{ title: string; objective: string; milestones: string; dps: { question: string; options: string }[] }>(
  { title: '', objective: '', milestones: '', dps: [{ question: '', options: '' }] })

/** plan_status → 人话（后端存英文四态；界面只说中文） */
function planStatusLabel(s: any): string {
  return ({ draft: '草稿', active: '进行中', achieved: '已达成', abandoned: '已放弃' } as any)[s] || (s || '草稿')
}
function planWhen(iso: string): string {
  const t = Date.parse(iso)
  return isNaN(t) ? '' : new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

async function openPlans(p: any) {
  // 2026-12-11 H3：项目页旧“作战计划”子页签已移除；备忘/草案这类旧页内容
  // 仍从“归档页”进（规划页脚提供入口），不占项目页子页签。
  const id = String(p?.id || '').trim()
  if (!id) return
  plansModal.value = null
  openLegacyPlanFromPlanning(id)
}
function closePlans() {
  plansModal.value = null
}
/** 列表 = 全部规划里筛本项目的（listPlans 返回全库 plan 型任务，按 fm.project 归位） */
async function refreshPlans() {
  if (!plansModal.value) return
  planListBusy.value = true
  try {
    const all: any[] = await window.tegula.listPlans()
    planList.value = all.filter((t: any) => (t.fm?.project || '') === plansModal.value!.id)
  } finally {
    planListBusy.value = false
  }
}
function startPlanCreate() {
  planCreating.value = true
  planForm.value = { title: '', objective: '', milestones: '', dps: [{ question: '', options: '' }] }
}
/** 里程碑“名称|截止”逐行拆；决策点问题+选项逐行拆；空段过滤（标题必填，其余可空） */
async function submitPlan() {
  if (!plansModal.value) return
  const f = planForm.value
  if (!f.title.trim()) return
  const milestones = f.milestones.split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => { const [name, deadline] = l.split('|'); return { name: (name || '').trim(), deadline: (deadline || '').trim() } })
    .filter((m: any) => m.name)
  const decisions = f.dps
    .map((d: any) => ({ question: d.question.trim(), options: d.options.split('\n').map((s: string) => s.trim()).filter(Boolean) }))
    .filter((d: any) => d.question && d.options.length)
  try {
    const r: any = await window.tegula.createPlan({ title: f.title.trim(), project: plansModal.value.id, objective: f.objective.trim(), milestones, decisions })
    showToast(`规划已建（${r.id}）——决策点逐个选定后自动转“进行中”`, 'success')
    planCreating.value = false
    await refreshPlans()
  } catch (e: any) {
    showToast(`建规划失败：${e?.message || e}`, 'error')
  }
}
async function openPlanDetail(id: string) {
  try {
    const r: any = await window.tegula.getPlan(id)
    if (!r) { showToast('规划不存在（可能已删）', 'error'); return }
    planDetail.value = { id, plan: r.plan }
  } catch (e: any) {
    showToast(`读规划失败：${e?.message || e}`, 'error')
  }
}
function backPlanList() {
  planDetail.value = null
}
/** 决策点选定：调完重读详情——留痕（chosen/decidedAt）与“全定完自动转进行中”当场可见 */
async function decideDp(dp: any, choice: string) {
  const d = planDetail.value
  if (!d) return
  try {
    const r: any = await window.tegula.decidePlanPoint(d.id, dp.id, choice)
    if (r?.ok === false) { showToast(r.error || '留痕失败', 'error'); return }
    await openPlanDetail(d.id)
  } catch (e: any) {
    showToast(`留痕失败：${e?.message || e}`, 'error')
  }
}

/**
 * 新建项目：真正写入 registry.yaml。
 * 此前是 `prompt('项目名称：')` + "项目添加功能开发中" —— 双重不可用：
 * prompt 在 Electron 里直接抛错（连提示都弹不出来），而且功能本来就没实现。
 */
function openNewProject() {
  projForm.value = { id: '', name: '', repo: '', description: '', shapeId: '' }
  projGuard.open(projForm.value)
}

/** 2026-12-22：从一份已签收的筹划来新建项目 —— 复用同一张登记弹窗，能预填的都预填。 */
function openNewProjectFromShape(record: any): void {
  const rec = record && typeof record === 'object' ? record : {}
  const id = String(rec.id || '').trim()
  const title = String(rec.title || rec.idea || '新项目').trim()
  projForm.value = {
    id,
    name: title,
    repo: '',
    description: String(rec.idea || '').replace(/\r?\n/g, ' ').slice(0, 300),
    shapeId: id,
  }
  projGuard.open(projForm.value)
}

async function confirmNewProject() {
  const f = projForm.value
  if (!f || projCreating.value) return
  if (!f.id.trim()) {
    showToast('项目 ID 不能为空', 'error')
    return
  }
  projCreating.value = true
  try {
    const r: any = await window.tegula.registryAddProject({
      id: f.id.trim(),
      name: f.name.trim() || f.id.trim(),
      repo: f.repo.trim(),
      description: f.description.trim(),
    })
    if (r && r.ok) {
      if (f.shapeId) {
        try {
          const lr: any = await window.tegula.shapeLinkProject(f.shapeId, f.id.trim())
          if (lr && lr.ok === false) showToast('项目已登记，但筹划记录没挂上：' + (lr.error || '未知原因'), 'error')
        } catch (e: any) {
          showToast('项目已登记，但筹划记录没挂上：' + (e?.message || e), 'error')
        }
      }
      showToast('项目已登记。它现在还没有任务卡、文件夹 30 天内也没有提交，所以默认不会出现在“在途一屏”—— 想在屏上看到它，去“显示设置”放宽门槛，或改成“手动指定”勾上它', 'success')
      projForm.value = null
      await loadAll()
      // 2026-10-05 用户“添加完项目刷新几遍根本看不到”：项目列表刷新了，但这一屏的数据
      // 是**独立一次聚合**，不跟着 loadAll 走 —— 所以这里必须显式再拉一次。
      if (pvView.value === 'trip') await loadTripBoard()
    } else {
      showToast('登记失败：' + ((r && r.error) || '未知错误'), 'error')
    }
  } catch (e: any) {
    showToast('登记失败：' + (e?.message || '未知错误'), 'error')
  } finally {
    projCreating.value = false
  }
}

// ── Launchpad ─────────────────────────────────────────────────────────

function openAddApp() {
  editApp_.value = { name: '', path: '', description: '', argsText: '', isNew: true }
  appGuard.open(editApp_.value)
}

function openEditApp(app: any) {
  editApp_.value = { ...app, argsText: Array.isArray(app.args) ? app.args.join(' ') : '', isNew: false }
  appGuard.open(editApp_.value)
}

/* ⚠ 2026-10-16（用户第 2 条）：`appObservedText`（卡片上"上次启动观测到 :xxxx"）
   与 `describeCmd`（服务页应用行的"启动命令"标签）一并删掉 ——
   启动台不再显示端口，服务页不再列应用。两者都是"端口中心"模型的残留。 */

/** 打开某个启动台应用所在的文件夹（复用既有 launchpadOpenFolder 通道） */
async function openAppFolder(app: any): Promise<void> {
  const p = folderOfPath(app?.path || app?.cmd || '')
  if (!p) { showToast('这条登记没有可打开的路径', 'error'); return }
  const r: any = await window.tegula.launchpadOpenFolder(p)
  if (r && r.ok === false) showToast(`打开失败：${r.message || r.error || '未知原因'}`, 'error')
}

/** 从“文件路径”推出“所在文件夹”（渲染层没有 node:path，自己切；路径本身是目录就原样返回） */
function folderOfPath(raw: string): string {
  const s = String(raw || '').trim().replace(/[\\/]+$/, '')
  if (!s) return ''
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'))
  if (i < 0) return s
  return s.slice(0, i)
}

async function saveEditApp() {
  const e = editApp_.value
  if (!e.name || !e.path) {
    showToast('名称和路径必填', 'error')
    return
  }
  // 路径直接进 cmd（执行器按扩展名分派）；参数可选
  const args = String(e.argsText || '').trim()
    ? String(e.argsText).trim().split(/\s+/).filter(Boolean)
    : undefined
  const app = { name: e.name, path: e.path, cmd: e.path, args, description: e.description }
  if (e.isNew) {
    await window.tegula.launchpadAddApp(app)
  } else {
    await window.tegula.launchpadUpdateApp(e.id, app)
  }
  editApp_.value = null
  showToast(e.isNew ? '已添加' : '已更新', 'success')
  loadLaunchpad()
}

/** 启动台卡片右键菜单的动作分发（AppCardMenu 只报"点了哪一项"，动作留在这里） */
function onAppMenuPick(payload: { app: any; action: string }): void {
  const { app, action } = payload || ({} as any)
  if (!app) return
  if (action === 'launch') { void launchAppClick(app); return }
  if (action === 'edit') { openEditApp(app); return }
  if (action === 'folder') { void openAppFolder(app); return }
  if (action === 'delete') { void askRemoveApp(app) }
}

/** 卡片上的 🗑 / 右键“删除”都走这里 —— 只为把"删的是什么"说清楚 */
function askRemoveApp(app: any): void {
  void removeApp(app?.id, app?.name)
}

async function removeApp(id: string, name?: string) {
  if (!await askConfirm(`删掉“${name || id}”这条登记？\n\n只删登记，磁盘上的应用文件不受影响。`)) return
  await window.tegula.launchpadRemoveApp(id)
  editApp_.value = null
  showToast(`已删除登记：${name || id}`, 'success')
  loadLaunchpad()
}

async function browseAppPath() {
  const result = await window.tegula.browseFile()
  if (result) {
    editApp_.value.path = result
  }
}

function openConfigPath() {
  window.tegula.launchpadOpenFolder(launchpadConfigPath.value)
}

function refreshApps() {
  loadLaunchpad()
  showToast('已刷新', 'info')
}

/** 正在启动的应用 id（防连点起两份；纯内存，6 秒自动放开） */
const launchingApps = new Set<string>()

async function launchAppClick(app: any) {
  const t: any = (window as any).tegula || {}
  // 防重入（2026-10-17）：主进程现在会等 1.5 秒复查进程再返回，这期间连点会**起两份**。
  // 用 id 记在内存里，超时自动放开（不落盘：这是瞬时状态）。
  const key = String(app?.id || app?.name || '')
  if (key && launchingApps.has(key)) {
    showToast(`“${app.name || key}”正在启动，稍等`, 'info')
    return
  }
  if (key) {
    launchingApps.add(key)
    setTimeout(() => launchingApps.delete(key), 6000)
  }
  // 先给一句"正在启动"：复查要等 1.5 秒，没有这句话用户会以为没点上
  showToast(`正在启动：${app?.name || app?.id || ''}…`, 'info')
  // 先落一条“渲染层点了启动”的痕迹再调主进程。
  // 理由：2026-09-25 用户报“启动台依旧报错”，但日志里**一条 launchpad 记录都没有** ——
  // 分不清是"没点"还是"点了但主进程没收到/主进程是旧代码"。这条线一写，两种情况立刻可分。
  try {
    await t.applogWrite?.('INFO', 'launchpad-ui', `点击启动：${app?.name || app?.id || '(未知)'}`,
      JSON.stringify({ cmd: app?.cmd, path: app?.path, hasLaunchApi: typeof t.launchpadLaunchApp === 'function' }))
  } catch { /* 日志写不进去也不能挡住启动 */ }

  if (typeof t.launchpadLaunchApp !== 'function') {
    if (key) launchingApps.delete(key)
    const msg = '当前运行的主进程/预加载是旧版本，没有启动台接口 —— 请托盘右键“退出”后重新启动'
    showToast(msg, 'error')
    appErrors.value.push({ scope: 'launchpad', message: msg, at: Date.now() })
    return
  }
  try {
    // app 是 v-for 出来的 Vue 响应式代理 —— 必须去代理后才能过 contextBridge，
      // 否则在渲染层就抛 "An object could not be cloned."，主进程完全收不到（见 shared/plain.ts）
      const result = await window.tegula.launchpadLaunchApp(toPlain(app))
    showToast(result.message, result.ok ? 'success' : 'error')
    if (!result.ok) {
      // 失败就别占着"正在启动"的名额 —— 用户要能立刻再试一次
      if (key) launchingApps.delete(key)
      // 失败把“启动了什么”也带上，并留一条错误条 + 日志可查
      appErrors.value.push({
        scope: 'launchpad',
        message: `启动“${app.name}”失败：${result.message}（命令：${app.cmd || app.path}）`,
        at: Date.now(),
      })
    }
  } catch (e: any) {
    if (key) launchingApps.delete(key)
    const msg = `启动“${app.name}”失败：${e?.message || e}（命令：${app.cmd || app.path}）`
    showToast(msg, 'error')
    appErrors.value.push({ scope: 'launchpad', message: msg, at: Date.now() })
  }
}

// ── Settings / Backup ──────────────────────────────────────────────────

// ── 版本与更新（2026-09-22 用户第 2 条：设置里看不到版本，也没有检查更新）──
// updater IPC（update:check / download / quitAndInstall）一直都在（updater.ts），
// 只是渲染层从未消费。这里补上 UI 消费：当前版本 + 检查更新 + 下载 + 安装。
const appVersion = ref('')
const updateState = ref<{ checked: boolean; busy: boolean; available: boolean; downloaded: boolean; version: string; msg: string }>({
  checked: false, busy: false, available: false, downloaded: false, version: '', msg: '',
})

async function loadAppVersion(): Promise<void> {
  try {
    const v = await (window as any).tegula.getAppVersion()
    appVersion.value = String(v || '')
  } catch { appVersion.value = '' }
}

async function checkUpdate(): Promise<void> {
  const t: any = (window as any).tegula || {}
  updateState.value.busy = true
  updateState.value.checked = false
  updateState.value.msg = '检查中…'
  try {
    await t.updateCheck()
    // 结果经 onUpdateAvailable / onUpdateNotAvailable 事件回调（见 onMounted 订阅）
    // 2026-09-23（用户第 5 条）：检查完成后给明确反馈，不再静默
  } catch (e: any) {
    updateState.value.msg = '检查失败：' + (e?.message || e)
    updateState.value.checked = true
    updateState.value.busy = false
    showToast('检查失败：' + (e?.message || e), 'error')
  }
}

async function downloadUpdate(): Promise<void> {
  const t: any = (window as any).tegula || {}
  updateState.value.busy = true
  try {
    await t.updateDownload()
    updateState.value.msg = '下载中…（进度见通知）'
  } catch (e: any) {
    updateState.value.msg = '下载失败：' + (e?.message || e)
  } finally {
    updateState.value.busy = false
  }
}

function installUpdate(): void {
  const t: any = (window as any).tegula || {}
  try { t.updateQuitAndInstall() } catch { /* ignore */ }
}

function showSettings() {
  loadPolicyMap()
  showSettings_.value = true
  // 打开设置时同步备份配置与历史
  bkMsg.value = ''
  bkLoadConfig()
  bkLoadList()
  bkRefreshStatus()
  // Git 通道的状态也一样：进门就刷（否则“令牌已保存”会被显示成没保存 —— 界面说假话）
  void loadGitStatus()
  // 体积报告：进门就拉（"包为什么大"得能当场看到，而不是等打完包才发现）
  void bkLoadSizeReport()
  // 模型单价：进门就拉（空表也是信息 —— 说明现在是"一律未折算"）
  void loadPrices()
  // 诊断页（上次停在诊断时直接进它 —— 那三块要当场有数）
  if (settingsTab.value === 'diag') void loadDiag()
  // ⚠ 合入（2026-10-12）：这一行是外部整包加的，与上面三条**并列不冲突** ——
  //   两边都是"打开设置页时进门就刷"的条目，合并时保留全部四条（缺谁谁就"界面说假话"）。
  //   这条纪律本身就是从"懒加载导致界面说假话"那几次事故里来的（见 MEMORY 第 5.8 条）。
  idleLoad()  // 挂机提醒（2026-10-17）：同纪律，进门就刷，别显示上一次的旧值
}

/** ai-trace 的 ts 有两种历史格式（带 Z / 不带 Z，见主进程 parseTs 注释）。
 *  无标记的按 UTC 解释，与主进程口径一致 —— 否则这里又会差 8 小时。 */
function fmtShort(ts: string): string {
  const s = String(ts || '').trim()
  if (!s) return '—'
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/.test(s)
  const t = Date.parse(hasTz ? s : s + 'Z')
  if (!Number.isFinite(t)) return s
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

// ── 决策卡（2026-10-12 AI 规划包第 3 件；2026-10-14 整块切到组件）──────────
// 数据真身在主进程（data/decisions.ts，与 Python CLI 双腿同文件）；
// 视图本体（状态、IPC 读写、渲染）已搬到 `components/DecisionBoard.vue` ——
// 搬走的理由见模板里那段注释（Tailwind `content` 不能扫 App.vue）。
// ⚠ 这里**不再留**任何 dec* 状态或函数：留着就是"定义零引用"的死代码，
//   `check-template-bindings` 会判红。数据加载改由组件 onMounted 承担（进门即拉）。

async function triggerBackup() {
  if (bkBusy.value) return
  bkBusy.value = true
  try {
    // 走新的备份链路：零依赖 zip 打包 → 自校验 → 本地 → WebDAV → 核对
    const r = await window.tegula.backupRun()
    const res = r.result
    if (r.ok && res) {
      backupInfo.value = { path: res.localPath, sizeKB: Math.round(res.localBytes / 1024) }
      const cloud = res.remotePath ? ' · 已上云' : (res.warnings && res.warnings.length ? ' · 仅本地' : '')
      const zipMB = res.localBytes ? ' · 包 ' + (res.localBytes / 1024 / 1024).toFixed(1) + ' MB' : ''
      showToast(`备份成功 · ${res.files} 个文件${zipMB}${cloud}`, 'success')
    } else {
      const first = (res && res.errors && res.errors[0]) || r.error || '未知错误'
      showToast('备份失败：' + first, 'error')
    }
    await bkLoadList()
    await bkRefreshStatus()
    void bkLoadSizeReport()
  } finally {
    bkBusy.value = false
  }
}

/**
 * 打开“最近一次备份”所在目录。
 * 2026-09-22：这个函数此前**定义了但没有任何入口**（死代码）—— 已接到备份区按钮上。
 * 顺带把原来只认 `\` 的切分改成跨平台（用正则去掉最后一段路径）。
 */

function showBackup() {
  triggerBackup()
}

function exportTasksToFile() {
  // 2026-12-13（审计）：不再偷偷落默认下载目录 —— 走系统“另存为”，用户选目录。
  window.tegula.exportTasksSave().then((result: any) => {
    if (result.ok) {
      showToast(`已导出 ${result.count} 个任务到 ${result.path}`, 'success')
    } else if (!result.canceled) {
      showToast('导出失败：' + (result.error || '未知原因'), 'error')
    }
  })
}

function importTasksFromFile() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json'
  input.onchange = (e: any) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev: any) => {
      try {
        const data = JSON.parse(ev.target.result)
        if (!Array.isArray(data)) { showToast('格式错误：需要 JSON 数组', 'error'); return }
        window.tegula.importTasks(data).then((res: any) => {
          if (res.ok) { showToast(`已导入 ${res.imported} 个任务`, 'success'); loadAll() }
          // ⚠ 必须把主进程那句话**原样带出来**：它点名了“第几条 / 哪个字段名 / 可用字段”。
          //   此前这里写死 `showToast('导入失败')` —— 等于把刚做好的防呆提示又吞回去，
          //   用户只知道"失败了"，还是不知道该改哪个字（2026-10-14 开发清单第 6 条）。
          else showToast(res.error || '导入失败', 'error')
        })
      } catch { showToast('JSON 解析失败', 'error') }
    }
    reader.readAsText(file)
  }
  input.click()
}


// ── 花钱动作确认（2026-11-20）──────────────────────────────────────────
// 暮雨：「所有会调用外部agent产生真实费用的按钮，能否增加特别的视觉提示？
//       首次点击弹窗提示（可在设置中关闭，防止新手误触）。」
// 这里管弹窗与偏好；视觉上的 `data-cost` 在 app.css（金色边 + ¥ 角标）。
// 口径：默认**每次**点都拦一下（只提示一次防不住第二次误触）；弹窗里勾"不再提示"
// 或 设置 → Agent 关掉。它是提示，不是授权 —— 点"继续"仍走原有冷却/确认链路。
const costConfirm = ref(true)
/**
 * 重复派单确认的“事实”（2026-12-14 · 用户：“本来想派司天日志，点错了排了一个同样的方寸日志，
 * 浪费了钱而且无任何提示”）。只装主进程给的事实 + 已格式化好的时间；措辞在弹窗里，不在这里拼。
 */
interface DupDispatchFacts {
  count: number
  lastAtText: string
  status: string
  sessionId: string
  conclusion: string
  queued: boolean
  readError: boolean
  error: string
  /** 这次点的是哪条日志（2026-12-16：用户报“派的是司天日志，弹的是方寸日志”——把“这条”说清楚） */
  logId: string
  logTitle: string
  project: string
}
/** null = 没有待确认的花钱动作；非 null 时弹窗显示（Promise 挂起等用户点） */
const costAskForm = ref<{
  title: string
  detail: string
  confirmText: string
  noMore: boolean
  /** 非 null = 这是“重复派单”确认（不是花钱确认）：不显示“以后不再提示”，也不受 costConfirm 偏好跳过 */
  dup: DupDispatchFacts | null
  resolve: (v: boolean) => void
} | null>(null)

async function costConfirmLoad(): Promise<void> {
  try {
    const p: any = await window.tegula.prefsGet()
    costConfirm.value = p?.costConfirm !== false
  } catch { /* 读不到偏好按开：宁可多问一句 */ }
}

async function setCostConfirm(v: boolean): Promise<void> {
  costConfirm.value = !!v
  try {
    await window.tegula.prefsSet('costConfirm', !!v)
  } catch (e: any) {
    showToast('保存失败：' + (e?.message || e), 'error')
  }
}

/** 用户点了取消/继续：先关窗，再 resolve；勾了"不再提示"且点了继续 → 顺手关掉偏好 */
function finishCostAsk(ok: boolean): void {
  const f = costAskForm.value
  if (!f) return
  costAskForm.value = null
  if (ok && f.noMore) void setCostConfirm(false)
  f.resolve(!!ok)
}

/**
 * 花钱前的确认闸：返回 true = 继续；false = 取消。
 * 偏好关 / 已有弹窗（防叠）时直接返回，不阻塞。
 */
function costAsk(opts: { title: string; detail: string; confirmText?: string }): Promise<boolean> {
  if (!costConfirm.value) return Promise.resolve(true)
  if (costAskForm.value) return Promise.resolve(false)
  return new Promise<boolean>((resolve) => {
    costAskForm.value = {
      title: opts.title,
      detail: opts.detail,
      confirmText: opts.confirmText || '继续（可能计费）',
      noMore: false,
      dup: null,
      resolve,
    }
  })
}

/**
 * 重复派单确认（2026-12-14）——**不受“花钱确认”偏好影响**。
 *
 * 它与 costAsk 不是一回事：costAsk 防新手误触（可在设置里关掉），这里防的是
 * “同一条日志又开一个会话”—— 用户把费用提示关掉了，重复这件事仍然必须问一句，
 * 否则就是今天 11:13 / 11:17 两单、两笔钱、零提示。
 */
function dupAsk(facts: DupDispatchFacts): Promise<boolean> {
  if (costAskForm.value) return Promise.resolve(false) // 已有弹窗在等：不叠第二个
  return new Promise<boolean>((resolve) => {
    costAskForm.value = {
      title: facts.readError ? '读不到上次派出记录 —— 还要再派一份吗？' : '这条日志派过了 —— 确定再派一份？',
      detail: '同一条日志再派一次 = 再开一个 DSH 会话、再花一次钱。',
      confirmText: '仍然再派一份',
      noMore: false,
      dup: facts,
      resolve,
    }
  })
}

/** 复制这次重复派单对应的会话 id（DSH 没有会话深链，id 是人工排查的入口） */
function copyDupSession(): void {
  const sid = String(costAskForm.value?.dup?.sessionId || '').trim()
  if (!sid) return
  try { void (window as any).tegula?.clipboardWriteText?.(sid) } catch { /* 复制失败不该影响弹窗 */ }
}
/** 在资源管理器里指出会话存档（只定位，不开任何会话） */
async function revealDupSession(): Promise<void> {
  const sid = String(costAskForm.value?.dup?.sessionId || '').trim()
  if (!sid) return
  try {
    const r: any = await (window as any).tegula?.dispatchRevealSession?.(sid)
    if (!r || r.ok === false) showToast(String(r?.error || '找不到这次会话的存档'), 'error')
  } catch (e: any) {
    showToast('定位失败：' + (e?.message || e), 'error')
  }
}

const costAskCtl = reactive({
  get costAskForm() { return costAskForm.value },
  finishCostAsk,
  copyDupSession,
  revealDupSession,
})

// ── Toast ───────────────────────────────────────────────────────────────

/**
 * 提示条只认这三种类型 —— 它们各自在 `app.css` 里有 `#toast.success/.error/.info` 样式。
 *
 * 2026-12-08（暮雨贴图：「已派给DSH」和「标为进行中/完成/彻底删除」叠成一团）：
 * 病根是两处调用传了 `'ok'`。`tsconfig` 是 `strict:false` + 这个函数参数是**联合类型**，
 * 传错值在 TS 里不报（`showToast(msg, 'ok')` 只被当成 string 兼容），于是运行时 `#toast`
 * 拿到一个**没有任何 CSS 规则**的 class → 没背景、没边框，只剩裸文字压在下面按钮上。
 *
 * 所以：这里**运行时收口**。不认识的类型一律按 `info` 走，不再原样塞进 class
 * （宁可掉成信息紫，也不许出现"没有底色的 toast"）。守卫 `check-toast-visual.cjs` 同时钉源码。
 */
const TOAST_TYPES = ['success', 'error', 'info'] as const
type ToastType = typeof TOAST_TYPES[number]

function showToast(msg: string, type: ToastType = 'info') {
  toast.msg = msg
  // 运行时兜底：任何非法值（包括历史调用里的 'ok'）都落回 info，绝不产出无样式的 class
  toast.type = (TOAST_TYPES as readonly string[]).includes(String(type)) ? type : 'info'
  toast.show = true
  // 驻留时长（2026-10-05 用户：“绿色横幅驻留时间太短，根本看不清写了什么就没了”）：
  // 固定 2s 改掉 —— 错误/引导类文案本来就更长，2s 只够看前半句。
  // 按长度给：短句 4s 起，长句最多 9s。
  const ms = Math.min(9000, Math.max(4000, String(msg || '').length * 90))
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.show = false }, ms)
}
let toastTimer: ReturnType<typeof setTimeout> | null = null

// ── 撤销条（2026-10-21 暮雨报障）─────────────────────────────────────────
// 状态与动作搬进 `renderer/undo.ts`：决策卡（子组件）也要能 offer，条子必须全站只有一条。
// 这里只留"日志类撤销"的连接逻辑 —— 它依赖本文件的 loadLogs / loadLogsForTask。

/** 撤销条按钮 / Ctrl+Z 的共用入口：异常统一转 toast（`undo.ts` 只管状态，不依赖 UI 提示） */
async function runUndo(): Promise<boolean> {
  // 2026-11-12 第 3 条：`runUndoCore` 只返回 true/false，撤完**什么都没说**，
  // 横幅 5 秒后还收成小胶囊 —— 于是用户“找不到是哪一条被动了”。
  // 所以先记住这一笔叫什么，撤成功就把名字说出来（失败由 runUndoCore 自己报原因）。
  const label = undoBar.value?.label || ''
  const ok = await runUndoCore((msg) => showToast(msg, 'error'))
  // 措辞用「刚才那一步是『…』」而不是「已撤回：已通过…」——
  // label 本身已经是一句完成时（`已通过“某卡”`），直接前缀会连成病句。
  if (ok && label) showToast(`撤回完成：刚才那一步是「${label}」`, 'success')
  return ok
}
/** 重做（撤销"撤销上一步"）：右键撤销按钮 / Ctrl+Y / Ctrl+Shift+Z / 按钮变“重做”时左键 */
async function runRedo(): Promise<boolean> {
  if (!redoCount.value) {
    showToast('没有可重做的动作', 'info')
    return false
  }
  const label = redoBar.value?.label || ''
  const ok = await runRedoCore((msg) => showToast(msg, 'error'))
  if (ok) showToast(`已重做${label ? '：' + label : ''}`, 'success')
  return ok
}
/** 历史面板里点某一条：把它及之后一起撤掉（2026-10-30 多级栈） */
const undoHistOpen = ref(false)
async function undoTo(index: number): Promise<void> {
  const n = await runUndoToCore(index, (msg) => showToast(msg, 'error'))
  if (!undoCount.value) undoHistOpen.value = false
  if (n > 0) showToast(`已撤回 ${n} 步`, 'success')
}

// ── 任务状态的撤销快照（2026-10-30 暮雨第 5 条）────────────────────────
// 误点“通过”是最容易发生、也最气人的一次误操作。以前 acceptTask 成功后就只剩
// “再手动改回来”；现在任何改状态的动作都先拍一张快照（状态 + 结果记录 + 驳回理由），
// 撤销时原样写回去 —— 不是"改成待办"，是真的回到点之前那一格。
interface TaskSnap {
  status: string
  result_log: string
  reject_reason: string
  reject_at: string
  archived: boolean
}
function snapOfTask(id: string): TaskSnap | null {
  const t: any = tasks.value.find((x: any) => x.id === id)
  if (!t) return null
  return {
    status: String(t.status || ''),
    result_log: String(t.result_log ?? t.fm?.result_log ?? ''),
    reject_reason: String(t.reject_reason ?? t.fm?.reject_reason ?? ''),
    reject_at: String(t.reject_at ?? t.fm?.reject_at ?? ''),
    archived: !!t.archived,
  }
}
/** 把任务写回快照。文件已在归档区就先搬回活跃区（只影响位置，不改状态）。 */
async function restoreTaskSnap(id: string, snap: TaskSnap): Promise<void> {
  const cur: any = tasks.value.find((x: any) => x.id === id)
  if (cur?.archived && !snap.archived) {
    await window.tegula.unarchiveTask(id)
  }
  const r: any = await window.tegula.editTask(id, {
    status: snap.status,
    result_log: snap.result_log,
    reject_reason: snap.reject_reason,
    reject_at: snap.reject_at,
  })
  if (!r?.ok) throw new Error(r?.error || '写回失败')
  if (snap.archived && !cur?.archived) {
    const a: any = await window.tegula.archiveTask(id)
    if (!a?.ok) throw new Error(a?.error || '搬回归档区失败')
  }
  await loadAll()
}
/** 日志“完成 / 归档”撤销：按**动作前的快照**原样写回（2026-10-30 第 5 条）。
 *  以前这里统一 reopen 到“待处理”—— 那会吃掉用户手动标的“进行中”和保留天数，
 *  不是撤销，是另一种改动。快照由调用点在动作前拍好（那时 logs.value 还是旧值）。 */
function offerLogReopenUndo(label: string, ids: string[], sources?: any[]): void {
  const from = Array.isArray(sources) && sources.length ? sources : logs.value
  const snaps = ids.map((id) => {
    const l: any = from.find((x: any) => x && x.id === id)
    if (!l) return null
    return {
      id,
      snap: {
        status: l.status,
        running: !!l.running,
        // 2026-11-01：快照连"进行中的来源格"一起存；日志不再有 agentDone
        runningFrom: l.runningFrom || null,
        completed: l.completed || null,
        retainDays: l.retainDays ?? null,
        retainUntil: l.retainUntil || null,
        note: l.note || '',
        archiveNote: l.archiveNote || '',
      },
    }
  }).filter(Boolean) as Array<{ id: string; snap: any }>
  offerUndo(label, async () => {
    let ok = 0
    for (const s of snaps) {
      try {
        const r: any = await window.tegula.logsRestoreState(s.id, s.snap)
        if (r && r.ok) ok++
      } catch { /* 单条失败不中断：下面按 ok 数说实话 */ }
    }
    await loadLogs()
    // 任务详情的“关联日志”列表是另一份数据（logsForTask），不跟着 loadLogs 刷 ——
    // 不补这一句，在任务详情里点完“撤销”列表还显示“已完成”，等于没撤。
    await loadLogsForTask(previewTask.value?.id || '')
    if (ok === snaps.length) showToast(snaps.length > 1 ? `已撤回：${ok} 条回到动作前` : '已撤回，回到动作前', 'success')
    else showToast(`只撤回了 ${ok}/${snaps.length} 条（其余可能已被改动），刷新后见列表`, 'error')
  })
}

// ── 应用日志 / 错误出口（2026-09-22，用户第 8 条）────────────────────────
// 此前任何失败（启动台启动失败、导入失败、脚本异常）界面上只有一句干巴巴的
// 提示，终端里什么都没有。现在：全局异常 → main.ts 上报 → 主进程落盘
// （userData/logs/fangcun-YYYYMMDD.log）→ 这里给可见的错误条与日志抽屉。
const appErrors = ref<Array<{ scope: string; message: string; at: number }>>([])
const appErrOpen = ref(false)
const appLogFile = ref('')
const appLogTail = ref<string[]>([])

/** 接收 main.ts 广播；3 秒内完全相同的错误只留一条，避免刷屏 */
function onAppError(e: Event): void {
  const d = (e as CustomEvent).detail || {}
  const message = String(d.message || '')
  if (!message) return
  const last = appErrors.value[appErrors.value.length - 1]
  if (last && last.message === message && Date.now() - last.at < 3000) return
  appErrors.value.push({ scope: String(d.scope || 'error'), message, at: Date.now() })
  if (appErrors.value.length > 30) appErrors.value.shift()
}

async function loadAppLogPath(): Promise<void> {
  try { appLogFile.value = await window.tegula.applogPath() } catch { appLogFile.value = '' }
}

async function toggleAppLogPanel(): Promise<void> {
  appErrOpen.value = !appErrOpen.value
  if (!appErrOpen.value) return
  await loadAppLogPath()
  try { appLogTail.value = await window.tegula.applogTail(200) } catch { appLogTail.value = [] }
}

async function openAppLogDir(): Promise<void> {
  const t: any = (window as any).tegula || {}
  // 主进程/preload 是启动时读进内存的：开发态改了主进程但没重启 Electron 时，
  // 这个接口根本不存在 —— 原来只会抛 TypeError 被吞成一句无信息量的“打开日志目录失败”。
  if (typeof t.applogOpenDir !== 'function') {
    showToast('当前运行的主进程/预加载还是旧版本，没有日志接口 —— 请托盘右键“退出”后重新启动', 'error')
    return
  }
  try {
    const r: any = await t.applogOpenDir()
    if (r && r.ok === false) {
      showToast(`打开日志目录失败：${r.error || '未知原因'}（路径 ${r.dir || appLogFile.value || '未知'}）`, 'error')
    } else if (r && r.dir) {
      appLogFile.value = r.dir
    }
  } catch (e: any) {
    showToast('打开日志目录失败：' + (e?.message || e), 'error')
  }
}

/**
 * 运行期新鲜度自检（2026-09-22）。
 *
 * 开发态只有**渲染层**走 vite 热更；主进程与 preload 是启动时读进内存的。
 * 于是会出现最坑的一种状态：界面是新代码、通道是旧代码 ——
 * 新按钮看得见，一点就报莫名其妙的错（本例：`applogOpenDir` 未定义 → "打开日志目录失败"）。
 * 这里主动探测并把它翻成一句人话，省得再花一轮排查"改了没用"。
 */
async function checkRuntimeFreshness(): Promise<void> {
  const t: any = (window as any).tegula || {}
  const need = ['applogWrite', 'applogPath', 'applogOpenDir', 'applogTail', 'todosCreate', 'todosHealth', 'logsUpdate', 'logsReopen', 'logsSetRunning', 'launchpadLaunchApp', 'trashList', 'trashRestore', 'trashPurge', 'skillsList', 'skillsOpenDir', 'skillsImported', 'skillsImportPick', 'skillsImport', 'skillsRemove',
    'servicesList', 'servicesAdd', 'servicesRemove', 'servicesOpen', 'servicesAdopt']
  const missing = need.filter(k => typeof t[k] !== 'function')
  if (missing.length) {
    pushRuntimeStale(`preload 未暴露新接口：${missing.join('、')}`)
    return
  }
  try {
    const p = await t.applogPath()
    if (!p) pushRuntimeStale('主进程未返回日志路径')
  } catch (e: any) {
    pushRuntimeStale('主进程未注册 applog 通道（' + (e?.message || e) + '）')
  }
}

function pushRuntimeStale(why: string): void {
  if (appErrors.value.some(e => e.scope === 'runtime-stale')) return
  appErrors.value.push({
    scope: 'runtime-stale',
    message: `方寸的后台代码是旧的（${why}）—— 请用“托盘图标右键选退出”彻底关掉再重启 npm run dev。关窗只是隐藏窗口，不会重启进程；界面会热更新，后台不会`,
    at: Date.now(),
  })
}

async function copyAppLogPath(): Promise<void> {
  await copyWithToast(appLogFile.value || '', '日志路径已复制')
}

/** 从设置里看日志：先关设置，再展开抽屉（抽屉在模态之下，否则被遮住） */
async function showAppLogFromSettings(): Promise<void> {
  showSettings_.value = false
  if (!appErrOpen.value) await toggleAppLogPanel()
}

/**
 * 清理旧日志（2026-10-17 暮雨第 5 条：“日志越堆越多，但没有任何清理机制”）。
 * days > 0 = 删更早的；days <= 0 = 全清（当天那份只截断，马上还能接着写）。
 * 只动方寸自己的运行日志，不碰任何任务数据。
 */
async function purgeLogs(days: number): Promise<void> {
  const what = days > 0 ? `${days} 天前的日志文件` : '全部日志（当天那份会被清空）'
  if (!await askConfirm(`清理${what}？\n\n只删方寸自己的运行日志，不动任务、备份和任何数据文件。`)) return
  try {
    const r: any = await window.tegula.applogPurge?.(days)
    if (r && r.ok) {
      showToast(`已清理 ${r.removed} 个日志文件${r.kept ? `，还有 ${r.kept} 个保留` : ''}`, 'success')
    } else {
      showToast(`清理失败：${(r && r.error) || '主进程没有返回结果'}`, 'error')
    }
  } catch (e: any) {
    showToast(`清理失败：${e?.message || e}`, 'error')
  }
}

// ── Mount ───────────────────────────────────────────────────────────────

async function checkFirstRun() {
  try {
    const first = await window.tegula.isFirstRun()
    if (first) {
      showWizard.value = true
      wizardDataDir.value = await window.tegula.getDataDir()
    }
  } catch { /* ignore */ }
}

async function browseWizardDir() {
  const result = await window.tegula.browseDirectory()
  if (result) wizardDataDir.value = result
}

async function browsePythonDir() {
  const result = await window.tegula.browseDirectory()
  if (result) wizardPythonDir.value = result
}

function wizardNext() {
  if (wizardStep.value < wizardSteps.length - 1) wizardStep.value++
}

async function wizardFinish() {
  wizardFinishing.value = true
  try {
    if (wizardInitMode.value === 'fresh') {
      await window.tegula.createFreshSetup(wizardDataDir.value)
    } else {
      await window.tegula.createFreshSetup(wizardDataDir.value)
      await window.tegula.importFromPythonTegula(wizardDataDir.value, wizardPythonDir.value)
    }
    showWizard.value = false
    loadAll()
  } catch (e: any) {
    showToast('初始化失败: ' + (e.message || e), 'error')
  } finally {
    wizardFinishing.value = false
  }
}

// ── 免责与知情声明（2026-10-16 暮雨第 1 条）─────────────────────────────
// 首启强制：没确认过（或声明版本抬格了）就先弹它，**确认之前不跑首次运行向导**
// （"先同意再用"，与另一款自有产品同口径）。随时可查：设置页“诊断”里有入口。
const disclaimerOpen = ref(false)
const disclaimerMode = ref('view')      // 'first-run' = 强制；'view' = 随时查看
const disclaimerAckedAt = ref('')
/** 首启强制确认之后才跑的引导（同意前一律推迟） */
let pendingAfterDisclaimer: (() => void) | null = null

function openDisclaimer(mode = 'view'): void {
  disclaimerMode.value = mode
  // 2026-11-18：确认时间以**服务端记录**为准；读不到就留空，不猜。
  void fetchLicenseState().then((st) => {
    if (st && st.ok && st.ack && st.ack.at) disclaimerAckedAt.value = st.ack.at
  })
  disclaimerOpen.value = true
}

/**
 * 同意：先写服务端，成功才关弹窗（2026-11-18）。
 * 失败（IPC 不可用 / 写盘失败）必须留在弹窗上并说原因 —— 没签成不能放行。
 */
async function onDisclaimerAck(): Promise<void> {
  const r = await ackLicense()
  if (!r || r.ok !== true) {
    // ⚠ 这里必须是 `showToast`。2026-11-18 有人写成了 `say(...)` —— 全项目没有这个函数，
    //   `tsc` 因为 App.vue 走 vite 不参与主进程那份 tsc，**编译期不报**，
    //   是 `check-template-bindings` 的"调用了但未定义"那条当场抓出来的。
    //   后果会是：点同意若落盘失败，界面**静默无提示**、弹窗还开着，用户不知道发生了什么。
    showToast('确认没有落地：' + (r?.error || 'IPC 通道不可用'), 'error')
    return
  }
  if (r.ack && r.ack.at) disclaimerAckedAt.value = r.ack.at
  disclaimerOpen.value = false
  const fn = pendingAfterDisclaimer
  pendingAfterDisclaimer = null
  if (fn) fn()
  // 确认前首屏可能被闸挡成空；这里补一次，免得用户看到“同意完了还是空的”。
  void loadAll()
}

/** 免责确认之后才跑的引导（目前只有首次运行向导） */
function bootAfterDisclaimer(): void {
  checkFirstRun()
}

/**
 * 待办视图的控制器（2026-10-23 · 拆分第 10 块）：把 `useTodos()` 的全部返回值 +
 * 四个不归待办模块的父组件能力打包成**一个** reactive 对象，作为唯一 prop 传给
 * `views/TodosView.vue`。
 *
 * ⚠ 为什么必须 `reactive()` 包一层：`useTodos()` 返回的是一堆 ref，直接当 prop 传下去，
 *   子组件模板**不会**自动解包（解包只作用于 `<script setup>` 顶层绑定），
 *   于是 `ctl.todoFilter` 拿到的是 Ref 对象 —— 下拉框显示成 "[object Object]"、
 *   `ctl.todoBatchMode` 恒为真。reactive 的属性访问会解包，子组件的写法才和原来逐字一致。
 *
 * ⚠ 为什么放在文件末尾、而不是 `useTodos()` 那一行：`todoDragOver` 是 `const computed`，
 *   在上面构建对象会撞 TDZ（ReferenceError: Cannot access 'todoDragOver' before initialization）。
 *   函数声明会提升，`const` 不会 —— 这个顺序是硬约束，别为了"看着整齐"往上挪。
 */
const todoViewCtl = reactive({
  ...todosApi,
  projects,
  todoView,
  todoDragOver,
  // “拖入导入”的接收口 + 右键菜单 + 撤销已转出 + 转日志确认 + 指派日期：
  // 都在本文件里（各自的弹窗 / 拖拽态也在这里），所以只把函数本身递过去。
  onTodoDrop, openTodoMenu, undoConverted, askConvertTodo, openCalAssignTodo,
  // 到期日的悬停说明（“逾期 N 天”/“还剩 N 天”的整句话），读的字段散在 deadline/due/dueTime 上，
  // 所以留在本文件而不是搬进 useTodos（搬过去会牵动日历那一套时间口径）。
  todoDueTitle,
  // 拖拽高亮三件套是全站的拖拽态，不是待办私有 —— 组件只调，不改它的归属。
  dragEnter, dragPulse, dragLeave,
})

/**
 * 日志清理归档弹窗 / 日志只读预览的控制器（2026-10-31 · 浮层刀第四、五块）。
 * 与其余弹窗同一套：reactive 包一层，子组件 toRef 接状态、解构接动作。
 */
const logPurgeCtl = reactive({
  logPurgeOpen, logPurgeDate, logPurgeBusy, logPurgePreview,
  resetLogPurgePreview, runLogPurgePreview, executeLogPurge, closeLogPurge,
})
const logPreviewCtl = reactive({
  logPreview, projects, logStatusClass, logStatusLabel, copyId, attachAdd, isImageRel,
  attachSrc, attachName, attachOpenHint, attachOpen, attachRemove, openLogFromPreview, copyLogAsPrompt,
})

/**
 * 接力对话框的控制器（2026-10-31 · 渲染层拆分“浮层刀”第三块）：
 * 与日志编辑同一套 —— `reactive()` 包一层，子组件 `toRef` 接状态、解构接动作。
 * ⚠ 必须放在文件末尾（`relayDirtyHint` 是 computed，前面构建会撞 TDZ）。
 */
const relayCtl = reactive({
  relay_, relayDiscard_, relayDirtyHint, projects, agentPresets,
  closeRelay, bringSourceNextSteps, bringSourceSessionId, discardRelay, executeRelay,
  // 2026-11-25（暮雨：「接力日志还是不能拖动导入附件……两次都变成用 VS Code 打开，
  //   又逼我先创建再重新改一次」）：接力弹窗此前**完全没有附件入口** ——
  //   编辑日志那个弹窗早就能"先选/拖/粘，保存时一起挂上"，接力这条却只能先建再改。
  //   这里把同一套 `useLogAttachments` 接过去（不另写一份拖放）。
  logPendingPaths, logPendingData, logPendingCount, logAttachDragOver,
  isImageRel, attachName, attachSrc, attachPickOrAdd, pendingBaseName,
  onLogAttachDragEnter, onLogAttachDragLeave, onLogAttachDrop, onLogPaste,
})

/**
 * 日志编辑弹窗的控制器（2026-10-31 · 渲染层拆分“浮层刀”第二块）：与任务预览同一套 ——
 * `reactive()` 包一层再当 prop 传，子组件 `toRef` 接状态、解构接动作。
 *
 * ⚠ 必须放在文件末尾：`logTaskOptions` / `logPendingCount` 等是 `const`，前面构建会撞 TDZ。
 * ⚠ 这个弹窗要能在任何视图下打开（从日历点日志），所以不能放进 LogsView。
 */
const logEditCtl = reactive({
  logEdit_, logCompleting, logArchiveMode, logRetainDays, logRetainDefault, logNote,
  logTaskOpen, logTaskQuery, logTaskOptions, logTaskMoreHidden, logTaskExtra,
  logTaskScope, logTaskOpenOnly, logTaskStatus, logTaskShowAll, logTaskTotal, logTaskDoneHidden,
  logTaskGroups, logTaskExpanded, toggleLogTaskGroup, pickFirstLogTask,
  logTaskSearching, logTaskFlat,
  logTaskPanelOpen, logTaskStatuses, logTaskPrios, logTaskTags,
  logTaskProjects, logTaskProjectFacets, setLogTaskScope,
  logTaskFacets, logTaskFilterCount, clearLogTaskFilters, toggleIn,
  projects, agentPresets, logAttachDragOver, logPendingCount, logPendingPaths, logPendingData,
  logDiscard_, logVersions, logHistoryOpen, logVersionBusy, logVersionPreview,
  closeLogEditor, closeLogNow, discardLogEdit, logDirtyNames, logEditDirty,
  onLogPaste, onLogAttachDragEnter, onLogAttachDragLeave, onLogAttachDrop,
  taskTitleOf, unlinkLogTask, addLogTaskExtra,
  attachPickOrAdd, pendingBaseName, isImageRel, attachSrc, attachName, attachOpenHint, attachOpen, attachRemove,
  toggleLogHistory, previewLogVersion, restoreLogVersionItem, versionSizeText,
  copyId, copyLogAsPrompt, destroyLogItem, saveLogFieldsOnly, saveLogEdit,
})

/**
 * 任务预览弹窗的控制器（2026-10-31 · 渲染层拆分“浮层刀”第一块）：与看板 / 日志同一套 ——
 * `reactive()` 包一层再当 prop 传，子组件 `toRef` 接状态、解构接动作。
 *
 * ⚠ 必须放在文件末尾：`previewArch` / `taskLogs` / `taskCommits` 都是 `const`，
 *   在前面构建会撞 TDZ。弹窗本身由父组件的 `v-if="previewTask"` 决定挂不挂。
 */
/**
 * 详情弹窗“在等谁”（2026-12-25 · 筹划 sh-20261223-20lqur）。
 * 与卡面角标、阻塞页主清单读同一份数据（卡 `阻塞` + flags.yaml）；
 * 显式答“无”和旧卡“未填”分开显示，旧卡不批量补。
 */
const previewWaiting = ref<{ known: boolean; explicit: string; entries: any[]; error: string }>({
  known: false, explicit: '', entries: [], error: '',
})
async function loadPreviewWaiting(id: string): Promise<void> {
  const api: any = (window as any).tegula
  if (!id || typeof api?.blockerCard !== 'function') {
    previewWaiting.value = { known: false, explicit: '', entries: [], error: '这个版本没有读取在等谁的通道' }
    return
  }
  try {
    const r: any = await api.blockerCard(id)
    if (!r || r.ok === false || !r.card) {
      previewWaiting.value = { known: false, explicit: '', entries: [], error: String(r?.error || '读不到') }
      return
    }
    previewWaiting.value = {
      known: true,
      explicit: String(r.card.explicit || ''),
      entries: Array.isArray(r.card.entries) ? r.card.entries : [],
      error: '',
    }
  } catch (e: any) {
    previewWaiting.value = { known: false, explicit: '', entries: [], error: String(e?.message || e) }
  }
}
async function removePreviewBlocker(entry: any): Promise<void> {
  const id = String(previewTask.value?.id || '')
  if (!id || !entry) return
  try {
    const api: any = (window as any).tegula
    if (typeof api?.blockerRemove !== 'function') {
      showToast('这个版本还没有撤除阻塞的通道（需要完全退出再打开，让后台一起更新）', 'error')
      return
    }
    const res: any = await api.blockerRemove({
      kind: entry.kind,
      cardId: id,
      blockerId: entry.blockerId || undefined,
      flagId: entry.flagId || undefined,
    })
    if (!res || res.ok === false) {
      showToast(String(res?.error || '没撤掉'), 'error')
      return
    }
    await loadPreviewWaiting(id)
    try {
      const t: any = await api.getTask(id)
      if (t) previewTask.value = t
    } catch { /* 卡片本体刷新失败不影响列表已消失 */ }
  } catch (e: any) {
    showToast('撤掉失败：' + String(e?.message || e), 'error')
  }
}

/**
 * 2026-12-29：卡详情里记一条“等规划”阻塞 —— 落 flags.yaml 的 waiting 旗：
 * subject=卡 id、target=规划:<项目 id>、note=缺什么规划。只记关系，不派单、不改卡状态。
 */
async function addPreviewPlanWait(questionRaw: unknown, targetRaw?: unknown, kindRaw?: unknown): Promise<boolean> {
  const id = String(previewTask.value?.id || '').trim()
  const q = String(questionRaw ?? '').trim()
  const kind = String(kindRaw || 'plan')
  const targetGiven = String(targetRaw ?? '').trim()
  const t: any = previewTask.value || {}
  const project = Array.isArray(t.project) ? String(t.project[0] || '').trim() : String(t.project || '').trim()
  if (!id) return false
  let target = targetGiven
  if (kind === 'plan' || !target) {
    if (!project) { showToast('这张卡没写项目 —— “等规划”要归到项目上，先把卡挂到项目', 'error'); return false }
    target = planWaitTarget(project)
  }
  if (!q) { showToast('先写一句为什么卡住 / 缺什么规划', 'info'); return false }
  try {
    const api: any = (window as any).tegula
    if (typeof api?.flagAdd !== 'function') {
      showToast('这个版本没有挂等待旗的通道', 'error')
      return false
    }
    const res: any = await api.flagAdd({
      subject: id,
      kind: 'waiting',
      target,
      note: q,
      source: kind === 'plan' ? '卡详情记等规划' : '卡详情记在等谁',
    })
    if (!res || res.ok === false) {
      showToast('没记上：' + String(res?.error || '未知原因'), 'error')
      return false
    }
    showToast(kind === 'plan' ? '已记成“等规划”阻塞 —— 去阻塞页点“开规划”' : '已记成阻塞 —— 阻塞页可见', 'success')
    await loadPreviewWaiting(id)
    return true
  } catch (e: any) {
    showToast('记等规划失败：' + String(e?.message || e), 'error')
    return false
  }
}

const taskPreviewCtl = reactive({
  previewTask, previewArch, rejectEdit, rejectEditText, rejectSaving,
  taskLogs, taskCommits, taskCommitsLoading,
  previewTimeLabel, rejectReasonOf, startRejectEdit, saveRejectEdit, onBodyChange,
  openLogPreview, quickCompleteLog, reopenLogItem, openLogForTask,
  logStatusClass, logStatusLabel,
  restoreTask, openReview, forceCloseTask, openDirectReject, archiveTask, signAndApplySmap,
  openEdit, openCalAssignTask, copyId, openTaskFile, copyTaskClick, deleteTask,
  // 2026-12-25：详情里直接看“在等谁 + 出处”，每条可判“此项无效”，与卡面角标同一份数据。
  previewWaiting, removePreviewBlocker, openTaskById,
  // 2026-12-29：把这张卡记成“等规划”阻塞（写给阻塞页的“开规划”用）。
  addPreviewPlanWait,
  // 2026-11-15：详情弹窗「操作」行也放一枚「📐 派工单」——
  // 它原来只在右键菜单里，而右键没有任何视觉提示，等于藏起来了。
  copyTaskAsDispatch,
  // 2026-12-21（拷问第二刀）：详情里的“深入拷问”只读入口；用户点开才开单独 DSH 会话
  startDeepInterrogation,
})

/**
 * 看板视图的控制器（2026-10-31 · 渲染层拆分第二批）：与 `logsViewCtl` 同一套做法 ——
 * `reactive()` 包一层再当 prop 传，子组件用 `toRef` 接成顶层绑定，**模板一字不改**。
 *
 * ⚠ 必须放在文件末尾：`columns` / `cardWallGroups` / `boardClass` 都是 `const`，
 *   在前面构建会撞 TDZ。三种摆法共用这一份状态，拆开后没有第二份。
 */
const boardViewCtl = reactive({
  boardClass, boardView, columns, cardWallGroups, cardWallOpenOnly,
  groupMode, batchMode, selectedBatch, collapsedGroups, dragoverCol, draggingId,
  onDragStart, onDragOver, onDrop, onCardEnter, onCardLeave, onCardMenuPick,
  openCard, openColumnMenu, openReview, copyId, cw,
  openTaskById,
  toggleGroup, groupCollapsed, groupAllSelected, groupSomeSelected, toggleGroupSelect,
  toggleBatchSelect, isStale, isOverdue, cardDate, projShort, normProject, rejectReasonOf,
})

/**
 * 在途一屏的控制器（2026-10-31 · 渲染层拆分“项目页刀”第一块）：与看板 / 日志同一套做法 ——
 * `reactive()` 包一层再当 prop 传，子组件用 `toRef` 接状态、解构接动作，**模板一字不改**。
 *
 * ⚠ 状态与动作的真身在 `composables/useTripBoard.ts`：这里 spread 进来的是它返回的同一批 ref，
 *   不存在第二份。另外补三样它不生产、但这一屏要用：项目统计 / 移除登记 / 新建项目。
 * ⚠ 必须放在文件末尾：`tripSubtitle` / `msGitRow` 等是 `const`，前面构建会撞 TDZ。
 */
const tripBoardCtl = reactive({
  ...tripBoard,
  projectStats,
  removeProject,
  openNewProject,
})

/**
 * 通知中心的控制器（2026-10-31 · 领域刀第二块）：状态/动作全在 `useNotifications`
 * （第五刀就已搬好），这里只把返回的那一坨包一层传进 `components/NotificationCenter.vue`。
 */
const notificationsCtl = reactive({ ...notifications })

/**
 * 日志视图的控制器（2026-10-23 · 拆分第 11 块）：与 `todoViewCtl` 同一套做法 ——
 * `reactive()` 包一层再当 prop 传，子组件用 `toRef` 接成顶层绑定，**模板一字不改**。
 *
 * ⚠ 与待办那条一样：必须放在文件末尾（`logDragOver` / `renderSections` / `logsViewMode`
 *   都是 `const`，在前面构建会撞 TDZ）。
 *
 * ⚠ 日志的**弹窗不在这里**：编辑框 / 接力框 / 清理归档框都留在本文件 —— 它们要能在
 *   任何视图下打开（从日历点一条日志就会调 `openLog`，那时 `curView` 不是 logs）。
 */
const logsViewCtl = reactive({
  // 状态（含 4 个 computed：logMoreFilterCount / filteredLogs / renderSections / logDragOver）
  logSearchInput, logProjectFilter, logSort, logMoreFilterOpen, logMoreFilterCount,
  logAgentFilter, logDateFrom, logDateTo, logBatchMode, selectedLogBatch,
  logsViewMode, filteredLogs, visibleLogs, renderSections, logDragOver,
  projects, agentPresets,
  // 筹划归属（2026-12-27）：日志卡“筹划”徽章对继承链也生效，点开去筹划页
  logShapeOf,
  logGroupChildren, logGroupParent, logHasGroup, logGroupStat, logGroupHiddenCount, logRunningLabel,
  logRunningRestoreLabel,
  // 读 / 筛 / 排序
  loadLogs, executeLogSearch, toggleLogMoreFilter, clearLogMoreFilters,
  setLogsViewMode, toggleLogGroup, isLogGroupCollapsed,
  // 单条
  openNewLog, openLog, openLogMenu, onLogCardClick, openRelay, openLogPurge,
  copyId, copyLogAsPrompt, copyLogsAsPrompt, askConvertLog, openLogPreview,
  openShape: openShapeFromLog,
  dispatchLogToDsh, logDispatchSending,
  // 总闸默认关 + 日志页冷却（2026-11-21 · b71e7c6b）：与项目页共用同一套显示
  dispatchEnabled, dispatchDisabledHint, logDispatchButtonText, dispatchCoolLeft,
  // 派单排队（2026-12-03）：队列里没人取的派单要在卡面与页顶都看得见
  pendingDispatches, pendingByLog, pendingAgeText, refreshPendingDispatches, cancelPendingDispatch,
  toggleLogRunning, completeLogItem, reopenLogItem, archiveLogItem, destroyLogItem,
  executeLogCleanup, importLogFile,
  // 主日志 + 附属日志（2026-10-30 第 4 条）
  openLogAttach, toggleLogGroupRunning, completeLogGroupItem, copyLogGroupAsPrompt, logGroupAllRunning,
  // 批量
  toggleLogBatchMode, toggleSelectAllLogs,
  executeBatchLogPriority, executeBatchLogComplete, executeBatchLogArchive, executeBatchLogDestroy,
  // 卡面派生（读 log 对象，纯显示）
  logStatusClass, logStatusLabel, logPrioKey, truncate, shortLogId,
  // 关联任务回显（2026-11-13 卡 2b1e3d59）：此前卡面只显示 taskIds[0]
  logTaskIdsOf, taskTitleOf,
  // 拖入导入 + 拖拽高亮
  onLogDrop, dragEnter, dragPulse, dragLeave,
})

/* ══════════════════════════════════════════════════════════════════════
   后三刀第一刀「浮层」收尾（2026-11-03）：剩余弹窗的控制器。

   全部放在文件末尾 —— 它们引用的 computed / ref 大多声明在上方；只有放这里
   才不会撞 TDZ（`check-ctl-tdz` 会盯属性简写）。每个控制器只做**转接**：
   状态仍只有一份，动作仍是原来那个函数，组件里不复制任何逻辑。

   ⚠ ref 用 getter/setter：getter 返回 `.value`（对象本身），v-model 才写得进它的属性；
     只返回 ref 的话组件里写的是 ref 本身，赋值静默失效。
   ══════════════════════════════════════════════════════════════════════ */

/** 日志 ⇄ 待办 转换确认（状态在 useLogConvert） */
const convertCtl = reactive({
  get convAsk_() { return convAsk_.value },
  set convAsk_(v: any) { convAsk_.value = v },
  runConvert,
})

/** 审批 / 验收 / 直接驳回 */
const reviewCtl = reactive({
  get reviewModal() { return reviewModal.value },
  set reviewModal(v: any) { reviewModal.value = v },
  get reviewReason() { return reviewReason.value },
  set reviewReason(v: string) { reviewReason.value = v },
  reviewPresets, acceptTask, rejectTask,
})

/** 全组完成二次确认（状态在 useLogGroups） */
const logGroupConfirmCtl = reactive({
  get logGroupConfirm_() { return logGroupConfirm_.value },
  set logGroupConfirm_(v: any) { logGroupConfirm_.value = v },
  resolveLogGroupComplete,
})

/** 绑定附属日志（状态全在 useLogGroups） */
const logAttachCtl = reactive({
  get logAttachTarget() { return logAttachTarget.value },
  set logAttachTarget(v: any) { logAttachTarget.value = v },
  get logAttachLoading() { return logAttachLoading.value },
  get logAttachQuery() { return logAttachQuery.value },
  set logAttachQuery(v: string) { logAttachQuery.value = v },
  get logAttachProject() { return logAttachProject.value },
  set logAttachProject(v: string) { logAttachProject.value = v },
  get logAttachStatus() { return logAttachStatus.value },
  set logAttachStatus(v: string) { logAttachStatus.value = v },
  get logAttachAgent() { return logAttachAgent.value },
  set logAttachAgent(v: string) { logAttachAgent.value = v },
  get logAttachPrio() { return logAttachPrio.value },
  set logAttachPrio(v: string) { logAttachPrio.value = v },
  get logAttachDateFrom() { return logAttachDateFrom.value },
  set logAttachDateFrom(v: string) { logAttachDateFrom.value = v },
  get logAttachDateTo() { return logAttachDateTo.value },
  set logAttachDateTo(v: string) { logAttachDateTo.value = v },
  get logAttachShowBlocked() { return logAttachShowBlocked.value },
  set logAttachShowBlocked(v: boolean) { logAttachShowBlocked.value = v },
  get logAttachProjects() { return logAttachProjects.value },
  get logAttachAgents() { return logAttachAgents.value },
  get logAttachRows() { return logAttachRows.value },
  get logAttachBlockedCount() { return logAttachBlockedCount.value },
  get logAttachPickedOutside() { return logAttachPickedOutside.value },
  get logAttachPick() { return logAttachPick.value },
  get logAttachBusy() { return logAttachBusy.value },
  logStatusClass, logStatusLabel, logPrioKey, localPriority, formatDate,
  toggleLogAttachPick, selectAllLogAttachFiltered, clearLogAttachPick,
  clearLogAttachFilters, saveLogAttach,
})

/** 任务编辑 / 新建：字段 spec 与保存逻辑都不搬，只转接 */
const taskEditCtl = reactive({
  get editTask_() { return editTask_.value },
  set editTask_(v: any) { editTask_.value = v },
  get visibleFieldSpecs() { return visibleFieldSpecs.value },
  get blockerList() { return blockerList.value },
  get blockerQuery() { return blockerQuery.value },
  set blockerQuery(v: string) { blockerQuery.value = v },
  get blockerCandidates() { return blockerCandidates.value },
  get blockerPickList() { return blockerPickList.value },
  get batchOptions() { return batchOptions.value },
  get taskHistoryOpen() { return taskHistoryOpen.value },
  set taskHistoryOpen(v: boolean) { taskHistoryOpen.value = v },
  get taskVersions() { return taskVersions.value },
  get taskVersionPreview() { return taskVersionPreview.value },
  get taskVersionBusy() { return taskVersionBusy.value },
  specOptions, taskTitleById, removeBlocker, pickBlocker, closeTaskEditor, saveEdit,
  toggleTaskHistory, previewTaskVersion, restoreTaskVersionItem, versionSizeText, formatDateTime,
})

/** 结构地图一览 */
const smapCtl = reactive({
  get smapOpen() { return smapOpen.value },
  set smapOpen(v: boolean) { smapOpen.value = v },
  get smapRows() { return smapRows.value },
  openPolicyFromSmap,
  openMapProposal,
})

/** 新建项目 */
const projCtl = reactive({
  get projForm() { return projForm.value },
  get projCreating() { return projCreating.value },
    closeProjForm, confirmNewProject,
})

/** 文档拆卡（2026-11-20 D-150：只写 DSH 派单，不再调模型通道） */
const aiDocCtl = reactive({
  get aiDocForm() { return aiDocForm.value },
  get aiDocBusy() { return aiDocBusy.value },
  closeAiDoc, runDocToDsh,
})

/** 规划管理 */
const plansCtl = reactive({
  get plansModal() { return plansModal.value },
  get planList() { return planList.value },
  get planListBusy() { return planListBusy.value },
  get planDetail() { return planDetail.value },
  get planCreating() { return planCreating.value },
  get planForm() { return planForm.value },
  planStatusLabel, planWhen, openPlanDetail, decideDp, closePlans,
  backPlanList, startPlanCreate, submitPlan,
})

/** 启动台“添加 / 编辑应用” */
const appEditCtl = reactive({
  get editApp_() { return editApp_.value },
  closeAppEditor, browseAppPath, saveEditApp, removeApp,
})

/** 设置弹窗外壳（各分类内部状态仍在自己的组件 / composable 里） */
const settingsCtl = reactive({
  get showSettings_() { return showSettings_.value },
  set showSettings_(v: boolean) { showSettings_.value = v },
  get settingsTab() { return settingsTab.value },
  get dataDir() { return dataDir.value },
  get logRetainDefault() { return logRetainDefault.value },
  set logRetainDefault(v: number) { logRetainDefault.value = v },
  get archiveDays() { return archiveDays.value },
  set archiveDays(v: number) { archiveDays.value = v },
  get archiveAuto() { return archiveAuto.value },
  set archiveAuto(v: boolean) { archiveAuto.value = v },
  get archiveOverdue() { return archiveOverdue.value },
  settingsTabs, selectSettingsTab, changeDataDir, openDataDir,
  onLogRetainDefaultChange, onArchiveDaysChange, onArchiveAutoChange,
  refreshArchiveOverdue, runArchiveOverdue, exportTasksToFile, importTasksFromFile,
  showToast, gotoNeverRead, gotoRejected, gotoStalled,
})

/**
 * 项目页（视图刀，2026-11-03）：八种摆法的模板搬进 `views/ProjectsView.vue`。
 * `pv*` 状态、项目统计、监控台数据与全部动作仍住这里 —— 组件只读、只收集意图。
 * ⚠ 对象类 ref 一律 getter 返回 `.value`：组件里 `v-model` / 逐属性写回才有效。
 */
const projectsCtl = reactive({
  get blockers() { return blockers.value },
  get charterStats() { return charterStats.value },
  get crossSuggest() { return crossSuggest.value },
  get pvView() { return pvView.value },
  get projectStats() { return projectStats.value },
  get projectProgress() { return projectProgress.value },
  get pvBreakdown() { return pvBreakdown.value },
  get pvLatest() { return pvLatest.value },
  get pvBlocked() { return pvBlocked.value },
  get pvCurrent() { return pvCurrent.value },
  get pvSelected() { return pvSelected.value },
  set pvSelected(v: string) { pvSelected.value = v },
  get pvPct() { return pvPct.value },
  get pvSuggest() { return pvSuggest.value },
  get pvParallelMine() { return pvParallelMine.value },
  get selfSyncLine() { return selfSyncLine.value },
  get msDocs() { return msDocs.value },
  get msGitRow() { return msGitRow.value },
  get msLogs() { return msLogs.value },
  get msStalled() { return msStalled.value },
  get noteEdit() { return noteEdit.value },
  get noteSaving() { return noteSaving.value },
  // 2026-11-29：路径字段的存在性（界面上标红用；不存在不拦保存，但要看得见）
  get pathExists() { return pathExists.value },
  get docOpen() { return docOpen.value },
  get policyMap() { return policyMap.value },
  get policyExistsMap() { return policyExistsMap.value },
  get policyMapHasStructure() { return policyMapHasStructure.value },
  get projects() { return projects.value },
  get tasks() { return tasks.value },
  STALLED_HOURS,
  relativeTime, showToast, copyWithToast, healthLabel,
  segWidth, statusSegColor, projectPercent,
  openNewProject, openNewProjectFromShape, openStructMap, fillMissingCharters, openProject, removeProject,
  dispatchShape, dispatchShapeWork, dispatchShapeExternal,
  openRelay,
  openPolicyEdit, openProjectDiagram, openSelfArch, openProjectTasks,
  // 2026-12-11：项目记忆住记忆页子页签；项目页只留这一个跳转入口
  openProjectMemory,
  // 2026-12-29：项目页直达“项目约法”（规划页子页签）
  openProjectLaw,
  // 使命草稿（2026-11-14 · P1-2）：方针弹窗里「从 README 取一句」
  draftMissionNow,
  saveNoteEdit, cancelNoteEdit, openNoteEdit, toggleDoc, loadTripBoard, openProjectLogs,
  openAiDoc, openPlans, copyContextPack, dispatchToDsh,
  // 规划派单弹窗（2026-11-26）：定向 / 全项目二选一，不再一点就发全项目
  // 阶段卡派工（2026-12-06 · P23）：只带这一格的施工单
  dispatchStage,
  openTaskById,
  // 派单按钮冷却（2026-11-20）：模板只读这三样，不自己算时间
  dispatchButtonText, dispatchCoolLeft, dispatchSendingNow,
  // 派单总闸（2026-11-21）：默认关 → 按钮置灰并写明原因
  dispatchEnabled, dispatchDisabledHint,
  copyBrief, switchView,
  tripBoardCtl,
  // 2026-12-23：项目页“问答”子视图（后台 DSH agent 答项目现状）
  openProjectQa,
  get qaList() { return qaList.value },
  get qaDraft() { return qaDraft.value },
  set qaDraft(v: string) { qaDraft.value = v },
  get qaBusy() { return qaBusy.value },
  get qaError() { return qaError.value },
  get qaOpenId() { return qaOpenId.value },
  qaStatusKey,
  qaAsk, qaToggle, qaRequery, qaDismiss, qaOpenEvidence,
})

/** 想法页（2026-12-23 重做）：状态与动作仍在 App，模板在 views/IdeasView.vue */
const ideasCtl = reactive({
  get ideaDraft() { return ideaDraft.value },
  set ideaDraft(v: string) { ideaDraft.value = v },
  get ideaBusy() { return ideaBusy.value },
  get ideaProject() { return ideaProject.value },
  set ideaProject(v: string) { ideaProject.value = v },
  get ideaMaxChars() { return ideaMaxChars.value },
  get ideaEditId() { return ideaEditId.value },
  get ideaEditText() { return ideaEditText.value },
  set ideaEditText(v: string) { ideaEditText.value = v },
  get ideaEditBusy() { return ideaEditBusy.value },
  get ideaFilter() { return ideaFilter.value },
  get ideaFilterOptions() { return ideaFilterOptions.value },
  setIdeaFilter,
  get ideasShown() { return ideasShown.value },
  get ideaOpenId() { return ideaOpenId.value },
  get ideaShape() { return ideaShapeView.value },
  get ideaShapeReady() { return ideaShapeReady.value },
  get ideaDetailBusy() { return ideaDetailBusy.value },
  get ideaDetailError() { return ideaDetailError.value },
  get projectOptions() { return projectOptions.value },
  relativeTime, ideaStatusKey,
  saveIdea, discardIdea, openIdea, startIdea, signIdea, removeIdea,
  startEditIdea, saveEditIdea, cancelEditIdea,
})

/** 启动台（视图刀）：模板在 views/LaunchpadView.vue，登记/启动/菜单动作仍在 App */
const launchpadCtl = reactive({
  get launchpadApps() { return launchpadApps.value },
  openAddApp, openConfigPath, refreshApps, onAppMenuPick,
  launchAppClick, openEditApp, openAppFolder, askRemoveApp,
})

/** 问答页 / 成本页（领域刀）：整块逻辑在 composables/useAsk.ts，这里只把返回的那一坨包一层。
 *  ⚠ 2026-11-28：成本页也吃这一份 —— `initCost` 必须一起放进来，否则 CostView 的
 *    onMounted 会调一个 undefined（界面不报错、只是永远没数据；首跑就是这么静默空的）。 */
const askCtl = reactive({
  askQ, askBusy, askAns, askGroups,
  runAsk, askQuick, askToDshPackage,
  askDshProject, askDshBusy, askDshProjects, askToDsh, askDshMode,
  correctOpen, correctText, correctBusy, correctErr, openCorrect, closeCorrect, runCorrect,
  batchBusy, runBatch,
  usageMonths, usageLoading, usageReadError, chanReport, chanDays, chanPick, chanReadError, chanLoading, loadChannels,
  balanceStatus, providerLabel, balanceObserving, refreshBalance, fmtCost, initAsk, initCost,
})

/**
 * 点系统通知 → **回到具体对象**（2026-10-29 · dsh-notify-tray 借鉴 #2）。
 *
 * 光把窗口拉到前台不够：通知说的是“任务逾期：X”，用户点了却只看到一屏卡片，还得自己找。
 * 这里按 type 切视图，再把那张卡打开；对象已经不在了就**说出来**（不许静默什么都不做）。
 */
async function onNotifyFocus(p: any): Promise<void> {
  const type = String(p?.type || '')
  const id = String(p?.sourceId || '')
  if (type === 'todo-due') { switchView('todos'); return }
  // 记忆待审批（2026-11-20）：点系统通知 → 记忆页 + 待审批筛选
  if (type === 'memory-pending') { goMemoryPending(); return }
  // 决策待审批（2026-12-09 · 卡 bc08cefc）：点通知 → 决策页，筛「待审批」
  if (type === 'decision-pending') { switchView('decisions'); void refreshDecPending(); return }
  // 问卷待答（2026-11-11）：点通知直接打开问卷页并定位到那一卷 —— 只把窗口拉起来等于没做
  if (type === 'questionnaire-pending') { qnFocusDeck.value = id; qnOpen.value = true; return }
  if (type === 'parse-error') { showToast('任务文件解析失败：' + id, 'error'); return }
  if (type === 'backup-failed') { switchView('settings'); return }
  if (!id) return
  switchView('board')
  let t = (tasks.value || []).find((x: any) => x.id === id)
  if (!t) {
    try { await loadAll() } catch { /* 读不到就走下面的"不在了" */ }
    t = (tasks.value || []).find((x: any) => x.id === id)
  }
  if (t) openCard(t)
  else showToast('这条通知指向的对象已经不在了：' + id, 'info')
}

// 设置页各页签通过 provide 共享同一组 ref（拆分第七刀）——不传几十个 props，也不会出现第二份状态。
provide('fc-settings', {
  appVersion, updateState, checkUpdate, downloadUpdate, installUpdate,
  disableGpu, onDisableGpuChange, THEME_LIST, lightThemes, darkThemes, theme, setTheme,
  APPEARANCE_LIST, appearance, setAppearance,
  IDEA_TEXT_DEFAULT, IDEA_TEXT_HARD_MAX, IDEA_TEXT_MIN, ideaMaxChars, onIdeaMaxChange,
  views, viewLayout, VIEW_PRESETS, VIEWS_MIN_VISIBLE, VIEWS_MAX_VISIBLE, curLayoutName,
  onViewVisibleChange, onViewVisibleToggle, resetCollapsedViews, openViewLayout, applyViewPreset,
  appLogFile, openAppLogDir, copyAppLogPath, showAppLogFromSettings, purgeLogs, openDisclaimer,
  diagSelf, diagSkills, diagActivity, diagBusy, runSelfCheck, checkSkillsCopies, loadDiagActivity, relativeTime,
  addAgentPreset, addPriceRow, agentPresets, fmtShort, idleCfg, idleSave, idleSaving, loadUsageStats, newAgentName, priceMsg, priceRows, priceSaving, removeAgentPreset, savePrices, usageStats_,
  copyPolicyText, openPolicyEdit, openProjectInSettings, policyMap, projects,
  // 花钱动作确认（2026-11-20）：设置 → Agent 用这个开关
  costConfirm, setCostConfirm,
  // DSH 派单总闸（2026-11-21）：设置 → Agent 的四项（默认关；界面只渲染主进程返回值）
  dispatchHealth, dispatchEnabled, refreshDispatchGate, saveDispatchSettings,
})

onMounted(() => {
  /**
   * 全局兜住"误落的文件"（2026-11-25 · 暮雨：「接力日志还是不能拖动导入附件，
   *   **两次都变成用 VS Code 打开**，又逼我先创建再重新改一次」）。
   *
   * 根因是一条链，不止一处：
   *   ① 把文件拖到**没有 drop 处理**的地方 → 浏览器默认行为是"导航到这个文件"；
   *   ② 主进程 `will-navigate` 拦下（对的，否则界面被换掉变白屏）；
   *   ③ 但它拦下后**交给系统打开**（`openTargetExternally` → `shell.openPath`）——
   *      于是 .md 被系统默认程序（他那里是 VS Code）打开。
   *
   * ②③ 那两步是为"点了外链"设计的，对**拖放**来说方向就错了：拖错地方应该什么都不发生。
   * 所以这里在最外层把 dragover / drop 的默认行为掐掉。
   *
   * ⚠ 只掐"默认行为"，不拦事件传递 —— 各处的真拖放（日历拖任务、视图布局、附件区）
   *   都在自己的元素上 `@drop.prevent` 并处理，照旧工作。
   * ⚠ 例外：`<input type=file>` 的原生拖放要用默认行为，放过它。
   */
  const isFileInput = (t: EventTarget | null): boolean => {
    const el = t as HTMLElement | null
    return !!el && el.tagName === 'INPUT' && String((el as HTMLInputElement).type).toLowerCase() === 'file'
  }
  const guard = (e: DragEvent): void => {
    if (isFileInput(e.target)) return
    e.preventDefault()
  }
  window.addEventListener('dragover', guard, false)
  window.addEventListener('drop', guard, false)

  // 派单总闸（2026-11-21）：启动就拉一次。默认关时按钮必须已经置灰 ——
  // 不能等用户点开设置页才去问主进程（那中间他看到的是一排能点的按钮）。
  void refreshDispatchGate()
  // 问卷角标（2026-11-05）：启动时问一次“有没有没批准的卷”，有就在顶栏按钮上挂个数字
  void refreshQnPending()
  // 2026-11-28：新卷可能是 agent 从 MCP 写的，启动那一次之后就不再看 = 用户永远看不到新卷角标。
  // 15 秒轮询 + 聚焦补刷；只在有变化时静默更新数字，不打扰。
  qnPollTimer = setInterval(() => { void refreshQnPending() }, 15000)
  window.addEventListener('focus', onWindowFocusQn)
  // 2026-12-06：切回方寸立刻重读派单/日志（后台节流见 onWindowFocusLogs 注释）
  window.addEventListener('focus', onWindowFocusLogs)
  // 记忆待审批（2026-11-20）：启动拉一次，之后每 10 秒看有没有新的；有新才通知
  void loadMemoryPending()
  memPollTimer = setInterval(() => { void loadMemoryPending() }, 10000)
  // 决策待审批（2026-12-03 · 暮雨：「决策待批…永远不会通知我去看，我根本不知道里面已经攒了三条」）：
  // 原来只有决策页自己那一列，**别的页面完全看不到**。顶栏给个角标，与记忆/问卷同一套形状。
  //
  // 2026-12-10 返工（驳回理由：「已有的通知功能不有效利用算不上解决」）：
  // 原来只在 启动 / 点通知 / 离开决策页 这三个点刷 —— 主进程写进一条决策后，只要人一直待在
  // 别的页，这个数就永远是旧值，跟"攒着没人告诉"没区别。现在补两路，都走**已有的**通知机制：
  //   ① 通知变更即时刷（主进程每次落盘都推，agent 用 decision_propose 写的那条也算）；
  //   ② 30 秒兜底（事件丢了/老 preload 也能收敛，与问卷 15s / 记忆 10s 同一类兜底）。
  void refreshDecPending()
  setInterval(() => { void refreshDecPending() }, 30000)
  try {
    const onNc = (window as any).tegula?.onNotificationsChanged
    if (typeof onNc === 'function') onNc(() => { void refreshDecPending() })
  } catch { /* 老 preload 没有这条通道：兜底轮询照样工作 */ }
  // 派单排队（2026-12-03）：进应用先读一次队列，之后 20 秒一次 ——
  // 「有派单躺在队里没人取」这件事必须自己冒出来，不能等用户想起来去点刷新。
  void refreshPendingDispatches()
  // 2026-12-05：8 秒一拍，与插件取件的节拍一致 —— 被取走后最多一拍就把日志标「进行中」，
  // 用户不用等 20 秒才看见状态变。
  pendingDispatchTimer = setInterval(() => { void refreshPendingDispatches() }, 8000)
  // 2026-12-23：项目问答 —— 停在“问答”页时 5 秒一拍，后台 agent 写回后自动出现“新”。
  qaPollTimer = setInterval(() => {
    if (curView.value === 'projects' && pvView.value === 'qa') void loadQa()
  }, 5000)
  // 待我处理（2026-12-03）：规划备忘数进应用先读一次；它变得最少（agent 写备忘才变），60 秒一次够
  void refreshMemoPending()
  setInterval(() => { void refreshMemoPending() }, 60000)
  // 项目记忆草稿（2026-12-13）：16 页小文件，60s 一拍足够；生成器改状态后无需用户手动刷。
  void refreshProjectMemPending()
  setInterval(() => { void refreshProjectMemPending() }, 60000)
  // 等你签字 · 阶段卡（2026-12-26）：作战计划文件可能被 agent 改，30 秒一拍；
  // 待验收 / 待审批 / 结构地图直接读 tasks（loadAll 重读即可，不另拉）。
  void refreshSignStages()
  setInterval(() => { void refreshSignStages() }, 30000)
  // 测试专用（假 preload 才有 __fcTest）：清空撤销栈。多级栈之后，
  // “撤一步 → 条子消失”不再天然成立，e2e 需要一个"从零开始"的按钮。
  const fcTest = (window as any).__fcTest
  if (fcTest && typeof fcTest === 'object') {
    // 真 Electron 里 __fcTest 可能被冻结/不可扩展；测试钩子失败不该变成产品未捕获错误。
    try { (fcTest as any).clearUndo = () => dismissUndo() } catch { /* noop */ }
  }
  /**
   * 2026-12-08（暮雨贴图：回执 toast 没有底色、字压在按钮上）：
   * 截图用例原先是**直接写死 className** —— 于是它永远拍不到「类型错了会长什么样」，
   * 拍的是一个产品里不存在的形态（自欺）。这里把**真的 showToast** 交出去。
   *
   * ⚠ 两条都是实测踩出来的：
   *   ① 不能挂 `__fcTest` 上 —— 那是 `contextBridge.exposeInMainWorld` 暴露的，
   *      渲染世界只读，赋值被**静默丢弃**（截图里 toast 直接没了）；
   *   ② 不能放进 `if (fcTest ...)` 块里 —— 无头截图环境那个条件可能为假，
   *      整块不执行，钩子根本没挂上。
   * 所以：挂在**普通 window 属性**上，且**无条件**执行。
   */
  try { (window as any).__fcShowToast = (m: string, t?: any) => showToast(m, t) } catch { /* noop */ }
  // 点通知回到具体对象（2026-10-29 dsh-notify 借鉴 #2）；preload 没这个通道时静默跳过，不留僵尸监听
  try { offNotifyFocus = (window as any).tegula?.onNotifyFocus?.((pp: any) => { void onNotifyFocus(pp) }) || null } catch { offNotifyFocus = null }
  // ⚠ 免责声明优先于一切引导：没同意之前不弹数据目录向导（先同意再用）。
  //   2026-11-18：判据改问**主进程**（服务端记录），localStorage 只当显示缓存。
  //   服务不可达（返回 null）≠ 没同意：不弹协议，各 AI 入口会被主进程闸住并说明原因。
  void (async () => {
    const st = await fetchLicenseState()
    if (st && st.ok === true && st.acked) {
      disclaimerAckedAt.value = (st.ack && st.ack.at) || ''
      bootAfterDisclaimer()
      return
    }
    if (st === null) {
      // IPC 不存在/失败：老 preload 或浏览器预览，照常启动；真调用会被主进程拒。
      bootAfterDisclaimer()
      return
    }
    disclaimerMode.value = 'first-run'
    disclaimerOpen.value = true
    pendingAfterDisclaimer = bootAfterDisclaimer
  })()
  loadTaskMeta()
  loadAll()
  // 014：与主进程 prefs.json 对齐 Agent 预设（localStorage 只当缓存，换 origin 不该丢资产）
  syncAgentPresets()
  // 板面偏好：分组方式 + 折叠状态（同样以主进程 prefs.json 为真身）
  // 卡 012：归档设置也在真身里 —— 要等它回来才知道该不该查超期/自动执行，所以走 then。
  void syncBoardPrefs().then(async () => {
    await refreshArchiveOverdue()
    if (archiveAuto.value && Number(archiveDays.value) > 0 && archiveOverdue.value.count > 0) {
      await runArchiveOverdue(true)   // 用户自己开的开关，不弹确认
    }
  })
  // 版本号（设置页首区块显示）
  loadAppVersion()
  // 2026-11-20 BYOK 退场：不再启动时读模型通道；文档拆卡等入口直接走 DSH 派单。
  // 花钱确认偏好（2026-11-20）：设置 → Agent 的开关也读同一份
  void costConfirmLoad()
  // 更新事件订阅：updater 主进程回调 → 设置页状态更新
  const t: any = (window as any).tegula || {}
  if (typeof t.onUpdateAvailable === 'function') {
    t.onUpdateAvailable((d: any) => {
      updateState.value.checked = true
      updateState.value.available = true
      updateState.value.version = d?.version || ''
      updateState.value.msg = '发现新版本 v' + (d?.version || '?')
      updateState.value.busy = false
      showToast('发现新版本 v' + (d?.version || '?'), 'success')
    })
    t.onUpdateNotAvailable(() => {
      updateState.value.checked = true
      updateState.value.available = false
      updateState.value.msg = '已是最新版本'
      updateState.value.busy = false
      showToast('已是最新版本', 'info')
    })
    t.onUpdateProgress((d: any) => {
      updateState.value.msg = '下载中… ' + (d?.percent != null ? Math.round(d.percent) + '%' : '')
    })
    t.onUpdateDownloaded((d: any) => {
      updateState.value.downloaded = true
      updateState.value.msg = 'v' + (d?.version || '?') + ' 已就绪，退出时自动安装'
      // 012：窗口可见时也给个即时反馈（隐藏到托盘时由主进程的系统通知兜住）
      showToast('新版本 v' + (d?.version || '?') + ' 已下载完成，点“立即重启安装”升级', 'success')
    })
    t.onUpdateError((d: any) => {
      updateState.value.checked = true
      updateState.value.busy = false
      updateState.value.msg = '更新出错：' + (d?.message || '未知')
      // 2026-11-28：启动自动检查失败**不弹 toast**（开机没网是常态，不该一开窗就红条）。
      // 设置页那行状态照样写 —— 用户主动打开设置时能看见发生了什么。
      if (!d?.auto) showToast('更新出错：' + (d?.message || '未知'), 'error')
    })
  }
  // 备份状态全局订阅：顶栏指示灯随调度结果实时变化（失败会显红）
  bkInitBackup()
  ncInit()
  // 全局快捷键与通知无关，独立挂载 —— 挂进 ncInit() 会让“通知 IPC 缺失时快捷键也失效”
  document.addEventListener('keydown', onShortcutKeydown)
  // 渲染层错误出口（2026-09-22）：main.ts 的全局上报会广播到这里，
  // 界面上给一条可见的错误条 + “打开日志”，不再让失败无声无息。
  window.addEventListener('fc-app-error', onAppError as EventListener)
  loadAppLogPath()
  checkRuntimeFreshness()
  // 拖拽计数兜底归零：**只对页面内自己拖的元素有效**（那时 dragend/drop 会落在 window 上）。
  // OS 文件拖拽（资源管理器拖进来）收场时这两个监听都收不到 —— 真正兜底的是 dragPulse 心跳。
  window.addEventListener('dragend', dragResetAll)
  window.addEventListener('drop', dragResetAll)
  // 2026-11-29（暮雨：「鼠标悬浮消不掉，直到我打这个字的时候还在」）：
  // 卡片浮层是 position:fixed 的兄弟节点，**不在卡片里**；窗口失焦/切走时没有任何人通知它收场。
  // 这一条兜住"人已经去别的窗口打字了，浮层还挂在方寸上"。
  window.addEventListener('blur', onCardLeave)
})

// 点系统通知回到对象（2026-10-29）：主进程 `notify:focus` → 这里切视图并开卡。
let offNotifyFocus: null | (() => void) = null

onUnmounted(() => {
  window.removeEventListener('blur', onCardLeave)
  if (memPollTimer) { clearInterval(memPollTimer); memPollTimer = null }
  if (qnPollTimer) { clearInterval(qnPollTimer); qnPollTimer = null }
  window.removeEventListener('focus', onWindowFocusQn)
  window.removeEventListener('focus', onWindowFocusLogs)
  if (offNotifyFocus) { try { offNotifyFocus() } catch { /* ignore */ } ; offNotifyFocus = null }
  if (dragTimer) { clearTimeout(dragTimer); dragTimer = null }
  if (cardTipTimer) { clearTimeout(cardTipTimer); cardTipTimer = null }
  // 派单冷却计时器（2026-11-20）：只在有冷却时跑，组件卸载时别漏
  if (dispatchClockTimer) { clearInterval(dispatchClockTimer); dispatchClockTimer = null }
  document.removeEventListener('keydown', onShortcutKeydown)
  window.removeEventListener('fc-app-error', onAppError as EventListener)
  window.removeEventListener('dragend', dragResetAll)
  window.removeEventListener('drop', dragResetAll)
})
</script>

<style src="./styles/app.css"></style>
