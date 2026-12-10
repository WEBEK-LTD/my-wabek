// WhatsApp texts the connectors send to a store's customers (order updates,
// COD confirmation, abandoned cart, shipment tracking). Pure data + rendering,
// shared by the server and the dashboard (template editor).
//
// Placeholders are `{{name}}`. Per connection, `settings.notify[key]`
// switches a message on/off (missing = default below) and
// `settings.templates[key]` holds a custom text.
//
// NOTE: non-English strings here are WhatsApp message templates sent to
// recipients (allowed in lib/** by scripts/i18n-audit.mjs), not UI strings.

export type MsgLang = 'en' | 'ar' | 'fr' | 'tr'
export const MSG_LANGS: MsgLang[] = ['ar', 'en', 'fr', 'tr']

export type NotifyKey =
  | 'order_created' | 'cod_confirm' | 'order_shipped' | 'order_delivered' | 'order_cancelled'
  | 'abandoned_cart' | 'shipment_update'

export interface NotifyDef {
  key: NotifyKey
  /** Store connectors, carriers, or both. */
  scope: 'store' | 'shipping'
  defaultOn: boolean
  placeholders: string[]
  defaults: Record<MsgLang, string>
}

export const NOTIFY_DEFS: NotifyDef[] = [
  {
    key: 'order_created', scope: 'store', defaultOn: true,
    placeholders: ['customer_name', 'order_number', 'total', 'store_name', 'order_url'],
    defaults: {
      en: 'Hi {{customer_name}} 👋\nThank you for your order {{order_number}} at {{store_name}}.\nTotal: {{total}}\nWe will let you know as soon as it ships.\n{{order_url}}',
      ar: 'مرحباً {{customer_name}} 👋\nشكراً لطلبك {{order_number}} من {{store_name}}.\nالإجمالي: {{total}}\nسنبلغك فور شحن طلبك.\n{{order_url}}',
      fr: 'Bonjour {{customer_name}} 👋\nMerci pour votre commande {{order_number}} chez {{store_name}}.\nTotal : {{total}}\nNous vous préviendrons dès son expédition.\n{{order_url}}',
      tr: 'Merhaba {{customer_name}} 👋\n{{store_name}} mağazasındaki {{order_number}} numaralı siparişiniz için teşekkürler.\nToplam: {{total}}\nKargoya verildiğinde size haber vereceğiz.\n{{order_url}}',
    },
  },
  {
    key: 'cod_confirm', scope: 'store', defaultOn: true,
    placeholders: ['customer_name', 'order_number', 'total', 'store_name', 'confirm_url'],
    defaults: {
      en: 'Hi {{customer_name}},\nYou placed order {{order_number}} at {{store_name}} with cash on delivery ({{total}}).\nPlease confirm or cancel it here so we can ship it:\n{{confirm_url}}',
      ar: 'مرحباً {{customer_name}}،\nطلبك {{order_number}} من {{store_name}} بالدفع عند الاستلام ({{total}}).\nفضلاً أكّد الطلب أو ألغِه من هنا لنبدأ الشحن:\n{{confirm_url}}',
      fr: 'Bonjour {{customer_name}},\nVous avez passé la commande {{order_number}} chez {{store_name}} en paiement à la livraison ({{total}}).\nMerci de la confirmer ou de l’annuler ici :\n{{confirm_url}}',
      tr: 'Merhaba {{customer_name}},\n{{store_name}} mağazasından {{order_number}} numaralı kapıda ödemeli sipariş verdiniz ({{total}}).\nKargoya verebilmemiz için lütfen buradan onaylayın veya iptal edin:\n{{confirm_url}}',
    },
  },
  {
    key: 'order_shipped', scope: 'store', defaultOn: true,
    placeholders: ['customer_name', 'order_number', 'carrier', 'tracking_number', 'tracking_url', 'store_name'],
    defaults: {
      en: 'Good news {{customer_name}} 🚚\nYour order {{order_number}} has shipped{{carrier_text}}.\nTracking number: {{tracking_number}}\nTrack it: {{tracking_url}}',
      ar: 'أخبار سارة {{customer_name}} 🚚\nتم شحن طلبك {{order_number}}{{carrier_text}}.\nرقم التتبع: {{tracking_number}}\nتتبّع شحنتك: {{tracking_url}}',
      fr: 'Bonne nouvelle {{customer_name}} 🚚\nVotre commande {{order_number}} a été expédiée{{carrier_text}}.\nNuméro de suivi : {{tracking_number}}\nSuivre : {{tracking_url}}',
      tr: 'Güzel haber {{customer_name}} 🚚\n{{order_number}} numaralı siparişiniz kargoya verildi{{carrier_text}}.\nTakip numarası: {{tracking_number}}\nTakip edin: {{tracking_url}}',
    },
  },
  {
    key: 'order_delivered', scope: 'store', defaultOn: true,
    placeholders: ['customer_name', 'order_number', 'store_name'],
    defaults: {
      en: 'Hi {{customer_name}}, your order {{order_number}} has been delivered ✅\nThank you for shopping with {{store_name}}!',
      ar: 'مرحباً {{customer_name}}، تم توصيل طلبك {{order_number}} ✅\nشكراً لتسوقك من {{store_name}}!',
      fr: 'Bonjour {{customer_name}}, votre commande {{order_number}} a été livrée ✅\nMerci d’avoir choisi {{store_name}} !',
      tr: 'Merhaba {{customer_name}}, {{order_number}} numaralı siparişiniz teslim edildi ✅\n{{store_name}} mağazasını tercih ettiğiniz için teşekkürler!',
    },
  },
  {
    key: 'order_cancelled', scope: 'store', defaultOn: true,
    placeholders: ['customer_name', 'order_number', 'store_name'],
    defaults: {
      en: 'Hi {{customer_name}}, your order {{order_number}} at {{store_name}} has been cancelled. Reply here if you have any questions.',
      ar: 'مرحباً {{customer_name}}، تم إلغاء طلبك {{order_number}} من {{store_name}}. راسلنا هنا إن كان لديك أي استفسار.',
      fr: 'Bonjour {{customer_name}}, votre commande {{order_number}} chez {{store_name}} a été annulée. Répondez ici pour toute question.',
      tr: 'Merhaba {{customer_name}}, {{store_name}} mağazasındaki {{order_number}} numaralı siparişiniz iptal edildi. Sorularınız için buradan yazabilirsiniz.',
    },
  },
  {
    key: 'abandoned_cart', scope: 'store', defaultOn: true,
    placeholders: ['customer_name', 'total', 'store_name', 'checkout_url'],
    defaults: {
      en: 'Hi {{customer_name}} 🛒\nYou left items in your cart at {{store_name}} ({{total}}).\nComplete your order here:\n{{checkout_url}}',
      ar: 'مرحباً {{customer_name}} 🛒\nتركت منتجات في سلتك لدى {{store_name}} ({{total}}).\nأكمل طلبك من هنا:\n{{checkout_url}}',
      fr: 'Bonjour {{customer_name}} 🛒\nVous avez laissé des articles dans votre panier chez {{store_name}} ({{total}}).\nFinalisez votre commande ici :\n{{checkout_url}}',
      tr: 'Merhaba {{customer_name}} 🛒\n{{store_name}} sepetinizde ürünler kaldı ({{total}}).\nSiparişinizi buradan tamamlayın:\n{{checkout_url}}',
    },
  },
  {
    key: 'shipment_update', scope: 'shipping', defaultOn: true,
    placeholders: ['customer_name', 'order_number', 'status', 'carrier', 'tracking_number', 'tracking_url'],
    defaults: {
      en: 'Hi {{customer_name}}, update on your shipment {{tracking_number}} ({{carrier}}): {{status}}.\nTrack it: {{tracking_url}}',
      ar: 'مرحباً {{customer_name}}، تحديث على شحنتك {{tracking_number}} ({{carrier}}): {{status}}.\nتتبّع شحنتك: {{tracking_url}}',
      fr: 'Bonjour {{customer_name}}, mise à jour de votre colis {{tracking_number}} ({{carrier}}) : {{status}}.\nSuivre : {{tracking_url}}',
      tr: 'Merhaba {{customer_name}}, {{tracking_number}} numaralı gönderinizle ilgili güncelleme ({{carrier}}): {{status}}.\nTakip edin: {{tracking_url}}',
    },
  },
]

/** Shipment stage names inserted as {{status}}. */
export const SHIPMENT_STATUS_TEXT: Record<string, Record<MsgLang, string>> = {
  created:          { en: 'shipment created', ar: 'تم إنشاء الشحنة', fr: 'colis créé', tr: 'gönderi oluşturuldu' },
  picked_up:        { en: 'picked up by the courier', ar: 'استلمها المندوب', fr: 'pris en charge par le transporteur', tr: 'kurye tarafından teslim alındı' },
  in_transit:       { en: 'on its way', ar: 'في الطريق إليك', fr: 'en cours d’acheminement', tr: 'yolda' },
  out_for_delivery: { en: 'out for delivery today', ar: 'خرجت للتوصيل اليوم', fr: 'en cours de livraison aujourd’hui', tr: 'bugün dağıtımda' },
  delivered:        { en: 'delivered', ar: 'تم التوصيل', fr: 'livré', tr: 'teslim edildi' },
  failed_attempt:   { en: 'delivery attempt failed — the courier will contact you', ar: 'تعذّر التوصيل — سيتواصل معك المندوب', fr: 'tentative de livraison échouée — le livreur vous contactera', tr: 'teslimat denemesi başarısız — kurye sizinle iletişime geçecek' },
  returned:         { en: 'returned to sender', ar: 'أُعيدت إلى المرسل', fr: 'retourné à l’expéditeur', tr: 'göndericiye iade edildi' },
  cancelled:        { en: 'cancelled', ar: 'أُلغيت', fr: 'annulé', tr: 'iptal edildi' },
}

/** Shipment stages that trigger a WhatsApp update (others are only logged). */
export const NOTIFY_SHIPMENT_STAGES = ['picked_up', 'out_for_delivery', 'delivered', 'failed_attempt', 'returned']

export const DEFAULT_CUSTOMER: Record<MsgLang, string> = { en: 'there', ar: 'عميلنا العزيز', fr: 'cher client', tr: 'değerli müşterimiz' }

export function getNotifyDef(key: string): NotifyDef | undefined {
  return NOTIFY_DEFS.find(d => d.key === key)
}

export function isNotifyOn(settings: Record<string, any> | null | undefined, key: NotifyKey): boolean { // eslint-disable-line @typescript-eslint/no-explicit-any
  const v = settings?.notify?.[key]
  if (typeof v === 'boolean') return v
  return getNotifyDef(key)?.defaultOn ?? false
}

/** `{{x}}` → vars.x. Lines left with only a label and an empty value are dropped. */
export function renderMessage(text: string, vars: Record<string, string>): string {
  const lines = text.split('\n').map(line => {
    const used = Array.from(line.matchAll(/\{\{(\w+)\}\}/g)).map(m => m[1])
    const out = line.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '')
    const allEmpty = used.length > 0 && used.every(k => !vars[k])
    return allEmpty && used.some(k => /url|number|total|carrier/.test(k)) ? null : out
  })
  return lines.filter((l): l is string => l !== null).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function buildMessage(key: NotifyKey, lang: MsgLang, vars: Record<string, string>, custom?: Record<string, string> | null): string {
  const def = getNotifyDef(key)
  if (!def) return ''
  const text = (custom?.[key] || '').trim() || def.defaults[lang] || def.defaults.en
  const carrierText = vars.carrier ? (lang === 'ar' ? ` مع ${vars.carrier}` : lang === 'fr' ? ` avec ${vars.carrier}` : lang === 'tr' ? ` (${vars.carrier})` : ` with ${vars.carrier}`) : ''
  return renderMessage(text, { customer_name: DEFAULT_CUSTOMER[lang], ...vars, carrier_text: carrierText })
}

export function pickLang(v: unknown, fallback: MsgLang = 'ar'): MsgLang {
  const s = String(v || '').slice(0, 2).toLowerCase()
  return (MSG_LANGS as string[]).includes(s) ? (s as MsgLang) : fallback
}

export function formatMoney(amount: number, currency: string, lang: MsgLang): string {
  try {
    return new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang, { style: 'currency', currency: currency || 'USD' }).format(amount)
  } catch {
    return `${amount.toFixed(2)} ${currency}`.trim()
  }
}
