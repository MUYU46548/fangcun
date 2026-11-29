/**
 * 回收站筛选（2026-11-29）
 *
 * 由来：暮雨「回收站好像把各种东西混在一起，能不能按看板、日志等进行区分和筛选？」
 * 实测：`.trash/` 里 144 个文件**全是任务卡**（没有日志/记忆/问卷），
 *   所谓"混在一起"其实是 144 张卡跨 4 个项目、原状态五花八门，而界面只有一个搜索框。
 *
 * 所以这里只做一件事：**按项目 / 原状态 / 关键词筛**，口径只有一份。
 * 为什么放 shared：组件里写一遍、测试里再抄一遍 = 两套口径，最后没人知道哪套是真的（本仓老病）。
 */

export interface TrashFilterItem {
  name?: string
  id?: string
  title?: string
  project?: string
  status?: string
}

export interface TrashFilterQuery {
  /** 关键词：id / 标题 / 文件名 都认（大小写不敏感） */
  q?: string
  /** 精确匹配项目；空 = 全部 */
  project?: string
  /** 精确匹配原状态；空 = 全部 */
  status?: string
}

/** 纯函数：不改传入数组，不改元素 */
export function filterTrash<T extends TrashFilterItem>(items: T[], query: TrashFilterQuery = {}): T[] {
  const kw = String(query.q || '').trim().toLowerCase()
  const proj = String(query.project || '').trim()
  const status = String(query.status || '').trim()
  return (items || []).filter((x) => {
    if (proj && String(x.project || '') !== proj) return false
    if (status && String(x.status || '') !== status) return false
    if (!kw) return true
    return [x.id, x.title, x.name].some((v) => String(v || '').toLowerCase().includes(kw))
  })
}

/** 下拉用：出现过的取值（去空、去重、按中文排序）—— 只列**真的存在**的选项，不编 */
export function distinctValues<T extends Record<string, any>>(items: T[], key: keyof T): string[] {
  const set = new Set<string>()
  for (const x of items || []) {
    const v = String(x?.[key] ?? '').trim()
    if (v) set.add(v)
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh'))
}
