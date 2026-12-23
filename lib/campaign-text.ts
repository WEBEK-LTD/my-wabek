// Rules for campaign texts shared by the wizard and the sender (no server imports).

const PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g

/**
 * The {{placeholders}} that nothing fills in: not the contact's name or phone
 * and not one of `known` (contact variables). They would go out blank, so a
 * campaign with one of them must not start.
 */
export function openPlaceholders(texts: Array<string | null | undefined>, known: Iterable<string> = []): string[] {
  const filled = new Set(['name', 'phone', ...Array.from(known, k => k.toLowerCase())])
  const open = texts.flatMap(t => Array.from(String(t || '').matchAll(PLACEHOLDER), m => m[1])).filter(k => !filled.has(k.toLowerCase()))
  return Array.from(new Set(open))
}

/** Template values left empty, named by their placeholder: the parameter name, or the position (1, 2 …). */
export const emptyTemplateValues = (values: string[], names?: string[] | null): string[] =>
  values.flatMap((v, i) => (v.trim() ? [] : [names?.[i] || String(i + 1)]))

/**
 * The parameters of a template body that can carry a campaign's own text
 * ({{offer_details}}, optionally {{customer_name}}), in body order. null for a
 * template with other blanks: it would replace the text instead of carrying it.
 */
export function freeTextParams(body: string): string[] | null {
  const names = Array.from(new Set(Array.from(String(body || '').matchAll(PLACEHOLDER), m => m[1])))
  return names.includes('offer_details') && names.every(n => n === 'offer_details' || n === 'customer_name') ? names : null
}

const CUSTOMER_WORD: Record<string, string> = { ar: 'عميلنا العزيز', fr: 'cher client', tr: 'değerli müşterimiz' }
/** How a template in this language addresses a contact without a name. */
export const customerWord = (language?: string | null): string => CUSTOMER_WORD[String(language || '').slice(0, 2).toLowerCase()] || 'Customer'

/** Components of a template in this language: a nameless contact's "Customer" becomes the word of that language. */
export function withCustomerWord<T>(components: T[], language: string): T[] {
  const word = customerWord(language)
  if (word === 'Customer') return components
  type Part = { parameters?: { parameter_name?: string; text?: string }[] }
  return components.map(c => ((c as Part)?.parameters
    ? { ...c, parameters: (c as Part).parameters!.map(p => (p?.parameter_name === 'customer_name' && p.text === 'Customer' ? { ...p, text: word } : p)) } : c))
}
