/**
 * 记忆写入口硬闸的共用口径（2026-12-26）。
 *
 * 单点放在主进程 memory.ts 的唯一写入口；这里只放纯规则，供主进程、界面与测试共用。
 * 七类驳回原因只许有一份；写前清单、命中驳回、原因规则都按这份口径。
 */

export const REJECT_REASONS = ['常识', '一次性', '证据不足', '重复', '错误', '太片面', '不值得记'] as const
export type RejectReason = (typeof REJECT_REASONS)[number]

export const REJECT_REASON_HINTS: Record<RejectReason, string> = {
  常识: '本来就应该知道，不记也做得到',
  一次性: '一次性的状态或临时事件，过一阵就失效',
  证据不足: '没有原文、事实或可核证据支撑',
  重复: '已有有效或已撤销的同类条目',
  错误: '结论不成立、说反了或已经被事实推翻',
  太片面: '只适用于单一场合，容易以偏概全',
  不值得记: '空泛、占位或对以后没有用处',
}

export const REJECT_RULES: Array<{ reason: RejectReason; re: RegExp; rule: string }> = [
  {
    reason: '常识',
    re: /本来就应该知道|本来就该知道|本来就知道|谁都知道|显而易见|这是常识|基本常识|不用说也知道/,
    rule: '常识：不需要提醒就知道的空话，直接拒绝',
  },
  {
    reason: '一次性',
    re: /一次性事件|临时事件|只此一次|这次做完就|过了这阵|临时信息|(?:已经?修复|已解决|已上线|已发布).{0,12}(?:不用|无需|不再)/,
    rule: '一次性：只描述本次状态，不是以后能复用的规矩',
  },
  {
    reason: '证据不足',
    re: /证据不足|没有证据|无证据|缺证据/,
    rule: '证据不足：claim 自己都承认没有证据',
  },
  {
    reason: '重复',
    re: /重复记忆|重复事项|和已有.{0,12}重复/,
    rule: '重复：和已有有效或已撤销条目说的是同一件事',
  },
  {
    reason: '错误',
    re: /错误结论|这条是错的|结论不成立|说错了/,
    rule: '错误：结论与事实相反或已被推翻',
  },
  {
    reason: '太片面',
    re: /太片面|过于片面|以偏概全|只适用于这一种/,
    rule: '太片面：把单一场合当通用规矩',
  },
  {
    reason: '不值得记',
    re: /不值得记|废话|无意义|浪费记忆|没什么好记|不用记进记忆/,
    rule: '不值得记：空泛、占位或对以后没有用处',
  },
]

export function normalizeRejectReason(raw: unknown): RejectReason | '' {
  const s = String(raw ?? '').trim()
  return (REJECT_REASONS as readonly string[]).includes(s) ? (s as RejectReason) : ''
}

/**
 * 从旧审批备注里认驳回原因。
 * 旧数据只有自由文本（如“证据不足”“已经修好了”）；认不出时归“不值得记”，
 * 但仍原样保留旧备注，绝不改写它。
 */
export function inferRejectReason(note: unknown, claim = ''): RejectReason {
  const s = String(note ?? '').trim()
  const c = String(claim ?? '').trim()
  const text = s || c
  if (/证据不足|没有证据|无证据|缺证据/.test(text)) return '证据不足'
  if (/太片面|片面|以偏概全/.test(text)) return '太片面'
  if (/重复|被合并|被新记忆取代|被推翻|取代/.test(text)) return '重复'
  if (/一次性|临时|过时|已经修好|已修复|已解决|已上线|已发布/.test(text)) return '一次性'
  if (/错误|不成立|不对|说错/.test(text)) return '错误'
  if (/常识|本来就应该知道|本来就该知道|本来就知道|不用说|谁都知道/.test(text)) return '常识'
  if (/不值得|废话|无意义|浪费/.test(text)) return '不值得记'
  return '不值得记'
}

/** 写入口先判原因规则：命中即拒；返回命中的原因与规则说明。 */
export function matchRejectRule(claim: string): { reason: RejectReason; rule: string } | null {
  const c = String(claim || '').trim()
  if (!c) return null
  for (const r of REJECT_RULES) {
    if (r.re.test(c)) return { reason: r.reason, rule: r.rule }
  }
  return null
}

/** 给界面展示的七类规则说明（含每条规则的一句话）。 */
export function rejectRuleTable(): Array<{ reason: RejectReason; hint: string; rule: string }> {
  return REJECT_RULES.map((r) => ({
    reason: r.reason,
    hint: REJECT_REASON_HINTS[r.reason],
    rule: r.rule,
  }))
}
