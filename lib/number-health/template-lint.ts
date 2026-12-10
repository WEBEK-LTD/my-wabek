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
}

export type LintCode =
  | 'name_format' | 'name_length' | 'body_empty' | 'body_length' | 'header_length' | 'footer_length'
  | 'var_at_start' | 'var_at_end' | 'var_sequence' | 'var_mixed' | 'var_adjacent' | 'var_density'
  | 'missing_sample' | 'sample_format' | 'header_vars' | 'header_emoji' | 'footer_vars'
  | 'promo_in_utility' | 'auth_custom_text' | 'url_shortener' | 'too_many_buttons' | 'button_text_length'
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

  if (!trimmed) add('body_empty', 'error', 'body')
  if (body.length > 1024) add('body_length', 'error', 'body', String(body.length))
  if (/\n{3,}/.test(body)) add('newlines', 'warning', 'body')

  const vars = templateVariables(body)
  if (vars.length) {
    if (/^\{\{[^{}]+\}\}/.test(trimmed)) add('var_at_start', 'error', 'body')
    if (/\{\{[^{}]+\}\}[\s.!?…،。]*$/.test(trimmed)) add('var_at_end', 'error', 'body')
    const numeric = vars.filter(v => /^\d+$/.test(v))
    if (numeric.length && numeric.length !== vars.length) add('var_mixed', 'error', 'body')
    else if (numeric.length) {
      const uniq = Array.from(new Set(numeric.map(Number))).sort((a, b) => a - b)
      if (uniq.some((n, i) => n !== i + 1)) add('var_sequence', 'error', 'body')
    } else if (vars.some(v => !/^[a-z_][a-z0-9_]*$/.test(v))) add('var_mixed', 'error', 'body')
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
    if (templateVariables(header).length > 1) add('header_vars', 'error', 'header')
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
  if (t.category === 'AUTHENTICATION' && trimmed && !/^\{\{1\}\}/.test(trimmed)) add('auth_custom_text', 'warning', 'category')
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
  const comps: unknown[] = []
  const vars = templateVariables(t.body)
  const named = vars.length > 0 && !/^\d+$/.test(vars[0])
  const samples = t.samples || {}
  if (t.header) {
    const hv = templateVariables(t.header)
    comps.push({ type: 'HEADER', format: 'TEXT', text: t.header, ...(hv.length ? (named
      ? { example: { header_text_named_params: [{ param_name: hv[0], example: samples[hv[0]] || hv[0] }] } }
      : { example: { header_text: [samples[hv[0]] || hv[0]] } }) : {}) })
  }
  const uniq = Array.from(new Set(vars))
  comps.push({
    type: 'BODY', text: t.body,
    ...(uniq.length ? (named
      ? { example: { body_text_named_params: uniq.map(v => ({ param_name: v, example: samples[v] || v })) } }
      : { example: { body_text: [uniq.sort((a, b) => Number(a) - Number(b)).map(v => samples[v] || v)] } }) : {}),
  })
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
