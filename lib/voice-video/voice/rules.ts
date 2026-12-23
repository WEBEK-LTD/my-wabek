// Voice bot rules (pure): opening decision, handoff, limits, transcript.
import { sanitizeWorkingHours, withinWorkingHours, validTz, type WorkingHours } from '../../appointments/core'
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

/** A custom disclosure must still say it is an AI (and mention recording when on). */
export function disclosureLooksValid(text: string, recording: boolean): boolean {
  const t = norm(text)
  const ai = /\b(ai|a i|artificial|bot|robot|ia|yapay|zeka|zekâ|\u0630\u0643\u0627\u0621|\u0627\u0635\u0637\u0646\u0627\u0639\u064A|\u0627\u0644\u064A|\u0622\u0644\u064A|\u0631\u0648\u0628\u0648\u062A)\b/u.test(t) || /\u0630\u0643\u0627\u0621|\u0627\u0635\u0637\u0646\u0627\u0639\u064A|yapay zek/u.test(t)
  if (!ai) return false
  if (!recording) return true
  return /(record|enregistr|kayd|kayıt|\u0645\u0633\u062C\u0644|\u062A\u0633\u062C\u064A\u0644|\u0645\u0633\u062C\u0644\u0647)/u.test(t)
}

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
