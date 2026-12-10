// Contract templates — {{variable}} placeholders (pure, browser-safe).

const VAR_RE = /\{\{\s*([\p{L}\p{N}_.-]{1,60})\s*\}\}/gu

/** Distinct variable names used by a template body, in order of first use. */
export function templateVariables(body: string): string[] {
  const out: string[] = []
  for (const m of (body || '').matchAll(VAR_RE)) if (!out.includes(m[1])) out.push(m[1])
  return out
}

/** Fill placeholders; unknown/empty variables stay visible as "{{name}}" unless `blank` is set. */
export function renderTemplate(body: string, vars: Record<string, unknown>, opts: { blank?: string } = {}): string {
  return (body || '').replace(VAR_RE, (whole, name: string) => {
    const v = vars[name]
    if (v === undefined || v === null || String(v).trim() === '') return opts.blank ?? whole
    return String(v).slice(0, 2000)
  })
}

/** Variables still missing a value. */
export function missingVariables(body: string, vars: Record<string, unknown>): string[] {
  return templateVariables(body).filter(n => vars[n] === undefined || vars[n] === null || String(vars[n]).trim() === '')
}

/** Built-in variables filled from the contact / account when the contract is created. */
export const AUTO_VARIABLES = ['contact_name', 'contact_phone', 'contact_email', 'company_name', 'date'] as const
