/**
 * Google PageSpeed Insights: request address, the scores we show and why a
 * request failed (pure; used by the server route and by the browser fallback).
 */
export type SpeedStrategy = 'mobile' | 'desktop'
export interface SpeedResult {
  performance: number; seo: number; accessibility: number; bestPractices: number
  lcp: string; cls: string; tbt: string; inp: string | null; strategy: SpeedStrategy
}
/** `quota`: Google's free limit is used up · `key`: the server's key is refused · `slow`: no answer in time. */
export interface SpeedError { error: true; reason: 'quota' | 'key' | 'slow' | 'other'; message: string }

export function pagespeedUrl(target: string, strategy: SpeedStrategy, key = ''): string {
  return `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(target)}&strategy=${strategy}`
    + ['performance', 'seo', 'accessibility', 'best-practices'].map(c => `&category=${c}`).join('')
    + (key ? `&key=${encodeURIComponent(key)}` : '')
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? v as Obj : {})

export function readPagespeed(body: unknown, strategy: SpeedStrategy): SpeedResult | null {
  const lighthouse = obj(obj(body).lighthouseResult)
  const cats = obj(lighthouse.categories)
  if (!Object.keys(cats).length) return null
  const audits = obj(lighthouse.audits)
  const score = (k: string) => Math.round((Number(obj(cats[k]).score) || 0) * 100)
  const shown = (k: string) => String(obj(audits[k]).displayValue || '—')
  // Real-user (CrUX) INP when Google has field data for the URL.
  const inp = obj(obj(obj(obj(body).loadingExperience).metrics).INTERACTION_TO_NEXT_PAINT).percentile
  return {
    performance: score('performance'), seo: score('seo'), accessibility: score('accessibility'), bestPractices: score('best-practices'),
    lcp: shown('largest-contentful-paint'), cls: shown('cumulative-layout-shift'), tbt: shown('total-blocking-time'),
    inp: inp != null ? `${inp} ms` : null, strategy,
  }
}

export function pagespeedError(status: number, body: unknown): SpeedError {
  const message = String(obj(obj(body).error).message || '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (status === 429 || /quota/i.test(message)) return { error: true, reason: 'quota', message }
  if (/api key/i.test(message) || status === 403) return { error: true, reason: 'key', message }
  return { error: true, reason: 'other', message: message || (status ? `HTTP ${status}` : '') }
}
