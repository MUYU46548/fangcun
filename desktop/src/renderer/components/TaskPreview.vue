<!--
  任务预览弹窗（2026-10-31 · 渲染层拆分“浮层刀”第一块）

  **边界**：与 `BoardView.vue` / `LogsView.vue` 同一套 —— 组件只“显示 + 收集意图”，
  状态与动作留在 App。父组件用 `reactive()` 包一个 `taskPreviewCtl` 传进来，
  组件用 `toRef` 接状态、直接解构接函数。

  ⚠ 弹窗由父组件 `v-if="previewTask"` 决定挂不挂；组件内部保留同一守卫，
    这样单独使用也不会渲染空壳。

  ⚠ 这里**不许**用 Tailwind 工具类：`tailwind.config.js` 的 content 只覆盖
    `src/renderer/components/`，但这条纪律仍按 views/ 的同款执行 —— 样式全在 app.css。
-->
<template>
  <div id="roverlay" class="overlay" v-if="previewTask" @mousedown.self="previewTask = null">
    <div id="rmodal">
      <h3>
        {{ previewTask.title || previewTask.id }}
        <span class="st" :class="'st-' + statusClass(previewTask.status)">{{ previewTask.status }}</span>
      </h3>
      <!-- 2026-12-26（卡 f92cc012）：一开口就说清“这是要你决定的事 + 签完写哪” -->
      <div v-if="decisionHint" class="preview-decide" data-preview-decide>
        <b>这是要你决定的事</b>{{ decisionHint }}
      </div>
      <div class="meta">
        <div><span class="k">ID</span><span class="v">{{ previewTask.id }}</span></div>
        <div><span class="k">项目</span><span class="v">{{ projectLabel(previewTask.project) || '—' }}</span></div>
        <div><span class="k">优先级</span><span class="v">{{ priorityLabel(previewTask.priority) }}</span></div>
        <div v-if="previewTask.assignee"><span class="k">指派</span><span class="v">{{ previewTask.assignee }}</span></div>
        <div><span class="k">时间</span><span class="v">{{ previewTimeLabel(previewTask) }}</span></div>
        <div v-if="previewTask.batch"><span class="k">批次</span><span class="v">{{ previewTask.batch }}</span></div>
        <!-- 返工归因（2026-10-06 卡 003）：表单里能填，这里也得看得见 —— 否则填完等于石沉大海 -->
        <div v-if="previewTask.attribution"><span class="k">返工归因</span><span class="v">{{ previewTask.attribution }}</span></div>
        <div v-if="previewTask.archived"><span class="k">来源</span><span class="v"><Archive :size="14" aria-hidden="true" /> 已归档</span></div>
        <div><span class="k">创建</span><span class="v">{{ formatDate(previewTask.created) }}</span></div>
        <div><span class="k">更新</span><span class="v">{{ formatDate(previewTask.updated) }}</span></div>
      </div>
      <!-- 2026-12-25（筹划 sh-20261223-20lqur）：在等谁 + 出处 + 可判“此项无效”；
           显式答“无”和改前旧卡的“未填”分开显示。 -->
      <div class="blk-row" data-task-blockers>
        <span class="k">在等谁</span>
        <span class="v">
          <template v-if="previewWaiting.known">
            <template v-if="previewWaiting.entries.length">
              <span v-for="e in previewWaiting.entries" :key="e.key" class="blk-chip-wrap">
                <button v-if="e.kind === 'task' && e.blockerId" type="button" class="blk-chip"
                  :title="'跳到挡着它的那张卡：' + e.blockerId"
                  @click="openTaskById(e.blockerId)">
                  <span class="blk-t">{{ e.target }}</span>
                  <i v-if="e.status" class="blk-st">{{ e.status }}</i>
                </button>
                <span v-else class="blk-chip is-static">
                  <span class="blk-t">{{ e.target }}</span>
                  <i class="blk-st">{{ e.targetKind }}</i>
                </span>
                <span v-if="e.source" class="blk-src" :data-task-blocker-source="e.key">出处：{{ e.source }}</span>
                <Button variant="ghost" size="tool" :data-task-blocker-not="e.key"
                  title="判定此项为无效阻塞：撤掉这一条并留痕"
                  @click="removePreviewBlocker(e)">此项无效</Button>
              </span>
            </template>
            <span v-else-if="previewWaiting.explicit === 'none'" class="blk-none" data-task-blocker-none>无（新建卡时答的）</span>
            <span v-else class="blk-none" data-task-blocker-unfilled>未填（改前建的旧卡）</span>
          </template>
          <span v-else class="blk-none" title="在等谁还没读到，不写“没被挡”">读不到{{ previewWaiting.error ? '：' + previewWaiting.error : '' }}</span>
        </span>
      </div>
      <!-- 2026-12-29：卡级“等规划”阻塞 —— 一句话记进 flags.yaml（subject=卡 id、target=规划:<项目>）；
           去阻塞页点“开规划”带着这句去规划，答卷签收后自动解除。只记关系，不派单、不改卡状态。 -->
      <div class="blk-row blk-planwait" data-task-planwait>
        <span class="k">记阻塞</span>
        <span class="v">
          <select v-model="planWaitKind" class="blk-planwait-i" data-task-planwait-type aria-label="在等谁的类型">
            <option v-for="o in WAIT_KIND_OPTIONS" :key="o.k" :value="o.k">{{ o.label }}</option>
          </select>
          <input v-if="planWaitKind !== 'plan'" v-model="planWaitName" class="blk-planwait-i" data-task-planwait-name
            placeholder="在等谁的名字" />
          <input v-model="planWaitText" class="blk-planwait-i" data-task-planwait-text
            placeholder="一句话：缺什么规划" @keyup.enter="savePlanWait" />
          <Button variant="ghost" size="tool" data-task-planwait-add
            :disabled="!planWaitText.trim() || (planWaitKind !== 'plan' && !planWaitName.trim()) || planWaitSaving"
            @click="savePlanWait">记成阻塞</Button>
          <span class="blk-src">只记阻塞；去阻塞页点“开规划”带着这句去规划，答卷签收后自动解除</span>
        </span>
      </div>
      <!-- 上次驳回（2026-10-30 暮雨第 2 条）：理由可选、可改、退回返工后仍在卡上。
           没有理由也如实说“当时没写理由”—— 那不是"没问题"。 -->
      <div class="reject-block" v-if="rejectReasonOf(previewTask) || previewTask.reject_at || previewTask.status === '驳回'">
        <label>
          上次驳回
          <span v-if="previewTask.reject_at" class="reject-at">· {{ formatDateTime(previewTask.reject_at) }}</span>
        </label>
        <template v-if="rejectEdit">
          <textarea v-model="rejectEditText" class="reject-edit font-[inherit]" rows="2"
            placeholder="哪里不行 / 要改成什么样（可以留空）"></textarea>
          <div class="reject-acts">
            <Button variant="ghost" size="tool" @click="rejectEdit = false">取消</Button>
            <Button variant="success" size="tool" class="ok" :disabled="rejectSaving" @click="saveRejectEdit">{{ rejectSaving ? '保存中…' : '保存理由' }}</Button>
          </div>
        </template>
        <template v-else>
          <div class="reject-text">{{ rejectReasonOf(previewTask) || '（当时没写理由）' }}</div>
          <Button class="reject-edit-btn" variant="ghost" size="sm" title="改这条驳回理由（不影响状态）"
            @click="startRejectEdit"><Pencil :size="14" aria-hidden="true" /> 改理由</Button>
        </template>
      </div>
      <!-- 开工拷问（2026-11-28）：agent 侧已硬拦；人侧也要能一眼看到“这张卡答了没”。
           ⚠ 只显示状态，不阻止用户改卡 —— 闸只下在 agent 入口（MCP / CLI done）。 -->
      <div class="iq-badge" :class="iqCheck.ok ? 'ok' : 'warn'" v-if="iqVisible">
        <template v-if="iqCheck.ok"><Check :size="14" aria-hidden="true" /> 开工拷问：6 答齐全</template>
        <template v-else><TriangleAlert :size="14" aria-hidden="true" /> 开工拷问：{{ iqCheck.error }}</template>
      </div>
      <!-- 方案拷问（2026-12-05 · 卡 `方案拷问闸…d3b4dd11`）：规划备忘是**方案**，送审前要有六答。
           界面只标红，不弹框、不拦人改卡 —— 闸下在 agent 入口（MCP）。 -->
      <div class="iq-badge" :class="planIqCheck.ok ? 'ok' : 'warn'" v-if="planIqVisible" data-plan-iq>
        <template v-if="planIqCheck.ok"><Check :size="14" aria-hidden="true" /> 方案拷问：6 答齐全</template>
        <template v-else><TriangleAlert :size="14" aria-hidden="true" /> 方案拷问：{{ planIqCheck.error }}</template>
      </div>
      <!-- 拷问回合（2026-12-21 · 第二刀）：只读显示方寸当前回合状态；深入拷问是用户点开才开付费会话 -->
      <div class="iq-round-bar" :class="iqRoundClass" v-if="iqRoundVisible" data-iq-round>
        <span class="iq-round-k">拷问回合</span>
        <span class="iq-round-text">{{ iqRoundText }}</span>
        <Button class="iq-round-deep" variant="ghost" size="tool" cost
          :title="'点开才会新建一个单独的 DSH 拷问会话（二次意见）；不点不会发提示词、不会花钱'"
          @click="startDeepInterrogation(previewTask)"><Search :size="14" aria-hidden="true" /> 深入拷问</Button>
      </div>
      <div class="body" v-if="previewTask.body">
        <label>正文</label>
        <div class="body-text markdown" v-html="renderBody(previewTask.body)" @change="onBodyChange"></div>
      </div>
      <!-- 计划与实际的对照镜（卡 20261027-004 阶段一）：
           把这张卡的“方案”与“结果记录”**原样并排**，不加工不总结。
           为什么放在详情里而不是新开一页：这张卡的要求是“能从任何一张卡并排取出”，
           那就该出现在任何一张卡都有的地方。
           ⚠ 缺一半时明说缺哪一段 —— 空着和“根本没写”在界面上长得一样，是两件事。 -->
      <div class="mirror" v-if="mirror && (mirror.plan.text || mirror.actual.text)">
        <label>计划 vs 实际 <span class="mirror-hint">原样并排，不加工</span></label>
        <div class="mirror-cols">
          <div class="mirror-col">
            <div class="mirror-head">
              方案 <span v-if="mirror.plan.text">{{ mirror.plan.len }} 字</span>
            </div>
            <div class="mirror-text markdown" v-if="mirror.plan.text" v-html="renderBody(mirror.plan.text)"></div>
            <div class="mirror-missing" v-else>这张卡没有“方案”这一段</div>
          </div>
          <div class="mirror-col">
            <div class="mirror-head">
              结果记录 <span v-if="mirror.actual.text">{{ mirror.actual.len }} 字</span>
            </div>
            <div class="mirror-text markdown" v-if="mirror.actual.text" v-html="renderBody(mirror.actual.text)"></div>
            <div class="mirror-missing" v-else>这张卡没有“结果记录”这一段</div>
          </div>
        </div>
        <div class="mirror-caveat">{{ LEN_CAVEAT }}</div>
      </div>
      <!-- 架构图（2026-10-13 暮雨第 2 条 · 方案 A）：frontmatter 的 `架构` 是
           LayerDiagramSpec 的 JSON，交给 shared/layerDiagram 的纯函数画成 SVG。
           ⚠ JSON 读不出来要**说人话**，绝不静默留白 —— 否则用户以为"填了没生效"。 -->
      <div class="arch-section" v-if="previewArch.state !== 'none'">
        <label>架构图</label>
        <div v-if="previewArch.state === 'ok'" class="arch-svg" v-html="previewArch.svg"></div>
        <!-- archify 技能卡：照实说明，**不硬转、也不误报"读不出来"**（2026-10-14 清单第 9 条） -->
        <div v-else-if="previewArch.state === 'archify'" class="arch-error arch-archify">
          这是一张 <b>archify 技能卡</b>（<code>{{ previewArch.archify?.type }}</code><template
            v-if="previewArch.archify?.views"> · {{ previewArch.archify?.views }} 个视图</template><template
            v-if="previewArch.archify?.counts"> · {{ previewArch.archify?.counts }}</template>）。
          它的格式与方寸的分层架构图不是一回事，所以这里不画图（硬转会丢信息）；
          结构摘要见正文，原始 JSON 完整存在“架构”字段里。
        </div>
        <div v-else class="arch-error">架构图 JSON 读不出来：{{ previewArch.error }}</div>
      </div>
      <div class="logs-section" v-if="previewTask">
        <label>关联日志 ({{ taskLogs.length }})</label>
        <div class="task-logs-list">
          <!-- 2026-09-28 用户：这条列表项此前**没有任何点击处理器** —— 单击、双击都没反应，
               人只能反复点、以为是双击才行。现在单击 = 打开只读预览（与日志页一致）。 -->
          <div v-for="log in taskLogs" :key="log.id" class="task-log-item"
            title="点击查看这条日志"
            @click="openLogPreview(log)">
            <span class="log-status-badge" :class="logStatusClass(log)">{{ logStatusLabel(log) }}</span>
            <div class="task-log-main">
              <div class="task-log-title">{{ log.title || '(无标题)' }}</div>
              <div class="task-log-meta" :title="log.created">{{ formatDateTime(log.created) }}</div>
            </div>
            <Button
              v-if="log.status !== 'completed' && log.status !== 'archived'"
              class="task-log-done" variant="ghost" size="tool"
              title="一键标记完成（默认保留 7 天）—— 完成后这里会变成“撤销”"
              @click.stop="quickCompleteLog(log)"
            ><Check :size="14" aria-hidden="true" /> 完成</Button>
            <!-- 2026-10-21 暮雨第 1 条：这里原来只有“✓ 完成”，一旦点错（无二次确认），
                 该行就**只剩一个状态角标**，撤销得跑去日志页翻分区找那条卡 ——
                 这就是"撤销按钮在（但不在我眼前）"。误操作的正解是原地回退。 -->
            <Button
              v-else
              class="task-log-done" variant="ghost" size="tool"
              title="撤销完成 / 归档，退回“待处理”（只改状态，不删文件）"
              @click.stop="reopenLogItem(log.id)"
            ><Undo2 :size="14" aria-hidden="true" /> 撤销</Button>
          </div>
          <div v-if="!taskLogs.length" class="hint">该任务暂无关联日志</div>
        </div>
        <button class="add-note-btn" @click="openLogForTask(previewTask.id)">+ 写一条执行日志</button>
      </div>
      <!-- Git 联动（卡 017，2026-10-06）：这张卡存续期间它所属仓库的提交 + 提到本卡 ID 的提交。
           只读 git log；读不到就照实说原因（没归属项目 / 没登记工作目录 / 不是 git 仓库）。 -->
      <div class="logs-section gitlink-section" v-if="previewTask">
        <label>
          相关提交
          <span v-if="taskCommits && taskCommits.repo" class="gitlink-repo">{{ taskCommits.repo }}</span>
        </label>
        <div v-if="taskCommitsLoading" class="hint">读取中…</div>
        <template v-else-if="taskCommits">
          <div v-if="taskCommits.note" class="hint">{{ taskCommits.note }}</div>
          <template v-else>
            <div v-if="(taskCommits.mentioned || []).length" class="gitlink-list">
              <div class="gitlink-head">提交信息里提到本卡（{{ taskCommits.mentioned.length }}）</div>
              <div v-for="c in taskCommits.mentioned" :key="'m-' + c.hash" class="gitlink-row">
                <span class="gl-short">{{ c.short }}</span>
                <span class="gl-subject" :title="c.subject">{{ c.subject }}</span>
                <span class="gl-date">{{ c.date ? formatDate(c.date) : '—' }}</span>
              </div>
            </div>
            <div v-if="(taskCommits.commits || []).length" class="gitlink-list">
              <div class="gitlink-head">卡片存续期间的提交（{{ taskCommits.commits.length }}）</div>
              <div v-for="c in taskCommits.commits" :key="'c-' + c.hash" class="gitlink-row">
                <span class="gl-short">{{ c.short }}</span>
                <span class="gl-subject" :title="c.subject">{{ c.subject }}</span>
                <span class="gl-date">{{ c.date ? formatDate(c.date) : '—' }}</span>
              </div>
            </div>
            <div v-if="!(taskCommits.mentioned || []).length && !(taskCommits.commits || []).length" class="hint">
              这段时间里这个仓库没有提交，提交信息里也没提到 {{ previewTask.id }}
            </div>
          </template>
        </template>
      </div>
      <div class="acts task-acts">
        <div class="acts-group">
          <span class="acts-label">流转</span>
          <!-- 2026-11-22 暮雨：「直接驳回，然后 AI 去读驳回的卡（且优先读）。只留驳回就够了，为什么一直退待办？」
               完成卡只给「驳回」这一条流转出口；退回待办只在归档还原那条路上还保留。 -->
          <Button
            variant="danger" size="tool"
            v-if="previewTask.status === '完成'"
            class="danger"
            title="驳回这张完成卡：写清哪里不行；AI 会直接读这张卡返工（不用退回待办）"
            @click="openDirectReject(previewTask)"
          ><Undo2 :size="14" aria-hidden="true" /> 驳回</Button>
          <!-- 终态的“删除”不放这里：它与“操作”组里那个删除按钮重复（用户 2026-09-25 第 5 条）。
               底部“操作”组的删除对任何状态都在，单一入口，不重复。
               2026-10-06 用户报“驳回任务只能还原和归档，为了省事点了归档”——
               删除其实在下面“操作”组，但流转组只摆两个按钮时，人不会往下找。
               所以这里补一句**出路提示**（不加第三个按钮）：三种去向 + 各自后果一次说清。 -->
          <span v-if="previewTask.status === '完成' || previewTask.status === '驳回'" class="acts-hint">
            <template v-if="previewTask.status === '驳回'">
              驳回不是终态：AI 下次取活会直接读这张卡和理由返工，不用退回待办｜不要了就走“归档”或“删除”
            </template>
            <template v-else>
              驳回 = 这张卡没过关，AI 会直接读它返工（不用退回待办）｜先收起就走“归档”（文件移进 archive/，随时能还原）｜不要了就走下面“操作”组最右的“删除”（进回收站，可找回）
            </template>
          </span>
          <template v-else>
            <!-- 验收裁决弹窗（accept / reject + 驳回理由）此前**没有任何入口** ——
                 后端 review:accept / review:reject 通道齐全，openReview 也写好了，
                 但没人调用它。这里补上正式入口：待验收任务可走完整裁决流程，
                 不想走流程的仍可用下面的“完成/驳回”直达。 -->
            <!-- 2026-10-25（暮雨第 1 条）：待审批卡此前**没有正向出口** —— 只有下面两个
                 forceClose 按钮（跳过流程、不写结论），用户原话“要么完成要么驳回，
                 没有其他去处，理由都填不了”。现在待审批与待验收共用同一个裁决弹窗：
                 待审批 →“批准”转正为“待办”/“驳回”；待验收 →“通过”/“驳回”。
                 理由一律写入结果记录，卡片上查得到。 -->
            <Button
              variant="primary" size="tool"
              v-if="previewTask.status === '待验收' || previewTask.status === '待审批'"
              class="pri"
              :title="previewTask.status === '待审批'
                ? '审批裁决：批准转正为“待办”/ 驳回（驳回必须填理由，会写进结果记录）'
                : '正式验收裁决：通过 / 驳回（驳回必须填理由，会写进结果记录）'"
              @click="openReview(previewTask)"
            ><Scale v-if="previewTask.status === '待审批'" :size="14" aria-hidden="true" /><CircleCheck v-else :size="14" aria-hidden="true" />{{ previewTask.status === '待审批' ? '审批裁决' : '验收裁决' }}</Button>
            <Button
              variant="success" size="tool"
              class="ok"
              title="直接标记完成（跳过验收，适用于挂死/废弃任务）"
              @click="forceCloseTask(previewTask, '完成')"
            ><Check :size="14" aria-hidden="true" /> 完成</Button>
            <Button
              variant="danger" size="tool"
              class="danger"
              title="直接驳回（不要求先到待验收；理由可选，会留在卡上）"
              @click="openDirectReject(previewTask)"
            ><X :size="14" aria-hidden="true" /> 驳回</Button>
          </template>
          <Button
            variant="primary" size="tool"
            v-if="smapProposal.ok"
            class="pri"
            :title="previewTask.status === '完成'
              ? '把这张卡里的结构地图写入项目方针卡：写前备份、写后读回，只替换「## 结构地图」一节'
              : '签字并应用：先把这张卡标为完成（= 你的签字），再把结构地图写入项目方针卡（写前备份、写后读回）'"
            @click="signAndApplySmap(previewTask)"
          ><Map :size="14" aria-hidden="true" />{{ previewTask.status === '完成' ? '应用结构地图' : '签字并应用结构地图' }}</Button>
          <Button
            variant="warning" size="tool"
            class="warning"
            title="移入归档视图（文件移到 task-data/archive/）。任何状态都可以归档"
            @click="archiveTask(previewTask)"
          ><Archive :size="14" aria-hidden="true" /> 归档</Button>
        </div>
        <div class="acts-group">
          <span class="acts-label">操作</span>
          <Button variant="success" size="tool" class="ok" title="编辑任务的全部字段" @click="openEdit(previewTask)"><Pencil :size="14" aria-hidden="true" /> 编辑</Button>
          <Button variant="ghost" size="tool" title="指派开始/截止时间（时间段会显示在日历上）" @click="openCalAssignTask(previewTask)"><Calendar :size="14" aria-hidden="true" /> 指派时间</Button>
          <Button variant="ghost" size="tool" title="复制任务 ID" @click="copyId(previewTask.id)"><ClipboardList :size="14" aria-hidden="true" /> ID</Button>
          <Button variant="ghost" size="tool" title="在文件管理器中定位这个任务的 markdown 文件" @click="openTaskFile(previewTask)"><FileText :size="14" aria-hidden="true" /> 文件</Button>
          <Button variant="ghost" size="tool" title="复制一份任务" @click="copyTaskClick(previewTask.id)"><Copy :size="14" aria-hidden="true" /> 副本</Button>
          <!-- 2026-11-15 暮雨：「设计类卡的复制为派工单在哪里？」——
               它原来**只在右键菜单里**，而右键菜单没有任何视觉提示，等于藏起来了。
               放到详情弹窗「操作」行：打开一张卡就能看见（这是人找动作时最先看的地方）。
               卡上没有 `澄清: <卷>` 时点了会 toast 说明为什么不行 —— 那是设计，不是坏。 -->
          <Button variant="ghost" size="tool" title="拼一份可直接粘给 agent 的派工单（六字段 + 约束卡 + 验收四条；设计类卡另带前端施工纪律 R1–R5）"
            @click="copyTaskAsDispatch(previewTask)"><ClipboardCopy :size="14" aria-hidden="true" /> 派工单</Button>
          <Button variant="danger" size="tool" class="danger" title="删除任务（会进入 trash，可人工找回）" @click="deleteTask(previewTask.id)"><Trash2 :size="14" aria-hidden="true" /> 删除</Button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Archive, Calendar, Check, CircleCheck, ClipboardCopy, ClipboardList, Copy, FileText, Map, Pencil, Scale, Search, Trash2, TriangleAlert, Undo2, X } from 'lucide-vue-next'
import { computed, ref, toRef, watch } from 'vue'
import { statusClass } from '../../shared/status'
import { projectLabel } from '../composables/useProjectNames'
import { extractMirror, LEN_CAVEAT } from '../../shared/planMirror'
import { extractSmapProposal } from '../../shared/smapProposal'
// 开工拷问（2026-11-28）：详情里显示 5 答状态；闸本身在 agent 入口，不在这里。
import { checkInterrogation, checkPlanInterrogation } from '../../shared/interrogation'
import { isPlanMemo } from '../../shared/planMemo'
import { priorityLabel } from '../../shared/priority'
import { formatDate, formatDateTime } from '../../shared/time'
import { renderBody } from '../markdown'
// U1=A（2026-11-11）：手搓按钮换基座
import Button from './ui/Button.vue'
import { WAIT_KIND_OPTIONS, waitTargetFor, type WaitKind } from '../../shared/planAnswer'

/**
 * 唯一 prop：任务预览控制器（父组件用 `reactive()` 包过的那一坨）。
 * 状态 → toRef；动作 → 直接解构。和 BoardView / LogsView 同一套。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl

// ── 状态 ──────────────────────────────────────────────────────────────
const previewTask = toRef(ctl, 'previewTask')
const previewArch = toRef(ctl, 'previewArch')
/** 在等谁（2026-12-25）：卡阻塞 + 等待旗；点击任务跳过去由父组件开卡 */
const previewWaiting = toRef(ctl, 'previewWaiting')
const removePreviewBlocker = ctl.removePreviewBlocker
const openTaskById = ctl.openTaskById
// 2026-12-29：卡级“等规划”阻塞入口（父组件 ctl.addPreviewPlanWait 写 flags.yaml）
const planWaitText = ref('')
const planWaitSaving = ref(false)
const planWaitKind = ref<WaitKind>('plan')
const planWaitName = ref('')
async function savePlanWait(): Promise<void> {
  const q = String(planWaitText.value || '').trim()
  const kind = planWaitKind.value
  const name = String(planWaitName.value || '').trim()
  if (!q || planWaitSaving.value) return
  if (kind !== 'plan' && !name) return
  planWaitSaving.value = true
  try {
    const target = kind === 'plan' ? '' : waitTargetFor(kind, name)
    const ok = await ctl.addPreviewPlanWait?.(q, target, kind)
    if (ok) { planWaitText.value = ''; planWaitName.value = '' }
  } finally {
    planWaitSaving.value = false
  }
}
watch(() => String(previewTask.value?.id || ''), () => { planWaitText.value = ''; planWaitName.value = '' })
/** 对照镜：body 已经在预览对象里，直接算 —— 不新增 IPC，也不多读一次盘。 */
const mirror = computed(() => extractMirror(previewTask.value?.body || ''))
/** 开工拷问状态（只给界面看；不拦用户改卡） */
const iqVisible = computed(() => ['待办', '进行中', '待验收'].includes(String(previewTask.value?.status || '')))
const iqCheck = computed(() => checkInterrogation(String(previewTask.value?.body || '')))
/** 方案拷问（2026-12-05）：只给规划备忘卡显示；同样只标红，不拦用户改卡 */
const planIqVisible = computed(() => isPlanMemo(previewTask.value as any))
const planIqCheck = computed(() => checkPlanInterrogation(String(previewTask.value?.body || '')))
/** 拷问回合状态（2026-12-21 · 第二刀）：只读；由主进程 interrogation:state 读同一份回合记录 */
const iqRound = ref<any>(null)
const iqRoundLoading = ref(false)
const iqRoundVisible = computed(() => iqVisible.value)
const iqRoundClass = computed(() => {
  const r = iqRound.value
  if (!r || r.ok === false) return 'muted'
  if (r.accepted === true) return 'ok'
  if (r.stale === true || r.exists === true || Number(r.blocking || 0) > 0) return 'warn'
  return 'muted'
})
const iqRoundText = computed(() => {
  if (iqRoundLoading.value) return '读取中…'
  const r = iqRound.value
  if (!r) return '读不到（这版界面没有状态口）'
  if (r.ok === false) return '读不到：' + String(r.error || '未知原因')
  if (r.stale === true) return '基准已变化，旧回合作废（重新进待验收时方寸会重新出题）'
  if (r.accepted === true) return '已接受（方寸核过证据）'
  if (!r.exists) return '还没有记录（进待验收时方寸会自动出题）'
  const n = Number(r.blocking || 0)
  const st = String(r.status || '')
  if (st === 'blocked') return '已阻塞 —— 先补新证据或改卡，再重新触发回合'
  if (st === 'rejected') return '未通过 · 待答 ' + n + ' 题'
  return '待答 ' + n + ' 题'
})
watch(
  () => String(previewTask.value?.id || ''),
  async (id) => {
    iqRound.value = null
    if (!id || !iqRoundVisible.value) return
    const api = (window as any).tegula?.interrogationState
    if (typeof api !== 'function') return
    iqRoundLoading.value = true
    try {
      iqRound.value = await api(id)
    } catch (e: any) {
      iqRound.value = { ok: false, error: String(e?.message || e) }
    } finally {
      iqRoundLoading.value = false
    }
  },
  { immediate: true },
)
/** 结构地图提议（2026-11-21）：body 里有「## 结构地图」且格式合格才露「签字并应用」 */
const smapProposal = computed(() => extractSmapProposal(previewTask.value?.body || ''))
/** 2026-12-26（卡 f92cc012）：三种签字场景各一句“签了会怎样、写到哪” */
const decisionHint = computed(() => {
  const t: any = previewTask.value
  if (!t) return ''
  const st = String(t.status || '')
  if (st === '待审批' && smapProposal.value.ok) {
    return '：点“签字并应用结构地图”——先把这张卡标“完成”（= 你的签字），再把新版地图写进这个项目的方针卡（policies/项目id.md）的“结构地图”一节；写前备份、写后读回。'
  }
  if (st === '待审批') return '：点“审批裁决”——批准 = 卡转“待办”；驳回 = 写一句理由。裁决写回这张卡。'
  if (st === '待验收') return '：点“验收裁决”——通过 = 你签字收口（卡转“完成”）；驳回 = 写理由，AI 直接读这张卡返工。裁决写回这张卡。'
  return ''
})
const rejectEdit = toRef(ctl, 'rejectEdit')
const rejectEditText = toRef(ctl, 'rejectEditText')
const rejectSaving = toRef(ctl, 'rejectSaving')
const taskLogs = toRef(ctl, 'taskLogs')
const taskCommits = toRef(ctl, 'taskCommits')
const taskCommitsLoading = toRef(ctl, 'taskCommitsLoading')

// ── 动作 ──────────────────────────────────────────────────────────────
const {
  previewTimeLabel, rejectReasonOf, startRejectEdit, saveRejectEdit, onBodyChange,
  openLogPreview, quickCompleteLog, reopenLogItem, openLogForTask,
  logStatusClass, logStatusLabel,
  openReview, forceCloseTask, openDirectReject, archiveTask, signAndApplySmap,
  openEdit, openCalAssignTask, copyId, openTaskFile, copyTaskClick, deleteTask,
  copyTaskAsDispatch, startDeepInterrogation,
} = ctl
</script>
