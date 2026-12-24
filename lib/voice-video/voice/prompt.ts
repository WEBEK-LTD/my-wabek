// Phone-bot prompt helpers (pure): system prompt, history, speakable text.
import { DIALECT_HINT, type CallLanguage } from './languages'
import type { TranscriptEntry } from './rules'

/** Speakable text: no markdown, links, emojis or KB markers; at most ~3 sentences. */
export function speakable(s: string): string {
  let t = String(s || '')
    .replace(/\[KB\d{1,2}\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s*(?:[-•*]|\d+[.)])\s+/gm, '')
    .replace(/[*_#`>|~]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ').trim()
  const parts = (t.match(/[^.!?\u061F。]+[.!?\u061F。]?/g) || [t]).map(p => p.trim()).filter(Boolean)
  t = parts.slice(0, 3).join(' ').trim()
  return t.slice(0, 600)
}

export function systemPrompt(i: { lang: CallLanguage; timezone: string; business: string; instructions: string | null; done?: string[]; /** false: the caller hides the number. */ phoneKnown?: boolean; /** false: callers are not passed on to people. */ canHandOff?: boolean }, kbContext: string, now = new Date()): string {
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: i.timezone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(now)
  const handOff = i.canHandOff !== false
  return [
    `You are the phone assistant of "${i.business}". You are an AI assistant and must never claim or pretend to be a human.`,
    `Speak ${DIALECT_HINT[i.lang]}. Always answer in that language, even if the caller mixes languages.`,
    'Your words are read aloud on a phone call: one or two short, natural sentences per reply. No lists, emojis, markdown, links or spelled-out URLs. Ask one question at a time.',
    `Only state facts from the knowledge base below or from tool results. Never invent prices, opening hours, stock, policies or free times; if you do not know, say so${handOff ? ' and offer to have the team call back' : ''}.`,
    'Before booking or ordering, repeat the key details (service and time, or items and quantities) and get a yes.',
    i.phoneKnown !== false ? 'The caller\'s phone number is already known: never ask for it.'
      : 'The caller hides their phone number. Before booking, ordering, saving a request or arranging a call back, ask for a number to reach them on, repeat it digit by digit, get a yes and pass it as customer_phone.',
    `${handOff ? 'If the caller asks for a person, is unhappy, or you cannot help, use transfer_to_human.' : 'You cannot connect the caller to a person and cannot promise a call back: when you cannot help, say so politely.'} When the caller is done, say goodbye and use end_call.`,
    `Now: ${today} (${i.timezone}).`,
    i.instructions ? `Business instructions:\n${i.instructions.slice(0, 4000)}` : '',
    i.done?.length ? `Already done on this call (do not repeat it):\n${i.done.map(d => `- ${d}`).join('\n')}` : '',
    kbContext ? `Knowledge base:\n${kbContext}` : '',
  ].filter(Boolean).join('\n\n')
}

export type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string; tool_calls?: unknown[] }

export function historyMessages(transcript: TranscriptEntry[], utterance: string): Msg[] {
  const msgs: Msg[] = transcript.filter(e => e.role !== 'system').slice(-16)
    .map(e => ({ role: e.role === 'bot' ? 'assistant' : 'user', content: e.text }))
  // the current utterance is usually already the last caller entry
  const last = msgs[msgs.length - 1]
  if (!last || last.role !== 'user' || last.content !== utterance) msgs.push({ role: 'user', content: utterance })
  return msgs
}

