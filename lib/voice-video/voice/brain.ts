// The phone bot's conversation turn: AI (the app's configured provider via
// getAIClient) with the account's knowledge base as context and the tools of
// ./tools.ts. Replies are written to be READ ALOUD: short, no lists or links.
import { getAIClient } from '@/lib/ai-engine'
import { kbForMessage } from '@/lib/crm-support/kb'
import { spokenLang, type CallLanguage } from './languages'
import { speakable, systemPrompt, historyMessages, type Msg } from './prompt'
export { speakable, systemPrompt, historyMessages }
import { availableTools, learnPhone, runTool, type Effects, type ToolCtx } from './tools'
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
/** Whole turn budget: the telephony webhook (and a default 10 s function) must get its answer in time. */
export const TURN_BUDGET_MS = 6500

export async function aiTurn(i: TurnInput): Promise<TurnOutput> {
  const lang = spokenLang(i.lang)
  const deadline = Date.now() + TURN_BUDGET_MS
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
  const messages: Msg[] = [{ role: 'system', content: systemPrompt({ ...i, done: i.effects.agreed, phoneKnown: !!i.ctx.callerPhone, canHandOff: i.ctx.canHandOff }, kb) }, ...historyMessages(i.transcript, i.utterance)]
  let useTools = true
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    let choice: any
    const left = deadline - Date.now()
    if (left < 1200) return { say: ctext(lang, 'reprompt'), action: 'continue' }
    try {
      const resp = await client.client.chat.completions.create({
        model: client.model, temperature: 0.3, max_tokens: 220,
        messages: messages as any,
        ...(useTools && round < MAX_ROUNDS ? { tools: tools.map(t => ({ type: 'function' as const, function: t })), tool_choice: 'auto' as const } : {}),
      }, { timeout: left })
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
        if (!i.ctx.callerPhone && args.customer_phone) await learnPhone(i.ctx, i.effects, args.customer_phone)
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
