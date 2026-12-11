/**
 * Structural check of JSON-LD blocks against the properties search engines
 * require for each schema.org type the site uses (pure).
 */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const has = (o: Obj, k: string) => o[k] !== undefined && o[k] !== null && o[k] !== '' && !(Array.isArray(o[k]) && (o[k] as unknown[]).length === 0)
const typesOf = (o: Obj): string[] => (Array.isArray(o['@type']) ? (o['@type'] as unknown[]).map(String) : o['@type'] ? [String(o['@type'])] : [])

/** Required properties per type. */
export const REQUIRED: Record<string, string[]> = {
  Organization: ['name', 'url', 'logo'],
  WebSite: ['name', 'url'],
  SoftwareApplication: ['name', 'applicationCategory', 'operatingSystem'],
  MobileApplication: ['name', 'operatingSystem', 'offers'],
  WebApplication: ['name', 'applicationCategory'],
  FAQPage: ['mainEntity'],
  BreadcrumbList: ['itemListElement'],
  BlogPosting: ['headline', 'author', 'publisher'],
  Article: ['headline', 'author', 'publisher'],
  TechArticle: ['headline', 'author', 'publisher'],
  Offer: ['price', 'priceCurrency'],
  ContactPoint: ['contactType'],
}

const NESTED_NAME_ONLY = ['Organization', 'WebSite', 'SoftwareApplication', 'MobileApplication', 'WebApplication']

/** Types the site must never publish without real, verifiable data. */
export const FORBIDDEN_TYPES = ['AggregateRating', 'Review']

function checkNode(o: Obj, problems: string[], depth = 0) {
  if (depth > 6) return
  for (const t of typesOf(o)) {
    if (FORBIDDEN_TYPES.includes(t)) problems.push(`${t}: not allowed (ratings and reviews must be real and verifiable)`)
    // Nested references (publisher, author…) only need a name; top-level nodes need every property.
    const required = depth > 0 && NESTED_NAME_ONLY.includes(t) ? ['name'] : REQUIRED[t] || []
    for (const k of required) if (!has(o, k)) problems.push(`${t}: missing ${k}`)
    if (t === 'FAQPage' && Array.isArray(o.mainEntity)) {
      (o.mainEntity as unknown[]).forEach((q, i) => {
        if (!isObj(q) || !has(q, 'name')) problems.push(`FAQPage: question ${i + 1} has no text`)
        else if (!isObj(q.acceptedAnswer) || !has(q.acceptedAnswer as Obj, 'text')) problems.push(`FAQPage: question ${i + 1} has no answer`)
      })
    }
    if (t === 'BreadcrumbList' && Array.isArray(o.itemListElement)) {
      (o.itemListElement as unknown[]).forEach((it, i, all) => {
        if (!isObj(it) || !has(it, 'position') || !has(it, 'name')) problems.push(`BreadcrumbList: item ${i + 1} needs position and name`)
        else if (i < all.length - 1 && !has(it, 'item')) problems.push(`BreadcrumbList: item ${i + 1} has no URL`)
      })
    }
    if ((t === 'BlogPosting' || t === 'Article' || t === 'TechArticle') && typeof o.headline === 'string' && o.headline.length > 110) {
      problems.push(`${t}: headline longer than 110 characters`)
    }
    if (t === 'Offer' && has(o, 'price') && !Number.isFinite(Number(o.price))) problems.push('Offer: price is not a number')
    if (t === 'Organization' && typeof o.logo === 'string' && !/^https?:\/\//.test(o.logo)) problems.push('Organization: logo must be an absolute URL')
  }
  if ('aggregateRating' in o) problems.push('aggregateRating: not allowed (ratings must be real and verifiable)')
  if ('review' in o) problems.push('review: not allowed (reviews must be real and verifiable)')
  for (const [k, v] of Object.entries(o)) {
    if (k === '@context' || k === 'aggregateRating' || k === 'review') continue
    if (isObj(v)) checkNode(v, problems, depth + 1)
    else if (Array.isArray(v)) for (const x of v) if (isObj(x)) checkNode(x, problems, depth + 1)
  }
}

export interface JsonLdReport { types: string[]; problems: string[] }

/** Types found and problems in one parsed JSON-LD value (object, array or @graph). */
export function validateJsonLd(value: unknown): JsonLdReport {
  const items: unknown[] = Array.isArray(value) ? value : isObj(value) && Array.isArray(value['@graph']) ? value['@graph'] as unknown[] : [value]
  const types: string[] = []
  const problems: string[] = []
  for (const it of items) {
    if (!isObj(it)) { problems.push('JSON-LD block is not an object'); continue }
    const ts = typesOf(it)
    if (!ts.length) problems.push('JSON-LD block has no @type')
    types.push(...ts)
    if (!it['@context'] && !(isObj(value) && value['@context'])) problems.push(`${ts[0] || 'Block'}: missing @context`)
    checkNode(it, problems)
  }
  return { types, problems }
}
