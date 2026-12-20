<template>
    <main id="board" class="ideas-view">
      <div class="ideas-wrap">
        <div class="ideas-head">
          <div class="ideas-lead">念头先扔这儿，做不做以后再说</div>
          <div class="ideas-lead-sub">
            只收念头：不算任务、不进待办、不会逾期。决定做了，再把它送进任务。
          </div>
        </div>

        <!-- 2026-12-20 想法页重做：捕获是唯一主角；不再先让人读三步教程。 -->
        <div class="ideas-box" data-ideas-composer>
          <textarea class="ideas-in" v-model="ctl.ideaDraft" :disabled="ctl.ideaBusy" rows="3"
            placeholder="想到什么就写一句…（Ctrl+Enter 记下）"
            @keydown.ctrl.enter.prevent="ctl.saveIdea()"
            @keydown.meta.enter.prevent="ctl.saveIdea()"></textarea>
          <div class="ideas-sub">
            <span class="ideas-hint">
              <template v-if="ctl.ideaDraft.trim()">{{ ctl.ideaDraft.trim().length }} / {{ ctl.ideaMaxChars }} 字</template>
              <template v-else>存下来只留在这一页，不会进待办、不会逾期</template>
            </span>
            <Button class="ideas-save" variant="primary" size="tool" :disabled="ctl.ideaBusy || !ctl.ideaDraft.trim()" @click="ctl.saveIdea()">
              {{ ctl.ideaBusy ? '记…' : '记下来' }}
            </Button>
          </div>
        </div>

        <div class="ideas-sec">
          <div class="ideas-sec-h">
            <span>还没决定</span><em>{{ ctl.ideasOpen.length }}</em>
            <span class="ideas-sec-tip">做成任务卡 = 进看板/可派活；变成待办 = 只做轻提醒</span>
          </div>
          <div class="ideas-empty" v-if="!ctl.ideasOpen.length">
            还没有念头。上面写一句就存下了 —— 不用想它要不要做。
          </div>
          <div class="ideas-list" v-else>
            <div class="idea" v-for="i in ctl.ideasOpen" :key="i.id" :data-idea-id="i.id">
              <template v-if="ctl.ideaEditId === i.id">
                <textarea class="idea-edit-in" v-model="ctl.ideaEditText" :disabled="ctl.ideaEditBusy" rows="3"
                  placeholder="把这条念头补完整…"
                  @keydown.ctrl.enter.prevent="ctl.saveEditIdea(i)"
                  @keydown.meta.enter.prevent="ctl.saveEditIdea(i)"></textarea>
                <div class="idea-sub">
                  <span class="idea-when">编辑中 · Ctrl+Enter 保存</span>
                  <div class="idea-acts">
                    <Button variant="primary" size="sm" :disabled="ctl.ideaEditBusy || !ctl.ideaEditText.trim()" @click="ctl.saveEditIdea(i)">保存</Button>
                    <Button class="idea-cancel" variant="ghost" size="sm" :disabled="ctl.ideaEditBusy" @click="ctl.cancelEditIdea()">取消</Button>
                  </div>
                </div>
              </template>
              <template v-else>
                <div class="idea-t">{{ i.text }}</div>
                <div class="idea-sub">
                  <span class="idea-when">记于 {{ ctl.relativeTime(i.createdAt) || '刚刚' }}</span>
                  <div class="idea-acts">
                    <Button class="idea-task" variant="primary" size="sm" :disabled="ctl.ideaBusy" @click="ctl.ideaToTask(i)"
                      title="真写进任务台账：进看板/阻塞链/可派活；项目先留空，去卡上选">做成任务卡</Button>
                    <Button class="idea-do" variant="outline" size="sm" :disabled="ctl.ideaBusy" @click="ctl.doIdea(i)"
                      title="只在待办里生一条轻提醒，不进看板/阻塞链">变成待办</Button>
                    <span class="idea-sep" aria-hidden="true"></span>
                    <Button class="idea-hold" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.holdIdea(i)"
                      title="先放着，不是否决 —— 将来还能捡回来">搁置</Button>
                    <Button class="idea-drop" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.dropIdea(i)"
                      title="想过了，不做 —— 这条会留着；想过本身也有价值">不做</Button>
                    <Button class="idea-edit" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.startEditIdea(i)"
                      title="改文字（补半句、改错字）">编辑</Button>
                    <Button class="idea-del" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.removeIdea(i)"
                      title="记错了就删掉（能撤销）">×</Button>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>

        <div class="ideas-sec" v-if="ctl.ideasDecided.length">
          <div class="ideas-sec-h ideas-toggle" role="button" tabindex="0" @click="ctl.ideasShowDecided = !ctl.ideasShowDecided" @keydown.enter.prevent="ctl.ideasShowDecided = !ctl.ideasShowDecided" @keydown.space.prevent="ctl.ideasShowDecided = !ctl.ideasShowDecided">
            <span>已经有结论</span><em>{{ ctl.ideasDecided.length }}</em>
            <span class="ideas-caret">{{ ctl.ideasShowDecided ? '收起' : '展开' }}</span>
          </div>
          <div class="ideas-list ideas-list-decided" v-if="ctl.ideasShowDecided">
            <div class="idea idea-decided" v-for="i in ctl.ideasDecided" :key="i.id" :data-idea-id="i.id">
              <div class="idea-t">{{ i.text }}</div>
              <div class="idea-sub">
                <span class="idea-badge" :class="'is-' + ctl.ideaStatusKey(i.status)">{{ i.status }}</span>
                <!-- 产出落到哪：只写“已立项”等于看不见它变成什么了。 -->
                <span class="idea-promoted" v-if="i.promoted">
                  {{ i.promoted.kind === 'task' ? '→ 卡 ' + i.promoted.id : '→ 待办' }}
                </span>
                <span class="idea-note" v-if="i.note">{{ i.note }}</span>
                <span class="idea-when">{{ ctl.relativeTime(i.decidedAt || i.createdAt) }}</span>
                <div class="idea-acts">
                  <Button variant="ghost" size="tool" v-if="i.status === '已立项'" :disabled="ctl.ideaBusy" @click="ctl.undoDoIdea(i)">
                    撤销立项
                  </Button>
                  <Button variant="ghost" size="tool" v-else :disabled="ctl.ideaBusy" @click="ctl.reviveIdea(i)"
                    title="捡回来，重新当还没决定的">捡回来</Button>
                  <Button class="idea-del" variant="ghost" size="sm" :disabled="ctl.ideaBusy" @click="ctl.removeIdea(i)" title="删掉（能撤销）">×</Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
</template>

<script setup lang="ts">
// UI 基座 · 第一刀迁移（2026-11-07）：新按钮一律走 components/ui/Button.vue
import Button from '../components/ui/Button.vue'
/**
 * 念头页（2026-11-03 · App.vue 拆分“视图刀”；2026-12-20 重做）
 *
 * 这一页的边界早已写死：不算任务、不进逾期、不进待办。
 * 2026-12-20 重做：去掉三步教程框；捕获做成主角；未决念头改成收件箱列表，
 * 做成任务卡升为主按钮（真进 task-data），变成待办降为轻提醒，并补上就地编辑。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点 */
const ideasCtl = ctl
</script>
