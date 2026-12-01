/**
 * 作战计划「一次提成」的失败说明（2026-12-01 · 11-29 第 13 条）。
 *
 * 用户原话：「把同一句理由逐格重复 4 遍」—— 4 格都因为同一个原因失败时，
 * 旧实现是 `failed.join('；')`，于是屏幕上出现
 *   「P1（原因）；P2（原因）；P3（原因）；P4（原因）」
 * 同一句话写四遍，字号还被不同容器拉开。这里按原因归并：
 * **同一原因只写一次，后面列出受影响的格**；不同原因仍逐条写。
 *
 * 纯函数，Node 可直接测（`dist/shared/planFailures.js`）。
 */

export interface ProposeFailure {
  id: string
  reason: string
}

/**
 * 把后端错误里**逐格不同**的那一小段（`（P0【该格标题】）`）剥掉，只留共同原因。
 *
 * 现场（11-29 截图）：4 格的报错都是「这一格已经在计划卡里了（P0【既有红…】） ——
 * 同一格不用再提一次；要改它请在界面上用「改一句」」，只有括号里的格号/标题不同。
 * 直接按原文分组的话 4 条永远分不到一组 —— 所以先剥掉 `（P<n>…）` 再归并。
 * 剥掉的只是**摘要**里的重复；每格自己的 id 仍会列出来，详情里原句也还在。
 */
function normalizeReason(reason: string): string {
  return String(reason || '')
    .replace(/（\s*P\d+[^）]*）/g, '')
    .replace(/\(\s*P\d+[^)]*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || '未知原因'
}

/**
 * `failures` → 一段人话（不返回空串以外的兜底话术：调用方自己决定要不要显示）。
 *
 * 例：
 *   [{id:'P1',reason:'没带澄清卷'},{id:'P2',reason:'没带澄清卷'},{id:'P3',reason:'重号'}]
 *   → 「没提成 3 格 —— P1 / P2：没带澄清卷；P3：重号」
 */
export function describeProposeFailures(failures: ProposeFailure[]): string {
  const list = (Array.isArray(failures) ? failures : [])
    .filter((f) => f && String(f.id || '').trim())
  if (!list.length) return ''
  const byReason = new Map<string, string[]>()
  for (const f of list) {
    const reason = normalizeReason(String(f.reason || ''))
    const ids = byReason.get(reason) || []
    ids.push(String(f.id))
    byReason.set(reason, ids)
  }
  const parts = Array.from(byReason.entries())
    .map(([reason, ids]) => `${ids.join(' / ')}：${reason}`)
  return `没提成 ${list.length} 格 —— ${parts.join('；')}`
}
