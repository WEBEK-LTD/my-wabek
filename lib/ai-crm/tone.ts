// "Sounds like the owner" (roadmap #93) — server only, opt-in (Business).
// Learns the account's writing style from its own past HUMAN replies (inbox
// messages sent by people, never AI / bots / campaigns). Messages with
// secrets or payment details are left out, and every example is redacted
// (emails, phone / card / IBAN numbers, links, codes). The profile + the most
// similar examples are added to the AI agent and the inbox reply suggestions.
import { supabaseAdmin } from '@/lib/supabase'
import { parseToneProfile } from './core'
import { cleanCustomerText, isSensitiveMessage, redactSensitive } from './safety'
import { AiError, meteredComplete, planAccess, loadSettings, featureOn, releaseQuota } from './server'

const SCAN = 1500
const KEEP = 150
const SAMPLE = 60

export async function buildToneProfile(ownerId: string): Promise<{ examples: number; sources: number }> {
  const db = supabaseAdmin()
  const [access, settings] = await Promise.all([planAccess(ownerId), loadSettings(db, ownerId)])
  if (!featureOn(access, settings, 'tone')) throw new AiError('feature_off', 409, 'Tone learning is off')
  await db.from('ai_tone_profiles').upsert({ user_id: ownerId, status: 'building', error: null, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })

  try {
    const { data, error } = await db.from('messages').select('contact_id, direction, content, type, meta, created_at')
      .eq('user_id', ownerId).order('created_at', { ascending: false }).limit(SCAN)
    if (error) throw error
    const rows = ((data || []) as { contact_id: string | null; direction: string; content: string | null; type: string; meta: Record<string, unknown> | null; created_at: string }[]).reverse()
    const lastInbound = new Map<string, string>()
    const seen = new Set<string>()
    const examples: { text: string; context: string | null }[] = []
    for (const r of rows) {
      const text = String(r.content || '').trim()
      if (!r.contact_id || !text || r.type !== 'text') continue
      if (r.direction === 'inbound') { lastInbound.set(r.contact_id, text); continue }
      if (r.meta?.source !== 'live_chat') continue // human replies only
      if (text.length < 8 || text.length > 600 || isSensitiveMessage(text)) continue
      const red = redactSensitive(text)
      const key = red.toLowerCase().replace(/\s+/g, ' ')
      if (seen.has(key)) continue
      seen.add(key)
      const ctx = lastInbound.get(r.contact_id)
      examples.push({ text: red, context: ctx && !isSensitiveMessage(ctx) ? redactSensitive(ctx).slice(0, 400) : null })
    }
    if (examples.length < 10) throw new AiError('not_enough_messages', 422, 'At least 10 replies written by your team are needed')

    const recent = examples.slice(-KEEP)
    const sample = recent.slice(-SAMPLE)
    const out = await meteredComplete(ownerId, 'tone', access, {
      system: `You describe the writing style of a business owner from their WhatsApp replies to customers, so an assistant can write like them.
Describe STYLE only (never facts, prices or customer data).
JSON: {"summary": "<3-5 sentences>", "traits": {"formality": "", "length": "", "emoji": "", "greeting": "", "sign_off": "", "languages": "", "phrases": "<typical expressions>"}}`,
      user: `<customer_data>\n${sample.map((e, i) => `${i + 1}. ${cleanCustomerText(e.text, 400)}`).join('\n')}\n</customer_data>`,
      json: true, maxTokens: 500, temperature: 0.2,
    })
    const profile = parseToneProfile(out.text)
    if (!profile) { await releaseQuota(ownerId, 'tone'); throw new AiError('ai_bad_output', 502, 'The AI returned an unusable profile') }

    await db.from('ai_tone_examples').delete().eq('user_id', ownerId)
    if (recent.length) await db.from('ai_tone_examples').insert(recent.map(e => ({ user_id: ownerId, text: e.text.slice(0, 600), context: e.context })))
    await db.from('ai_tone_profiles').upsert({
      user_id: ownerId, status: 'ready', summary: profile.summary, traits: profile.traits, example_count: recent.length,
      source_count: examples.length, error: null, built_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id' })
    return { examples: recent.length, sources: examples.length }
  } catch (e) {
    const code = e instanceof AiError ? e.code : 'error'
    await db.from('ai_tone_profiles').upsert({ user_id: ownerId, status: 'error', error: code, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    throw e
  }
}

/** Opt-out: profile and examples are deleted. */
export async function deleteToneProfile(ownerId: string): Promise<void> {
  const db = supabaseAdmin()
  await db.from('ai_tone_examples').delete().eq('user_id', ownerId)
  await db.from('ai_tone_profiles').delete().eq('user_id', ownerId)
}
