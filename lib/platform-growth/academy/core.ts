// Academy (roadmap #127) — pure logic, no imports (unit-tested in
// tests/platform-growth/academy.test.ts): localized text, a small safe rich
// text format for lesson bodies, video embed URLs, quiz grading, certificate
// serials and certification eligibility.

export const ACADEMY_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type AcademyLang = (typeof ACADEMY_LANGS)[number]
export type LangText = Partial<Record<AcademyLang, string>>

export const COURSE_LEVELS = ['beginner', 'intermediate', 'advanced'] as const
export type CourseLevel = (typeof COURSE_LEVELS)[number]
export const COURSE_AUDIENCES = ['all', 'resellers'] as const
export type CourseAudience = (typeof COURSE_AUDIENCES)[number]

/** Text in `lang`, falling back to English, then to any language that has text. */
export function pickText(v: unknown, lang: string): string {
  if (!v || typeof v !== 'object') return typeof v === 'string' ? v : ''
  const o = v as Record<string, unknown>
  const get = (k: string) => (typeof o[k] === 'string' ? (o[k] as string).trim() : '')
  return get(lang) || get('en') || ACADEMY_LANGS.map(get).find(Boolean) || ''
}

/** Keep only the four languages, as trimmed strings up to `max` characters. */
export function cleanLangText(v: unknown, max: number): LangText {
  const out: LangText = {}
  if (!v || typeof v !== 'object') return out
  for (const l of ACADEMY_LANGS) {
    const s = (v as Record<string, unknown>)[l]
    if (typeof s === 'string' && s.trim()) out[l] = s.replace(/\r\n/g, '\n').trim().slice(0, max)
  }
  return out
}

// ── Rich text ───────────────────────────────────────────────────────────────
// Blocks: paragraph (blank-line separated, single newlines kept as breaks),
// "## " / "### " headings, "- " bullet lists, "1. " numbered lists. Inline:
// **bold** and [label](https://…) links. Everything else is plain text — the
// UI renders the returned structure with React, so no HTML is ever injected.

export type Inline = { t: 'text'; v: string } | { t: 'bold'; v: string } | { t: 'link'; v: string; href: string } | { t: 'br' }
export type RichBlock =
  | { type: 'p'; inline: Inline[] }
  | { type: 'h2' | 'h3'; inline: Inline[] }
  | { type: 'ul' | 'ol'; items: Inline[][] }

/** Only absolute https links (http allowed for localhost-free public sites is not needed). */
export function safeLinkHref(raw: string): string | null {
  const s = raw.trim()
  if (!/^https:\/\//i.test(s)) return null
  try {
    const u = new URL(s)
    if (u.protocol !== 'https:' || u.username || u.password) return null
    return u.toString()
  } catch { return null }
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  const push = (v: string) => {
    if (!v) return
    const lines = v.split('\n')
    lines.forEach((line, i) => {
      if (i > 0) out.push({ t: 'br' })
      if (line) {
        const last = out[out.length - 1]
        if (last && last.t === 'text') last.v += line
        else out.push({ t: 'text', v: line })
      }
    })
  }
  const re = /\*\*([^*\n][^*]*?)\*\*|\[([^\]\n]{1,200})\]\(([^)\s]{1,2000})\)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index))
    if (m[1] !== undefined) out.push({ t: 'bold', v: m[1] })
    else {
      const href = safeLinkHref(m[3])
      if (href) out.push({ t: 'link', v: m[2], href })
      else push(m[0])
    }
    last = m.index + m[0].length
  }
  push(text.slice(last))
  return out
}

export function parseRichText(src: string): RichBlock[] {
  const blocks: RichBlock[] = []
  const text = String(src || '').replace(/\r\n/g, '\n')
  for (const chunk of text.split(/\n{2,}/)) {
    const lines = chunk.split('\n').filter(l => l.trim() !== '')
    if (!lines.length) continue
    let para: string[] = []
    let list: { type: 'ul' | 'ol'; items: Inline[][] } | null = null
    const flushPara = () => { if (para.length) { blocks.push({ type: 'p', inline: parseInline(para.join('\n')) }); para = [] } }
    const flushList = () => { if (list) { blocks.push(list); list = null } }
    for (const raw of lines) {
      const line = raw.trimEnd()
      const h = line.match(/^(#{2,3})\s+(.+)$/)
      const ul = line.match(/^\s*[-*•]\s+(.+)$/)
      const ol = line.match(/^\s*\d{1,3}[.)]\s+(.+)$/)
      if (h) { flushPara(); flushList(); blocks.push({ type: h[1].length === 2 ? 'h2' : 'h3', inline: parseInline(h[2].trim()) }); continue }
      if (ul || ol) {
        flushPara()
        const type = ul ? 'ul' : 'ol'
        if (list && list.type !== type) flushList()
        if (!list) list = { type, items: [] }
        list.items.push(parseInline((ul || ol)![1].trim()))
        continue
      }
      flushList()
      para.push(line.trim())
    }
    flushPara(); flushList()
  }
  return blocks
}

// ── Video ───────────────────────────────────────────────────────────────────

/** YouTube / Vimeo / Loom URL → privacy-friendly embed URL; null for anything else. */
export function videoEmbedUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let u: URL
  try { u = new URL(raw.trim()) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '')
  const ytId = (id: string | null | undefined) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null)
  if (host === 'youtu.be') return ytId(u.pathname.slice(1).split('/')[0])
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') return ytId(u.searchParams.get('v'))
    const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/)
    return ytId(m?.[1])
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const m = u.pathname.match(/^\/(?:video\/)?(\d{5,12})(?:\/([0-9a-f]{6,20}))?\/?$/)
    if (!m) return null
    return `https://player.vimeo.com/video/${m[1]}${m[2] ? `?h=${m[2]}` : ''}`
  }
  if (host === 'loom.com') {
    const m = u.pathname.match(/^\/(?:share|embed)\/([0-9a-f]{32})\/?$/)
    return m ? `https://www.loom.com/embed/${m[1]}` : null
  }
  return null
}

/** Image URLs: https only, at most `max`. */
export function cleanImageUrls(v: unknown, max = 8): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const x of v) {
    if (typeof x !== 'string') continue
    const href = safeLinkHref(x)
    if (href && href.length <= 1000 && !out.includes(href)) out.push(href)
    if (out.length >= max) break
  }
  return out
}

// ── Quiz ────────────────────────────────────────────────────────────────────

export interface QuizQuestion { id: string; correct: string[]; optionIds: string[] }
export type QuizAnswers = Record<string, string[]>

export interface GradeResult {
  scorePct: number
  passed: boolean
  correctCount: number
  total: number
  perQuestion: Record<string, boolean>
}

/** A question counts only when the selected set equals the correct set exactly. */
export function gradeQuiz(questions: QuizQuestion[], answers: QuizAnswers, passPct: number): GradeResult {
  const perQuestion: Record<string, boolean> = {}
  let correctCount = 0
  for (const q of questions) {
    const picked = Array.isArray(answers?.[q.id]) ? answers[q.id].map(String).filter(id => q.optionIds.includes(id)) : []
    const a = new Set(picked)
    const c = new Set(q.correct)
    const ok = c.size > 0 && a.size === c.size && Array.from(c).every(x => a.has(x))
    perQuestion[q.id] = ok
    if (ok) correctCount++
  }
  const total = questions.length
  const scorePct = total ? Math.round((correctCount / total) * 100) : 0
  const pass = Math.min(100, Math.max(1, Math.round(passPct) || 80))
  return { scorePct, passed: total > 0 && scorePct >= pass, correctCount, total, perQuestion }
}

/** Course completion in percent: lessons read count 80 %, a passed quiz the rest (100 % without a quiz). */
export function courseProgressPct(p: { lessons: number; completed: number; hasQuiz: boolean; passed: boolean }): number {
  const lessonsPart = p.lessons ? Math.min(p.completed, p.lessons) / p.lessons : 1
  if (!p.hasQuiz) return Math.round(lessonsPart * 100)
  return Math.round(lessonsPart * 80 + (p.passed ? 20 : 0))
}

// ── Certificates ────────────────────────────────────────────────────────────

export const SERIAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O, 1/I
const SERIAL_RE = new RegExp(`^WBK-[${SERIAL_ALPHABET}]{4}-[${SERIAL_ALPHABET}]{4}$`)

/** WBK-XXXX-XXXX. `rand(n)` returns n random bytes (crypto on the server). */
export function makeSerial(rand: (n: number) => Uint8Array): string {
  const bytes = rand(8)
  const chars = Array.from(bytes, b => SERIAL_ALPHABET[b % SERIAL_ALPHABET.length])
  return `WBK-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`
}

/** Normalizes user input (case, spaces) and checks the format; null when invalid. */
export function normalizeSerial(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim().toUpperCase().replace(/\s+/g, '')
  return SERIAL_RE.test(s) ? s : null
}

export interface CertificationState {
  /** Published certification courses (ids). */
  required: string[]
  /** Of those, the ones passed. */
  passed: string[]
  isReseller: boolean
  eligible: boolean
}

/** Eligible = approved reseller who passed every published certification course (at least one must exist). */
export function certificationState(p: { isApprovedReseller: boolean; certificationCourseIds: string[]; passedCourseIds: string[] }): CertificationState {
  const required = Array.from(new Set(p.certificationCourseIds))
  const passedSet = new Set(p.passedCourseIds)
  const passed = required.filter(id => passedSet.has(id))
  return {
    required, passed, isReseller: p.isApprovedReseller,
    eligible: p.isApprovedReseller && required.length > 0 && passed.length === required.length,
  }
}

/** URL-safe course slug. */
export function slugify(raw: unknown): string {
  return String(raw || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
}
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface OptionInput { id: string; text: LangText }

/** Clean quiz options: 2–8 options with unique ids and English (or any) text. */
export function cleanOptions(v: unknown): OptionInput[] {
  if (!Array.isArray(v)) return []
  const out: OptionInput[] = []
  const ids = new Set<string>()
  for (const o of v) {
    if (!o || typeof o !== 'object') continue
    const id = String((o as { id?: unknown }).id || '').trim().slice(0, 20)
    const text = cleanLangText((o as { text?: unknown }).text, 300)
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(id) || ids.has(id) || !Object.keys(text).length) continue
    ids.add(id)
    out.push({ id, text })
    if (out.length >= 8) break
  }
  return out
}
