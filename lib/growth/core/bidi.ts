// Minimal bidi for the quote PDF — pure (no imports; unit-tested).
// fontkit shapes and reverses each Arabic run; this splits mixed text into
// directional runs so numbers and Latin words stay left-to-right inside
// Arabic lines, and orders the runs for the paragraph direction.

const isArabicChar = (c: string) => /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(c)
const isStrongLatin = (c: string) => /[A-Za-z0-9\u00C0-\u024F\u20AC\u00A3$\u00A5\u20BA\u20B9%]/.test(c)
const AR_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]/g

export interface Run { text: string; rtl: boolean }

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '\u00AB': '\u00BB', '\u00BB': '\u00AB' }

/**
 * Split text into directional runs (logical order) — a small subset of the
 * Unicode bidi algorithm: strong Arabic (R) and Latin letters / digits (L);
 * neutrals between two runs of the same direction join them, otherwise they
 * take the paragraph direction. Brackets in R runs are mirrored.
 */
export function bidiRuns(input: string, paragraphRtl = false): Run[] {
  input = input.replace(/\u202f/g, '\u00a0') // the thin space of French amounts is not in the fonts
  // Bidi control marks (Intl adds RLM to Arabic currency) are dropped: the runs carry the direction.
  const chars = Array.from(input.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').replace(AR_DIGITS, d => String(d.charCodeAt(0) & 0xf)))
  // A sign right before a digit belongs to the number ("-12.50", "+966…").
  const cls: Array<'L' | 'R' | 'N'> = chars.map((ch, i) => (isArabicChar(ch) ? 'R' : isStrongLatin(ch) || (/[-+]/.test(ch) && /[0-9]/.test(chars[i + 1] || '')) ? 'L' : 'N'))
  // Resolve neutral sequences.
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] !== 'N') continue
    let j = i
    while (j < cls.length && cls[j] === 'N') j++
    const before = i > 0 ? cls[i - 1] : null
    const after = j < cls.length ? cls[j] : null
    const para = paragraphRtl ? 'R' : 'L'
    const dir = before && after && before === after ? before : (before && !after && before === para) || (!before && after && after === para) ? para : para
    for (let k = i; k < j; k++) cls[k] = dir
    i = j - 1
  }
  const runs: Run[] = []
  chars.forEach((ch, i) => {
    const rtl = cls[i] === 'R'
    const c = rtl && MIRROR[ch] ? MIRROR[ch] : ch
    const last = runs[runs.length - 1]
    if (last && last.rtl === rtl) last.text += c
    else runs.push({ text: c, rtl })
  })
  return runs
}

