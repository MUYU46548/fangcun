/**
 * IBIS 数据层（2026-12-13 · S-01 第一刀）
 *
 * 只读：`task-data/议题/<项目>.md` 由人或 agent 写，方寸只解析/展示。
 * 第一版不做 issue map 图，也不在界面里编辑（抄源卡 `02aef804`：先数据层 + 列表）。
 */
import * as fs from 'fs'
import * as path from 'path'
import { getTaskDir } from './index'
import { parseIbis, type IbisDoc } from '../../shared/ibis'

export interface IbisLoadResult extends IbisDoc {
  exists: boolean
  /** 相对数据根的路径，给界面显示；项目 id 不合法时为空 */
  file: string
}

export function ibisRelPath(project: string): string {
  return '议题/' + String(project || '').trim() + '.md'
}

export function loadIbis(project: string): IbisLoadResult {
  const pid = String(project || '').trim()
  if (!/^[\w-]+$/.test(pid)) {
    return { project: pid, issues: [], problems: ['项目 id 不合法（只允许字母/数字/下划线/连字符）'], exists: false, file: '' }
  }
  const rel = ibisRelPath(pid)
  const file = path.join(getTaskDir(), rel)
  if (!fs.existsSync(file)) {
    return { project: pid, issues: [], problems: [], exists: false, file: rel }
  }
  try {
    const text = fs.readFileSync(file, 'utf-8')
    return { ...parseIbis(text, pid), exists: true, file: rel }
  } catch (e: any) {
    return { project: pid, issues: [], problems: ['读不到议题文件：' + String((e && e.message) || e)], exists: true, file: rel }
  }
}
