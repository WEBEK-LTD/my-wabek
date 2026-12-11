// The phone bot's conversation turn: AI (the app's configured provider via
// getAIClient) with the account's knowledge base as context and the tools of
// ./tools.ts. Replies are written to be READ ALOUD: short, no lists or links.
import { getAIClient } from '@/lib/ai-engine'
import { kbForMessage } from '@/lib/crm-support/kb'
import { DIALECT_HINT, spokenLang, type CallLanguage } from './languages'
import { availableTools, runTool, type Effects, type ToolCtx } from './tools'
import type { TranscriptEntry } from './rules'
import { ctext } from '../texts'

export interface TurnInput {
  ctx: ToolCtx
  lang: CallLanguage
  timezone: string
  business: string
  instructions: string | null
  canAnswerKb: boolean
  transcript: TranscriptEntry[]
  utterance: string
  effects: Effects
}
export interface TurnOutput { say: string; action: 'continue' | 'handoff' | 'end'; handoffReason?: string; aiFailed?: boolean }

const MAX_ROUNDS = 3

/** Speakable text: no markdown, links, emojis or KB markers; at most ~3 sentences. */
export function speakable(s: string): string {
  let t = String(s || '')
    .replace(/\[KB\d{1,2}\]/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_#`>|~]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/^\s*[-•\d]+[.)]\s+/gm, '')
    .replace(/\s+/g, ' ').trim()
  const parts = t.match(/[^.!?؟。]+[.!?؟。]?/g) || [t]
  t = parts.slice(0, 3).join(' ').trim()
  return t.slice(0, 600)
}

export function systemPrompt(i: Pick<TurnInput, 'lang' | 'timezone' | 'business' | 'instructions'>, kbContext: string, now = new Date()): string {
  const today = new Intl.DateTimeFormat('en-GB', { timeZone: i.timezone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(now)
  return [
    `You are the phone assistant of "${i.business}". You are an AI assistant and must never claim or pretend to be a human.`,
    `Speak ${DIALECT_HINT[i.lang]}. Always answer in that language, even if the caller mixes languages.`,
    'Your words are read aloud on a phone call: one or two short, natural sentences per reply. No lists, emojis, markdown, links or spelled-out URLs. Ask one question at a time.',
    'Only state facts from the knowledge base below or from tool results. Never invent prices, opening hours, stock, policies or free times; if you do not know, say so and offer to have the team call back.',
    'Before booking or ordering, repeat the key details (service and time, or items and quantities) and get a yes. The caller\'s phone number is already known: never ask for it.',
    'If the caller asks for a person, is unhappy, or you cannot help, use transfer_to_human. When the caller is done, say goodbye and use end_call.',
    `Now: ${today} (${i.timezone}).`,
    i.instructions ? `Business instructions:\n${i.instructions.slice(0, 4000)}` : '',
    kbContext ? `Knowledge base:\n${kbContext}` : '',
  ].filter(Boolean).join('\n\n')
}

type Msg = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_call_id?: string; tool_calls?: unknown[] }

export function historyMessages(transcript: TranscriptEntry[], utterance: string): Msg[] {
  const msgs: Msg[] = transcript.filter(e => e.role !== 'system').slice(-16)
    .map(e => ({ role: e.role === 'bot' ? 'assistant' : 'user', content: e.text }))
  // the current utterance is usually already the last caller entry
  const last = msgs[msgs.length - 1]
  if (!last || last.role !== 'user' || last.content !== utterance) msgs.push({ role: 'user', content: utterance })
  return msgs
}

export async function aiTurn(i: TurnInput): Promise<TurnOutput> {
  const lang = spokenLang(i.lang)
  let kb = ''
  if (i.canAnswerKb) {
    const r = await kbForMessage(i.ctx.ownerId, i.utterance, { limit: 3 }).catch(() => null)
    kb = r?.context || ''
  }
  let client: Awaited<ReturnType<typeof getAIClient>>
  try { client = await getAIClient({ timeoutMs: 7000, maxRetries: 0 }) } catch {
    return { say: ctext(lang, 'trouble'), action: 'handoff', handoffReason: 'ai_unavailable', aiFailed: true }
  }
  const tools = await availableTools(i.ctx)
  const messages: Msg[] = [{ role: 'system', content: systemPrompt(i, kb) }, ...historyMessages(i.transcript, i.utterance)]
  let useTools = true
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    let choice: any
    try {
      const resp = await client.client.chat.completions.create({
        model: client.model, temperature: 0.3, max_tokens: 220,
        messages: messages as any,
        ...(useTools && round < MAX_ROUNDS ? { tools: tools.map(t => ({ type: 'function' as const, function: t })), tool_choice: 'auto' as const } : {}),
      })
      choice = resp.choices?.[0]?.message
    } catch (e) {
      // Providers without function calling: retry once without tools.
      if (useTools && round === 0) { useTools = false; continue }
      console.error('[voice] AI turn failed:', (e as Error)?.message)
      return { say: ctext(lang, 'trouble'), action: 'handoff', handoffReason: 'ai_error', aiFailed: true }
    }
    const calls = (choice?.tool_calls || []) as { id: string; function: { name: string; arguments: string } }[]
    if (!calls.length) {
      const say = speakable(choice?.content || '')
      return { say: say || ctext(lang, 'reprompt'), action: 'continue' }
    }
    messages.push({ role: 'assistant', content: choice?.content || '', tool_calls: calls })
    for (const call of calls.slice(0, 4)) {
      let args: Record<string, unknown> = {}
      try { args = JSON.parse(call.function.arguments || '{}') } catch { /* empty */ }
      if (call.function.name === 'transfer_to_human') {
        return { say: speakable(choice?.content || '') || '', action: 'handoff', handoffReason: String(args.reason || 'caller_request').slice(0, 300) }
      }
      if (call.function.name === 'end_call') {
        return { say: speakable(choice?.content || '') || ctext(lang, 'goodbye'), action: 'end' }
      }
      const result = await runTool(i.ctx, i.effects, call.function.name, args)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result.slice(0, 3000) })
    }
  }
  return { say: ctext(lang, 'reprompt'), action: 'continue' }
}
