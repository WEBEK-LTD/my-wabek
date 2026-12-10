// Placeholder rendering for growth messages — pure (no imports; unit-tested).
// Placeholders: {{name}}, {{points}}, {{code}}… Unknown placeholders are
// removed, and lines left empty by an empty placeholder are dropped.

export function renderTemplate(text: string, vars: Record<string, string | number | null | undefined>): string {
  const out = String(text || '').replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_m, k: string) => {
    const v = vars[k.toLowerCase()]
    return v === null || v === undefined ? '' : String(v)
  })
  return out
    .split('\n')
    .filter((line, i, all) => !(line.trim() === '' && (i === 0 || all[i - 1].trim() === '')))
    .join('\n')
    .replace(/[ \t]+$/gm, '')
    .trim()
}

/** First name for greetings ("Sara Ali" → "Sara"). */
export function firstName(name: unknown): string {
  if (typeof name !== 'string') return ''
  return name.trim().split(/\s+/)[0]?.slice(0, 40) || ''
}

export function isArabicText(s: unknown): boolean {
  return typeof s === 'string' && /[؀-ۿ]/.test(s)
}
