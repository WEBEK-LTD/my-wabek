// Voice bot rules (pure): opening decision, handoff, limits, transcript.
import { sanitizeWorkingHours, withinWorkingHours, validTz, type WorkingHours } from '../../appointments/core'
import { toLatinDigits } from '../../bot-text'
import { ctext, type Lang } from '../texts'

export type TranscriptRole = 'bot' | 'caller' | 'system'
export interface TranscriptEntry { role: TranscriptRole; text: string; at: string }

export const MAX_TRANSCRIPT_ENTRIES = 240
export const MAX_ENTRY_CHARS = 1200
export const MAX_EMPTY_TURNS = 2

/** Business hours: {} = always open; days without a range are closed. */
export function isOpen(hours: unknown, tz: string, now = Date.now()): boolean {
  if (!hours || !Object.keys(hours).length) return true
  const wh: WorkingHours = sanitizeWorkingHours(hours)
  return withinWorkingHours(now, 1, wh, validTz(tz) ? tz : 'UTC')
}

export type Opening =
  | { kind: 'unavailable'; outcome: 'disabled' | 'cap_reached'; forward: string | null }
  | { kind: 'voicemail' }
  | { kind: 'forward'; to: string }
  | { kind: 'bot' }

/** What happens when a call comes in. */
export function openingDecision(p: {
  enabled: boolean; numberActive: boolean; planAllows: boolean
  minutesLeft: number; open: boolean; afterHours: 'ai' | 'voicemail' | 'forward'; forwardNumber: string | null
}): Opening {
  if (!p.enabled || !p.numberActive || !p.planAllows) return { kind: 'unavailable', outcome: 'disabled', forward: p.forwardNumber }
  if (p.minutesLeft < 1) return { kind: 'unavailable', outcome: 'cap_reached', forward: p.forwardNumber }
  if (!p.open) {
    if (p.afterHours === 'voicemail') return { kind: 'voicemail' }
    if (p.afterHours === 'forward' && p.forwardNumber) return { kind: 'forward', to: p.forwardNumber }
  }
  return { kind: 'bot' }
}

const norm = (s: string) => s.toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, '') // Arabic diacritics + tatweel
  .replace(/[\u0625\u0623\u0622]/g, '\u0627').replace(/\u0629/g, '\u0647').replace(/\u0649/g, '\u064A')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim()

// What the providers send as the caller of a call with a hidden number: a word, or
// (Twilio) that word on a phone keypad: ANONYMOUS, RESTRICTED, BLOCKED, UNKNOWN, PRIVATE, UNAVAILABLE.
const HIDDEN = new Set(['266696687', '7378742833', '2562533', '8656696', '7748483', '86282452253'])

/** The number a call comes from ("+…"), or null when the caller hides it. */
export function callerNumber(raw: unknown): string | null {
  const s = String(raw ?? '').replace(/[\s().-]/g, '')
  const digits = s.replace(/^\+/, '')
  return /^\d{7,15}$/.test(digits) && !HIDDEN.has(digits) ? s : null
}

/** The phone number inside a spoken answer ("it's 010 1234 5678"), as digits. */
export const spokenNumber = (text: string): string => {
  const groups = toLatinDigits(text).replace(/(\d)[\s().,-]+(?=\d)/g, '$1').match(/\+?\d{7,15}/g) || []
  return groups[0] || ''
}

/** Why the call was handed to the team, when the system (not the AI in its own words) gave the reason. */
export const handoffCode = (reason: string | null | undefined): 'caller_request' | 'ai_trouble' | 'no_answer' | null =>
  reason === 'caller_request' ? 'caller_request' : /^ai(_\w+)?$/.test(reason || '') ? 'ai_trouble' : /^forward_/.test(reason || '') ? 'no_answer' : null

/** The caller asked for a person (one of the number's handoff keywords as a whole word / phrase). */
export function wantsHuman(text: string, keywords: string[]): boolean {
  const t = ` ${norm(text)} `
  return keywords.some(k => { const n = norm(k); return n.length >= 2 && t.includes(` ${n} `) })
}

/** Seconds since the call started. */
export const elapsedSeconds = (startedAt: string, now = Date.now()) => Math.max(0, Math.round((now - Date.parse(startedAt)) / 1000))

/** Wrap up when the call reached its maximum length or the month's minutes are used up. */
export function mustWrapUp(p: { elapsedSec: number; maxCallMinutes: number; minutesLeftAtStart: number }): 'max_duration' | 'cap' | null {
  if (p.elapsedSec >= p.maxCallMinutes * 60) return 'max_duration'
  if (Number.isFinite(p.minutesLeftAtStart) && p.elapsedSec >= p.minutesLeftAtStart * 60) return 'cap'
  return null
}

export function appendTranscript(list: unknown, role: TranscriptRole, text: string, at = new Date().toISOString()): TranscriptEntry[] {
  const cur = Array.isArray(list) ? (list as TranscriptEntry[]).filter(e => e && typeof e.text === 'string') : []
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_ENTRY_CHARS)
  if (!clean) return cur
  return [...cur, { role, text: clean, at }].slice(-MAX_TRANSCRIPT_ENTRIES)
}

/** The AI disclosure said at the start of every call (custom wording or the default). */
export function disclosureLine(lang: Lang, p: { business: string; disclosure?: string | null; recording: boolean }): string {
  const custom = (p.disclosure || '').trim()
  return custom
    ? custom.replace(/\{business\}/g, p.business)
    : ctext(lang, p.recording ? 'disclosure_recorded' : 'disclosure', { business: p.business })
}

/** Disclosure + greeting (the disclosure can be reworded but never removed). */
export function openingLine(lang: Lang, p: { business: string; disclosure?: string | null; greeting?: string | null; recording: boolean }): string {
  const disclosure = disclosureLine(lang, p)
  const greeting = (p.greeting || '').trim() || ctext(lang, 'default_greeting')
  return `${disclosure} ${greeting}`.trim()
}

const AI_WORDS = ['ai', 'a i', 'ia', 'i a', 'artificial', 'artificiel', 'artificielle', 'bot', 'chatbot', 'robot', 'yapay zeka', 'yapay zek\u00E2',
  // Arabic, as norm() writes it. A lone "\u0627\u0644\u064A" is mostly the word "to", so "automatic" counts with its article or its noun.
  '\u0630\u0643\u0627\u0621 \u0627\u0635\u0637\u0646\u0627\u0639\u064A', '\u0627\u0644\u0630\u0643\u0627\u0621 \u0627\u0644\u0627\u0635\u0637\u0646\u0627\u0639\u064A', '\u0628\u0627\u0644\u0630\u0643\u0627\u0621 \u0627\u0644\u0627\u0635\u0637\u0646\u0627\u0639\u064A', '\u0630\u0643\u0627\u0621 \u0627\u0644\u0627\u0635\u0637\u0646\u0627\u0639\u064A',
  '\u0631\u0648\u0628\u0648\u062A', '\u0627\u0644\u0631\u0648\u0628\u0648\u062A', '\u0628\u0648\u062A', '\u0627\u0644\u0628\u0648\u062A', '\u0627\u0644\u0627\u0644\u064A', '\u0627\u0644\u0627\u0644\u064A\u0647',
  '\u0645\u0633\u0627\u0639\u062F \u0627\u0644\u064A', '\u0631\u062F \u0627\u0644\u064A', '\u0646\u0638\u0627\u0645 \u0627\u0644\u064A', '\u0645\u062C\u064A\u0628 \u0627\u0644\u064A']

/** What a custom disclosure lacks: it must say that an AI speaks, and that the call is recorded when it is. */
export function disclosureProblem(text: string, recording: boolean): 'ai' | 'recording' | null {
  // Turkish attaches endings to the word ("yapay zekayla", "robotuyla"); the Arabic "\u0622\u0644\u064A" with its madda can only mean "automatic".
  const t = ` ${norm(text)} `
  const ai = AI_WORDS.some(w => t.includes(` ${w} `)) || /yapay zek|robotu/.test(t) || /(^|\s)\u0622\u0644\u064A/.test(text)
  if (!ai) return 'ai'
  return recording && !/(record|enregistr|kayd|kay\u0131t|kayit|\u0633\u062C\u0644|\u062A\u0633\u062C\u064A\u0644)/.test(t) ? 'recording' : null
}
export const disclosureLooksValid = (text: string, recording: boolean): boolean => !disclosureProblem(text, recording)

/** Plain summary when the AI is unavailable: the caller's first lines. */
export function fallbackSummary(transcript: TranscriptEntry[], max = 400): string {
  const said = transcript.filter(e => e.role === 'caller').map(e => e.text).join(' ').trim()
  return said.length > max ? `${said.slice(0, max - 1)}…` : said
}

export const E164_RE = /^\+[1-9][0-9]{6,14}$/
/** "+20 100 123 4567" / "00201001234567" → "+201001234567" or null. */
export function toE164(raw: unknown): string | null {
  let s = String(raw ?? '').replace(/[\u0660-\u0669]/g, c => String('\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'.indexOf(c))).replace(/[\s().-]/g, '')
  if (s.startsWith('00')) s = `+${s.slice(2)}`
  if (/^[1-9][0-9]{6,14}$/.test(s)) s = `+${s}`
  return E164_RE.test(s) ? s : null
}
