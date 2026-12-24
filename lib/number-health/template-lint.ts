// Template linter: predicts the usual Meta rejection reasons before a
// template is submitted. Pure (browser + server). Issue codes are translated
// in the UI (locales/dashboard/number-health/assistant.ts → lint_<code>).

export type TemplateCategory = 'MARKETING' | 'UTILITY' | 'AUTHENTICATION'

export interface TemplateButton { type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER'; text: string; url?: string; phone_number?: string; example?: string }

export interface TemplateDraft {
  name: string
  category: TemplateCategory
  language: string
  header?: string | null
  body: string
  footer?: string | null
  buttons?: TemplateButton[]
  /** Example value per body variable, in order ({{1}} → samples[0]) or by name. */
  samples?: Record<string, string>
  /** AUTHENTICATION: Meta writes the text; these are the only choices. `expires` in minutes, null = not mentioned. */
  auth?: { security: boolean; expires: number | null }
}

export const DEFAULT_AUTH = { security: true, expires: 10 as number | null }

export type LintCode =
  | 'name_format' | 'name_length' | 'body_empty' | 'body_length' | 'header_length' | 'footer_length'
  | 'var_at_start' | 'var_at_end' | 'var_sequence' | 'named_vars' | 'var_adjacent' | 'var_density'
  | 'missing_sample' | 'sample_format' | 'header_vars' | 'header_emoji' | 'footer_vars'
  | 'promo_in_utility' | 'auth_expiry' | 'url_shortener' | 'too_many_buttons' | 'button_text_length'
  | 'button_url_invalid' | 'newlines' | 'language'

export interface LintIssue { code: LintCode; severity: 'error' | 'warning'; field: 'name' | 'header' | 'body' | 'footer' | 'buttons' | 'samples' | 'category' | 'language'; detail?: string }

const VAR_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g
export function templateVariables(text: string): string[] {
  const out: string[] = []
  let m: RegExpExecArray | null
  const re = new RegExp(VAR_RE.source, 'g')
  while ((m = re.exec(text || ''))) out.push(m[1])
  return out
}

/** Anything in double braces, also what Meta does not know as a variable ({{Customer name}}). */
const BRACES_RE = /\{\{\s*([^{}]*?)\s*\}\}/g
const inBraces = (text: string): string[] => Array.from(String(text || '').matchAll(BRACES_RE), m => m[1])

/** Turns names such as {{customer_name}} into {{1}}, {{2}} … in the order they appear; the examples move along. */
export function numberVariables<T extends Pick<TemplateDraft, 'header' | 'body' | 'samples'>>(t: T): T {
  const order = Array.from(new Set(inBraces(t.body)))
  const headerVars = inBraces(t.header || '')
  const samples: Record<string, string> = {}
  order.forEach((v, i) => { if (t.samples?.[v]) samples[String(i + 1)] = t.samples[v] })
  // The header counts for itself: its only variable is {{1}}.
  if (headerVars[0] && !samples['1'] && t.samples?.[headerVars[0]]) samples['1'] = t.samples[headerVars[0]]
  return {
    ...t, samples,
    body: String(t.body || '').replace(BRACES_RE, (_m, v: string) => `{{${order.indexOf(v) + 1}}}`),
    header: t.header && t.header.replace(BRACES_RE, '{{1}}'),
  }
}

/** Words that make Meta treat a template as MARKETING (en, ar, fr, tr). */
export const PROMO_WORDS = [
  'offer', 'discount', 'sale', '% off', 'free', 'deal', 'promo', 'coupon', 'limited time', 'buy now', 'shop now', 'save ', 'special price', 'exclusive',
  'عرض', 'خصم', 'تخفيض', 'تخفيضات', 'مجان', 'كوبون', 'حصري', 'اشتر', 'تسوق',
  'réduction', 'offre', 'soldes', 'gratuit', 'promotion', 'code promo', 'achetez',
  'indirim', 'kampanya', 'fırsat', 'ücretsiz', 'kupon', 'satın al', 'özel fiyat',
]
const SHORTENERS = /\b(bit\.ly|tinyurl\.com|goo\.gl|t\.co|ow\.ly|is\.gd|cutt\.ly|rebrand\.ly|shorturl\.at|tiny\.cc)\b/i
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/u
const LANG_RE = /^[a-z]{2,3}(_[A-Z]{2})?$/

export function findPromoWords(text: string): string[] {
  const s = ` ${String(text || '').toLowerCase()} `
  return PROMO_WORDS.filter(w => s.includes(w.toLowerCase()))
}

export function lintTemplate(t: TemplateDraft): LintIssue[] {
  const issues: LintIssue[] = []
  const add = (code: LintCode, severity: LintIssue['severity'], field: LintIssue['field'], detail?: string) => issues.push({ code, severity, field, ...(detail ? { detail } : {}) })
  const body = String(t.body || '')
  const trimmed = body.trim()

  if (!/^[a-z0-9_]+$/.test(t.name || '')) add('name_format', 'error', 'name')
  else if (t.name.length > 512) add('name_length', 'error', 'name')
  if (!LANG_RE.test(t.language || '')) add('language', 'error', 'language')

  if (t.category === 'AUTHENTICATION') {
    // Nothing else of the draft is sent.
    const n = t.auth?.expires
    if (n !== null && n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= 90)) add('auth_expiry', 'error', 'body')
    return issues
  }

  if (!trimmed) add('body_empty', 'error', 'body')
  if (body.length > 1024) add('body_length', 'error', 'body', String(body.length))
  if (/\n{3,}/.test(body)) add('newlines', 'warning', 'body')

  // Meta takes names only for templates created in another format: numbers work everywhere, also in campaigns.
  const named = [...inBraces(t.header || ''), ...inBraces(body)].filter(v => !/^\d+$/.test(v))
  if (named.length) add('named_vars', 'error', 'body', `{{${named[0]}}}`)

  const vars = templateVariables(body)
  if (vars.length) {
    if (/^\{\{[^{}]+\}\}/.test(trimmed)) add('var_at_start', 'error', 'body')
    if (/\{\{[^{}]+\}\}[\s.!?…،。]*$/.test(trimmed)) add('var_at_end', 'error', 'body')
    if (!named.length) {
      const uniq = Array.from(new Set(vars.map(Number))).sort((a, b) => a - b)
      if (uniq.some((n, i) => n !== i + 1)) add('var_sequence', 'error', 'body')
    }
    if (/\}\}\s*\{\{/.test(body)) add('var_adjacent', 'error', 'body')
    const words = trimmed.replace(new RegExp(VAR_RE.source, 'g'), ' ').split(/\s+/).filter(Boolean).length
    if (words < vars.length * 2 + 1) add('var_density', 'warning', 'body')
    const samples = t.samples || {}
    for (const v of Array.from(new Set(vars))) {
      const s = samples[v]
      if (!s || !String(s).trim()) add('missing_sample', 'error', 'samples', v)
      else if (/[\n\t]| {4,}/.test(s)) add('sample_format', 'error', 'samples', v)
    }
  }

  const header = String(t.header || '')
  if (header) {
    if (header.length > 60) add('header_length', 'error', 'header')
    const hv = templateVariables(header)
    if (hv.length > 1) add('header_vars', 'error', 'header')
    else if (hv[0] && !named.length) {
      if (hv[0] !== '1') add('var_sequence', 'error', 'header')
      else if (!vars.includes('1') && !String(t.samples?.['1'] || '').trim()) add('missing_sample', 'error', 'samples', '1')
    }
    if (EMOJI.test(header) || /\n/.test(header)) add('header_emoji', 'error', 'header')
  }
  const footer = String(t.footer || '')
  if (footer) {
    if (footer.length > 60) add('footer_length', 'error', 'footer')
    if (templateVariables(footer).length) add('footer_vars', 'error', 'footer')
  }

  const buttons = t.buttons || []
  if (buttons.length > 10) add('too_many_buttons', 'error', 'buttons')
  for (const b of buttons) {
    if (!b.text || b.text.length > 25) add('button_text_length', 'error', 'buttons', b.text)
    if (b.type === 'URL' && !/^https:\/\/[^\s]+$/.test(b.url || '')) add('button_url_invalid', 'error', 'buttons', b.url)
  }

  const allText = [header, body, footer, ...buttons.map(b => b.url || '')].join(' ')
  if (SHORTENERS.test(allText)) add('url_shortener', 'warning', 'body')
  if (t.category === 'UTILITY') {
    const promo = findPromoWords([header, body, footer].join(' '))
    if (promo.length) add('promo_in_utility', 'warning', 'category', promo.slice(0, 5).join(', '))
  }
  return issues
}

/** 0–100: how likely Meta approves as-is (errors weigh much more than warnings). */
export function approvalScore(issues: LintIssue[]): number {
  const e = issues.filter(i => i.severity === 'error').length
  const w = issues.length - e
  return Math.max(0, Math.min(100, 100 - e * 35 - w * 12))
}

/** Graph API `components` for POST /{waba-id}/message_templates. */
export function toMetaComponents(t: TemplateDraft): unknown[] {
  if (t.category === 'AUTHENTICATION') {
    // Meta writes the text in every language and refuses any other; a button copies the code.
    const auth = t.auth || DEFAULT_AUTH
    return [
      { type: 'BODY', add_security_recommendation: auth.security },
      ...(auth.expires ? [{ type: 'FOOTER', code_expiration_minutes: auth.expires }] : []),
      { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] },
    ]
  }
  const comps: unknown[] = []
  const samples = t.samples || {}
  if (t.header) {
    const hv = templateVariables(t.header)
    comps.push({ type: 'HEADER', format: 'TEXT', text: t.header, ...(hv.length ? { example: { header_text: [samples[hv[0]] || hv[0]] } } : {}) })
  }
  const uniq = Array.from(new Set(templateVariables(t.body))).sort((a, b) => Number(a) - Number(b))
  comps.push({ type: 'BODY', text: t.body, ...(uniq.length ? { example: { body_text: [uniq.map(v => samples[v] || v)] } } : {}) })
  if (t.footer) comps.push({ type: 'FOOTER', text: t.footer })
  if (t.buttons?.length) {
    comps.push({
      type: 'BUTTONS',
      buttons: t.buttons.map(b => b.type === 'URL'
        ? { type: 'URL', text: b.text, url: b.url, ...(b.url && /\{\{1\}\}/.test(b.url) ? { example: [b.example || b.url.replace('{{1}}', 'example')] } : {}) }
        : b.type === 'PHONE_NUMBER' ? { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone_number }
        : { type: 'QUICK_REPLY', text: b.text }),
    })
  }
  return comps
}
