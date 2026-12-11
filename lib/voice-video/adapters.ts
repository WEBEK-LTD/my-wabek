// Adapters to Wave-B areas that are being built in parallel. Each has a
// working fallback here; the integration step points them at the real
// implementation once the branch lands (see the PR description).
//
//   summarizeCall      → crm/ai  (call/conversation summaries)       fallback: own AI prompt, else first caller lines
//   pickCallbackOwner  → crm/automation (assignment rules / shifts)   fallback: the number's callback assignee
//   recordConsentEvent → crm/governance (audit + consent log)         fallback: no-op (the call row keeps the disclosure text)
import { getAIClient } from '@/lib/ai-engine'
import { fallbackSummary, type TranscriptEntry } from './voice/rules'
import type { Lang } from './texts'

const LANG_NAME: Record<Lang, string> = { en: 'English', ar: 'Arabic', fr: 'French', tr: 'Turkish' }

export async function summarizeCall(p: { ownerId: string; transcript: TranscriptEntry[]; lang: Lang }): Promise<string> {
  const lines = p.transcript.filter(e => e.role !== 'system').map(e => `${e.role === 'bot' ? 'Assistant' : 'Caller'}: ${e.text}`).join('\n')
  if (!lines.trim()) return ''
  try {
    const { client, model } = await getAIClient({ timeoutMs: 12000, maxRetries: 1 })
    const r = await client.chat.completions.create({
      model, temperature: 0.2, max_tokens: 220,
      messages: [
        { role: 'system', content: `Summarise this phone call between a business's AI assistant and a caller for the business's team, in ${LANG_NAME[p.lang]}. Two to four short sentences: who called, what they wanted, what was done or promised, anything the team must do. Plain text.` },
        { role: 'user', content: lines.slice(-12000) },
      ],
    })
    const out = String(r.choices?.[0]?.message?.content || '').trim()
    if (out) return out.slice(0, 1500)
  } catch (e) {
    console.warn('[voice] summary AI failed:', (e as Error)?.message)
  }
  return fallbackSummary(p.transcript)
}

export async function pickCallbackOwner(p: { ownerId: string; numberAssignee: string | null }): Promise<string | null> {
  return p.numberAssignee
}

export async function recordConsentEvent(_p: { ownerId: string; contactId: string | null; kind: 'ai_call_disclosure' | 'call_recording'; text: string; callId: string }): Promise<void> {
  // no-op until crm/governance lands
}
