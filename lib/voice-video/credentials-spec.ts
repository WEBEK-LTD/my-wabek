// Provider credential fields (pure; shared by the API and the settings UI).
export const PROVIDERS = ['twilio', 'vonage', 'deepgram', 'elevenlabs', 'heygen', 'did', 'synthesia'] as const
export type Provider = (typeof PROVIDERS)[number]
export const isProvider = (v: unknown): v is Provider => (PROVIDERS as readonly string[]).includes(String(v))

/** Fields per provider: `public` ones are shown back (ids), the rest are write-only secrets. */
export const CRED_FIELDS: Record<Provider, { key: string; public?: boolean; multiline?: boolean; pattern?: RegExp }[]> = {
  twilio: [{ key: 'account_sid', public: true, pattern: /^AC[0-9a-fA-F]{32}$/ }, { key: 'auth_token', pattern: /^[0-9a-zA-Z]{32}$/ }],
  vonage: [
    { key: 'application_id', public: true, pattern: /^[0-9a-f-]{36}$/i },
    { key: 'private_key', multiline: true, pattern: /-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/ },
    { key: 'signature_secret' },
  ],
  deepgram: [{ key: 'api_key', pattern: /^[0-9a-zA-Z]{20,80}$/ }],
  elevenlabs: [{ key: 'api_key', pattern: /^[0-9a-zA-Z_-]{20,120}$/ }],
  heygen: [{ key: 'api_key', pattern: /^[0-9a-zA-Z_=-]{16,200}$/ }],
  did: [{ key: 'api_key', pattern: /^[0-9a-zA-Z_:=+/-]{16,300}$/ }],
  synthesia: [{ key: 'api_key', pattern: /^[0-9a-zA-Z_-]{16,200}$/ }],
}

export const VOICE_PROVIDERS: Provider[] = ['twilio', 'vonage', 'deepgram', 'elevenlabs']
export const VIDEO_PROVIDERS: Provider[] = ['heygen', 'did', 'synthesia']

/** Validate a posted credential: only known fields, trimmed, pattern-checked. */
export function parseCredential(p: Provider, body: unknown): { ok: true; secret: Record<string, string>; meta: Record<string, string> } | { ok: false; field: string } {
  const src = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const secret: Record<string, string> = {}
  const meta: Record<string, string> = {}
  for (const f of CRED_FIELDS[p]) {
    const raw = typeof src[f.key] === 'string' ? (src[f.key] as string) : ''
    const v = f.multiline ? raw.replace(/\r\n/g, '\n').trim() : raw.trim()
    if (!v || v.length > 4000 || (f.pattern && !f.pattern.test(v))) return { ok: false, field: f.key }
    secret[f.key] = v
    if (f.public) meta[f.key] = v
  }
  const last = CRED_FIELDS[p].filter(f => !f.public).map(f => secret[f.key]).find(Boolean) || ''
  meta.last4 = last.replace(/-----[A-Z ]+-----|\s/g, '').slice(-4)
  return { ok: true, secret, meta }
}
