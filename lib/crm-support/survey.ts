// CSAT / NPS surveys — pure helpers (message text, reply parsing, scoring).
//
// Cloud API numbers get interactive reply buttons (max 3 per message, so a
// 1–5 CSAT uses a list message and NPS 0–10 a list too); WhatsApp Web numbers
// get a numbered text and the customer answers with the number.

export type SurveyKind = 'csat' | 'nps'

export const SURVEY_BUTTON_PREFIX = 'wbk_srv'

/** Reply id of one answer row: wbk_srv:<surveyId>:<score>. */
export const surveyReplyId = (surveyId: string, score: number) => `${SURVEY_BUTTON_PREFIX}:${surveyId}:${score}`

export function parseSurveyReplyId(id: unknown): { surveyId: string; score: number } | null {
  if (typeof id !== 'string') return null
  const m = id.match(/^wbk_srv:([0-9a-f-]{36}):(\d{1,2})$/i)
  return m ? { surveyId: m[1].toLowerCase(), score: Number(m[2]) } : null
}

export const scoreRange = (kind: SurveyKind) => (kind === 'nps' ? { min: 0, max: 10 } : { min: 1, max: 5 })

const DIGITS: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
}

/**
 * Score from a free-text reply ("4", "٤", "5 - great", "10/10", "⭐⭐⭐⭐").
 * Only a reply that is clearly an answer counts: the number must lead the
 * message (a sentence that merely contains a number is not a score).
 */
export function parseSurveyText(text: unknown, kind: SurveyKind): number | null {
  if (typeof text !== 'string') return null
  const s = text.replace(/[٠-٩۰-۹]/g, c => DIGITS[c] || c).trim()
  if (!s) return null
  const { min, max } = scoreRange(kind)
  const stars = (s.match(/⭐/g) || []).length
  if (stars && s.replace(/[⭐\s]/g, '') === '' && kind === 'csat') return stars >= min && stars <= max ? stars : null
  const m = s.match(/^(\d{1,2})(?:\s*\/\s*(?:5|10))?(?=$|[\s.,!:\-–—)])/)
  if (!m) return null
  const n = Number(m[1])
  return n >= min && n <= max ? n : null
}

/** Trailing comment after the score ("4 - quick and helpful" → "quick and helpful"). */
export function surveyComment(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const rest = text.replace(/^[\s\d٠-٩۰-۹⭐/]+[.,!:\-–—)]*\s*/, '').trim()
  return rest ? rest.slice(0, 1000) : null
}

/** NPS bucket of a 0–10 score. */
export const npsBucket = (score: number): 'promoter' | 'passive' | 'detractor' =>
  score >= 9 ? 'promoter' : score >= 7 ? 'passive' : 'detractor'

export interface SurveyStats { responses: number; average: number | null; csat: number | null; nps: number | null }

/**
 * CSAT % = share of 4–5 answers; NPS = %promoters − %detractors.
 * Average is over the kind's own scale.
 */
export function surveyStats(rows: { kind: SurveyKind; score: number | null }[]): SurveyStats {
  const answered = rows.filter(r => typeof r.score === 'number') as { kind: SurveyKind; score: number }[]
  const csat = answered.filter(r => r.kind === 'csat')
  const nps = answered.filter(r => r.kind === 'nps')
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null)
  const avg = answered.length ? Math.round((answered.reduce((s, r) => s + r.score, 0) / answered.length) * 100) / 100 : null
  return {
    responses: answered.length,
    average: avg,
    csat: pct(csat.filter(r => r.score >= 4).length, csat.length),
    nps: nps.length ? Math.round(((nps.filter(r => r.score >= 9).length - nps.filter(r => r.score <= 6).length) / nps.length) * 1000) / 10 : null,
  }
}

/** Customer-facing text of a survey message (WhatsApp Web shows the numbered scale). */
export function surveyText(question: string, kind: SurveyKind, numbered: boolean, labels: { low: string; high: string; reply_hint: string }): string {
  if (!numbered) return question
  const { min, max } = scoreRange(kind)
  if (kind === 'csat') {
    const lines = [5, 4, 3, 2, 1].map(n => `${n} ${'⭐'.repeat(n)}`)
    return `${question}\n\n${lines.join('\n')}\n\n${labels.reply_hint}`
  }
  return `${question}\n\n${min} = ${labels.low} … ${max} = ${labels.high}\n\n${labels.reply_hint}`
}
