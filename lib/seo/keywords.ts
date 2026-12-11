/**
 * Keyword map of the public site: for each page and language, the focus
 * keyword (first) and a few related searches the page really answers.
 * Natural phrases per language, never stuffed into hidden text or a
 * <meta name="keywords"> tag: they drive the focus keyword checks of the SEO
 * Doctor, the rank tracker defaults and the admin keyword table.
 *
 * Rule (tests/seo/page-meta.test.ts): the focus keyword appears in the page's
 * default title and description (lib/seo/page-meta.ts).
 */
import type { SeoLang } from './config'

export type KeywordMap = Record<string, Partial<Record<SeoLang, string[]>>>

export const KEYWORD_MAP: KeywordMap = {
  '/': {
    en: ['WhatsApp CRM', 'WhatsApp Business API platform', 'WhatsApp inbox for teams', 'WhatsApp CRM for small business', 'WhatsApp marketing'],
    ar: ['CRM واتساب', 'منصة واتساب للأعمال', 'صندوق وارد واتساب للفريق', 'نظام CRM واتساب للشركات الصغيرة', 'التسويق عبر واتساب'],
    fr: ['CRM WhatsApp', 'plateforme API WhatsApp Business', 'boîte de réception WhatsApp partagée', 'CRM WhatsApp pour PME', 'marketing WhatsApp'],
    tr: ['WhatsApp CRM', 'WhatsApp Business API platformu', 'ekipler için WhatsApp gelen kutusu', 'küçük işletmeler için WhatsApp CRM', 'WhatsApp pazarlama'],
  },
  '/features': {
    en: ['WhatsApp inbox', 'WhatsApp chatbot', 'WhatsApp order confirmation COD', 'WhatsApp team inbox', 'WhatsApp helpdesk'],
    ar: ['صندوق وارد واتساب', 'شات بوت واتساب', 'تأكيد الطلبات عبر واتساب', 'الدفع عند الاستلام واتساب', 'خدمة العملاء عبر واتساب'],
    fr: ['boîte WhatsApp', 'chatbot WhatsApp', 'confirmation de commande WhatsApp', 'paiement à la livraison WhatsApp', 'support client WhatsApp'],
    tr: ['WhatsApp gelen kutusu', 'WhatsApp chatbot', 'WhatsApp sipariş onayı', 'kapıda ödeme onayı WhatsApp', 'WhatsApp müşteri desteği'],
  },
  '/pricing': {
    en: ['WhatsApp CRM pricing', 'WhatsApp Business API pricing', 'WhatsApp CRM plans'],
    ar: ['باقات CRM واتساب', 'أسعار منصة واتساب للأعمال', 'سعر واتساب API'],
    fr: ['offres CRM WhatsApp', 'prix API WhatsApp Business', 'tarifs CRM WhatsApp'],
    tr: ['WhatsApp CRM paketleri', 'WhatsApp Business API fiyatları', 'WhatsApp CRM fiyatları'],
  },
  '/integrations': {
    en: ['WhatsApp integrations', 'WhatsApp WooCommerce integration', 'WhatsApp Cloud API', 'WhatsApp Zapier integration'],
    ar: ['تكاملات واتساب', 'ربط واتساب بالمتجر الإلكتروني', 'واتساب Cloud API', 'ربط واتساب مع ووكومرس'],
    fr: ['intégrations WhatsApp', 'intégration WhatsApp WooCommerce', 'API Cloud WhatsApp', 'WhatsApp Zapier'],
    tr: ['WhatsApp entegrasyonları', 'WhatsApp WooCommerce entegrasyonu', 'WhatsApp Cloud API', 'WhatsApp Zapier entegrasyonu'],
  },
  '/migrate': {
    en: ['migrate your CRM', 'CRM data migration', 'switch to a WhatsApp CRM'],
    ar: ['انقل بيانات CRM', 'نقل بيانات العملاء إلى CRM جديد', 'الانتقال إلى CRM واتساب'],
    fr: ['migrez votre CRM', 'migration de données CRM', 'passer à un CRM WhatsApp'],
    tr: ['CRM taşıma', 'CRM veri taşıma', 'WhatsApp CRM’e geçiş'],
  },
  '/about': {
    en: ['WhatsApp-first CRM', 'WEBEK LTD'],
    ar: ['WEBEK LTD', 'شركة WABEK'],
    fr: ['CRM WhatsApp', 'WEBEK LTD'],
    tr: ['WhatsApp CRM', 'WEBEK LTD'],
  },
  '/support': {
    en: ['WABEK support', 'WhatsApp CRM help'],
    ar: ['دعم WABEK', 'مساعدة واتساب للأعمال'],
    fr: ['support WABEK', 'aide CRM WhatsApp'],
    tr: ['WABEK destek', 'WhatsApp CRM yardım'],
  },
  '/affiliates': {
    en: ['affiliate program', 'WhatsApp CRM affiliate program', 'SaaS referral commission'],
    ar: ['برنامج شركاء', 'برنامج تسويق بالعمولة', 'عمولة الإحالة'],
    fr: ['programme d’affiliation', 'affiliation SaaS', 'commission de parrainage'],
    tr: ['ortaklık programı', 'satış ortaklığı programı', 'referans komisyonu'],
  },
  '/academy': {
    en: ['WhatsApp CRM courses', 'WABEK Academy', 'WhatsApp Business training'],
    ar: ['أكاديمية WABEK', 'دورات واتساب للأعمال', 'شهادة CRM واتساب'],
    fr: ['cours CRM WhatsApp', 'Académie WABEK', 'formation WhatsApp Business'],
    tr: ['WhatsApp CRM kursları', 'WABEK Akademi', 'WhatsApp Business eğitimi'],
  },
  '/blog': {
    en: ['WhatsApp marketing', 'WhatsApp Business API guide', 'WhatsApp chatbot guide'],
    ar: ['التسويق عبر واتساب', 'دليل واتساب للأعمال API', 'شات بوت واتساب'],
    fr: ['marketing WhatsApp', 'guide API WhatsApp Business', 'chatbot WhatsApp'],
    tr: ['WhatsApp pazarlama', 'WhatsApp Business API rehberi', 'WhatsApp chatbot rehberi'],
  },
  '/status': {
    en: ['system status', 'WABEK status'],
    ar: ['حالة أنظمة WABEK', 'حالة الخدمة'],
    fr: ['statut des services', 'statut WABEK'],
    tr: ['sistem durumu', 'WABEK durum'],
  },
}

/** Focus keyword of a page in a language (null for pages without one, e.g. legal pages). */
export function focusKeyword(path: string, lang: SeoLang): string | null {
  return KEYWORD_MAP[path]?.[lang]?.[0] || null
}

/** Folds case, apostrophes, Arabic diacritics/letter variants and spacing for keyword matching. */
export function foldText(s: string, lang?: string): string {
  let out = (s || '').normalize('NFKC')
  try { out = out.toLocaleLowerCase(lang === 'tr' ? 'tr' : lang === 'fr' ? 'fr' : 'en') } catch { out = out.toLowerCase() }
  return out
    .replace(/[ً-ٰٟـ]/g, '') // tashkeel + tatweel
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[’‘`´]/g, "'")
    .replace(/[-–—_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** True when `keyword` appears in `text` (folded comparison). */
export function containsKeyword(text: string, keyword: string, lang?: string): boolean {
  const k = foldText(keyword, lang)
  return !!k && foldText(text, lang).includes(k)
}

/** Rows for the admin rank tracker: one per page, language and keyword. */
export interface TrackedKeywordRow { kw: string; target: string; lang: SeoLang; tracked: boolean; focus?: boolean }
export function trackedKeywordDefaults(): TrackedKeywordRow[] {
  const rows: TrackedKeywordRow[] = []
  for (const [target, byLang] of Object.entries(KEYWORD_MAP)) {
    for (const [lang, kws] of Object.entries(byLang) as [SeoLang, string[]][]) {
      kws.forEach((kw, i) => rows.push({ kw, target, lang, tracked: true, ...(i === 0 ? { focus: true } : {}) }))
    }
  }
  return rows
}

/** Old defaults of the admin tracker (campaign-only product copy), replaced by the map above. */
export const STALE_TRACKED_KEYWORDS = [
  'WhatsApp automation platform', 'WhatsApp chatbot builder', 'WhatsApp bulk messaging',
  'WhatsApp automation pricing', 'WordPress WhatsApp plugin', 'WHMCS WhatsApp notifications',
]

/** Defaults that shipped with the old campaign-only product copy. */
export const STALE_DEFAULTS = {
  site_title: ['WABEK | WhatsApp Business Automation Platform', 'WABEK — WhatsApp Business Automation Platform'],
  site_description: [
    'Send bulk campaigns, build AI chatbots, manage a shared team inbox, and automate WhatsApp messages. Integrates with Wix, WordPress, WHMCS and more.',
  ],
  focus_kw: ['WhatsApp automation, WhatsApp business platform, WhatsApp chatbot'],
}
/** New site-wide focus keywords (English list kept in seo_settings.focus_kw). */
export const NEW_FOCUS_KW = 'WhatsApp CRM, WhatsApp Business API platform, WhatsApp inbox for teams, WhatsApp chatbot, WhatsApp marketing'

