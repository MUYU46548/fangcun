<!--
  筹划（2026-12-22；2026-12-26 侧栏加筛选 / 查找 / 排序）

  项目页签下的新子页签：在方寸这边只做入口 / 记录 / 产物 / 签收 / 派单 / 立项。
  对话和“要不要”的按钮全在 DSH 的筹划会话里 —— 这里不摆问题、不设回合、不做证据页。
  记录是 task-data/筹划/<id>.json（独立于任务卡 / 问卷 / 决定）；本组件只读它、签收、挂项目。
-->
<template>
  <section class="sh-view" data-shape-view>
    <div class="sh-hero">
      <div class="sh-hero-copy">
        <h2 class="sh-title">先把要做成什么样说清楚，再写代码。</h2>
        <p class="sh-lead">
          说一句话就行 —— 不用填表、不用先建项目、不用先有任务卡。DSH 会一次问你一件事，
          把几个样子摆出来让你挑；你说“不要”就排除，你说“行了”才出稿。
        </p>
        <ol class="sh-steps" aria-label="怎么用">
          <li><b>1</b><span>说一句话</span></li>
          <li><b>2</b><span>在 DSH 里挑和否</span></li>
          <li><b>3</b><span>说“行了” <ArrowRight :size="12" aria-hidden="true" /> 签收 <ArrowRight :size="12" aria-hidden="true" /> 派单</span></li>
        </ol>
      </div>
      <div class="sh-composer">
        <label class="sh-label" for="shape-idea">你想做成什么？</label>
        <textarea
          id="shape-idea"
          v-model="draft"
          class="sh-idea"
          data-shape-idea
          :disabled="busy"
          rows="4"
          placeholder="一句话就行。例如：做一个把施工进度一屏看清的本地小工具…"
          @keydown.ctrl.enter.prevent="startShape"
          @keydown.meta.enter.prevent="startShape"
        ></textarea>
        <div class="sh-proj-row">
          <label class="sh-label sh-proj-label" for="shape-project">挂到哪个项目？（可不选）</label>
          <select
            id="shape-project"
            v-model="createProject"
            class="sh-proj"
            data-shape-project
            :disabled="busy"
          >
            <option value="">不挂项目</option>
            <option v-for="p in (projects || [])" :key="'sp-' + p.id" :value="p.id">{{ p.name || p.id }}</option>
          </select>
        </div>
        <div class="sh-composer-foot">
          <span class="sh-hint">Ctrl + Enter 也可以；想到哪写到哪，不用整理。草稿自动存在本机；多个窗口同时写时以最后写入者为准。</span>
          <span class="sh-composer-acts">
            <Button
              v-if="draft.trim()"
              variant="ghost"
              size="tool"
              data-shape-discard
              :disabled="busy"
              @click="discardDraft"
            >丢弃草稿</Button>
            <Button
              variant="primary"
              size="tool"
              cost
              data-shape-start
              :disabled="busy || !draft.trim()"
              @click="startShape"
            >{{ busy ? '正在开…' : '开始筹划' }}</Button>
          </span>
        </div>
        <p v-if="draft.trim()" class="sh-draft-note" data-shape-draft-saved>{{ savedLine }}</p>
        <p v-if="shapeDraft.restored && draft.trim()" class="sh-draft-note" data-shape-draft-restored>已恢复上次没发出的草稿。</p>
        <p v-if="error" class="sh-error" role="alert" data-shape-error>{{ error }}</p>
        <p v-else-if="notice" class="sh-notice" role="status" data-shape-notice>{{ notice }}</p>
      </div>
    </div>

    <div class="sh-body">
      <aside class="sh-side" aria-label="筹划记录">
        <div class="sh-side-head">
          <h3>筹划记录</h3>
          <span v-if="!listError && !loading" class="sh-count"
                :title="activeFilter ? '筛选后 / 全部' : '全部筹划记录'">{{ resultCountText }}</span>
        </div>
        <div class="sh-filters" data-shape-filters>
          <input
            v-model="query"
            class="sh-filter-search"
            type="search"
            autocomplete="off"
            placeholder="搜标题 / 想法 / 项目 / 状态 / ID…"
            aria-label="搜索筹划记录"
            data-shape-search
          />
          <div class="sh-filter-row">
            <select v-model="statusFilter" class="sh-filter" aria-label="按状态筛选" data-shape-filter-status>
              <option value="">全部状态</option>
              <option v-for="st in SHAPE_STATUSES" :key="st" :value="st">{{ statusLabel(st) }}</option>
            </select>
            <select v-model="sortBy" class="sh-filter" aria-label="排序方式" data-shape-sort>
              <option value="updated-desc">最近更新在前</option>
              <option value="updated-asc">最早更新在前</option>
              <option value="status">按状态分组</option>
              <option value="title-asc">按标题</option>
            </select>
          </div>
          <div class="sh-filter-row">
            <select v-model="projectFilter" class="sh-filter" aria-label="按项目筛选" data-shape-filter-project>
              <option value="">全部项目</option>
              <option v-for="p in projectOptions" :key="p.value" :value="p.value">{{ p.label }}（{{ p.count }}）</option>
            </select>
            <Button v-if="activeFilter" variant="ghost" size="tool" data-shape-clear-filter
                    title="清空搜索、状态与项目筛选，恢复全部记录" @click="clearFilters">清空筛选</Button>
          </div>
        </div>
        <p v-if="loading" class="sh-muted">正在读筹划…</p>
        <p v-else-if="listError" class="sh-error" role="alert">{{ listError }}</p>
        <p v-else-if="!list.length" class="sh-empty-side">还没有筹划。上面写一句，就开一间。</p>
        <p v-else-if="!filteredList.length" class="sh-empty-side">
          没有符合筛选的筹划，换个词或清空筛选。
          <Button variant="ghost" size="tool" @click="clearFilters">清空筛选</Button>
        </p>
        <div v-else class="sh-list">
          <button
            v-for="s in filteredList"
            :key="s.id"
            type="button"
            class="sh-item"
            :class="{ on: s.id === selectedId }"
            :aria-pressed="s.id === selectedId"
            :data-shape-record="s.id"
            @click="select(s.id)"
          >
            <span class="sh-item-top">
              <span class="sh-pill" :class="'is-' + s.status">{{ statusLabel(s.status) }}</span>
              <span class="sh-item-time">{{ when(s.updatedAt) }}</span>
            </span>
            <span class="sh-item-title">{{ s.title }}</span>
            <span class="sh-item-id" :title="'筹划 ID：' + s.id" data-shape-item-id>{{ s.id }}</span>
            <span class="sh-item-idea">{{ s.idea }}</span>
            <span v-if="s.project" class="sh-item-project" :data-shape-record-project="s.project">已挂到：{{ projectLabel(s.project) }}</span>
          </button>
        </div>
      </aside>

      <div class="sh-detail" data-shape-detail>
        <div v-if="!selectedId && !loading" class="sh-empty">
          <p class="sh-empty-title">从这里开始。</p>
          <p class="sh-empty-copy">
            上面说一句话，就会多一条筹划记录。对话在 DSH 里进行，选项和“要不要”也在那边点；
            这里会接住最后的说明、一眼全的表、签收和派单。
          </p>
        </div>
        <template v-else-if="detail">
          <header class="sh-detail-head">
            <div class="sh-detail-title-row">
              <span class="sh-pill" :class="'is-' + detail.status" data-shape-status>{{ statusLabel(detail.status) }}</span>
              <span v-if="shapePaused(detail)" class="sh-paused" data-shape-paused title="在 DSH 筹划面板里点了“暂停筹划”；记录都在，点“继续对话”接着谈">已暂停</span>
              <span class="sh-updated">更新于 {{ when(detail.updatedAt) }}</span>
            </div>
            <h3 class="sh-detail-title" data-shape-detail-title>{{ detail.title }}</h3>
            <div class="sh-id-line">
              <span class="sh-id-label">筹划 ID</span>
              <code class="sh-id" data-shape-id>{{ detail.id }}</code>
              <Button variant="ghost" size="sm" data-shape-copy-id :disabled="busy" @click="copyId(detail)">复制 ID</Button>
            </div>
            <blockquote class="sh-quote" data-shape-idea-quote>{{ detail.idea }}</blockquote>
            <div
               v-if="detail.project || detail.status === 'signed' || detail.status === 'project' || detail.status === 'dispatched' || detail.status === 'accepted'"
              class="sh-project-line"
              data-shape-project-line
            >
              <span class="sh-project-k">{{ detail.status === 'draft' || detail.status === 'talking' || detail.status === 'ready' ? '预选项目' : '挂到项目' }}</span>
              <span class="sh-project-v" data-shape-project-value>{{
                detail.project ? projectLabel(detail.project) : '未挂项目（派单走 DSH 默认工作区）'
              }}</span>
            </div>
            <p v-if="detailError" class="sh-error" role="alert">{{ detailError }}</p>
            <div class="sh-actions">
              <template v-if="detail.status === 'draft'">
                <Button variant="primary" size="tool" cost data-shape-talk :disabled="busy" @click="talk(detail)">{{ busy ? '正在开…' : '开始对话' }}</Button>
                <span class="sh-action-hint">对话会在 DSH 里打开；它问、你挑。</span>
              </template>
              <template v-else-if="detail.status === 'talking'">
                <Button variant="primary" size="tool" cost data-shape-continue-talk :disabled="busy" @click="talk(detail)">{{ busy ? '正在开…' : '继续对话' }}</Button>
                <span class="sh-action-hint">对话在 DSH 里，选项和“要不要”也在那边点。这里等它把说明写回来；它不会自己替你说“行了”。</span>
              </template>
              <template v-else-if="detail.status === 'ready'">
                <Button variant="primary" size="tool" data-shape-sign :disabled="busy" @click="sign(detail)">签收这份筹划</Button>
                <Button variant="outline" size="tool" data-shape-reject-sign :disabled="busy" @click="rejectSign(detail)">退回重谈</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">看完再签。想改就点“退回重谈”，回 DSH 里接着说；重新出稿后还要再签收。</span>
              </template>
              <template v-else-if="detail.status === 'signed'">
                <Button variant="primary" size="tool" cost data-shape-work :disabled="busy" @click="work(detail)">{{ busy ? '正在开…' : '派给 DSH 开工' }}</Button>
                <Button variant="outline" size="tool" data-shape-copy-prompt :disabled="busy" @click="copyPrompt(detail)">复制提示词</Button>
                <Button variant="success" size="tool" data-shape-accept :disabled="busy" @click="accept(detail)">验收这份筹划</Button>
                <Button v-if="linkedTail" variant="outline" size="tool" data-shape-continue-log :disabled="busy || !linkedTail" @click="continueLog(detail)"
                        title="从链尾最新日志接着写一条普通接力日志（不会再开 DSH 会话）">续写下一轮日志</Button>
                <Button variant="outline" size="tool" data-shape-link-open :disabled="busy" @click="openLinkPicker(detail)">挂到已有项目</Button>
                <Button variant="outline" size="tool" data-shape-new-project :disabled="busy" @click="newProject(detail)">新建项目…</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <Button variant="ghost" size="tool" data-shape-mark-dispatched :disabled="busy"
                        title="外部已经在跑了：只把状态标成已派单（不派单、不建日志）" @click="markDispatched(detail)">标为已派单</Button>
                <span class="sh-action-hint">派给 DSH 开工：开一个 DSH 开工会话；复制提示词：给别的 AI 用（保底，只复制不派单）。不挂项目也能派（走 DSH 默认工作区）；也可以不派单，直接点“验收这份筹划”。</span>
              </template>
              <template v-else-if="detail.status === 'project'">
                <Button variant="primary" size="tool" cost data-shape-work :disabled="busy" @click="work(detail)">{{ busy ? '正在开…' : '派给 DSH 开工' }}</Button>
                <Button variant="outline" size="tool" data-shape-copy-prompt :disabled="busy" @click="copyPrompt(detail)">复制提示词</Button>
                <Button variant="success" size="tool" data-shape-accept :disabled="busy" @click="accept(detail)">验收这份筹划</Button>
                <Button v-if="linkedTail" variant="outline" size="tool" data-shape-continue-log :disabled="busy || !linkedTail" @click="continueLog(detail)"
                        title="从链尾最新日志接着写一条普通接力日志（不会再开 DSH 会话）">续写下一轮日志</Button>
                <Button variant="outline" size="tool" data-shape-link-open :disabled="busy" @click="openLinkPicker(detail)">改挂项目</Button>
                <Button variant="outline" size="tool" data-shape-link-none-detail :disabled="busy" @click="clearProject(detail)">挂空</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <Button variant="ghost" size="tool" data-shape-mark-dispatched :disabled="busy"
                        title="外部已经在跑了：只把状态标成已派单（不派单、不建日志）" @click="markDispatched(detail)">标为已派单</Button>
                <span class="sh-action-hint">已立项：{{ projectLabel(detail.project) }}。派给 DSH 开工：开一个 DSH 开工会话；复制提示词：给别的 AI 用（保底，只复制不派单）。外部已经在跑就点“标为已派单”对齐状态（不派单、不建日志）；也可以不派单，直接点“验收这份筹划”。</span>
              </template>
              <template v-else-if="detail.status === 'dispatched'">
                <span class="sh-done-line" data-shape-dispatched>{{ dispatchDoneText }}</span>
                <Button variant="primary" size="tool" cost data-shape-continue-work :disabled="busy" @click="work(detail)">{{ busy ? '正在开…' : '派给 DSH 开工' }}</Button>
                <Button variant="outline" size="tool" data-shape-copy-prompt :disabled="busy" @click="copyPrompt(detail)">复制提示词</Button>
                <Button v-if="linkedTail" variant="outline" size="tool" data-shape-continue-log :disabled="busy || !linkedTail" @click="continueLog(detail)"
                        title="从链尾最新日志接着写一条普通接力日志（不会再开 DSH 会话）">续写下一轮日志</Button>
                <Button variant="success" size="tool" data-shape-accept :disabled="busy" @click="accept(detail)">验收这份筹划</Button>
                <Button variant="outline" size="tool" data-shape-link-open :disabled="busy" @click="openLinkPicker(detail)">改挂项目</Button>
                <Button variant="outline" size="tool" data-shape-link-none-detail :disabled="busy" @click="clearProject(detail)">挂空</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">继续 DSH 就点“派给 DSH 开工”（自动接上一轮日志的下一步）；给别的 AI 用“复制提示词”。上下文不够可在当前日志后“续写下一轮日志”。做完点“验收这份筹划”。</span>
              </template>
              <template v-else-if="detail.status === 'accepted'">
                <span class="sh-done-line" data-shape-accepted>已验收{{ detail.acceptedAt ? ' · ' + when(detail.acceptedAt) : '' }}</span>
                <Button variant="outline" size="tool" data-shape-reopen-accept :disabled="busy" @click="reopenAccept(detail)">撤回验收</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">这份筹划已验收、到此终结。要接着做就先撤回验收，再继续派单接力。</span>
              </template>
              <template v-else-if="detail.status === 'rejected'">
                <span class="sh-done-line" data-shape-rejected>已判否 · 关张{{ detail.rejectedAt ? ' · ' + when(detail.rejectedAt) : '' }}</span>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">这份筹划已判否、整条链关张：不再派单、不再接后继。链上日志原样保留，状态由你自己处理。</span>
              </template>
              <label
                v-if="detail.status === 'signed' || detail.status === 'project' || detail.status === 'dispatched'"
                class="sh-relay-full"
                title="默认只带上一轮日志的“下一步”；勾上才把上一轮全文一起发"
              >
                <input v-model="relayFull" type="checkbox" data-shape-relay-full />
                <span>接力时附上一轮全文（默认关）</span>
              </label>
              <Button
                v-if="detail.status !== 'accepted' && detail.status !== 'rejected'"
                variant="ghost"
                size="tool"
                data-shape-reject
                :disabled="busy"
                style="color: var(--ui-destructive)"
                title="判否后整条筹划链关张：不再派单、不再接后继；日志原样保留"
                @click="denyShape(detail)"
              >判否这份筹划</Button>
              <Button
                variant="ghost"
                size="tool"
                data-shape-revoke
                :disabled="busy"
                style="margin-left: auto; color: var(--ui-destructive)"
                title="把这份筹划从列表里撤掉（记录保留在本机 .cancelled，可手动找回）"
                @click="revoke(detail)"
              >撤销这份筹划</Button>
            </div>
            <p v-if="progressLine" class="sh-progress" data-shape-progress>{{ progressLine }}</p>
          </header>

          <section v-if="briefText" class="sh-brief" data-shape-brief aria-label="开工简报">
            <h4 class="sh-block-title">开工简报</h4>
            <p v-if="!detail.brief" class="sh-muted" data-shape-brief-legacy>旧版筹划没有单独写简报；派单时按签收稿摘录如下。</p>
            <p class="sh-brief-text">{{ briefText }}</p>
          </section>

          <!-- 2026-12-26：关联日志 = 整条接力链（派单自动徽章日志 + 日志页/筹划页续写的普通日志），老→新 -->
          <section
            v-if="linkedLogs.length || detail.status === 'signed' || detail.status === 'project' || detail.status === 'dispatched' || detail.status === 'accepted' || detail.status === 'rejected'"
            class="sh-logs"
            data-shape-logs
            aria-label="关联日志"
          >
            <div class="sh-logs-head">
              <h4 class="sh-block-title">关联日志</h4>
              <span class="sh-logs-count" data-shape-logs-count>{{ linkedLogs.length }} 条</span>
              <span v-if="linkedLogs.length" class="sh-logs-done">{{ linkedLogsDone }} / {{ linkedLogs.length }} 已完成或已归档</span>
              <Button
                v-if="canAdoptLogs"
                variant="outline"
                size="sm"
                data-shape-adopt-open
                :disabled="busy"
                title="指定一条在跑链的当前尾节点，给它盖这份筹划的徽章：只从它往后算，不回看上游"
                @click="openAdoptPicker(detail)"
              >接管在跑日志…</Button>
            </div>
            <p v-if="!linkedLogs.length" class="sh-muted" data-shape-logs-empty>
              还没有关联日志 —— 设置 › 通用 › 日志里的“筹划派单自动生成日志”可能关掉了，或这一单来自旧版本。
            </p>
            <ul v-else class="sh-logs-list">
              <li v-for="l in linkedLogs" :key="l.id" class="sh-log-row" :data-shape-log="l.id">
                <span class="sh-log-status" :class="'is-' + String(l.status || '')">{{ linkedLogStatusText(l) }}</span>
                <span class="sh-log-title">{{ l.title || '(无标题)' }}</span>
                <span class="sh-log-id" :title="l.id">{{ l.id }}</span>
                <span class="sh-log-date">{{ when(l.created) }}</span>
              </li>
            </ul>
            <p class="sh-action-hint">
              日志完成不会自动验收筹划；验收请点“验收这份筹划”。没做完可在链尾续写日志，或用上面的派单按钮继续接力；新日志都会接在最新一条后面。
              在跑老链可在“接管在跑日志”里选它的当前尾节点，只从那一节点往后算。
            </p>
          </section>

          <section v-if="detail.sheet" class="sh-sheet" aria-label="一眼全">
            <h4 class="sh-block-title">一眼全</h4>
            <p v-if="sheetFlow" class="sh-flow">{{ sheetFlow }}</p>
            <div v-if="scopeRows.length" class="sh-table-wrap">
              <table class="sh-table">
                <thead>
                  <tr><th scope="col">项</th><th scope="col">做</th><th scope="col">不做</th><th scope="col">留后</th><th scope="col">为什么</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(x, i) in scopeRows" :key="'s' + i">
                    <th scope="row">{{ x.item }}</th>
                    <td>{{ x.do || '—' }}</td>
                    <td>{{ x.dont || '—' }}</td>
                    <td>{{ x.later || '—' }}</td>
                    <td>{{ x.why || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="decisionRows.length" class="sh-table-wrap">
              <table class="sh-table">
                <thead>
                  <tr><th scope="col">问题</th><th scope="col">选了什么</th><th scope="col">否了什么</th><th scope="col">为什么</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(x, i) in decisionRows" :key="'d' + i">
                    <th scope="row">{{ x.question }}</th>
                    <td>{{ x.chosen || '—' }}</td>
                    <td>{{ x.rejected || '—' }}</td>
                    <td>{{ x.why || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="!sheetFlow && !scopeRows.length && !decisionRows.length" class="sh-muted">这张表还是空的。</p>
          </section>

          <section v-if="detail.doc" class="sh-doc" aria-label="说明">
            <h4 class="sh-block-title">说明</h4>
            <article v-for="sec in docSections" :key="sec.title" class="sh-sec">
              <h5>{{ sec.title }}</h5>
              <p v-if="sec.body">{{ sec.body }}</p>
              <p v-else class="sh-muted">这节还没写。</p>
              <!-- 2026-12-30（卡 1229 筹划验收加机检 · B）：验收标准拆成机检判据 + 人检条目；旧记录回退原文。 -->
              <template v-if="sec.title === '验收标准'">
                <div v-if="detailAcceptanceChecks.length" class="sh-ac-doc-list" data-shape-acceptance-check-list>
                  <b>机检判据 {{ detailAcceptanceChecks.length }} 条（cmd / str / num / file）</b>
                  <ul><li v-for="(x, i) in detailAcceptanceChecks" :key="'dck' + i">{{ x }}</li></ul>
                </div>
                <div v-if="detailAcceptanceHuman.length" class="sh-ac-doc-list" data-shape-acceptance-human-list>
                  <b>人检条目 {{ detailAcceptanceHuman.length }} 条</b>
                  <ul><li v-for="(x, i) in detailAcceptanceHuman" :key="'dhm' + i">{{ x }}</li></ul>
                </div>
                <p class="sh-ac-hint" data-shape-acceptance-hint>
                  <template v-if="detailAcceptanceChecks.length">机检判据 {{ detailAcceptanceChecks.length }} 条 —— 点“验收这份筹划”时可先跑判据。</template>
                  <template v-else>没有机检判据 —— 验收只能靠人（不假绿）。</template>
                </p>
              </template>
            </article>
          </section>

          <section v-if="detail.doc || openItems.length" class="sh-open" aria-label="还没定的">
            <h4 class="sh-block-title">还没定的</h4>
            <ul v-if="openItems.length" class="sh-open-list">
              <li v-for="(x, i) in openItems" :key="'o' + i">{{ x }}</li>
            </ul>
            <p v-else class="sh-muted">没有未定项。</p>
          </section>

          <section v-if="rejectedItems.length" class="sh-rej" aria-label="被否掉的选项">
            <h4 class="sh-block-title">已经否掉的（不再重复摆）</h4>
            <ul class="sh-rej-list">
              <li v-for="x in rejectedItems" :key="x.key + (x.roundId || '')">
                <span class="sh-rej-title">{{ x.title || x.key }}</span>
                <span v-if="x.reason" class="sh-rej-reason">{{ x.reason }}</span>
              </li>
            </ul>
          </section>
        </template>
        <div v-else class="sh-empty">
          <p class="sh-empty-copy">正在读这条筹划…</p>
        </div>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="linkPickOpen" class="overlay" @mousedown.self="closeLinkPicker">
        <div
          id="shape-link-modal"
          class="sh-link-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shape-link-title"
          data-shape-link-modal
          @keydown.esc.stop.prevent="closeLinkPicker"
        >
          <h3 id="shape-link-title" class="sh-link-title">挂到已有项目</h3>
          <p class="sh-link-lead">
            这份筹划已经签收。点一行选中，再点下面的“挂到这个项目”，挂上后就能派 DSH 开工；不用再为它新建一个项目。
            不挂项目也能派单（走 DSH 默认工作区）。
          </p>
          <input
            v-model="linkQuery"
            class="sh-link-search"
            type="search"
            autocomplete="off"
            placeholder="搜项目名 / ID / 仓库路径…"
            aria-label="搜项目"
            autofocus
            data-shape-link-search
          />
          <div class="sh-link-list" role="listbox" aria-label="已登记项目">
            <button
              v-for="p in linkProjects"
              :key="p.id"
              type="button"
              class="sh-link-row"
              :class="{ on: linkPickId === p.id }"
              role="option"
              :aria-selected="linkPickId === p.id"
              :disabled="linkBusy"
              :data-shape-link-project="p.id"
              @click="pickLinkProject(p)"
            >
              <span class="sh-link-row-top">
                <span class="sh-link-row-name">{{ p.name }}</span>
                <span class="sh-link-row-id">{{ p.id }}</span>
              </span>
              <span class="sh-link-row-repo">{{ p.repo || '仓库路径未登记' }}</span>
            </button>
          </div>
          <p v-if="!linkProjects.length" class="sh-link-empty">
            {{ (ctl.projects || []).length ? '没有匹配的项目，换个词试试。' : '还没有登记过项目，先点下面的“新建项目…”。' }}
          </p>
          <div class="acts">
            <Button variant="ghost" size="tool" class="ghost" :disabled="linkBusy" @click="closeLinkPicker">取消</Button>
            <Button variant="ghost" size="tool" class="ghost" :disabled="linkBusy" @click="newFromLinkPicker">新建项目…</Button>
            <Button variant="ghost" size="tool" class="ghost" :disabled="linkBusy" data-shape-link-none @click="clearLinkProject">不挂项目</Button>
            <Button
              variant="primary" size="tool"
              type="button"
              class="pri"
              :disabled="linkBusy || !linkPickVisible"
              data-shape-link-confirm
              @click="confirmLinkProject"
            >{{ linkBusy ? '正在挂…' : '挂到这个项目' }}</Button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 2026-12-27（问卷 1227 S1=C / S2=C）：签收 / 验收前列出要一起收口的关联日志，逐条勾选 -->
    <Teleport to="body">
      <div v-if="closeMode" class="overlay" @mousedown.self="closeCloseDialog">
        <div
          class="sh-link-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shape-close-title"
          data-shape-close-modal
          @keydown.esc.stop.prevent="closeCloseDialog"
        >
          <h3 id="shape-close-title" class="sh-link-title">{{ closeTitle }}</h3>
          <p class="sh-link-lead">{{ closeLead }}</p>
          <div v-if="closeLogs.length" class="sh-link-list" data-shape-close-logs>
            <label
              v-for="l in closeLogs"
              :key="l.id"
              class="sh-link-row"
              style="flex-direction: row; align-items: flex-start; gap: 10px; cursor: pointer"
            >
              <input
                v-model="closePick[l.id]"
                type="checkbox"
                :data-shape-close-pick="l.id"
                style="margin-top: 4px"
              />
              <span style="display: flex; flex-direction: column; gap: 2px; min-width: 0">
                <span style="color: var(--ink); font-size: 14px; font-weight: 600; line-height: 1.5">{{ l.title || '(无标题)' }}</span>
                <span style="color: var(--muted); font-size: 12px; line-height: 1.5">{{ l.id }} · {{ linkedLogStatusText(l) }}</span>
              </span>
            </label>
          </div>
          <p v-else class="sh-muted" data-shape-close-empty>没有需要一起收口的关联日志。</p>
          <!-- 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：只认四类机检判据（cmd/str/num/file）。
               0 条 → 明说“只能靠人”；≥1 条 → 点“先跑判据”才真跑（显式动作），N/M + 逐条结果。 -->
          <div v-if="closeMode === 'accept'" class="sh-acceptance-checks" data-shape-acceptance-checks>
            <div class="sh-ac-head">
              <b>机检判据</b>
              <span v-if="!closeAcceptanceCriteria.length" class="sh-muted" data-shape-acceptance-none>
                这份筹划没有机检判据，验收只能靠人（不假绿）。
              </span>
              <span v-else data-shape-acceptance-count>发现 {{ closeAcceptanceCriteria.length }} 条（cmd / str / num / file）</span>
            </div>
            <template v-if="closeAcceptanceCriteria.length">
              <div class="sh-ac-run-row">
                <Button variant="outline" size="tool" data-shape-acceptance-run
                  :disabled="closeCheckBusy" @click="runCloseAcceptanceChecks">
                  {{ closeCheckBusy ? '正在跑判据…' : '先跑判据' }}
                </Button>
                <span v-if="closeCheckSummary" class="sh-ac-summary" data-shape-acceptance-summary>{{ closeCheckSummary }}</span>
                <span v-if="closeCheckError" class="sh-ac-err" data-shape-acceptance-error>{{ closeCheckError }}</span>
              </div>
              <ul v-if="closeCheckResults.length" class="sh-ac-list" data-shape-acceptance-results>
                <li v-for="(x, i) in closeCheckResults" :key="'shac' + i" class="sh-ac-item"
                  :class="'is-' + x.state" :data-shape-acceptance-result="x.state">
                  <span class="sh-ac-state">{{ checkStateLabel(x.state) }}</span>
                  <span class="sh-ac-detail">{{ x.detail }}</span>
                  <code class="sh-ac-raw">{{ x.raw }}</code>
                </li>
              </ul>
              <p v-else class="sh-muted" data-shape-acceptance-tip>
                点“先跑判据”才会真跑这 {{ closeAcceptanceCriteria.length }} 条；判据没全过也可以由你决定好坏。
              </p>
            </template>
          </div>
          <div class="acts">
            <Button variant="ghost" size="tool" class="ghost" :disabled="closeBusy" data-shape-close-cancel @click="closeCloseDialog">取消</Button>
            <Button variant="primary" size="tool" type="button" class="pri" :disabled="closeBusy" data-shape-close-ok @click="confirmClose">{{ closeOkText }}</Button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 2026-12-27：在跑老链接管 —— 选当前尾节点盖本筹划徽章，只往后算 -->
    <Teleport to="body">
      <div v-if="adoptOpen" class="overlay" @mousedown.self="closeAdoptPicker">
        <div
          id="shape-adopt-modal"
          class="sh-link-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shape-adopt-title"
          data-shape-adopt-modal
          @keydown.esc.stop.prevent="closeAdoptPicker"
        >
          <h3 id="shape-adopt-title" class="sh-link-title">接管在跑日志</h3>
          <p class="sh-link-lead">
            选一条在跑链的当前尾节点（后面没有续写的日志），给它盖上这份筹划的徽章。
            只从这条日志往后算，它上游的日志不会跟进来；日志状态不改。
          </p>
          <input
            v-model="adoptQuery"
            class="sh-link-search"
            type="search"
            autocomplete="off"
            placeholder="搜日志标题 / ID / 项目…"
            aria-label="搜可接管的日志"
            data-shape-adopt-search
          />
          <p v-if="adoptLoading" class="sh-muted" data-shape-adopt-loading>正在读日志…</p>
          <p v-else-if="adoptError" class="sh-error" role="alert" data-shape-adopt-error>{{ adoptError }}</p>
          <div v-else class="sh-link-list" role="listbox" aria-label="可接管的链尾日志">
            <button
              v-for="l in adoptCandidates"
              :key="l.id"
              type="button"
              class="sh-link-row"
              :class="{ on: adoptPickId === l.id }"
              role="option"
              :aria-selected="adoptPickId === l.id"
              :disabled="adoptBusy"
              :data-shape-adopt-log="l.id"
              @click="pickAdoptLog(l)"
            >
              <span class="sh-link-row-top">
                <span class="sh-link-row-name">{{ l.title || '(无标题)' }}</span>
                <span class="sh-link-row-id">{{ adoptLogStatusText(l) }}</span>
              </span>
              <span class="sh-link-row-repo">{{ l.id }} · {{ l.project ? projectLabel(l.project) : '未挂项目' }} · {{ when(l.created) }}</span>
            </button>
          </div>
          <p v-if="!adoptLoading && !adoptError && !adoptCandidates.length" class="sh-link-empty" data-shape-adopt-empty>
            没有可接管的链尾日志：要么都带了筹划徽章，要么后面还有续写。
          </p>
          <div class="acts">
            <Button variant="ghost" size="tool" class="ghost" :disabled="adoptBusy" data-shape-adopt-cancel @click="closeAdoptPicker">取消</Button>
            <Button
              variant="primary" size="tool"
              type="button"
              class="pri"
              :disabled="adoptBusy || !adoptPickVisible"
              data-shape-adopt-confirm
              @click="confirmAdoptLog"
            >{{ adoptBusy ? '正在接管…' : '接管这条日志' }}</Button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ArrowRight } from 'lucide-vue-next'
import Button from '../components/ui/Button.vue'
import { projectLabel } from '../composables/useProjectNames'
import { askConfirm } from '../appConfirm'
import {
  clearShapeDraft,
  initShapeDraft,
  registerShapeDraft,
  saveShapeDraft,
  shapeDraft,
} from '../composables/shapeDraft'
import { formatDateTime } from '../../shared/time'
import {
  SHAPE_DOC_SECTIONS,
  SHAPE_STATUSES,
  shapeBriefForWork,
  shapeDocCheckLines,
  shapeDocHumanLines,
  shapePaused,
  shapeStatusLabel,
  type ShapeRecord,
  type ShapeSummary,
} from '../../shared/shapePlanning'
import {
  filterShapeSummaries,
  isActiveShapeFilter,
  shapeProjectOptions,
  type ShapeSortKey,
} from '../../shared/shapeFilters'

const props = defineProps<{ ctl: any; projects?: Array<{ id: string; name?: string }>; focusShape?: { id: string; n: number } | null }>()
const ctl = props.ctl

const list = ref<ShapeSummary[]>([])
const selectedId = ref('')
const detail = ref<ShapeRecord | null>(null)
/** 2026-12-29：发起筹划时可预选项目（也可不选；空串 = 不挂项目）。 */
const createProject = ref('')
/** 2026-12-26：侧栏筛选 / 查找 / 排序（只影响列表，不改记录） */
const query = ref('')
const statusFilter = ref('')
const projectFilter = ref('')
const sortBy = ref<ShapeSortKey>('updated-desc')
/** 关联日志（由展现 fetch；按创建时间老→新，接力链顺序） */
const linkedLogs = ref<any[]>([])
const draft = computed({
  get: () => shapeDraft.text,
  set: (v: string) => { shapeDraft.text = String(v ?? '') },
})
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const listError = ref('')
const detailError = ref('')
const notice = ref('')
let timer: ReturnType<typeof setInterval> | null = null
let pollBusy = false
let listKey = ''
let detailLoadedId = ''
let detailKey = ''
let linkedLogsKey = ''
const linkPickOpen = ref(false)
const linkRec = ref<ShapeRecord | null>(null)
const linkPickId = ref('')
const linkQuery = ref('')
const linkBusy = ref(false)
/** 2026-12-27（问卷 1227 S1=C / S2=C）：签收 / 验收前逐条勾选要一起收口的日志 */
const closeMode = ref<'' | 'sign' | 'accept'>('')
const closeRec = ref<ShapeRecord | null>(null)
const closeLogs = ref<any[]>([])
const closePick = ref<Record<string, boolean>>({})
const closeBusy = ref(false)
/** 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：验收确认里的机检判据结果（点“先跑判据”才有） */
const closeCheckBusy = ref(false)
const closeCheckResults = ref<any[]>([])
const closeCheckSummary = ref('')
const closeCheckError = ref('')
/** 2026-12-27：接力时是否附上一轮全文（默认关；默认只带上一轮“下一步”≤500 字） */
const relayFull = ref(false)
/** 2026-12-27：在跑老链接管（选一条当前尾节点盖本筹划徽章） */
const adoptOpen = ref(false)
const adoptRec = ref<ShapeRecord | null>(null)
const adoptAll = ref<any[]>([])
const adoptQuery = ref('')
const adoptPickId = ref('')
const adoptBusy = ref(false)
const adoptLoading = ref(false)
const adoptError = ref('')
let draftSaveTimer: ReturnType<typeof setTimeout> | null = null

const savedLine = computed(() => {
  if (!shapeDraft.savedAt) return '草稿还没保存 —— 停手约 0.5 秒后自动存到本机。'
  try {
    return `草稿已自动保存于 ${formatDateTime(new Date(shapeDraft.savedAt).toISOString())}（多个窗口同时写时以最后写入者为准）`
  } catch {
    return '草稿已自动保存（多个窗口同时写时以最后写入者为准）'
  }
})

function api(): any {
  return (window as any).tegula
}

function when(iso: unknown): string {
  const s = String(iso || '')
  if (!s) return ''
  try {
    if (typeof ctl?.relativeTime === 'function') {
      const r = ctl.relativeTime(s)
      if (r) return String(r)
    }
  } catch { /* 时间显示失败就用原文 */ }
  return s.slice(0, 16).replace('T', ' ')
}

function statusLabel(s: unknown): string {
  return shapeStatusLabel(s)
}

// ── 2026-12-26：列表筛选 / 查找 / 排序 ─────────────────────────────────
const currentFilter = computed(() => ({
  query: query.value,
  status: statusFilter.value,
  project: projectFilter.value,
  sort: sortBy.value,
}))
const filteredList = computed(() => filterShapeSummaries(list.value, currentFilter.value, { labelOf: projectLabel }))
const projectOptions = computed(() => shapeProjectOptions(list.value, (id) => projectLabel(id)))
const activeFilter = computed(() => isActiveShapeFilter(currentFilter.value))
const resultCountText = computed(() => activeFilter.value
  ? `${filteredList.value.length} / ${list.value.length}`
  : String(list.value.length))

function clearFilters(): void {
  query.value = ''
  statusFilter.value = ''
  projectFilter.value = ''
  sortBy.value = 'updated-desc'
}

function notify(msg: string, kind: 'success' | 'error' | 'info' = 'info'): void {
  if (typeof ctl?.showToast === 'function') ctl.showToast(msg, kind)
  else if (kind === 'error') error.value = msg
  else notice.value = msg
}

const docSections = computed(() => {
  const d = detail.value?.doc
  return SHAPE_DOC_SECTIONS.map((s) => ({
    title: s.title,
    body: String((d && (d as any)[s.key]) || '').trim(),
  }))
})
const sheetFlow = computed(() => String(detail.value?.sheet?.flow || '').trim())
const scopeRows = computed(() => {
  const rows = detail.value?.sheet?.scope
  return Array.isArray(rows) ? rows : []
})
const decisionRows = computed(() => {
  const rows = detail.value?.sheet?.decisions
  return Array.isArray(rows) ? rows : []
})
const openItems = computed(() => Array.isArray(detail.value?.open) ? detail.value!.open : [])
const rejectedItems = computed(() => Array.isArray(detail.value?.rejected) ? detail.value!.rejected : [])
const briefText = computed(() => shapeBriefForWork(detail.value))
const canAdoptLogs = computed(() => {
  const st = String(detail.value?.status || '')
  return st === 'signed' || st === 'project' || st === 'dispatched'
})
const progressLine = computed(() => {
  const d = detail.value
  if (!d) return ''
  const rounds = Array.isArray(d.rounds) ? d.rounds : []
  const answered = rounds.filter((r) => r.answer && r.answer.kind).length
  const rejected = Array.isArray(d.rejected) ? d.rejected.length : 0
  if (d.status === 'talking' && shapePaused(d)) {
    const tail = (answered || rejected) ? `DSH 已经问了 ${answered} 问；你否掉了 ${rejected} 个选项。` : ''
    return '已在 DSH 面板暂停；点“继续对话”接着谈（记录都在）。' + tail
  }
  if (d.status === 'talking' && (answered || rejected)) {
    return `DSH 已经问了 ${answered} 问；你否掉了 ${rejected} 个选项。`
  }
  if (d.status === 'draft') return '还没发起对话。'
  if (d.status === 'ready') return '说明和表已经写好，等你签收。'
  if (d.status === 'signed') return '已签收。下一步：不挂项目也能直接派单（走 DSH 默认工作区），或挂到已有 / 新建项目；也可以不派单，直接验收这份筹划。'
  if (d.status === 'project') return '已立项。派给 DSH 开工 / 复制提示词 / 验收都在下面；方寸不知道外面的派单，外部已经在跑可点“标为已派单”。'
  if (d.status === 'dispatched') return ''
  if (d.status === 'accepted') return ''
  if (d.status === 'rejected') return '已判否，整条筹划链关张：不再派单、不再接后继；链上日志原样保留。'
  return ''
})

const linkedLogsDone = computed(() => linkedLogs.value.filter((l) => l && (l.status === 'completed' || l.status === 'archived')).length)
const linkedLogsIncomplete = computed(() => linkedLogs.value.filter((l) => l && l.status !== 'completed' && l.status !== 'archived'))
/** 链尾 = logsForShape 按 created 从老到新返回的最后一条；徽章日志与普通日志一视同仁 */
const linkedTail = computed<any>(() => linkedLogs.value.length ? linkedLogs.value[linkedLogs.value.length - 1] : null)
/**
 * 2026-12-27（用户当场抓获：派给其他 AI 仍显示派给 DSH）：
 * 最近一次派单的执行方。新记录读 dispatchAgent；旧记录缺字段，从链尾往回找日志的 agentName。
 */
const dispatchAgent = computed<'DSH' | '其他 AI' | ''>(() => {
  const explicit = String((detail.value as any)?.dispatchAgent || '').trim()
  if (explicit === 'DSH' || explicit === '其他 AI') return explicit
  for (let i = linkedLogs.value.length - 1; i >= 0; i--) {
    const a = String(linkedLogs.value[i]?.agentName || '').trim()
    if (a === 'DSH' || a === '其他 AI') return a
  }
  return ''
})
const dispatchDoneText = computed(() => {
  const a = dispatchAgent.value
  return a ? `已派单 · 上次记录：${a} 开工` : '已派单 · 执行方方寸没记'
})

/**
 * 2026-12-27：可接管的链尾日志。
 * 与主进程 adoptShapeLog 同口径：没有任何筹划徽章能沿 continues_from 走到它（含继承），
 * 且自己后面没有续写；只列出“自由的当前链尾”。
 */
const adoptCandidates = computed(() => {
  const all = Array.isArray(adoptAll.value) ? adoptAll.value : []
  const children = new Map<string, any[]>()
  for (const l of all) {
    const cf = String(l?.continueFrom || '')
    if (!cf) continue
    const arr = children.get(cf) || []
    arr.push(l)
    children.set(cf, arr)
  }
  // 从所有筹划徽章出发做前向闭包：走到过的节点都已有归属（要么是徽章节点，要么是继承节点）
  const owner = new Map<string, string>()
  const queue: any[] = []
  for (const l of all) {
    const fs = String(l?.fromShape || '')
    if (!fs) continue
    owner.set(String(l.id), fs)
    queue.push(l)
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    const own = owner.get(String(cur.id)) || ''
    for (const child of children.get(String(cur.id)) || []) {
      const cid = String(child.id)
      if (owner.has(cid)) continue
      owner.set(cid, own)
      queue.push(child)
    }
  }
  const q = adoptQuery.value.trim().toLowerCase()
  return all
    .filter((l) => l && l.id
      && !owner.has(String(l.id))
      && !children.has(String(l.id)))
    .filter((l) => {
      if (!q) return true
      return [l.id, l.title, l.project, l.nextSteps].some((s) => String(s || '').toLowerCase().includes(q))
    })
    .slice()
    .sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')))
})
const adoptPickVisible = computed(() => adoptCandidates.value.some((l) => String(l.id) === adoptPickId.value))

function isShapeTalkLog(l: any): boolean {
  const title = String(l?.title || '')
  const content = String(l?.content || '')
  return title.startsWith('谈筹划：') || content.indexOf('由筹划页派给 DSH 开始对话。') >= 0
}

const closePickedLogs = computed(() => closeLogs.value.filter((l) => closePick.value[l.id] === true))
const closeTitle = computed(() => closeMode.value === 'sign'
  ? '签收前确认：要一起收口的“谈筹划”日志'
  : '验收前确认：要一起收口的关联日志')
const closeLead = computed(() => {
  if (closeMode.value === 'sign') {
    return closeLogs.value.length
      ? '签收会把这份筹划标为已签收，并把下面勾选的“谈筹划”日志一起完成。没勾的保持原状；说明和表保留。'
      : '这份筹划没有未完成的“谈筹划”日志。确认签收这份筹划？'
  }
  return closeLogs.value.length
    ? '验收会按说明里的验收标准把这份筹划标为已验收；下面列出还没完成的关联日志，勾选要一起完成的，没勾的保持原状。'
    : '这份筹划的关联日志都已完成或已归档。确定按说明里的验收标准通过吗？'
})
const closeOkText = computed(() => {
  if (closeBusy.value) return '正在处理…'
  const n = closePickedLogs.value.length
  if (closeMode.value === 'sign') return n ? `签收并完成 ${n} 条日志` : '签收这份筹划'
  return n ? `验收通过并完成 ${n} 条日志` : '验收通过'
})
/** 2026-12-30（卡 1229 筹划验收加机检 · B）：机检判据优先取 acceptanceChecks，旧记录回退解析 acceptance 原文（只解析，不跑）。 */
const detailAcceptanceChecks = computed(() => shapeDocCheckLines(detail.value?.doc))
const detailAcceptanceHuman = computed(() => shapeDocHumanLines(detail.value?.doc))
const closeAcceptanceCriteria = computed(() => shapeDocCheckLines(closeRec.value?.doc))

function resetCloseChecks(): void {
  closeCheckBusy.value = false
  closeCheckResults.value = []
  closeCheckSummary.value = ''
  closeCheckError.value = ''
}

function checkStateLabel(s: unknown): string {
  if (s === 'pass') return '通过'
  if (s === 'fail') return '未过'
  return '判不了'
}

/** 显式动作才跑判据：复用主进程 runCriteria（不新建执行器），只读、不替人验收。 */
async function runCloseAcceptanceChecks(): Promise<void> {
  const rec = closeRec.value
  if (!rec || closeCheckBusy.value) return
  closeCheckBusy.value = true
  closeCheckError.value = ''
  try {
    const fn = api()?.shapeCheckAcceptance
    if (typeof fn !== 'function') {
      closeCheckError.value = '这个版本的方寸还没有判据通道 —— 请更新后再试'
      return
    }
    const r: any = await fn({ id: rec.id })
    if (!r || r.ok === false) {
      closeCheckError.value = String(r?.error || '跑判据失败')
      return
    }
    const results = Array.isArray(r.results) ? r.results : []
    const total = Number.isFinite(Number(r.total)) ? Number(r.total) : results.length
    const passed = Number.isFinite(Number(r.passed)) ? Number(r.passed) : results.filter((x: any) => x.state === 'pass').length
    const failed = Number.isFinite(Number(r.failed)) ? Number(r.failed) : results.filter((x: any) => x.state === 'fail').length
    const unknown = Number.isFinite(Number(r.unknown)) ? Number(r.unknown) : results.filter((x: any) => x.state === 'unknown').length
    closeCheckResults.value = results
    closeCheckSummary.value = total
      ? `判据 ${passed} / ${total} 通过${failed ? `，${failed} 条未过` : ''}${unknown ? `，${unknown} 条判不了` : ''}`
      : '没有可跑的机检判据'
  } catch (e: any) {
    closeCheckError.value = '跑判据失败：' + String((e && e.message) || e)
  } finally {
    closeCheckBusy.value = false
  }
}

function openCloseDialog(mode: 'sign' | 'accept', rec: ShapeRecord, logs: any[]): void {
  closeMode.value = mode
  closeRec.value = rec
  closeLogs.value = logs.slice()
  closePick.value = Object.fromEntries(logs.map((l) => [String(l.id), true]))
  closeBusy.value = false
  resetCloseChecks()
}

function closeCloseDialog(): void {
  if (closeBusy.value) return
  closeMode.value = ''
  closeRec.value = null
  closeLogs.value = []
  closePick.value = {}
  resetCloseChecks()
}

function linkedLogStatusText(l: any): string {
  if (!l) return ''
  if (l.status === 'active') return l.running ? '进行中' : '待处理'
  if (l.status === 'completed') return '已完成'
  if (l.status === 'archived') return '已归档'
  return String(l.status || '')
}

function adoptLogStatusText(l: any): string {
  return linkedLogStatusText(l) || '链尾'
}

const linkProjects = computed(() => {
  const all = Array.isArray(ctl.projects) ? ctl.projects : []
  const q = linkQuery.value.trim().toLowerCase()
  const rows = all
    .filter((p: any) => p && p.id)
    .map((p: any) => ({
      id: String(p.id),
      name: String(p.name || p.id),
      repo: String(p.repo || '').trim(),
    }))
  if (!q) return rows
  return rows.filter((p: any) => [p.id, p.name, p.repo].some((s: string) => s.toLowerCase().includes(q)))
})

const linkPickVisible = computed(() => linkProjects.value.some((p: any) => p.id === linkPickId.value))

async function loadDetail(id = selectedId.value): Promise<void> {
  detailError.value = ''
  if (!id) {
    detail.value = null
    linkedLogs.value = []
    detailLoadedId = ''
    detailKey = ''
    linkedLogsKey = ''
    return
  }
  // 切到别的筹划时才清空旧关联日志；同一筹划的轮询绝不清空，否则列表每 2.5 秒闪一次。
  if (id !== detailLoadedId) {
    linkedLogs.value = []
    linkedLogsKey = ''
  }
  const a = api()
  if (typeof a?.shapeRead !== 'function') {
    detailError.value = '这个版本的方寸还没有筹划通道 —— 请更新后再试'
    detail.value = null
    detailLoadedId = ''
    detailKey = ''
    return
  }
  try {
    const r: any = await a.shapeRead(id)
    if (selectedId.value !== id) return
    if (r && r.ok === false) {
      detailError.value = String(r.error || '读不到这条筹划')
      return
    }
    if (!r || !r.exists || !r.record) {
      detail.value = null
      detailLoadedId = ''
      detailKey = ''
      linkedLogs.value = []
      linkedLogsKey = ''
      return
    }
    // 数据没变就不换引用：避免整页详情 / 表格每轮无意义重绘。
    const nextDetailKey = JSON.stringify(r.record)
    if (nextDetailKey !== detailKey) {
      detail.value = r.record as ShapeRecord
      detailKey = nextDetailKey
    }
    detailLoadedId = id
    const st = String((r.record as any).status || '')
    if (st && st !== 'draft' && typeof a.shapeLogs === 'function') {
      try {
        const lr: any = await a.shapeLogs(id)
        if (selectedId.value !== id) return
        const logs = lr && lr.ok !== false && Array.isArray(lr.logs) ? lr.logs : []
        const nextLogsKey = JSON.stringify(logs)
        if (nextLogsKey !== linkedLogsKey) {
          linkedLogs.value = logs
          linkedLogsKey = nextLogsKey
        }
      } catch { /* 读日志失败保留上一轮列表，不把列表闪成空 */ }
    } else {
      linkedLogs.value = []
      linkedLogsKey = ''
    }
  } catch (e: any) {
    if (selectedId.value !== id) return
    detailError.value = '读不到这条筹划：' + String((e && e.message) || e)
  }
}

async function refresh(initial = false): Promise<void> {
  const a = api()
  if (typeof a?.shapeList !== 'function') {
    listError.value = '这个版本的方寸还没有筹划通道 —— 请更新后再试'
    loading.value = false
    return
  }
  try {
    const r: any = await a.shapeList()
    if (r && r.ok === false) {
      listError.value = String(r.error || '读不到筹划列表')
      loading.value = false
      return
    }
    const nextList = Array.isArray(r?.records) ? (r.records as ShapeSummary[]) : []
    const nextListKey = JSON.stringify(nextList)
    if (nextListKey !== listKey) {
      list.value = nextList
      listKey = nextListKey
    }
    listError.value = ''
    const visible = filteredList.value
    if (!selectedId.value || !list.value.some((x) => x.id === selectedId.value)) {
      // 有筛选时落到第一条可见记录；没有匹配就保留现有详情（不因为筛选把详情清空）
      selectedId.value = visible[0]?.id || list.value[0]?.id || ''
    } else if (visible.length && !visible.some((x) => x.id === selectedId.value)) {
      selectedId.value = visible[0].id
    }
    await loadDetail()
  } catch (e: any) {
    listError.value = '读不到筹划列表：' + String((e && e.message) || e)
  } finally {
    loading.value = false
  }
}

async function select(id: string): Promise<void> {
  if (!id || id === selectedId.value) return
  selectedId.value = id
  error.value = ''
  notice.value = ''
  await loadDetail(id)
}

/** 当前选中的记录被筛掉 → 自动落到第一条可见记录（清空筛选不会切走选中的那条） */
watch(filteredList, (rows) => {
  if (!rows.length) return
  if (rows.some((r) => r.id === selectedId.value)) return
  selectedId.value = rows[0].id
  error.value = ''
  notice.value = ''
  void loadDetail(rows[0].id)
})

function flushDraftNow(): void {
  if (draftSaveTimer) { clearTimeout(draftSaveTimer); draftSaveTimer = null }
  const text = String(shapeDraft.text || '')
  if (!text.trim()) {
    saveShapeDraft('')
    shapeDraft.savedAt = 0
    return
  }
  saveShapeDraft(text)
  shapeDraft.savedAt = Date.now()
}

async function discardDraft(): Promise<void> {
  if (busy.value) return
  if (!String(shapeDraft.text || '').trim()) return
  const ok = await askConfirm({
    title: '丢弃筹划草稿',
    message: '这份还没发出的草稿会从本机清掉，找不回来。确定丢弃？',
    confirmText: '丢弃草稿',
    cancelText: '留着',
    tone: 'danger',
  })
  if (!ok) return
  clearShapeDraft()
  error.value = ''
  notice.value = '草稿已丢弃。'
}

async function startShape(): Promise<boolean> {
  const idea = draft.value.trim()
  if (!idea) { error.value = '先说一句你想做成什么样'; return false }
  if (busy.value) return false
  error.value = ''
  notice.value = ''
  const a = api()
  if (typeof a?.shapeStart !== 'function') {
    error.value = '这个版本的方寸还没有筹划通道 —— 请更新后再试'
    return false
  }
  busy.value = true
  shapeDraft.submitting = true
  try {
    const r: any = await a.shapeStart({ idea, project: String(createProject.value || '') })
    if (!r || r.ok === false) {
      error.value = String((r && r.error) || '没能开始筹划')
      return false
    }
    const rec = r.record as ShapeRecord
    // 提交成功才清草稿；失败（上面 return false）保留原样，回来还能接着写。
    clearShapeDraft()
    createProject.value = ''
    selectedId.value = String(rec?.id || '')
    await refresh(true)
    notice.value = '记录已经留在这里，正在让 DSH 开筹划会话…'
    const ok = await ctl.dispatchShape?.(rec)
    notice.value = ok
      ? '已交给 DSH —— 去 DSH 的会话里挑、否；想清楚后说“行了”，说明和表会出现在这里。'
      : '记录已经建好，但派单没发出去（可能取消了费用确认，或 DSH 派单总闸关着）。修好后点“开始对话”。'
    await refresh(false)
    return true
  } catch (e: any) {
    error.value = '没能开始筹划：' + String((e && e.message) || e)
    return false
  } finally {
    busy.value = false
    shapeDraft.submitting = false
  }
}

async function talk(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const ok = await ctl.dispatchShape?.(rec)
    notify(ok
      ? '已交给 DSH —— 去 DSH 的会话里挑、否；想清楚后说“行了”。'
      : '没发出去：可能取消了费用确认，或 DSH 派单总闸关着。修好后点“开始对话”。', ok ? 'success' : 'error')
    await refresh(false)
  } catch (e: any) {
    notify('没发出去：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function sign(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  if (rec.status !== 'ready') {
    notify('只有待签收的筹划可以签收', 'info')
    return
  }
  const talkLogs = linkedLogs.value.filter((l) => l && l.status === 'active' && isShapeTalkLog(l))
  openCloseDialog('sign', rec, talkLogs)
}

async function copyId(rec: ShapeRecord | null): Promise<void> {
  const id = String(rec?.id || '').trim()
  if (!id) return
  if (typeof ctl?.copyWithToast === 'function') {
    await ctl.copyWithToast(id, '已复制筹划 ID：' + id)
    return
  }
  try {
    await navigator.clipboard.writeText(id)
    notify('已复制筹划 ID：' + id, 'success')
  } catch {
    notify('复制筹划 ID 失败：当前版本没有剪贴板通道', 'error')
  }
}

/** 2026-12-27：待签收 → 退回重谈（ready → talking），说明和表先保留，回 DSH 接着说。 */
async function rejectSign(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  if (rec.status !== 'ready') {
    notify('只有待签收的筹划可以退回重谈', 'info')
    return
  }
  const yes = await askConfirm({
    title: '退回重谈',
    message: '把这份筹划退回 DSH 接着问？\n说明和一眼全的表先保留，重新出稿后还要再签收；记录不会丢。',
    confirmText: '退回重谈',
    cancelText: '再看看',
    tone: 'danger',
  })
  if (!yes) return
  busy.value = true
  try {
    const r: any = await api()?.shapeRejectSign?.(rec.id)
    if (!r || r.ok === false) {
      notify(String(r?.error || '退回重谈失败（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    notify('已退回重谈。点“继续对话”回 DSH 接着说；重新出稿后再签收。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('退回重谈失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

/** 2026-12-27：判否 / 关张（用户手动点；关张后不再派单、不再接后继；日志原样保留）。 */
async function denyShape(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  if (rec.status === 'rejected' || rec.status === 'accepted') return
  const yes = await askConfirm({
    title: '判否这份筹划（关张整条链）',
    message: `确定判否“${rec.title || rec.id}”？\n\n`
      + '判否后整条筹划链关张：不再派单、不再接后继；链上日志原样保留（不改状态、不删日志）。',
    confirmText: '判否并关张',
    cancelText: '再看看',
    tone: 'danger',
  })
  if (!yes) return
  busy.value = true
  try {
    const r: any = await api()?.shapeReject?.(rec.id)
    if (!r || r.ok === false) {
      notify(String(r?.error || '判否失败（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    notify('已判否，整条筹划链关张。日志原样保留，状态由你自行处理。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('判否失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

/** 2026-12-27：打开“接管在跑日志”选择框（读全部日志，前端先按与主进程相同的口径列候选）。 */
async function openAdoptPicker(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  adoptRec.value = rec
  adoptQuery.value = ''
  adoptPickId.value = ''
  adoptError.value = ''
  adoptAll.value = []
  adoptOpen.value = true
  adoptLoading.value = true
  try {
    const r: any = await api()?.logsList?.({})
    const rows = Array.isArray(r) ? r : (Array.isArray(r?.logs) ? r.logs : [])
    adoptAll.value = rows
  } catch (e: any) {
    adoptError.value = '读日志失败：' + String((e && e.message) || e)
  } finally {
    adoptLoading.value = false
  }
}

function closeAdoptPicker(): void {
  if (adoptBusy.value) return
  adoptOpen.value = false
  adoptRec.value = null
  adoptAll.value = []
  adoptQuery.value = ''
  adoptPickId.value = ''
  adoptError.value = ''
  adoptLoading.value = false
}

function pickAdoptLog(l: any): void {
  if (!l || adoptBusy.value) return
  adoptPickId.value = String(l.id || '')
}

async function confirmAdoptLog(): Promise<void> {
  const rec = adoptRec.value
  const logId = adoptPickId.value
  if (!rec || !logId || adoptBusy.value || !adoptPickVisible.value) return
  adoptBusy.value = true
  adoptError.value = ''
  try {
    const r: any = await api()?.shapeAdoptLog?.(rec.id, logId)
    if (!r || r.ok === false) {
      adoptError.value = String(r?.error || '接管失败（这个版本的方寸可能还不支持）')
      return
    }
    adoptBusy.value = false
    closeAdoptPicker()
    notify(`已接管日志 ${logId}：它和以后续写的日志归到这份筹划；上游日志不会跟进来。`, 'success')
    await refresh(false)
  } catch (e: any) {
    adoptError.value = '接管失败：' + String((e && e.message) || e)
  } finally {
    adoptBusy.value = false
  }
}

/** 2026-12-27：撤销整份筹划（二次确认；记录移到 .cancelled，不物理删除）。 */
async function revoke(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  const yes = await askConfirm({
    title: '撤销这份筹划',
    message: `确定撤销“${rec.title || rec.id}”？\n\n它会从筹划列表里消失；记录不删除，保留在 task-data/筹划/.cancelled/，需要时可以手动找回。`,
    confirmText: '撤销这份筹划',
    cancelText: '留着',
    tone: 'danger',
  })
  if (!yes) return
  busy.value = true
  try {
    const r: any = await api()?.shapeCancel?.(rec.id)
    if (!r || r.ok === false) {
      notify(String(r?.error || '撤销失败（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    notify('已撤销。记录保留在 task-data/筹划/.cancelled/，列表里不再显示。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('撤销失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

/**
 * 2026-12-25（问卷 S3/S4）：以筹划验收为准。
 * 日志里的“完成”不会走到这里（它只提示关联筹划待验收）；验收按钮只在筹划页。
 * 2026-12-28 用户纠偏：真实用户可能永不点“派给 DSH 开工” —— signed / project / dispatched 都能验收。
 */
async function accept(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  if (rec.status !== 'signed' && rec.status !== 'project' && rec.status !== 'dispatched') {
    notify('先签收这份筹划，再来验收', 'info')
    return
  }
  openCloseDialog('accept', rec, linkedLogsIncomplete.value.slice())
}

async function completePickedLogs(): Promise<{ ok: number; failed: number }> {
  const picked = closePickedLogs.value
  if (!picked.length) return { ok: 0, failed: 0 }
  const fn = api()?.logsComplete
  if (typeof fn !== 'function') return { ok: 0, failed: picked.length }
  let ok = 0
  let failed = 0
  for (const l of picked) {
    try {
      const r: any = await fn(l.id, null, '')
      if (r && r.ok === false) failed += 1
      else ok += 1
    } catch {
      failed += 1
    }
  }
  return { ok, failed }
}

/** 2026-12-27（问卷 1227 S1=C / S2=C）：确认后才改筹划状态，并按勾选逐条收口日志。 */
async function confirmClose(): Promise<void> {
  const rec = closeRec.value
  const mode = closeMode.value
  if (!rec || !mode || closeBusy.value) return
  closeBusy.value = true
  try {
    const fn = mode === 'sign' ? api()?.shapeSign : api()?.shapeAccept
    const r: any = await fn?.(rec.id)
    if (!r || r.ok === false) {
      notify(String(r?.error || (mode === 'sign' ? '签收失败' : '验收失败')) + '（这个版本的方寸可能还不支持）', 'error')
      return
    }
    const pickedCount = closePickedLogs.value.length
    const res = pickedCount ? await completePickedLogs() : { ok: 0, failed: 0 }
    if (mode === 'sign') {
      if (res.failed) {
        notify(`已签收，但有 ${res.failed} 条“谈筹划”日志没收口成功`, 'error')
      } else if (res.ok) {
        notify(`已签收，并完成 ${res.ok} 条“谈筹划”日志。下一步：不挂项目也能直接派单（走 DSH 默认工作区），或挂到已有 / 新建项目。`, 'success')
      } else {
        notify('已签收。下一步：不挂项目也能直接派单（走 DSH 默认工作区），或挂到已有 / 新建项目。', 'success')
      }
    } else {
      const left = closeLogs.value.length - pickedCount
      if (res.failed) {
        notify(`已验收，但有 ${res.failed} 条关联日志没收口成功`, 'error')
      } else if (res.ok) {
        notify(`已验收，并完成 ${res.ok} 条关联日志${left ? `；还有 ${left} 条按你的勾选保持原状` : ''}。`, 'success')
      } else {
        notify('已验收。未勾选的日志保持原状；要接着做可以先撤回验收。', 'success')
      }
    }
    closeMode.value = ''
    closeRec.value = null
    closeLogs.value = []
    closePick.value = {}
    await refresh(false)
  } catch (e: any) {
    notify((mode === 'sign' ? '签收失败：' : '验收失败：') + String((e && e.message) || e), 'error')
  } finally {
    closeBusy.value = false
  }
}

/** 撤回验收：accepted → 验收前的状态（误点 / 还要继续做时的后悔药）。 */
async function reopenAccept(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  const yes = await askConfirm({
    title: '撤回验收',
    message: '把这份筹划从“已验收”退回验收前的状态？之后可以继续派单接力，或重新验收。',
    confirmText: '撤回验收',
    cancelText: '不撤回',
  })
  if (!yes) return
  busy.value = true
  try {
    const r: any = await api()?.shapeReopenAccept?.(rec.id)
    if (!r || r.ok === false) {
      notify(String(r?.error || '撤回失败（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    notify('已撤回验收，回到验收前的状态。可以继续派单接力。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('撤回验收失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function openDoc(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const a = api()
    const r: any = await a?.shapeExport?.(rec.id)
    if (!r || r.ok === false) {
      notify('导出说明失败：' + ((r && r.error) || '未知原因'), 'error')
      return
    }
    try {
      if (typeof a.openFile === 'function') await a.openFile(r.path)
    } catch { /* 打开失败也不吞掉导出成功的消息 */ }
    notify('说明已生成：' + String(r.relPath || r.path || ''), 'success')
  } catch (e: any) {
    notify('导出说明失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

function newProject(rec: ShapeRecord | null): void {
  if (!rec) return
  if (typeof ctl?.openNewProjectFromShape !== 'function') {
    notify('这个版本还没有“从筹划新建项目”的入口', 'error')
    return
  }
  ctl.openNewProjectFromShape(rec)
}

function openLinkPicker(rec: ShapeRecord | null): void {
  if (!rec || busy.value) return
  linkRec.value = rec
  linkPickId.value = ''
  linkQuery.value = ''
  linkBusy.value = false
  linkPickOpen.value = true
}

function closeLinkPicker(): void {
  if (linkBusy.value) return
  linkPickOpen.value = false
  linkPickId.value = ''
  linkQuery.value = ''
}

function pickLinkProject(p: any): void {
  if (!p || linkBusy.value) return
  linkPickId.value = String(p.id || '')
}

async function confirmLinkProject(): Promise<void> {
  const rec = linkRec.value
  const pid = linkPickId.value
  if (!rec || !pid || linkBusy.value) return
  if (!linkPickVisible.value) return
  linkBusy.value = true
  try {
    const r: any = await api()?.shapeLinkProject?.(rec.id, pid)
    if (!r || r.ok === false) {
      notify(String((r && r.error) || '没挂上（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    const p = linkProjects.value.find((x: any) => x.id === pid)
    linkPickOpen.value = false
    linkPickId.value = ''
    linkQuery.value = ''
    linkRec.value = null
    notify('已挂到已有项目：' + String((p && p.name) || pid) + '。下一步可以派 DSH 开工。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('没挂上：' + String((e && e.message) || e), 'error')
  } finally {
    linkBusy.value = false
  }
}

function newFromLinkPicker(): void {
  if (linkBusy.value) return
  const rec = linkRec.value
  linkPickOpen.value = false
  linkPickId.value = ''
  linkQuery.value = ''
  if (rec) newProject(rec)
}

/** 2026-12-25（筹划 sh-20261223-20lqur）：挂到项目可清空；挂空后派单走 DSH 默认工作区。 */
async function clearProject(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const r: any = await api()?.shapeLinkProject?.(rec.id, '')
    if (!r || r.ok === false) {
      notify(String(r?.error || '没挂空（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    notify('已挂空。派单会走 DSH 默认工作区，用量记入“无项目”桶。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('挂空失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function clearLinkProject(): Promise<void> {
  if (linkBusy.value) return
  const rec = linkRec.value
  if (!rec) return
  linkBusy.value = true
  try {
    const r: any = await api()?.shapeLinkProject?.(rec.id, '')
    if (!r || r.ok === false) {
      notify(String(r?.error || '没挂空（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    linkPickOpen.value = false
    linkPickId.value = ''
    linkQuery.value = ''
    linkRec.value = null
    notify('已挂空。派单会走 DSH 默认工作区，用量记入“无项目”桶。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('挂空失败：' + String((e && e.message) || e), 'error')
  } finally {
    linkBusy.value = false
  }
}

/** 兜底开工（2026-12-23）：把说明全文 + 项目信息 + 技术规范内嵌成提示词，粘给任意 AI 都能开工 */
async function copyPrompt(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const r: any = await api()?.shapeWorkPrompt?.(rec.id, { includeFull: relayFull.value })
    if (!r || r.ok === false || !r.text) {
      notify(String(r?.error || '生成开工提示词失败（这个版本的方寸可能还没有这个口）'), 'error')
      return
    }
    const text = String(r.text)
    if (typeof ctl?.copyWithToast === 'function') {
      const ok = await ctl.copyWithToast(text, `已复制开工提示词（${text.length} 字），可直接粘给任意 AI`)
      if (!ok) notify('复制失败：剪贴板没写进去', 'error')
    } else {
      try {
        await navigator.clipboard.writeText(text)
        notify('已复制开工提示词，可直接粘给任意 AI', 'success')
      } catch {
        notify('复制失败：当前版本没有剪贴板通道', 'error')
      }
    }
  } catch (e: any) {
    notify('复制开工提示词失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

/**
 * 2026-12-29（用户纠偏）：方寸不可能知道外面所有 agent 会话 —— 给一个老实的手工对齐口：
 * 只把状态标成已派单，不派单、不建日志、不写 dispatchAgent。
 */
async function markDispatched(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  const st = String(rec.status || '')
  if (st !== 'signed' && st !== 'project') return
  const yes = await askConfirm({
    title: '标为已派单？',
    message: '只把这份筹划的状态标成“已派单”，不会派单、不会建日志、不会开 DSH 会话。\n外部会话已经跑起来的用它对齐状态。',
    confirmText: '只标状态',
    cancelText: '取消',
  })
  if (!yes) return
  busy.value = true
  try {
    const api: any = (window as any).tegula
    if (typeof api?.shapeMarkDispatched !== 'function') {
      notify('这个版本没有标记已派单的通道', 'error')
      return
    }
    const r: any = await api.shapeMarkDispatched(rec.id, '', '')
    if (!r || r.ok === false) {
      notify('没标上：' + String(r?.error || '未知原因'), 'error')
      return
    }
    notify('已标为已派单（没有派单、没有建日志）', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('标注失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function work(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const ok = await ctl.dispatchShapeWork?.(rec, { relayFull: relayFull.value })
    notify(ok
      ? '已派给 DSH 开工。回来的活会照这份说明里的验收标准验。'
      : '没发出去：可能取消了费用确认，或 DSH 派单总闸关着。', ok ? 'success' : 'error')
    await refresh(false)
  } catch (e: any) {
    notify('没发出去：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

/**
 * 直接续写下一轮普通日志（2026-12-26 定位）：
 * 复用日志页现成的接力对话框，源 = 当前日志链链尾；新建的是普通日志（不带徽章），
 * 只靠 continues_from 接在链尾后面，完成后自然会出现在本筹划的关联日志链里。
 */
function continueLog(rec: ShapeRecord | null): void {
  if (!rec || busy.value) return
  const tail = linkedTail.value
  if (!tail) {
    notify('还没有可接的日志 —— 先在日志页写一条或派 DSH 开工', 'info')
    return
  }
  if (typeof ctl?.openRelay !== 'function') {
    notify('这个版本还没有日志续写入口', 'error')
    return
  }
  ctl.openRelay(tail)
}

// ── 2026-12-25（筹划 sh-20261223-20lqur）：草稿先存后提醒 ─────────────────
initShapeDraft()
let unregisterDraft: (() => void) | null = null
watch(draft, (v) => {
  if (draftSaveTimer) clearTimeout(draftSaveTimer)
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null
    const text = String(v || '')
    if (!text.trim()) {
      saveShapeDraft('')
      shapeDraft.savedAt = 0
      return
    }
    saveShapeDraft(text)
    shapeDraft.savedAt = Date.now()
  }, 500)
})

function onShapeBeforeUnload(e: BeforeUnloadEvent): void {
  flushDraftNow()
  if (!String(shapeDraft.text || '').trim() || shapeDraft.submitting) return
  e.preventDefault()
  e.returnValue = ''
}
function onShapeVisibility(): void {
  if (typeof document !== 'undefined' && document.hidden) flushDraftNow()
}

onMounted(() => {
  unregisterDraft = registerShapeDraft({ flush: flushDraftNow, submit: startShape })
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', onShapeBeforeUnload)
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onShapeVisibility)
  if (props.focusShape?.id) selectedId.value = props.focusShape.id
  void refresh(true)
  timer = setInterval(() => {
    if (pollBusy || busy.value) return
    if (typeof document !== 'undefined' && document.hidden) return
    pollBusy = true
    void refresh(false).finally(() => { pollBusy = false })
  }, 2500)
})

watch(() => props.focusShape?.n, () => {
  const fid = props.focusShape?.id
  if (!fid) return
  selectedId.value = fid
  void loadDetail(fid)
})

onUnmounted(() => {
  flushDraftNow()
  // 再进来时从本机存储恢复（刷新/重启/切走再回来走同一条路）
  shapeDraft.ready = false
  if (draftSaveTimer) { clearTimeout(draftSaveTimer); draftSaveTimer = null }
  if (unregisterDraft) { unregisterDraft(); unregisterDraft = null }
  if (typeof window !== 'undefined') window.removeEventListener('beforeunload', onShapeBeforeUnload)
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onShapeVisibility)
  if (timer) clearInterval(timer)
})
</script>

<style scoped>
.sh-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px 0 32px;
  color: var(--ui-foreground);
}

.sh-hero {
  display: grid;
  grid-template-columns: minmax(0, 0.86fr) minmax(0, 1.14fr);
  gap: 24px;
  align-items: start;
  padding: 20px 20px 20px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
}

.sh-hero-copy {
  min-width: 0;
  padding: 4px 0;
}

.sh-title {
  margin: 4px 0 12px;
  color: var(--ui-foreground);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
}

.sh-lead {
  margin: 0 0 16px;
  max-width: 34em;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.75;
}

.sh-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sh-steps li {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.5;
}

.sh-steps b {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--tint);
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: 700;
}

.sh-composer {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 12px 16px;
  border: 1px solid var(--line-2);
  border-radius: 12px;
  background: var(--tint-3);
}

.sh-proj-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.sh-proj-label {
  font-size: 14px;
  font-weight: 500;
  color: var(--ui-muted-foreground);
}

.sh-proj {
  min-height: 32px;
  max-width: 100%;
  padding: 4px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font-size: 14px;
}

.sh-label {
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
}

.sh-idea {
  box-sizing: border-box;
  width: 100%;
  min-height: 108px;
  resize: vertical;
  padding: 12px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 14px;
  line-height: 1.75;
}

.sh-idea::placeholder {
  color: var(--ui-muted-foreground);
}

.sh-idea:hover:not(:disabled) {
  border-color: var(--accent-soft);
}

.sh-idea:focus-visible {
  outline: none;
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 2px var(--tint);
}

.sh-idea:disabled {
  opacity: 0.65;
}

.sh-composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.sh-hint {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.sh-error {
  margin: 0;
  color: var(--danger-text);
  font-size: 14px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.sh-notice {
  margin: 0;
  color: var(--accent);
  font-size: 14px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.sh-muted {
  margin: 0;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.sh-body {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

.sh-side {
  min-width: 0;
  padding: 16px 12px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
}

.sh-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 12px;
}

.sh-side-head h3 {
  margin: 0;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 700;
}

.sh-count {
  min-width: 24px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--tint);
  color: var(--accent);
  font-size: 12px;
  text-align: center;
}

.sh-filters {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 4px 10px;
}

.sh-filter-search,
.sh-filter {
  box-sizing: border-box;
  height: 30px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 14px;
}

.sh-filter-search {
  width: 100%;
  padding: 0 9px;
}

.sh-filter-search::placeholder {
  color: var(--ui-muted-foreground);
}

.sh-filter-search:focus-visible,
.sh-filter:focus-visible {
  outline: none;
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 2px var(--tint);
}

.sh-filter-search:hover,
.sh-filter:hover {
  border-color: var(--accent-soft);
}

.sh-filter-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.sh-filter-row .sh-filter {
  flex: 1;
  min-width: 0;
  padding: 0 8px;
}

.sh-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sh-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px 10px 14px;
  border: 1px solid transparent;
  border-left: 3px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--ui-foreground);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.sh-item:hover {
  background: var(--tint-2);
}

.sh-item.on {
  border-color: var(--line-2);
  border-left-color: var(--ui-primary);
  background: var(--tint);
}

.sh-item:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.sh-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sh-item-time {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  white-space: nowrap;
}

.sh-item-title {
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
}

.sh-item-id {
  color: var(--ui-muted-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-item-project {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--tint);
  color: var(--ui-primary);
  font-size: 12px;
  line-height: 1.6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-item-idea {
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-empty-side {
  margin: 0;
  padding: 12px 8px 16px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.sh-detail {
  min-width: 0;
  padding: 20px 20px 24px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
}

.sh-empty {
  padding: 24px 4px 8px;
}

.sh-empty-title {
  margin: 0 0 8px;
  color: var(--ui-foreground);
  font-size: 20px;
  font-weight: 700;
}

.sh-empty-copy {
  margin: 0;
  max-width: 40em;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.8;
}

.sh-detail-head {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--ui-border);
}

.sh-detail-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.sh-updated {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.sh-paused {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 8px;
  border: 1px dashed var(--ui-border);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}

.sh-detail-title {
  margin: 0 0 8px;
  color: var(--ui-foreground);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
}

.sh-id-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 0 0 12px;
}

.sh-id-label {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.sh-id {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border: 1px solid var(--line-2);
  border-radius: 6px;
  background: var(--tint-2);
  color: var(--ui-muted-foreground);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
}

.sh-quote {
  margin: 0 0 12px;
  padding: 4px 0 4px 12px;
  border-left: 3px solid var(--accent-soft);
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.sh-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.sh-action-hint {
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.sh-done-line {
  color: var(--accent);
  font-size: 14px;
  font-weight: 600;
}

.sh-relay-full {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
  cursor: pointer;
}

.sh-relay-full input {
  width: 16px;
  height: 16px;
}

.sh-progress {
  margin: 8px 0 0;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.sh-pill {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--tint-3);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}

.sh-pill.is-talking {
  border-color: var(--info-line);
  background: var(--info-soft);
  color: var(--info-text);
}

.sh-pill.is-ready {
  border-color: var(--warning-line);
  background: var(--warning-soft);
  color: var(--warn-text);
}

.sh-pill.is-signed,
.sh-pill.is-project {
  border-color: var(--success-line);
  background: var(--success-soft);
  color: var(--ok-text);
}

.sh-pill.is-dispatched {
  border-color: var(--accent-soft);
  background: var(--tint);
  color: var(--accent);
}

.sh-pill.is-rejected {
  border-color: var(--danger-line);
  background: var(--danger-soft);
  color: var(--danger-text);
}

.sh-block-title {
  margin: 0 0 12px;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.5;
}

.sh-sheet,
.sh-doc,
.sh-open,
.sh-rej {
  padding: 16px 0;
  border-bottom: 1px solid var(--ui-border);
}

.sh-brief {
  margin: 12px 0 0;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--tint-3);
}

.sh-brief-text {
  margin: 0;
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.75;
  white-space: pre-wrap;
}

.sh-rej {
  border-bottom: 0;
  padding-bottom: 0;
}

.sh-flow {
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--tint);
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.sh-table-wrap {
  width: 100%;
  overflow-x: auto;
  margin-bottom: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
}

.sh-table-wrap:last-child {
  margin-bottom: 0;
}

.sh-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  line-height: 1.6;
}

.sh-table th,
.sh-table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
  text-align: left;
  vertical-align: top;
  color: var(--ui-foreground);
}

.sh-table thead th {
  background: var(--tint-3);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.sh-table tbody th {
  min-width: 88px;
  font-weight: 600;
}

.sh-table tbody tr:last-child th,
.sh-table tbody tr:last-child td {
  border-bottom: 0;
}

.sh-sec {
  margin: 0 0 16px;
}

.sh-sec:last-child {
  margin-bottom: 0;
}

.sh-sec h5 {
  margin: 0 0 4px;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.sh-sec p {
  margin: 0;
  max-width: 78ch;
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.8;
  white-space: pre-wrap;
}

.sh-sec p.sh-muted {
  color: var(--ui-muted-foreground);
}

.sh-open-list,
.sh-rej-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sh-open-list li {
  padding-left: 14px;
  position: relative;
  color: var(--warn-text);
  font-size: 14px;
  line-height: 1.7;
}

.sh-open-list li::before {
  content: "·";
  position: absolute;
  left: 0;
  font-weight: 700;
}

.sh-rej-list {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 8px;
}

.sh-rej-list li {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--tint-3);
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.5;
}

.sh-rej-title {
  color: var(--ui-muted-foreground);
  text-decoration: line-through;
}

.sh-rej-reason {
  color: var(--ui-foreground);
}

.sh-link-modal {
  display: flex;
  flex-direction: column;
  width: min(520px, 92vw);
  max-height: 84vh;
  overflow: hidden;
  padding: 18px 20px 16px;
  border-radius: var(--radius);
  background: var(--card);
  color: var(--ink);
  box-shadow: var(--shadow);
}

.sh-link-title {
  margin: 0 0 8px;
  color: var(--ink);
  font-size: 16px;
  font-weight: 600;
}

.sh-link-lead {
  margin: 0 0 12px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.65;
}

.sh-link-search {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  color: var(--ink);
  font: inherit;
  font-size: 14px;
}

.sh-link-search:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.sh-link-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  max-height: min(44vh, 360px);
  margin-top: 10px;
  overflow-y: auto;
  padding-right: 2px;
}

.sh-link-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.sh-link-row:hover:not(:disabled) {
  background: var(--tint-3);
}

.sh-link-row.on {
  border-color: var(--accent);
  background: var(--tint);
  box-shadow: inset 0 0 0 1px var(--accent);
}

.sh-link-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.sh-link-row:disabled {
  opacity: 0.55;
  cursor: default;
}

.sh-link-row-top {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.sh-link-row-name {
  overflow: hidden;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-link-row-id {
  flex: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  white-space: nowrap;
}

.sh-link-row-repo {
  overflow: hidden;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-link-empty {
  margin: 12px 0 0;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.sh-link-modal .acts {
  margin-top: 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.sh-link-modal .acts button {
  flex: 0 0 auto;
  white-space: nowrap;
}

.sh-composer-acts {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sh-draft-note {
  margin: 0;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.6;
}

.sh-project-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 10px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--tint-3);
}

.sh-project-k {
  color: var(--ui-muted-foreground);
  font-size: 14px;
}

.sh-project-v {
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.6;
}

/* 2026-12-25：筹划关联日志（S1/S3/S5）—— 沿用本页 tint/border 令牌，不另起颜色 */
.sh-logs {
  margin: 12px 0 0;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--tint-3);
}
.sh-logs-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.sh-logs-count,
.sh-logs-done {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}
.sh-logs-list {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.sh-log-row {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--card);
}
.sh-log-status {
  font-size: 12px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 6px;
  border: 1px solid var(--ui-border);
  color: var(--ui-foreground);
  background: var(--tint);
  white-space: nowrap;
}
.sh-log-status.is-completed { color: var(--ok-text); background: var(--tint-3); border-color: var(--success); }
.sh-log-status.is-archived { color: var(--ui-muted-foreground); }
.sh-log-title { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.sh-log-id { font-size: 12px; color: var(--ui-muted-foreground); font-family: ui-monospace, Consolas, monospace; max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sh-log-date { font-size: 12px; color: var(--ui-muted-foreground); margin-left: auto; }

@media (max-width: 1100px) {
  .sh-hero {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .sh-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .sh-side {
    padding-top: 12px;
  }
  .sh-list {
    flex-direction: row;
    overflow-x: auto;
    padding-bottom: 4px;
  }
  .sh-item {
    min-width: 240px;
  }
}

/* 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：验收确认里的机检判据块（只读结果，不替人验收） */
.sh-acceptance-checks {
  margin: 0 0 12px;
  padding: 12px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--tint-3);
}
.sh-ac-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  font-size: 14px;
}
.sh-ac-head b {
  color: var(--ink);
  font-size: 14px;
}
.sh-ac-run-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.sh-ac-summary {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
}
.sh-ac-err {
  color: var(--danger-text);
  font-size: 12px;
}
.sh-ac-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.sh-ac-item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-card);
  font-size: 12px;
}
.sh-ac-state {
  flex: none;
  padding: 1px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-weight: 700;
}
.sh-ac-item.is-pass .sh-ac-state {
  color: var(--ok-text);
  background: var(--success-soft);
  border-color: var(--success-line);
}
.sh-ac-item.is-fail .sh-ac-state {
  color: var(--danger-text);
  background: var(--danger-soft);
  border-color: var(--danger-line);
}
.sh-ac-item.is-unknown .sh-ac-state {
  color: var(--warn-text);
  background: var(--warning-soft);
  border-color: var(--warning-line);
}
.sh-ac-detail {
  flex: 1 1 200px;
  min-width: 0;
  color: var(--ink);
  line-height: 1.55;
}
.sh-ac-raw {
  flex: 1 1 100%;
  min-width: 0;
  color: var(--muted);
  font-family: ui-monospace, Consolas, monospace;
  font-size: 12px;
  word-break: break-all;
}
/* 2026-12-30（卡 1229 筹划验收加机检 · B）：详情“验收标准”下的机检判据 / 人检条目列表 */
.sh-ac-doc-list {
  margin: 8px 0 0;
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-card);
  font-size: 14px;
  line-height: 1.6;
}
.sh-ac-doc-list b {
  color: var(--ink);
  font-size: 12px;
}
.sh-ac-doc-list ul {
  margin: 4px 0 0;
  padding-left: 20px;
}
.sh-ac-doc-list li {
  color: var(--ink);
  font-size: 14px;
  line-height: 1.6;
  word-break: break-word;
}
.sh-ac-hint {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.6;
}
</style>
