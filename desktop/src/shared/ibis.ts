/**
 * IBIS（Issue-Based Information System）数据层（2026-12-13 · S-01 第一刀）
 *
 * 照抄点（Kunz & Rittel 1960s）：issue → position → argument 三层；
 * issue 可嵌套；argument 只能挂 position，不能直接挂 issue。
 *
 * 第一版**只做数据层 + 列表**，不做 issue map 图（抄源卡 `02aef804` 明确）。
 * 存储：`task-data/议题/<项目>.md`，人工/agent 写，方寸只读；本模块只解析与校验。
 *
 * 文件格式（与 `task-data/决定.md` 同风格的节式 Markdown）：
 *   ## I-001 · 议题标题
 *   - 父议题: I-000          （可空 = 顶级）
 *   - 状态: 待答
 *   - 来源: 出处
 *   ### P-001 · 方案标题
 *   - 状态: 候选
 *   - pro: 支持理由
 *   - con: 反对理由
 */

export type IbisStance = 'pro' | 'con'

export interface IbisArgument {
  stance: IbisStance
  text: string
}

export interface IbisPosition {
  id: string
  title: string
  status: string
  arguments: IbisArgument[]
}

export interface IbisIssue {
  id: string
  title: string
  /** 父议题 id；空 = 顶级 */
  parent: string
  status: string
  source: string
  positions: IbisPosition[]
}

export interface IbisDoc {
  project: string
  issues: IbisIssue[]
  /** 解析/结构问题（不是“没有议题”）；空 = 读全了 */
  problems: string[]
}

const ISSUE_RE = /^##\s+(I-\d+)\s*·\s*(.+)$/
const POSITION_RE = /^###\s+(P-\d+)\s*·\s*(.+)$/
const FIELD_RE = /^-\s+(父议题|状态|来源)\s*[:：]\s*(.*)$/
const ARG_RE = /^-\s+(pro|con|支持|反对)\s*[:：]\s*(.+)$/i

/**
 * 解析一份议题文件。坏行不当沉默：能定位的都进 `problems`，
 * 列表照常展示能读出来的部分（不因一处坏行把整篇吞掉）。
 */
export function parseIbis(text: string, project: string): IbisDoc {
  const issues: IbisIssue[] = []
  const problems: string[] = []
  const seenIds = new Set<string>()
  let curIssue: IbisIssue | null = null
  let curPos: IbisPosition | null = null

  const lines = String(text || '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    const at = i + 1

    const im = ISSUE_RE.exec(line)
    if (im) {
      const id = im[1]
      if (seenIds.has(id)) problems.push(`第 ${at} 行：id 重复 ${id}`)
      seenIds.add(id)
      curIssue = { id, title: im[2].trim(), parent: '', status: '待答', source: '', positions: [] }
      issues.push(curIssue)
      curPos = null
      continue
    }
    if (/^##\s/.test(line)) {
      problems.push(`第 ${at} 行：认不出的二级标题（议题必须写成 "## I-数字 · 标题"）`)
      curIssue = null
      curPos = null
      continue
    }

    const pm = POSITION_RE.exec(line)
    if (pm) {
      if (!curIssue) {
        problems.push(`第 ${at} 行：方案前面没有议题`)
        continue
      }
      const id = pm[1]
      if (seenIds.has(id)) problems.push(`第 ${at} 行：id 重复 ${id}`)
      seenIds.add(id)
      curPos = { id, title: pm[2].trim(), status: '候选', arguments: [] }
      curIssue.positions.push(curPos)
      continue
    }
    if (/^###\s/.test(line)) {
      problems.push(`第 ${at} 行：认不出的三级标题（方案必须写成 "### P-数字 · 标题"）`)
      curPos = null
      continue
    }

    const fm = FIELD_RE.exec(line)
    if (fm) {
      if (!curIssue) {
        problems.push(`第 ${at} 行：字段前面没有议题`)
        continue
      }
      if (curPos) {
        if (fm[1] === '状态') curPos.status = fm[2].trim() || '候选'
        else problems.push(`第 ${at} 行：方案下只认“状态”；父议题/来源是议题字段`)
        continue
      }
      if (fm[1] === '父议题') curIssue.parent = fm[2].trim()
      else if (fm[1] === '状态') curIssue.status = fm[2].trim() || '待答'
      else curIssue.source = fm[2].trim()
      continue
    }

    const am = ARG_RE.exec(line)
    if (am) {
      if (!curPos) {
        // IBIS 的硬规则：argument 只能挂 position，不能直接挂 issue。
        problems.push(`第 ${at} 行：argument 只能挂在 position 上，不能直接挂 issue`)
        continue
      }
      const stance: IbisStance = /^(pro|支持)$/i.test(am[1]) ? 'pro' : 'con'
      curPos.arguments.push({ stance, text: am[2].trim() })
      continue
    }
    // 其他行（说明 / 引用 / 空行）允许存在，不报错
  }

  // 父议题必须存在、不能是自己、不能成环
  const byId = new Map(issues.map((x) => [x.id, x]))
  for (const issue of issues) {
    if (!issue.parent) continue
    if (!byId.has(issue.parent)) problems.push(`${issue.id} 的父议题 ${issue.parent} 不存在`)
    if (issue.parent === issue.id) problems.push(`${issue.id} 的父议题不能是自己`)
  }
  for (const issue of issues) {
    const walked = new Set<string>()
    let cur: IbisIssue | undefined = issue
    while (cur && cur.parent) {
      if (walked.has(cur.id)) {
        problems.push(`${issue.id} 的父议题链成环`)
        break
      }
      walked.add(cur.id)
      cur = byId.get(cur.parent)
    }
  }

  return { project: String(project || '').trim(), issues, problems }
}

export interface IbisIssueRow extends IbisIssue {
  /** 树深度（顶级 = 0），只用于列表缩进，不写回文件 */
  depth: number
}

/** 把嵌套议题摊平成带深度的列表（父在前、子紧随）；父缺失的按顶级处理，不丢。 */
export function flattenIbis(issues: IbisIssue[]): IbisIssueRow[] {
  const byParent = new Map<string, IbisIssue[]>()
  const ids = new Set(issues.map((x) => x.id))
  for (const issue of issues) {
    const parent = issue.parent && ids.has(issue.parent) && issue.parent !== issue.id ? issue.parent : ''
    if (!byParent.has(parent)) byParent.set(parent, [])
    byParent.get(parent)!.push(issue)
  }
  const out: IbisIssueRow[] = []
  const seen = new Set<string>()
  const walk = (parent: string, depth: number): void => {
    for (const issue of byParent.get(parent) || []) {
      if (seen.has(issue.id)) continue
      seen.add(issue.id)
      out.push({ ...issue, depth })
      walk(issue.id, depth + 1)
    }
  }
  walk('', 0)
  // 成环的节点没有根可达：按剩余顺序补在后面，标成顶级（不静默丢）
  for (const issue of issues) {
    if (seen.has(issue.id)) continue
    seen.add(issue.id)
    out.push({ ...issue, depth: 0 })
  }
  return out
}
