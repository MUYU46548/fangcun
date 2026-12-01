#!/usr/bin/env node
/**
 * 记忆巡检 e2e（2026-12-01 · 11-29 第 7 条后半）
 *
 * 钉住两个纯函数的口径：
 *   · 弱相关：同作用域 + 同类型、重合 18%–45%、至少 3 个共同词；
 *     45% 以上归删重候选（不在这里报），18% 以下/共同词太少不算。
 *   · 疑似复发：只对**事故**；旧条只认「纪律 / 教训 / 事故」；
 *     文案重合 ≥20% 或标签命中 ≥2 才算；决定/偏好/事实不参与。
 *
 * 运行：node scripts/test/e2e-memory-watch.cjs
 */
const path = require('path')
const REPO = path.resolve(__dirname, '..', '..')
const { weakPairs, recurrenceOf } = require(path.join(REPO, 'desktop', 'dist', 'shared', 'memoryWatch.js'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}
const E = (id, kind, claim, extra = {}) => ({
  id, file: `memory/claims/${id}.md`, kind, claim, scope: 'world', status: '有效', importance: 3, tags: [], ...extra,
})

console.log('== ① 弱相关：中间那段才报，两端都不报 ==')
{
  const a = E('a', '教训', '改代码前先读文件')
  const b = E('b', '教训', '改文件前先读路径')
  const pairs = weakPairs([a, b])
  check('★★ 18%–45% 且共同词 ≥3 → 报一组', pairs.length === 1 && pairs[0].a.id === 'a' && pairs[0].b.id === 'b',
    JSON.stringify(pairs))
  check('★ 给得出重合比例与共同词（可核对的理由）',
    !!pairs[0] && pairs[0].overlap > 0.18 && pairs[0].overlap < 0.45 && pairs[0].shared.length >= 3,
    JSON.stringify(pairs[0] && { overlap: pairs[0].overlap, shared: pairs[0].shared }))

  const same = E('c', '教训', '改代码前先读文件')
  check('★★ 完全一样（≥45%）不在这里报 —— 那是删重候选', weakPairs([a, same]).length === 0)
  check('★ 不同类型不报', weakPairs([a, E('d', '纪律', '改文件前先读路径')]).length === 0)
  check('★ 不同作用域不报', weakPairs([a, E('e', '教训', '改文件前先读路径', { scope: 'topic:x' })]).length === 0)
  check('★ 共同词太少不报（只有“文件”一个）', weakPairs([
    a, E('f', '教训', '文件备份的存放位置'),
  ]).length === 0)
}

console.log('== ② 疑似复发：只对事故，旧条只认纪律/教训/事故 ==')
{
  const target = E('t', '事故', '误杀宿主进程导致会话中断', { status: '待审批', tags: ['进程'] })
  const oldDisc = E('o1', '纪律', '杀宿主进程前先盘点并报 PID', { importance: 5, tags: ['进程'] })
  const oldLesson = E('o2', '教训', '杀进程前先盘点在跑什么', { importance: 4, tags: ['进程'] })
  const hits = recurrenceOf(target, [oldDisc, oldLesson])
  check('★★ 新事故 + 旧纪律相像 → 报复发', hits.length >= 1 && hits[0].id === 'o1',
    JSON.stringify(hits))
  check('★ 重要度高的排前面', hits.length >= 1 && hits[0].importance === 5, JSON.stringify(hits.map((h) => [h.id, h.importance])))
  check('★ 非事故不报（决定/偏好/事实不参与）', recurrenceOf(E('x', '教训', '误杀宿主进程导致会话中断'), [oldDisc]).length === 0)
  check('★ 旧条是「决定」不报', recurrenceOf(target, [E('d1', '决定', '误杀宿主进程导致会话中断')]).length === 0)
  check('★★ 不相干不报', recurrenceOf(target, [E('u', '纪律', '每周备份一次数据')]).length === 0)
  check('★ 自己不算', recurrenceOf(target, [target, oldDisc]).every((h) => h.id !== 't'))
  const many = Array.from({ length: 6 }, (_, i) => E('m' + i, '纪律', '杀宿主进程前先盘点并报 PID', { importance: i + 1 }))
  check('★ 最多 3 条（不刷屏）', recurrenceOf(target, many).length === 3)
}

console.log('== ③ 空输入 / 单条：不抛异常、不编 ==')
{
  check('★ 空数组 → 空结果', weakPairs([]).length === 0 && recurrenceOf(null, []).length === 0)
  check('★ 只有一条 → 没有配对', weakPairs([E('one', '教训', '只有一条')]).length === 0)
}

console.log(`\nRESULT ${pass} / ${fail}`)
if (fail) { console.log('失败明细：'); failures.forEach((f) => console.log('  · ' + f)) }
process.exit(fail === 0 ? 0 : 1)
