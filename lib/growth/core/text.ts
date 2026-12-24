// Placeholder rendering for growth messages — pure (no imports; unit-tested).
// Placeholders: {{name}}, {{points}}, {{code}}… Unknown placeholders are
// removed, and lines left empty by an empty placeholder are dropped.

const PLACEHOLDER = /\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi
/** Marks a missing value until fillGaps() has closed the text around it. */
export const GAP = '\u0001'
/** A sentence says nothing without these ("Valid until ."): it is left out when they are empty. */
const NEEDED = new Set(['valid_until', 'expires', 'date', 'total', 'link'])
/** Up to a full stop or question mark that ends a word: the dots of a link or an amount end nothing. */
const SENTENCE = /(?:[^.!?؟]|[.!?؟](?!\s|$))+(?:[.!?؟]+(?=\s|$))?\s*/g

/** One line whose missing values are marked with GAP, the punctuation around them put right. */
export function fillGaps(line: string): string {
  return line
    .replace(/^\s*\u0001\s*[,،!:]\s*/, '')
    .replace(/[ \t]*[,،]\s*\u0001(?=\s*(?:[!?؟.:,،]|$))/g, '')
    .replace(/[ \t]+يا\s+\u0001/g, '')
    .replace(/[ \t]*\u0001/g, '')
}

/** The text around empty placeholders put right, before the values go in ("Thank you, {{name}}!" → "Thank you!"). */
function closeGaps(text: string, empty: (key: string) => boolean): string {
  const needed = new RegExp(PLACEHOLDER.source, 'gi')
  // "In your cart:" with no list below it: the colon becomes a full stop.
  const whole = text.replace(/[ \t]*[:：](\s*\n\s*)\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}(?=[ \t]*(?:\n|$))/gi, (m, gap: string, k: string) => (empty(k.toLowerCase()) ? `.${gap}` : m))
  return whole.split('\n').map(line => {
    const marked = line.replace(PLACEHOLDER, (m, k: string) => (empty(k.toLowerCase()) ? GAP : m))
    if (!marked.includes(GAP)) return line
    // "your cart at Shop ({{total}}) will be …": only the brackets go.
    const open = line.replace(/[ \t]*\(\s*\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}\s*\)/gi, (m, k: string) => (empty(k.toLowerCase()) ? '' : m))
    const kept = (open.match(SENTENCE) || [open]).filter(part =>
      !Array.from(part.matchAll(needed)).some(m => NEEDED.has(m[1].toLowerCase()) && empty(m[1].toLowerCase()))).join('')
    return fillGaps(kept.replace(PLACEHOLDER, (m, k: string) => (empty(k.toLowerCase()) ? GAP : m)))
  }).join('\n')
}

export function renderTemplate(text: string, vars: Record<string, string | number | null | undefined>): string {
  const value = (key: string) => String(vars[key] ?? '')
  return closeGaps(String(text || ''), key => !value(key).trim())
    .replace(PLACEHOLDER, (_m, k: string) => value(k.toLowerCase()))
    .split('\n')
    .filter((line, i, all) => !(line.trim() === '' && (i === 0 || all[i - 1].trim() === '')))
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

/** First name for greetings ("Sara Ali" → "Sara"). */
export function firstName(name: unknown): string {
  if (typeof name !== 'string') return ''
  return name.trim().split(/\s+/)[0]?.slice(0, 40) || ''
}

export function isArabicText(s: unknown): boolean {
  return typeof s === 'string' && /[؀-ۿ]/.test(s)
}
