// Knowledge base — pure decisions on top of kb-search (browser/test safe).
import { rankArticles, tokenize, plainText, readableText, type KbDoc, type KbHit } from './kb-search'

/** Share of the question's terms an article contains (0–1). */
export function termCoverage(query: string, doc: KbDoc): number {
  const q = Array.from(new Set(tokenize(query)))
  if (!q.length) return 0
  const words = new Set([...tokenize(doc.title), ...(doc.tags || []).flatMap(t => tokenize(t)), ...tokenize(plainText(doc.body))])
  // Arabic present-tense prefixes (أطلب / يطلب / نطلب → طلب).
  const stem = (w: string) => (/^[اينت][\u0600-\u06FF]{3,}$/.test(w) ? w.slice(1) : w)
  const has = (term: string) => {
    if (words.has(term) || words.has(stem(term))) return true
    for (const w of Array.from(words)) {
      if (term.length >= 4 && w.startsWith(term) && w.length - term.length <= 3) return true
      if (w.length >= 4 && term.startsWith(w) && term.length - w.length <= 3) return true
    }
    return false
  }
  return q.filter(has).length / q.length
}

/** Minimum score for an article to be given to the AI as context. */
export const KB_CONTEXT_MIN_SCORE = 0.4

/** The articles the AI reads for a message: at most three, no weak matches. */
export const contextHits = <D extends KbDoc>(docs: D[], message: string, limit = 3): KbHit<D>[] =>
  rankArticles(docs, message, { limit, minScore: KB_CONTEXT_MIN_SCORE })

/**
 * The article to send as-is (no AI) when it clearly answers the question:
 * high score, covers most of the question and clearly ahead of the next one.
 */
export function strongHit<D extends KbDoc>(query: string, hits: KbHit<D>[]): KbHit<D> | null {
  const top = hits[0]
  if (!top || top.score < 1.2) return null
  if (tokenize(query).length < 2 && top.score < 2) return null
  if (termCoverage(query, top.doc) < 0.6) return null
  const next = hits[1]
  if (next && next.score > top.score * 0.75) return null
  return top
}

/** WhatsApp text of a direct knowledge-base answer. */
export function directAnswerText(hit: KbHit, url: string | null, maxBody = 700): string {
  const body = readableText(hit.doc.body)
  const clipped = body.length > maxBody ? `${body.slice(0, maxBody).replace(/\s+\S*$/, '')} …` : body
  return `*${hit.doc.title}*\n\n${clipped}${url ? `\n\n📄 ${url}` : ''}`
}
