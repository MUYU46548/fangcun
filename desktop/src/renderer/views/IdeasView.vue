<!--
  想法页（2026-12-23 · 按用户签收的筹划 sh-20261222-5veoec 重做）。

  一级“想法”页：顶部速记一句（可选标项目、可展开补充）→ 全局列表（可按状态筛）
  → 每行动作 发起筹划 / 继续 / 看稿 / 丢弃 → 点开详情看原话、筹划进度与稿
  → 有稿待签收 → 在方寸签收。

  不自动立项、不建卡、不自动派活；筹划对话在 DSH 筹划面板里。
-->
<template>
    <main id="board" class="ideas-view">
      <div class="ideas-wrap">
        <div class="ideas-head">
          <div class="ideas-lead">想法</div>
          <div class="ideas-lead-sub">
            记一句念头；觉得值得想清楚，就发起一次筹划。在 DSH 答到“行了”出稿自动回到这条想法，由你在方寸签收。
            不自动立项、不建卡、不自动派活。
          </div>
        </div>

        <div class="ideas-box" data-ideas-composer>
          <textarea class="ideas-in" v-model="ctl.ideaDraft" :disabled="ctl.ideaBusy" rows="3"
            placeholder="想到什么就写一句…（Ctrl+Enter 记下）"
            @keydown.ctrl.enter.prevent="ctl.saveIdea()"
            @keydown.meta.enter.prevent="ctl.saveIdea()"></textarea>
          <details class="idea-more">
            <summary>展开补充（可选）</summary>
            <div class="idea-more-body">
              <label class="idea-proj-wrap">
                <span class="idea-proj-k">标个想法所属项目</span>
                <select class="idea-proj" v-model="ctl.ideaProject" :disabled="ctl.ideaBusy">
                  <option value="">不标项目</option>
                  <option v-for="p in ctl.projectOptions" :key="p.id" :value="p.id">{{ p.name }}</option>
                </select>
              </label>
              <div class="idea-more-hint">项目只是给这条想法贴个记号，不会挂进项目页、不会变成任务卡。</div>
            </div>
          </details>
          <div class="ideas-sub">
            <span class="ideas-hint">
              <template v-if="ctl.ideaDraft.trim()">{{ ctl.ideaDraft.trim().length }} / {{ ctl.ideaMaxChars }} 字</template>
              <template v-else>记下来只留在这一页；要产出就点这条的“发起筹划”</template>
            </span>
            <Button class="ideas-save" variant="primary" size="tool" :disabled="ctl.ideaBusy || !ctl.ideaDraft.trim()" @click="ctl.saveIdea()">
              {{ ctl.ideaBusy ? '记…' : '记下来' }}
            </Button>
          </div>
        </div>

        <div class="idea-filters" role="tablist" aria-label="按状态筛">
          <button
            v-for="f in ctl.ideaFilterOptions"
            :key="f.value"
            class="idea-filter"
            :class="{ on: ctl.ideaFilter === f.value }"
            role="tab"
            :aria-selected="ctl.ideaFilter === f.value"
            :data-idea-filter="f.value || 'all'"
            @click="ctl.setIdeaFilter(f.value)"
          >{{ f.label }}<em v-if="f.count !== undefined">{{ f.count }}</em></button>
        </div>

        <div class="ideas-list" v-if="ctl.ideasShown.length">
          <article class="idea-row" v-for="i in ctl.ideasShown" :key="i.id" :data-idea-id="i.id" :data-idea-status="i.status">
            <div class="idea-head">
              <button class="idea-txt" type="button" @click="ctl.openIdea(i)" :title="ctl.ideaOpenId === i.id ? '收起' : '看原话、筹划进度与稿'">
                {{ i.text }}
              </button>
              <span class="idea-status" :class="'is-' + ctl.ideaStatusKey(i.status)">{{ i.status }}</span>
              <span class="idea-tag" v-if="i.project">{{ projectName(i.project) }}</span>
              <span class="idea-time">{{ ctl.relativeTime(i.createdAt) }}</span>
            </div>

            <div class="idea-acts">
              <template v-if="i.status === '刚记下'">
                <Button class="idea-start" variant="primary" size="sm" :disabled="ctl.ideaBusy" @click="ctl.startIdea(i)">发起筹划</Button>
              </template>
              <template v-else-if="i.status === '筹划中'">
                <Button class="idea-continue" variant="primary" size="sm" :disabled="ctl.ideaBusy" @click="ctl.startIdea(i)">继续</Button>
                <Button variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.openIdea(i)">看进度</Button>
              </template>
              <template v-else-if="i.status === '有稿待签收'">
                <Button class="idea-view" variant="primary" size="sm" :disabled="ctl.ideaBusy" @click="ctl.openIdea(i)">看稿</Button>
              </template>
              <template v-else>
                <Button class="idea-view" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.openIdea(i)">看稿</Button>
              </template>
              <Button class="idea-drop" v-if="i.status !== '已签收' && i.status !== '丢弃'" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.discardIdea(i)">丢弃</Button>
              <Button class="idea-edit" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.startEditIdea(i)">改一句</Button>
              <Button class="idea-del" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.removeIdea(i)" title="记错了就删掉（能撤销）">×</Button>
            </div>

            <div class="idea-edit-box" v-if="ctl.ideaEditId === i.id">
              <textarea class="idea-edit-in" v-model="ctl.ideaEditText" :disabled="ctl.ideaEditBusy" rows="3"
                placeholder="把这条念头补完整…"
                @keydown.ctrl.enter.prevent="ctl.saveEditIdea(i)"
                @keydown.meta.enter.prevent="ctl.saveEditIdea(i)"></textarea>
              <div class="idea-edit-acts">
                <Button variant="primary" size="sm" :disabled="ctl.ideaEditBusy || !ctl.ideaEditText.trim()" @click="ctl.saveEditIdea(i)">保存</Button>
                <Button variant="ghost" size="sm" :disabled="ctl.ideaEditBusy" @click="ctl.cancelEditIdea()">取消</Button>
              </div>
            </div>

            <div class="idea-detail" v-if="ctl.ideaOpenId === i.id">
              <div class="idea-plan-line" v-if="i.planError" role="alert">{{ i.planError }}</div>

              <div v-if="!i.shapeId" class="idea-detail-empty">
                这条还没发起筹划。点“发起筹划”会开一个 DSH 筹划会话（带上这句原文）；在那边答到“行了”才出稿。
              </div>
              <template v-else-if="ctl.ideaShape && ctl.ideaShapeReady">
                <div class="idea-plan-meta">
                  筹划进度：已问 {{ ctl.ideaShape.roundsAnswered }} 问；{{ ctl.ideaShape.statusLabel }}
                  <span v-if="ctl.ideaShape.status === 'talking'"> · 在 DSH 面板里继续答 / 说“行了”</span>
                </div>

                <section v-if="ctl.ideaShape.sheet" class="idea-draft" aria-label="一眼全">
                  <h4 class="idea-draft-h">一眼全</h4>
                  <p class="idea-flow" v-if="ctl.ideaShape.sheet.flow">{{ ctl.ideaShape.sheet.flow }}</p>
                  <div class="idea-table-wrap" v-if="ctl.ideaShape.sheet.scope.length">
                    <table class="idea-table">
                      <thead>
                        <tr><th scope="col">项</th><th scope="col">做</th><th scope="col">不做</th><th scope="col">留后</th><th scope="col">为什么</th></tr>
                      </thead>
                      <tbody>
                        <tr v-for="(x, idx) in ctl.ideaShape.sheet.scope" :key="'s' + idx">
                          <th scope="row">{{ x.item }}</th>
                          <td>{{ x.do || '—' }}</td>
                          <td>{{ x.dont || '—' }}</td>
                          <td>{{ x.later || '—' }}</td>
                          <td>{{ x.why || '—' }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div class="idea-table-wrap" v-if="ctl.ideaShape.sheet.decisions.length">
                    <table class="idea-table">
                      <thead>
                        <tr><th scope="col">问题</th><th scope="col">选了什么</th><th scope="col">否了什么</th><th scope="col">为什么</th></tr>
                      </thead>
                      <tbody>
                        <tr v-for="(x, idx) in ctl.ideaShape.sheet.decisions" :key="'d' + idx">
                          <th scope="row">{{ x.question }}</th>
                          <td>{{ x.chosen || '—' }}</td>
                          <td>{{ x.rejected || '—' }}</td>
                          <td>{{ x.why || '—' }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>

                <section v-if="ctl.ideaShape.docSections.length" class="idea-draft" aria-label="说明">
                  <h4 class="idea-draft-h">说明</h4>
                  <article class="idea-sec" v-for="sec in ctl.ideaShape.docSections" :key="sec.title">
                    <h5>{{ sec.title }}</h5>
                    <p v-if="sec.body">{{ sec.body }}</p>
                    <p v-else class="idea-muted">这节还没写。</p>
                  </article>
                </section>

                <section v-if="ctl.ideaShape.openItems.length" class="idea-draft" aria-label="还没定的">
                  <h4 class="idea-draft-h">还没定的</h4>
                  <ul class="idea-open-list">
                    <li v-for="(x, idx) in ctl.ideaShape.openItems" :key="'o' + idx">{{ x }}</li>
                  </ul>
                </section>

                <div class="idea-sign-row" v-if="i.status === '有稿待签收'">
                  <Button class="idea-sign" variant="primary" size="tool" :disabled="ctl.ideaBusy" @click="ctl.signIdea(i)">签收</Button>
                  <span class="idea-sign-hint">出稿不等于签收；只有你点签收才算。签收只签这条想法，不自动立项、不建卡、不派活。</span>
                </div>
                <div class="idea-signed-line" v-else-if="i.status === '已签收'">
                  已签收<template v-if="i.signedAt">于 {{ ctl.relativeTime(i.signedAt) }}</template>。这份筹划不会自动立项或建卡。
                </div>
              </template>
              <div v-else-if="ctl.ideaDetailBusy" class="idea-detail-empty">正在读这条筹划…</div>
              <div v-else-if="ctl.ideaDetailError" class="idea-plan-line" role="alert">{{ ctl.ideaDetailError }}</div>
              <div v-else class="idea-detail-empty">
                {{ i.status === '筹划中' ? '筹划记录还没有稿。在 DSH 筹划面板里答到“行了”，出稿会自动回到这里。' : '还没有可看的稿。' }}
              </div>
            </div>
          </article>
        </div>
        <div class="ideas-empty-card" v-else>
          <template v-if="ctl.ideaFilter">没有“{{ ctl.ideaFilter }}”的想法。</template>
          <template v-else>还没有想法。上面写一句就记下了。</template>
        </div>
      </div>
    </main>
</template>

<script setup lang="ts">
import Button from '../components/ui/Button.vue'

/**
 * 想法页（2026-12-23 重做 · 用户签收筹划 sh-20261222-5veoec）。
 * 状态与动作在 App.vue（idea* 函数）与主进程 services/ideas.ts；模板只摆。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点 */
const ideasCtl = ctl

function projectName(id: string): string {
  const p = (ctl.projectOptions || []).find((x: any) => x.id === id)
  return p ? String(p.name || p.id) : String(id || '')
}
</script>

<style scoped>
#board.ideas-view {
  display: block;
  overflow-x: hidden;
}

.ideas-wrap {
  max-width: 980px;
  margin: 0 auto;
  padding: 16px 24px 48px;
}

.ideas-head {
  margin-bottom: 16px;
}

.ideas-lead {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.4;
}

.ideas-lead-sub {
  margin-top: 8px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.ideas-box {
  margin-top: 16px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--ui-card);
}

.ideas-box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.ideas-in {
  width: 100%;
  min-height: 72px;
  resize: vertical;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.7;
}

.idea-more {
  margin-top: 4px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
}

.idea-more summary {
  cursor: pointer;
  min-height: 28px;
  line-height: 28px;
}

.idea-more-body {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 8px 0 4px;
}

.idea-proj-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.idea-proj {
  min-height: 28px;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font-size: 14px;
}

.idea-more-hint {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.6;
}

.ideas-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
}

.ideas-hint {
  color: var(--ui-muted-foreground);
  font-size: 14px;
}

.idea-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}

.idea-filter {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 28px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  cursor: pointer;
}

.idea-filter.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--ui-foreground);
}

.idea-filter em {
  font-style: normal;
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.idea-filter:focus-visible,
.idea-txt:focus-visible,
.idea-more summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.ideas-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 16px;
}

.ideas-empty-card {
  margin-top: 16px;
  padding: 16px;
  border: 1px dashed var(--border);
  border-radius: 12px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.idea-row {
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--ui-card);
}

.idea-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.idea-txt {
  flex: 1;
  min-width: 160px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.6;
  text-align: left;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.idea-status {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-muted);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.idea-status.is-plan {
  background: var(--accent-soft);
  color: var(--ui-foreground);
}

.idea-status.is-ready {
  background: var(--accent);
  color: var(--ui-accent-foreground);
}

.idea-tag {
  flex: none;
  padding: 2px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.idea-time {
  flex: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.idea-acts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.idea-start,
.idea-continue,
.idea-view,
.idea-sign {
  flex: none;
}

.idea-edit-box {
  margin-top: 8px;
}

.idea-edit-in {
  width: 100%;
  min-height: 72px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: transparent;
  color: var(--ui-foreground);
  font-family: inherit;
  font-size: 14px;
  line-height: 1.7;
}

.idea-edit-acts {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.idea-detail {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--line-2);
}

.idea-detail-empty {
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.idea-plan-line {
  color: var(--ui-destructive);
  font-size: 14px;
  line-height: 1.6;
}

.idea-plan-meta {
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.idea-draft {
  margin-top: 12px;
}

.idea-draft-h {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 600;
}

.idea-flow {
  margin: 0 0 8px;
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.idea-table-wrap {
  overflow-x: auto;
  margin-bottom: 8px;
}

.idea-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
  line-height: 1.6;
}

.idea-table th,
.idea-table td {
  padding: 6px 8px;
  border: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}

.idea-table th {
  background: var(--ui-muted);
  font-weight: 500;
}

.idea-sec {
  margin-bottom: 8px;
}

.idea-sec h5 {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 600;
}

.idea-sec p {
  margin: 0;
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.idea-muted {
  color: var(--ui-muted-foreground);
}

.idea-open-list {
  margin: 0;
  padding-left: 20px;
  font-size: 14px;
  line-height: 1.7;
}

.idea-sign-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  margin-top: 12px;
}

.idea-sign-hint {
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}

.idea-signed-line {
  margin-top: 12px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.6;
}
</style>
