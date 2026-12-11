// Product recommendation from a customer photo (#92) — the matching part.
// Pure (no server imports): the vision model's description of the picture is
// compared with the catalog by weighted term overlap (name, category,
// attributes, description, SKU). The database has no pgvector, so there are
// no embeddings; this is transparent — every match lists why it matched.

export interface PhotoAttributes {
  is_product: boolean
  description: string
  category: string | null
  colors: string[]
  material: string | null
  brand: string | null
  /** Words / model numbers printed on the item. */
  text_seen: string[]
  keywords: string[]
}

export interface MatchProduct {
  id: string
  name: string
  description?: string | null
  category?: string | null
  sku?: string | null
  attributes?: Record<string, unknown> | null
  is_active?: boolean
  in_stock?: boolean
}

export type MatchReason = 'category' | 'name' | 'color' | 'material' | 'brand' | 'text' | 'keyword'
export interface ProductMatch { product_id: string; score: number; reasons: MatchReason[]; terms: string[] }

const ARABIC_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g

/** Lower-case, strip Arabic diacritics / tatweel, unify alef / ya / ta marbuta / Turkish dotless i. */
export function normalizeText(s: string): string {
  return String(s || '')
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(ARABIC_DIACRITICS, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ı/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const STOP = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'with', 'for', 'in', 'on', 'to', 'by', 'is', 'it', 'this', 'that', 'new', 'item', 'product', 'photo', 'image', 'picture',
  'de', 'la', 'le', 'les', 'des', 'du', 'et', 'un', 'une', 'avec', 'pour', 'en',
  've', 'ile', 'bir', 'bu', 'için', 'icin',
  'في', 'من', 'على', 'مع', 'و', 'ال', 'هذا', 'هذه', 'منتج', 'صوره',
])

export function tokens(s: string | null | undefined): string[] {
  if (!s) return []
  return normalizeText(s).split(' ').map(t => (t.length > 3 && t.startsWith('ال') ? t.slice(2) : t)).filter(t => t.length >= 2 && !STOP.has(t))
}

/** Exact = 1; same stem (one starts with the other, both ≥ 4 letters) = 0.7. */
function termHit(term: string, set: Set<string>): number {
  if (set.has(term)) return 1
  if (term.length >= 4) {
    for (const w of Array.from(set)) {
      if (w.length >= 4 && (w.startsWith(term) || term.startsWith(w))) return 0.7
    }
  }
  return 0
}

function attrText(a: Record<string, unknown> | null | undefined): string {
  if (!a || typeof a !== 'object') return ''
  return Object.entries(a).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? '' : String(v ?? '')}`).join(' ')
}

/**
 * Score 0–100 per product = Σ weight × hit of each query term / Σ weights.
 * Weights: category 3, brand 3, printed text 3, colours 2, material 2,
 * keywords 1. A term counts where it matches best: name or SKU (full),
 * category / attributes (0.9), description (0.6). Out-of-stock products are
 * kept but lose 20 %; inactive products are skipped. Best first.
 */
export function matchProducts(attrs: PhotoAttributes, products: MatchProduct[], opts: { limit?: number; minScore?: number } = {}): ProductMatch[] {
  const query: Array<{ term: string; w: number; reason: MatchReason }> = []
  const seen = new Set<string>()
  const push = (list: string[], w: number, reason: MatchReason) => {
    for (const term of list) { if (!seen.has(term)) { seen.add(term); query.push({ term, w, reason }) } }
  }
  push(tokens(attrs.brand), 3, 'brand')
  push(attrs.text_seen.flatMap(tokens), 3, 'text')
  push(tokens(attrs.category), 3, 'category')
  push(attrs.colors.flatMap(tokens), 2, 'color')
  push(tokens(attrs.material), 2, 'material')
  push(attrs.keywords.flatMap(tokens), 1, 'keyword')
  push(tokens(attrs.description).slice(0, 25), 0.5, 'keyword')
  const totalW = query.reduce((s, q) => s + q.w, 0)
  if (!totalW) return []

  const out: ProductMatch[] = []
  for (const p of products) {
    if (p.is_active === false) continue
    const nameSet = new Set([...tokens(p.name), ...tokens(p.sku)])
    const catSet = new Set([...tokens(p.category), ...tokens(attrText(p.attributes))])
    const descSet = new Set(tokens(p.description))
    let got = 0
    const reasons = new Set<MatchReason>()
    const terms: string[] = []
    for (const q of query) {
      const hit = Math.max(termHit(q.term, nameSet), termHit(q.term, catSet) * 0.9, termHit(q.term, descSet) * 0.6)
      if (hit > 0) {
        got += q.w * hit
        reasons.add(q.reason === 'keyword' && termHit(q.term, nameSet) > 0 ? 'name' : q.reason)
        if (terms.length < 8) terms.push(q.term)
      }
    }
    if (!got) continue
    let score = (got / totalW) * 100
    // A category match on its own is a strong signal: floor it at 30.
    if (reasons.has('category')) score = Math.max(score, 30)
    if (p.in_stock === false) score *= 0.8
    out.push({ product_id: p.id, score: Math.round(Math.min(100, score)), reasons: Array.from(reasons), terms })
  }
  const min = opts.minScore ?? 1
  return out.filter(m => m.score >= min).sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 5)
}

/** Parse the vision model's JSON answer (tolerates code fences and extra prose). Null when unusable. */
export function parsePhotoJson(raw: string): PhotoAttributes | null {
  if (!raw) return null
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(raw.slice(start, end + 1)) } catch { return null }
  if (!o || typeof o !== 'object') return null
  const s = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
  const list = (v: unknown, n = 12) => (Array.isArray(v) ? v.map(x => s(x, 60)).filter((x): x is string => !!x).slice(0, n) : [])
  return {
    is_product: o.is_product !== false,
    description: s(o.description, 600) || '',
    category: s(o.category, 80),
    colors: list(o.colors, 6),
    material: s(o.material, 60),
    brand: s(o.brand, 60),
    text_seen: list(o.text_seen, 8),
    keywords: list(o.keywords, 15),
  }
}
