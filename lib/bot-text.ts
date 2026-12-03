// Text helpers shared by the bot engines (automation, chatbot, AI) and their
// testers. Pure functions — safe to import from the browser too.

// Arabic diacritics (tashkeel, Quranic marks, superscript alef) and tatweel.
const ARABIC_MARKS_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g
// Invisible formatting characters (ZWJ/ZWNJ, LRM/RLM, BOM …).
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits → ASCII digits. */
export function toLatinDigits(s: string): string {
  return String(s || '').replace(/[\u0660-\u0669\u06F0-\u06F9]/g, ch => {
    const c = ch.charCodeAt(0)
    return String(c >= 0x06F0 ? c - 0x06F0 : c - 0x0660)
  })
}

/**
 * Normalised form used for keyword matching: lowercase, Arabic letter
 * variants folded (أ إ آ ٱ → ا, ة → ه, ى → ي, ؤ → و, ئ → ي), tashkeel /
 * tatweel / invisible marks removed, Arabic & Persian digits → ASCII, and
 * whitespace collapsed.
 */
export function normalizeText(s: string): string {
  return toLatinDigits(String(s || ''))
    .normalize('NFKC')
    .replace(INVISIBLE_RE, '')
    .replace(ARABIC_MARKS_RE, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Split a comma list (Latin `,` Arabic `،` or `;`/newline) into trimmed, non-empty items. */
export function splitList(s: string | null | undefined): string[] {
  return String(s || '').split(/[,\u060C;\n]/).map(k => k.trim()).filter(Boolean)
}

// A "word" character for boundaries: any letter, mark or digit (Unicode).
const WORD_CHAR = '\\p{L}\\p{M}\\p{N}_'

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Whole-word / whole-phrase match of `keyword` inside `text`, after
 * normalisation: "hi" matches "Hi!" and "hi there" but not "this".
 * Empty keywords never match.
 */
export function keywordMatches(text: string, keyword: string): boolean {
  const kw = normalizeText(keyword)
  if (!kw) return false
  const msg = normalizeText(text)
  if (!msg) return false
  // No look-behind (older Safari): "start or a non-word char" before the keyword.
  const re = new RegExp(`(?:^|[^${WORD_CHAR}])${escapeRe(kw)}(?=$|[^${WORD_CHAR}])`, 'u')
  return re.test(msg)
}

/** True when any of `keywords` (non-empty after trimming) matches `text`. */
export function anyKeywordMatches(text: string, keywords: readonly string[] | null | undefined): boolean {
  return (keywords || []).some(k => typeof k === 'string' && keywordMatches(text, k))
}

/** Clean a keyword list for storage: trimmed, non-empty, de-duplicated (by normalised form). */
export function cleanKeywords(list: readonly unknown[] | null | undefined): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of list || []) {
    if (typeof raw !== 'string') continue
    const k = raw.trim()
    const n = normalizeText(k)
    if (!k || !n || seen.has(n)) continue
    seen.add(n)
    out.push(k)
  }
  return out
}

/**
 * Inbound messages without text are stored as a "[type]" placeholder
 * ("[image]", "[audio]", "[sticker]" …). Bots must not treat those as words.
 */
export function isMediaPlaceholder(text: string | null | undefined): boolean {
  return /^\[[a-z_]{2,20}\]$/.test(String(text || '').trim())
}
