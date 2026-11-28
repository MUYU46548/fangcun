#!/usr/bin/env node
/**
 * 根基拷问 纯逻辑 + 接线守卫（2026-11-28 · 问卷出口重构第三件）
 *
 * 钉三件事：
 *   ① 每题必须点到具体卡/决策/边界，不许退回通用模板；
 *   ② 缺数据要明说缺什么，不许编；
 *   ③ 生成器真接到主进程 / preload / 决策页，不是只写了个纯函数。
 */
const fs = require('fs')
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const mod = require(path.join(REPO, 'desktop', 'dist', 'shared', 'rootInterrogation.js'))
const { buildRootInterrogation, renderRootInterrogation } = mod

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (detail ? ' :: ' + detail : '')) }
}

const NOW = Date.parse('2026-11-28T12:00:00.000Z')
const policy = {
  mission: '让方寸成为 DSH 的任务收口层',
  goal: '日常使用无卡点',
  scenario: '桌面客户端',
  boundary: '- 不乱改用户数据\n- 未经允许不提供风险服务\n- 不上传密钥',
}
const decisions = [
  { id: 'D-1', 内容: '做决策页状态', 状态: '有效', 项目: 'demo', 落地: '', 日期: '2026-11-28' },
  { id: 'D-2', 内容: '已落地的事', 状态: '有效', 项目: 'demo', 落地: 'task-1', 日期: '2026-11-28' },
  { id: 'D-3', 内容: '别的项目', 状态: '有效', 项目: 'other', 落地: '', 日期: '2026-11-28' },
  { id: 'D-4', 内容: '已撤销', 状态: '已撤销', 项目: 'demo', 落地: '', 日期: '2026-11-28' },
]
const cards = [
  { id: 'task-old', title: '三周没动的卡', status: '待办', project: 'demo', priority: '低', updated: '2026-11-07T00:00:00.000Z', body: '## 方案\n- 做点什么\n' },
  { id: 'task-new', title: '有判据的卡', status: '进行中', project: 'demo', priority: '高', updated: '2026-11-27T00:00:00.000Z', body: '## 验收判据\n- cmd: node t.cjs\n' },
  { id: 'task-done', title: '已完成', status: '完成', project: 'demo', updated: '2026-11-01T00:00:00.000Z', body: '' },
  { id: 'task-other', title: '别的项目', status: '待办', project: 'other', updated: '2026-11-01T00:00:00.000Z', body: '' },
]

const r = buildRootInterrogation({ project: 'demo', policy, decisions, cards, now: NOW })
check('★ 生成 5 问', r.questions.length === 5)
check('★ 只算本项目：决策 2 条 / 卡 2 张（别的项目、完成/撤销都不算）',
  r.meta.decisions === 2 && r.meta.cards === 2, JSON.stringify(r.meta))
check('★ 有效决策里 1 条没有落地', r.meta.noLanding === 1)
check('★ 未完成卡里 1 张没有机器判据', r.meta.missingCriteria === 1)
check('★★ 终态题点到具体最老卡 id', /task-old/.test(r.questions[0].question + r.questions[0].evidence.join(' ')))
check('★★ 决策题点到没有落地的那条 D-1', /D-1/.test(r.questions[1].question + r.questions[1].evidence.join(' ')))
check('★★ 边界题引用方针第 1 条', /不乱改用户数据/.test(r.questions[2].question))
check('★★ 失败题点到具体卡/决策', /task-old|D-1/.test(r.questions[3].question + r.questions[3].evidence.join(' ')))
check('★★ 该砍题点到具体卡', /task-old/.test(r.questions[4].question + r.questions[4].evidence.join(' ')))
check('★ 每题都有“为什么问”和“答好要带”', r.questions.every((q) => q.why && q.answerHint))
check('★ 答案要求落待审批决策（不是聊天）', /decision_propose/.test(renderRootInterrogation(r)))
check('★ 规则说明带“不知道不许编”', /不知道/.test(renderRootInterrogation(r)))

const noPolicy = buildRootInterrogation({ project: 'empty', decisions: [], cards: [], now: NOW })
check('★★ 没方针卡/没数据时明说缺什么，不编', noPolicy.missing.length >= 3 && /方针卡不存在/.test(noPolicy.missing.join('|')))
check('★ 缺数据仍生成 5 问（允许按“没有可引用”问）', noPolicy.questions.length === 5)

// 接线守卫
const ipc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf8')
check('★★ 主进程注册 interrogate:project', ipc.includes("guardedHandle('interrogate:project'") && ipc.includes('interrogateProject('))
const preload = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf8')
check('★ preload 暴露 interrogateProject', preload.includes('interrogateProject'))
const board = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'DecisionBoard.vue'), 'utf8')
check('★★ 决策页有「拷问项目」按钮，且接 RootInterrogationModal',
  board.includes('root-iq') && board.includes('RootInterrogationModal') && board.includes('openRootIq'))
const modal = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'RootInterrogationModal.vue'), 'utf8')
check('★★ 弹窗真能派给 DSH / 复制，不是空壳',
  modal.includes('interrogateProject') && modal.includes('dispatchMessageDsh') && modal.includes('clipboardWriteText'))

console.log('\nRESULT ' + pass + ' / ' + fail)
process.exit(fail ? 1 : 0)
