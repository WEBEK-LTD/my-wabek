/**
 * Site-wide default title/description per language (= the homepage defaults)
 * and the title template. Small on purpose: the public config (browser) needs
 * it; the per-page table lib/seo/page-meta.ts stays on the server.
 */
import type { SeoLang } from './config'

export interface PageMetaText { title: string; description: string }
export type PageMeta = Record<SeoLang, PageMetaText>

export const HOME_META: PageMeta = {
    en: {
      title: 'WABEK: WhatsApp CRM for Sales, Commerce and Support',
      description: 'WABEK is a WhatsApp CRM with a shared team inbox, campaigns, deals, orders, support tickets, bookings, AI and automation, on the web and mobile. Start free.',
    },
    ar: {
      title: 'WABEK | نظام CRM واتساب للمبيعات والتجارة والدعم',
      description: 'WABEK نظام CRM واتساب للأعمال: صندوق وارد مشترك للفريق، حملات، صفقات، طلبات، تذاكر دعم، حجوزات، ذكاء اصطناعي وأتمتة، على الويب والجوال. ابدأ مجانًا.',
    },
    fr: {
      title: 'WABEK : CRM WhatsApp pour la vente et le service client',
      description: 'WABEK est un CRM WhatsApp : boîte de réception d’équipe, campagnes, affaires, commandes, tickets, rendez-vous, IA et automatisation, sur web et mobile.',
    },
    tr: {
      title: 'WABEK: Satış, e-ticaret ve destek için WhatsApp CRM',
      description: 'WABEK; ekip gelen kutusu, kampanyalar, fırsatlar, siparişler, destek talepleri, randevular, yapay zekâ ve otomasyon sunan WhatsApp CRM’i. Ücretsiz başlayın.',
    },
  }

/** Site-wide fallbacks (pages without their own text) and the defaults written by the SQL file. */
export const SITE_DEFAULTS: PageMeta = HOME_META

/** Title template for pages that pass only a page name (blog posts). */
export const DEFAULT_TITLE_TEMPLATE = '%page% | %site%'
