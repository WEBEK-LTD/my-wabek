// Real currency codes (ISO 4217), for fields where any currency may be used.
// The runtime knows the list; an old browser without it accepts three letters.
let known: Set<string> | null | undefined

function list(): Set<string> | null {
  if (known === undefined) {
    try {
      known = new Set((Intl as unknown as { supportedValuesOf(key: 'currency'): string[] }).supportedValuesOf('currency'))
    } catch { known = null }
  }
  return known
}

export const isCurrencyCode = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Z]{3}$/.test(v) && (list()?.has(v) ?? true)
