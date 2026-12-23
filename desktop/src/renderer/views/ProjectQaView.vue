<!--
  项目页“问答”视图（2026-12-23 · 用户签收的筹划 sh-20261222-5veoec）。

  用户怎么用：打开某个项目 → 点“问答”→ 写一句 → 提交后即可离开
  → 后台 DSH agent 读真实代码 / 仓库 / 测试 / 会话 → 答案带证据贴回这张卡并标“新”
  → 回方寸或重开看到“有新答案”，点开看答案、点证据看原文。

  这里只做展示与收集意图；状态与动作在 App.vue（qa* 函数）与主进程 services/qa.ts。
-->
<template>
  <main id="board" class="qa-view">
    <div class="qa-wrap">
      <header class="qa-head">
        <div class="qa-lead">问答 · {{ ctl.pvCurrent ? ctl.pvCurrent.name : '先选一个项目' }}</div>
        <div class="qa-lead-sub">
          把问题交给后台 DSH agent：它去读这个项目的真实代码 / 仓库 / 测试 / 会话，答案带证据贴回这张卡。
          提交后可以离开；关掉方寸再打开，答案还在，没看过的标“新”。
        </div>
      </header>

      <div class="qa-projects" role="tablist" aria-label="选一个项目">
        <button
          v-for="p in ctl.projectStats"
          :key="p.id"
          class="qa-proj"
          :class="{ on: ctl.pvSelected === p.id }"
          role="tab"
          :aria-selected="ctl.pvSelected === p.id"
          @click="ctl.pvSelected = p.id"
        >{{ p.name }}</button>
      </div>

      <div class="qa-box" v-if="ctl.pvCurrent">
        <textarea
          class="qa-in"
          v-model="ctl.qaDraft"
          :disabled="ctl.qaBusy"
          rows="2"
          maxlength="4000"
          placeholder="比如：现在改到哪了？还差什么？"
          @keydown.ctrl.enter.prevent="ctl.qaAsk()"
          @keydown.meta.enter.prevent="ctl.qaAsk()"
        ></textarea>
        <div class="qa-sub">
          <span class="qa-hint">
            <template v-if="ctl.qaDraft.trim()">{{ ctl.qaDraft.trim().length }} / 4000 字</template>
            <template v-else>提交即走；答案回来标“新”，点开看证据</template>
          </span>
          <Button
            class="qa-go"
            variant="primary"
            size="tool"
            :disabled="ctl.qaBusy || !ctl.qaDraft.trim()"
            @click="ctl.qaAsk()"
          >{{ ctl.qaBusy ? '提交中…' : '提交问题' }}</Button>
        </div>
        <div class="qa-err" v-if="ctl.qaError" role="alert">{{ ctl.qaError }}</div>
      </div>
      <div class="qa-empty" v-else>先选一个项目，再问它。</div>

      <div class="qa-list" v-if="ctl.pvCurrent" data-qa-list>
        <div class="qa-empty-card" v-if="!ctl.qaList.length">
          这个项目还没有问过问题。上面写一句，提交后可以离开 —— 答案回来会出现在这里。
        </div>
        <article
          class="qa-card"
          v-for="q in ctl.qaList"
          :key="q.id"
          :data-qa-id="q.id"
          :data-qa-status="q.status"
        >
          <button class="qa-card-h" type="button" @click="ctl.qaToggle(q)">
            <span class="qa-card-q">{{ q.question }}</span>
            <span class="qa-status" :class="'is-' + ctl.qaStatusKey(q.status)">{{ q.status }}</span>
            <span class="qa-new" v-if="q.isNew && q.status === '有答案'" data-qa-new>新</span>
            <span class="qa-when">{{ ctl.relativeTime(q.createdAt) }}</span>
          </button>
          <div class="qa-body" v-if="ctl.qaOpenId === q.id">
            <div class="qa-wait" v-if="q.status === '在查'">
              还在查 —— 你可以先离开，答案回来会在这张卡上标“新”。
            </div>
            <div class="qa-err" v-if="q.error" role="alert">{{ q.error }}</div>
            <div class="qa-answer" v-if="q.answer" data-qa-answer>{{ q.answer }}</div>
            <div class="qa-ev" v-if="q.evidence && q.evidence.length" data-qa-evidence>
              <div class="qa-ev-h">证据（点开看原文）</div>
              <button
                class="qa-ev-item"
                type="button"
                v-for="(ev, i) in q.evidence"
                :key="i"
                :title="ev.path ? '点开原文：' + ev.path : (ev.quote || ev.commit || ev.cmd || '')"
                @click="ctl.qaOpenEvidence(q, ev)"
              >
                <span class="qa-ev-k">{{ ev.kind || (ev.path ? '文件' : '证据') }}</span>
                <span class="qa-ev-t">{{ ev.label || ev.path || ev.commit || ev.cmd || '' }}</span>
                <code class="qa-ev-p" v-if="ev.path">{{ ev.path }}<template v-if="ev.lines">:{{ ev.lines }}</template></code>
                <span class="qa-ev-q" v-if="ev.quote">“{{ ev.quote }}”</span>
              </button>
            </div>
            <div class="qa-card-acts">
              <Button variant="ghost" size="tool" @click="ctl.qaRequery(q)">
                {{ q.status === '在查' ? '重新查' : '重查' }}
              </Button>
              <Button variant="ghost" size="tool" @click="ctl.qaDismiss(q)">关闭</Button>
              <span class="qa-acts-hint">
                问于 {{ ctl.relativeTime(q.createdAt) || '刚刚' }}
                <template v-if="q.answeredAt"> · 答于 {{ ctl.relativeTime(q.answeredAt) }}</template>
              </span>
            </div>
          </div>
        </article>
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import Button from '../components/ui/Button.vue'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点（控制器 = App.vue 的 projectsCtl） */
const projectsCtl = ctl
</script>

<style scoped>
#board.qa-view {
  display: block;
  overflow-x: hidden;
}

.qa-wrap {
  max-width: 980px;
  margin: 0 auto;
  padding: 16px 24px 48px;
}

.qa-head {
  margin-bottom: 16px;
}

.qa-lead {
  font-size: 20px;
  font-weight: 600;
  line-height: 1.4;
}

.qa-lead-sub {
  margin-top: 8px;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.qa-projects {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.qa-proj {
  min-height: 28px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  cursor: pointer;
}

.qa-proj.on {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--ui-foreground);
}

.qa-proj:focus-visible,
.qa-card-h:focus-visible,
.qa-ev-item:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.qa-box {
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--ui-card);
}

.qa-box:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}

.qa-in {
  width: 100%;
  min-height: 64px;
  resize: vertical;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.7;
  font-family: inherit;
}

.qa-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
}

.qa-go {
  flex: none;
}

.qa-hint {
  color: var(--ui-muted-foreground);
  font-size: 13px;
}

.qa-err {
  margin-top: 8px;
  color: var(--ui-destructive);
  font-size: 13px;
  line-height: 1.6;
}

.qa-empty,
.qa-empty-card {
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
}

.qa-empty-card {
  padding: 16px;
  border: 1px dashed var(--border);
  border-radius: 12px;
}

.qa-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 16px;
}

.qa-card {
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--ui-card);
  overflow: hidden;
}

.qa-card-h {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 44px;
  padding: 12px 16px;
  border: 0;
  background: transparent;
  color: var(--ui-foreground);
  text-align: left;
  cursor: pointer;
}

.qa-card-q {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.qa-status {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ui-muted);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.qa-status.is-answer {
  background: var(--accent-soft);
  color: var(--ui-foreground);
}

.qa-new {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--ui-accent-foreground, #fff);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
}

.qa-when {
  flex: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.qa-body {
  padding: 0 16px 16px;
  border-top: 1px solid var(--line-2);
}

.qa-wait {
  margin-top: 12px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.7;
}

.qa-answer {
  margin-top: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.8;
}

.qa-ev {
  margin-top: 16px;
}

.qa-ev-h {
  margin-bottom: 8px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
}

.qa-ev-item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  width: 100%;
  min-height: 28px;
  padding: 8px 12px;
  margin-bottom: 8px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: transparent;
  color: var(--ui-foreground);
  text-align: left;
  cursor: pointer;
}

.qa-ev-item:hover {
  border-color: var(--accent);
}

.qa-ev-k {
  flex: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.qa-ev-t {
  font-size: 13px;
  line-height: 1.6;
}

.qa-ev-p {
  font-size: 12px;
  color: var(--ui-muted-foreground);
}

.qa-ev-q {
  flex-basis: 100%;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.qa-card-acts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

.qa-acts-hint {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}
</style>
