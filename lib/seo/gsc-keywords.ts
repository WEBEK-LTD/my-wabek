/** Search Console filter for a list of keywords (pure). Google allows at most 4096 characters per expression. */
const MAX_EXPRESSION = 3500

/** Lower-case, trimmed, without doubles (Search Console stores queries in lower case). */
export function keywordList(v: unknown, max = 500): string[] {
  const list = (Array.isArray(v) ? v : []).filter((k): k is string => typeof k === 'string').map(keywordKey).filter(k => k && k.length <= 200)
  return Array.from(new Set(list)).slice(0, max)
}
export const keywordKey = (kw: string) => kw.toLowerCase().replace(/\s+/g, ' ').trim()

/** One regular expression per group of keywords, each matching the whole query. */
export function keywordFilters(keywords: string[]): string[] {
  const out: string[] = []
  let group: string[] = []
  const flush = () => { if (group.length) out.push(`^(${group.join('|')})$`); group = [] }
  for (const k of keywords) {
    const safe = k.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
    if (group.length && group.join('|').length + safe.length > MAX_EXPRESSION) flush()
    group.push(safe)
  }
  flush()
  return out
}
