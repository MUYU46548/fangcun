/**
 * 规划控制面 · 按钮驱动的“继续规划”信号（2026-12-19 · 卡 40e612b6）
 *
 * 用户明确：永远不敲命令，只点按钮。回答完 / 需要下一回合 / 已确认待 delivery 时，
 * 方寸必须让 DSH 里的规划会话自己开下一回合，而不是让用户去敲 `/fangcun-plan-*`。
 *
 * 为什么复用 `.dispatch-dsh/` 文件而不是直接调用 DSH：
 *   · 方寸不 import DSH，插件不 import 方寸；两边只能靠文件握手（同 dispatchToDsh）。
 *   · 继续一个**已经存在**的规划会话不是“开新会话”——不占派单日额度、不吃冷却，
 *     由插件消费 `control-*.md` 并调用既有 open/resume 规划会话逻辑。
 *   · 仍需 source=gui + HMAC 签名：只写数据根的 agent 不能伪造唤醒。
 */
import * as fs from 'fs'
import * as path from 'path'
import { dispatchDirPath } from './dispatchConfig'
import { ensureDispatchSecret, newDispatchNonce, signDispatch } from './dispatchSign'

export interface PlanningControlWakeResult {
  ok: boolean
  path?: string
  at?: string
  error?: string
}

function safePart(raw: string): string {
  return String(raw || '').replace(/[^A-Za-z0-9_.-]/g, '_') || 'project'
}

function safeFocus(raw: string): string {
  const s = String(raw || '').replace(/\r?\n/g, ' ').trim()
  if (!s || s.includes('-->') || s.includes('<!--') || s.length > 500) return ''
  return s
}

export function writePlanningControlWake(
  project: string,
  opts: { resume?: boolean; focus?: string; at?: number } = {},
): PlanningControlWakeResult {
  const pid = String(project || '').trim()
  if (!pid) return { ok: false, error: '缺项目 id' }
  const dir = dispatchDirPath()
  const now = Number(opts.at) && Number.isFinite(Number(opts.at)) ? Number(opts.at) : Date.now()
  const at = new Date(now).toISOString()
  const focus = safeFocus(opts.focus || '')
  const resume = opts.resume !== false
  const body = [
    '<!-- fc-plan v1',
    'mode: control',
    `resume: ${resume ? 1 : 0}`,
    `focus: ${focus}`,
    '-->',
    '',
    '方寸规划控制面：用户已在方寸界面点了按钮，请按方寸当前规划会话继续。',
  ].join('\n')
  const nonce = newDispatchNonce()
  const safe = safePart(pid)
  const stamp = at.replace(/[-:T.Z]/g, '').slice(0, 17)
  const file = path.join(dir, `control-${safe}-${stamp}.md`)
  try {
    fs.mkdirSync(dir, { recursive: true })
    // 同一项目只保留最新的一份继续信号（连点两次不排队开两个回合）
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name === path.basename(file)) continue
        if (name.startsWith(`control-${safe}-`) && name.endsWith('.md')) {
          fs.unlinkSync(path.join(dir, name))
        }
      }
    } catch { /* 旧文件删不掉不挡新文件 */ }
    const secret = ensureDispatchSecret()
    const source = 'gui'
    const kind = 'plan'
    const sig = signDispatch(secret, {
      source,
      project: pid,
      at,
      kind,
      nonce,
      chars: body.length,
      missing: [],
      body,
    })
    const text = [
      '<!-- fangcun-dispatch v1',
      `project: ${pid}`,
      'projectName: ',
      `at: ${at}`,
      `kind: ${kind}`,
      `source: ${source}`,
      'logId: ',
      `nonce: ${nonce}`,
      `sig: ${sig}`,
      `chars: ${body.length}`,
      'missing: ',
      '-->',
      '',
      body,
    ].join('\n')
    fs.writeFileSync(file, text, 'utf-8')
    return { ok: true, path: file, at }
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) }
  }
}
