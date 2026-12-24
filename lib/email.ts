import { supabaseAdmin } from './supabase'
import { escapeHtml } from './security'
// Circular by design: the template renderer uses the layout below, and the
// legacy helpers at the end of this file use the renderer (call-time only).
import { renderEmailSync } from './email-templates'
import { isPlaceholderEmail } from './wix-email'

export interface EmailOptions {
  to: string
  subject: string
  html: string
  text?: string
  /** Where an answer goes (default: the sender address). */
  replyTo?: string
  headers?: Record<string, string>
}

interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  username: string
  password: string
  from_name: string
  from_email: string
}

async function getSmtpConfig(): Promise<SmtpConfig | null> {
  // First try env vars (priority)
  if (process.env.SMTP_HOST) {
    return {
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || '587'),
      secure: process.env.SMTP_SECURE === 'ssl',
      username: process.env.SMTP_USER || '',
      password: process.env.SMTP_PASS || '',
      from_name: process.env.SMTP_FROM_NAME || 'WABEK',
      from_email: process.env.SMTP_FROM || 'noreply@waabek.com',
    }
  }

  // Fallback: read from DB (admin settings)
  try {
    const db = supabaseAdmin()
    const { data } = await db
      .from('system_settings')
      .select('value')
      .eq('key', 'smtp_settings')
      .single()

    if (!data?.value?.host || !data?.value?.username || !data?.value?.password) {
      return null
    }

    const cfg = data.value
    return {
      host: cfg.host || 'my.mailbux.com',
      port: parseInt(cfg.port || '587'),
      secure: cfg.secure === 'ssl',
      username: cfg.username,
      password: cfg.password,
      from_name: cfg.from_name || 'WABEK',
      from_email: cfg.from_email || cfg.username,
    }
  } catch {
    return null
  }
}

export { isPlaceholderEmail }

/** Where mail to an account address really goes; null = its owner has not given an address yet. */
async function mailboxOf(to: string): Promise<string | null> {
  if (!isPlaceholderEmail(to)) return to
  const { data } = await supabaseAdmin().from('users').select('contact_email').eq('email', to.trim().toLowerCase()).maybeSingle()
  return (data?.contact_email as string) || null
}

/** false = not sent (no SMTP settings, refused, or an account of the Wix app without a contact address). */
export async function sendEmail(opts: EmailOptions): Promise<boolean> {
  const to = await mailboxOf(opts.to)
  if (!to) { console.warn('[email] no contact address for this Wix account — not sent'); return false }
  const config = await getSmtpConfig()
  if (!config) {
    console.warn('SMTP not configured — email not sent to', opts.to)
    return false
  }

  try {
    const transporter = await transportFor(config)
    await transporter.sendMail(messageFor(config, to, opts))
    return true
  } catch (e) {
    console.error('Email send error:', e)
    return false
  }
}

async function transportFor(config: SmtpConfig, pool = false) {
  const nodemailer = await import('nodemailer')
  const options = {
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure && config.port === 587,
    auth: { user: config.username, pass: config.password },
    tls: { rejectUnauthorized: false },
  }
  return pool ? nodemailer.createTransport({ ...options, pool: true, maxConnections: 3 }) : nodemailer.createTransport(options)
}

const messageFor = (config: SmtpConfig, to: string, opts: Omit<EmailOptions, 'to'>) => ({
  from: `"${config.from_name}" <${config.from_email}>`,
  to,
  subject: opts.subject,
  html: opts.html,
  text: opts.text,
  ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
  ...(opts.headers ? { headers: opts.headers } : {}),
})

/** 'refused': this one address or message; 'down': the mail server itself (no connection, login refused, busy). */
export type MailResult = 'sent' | 'refused' | 'down'

/** One open connection for many personal emails. null = no SMTP settings. */
export async function openMailer(): Promise<{ send: (opts: EmailOptions) => Promise<MailResult>; close: () => void } | null> {
  const config = await getSmtpConfig()
  if (!config) { console.warn('SMTP not configured — emails wait'); return null }
  const transporter = await transportFor(config, true)
  return {
    async send(opts) {
      try {
        const to = await mailboxOf(opts.to)
        if (!to) return 'refused'
        await transporter.sendMail(messageFor(config, to, opts))
        return 'sent'
      } catch (e) {
        const err = e as { message?: string; responseCode?: number }
        console.error('[email] personal email failed:', err?.message)
        return (err?.responseCode || 0) >= 500 && err?.responseCode !== 535 && err?.responseCode !== 530 ? 'refused' : 'down'
      }
    },
    close: () => transporter.close(),
  }
}

/* ══════════════════════════════════════════════════════════════════════════
 * Branded layout
 *
 * Every platform email is rendered through `emailLayout` (normally via
 * renderEmail() in lib/email-templates.ts, which also holds the editable
 * copy). Table-based, inline CSS, 600px, with a <style> block only for the
 * progressive extras (mobile padding, dark mode in clients that support it).
 * ══════════════════════════════════════════════════════════════════════════ */

export type EmailLang = 'en' | 'ar' | 'fr' | 'tr'
export const EMAIL_LANGS: readonly EmailLang[] = ['en', 'ar', 'fr', 'tr']

export function normalizeEmailLang(v: unknown): EmailLang {
  const s = typeof v === 'string' ? v.toLowerCase().slice(0, 2) : ''
  return (EMAIL_LANGS as readonly string[]).includes(s) ? s as EmailLang : 'en'
}

export interface EmailBrand {
  name: string
  /** Absolute https URL of the logo shown in the header. */
  logoUrl: string
  /** Public website, e.g. https://waabek.com */
  siteUrl: string
  supportEmail: string
}

const BRAND = {
  teal: '#12B5BE',
  green: '#8BE07A',
  deep: '#021A1D',
  deep2: '#06363B',
  ink: '#0B2427',
  text: '#3D5154',
  muted: '#6B8083',
  line: '#E2EBEB',
  page: '#EDF3F3',
  panel: '#F3F8F8',
  link: '#0B8F98',
}

const FONT_LTR = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif`
const FONT_RTL = `'IBM Plex Sans Arabic','Segoe UI',Tahoma,'Geeza Pro','Noto Sans Arabic',Arial,sans-serif`
const FONT_MONO = `'SFMono-Regular',Menlo,Consolas,'Liberation Mono','Courier New',monospace`

export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')
}

// Logos stored on the previous Cloudinary account are legacy defaults, not overrides.
const LEGACY_LOGO = /res\.cloudinary\.com\/dkl7ntpgw\//
const EMAIL_ADDR_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

/** Brand for emails from brand_settings (system_settings), env and defaults. */
export function resolveEmailBrand(brandSettings?: Record<string, unknown> | null): EmailBrand {
  const b = brandSettings || {}
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const site = appBaseUrl()
  // Only absolute https logos work in mail clients (no data: URLs, no relative paths).
  const custom = [str(b.logo_url), str(b.brand_logo)].find(u => /^https:\/\/[^\s"'<>]+$/i.test(u) && !LEGACY_LOGO.test(u))
  const publicSite = /^https:\/\//i.test(site) ? site : 'https://waabek.com'
  const support = [str(b.support_email), process.env.SUPPORT_EMAIL || ''].find(e => EMAIL_ADDR_RE.test(e)) || 'support@waabek.com'
  return {
    name: (str(b.app_name) || str(b.brand_name) || process.env.NEXT_PUBLIC_APP_NAME || 'WABEK').replace(/[\r\n]+/g, ' ').slice(0, 80),
    logoUrl: custom || `${publicSite}/brand/logo-mark.png`,
    siteUrl: site,
    supportEmail: support,
  }
}

/** The platform's own brand (Admin → Settings → Brand): one name for mails, broadcasts and Stripe products. */
export async function platformBrand(): Promise<EmailBrand> {
  const { getSetting, settingObject } = await import('./settings')
  return resolveEmailBrand(settingObject(await getSetting('brand_settings', null)))
}

const LAYOUT_TEXT: Record<EmailLang, { linkHint: string; needHelp: string; contactSupport: string; rights: string; automated: string; stop: string }> = {
  en: {
    linkHint: 'Button not working? Copy and paste this link into your browser:',
    needHelp: 'Need help?',
    contactSupport: 'Contact our support team',
    rights: 'All rights reserved.',
    automated: 'This is an automated message, please do not reply to it.',
    stop: 'Stop these emails',
  },
  ar: {
    linkHint: 'إذا لم يعمل الزر، فانسخ الرابط التالي والصقه في متصفحك:',
    needHelp: 'هل تحتاج إلى مساعدة؟',
    contactSupport: 'تواصل مع فريق الدعم',
    rights: 'جميع الحقوق محفوظة.',
    automated: 'هذه رسالة آلية، يُرجى عدم الرد عليها.',
    stop: 'إيقاف هذه الرسائل',
  },
  fr: {
    linkHint: 'Le bouton ne fonctionne pas ? Copiez et collez ce lien dans votre navigateur :',
    needHelp: 'Besoin d’aide ?',
    contactSupport: 'Contactez notre équipe d’assistance',
    rights: 'Tous droits réservés.',
    automated: 'Ce message est envoyé automatiquement, merci de ne pas y répondre.',
    stop: 'Ne plus recevoir ces e-mails',
  },
  tr: {
    linkHint: 'Düğme çalışmıyor mu? Bu bağlantıyı kopyalayıp tarayıcınıza yapıştırın:',
    needHelp: 'Yardıma mı ihtiyacınız var?',
    contactSupport: 'Destek ekibimizle iletişime geçin',
    rights: 'Tüm hakları saklıdır.',
    automated: 'Bu otomatik bir iletidir, lütfen yanıtlamayın.',
    stop: 'Bu e-postaları durdur',
  },
}

/** Only http(s) (and optionally mailto) links survive; everything else becomes ''. */
export function safeEmailUrl(u: unknown, allowMailto = false): string {
  const s = String(u ?? '').trim()
  if (/^https?:\/\/[^\s<>"'`]+$/i.test(s)) return s
  if (allowMailto && /^mailto:[^\s@<>"'`]+@[^\s<>"'`]+$/i.test(s)) return s
  return ''
}

interface Dir { rtl: boolean; dir: 'rtl' | 'ltr'; align: 'right' | 'left'; start: 'right' | 'left'; font: string }
export function emailDir(lang: EmailLang): Dir {
  const rtl = lang === 'ar'
  return { rtl, dir: rtl ? 'rtl' : 'ltr', align: rtl ? 'right' : 'left', start: rtl ? 'right' : 'left', font: rtl ? FONT_RTL : FONT_LTR }
}

/* ── Body blocks (used by the template renderer; inputs are trusted HTML) ── */

export function emailParagraph(inner: string, lang: EmailLang): string {
  const d = emailDir(lang)
  return `<p class="em-text" style="margin:0 0 18px;font-family:${d.font};font-size:16px;line-height:1.7;color:${BRAND.text};text-align:${d.align}">${inner}</p>`
}

/** Large, spaced one-time code. Always LTR so digits are never reordered. `code` is plain text. */
export function emailCodeBox(code: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 24px;border-collapse:separate"><tr>
<td align="center" class="em-codebox" bgcolor="#EFFAF9" style="background-color:#EFFAF9;border:1px dashed #7CCFD4;border-radius:14px;padding:22px 12px">
<div dir="ltr" class="em-ink em-code" style="font-family:${FONT_MONO};font-size:36px;line-height:1.1;font-weight:700;letter-spacing:10px;padding-left:10px;color:${BRAND.deep};mso-line-height-rule:exactly">${escapeHtml(code)}</div>
</td></tr></table>`
}

/** Soft panel with a brand accent on the start side. */
export function emailPanel(inner: string, lang: EmailLang): string {
  const d = emailDir(lang)
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 22px"><tr>
<td class="em-panel em-text" bgcolor="${BRAND.panel}" style="background-color:${BRAND.panel};border-${d.start}:4px solid ${BRAND.teal};border-radius:${d.rtl ? '10px 0 0 10px' : '0 10px 10px 0'};padding:16px 20px;font-family:${d.font};font-size:15px;line-height:1.7;color:${BRAND.text};text-align:${d.align}">${inner}</td>
</tr></table>`
}

export function emailList(items: string[], lang: EmailLang): string {
  const d = emailDir(lang)
  const rows = items.map(it => `<tr>
<td width="22" valign="top" style="width:22px;padding:0 0 10px;font-family:${d.font};font-size:16px;line-height:1.7;color:${BRAND.teal};font-weight:700">&#8226;</td>
<td class="em-text" valign="top" style="padding:0 0 10px;font-family:${d.font};font-size:16px;line-height:1.7;color:${BRAND.text};text-align:${d.align}">${it}</td>
</tr>`).join('')
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" dir="${d.dir}" style="margin:0 0 14px">${rows}</table>`
}

/** Inline link; `url` must already be validated with safeEmailUrl. */
export function emailLink(url: string, labelHtml: string): string {
  return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener" style="color:${BRAND.link};text-decoration:underline;word-break:break-word">${labelHtml}</a>`
}

export function emailStrong(inner: string): string {
  return `<strong class="em-ink" style="color:${BRAND.ink};font-weight:700">${inner}</strong>`
}

/** Bulletproof CTA: the cell carries the colour (Outlook), the link carries the padding. */
export function emailButton(label: string, url: string, lang: EmailLang): string {
  const d = emailDir(lang)
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:10px auto 6px"><tr>
<td align="center" bgcolor="${BRAND.teal}" style="border-radius:12px;background-color:${BRAND.teal};background-image:linear-gradient(135deg,${BRAND.teal} 0%,${BRAND.green} 100%);mso-padding-alt:15px 36px">
<a href="${escapeHtml(url)}" target="_blank" rel="noopener" style="display:inline-block;padding:15px 36px;font-family:${d.font};font-size:16px;line-height:1.2;font-weight:700;color:${BRAND.deep};text-decoration:none;border-radius:12px;mso-padding-alt:0">${escapeHtml(label)}</a>
</td></tr></table>`
}

export interface EmailLayoutInput {
  lang: EmailLang
  brand: EmailBrand
  /** <title> of the document (usually the subject). */
  title?: string
  /** Hidden inbox preview text (plain). */
  preheader?: string
  /** Plain text; escaped here. */
  heading?: string
  /** Trusted HTML on the dark brand colour, under the logo. */
  heroHtml?: string
  /** Trusted HTML built from the blocks above. */
  bodyHtml: string
  button?: { label: string; url: string } | null
  /** Personal link that ends these emails; shown in the footer. */
  stopUrl?: string
}

export function emailLayout(input: EmailLayoutInput): string {
  const { lang, brand } = input
  const d = emailDir(lang)
  const tx = LAYOUT_TEXT[lang]
  const name = escapeHtml(brand.name)
  const logo = escapeHtml(brand.logoUrl)
  const site = safeEmailUrl(brand.siteUrl)
  const siteHost = site ? escapeHtml(site.replace(/^https?:\/\//, '').replace(/\/.*$/, '')) : ''
  const support = escapeHtml(brand.supportEmail)
  const year = new Date().getFullYear()
  const stop = safeEmailUrl(input.stopUrl)
  const btnUrl = input.button ? safeEmailUrl(input.button.url) : ''
  const button = input.button && btnUrl && input.button.label
    ? `${emailButton(input.button.label, btnUrl, lang)}
<p class="em-muted" style="margin:22px 0 0;font-family:${d.font};font-size:13px;line-height:1.6;color:${BRAND.muted};text-align:${d.align}">${escapeHtml(tx.linkHint)}<br>
<a href="${escapeHtml(btnUrl)}" target="_blank" rel="noopener" dir="ltr" style="color:${BRAND.link};text-decoration:underline;word-break:break-all">${escapeHtml(btnUrl)}</a></p>`
    : ''
  const heading = input.heading
    ? `<h1 class="em-ink" style="margin:0 0 22px;font-family:${d.font};font-size:26px;line-height:1.3;font-weight:700;color:${BRAND.deep};text-align:${d.align}">${escapeHtml(input.heading)}</h1>`
    : ''
  const pre = input.preheader ? escapeHtml(input.preheader.slice(0, 140)) : ''
  const arabicFont = d.rtl ? '<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&amp;display=swap" rel="stylesheet">' : ''
  const logoGap = d.rtl ? 'padding-left:12px' : 'padding-right:12px'

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${d.dir}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(input.title || brand.name)}</title>
${arabicFont}
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript>
<style>body,table,td,p,a,h1,div,span{font-family:${d.rtl ? 'Tahoma' : "'Segoe UI'"},Arial,sans-serif !important}</style><![endif]-->
<style>
body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
table,td{mso-table-lspace:0pt;mso-table-rspace:0pt;border-collapse:collapse}
img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
@media screen and (max-width:640px){
  .em-container{width:100%!important;max-width:100%!important}
  .em-px{padding-left:24px!important;padding-right:24px!important}
  .em-code{font-size:28px!important;letter-spacing:6px!important;padding-left:6px!important}
  .em-outer{padding:16px 8px!important}
}
@media (prefers-color-scheme:dark){
  .em-bg{background-color:#0A1415!important}
  .em-card{background-color:#102022!important}
  .em-ink{color:#EAF5F4!important}
  .em-text{color:#C2D4D3!important}
  .em-muted{color:#8EA6A5!important}
  .em-panel{background-color:#16302F!important}
  .em-codebox{background-color:#0D2B2D!important;border-color:#2B6E72!important}
  .em-line{border-color:#1E3637!important}
}
[data-ogsc] .em-ink{color:#EAF5F4!important}
[data-ogsc] .em-text{color:#C2D4D3!important}
[data-ogsb] .em-card{background-color:#102022!important}
[data-ogsb] .em-bg{background-color:#0A1415!important}
</style>
</head>
<body class="em-bg" dir="${d.dir}" style="margin:0;padding:0;width:100%;background-color:${BRAND.page};-webkit-font-smoothing:antialiased">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${pre}${'&#847;&zwnj;&nbsp;'.repeat(30)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-bg" bgcolor="${BRAND.page}" style="background-color:${BRAND.page}">
<tr><td align="center" class="em-outer" style="padding:36px 12px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td><![endif]-->
<table role="presentation" class="em-container" width="600" cellpadding="0" cellspacing="0" border="0" dir="${d.dir}" style="width:600px;max-width:600px;margin:0 auto">

<tr><td align="center" bgcolor="${BRAND.deep}" class="em-px" style="background-color:${BRAND.deep};background-image:linear-gradient(135deg,${BRAND.deep} 0%,${BRAND.deep2} 100%);border-radius:18px 18px 0 0;padding:26px 40px">
<a href="${escapeHtml(site || '#')}" target="_blank" rel="noopener" style="text-decoration:none">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" dir="${d.dir}"><tr>
<td valign="middle" style="${logoGap}"><img src="${logo}" width="40" height="40" alt="${name}" style="display:block;width:40px;height:40px;border:0;border-radius:10px"></td>
<td valign="middle" style="font-family:${FONT_LTR};font-size:21px;line-height:1;font-weight:800;letter-spacing:0.6px;color:#FFFFFF">${name}</td>
</tr></table>
</a>${input.heroHtml ? `\n${input.heroHtml}` : ''}
</td></tr>

<tr><td height="4" bgcolor="${BRAND.teal}" style="height:4px;line-height:4px;font-size:0;background-color:${BRAND.teal};background-image:linear-gradient(90deg,${BRAND.teal} 0%,${BRAND.green} 100%)">&nbsp;</td></tr>

<tr><td class="em-card em-px" bgcolor="#FFFFFF" style="background-color:#FFFFFF;padding:40px 44px 34px;text-align:${d.align}" dir="${d.dir}">
${heading}
${input.bodyHtml}
${button}
</td></tr>

<tr><td class="em-card em-px em-line" bgcolor="#FFFFFF" style="background-color:#FFFFFF;border-top:1px solid ${BRAND.line};border-radius:0 0 18px 18px;padding:20px 44px 26px;text-align:${d.align}" dir="${d.dir}">
<p class="em-muted" style="margin:0;font-family:${d.font};font-size:14px;line-height:1.6;color:${BRAND.muted}">${escapeHtml(tx.needHelp)} <a href="mailto:${support}" style="color:${BRAND.link};font-weight:600;text-decoration:none">${escapeHtml(tx.contactSupport)}</a> &middot; <a href="mailto:${support}" dir="ltr" style="color:${BRAND.link};text-decoration:none">${support}</a></p>
</td></tr>

<tr><td align="center" style="padding:24px 24px 4px">
<p class="em-muted" style="margin:0 0 6px;font-family:${FONT_LTR};font-size:13px;line-height:1.6;font-weight:700;color:${BRAND.muted}"><span class="em-ink" style="color:${BRAND.ink}">${name}</span>${siteHost ? ` &nbsp;&middot;&nbsp; <a href="${escapeHtml(site)}" target="_blank" rel="noopener" style="color:${BRAND.link};text-decoration:none;font-weight:600">${siteHost}</a>` : ''}</p>
<p class="em-muted" dir="${d.dir}" style="margin:0;font-family:${d.font};font-size:12px;line-height:1.6;color:${BRAND.muted}">${escapeHtml(tx.automated)}<br><span dir="ltr">&copy; ${year} ${name}</span> &middot; ${escapeHtml(tx.rights)}${stop ? `<br><a href="${escapeHtml(stop)}" target="_blank" rel="noopener" style="color:${BRAND.link};text-decoration:underline">${escapeHtml(tx.stop)}</a>` : ''}</p>
</td></tr>

</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`
}

/** Plain-text footer matching the HTML layout. */
export function emailTextFooter(lang: EmailLang, brand: EmailBrand, stopUrl?: string): string {
  const tx = LAYOUT_TEXT[lang]
  return `--\n${tx.needHelp} ${tx.contactSupport}: ${brand.supportEmail}\n${brand.name} · ${brand.siteUrl}\n© ${new Date().getFullYear()} ${brand.name}. ${tx.rights}${stopUrl ? `\n${tx.stop}: ${stopUrl}` : ''}`
}

/* ── Backwards-compatible helpers ─────────────────────────────────────────────
 * New code should use renderEmail() from lib/email-templates.ts (admin-editable
 * copy, per language, plain-text part). These keep older call sites working. */

/**
 * Wraps trusted `content` HTML in the branded layout.
 * `rawBrandColor` is accepted for compatibility; the layout uses the brand palette.
 */
export function emailTemplate(content: string, rawBrandName = 'WABEK', rawBrandColor = '#12B5BE', lang: EmailLang = 'en'): string {
  void rawBrandColor
  const brand = resolveEmailBrand({ app_name: rawBrandName })
  const d = emailDir(lang)
  return emailLayout({ lang, brand, title: brand.name, bodyHtml: `<div class="em-text" style="font-family:${d.font};font-size:16px;line-height:1.7;color:${BRAND.text};text-align:${d.align}">${content}</div>` })
}

export function passwordResetEmail(rawName: string, rawResetUrl: string, brandName = 'WABEK', _brandColor?: string): string {
  return renderEmailSync('password_reset', 'en', { name: rawName, url: rawResetUrl, brand: brandName }).html
}

export function otpEmail(rawName: string, rawCode: string, brandName = 'WABEK', _brandColor?: string): string {
  return renderEmailSync('verification_code', 'en', { name: rawName, code: rawCode, brand: brandName, expires_in: '10 minutes' }).html
}

export function teamInviteEmail(rawInviterName: string, rawTeamName: string, rawInviteUrl: string, rawBrandName = 'WABEK', _brandColor?: string): string {
  return renderEmailSync('team_invite', 'en', { inviter: rawInviterName, team: rawTeamName, url: rawInviteUrl, brand: rawBrandName, expires_in: '7 days' }).html
}

export function welcomeEmail(rawName: string, rawLoginUrl: string, rawBrandName = 'WABEK', _brandColor?: string): string {
  return renderEmailSync('welcome', 'en', { name: rawName, url: rawLoginUrl, brand: rawBrandName }).html
}

