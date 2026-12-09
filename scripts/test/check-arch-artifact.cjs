#!/usr/bin/env node
/**
 * 架构图「图没了」回归闸（2026-12-07）
 *
 * 暮雨原话：「架构图依然是废物功能，我还是不知道画完的图在哪里，什么都看不到。
 * 又浪费钱。每次点进去只叫我重新画。」
 *
 * 三个真根因，每个都单独在这里钉一条：
 *   ① `writeArchLast` 的失败分支**无条件覆盖**好图 → 一次调用失败就把已生成的图抹掉。
 *      盘上实测 `arch-last.json` 里 fangcun-base / memory-sanctuary 两格只剩失败记录。
 *   ② 「通过」只是渲染层的一个 ref（`archApproved`），关窗即丢，而导出又要求先通过。
 *   ③ 生成完图只活在内存 + JSON 里，**没有可双击的 HTML**，用户无从"看到图"。
 *
 * 这个闸检查的是「这三条修复还在」——不是检查文案，是检查**代码路径**与**判定行为**：
 *   · 合并判定必须给定，且失败记录盖不掉好图（真跑一遍，不只看字符串）；
 *   · ipc 必须有 saveArtifact / openArtifact 两条通道，且 openArtifact 不收渲染层路径；
 *   · 渲染层必须在生成后与回放时都自动存盘（不是等用户再点一次）。
 */
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const IPC = path.join(repo, 'desktop', 'src', 'main', 'ipc.ts')
const APP = path.join(repo, 'desktop', 'src', 'renderer', 'App.vue')
const ARCH = path.join(repo, 'desktop', 'src', 'renderer', 'components', 'ArchDiagram.vue')
const PRELOAD = path.join(repo, 'desktop', 'src', 'preload', 'index.ts')

let pass = 0
const fails = []
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name) }
  else { fails.push(name + (detail ? '  → ' + detail : '')); console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
}

const ipc = fs.readFileSync(IPC, 'utf8')
const app = fs.readFileSync(APP, 'utf8')
const arch = fs.readFileSync(ARCH, 'utf8')
const preload = fs.readFileSync(PRELOAD, 'utf8')

// ── ① 合并判定：失败记录不许盖掉好图 ────────────────────────────────
// 从源码里把 writeArchLast 抠出来看它有没有那道「无 graph 就保留旧 graph」的判定
check('① writeArchLast 有「新记录没图就保留旧图」的判定',
  /hasNewGraph/.test(ipc) && /hasPrevGraph/.test(ipc) && /graph:\s*prev\.graph/.test(ipc),
  '找不到 hasNewGraph/hasPrevGraph/graph: prev.graph 三件套')

// 真跑一遍判定（与源码同一套规则），确认「失败记录 → 图还在」
{
  const merge = (prev, rec) => {
    const hasNewGraph = rec && rec.graph && Array.isArray(rec.graph.nodes)
    const hasPrevGraph = prev && prev.graph && Array.isArray(prev.graph.nodes)
    return (!hasNewGraph && hasPrevGraph)
      ? { ...prev, ...rec, graph: prev.graph, review: prev.review, quality: prev.quality, usable: prev.usable, project: prev.project, repo: prev.repo }
      : rec
  }
  const good = { at: 'T1', graph: { nodes: [{ id: 'a' }] }, review: { ok: true }, quality: true, usable: true, repo: 'R', project: { id: 'p' } }
  const failed = { at: 'T2', source: 'scan', failKind: 'call_failed', reason: 'boom' }
  const m1 = merge(good, failed)
  check('① 反例自证：好图 + 一次失败调用 → 图仍在（旧行为会丢）',
    !!(m1.graph && m1.graph.nodes.length === 1), JSON.stringify(m1).slice(0, 160))
  check('① 失败原因仍要写进去（不许为了保图把失败藏起来）',
    m1.failKind === 'call_failed', String(m1.failKind))
  const better = { at: 'T3', graph: { nodes: [{ id: 'b' }] } }
  check('① 反例自证：新好图必须能正常替换旧图',
    merge(good, better).graph.nodes[0].id === 'b')
  check('① 反例自证：没有旧图时不凭空造图',
    merge(undefined, failed).graph === undefined)
}

// ── ② 图必须落成文件：主进程两条通道 ────────────────────────────────
check('② 主进程有 arch:saveArtifact 通道', /'arch:saveArtifact'/.test(ipc))
check('② 主进程有 arch:openArtifact 通道', /'arch:openArtifact'/.test(ipc))
check('② 存盘落在数据目录的固定位置（不写用户项目仓库）',
  /path\.join\(data\.getDataDir\(\),\s*'docs',\s*'架构图'\)/.test(ipc),
  "找不到 path.join(data.getDataDir(), 'docs', '架构图')")
check('② openArtifact 只认主进程算的路径（不接渲染层传的任意路径）',
  /arch:openArtifact'[\s\S]{0,400}?const abs = archArtifactPath\(/.test(ipc)
  && !/arch:openArtifact'[\s\S]{0,400}?shell\.openPath\(String\(/.test(ipc),
  '检查一下 openArtifact 是不是直接开了渲染层传来的路径')

// ── ③ 渲染层不许等用户再点一次：生成后 + 回放时都要自动存 ─────────────
check('③ 生成结束后自动存盘（finally 里调 saveArchArtifact）',
  /finally\s*\{[\s\S]{0,400}?saveArchArtifact\(\{\s*silent:\s*true\s*\}\)/.test(app),
  '生成完没有自动落盘 —— 用户关窗后又会看到"还没存成文件"')
check('③ 回放已有图时也自动补存（否则老记录永远显示"还没存成文件"）',
  /r\.cached[\s\S]{0,200}?saveArchArtifact\(\{\s*silent:\s*true\s*\}\)/.test(app),
  '回放分支里没有补存逻辑')
check('③ 面板上有「图在哪」这一条（data-arch-where）', /data-arch-where/.test(arch))
check('③ 面板上有「打开这张图」出口（data-arch-open）', /data-arch-open/.test(arch))
check('③ preload 暴露了 archSaveArtifact / archOpenArtifact 两条',
  /archSaveArtifact:/.test(preload) && /archOpenArtifact:/.test(preload))

// ── ④ 不许把花钱入口的权重当"修复"：按钮样式与文案原地不动 ─────────────
// 2026-12-07 暮雨：「为什么降为次要按钮？东西没做好给我删掉干嘛？」
// 他要的是「图在哪」，不是把「让 DSH 画图」藏起来。这条钉住别下次又"顺手优化"。
check('④「让 DSH 画图」按钮仍是加粗主入口（不许再顺手降级）',
  /\.archd-gen\s*\{\s*font-weight:\s*600/.test(arch),
  '按钮权重被改过了 —— 入口权重与"图在哪"这个 bug 无关')
check('④「让 DSH 画图」按钮仍在（不许被删）', /archd-gen/.test(arch) && /让 DSH 画图/.test(arch))

console.log('')
if (fails.length) {
  console.log(`RESULT FAIL · ${pass} 过 / ${fails.length} 未过`)
  for (const f of fails) console.log('  · ' + f)
  process.exit(1)
}
console.log(`RESULT PASS · ${pass} / 0`)
