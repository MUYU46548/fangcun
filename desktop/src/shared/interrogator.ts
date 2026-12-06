/**
 * L3 拷问官 · 确定性二次意见（2026-12-06 · P26）
 *
 * 用户要的不是“再一个评分器”，是**能指出具体缺陷、带证据的二次意见**。
 * 这一层不调模型、不猜质量：只查“结论卡/结果记录/占位话/证据”这几件可机检的事。
 *
 * 边界（与 D-378 一致）：
 *   · 默认关、单项目试点；本函数只是判据，是否启用由 `reviewVerdictProjects` 决定；
 *   · 单次 ≤50k token（调用方把预算传进来；超了直接拒，不悄悄截断）；
 *   · **同模型也标“二次意见”**，不许叫独立；这里不涉及模型选择，只判产物。
 */

import { parseReviewVerdict } from './reviewVerdict'

export const INTERROGATOR_MAX_TOKENS = 50_000

export interface InterrogationFinding {
  code: string
  why: string
  ref?: string
}

export interface InterrogationInput {
  /** 结论卡正文（L3 的产物） */
  verdictBody: string
  /** 目标卡正文（被拷问的交付物） */
  targetBody: string
  /** 本次预算（token）；默认 50k，超过直接拒 */
  budgetTokens?: number
}

export interface InterrogationResult {
  pass: boolean
  findings: InterrogationFinding[]
  evidence: string[]
  note: string
}

const PLACEHOLDER = /(TODO|待补|待定|应该没问题|差不多了|大概没问题|回头再说)/i

/**
 * 确定性拷问：过 / 不过 + 点名缺陷（不评分、不打分）。
 * 盲测口径：一坏一好必须一拒一过；两边都过 = 这套没牙。
 */
export function interrogate(input: InterrogationInput): InterrogationResult {
  const findings: InterrogationFinding[] = []
  const evidence: string[] = []
  const budget = Number.isFinite(input?.budgetTokens) ? Number(input.budgetTokens) : INTERROGATOR_MAX_TOKENS
  if (budget > INTERROGATOR_MAX_TOKENS) {
    findings.push({ code: 'budget', why: `单次预算 ${budget} > ${INTERROGATOR_MAX_TOKENS}，不允许悄悄截断` })
  }

  const verdict = parseReviewVerdict(String(input?.verdictBody || ''))
  if (verdict.conclusion !== '通过') {
    findings.push({ code: 'verdict-not-pass', why: `结论卡不是“通过”（${verdict.conclusion || '空'}）` })
  }
  if (!/:/.test(verdict.evidence) && !/[\\/]/.test(verdict.evidence) && !/task-\d{8}-\d{3}/.test(verdict.evidence)) {
    findings.push({ code: 'verdict-no-evidence', why: '结论卡没有可查证据（文件路径 / cmd: / 卡 id）' })
  } else {
    evidence.push(...String(verdict.evidence).split(/[；;、\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 3))
  }

  const target = String(input?.targetBody || '')
  if (!/##\s*结果记录/.test(target)) {
    findings.push({ code: 'no-result-record', why: '目标卡没有「## 结果记录」——交付物没有可核对的结论' })
  }
  const ph = PLACEHOLDER.exec(target + '\n' + String(input?.verdictBody || ''))
  if (ph) findings.push({ code: 'placeholder', why: `交付物里还有占位话「${ph[1]}」` })
  if (!/(cmd\s*[:：]|task-\d{8}-\d{3}|commit\s+[0-9a-f]{7,}|[A-Za-z]:?[\\/][\w./-]+\.(ts|js|py|md))/.test(target)) {
    findings.push({ code: 'no-target-evidence', why: '目标卡的结果记录里没有可查证据（cmd: / 路径 / commit / 卡 id）' })
  }

  return {
    pass: findings.length === 0,
    findings,
    evidence,
    note: '这是二次意见，不是独立裁决；同模型 + 不同上下文也算“二次意见”，不冒充独立。',
  }
}
