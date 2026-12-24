// Knowledge base retrieval (pure). Articles are few per account (hundreds at
// most), so ranking happens in memory with a small BM25 over title, tags and
// body. Works for Arabic, French, Turkish and English without a stemmer:
// text is normalised (case, diacritics, Arabic letter variants) and matched on
// whole tokens plus prefixes (so "invoices" finds "invoice").

export interface KbDoc {
  id: string
  title: string
  body: string
  tags?: string[] | null
  language?: string | null
  slug?: string | null
  category_name?: string | null
}

export interface KbHit<D extends KbDoc = KbDoc> { doc: D; score: number; snippet: string }

const STOP = new Set([
  // en
  'a', 'an', 'the', 'is', 'are', 'was', 'be', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'it', 'i', 'you', 'we', 'my', 'your',
  'do', 'does', 'can', 'how', 'what', 'when', 'where', 'why', 'with', 'this', 'that', 'me', 'please', 'hi', 'hello', 'thanks',
  // fr
  'le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'et', 'ou', 'est', 'je', 'vous', 'nous', 'mon', 'ma', 'mes', 'pour', 'avec', 'comment', 'bonjour', 'merci',
  // tr
  've', 'bir', 'bu', 'da', 'de', 'mi', 'mı', 'ne', 'nasıl', 'için', 'ile', 'ben', 'siz', 'merhaba', 'teşekkürler',
  // ar (normalised forms)
  'في', 'من', 'على', 'الى', 'عن', 'ان', 'هل', 'ما', 'ماذا', 'كيف', 'متى', 'اين', 'لماذا', 'هذا', 'هذه', 'انا', 'انت', 'نحن', 'مع', 'او', 'و', 'يا', 'مرحبا', 'شكرا', 'السلام', 'عليكم',
])

/** Lower-case, strip Latin/Arabic diacritics and tatweel, unify Arabic letter variants. */
export function normalizeText(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')            // Latin accents
    .replace(/[ً-ٰٟـ]/g, '') // Arabic harakat, dagger alef, tatweel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ı/g, 'i')
}

/** Tokens of a text (letters/digits runs, ≥2 chars, minus stop words; Arabic "ال" prefix dropped). */
export function tokenize(s: string): string[] {
  const out: string[] = []
  for (const raw of normalizeText(s).split(/[^\p{L}\p{N}]+/u)) {
    let w = raw
    if (/^[؀-ۿ]/.test(w)) {
      if (w.length > 4 && (w.startsWith('ال') || w.startsWith('وال') || w.startsWith('بال') || w.startsWith('لل'))) w = w.replace(/^(و?ال|بال|لل)/, '')
    }
    if (w.length < 2 || STOP.has(w)) continue
    out.push(w)
  }
  return out
}

/** Words of a Markdown/HTML text, for searching only (dashes and links are lost): people get `readableText`. */
export function plainText(body: string): string {
  return (body || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]{1,}/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Markdown/HTML as the text a person reads: only the markup goes. Dashes, phone
 * numbers, addresses and line breaks stay; a link becomes "text (address)".
 */
export function readableText(body: string): string {
  return (body || '')
    .replace(/\r\n?/g, '\n')
    .replace(/<(?:br|\/p|\/li|\/h[1-6]|\/tr|\/div)\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/^[ \t]*(?:```|~~~).*$/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g, (_m, text: string, url: string) => {
      const address = url.replace(/^(?:mailto|tel):/i, '')
      return text.trim() === address || /^[#/]/.test(address) ? text : `${text} (${address})`
    })
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*(?::?-{3,}:?)?[ \t]*(?:\n|$)/gm, '') // line under a table's head
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_m, row: string) => row.split('|').map(c => c.trim()).join(' | '))
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')                                  // horizontal rule
    .replace(/^[ \t]*(?:>[ \t]?)+/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '• ')
    .replace(/(\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, '$2')
    .replace(/(^|[^\p{L}\p{N}*_`])([*_`])(?=[^\s*_`])([^\n*_`]*[^\s*_`])\2(?![\p{L}\p{N}*_`])/gmu, '$1$3')
    .replace(/\\([\\`*_{}[\]()#+.!|>~-])/g, '$1')
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** The same on one line, for lists and previews. */
export const readableLine = (body: string) => readableText(body).replace(/\s+/g, ' ')

const termMatch = (q: string, t: string) => t === q || (q.length >= 4 && t.startsWith(q) && t.length - q.length <= 3) || (t.length >= 4 && q.startsWith(t) && q.length - t.length <= 3)

/**
 * Rank documents for a query. `minScore` drops weak matches (used when the
 * answer is sent automatically, so the AI isn't fed unrelated articles).
 */
export function rankArticles<D extends KbDoc>(docs: D[], query: string, opts: { limit?: number; minScore?: number; language?: string | null } = {}): KbHit<D>[] {
  const qTerms = Array.from(new Set(tokenize(query))).slice(0, 24)
  if (!qTerms.length || !docs.length) return []
  const indexed = docs.map(doc => {
    const title = tokenize(doc.title)
    const tags = (doc.tags || []).flatMap(t => tokenize(t))
    const body = tokenize(plainText(doc.body))
    return { doc, title, tags, body, len: title.length * 3 + tags.length * 2 + body.length }
  })
  const avgLen = indexed.reduce((s, d) => s + d.len, 0) / indexed.length || 1
  const N = indexed.length
  const df = new Map<string, number>()
  for (const q of qTerms) df.set(q, indexed.filter(d => d.title.some(t => termMatch(q, t)) || d.tags.some(t => termMatch(q, t)) || d.body.some(t => termMatch(q, t))).length)

  const k1 = 1.2, b = 0.75
  const hits: KbHit<D>[] = []
  for (const d of indexed) {
    let score = 0, matched = 0
    for (const q of qTerms) {
      const tf = d.title.filter(t => termMatch(q, t)).length * 3 + d.tags.filter(t => termMatch(q, t)).length * 2 + d.body.filter(t => termMatch(q, t)).length
      if (!tf) continue
      matched++
      const n = df.get(q) || 0
      // Counted as if there were ten more articles: with one or three of them a word is not "common" because they all have it.
      const idf = Math.log(1 + (N + 10 - n + 0.5) / (n + 0.5))
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (d.len / avgLen))))
    }
    if (!matched) continue
    score *= 0.5 + 0.5 * (matched / qTerms.length) // coverage of the question
    if (opts.language && d.doc.language && d.doc.language === opts.language) score *= 1.15
    hits.push({ doc: d.doc, score: Math.round(score * 1000) / 1000, snippet: snippetFor(d.doc.body, qTerms) })
  }
  return hits
    .filter(h => h.score >= (opts.minScore ?? 0))
    .sort((a, b2) => b2.score - a.score)
    .slice(0, opts.limit ?? 5)
}

/** ~240 chars of the body around the first matching term. */
export function snippetFor(body: string, qTerms: string[], size = 240): string {
  const text = readableLine(body)
  if (text.length <= size) return text
  const norm = normalizeText(text)
  let at = -1
  for (const q of qTerms) { const i = norm.indexOf(q); if (i >= 0 && (at < 0 || i < at)) at = i }
  const start = Math.max(0, at < 0 ? 0 : at - Math.floor(size / 3))
  const piece = text.slice(start, start + size).trim()
  return `${start > 0 ? '… ' : ''}${piece}${start + size < text.length ? ' …' : ''}`
}

/** Characters of one article that the AI is given. */
export const KB_MAX_CHARS = 1500

/** The text cut where a reader would: paragraphs, then lines, then sentences. `sep` is what stood before the piece. */
function pieces(text: string): { text: string; sep: string }[] {
  const out: { text: string; sep: string }[] = []
  text.split(/\n{2,}/).forEach((para, i) => para.split('\n').forEach((line, j) => {
    const parts = line.length > 300 ? line.match(/[^.!?؟。]+(?:[.!?؟。]+(?=\s|$)|$|[.!?؟。])\s*/g) || [line] : [line]
    parts.flatMap(p => (p.length > 600 ? p.match(/.{1,500}(?:\s|$)|.{1,500}/g) || [p] : [p])).forEach((p, k) => {
      if (p.trim()) out.push({ text: p.trim(), sep: !out.length ? '' : k ? ' ' : j ? '\n' : i ? '\n\n' : '' })
    })
  }))
  return out
}

/**
 * What the AI reads of an article for this question: all of it when it is short,
 * otherwise the parts around the words of the question (with the heading above
 * and what follows a heading), up to `max` characters. " … " marks what is left out.
 */
export function relevantPart(body: string, query: string, max = KB_MAX_CHARS): string {
  const text = readableText(body)
  if (text.length <= max) return text
  const terms = Array.from(new Set(tokenize(query))).slice(0, 24)
  const all = pieces(text)
  const found = all.map(p => { const words = tokenize(p.text); return terms.filter(q => words.some(w => termMatch(q, w))) })
  const often = new Map(terms.map(q => [q, found.filter(f => f.includes(q)).length]))
  const score = found.map(f => f.reduce((s, q) => s + Math.log(1 + all.length / often.get(q)!), 0))
  const order = all.map((_, i) => i).filter(i => score[i] > 0).sort((a, b) => score[b] - score[a] || a - b)
  if (!order.length) return `${text.slice(0, max)} …`
  const picked = new Set<number>()
  let left = max
  const add = (i: number) => {
    if (i < 0 || i >= all.length || picked.has(i)) return true
    if (all[i].text.length + 3 > left) return false
    picked.add(i); left -= all[i].text.length + 3
    return true
  }
  const heading = (i: number) => i >= 0 && i < all.length && all[i].text.length <= 80 && !/[.!?؟]$/.test(all[i].text)
  for (const i of order) {
    if (!add(i)) continue
    if (heading(i)) add(i + 1)
    else if (heading(i - 1)) add(i - 1)
  }
  // What is left of the room goes to the text around the best place.
  for (let up = order[0] - 1, down = order[0] + 1; up >= 0 || down < all.length;) {
    const below = down < all.length && add(down), above = up >= 0 && add(up)
    if (!below) down = all.length; else down++
    if (!above) up = -1; else up--
  }
  let out = picked.has(0) ? '' : '… ', last = -1
  for (const i of Array.from(picked).sort((a, b) => a - b)) {
    out += last < 0 ? all[i].text : i === last + 1 ? all[i].sep + all[i].text : `\n…\n${all[i].text}`
    last = i
  }
  return last < all.length - 1 ? `${out} …` : out
}

/**
 * Knowledge-base block for an AI system prompt. Each article is numbered so
 * the model can cite it as [KB1], [KB2]…; of long articles only the parts
 * that match `query` are given, to keep the prompt small.
 */
export function kbPromptContext(hits: KbHit[], opts: { query?: string; maxCharsPerDoc?: number; publicUrl?: (d: KbDoc) => string | null } = {}): string {
  if (!hits.length) return ''
  const blocks = hits.map((h, i) => {
    const url = opts.publicUrl?.(h.doc)
    return `[KB${i + 1}] ${h.doc.title}${url ? ` (${url})` : ''}\n${relevantPart(h.doc.body, opts.query || '', opts.maxCharsPerDoc)}`
  })
  return [
    'KNOWLEDGE BASE — answer from these articles when they cover the question. Cite the article you used as [KB1], [KB2]… at the end of the sentence (the customer sees the citation). If they do not cover the question, do not invent an answer: say a team member will follow up.',
    ...blocks,
  ].join('\n\n')
}

/** Article ids cited in an AI answer ("[KB2]" → hits[1]). */
export function citedArticles<D extends KbDoc>(answer: string, hits: KbHit<D>[]): D[] {
  const ids = new Set<number>()
  for (const m of (answer || '').matchAll(/\[KB(\d{1,2})\]/g)) ids.add(Number(m[1]) - 1)
  return Array.from(ids).filter(i => i >= 0 && i < hits.length).map(i => hits[i].doc)
}

/** Replace [KBn] markers with the article title (and link) before the text goes to WhatsApp. */
export function renderCitations<D extends KbDoc>(answer: string, hits: KbHit<D>[], publicUrl?: (d: D) => string | null): string {
  const cited = new Set<number>()
  const text = (answer || '').replace(/\s*\[KB(\d{1,2})\]/g, (_m, n: string) => { const i = Number(n) - 1; if (hits[i]) cited.add(i); return '' }).trim()
  if (!cited.size) return text
  const refs = Array.from(cited).sort().map(i => {
    const url = publicUrl?.(hits[i].doc)
    return `📄 ${hits[i].doc.title}${url ? `\n${url}` : ''}`
  })
  return `${text}\n\n${refs.join('\n')}`
}

/** URL-friendly slug (keeps Arabic letters; falls back to a short id). */
export function slugify(s: string, fallback = ''): string {
  const slug = normalizeText(s)
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return slug || fallback
}
