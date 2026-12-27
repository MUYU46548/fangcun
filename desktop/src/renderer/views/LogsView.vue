<!--
  执行日志视图（2026-10-23 · 拆分第 1 批第 11 块：模板搬成组件）

  **边界**：与待办（第 10 块）同一套做法 —— 组件只“显示 + 收集意图”，一个副作用都不留。
  父组件把日志那一整坨状态与动作（约 45 个绑定）用 `reactive()` 包成一个对象，
  作为唯一 prop `ctl` 传进来，组件再用 `toRef` 逐个接成顶层绑定 —— **模板因此一字未改**。

  **为什么日志的弹窗没跟着搬**：日志编辑框 / 接力框 / 清理归档框都必须在**任何视图**下能打开 ——
  从日历点一条日志（`open-log`）就会调 `openLog`，而那时 `curView !== 'logs'`。
  搬进本组件的话，组件被 `v-if` 挡着，弹窗整个不渲染 —— 用户点日历上的日志什么也不会发生。
  所以弹窗仍留在 App.vue，本组件只搬 `<main class="logs-view">` 这一层。

  ⚠ `<main id="board" class="logs-view">` 这层壳必须留着：视图互斥、几何断言、
    “.logs-view .batch-bar”这类后代选择器都按它选。

  ⚠ 这里**不许**用 Tailwind 工具类：`tailwind.config.js` 的 content 只覆盖
    `src/renderer/components/`（`check-ui-base` 守着），views/ 下写的 utility 不会生成 CSS。
-->
<template>
  <main id="board" class="logs-view"
    @dragenter.prevent="dragEnter('log')"
    @dragover.prevent="dragPulse()"
    @dragleave="dragLeave('log')"
    @drop="onLogDrop"
    :class="{ 'drop-target': logDragOver }"
  >
    <!-- 工具栏吸顶容器（2026-10-10 用户第 3 条：“新建日志等工具按钮不能始终冻结在
         最顶列，稍微往下拉一点就看不到了”）。原实现里 header 与批量栏都是流内元素，
         跟着 .logs-view 一起滚 —— 列表一长就找不到入口。
         做法：header + 批量栏包进这个 sticky 容器，top padding 由容器自带（.logs-view 的
         padding-top 已让给它），滚动时列表从它下面穿过。
         ⚠ 断言用的是 `.logs-view .batch-bar` 这类**后代**选择器，加这层包裹不影响。 -->
    <div class="logs-sticky">
    <div class="logs-header">
      <div class="logs-header-left">
        <h3>执行日志</h3>
        <span v-if="hiddenLogsCount" class="logs-count-note" data-logs-page-note>
          共 {{ visibleLogs.length }} 条 · 先显示前 {{ visibleLogs.length - hiddenLogsCount }} 条
        </span>
      </div>
      <div class="logs-ctrls">
        <input
          v-model="logSearchInput"
          placeholder="搜索日志..."
          class="log-search"
          @keydown.enter="executeLogSearch"
        />
        <!-- 状态筛选下拉已被**分区**取代（2026-09-28 用户第 5 条）：
             状态是一个"要同时看三样"的东西，用单选下拉只会把画面切碎。
             现在只在下面按 进行中/待处理/已完成/已归档 分区。 -->
        <select v-model="logProjectFilter" class="log-filter" @change="loadLogs">
          <option value="">全部项目</option>
          <option v-for="p in projects" :key="p.id" :value="p.id">{{ p.name || p.id }}</option>
        </select>
        <!-- 排序（2026-10-01 用户第 2 条：日志/待办/看板的排序筛选要灵活）。
             日志此前**只能**按创建倒序，连正序都翻不过来 —— 与待办/看板对齐成一个下拉。 -->
        <select v-model="logSort" class="log-filter" title="排序方式">
          <option value="created_desc">最新创建在前</option>
          <option value="created_asc">最早创建在前</option>
          <option value="date_desc">按归属日期（新→旧）</option>
          <option value="title_asc">按标题排序</option>
          <!-- 卡 001（2026-10-08 拍板=新增日志优先级字段）：高→中→低→未标，同级按创建倒序 -->
          <option value="prio_desc">按优先级（高→低）</option>
        </select>
        <!-- 低频筛选收进抽屉（2026-09-28 用户第 5 条）：Agent / 日期范围此前与搜索框
             并排摊开，6 个控件挤一条线。抽屉里有值时按钮上带角标，避免"筛了却忘了"。 -->
        <Button class="log-more-btn" variant="ghost" size="tool" :class="{ on: logMoreFilterOpen }"
          title="更多筛选：按 Agent、按日期范围" @click="toggleLogMoreFilter">
          ⚙ 更多筛选<span v-if="logMoreFilterCount" class="more-badge">{{ logMoreFilterCount }}</span>
        </Button>
        <template v-if="logMoreFilterOpen">
          <select v-model="logAgentFilter" class="log-filter" @change="loadLogs">
            <option value="">全部 Agent</option>
            <option v-for="a in agentPresets" :key="a" :value="a">{{ a }}</option>
          </select>
          <input v-model="logDateFrom" type="date" class="log-filter" title="起始日期（含）" @change="loadLogs" />
          <span class="log-filter-sep">→</span>
          <input v-model="logDateTo" type="date" class="log-filter" title="截止日期（含）" @change="loadLogs" />
          <Button variant="ghost" size="tool" title="清空 Agent 与日期筛选" @click="clearLogMoreFilters">清空</Button>
        </template>
        <!-- 2026-09-23：日志批量操作入口（用户第1条） -->
        <Button class="batch-mode-btn" variant="ghost" size="tool" :class="{ active: logBatchMode }" @click="toggleLogBatchMode" title="开启批量选择，点击卡片即勾选/取消">
          <span v-if="!logBatchMode">☑ 多选</span>
          <span v-else>☑ <i style="color:#fff">{{ selectedLogBatch.length || 0 }}</i></span>
        </Button>
        <Button variant="primary" size="tool" @click="openNewLog">+ 新建日志</Button>
        <!-- 分区｜按链 分段开关（2026-09-29 第 3 条方案二）：
             默认仍是“分区”—— 加视图不改旧的；“按链”把接力链串成一条竖轨。 -->
        <div class="log-view-seg" title="分区：按状态分块（默认）；按链：把接力链（续自）串成一条竖轨">
          <button class="lvs" :class="{ on: logsViewMode === 'groups' }" @click="setLogsViewMode('groups')">分区</button>
          <button class="lvs" :class="{ on: logsViewMode === 'chain' }" @click="setLogsViewMode('chain')">按链</button>
        </div>
        <Button variant="ghost" size="tool" title="把外部 txt / md / log 导入成日志（也可直接把文件拖进来）" @click="importLogFile">↑ 导入文件</Button>
        <!-- “清理超期”到底做什么：把 status=completed 且 retain_until 已过的日志
             批量改成 archived（**只改状态，不删文件**，logs.ts:cleanupLogs）。
             此前只有这四个字，用户不知道它有什么用（第 3 条）。 -->
        <Button variant="ghost" size="tool"
          title="把“已完成”且保留期已过的日志批量标为“已归档”（只改状态，不删除文件）。保留期在点“完成”时填写"
          @click="executeLogCleanup">清理超期</Button>
        <!-- 按日期批量清理“已归档”日志（2026-10-13 暮雨第 2 条）：
             与“清理超期”的区别要一眼看清 —— 那个只改状态，这个真删（软删到回收站）。 -->
        <Button variant="ghost" size="tool"
          title="按日期批量清理“已归档”日志：移进回收站（可恢复），可先预览命中条数"
          @click="openLogPurge">清理归档…</Button>
      </div>
    </div>
    <!-- 每日推进面（0.6.0 P2“今天推哪一格”）——
         挂在日志页（唯一每天都用的视图），不新增页面；**不让人选**，只报当前该推的那一格。
         三行恒定：推哪格 / 判据 / 状态（空态也是三行，见 shared/dailyBand.ts）。
         选格与文案全在纯函数里，这里只渲染 —— 判据没跑过按"未过"算（fail-closed），
         绝不在查不到结果时把这一格当成做完了。 -->
    <div v-if="dailyBand && dailyBand.visible" class="daily-band" :class="'db-' + dailyBand.kind"
      role="status" aria-live="polite" :title="dailyBand.detail || dailyBand.lines.join('\n')">
      <span class="db-ic" aria-hidden="true">{{ dailyBand.kind === 'ready' ? '◈' : '◇' }}</span>
      <div class="db-lines">
        <div v-for="(ln, i) in dailyBand.lines" :key="'db-' + i" class="db-line" :class="'db-line-' + (i + 1)">{{ ln }}</div>
      </div>
      <!-- 2026-11-03：只在“需要人动一下”时出现 —— ready（有格子可推）或还有待裁决。
           没有计划 / 全过且无积压时不渲染，保持这条带干净。 -->
      <Button v-if="canGoPlan" class="db-go" variant="ghost" size="tool" :title="'去项目页 → 作战计划'"
        @click="gotoPlan">{{ goPlanLabel }}</Button>
    </div>
    <div v-else-if="dailyBandError" class="daily-band db-error" role="status">{{ dailyBandError }}</div>
    <!-- 派单排队（2026-12-03 · 暮雨：「不开 DSH 派单…横幅冒一下就没了，以为能免责？
         日志本身也没有任何标记，鬼知道到底派出去没有？」）——
         这不是 toast：只要队列里还有没人取走的派单，这一条就一直在；
         DSH 里的插件取走文件后它自己消失，所以**它不会撒谎，也不会永久挂着**。 -->
    <div v-if="pendingList.length" class="dispatch-pending-strip" role="status" data-dispatch-pending
      :title="'这些派单只是写进了 .dispatch-dsh 队列，消费方（DSH 里的插件）没取 —— 打开 DSH 后 8 秒内会被取走并开工'">
      <div class="dps-line">
        <span class="dps-ic" aria-hidden="true">⏳</span>
        <span class="dps-txt">
          有 <b>{{ pendingList.length }}</b> 份派单还躺在队列里，<b>没人去取</b>（DSH 没开 / 插件没装）
          <template v-if="pendingOldestText"> · 最早已等 {{ pendingOldestText }}</template>
        </span>
        <span class="dps-hint">打开 DSH 后会自动开工；还没被取走的可以逐条撤回</span>
        <Button variant="ghost" size="tool" title="重新读一次队列（自己也会每 20 秒刷一次）"
          @click="ctl.refreshPendingDispatches()">⟳ 重读</Button>
      </div>
      <div class="dps-items">
        <div v-for="p in pendingList" :key="p.file" class="dps-item" :data-dispatch-pending-item="p.file">
          <span class="dps-item-main" :title="p.file">
            <b>{{ projectLabel(p.project) || '未归属项目' }}</b>
            <span class="dps-item-meta"> · {{ pendingKindLabel(p.kind) }} · {{ pendingRowWait(p) }}</span>
          </span>
          <template v-if="pendingCancelAsk === p.file">
            <span class="dps-confirm-note">撤回后 DSH 就取不到了</span>
            <Button variant="primary" size="tool" :disabled="pendingBusy === p.file"
              :data-dispatch-cancel-confirm="p.file" @click="confirmCancelPending(p)">
              {{ pendingBusy === p.file ? '撤回中…' : '确认撤回' }}
            </Button>
            <Button variant="ghost" size="tool" :disabled="pendingBusy === p.file"
              @click="pendingCancelAsk = ''">取消</Button>
          </template>
          <Button v-else variant="ghost" size="tool" :data-dispatch-cancel="p.file"
            :title="'把这份还没被取走的派单从队列撤回；不会停已在 DSH 跑的会话'"
            @click="pendingCancelAsk = p.file">撤回</Button>
        </div>
      </div>
    </div>
    <div v-if="logBatchMode" class="batch-bar">
      <span class="batch-count">已选 {{ selectedLogBatch.length }}</span>
      <Button variant="ghost" size="tool" title="全选当前筛选下的全部日志（包括还没展开的）" @click="toggleSelectAllLogs">{{ selectedLogBatch.length === visibleLogs.length ? '取消全选' : '全选' }}</Button>
      <!-- 批量优先级（2026-10-09 用户第 4 条“日志多选更智能，比如批量修改日志优先级”）：
           改元数据可逆 → 不弹确认、做完**不退出多选**，连着调几档是正常用法；
           非“待处理”的日志后端拒改 → 跳过几条如实 toast，不静默。 -->
      <select class="batch-prio" value="" @change="executeBatchLogPriority($event)"
              title="给选中的日志批量设置优先级（非“待处理”的日志会如实跳过）">
        <option value="" disabled>批量优先级…</option>
        <option value="高">高</option>
        <option value="中">中</option>
        <option value="低">低</option>
        <option value="__clear__">清除</option>
      </select>
      <!-- 开工单入口已移到**主日志卡上**（2026-10-30 暮雨第 4 条）：
           以前必须先点多选、再在批量栏里找，既隐蔽又和"多选"语义打架。
           现在主日志卡上直接“⧉ 开工单”，带的就是落盘的附属关系。 -->
      <Button variant="ghost" size="tool" title="批量标为已完成（不需要先标“进行中”）" @click="executeBatchLogComplete">批量完成</Button>
      <Button variant="ghost" size="tool" title="批量收进“已归档”分区（只改状态，不删文件）" @click="executeBatchLogArchive">批量归档</Button>
      <button class="danger" title="批量彻底删除（会二次确认，不可撤销）" @click="executeBatchLogDestroy">批量彻底删除</button>
      <Button variant="ghost" size="tool" title="退出多选模式并清空选择" @click="selectedLogBatch = []; logBatchMode = false">取消</Button>
    </div>
    </div>
    <div v-if="logDragOver" class="log-drop-hint">松手导入：每个文件生成一条日志（支持 txt / md / log）</div>
    <div class="logs-list">
      <div v-if="!filteredLogs.length" class="empty-state">
        <div class="empty-icon">📋</div>
        <div class="empty-text">暂无执行日志</div>
      </div>
      <!-- 按状态分区（2026-09-28 用户第 2/5 条）：
           用户原话“分不清哪些没跑、哪些 Agent 正在跑、哪些跑完了”——
           那就让这三种东西在屏幕上**各占一块**，而不是靠一个状态下拉去筛。
           分区顺序 = 关心的顺序：置顶 → 进行中 → 待处理 → 已完成 → 已归档。
           空分区直接不渲染（不留一个"0 条"的空壳）。 -->
      <template v-for="g in renderSections" :key="g.key">
        <!-- 链头（按链视图，2026-09-29 方案二）：链名 + 段数 + 起于/最近 + 两个动作 -->
        <div v-if="g.chain" class="chain-header">
          <span class="chain-ic">⛓</span>
          <span class="chain-name">{{ g.chain.name }}</span>
          <span class="chain-meta">{{ g.chain.count }} 段 · 起于 {{ g.chain.since }} · 最近活跃 {{ g.chain.recent }}</span>
          <span class="chain-grow"></span>
          <Button variant="ghost" size="tool" title="从这条链的最新一格接力：出清旧的 + 建新日志（一个对话框做完四件事）" @click="openRelay(g.chain.tail)">＋ 从链尾继续</Button>
          <Button variant="ghost" size="tool" title="复制链尾日志 ID —— 贴给 AI，get_log 会带回整条链的上下游" @click="copyId(g.chain.tail.id)">⧉ 复制链 ID</Button>
        </div>
        <!-- 分区头（分区视图，原样） -->
        <div v-else-if="g.label" class="log-group-sep" :class="'g-' + g.key">
          <button class="log-group-toggle" @click="toggleLogGroup(g.key)">
            <span class="chev" :class="{ open: !isLogGroupCollapsed(g.key) }"></span>
            <span class="gdot"></span>
            <span class="glabel">{{ g.label }}</span>
            <span class="gn">{{ g.logs.length }}</span>
          </button>
          <span v-if="g.hint" class="log-group-hint">{{ g.hint }}</span>
        </div>
        <!-- 分区/单条 = display:contents（对布局完全透明，卡片仍是 .logs-list 的弹性子项）；
             链 = 竖轨包裹（轨道线 + 节点圆点画在 .chain-rail 上）。 -->
        <div class="log-section" :class="{ 'chain-rail': !!g.chain }" v-show="g.chain || !isLogGroupCollapsed(g.key)">
        <div
          v-for="log in g.logs"
          :key="log.id"
          class="log-card"
          :data-log-id="log.id"
          :class="{ active: log.status === 'active', running: log.running, completed: log.status === 'completed', archived: log.status === 'archived', pinned: log.pinned, selected: logBatchMode && selectedLogBatch.includes(log.id) }"
          @click="onLogCardClick(log)"
          @contextmenu.prevent="openLogMenu($event, log)"
        >
        <div class="log-card-head">
          <span v-if="log.pinned" class="log-pin" title="已置顶：钉在列表最上面">📌</span>
          <span class="log-status-badge" :class="logStatusClass(log)">{{ logStatusLabel(log) }}</span>
          <!-- 2026-12-25（问卷 S2 A）：筹划派单自动生成的日志在标题行挂独立“筹划”徽章（不改标题文字）；
               点一下切到规划页·筹划并选中对应记录。 -->
          <span v-if="log.fromShape" class="log-shape-badge" :data-log-shape="log.fromShape"
            :title="'筹划派单（' + log.fromShape + '）—— 点击打开筹划记录'"
            @click.stop="ctl.openShape?.(log.fromShape)">筹划</span>
          <!-- 2026-11-01：日志不再有“⏳ 等你确认”—— 收口属于任务卡（待验收），日志只记过程。 -->
          <!-- 卡 001：标了优先级的日志在卡面上直接看得见（不标就不占位，历史日志零变化） -->
          <span v-if="log.priority" class="log-prio-badge" :class="'lp-' + logPrioKey(log.priority)"
            :title="'日志优先级：' + localPriority(log.priority)">{{ localPriority(log.priority) }}</span>
          <span class="log-card-title">{{ log.title || '(无标题)' }}</span>
          <!-- 主日志 / 附属日志（2026-10-30 暮雨第 4 条）：关系落盘了，卡面必须一眼看出来 -->
          <span v-if="logHasGroup(log)" class="log-group-badge main"
            :title="'这是主日志，带 ' + log.attached.length + ' 条附属日志 —— 下面框里逐条可见/可改'"
          >🔗 主日志 · 附属 {{ log.attached.length }}</span>
          <span v-else-if="logGroupParent.get(log.id)" class="log-group-badge child"
            :title="'附属在“' + (logGroupParent.get(log.id).title || logGroupParent.get(log.id).id) + '”下面'"
            @click.stop="openLogPreview(logGroupParent.get(log.id))"
          >↳ 附属：{{ (logGroupParent.get(log.id).title || logGroupParent.get(log.id).id).slice(0, 18) }}</span>
          <span v-if="log.attachments && log.attachments.length" class="log-attach-badge"
            :title="log.attachments.length + ' 个附件（截图 / 报告）'">📎{{ log.attachments.length }}</span>
          <span class="log-card-date" :title="log.created">{{ formatDateTime(log.created) }}</span>
        </div>
        <div class="log-card-body">{{ truncate(logCardText(log), 120) }}</div>
        <!-- 附属日志框（2026-10-30 暮雨第 2 条）：**收在主日志里面**，不再散落到各个分区。
             用户原话“干脆主日志下面弄个框，把附属日志一条一条套进去。每条单独能打开看，
             打开改，甚至单独标记完成。但附属关系不丢”。 -->
        <div v-if="logHasGroup(log)" class="log-group-box" @click.stop>
          <div class="log-group-box-head">
            <span class="lg-box-title">附属日志</span>
            <span class="lg-box-count">{{ log.attached.length }} 条</span>
            <span v-if="logGroupStat(log)" class="lg-box-stat">{{ logGroupStat(log) }}</span>
            <span class="lg-box-grow"></span>
            <Button v-if="log.status !== 'archived'" class="lg-bind" variant="ghost" size="tool" title="改绑定：把同一轮的其它日志加进来 / 踢出去（绑定关系会存下来）"
              @click="openLogAttach(log)">改绑定</Button>
            <Button v-if="log.status !== 'archived'" class="lg-done" variant="ghost" size="tool"
              title="主日志 + 全部附属一起完成（已完成/已归档的跳过；保留天数用默认值）"
              @click="completeLogGroupItem(log)">✅ 全组完成</Button>
            <Button class="lg-prompt" variant="ghost" size="tool"
              title="把主日志 + 全部附属按顺序拼成一段提示词复制到剪贴板。只复制，不改任何日志、不启动 agent"
              @click="copyLogGroupAsPrompt(log)">⧉ 复制开工单</Button>
          </div>
          <div class="lg-box-hint">
            开工单 = 复制给 agent 的开场白（主日志一段 + 每条附属标“并行日志”）；<b>只复制，不改状态</b>。
          </div>
          <div class="lg-box-rows">
            <div v-for="k in (logGroupChildren.get(log.id) || [])" :key="'kid-' + k.id"
              class="log-kid-row" :class="{ done: k.status === 'completed', archived: k.status === 'archived' }"
              :data-kid-id="k.id"
              :title="'打开附属日志：' + (k.title || k.id)"
              @click="openLogPreview(k)"
              @contextmenu.prevent="openLogMenu($event, k)">
              <span class="log-status-badge" :class="logStatusClass(k)">{{ logStatusLabel(k) }}</span>
              <span class="lk-title">{{ k.title || k.id }}</span>
              <span class="lk-meta">
                <span v-if="k.project">{{ (projects.find(p => p.id === k.project)?.name) || k.project }}</span>
                <span v-if="k.agentName">🤖 {{ k.agentName }}</span>
                <span>{{ formatDate(k.created) }}</span>
              </span>
              <span class="lk-actions" @click.stop>
                <Button v-if="k.status === 'active'" class="lk-btn lk-run" variant="ghost" size="tool" :class="{ on: k.running }"
                  :title="k.running ? '单独撤销这条的“进行中”，回到“' + logRunningRestoreLabel(k) + '”' : '单独把这条标为“进行中”（不影响同组其它条）'"
                  @click="toggleLogRunning(k)">{{ k.running ? '⏸' : '▶' }}</Button>
                <Button v-if="k.status !== 'completed' && k.status !== 'archived'"
                  class="lk-btn lk-done" variant="ghost" size="tool"
                  title="单独完成这一条（不要求先标进行中）"
                  @click="completeLogItem(k.id)">完成</Button>
                <Button v-if="k.status === 'completed' || k.status === 'archived'"
                  class="lk-btn lk-reopen" variant="ghost" size="tool" title="单独撤销完成 / 归档，退回“待处理”"
                  @click="reopenLogItem(k.id)">↩</Button>
                <Button class="lk-btn lk-edit" variant="ghost" size="tool" title="单独编辑这一条（只读预览也可以点整行）"
                  @click="openLog(k)">编辑</Button>
              </span>
            </div>
            <div v-if="!(logGroupChildren.get(log.id) || []).length" class="lg-box-empty">
              当前筛选下没有可显示的附属日志。
            </div>
          </div>
          <div v-if="logGroupHiddenCount(log)" class="lg-box-hidden">
            另有 {{ logGroupHiddenCount(log) }} 条附属不在当前筛选内（清空搜索 / 项目筛选即可看到；动作仍会作用于全组）。
          </div>
        </div>
        <div class="log-card-meta">
          <span v-if="log.project" class="log-project">{{ (projects.find(p => p.id === log.project)?.name) || log.project }}</span>
          <!-- 关联任务（2026-11-13 卡 2b1e3d59）：此前只渲染 `log.taskId`，而它恒等于 taskIds[0]
               （见 logs.ts:285）→ 一条挂了 7 张卡的日志，卡面上只看得见 1 个 📍，
               另外 6 张在日志页**根本不存在**。现在全列，多于 1 张时标出总数。
               ⚠ 显示标题而不是 id：id 只对人有用（贴给 AI）；翻日志的人在找的是"那件事"。 -->
          <span v-if="logTaskIdsOf(log).length" class="log-task"
            :title="'关联任务：' + logTaskIdsOf(log).join(' · ')">
            📍 {{ logTaskLabel(log) }}<template
              v-if="logTaskIdsOf(log).length > 2"> 等 {{ logTaskIdsOf(log).length }} 张</template>
          </span>
          <span v-if="log.agentName" class="log-agent" title="本次执行 Agent">🤖 {{ log.agentName }}</span>
          <!-- 2026-12-03（暮雨：「没开 DSH 居然也给我把日志标进行中…日志本身也没有任何标记」）：
               队列文件还在 = 这份派单**没有任何人接**。标在卡面上，不靠一闪而过的 toast。
               文件被 DSH 插件取走 → 角标自己消失，所以它不会一直挂着骗人。 -->
          <span v-if="ctl.pendingByLog(log)" class="log-dispatch-pending" data-log-dispatch-pending
            :title="'这份派单还躺在 .dispatch-dsh 队列里，没人去取（DSH 没开 / 插件没装）。' +
              '打开 DSH 后 8 秒内会被取走并开工；在那之前它不会自己跑。文件：' + ctl.pendingByLog(log).file">
            ⏳ 派单排队中 · 已等 {{ ctl.pendingAgeText(ctl.pendingByLog(log)) }} · DSH 没开
          </span>
          <!-- 2026-10-03 用户反馈1（卡 task-20261003-001）：上次的执行 Agent 单独标出 ——
               找上一段的会话就去这个 Agent 里找，不再和“本次”混在一个字段里 -->
          <span v-if="log.prevAgentName" class="log-prev-agent"
            title="上次的执行 Agent（接力来源那段是谁跑的）—— 找上次的会话就去这个 Agent 里找">⤴ 上次 {{ log.prevAgentName }}</span>
          <span v-if="log.sessionId" class="log-session" :title="log.sessionId">🔗 {{ log.sessionId.slice(0, 16) }}{{ log.sessionId.length > 16 ? '…' : '' }}</span>
          <!-- 完成时间：只在**不再进行中**时显示。误点“进行中”不会抹掉这个时间戳
               （它是"退回到已完成"的证据），但既然现在在跑，卡面就别同时报"已完成"。 -->
          <span v-if="log.completed && !log.running" class="log-completed">✓ {{ formatDate(log.completed) }}</span>
          <!-- 改过留痕（2026-10-18 暮雨第 2 条）：已完成的日志现在能改，但改过就亮这个戳 ——
               不是拦着不让改，而是让"这条被事后动过"看得见。 -->
          <span v-if="log.edited" class="log-edited" :title="'最后一次改正文：' + formatDateTime(log.edited)">✎ 改过</span>
          <!-- 卡 004 日志⇄待办互转：目标记录“由 X 转来”（与接力链同款 prev 范式） -->
          <span v-if="log.fromTodo" class="log-from"
            :title="'由待办 ' + log.fromTodo + ' 转来（源待办保留）'">⤴ 待办</span>
          <!-- 接力链（2026-09-29 方案二）：继承来的日志挂一个可复制的链标签 -->
          <span v-if="log.continueFrom" class="chain-tag"
            :title="'接力自 ' + log.continueFrom + ' —— 点一下复制它的 ID'"
            @click.stop="copyId(log.continueFrom)">⛓ 续自 {{ shortLogId(log.continueFrom) }}</span>
          <!-- 2026-09-29 用户第 2 条：日志没有可复制给 AI 的 ID，只能整篇注入 —— 卡面上直接给 ID，点一下只复制 ID -->
          <span class="log-id" title="日志 ID —— 点一下复制，贴给 AI 就能精确定位这一条（不必整篇注入）"
            @click.stop="copyId(log.id)">⧉ {{ log.id }}</span>
        </div>
        <!-- 操作行（2026-09-28 用户第 2 条重排）：
             “进行中”是一个**手动开关**，可开可关；完成/归档**不要求**先打开它，
             所以“完成”按钮在任何未完成/未归档的日志上都直接可用。 -->
        <div class="log-card-actions" @click.stop>
          <Button variant="ghost" size="tool" title="编辑这条日志（点击卡片是只读预览）" @click="openLog(log)">✏️ 编辑</Button>
          <Button variant="ghost" size="tool" title="复制成可直接粘给 agent 的提示词块" @click="copyLogAsPrompt(log.id)">📋 复制</Button>
          <!-- 2026-11-21 暮雨：「后续在日志里加个按钮我顺手测就行」——
               把这条日志的“下一步”写成任务书发给 DSH。没项目就禁用（上下文包按项目拼，不能瞎猜）。 -->
          <!-- ⚠ 2026-11-23（卡 5c315cb7）：这里漏了 `data-cost` —— 而它是**真会开 DSH 会话花钱**的入口。
               设置页 `DshAgentSettings.vue:96` 明写「所有『发送给 DSH…』都带金色 ¥ 角标」，
               但守卫 `e2e-dispatch-click-only.cjs` 只读 `ProjectsView.vue`，所以这里漏了半年没人发现。
               加了 data-cost 后 `app.css` 的 `button[data-cost]` 规则（金色描边 + 右上角 ¥）自动生效。 -->
          <Button class="log-dsh-btn" variant="ghost" size="tool" data-cost
            :disabled="!log.project || !ctl.dispatchEnabled || ctl.dispatchCoolLeft({ id: log.project }) > 0 || !!ctl.logDispatchSending[log.id]"
            :title="!ctl.dispatchEnabled
              ? ctl.dispatchDisabledHint()
              : (ctl.dispatchCoolLeft({ id: log.project }) > 0
                ? '冷却中：' + ctl.dispatchCoolLeft({ id: log.project }) + ' 秒后才能再派（同一项目防连点）'
                : (!log.project
                  ? '这条日志没写项目归属 —— 先编辑它选一个项目，再发送给 DSH'
                  : '把这条日志的「下一步」+ 正文节选写成任务书，发送给 DSH 开一个新会话（可能产生真实费用；会先确认）'))"
            @click="ctl.dispatchLogToDsh(log)">{{ ctl.logDispatchButtonText(log) }}</Button>
          <!-- 主日志 + 附属日志（2026-10-30 暮雨第 4 条）：绑定与全组动作都摆在卡上，
               不再要求“先点多选 → 再找批量栏”。有组时“全组完成 / 开工单”收进下面的
               附属框头（那里才是组的地盘），卡上只留一个“绑定 / 改绑定”入口。 -->
          <Button v-if="!logHasGroup(log) && !logGroupParent.get(log.id) && log.status !== 'archived'" class="log-bind-btn" variant="ghost" size="tool"
            title="把同一轮的其它日志绑到这条主日志下面（绑定关系会存下来，下次还在）"
            @click="openLogAttach(log)">🔗 绑定附属</Button>
          <!-- 卡 004（2026-10-08 拍板=双向）：日志 → 待办。
               2026-10-09 用户第 1 条：先开确认框（可顺手勾“归档源”）；同一条只转一次（待办记 fromLog 防重）。 -->
          <Button variant="ghost" size="tool" title="把这条日志的“下一步”变成一条待办（先确认，可顺手把源日志归档）—— 同一条只转一次"
            @click="askConvertLog(log)">⤴ 转待办</Button>
          <!-- 接力（2026-09-29 方案二）：完成态才有“下一段”——出清 + 新建 + 可开跑在一个对话框里做完 -->
          <Button v-if="log.status === 'completed'" class="relay-btn" variant="ghost" size="tool"
            title="接力：出清这条 + 建新日志继承“下一步”/项目/任务/Agent —— 一个对话框做完四件事"
            @click="openRelay(log)">⏭ 从这里继续</Button>
          <Button class="log-run-btn" variant="ghost" size="tool" :class="{ on: log.running }"
            :title="logHasGroup(log)
              ? (logGroupAllRunning(log)
                ? '撤销全组“进行中”（主日志 + 全部附属）'
                : '把主日志 + 全部附属一起标为“进行中”；要单独改某一条，用下面框里那行的 ▶ / ⏸')
              : (log.running
                ? '撤销“进行中”标记，回到“' + logRunningRestoreLabel(log) + '”'
                : '手动标为“进行中”——只有点了它，这条才算正在跑（不会自动打上）')"
            @click="toggleLogRunning(log)">{{ logRunningLabel(log) }}</Button>
          <Button variant="ghost" size="tool" v-if="log.status !== 'completed' && log.status !== 'archived'"
            title="标记完成（不需要先标“进行中”）"
            @click="completeLogItem(log.id)">完成</Button>
          <Button variant="ghost" size="tool" v-if="log.status === 'completed' || log.status === 'archived'"
            title="撤销完成 / 撤销归档，退回“待处理”（只改状态，不删文件）"
            @click="reopenLogItem(log.id)">↩ 撤销</Button>
          <Button variant="ghost" size="tool" v-if="log.status !== 'archived'" title="收进“已归档”分区" @click="archiveLogItem(log.id)">归档</Button>
          <button class="danger" title="彻底删除这条日志（会二次确认，不可撤销）" @click="destroyLogItem(log.id)">彻底删除</button>
        </div>
      </div>
        </div>
      </template>
    </div>
    <!-- 2026-12-27（卡 0918）：日志页一次只铺前 80 条，余下的点这里继续加。
         221 条日志曾一次渲染 5,737 个节点；筛选 / 搜索 / 排序 / 视图切换会回到第一页。 -->
    <div v-if="hiddenLogsCount" class="logs-more">
      <Button variant="ghost" size="tool" data-logs-more
        :title="'先显示前 ' + (visibleLogs.length - hiddenLogsCount) + ' 条；点一次再显示 80 条'"
        @click="showMoreLogs">显示更多（还有 {{ hiddenLogsCount }} 条）</Button>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, toRef } from 'vue'
import Button from '../components/ui/Button.vue'
import { formatDate, formatDateTime } from '../../shared/time'
import { localPriority } from '../../shared/priority'
import { projectLabel } from '../composables/useProjectNames'

/**
 * 唯一 prop：日志控制器（父组件用 `reactive()` 包过的那一坨）。
 *
 * 两类绑定分两种接法，别统一成一种：
 *   · **状态**（含 computed）→ `toRef(ctl, 'x')`：读写都落在父组件的 reactive 代理上，
 *     `v-model` 能写回、派生值跟着源头变。**直接解构不行** —— 解构拿到的是当时的快照。
 *   · **动作**（函数）→ 直接解构：函数不是 ref，不需要响应式，deconstruct 拿到的就是函数本体。
 */
const props = defineProps<{ ctl: any }>()
/** 每日推进面的跳转：App 负责切到“项目页 → 作战计划”（这里不直接改全局视图） */
const emit = defineEmits<{ (e: 'goto-plan', payload: { file: string; pendingCount: number }): void }>()

const ctl = props.ctl

// ── 状态 ──────────────────────────────────────────────────────────────
const logSearchInput = toRef(ctl, 'logSearchInput')
const logProjectFilter = toRef(ctl, 'logProjectFilter')
const logSort = toRef(ctl, 'logSort')
const logMoreFilterOpen = toRef(ctl, 'logMoreFilterOpen')
const logMoreFilterCount = toRef(ctl, 'logMoreFilterCount')
const logAgentFilter = toRef(ctl, 'logAgentFilter')
const logDateFrom = toRef(ctl, 'logDateFrom')
const logDateTo = toRef(ctl, 'logDateTo')
const logBatchMode = toRef(ctl, 'logBatchMode')
const selectedLogBatch = toRef(ctl, 'selectedLogBatch')
const logsViewMode = toRef(ctl, 'logsViewMode')
const filteredLogs = toRef(ctl, 'filteredLogs')
const visibleLogs = toRef(ctl, 'visibleLogs')
const hiddenLogsCount = toRef(ctl, 'hiddenLogsCount')
const renderSections = toRef(ctl, 'renderSections')
const showMoreLogs = ctl.showMoreLogs
const logDragOver = toRef(ctl, 'logDragOver')
const projects = toRef(ctl, 'projects')
const agentPresets = toRef(ctl, 'agentPresets')
// 每日推进面（0.6.0 P2）：选格结果与读取错误都由父组件给，模板只显示三行
const dailyBand = toRef(ctl, 'dailyBand')
const dailyBandError = toRef(ctl, 'dailyBandError')
/** 只有“有格子可推 / 还有待裁决 / 有未完成要返工”才露跳转；空仓 / 全做完时保持干净 */
const canGoPlan = computed(() => {
  const b = dailyBand.value
  return !!b && (b.kind === 'ready' || Number(b.pendingCount || 0) > 0 || Number(b.reworkCount || 0) > 0)
})
const goPlanLabel = computed(() => {
  const b = dailyBand.value
  if (!b) return '去作战计划 →'
  if (b.kind === 'ready') return '去作战计划 →'
  if (Number(b.reworkCount || 0) > 0) return `去返工 ${b.reworkCount} 张 →`
  return `去裁决 ${b.pendingCount} 张 →`
})
function gotoPlan(): void {
  const b = dailyBand.value
  if (!b) return
  emit('goto-plan', { file: String(b.file || ''), pendingCount: Number(b.pendingCount || 0) })
}
// 主日志 / 附属日志（2026-10-30 第 4 条）：两张映射由父组件算好，模板只查表
const logGroupChildren = toRef(ctl, 'logGroupChildren')
const logGroupParent = toRef(ctl, 'logGroupParent')

// ── 派单排队（2026-12-03）：状态源是 `.dispatch-dsh/` 里的文件本身 ────────────
/** 队列里还没被取走的派单（父组件按 20 秒轮询 + 每次进本页刷新一次） */
const pendingList = toRef(ctl, 'pendingDispatches')
/** 正在二次确认 / 正在撤回的队列文件；空串 = 没有 */
const pendingCancelAsk = ref('')
const pendingBusy = ref('')
/** 最久等了多久（人话）；队列空 → 空串，不编 "0 秒" */
const pendingOldestText = computed(() => {
  const list = pendingList.value || []
  if (!list.length) return ''
  let max = -1
  for (const it of list) {
    const age = Number(it && it.ageMs)
    if (Number.isFinite(age) && age > max) max = age
  }
  return max < 0 ? '' : ctl.pendingAgeText({ ageMs: max })
})

function pendingKindLabel(kind: string): string {
  const k = String(kind || '').trim()
  if (k === 'work') return '开工'
  if (k === 'plan') return '规划'
  return k || '用途未标注'
}

function pendingRowWait(item: any): string {
  const t = ctl.pendingAgeText(item)
  return t ? '已等 ' + t : '时间不明'
}

async function confirmCancelPending(item: any): Promise<void> {
  const file = String(item?.file || '').trim()
  if (!file || pendingBusy.value) return
  pendingBusy.value = file
  try {
    const ok = await ctl.cancelPendingDispatch(item)
    if (ok) pendingCancelAsk.value = ''
  } finally {
    pendingBusy.value = ''
  }
}

/**
 * 卡面摘要：日志正文是 Markdown，卡面却是纯文本 —— 直接把 `##` / `**` 印出来
 * 会让人以为"这是什么乱码"（2026-10-30 暮雨截图）。这里只做"去掉标记留人话"：
 * 代码块整段跳过，标题去掉 #，链接留文字，多余空白压成一行。
 * ⚠ 只用于摘要；正文渲染仍走 renderBody（marked + DOMPurify），两件事别混。
 */
function logCardText(log: any): string {
  const raw = String(log?.content || '')
  if (!raw) return ''
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*_`>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// ── 动作（不需要响应式）────────────────────────────────────────────────
const {
  // 读 / 筛 / 排序
  loadLogs, executeLogSearch, toggleLogMoreFilter, clearLogMoreFilters,
  setLogsViewMode, toggleLogGroup, isLogGroupCollapsed,
  // 每日推进面（0.6.0 P2）—— 进入日志页读一次，切回来就是最新裁决结果
  loadDailyBand,
  // 单条
  openNewLog, openLog, openLogMenu, onLogCardClick, openRelay, openLogPurge,
  copyId, copyLogAsPrompt, copyLogsAsPrompt, askConvertLog,
  toggleLogRunning, completeLogItem, reopenLogItem, archiveLogItem, destroyLogItem,
  executeLogCleanup, importLogFile,
  // 主日志 + 附属日志（2026-10-30 第 4 条）
  openLogAttach, toggleLogGroupRunning, completeLogGroupItem, copyLogGroupAsPrompt, logGroupAllRunning,
  logHasGroup, logGroupStat, logGroupHiddenCount, logRunningLabel, logRunningRestoreLabel,
  openLogPreview,
  // 批量
  toggleLogBatchMode, toggleSelectAllLogs,
  executeBatchLogPriority, executeBatchLogComplete, executeBatchLogArchive, executeBatchLogDestroy,
  // 卡面派生（读 log 对象，纯显示）
  logStatusClass, logStatusLabel, logPrioKey, truncate, shortLogId,
  // 关联任务回显（2026-11-13 卡 2b1e3d59）：此前卡面只显示 taskIds[0]，其余几张在日志页不存在
  logTaskIdsOf, taskTitleOf,
  // 拖入导入 + 拖拽高亮（全站拖拽态）
  onLogDrop, dragEnter, dragPulse, dragLeave,
} = ctl

// 进入日志页就读一次“今天推哪一格”：裁决发生在项目页，这里不做长时间缓存
onMounted(() => { void loadDailyBand() })

/** 关联任务卡面文案（2026-11-21）：模板里别写箭头函数的类型标注，拆到脚本里 */
function logTaskLabel(log: any): string {
  return (logTaskIdsOf(log) || []).slice(0, 2).map((id: string) => taskTitleOf(id) || id).join(' · ')
}
</script>
