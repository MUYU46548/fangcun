#!/usr/bin/env node
/**
 * 规划判定器 / 收敛账 CLI（2026-12-17 · 卡 5657e326 / 25c2efd4 / 1217 收尾）
 *
 * 为什么存在：`scripts/plan.py`、`scripts/converge.py` 与桌面判定器曾经是**两份实现** ——
 * 统计口径只要差一处，同一批卡就会报出 108 / 110 / 226 三个数。
 * 现在唯一实现是 `desktop/src/shared/planJudge.ts`（经 `getPlanningDigest` 读 `loadTasks('active')`），
 * Python 只读脚本只负责把参数带到这里，不再自己解析 frontmatter / 自己算。
 *
 * 用法：
 *   node desktop/dist/main/checks/plan-judge-cli.js judge --project <id> [--data-dir <根>] [--json] [--now <ISO>]
 *   node desktop/dist/main/checks/plan-judge-cli.js converge [--project <id>] [--days 7] [--data-dir <根>] [--json]
 *   node desktop/dist/main/checks/plan-judge-cli.js all --project <id> [...]
 *
 * 只读：只 `setDataDir` + 读卡；不改任何卡、不写报告。
 */
import * as fs from 'fs'
import * as path from 'path'
import { setDataDir, loadTasks } from '../data'
import { getPlanningDigest, type PlanningDigestOptions } from '../data/planningOrgans'
import type { PlanJudgeResult, ConvergenceResult } from '../../shared/planJudge'

function argOf(argv: string[], name: string, fallback = ''): string {
  const i = argv.indexOf(name)
  if (i >= 0 && i + 1 < argv.length) return String(argv[i + 1] || '')
  const eq = argv.find((a) => a.startsWith(name + '='))
  return eq ? eq.slice(name.length + 1) : fallback
}

function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(name)
}

function defaultDataRoot(): string {
  // dist/main/checks -> 仓库根（源码里也是同一个相对层次：src/main/checks -> 仓库根）
  return path.resolve(__dirname, '..', '..', '..', '..')
}

function fmtAge(age: number | null): string {
  return age === null ? '时间未知' : age + ' 天'
}

function judgeText(project: string, j: PlanJudgeResult): string {
  const lines: string[] = []
  lines.push(`项目 ${project} · 未结 ${j.total} 张`)
  lines.push('')
  lines.push(`① 该砍（${j.cutCount} 张）—— 下面这些现在就不该占位置`)
  for (const c of j.cut.slice(0, 25)) {
    lines.push(`   ${String(c.id).slice(0, 46).padEnd(46)} ${c.reasons.join('；')}`)
  }
  if (j.cutCount > 25) lines.push(`   ……还有 ${j.cutCount - 25} 张`)
  lines.push('')
  lines.push(`② 候选（${j.candidateTotal} 张）—— 机器只把候选与判据摆齐，做哪件由你点一句`)
  for (const c of j.candidates) {
    const has = c.criteria.length ? '有判据' : '无判据'
    lines.push(`   ${String(c.id).slice(0, 46).padEnd(46)} [${c.priority || '-'}] ${has} ${String(c.title).slice(0, 34)}`)
  }
  lines.push('')
  lines.push('③ 验（候选各自怎么算做完 —— 没有判据的先补一条，不许开工）')
  for (const c of j.candidates) {
    if (c.criteria.length) lines.push(`   ${String(c.id).slice(0, 46).padEnd(46)} ${c.criteria[0].slice(0, 90)}`)
    else lines.push(`   ${String(c.id).slice(0, 46).padEnd(46)} 没有判据 → 先补 cmd/num/str/file`)
  }
  lines.push('')
  lines.push(`（该砍 ${j.cutCount} 张 · 该砍理由：没判据 ${j.cutByReason.noCriteria} / ${j.staleDays} 天没人碰 ${j.cutByReason.stale} / 标题重复 ${j.cutByReason.duplicate} / 没更新时间 ${j.cutByReason.noTime}）`)
  lines.push('（砍=移“已取消”或并卡；做=选中的那件之外的先别碰；验=判据不绿不算做完）')
  return lines.join('\n')
}

function convergenceText(cv: ConvergenceResult, rows: { project: string; cv: ConvergenceResult }[], now: Date): string {
  const lines: string[] = []
  lines.push(`收敛账 · 窗口 ${cv.windowDays} 天 · 截至 ${now.toISOString().replace('T', ' ').slice(0, 16)} UTC`)
  lines.push('口径：未结=状态不是完成/已取消；关闭=窗口内变为完成或已取消；净减=关闭-新增（负数=往后退）；回潮=被驳回重做')
  lines.push('')
  lines.push(`${'项目'.padEnd(22)} ${'未结'.padStart(6)} ${'新增'.padStart(6)} ${'关闭'.padStart(6)} ${'净减'.padStart(6)} ${'回潮'.padStart(6)}`)
  for (const r of rows) {
    const flag = r.cv.net < 0 ? '  <- 在后退' : ''
    lines.push(`${r.project.slice(0, 22).padEnd(22)} ${String(r.cv.open).padStart(6)} ${String(r.cv.added).padStart(6)} ${String(r.cv.closed).padStart(6)} ${String(r.cv.closed - r.cv.added).padStart(6)} ${String(r.cv.recurrence).padStart(6)}${flag}`)
  }
  lines.push('')
  const totalOpen = rows.reduce((a, r) => a + r.cv.open, 0)
  const totalAdd = rows.reduce((a, r) => a + r.cv.added, 0)
  const totalDone = rows.reduce((a, r) => a + r.cv.closed, 0)
  const totalRew = rows.reduce((a, r) => a + r.cv.recurrence, 0)
  lines.push(`合计：未结 ${totalOpen} · 窗口内新增 ${totalAdd} · 关闭 ${totalDone} · 净减 ${totalDone - totalAdd} · 回潮 ${totalRew}`)
  if (totalAdd + totalDone) {
    lines.push(`窗口内关闭率：${totalDone}/${totalAdd + totalDone} = ${Math.round((100 * totalDone) / (totalAdd + totalDone))}%（<50% = 新长的比修掉的多，谈不上收敛）`)
  }
  const ageRows: { project: string; item: { id: string; ageDays: number | null } }[] = []
  for (const r of rows) for (const o of r.cv.oldest) ageRows.push({ project: r.project, item: o })
  ageRows.sort((a, b) => (b.item.ageDays ?? -1) - (a.item.ageDays ?? -1))
  if (ageRows.length) {
    lines.push('')
    lines.push('拖最久（按最后更新时间；“没人碰”比“做不完”更该先看）：')
    for (const x of ageRows.slice(0, 5)) {
      lines.push(`  ${String(fmtAge(x.item.ageDays)).padStart(6)} · ${x.project.slice(0, 12).padEnd(12)} ${String(x.item.id).slice(0, 44)}`)
    }
  }
  return lines.join('\n')
}

function allProjectIds(): string[] {
  const set = new Set<string>()
  for (const t of loadTasks('active')) {
    const raw = (t.fm as any).project
    const list = Array.isArray(raw) ? raw : [raw]
    for (const x of list) {
      const p = String(x || '').trim()
      if (p) set.add(p)
    }
  }
  return [...set].sort()
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const known = ['judge', 'converge', 'all']
  const command = known.includes(String(argv[0] || '')) ? String(argv[0]) : 'all'
  const project = argOf(argv, '--project', '')
  const dataRoot = path.resolve(argOf(argv, '--data-dir', defaultDataRoot()))
  const days = Math.max(1, Math.floor(Number(argOf(argv, '--days', '7')) || 7))
  const nowRaw = argOf(argv, '--now', '')
  const now = nowRaw ? new Date(nowRaw) : undefined
  if (now && Number.isNaN(now.getTime())) {
    console.error('--now 不是合法 ISO 时间：' + nowRaw)
    return 2
  }
  if (!fs.existsSync(path.join(dataRoot, 'task-data'))) {
    console.error('找不到 task-data：' + path.join(dataRoot, 'task-data'))
    return 2
  }
  try {
    setDataDir(dataRoot)
  } catch (e: any) {
    console.error('数据根不可用：' + dataRoot + '（' + (e?.message || e) + '）')
    return 2
  }

  const opts: PlanningDigestOptions = { windowDays: days, now }
  const json = hasFlag(argv, '--json')

  if (command === 'judge') {
    if (!project) {
      console.error('judge 需要 --project <项目id>')
      return 2
    }
    const digest = getPlanningDigest(project, opts)
    if (json) console.log(JSON.stringify({ project, judge: digest.judge, convergence: digest.convergence }, null, 2))
    else console.log(judgeText(project, digest.judge))
    return 0
  }

  if (command === 'converge') {
    const ids = project ? [project] : allProjectIds()
    if (!ids.length) {
      console.error('读不到任何卡 —— 数据目录不对？' + dataRoot)
      return 2
    }
    const rows = ids.map((id) => ({ project: id, cv: getPlanningDigest(id, opts).convergence }))
    rows.sort((a, b) => (b.cv.open - a.cv.open) || ((a.cv.closed - a.cv.added) - (b.cv.closed - b.cv.added)))
    if (json) {
      console.log(JSON.stringify({ windowDays: days, projects: rows.map((r) => ({ project: r.project, convergence: r.cv })) }, null, 2))
    } else {
      const sample = rows[0].cv
      console.log(convergenceText(sample, rows, now || new Date()))
    }
    return 0
  }

  if (command === 'all') {
    if (!project) {
      console.error('all 需要 --project <项目id>')
      return 2
    }
    const digest = getPlanningDigest(project, opts)
    if (json) {
      console.log(JSON.stringify({ project, judge: digest.judge, convergence: digest.convergence }, null, 2))
    } else {
      console.log(judgeText(project, digest.judge))
      console.log('')
      console.log(convergenceText(digest.convergence, [{ project, cv: digest.convergence }], now || new Date()))
    }
    return 0
  }
  return 2
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((e) => {
    console.error('判定器 CLI 失败：' + ((e && e.stack) || e))
    process.exit(1)
  })
}
