import { smartSend, smartSendWAWeb, isInWindow } from '@/lib/wa-smart-send'
import { supabaseAdmin } from './supabase'
import { getSetting } from './settings'
import { otpTemplateName, sendOtpTemplate, type OtpTemplateResult } from './otp-template'

/**
 * Send a platform message (OTP code / reset link) over WhatsApp.
 *
 * ONLY the platform instance configured by the admin (`otp_instance_id`) is
 * ever used. There is deliberately no fallback to "any connected instance":
 * that would send platform OTPs (and their recipients' numbers) through a
 * random tenant's WhatsApp account. If it is missing or disconnected this
 * returns false and the caller falls back to email or fails closed.
 *
 * `code` is the OTP itself and must be passed explicitly when the message
 * carries one — it is what Cloud API Authentication templates send. Messages
 * without a code (e.g. reset links) can't be delivered via an Authentication
 * template and are only sent as text (WA Web, or Cloud API inside the 24h window).
 */
export async function sendOtpWhatsApp(phone: string, message: string, code?: string): Promise<boolean> {
  return (await deliverOtpWhatsApp(phone, message, code)).sent
}

export interface OtpDelivery {
  sent: boolean
  provider?: 'wa_web' | 'cloud_api'
  /** Nothing was tried: no number chosen, it is offline, or Meta needs a template. */
  reason?: 'not_set' | 'not_connected' | 'outside_window'
  /** The sender's own error. */
  error?: string
  messageId?: string | null
  /** The template and what Meta answered, when one was used. */
  template?: OtpTemplateResult & { name: string }
}

/** Same as sendOtpWhatsApp, with what happened: the test in Admin → Settings shows it. */
export async function deliverOtpWhatsApp(phone: string, message: string, code?: string): Promise<OtpDelivery> {
  if (!phone) return { sent: false, error: 'no_phone' }
  const db = supabaseAdmin()

  const otpInstanceId = await getSetting('otp_instance_id', '') as string
  if (!otpInstanceId) {
    console.warn('[otp-sender] otp_instance_id not configured — WhatsApp OTP unavailable')
    return { sent: false, reason: 'not_set' }
  }

  const { data: instance } = await db.from('whatsapp_instances')
    .select('*').eq('id', otpInstanceId).eq('status', 'connected').maybeSingle()
  if (!instance) {
    console.warn('[otp-sender] configured OTP instance is missing or disconnected')
    return { sent: false, reason: 'not_connected' }
  }

  const provider = (instance.instance_type || instance.type) === 'cloud_api' ? 'cloud_api' as const : 'wa_web' as const
  try {
    if (provider === 'wa_web') {
      // Platform system message: no plan limit, and never stored in an inbox.
      const r = await smartSendWAWeb({ userId: instance.user_id || '', instanceId: instance.id, to: phone, text: message, source: 'notification', bypassLimits: true, persist: false })
      return { sent: !r.error || !!r.messageId, provider, error: r.error, messageId: r.messageId }
    }
    if (code) {
      const name = await otpTemplateName()
      const result = await sendOtpTemplate({ phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to: phone, templateName: name, code })
      // Do NOT fall back to a generic broadcast template.
      if (!result.sent) console.error('[otp-sender] all template attempts failed:', JSON.stringify(result.attempts))
      return { sent: result.sent, provider, messageId: result.messageId, template: { ...result, name } }
    }
    // No code in this message, so no Authentication template. Plain text is only safe inside the 24h window.
    if (!(await isInWindow(instance.user_id || '', phone, instance.id || ''))) {
      console.error('[otp-sender] recipient outside 24h window and no usable OTP template — not sending')
      return { sent: false, provider, reason: 'outside_window' }
    }
    const r = await smartSend({ userId: instance.user_id || '', instanceId: instance.id || '', phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to: phone, text: message, source: 'notification', forceTemplate: false, bypassLimits: true })
    return { sent: !r.error || !!r.messageId, provider, error: r.error, messageId: r.messageId }
  } catch (e) {
    console.error('OTP send error:', e)
    return { sent: false, provider, error: (e as Error)?.message || 'send_failed' }
  }
}

/**
 * Deliver an OTP code: WhatsApp via the platform instance first, then email
 * (when an address is given and `allowEmail` is not false).
 */
export async function sendOtpCode(opts: {
  code: string
  phone?: string | null
  email?: string | null
  name?: string | null
  whatsappMessage: string
  allowEmail?: boolean
  /** Email template: account verification (default) or two-step sign-in. */
  purpose?: 'verification' | 'login'
  /** Recipient's users.language (email only; 'en' when unknown). */
  lang?: string | null
  expiryMinutes?: number
  /** Shown in the sign-in email ("Chrome on macOS"). */
  device?: string
}): Promise<{ sent: boolean; method: 'whatsapp' | 'email' | 'none' }> {
  if (opts.phone) {
    const ok = await sendOtpWhatsApp(opts.phone, opts.whatsappMessage, opts.code)
    if (ok) return { sent: true, method: 'whatsapp' }
  }
  if (opts.email && opts.allowEmail !== false) {
    try {
      const { sendEmail } = await import('./email')
      const { renderEmail, formatEmailDuration, normalizeEmailLang } = await import('./email-templates')
      const lang = normalizeEmailLang(opts.lang)
      const mail = await renderEmail(opts.purpose === 'login' ? 'login_code' : 'verification_code', lang, {
        name: opts.name || '',
        code: opts.code,
        expires_in: formatEmailDuration(opts.expiryMinutes || 10, 'minute', lang),
        device: opts.device || '',
      })
      const ok = await sendEmail({ to: opts.email, subject: mail.subject, html: mail.html, text: mail.text })
      if (ok) return { sent: true, method: 'email' }
    } catch (e) {
      console.error('[otp-sender] email fallback failed:', e)
    }
  }
  return { sent: false, method: 'none' }
}
