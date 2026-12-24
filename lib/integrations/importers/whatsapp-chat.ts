// WhatsApp Business app chat export (.txt, "Export chat → Without media") →
// one contact + timeline notes (#130). Handles Android ("12/31/23, 9:15 PM - Name: text")
// and iPhone ("[31/12/2023, 21:15:32] Name: text") exports, any date order
// (detected from the whole file), 12/24-hour clocks, Arabic-Indic digits and
// the invisible direction marks WhatsApp adds. Pure — tested in tests/whitelabel-migrate.

export interface ChatMessage { at: string; author: string; text: string } // `at`: local wall-clock "YYYY-MM-DDTHH:MM:SS"
export interface ParsedChat { messages: ChatMessage[]; participants: { name: string; count: number }[]; order: 'dmy' | 'mdy' | 'ymd'; skipped: number; /** Older messages were left out. */ shortened: boolean }

/** The newest ones are kept. */
export const MAX_CHAT_MESSAGES = 100000
export const NOTE_MAX_CHARS = 4800 // crm_notes.body ≤ 5000
export const MAX_CHAT_NOTES = 400

const MARKS = /[‎‏‪-‮⁦-⁩﻿]/g
const AR_DIGITS = /[٠-٩۰-۹]/g

function normalize(line: string): string {
  return line.replace(MARKS, '').replace(AR_DIGITS, d => String((d.charCodeAt(0) & 0xf) % 10)).replace(/ | /g, ' ')
}

// [date, time] Author: text   |   date, time - Author: text
const HEAD = /^\[?(\d{1,4})[./-](\d{1,2})[./-](\d{1,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([AaPp]\.?\s?[Mm]\.?|ص|م)?\]?\s*(?:-\s)?(.*)$/

interface Raw { a: number; b: number; c: number; h: number; m: number; s: number; ampm: string; rest: string }

/** Parse an export. `meName` is not needed: the caller picks the customer among the participants. */
export function parseWhatsAppChat(text: string): ParsedChat {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const raws: (Raw | string)[] = []
  for (const l0 of lines) {
    const l = normalize(l0)
    const m = l.match(HEAD)
    if (m) raws.push({ a: +m[1], b: +m[2], c: +m[3], h: +m[4], m: +m[5], s: m[6] ? +m[6] : 0, ampm: (m[7] || '').toLowerCase().replace(/[.\s]/g, ''), rest: m[8] })
    else raws.push(l)
  }
  const heads = raws.filter((r): r is Raw => typeof r !== 'string')
  const order: ParsedChat['order'] = heads.some(r => r.a > 31) ? 'ymd' : heads.some(r => r.b > 12) ? 'mdy' : 'dmy'

  const messages: ChatMessage[] = []
  const counts = new Map<string, number>()
  let skipped = 0
  let last: ChatMessage | null = null
  for (const r of raws) {
    if (typeof r === 'string') {
      if (last && r.trim()) last.text += '\n' + r
      continue
    }
    const sep = r.rest.indexOf(': ')
    if (sep <= 0) { last = null; skipped++; continue } // system line ("Messages are end-to-end encrypted", "X joined")
    const author = r.rest.slice(0, sep).trim().slice(0, 120)
    const at = toIso(r, order)
    if (!at || !author) { last = null; skipped++; continue }
    last = { at, author, text: r.rest.slice(sep + 2) }
    messages.push(last)
    counts.set(author, (counts.get(author) || 0) + 1)
  }
  const participants = Array.from(counts, ([name, count]) => ({ name, count })).sort((x, y) => y.count - x.count)
  return { messages: messages.slice(-MAX_CHAT_MESSAGES), participants, order, skipped, shortened: messages.length > MAX_CHAT_MESSAGES }
}

function toIso(r: Raw, order: ParsedChat['order']): string | null {
  let y: number, mo: number, d: number
  if (order === 'ymd') { y = r.a; mo = r.b; d = r.c } else if (order === 'mdy') { mo = r.a; d = r.b; y = r.c } else { d = r.a; mo = r.b; y = r.c }
  if (y < 100) y += 2000
  let h = r.h
  if (r.ampm) {
    const pm = r.ampm.startsWith('p') || r.ampm === 'م'
    if (h === 12) h = pm ? 12 : 0
    else if (pm) h += 12
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || r.m > 59 || r.s > 59 || y < 2009 || y > 2100) return null
  const p = (n: number) => String(n).padStart(2, '0')
  return `${y}-${p(mo)}-${p(d)}T${p(h)}:${p(r.m)}:${p(r.s)}`
}

/** "+966 50 123 4567" → digits when a participant is saved without a name. */
export function phoneFromParticipant(name: string): string {
  const t = name.trim()
  if (!/^\+?[\d\s()-]{8,20}$/.test(t)) return ''
  const d = t.replace(/\D/g, '')
  return d.length >= 8 && d.length <= 15 ? d : ''
}

/** Local wall-clock → UTC ISO, given the exporting phone's UTC offset in minutes (e.g. +180 for Riyadh). */
export function localToUtc(local: string, offsetMin: number): string {
  const ms = Date.parse(local + 'Z') - offsetMin * 60000
  return new Date(ms).toISOString()
}

export interface ChatNote { at: string; body: string } // `at`: UTC ISO of the day's first message

/**
 * Timeline notes: one per chat day (split when a day is longer than a note),
 * oldest first, at most MAX_CHAT_NOTES (the newest days win). `heading` is the
 * localized first line, e.g. "WhatsApp chat — {date}".
 */
export function chatToNotes(messages: ChatMessage[], opts: { offsetMin: number; heading: (day: string) => string }): ChatNote[] {
  const notes: ChatNote[] = []
  let day = ''
  let body = ''
  let first = ''
  const flush = () => { if (body) notes.push({ at: localToUtc(first, opts.offsetMin), body: body.trimEnd() }) ; body = '' }
  for (const m of messages) {
    const d = m.at.slice(0, 10)
    const line = `[${m.at.slice(11, 16)}] ${m.author}: ${m.text}`.slice(0, NOTE_MAX_CHARS - 200) + '\n'
    if (d !== day || body.length + line.length > NOTE_MAX_CHARS) {
      flush()
      day = d
      first = m.at
      body = opts.heading(d) + '\n'
    }
    body += line
  }
  flush()
  return notes.slice(-MAX_CHAT_NOTES)
}

/** The newest notes that fit in one request (the host takes about 6 MB). */
export function newestNotes(notes: ChatNote[], maxBytes = 4_500_000): ChatNote[] {
  const size = new TextEncoder()
  let bytes = 0
  let from = notes.length
  while (from > 0) {
    bytes += size.encode(JSON.stringify(notes[from - 1])).length + 1
    if (bytes > maxBytes) break
    from--
  }
  return notes.slice(from)
}

/** A note an earlier import of a chat made (`item`: its row in contact_import_items). */
export interface EarlierNote { id: string; item: string; body: string; created_at: string; author_id: string | null; edited: boolean }
export interface ChatPlan { add: Array<ChatNote & { replaces: EarlierNote[] }>; unchanged: number; replaced: number }

const dayOf = (body: string) => body.split('\n', 1)[0].match(/\d{4}-\d{2}-\d{2}/)?.[0] || ''
const linesOf = (body: string) => body.split('\n').slice(1).filter(l => l.trim())

/**
 * What a chat adds to the notes that earlier imports made on the contact. The
 * same day of the same chat is not added twice: unchanged → left as it is; more
 * messages since → the new notes take the place of the old ones. Notes somebody
 * edited stay, and so do the notes of another chat with the same customer
 * (no line in common).
 */
export function planChat(notes: ChatNote[], earlier: EarlierNote[]): ChatPlan {
  const days = new Map<string, ChatNote[]>()
  for (const n of notes) days.set(dayOf(n.body), [...(days.get(dayOf(n.body)) || []), n])
  const plan: ChatPlan = { add: [], unchanged: 0, replaced: 0 }
  Array.from(days).forEach(([day, fresh]) => {
    const lines = new Set(fresh.flatMap(n => linesOf(n.body)))
    const old = day ? earlier.filter(e => !e.edited && dayOf(e.body) === day && linesOf(e.body).some(l => lines.has(l))) : []
    const key = (n: { body: string }, at: string) => `${Date.parse(at)}\n${linesOf(n.body).join('\n')}`
    const have = old.map(e => key(e, e.created_at)).sort()
    const want = fresh.map(n => key(n, n.at)).sort()
    if (have.length === want.length && have.every((k, i) => k === want[i])) { plan.unchanged += fresh.length; return }
    plan.replaced += old.length
    fresh.forEach((n, i) => plan.add.push({ ...n, replaces: i ? [] : old }))
  })
  return plan
}
