<!--
  作战计划（0.6.0 P1）—— 项目页第 8 种摆法

  **这一页只服务一个决策**：这张阶段卡**能不能冻结**（冻结了才允许往下推）。
  所以三块必须同时在场：技术方案 / 参照点表 / 判据；缺一块就报红，且**不给"通过"**。

  三个动作（P1 判据写死，恰好三个、没有第四态）：
    通过   → 写 `状态: 已冻结` + `裁决: 通过 · 日期`
    打回   → 写 `打回理由:`（空理由不许提交 —— 空着等于没打回）
    改一句 → 修订记录多一行 + 状态退回“未冻结”

  数据真身在 `main/data/plans.ts`（行级就地改，不重写整篇）；组件只管显示与收集意图。
-->
<template>
  <div class="plan-view">
    <div class="plan-head">
      <h3>作战计划</h3>
      <span class="plan-sub">现在 / 接下来 / 以后 —— 下一步做什么、为什么</span>
      <span v-if="totalStages" class="plan-count" data-plan-count
        title="已冻结 = 已裁决通过、还没推进；待做 = 未完成 / 待裁决 / 未填状态">
        已完成 {{ counts.done }} · 已冻结 {{ counts.frozen }} · 待做 {{ counts.open }}
      </span>
      <!-- 2026-11-08 暮雨第 8 条：“已完成的一直挂在里面，几百条占满页面”。
           默认折叠 —— 这一页要回答的是“还有哪张卡在等我”，做完的不该占屏。
           ⚠ 走基座 Button（W6 冻结守卫：新增按钮不许手搓），所以这里没有自定义类。 -->
      <Button v-if="doneStages.length" variant="ghost" size="sm" @click="showDone = !showDone">
        {{ showDone ? '收起已完成' : '展开已完成 ' + doneStages.length }}
      </Button>
      <Button class="plan-reload" variant="ghost" size="sm" @click="load()"><LoaderCircle :size="14" aria-hidden="true" /> 重读</Button>
    </div>

    <div class="plan-archived" data-plan-archived>
      旧“作战计划”已归档，不再作为规划入口；新规划请用顶部“规划”页（现状包、出题、决定、规划产物）。
    </div>

    <!-- 2026-12-02（暮雨：「作战计划页的那堆东西我根本看不懂，我到现在都不知道那些到底是做什么的」）：
         首屏先回答三件事 —— 这页干什么 / 现在是哪张卡 / 下一步点哪。
         2026-12-06（用户：「作战计划要深度重做，我可以看懂而且真正有用，不要天天判据判据判据」）：
         默认视图改成**现在 / 接下来 / 以后**三栏（照抄 `docs/小样-推荐执行-20261206.html`）：
         每张卡只写「做什么 / 为什么 / 做完算什么样」；判据收进「AI 自检」药丸；
         技术方案 / 参照点 / 判据原文退到下面的“全部阶段”，不展开就看不到。 -->
    <div class="plan-lanes" data-plan-now data-plan-lanes>
      <p class="plan-lead">这一页干什么：告诉你现在做哪段、下一步点哪。判据是 AI 的自检，不用你读。</p>

      <div class="plan-lane plan-lane-now">
        <div class="plan-lane-h"><span class="plan-lane-dot"></span>现在</div>
        <article v-if="nowFull" class="plan-card plan-card-hot">
          <div class="plan-card-top">
            <span class="plan-id">{{ nowFull.stage.id }}</span>
            <span class="plan-status" :class="'ps-' + statusKey(nowFull.status)">{{ nowFull.status || '未填状态' }}</span>
            <span class="plan-hill" :class="hillOf(nowFull.status).cls">{{ hillOf(nowFull.status).text }}</span>
            <span class="plan-check-pill">AI 自检 · {{ nowFull.checksText }}</span>
          </div>
          <h4 class="plan-card-title">{{ nowFull.stage.title }}</h4>
          <p class="plan-card-line"><b>为什么现在</b>{{ nowFull.why }}</p>
          <p class="plan-card-line"><b>做完算什么样</b>{{ doneText(nowFull) }}</p>
          <div v-if="nowFull.stage.missing.length" class="plan-card-miss">
            这段还缺 {{ missLabel(nowFull.stage.missing) }} —— 先补齐才能通过
          </div>
          <!-- 2026-12-26（卡 f92cc012）：签字卡面提示 —— “这是要你决定的事 + 签完写哪”。
               用户 11-16 原话“我根本不知道签字环节在哪里”；阶段卡冻结在项目页内层视图里，没有任何指路。 -->
          <p v-if="nowFull.isPending" class="plan-decide-hint" data-plan-decide-hint>
            <b>这是要你决定的事</b>：点“<Check :size="14" aria-hidden="true" /> 通过（冻结）”= 同意这一段，写进 {{ nowFull.doc.file }} 这一格的“状态: 已冻结”，AI 才能照着开工；“<Undo2 :size="14" aria-hidden="true" /> 打回”必须写一句哪里不对。
          </p>
          <div class="plan-hero-acts plan-acts">
            <Button v-if="nowFull.isPending" variant="success" size="tool" class="plan-act-pass"
              :disabled="busy || nowFull.stage.missing.length > 0"
              :title="nowFull.stage.missing.length ? '缺块不能通过' : '同意这一段，冻结后 AI 才能开工'"
              @click="verdict(nowFull.doc, nowFull.stage, 'pass')"><Check :size="14" aria-hidden="true" /> 通过（冻结）</Button>
            <Button v-if="nowFull.isPending" class="plan-act-reject" variant="danger" size="sm" :disabled="busy"
              @click="openText(nowFull.doc, nowFull.stage, 'reject')"><Undo2 :size="14" aria-hidden="true" /> 打回</Button>
            <Button v-if="nowFull.isPending" class="plan-act-amend" variant="ghost" size="sm" :disabled="busy"
              @click="openText(nowFull.doc, nowFull.stage, 'amend')"><PenLine :size="14" aria-hidden="true" /> 改一句</Button>
            <Button v-if="!nowFull.isPending" class="plan-run-checks" variant="ghost" size="sm" :disabled="runBusy"
              title="跑这一段的验收条件（不写任何文件）" @click="runChecks(nowFull.doc, nowFull.stage)"><Settings :size="14" aria-hidden="true" /> 跑验收</Button>
            <Button v-if="!nowFull.isPending && nowFull.status !== '完成'" class="plan-run-advance" variant="primary" size="sm"
              :disabled="runBusy || !canAdvanceNow(nowFull.stage)"
              :title="!canAdvanceNow(nowFull.stage) ? '先跑验收' : '全过后把这一段记成完成'"
              @click="advance(nowFull.doc, nowFull.stage)"><Check :size="14" aria-hidden="true" /> 确认这一段做完</Button>
            <Button v-if="canDispatchStage(nowFull.stage)" class="plan-dispatch-stage" variant="primary" size="sm" cost
              :disabled="busy" title="把这一格做成施工单，发给 DSH 开工（会开新会话，可能产生真实费用）"
              @click="dispatchStage(nowFull.doc, nowFull.stage)"><Send :size="14" aria-hidden="true" /> 交给 DSH 做这一格</Button>
          </div>
          <div v-if="textTarget && textTarget.file === nowFull.doc.file && textTarget.stageId === nowFull.stage.id" class="plan-text plan-hero-text">
            <textarea class="plan-ta font-[inherit]" v-model="text" rows="2"
              :aria-label="textTarget.action === 'reject' ? '打回理由' : '修改内容'"
              :placeholder="textTarget.action === 'reject' ? '打回理由（必填）：哪里不成立、要改成什么样' : '改哪一句、改成什么'"></textarea>
            <div class="plan-text-acts">
              <Button variant="ghost" size="tool" @click="closeText()">取消</Button>
              <Button variant="primary" size="tool" class="pri" :disabled="busy || !text.trim()" @click="submitText()">
                {{ textTarget.action === 'reject' ? '确认打回' : '确认修改' }}
              </Button>
            </div>
          </div>
          <div v-if="memoPending || draftRows.length" class="plan-hero-jumps">
            <button v-if="memoPending" class="plan-jump" @click="openMemos">{{ memoPending }} 条规划备忘待读（规划产物，不是任务卡，所以看板里看不到）<ArrowRight :size="14" aria-hidden="true" /></button>
            <button v-if="draftRows.length" class="plan-jump" @click="openDrafts">{{ draftRows.length }} 份草案等你提成阶段卡 <ArrowRight :size="14" aria-hidden="true" /></button>
          </div>
        </article>
        <article v-else class="plan-card plan-card-empty">
          <b>这个计划已经走完</b>
          <p>没有等你推进的阶段。新增阶段会在「参考 / 草案」里出现。</p>
        </article>
      </div>

      <div class="plan-lane plan-lane-next">
        <div class="plan-lane-h"><span class="plan-lane-dot"></span>接下来</div>
        <article v-for="p in nextStages" :key="p.doc.file + '::' + p.s.id" class="plan-card plan-card-sm"
          role="button" tabindex="0" :data-plan-next="p.s.id"
          title="点开这一段的技术方案 / 参照点 / 判据"
          @click="openStage(p.doc, p.s)"
          @keydown.enter.prevent="openStage(p.doc, p.s)"
          @keydown.space.prevent="openStage(p.doc, p.s)">
          <div class="plan-card-top">
            <span class="plan-id">{{ p.s.id }}</span>
            <span class="plan-hill" :class="hillOf(p.s.status).cls">{{ hillOf(p.s.status).text }}</span>
          </div>
          <h4 class="plan-card-title">{{ p.s.title }}</h4>
          <p class="plan-card-line"><b>为什么排这里</b>{{ whyNext(p.s) }}</p>
          <p class="plan-card-line plan-card-sub">做完算什么样：{{ doneOf(p.s) }}</p>
        </article>
        <p v-if="!nextStages.length" class="plan-card plan-card-empty">这一段之后没有别的未收口阶段。</p>
      </div>

      <div class="plan-lane plan-lane-later">
        <div class="plan-lane-h"><span class="plan-lane-dot"></span>以后</div>
        <div class="plan-later">
          <b>{{ counts.done }} 段已完成</b>
          <p>{{ counts.frozen }} 段已冻结 · {{ counts.open }} 段待做；这里只放「还没到看的时候」的东西，不占现在。</p>
          <button class="plan-later-more" @click="allOpen = !allOpen">
            {{ allOpen ? '收起全部阶段' : '展开全部阶段（' + totalStages + '）' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 2026-12-06：原来的 `v-if="false"` 两块（plan-now 首屏条 / plan-how 怎么用）整块删掉 ——
         它们是半成品改造留下的死代码，新的三栏已经回答了同一件事（现在哪张 / 下一步点哪 / 怎么推）。
         死代码留着会让下一个人以为"这里还有一个入口"。 -->

    <!-- 2026-11-03：裁决后的即时回执。原先只有页面底部一行 msg（滚远了看不见），
         用户点完“通过”完全不知道成没成。现在顶部常驻一条，并顺手给“记成决策卡”。 -->
    <div v-if="recent" class="plan-recent" :class="'pr-' + recent.action">
      <span class="pr-text">已{{ recent.action === 'pass' ? '冻结' : recent.action === 'reject' ? '打回' : '记录修改' }}
        <b>{{ recent.stageId }}</b> {{ recent.title }}</span>
      <span v-if="recent.recorded" class="pr-done"><Check :size="14" aria-hidden="true" /> 已记决策卡 {{ recent.decisionId }}</span>
      <template v-else>
        <Button variant="ghost" size="tool" :disabled="decisionBusy" @click="recordDecision">
          <Plus :size="14" aria-hidden="true" />{{ decisionBusy ? '记…' : '记成决策卡' }}</Button>
        <Button variant="ghost" size="tool" @click="recent = null">不用</Button>
      </template>
    </div>

    <!-- 参考区（2026-12-03 第二刀）：草案 / 规划备忘 / 投入产出账原来**平铺在阶段卡上面**，
         首屏四五块 —— 用户第三次说"一坨"。现在收成一行「参考」，默认收起；
         首屏那两个跳转（另有一份草案 / N 条备忘待读）会把它展开并滚过去。
         ⚠ 收起 ≠ 删掉：里面三块全都还在 DOM 里（v-show），展开就齐。
         ⚠ 「待裁决清单」**不进来**：那是动作，不是参考，它留在阶段卡前面。 -->
    <!-- 规划备忘（2026-11-26 · 用户拍板"定向规划需要规划备忘，任务卡承载不了"）：
         定向规划的产物不是阶段卡（硬塞会逼出假参照点/判据），也不该沉在 310 张任务卡里。
         数据仍是 task-data/ 下的任务卡（不新开存储），但用 type=plan-memo / 标签「规划备忘」认出来，
         任务列表默认过滤；这里单独成段，阅读状态走 plan_memo_status（不借任务状态）。

         ⚠ 2026-12-07 移出「参考」折叠区（暮雨：「规划备忘根本不知道在哪里看，使用手册也没写」）：
         它原来在三层折叠里（作战计划页 → 参考区收起 → 备忘再收起），**等于没有入口**。
         而它不是"参考"——参考是投入产出账那种"回头看一眼"，**这一块是等你签字的方案**。
         现在提到页面上、默认展开（只有几条，不会撑长），并补了页内跳转回来。 -->
    <div v-if="memos.length" class="plan-memos" data-plan-memos>
      <div class="plan-pending-head">
        <b>{{ memos.length }} 条规划备忘</b>
        <span class="plan-pending-hint">等你裁决的方案：采纳就变成能派的活；过期就不再相关</span>
        <span v-if="memoPending" class="pd-ok">{{ memoPending }} 条待读</span>
        <Button variant="ghost" size="sm" @click="memosOpen = !memosOpen">{{ memosOpen ? '收起' : '展开' }}</Button>
      </div>
      <template v-if="memosOpen">
        <div v-for="m in memos" :key="'pm-' + m.id" class="pm-row" :data-plan-memo="m.id">
          <div class="pm-main">
            <span class="pm-status" :class="'pms-' + memoStatusKey(m.memoStatus)">{{ m.memoStatus }}</span>
            <!-- 方案拷问（2026-12-05）：规划备忘是方案，送审前要答六问。这里**只标红、不弹框** ——
                 闸在 agent 入口（MCP），人不需要写作业。 -->
            <span class="pm-iq" :class="memoIq(m).ok ? 'ok' : 'warn'" data-plan-memo-iq
              :title="memoIq(m).ok ? '方案拷问：六答齐全' : '方案拷问缺：' + memoIq(m).missing.join('、')">
              {{ memoIq(m).ok ? '拷问 6/6' : '缺 ' + memoIq(m).missing.length + ' 问' }}
            </span>
            <span class="pm-title">{{ m.title }}</span>
            <span class="pm-meta">{{ m.mode || '规划' }} · {{ projectLabel(m.project) || '未归属' }} · {{ memoDay(m.updated || m.created) }}</span>
          </div>
          <!-- 第二行（2026-12-05 版式重做）：结论占左边、计数与操作占右边。
               结论不再当"注脚条"夹在标题和按钮之间；按钮也不再和标题抢一行。 -->
          <div class="pm-sub">
            <div v-if="summaryOf(m).conclusion" class="pm-sum" data-plan-memo-sum :title="summaryOf(m).excluded.join('\n')">
              <span class="pm-sum-k">结论</span>
              <span class="pm-sum-t">{{ summaryOf(m).conclusion }}</span>
              <span v-if="summaryOf(m).excluded.length" class="pm-sum-n">排除 {{ summaryOf(m).excluded.length }}</span>
              <span v-if="summaryOf(m).questions.length" class="pm-sum-n">待拍板 {{ summaryOf(m).questions.length }}</span>
            </div>
            <div class="pm-acts">
              <Button variant="ghost" size="tool" @click="toggleMemo(m.id)">{{ memoOpen[m.id] ? '收起正文' : '看正文' }}</Button>
              <Button v-if="m.memoStatus !== '已采纳'" variant="ghost" size="tool" :disabled="memoBusy"
                @click="setMemoStatus(m.id, '已采纳')">采纳</Button>
              <Button v-if="m.memoStatus !== '已过期'" variant="ghost" size="tool" :disabled="memoBusy"
                @click="setMemoStatus(m.id, '已过期')">过期</Button>
              <Button v-if="m.memoStatus !== '待读'" variant="ghost" size="tool" :disabled="memoBusy"
                @click="setMemoStatus(m.id, '待读')">标回待读</Button>
              <Button variant="ghost" size="tool" @click="emit('open-task', m.id)">打开卡</Button>
            </div>
          </div>
          <!-- 正文跟着自己的卡片（2026-12-05）：原来是一串 body 排在所有行后面，展开后看起来像挂错了地方 -->
          <div v-show="memoOpen[m.id]" class="pm-body" :data-plan-memo-body="m.id">
            <div v-if="!memoIq(m).ok" class="pm-iq-detail" data-plan-memo-iq-detail>
              方案拷问缺：{{ memoIq(m).missing.join('、') || '（六条都在）' }}<template
                v-if="memoIq(m).weak.length">；太虚：{{ memoIq(m).weak.map((w) => w.key).join('、') }}</template>
            </div>
            <div v-if="m.focus" class="pm-focus">焦点：{{ m.focus }}</div>
            <div class="pm-text markdown" v-html="renderBody(m.body || '（正文为空）')"></div>
          </div>
        </div>
      </template>
    </div>

    <section class="plan-ref" :class="{ folded: !refOpen }" data-plan-ref>
      <button class="plan-ref-head" data-plan-ref-head :class="{ on: refOpen }"
        :title="refOpen ? '收起参考区（投入产出账 / 规划备忘 / 草案）' : '展开参考区：投入产出账 / 规划备忘 / 草案'"
        @click="refOpen = !refOpen">
        <span class="plan-ref-ic" aria-hidden="true"><ChevronDown v-if="refOpen" :size="14" aria-hidden="true" /><ChevronRight v-else :size="14" aria-hidden="true" /></span>
        <span class="plan-ref-t">参考</span>
        <span class="plan-ref-sub">{{ refSummary }}</span>
        <span class="plan-ref-act">{{ refOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-show="refOpen" class="plan-ref-body" data-plan-ref-body>

          <!-- 规划草案入口（2026-11-11 · 0.7.0 规划根基）：
          在此之前 agent 起草的草案只在 `task-data/plans/_drafts/*.md`，界面上看不见 ——
         “agent 起草 → 人裁决”这条链只通了半截。这里列出来、说清每格缺什么、
         点一下就**走同一条闸**提成「待裁决」阶段卡（缺块的那格不给按钮）。

         2026-11-12 第二轮：**提成时就地改三块**。判据写歪一个字不必再回去让 agent 重写整份草案 ——
         展开编辑框改，改完仍然过同一条闸。草案文件本身**依旧只读**（改的是这次要落地的内容）。 -->
    <div v-if="drafts.length || draftBroken.length" class="plan-drafts" data-plan-drafts>
      <div class="plan-pending-head">
        <b>{{ drafts.length }} 份草案等你提成阶段卡</b>
        <span class="plan-pending-hint">草案由 agent 起草（本页只读）；提成时可以就地改三块，改完仍走同一条闸</span>
      </div>
      <div v-if="draftDecks.length" class="pd-row">
        <span class="pd-label">澄清卷</span>
        <select v-model="draftDeck" class="pd-sel">
          <option value="">（选一卷 —— 没卷不给提，D-060 硬锁）</option>
          <option v-for="d in draftDecks" :key="d.deck" :value="d.deck">{{ d.deck }}</option>
        </select>
        <span class="pd-hint">{{ draftDeck ? '这一卷是提成时必须附的依据' : '没选卷，提成会被闸直接拒（这是设计，不是 bug）' }}</span>
      </div>
      <div v-else class="pd-hint">本机没有已批准的卷 —— 先去问卷页答完并批准一卷，才能提成阶段卡</div>
      <!-- ⚠ 2026-11-12 暮雨：「一坨文字」——此前 8 份草案**全部平铺**，每份再摊开 5 格，
           进门就是几十行。现在按项目分组、**每组默认收起**，只留一行摘要；
           展开哪组看哪组。判据不是"少显示"，而是"一眼能数清有几组、每组几格等着"。 -->
      <div v-for="d in draftRows" :key="d.file" class="pd-card" :data-pd-row="d.file">
            <div class="pd-head">
              <b>{{ d.file }}</b>
              <span class="pd-meta">{{ d.stages.length }} 格 · 齐 {{ pdReadyCount(d) }} 格 · 宪法 {{ d.constitution.length }} 行 · 待问 {{ d.asks.length }} 条</span>
              <span class="pd-proj">{{ projectLabel(d.project) }}</span>
              <span v-if="pdReadyCount(d) > 0" class="pd-ok">可提成 {{ pdReadyCount(d) }} 格</span>
              <span v-else class="pd-miss">暂不可提（缺判据）</span>
              <Button variant="ghost" size="tool" @click="toggleDraftFile(d.file)">
                {{ draftFileOpen[d.file] ? '收起' : '展开阶段' }}</Button>
              <Button v-if="pdReadyCount(d) > 0" variant="ghost" size="tool" :disabled="draftBusy"
                :title="'把这份草案里三块齐全的 ' + pdReadyCount(d) + ' 格一次提成「待裁决」阶段卡（逐格仍走同一条闸）'"
                @click="proposeReadyStages(d)">提成齐的 {{ pdReadyCount(d) }} 格 <ArrowRight :size="14" aria-hidden="true" /></Button>
            </div>
            <template v-if="draftFileOpen[d.file]">
            <div v-for="s in d.stages" :key="s.id" class="pd-stage" :data-pd-stage="s.id">
              <span class="pd-sid">{{ s.id }}</span>
              <span class="pd-title">{{ s.title }}</span>
              <span v-if="editingKey === pdKey(d, s)" class="pd-editing">正在改</span>
              <!-- ⚠ 缺什么**编辑时也要看得见**（第一版被“正在改”顶掉了，改到一半就不知道还差哪块） -->
              <span v-if="pdMissing(d, s).length" class="pd-miss">缺 {{ pdMissing(d, s).join(' / ') }} —— 不能提</span>
              <span v-else class="pd-ok">三块齐全</span>
              <Button variant="ghost" size="tool" :disabled="draftBusy"
                :title="editingKey === pdKey(d, s) ? '收起编辑框（改过的内容留着，提成时才生效）' : '展开编辑框：提成前就地改技术方案 / 参照点 / 判据'"
                @click="toggleDraftEdit(d, s)"><PenLine v-if="editingKey !== pdKey(d, s)" :size="14" aria-hidden="true" />{{ editingKey === pdKey(d, s) ? '收起' : '改一下' }}</Button>
              <Button v-if="!pdMissing(d, s).length" variant="ghost" size="tool" :disabled="draftBusy"
                :title="'把这一格提成“待裁决”阶段卡（走 proposeStage 同一条闸）'" @click="proposeDraft(d, s)">提成阶段卡 <ArrowRight :size="14" aria-hidden="true" /></Button>
              <span v-if="pdChangedNote(d, s)" class="pd-changed">{{ pdChangedNote(d, s) }}</span>
            </div>
            <!-- 编辑框（2026-11-12）：三块各一个文本框；参照点用文件里同样的 `| a | b |` 写法 -->
            <div v-for="s in d.stages" :key="'ed-' + s.id" v-show="editingKey === pdKey(d, s)"
              class="pd-edit" :data-pd-edit="s.id">
          <label class="pd-edit-l">技术方案<span class="pd-edit-hint">一行一条</span>
            <textarea class="pd-ta font-[inherit]" rows="4" :value="pdBuffer(d, s, 'approach')"
              @input="onDraftInput(d, s, 'approach', $event)"></textarea>
          </label>
          <label class="pd-edit-l">参照点<span class="pd-edit-hint">表格：| 项 | 来源 | 原文 |，第一行是表头</span>
            <textarea class="pd-ta font-[inherit]" rows="5" :value="pdBuffer(d, s, 'copyRows')"
              @input="onDraftInput(d, s, 'copyRows', $event)"></textarea>
          </label>
          <label class="pd-edit-l">判据<span class="pd-edit-hint">一行一条，每条必须以 cmd: / str: / num: / file: 开头</span>
            <textarea class="pd-ta font-[inherit]" rows="4" :value="pdBuffer(d, s, 'criteria')"
              @input="onDraftInput(d, s, 'criteria', $event)"></textarea>
          </label>
          <div class="pd-edit-foot">
            <span v-if="pdMissing(d, s).length" class="pd-miss">还缺 {{ pdMissing(d, s).join(' / ') }}</span>
            <span v-else class="pd-ok">三块齐全，可以提</span>
            <span class="pd-hint">草案文件不会被改 —— 这里改的只是这次提成要落地的内容</span>
            <Button variant="ghost" size="sm" @click="resetDraftEdit(d, s)">恢复原文</Button>
            <Button variant="ghost" size="sm" @click="toggleDraftEdit(d, s)">收起</Button>
          </div>
          </div>
            </template>
      </div>
      <div v-if="draftMsg" class="pd-msg">{{ draftMsg }}</div>
      <div v-if="draftBroken.length" class="pd-broken">
        读不出来的草案：{{ draftBroken.map((b) => b.file + '（' + b.why + '）').join('；') }}
      </div>
    </div>



    <!-- 投入产出账（0.6.0 P5）—— 只显示取得到的格子；每个数字旁边都有“它证明不了什么”。
         口径声明**永远在**：ai-trace 只记方寸自己发起的调用，外部 agent 的花销不在这一格。

         2026-11-15（暮雨第三次说"界面依然很不美观"）：这一块**默认收起成一行**。
         理由不是"它不重要"，是**它不是这一页的动作**：进来是来裁决/推格的，
         而这块是"回头看一眼账"的参考数据 —— 它占着接近一屏，把真正的阶段卡顶到折线以下。
         收起后仍显示三个关键读数（数字不吃亏），点一下看全部四格与口径。
         ⚠ 口径声明不藏：收起态那一行就写着"ai-trace 只记方寸自己发起的调用"。 -->
    <div v-if="wasteLedger" class="waste-block" :class="{ folded: !wasteOpen }" data-waste-block>
      <div class="waste-head">
        <b>投入产出账</b>
        <span class="waste-span">近 {{ wasteLedger.days || '全部' }} 天</span>
        <template v-if="!wasteOpen">
          <template v-if="wasteBrief.length">
            <span v-for="(b, i) in wasteBrief" :key="'wb' + i" class="waste-brief-i"><em>{{ b.label }}</em>{{ b.value }}</span>
            <span class="waste-brief-bound">只算 ai-trace 的方寸调用；外部 agent 不在内</span>
          </template>
          <span v-else class="waste-brief-i">{{ wasteLedger.emptyText }}</span>
          <!-- 用基座 ghost/sm 而不是手搓文字链接：它是一枚**动作**（展开），
               与同一页的「⟳ 重读」「展开已完成」是同一类，长相也该一样。 -->
          <Button class="waste-toggle" variant="ghost" size="sm" @click="wasteOpen = true">展开看四格与口径</Button>
        </template>
        <template v-else>
          <Button class="waste-toggle" variant="ghost" size="sm" @click="wasteOpen = false">收起</Button>
        </template>
      </div>
      <template v-if="wasteOpen">
        <div class="waste-note">{{ wasteLedger.note }}</div>
        <div v-if="wasteLedger.cells.length" class="waste-grid">
          <div v-for="c in wasteLedger.cells" :key="c.key" class="waste-cell" :data-waste="c.key">
            <div class="waste-label">{{ c.label }}</div>
            <div class="waste-value">{{ c.value }}</div>
            <div v-if="c.detail" class="waste-detail">{{ c.detail }}</div>
            <div class="waste-caveat">{{ c.caveat }}</div>
          </div>
        </div>
        <div v-else class="waste-empty">{{ wasteLedger.emptyText }}</div>
      </template>
    </div>
    <div v-else-if="wasteError" class="waste-block waste-error">
      投入产出账读取失败：{{ wasteError }}
    </div>
      </div>
    </section>

    <!-- 待裁决清单（2026-11-02）—— 此前“待裁决”只藏在每张卡的状态胶囊里，
         而日志页的每日推进面只认“已冻结”，于是 7 张等裁决的卡在界面上等于不存在
         （暮雨原话：“待裁决的东西在哪里？没看见”）。这里给一个显式出口：
         几张、哪几张、缺什么，点一下滚过去。 -->
    <div v-if="pendingStages.length && !(nowFull && nowFull.isPending && pendingStages.length === 1)" class="plan-pending" data-plan-pending>
      <div class="plan-pending-head">
        <b>{{ pendingStages.length }} 张阶段卡等你裁决</b>
        <span class="plan-pending-hint">没冻结的格子推不动 —— 点“通过（冻结）”或“打回”；签完写进这张计划卡的该格“状态”；“改一句”会退回重写</span>
      </div>
      <div class="plan-pending-list">
        <button v-for="p in pendingStages" :key="p.key" class="plan-pending-item" @click="scrollToStage(p.key)">
          <span class="plan-pending-id">{{ p.stageId }}</span>
          <span class="plan-pending-title">{{ p.title }}</span>
          <span v-if="p.missing" class="plan-pending-miss">缺 {{ missLabel(String(p.missing).split(' / ')) }}</span>
        </button>
      </div>
    </div>


    <!-- 按项目筛（2026-11-05 第 1 条）：默认"全部"（不改旧默认），项目之间是天然隔离单元。
         只列**真有计划卡**的项目 —— 空项目摆一个按钮上去等于点一下什么都看不见。 -->
    <div v-if="planProjects.length > 1" class="plan-projbar" data-plan-projbar>
      <span class="plan-projbar-label">项目</span>
      <button class="plan-proj-chip" :class="{ on: !projFilter }" @click="projFilter = ''">
        全部<span class="plan-proj-n">{{ docs.length }}</span>
      </button>
      <button v-for="p in planProjects" :key="'pp-' + p" class="plan-proj-chip"
        :class="{ on: projFilter === p }" @click="projFilter = p">
        {{ p }}<span class="plan-proj-n">{{ docs.filter(d => projectOf(d) === p).length }}</span>
      </button>
    </div>
    <div v-if="loading" class="plan-empty">读取中…</div>
    <div v-else-if="!docs.length" class="plan-empty">
      还没有计划卡 —— 真源是 <code class="plan-code">task-data/plans/&lt;项目id&gt;.md</code>
    </div>
    <!-- 筛掉了全部（理论上不会：按钮只列真有卡的项目；但筛选与重读并发时会短暂成立） -->
    <div v-else-if="!visibleDocs.length" class="plan-empty">
      这个项目下暂时没有计划卡 —— 点上面的“全部”看别的项目
    </div>

    <!-- 2026-12-06：原来的「全部阶段」独立开关条删掉 —— 「以后」栏里已经有一模一样的开关，
         两个按钮管同一件事只会让人不知道点哪个。展开后阶段卡直接接在三栏下面。 -->

    <div v-for="doc in visibleDocs" :key="doc.file" class="plan-doc" v-show="allOpen">
      <div class="plan-doc-head">
        <b>{{ doc.title || doc.file }}</b>
        <span class="plan-file">{{ doc.file }}</span>
        <span class="plan-stat">{{ doc.stages.length }} 个阶段 · 缺块 {{ missCount(doc) }} 张</span>
      </div>

      <div v-for="s in doc.stages" :key="doc.file + s.id" class="plan-stage"
        :class="{ bad: s.missing.length, 'just-verdict': flashKey === runKey(doc, s), done: isDone(s), open: isExpanded(doc, s) }"
        :data-stage="doc.file + '::' + s.id">
        <!-- 2026-12-02（暮雨：「点了不会展开」）：原来只有标题下面那行灰字可点，
             而用户点的是**标题那一行** —— 那里没有事件，点下去毫无反应。
             整行标题现在都可点（含折叠箭头的视觉提示），展开后点它也能收回。 -->
        <div class="plan-stage-head" role="button" tabindex="0"
          :title="isExpanded(doc, s) ? '收起这一段' : '点开看这一段的技术方案 / 参照点 / 判据'"
          @click="toggleStageOrDone(doc, s)"
          @keydown.enter.prevent="toggleStageOrDone(doc, s)"
          @keydown.space.prevent="toggleStageOrDone(doc, s)">
          <span class="plan-id">{{ s.id }}</span>
          <span class="plan-title">{{ s.title }}</span>
          <span class="plan-status" :class="'ps-' + statusKey(s.status)">{{ s.status || '未填状态' }}</span>
          <span v-if="s.evidence" class="plan-evidence" :title="'完成证据：' + s.evidence"><Check :size="16" aria-hidden="true" /> {{ evidenceText(s.evidence) }}</span>
          <!-- 2026-11-15（暮雨第三次说"界面依然很不美观"）：
               真数据 12 张卡里 10 张是「完成 + 三块齐全」，于是**同一个词在屏幕上重复十遍**。
               重复的"正常"会把"不正常"淹掉 —— 现在只在**缺块时**说话，齐全的沉默。 -->
          <span v-if="s.missing.length" class="plan-miss">缺 {{ missLabel(s.missing) }} —— 不能通过</span>
        </div>

        <!-- 已完成 = 默认只留这一行（2026-11-08 第 8 条）。
             点“展开已完成”才渲染下面整块 —— 几百个做完的阶段不该占满屏。 -->
        <div v-if="isDone(s) && !showDone" class="plan-fold-hint" role="button" tabindex="0" @click="showDone = true" @keydown.enter.prevent="showDone = true" @keydown.space.prevent="showDone = true">
          已完成 · 证据在卡里 · 点开看三块与裁决记录
        </div>

        <!-- 2026-11-14（长 Loop P2-2）：**未完成的也默认收起**。
             实测真数据：fangcun-base 12 个阶段、每阶段 15–22 行正文，全部铺开 = 466 行，
             滚一屏都看不完一张卡 —— 这就是"一坨文字"的量化来源。
             折叠规则与「已完成」一致：默认只留标题行（id + 标题 + 状态 + 缺块提示），
             点一下看三块；**待裁决的卡默认展开**（那正是要人做決定的地方，不该再点一次）。
             ⚠ 用 `foldKey` 记展开状态（`file::id`），与 `showDone` 那套分开 ——
               它们是两个维度（"完成了没" vs "这一张我展开看没看"）。 -->
        <div v-else-if="!isExpanded(doc, s)" class="plan-fold-hint" role="button" tabindex="0" @click="toggleStage(doc, s)" @keydown.enter.prevent="toggleStage(doc, s)" @keydown.space.prevent="toggleStage(doc, s)">
          {{ s.what ? String(s.what).slice(0, 60) + (String(s.what).length > 60 ? '…' : '') : '点开看技术方案 / 参照点 / 判据' }}
        </div>

        <template v-else>
          <!-- 展开态给一个收起按钮 —— 展开之后得能收回去，否则"点了就永远长" -->
          <div class="plan-fold-hint on" role="button" tabindex="0" @click="toggleStage(doc, s)" @keydown.enter.prevent="toggleStage(doc, s)" @keydown.space.prevent="toggleStage(doc, s)">收起</div>
          <div class="plan-what" v-if="s.what">{{ s.what }}</div>

        <div class="plan-block">
          <div class="plan-block-h">技术方案<span v-if="!s.approach.length" class="plan-block-miss">缺</span></div>
          <ul v-if="s.approach.length" class="plan-ul"><li v-for="(a, i) in s.approach" :key="'a' + i">{{ a }}</li></ul>
        </div>

        <div class="plan-block">
          <div class="plan-block-h">参照点<span v-if="s.copyRows.length < 3" class="plan-block-miss">缺</span></div>
          <table v-if="s.copyRows.length >= 3" class="plan-table">
            <thead>
              <tr><th v-for="(c, i) in s.copyRows[0]" :key="'h' + i">{{ c }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="(row, ri) in s.copyRows.slice(2)" :key="'r' + ri">
                <td v-for="(c, ci) in row" :key="'c' + ci">{{ c }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="plan-block">
          <div class="plan-block-h">判据<span v-if="!s.criteria.length" class="plan-block-miss">缺</span></div>
          <!-- 2026-11-15（暮雨第 1 条：看不懂的“判据”依然存在，界面一坨）：
               此前这里直接把卡上的机器语法 `str: docs/x 含 'y'` 原样铺出来。
               对写卡的人那是判据，对用户那是一串看不懂的符号 —— 于是他不看，
               而"这条到底过了没"就变成了没人判的事。
               现在每一条给两层：**上面一句人话（这次要验什么）**，
               下面灰色小字才是原文（要核对时看得到，不核对时不占注意力）。
               ⚠ 原文不许删：判据是验收凭据，只留译文等于把凭据藏了。 -->
          <ul v-if="s.criteria.length" class="plan-ul plan-crit">
            <li v-for="(c, i) in critHead(doc, s)" :key="'c' + i" class="plan-crit-li">
              <div class="plan-crit-line">
                <span class="plan-crit-kind">{{ explained(c).kindLabel }}</span>
                <span class="plan-crit-plain">{{ explained(c).plain }}</span>
              </div>
              <span class="plan-crit-raw" :title="explained(c).basis">{{ c }}</span>
            </li>
          </ul>
          <div v-if="critMore(doc, s)" class="plan-crit-more" role="button" tabindex="0" @click="toggleCrit(doc, s)" @keydown.enter.prevent="toggleCrit(doc, s)" @keydown.space.prevent="toggleCrit(doc, s)">
            {{ critMore(doc, s) }}
          </div>
        </div>

        <p v-if="canFreeze(s)" class="plan-decide-hint" data-plan-decide-hint>
          <b>这是要你决定的事</b>：通过 = 冻结这一格（写进 {{ doc.file }} 的“状态”与“裁决”）；打回 = 写理由退回重写。
        </p>
        <div class="plan-acts">
          <!-- P23（2026-12-06 · 问卷 S2=A）：已冻结的格子一键交给 DSH 开工。
               任务书只带这一格（范围 / 技术方案 / 参照点 / 判据），不重抄整份计划；
               派单仍走项目页同一条通道（冷却 / 费用确认 / 总闸 / 写前快照都在 App.dispatchToDsh）。 -->
          <Button v-if="canDispatchStage(s)" class="plan-dispatch-stage" variant="primary" size="sm" cost
            :disabled="busy"
            title="把这一格做成施工单，发给 DSH 开工（只带这一格；会开新会话，可能产生真实费用）"
            @click="dispatchStage(doc, s)"><Play :size="14" aria-hidden="true" /> 交给 DSH 做这一格</Button>
          <!-- 2026-11-03：冻结/完成后按钮改成“已冻结 / 已完成”并禁用 ——
               以前点完仍写着“通过（冻结）”，用户看不出到底成没成，只能狂点。 -->
          <!-- 2026-11-12：`.ok` 手搓 → 基座 `success` 变体。它原来只有 `font-weight:600` 一条局部规则，
               几何全部来自 `.ok`（height: --btn-h = 28），正好等于 `tool` 档 —— 只换颜色，尺寸不动。 -->
          <Button variant="success" size="tool" class="plan-act-pass" :disabled="busy || s.missing.length > 0 || !canFreeze(s)"
            :title="s.missing.length ? '缺块不能通过' : !canFreeze(s) ? '这张卡已经' + (s.status || '处理过') : '冻结这张阶段卡'"
            @click="verdict(doc, s, 'pass')">
            <Check :size="14" aria-hidden="true" />{{ s.status === '已冻结' ? '已冻结' : s.status === '完成' ? '已完成' : '通过（冻结）' }}
          </Button>
          <Button class="plan-act-reject" variant="danger" size="sm" :disabled="busy || s.status === '完成'" @click="openText(doc, s, 'reject')"><Undo2 :size="14" aria-hidden="true" /> 打回</Button>
          <Button class="plan-act-amend" variant="ghost" size="sm" :disabled="busy || s.status === '完成'" @click="openText(doc, s, 'amend')"><PenLine :size="14" aria-hidden="true" /> 改一句</Button>
          <!-- P4 界面入口（2026-11-02）：只有点这里才起进程；打开这一页永远不会跑判据 -->
          <Button class="plan-run-checks" variant="ghost" size="sm" :disabled="runBusy" title="真跑这一格的验收条件（不写任何文件）"
            @click="runChecks(doc, s)"><Settings :size="14" aria-hidden="true" /> 跑验收</Button>
          <Button class="plan-run-advance" variant="primary" size="sm" :disabled="runBusy" :class="{ 'needs-freeze': !canAdvanceNow(s) }"
            :title="!canAdvanceNow(s) ? '这张卡还没裁决 —— 先点“通过（冻结）”' : (s.status === '未完成' ? '重跑验收；全过就记成完成' : '跑验收 全过才记成完成')"
            @click="advance(doc, s)"><Check :size="14" aria-hidden="true" /> 确认这一段做完</Button>
          <span v-if="s.rejectReason" class="plan-reason">上次打回：{{ s.rejectReason }}</span>
          <span v-if="s.verdict" class="plan-verdict">{{ s.verdict }}</span>
        </div>

        <!-- 判据结果（P4）：逐条三态 + 闸门结论。缺省不渲染，不写“未跑”占位 -->
        <div v-if="runOf(doc, s)" class="plan-run" :class="{ bad: runOf(doc, s).blocked }">
          <div class="plan-run-head">{{ runHead(doc, s) }}</div>
          <!-- 2026-11-15：三列改成「人话 / 结论 / 实际值」。
               原来第一列是机器语法（`str: …`），用户扫一眼第一列全是符号就放弃了；
               现在第一列是"这条在验什么"，原文退到第三列小字（要核对时看得到）。 -->
          <ul v-if="runOf(doc, s).results.length" class="plan-run-list">
            <li v-for="(r, ri) in runOf(doc, s).results" :key="'run' + ri" class="plan-run-item" :class="r.state">
              <span class="plan-run-tag">{{ stateText(r.state) }}</span>
              <span class="plan-run-plain">{{ runPlain(r) }}</span>
              <span class="plan-run-detail">{{ r.detail }}</span>
              <span class="plan-run-raw">{{ r.raw }}</span>
            </li>
          </ul>
          <div v-if="runOf(doc, s).advanced" class="plan-run-advanced">已写成“完成”，证据：{{ s.evidence }}</div>
        </div>

        <div class="plan-text" v-if="textTarget && textTarget.file === doc.file && textTarget.stageId === s.id">
          <textarea class="plan-ta font-[inherit]" v-model="text" rows="2"
            :aria-label="textTarget.action === 'reject' ? '打回理由' : '修改内容'"
            :placeholder="textTarget.action === 'reject' ? '打回理由（必填）：哪里不成立、要改成什么样' : '改哪一句、改成什么'"></textarea>
          <div class="plan-text-acts">
            <Button variant="ghost" size="tool" @click="closeText()">取消</Button>
            <Button variant="primary" size="tool" class="pri" :disabled="busy || !text.trim()" @click="submitText()">
              {{ textTarget.action === 'reject' ? '确认打回' : '确认修改' }}
            </Button>
          </div>
        </div>
        </template>
      </div>
    </div>

    <div v-if="msg" class="plan-msg" :class="msgType">{{ msg }}</div>
  </div>
</template>

<script setup lang="ts">
import { ArrowRight, Check, ChevronDown, ChevronRight, LoaderCircle, PenLine, Play, Plus, Send, Settings, Undo2 } from 'lucide-vue-next'
import { askConfirm } from '../appConfirm'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import { renderBody } from '../markdown'
import { useWasteLedger } from '../composables/useWasteLedger'
import { projectLabel } from '../composables/useProjectNames'
import { linesToList, listToLines, missingOf, normalizeCopyRows, parseCopyTable, tableToText } from '../../shared/draftEdit'
import { explainCriteria, foldPlan } from '../../shared/criteriaExplain'
import { readUiPref, saveUiPref } from '../prefs'
import { formatEvidence, planSummary } from '../../shared/evidenceText'
import { toPlain } from '../../shared/plain'
import { describeProposeFailures } from '../../shared/planFailures'
// 2026-12-05（规划第 2 刀）：备忘正文抽「结论 / 排除 / 待拍板」做一屏裁决
import { summarizePlanMemo } from '../../shared/planMemoSummary'
// 方案拷问（2026-12-05）：规划备忘送审前要答六问；这里只在列表上标出缺项，不弹框、不拦人。
import { checkPlanInterrogation } from '../../shared/interrogation'

interface Stage {
  id: string; title: string; status: string; what: string
  approach: string[]; copyRows: string[][]; criteria: string[]
  verdict: string; rejectReason: string; evidence: string; missing: string[]
}
interface Doc { file: string; title: string; stages: Stage[] }

const emit = defineEmits<{
  (e: 'open-task', id: string): void
  // 2026-12-06（P23 · 问卷 S2=A）：已冻结的阶段卡要能"交给 DSH 做这一格"。
  // 子组件只发意图 —— 冷却/费用/总闸/上下文包都在 App 的 dispatchStage 里，不在这里另开一条派单路。
  (e: 'dispatch-stage', payload: { file: string; project: string; stage: Stage }): void
}>()

const docs = ref<Doc[]>([])
const loading = ref(false)
const busy = ref(false)
const msg = ref('')
const msgType = ref<'ok' | 'bad'>('ok')
const text = ref('')
const textTarget = ref<{ file: string; stageId: string; action: 'reject' | 'amend' } | null>(null)

/** 裁决后的即时回执（2026-11-03）：顶部一条，可顺手记成决策卡 */
const recent = ref<null | {
  action: 'pass' | 'reject' | 'amend'
  stageId: string; title: string; file: string; project: string; text: string
  recorded: boolean; decisionId: string
}>(null)
const decisionBusy = ref(false)
/** 刚操作过的那张卡闪一下（只做视觉，不参与任何判定） */
const flashKey = ref('')
let flashTimer: ReturnType<typeof setTimeout> | null = null

function statusKey(s: string): string {
  const st = String(s || '').trim()
  if (st === '已冻结') return 'frozen'
  if (st === '完成') return 'done'
  if (st === '未完成') return 'rework'
  if (st === '待裁决' || st === '待裁决（未冻结）' || st === '未冻结') return 'pending'
  return 'unknown'
}
/** 只有“还没裁决 / 被打回 / 未完成”的卡可以冻结；已冻结、完成的不再给“通过” */
function canFreeze(s: Stage): boolean {
  const st = String(s.status || '').trim()
  if (!st) return true
  return st === '待裁决' || st === '待裁决（未冻结）' || st === '未冻结' || st === '未完成'
}
/** 2026-12-02：未完成（上次推进失败）也可以直接重推 —— 数据层 `advanceStage` 本来就允许；
 *  界面此前只认「已冻结」，于是 P16 这种“判据修好了、状态还停在未完成”的卡要先点通过再推，白白多两步。 */
function canAdvanceNow(s: Stage): boolean {
  const st = String(s.status || '').trim()
  return st === '已冻结' || st === '未完成'
}
function projectOf(doc: Doc): string {
  const fromTitle = String(doc.title || '').split('·')[0].trim()
  if (fromTitle) return fromTitle
  return String(doc.file || '').replace(/\.md$/i, '')
}

/**
 * 「交给 DSH 做这一格」只对**已冻结**的阶段出现（2026-12-06 · P23 · 问卷 S2=A）。
 * 为什么不是待裁决/未完成：那两格还没被人签字，派出去等于让 agent 替人拍板；冻结过的才是"已批准的方向"。
 */
function canDispatchStage(s: Stage): boolean {
  return String(s?.status || '').trim() === '已冻结'
}

function dispatchStage(doc: Doc, s: Stage): void {
  if (!canDispatchStage(s)) return
  emit('dispatch-stage', { file: doc.file, project: projectOf(doc), stage: s })
}

/**
 * 按项目筛选（2026-11-05 暮雨第 1 条）。
 *
 * 他的问题有两半：**"是否默认显示所有项目的内容？是否支持按项目筛选？"**
 *   · 前半：是。数据层 `plans:get` 不带 file 时就把 `task-data/plans/` 下所有计划卡
 *     一次读全（这里从来不筛项目）—— 所以"默认只看一个项目"从来不是现状。
 *   · 后半：**原来没有**。8 个项目的阶段卡平铺成一条长页，翻到自己那一张全靠滚，
 *     而"项目是天然的隔离单元"（他原话）—— 阶段卡尤其如此，不同项目的 P0 压根不该并排看。
 * 默认仍是"全部"：加筛选不改默认视图，这是老规矩（旧视图永远是默认）。
 */
/**
 * 筛选的**选择要记住**（2026-11-25 补 · 暮雨在问卷 `方寸-p0-1-规划与决策-三处岔口` 选 A：
 * 「顶部下拉，记住上次选择」，验收线写明"筛完没把选择写进 prefs（重开就丢）= 违约"）。
 *
 * ⚠ 这里仍是**顶部一排 chip** 而不是 `<select>`：筛选 11-05 就做出来了（上面那段注释），
 *   把能用的东西改成一个下拉纯属折腾。用户选 A 的要害是"顶部 + 记住选择"，
 *   而"记住"原来确实没有 —— `ref('')` 每次进门都回到全部。
 */
const PLAN_PROJECT_KEY = 'fc_plan_project'
const projFilter = ref<string>(readUiPref<string>(PLAN_PROJECT_KEY, ''))
watch(projFilter, (v) => saveUiPref(PLAN_PROJECT_KEY, v))

const planProjects = computed(() => {
  const s = new Set<string>()
  for (const d of docs.value) { const p = projectOf(d); if (p) s.add(p) }
  return [...s]
})
/**
 * ⚠ 记住的选择**不能把人筛进死胡同**：
 * 上次选的项目后来没计划卡了（改名 / 删卡），chip 不再渲染，
 * 而 `projFilter` 还留着那个值 → 整页空白且**没有按钮可点回"全部"**。
 * 所以"这个项目不在当前清单里"一律当"全部"处理。
 */
const visibleDocs = computed(() => {
  const p = projFilter.value
  if (!p || !planProjects.value.includes(p)) return docs.value
  return docs.value.filter((d) => projectOf(d) === p)
})
/**
 * 已完成阶段默认折叠（2026-11-08 暮雨第 8 条）。
 *
 * 原话：“作战计划已完成的一直挂在里面，没有任何折叠和归档机制，可想而知东西多了以后
 * 几百条信息占满页面有多恐怖。”
 *
 * 这一页要回答的只有一个问题：**还有哪张卡在等我裁决**。做完的卡留着是为了能回看证据，
 * 但默认摊开就把“待办”淹了。所以：done 的阶段只留头部一行，`showDone` 才展开整块；
 * 页头给“未完成 / 已完成”两个数，不用滚到底才知道还剩多少。
 */
const showDone = ref(false)
const isDone = (s: Stage): boolean => String(s.status || '').trim() === '完成'

/**
 * 单张阶段卡的展开状态（2026-11-14 · 长 Loop P2-2）。
 *
 * 为什么需要它：真数据 fangcun-base 有 12 个阶段、每阶段 15–22 行，全部铺开 466 行。
 * 「已完成」早就有折叠（showDone），但**未完成的那些是全展开的** —— 那才是"一坨"的主体。
 *
 * 默认规则：
 *   · 待裁决 → **默认展开**（那正是要人做决定的地方，不该再点一次）
 *   · 其余（待办 / 进行中 / 未填状态）→ 默认收起，只露一行摘要
 * 用户点过之后以用户的为准（`foldKey` 里记的是"用户显式改成了什么"）。
 */
const foldKey = ref<Record<string, boolean>>({})
function stageKey(doc: Doc, s: any): string { return doc.file + '::' + s.id }
function isExpanded(doc: Doc, s: any): boolean {
  const k = stageKey(doc, s)
  if (k in foldKey.value) return foldKey.value[k]
  // 没点过：**待裁决**与**已冻结**都默认展开。
  //  · 待裁决 —— 那正是要人做决定的地方，不该再点一次；
  //  · 已冻结 —— 它是"已经定下来的施工依据"，折叠起来等于把依据藏了；
  //    而且冻结卡通常只有一两行（三块已在冻结时被审过），不占地方。
  // 只折叠那些既没裁决、也不是待裁决的（草稿 / 未冻结 / 未填状态）——
  // 那些才是"一坨"的主体。
  const st = String(s?.status || '').trim()
  if (st === '待裁决' || st === '待裁决（未冻结）' || st === '未冻结') return true
  if (st === '已冻结') return true
  return false
}
function toggleStage(doc: Doc, s: any): void {
  const k = stageKey(doc, s)
  foldKey.value = { ...foldKey.value, [k]: !isExpanded(doc, s) }
}
/**
 * 点整行标题时的展开/收起（2026-12-02）。
 *
 * 为什么不是直接调 `toggleStage`：已完成的卡还有**第二道折叠**（`showDone` 总闸）。
 * 用户点标题的意图是"我要看这一张"，两步折叠会让它点一下、再点一下才开 ——
 * 那正是「点了不会展开」投诉的来源。所以：完成卡没开总闸时，一并开总闸**并**展开这一张。
 */
function toggleStageOrDone(doc: Doc, s: Stage): void {
  if (isDone(s) && !showDone.value) {
    showDone.value = true
    foldKey.value = { ...foldKey.value, [stageKey(doc, s)]: true }
    return
  }
  toggleStage(doc, s)
}

/**
 * 判据区的“减负”（2026-11-15 暮雨第 1 条）。
 *
 * 真数据里一张阶段卡的判据常常 8–20 条（`fangcun-base.md` 有单卡 19 条的），
 * 全部铺开就是他自己说的“信息堆一堆，用户直接不看”。所以：
 *   · 默认只铺前 3 条；其余折起来，但**写明还有几条**（折叠 ≠ 隐藏）；
 *   · 每条给一句人话 + 原文小字（译文在纯逻辑 `shared/criteriaExplain.ts` 里，界面不重算）。
 *
 * ⚠ 折叠状态**不落盘**：这是"这一次看这一张要不要展开"，跟 `foldKey`（整张卡展不展开）
 *   是两个维度，也跟 `showDone`（完成了没）无关。三重状态混用会让"点了没反应"。
 */
const critOpen = ref<Record<string, boolean>>({})
function critKey(doc: Doc, s: any): string { return doc.file + '::' + s.id + '::crit' }
function critHead(doc: Doc, s: Stage): string[] {
  const all = (s.criteria || []).map(String)
  if (critOpen.value[critKey(doc, s)]) return all
  return foldPlan(all).head
}
function critMore(doc: Doc, s: Stage): string {
  const all = (s.criteria || []).map(String)
  if (critOpen.value[critKey(doc, s)]) return all.length > 3 ? '收起判据（只看前 3 条）' : ''
  return foldPlan(all).moreLine
}
function toggleCrit(doc: Doc, s: Stage): void {
  const k = critKey(doc, s)
  critOpen.value = { ...critOpen.value, [k]: !critOpen.value[k] }
}
/** 一条判据 → 人话（同一条重复渲染时不必重算，Vue 会缓存模板里的结果；这里只做纯函数调用） */
function explained(raw: string): { plain: string; kindLabel: string; basis: string } {
  const e = explainCriteria(String(raw))
  return { plain: e.plain, kindLabel: e.kindLabel, basis: e.basis }
}
/** 证据行 → 去掉毫秒与 Z 的本地时间（`自检 2026-11-03T04:00:54.502Z …` → `自检 11-03 12:00 …`） */
function evidenceText(raw: string): string {
  return formatEvidence(String(raw || ''))
}
const totalStages = computed(() => visibleDocs.value.reduce((n, d) => n + d.stages.length, 0))
const doneStages = computed(() => {
  const out: Array<{ file: string; stageId: string }> = []
  for (const d of visibleDocs.value) for (const s of d.stages) if (isDone(s)) out.push({ file: d.file, stageId: s.id })
  return out
})
/** 状态计数（2026-12-02）：原来页头只算「完成 / 未完成」，把 7 张已冻结全算成未完成 —— 用户看到的数跟计划卡对不上。 */
const counts = computed(() => {
  let done = 0, frozen = 0, open = 0
  for (const d of visibleDocs.value) {
    for (const s of d.stages) {
      const st = String(s.status || '').trim()
      if (st === '完成') done++
      else if (st === '已冻结') frozen++
      else open++
    }
  }
  return { done, frozen, open }
})
/** 现在该看哪张 + 下一步点哪（2026-12-02：用户原话“我根本看不懂…不知道那些是做什么的”）。
 *  优先级：待裁决（只有人能做的，排最前）> 未完成（上次推进失败，要重跑）> 已冻结（已裁决通过，下一步跑判据）。
 *  只在**当前筛选**里找；跨项目时按计划卡顺序取第一张，并把项目名带出来。 */
function todayLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** 2026-12-06（用户：「作战计划要深度重做，我可以看懂而且真正有用，不要天天判据判据判据」）：
 *  默认视图只回答四件事 —— 现在做哪段 / 你要做什么 / 这段做完算什么样 / AI 自检过了没。
 *  机器判据退到「全部阶段」里，用户不展开就看不到。 */
const allOpen = ref(false)
const nowFull = computed(() => {
  const isPendingStatus = (st: string): boolean =>
    st === '待裁决' || st === '待裁决（未冻结）' || st === '未冻结' || !st
  const rank = (st: string): number => {
    if (isPendingStatus(st)) return 0       // 只有人能做的，排最前
    if (st === '未完成') return 1
    if (st === '已冻结') return 2
    return 9
  }
  let best: { rank: number; doc: Doc; stage: Stage; status: string } | null = null
  for (const d of visibleDocs.value) {
    for (const s of d.stages) {
      const st = String(s.status || '').trim()
      const r = rank(st)
      if (r > 2) continue
      if (!best || r < best.rank) best = { rank: r, doc: d, stage: s, status: st }
    }
  }
  if (!best) return null
  const run = runOf(best.doc, best.stage)
  const total = run ? run.results.length : (best.stage.criteria || []).length
  const passed = run ? run.results.filter((x: any) => x.state === 'pass').length : 0
  const failed = run ? run.results.filter((x: any) => x.state === 'fail').length : 0
  const pending = isPendingStatus(best.status)
  const checksText = pending
    ? '等你点头后才跑'
    : !run
      ? '还没跑'
      : run.loading
        ? '正在跑…'
        : run.error
          ? '没跑成：' + run.error
          : run.blocked
            ? `${passed}/${total} 通过 · 还有 ${failed} 条没过`
            : `${passed}/${total} 通过`
  // 「做完算什么样」只给人话：取前 3 条判据的**译文**（不显示机器原文）。
  const donePlain = (best.stage.criteria || [])
    .slice(0, 3)
    .map((c: any) => explained(String(c)).plain)
    .filter(Boolean)
  const action = pending
    ? '看一眼：同意就点「通过（冻结）」；不同意就点「打回」写一句哪里不对'
    : best.status === '完成'
      ? '不用你动 —— 这段已经收口'
      : '点「跑验收」；全过后点「确认这一段做完」'
  const why = String(best.stage.what || '').trim()
    || (pending ? 'AI 提了这一段，等你点头它才开始做' : '它是计划里还没收口的第一段')
  return { ...best, run, total, passed, failed, checksText, isPending: pending, action, why, donePlain }
})
/**
 * 「接下来」栏（2026-12-06 · 小样三栏）：当前筛选里、除「现在」以外还没收口的阶段，最多 3 段。
 *
 * 为什么不再只取「同一份计划里现在之后的那几张」：
 * 三栏要回答"整条路排到哪"，而用户手上是跨项目的（司天 / 绒花墨坊 / 方寸）。
 * 排序：已冻结（只等执行）→ 未完成（要重跑）→ 其余（还没排）；同档按文件名 + 阶段号，
 * 同一份数据永远同一个顺序（不靠"谁先读到"）。
 */
const nextStages = computed(() => {
  const n = nowFull.value
  const out: Array<{ doc: Doc; s: Stage }> = []
  for (const d of visibleDocs.value) {
    for (const s of d.stages) {
      if (isDone(s)) continue
      if (n && d.file === n.doc.file && s.id === n.stage.id) continue
      out.push({ doc: d, s })
    }
  }
  const rank = (s: Stage): number => {
    const st = String(s.status || '').trim()
    if (st === '已冻结') return 0
    if (st === '未完成') return 1
    return 2
  }
  out.sort((a, b) => rank(a.s) - rank(b.s)
    || a.doc.file.localeCompare(b.doc.file)
    || String(a.s.id).localeCompare(String(b.s.id)))
  return out.slice(0, 3)
})

/** 上坡 / 下坡（Basecamp Hill Chart 的照抄）：待裁决 = 还在解问题，已冻结 = 只剩执行 */
function hillOf(status: string): { text: string; cls: string } {
  const st = String(status || '').trim()
  if (st === '已冻结' || st === '未完成') return { text: '下坡 · 只剩执行', cls: 'down' }
  return { text: '上坡 · 还在解问题', cls: 'up' }
}

/** 这一段的「做完算什么样」：取前 2 条判据的**人话**；没有判据就退到做什么 / 一句默认，不编 */
function doneOf(s: Stage): string {
  const plains = (s.criteria || [])
    .slice(0, 2)
    .map((c: any) => explained(String(c)).plain)
    .filter(Boolean)
  if (plains.length) return plains.join('；')
  const what = String(s.what || '').trim()
  if (what) return what
  return '按这一段的自检项逐条验；全过才算完'
}
function doneText(n: NonNullable<typeof nowFull.value>): string {
  return n.donePlain.length ? n.donePlain.join('；') : doneOf(n.stage)
}

/** 「接下来」每张卡的一句「为什么排这里」—— 按状态说人话，不讲日期也不讲判据 */
function whyNext(s: Stage): string {
  const st = String(s.status || '').trim()
  if (st === '待裁决' || st === '待裁决（未冻结）' || st === '未冻结') return '也等你拍板；`现在` 那段收口后接它。'
  if (st === '未完成') return '上次没收口；重跑验收就能收口。'
  if (st === '已冻结') return '方向已经定了，只等跑验收收口。'
  return '还没排到；先看「现在」那段。'
}
function openStage(doc: Doc, s: Stage): void {
  allOpen.value = true
  foldKey.value = { ...foldKey.value, [stageKey(doc, s)]: true }
  void nextTick(() => scrollToStage(stageKey(doc, s)))
}

function flash(key: string): void {
  flashKey.value = key
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { flashKey.value = ''; flashTimer = null }, 2500)
}

// 投入产出账（P5）：只读；三格取不到就不渲染那一格
const { wasteLedger, wasteError, loadWasteLedger } = useWasteLedger()

/**
 * 投入产出账默认收起（2026-11-15 暮雨第三次：「界面依然很不美观」）。
 *
 * 为什么不是"再调调样式"：这一块在首屏占掉近一屏，而**它不是这一页的动作** ——
 * 进来是来裁决/推格的，账是"回头看"的参考。它把真正的阶段卡顶到了折线以下。
 * 收起态仍显示三条关键读数（数字不吃亏），点一下看全部四格与"它证明不了什么"。
 *
 * ⚠ 口径不能藏：收起态那行也写着 ai-trace 的边界（`wasteBrief`）——
 *   "少占地方"不等于"少说实话"。
 */
const wasteOpen = ref(false)
/**
 * 参考区展开没有（2026-12-03 第二刀）。
 * 草案 / 规划备忘 / 投入产出账原来三块平铺在阶段卡**上面**，首屏四五块；
 * 收成一个折叠区，**默认收起** —— 进来第一眼只留"这一页干什么 / 现在哪张 / 下一步点哪" + 阶段卡。
 * 收起 ≠ 删除：三块仍在 DOM 里（`v-show`），首屏那两个跳转链接会把它展开。
 */
const refOpen = ref(false)
/** 折叠行上的摘要：有就报数，没有就说"没有"（不写"0 份"那种占位） */
const refSummary = computed(() => {
  const bits: string[] = []
  if (drafts.value.length) bits.push(`${drafts.value.length} 份草案`)
  if (memos.value.length) bits.push(`${memos.value.length} 条备忘${memoPending.value ? `（${memoPending.value} 待读）` : ''}`)
  bits.push('投入产出账')
  return bits.join(' · ')
})
/**
 * 收起态的读数组：**每条一个元素**，界面自己排（拼成一句话那种会把三条挤成一串）。
 * 2026-12-05（版式）：拆成 {标签, 值} —— 标签 muted 12、值 13 ink，扫读先看数字。
 */
const wasteBrief = computed<Array<{ label: string; value: string }>>(() => {
  const cells = wasteLedger.value?.cells || []
  // 收起态只留 2–3 个字：花费 / 产出 / 被否；展开的四格里仍是完整问句
  const short = (label: string): string => {
    if (/花了多少/.test(label)) return '花费'
    if (/产出了什么/.test(label)) return '产出'
    if (/被否/.test(label)) return '被否'
    return String(label).replace(/（[^）]*天）$/, '')
  }
  return cells.map((c: any) => ({ label: short(String(c.label)), value: String(c.value) }))
})

// ── 规划备忘（2026-11-26）────────────────────────────────────────────────
// 只读列表 + 改阅读状态；**不碰任务状态**（意思是这些不是任务）。
interface MemoRow {
  id: string; title: string; project: string; taskStatus: string
  memoStatus: '待读' | '已采纳' | '已过期'; mode: string; focus: string
  created: string; updated: string; body: string
}
const memos = ref<MemoRow[]>([])
// 2026-12-07：默认**展开**（原 false）。它是等你签字的方案，不是参考资料 ——
// 用户原话「规划备忘根本不知道在哪里看」，再收起来就等于没有入口。
// 只有几条，不会把首屏撑长；真嫌长可以手动收起（这是用户的自由，不是默认替他藏）。
const memosOpen = ref(true)
const memoOpen = ref<Record<string, boolean>>({})
const memoBusy = ref(false)
const memoPending = computed(() => memos.value.filter((m) => m.memoStatus === '待读').length)
/** 每条备忘的六问判定（body 已随列表返回，前端直接算，不新增 IPC） */
const memoIqMap = computed<Record<string, ReturnType<typeof checkPlanInterrogation>>>(() => {
  const out: Record<string, ReturnType<typeof checkPlanInterrogation>> = {}
  for (const m of memos.value) out[m.id] = checkPlanInterrogation(m.body || '')
  return out
})
const memoIq = (m: MemoRow) => memoIqMap.value[m.id] || checkPlanInterrogation(m.body || '')
// 2026-12-05（规划第 2 刀）：一屏裁决的摘要（纯函数在 shared/planMemoSummary）
const memoSumMap = computed<Record<string, ReturnType<typeof summarizePlanMemo>>>(() => {
  const out: Record<string, ReturnType<typeof summarizePlanMemo>> = {}
  for (const m of memos.value) out[m.id] = summarizePlanMemo(m.body || '')
  return out
})
const summaryOf = (m: MemoRow) => memoSumMap.value[m.id] || summarizePlanMemo(m.body || '')
/** 首屏那两个「另有…」入口：展开对应段落并滚过去（不新增页面，只把人送到已有那块） */
function scrollToBlock(sel: string): void {
  void nextTick(() => {
    const el = document.querySelector(sel)
    if (el && typeof (el as any).scrollIntoView === 'function') (el as any).scrollIntoView({ block: 'start' })
  })
}
function openMemos(): void {
  // 2026-12-03：备忘现在住在「参考」折叠区里 —— 先展开区，再滚（否则滚到一块 display:none）
  refOpen.value = true
  memosOpen.value = true
  scrollToBlock('[data-plan-memos]')
}
function openDrafts(): void {
  refOpen.value = true
  scrollToBlock('[data-plan-drafts]')
}

function memoStatusKey(s: string): string {
  if (s === '已采纳') return 'ok'
  if (s === '已过期') return 'old'
  return 'new'
}
/** 日期按**本地时区**印；认不出就写"时间不详"，不造 1970 年 */
function memoDay(v: string): string {
  const t = Date.parse(String(v || ''))
  if (!Number.isFinite(t)) return '时间不详'
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function toggleMemo(id: string): void {
  memoOpen.value = { ...memoOpen.value, [id]: !memoOpen.value[id] }
}
async function loadMemos(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.plansMemos()
    memos.value = Array.isArray(r?.memos) ? r.memos : []
    // 有待读的就默认展开 —— 这个段存在的理由就是"别让它沉下去"
    if (memoPending.value > 0) memosOpen.value = true
  } catch {
    memos.value = []
  }
}
async function setMemoStatus(id: string, status: '待读' | '已采纳' | '已过期'): Promise<void> {
  if (memoBusy.value) return
  memoBusy.value = true
  try {
    const r: any = await (window as any).tegula.plansMemoStatus({ id, status })
    if (r?.ok) {
      msg.value = `规划备忘已标为「${status}」`
      msgType.value = 'ok'
      await loadMemos()
    } else {
      msg.value = '没改成：' + (r?.error || '未知原因')
      msgType.value = 'bad'
    }
  } catch (e: any) {
    msg.value = '改备忘状态失败：' + (e?.message || e)
    msgType.value = 'bad'
  } finally {
    memoBusy.value = false
  }
}

// ── 规划草案入口（2026-11-11）────────────────────────────────────────────
// 只读草案 + 一键提成。提成必须带澄清卷（D-060 硬锁），所以先给一个「已批准的卷」下拉。
const drafts = ref<any[]>([])
const draftBroken = ref<{ file: string; why: string }[]>([])
const draftDecks = ref<{ deck: string; project: string }[]>([])
const draftDeck = ref('')
const draftBusy = ref(false)
const draftMsg = ref('')

/**
 * 草案行：**一份草案一行、全部平铺**（2026-11-25 改，卡 `a399b8e2`）。
 *
 * ## 为什么要改掉「按项目分组」
 *
 * 暮雨 2026-11-19：「fangcun-base 那一组**太难找了，三分钟才打开**（而且样式很丑）」。
 * 分组版的实际路径是：项目页 → 作战计划 → 顶部草案区 → **猜是哪一组** → 展开组 → 才看见文件。
 * 一次找一份草案要 3 层，而**组名本身还要先猜对** —— 那份草案叫
 * `fangcun-base-2026-11-15.md`，但它在「fangcun-base」组里这件事并不直观。
 *
 * ## 为什么不是简单"退回平铺"（2026-11-12 那次挨过骂）
 *
 * 那次是**每份草案连 5 格一起摊开**，进门几十行 → 「一坨文字」。
 * 这次平铺的是**行**：一份草案只占一行（文件名 / 格数 / 项目 / 可不可提 / 两个按钮），
 * 阶段仍然要点「展开阶段」才展开。所以"不再分组"不等于"又变一坨"。
 *
 * 判据（卡里写的）：找指定草案所需展开层级 > 1 的用例数 == 0；
 * 草案行缺「文件名 / 阶段数 / 可提成按钮」的条数 == 0。
 */
const draftFileOpen = ref<Record<string, boolean>>({})
const draftRows = computed(() => {
  // 排序：可提成的在前（那是要动手的），再按格数多的在前，最后按文件名稳定排序。
  // 不用"按项目分组"是因为**分组没有让任何一份草案更容易被找到** —— 见上面的注释。
  return drafts.value.slice().sort((a: any, b: any) => {
    const ra = pdReadyCount(a)
    const rb = pdReadyCount(b)
    if (ra !== rb) return rb - ra
    const sa = Array.isArray(a.stages) ? a.stages.length : 0
    const sb = Array.isArray(b.stages) ? b.stages.length : 0
    if (sa !== sb) return sb - sa
    return String(a.file || '').localeCompare(String(b.file || ''))
  })
})
function toggleDraftFile(file: string): void {
  draftFileOpen.value = { ...draftFileOpen.value, [file]: !draftFileOpen.value[file] }
}

/**
 * 提成时就地改三块（2026-11-12）。
 *
 * 三件必须成立，否则这条入口就是“改了个寂寞”：
 *   ① 缺什么要**跟着改**实时变 —— 草案里缺判据、我在框里补了，按钮必须当场出现；
 *   ② 提交出去的只能是**改过的块**（`patch`），没回到草案整份重写；
 *   ③ 草案文件一个字节不动 —— 改的是“这次要落地的内容”。
 * 「缺什么」的口径与主进程共用 `shared/draftEdit.ts`，这里不自己发明一套。
 */
type DraftBlock = 'approach' | 'copyRows' | 'criteria'
interface EditBuf { approach: string; copyRows: string; criteria: string }
const editingKey = ref('')
/** key = `文件::格号`；值是三个文本框的**原文**（提交时才转成三块） */
const editBuffers = ref<Record<string, EditBuf>>({})

const pdKey = (d: any, s: any): string => String(d?.file || '') + '::' + String(s?.id || '')

/** 逐项比对（与主进程 `diffStage` 同一判据：条数 + 每一条都要一致才算没改） */
const sameList = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((x, i) => String(x) === String(b[i]))
const sameRows = (a: string[][], b: string[][]): boolean =>
  a.length === b.length && a.every((r, i) => sameList(r.map(String), (b[i] || []).map(String)))

function bufOf(d: any, s: any): EditBuf {
  const k = pdKey(d, s)
  const cur = editBuffers.value[k]
  if (cur) return cur
  return { approach: listToLines(s?.approach), copyRows: tableToText(s?.copyRows), criteria: listToLines(s?.criteria) }
}
function pdBuffer(d: any, s: any, block: DraftBlock): string { return bufOf(d, s)[block] }

/** 文本框原文 → 这一格**合并后**的三块（判缺块用这个，不用草案原文） */
function pdMerged(s: any, buf: EditBuf): { approach: string[]; copyRows: string[][]; criteria: string[] } {
  const approach = buf.approach === '' ? [] : linesToList(buf.approach)
  const criteria = buf.criteria === '' ? [] : linesToList(buf.criteria)
  const copyRows = normalizeCopyRows(parseCopyTable(buf.copyRows))
  return { approach, criteria, copyRows }
}
function pdMissing(d: any, s: any): string[] {
  return missingOf(pdMerged(s, bufOf(d, s)))
}

/**
 * 这份草案里有几格是**三块齐全、现在就能提成**的。
 *
 * 为什么行要显示它：卡 `a399b8e2` 的判据之一是
 * 「草案行缺『文件名 / 阶段数 / 可提成按钮』三项的条数 == 0」。
 * 只在展开之后才看到"哪格能提"，等于把"要不要处理这份"的判断推后了一次点击。
 * 显示在行上 = 一眼能决定先动哪份（`draftRows` 也按它排序）。
 *
 * ⚠ 用 `pdMissing`（合并编辑框后的结果）而不是草案原文 —— 就地改过的内容要当场算数，
 *   否则会出现「框里补齐了、行上还写着不可提」这种自相矛盾。
 */
function pdReadyCount(d: any): number {
  const stages: any[] = Array.isArray(d?.stages) ? d.stages : []
  return stages.filter((s: any) => pdMissing(d, s).length === 0).length
}

/**
 * 一次提成这份草案里**所有**三块齐全的格。
 *
 * 为什么要有它：暮雨抱怨的是"找一份草案要 3 分钟"，而真正花时间的是
 * **一份草案 5 格要一格一格点 5 次**。逐格仍走同一条闸（`proposeDraft`），
 * 这里只负责按顺序跑完并把成败如实报出来 —— **不许把失败静默吞掉**。
 */
async function proposeReadyStages(d: any): Promise<void> {
  if (draftBusy.value) return
  const stages: any[] = Array.isArray(d?.stages) ? d.stages : []
  const ready = stages.filter((s: any) => pdMissing(d, s).length === 0)
  if (!ready.length) return
  draftBusy.value = true
  draftMsg.value = ''
  const okIds: string[] = []
  const failed: Array<{ id: string; reason: string }> = []
  try {
    for (const s of ready) {
      try {
        // 逐格走同一个通道（同一套签名/闸门），不另造一条批量捷径
        const patch = toPlain(pdPatch(d, s))
        const r: any = await (window as any).tegula.plansProposeFromDraft({
          draft: String(d?.file || ''), stageId: String(s?.id || ''), deck: draftDeck.value, patch,
        })
        if (r?.ok) okIds.push(String(s.id))
        else failed.push({ id: String(s.id), reason: String(r?.error || '未知原因') })
      } catch (e: any) {
        failed.push({ id: String(s.id), reason: String(e?.message || e) })
      }
    }
  } finally {
    draftBusy.value = false
  }
  const parts = [`已提成 ${okIds.length} 格`]
  if (okIds.length) parts[0] += `：${okIds.join(' / ')}`
  if (failed.length) parts.push(describeProposeFailures(failed))
  draftMsg.value = parts.join('；')
  msg.value = draftMsg.value
  msgType.value = failed.length ? 'bad' : 'ok'
  editingKey.value = ''
  await load()
  await loadDrafts()
}

/** 改了哪几块（与主进程 `diffStage` 同一口径：逐项比对，改了才叫改） */
function pdChangedBlocks(d: any, s: any): string[] {
  const buf = bufOf(d, s)
  const now = pdMerged(s, buf)
  const out: string[] = []
  if (!sameList(now.approach, (s?.approach || []).map((x: string) => String(x)))) out.push('技术方案')
  if (!sameRows(now.copyRows, s?.copyRows || [])) out.push('参照点')
  if (!sameList(now.criteria, (s?.criteria || []).map((x: string) => String(x)))) out.push('判据')
  return out
}
function pdChangedNote(d: any, s: any): string {
  const n = pdChangedBlocks(d, s)
  return n.length ? '已改：' + n.join(' / ') : ''
}

function toggleDraftEdit(d: any, s: any): void {
  const k = pdKey(d, s)
  if (editingKey.value === k) { editingKey.value = ''; return }
  // 展开时用**草案原文**铺一遍（不保留上一次的临时改动 —— 收起不等于提交，这是可预期的）
  editBuffers.value = { ...editBuffers.value, [k]: bufOf(d, s) }
  editingKey.value = k
}
function onDraftInput(d: any, s: any, block: DraftBlock, ev: Event): void {
  const el = ev.target as HTMLTextAreaElement | null
  const k = pdKey(d, s)
  const base = bufOf(d, s)
  editBuffers.value = { ...editBuffers.value, [k]: { ...base, [block]: el ? el.value : '' } }
}
function resetDraftEdit(d: any, s: any): void {
  const k = pdKey(d, s)
  editBuffers.value = {
    ...editBuffers.value,
    [k]: { approach: listToLines(s?.approach), copyRows: tableToText(s?.copyRows), criteria: listToLines(s?.criteria) },
  }
}
/** 提交给主进程的 `patch`：只放**真改过**的块（没改就不传，主进程按草案原文落） */
function pdPatch(d: any, s: any): { approach?: string[]; copyRows?: string[][]; criteria?: string[] } | undefined {
  const changed = pdChangedBlocks(d, s)
  if (!changed.length) return undefined
  const now = pdMerged(s, bufOf(d, s))
  const out: { approach?: string[]; copyRows?: string[][]; criteria?: string[] } = {}
  if (changed.includes('技术方案')) out.approach = now.approach
  if (changed.includes('参照点')) out.copyRows = now.copyRows
  if (changed.includes('判据')) out.criteria = now.criteria
  return out
}

async function loadDrafts(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.plansDrafts()
    drafts.value = Array.isArray(r?.drafts) ? r.drafts : []
    draftBroken.value = Array.isArray(r?.broken) ? r.broken : []
    draftDecks.value = Array.isArray(r?.decks) ? r.decks : []
    if (!draftDeck.value && draftDecks.value.length) draftDeck.value = draftDecks.value[0].deck
  } catch {
    drafts.value = []
  }
}

async function proposeDraft(d: any, s: any): Promise<void> {
  if (draftBusy.value) return
  draftBusy.value = true
  draftMsg.value = ''
  try {
    // ⚠ 过桥只传普通对象（裸 Vue 代理必抛 could not be cloned —— 见 AGENTS 踩坑 1）
    const patch = toPlain(pdPatch(d, s))
    const r: any = await (window as any).tegula.plansProposeFromDraft({
      draft: String(d?.file || ''), stageId: String(s?.id || ''), deck: draftDeck.value, patch,
    })
    if (r?.ok) {
      const note = r?.edit && r.edit.count ? `（提成时改过 ${r.edit.note}）` : ''
      draftMsg.value = `已提成 ${s.id} 到 ${r.planFile}${note}（状态：待裁决，等你在这里点“通过（冻结）”）`
      msg.value = draftMsg.value
      msgType.value = 'ok'
      editingKey.value = ''
      await load()
      await loadDrafts()
    } else {
      draftMsg.value = '没提成：' + (r?.error || '未知原因')
      msg.value = draftMsg.value
      msgType.value = 'bad'
    }
  } catch (e: any) {
    draftMsg.value = '提成失败：' + (e?.message || e)
  } finally {
    draftBusy.value = false
  }
}

/** 显示层把数据字段旧名“照抄点”换成参照点（解析器仍兼容旧名） */
const missLabel = (arr: string[] | undefined) => (arr || []).map((x) => x === '照抄点' ? '参照点' : x).join(' / ')

const missCount = (doc: Doc) => doc.stages.filter((s) => s.missing.length).length

/** 等你裁决的阶段卡（2026-11-02）—— 与 `shared/dailyBand` 的 PENDING 同一套词。
 *  为什么要在页面顶部数一遍：计划卡的状态词是它自己的一套，任务 7 态 / 决策 3 态里都没有“待裁决”，
 *  除了这张卡上的小胶囊，没有任何地方会告诉你"有 N 张在等你"。 */
const pendingStages = computed(() => {
  const out: Array<{ key: string; stageId: string; title: string; missing: string }> = []
  for (const d of docs.value) {
    for (const s of d.stages) {
      const st = String(s.status || '').trim()
      if (st === '待裁决' || st === '待裁决（未冻结）' || st === '未冻结') {
        out.push({
          key: d.file + '::' + s.id,
          stageId: s.id,
          title: s.title || '(无标题)',
          missing: (s.missing || []).map(x => missLabel([x])).join(' / '),
        })
      }
    }
  }
  return out
})

function scrollToStage(key: string): void {
  const el = document.querySelector('[data-stage="' + key + '"]') as HTMLElement | null
  if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

// ── P4：跑判据 / 推进一格（2026-11-02 接上界面）────────────────────────
// 结果按“文件::阶段”各存一份，不互相覆盖；**没点过就整块不渲染**（不写"未跑"占位）。
// 这两条路径是唯一会起进程的地方 —— 打开这一页（plansGet）永远不会跑判据。
interface RunState {
  loading: boolean
  results: any[]
  gate: any
  advanced: boolean
  blocked: boolean
  error: string
}

const runBusy = ref(false)
const runStates = ref<Record<string, RunState>>({})
const runKey = (doc: Doc, s: Stage): string => doc.file + '::' + s.id
function runOf(doc: Doc, s: Stage): RunState | null { return runStates.value[runKey(doc, s)] || null }

const STATE_TEXT: Record<string, string> = { pass: '通过', fail: '未过', unknown: '未判定' }
function stateText(x: string): string { return STATE_TEXT[x] || x }

function emptyRun(error = '', loading = false): RunState {
  return { loading, results: [], gate: null, advanced: false, blocked: false, error }
}

function runHead(doc: Doc, s: Stage): string {
  const r = runOf(doc, s)
  if (!r) return ''
  if (r.loading) return '正在跑 ' + s.id + ' 的判据…'
  if (r.error) return '没跑成：' + r.error
  const reason = String((r.gate && r.gate.reason) || '')
  if (r.advanced) return '判据全过，已推进成“完成”（' + reason + '）'
  if (r.blocked) return reason || '判据未过'
  return reason || '判据全过'
}

/** 判据结果的“人话”一列（2026-11-15）：同一套翻译逻辑，界面不重算口径 */
function runPlain(r: any): string {
  return explainCriteria(String(r?.raw || '')).plain
}

async function runChecks(doc: Doc, s: Stage): Promise<void> {
  if (runBusy.value) return
  const key = runKey(doc, s)
  runBusy.value = true
  runStates.value = { ...runStates.value, [key]: emptyRun('', true) }
  msg.value = ''
  try {
    const r: any = await (window as any).tegula.plansChecks({ file: doc.file, stageId: s.id })
    if (!r?.ok) {
      runStates.value = { ...runStates.value, [key]: emptyRun('读取失败：' + (r?.error || '未知错误')) }
      return
    }
    const gate = r.gate || null
    runStates.value = {
      ...runStates.value,
      [key]: {
        loading: false, results: r.results || [], gate,
        advanced: false, blocked: !(gate && gate.canAdvance), error: '',
      },
    }
    msg.value = gate && gate.canAdvance
      ? s.id + ' 判据全过 —— 可以点“确认这一段做完”'
      : s.id + ' 判据没过 —— 看下面逐条实际值'
    msgType.value = gate && gate.canAdvance ? 'ok' : 'bad'
  } catch (e: any) {
    runStates.value = { ...runStates.value, [key]: emptyRun('读取异常：' + (e?.message || e)) }
  } finally {
    runBusy.value = false
  }
}

async function advance(doc: Doc, s: Stage): Promise<void> {
  if (runBusy.value) return
  // 2026-11-03：拦“闭眼点推进”。判据不过时推进不是只读 —— 它会写“未完成 + 打回理由”，
  // 这也是用户“狂点一遍、有些通过有些没过”的现场来源。先跑判据看过结果再推进。
  if (!runOf(doc, s) && !await askConfirm(
    '还没跑验收。若判据不过，推进会把这格写成“未完成 + 打回理由”。\n\n' +
    '确定 = 现在就跑并推进；取消 = 先点“跑验收”看一眼'
  )) return
  const key = runKey(doc, s)
  runBusy.value = true
  runStates.value = { ...runStates.value, [key]: emptyRun('', true) }
  msg.value = ''
  try {
    const r: any = await (window as any).tegula.plansAdvance({ file: doc.file, stageId: s.id })
    if (!r?.ok) {
      runStates.value = { ...runStates.value, [key]: emptyRun('推进失败：' + (r?.error || '未知错误')) }
      msg.value = '没推进 ' + s.id + '：' + (r?.error || '未知错误')
      msgType.value = 'bad'
      return
    }
    runStates.value = {
      ...runStates.value,
      [key]: {
        loading: false, results: r.results || [], gate: r.gate || null,
        advanced: !!r.advanced, blocked: !!r.blocked, error: r.error || '',
      },
    }
    if (r.advanced) {
      msg.value = '已推进 ' + s.id + ' —— 判据全过，写进了“完成”'
      msgType.value = 'ok'
    } else if (r.blocked) {
      msg.value = '没推进 ' + s.id + '：判据没过，打回理由已写进卡里'
      msgType.value = 'bad'
    } else {
      msg.value = '没推进 ' + s.id + '：' + (r.error || '闸门拒绝')
      msgType.value = 'bad'
    }
    // 结果块里的“证据”要靠重读后的对象，所以推进后一律重读（不自己拼状态）
    await load()
  } finally {
    runBusy.value = false
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const r: any = await (window as any).tegula.plansGet()
    docs.value = r?.ok ? (r.docs || []) : []
    if (!r?.ok) msg.value = '读取失败：' + (r?.error || '未知错误')
  } catch (e: any) {
    docs.value = []
    msg.value = '读取异常：' + (e?.message || e)
    msgType.value = 'bad'
  } finally {
    loading.value = false
  }
}

function openText(doc: Doc, s: Stage, action: 'reject' | 'amend'): void {
  textTarget.value = { file: doc.file, stageId: s.id, action }
  text.value = ''
  msg.value = ''
}
function closeText(): void { textTarget.value = null; text.value = '' }

async function verdict(doc: Doc, s: Stage, action: 'pass' | 'reject' | 'amend', why = ''): Promise<void> {
  if (busy.value) return
  busy.value = true
  msg.value = ''
  try {
    const r: any = await (window as any).tegula.plansVerdict({
      file: doc.file, stageId: s.id, action, text: why,
    })
    if (!r?.ok) {
      msg.value = '没写成：' + (r?.error || '未知错误')
      msgType.value = 'bad'
      return
    }
    // 三种动作各自一句话（也让"三个分支"在源码里看得见，不是靠三元表达式糊过去）
    if (action === 'pass') msg.value = `已冻结 ${s.id}`
    else if (action === 'reject') msg.value = `已打回 ${s.id}——理由已写进卡里`
    else if (action === 'amend') msg.value = `已记录修改 ${s.id}——状态退回未冻结`
    msgType.value = 'ok'
    // 顶部回执 + 卡片闪一下：点完必须“看得见”，不能只靠页面底部那行字
    recent.value = {
      action, stageId: s.id, title: s.title || '', file: doc.file,
      project: projectOf(doc), text: why, recorded: false, decisionId: '',
    }
    flash(runKey(doc, s))
    textTarget.value = null
    text.value = ''
    await load()
  } finally {
    busy.value = false
  }
}

/**
 * 把刚发生的一次裁决记成决策卡（2026-11-03，暮雨第 4 条“没人提醒我记”）。
 * 只走既有 `decisionAdd`，不新开写口；内容/项目/出处全预填，一键落盘。
 * 计划卡裁决本身就是“定下来的事”，这是最该顺手记决策的地方。
 */
async function recordDecision(): Promise<void> {
  const r0 = recent.value
  if (!r0 || decisionBusy.value || r0.recorded) return
  decisionBusy.value = true
  try {
    const actionText = r0.action === 'pass' ? '通过（冻结）' : r0.action === 'reject' ? '打回' : '记录修改'
    const detail = r0.text ? `（${r0.text}）` : ''
    const r: any = await window.tegula.decisionAdd({
      内容: `${r0.stageId} ${r0.title}：${actionText}${detail}`,
      日期: todayLocal(),
      项目: r0.project,
      出处: '作战计划裁决 · ' + r0.file,
      备注: '由作战计划页在裁决后一键记录',
    })
    if (r?.ok) {
      r0.recorded = true
      r0.decisionId = String(r.id || '')
      msg.value = `已记决策卡 ${r0.decisionId}（在“决策”页可查）`
      msgType.value = 'ok'
    } else {
      msg.value = '记决策卡失败：' + (r?.error || '未知原因')
      msgType.value = 'bad'
    }
  } catch (e: any) {
    msg.value = '记决策卡异常：' + (e?.message || e)
    msgType.value = 'bad'
  } finally {
    decisionBusy.value = false
  }
}

function submitText(): void {
  const t = textTarget.value
  if (!t) return
  const doc = docs.value.find((d) => d.file === t.file)
  const s = doc?.stages.find((x) => x.id === t.stageId)
  if (doc && s) void verdict(doc, s, t.action, text.value.trim())
}

onMounted(() => { void load(); void loadWasteLedger(); void loadDrafts(); void loadMemos() })
</script>
