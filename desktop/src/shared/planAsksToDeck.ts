/**
 * 规划提问 → 问卷出卷规格（2026-12-07）
 *
 * 病根（本轮实测，不是猜）：
 *   规划产出的 `asks` 是 `{ask, why}` —— **一个问题 + 一句理由**；
 *   问卷要的是 `{id, ask, options:[{k,t,d}], line}` —— **≥2 个互斥选项 + 每项代价 + 验收线**。
 *   形状装不进，于是 `planDraft` 只能把 asks 渲染成一段 Markdown 文本（见 `:665`），
 *   问完就蒸发：下一轮模型重新猜 → 用户看到的永远是"每次都问同类问题、效果都差"。
 *
 * 这个模块只做一件事：把规划的问题**变成一张能答、答了能回灌的问卷**。
 * 纯函数、零依赖 —— 用例直接喂数据断言，不经 Electron。
 *
 * 三条硬边界（都是用户/项目定的，不是我的口味）：
 *   · **不许静默补选项**：显式给了 1 个选项 = 出卷规格本身有错，拒绝并点名；
 *     只有"没给选项"（纯提问）才由这里补成互斥二选一 —— 否则等于替人编答案。
 *   · **不许改写 ask 原文**：问卷是给人答的，改写成空话就答不出真东西。
 *   · **题号必须可复现**：同一批问题两次出同一个 id，题库查重才认得出"这题问过了"。
 * 2026-12-14（卡 `治不给信息就让人决策…67bcf48c`）加第四条：
 *   · **必须带 opinion**：出卷方要给“推荐哪个 + 为什么 + 一个数字/路径”。
 *     没有就整条丢掉并报错 —— 不许替它编推荐（那是另一种编答案）。
 */

import type { QnDeckSpec, QnItemSpec, QnOptSpec } from './qnDeckSpec'

/** 规划侧的一条提问（比 `ValidAsk` 宽：可以自带选项与验收线） */
export interface PlanAskInput {
  ask?: string
  why?: string
  /** 出卷方的推荐（2026-12-14 起必填）：点名一个选项键 + 为什么 + 至少一个数字/路径 */
  opinion?: string
  /** 现状（2026-12-15 · 六样之一）：现在默认会发生什么（必填，最好带一条真实样例） */
  now?: string
  /** 不答的代价（六样之五）：不答默认走哪条、会失去什么（必填） */
  notAnswer?: string
  /** 显式给出的互斥选项；**给了就必须 ≥2 条且每条有代价** */
  options?: QnOptSpec[]
  /** 显式给出的验收线 */
  line?: string
  /** 参照物 / 入口 */
  look?: string
  /** 证据来源 */
  src?: string
}

export interface AskToDeckResult extends QnDeckSpec {
  /** 转换失败时的说明；成功为空串 */
  error: string
  /** 被丢掉的问题及原因（不许静默丢弃） */
  dropped: string[]
}

const DEFAULT_BOUNDARY = '答完点批准才生效；答案会作为验收线回灌下一轮规划。'

/** 题号前缀：规划提问统一用 `Q`，与人工问卷（S/M 系列）分开，避免撞号 */
const ID_PREFIX = 'Q'

/**
 * 稳定题号：同一句 ask 永远得到同一个号。
 *
 * 为什么不用顺序号（Q1/Q2…）：同一个 ask 在多轮里位置会变（有的被答掉、有的新增），
 * 按位置编号会让老题换号 → 题库查重把它当新题 → **同一件事反复问**，正是要治的病。
 * 所以按 ask 文本的短哈希定号。
 */
function stableId(ask: string, used: Set<string>): string {
  const s = String(ask || '').trim()
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0
  let id = ID_PREFIX + (h % 9000 + 1000)
  // 极小概率撞号：往后顺延，保证卷内唯一
  while (used.has(id)) id = ID_PREFIX + ((Number(id.slice(1)) + 1) % 9000 + 1000)
  used.add(id)
  return id
}

/** 纯提问没给选项时，补一对互斥二选一（“要做 / 不做”），不是替人编答案 */
function defaultOptions(): QnOptSpec[] {
  return [
    {
      k: 'A', t: '要，而且现在就排进来', d: '占用本轮工期；不做完会挡住后续依赖它的卡',
      daily: '明天打开方寸，推荐执行里就会出现这件事；本轮先做它',
      rollback: '把这张卡移回原状态就能停手；已花掉的轮次不会回来',
    },
    {
      k: 'B', t: '不要，先搁置', d: '省下本轮工期；但相关卡继续停在原状态，且可能反复被提起',
      daily: '明天打开方寸，这一项不会出现在推荐执行里；相关卡仍在原地',
      rollback: '想捡回来时重新提一次即可；期间不会有人替你做它',
    },
  ]
}

/**
 * 把一批规划提问转成出卷规格。
 *
 * @returns 成功时 `questions` 非空、`error` 为空串；失败时 `questions` 为空、`error` 非空，
 *          且**一条都不许落盘**（调用方据此拒绝出卷）。
 */
export function asksToDeckSpec(input: {
  title: string
  project?: string
  asks: PlanAskInput[]
  deck?: string
  boundary?: string
  /** 术语翻译（六样之六）：全卷至少一条 */
  glossary?: { term: string; plain: string }[]
}): AskToDeckResult {
  const asks = Array.isArray(input?.asks) ? input.asks : []
  const used = new Set<string>()
  const questions: QnItemSpec[] = []
  const dropped: string[] = []
  const errors: string[] = []

  for (const a of asks) {
    const ask = String(a?.ask || '').trim()
    // 空问题必须报错，不能只塞进 dropped：调用方看 error 为空就会真落一张缺题的卷。
    if (!ask) {
      const msg = '有一条提问是空的（没有 ask 文本）—— 出不了题，整批拒绝'
      errors.push(msg)
      dropped.push(msg)
      continue
    }

    const given = Array.isArray(a?.options) ? a.options.filter((o) => o && String(o.t || '').trim()) : []
    if (given.length === 1) {
      // 显式只给一个选项 = 规格错。不许补成 2 个 —— 那等于替人把"没得选"伪装成"有得选"。
      const msg = `「${ask.slice(0, 30)}」只给了 1 个选项，出不了互斥题（问卷要求 ≥2 个）`
      errors.push(msg)
      dropped.push(msg)
      continue
    }
    const options = given.length >= 2
      ? given.map((o, i) => ({
        k: String(o.k || String.fromCharCode(65 + i)).trim(),
        t: String(o.t || '').trim(),
        d: String(o.d || '').trim(),
        daily: String(o.daily || '').trim(),
        rollback: String(o.rollback || '').trim(),
      }))
      : defaultOptions()

    const badCost = options.filter((o) => !o.d)
    if (badCost.length) {
      const msg = `「${ask.slice(0, 30)}」有 ${badCost.length} 个选项没写代价（问卷硬要求：没代价的选项不进卷）`
      errors.push(msg)
      dropped.push(msg)
      continue
    }

    // 2026-12-14：推荐意见必填。缺了就丢这一条 —— 不替它编推荐。
    const opinion = String(a?.opinion || '').trim()
    if (!opinion) {
      const msg = `“${ask.slice(0, 30)}”没给【意见】（推荐哪个 + 为什么 + 一个数字/路径）—— 出卷方必须表态`
      errors.push(msg)
      dropped.push(msg)
      continue
    }

    // 2026-12-15 · 六样（卡 67bcf48c 的 11-28 追加）：光有推荐还不够，用户要能判断。
    const now = String(a?.now || '').trim()
    const notAnswer = String(a?.notAnswer || '').trim()
    const badDaily = options.filter((o) => !String(o?.daily || '').trim())
    if (!now) {
      const msg = `“${ask.slice(0, 30)}”没给【现状】（现在默认会发生什么）—— 六样之一，缺了就只能凭想象选`
      errors.push(msg)
      dropped.push(msg)
      continue
    }
    if (!notAnswer) {
      const msg = `“${ask.slice(0, 30)}”没给【不答的代价】—— 六样之五，缺了用户不知道会失去什么`
      errors.push(msg)
      dropped.push(msg)
      continue
    }
    if (badDaily.length) {
      const msg = `“${ask.slice(0, 30)}”有 ${badDaily.length} 个选项没写日常后果（六样之二）—— 只写代价不够`
      errors.push(msg)
      dropped.push(msg)
      continue
    }
    const badRollback = options.filter((o) => !String(o?.rollback || '').trim())
    if (badRollback.length) {
      const msg = `“${ask.slice(0, 30)}”有 ${badRollback.length} 个选项没写可回滚（六样之四）`
      errors.push(msg)
      dropped.push(msg)
      continue
    }

    questions.push({
      id: stableId(ask, used),
      nav: ask.length > 14 ? ask.slice(0, 14) + '…' : ask,
      ask,
      options,
      opinion,
      now,
      notAnswer,
      look: String(a?.look || '').trim() || undefined,
      // why 放进【出处】：人答的时候要看见"为什么现在问这个"
      src: String(a?.src || '').trim() || String(a?.why || '').trim() || undefined,
      // 验收线必填：没给就落一句可执行的默认线，绝不留空
      line: String(a?.line || '').trim() || '答了却没人照它改 = 违规；这题的答案要出现在下一轮规划的 cites 里',
    })
  }

  return {
    title: String(input?.title || '').trim() || '规划提问',
    project: input?.project ? String(input.project) : undefined,
    boundary: String(input?.boundary || '').trim() || DEFAULT_BOUNDARY,
    deck: input?.deck ? String(input.deck).replace(/[\\/:*?"<>|]/g, '_') : undefined,
    glossary: (Array.isArray(input?.glossary) ? input.glossary : [])
      .filter((g) => g && String(g.term || '').trim() && String(g.plain || '').trim())
      .map((g) => ({ term: String(g.term).trim(), plain: String(g.plain).trim() })),
    questions,
    error: errors.length ? errors.join('；') : '',
    dropped,
  }
}
