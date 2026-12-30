<template>
  <main id="board" class="memory-view">
    <div class="mem-wrap">
      <!-- 2026-11-20：开关关闭时只影响 agent 自动读写；页面照常可看可管 -->
      <div v-if="!memoryEnabled" class="mem-off">
        <b>记忆已关闭</b>
        <span>agent 不会自动读记忆，开工也不会带；数据还在，随时可以开。</span>
        <Button size="tool" variant="primary" @click="enableMemory">开启记忆</Button>
      </div>

      <div class="mem-head">
        <div class="mem-lead">记忆</div>
        <!-- 2026-12-01（11-29 第 2 条「一堆不说人话」）：首屏说明从 5 句压到 1 句；
             完整解释挪进 title，不占第一屏。 -->
        <div class="mem-lead-sub"
          title="记忆是方寸的可选功能，和其他 agent 的记忆互为补充。推荐用来记各项目的施工教训和通用条目：一句话说清是什么，再留一段原文；平时只看那句话，需要细节时再翻原文。AI 可以起草，你点头后才算数；也可以自己记。">
          记施工教训和通用条目：一句话说清是什么，原文留在详情里；AI 起草的要你点头才算数。
        </div>
      </div>

      <!-- 2026-12-11：记忆页两个子页签。项目记忆不进项目页（那边子页签已经太多），
           项目页只留一个跳转入口；这里才是它的家。 -->
      <div class="mem-tabs" role="tablist" aria-label="记忆分类">
        <Button class="mem-tab" size="tool" variant="bare" :class="{ on: memTab === 'claims' }"
          @click="switchTab('claims')">记忆条目</Button>
        <Button class="mem-tab" size="tool" variant="bare" :class="{ on: memTab === 'pending' }"
          @click="switchTab('pending')">待审批<template v-if="pendingCount"> {{ pendingCount }}</template></Button>
        <Button class="mem-tab" size="tool" variant="bare" :class="{ on: memTab === 'cleanup' }"
          @click="switchTab('cleanup')">存量清理</Button>
        <Button class="mem-tab" size="tool" variant="bare" :class="{ on: memTab === 'projects' }"
          @click="switchTab('projects')">项目记忆<template v-if="projectCount"> {{ projectCount }}</template></Button>
      </div>

      <div v-if="memTab === 'claims'">
      <!-- 检索行（2026-11-27 重做）：一排只留「搜索 / 筛选 / 逐条过堂 / 记一条」；
           低频筛选与动作收进「筛选」面板，状态用带计数的胶囊一眼看清。 -->
      <div class="mem-search">
        <input class="mem-q" v-model="q" placeholder="搜一句话或一个词，比如：杀进程、授权、误删"
          aria-label="搜索记忆"
          @keydown.enter="load()" @input="onType()" />
        <Button size="tool" variant="ghost" :class="{ on: moreOpen }" :title="filterButtonTitle"
          @click="moreOpen = !moreOpen">
          {{ moreOpen ? '收起筛选' : '筛选' }}<template v-if="extraFilterCount"> · {{ extraFilterCount }} 项</template>
        </Button>
        <Button v-if="overview && overview.pending" size="tool" variant="ghost" :disabled="busy"
          title="一次看一条：可改、可通过、可驳回、可跳过；键盘 Y 通过 / N 驳回 / 跳过 / Esc 退出" @click="openWalk">逐条审阅 {{ overview.pending }}</Button>
        <Button size="tool" variant="primary" @click="openNew()"><Plus :size="14" aria-hidden="true" /> 记一条</Button>
      </div>

      <div class="mem-status-chips">
        <Button class="mem-status-chip" size="tool" variant="ghost" :class="{ on: statusChip === '有效' }" @click="setStatusChip('有效')">
          有效 {{ overview ? overview.effective : 0 }}
        </Button>
        <Button class="mem-status-chip" size="tool" variant="ghost" :class="{ on: statusChip === '待审批' }" @click="setStatusChip('待审批')">
          待审批 {{ overview ? overview.pending : 0 }}
        </Button>
        <Button class="mem-status-chip" size="tool" variant="ghost" :class="{ on: statusChip === '已撤销' }" @click="setStatusChip('已撤销')"
          title="被你驳回的提案都在这里（数据里叫「已撤销」，文件不删，可恢复）">
          已驳回 {{ overview ? overview.revoked : 0 }}
        </Button>
        <Button class="mem-status-chip" size="tool" variant="ghost" :class="{ on: statusChip === '全部' }" @click="setStatusChip('全部')">
          全部 {{ overview ? overview.total : 0 }}
        </Button>
      </div>

      <!-- 2026-11-29 二次修：回收站是**动作**，不是记忆类别。
           从状态胶囊行挪进「筛选」面板，且必须二次确认；不再一点就批量移走。 -->
      <div v-if="trashAsk" class="mem-trash-warn">
        <span>确认把这一页的 <b>{{ revokeRows.length }}</b> 条已驳回记忆移入回收站？回收站不参与检索 / 注入，随时能还原。</span>
        <Button size="tool" variant="ghost" @click="trashAsk = false">取消</Button>
        <Button size="tool" variant="danger" @click="trashAllRevoked">确认移入</Button>
      </div>
      <!-- 2026-11-30（11-29 第 4 条）：单条移入回收站也要二次确认 —— 记忆不是待办，
           删了必须能找回；「取消」一个字节都不动。 -->
      <div v-if="trashOneAsk" class="mem-trash-warn">
        <span>确认把这一条移入回收站？<b>{{ trashOneAsk.claim || trashOneAsk.file }}</b> —— 回收站不参与检索 / 注入，随时能还原。</span>
        <Button size="tool" variant="ghost" @click="trashOneAsk = null">取消</Button>
        <Button size="tool" variant="danger" @click="trashOne">确认移入</Button>
      </div>
      <!-- 2026-12-01（用户第 2 条）：勾选后能**批量**丢回收站，不用一条一条点。
           口径与单条入口完全一致：只动「已驳回」（状态=已撤销），有效 / 待审批一条不碰。 -->
      <div v-if="trashSelAsk" class="mem-trash-warn">
        <span>确认把选中的 <b>{{ selectedRevokedRows.length }}</b> 条已驳回记忆移入回收站？只动「已驳回」，其他状态一条不动；回收站不参与检索 / 注入，随时能还原。</span>
        <Button size="tool" variant="ghost" @click="trashSelAsk = false">取消</Button>
        <Button size="tool" variant="danger" @click="trashSelected">确认移入</Button>
      </div>

      <div v-show="moreOpen" class="mem-more-panel">
        <select class="mem-sel" v-model="typeFilter" @change="load()">
          <option value="">全部类型</option>
          <option v-for="t in types" :key="t" :value="t">{{ t }}</option>
        </select>
        <!-- 2026-11-20：按项目 / 全局筛；「通用 / 全局」= 没有项目归属
             2026-11-29：选项改从**已登记项目**取（不再用记忆里出现过的字符串）——
             否则「方寸」这种显示名会变成一个只挂 1 条的幽灵项目。 -->
        <select class="mem-sel" v-model="projectFilter" @change="onProjectFilterChange()" title="按项目筛；「跨项目」= 每个项目都算；「通用 / 全局」= 没有项目归属">
          <option value="">全部项目</option>
          <option value="__global__">通用 / 全局</option>
          <option value="跨项目">跨项目（每个项目都算）</option>
          <option v-for="p in filterProjectOptions" :key="'mp-' + p.value" :value="p.value">
            {{ p.label }}{{ p.count ? ' · ' + p.count + ' 条' : '' }}
          </option>
        </select>
        <label class="mem-chk" title="驳回过的记忆默认不显示；打开可以看到它们">
          <input type="checkbox" v-model="includeRevoked" @change="load()" /> 显示已驳回
        </label>
        <label class="mem-chk" title="AI 起草的条目要先经你通过；打开可以看到还没通过的">
          <input type="checkbox" v-model="includePending" @change="load()" /> 显示待审批
          <b v-if="overview && overview.pending" class="mem-pending-count">{{ overview.pending }}</b>
        </label>
        <label class="mem-chk" title="有新待审批记忆时：除了置顶条，还发系统通知（窗口不在前台时）">
          <input type="checkbox" v-model="memoryNotify" @change="saveNotify" /> 待审批提醒
        </label>
        <Button size="tool" variant="ghost" :disabled="busy" @click="rebuild()" title="重新读一遍记忆文件；改了磁盘上的文件后点这里">刷新列表</Button>
        <Button size="tool" variant="ghost" :disabled="busy" @click="openImport()">导入</Button>
        <Button v-if="statusChip === '已撤销' && revokeRows.length" size="tool" variant="ghost"
          class="mem-trash-btn" @click="trashAsk = true"
          title="这是动作，不是类别：把这一页已驳回的条目移进回收站（会再确认一次；可还原）">
          移入回收站…（{{ revokeRows.length }} 条）
        </Button>
        <Button size="tool" variant="ghost" :disabled="busy" @click="organizeAsk = true"
          title="从最近日志和已完成任务生成一份给 DSH 的整理包（不调模型、不写盘）；由 DSH 用 memory_write 起草，全部落待审批">生成整理包</Button>
      </div>

      <!-- 2026-11-29：选了具体项目时，把「跨项目」的条数摆出来 —— 它们开工时也算数，
           否则用户会以为「这个项目只有一条记忆」。默认仍是严格按项目筛，一键可带上。 -->
      <div v-if="crossHint" class="mem-notice">
        <template v-if="includeCrossProject">
          已含「跨项目」的 {{ crossHint.count }} 条（开工简报会带它们）。
          <Button size="tool" variant="ghost" @click="toggleCrossProject()">只看本项目</Button>
        </template>
        <template v-else>
          另有「跨项目」的 {{ crossHint.count }} 条对{{ crossHint.name }}也算数（开工简报会带它们）。
          <Button size="tool" variant="ghost" @click="toggleCrossProject()">一起显示</Button>
        </template>
      </div>

      <div v-if="notice" class="mem-notice">{{ notice }}</div>
      <div v-if="createdBar" class="mem-created">
        <b>刚记下</b>
        <span class="mem-created-claim">{{ createdBar.claim }}</span>
        <Button size="tool" variant="ghost" @click="open(createdBar.file)">详情</Button>
        <Button size="tool" variant="ghost" @click="createdBar = null">关闭</Button>
      </div>
      <div v-if="moreCount" class="mem-more">还有 {{ moreCount }} 条没列出来（按当前排序/预算截断，不是没有）</div>

      <div v-if="pendingVisible.length || selectedFiles.length" class="mem-batch">
        <label class="mem-chk" title="勾上后整页条目一起选中；再点取消">
          <input type="checkbox" :checked="allVisibleSelected" @change="toggleAllVisible" /> 全选本页
        </label>
        <span>已选 <b>{{ selectedFiles.length }}</b> 条 · 这一页有 <b>{{ pendingVisible.length }}</b> 条待审批</span>
        <Button size="tool" variant="primary" :disabled="!selectedFiles.length || batchBusy" @click="approveSelected">通过选中</Button>
        <Button size="tool" variant="ghost" :disabled="!selectedFiles.length || batchBusy"
          @click="askReject(selectedFiles, '选中的 ' + selectedFiles.length + ' 条')">驳回选中</Button>
        <Button size="tool" variant="ghost" :disabled="!selectedFiles.length || batchBusy" @click="openBatchEdit">批量改字段</Button>
        <Button size="tool" variant="ghost" :disabled="!selectedRevokedRows.length || batchBusy"
          :title="selectedRevokedRows.length
            ? '把选中的「已驳回」条目批量移入回收站（会再确认一次；可还原）'
            : '选中的里没有「已驳回」条目 —— 有效 / 待审批不许移入回收站'"
          @click="trashSelAsk = true"><Trash2 :size="14" aria-hidden="true" /> 移入回收站<template v-if="selectedRevokedRows.length">（{{ selectedRevokedRows.length }}）</template></Button>
        <Button size="tool" variant="ghost" :disabled="!selectedFiles.length || batchBusy" @click="selectedFiles = []">清空选择</Button>
        <span class="mem-sep">·</span>
        <Button size="tool" variant="primary" :disabled="batchBusy || !pendingSafeVisible.length"
          :title="pendingSafeVisible.length ? '只批量通过无重复且证据/来源/why 齐的安全项' : '没有可批量通过的安全项'"
          @click="batchAsk = '有效'">全部通过</Button>
        <Button size="tool" variant="ghost" :disabled="batchBusy || !pendingVisible.length"
          @click="askReject(pendingVisible.map((x) => x.file), '全部 ' + pendingVisible.length + ' 条待审批')">全部驳回</Button>
        <template v-if="batchAsk">
          <span class="mem-batch-confirm">确认把 {{ pendingSafeVisible.length }} 条安全项设为“有效”？其余待审批需先补 why / 证据 / 来源或去重，不会批量通过。</span>
          <Button size="tool" variant="primary" :disabled="batchBusy" @click="runBatch">确认</Button>
          <Button size="tool" variant="ghost" :disabled="batchBusy" @click="batchAsk = ''">取消</Button>
        </template>
      </div>

      <div v-if="organizeAsk" class="mem-organize">
        <div>
          <b>生成整理包（给 DSH）</b>
          <span>方寸不调模型、不写记忆：只把最近日志和已完成任务拼成一份整理包；复制给 DSH 后由它用 memory_write 起草，全部落「待审批」，你点通过才生效。</span>
        </div>
        <Button size="tool" variant="primary" :disabled="organizeBusy" @click="runOrganize">{{ organizeBusy ? '生成中…' : '生成整理包' }}</Button>
        <Button size="tool" variant="ghost" :disabled="organizeBusy" @click="organizeAsk = false">取消</Button>
      </div>

      <div v-if="organizePrompt" class="mem-pack">
        <div class="mem-pack-head">
          <b>整理包</b>
          <span>复制给 DSH。包里的来源 id 是唯一凭据；DSH 只能写待审批。</span>
          <span v-if="organizeStats" class="mem-pack-stats">
            已带 {{ organizeStats.existing }} 条已有记忆 · {{ organizeStats.pending }} 条待审批 · {{ organizeStats.merges }} 组疑似重复
          </span>
        </div>
        <textarea class="mem-ta" rows="12" readonly :value="organizePrompt"></textarea>
        <div class="mem-edit-acts">
          <Button size="tool" variant="primary" @click="copyOrganize">复制整理包</Button>
          <Button size="tool" variant="ghost" @click="organizePrompt = ''; organizeStats = null">关闭</Button>
        </div>
      </div>

      <!-- 概览 -->
      <div class="mem-stat" v-if="overview">
        <span>共 <b>{{ overview.total }}</b> 条</span>
        <span class="mem-sep">·</span>
        <span>有效 <b>{{ overview.effective }}</b></span>
        <span v-if="overview.pending"> <span class="mem-sep">·</span> 待审批 <b>{{ overview.pending }}</b></span>
        <span v-if="overview.revoked"> <span class="mem-sep">·</span> 已驳回 <b>{{ overview.revoked }}</b></span>
        <span class="mem-sep">·</span>
        <span>一句话 <b>{{ overview.claims }}</b> 条 · 原文 <b>{{ overview.evidence }}</b> 篇 · 开工常读 <b>{{ overview.pinned }}</b> 条</span>
        <span v-if="overview.legacy" class="mem-legacy">旧格式 {{ overview.legacy }} 条</span>
        <span class="mem-sep">·</span>
        <span>开工时会带 <b>{{ overview.coreChars }}</b>/{{ overview.coreBudget }} 字<template v-if="overview.coreChars < overview.coreBudget">（没占满：多出的预算今天没东西可装）</template></span>
        <span v-if="overview.pinned > 8" class="mem-core-warn">钉住 {{ overview.pinned }} 条 · 核心上限 8（只取跨项目前 8 条，去条目里取消多余钉住）</span>
        <span class="mem-sep">·</span>
        <span class="mem-types">
          <span v-for="(n, t) in overview.byType" :key="t" class="mem-tag">{{ t }} {{ n }}</span>
        </span>
      </div>

      <!-- 开工简报预览（2026-12-02 · 卡 89ff0e4e）：选定项目时给「会带哪几条 / 被剪哪几条」。
           默认折叠，不抢首屏；剪了谁必须列 id，不只报一个数。 -->
      <details class="mem-inject" v-if="briefPreview && briefPreview.total > 0">
        <summary>
          开工简报（{{ projectLabel(briefPreview.project, projectCatalog) }}）：会带 <b>{{ briefPreview.returned }}</b> 条
          <template v-if="briefPreview.dropped"> · 被剪 <b>{{ briefPreview.dropped }}</b> 条</template>
          · {{ briefPreview.chars }}/{{ briefPreview.budget }} 字（最多 {{ briefPreview.limit }} 条）
        </summary>
        <div class="mem-inject-body">
          <div class="mem-inject-h">会带</div>
          <div v-for="it in briefPreview.items" :key="it.id" class="mem-inject-row">
            <code>{{ it.id }}</code><span>{{ it.claim }}</span>
          </div>
          <template v-if="briefPreview.dropped">
            <div class="mem-inject-h">
              被剪（{{ briefPreview.dropped }} 条<template v-if="briefPreview.droppedMore">，下面只列前 {{ briefPreview.droppedItems.length }}</template>）
            </div>
            <div v-for="d in briefPreview.droppedItems" :key="d.id" class="mem-inject-row cut">
              <code>{{ d.id }}</code><span>{{ d.claim }}</span>
              <span class="mem-inject-why">{{ d.reason === 'budget' ? '超字数' : '超条数' }}</span>
            </div>
            <div v-if="briefPreview.droppedMore" class="mem-inject-more">还有 {{ briefPreview.droppedMore }} 条没列出来（共 {{ briefPreview.dropped }} 条被剪）</div>
          </template>
        </div>
      </details>

      <!-- 重复候选（P16.3 合并有根）：只给候选，点合并才动；合并句必须是原句之一 -->
      <div v-if="mergeCandidates.length" class="mem-merge">
        <div class="mem-merge-h">
          <b>发现 {{ mergeCandidates.length }} 组可能重复</b>
          <span>合并只留最长的一句原话；其余标「已撤销 + 被合并」，文件不删。</span>
        </div>
        <div v-for="c in mergeCandidates" :key="c.ids.join(',')" class="mem-merge-row">
          <div class="mem-merge-txt">
            <div class="mem-merge-claim">{{ c.claim }}</div>
            <div class="mem-merge-ids">{{ c.ids.join(' / ') }} · 重合 {{ Math.round((c.share || 0) * 100) }}%</div>
          </div>
          <template v-if="mergeAsk === c.ids.join(',')">
            <span class="mem-merge-confirm">确认合并 {{ c.ids.length }} 条？</span>
            <Button size="tool" variant="primary" :disabled="mergeBusy" @click="doMerge(c)">确认合并</Button>
            <Button size="tool" variant="ghost" :disabled="mergeBusy" @click="mergeAsk = ''">取消</Button>
          </template>
          <Button v-else size="tool" variant="ghost" @click="mergeAsk = c.ids.join(',')">合并</Button>
        </div>
      </div>

      <!-- 人工合并（2026-11-27 用户拍板 C）：自己看出重复也能合，不必等 45% 字面簇。
           2026-12-01：只在**选了 ≥2 条有效**时才出现 —— 勾已驳回去批量回收站时，
           原来会多出一块「只能合有效条目」的禁用合并条，纯噪音。 -->
      <div v-if="selectedEffectiveCount >= 2" class="mem-merge">
        <div class="mem-merge-h">
          <b>把选中的 {{ selectedFiles.length }} 条合成一条</b>
          <span>保留最长原句；其余标「已撤销 + 被合并」，文件不删。</span>
          <span v-if="!manualMerge.ok" class="mem-merge-why">{{ manualMerge.why }}</span>
        </div>
        <div class="mem-merge-row">
          <span class="mem-merge-ids">只能合「同类型、同作用域」的有效条目</span>
          <template v-if="manualMergeAsk">
            <span class="mem-merge-confirm">确认合并 {{ manualMerge.ids.length }} 条？</span>
            <Button size="tool" variant="primary" :disabled="mergeBusy" @click="doManualMerge">确认合并</Button>
            <Button size="tool" variant="ghost" :disabled="mergeBusy" @click="manualMergeAsk = false">取消</Button>
          </template>
          <Button v-else size="tool" variant="ghost" :disabled="!manualMerge.ok || mergeBusy"
            :title="manualMerge.ok ? '' : manualMerge.why" @click="manualMergeAsk = true">合并选中</Button>
        </div>
      </div>

      <!-- 弱相关（2026-12-01）：同类型同作用域、重合 18%–45%。
           45% 以上是删重候选（上面那两块）；这一段只提示，不自动合并。
           2026-12-02：UI 重排 —— 原来 A↔B 挤在一行、元信息连成一条灰字墙；
           现在按「A / ↔ / B」两栏 + 底部小标签，扫读时先看到两句话，再看重合度。 -->
      <details v-if="weakPairs.length" class="mem-weak">
        <summary class="mem-weak-head">
          <span class="mem-weak-title">弱相关 <b>{{ weakPairs.length }}</b> 组</span>
          <span class="mem-weak-sub">只是相似，不一定是重复；要合并请勾选两条用上面的「合并选中」。</span>
        </summary>
        <div class="mem-weak-list">
          <div v-for="(p, i) in weakPairs" :key="'wp' + i" class="mem-weak-row">
            <div class="mem-weak-claims">
              <div class="mem-weak-claim">{{ p.a.claim }}</div>
              <div class="mem-weak-vs" aria-hidden="true"><ArrowLeftRight :size="14" aria-hidden="true" /></div>
              <div class="mem-weak-claim">{{ p.b.claim }}</div>
            </div>
            <div class="mem-weak-meta">
              <span class="mem-weak-chip">{{ p.kind }}</span>
              <span class="mem-weak-chip">重合 {{ Math.round((p.overlap || 0) * 100) }}%</span>
              <span v-if="p.shared && p.shared.length" class="mem-weak-chip subtle">共同词 {{ p.shared.join(' · ') }}</span>
            </div>
          </div>
        </div>
      </details>

      <!-- 空态：必须分清"还没录"与"筛出来没有" -->
      <div class="mem-empty" v-if="!rows.length && !busy">
        <template v-if="overview && overview.total === 0">
          还没有记过任何东西。点「记一条」开始：一句话说清是什么，原文放详情。
          <div class="mem-empty-act">
            <Button size="tool" variant="primary" @click="openNew()"><Plus :size="14" aria-hidden="true" /> 记下第一条</Button>
          </div>
        </template>
        <template v-else>
          没有找到匹配的记忆（库里共有 {{ overview ? overview.total : '?' }} 条）。换个词，或打开「显示已驳回」再试。
          <template v-if="overview && overview.pending && !includePending">
            另有 <b>{{ overview.pending }}</b> 条待审批，打开「显示待审批」查看。
          </template>
        </template>
      </div>

      <!-- 结果 -->
      <div class="mem-item" :class="{ 'mem-created-hit': createdBar && createdBar.id === r.id }"
        :data-mem-row="r.id" v-for="r in rows" :key="r.file">
        <div class="mem-i-h">
          <label class="mem-pick" title="选中后可批量通过 / 驳回 / 改项目分类">
            <input type="checkbox" :value="r.file" v-model="selectedFiles" />
          </label>
          <span class="mem-badge" :class="'is-' + badgeKey(r.type)">{{ r.type || '—' }}</span>
          <span class="mem-title">{{ r.claim || r.title || r.file }}</span>
          <span class="mem-impact" v-if="r.importance" :class="'imp-' + impactKey(r.importance)">
            {{ importanceLabel(r.importance) }}
          </span>
          <span v-if="r.pinned" class="mem-pin" title="常读：每次开工都会带上这一条">常读</span>
        </div>
        <div class="mem-i-sub">
          <span v-if="r.time" class="mem-when">{{ fmtTime(r.time) }}</span>
          <span v-if="r.project" class="mem-proj">{{ projectLabel(r.project, projectCatalog) }}</span>
          <span v-if="r.source" class="mem-source" :title="'来源：' + r.source">来源 {{ r.source }}</span>
          <span v-if="r.why" class="mem-why" :title="'为什么值得记：' + r.why">为什么值得记 {{ r.why }}</span>
          <span class="mem-conf" title="可信度：你亲口说的/已核实的高，AI 推断的低">可信 {{ confidencePct(r.confidence) }}</span>
          <span class="mem-imp-num" title="重要度 1–5">重要 {{ r.importance }}/5</span>
          <span v-for="tg in r.tags" :key="tg" class="mem-chip">{{ tg }}</span>
          <span v-if="r.status === '已撤销'" class="mem-revoked" title="被驳回的提案（数据里叫「已撤销」）；文件不删，可恢复">已驳回</span>
          <span v-if="r.status === '待审批'" class="mem-pending">待审批</span>
          <span v-if="r.approvalTime || r.approvalNote" class="mem-approved"
            :title="'上次审批：' + (r.approvalTime ? fmtTime(r.approvalTime) : '时间不详') + (r.approvalNote ? ' · ' + r.approvalNote : '') + (r.supersededBy ? ' · 被 ' + r.supersededBy + ' 取代' : '')">
            上次审批 {{ r.approvalTime ? fmtTime(r.approvalTime) : '时间不详' }}<template v-if="r.approvalNote"> · {{ r.approvalNote }}</template><template v-if="r.supersededBy"> <ArrowRight :size="12" aria-hidden="true" /> {{ r.supersededBy }}</template>
          </span>
          <span v-if="r.legacy" class="mem-legacy">旧格式</span>
        </div>
        <div class="mem-i-acts">
          <Button size="tool" variant="ghost" @click="open(r.file, r)" title="看这一条的一句话、原文，以及编辑 / 撤销 / 移入回收站">详情</Button>
          <Button size="tool" variant="ghost" @click="openEdit(r)" title="改这句话 / 原文 / 参数"><Pencil :size="14" aria-hidden="true" /> 编辑</Button>
          <template v-if="r.status === '待审批'">
            <Button size="tool" variant="primary" @click="setStatus(r, '有效')"
              title="通过后这条才参与默认检索"><Check :size="14" aria-hidden="true" /> 通过</Button>
            <Button size="tool" variant="ghost" @click="setStatus(r, '已撤销')"
              title="驳回：文件不删，标为已撤销（撤销≠删除）"><CircleX :size="14" aria-hidden="true" /> 驳回</Button>
          </template>
          <Button v-else-if="r.status !== '已撤销'" size="tool" variant="ghost" @click="setStatus(r, '已撤销')"
            title="标记为已撤销：文件不删，只是不再算数（撤销后可恢复）">∅ 撤销这条</Button>
          <template v-else>
            <Button size="tool" variant="ghost" @click="setStatus(r, '有效')"
              title="恢复成有效（撤销≠删除，所以能恢复）"><RotateCcw :size="14" aria-hidden="true" /> 恢复有效</Button>
            <Button size="tool" variant="ghost" class="mem-trash-one" @click="askTrashOne(r)"
              title="把这一条移入回收站（不参与检索 / 注入，随时能还原）"><Trash2 :size="14" aria-hidden="true" /> 移入回收站</Button>
          </template>
        </div>
      </div>
    </div>

    <!-- 详情（2026-11-30 · 暮雨 11-29 第 4 条）：
         原来这个浮层只有一个只读 <pre>，把「这一条到底是什么」挡在后面 —— 用户原话
         「点进去是一个没用的原文窗口（不能编辑不能改，一点意义都没有）」。
         现在按 一句话 → 元数据 → 原文 → 动作 排；编辑 / 撤销或恢复 / 移入回收站都在这里。 -->
    <div v-if="opened" class="mem-edit-mask" @mousedown.self="closePreview">
      <div class="mem-preview">
        <div class="mem-preview-h">
          <b>记忆详情</b>
          <span class="mem-preview-claim">{{ openedClaim }}</span>
          <Button size="tool" variant="ghost" @click="closePreview">关闭</Button>
        </div>
        <div v-if="openedRow" class="mem-detail-meta">
          <span class="mem-badge" :class="'is-' + badgeKey(openedRow.type)">{{ openedRow.type || '—' }}</span>
          <span v-if="openedRow.project">{{ projectLabel(openedRow.project, projectCatalog) }}</span>
          <span>可信 {{ confidencePct(openedRow.confidence) }}</span>
          <span>重要 {{ openedRow.importance }}/5</span>
          <span>{{ openedRow.status }}</span>
          <span v-if="openedRow.approvalTime">上次审批 {{ fmtTime(openedRow.approvalTime) }}<template v-if="openedRow.approvalNote"> · {{ openedRow.approvalNote }}</template></span>
          <span v-if="openedRow.source" class="mem-detail-src">来源 {{ openedRow.source }}</span>
          <span v-if="openedRow.why" class="mem-detail-why">为什么值得记：{{ openedRow.why }}</span>
          <span v-if="openedRow.status === '已撤销' && openedRow.rejectReason" class="mem-detail-reject">驳回原因：{{ openedRow.rejectReason }}</span>
        </div>
        <!-- 2026-12-01（11-29 第 7 条后半）：被取代的旧条目要能看到「新条目说的是什么」，
             不再只有一个 id 让人自己去搜。 -->
        <div v-if="openedRow && openedRow.supersededBy" class="mem-superseded">
          <b>已由新条目取代</b>
          <span v-if="openedSuperseded && openedSuperseded.claim">{{ openedSuperseded.claim }}</span>
          <span v-else class="mem-superseded-loading">正在读新条目…</span>
          <code>{{ openedRow.supersededBy }}</code>
        </div>
        <!-- 2026-12-01（11-29 第 7 条后半）：新「事故」和旧教训撞车时提示复发。
             只提示，不阻断、不自动改状态；旧条能点开看。 -->
        <div v-if="openedWatch.length" class="mem-watch">
          <b>同类旧条（{{ openedWatch.length }}）</b>
          <div class="mem-watch-sub">这条「事故」和旧教训相像 —— 如果那条没被遵守，这就是复发。</div>
          <div v-for="w in openedWatch" :key="'mw' + w.id" class="mem-watch-row">
            <span class="mem-badge" :class="'is-' + badgeKey(w.kind)">{{ w.kind }}</span>
            <span class="mem-watch-claim">{{ w.claim }}</span>
            <code>{{ w.id }}</code>
            <span class="mem-watch-pct">重合 {{ Math.round((w.overlap || 0) * 100) }}%</span>
            <Button size="tool" variant="ghost" @click="openWatched(w)">看旧条</Button>
          </div>
        </div>
        <div v-if="openedClaim" class="mem-detail-claim">{{ openedClaim }}</div>
        <div class="mem-detail-sub">原文 / 证据</div>
        <pre class="mem-preview-body">{{ openedEvidence || openedText || '（原文为空）' }}</pre>
        <div v-if="openedRow" class="mem-edit-acts">
          <Button size="tool" variant="primary" @click="openEdit(openedRow); closePreview()"><Pencil :size="14" aria-hidden="true" /> 编辑</Button>
          <Button v-if="openedRow.status === '已撤销'" size="tool" variant="ghost"
            @click="askTrashOne(openedRow); closePreview()"><Trash2 :size="14" aria-hidden="true" /> 移入回收站</Button>
          <Button v-if="openedRow.status === '已撤销'" size="tool" variant="ghost"
            @click="setStatus(openedRow, '有效'); closePreview()"><RotateCcw :size="14" aria-hidden="true" /> 恢复有效</Button>
          <Button v-else size="tool" variant="ghost"
            @click="setStatus(openedRow, '已撤销'); closePreview()">∅ 撤销这条</Button>
        </div>
      </div>
    </div>

    <!-- 新建 / 编辑（2026-11-18 开放写；2026-11-20 改成 claim + 证据） -->
    <div v-if="editing" class="mem-edit-mask" @mousedown.self="cancelEdit">
      <div class="mem-edit" tabindex="-1" role="dialog" aria-modal="true"
        :aria-label="formFile ? '改这一条记忆' : '记一条记忆'"
        @keydown.ctrl.enter.prevent="saveEdit(false)" @keydown.esc="cancelEdit">
        <h3>{{ formFile ? '改这一条记忆' : '记一条记忆' }}</h3>
        <div v-if="draftRestored" class="mem-edit-draft">
          <span>已恢复上次未保存的草稿（切页或关窗都没丢）</span>
          <button type="button" class="mem-draft-discard" @click="discardDraft">丢弃草稿</button>
        </div>
        <div v-if="formFile && formStatus === '待审批'" class="mem-edit-pending">
          待审批 · 通过前可以改；点「保存并通过」= 一次完成修改 + 转正。
        </div>
        <div class="mem-edit-hint">
          <b>一句话</b>：以后搜索和开工提示只看这句，要能单独看懂。
          <b>原文</b>：贴当时的事实或原话，越长越好，不用压缩。
          这不是待办，也不是日志 —— 它记的是“发生过什么、哪条规矩是拿损失换来的”。
          <br>
          <!-- 2026-12-06（用户：「待审批搞不了，我写一条测试记忆自动入库」）：说清两种来源的差别，
               否则"自己写的直接进库"看起来像闸坏了。 -->
          <b>谁写的决定它落哪</b>：你自己在这里记的<b>直接生效</b>（你就是审批人）；
          agent / DSH 记的才落「待审批」，要你点通过才生效 —— 那一列在上方「待审批 N」。
        </div>
        <div class="mem-edit-row">
          <label><span class="mem-lb">类型<b>*</b></span>
            <select v-model="form.type" class="mem-sel">
              <option v-for="t in types" :key="'mt-' + t" :value="t">{{ t }}</option>
            </select>
          </label>
          <label><span class="mem-lb">重要度</span>
            <select v-model.number="form.importance" class="mem-sel">
              <option v-for="n in [5, 4, 3, 2, 1]" :key="'mi-' + n" :value="n">{{ importanceLabel(n) }}（{{ n }}）</option>
            </select>
          </label>
          <label><span class="mem-lb">可信度</span>
            <input v-model.number="form.confidence" type="number" min="0" max="1" step="0.05"
              class="mem-inp mem-num" title="0–1：你亲口说的/已核实的高，AI 推断的低" />
          </label>
          <label><span class="mem-lb">项目</span>
            <!-- 2026-11-29 二次修：datalist 会按当前值（「跨项目」）过滤候选，用户只看到一条。
                 改成真下拉：固定项 + 已登记项目；旧数据里的未登记 id 也保留可选，不会一打开就丢。 -->
            <select v-model="form.project" class="mem-inp" data-mem-project
              title="从已登记项目里选；不填 = 通用 / 全局">
              <option value="">通用 / 全局（不填）</option>
              <option value="跨项目">跨项目（每个项目都算）</option>
              <option v-for="p in projectPickOptions" :key="'fp-' + p.id" :value="p.id">{{ p.label }}</option>
            </select>
            <span v-if="formProjectHint.text" class="mem-hint" :class="{ 'mem-hint-warn': formProjectHint.warn }">
              {{ formProjectHint.text }}
            </span>
          </label>
        </div>
        <label class="mem-edit-wide"><span class="mem-lb">来源<b>*</b></span>
          <input v-model="form.source" class="mem-inp" placeholder="谁说的 / 哪次事故 / 哪个文件" />
        </label>
        <label class="mem-edit-wide"><span class="mem-lb">为什么值得记（不记会怎样）<b>*</b></span>
          <input v-model="form.why" class="mem-inp" placeholder="为什么值得记：不记会怎样（必填）" />
        </label>
        <label class="mem-edit-wide"><span class="mem-lb">一句话（必填，最多 200 字）<b>*</b></span>
          <textarea v-model="form.claim" class="mem-ta mem-ta-claim" rows="2" maxlength="200"
            placeholder="例：动手前先报目标路径，别凭名字猜系统归属。"></textarea>
          <span class="mem-count">{{ form.claim.length }}/200 字（建议 120 字内）</span>
        </label>
        <label class="mem-edit-wide"><span class="mem-lb">原文 / 证据（必填）<b>*</b></span>
          <textarea v-model="form.evidence" class="mem-ta" rows="9"
            placeholder="把当时的原话、报错或经过贴在这里。不用总结，越长越好。"></textarea>
        </label>
        <label class="mem-chk mem-pin-chk">
          <input type="checkbox" v-model="form.pinned" /> 开工时常读（固定放进开工提示，只给最该反复看的几条）
        </label>
        <div class="mem-edit-hint" v-if="formFile && (form.approvalTime || form.approvalNote)">
          上次审批：{{ form.approvalTime ? fmtTime(form.approvalTime) : '时间不详' }}
          <template v-if="form.approvalNote"> · {{ form.approvalNote }}</template>
        </div>
        <div v-if="editErr" class="mem-edit-err">{{ editErr }}</div>
        <div class="mem-edit-acts">
          <Button variant="ghost" size="tool" @click="cancelEdit">取消</Button>
          <Button v-if="formFile && formStatus === '待审批'" variant="primary" size="tool" :disabled="editBusy"
            @click="saveEdit(true)">保存并通过</Button>
          <Button variant="primary" size="tool" :disabled="editBusy" @click="saveEdit(false)">
            {{ editBusy ? '存…' : (formFile ? '保存修改' : '存下这一条') }}
          </Button>
        </div>
      </div>
    </div>

    <!-- 批量改字段（2026-11-20）：只改分类/标签/参数，不碰正文与状态 -->
    <div v-if="batchEditAsk" class="mem-edit-mask" @mousedown.self="batchEditAsk = false">
      <div class="mem-edit mem-batch-edit">
        <h3>批量改 {{ selectedFiles.length }} 条</h3>
        <div class="mem-edit-hint">
          只改分类 / 标签 / 参数，<b>不碰一句话和原文</b>，也不改状态。留「不改」的字段保持原样。
        </div>
        <div class="mem-edit-row">
          <label><span class="mem-lb">项目</span>
            <select v-model="batchForm.projectMode" class="mem-sel">
              <option value="keep">不改</option>
              <option value="set">改成…</option>
              <option value="global">清空为通用 / 全局</option>
            </select>
          </label>
          <label v-if="batchForm.projectMode === 'set'"><span class="mem-lb">目标项目</span>
            <select v-model="batchForm.project" class="mem-inp" data-mem-project-batch>
              <option value="">选一个已登记项目…</option>
              <option value="跨项目">跨项目（每个项目都算）</option>
              <option v-for="p in registryProjects" :key="'bp-' + p.id" :value="p.id">
                {{ p.name }}（{{ p.id }}）
              </option>
            </select>
          </label>
          <label><span class="mem-lb">类型</span>
            <select v-model="batchForm.type" class="mem-sel">
              <option value="">不改</option>
              <option v-for="t in types" :key="'bt-' + t" :value="t">{{ t }}</option>
            </select>
          </label>
          <label><span class="mem-lb">重要度</span>
            <select v-model="batchForm.importance" class="mem-sel">
              <option value="">不改</option>
              <option v-for="n in [5, 4, 3, 2, 1]" :key="'bi-' + n" :value="String(n)">{{ importanceLabel(n) }}（{{ n }}）</option>
            </select>
          </label>
        </div>
        <div class="mem-edit-row">
          <label><span class="mem-lb">标签</span>
            <select v-model="batchForm.tagsMode" class="mem-sel">
              <option value="keep">不改</option>
              <option value="set">改成…</option>
              <option value="clear">清空</option>
            </select>
          </label>
          <label v-if="batchForm.tagsMode === 'set'"><span class="mem-lb">标签（逗号分隔）</span>
            <input v-model="batchForm.tags" class="mem-inp" placeholder="例：事故,强杀进程" />
          </label>
          <label><span class="mem-lb">常读</span>
            <select v-model="batchForm.pinned" class="mem-sel">
              <option value="keep">不改</option>
              <option value="true">设为常读</option>
              <option value="false">取消常读</option>
            </select>
          </label>
        </div>
        <div v-if="batchEditErr" class="mem-edit-err">{{ batchEditErr }}</div>
        <div class="mem-edit-acts">
          <Button variant="ghost" size="tool" :disabled="batchEditBusy" @click="batchEditAsk = false">取消</Button>
          <Button variant="primary" size="tool" :disabled="batchEditBusy" @click="applyBatchEdit">
            {{ batchEditBusy ? '改…' : '应用到选中的 ' + selectedFiles.length + ' 条' }}
          </Button>
        </div>
      </div>
    </div>

    <!-- 驳回（2026-11-20）：理由写进审批备注；文件不删 -->
    <div v-if="rejectAsk" class="mem-edit-mask" @mousedown.self="closeReject">
      <div class="mem-edit mem-reject">
        <h3>驳回 {{ rejectLabel }}</h3>
        <div class="mem-edit-hint">驳回 = 标“已撤销”（界面上显示为“已驳回”），文件不删；原因与补充会写进审批备注，并回流到写前反例清单。</div>
        <label class="mem-edit-wide"><span class="mem-lb">驳回原因（7 类必选）<b>*</b></span>
          <select v-model="rejectReasonKind" class="mem-sel" data-mem-reject-reason>
            <option value="">选一类原因…</option>
            <option v-for="r in rejectReasons" :key="'rr-' + r" :value="r">{{ r }} — {{ rejectReasonHint(r) }}</option>
          </select>
        </label>
        <label class="mem-edit-wide"><span class="mem-lb">补充一句（可空）</span>
          <textarea v-model="rejectReason" class="mem-ta" rows="3"
            placeholder="例：这条已经被后来的决定推翻 / 原句里哪里不对"></textarea>
        </label>
        <div class="mem-edit-acts">
          <Button variant="ghost" size="tool" :disabled="rejectBusy" @click="closeReject">取消</Button>
          <Button variant="primary" size="tool" :disabled="rejectBusy || !rejectReasonKind" @click="runReject">
            {{ rejectBusy ? '驳回中…' : '确认驳回' }}
          </Button>
        </div>
      </div>
    </div>

    <!-- 逐条审阅（2026-11-27 用户拍板 C；2026-12-01 改名并补“就地编辑”）：
         一次只看一条，键盘走完一批；看的时候能改一句/改原文，不用退出去找。 -->
    <div v-if="walkOpen" class="mem-edit-mask" @mousedown.self="closeWalk">
      <div class="mem-walk">
        <div class="mem-walk-h">
          <b>逐条审阅</b>
          <span>{{ walkIdx + 1 }} / {{ walkItems.length }}</span>
          <span class="mem-walk-keys">Y 通过 · N 驳回 · <ArrowRight :size="12" aria-hidden="true" /> 跳过 · Esc 退出</span>
          <Button size="tool" variant="ghost" @click="closeWalk">退出</Button>
        </div>
        <template v-if="walkCurrent">
          <div class="mem-walk-claim">{{ walkCurrent.claim }}</div>
          <div class="mem-walk-meta">
            <span>{{ walkCurrent.type || '—' }}</span>
            <span v-if="walkCurrent.project">{{ projectLabel(walkCurrent.project, projectCatalog) }}</span>
            <span v-if="walkCurrent.source" class="mem-walk-src" :title="'来源：' + walkCurrent.source">来源 {{ walkCurrent.source }}</span>
            <span>可信 {{ Math.round(Number(walkCurrent.confidence || 0) * 100) }}%</span>
          </div>
          <pre class="mem-walk-ev">{{ walkCurrent.evidence || '（没有证据正文）' }}</pre>
          <!-- 2026-12-01：逐条审阅时也对新「事故」提示同类旧条 —— 监督放在过审那一刻 -->
          <div v-if="walkWatch.length" class="mem-watch">
            <b>同类旧条（{{ walkWatch.length }}）</b>
            <div class="mem-watch-sub">这条「事故」和旧教训相像 —— 如果那条没被遵守，这就是复发。</div>
            <div v-for="w in walkWatch" :key="'ww' + w.id" class="mem-watch-row">
              <span class="mem-badge" :class="'is-' + badgeKey(w.kind)">{{ w.kind }}</span>
              <span class="mem-watch-claim">{{ w.claim }}</span>
              <code>{{ w.id }}</code>
              <span class="mem-watch-pct">重合 {{ Math.round((w.overlap || 0) * 100) }}%</span>
            </div>
          </div>
          <!-- 2026-12-01（用户：「逐条过堂有什么用？又不能编辑」）：审阅时就地改，改完继续看。 -->
          <div v-if="walkEditing" class="mem-walk-edit">
            <label>一句话（claim）</label>
            <textarea v-model="walkClaimDraft" rows="2" placeholder="一句话说清是什么"></textarea>
            <label>原文 / 证据</label>
            <textarea v-model="walkEvidenceDraft" rows="5" placeholder="当时的原话、报错或经过"></textarea>
            <div class="mem-walk-acts">
              <Button size="tool" variant="ghost" :disabled="walkBusy" @click="cancelWalkEdit">取消</Button>
              <Button size="tool" variant="primary" :disabled="walkBusy || !walkClaimDraft.trim()" @click="saveWalkEdit">保存修改</Button>
            </div>
          </div>
          <div v-if="walkRejecting" class="mem-walk-rej">
            <label class="mem-walk-lb">驳回原因（7 类必选）</label>
            <select v-model="walkReasonKind" class="mem-sel" data-mem-walk-reject-reason>
              <option value="">选一类原因…</option>
              <option v-for="r in rejectReasons" :key="'wr-' + r" :value="r">{{ r }} — {{ rejectReasonHint(r) }}</option>
            </select>
            <textarea v-model="walkReason" rows="3" placeholder="补充一句（可空）——会写进审批备注"></textarea>
            <div class="mem-walk-acts">
              <Button size="tool" variant="ghost" :disabled="walkBusy" @click="cancelWalkReject">取消</Button>
              <Button size="tool" variant="primary" :disabled="walkBusy || !walkReasonKind" @click="confirmWalkReject">确认驳回</Button>
            </div>
          </div>
          <div v-else-if="!walkEditing" class="mem-walk-acts">
            <Button size="tool" variant="ghost" :disabled="walkBusy" @click="walkSkip">跳过</Button>
            <Button size="tool" variant="ghost" :disabled="walkBusy" @click="startWalkEdit">编辑</Button>
            <Button size="tool" variant="ghost" :disabled="walkBusy" @click="startWalkReject">驳回</Button>
            <Button size="tool" variant="primary" :disabled="walkBusy" @click="walkApprove">通过</Button>
          </div>
        </template>
        <div v-else class="mem-walk-done">这一批过完了。</div>
      </div>
    </div>

    <!-- 导入（2026-11-20 问卷 M5 A）：全部落待审批，重复跳过 -->
    <div v-if="importAsk" class="mem-edit-mask" @mousedown.self="closeImport">
      <div class="mem-edit mem-import">
        <h3>导入记忆</h3>
        <div class="mem-edit-hint">
          支持 JSON 数组，或一条 v2 Markdown（<code>---</code> frontmatter + <code>## 记忆</code> + <code>## 证据</code>）。
          导入的每一条都会落「待审批」，重复的会跳过，不会覆盖已有记忆。
        </div>
        <div class="mem-edit-row">
          <label><span class="mem-lb">格式</span>
            <select v-model="importFormat" class="mem-sel">
              <option value="auto">自动识别</option>
              <option value="json">JSON</option>
              <option value="md">Markdown</option>
            </select>
          </label>
          <label><span class="mem-lb">项目（可选）</span>
            <select v-model="importProject" class="mem-inp" data-mem-project-import>
              <option value="">不填＝按内容里的项目</option>
              <option value="跨项目">跨项目（每个项目都算）</option>
              <option v-for="p in registryProjects" :key="'ip-' + p.id" :value="p.id">
                {{ p.name }}（{{ p.id }}）
              </option>
            </select>
          </label>
        </div>
        <label class="mem-edit-wide"><span class="mem-lb">来源（必填）<b>*</b></span>
          <input v-model="importSource" class="mem-inp" placeholder="例：旧笔记 2026-11-20 / 备份文件 ..." />
        </label>
        <label class="mem-edit-wide"><span class="mem-lb">内容</span>
          <textarea v-model="importText" class="mem-ta" rows="12"
            placeholder="粘贴 JSON 数组，或一条 v2 Markdown…"></textarea>
        </label>
        <div v-if="importErr" class="mem-edit-err">{{ importErr }}</div>
        <div class="mem-edit-acts">
          <Button variant="ghost" size="tool" :disabled="importBusy" @click="closeImport">取消</Button>
          <Button variant="primary" size="tool" :disabled="importBusy" @click="runImport">
            {{ importBusy ? '导入中…' : '导入为待审批' }}
          </Button>
        </div>
      </div>
      </div><!-- /claims -->

      <div v-else-if="memTab === 'pending'" class="mem-pane mem-pending-pane">
        <div class="mem-pane-head">
          <div>
            <b>待审批收件箱</b>
            <span>AI 起草的候选逐条给你过目：通过 / 改 / 驳回（选 7 类原因，可补一句）。批量通过只给无重复且证据齐的安全项。</span>
          </div>
          <Button size="tool" variant="ghost" :disabled="inboxBusy" @click="loadInbox()">刷新</Button>
          <Button size="tool" variant="primary" :disabled="inboxBusy || !inboxSafeCount"
            :title="inboxSafeCount ? '只通过无重复、证据/来源/why 齐的安全项' : '当前没有安全项可批量通过'"
            @click="approveAllSafe">通过安全项（{{ inboxSafeCount }}）</Button>
        </div>
        <div v-if="inboxErr" class="mem-edit-err">{{ inboxErr }}</div>
        <div v-if="inboxNotice" class="mem-notice">{{ inboxNotice }}</div>
        <div v-if="!inboxBusy && !inbox.length" class="mem-empty">
          没有待审批的记忆。AI 只在事故 / 被驳回 / 你明确纠偏 / 你立规矩或偏好 / 踩到真坑 / 你说“记住”后提候选；普通任务完成不会催记。
        </div>
        <div v-for="p in inbox" :key="'inbox-' + p.file" class="mem-inbox-item" :data-mem-pending="p.id">
          <div class="mem-inbox-top">
            <span class="mem-badge" :class="'is-' + badgeKey(p.type)">{{ p.type || '—' }}</span>
            <span class="mem-inbox-claim">{{ p.claim }}</span>
            <span class="mem-inbox-safe" :class="{ bad: !p.safe }">
              {{ p.safe ? '安全项' : '需先补：' + (p.unsafeReasons || []).join('；') }}
            </span>
          </div>
          <div class="mem-inbox-meta">
            <span v-if="p.project">{{ projectLabel(p.project, projectCatalog) }}</span>
            <span v-if="p.source" class="mem-source">来源 {{ p.source }}</span>
            <span>可信 {{ confidencePct(p.confidence) }}</span>
            <span>重要 {{ p.importance }}/5</span>
            <span>{{ fmtTime(p.time) }}</span>
          </div>
          <div v-if="p.why" class="mem-inbox-why"><b>为什么值得记</b> {{ p.why }}</div>
          <div v-else class="mem-inbox-why bad"><b>为什么值得记</b> 缺（不记会怎样；补上后才算安全项）</div>
          <pre class="mem-inbox-ev">{{ p.evidence || '（原文为空）' }}</pre>
          <div class="mem-inbox-acts">
            <Button size="tool" variant="primary" @click="passPending(p)" title="通过后这条才参与默认检索"><Check :size="14" aria-hidden="true" /> 通过</Button>
            <Button size="tool" variant="ghost" @click="openEdit(p)" title="改一句话 / 原文 / 为什么值得记"><Pencil :size="14" aria-hidden="true" /> 改</Button>
            <Button size="tool" variant="ghost" @click="askReject([p.file], p.claim)" title="驳回：选 7 类原因，可补一句；文件不删"><CircleX :size="14" aria-hidden="true" /> 驳回</Button>
          </div>
        </div>

        <div class="mem-review-block">
          <div class="mem-pane-head">
            <div>
              <b>待复核（{{ reviewDue.length }}）</b>
              <span>连续 {{ reviewDueDays }} 天没有真用到（read / 简报带入 / 明确引用）的有效条目；钉住的不动，不自动撤销。</span>
            </div>
          </div>
          <div v-if="!reviewDue.length" class="mem-empty">没有到期待复核的有效记忆。</div>
          <div v-for="d in reviewDue" :key="'due-' + d.id" class="mem-review-row">
            <div class="mem-review-txt">
              <div class="mem-review-claim">{{ d.claim }}</div>
              <div class="mem-review-meta">
                <code>{{ d.id }}</code>
                <span>{{ d.type || '—' }}</span>
                <span v-if="d.project">{{ projectLabel(d.project, projectCatalog) }}</span>
                <span>{{ d.ageDays }} 天没真使用</span>
                <span v-if="d.lastUsedAt">上次使用 {{ fmtTime(d.lastUsedAt) }}</span>
                <span v-else>没有真使用记录</span>
              </div>
            </div>
            <div class="mem-review-acts">
              <Button size="tool" variant="primary" @click="renewDue(d)" title="续期：写复核日，重新计时">续期</Button>
              <Button size="tool" variant="ghost" @click="rejectDue(d)" title="驳回：标已撤销并记原因，不删文件">驳回</Button>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="memTab === 'cleanup'" class="mem-pane mem-cleanup-pane">
        <div class="mem-pane-head">
          <div>
            <b>存量清理</b>
            <span v-if="cleanup">有效 {{ cleanup.effective }} 条 · 已撤销 {{ cleanup.revokedTotal }} 条原样保留作反例。四组只做派生，未点确认前不改任何一条状态。</span>
            <span v-else>读不到存量分组。</span>
          </div>
          <Button size="tool" variant="ghost" :disabled="cleanupBusy" @click="loadCleanup()">刷新</Button>
        </div>
        <div v-if="cleanupErr" class="mem-edit-err">{{ cleanupErr }}</div>
        <div v-if="cleanupNotice" class="mem-notice">{{ cleanupNotice }}</div>
        <div v-if="cleanup && cleanup.appliedBatches && cleanup.appliedBatches.length" class="mem-clean-batches">
          <div v-for="b in cleanup.appliedBatches" :key="b.batchId" class="mem-clean-batch">
            <span>已执行：{{ cleanupGroupLabel(b.group) }} · {{ b.count }} 条{{ b.merged ? '（合并 ' + b.merged + ' 条）' : '' }} · {{ fmtTime(b.at) }}</span>
            <Button size="tool" variant="ghost" :disabled="cleanupBusy" @click="undoCleanup(b.batchId)">回退此批</Button>
          </div>
        </div>
        <div v-if="cleanup && !cleanupGroupOrder.length" class="mem-empty">读不到存量分组（不是“没有记忆”）。</div>
        <div v-for="g in cleanupGroupOrder" :key="g.key" class="mem-clean-group" :data-cleanup-group="g.key">
          <div class="mem-clean-head">
            <b>{{ g.label }}</b>
            <span class="mem-clean-count">{{ g.count }} 条</span>
          </div>
          <div class="mem-clean-rule">{{ g.rule }}</div>
          <template v-if="g.key === 'obvious'">
            <div v-if="!g.items.length" class="mem-clean-empty">这一组没有命中的条目：没有明显该撤的空话 / 测试占位 / 一次性状态 / 错误结论。</div>
            <div v-for="it in g.items.slice(0, 12)" :key="'co-' + it.id" class="mem-clean-sample">
              <span class="mem-clean-reason">{{ it.reason }}</span>
              <span class="mem-clean-claim">{{ it.claim }}</span>
              <code>{{ it.id }}</code>
            </div>
            <div v-if="g.items.length > 12" class="mem-clean-more">另有 {{ g.items.length - 12 }} 条同规则条目（确认后整组处理）</div>
            <div v-if="g.items.length" class="mem-clean-acts">
              <Button size="tool" variant="danger" :disabled="cleanupBusy || !g.items.length"
                @click="askCleanup('obvious', g)">确认整组撤销（{{ g.count }} 条）</Button>
            </div>
          </template>
          <template v-else-if="g.key === 'duplicate'">
            <div v-if="!g.clusters.length" class="mem-clean-empty">没有达到 30% 覆盖度的重复簇；要手动合并请回“记忆条目”勾选后合并。</div>
            <div v-for="(c, ci) in g.clusters.slice(0, 12)" :key="'cd-' + ci" class="mem-clean-cluster">
              <div class="mem-clean-cluster-h">{{ c.ids.length }} 条一簇 · 保留最长原句：{{ c.why }}</div>
              <div v-for="(x, xi) in c.claims" :key="'cc-' + ci + '-' + xi" class="mem-clean-claim">· {{ x }}</div>
            </div>
            <div v-if="g.clusters.length > 12" class="mem-clean-more">另有 {{ g.clusters.length - 12 }} 组重复簇（确认后整组处理）</div>
            <div v-if="g.clusters.length" class="mem-clean-acts">
              <Button size="tool" variant="danger" :disabled="cleanupBusy || !g.clusters.length"
                @click="askCleanup('duplicate', g)">确认整组合并（{{ g.clusters.length }} 组 / {{ g.count }} 条）</Button>
            </div>
          </template>
          <template v-else>
            <div class="mem-clean-keep">{{ g.key === 'review' ? '待核保留：先不动，等你逐条确认。' : '保留：不动。' }}</div>
            <div v-for="it in g.items.slice(0, 8)" :key="'ck-' + it.id" class="mem-clean-sample">
              <span class="mem-clean-reason">{{ it.reason }}</span>
              <span class="mem-clean-claim">{{ it.claim }}</span>
              <code>{{ it.id }}</code>
            </div>
            <div v-if="g.items.length > 8" class="mem-clean-more">另有 {{ g.items.length - 8 }} 条，同组保留不动。</div>
          </template>
        </div>
        <div v-if="cleanupConfirm" class="mem-clean-confirm">
          <span>{{ cleanupConfirm.text }}</span>
          <Button size="tool" variant="danger" :disabled="cleanupBusy" @click="doCleanup">{{ cleanupBusy ? '执行中…' : '确认' }}</Button>
          <Button size="tool" variant="ghost" :disabled="cleanupBusy" @click="cleanupConfirm = null">取消</Button>
        </div>
      </div>

      <ProjectMemoryPanel v-else :initial-project="selectedProject" @count="projectCount = $event" />
    </div>

    <!-- 项目下拉（2026-11-29）：编辑 / 批量改 / 导入共用；datalist 已撤（会按当前值过滤，只剩一条） -->
  </main>
</template>

<script setup lang="ts">
import { ArrowLeftRight, ArrowRight, Check, CircleX, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { ref, computed, onMounted, onBeforeUnmount, nextTick, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import ProjectMemoryPanel from '../components/ProjectMemoryPanel.vue'
import { projectLabel } from '../composables/useProjectNames'
import { REJECT_REASONS, REJECT_REASON_HINTS } from '../../shared/memoryGate'

/** App 的置顶条「去审批」传进来的非零序号：切到「待审批」筛选 */
const props = defineProps<{ focusPending?: number; focusProject?: string; focusProjectNonce?: number }>()

/**
 * 记忆页（2026-11-17 建；2026-11-18 开放写；2026-11-20 v2：claim + evidence）
 *
 * ## 写什么、不写什么
 * 开放写 ≠ 允许"随手记一句摘要"。写入**必填四项**（类型 / claim / 证据 / 来源），
 * 少一项当场拒绝并说清缺哪个 —— claim 是索引句，证据是原文；两者缺一都不算记下。
 *
 * ## 撤销 ≠ 删除
 * 改状态只动 frontmatter 的 `状态`，**文件不动**。记忆的价值在于"它曾经发生过"，
 * 删掉就是篡改历史 —— 所以界面上给的是「撤销这条 / 恢复有效」，没有"删除"。
 *
 * ## 两条口径（都栽过）
 * ① 「筛出来 0 条」≠「库里一条都没有」—— 两种空态分开说；
 * ② class 名一处新起（`.mem-*`），不套 `.idea-*` —— 套旧类会让既有断言凭空变红。
 */
const rows = ref<any[]>([])
/** 2026-12-11：记忆页两个子页签；项目记忆住这里，不占项目页子页签。 */
const memTab = ref<'claims' | 'pending' | 'cleanup' | 'projects'>('claims')
const projectCount = ref(0)
const selectedProject = ref('')
const rejectReasons = [...REJECT_REASONS]
function rejectReasonHint(r: string): string {
  return (REJECT_REASON_HINTS as Record<string, string>)[r] || ''
}
/** 当前页里真正「已驳回」的条目 —— 回收站只能动这些，不拿筛选状态猜 */
const revokeRows = computed(() => rows.value.filter((r: any) => r && r.status === '已撤销'))
const trashAsk = ref(false)
/** 单条回收站确认（2026-11-30）：带上整行，确认条里能说清是哪一个 */
const trashOneAsk = ref<any>(null)
/** 批量回收站确认（2026-12-01 · 用户第 2 条）：勾选后一次移走选中的「已驳回」 */
const trashSelAsk = ref(false)
const overview = ref<any>(null)
/** 开工简报预览（2026-12-02 · 卡 89ff0e4e）：当前项目筛选下「会带哪几条 / 被剪哪几条」 */
const briefPreview = ref<any>(null)
const moreCount = ref(0)
/** 刚建的那条（2026-11-27）：常驻一条，列表被筛选/上限挡掉也找得到 */
const createdBar = ref<{ id: string; file: string; claim: string } | null>(null)
const q = ref('')
const typeFilter = ref('')
const includeRevoked = ref(false)
const includePending = ref(false)
const busy = ref(false)
// 合并有根（P16.3）：候选只读；用户点「合并」才撤销被并条目（文件不删）
const mergeCandidates = ref<any[]>([])
/** 弱相关（2026-12-01）：同类型同作用域、重合 18%–45%；只提示，不自动合并 */
const weakPairs = ref<any[]>([])
const mergeAsk = ref('')
const mergeBusy = ref(false)
const opened = ref('')
const openedText = ref('')
/** v2：详情里先给人看的一句话，再给原文；不直接把整份 frontmatter 甩出来 */
const openedClaim = ref('')
const openedEvidence = ref('')
/** 详情对应的整行（2026-11-30）：用于元数据与 编辑 / 撤销 / 回收站 动作；从「刚记下」条进来时为 null */
const openedRow = ref<any>(null)
/** 被取代的旧条目 → 新条目的那一句话（2026-12-01）；读不到就留空，不编 */
const openedSuperseded = ref<{ id: string; claim: string } | null>(null)
/** 这条「事故」的同类旧条（疑似复发；2026-12-01 记忆巡检） */
const openedWatch = ref<any[]>([])
const types = ref<string[]>(['事故', '教训', '纪律', '决定', '偏好', '事实'])
/** 2026-11-20：开关关闭时页面顶部横幅；只影响 agent 自动读写，数据照常可管 */
const memoryEnabled = ref(true)
/** 导入 / 整理的结果条（不弹原生 alert，页面里说清） */
const notice = ref('')
const importAsk = ref(false)
const importText = ref('')
const importFormat = ref('auto')
const importSource = ref('')
const importProject = ref('')
const importBusy = ref(false)
const importErr = ref('')
const organizeAsk = ref(false)
const organizeBusy = ref(false)
/** 整理包这次带上了多少已有记忆 / 待审批 / 重复组（让用户一眼知道它读了什么） */
const organizeStats = ref<{ existing: number; pending: number; merges: number } | null>(null)
/** 给 DSH 的整理包：只读文本，不调模型 */
const organizePrompt = ref('')
const pendingVisible = computed(() => rows.value.filter((r) => r.status === '待审批'))
const pendingSafeVisible = computed(() => rows.value.filter((r) => r.status === '待审批' && r.safe === true))
/** 待审批收件箱（独立数据来自主进程 memoryPendingInbox） */
const inbox = ref<any[]>([])
const inboxSafeCount = ref(0)
const inboxBusy = ref(false)
const inboxErr = ref('')
const inboxNotice = ref('')
/** 待复核派生视图（180 天没真使用；不自动撤销） */
const reviewDue = ref<any[]>([])
const reviewDueDays = ref(180)
const pendingCount = computed(() => Number(overview.value?.pending) || inbox.value.length)
/** 存量清理四组（只读分组；用户按组确认后才撤离或合并） */
const cleanup = ref<any>(null)
const cleanupBusy = ref(false)
const cleanupErr = ref('')
const cleanupNotice = ref('')
const cleanupConfirm = ref<any>(null)
const cleanupGroupOrder = computed<any[]>(() => {
  const gs = cleanup.value?.groups || {}
  return ['obvious', 'duplicate', 'review', 'keep'].map((k) => gs[k]).filter(Boolean)
})
const batchAsk = ref('')
const batchBusy = ref(false)
/** 2026-11-20：项目 / 状态筛选 + 多选 */
const projectFilter = ref('')
const statusFilter = ref('')
/** 低频筛选/动作面板（2026-11-27）：一排只留搜索、筛选、过堂、记一条 */
const moreOpen = ref(false)
/**
 * “筛选”按钮上那个数到底是什么（2026-11-29 暮雨截图问「记忆里的『筛选1』是什么？」）。
 *
 * 它原本是「又开了几项筛选」的计数，但界面上只写「筛选 1」，看起来像个名字。
 * 而且状态胶囊（待审批 / 已撤销 / 全部 / 有效）本来就已经在按钮上表达了状态，
 * 再把它算进“额外筛选”会让用户点一下胶囊就冒出个「筛选 1」，更莫名其妙。
 *
 * 现在口径：
 *   · 只数**胶囊表达不了**的条件：类型 / 项目 / 单开的「显示已驳回 / 待审批」；
 *   · 胶囊能完整表达的状态（四种）不算；
 *   · 按钮写「筛选 · N 项」，title 逐项列出是哪几项。
 */
const statusChipExpresses = computed(() =>
  !!statusFilter.value
  || (includeRevoked.value && includePending.value) // 全部
  || (!includeRevoked.value && !includePending.value)) // 有效
const activeFilterLabels = computed<string[]>(() => {
  const out: string[] = []
  if (typeFilter.value) out.push(`类型：${typeFilter.value}`)
  if (projectFilter.value === '__global__') out.push('项目：通用 / 全局')
  else if (projectFilter.value) out.push(`项目：${projectFilter.value}`)
  if (!statusChipExpresses.value) {
    if (includeRevoked.value) out.push('显示已驳回')
    if (includePending.value) out.push('显示待审批')
  }
  return out
})
const extraFilterCount = computed(() => activeFilterLabels.value.length)
const filterButtonTitle = computed(() =>
  activeFilterLabels.value.length
    ? '已生效的筛选：' + activeFilterLabels.value.join('；')
    : (moreOpen.value ? '收起筛选面板' : '打开筛选面板（类型 / 项目 / 是否显示已驳回、待审批）'))
/** 当前状态胶囊：只认"能被四个胶囊之一完整描述"的组合，其余留空（自定义勾选） */
const statusChip = computed(() => {
  if (statusFilter.value === '待审批') return '待审批'
  if (statusFilter.value === '已撤销') return '已撤销'
  if (statusFilter.value === '有效') return '有效'
  if (!statusFilter.value && includeRevoked.value && includePending.value) return '全部'
  if (!statusFilter.value && !includeRevoked.value && !includePending.value) return '有效'
  return ''
})
function setStatusChip(k: string): void {
  trashAsk.value = false
  trashSelAsk.value = false
  if (k === '有效') {
    statusFilter.value = ''
    includeRevoked.value = false
    includePending.value = false
  } else if (k === '待审批') {
    statusFilter.value = '待审批'
    includeRevoked.value = false
    includePending.value = true
  } else if (k === '已撤销') {
    statusFilter.value = '已撤销'
    includeRevoked.value = true
    includePending.value = false
  } else {
    statusFilter.value = ''
    includeRevoked.value = true
    includePending.value = true
  }
  void load()
}
const selectedFiles = ref<string[]>([])
/**
 * 选中的行里真正「已驳回」的那些（2026-12-01 · 用户第 2 条）。
 *
 * 批量丢回收站只动这些：有效 / 待审批一条不碰 —— 与单条入口、主进程
 * `trashMemory()` 的硬校验同一口径（那边也会拒）。
 */
const selectedRevokedRows = computed(() => {
  const pick = new Set(selectedFiles.value)
  return rows.value.filter((r: any) => r && pick.has(r.file) && r.status === '已撤销')
})
/** 选中的「有效」条数 —— 人工合并块只在 ≥2 时才出现（勾已驳回不再冒出一块禁用提示） */
const selectedEffectiveCount = computed(() => {
  const pick = new Set(selectedFiles.value)
  return rows.value.filter((r: any) => r && pick.has(r.file) && r.status === '有效').length
})
// 选择变了（或撤回了刚选的条目）→ 收起确认条，别让旧计数指向一批看不见的条目
watch(selectedFiles, () => {
  if (trashSelAsk.value && !selectedRevokedRows.value.length) trashSelAsk.value = false
})
// 人工合并（2026-11-27 用户拍板 C）：勾 ≥2 条 → 只允许同类型 + 同作用域 + 都是有效。
const manualMergeAsk = ref(false)
const manualMerge = computed(() => {
  const picked = rows.value.filter((r) => selectedFiles.value.includes(r.file))
  const no = (why: string) => ({ ok: false, why, ids: [] as string[] })
  if (picked.length < 2) return no('至少选两条')
  if (picked.length !== selectedFiles.value.length) return no('有选中项不在当前列表，刷新后再试')
  if (picked.some((r) => r.status !== '有效')) return no('只能合并「有效」条目')
  const k = picked[0].type
  const s = picked[0].scopeV3
  if (picked.some((r) => r.type !== k || r.scopeV3 !== s)) return no('必须同类型、同作用域')
  return { ok: true, why: '', ids: picked.map((r) => String(r.id)) }
})
const memoryNotify = ref(true)
/**
 * 已登记项目目录（2026-11-29）。
 *
 * 暮雨：「记忆的项目筛选有问题……不能从既有项目选填，改完发现方寸只有一条记忆。」
 * 病根：项目字段是自由文本，写进去的是显示名「方寸」而不是 id `fangcun-base`，
 * 于是筛选下拉里多出一个只挂 1 条的幽灵项目。
 * 口径：**下拉与候选项来自 registry**；手填显示名也认（保存时由主进程归一成 id）。
 */
const projectCatalog = ref<Array<{ id: string; name: string }>>([])
const MEMORY_GLOBAL_LABEL = '通用 / 全局'
const MEMORY_CROSS = '跨项目'
/** 主进程没给目录（老版本 preload）时回落到记忆里出现过的项目 —— 至少不让下拉空着 */
const registryProjects = computed<Array<{ id: string; name: string }>>(() => {
  if (projectCatalog.value.length) return projectCatalog.value
  const bp = (overview.value && overview.value.byProject) || {}
  return Object.keys(bp)
    .filter((p) => p && p !== MEMORY_GLOBAL_LABEL && p !== MEMORY_CROSS)
    .map((id) => ({ id, name: id }))
})
/** 记忆里出现、但 registry 没登记的项目值（老数据/外部写入）—— 不能因为选不到就看不见 */
const unregisteredProjects = computed<string[]>(() => {
  const known = new Set(registryProjects.value.map((p) => p.id))
  const bp = (overview.value && overview.value.byProject) || {}
  return Object.keys(bp)
    .filter((p) => p && p !== MEMORY_GLOBAL_LABEL && p !== MEMORY_CROSS && !known.has(p))
    .sort((a, b) => a.localeCompare(b, 'zh'))
})
/** 项目 → 条数（筛选下拉直接带出来，不用点进去才知道有没有） */
const projectCounts = computed<Record<string, number>>(() => (overview.value && overview.value.byProject) || {})
/** 只算「有效」的项目条数（跨项目提示说「开工简报会带」，不能用已驳回充数） */
const projectCountsEffective = computed<Record<string, number>>(() =>
  (overview.value && overview.value.byProjectEffective) || {})
const filterProjectOptions = computed<Array<{ value: string; label: string; count: number }>>(() => {
  const rows = registryProjects.value.map((p) => ({
    value: p.id,
    // 2026-12-09（用户第 4 条）：筛选下拉只给人名 —— id 是内部 slug，印在这里＝又一排看不懂的东西
    label: p.name && p.name !== p.id ? p.name : p.id,
    count: Number(projectCounts.value[p.id]) || 0,
  }))
  const extras = unregisteredProjects.value.map((v) => ({
    value: v,
    label: `${v}（未登记）`,
    count: Number(projectCounts.value[v]) || 0,
  }))
  return rows.concat(extras)
})
/** 选了具体项目时，是否把「跨项目」条目也带上（开工简报默认就带它们） */
const includeCrossProject = ref(false)
const crossHint = computed(() => {
  const f = projectFilter.value
  if (!f || f === '__global__' || f === MEMORY_CROSS) return null
  const count = Number(projectCountsEffective.value[MEMORY_CROSS]) || 0
  if (!count) return null
  const hit = registryProjects.value.find((p) => p.id === f)
  return { count, name: hit ? hit.name : projectLabel(f) }
})
function onProjectFilterChange(): void {
  // 换项目时回到严格筛（不要带着上一个项目的「含跨项目」状态）
  includeCrossProject.value = false
  void load()
}
function toggleCrossProject(): void {
  includeCrossProject.value = !includeCrossProject.value
  void load()
}
const allVisibleSelected = computed(() =>
  rows.value.length > 0 && rows.value.every((r) => selectedFiles.value.includes(r.file))
)
/** 批量改字段 */
const batchEditAsk = ref(false)
const batchEditBusy = ref(false)
const batchEditErr = ref('')
const batchForm = ref({
  projectMode: 'keep' as 'keep' | 'set' | 'global',
  project: '',
  type: '',
  tagsMode: 'keep' as 'keep' | 'set' | 'clear',
  tags: '',
  importance: '',
  pinned: 'keep' as 'keep' | 'true' | 'false',
})
/** 驳回理由弹窗 */
const rejectAsk = ref(false)
const rejectFiles = ref<string[]>([])
const rejectLabel = ref('')
const rejectReasonKind = ref('')
const rejectReason = ref('')
const rejectBusy = ref(false)

// ── 逐条审阅（2026-11-27 用户拍板 C；2026-12-01 改名 + 就地编辑）──────────
const walkOpen = ref(false)
const walkItems = ref<any[]>([])
const walkIdx = ref(0)
const walkBusy = ref(false)
const walkRejecting = ref(false)
const walkReasonKind = ref('')
const walkReason = ref('')
/** 就地编辑（2026-12-01）：审阅时改一句 / 改原文，不用退出去列表里找 */
const walkEditing = ref(false)
const walkClaimDraft = ref('')
const walkEvidenceDraft = ref('')
const walkCurrent = computed(() => walkItems.value[walkIdx.value] || null)
/** 逐条审阅当前这条的「同类旧条」（2026-12-01）：只对新事故提示复发，不阻断 */
const walkWatch = ref<any[]>([])

async function loadWalkWatch(): Promise<void> {
  walkWatch.value = []
  const cur = walkCurrent.value
  if (!cur || !cur.file) return
  try {
    const r: any = await (window as any).tegula.memoryWatch?.(String(cur.file))
    if (r?.ok && Array.isArray(r.recurrence)) walkWatch.value = r.recurrence
  } catch { /* ignore */ }
}

// ── 写入态 ──────────────────────────────────────────────────────────
const editing = ref(false)
const editBusy = ref(false)
const editErr = ref('')
/** 正在改的那条；空 = 新建 */
const formFile = ref('')
const formId = ref('')
/** 正在改的那条原本的状态：待审批时给「保存并通过」 */
const formStatus = ref('')
const form = ref({
  type: '教训', claim: '', evidence: '', source: '', why: '', project: '',
  confidence: 0.7, importance: 3, pinned: false,
  approvalTime: '', approvalNote: '',
})

/** 项目输入框的实时解释：是 id / 是显示名（保存会归一）/ 未登记 */
const formProjectHint = computed<{ text: string; warn: boolean }>(() => {
  const v = String(form.value.project || '').trim()
  if (!v) return { text: '', warn: false }
  if (v === MEMORY_CROSS) return { text: '跨项目：每个项目都算', warn: false }
  const byId = registryProjects.value.find((p) => p.id === v)
  if (byId) {
    return {
      text: byId.name && byId.name !== byId.id ? `项目 id：${byId.id}（${byId.name}）` : `项目 id：${byId.id}`,
      warn: false,
    }
  }
  const byName = registryProjects.value.find((p) => p.name === v)
  if (byName) return { text: `「${v}」是显示名，保存时会记为项目 id「${byName.id}」`, warn: false }
  return { text: `「${v}」不是已登记项目 id —— 会单独成一项；建议从列表里选`, warn: true }
})

/** 编辑框的项目下拉：已登记项目 + 当前未登记值（旧数据不能一打开就丢） */
const projectPickOptions = computed<Array<{ id: string; label: string }>>(() => {
  const rows = registryProjects.value.map((p) => ({
    id: p.id,
    label: p.name && p.name !== p.id ? `${p.name}（${p.id}）` : p.id,
  }))
  const cur = String(form.value.project || '').trim()
  if (cur && cur !== MEMORY_CROSS && !rows.some((p) => p.id === cur)) {
    rows.push({ id: cur, label: `${cur}（未登记）` })
  }
  return rows
})

function resetForm(): void {
  form.value = {
    type: types.value[0] || '教训', claim: '', evidence: '', source: '', why: '', project: '',
    confidence: 0.7, importance: 3, pinned: false,
    approvalTime: '', approvalNote: '',
  }
}

// 2026-12-11（用户：“切出去复制文本，回来输入全没，永无法恢复”）：
// 编辑框草稿落 localStorage；切页/关窗/重开都还能捡回来。只在有内容时存，保存成功后清。
const DRAFT_KEY = 'fc_mem_edit_draft_v1'
const draftRestored = ref(false)
let draftTimer: ReturnType<typeof setTimeout> | null = null
function draftHasContent(f: any): boolean {
  return ['claim', 'evidence', 'source', 'why'].some((k) => String(f?.[k] || '').trim())
}
function readDraft(): { file: string; form: any; at: number } | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const d = JSON.parse(raw)
    return d && d.form && typeof d.form === 'object' ? d : null
  } catch { return null }
}
function writeDraft(): void {
  if (!editing.value) return
  if (!draftHasContent(form.value)) {
    try { localStorage.removeItem(DRAFT_KEY) } catch { /* 隐私模式：存不了就保持原状 */ }
    return
  }
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      file: formFile.value,
      form: { ...form.value },
      at: Date.now(),
    }))
  } catch { /* 隐私模式：存不了就保持原状 */ }
}
function scheduleDraft(): void {
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = setTimeout(writeDraft, 150)
}
function clearDraft(): void {
  if (draftTimer) { clearTimeout(draftTimer); draftTimer = null }
  try { localStorage.removeItem(DRAFT_KEY) } catch { /* ignore */ }
  draftRestored.value = false
}
function discardDraft(): void {
  clearDraft()
  resetForm()
  editErr.value = ''
}
watch(form, scheduleDraft, { deep: true })

function openNew(): void {
  const d = readDraft()
  formFile.value = ''
  formId.value = ''
  formStatus.value = ''
  editErr.value = ''
  if (d && d.file === '' && draftHasContent(d.form)) {
    form.value = { ...form.value, ...d.form }
    draftRestored.value = true
  } else {
    resetForm()
    draftRestored.value = false
  }
  editing.value = true
}

function openImport(): void {
  importText.value = ''
  importSource.value = ''
  importProject.value = ''
  importFormat.value = 'auto'
  importErr.value = ''
  importAsk.value = true
}

function closeImport(): void {
  if (importBusy.value) return
  importAsk.value = false
}

async function runImport(): Promise<void> {
  if (!importText.value.trim()) { importErr.value = '先粘贴要导入的内容'; return }
  if (!importSource.value.trim()) { importErr.value = '来源必填 —— 说不清来源的记忆，下次没人敢信'; return }
  importBusy.value = true
  importErr.value = ''
  notice.value = ''
  try {
    const r: any = await (window as any).tegula.memoryImport({
      text: importText.value,
      format: importFormat.value,
      source: importSource.value,
      project: importProject.value,
    })
    if (!r?.ok) { importErr.value = r?.error || '导入失败'; return }
    notice.value = `已导入 ${r.imported || 0} 条待审批记忆` + (r.skipped ? `，跳过 ${r.skipped} 条` : '') + '。'
    if (r.errors?.length) notice.value += ' ' + r.errors.slice(0, 2).join('；')
    importAsk.value = false
    includePending.value = true
    await load()
  } catch (e: any) {
    importErr.value = '导入失败：' + (e?.message || e)
  } finally {
    importBusy.value = false
  }
}

async function runOrganize(): Promise<void> {
  organizeBusy.value = true
  notice.value = ''
  try {
    const r: any = await (window as any).tegula.memoryOrganize({ limit: 24 })
    if (!r?.ok) { notice.value = r?.error || '生成整理包失败'; return }
    organizePrompt.value = String(r.prompt || '')
    organizeAsk.value = false
    organizeStats.value = {
      existing: Number(r.existing || 0),
      pending: Number(r.pending || 0),
      merges: Number(r.merges || 0),
    }
    const extra: string[] = []
    if (r.existing) extra.push(`已带 ${r.existing} 条已有记忆`)
    if (r.pending) extra.push(`${r.pending} 条待审批`)
    if (r.merges) extra.push(`${r.merges} 组疑似重复`)
    notice.value = `已生成 ${r.count || 0} 条候选的整理包${extra.length ? '（' + extra.join(' / ') + '）' : ''}；复制给 DSH，不调模型。`
  } catch (e: any) {
    notice.value = '生成整理包失败：' + (e?.message || e)
  } finally {
    organizeBusy.value = false
  }
}

async function copyOrganize(): Promise<void> {
  if (!organizePrompt.value) return
  try {
    await (window as any).tegula.clipboardWriteText(organizePrompt.value)
    notice.value = '整理包已复制；粘给 DSH。'
  } catch (e: any) {
    notice.value = '复制失败：' + (e?.message || e)
  }
}

/** 批量通过 / 驳回：只改状态，不删文件；逐条走同一条 memorySetStatus */
async function runBatch(): Promise<void> {
  const status = batchAsk.value
  const targets = (status === '有效' ? pendingSafeVisible.value : pendingVisible.value).slice()
  if (!status || !targets.length) return
  batchBusy.value = true
  let ok = 0
  try {
    for (const r of targets) {
      try {
        const res: any = await (window as any).tegula.memorySetStatus(r.file, status, '批量' + status)
        if (res?.ok) ok++
      } catch { /* 单条失败不打断整批 */ }
    }
    notice.value = `已把 ${ok}/${targets.length} 条安全项设为“${status}”（其余待审批保持不动）。`
    batchAsk.value = ''
    await load()
  } finally {
    batchBusy.value = false
  }
}

async function refreshOverview(): Promise<void> {
  try {
    const ov: any = await (window as any).tegula.memoryOverview?.()
    if (ov) overview.value = ov
  } catch { /* 计数刷新失败不挡操作 */ }
}

function switchTab(tab: 'claims' | 'pending' | 'cleanup' | 'projects'): void {
  memTab.value = tab
  if (tab === 'pending') void loadInbox()
  else if (tab === 'cleanup') void loadCleanup()
  else if (tab === 'claims') void load()
}

async function loadInbox(): Promise<void> {
  inboxBusy.value = true
  inboxErr.value = ''
  try {
    const api: any = (window as any).tegula
    const [p, d] = await Promise.all([
      api.memoryPendingInbox?.(),
      api.memoryReviewDue?.(),
    ])
    if (!p?.ok) {
      inboxErr.value = '读不到待审批收件箱：' + (p?.error || '主进程没有返回结果')
      inbox.value = []
      inboxSafeCount.value = 0
    } else {
      inbox.value = Array.isArray(p.items) ? p.items : []
      inboxSafeCount.value = Number(p.safeCount) || 0
    }
    if (d?.ok) {
      reviewDue.value = Array.isArray(d.items) ? d.items : []
      reviewDueDays.value = Number(d.days) || 180
    }
    inspectPendingForHint()
  } catch (e: any) {
    inboxErr.value = '读取失败：' + (e?.message || e)
  } finally {
    inboxBusy.value = false
  }
}

function inspectPendingForHint(): void {
  const unsafe = inbox.value.filter((x: any) => !x.safe)
  if (unsafe.length) {
    inboxNotice.value = `有 ${unsafe.length} 条待审批不是安全项（缺 why / 证据 / 来源，或与已有/已撤销重复）；先改或驳回，不会被批量通过。`
  } else if (inbox.value.length) {
    inboxNotice.value = `待审批 ${inbox.value.length} 条，全部为无重复且证据齐的安全项。`
  } else {
    inboxNotice.value = ''
  }
}

async function passPending(p: any): Promise<void> {
  if (!p?.file) return
  inboxBusy.value = true
  inboxNotice.value = ''
  try {
    const r: any = await (window as any).tegula.memorySetStatus(p.file, '有效', '收件箱通过')
    if (!r?.ok) { inboxErr.value = '没通过：' + (r?.error || '未知原因'); return }
    await loadInbox()
    await refreshOverview()
  } catch (e: any) {
    inboxErr.value = '通过失败：' + (e?.message || e)
  } finally {
    inboxBusy.value = false
  }
}

async function approveAllSafe(): Promise<void> {
  const targets = inbox.value.filter((x: any) => x.safe === true)
  if (!targets.length || inboxBusy.value) return
  inboxBusy.value = true
  inboxErr.value = ''
  let ok = 0
  try {
    for (const p of targets) {
      try {
        const r: any = await (window as any).tegula.memorySetStatus(p.file, '有效', '收件箱批量通过安全项')
        if (r?.ok) ok++
      } catch { /* 单条失败不打断 */ }
    }
    await loadInbox()
    await refreshOverview()
    inboxNotice.value = `已通过 ${ok}/${targets.length} 条安全项（其余未动）。`
  } catch (e: any) {
    inboxErr.value = '批量通过失败：' + (e?.message || e)
  } finally {
    inboxBusy.value = false
  }
}

async function renewDue(d: any): Promise<void> {
  if (!d?.file) return
  inboxBusy.value = true
  inboxErr.value = ''
  try {
    const r: any = await (window as any).tegula.memoryReviewRenew?.(d.file)
    if (!r?.ok) { inboxErr.value = '续期失败：' + (r?.error || '未知原因'); return }
    await loadInbox()
    inboxNotice.value = `已续期：${d.claim || d.id}（复核日改为今天，重新计时）。`
  } catch (e: any) {
    inboxErr.value = '续期失败：' + (e?.message || e)
  } finally {
    inboxBusy.value = false
  }
}

async function rejectDue(d: any): Promise<void> {
  if (!d?.file) return
  inboxBusy.value = true
  inboxErr.value = ''
  try {
    const r: any = await (window as any).tegula.memorySetStatus(d.file, '已撤销', '待复核到期', '不值得记')
    if (!r?.ok) { inboxErr.value = '驳回失败：' + (r?.error || '未知原因'); return }
    await loadInbox()
    await refreshOverview()
    inboxNotice.value = `已驳回待复核条目：${d.claim || d.id}（文件不删）。`
  } catch (e: any) {
    inboxErr.value = '驳回失败：' + (e?.message || e)
  } finally {
    inboxBusy.value = false
  }
}

async function loadCleanup(): Promise<void> {
  cleanupBusy.value = true
  cleanupErr.value = ''
  try {
    const r: any = await (window as any).tegula.memoryCleanupPlan?.()
    if (!r?.ok) {
      cleanupErr.value = r?.error || '读不到存量分组（主进程没有返回结果）'
      cleanup.value = null
      return
    }
    cleanup.value = r
  } catch (e: any) {
    cleanupErr.value = '读取存量分组失败：' + (e?.message || e)
  } finally {
    cleanupBusy.value = false
  }
}

function cleanupGroupLabel(key: string): string {
  const map: Record<string, string> = { obvious: '明显该撤', duplicate: '重复可合并', keep: '保留', review: '待核' }
  return map[key] || key
}

function askCleanup(group: 'obvious' | 'duplicate', g: any): void {
  if (!g) return
  cleanupNotice.value = ''
  cleanupConfirm.value = group === 'obvious'
    ? {
        group,
        text: `确认把“明显该撤”组 ${g.count} 条整组标为已撤销？只改状态、文件不删；动前先整套备份，可回退此批。`,
      }
    : {
        group,
        text: `确认合并“重复可合并”组 ${g.clusters.length} 组 / ${g.count} 条？每组保留最长原句，其余标已撤销+被合并；文件不删，可回退此批。`,
      }
}

async function doCleanup(): Promise<void> {
  const c = cleanupConfirm.value
  if (!c || cleanupBusy.value) return
  cleanupBusy.value = true
  cleanupErr.value = ''
  try {
    const r: any = await (window as any).tegula.memoryCleanupApply?.(c.group)
    if (!r?.ok) {
      cleanupErr.value = '没有执行：' + (r?.error || '未知原因')
      return
    }
    cleanupNotice.value = c.group === 'obvious'
      ? `已撤销 ${r.changed} 条（批次 ${r.batchId}）；文件不删，可回退。`
      : `已合并 ${r.clusters} 组，吃掉 ${r.changed} 条（批次 ${r.batchId}）；文件不删，可回退。`
    cleanupConfirm.value = null
    await loadCleanup()
    await refreshOverview()
  } catch (e: any) {
    cleanupErr.value = '执行失败：' + (e?.message || e)
  } finally {
    cleanupBusy.value = false
  }
}

async function undoCleanup(batchId: string): Promise<void> {
  if (!batchId || cleanupBusy.value) return
  cleanupBusy.value = true
  cleanupErr.value = ''
  try {
    const r: any = await (window as any).tegula.memoryCleanupUndo?.(batchId)
    if (!r?.ok) { cleanupErr.value = '回退失败：' + (r?.error || '未知原因'); return }
    cleanupNotice.value = `已回退批次 ${batchId}（还原 ${r.restored} 个记忆文件）。`
    await loadCleanup()
    await refreshOverview()
  } catch (e: any) {
    cleanupErr.value = '回退失败：' + (e?.message || e)
  } finally {
    cleanupBusy.value = false
  }
}

/** 从整篇文本里剥出正文（v1 legacy 的兜底；v2 直接用 memoryRead 返回的 claim/evidence） */
function legacyBody(text: string): string {
  const m = [...String(text || '').matchAll(/^---\s*$/gm)]
  const afterFm = m.length >= 2 ? String(text).slice(m[1].index! + m[1][0].length) : String(text || '')
  const lines = afterFm.split(/\r?\n/)
  const hAt = lines.findIndex((l) => l.trim().startsWith('#'))
  return (hAt >= 0 ? lines.slice(hAt + 1) : lines).join('\n').replace(/^\s*\n/, '').replace(/\s+$/, '')
}

async function openEdit(r: any): Promise<void> {
  try {
    const res: any = await (window as any).tegula.memoryRead(r.file)
    if (!res?.ok) { editErr.value = '读不到原文：' + (res?.error || '未知原因'); return }
    const text = String(res.text || '')
    const isV2 = !r.legacy && String(res.claim || '').trim()
    formFile.value = r.file
    formId.value = String(r.id || '')
    formStatus.value = String(r.status || '')
    form.value = {
      type: r.type || types.value[0] || '教训',
      claim: isV2 ? String(res.claim || '') : String(r.claim || r.title || ''),
      evidence: isV2 ? String(res.evidence || '') : legacyBody(text),
      source: r.source || '',
      why: String((res as any).why || r.why || ''),
      project: r.project || '',
      confidence: Number.isFinite(Number(r.confidence)) ? Number(r.confidence) : 0.7,
      importance: Number(r.importance) || 3,
      pinned: r.pinned === true,
      approvalTime: String(r.approvalTime || ''),
      approvalNote: String(r.approvalNote || ''),
    }
    editErr.value = ''
    const d = readDraft()
    if (d && d.file === r.file && draftHasContent(d.form)) {
      form.value = { ...form.value, ...d.form }
      draftRestored.value = true
    } else {
      draftRestored.value = false
    }
    editing.value = true
  } catch (e: any) {
    editErr.value = '读不到原文：' + (e?.message || e)
  }
}

function cancelEdit(): void {
  writeDraft()
  editing.value = false
  editErr.value = ''
  formFile.value = ''
  formId.value = ''
  formStatus.value = ''
  draftRestored.value = false
}

async function saveEdit(approve = false): Promise<void> {
  const file = formFile.value
  const f = form.value
  const missing: string[] = []
  if (!String(f.type).trim()) missing.push('类型')
  if (!String(f.claim).trim()) missing.push('claim')
  if (!String(f.evidence).trim()) missing.push('证据')
  if (!String(f.source).trim()) missing.push('来源')
  if (!String(f.why).trim()) missing.push('为什么值得记')
  if (missing.length) {
    editErr.value = `还差：${missing.join(' / ')} —— 缺一个都不算记下`
    return
  }
  if (String(f.claim).length > 200) {
    editErr.value = `claim ${String(f.claim).length} 字，超过硬上限 200；请拆成多条或把细节放证据`
    return
  }
  editBusy.value = true
  editErr.value = ''
  try {
    const api: any = (window as any).tegula
    // 已批准 = 只读（2026-11-25 · P16.3）：不原地改，另存新版本（待审批）；
    // 通过后 setMemoryStatus 会把「取代」指向的旧版自动撤销。
    const approved = !!file && formStatus.value === '有效' && !!formId.value
    let targetFile = file
    let created: any = null
    let projectNote = ''
    if (approved) {
      const made: any = await api.memoryCreate({ ...f, supersedes: formId.value })
      if (!made?.ok) {
        editErr.value = '没存进去：' + (made?.error || '未知原因')
          + (made?.duplicate ? `（已有：${made.duplicate.claim}）` : '')
        return
      }
      targetFile = made.file
      if (!approve) {
        notice.value = '已批准的记忆不能原地改：已另存为新版本（待审批），通过后旧版自动撤销。'
      }
      projectNote = String(made.projectNote || '')
    } else if (file) {
      const r: any = await api.memoryUpdate(file, { ...f })
      if (!r?.ok) {
        editErr.value = '没存进去：' + (r?.error || '未知原因')
          + (r?.duplicate ? `（已有：${r.duplicate.claim}）` : '')
        return
      }
      projectNote = String(r.projectNote || '')
    } else {
      const r: any = await api.memoryCreate({ ...f })
      if (!r?.ok) {
        editErr.value = '没存进去：' + (r?.error || '未知原因')
          + (r?.duplicate ? `（已有：${r.duplicate.claim}）` : '')
        return
      }
      created = r
      projectNote = String(r.projectNote || '')
    }
    // 编辑待审批条目：存完顺手转正（一次点击完成「改 + 通过」）；
    // 已批准条目的新版本也一样 —— 通过的是新文件，旧版随之撤销。
    if (approve && targetFile) {
      const s: any = await api.memorySetStatus(targetFile, '有效', '编辑后通过')
      if (!s?.ok) {
        editErr.value = '改动已保存，但转正失败：' + (s?.error || '未知原因')
        return
      }
    }
    if (projectNote) {
      // 2026-11-29：显示名被归一成项目 id 时说一句，别让用户以为写错了
      notice.value = projectNote + (notice.value ? ' ' + notice.value : '')
    }
    clearDraft()
    editing.value = false
    formFile.value = ''
    formId.value = ''
    formStatus.value = ''
    await load()
    // 2026-11-27（用户：刚建的记忆「石沉大海」）：新建后必须立刻找得到。
    // 插一条常驻「刚记下」，并在列表里定位高亮；列表被筛选/上限挡掉也不会丢。
    if (created?.id) {
      createdBar.value = {
        id: String(created.id),
        file: String(created.file || ''),
        claim: String(f.claim || ''),
      }
      await nextTick()
      const el = document.querySelector(`[data-mem-row="${created.id}"]`)
      if (el && typeof (el as any).scrollIntoView === 'function') {
        (el as any).scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }
  } catch (e: any) {
    editErr.value = '保存失败：' + (e?.message || e)
  } finally {
    editBusy.value = false
  }
}

/** 合并一组重复条目（P16.3）：只保留最长的一句原话，其余标「已撤销 + 被合并」，文件不删 */
async function doMerge(c: any): Promise<void> {
  mergeBusy.value = true
  try {
    // ⚠ 2026-12-02：`c` 来自 `mergeCandidates` ref，`c.ids` 是 **Vue 响应式数组（Proxy）**。
    // 直接过 contextBridge 会被结构化克隆拒绝 → 界面报「An object could not be cloned.」
    // （用户真机实测）。过桥前先 slice 成普通数组 —— 数组元素是字符串，克隆没问题。
    const r: any = await (window as any).tegula.memoryMerge((c.ids || []).slice())
    if (!r?.ok) {
      alert('没合并：' + (r?.error || '未知原因'))
      return
    }
    notice.value = `已合并 ${r.merged ? r.merged.length : 0} 条进「${r.claim || r.id}」；合并记录写进 memory/merged.jsonl。`
    mergeAsk.value = ''
    await load()
  } catch (e: any) {
    alert('合并失败：' + (e?.message || e))
  } finally {
    mergeBusy.value = false
  }
}

/** 人工合并（2026-11-27 C）：不要求 45% 字面簇，服务端只校验同类型 + 同作用域 */
async function doManualMerge(): Promise<void> {
  if (!manualMerge.value.ok) return
  mergeBusy.value = true
  try {
    // 同上：`manualMerge.value.ids` 也是响应式数组，过桥前先拍平
    const r: any = await (window as any).tegula.memoryMerge(manualMerge.value.ids.slice(), { manual: true })
    if (!r?.ok) {
      alert('没合并：' + (r?.error || '未知原因'))
      return
    }
    notice.value = `已合并 ${r.merged ? r.merged.length : 0} 条进「${r.claim || r.id}」；文件没删。`
    manualMergeAsk.value = false
    selectedFiles.value = []
    await load()
  } catch (e: any) {
    alert('合并失败：' + (e?.message || e))
  } finally {
    mergeBusy.value = false
  }
}

/** 撤销 / 恢复：只改状态，文件不动（撤销≠删除，所以能恢复） */
/** 2026-11-29：把当前页的已驳回条目批量移入回收站（眼不见但能找回；只有「已撤销」才允许移） */
async function trashAllRevoked(): Promise<void> {
  // 只动真正「已撤销」的行；筛选/分页怎么变都不误伤别的状态
  const files = revokeRows.value.map((r: any) => r.file).filter(Boolean)
  if (!files.length) { trashAsk.value = false; return }
  let ok = 0
  let firstErr = ''
  for (const f of files) {
    try {
      const r: any = await (window as any).tegula.memoryTrash(f)
      if (r && r.ok) ok++
      else if (!firstErr) firstErr = String((r && r.error) || '')
    } catch (e: any) {
      if (!firstErr) firstErr = String(e?.message || e)
    }
  }
  trashAsk.value = false
  trashOneAsk.value = null
  trashSelAsk.value = false
  notice.value = `已移入回收站 ${ok}/${files.length} 条` + (firstErr ? `（${firstErr}）` : '')
  await load()
}

/**
 * 2026-12-01（用户第 2 条）：**批量**丢回收站。
 *
 * 与「一条一条丢」走同一条通道（`memoryTrash`），只动选中的「已驳回」；
 * 逐条计数并如实报失败，不把“成功 2 条、失败 1 条”说成“全部成功”。
 */
async function trashSelected(): Promise<void> {
  const files = selectedRevokedRows.value.map((r: any) => r.file).filter(Boolean)
  if (!files.length) { trashSelAsk.value = false; return }
  let ok = 0
  let firstErr = ''
  for (const f of files) {
    try {
      const r: any = await (window as any).tegula.memoryTrash(f)
      if (r && r.ok) ok++
      else if (!firstErr) firstErr = String((r && r.error) || '')
    } catch (e: any) {
      if (!firstErr) firstErr = String(e?.message || e)
    }
  }
  trashSelAsk.value = false
  // 列表马上重载；先把选择清掉，避免刷新后还指向已移走的条目
  selectedFiles.value = []
  notice.value = `已移入回收站 ${ok}/${files.length} 条` + (firstErr ? `（${firstErr}）` : '')
  await load()
}

async function setStatus(r: any, status: string): Promise<void> {  // 驳回待审批：先让他写一句理由（不再用原生 prompt 打断），再统一走 reject 弹窗
  if (r.status === '待审批' && status === '已撤销') {
    askReject([r.file], '这一条')
    return
  }
  try {
    const res: any = await (window as any).tegula.memorySetStatus(r.file, status, '')
    if (!res?.ok) { alert('没改成：' + (res?.error || '未知原因')); return }
    await load()
  } catch (e: any) {
    alert('改状态失败：' + (e?.message || e))
  }
}

let timer: any = null
function onType() {
  clearTimeout(timer)
  timer = setTimeout(() => { load() }, 250)
}

async function loadPrefs() {
  try {
    const p: any = await (window as any).tegula.prefsGet()
    memoryEnabled.value = p?.memoryEnabled !== false
    memoryNotify.value = p?.memoryNotify !== false
  } catch { /* 读不到偏好就按开处理，不挡页面 */ }
}

async function enableMemory() {
  try {
    const r: any = await (window as any).tegula.prefsSetMany({ memoryEnabled: true })
    if (r?.ok === false) { alert('没开成：' + (r?.error || '未知原因')); return }
    memoryEnabled.value = true
  } catch (e: any) {
    alert('开启失败：' + (e?.message || e))
  }
}

/**
 * 开工简报预览（2026-12-02 · 卡 89ff0e4e）：
 *   「本次注入」对记忆页来说就是开工时那份按项目简报 —— 会带哪几条、被剪哪几条。
 *   只读、record:false（预览不许把 top-N 的使用强度刷上去，否则自我固化）。
 *   「跨项目」「通用 / 全局」没有"这个项目的简报"这回事，直接不显示。
 */
async function loadBriefPreview(): Promise<void> {
  const p = projectFilter.value
  if (!p || p === '__global__' || p === MEMORY_CROSS) { briefPreview.value = null; return }
  try {
    // 不传 limit：用设置里的「开工简报条数」，否则预览与实际注入不是同一份口径
    const r = await (window as any).tegula.memoryBriefing?.(p)
    briefPreview.value = r || null
  } catch { briefPreview.value = null }
}

async function load() {
  busy.value = true
  try {
    const r: any = await (window as any).tegula.memorySearch({
      q: q.value.trim() || undefined,
      type: typeFilter.value || undefined,
      project: projectFilter.value && projectFilter.value !== '__global__' ? projectFilter.value : undefined,
      // 选了具体项目才谈「含跨项目」；「跨项目」「通用/全局」本身不需要
      includeCrossProject: projectFilter.value && projectFilter.value !== '__global__'
        && projectFilter.value !== MEMORY_CROSS ? includeCrossProject.value : undefined,
      global: projectFilter.value === '__global__' || undefined,
      status: statusFilter.value || undefined,
      includeRevoked: includeRevoked.value || !!statusFilter.value,
      includePending: includePending.value || !!statusFilter.value,
      // 2026-11-27（用户拍板 C）：页面以前只拿默认 10 条，第 11 条在默认视图里根本不存在。
      // 取 50（服务端上限），并用返回的 dropped 明说"还有 N 条没列出来"。
      limit: 50,
      // 不搜索时按**记忆时间倒序**（浏览「最近记了什么」）；搜索时仍按相关度。
      sort: q.value.trim() ? undefined : 'recent',
    })
    rows.value = r?.rows || []
    moreCount.value = Math.max(0, Number(r?.dropped) || 0)
    overview.value = r?.overview || null
    // 2026-11-29：项目目录来自主进程（registry 的 id + 显示名）—— 筛选/编辑都以它为准
    projectCatalog.value = Array.isArray(r?.projectCatalog) ? r.projectCatalog : []
    // 合并候选（P16.3）：只读计算；老 preload 没有这口时静默跳过，不影响列表
    mergeCandidates.value = []
    try {
      const mc: any = await (window as any).tegula.memoryMergeCandidates()
      if (mc?.ok) mergeCandidates.value = mc.clusters || []
    } catch { /* ignore */ }
    // 弱相关（2026-12-01）：只读；老 preload 没这口时静默跳过
    weakPairs.value = []
    try {
      const w: any = await (window as any).tegula.memoryWatch?.()
      if (w?.ok) weakPairs.value = Array.isArray(w.weak) ? w.weak : []
    } catch { /* ignore */ }
    if (overview.value?.byType) {
      const keys = Object.keys(overview.value.byType)
      if (keys.length) types.value = keys
    }
    // 筛掉已不在当前结果里的选中项（避免"看不见的条目被批量改"）
    const visible = new Set((r?.rows || []).map((x: any) => String(x.file)))
    selectedFiles.value = selectedFiles.value.filter((f) => visible.has(f))
    // 当前项目筛选已不存在（项目被清空/改名）→ 回到全部。
    // 2026-11-29：已登记项目即使 0 条也算「存在」（下拉里明明白白列着），不能因此把筛选重置掉。
    if (projectFilter.value && projectFilter.value !== '__global__'
      && overview.value?.projects && !overview.value.projects.includes(projectFilter.value)
      && !registryProjects.value.some((p) => p.id === projectFilter.value)) {
      projectFilter.value = ''
    }
    await loadBriefPreview()
  } catch (e: any) {
    rows.value = []
    overview.value = null
    briefPreview.value = null
    alert('查询失败：' + (e?.message || e))
  } finally {
    busy.value = false
  }
}


/** 全选本页 / 取消全选 */
function toggleAllVisible(): void {
  if (allVisibleSelected.value) {
    const visible = new Set(rows.value.map((r) => String(r.file)))
    selectedFiles.value = selectedFiles.value.filter((f) => !visible.has(f))
  } else {
    const set = new Set(selectedFiles.value)
    for (const r of rows.value) set.add(String(r.file))
    selectedFiles.value = Array.from(set)
  }
}

/** 通过选中的（逐条走 memorySetStatus，不删文件） */
async function approveSelected(): Promise<void> {
  const pick = new Set(selectedFiles.value)
  const files = rows.value
    .filter((r: any) => pick.has(r.file) && r.status === '待审批' && r.safe === true)
    .map((r: any) => String(r.file))
  if (!files.length || batchBusy.value) return
  batchBusy.value = true
  let ok = 0
  try {
    for (const file of files) {
      try {
        const r: any = await (window as any).tegula.memorySetStatus(file, '有效', '批量通过')
        if (r?.ok) ok++
      } catch { /* 单条失败不打断整批 */ }
    }
    notice.value = `已通过 ${ok}/${files.length} 条安全项（只改状态，文件不删）；选中的非安全项未动。`
    selectedFiles.value = []
    await load()
  } finally {
    batchBusy.value = false
  }
}

function openBatchEdit(): void {
  batchEditErr.value = ''
  batchForm.value = {
    projectMode: 'keep', project: '', type: '', tagsMode: 'keep', tags: '', importance: '', pinned: 'keep',
  }
  batchEditAsk.value = true
}

/** 批量改分类/标签/参数：只动 frontmatter，不碰正文/状态 */
async function applyBatchEdit(): Promise<void> {
  const f = batchForm.value
  const patch: any = {}
  if (f.projectMode === 'global') patch.project = ''
  else if (f.projectMode === 'set') {
    if (!f.project.trim()) { batchEditErr.value = '目标项目为空；要清空请选“清空为通用 / 全局”'; return }
    patch.project = f.project.trim()
  }
  if (f.type) patch.type = f.type
  if (f.tagsMode === 'clear') patch.tags = []
  else if (f.tagsMode === 'set') patch.tags = f.tags.split(/[,，]/).map((x) => x.trim()).filter(Boolean)
  if (f.importance) patch.importance = Number(f.importance)
  if (f.pinned !== 'keep') patch.pinned = f.pinned === 'true'
  if (!Object.keys(patch).length) { batchEditErr.value = '没有要改的字段'; return }
  batchEditBusy.value = true
  batchEditErr.value = ''
  try {
    const r: any = await (window as any).tegula.memoryBatchUpdate(selectedFiles.value.slice(), patch)
    if (!r?.ok) {
      batchEditErr.value = r?.error || '批量改失败'
      if (r?.updated) await load()
      return
    }
    notice.value = `已改 ${r.updated || 0} 条的字段（正文与状态没动）。`
      + (r.projectNote ? ' ' + String(r.projectNote) : '')
    batchEditAsk.value = false
    selectedFiles.value = []
    await load()
  } catch (e: any) {
    batchEditErr.value = '批量改失败：' + (e?.message || e)
  } finally {
    batchEditBusy.value = false
  }
}

function askReject(files: string[], label: string): void {
  const list = (files || []).slice()
  if (!list.length) return
  rejectFiles.value = list
  rejectLabel.value = label || `这 ${list.length} 条`
  rejectReasonKind.value = ''
  rejectReason.value = ''
  rejectAsk.value = true
}

function closeReject(): void {
  if (rejectBusy.value) return
  rejectAsk.value = false
}

async function runReject(): Promise<void> {
  const files = rejectFiles.value.slice()
  const kind = String(rejectReasonKind.value || '').trim()
  if (!files.length || rejectBusy.value || !kind) return
  rejectBusy.value = true
  let ok = 0
  try {
    for (const file of files) {
      try {
        const r: any = await (window as any).tegula.memorySetStatus(
          file, '已撤销', rejectReason.value.trim() || kind, kind)
        if (r?.ok) ok++
      } catch { /* 单条失败不打断整批 */ }
    }
    notice.value = `已驳回 ${ok}/${files.length} 条（原因：${kind}；标已撤销，文件不删）。`
    rejectAsk.value = false
    selectedFiles.value = []
    await load()
    if (memTab.value === 'pending') await loadInbox()
  } finally {
    rejectBusy.value = false
  }
}

// ── 逐条过堂（2026-11-27 C）：一次一条，键盘 Y/N/→/Esc ──────────────────
async function openWalk(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.memorySearch({
      status: '待审批', includePending: true, limit: 50,
    })
    const items = (r?.rows || []).filter((x: any) => String(x.status) === '待审批')
    if (!items.length) { notice.value = '没有待审批的记忆了。'; return }
    walkItems.value = items
    walkIdx.value = 0
    walkReason.value = ''
    walkRejecting.value = false
    walkEditing.value = false
    walkOpen.value = true
    void loadWalkWatch()
  } catch (e: any) {
    alert('读取待审批失败：' + (e?.message || e))
  }
}
function closeWalk(): void {
  if (walkBusy.value) return
  walkOpen.value = false
  walkRejecting.value = false
  walkEditing.value = false
  walkReason.value = ''
  walkWatch.value = []
  void load()
}
async function walkFinish(): Promise<void> {
  walkOpen.value = false
  walkRejecting.value = false
  walkEditing.value = false
  walkReason.value = ''
  walkWatch.value = []
  notice.value = '逐条审阅结束：这批处理完了。'
  await load()
}
function advanceWalk(): void {
  walkIdx.value++
  walkRejecting.value = false
  walkEditing.value = false
  walkReason.value = ''
  if (walkIdx.value >= walkItems.value.length) void walkFinish()
  else void loadWalkWatch()
}
async function walkApprove(): Promise<void> {
  const cur = walkCurrent.value
  if (!cur || walkBusy.value) return
  walkBusy.value = true
  try {
    const r: any = await (window as any).tegula.memorySetStatus(cur.file, '有效', '逐条审阅：通过')
    if (!r?.ok) { alert('没通过：' + (r?.error || '未知原因')); return }
    advanceWalk()
  } catch (e: any) {
    alert('通过失败：' + (e?.message || e))
  } finally {
    walkBusy.value = false
  }
}
/** 2026-12-01：审阅时就地改一句 / 改原文（用户：「又不能编辑」） */
function startWalkEdit(): void {
  const cur = walkCurrent.value
  if (!cur || walkBusy.value) return
  walkRejecting.value = false
  walkClaimDraft.value = String(cur.claim || '')
  walkEvidenceDraft.value = String(cur.evidence || '')
  walkEditing.value = true
}
function cancelWalkEdit(): void {
  if (walkBusy.value) return
  walkEditing.value = false
}
async function saveWalkEdit(): Promise<void> {
  const cur = walkCurrent.value
  if (!cur || walkBusy.value) return
  const claim = walkClaimDraft.value.trim()
  if (!claim) { alert('一句话不能空'); return }
  walkBusy.value = true
  try {
    const r: any = await (window as any).tegula.memoryUpdate(cur.file, { claim, evidence: walkEvidenceDraft.value })
    if (!r?.ok) { alert('没改成：' + (r?.error || '未知原因')); return }
    cur.claim = claim
    cur.evidence = walkEvidenceDraft.value
    walkEditing.value = false
    notice.value = '已改：' + claim.slice(0, 40) + '（还是待审批，接着审）'
  } catch (e: any) {
    alert('保存失败：' + (e?.message || e))
  } finally {
    walkBusy.value = false
  }
}
function startWalkReject(): void {
  if (walkBusy.value) return
  walkReasonKind.value = ''
  walkReason.value = ''
  walkRejecting.value = true
}
function cancelWalkReject(): void {
  if (walkBusy.value) return
  walkRejecting.value = false
  walkReasonKind.value = ''
  walkReason.value = ''
}
async function confirmWalkReject(): Promise<void> {
  const cur = walkCurrent.value
  const kind = String(walkReasonKind.value || '').trim()
  if (!cur || walkBusy.value || !kind) return
  walkBusy.value = true
  try {
    const r: any = await (window as any).tegula.memorySetStatus(
      cur.file, '已撤销', walkReason.value.trim() || kind, kind)
    if (!r?.ok) { alert('没驳回：' + (r?.error || '未知原因')); return }
    advanceWalk()
  } catch (e: any) {
    alert('驳回失败：' + (e?.message || e))
  } finally {
    walkBusy.value = false
  }
}
function walkSkip(): void {
  if (walkBusy.value || !walkCurrent.value) return
  advanceWalk()
}
function onWalkKey(e: KeyboardEvent): void {
  if (!walkOpen.value) return
  const tag = String((e.target as any)?.tagName || '').toLowerCase()
  if (tag === 'input' || tag === 'textarea') {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (walkEditing.value) cancelWalkEdit()
      else if (walkRejecting.value) cancelWalkReject()
      else closeWalk()
    }
    return
  }
  if (walkRejecting.value || walkEditing.value) return
  const k = e.key.toLowerCase()
  if (k === 'y' || e.key === 'Enter') { e.preventDefault(); void walkApprove() }
  else if (k === 'n') { e.preventDefault(); startWalkReject() }
  else if (e.key === 'ArrowRight' || k === 's') { e.preventDefault(); walkSkip() }
  else if (e.key === 'Escape') { e.preventDefault(); closeWalk() }
}
onMounted(() => { window.addEventListener('keydown', onWalkKey) })
onBeforeUnmount(() => { writeDraft(); window.removeEventListener('keydown', onWalkKey) })

async function saveNotify(): Promise<void> {
  try {
    await (window as any).tegula.prefsSet('memoryNotify', memoryNotify.value)
  } catch (e: any) {
    notice.value = '提醒开关没存上：' + (e?.message || e)
  }
}

async function open(file: string, row?: any) {
  if (opened.value === file) { opened.value = ''; return }
  try {
    const r: any = await (window as any).tegula.memoryRead(file)
    if (!r?.ok) { alert('读不到：' + (r?.error || '未知原因')); return }
    opened.value = file
    openedText.value = String(r.text || '')
    openedClaim.value = String(r.claim || '')
    openedEvidence.value = String(r.evidence || '')
    openedRow.value = row || null
    openedSuperseded.value = null
    openedWatch.value = []
    void loadWatch(file)
    if (row && row.supersededBy) void loadSuperseded(row.supersededBy)
  } catch (e: any) {
    alert('读取失败：' + (e?.message || e))
  }
}

/**
 * 2026-12-01：旧条目详情里补一句「取代它的是什么」。
 * 只读；按 id 搜一次（搜不到就只显示 id，不编一句话）。
 */
async function loadSuperseded(id: string): Promise<void> {
  const at = String(id || '').trim()
  if (!at) return
  openedSuperseded.value = { id: at, claim: '' }
  try {
    const r: any = await (window as any).tegula.memorySearch({
      q: at, limit: 10, includeRevoked: true, includePending: true,
    })
    const hit = (r?.rows || []).find((x: any) => String(x && x.id) === at)
    if (hit && openedSuperseded.value && openedSuperseded.value.id === at) {
      openedSuperseded.value = { id: at, claim: String(hit.claim || hit.title || '') }
    }
  } catch { /* 读不到就只显示 id */ }
}

/**
 * 详情里的「疑似复发」：只对「事故」算，旧条只认纪律 / 教训 / 事故。
 * 只读；不阻断、不自动改状态 —— 提示的是“这条旧教训可能没被遵守”。
 */
async function loadWatch(file: string): Promise<void> {
  const key = String(file || '').trim()
  if (!key) return
  try {
    const r: any = await (window as any).tegula.memoryWatch?.(key)
    if (r?.ok && Array.isArray(r.recurrence)) openedWatch.value = r.recurrence
  } catch { /* ignore */ }
}

/** 从复发提示跳到旧条详情（只读；旧条可能已被撤销，仍可看） */
function openWatched(w: any): void {
  if (!w || !w.file) return
  const f = String(w.file)
  closePreview()
  void open(f)
}

/** 点「移入回收站」：先出确认条，不直接动数据（2026-11-30） */
function askTrashOne(r: any): void {
  if (!r || !r.file) return
  trashOneAsk.value = r
}

/** 确认后才走既有 memoryTrash（与批量入口同一条通道） */
async function trashOne(): Promise<void> {
  const r = trashOneAsk.value
  if (!r || !r.file) { trashOneAsk.value = null; return }
  trashOneAsk.value = null
  try {
    const res: any = await (window as any).tegula.memoryTrash(r.file)
    if (!res?.ok) { notice.value = '没移成：' + (res?.error || '未知原因'); return }
    notice.value = '已移入回收站：' + (r.claim || r.file) + '（在「回收站」页可还原）'
    closePreview()
    await load()
  } catch (e: any) {
    notice.value = '移入回收站失败：' + (e?.message || e)
  }
}

/** 关预览浮层（2026-11-27：原文不再把列表撑开） */
function closePreview(): void {
  opened.value = ''
  openedText.value = ''
  openedClaim.value = ''
  openedEvidence.value = ''
  openedRow.value = null
  openedSuperseded.value = null
  openedWatch.value = []
}

async function rebuild() {
  busy.value = true
  try {
    const r: any = await (window as any).tegula.memoryRebuild()
    if (r && r.count >= 0) await load()
  } catch (e: any) {
    alert('重建失败：' + (e?.message || e))
  } finally { busy.value = false }
}

function fmtTime(t: string) {
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return String(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
function badgeKey(t: string) {
  return t === '事故' ? 'incident' : t === '纪律' ? 'rule' : t === '教训' ? 'lesson' : 'other'
}
function importanceLabel(n: number) {
  const v = Number(n) || 3
  return v >= 5 ? '严重' : v >= 4 ? '高' : v >= 3 ? '中' : '低'
}
function impactKey(n: number) {
  const v = Number(n) || 3
  return v >= 5 ? 'critical' : v >= 4 ? 'high' : v >= 3 ? 'mid' : 'low'
}
function confidencePct(v: number) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) + '%' : '—'
}

onMounted(async () => {
  await loadPrefs()
  await load()
})

watch(() => props.focusPending, (v) => {
  if (!v) return
  memTab.value = 'pending'
  statusFilter.value = '待审批'
  includePending.value = true
  includeRevoked.value = false
  projectFilter.value = ''
  void load()
  void loadInbox()
}, { immediate: true })

// 项目页“项目记忆 →”跳过来：切到项目记忆子页签并选中那个项目。
// 只在 nonce 变化时动，避免用户在项目页刷新时被反复拽回。
watch(() => props.focusProjectNonce, () => {
  const id = String(props.focusProject || '').trim()
  if (!id) return
  selectedProject.value = id
  memTab.value = 'projects'
}, { immediate: true })
</script>

<style scoped>
/* 记忆页子页签（2026-12-11）：项目记忆是第二个子页签，项目页只留入口。 */
/* 2026-12-30（UI 收尾第五批 · 记忆页样板迁移）：分类子页签改抄决策页 Tabs ——
   浅灰容器 + 选中项白底强调字；原来选中项是整颗实心紫，一屏里会和状态筛、主按钮抢主色。 */
.mem-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 4px;
  margin: 0 0 12px;
  background: var(--tint-3);
  border: 1px solid var(--border);
  border-radius: var(--btn-r);
}
.mem-tab {
  height: var(--btn-h);
  padding: 0 12px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--muted);
  background: transparent;
  box-shadow: none;
}
.mem-tab:hover { background: var(--card); color: var(--ink); }
.mem-tab.on { background: var(--card); color: var(--accent); box-shadow: var(--el-1); }
/* 2026-12-30（样板迁移）：状态筛选胶囊改决策页“施工状态”那排 —— 选中只染浅底 + 强调边框，
   不再是实心紫；4 个都是筛选项，不是主操作。 */
.mem-status-chips { gap: 8px; margin-top: 12px; }
.mem-status-chip:hover { border-color: var(--accent); }
.mem-status-chip.on { border-color: var(--accent); background: var(--tint); color: var(--accent); }
.mem-pane { display: flex; flex-direction: column; gap: 12px; }
.mem-pending-pane, .mem-cleanup-pane { min-width: 0; }
.mem-pane-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--line-2);
  border-radius: 10px;
  background: var(--tint-3);
}
.mem-pane-head > div:first-child {
  flex: 1 1 420px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 14px;
  line-height: 1.6;
  color: var(--muted);
}
.mem-pane-head b { font-size: 16px; color: var(--ink); }
.mem-inbox-item, .mem-clean-group {
  padding: 12px 16px;
  border: 1px solid var(--line-2);
  border-radius: 10px;
  background: var(--card);
}
.mem-inbox-top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.mem-inbox-claim { font-size: 14px; font-weight: 600; color: var(--ink); }
.mem-inbox-safe {
  margin-left: auto;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  line-height: 20px;
  color: var(--ok-text);
  background: var(--success-soft);
  border: 1px solid var(--success-line);
}
.mem-inbox-safe.bad { color: var(--warn-text); background: var(--warning-soft); border-color: var(--warning-line); }
.mem-inbox-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  font-size: 12px;
  color: var(--muted);
}
.mem-inbox-why {
  margin-top: 8px;
  padding: 8px 12px;
  border: 1px solid var(--line-2);
  border-radius: 8px;
  background: var(--tint-3);
  font-size: 14px;
  line-height: 1.6;
  color: var(--ink);
}
.mem-inbox-why b { margin-right: 8px; color: var(--accent); }
.mem-inbox-why.bad { color: var(--warn-text); border-color: var(--warning-line); background: var(--warning-soft); }
.mem-inbox-why.bad b { color: var(--warn-text); }
.mem-inbox-ev {
  margin: 8px 0 0;
  max-height: 220px;
  overflow: auto;
  padding: 8px 12px;
  border: 1px solid var(--line-2);
  border-radius: 8px;
  background: var(--tint-3);
  color: var(--ink);
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, Consolas, monospace;
}
.mem-inbox-acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.mem-review-block { display: flex; flex-direction: column; gap: 12px; margin-top: 12px; }
.mem-review-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--line-2);
  border-radius: 10px;
  background: var(--card);
}
.mem-review-txt { flex: 1 1 320px; min-width: 0; }
.mem-review-claim { font-size: 14px; color: var(--ink); line-height: 1.6; }
.mem-review-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--muted);
}
.mem-review-meta code { font-family: ui-monospace, Consolas, monospace; }
.mem-review-acts { display: flex; gap: 8px; }
.mem-clean-batches { display: flex; flex-direction: column; gap: 8px; }
.mem-clean-batch {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--accent);
  border-radius: 8px;
  background: var(--accent-soft);
  font-size: 14px;
  color: var(--ink);
}
.mem-clean-group { display: flex; flex-direction: column; gap: 8px; }
.mem-clean-head { display: flex; align-items: baseline; gap: 8px; }
.mem-clean-head b { font-size: 16px; color: var(--ink); }
.mem-clean-count {
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--tint-3);
  border: 1px solid var(--line-2);
  font-size: 12px;
  color: var(--muted);
}
.mem-clean-rule { font-size: 12px; line-height: 1.6; color: var(--muted); }
.mem-clean-empty { padding: 8px 12px; border: 1px dashed var(--line-2); border-radius: 8px; font-size: 14px; color: var(--muted); }
.mem-clean-sample {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  padding: 8px 0;
  border-top: 1px dashed var(--line-2);
}
.mem-clean-reason {
  flex: none;
  padding: 1px 8px;
  border-radius: 6px;
  background: var(--warning-soft);
  color: var(--warn-text);
  font-size: 12px;
}
.mem-clean-claim { flex: 1 1 320px; min-width: 0; font-size: 14px; line-height: 1.6; color: var(--ink); }
.mem-clean-sample code, .mem-clean-cluster code { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--muted); }
.mem-clean-more { font-size: 12px; color: var(--muted); }
.mem-clean-acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 4px; }
.mem-clean-cluster { padding: 8px 0; border-top: 1px dashed var(--line-2); }
.mem-clean-cluster-h { margin-bottom: 4px; font-size: 12px; color: var(--muted); line-height: 1.6; }
.mem-clean-keep { padding: 8px 12px; border-radius: 8px; background: var(--tint-3); font-size: 14px; color: var(--muted); }
.mem-clean-confirm {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--warning-line);
  border-radius: 10px;
  background: var(--warning-soft);
  color: var(--warn-text);
  font-size: 14px;
  line-height: 1.6;
}
.mem-clean-confirm > span { flex: 1 1 420px; }
.mem-detail-why, .mem-detail-reject { flex: 1 1 100%; line-height: 1.6; color: var(--ink); }
.mem-detail-reject { color: var(--warn-text); }
.mem-why {
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
}
.mem-walk-lb { font-size: 12px; color: var(--muted); }
.mem-core-warn {
  padding: 1px 8px;
  border-radius: 6px;
  color: var(--warn-text);
  background: var(--warning-soft);
  border: 1px solid var(--warning-line);
  font-size: 12px;
  line-height: 20px;
}
</style>
