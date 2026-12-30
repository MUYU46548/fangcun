/**
 * 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：筹划验收的机检判据跑一次（只读，不自动验收）。
 *
 * 口径：
 *   · 判据从 `doc.acceptance` 里按四类前缀抽（`shared/shapePlanning#shapeAcceptanceCriteria`）；
 *   · 真跑复用 `main/checks/runner#runCriteria`（不新建第二套执行器）；
 *   · **显式动作**才会起进程：只有用户在验收确认里点“先跑判据”才调这里；
 *   · 0 条判据 = `hasCriteria:false`（纯人检），不假绿；好 / 不好仍由人点，不替人验收；
 *   · 判据里的相对路径以项目仓库为根（`project` 在 registry 里登记的 repo）；没挂项目 / 没登记仓库
 *     就落到数据目录（与 `plans:checks` 的默认口径一致）。
 */
import * as path from 'path'
import { getDataDir, parseRegistry } from './data'
import { readShapeRecord } from './data/shapePlanning'
import { shapeDocCheckLines } from '../shared/shapePlanning'
import { runCriteria, type CheckResult } from './checks/runner'

export interface ShapeAcceptanceCheckInput {
  id?: string
  /** 显式指定判据的相对路径根（测试 / 特殊场景用） */
  repo?: string
  /** 单条 cmd 的超时（测试用；上限仍被 runner 夹在 60s） */
  timeoutMs?: number
}

export interface ShapeAcceptanceCheckResult {
  ok: boolean
  error?: string
  id?: string
  criteria: string[]
  hasCriteria: boolean
  results: CheckResult[]
  total: number
  passed: number
  failed: number
  unknown: number
  /** 判据相对路径的根（运行目录） */
  repo?: string
}

function emptyResult(ok: boolean, error?: string, id?: string): ShapeAcceptanceCheckResult {
  return { ok, ...(error ? { error } : {}), ...(id ? { id } : {}), criteria: [], hasCriteria: false, results: [], total: 0, passed: 0, failed: 0, unknown: 0 }
}

/** 判据的相对路径根：显式 repo > 项目在 registry 登记的仓库 > 数据目录。 */
export function resolveShapeRepo(project: string | undefined, explicit?: string): string {
  const want = String(explicit || '').trim()
  if (want) return want
  let dataDir = ''
  try { dataDir = getDataDir() } catch { dataDir = '' }
  const pid = String(project || '').trim()
  if (pid) {
    try {
      const row = (parseRegistry() || []).find((p: any) => String((p && p.id) || '') === pid)
      const raw = String((row && row.repo) || '').trim()
      if (raw) {
        const abs = path.isAbsolute(raw) ? raw : path.resolve(dataDir || '.', raw)
        return abs
      }
    } catch { /* registry 读不到 → 落到数据目录，不报假错 */ }
  }
  return dataDir || process.cwd()
}

export async function checkShapeAcceptance(input: ShapeAcceptanceCheckInput): Promise<ShapeAcceptanceCheckResult> {
  const id = String(input && input.id || '').trim()
  if (!id) return emptyResult(false, '缺少筹划 id')
  const r = readShapeRecord(id)
  if (!r.ok || !r.exists || !r.record) return emptyResult(false, r.error || '读不到这条筹划', id)
  // 2026-12-30（卡 1229 · B）：新记录用 acceptanceChecks；旧记录（无该字段）回退解析 acceptance 原文。
  const criteria = shapeDocCheckLines(r.record.doc)
  const repo = resolveShapeRepo(r.record.project, input && input.repo)
  if (!criteria.length) {
    return {
      ok: true, id, criteria: [], hasCriteria: false, results: [],
      total: 0, passed: 0, failed: 0, unknown: 0, repo,
    }
  }
  const summary = await runCriteria(criteria, { root: repo, timeoutMs: input && input.timeoutMs })
  const results = Array.isArray(summary.results) ? summary.results : []
  return {
    ok: true,
    id,
    criteria,
    hasCriteria: true,
    results,
    total: results.length,
    passed: results.filter((x) => x.state === 'pass').length,
    failed: results.filter((x) => x.state === 'fail').length,
    unknown: results.filter((x) => x.state === 'unknown').length,
    repo,
  }
}
