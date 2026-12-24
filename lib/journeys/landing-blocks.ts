// Landing pages & link-in-bio (#115) — block model, sanitising and industry
// templates (pure; browser + server).
//
// Testimonials never hold free text: the block stores ids of the account's own
// review_requests (rated 4–5 with a comment), resolved on the server.

import { stableJson } from '../stable-json'
import { fieldKeys, isLatinName, slugKey } from '../crm-objects/core'

export const BLOCK_TYPES = ['profile', 'hero', 'text', 'image', 'products', 'booking', 'form', 'whatsapp', 'testimonials', 'links', 'social'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]

export const SOCIAL_NETWORKS = ['instagram', 'facebook', 'tiktok', 'x', 'youtube', 'linkedin', 'snapchat', 'telegram', 'website'] as const
export const FORM_FIELD_TYPES = ['text', 'email', 'tel', 'textarea', 'select'] as const
export const CTA_TARGETS = ['whatsapp', 'form', 'booking', 'url'] as const

export interface FormField { key: string; label: string; type: (typeof FORM_FIELD_TYPES)[number]; required: boolean; options?: string[] }

export interface Block {
  id: string
  type: BlockType
  [k: string]: unknown
}

export interface PageTheme { color: string; background: 'light' | 'dark' | 'tint'; radius: 'soft' | 'round' | 'square'; button: 'solid' | 'outline' }
export interface PageSeo { title: string; description: string; image_url: string; noindex: boolean }

export const DEFAULT_THEME: PageTheme = { color: '#12B5BE', background: 'light', radius: 'soft', button: 'solid' }
export const DEFAULT_SEO: PageSeo = { title: '', description: '', image_url: '', noindex: false }

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/
/** Slugs that would be confusing or clash with app routes. */
export const RESERVED_SLUGS = new Set(['admin', 'api', 'app', 'dashboard', 'login', 'signup', 'auth', 'docs', 'help', 'support', 'pricing', 'billing', 'status', 'blog', 'legal', 'terms', 'privacy', 'waabek', 'wabek', 'www', 'mail', 'static', 'assets', 'new', 'edit', 'preview'])

const FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/
const HEX = /^#[0-9a-fA-F]{6}$/
const s = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
/** A link as visitors get it: https only; "www.shop.com" becomes "https://www.shop.com". '' = not usable. */
export function pageLink(v: unknown): string {
  let u = s(v, 2000)
  if (/^[^\s<>"'/:?#@]+\.[^\s<>"'/:?#@.]{2,}(?:[/?#][^\s<>"']*)?$/.test(u)) u = `https://${u}`
  return /^https:\/\/[^\s<>"'/]+[^\s<>"']*$/i.test(u) ? u : ''
}
/** In a draft a link that is not finished stays as typed; visitors never get it. */
const url = (v: unknown, draft?: boolean) => pageLink(v) || (draft ? s(v, 2000) : '')
const ids = (v: unknown, max: number) => (Array.isArray(v) ? Array.from(new Set(v.map(x => s(x, 40)).filter(x => /^[0-9a-f-]{36}$/i.test(x)))).slice(0, max) : [])

export function sanitizeTheme(raw: unknown): PageTheme {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    color: HEX.test(String(r.color)) ? String(r.color) : DEFAULT_THEME.color,
    background: r.background === 'dark' || r.background === 'tint' ? r.background : 'light',
    radius: r.radius === 'round' || r.radius === 'square' ? r.radius : 'soft',
    button: r.button === 'outline' ? 'outline' : 'solid',
  }
}

export function sanitizeSeo(raw: unknown, draft?: boolean): PageSeo {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return { title: s(r.title, 70), description: s(r.description, 170), image_url: url(r.image_url, draft), noindex: r.noindex === true }
}

/** The page's name as SEO title is no title of its own: it follows a new name. */
export const ownSeoTitle = (seo: { title?: unknown } | null | undefined, pageTitle: string) => { const x = s(seo?.title, 70); return x === s(pageTitle, 70) ? '' : x }

function cleanFields(v: unknown): FormField[] {
  const list = Array.isArray(v) ? v : []
  const out: FormField[] = []
  for (const x of list.slice(0, 12)) {
    const o = (x || {}) as Record<string, unknown>
    const key = s(o.key, 40).toLowerCase()
    if (!FIELD_KEY.test(key) || out.some(f => f.key === key)) continue
    const type = (FORM_FIELD_TYPES as readonly string[]).includes(String(o.type)) ? (o.type as FormField['type']) : 'text'
    out.push({
      key, label: s(o.label, 80) || key, type, required: o.required === true || key === 'phone',
      ...(type === 'select' ? { options: (Array.isArray(o.options) ? o.options : []).map(x => s(x, 60)).filter(Boolean).slice(0, 20) } : {}),
    })
  }
  // Every form collects the WhatsApp number (that is how the lead is reached).
  if (!out.some(f => f.key === 'phone')) out.unshift({ key: 'phone', label: 'WhatsApp', type: 'tel', required: true })
  return out
}

export function sanitizeBlock(raw: unknown, draft?: boolean): Block | null {
  const o = (raw || {}) as Record<string, unknown>
  const id = s(o.id, 40)
  const type = String(o.type) as BlockType
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !(BLOCK_TYPES as readonly string[]).includes(type)) return null
  switch (type) {
    case 'profile': return { id, type, name: s(o.name, 80), bio: s(o.bio, 300), avatar_url: url(o.avatar_url, draft) }
    case 'hero': return {
      id, type, title: s(o.title, 120), subtitle: s(o.subtitle, 300), image_url: url(o.image_url, draft),
      cta_label: s(o.cta_label, 40), cta_target: (CTA_TARGETS as readonly string[]).includes(String(o.cta_target)) ? o.cta_target : 'whatsapp', cta_url: url(o.cta_url, draft),
    }
    case 'text': return { id, type, heading: s(o.heading, 120), body: s(o.body, 3000) }
    case 'image': return { id, type, image_url: url(o.image_url, draft), alt: s(o.alt, 160), link: url(o.link, draft) }
    case 'products': return { id, type, title: s(o.title, 120), product_ids: ids(o.product_ids, 12), button: o.button === 'link' ? 'link' : 'whatsapp' }
    case 'booking': return { id, type, title: s(o.title, 120), label: s(o.label, 40) }
    case 'form': return {
      id, type, title: s(o.title, 120), fields: cleanFields(o.fields), submit_label: s(o.submit_label, 40), success_message: s(o.success_message, 300),
      consent_text: s(o.consent_text, 300), country_code: s(o.country_code, 8).replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, 3), tag: s(o.tag, 60), create_deal: o.create_deal === true,
      pipeline_id: ids([o.pipeline_id], 1)[0] || '', stage_id: ids([o.stage_id], 1)[0] || '',
    }
    case 'whatsapp': return { id, type, label: s(o.label, 40), message: s(o.message, 500), number: s(o.number, 20).replace(/[^0-9]/g, '') }
    case 'testimonials': return { id, type, title: s(o.title, 120), review_ids: ids(o.review_ids, 12) }
    case 'links': return {
      id, type, items: (Array.isArray(o.items) ? o.items : []).slice(0, 20).map(x => {
        const it = (x || {}) as Record<string, unknown>
        return { id: s(it.id, 40) || Math.random().toString(36).slice(2, 10), label: s(it.label, 60), url: url(it.url, draft) }
      }).filter(it => draft || (it.label && it.url)),
    }
    case 'social': return {
      id, type, items: (Array.isArray(o.items) ? o.items : []).slice(0, 12).map(x => {
        const it = (x || {}) as Record<string, unknown>
        return { network: (SOCIAL_NETWORKS as readonly string[]).includes(String(it.network)) ? String(it.network) : 'website', url: url(it.url, draft) }
      }).filter(it => draft || it.url),
    }
  }
  return null
}

export type LinkProblem = 'https' | 'missing'
/** Links of a block that visitors would not get, by field ("cta_url", "items.2.url"). */
export function linkProblems(b: Block): Record<string, LinkProblem> {
  const out: Record<string, LinkProblem> = {}
  const look = (field: string, v: unknown, needed = false) => {
    if (!s(v, 2000)) { if (needed) out[field] = 'missing' } else if (!pageLink(v)) out[field] = 'https'
  }
  const items = (Array.isArray(b.items) ? b.items : []) as Array<Record<string, unknown>>
  switch (b.type) {
    case 'profile': look('avatar_url', b.avatar_url); break
    case 'hero': look('image_url', b.image_url); if (b.cta_target === 'url') look('cta_url', b.cta_url, !!s(b.cta_label, 40)); break
    case 'image': look('image_url', b.image_url); look('link', b.link); break
    case 'links': items.forEach((it, i) => { look(`items.${i}.url`, it.url, !!s(it.label, 60)); if (s(it.url, 2000) && !s(it.label, 60)) out[`items.${i}.label`] = 'missing' }); break
    case 'social': items.forEach((it, i) => look(`items.${i}.url`, it.url)); break
  }
  return out
}

/** `draft`: as the editor keeps it, with links that are not finished. */
export function sanitizeBlocks(raw: unknown, draft?: boolean): Block[] | null {
  if (!Array.isArray(raw) || raw.length > 40) return null
  const out: Block[] = []
  const seen = new Set<string>()
  for (const b of raw) {
    const c = sanitizeBlock(b, draft)
    if (!c || seen.has(c.id)) continue
    seen.add(c.id)
    out.push(c)
  }
  return out
}

export function slugify(v: string): string {
  return v.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

/** WhatsApp click-to-chat link. */
export function waLink(number: string, text?: string): string {
  const n = String(number || '').replace(/[^0-9]/g, '')
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`
}

// ── Industry templates ──────────────────────────────────────────────────────

export const PAGE_TEMPLATES = ['restaurant', 'salon', 'retail', 'real_estate', 'education', 'services', 'creator'] as const
export type PageTemplate = (typeof PAGE_TEMPLATES)[number]
type Lang = 'en' | 'ar' | 'fr' | 'tr'

const T: Record<Lang, Record<string, string>> = {
  en: {
    restaurant_title: 'Fresh food, delivered fast', restaurant_sub: 'Order on WhatsApp in seconds or book a table.', order_wa: 'Order on WhatsApp', menu: 'Our menu', book_table: 'Book a table',
    salon_title: 'Look and feel your best', salon_sub: 'Book your next appointment online — it takes a minute.', book_now: 'Book now', services: 'Our services',
    retail_title: 'New arrivals are here', retail_sub: 'Browse our picks and order straight from WhatsApp.', shop: 'Shop the collection',
    re_title: 'Find your next home', re_sub: 'Tell us what you are looking for and an agent will contact you on WhatsApp.', re_form: 'Get matching listings',
    edu_title: 'Learn something new this month', edu_sub: 'Courses with small groups and certified trainers.', edu_form: 'Reserve your seat',
    svc_title: 'Expert help when you need it', svc_sub: 'Tell us about your project and we will reply on WhatsApp today.', svc_form: 'Request a quote',
    creator_bio: 'Welcome to my page — all my links in one place.',
    about: 'About us', about_body: 'Tell visitors who you are, what you offer and why customers choose you.',
    reviews: 'What our customers say', chat: 'Chat with us on WhatsApp', send: 'Send', thanks: 'Thank you! We will contact you on WhatsApp shortly.',
    name: 'Name', email: 'Email', message: 'Message', budget: 'Budget', area: 'Area', course: 'Course', consent: 'I agree to be contacted on WhatsApp.',
    hello: 'Hello! I have a question.',
  },
  ar: {
    restaurant_title: 'طعام طازج يصلك بسرعة', restaurant_sub: 'اطلب عبر واتساب في ثوانٍ أو احجز طاولتك.', order_wa: 'اطلب عبر واتساب', menu: 'قائمتنا', book_table: 'احجز طاولة',
    salon_title: 'اعتنِ بنفسك كما تستحق', salon_sub: 'احجز موعدك القادم أونلاين خلال دقيقة.', book_now: 'احجز الآن', services: 'خدماتنا',
    retail_title: 'وصلت التشكيلة الجديدة', retail_sub: 'تصفّح اختياراتنا واطلب مباشرة عبر واتساب.', shop: 'تسوّق التشكيلة',
    re_title: 'اعثر على منزلك القادم', re_sub: 'أخبرنا بما تبحث عنه وسيتواصل معك أحد وكلائنا عبر واتساب.', re_form: 'احصل على عقارات مناسبة',
    edu_title: 'تعلّم شيئًا جديدًا هذا الشهر', edu_sub: 'دورات بمجموعات صغيرة ومدربين معتمدين.', edu_form: 'احجز مقعدك',
    svc_title: 'مساعدة خبيرة عند حاجتك', svc_sub: 'أخبرنا عن مشروعك وسنرد عليك عبر واتساب اليوم.', svc_form: 'اطلب عرض سعر',
    creator_bio: 'أهلاً بك في صفحتي — كل روابطي في مكان واحد.',
    about: 'من نحن', about_body: 'عرّف الزوار بنفسك وبما تقدمه ولماذا يختارك العملاء.',
    reviews: 'آراء عملائنا', chat: 'تواصل معنا عبر واتساب', send: 'إرسال', thanks: 'شكرًا لك! سنتواصل معك عبر واتساب قريبًا.',
    name: 'الاسم', email: 'البريد الإلكتروني', message: 'الرسالة', budget: 'الميزانية', area: 'المنطقة', course: 'الدورة', consent: 'أوافق على التواصل معي عبر واتساب.',
    hello: 'مرحبًا! لدي استفسار.',
  },
  fr: {
    restaurant_title: 'Des plats frais, livrés vite', restaurant_sub: 'Commandez sur WhatsApp en quelques secondes ou réservez une table.', order_wa: 'Commander sur WhatsApp', menu: 'Notre carte', book_table: 'Réserver une table',
    salon_title: 'Prenez soin de vous', salon_sub: 'Réservez votre prochain rendez-vous en ligne en une minute.', book_now: 'Réserver', services: 'Nos prestations',
    retail_title: 'Les nouveautés sont arrivées', retail_sub: 'Découvrez notre sélection et commandez sur WhatsApp.', shop: 'Voir la collection',
    re_title: 'Trouvez votre futur logement', re_sub: 'Dites-nous ce que vous cherchez, un agent vous contacte sur WhatsApp.', re_form: 'Recevoir des annonces',
    edu_title: 'Apprenez quelque chose de nouveau ce mois-ci', edu_sub: 'Petits groupes et formateurs certifiés.', edu_form: 'Réserver ma place',
    svc_title: 'Une aide experte quand vous en avez besoin', svc_sub: 'Parlez-nous de votre projet, réponse sur WhatsApp aujourd’hui.', svc_form: 'Demander un devis',
    creator_bio: 'Bienvenue — tous mes liens au même endroit.',
    about: 'À propos', about_body: 'Présentez-vous, ce que vous proposez et pourquoi vos clients vous choisissent.',
    reviews: 'Ce que disent nos clients', chat: 'Discutez avec nous sur WhatsApp', send: 'Envoyer', thanks: 'Merci ! Nous vous contactons très vite sur WhatsApp.',
    name: 'Nom', email: 'E-mail', message: 'Message', budget: 'Budget', area: 'Quartier', course: 'Formation', consent: 'J’accepte d’être contacté sur WhatsApp.',
    hello: 'Bonjour ! J’ai une question.',
  },
  tr: {
    restaurant_title: 'Taze yemek, hızlı teslimat', restaurant_sub: 'WhatsApp’tan saniyeler içinde sipariş verin ya da masa ayırtın.', order_wa: 'WhatsApp’tan sipariş', menu: 'Menümüz', book_table: 'Masa ayırt',
    salon_title: 'Kendinizi en iyi hissedin', salon_sub: 'Bir sonraki randevunuzu bir dakikada online alın.', book_now: 'Randevu al', services: 'Hizmetlerimiz',
    retail_title: 'Yeni ürünler geldi', retail_sub: 'Seçkimize göz atın ve doğrudan WhatsApp’tan sipariş verin.', shop: 'Koleksiyonu incele',
    re_title: 'Yeni evinizi bulun', re_sub: 'Ne aradığınızı söyleyin, danışmanımız WhatsApp’tan size ulaşsın.', re_form: 'Uygun ilanları al',
    edu_title: 'Bu ay yeni bir şey öğrenin', edu_sub: 'Küçük gruplar ve sertifikalı eğitmenler.', edu_form: 'Yerimi ayır',
    svc_title: 'İhtiyacınız olduğunda uzman desteği', svc_sub: 'Projenizi anlatın, bugün WhatsApp’tan dönelim.', svc_form: 'Teklif iste',
    creator_bio: 'Sayfama hoş geldiniz — tüm bağlantılarım tek yerde.',
    about: 'Hakkımızda', about_body: 'Kim olduğunuzu, ne sunduğunuzu ve müşterilerin sizi neden seçtiğini anlatın.',
    reviews: 'Müşterilerimiz ne diyor', chat: 'WhatsApp’tan bize yazın', send: 'Gönder', thanks: 'Teşekkürler! Kısa süre içinde WhatsApp’tan size ulaşacağız.',
    name: 'Ad', email: 'E-posta', message: 'Mesaj', budget: 'Bütçe', area: 'Bölge', course: 'Kurs', consent: 'WhatsApp üzerinden benimle iletişime geçilmesini kabul ediyorum.',
    hello: 'Merhaba! Bir sorum var.',
  },
}

let bid = 0
const nb = (type: BlockType, data: Record<string, unknown> = {}): Block => ({ id: `b${++bid}`, type, ...data })

/** Name field of a new form, in the page's language. */
export const nameLabel = (lang: string) => (T[lang as Lang] || T.en).name

export function templateBlocks(t: PageTemplate | 'blank', lang: string): { kind: 'landing' | 'bio'; blocks: Block[] } {
  bid = 0
  const L: Lang = (['en', 'ar', 'fr', 'tr'] as const).includes(lang as Lang) ? (lang as Lang) : 'en'
  const c = T[L]
  const form = (title: string, extra: FormField[] = []) => nb('form', {
    title, submit_label: c.send, success_message: c.thanks, consent_text: c.consent, tag: 'landing-lead', create_deal: false, pipeline_id: '', stage_id: '',
    fields: [{ key: 'name', label: c.name, type: 'text', required: true }, { key: 'phone', label: 'WhatsApp', type: 'tel', required: true }, ...extra],
  })
  const wa = nb('whatsapp', { label: c.chat, message: c.hello, number: '' })
  const reviews = nb('testimonials', { title: c.reviews, review_ids: [] })
  switch (t) {
    case 'restaurant': return { kind: 'landing', blocks: [
      nb('hero', { title: c.restaurant_title, subtitle: c.restaurant_sub, image_url: '', cta_label: c.order_wa, cta_target: 'whatsapp', cta_url: '' }),
      nb('products', { title: c.menu, product_ids: [], button: 'whatsapp' }), nb('booking', { title: c.book_table, label: c.book_table }), reviews, wa, nb('social', { items: [] }),
    ] }
    case 'salon': return { kind: 'landing', blocks: [
      nb('hero', { title: c.salon_title, subtitle: c.salon_sub, image_url: '', cta_label: c.book_now, cta_target: 'booking', cta_url: '' }),
      nb('text', { heading: c.services, body: c.about_body }), nb('booking', { title: c.book_now, label: c.book_now }), reviews, wa,
    ] }
    case 'retail': return { kind: 'landing', blocks: [
      nb('hero', { title: c.retail_title, subtitle: c.retail_sub, image_url: '', cta_label: c.shop, cta_target: 'whatsapp', cta_url: '' }),
      nb('products', { title: c.shop, product_ids: [], button: 'whatsapp' }), reviews, wa, nb('social', { items: [] }),
    ] }
    case 'real_estate': return { kind: 'landing', blocks: [
      nb('hero', { title: c.re_title, subtitle: c.re_sub, image_url: '', cta_label: c.re_form, cta_target: 'form', cta_url: '' }),
      form(c.re_form, [{ key: 'area', label: c.area, type: 'text', required: false }, { key: 'budget', label: c.budget, type: 'text', required: false }]), wa,
    ] }
    case 'education': return { kind: 'landing', blocks: [
      nb('hero', { title: c.edu_title, subtitle: c.edu_sub, image_url: '', cta_label: c.edu_form, cta_target: 'form', cta_url: '' }),
      nb('text', { heading: c.about, body: c.about_body }), form(c.edu_form, [{ key: 'course', label: c.course, type: 'text', required: false }]), reviews,
    ] }
    case 'services': return { kind: 'landing', blocks: [
      nb('hero', { title: c.svc_title, subtitle: c.svc_sub, image_url: '', cta_label: c.svc_form, cta_target: 'form', cta_url: '' }),
      nb('text', { heading: c.about, body: c.about_body }), form(c.svc_form, [{ key: 'message', label: c.message, type: 'textarea', required: false }]), reviews, wa,
    ] }
    case 'creator': return { kind: 'bio', blocks: [
      nb('profile', { name: '', bio: c.creator_bio, avatar_url: '' }), nb('links', { items: [] }), wa, nb('social', { items: [] }),
    ] }
  }
  return { kind: 'landing', blocks: [nb('hero', { title: '', subtitle: '', image_url: '', cta_label: c.chat, cta_target: 'whatsapp', cta_url: '' })] }
}

// ── Draft against the live page ──────────────────────────────────────────────

export interface PageContent { title: string; kind: string; language: string; theme: unknown; seo: unknown; blocks: unknown }

/** Visitors would see the same page (both as the server stores them). */
export function samePage(a: PageContent, b: PageContent): boolean {
  const of = (p: PageContent) => stableJson([String(p.title || '').trim(), p.kind, p.language, sanitizeTheme(p.theme), { ...sanitizeSeo(p.seo), title: ownSeoTitle(sanitizeSeo(p.seo), String(p.title || '')) }, sanitizeBlocks(p.blocks)])
  return of(a) === of(b)
}

// ── Keys of form fields ──────────────────────────────────────────────────────

/** A field the account knows: a custom field of its contacts, or one of another page's form. */
export interface KnownKey { key: string; label: string; page_id?: string }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/**
 * Where the answers to a form field are saved on the contact. Two questions
 * never share a key in the account; the same question ("City" on two pages)
 * does. `others` = keys of the form's other fields.
 */
export function formFieldKey(label: string, type: FormField['type'], others: string[], known: KnownKey[]): string {
  if (type === 'email' && !others.includes('email')) return 'email'
  const free = (k: string) => !others.includes(k) && k !== 'phone' && k !== 'email'
  const hit = known.find(f => FIELD_KEY.test(f.key) && free(f.key) && same(f.label, label))
  if (hit) return hit.key
  // A contact's field without a name of its own ("budget") is the field "Budget".
  const plain = known.find(f => f.label === f.key && free(f.key) && isLatinName(label) && f.key === slugKey(label, ''))
  if (plain) return plain.key
  const taken = new Set(known.map(f => f.key))
  for (const k of fieldKeys(label)) if (free(k) && !taken.has(k)) return k
  return 'field'
}
