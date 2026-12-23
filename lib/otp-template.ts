import { sendTemplateMessage } from './whatsapp'

/** The Authentication template of Admin → Settings → Security; an empty field means the built-in name. */
export async function otpTemplateName(): Promise<string> {
  const { getSetting } = await import('./settings')
  const name = await getSetting('otp_template_name', '')
  return (typeof name === 'string' && name.trim()) || 'wabek_otp'
}

export interface OtpTemplateAttempt {
  templateName: string
  language: string
  components: string // human-readable label
  ok: boolean
  status?: number
  /** Meta's error code. */
  code?: number
  error?: string
}

export interface OtpTemplateResult {
  sent: boolean
  messageId?: string | null
  usedTemplateName?: string
  usedLanguage?: string
  usedComponents?: string
  attempts: OtpTemplateAttempt[]
}

// Component shapes to try, ordered by likelihood of matching common
// Authentication template designs (named "otp_code" parameter is most
// common for templates created via the WABEK template generator; "digits"
// uses positional {{1}}).
const VARIANTS: { label: string; components: (code: string) => any[] }[] = [
  {
    label: 'body (named param: otp_code)',
    components: (code) => [
      { type: 'body', parameters: [{ type: 'text', parameter_name: 'otp_code', text: code }] },
    ],
  },
  {
    label: 'body (named param: otp_code) + url button',
    components: (code) => [
      { type: 'body', parameters: [{ type: 'text', parameter_name: 'otp_code', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
    ],
  },
  {
    label: 'body only',
    components: (code) => [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
    ],
  },
  {
    label: 'body + url button',
    components: (code) => [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
    ],
  },
  {
    label: 'body + copy_code button',
    components: (code) => [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
      { type: 'button', sub_type: 'copy_code', index: '0', parameters: [{ type: 'coupon_code', coupon_code: code }] },
    ],
  },
  {
    label: 'body (named param: otp_code) + copy_code button',
    components: (code) => [
      { type: 'body', parameters: [{ type: 'text', parameter_name: 'otp_code', text: code }] },
      { type: 'button', sub_type: 'copy_code', index: '0', parameters: [{ type: 'coupon_code', coupon_code: code }] },
    ],
  },
]

// Approved languages to try, in order (Arabic templates were never found
// when only English codes were tried). A configured language goes first.
const LANGUAGES = ['ar', 'en', 'en_US', 'en_GB']

function languageOrder(preferred?: string | null): string[] {
  const out: string[] = []
  if (typeof preferred === 'string' && /^[a-z]{2,3}(_[A-Z]{2,4})?$/.test(preferred)) out.push(preferred)
  for (const l of LANGUAGES) if (!out.includes(l)) out.push(l)
  return out
}

// Common Authentication template names used as fallbacks if the configured
// otp_template_name doesn't exist on this account's WABA (error 132001).
// Different WABEK accounts may have approved differently-named templates.
const FALLBACK_TEMPLATE_NAMES = ['wabek_otp', 'digits', 'otp_verification', 'authentication']

/** The template of a number that delivered the last code (whatsapp_instances.otp_template, migration 564). */
interface KnownTemplate { name: string; language: string; components: string; /** The configured name it was found for. */ asked: string }

async function knownTemplate(phoneNumberId: string, asked: string): Promise<KnownTemplate | null> {
  try {
    const { supabaseAdmin } = await import('./supabase')
    const { data } = await supabaseAdmin().from('whatsapp_instances').select('otp_template').eq('phone_number_id', phoneNumberId).not('otp_template', 'is', null).limit(1)
    const k = data?.[0]?.otp_template as KnownTemplate | undefined
    return k?.name && k.language && k.asked === asked ? k : null
  } catch { return null }
}

async function rememberTemplate(phoneNumberId: string, k: KnownTemplate | null): Promise<void> {
  try {
    const { supabaseAdmin } = await import('./supabase')
    await supabaseAdmin().from('whatsapp_instances').update({ otp_template: k }).eq('phone_number_id', phoneNumberId)
  } catch { /* the next code searches again */ }
}

/** Meta: no template with this name in this language. */
const MISSING = 132001

/** Whether another template, language or form can help. The number, the token or the customer refuse every one of them alike. */
function worthAnotherTry(code: unknown): boolean {
  const n = Number(code)
  return (n >= 132000 && n < 133000) || [100, 131000, 131008, 131009, 135000].includes(n)
}

/** Every try found no such template: the number has no approved authentication template. */
export const noCodeTemplate = (attempts: OtpTemplateAttempt[]) => attempts.length > 0 && attempts.every(a => !a.ok && a.code === MISSING)

/**
 * Send a one-time-password code via a Meta-approved Authentication template.
 *
 * The template that worked last on this number goes first. Otherwise the
 * configured name is tried in every language and component shape and, when it
 * does not exist on this account (error 132001), the other common names with a
 * smaller matrix: different accounts have differently named templates.
 *
 * Returns every attempt, so admins can see what was tried and why it failed
 * (instead of silently sending the wrong template).
 */
export async function sendOtpTemplate(params: {
  phoneNumberId: string
  accessToken: string
  to: string
  templateName: string
  code: string
  /** The template's approved language (Settings → otp_template_language), if known. */
  language?: string | null
}): Promise<OtpTemplateResult> {
  const { phoneNumberId, accessToken, to, templateName, code } = params
  const started = Date.now()
  const attempts: OtpTemplateAttempt[] = []
  const known = params.language ? null : await knownTemplate(phoneNumberId, templateName)

  /** One send. 'missing' = no template in this language, 'stop' = nothing else can help. */
  async function attempt(name: string, language: string, variant: (typeof VARIANTS)[number]): Promise<OtpTemplateResult | 'missing' | 'next' | 'stop'> {
    try {
      const result = await sendTemplateMessage({
        phoneNumberId, accessToken, to, templateName: name, languageCode: language, components: variant.components(code),
      }) as { messages?: Array<{ id?: string }> } | undefined
      attempts.push({ templateName: name, language, components: variant.label, ok: true })
      console.log(`[otp-template] sent template=${name} language=${language} attempts=${attempts.length} ms=${Date.now() - started}`)
      if (known?.name !== name || known.language !== language || known.components !== variant.label) {
        await rememberTemplate(phoneNumberId, { name, language, components: variant.label, asked: templateName })
      }
      return { sent: true, messageId: result?.messages?.[0]?.id || null, usedTemplateName: name, usedLanguage: language, usedComponents: variant.label, attempts }
    } catch (err) {
      const e = err as { message?: string; response?: { status?: number; data?: { error?: { code?: number; message?: string } } } }
      const meta = e?.response?.data?.error
      attempts.push({ templateName: name, language, components: variant.label, ok: false, status: e?.response?.status, code: meta?.code, error: meta?.message || e?.message || 'Unknown error' })
      return meta?.code === MISSING ? 'missing' : worthAnotherTry(meta?.code) ? 'next' : 'stop'
    }
  }

  const failed = (): OtpTemplateResult => {
    console.warn(`[otp-template] not sent: attempts=${attempts.length} ms=${Date.now() - started} last_code=${attempts[attempts.length - 1]?.code ?? 'none'}`)
    return { sent: false, attempts }
  }

  const shape = known && VARIANTS.find(v => v.label === known.components)
  if (known && shape) {
    const r = await attempt(known.name, known.language, shape)
    if (typeof r === 'object') return r
    if (r === 'stop') return failed()
    await rememberTemplate(phoneNumberId, null)
  }

  let preferredLanguage = params.language
  if (preferredLanguage === undefined) {
    try {
      const { getSetting } = await import('./settings')
      const v = await getSetting('otp_template_language', '')
      preferredLanguage = typeof v === 'string' && v ? v : null
    } catch { preferredLanguage = null }
  }
  const languages = languageOrder(preferredLanguage)

  /** null = no template with this name in any language: try another name. */
  async function tryTemplate(name: string, variants: typeof VARIANTS, languages: string[]): Promise<OtpTemplateResult | null> {
    let exists = false
    for (const language of languages) {
      for (const variant of variants) {
        const r = await attempt(name, language, variant)
        if (typeof r === 'object') return r
        if (r === 'stop') return failed()
        // The other component shapes cannot help: go to the next language.
        if (r === 'missing') break
        exists = true
      }
    }
    return exists ? failed() : null
  }

  // 1. The configured template name with the full matrix
  const primary = await tryTemplate(templateName, VARIANTS, languages)
  if (primary) return primary

  // 2. It does not exist on this account at all: other common names with a
  //    reduced matrix, to keep the number of calls bounded.
  for (const name of FALLBACK_TEMPLATE_NAMES) {
    if (name === templateName) continue // already tried above
    const result = await tryTemplate(name, VARIANTS.slice(0, 2), languages.slice(0, 3))
    if (result) return result
  }
  return failed()
}
