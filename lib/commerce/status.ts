// Order status rules and the default WhatsApp texts customers get for each
// status (overridable per account and language in Commerce settings). Pure.
import type { CommerceLang, OrderStatus } from './constants'

/** Allowed moves. Paid can be set by a payment webhook from new/confirmed. */
export const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  new: ['confirmed', 'paid', 'cancelled'],
  confirmed: ['paid', 'shipped', 'cancelled'],
  paid: ['shipped', 'delivered', 'cancelled', 'returned'],
  shipped: ['delivered', 'returned', 'cancelled'],
  delivered: ['returned'],
  cancelled: [],
  returned: [],
}

export const canTransition = (from: OrderStatus, to: OrderStatus): boolean => from !== to && (TRANSITIONS[from] || []).includes(to)

const STEPS: OrderStatus[] = ['new', 'confirmed', 'paid', 'shipped', 'delivered']

/** Moves a store may make on its own orders: any later step (cash on delivery goes straight to shipped), or closing them. */
export const canStoreMove = (from: OrderStatus, to: OrderStatus): boolean =>
  !RESTOCK_STATUSES.includes(from) && (RESTOCK_STATUSES.includes(to) || STEPS.indexOf(to) > STEPS.indexOf(from))

/**
 * An order whose discount waits for a manager, or was refused and nobody went
 * on with it yet: nothing is sent to the customer, it cannot be confirmed and
 * nothing can be paid. null = no such hold.
 */
export const approvalHold = (o: { status: string; approval_status?: string | null }): 'approval_pending' | 'approval_rejected' | null =>
  o.approval_status === 'pending' ? 'approval_pending' : o.approval_status === 'rejected' && o.status === 'new' ? 'approval_rejected' : null

/** Moves offered for an order; on hold it can only be closed. */
export const nextStatuses = (o: { status: OrderStatus; approval_status?: string | null }): OrderStatus[] =>
  (TRANSITIONS[o.status] || []).filter(to => !approvalHold(o) || RESTOCK_STATUSES.includes(to))

/** Timestamp column stamped when an order enters a status. */
export const STATUS_TIMESTAMP: Partial<Record<OrderStatus, string>> = {
  confirmed: 'confirmed_at', paid: 'paid_at', shipped: 'shipped_at', delivered: 'delivered_at',
  cancelled: 'cancelled_at', returned: 'returned_at',
}

/** Statuses that put reserved stock back. */
export const RESTOCK_STATUSES: OrderStatus[] = ['cancelled', 'returned']

/** Statuses after which the customer's address is not waited for any more. */
export const AWAITS_NOTHING: OrderStatus[] = ['shipped', 'delivered', 'cancelled', 'returned']

type Texts = Record<CommerceLang, string>

// Variables: {name} {number} {total} {store} {link} {tracking}
export const DEFAULT_STATUS_TEXTS: Record<Exclude<OrderStatus, 'new'>, Texts> = {
  confirmed: {
    en: 'Hi {name}, your order #{number} ({total}) is confirmed. We will let you know when it ships.',
    ar: 'مرحبًا {name}، تم تأكيد طلبك رقم {number} بقيمة {total}. سنبلغك عند شحنه.',
    fr: 'Bonjour {name}, votre commande n°{number} ({total}) est confirmée. Nous vous préviendrons à l’expédition.',
    tr: 'Merhaba {name}, {number} numaralı siparişiniz ({total}) onaylandı. Kargoya verildiğinde size haber vereceğiz.',
  },
  paid: {
    en: 'Thank you {name}! We received the payment for order #{number} ({total}).',
    ar: 'شكرًا {name}! استلمنا دفعة الطلب رقم {number} بقيمة {total}.',
    fr: 'Merci {name} ! Nous avons reçu le paiement de la commande n°{number} ({total}).',
    tr: 'Teşekkürler {name}! {number} numaralı siparişin ödemesini aldık ({total}).',
  },
  shipped: {
    en: 'Good news {name}: order #{number} is on its way. {tracking}',
    ar: 'خبر سار يا {name}: طلبك رقم {number} في الطريق إليك. {tracking}',
    fr: 'Bonne nouvelle {name} : la commande n°{number} est en route. {tracking}',
    tr: 'Müjde {name}: {number} numaralı siparişiniz yola çıktı. {tracking}',
  },
  delivered: {
    en: 'Order #{number} was delivered. Thank you for shopping with {store}!',
    ar: 'تم تسليم الطلب رقم {number}. شكرًا لتسوّقك من {store}!',
    fr: 'La commande n°{number} a été livrée. Merci d’avoir choisi {store} !',
    tr: '{number} numaralı sipariş teslim edildi. {store} tercihiniz için teşekkürler!',
  },
  cancelled: {
    en: 'Order #{number} was cancelled. Reply to this message if you have any question.',
    ar: 'تم إلغاء الطلب رقم {number}. راسلنا هنا إن كان لديك أي استفسار.',
    fr: 'La commande n°{number} a été annulée. Répondez à ce message pour toute question.',
    tr: '{number} numaralı sipariş iptal edildi. Sorunuz varsa bu mesajı yanıtlayın.',
  },
  returned: {
    en: 'We registered the return of order #{number}. We will contact you about the refund.',
    ar: 'سجّلنا إرجاع الطلب رقم {number}. سنتواصل معك بخصوص الاسترداد.',
    fr: 'Nous avons enregistré le retour de la commande n°{number}. Nous vous contacterons pour le remboursement.',
    tr: '{number} numaralı siparişin iadesini kaydettik. Geri ödeme için sizinle iletişime geçeceğiz.',
  },
}

/** Other customer-facing texts sent by the commerce engine. */
export const MESSAGE_TEXTS: Record<string, Texts> = {
  order_summary: {
    en: 'Order #{number}\n{items}\n{totals}',
    ar: 'الطلب رقم {number}\n{items}\n{totals}',
    fr: 'Commande n°{number}\n{items}\n{totals}',
    tr: 'Sipariş #{number}\n{items}\n{totals}',
  },
  ask_location: {
    en: 'Thanks for your order #{number}! Please share your delivery location (tap the attachment icon → Location) so we can calculate the delivery fee.',
    ar: 'شكرًا لطلبك رقم {number}! أرسل موقع التوصيل من زر المرفقات ← الموقع لنحسب رسوم التوصيل.',
    fr: 'Merci pour votre commande n°{number} ! Partagez votre position de livraison (pièce jointe → Position) pour calculer les frais.',
    tr: '{number} numaralı siparişiniz için teşekkürler! Teslimat ücretini hesaplayabilmemiz için konumunuzu paylaşın (ek simgesi → Konum).',
  },
  address_saved: {
    en: 'Delivery location saved{zone}. Delivery fee: {fee}. New total: {total}.',
    ar: 'تم حفظ موقع التوصيل{zone}. رسوم التوصيل: {fee}. الإجمالي الجديد: {total}.',
    fr: 'Adresse de livraison enregistrée{zone}. Frais de livraison : {fee}. Nouveau total : {total}.',
    tr: 'Teslimat konumu kaydedildi{zone}. Teslimat ücreti: {fee}. Yeni toplam: {total}.',
  },
  address_saved_no_fee: {
    en: 'Delivery location saved{zone}. We will confirm the delivery fee with you shortly.',
    ar: 'تم حفظ موقع التوصيل{zone}. سنؤكد لك رسوم التوصيل قريبًا.',
    fr: 'Adresse de livraison enregistrée{zone}. Nous vous confirmerons les frais de livraison très bientôt.',
    tr: 'Teslimat konumu kaydedildi{zone}. Teslimat ücretini kısa süre içinde size bildireceğiz.',
  },
  address_out_of_zone: {
    en: 'Sorry, this location is outside our delivery zones. A team member will contact you shortly.',
    ar: 'عذرًا، هذا الموقع خارج مناطق التوصيل لدينا. سيتواصل معك أحد أفراد الفريق قريبًا.',
    fr: 'Désolé, cette position est hors de nos zones de livraison. Un membre de l’équipe vous contactera.',
    tr: 'Üzgünüz, bu konum teslimat bölgelerimizin dışında. Ekibimiz kısa süre içinde sizinle iletişime geçecek.',
  },
  pay_link: {
    en: 'Pay {amount} for order #{number} securely here: {link}',
    ar: 'ادفع {amount} للطلب رقم {number} بأمان من هنا: {link}',
    fr: 'Payez {amount} pour la commande n°{number} en toute sécurité ici : {link}',
    tr: '{number} numaralı sipariş için {amount} tutarını buradan güvenle ödeyin: {link}',
  },
  pay_fawry: {
    en: 'Pay {amount} for order #{number} at any Fawry outlet or in the Fawry app with reference number: {code}',
    ar: 'ادفع {amount} للطلب رقم {number} في أي منفذ فوري أو من تطبيق فوري برقم مرجعي: {code}',
    fr: 'Payez {amount} pour la commande n°{number} dans un point Fawry ou l’app Fawry avec la référence : {code}',
    tr: '{number} numaralı sipariş için {amount} tutarını herhangi bir Fawry noktasında şu referansla ödeyin: {code}',
  },
  pay_manual: {
    en: 'Please transfer {amount} for order #{number}.\n{instructions}\nWrite this reference in the transfer note: {reference}\nThen send us a photo of the receipt here.',
    ar: 'يرجى تحويل {amount} للطلب رقم {number}.\n{instructions}\nاكتب هذا المرجع في ملاحظة التحويل: {reference}\nثم أرسل لنا صورة الإيصال هنا.',
    fr: 'Merci de virer {amount} pour la commande n°{number}.\n{instructions}\nIndiquez cette référence dans le motif : {reference}\nPuis envoyez-nous une photo du reçu ici.',
    tr: 'Lütfen {number} numaralı sipariş için {amount} gönderin.\n{instructions}\nAçıklamaya şu referansı yazın: {reference}\nArdından dekontun fotoğrafını buraya gönderin.',
  },
  pay_cod: {
    en: 'You can pay {amount} for order #{number} in cash when it is delivered.',
    ar: 'يمكنك دفع {amount} للطلب رقم {number} نقدًا عند الاستلام.',
    fr: 'Vous pourrez payer {amount} pour la commande n°{number} en espèces à la livraison.',
    tr: '{number} numaralı siparişin tutarı olan {amount} teslimatta nakit ödenebilir.',
  },
  installment_due: {
    en: 'Reminder: installment {seq} of order #{number} ({amount}) is due on {date}.',
    ar: 'تذكير: القسط رقم {seq} من الطلب رقم {number} بقيمة {amount} مستحق في {date}.',
    fr: 'Rappel : l’échéance {seq} de la commande n°{number} ({amount}) est due le {date}.',
    tr: 'Hatırlatma: {number} numaralı siparişin {seq}. taksiti ({amount}) {date} tarihinde ödenecek.',
  },
  installment_overdue: {
    en: 'Installment {seq} of order #{number} ({amount}) was due on {date} and is still unpaid. {link}',
    ar: 'القسط رقم {seq} من الطلب رقم {number} بقيمة {amount} كان مستحقًا في {date} ولم يُسدَّد بعد. {link}',
    fr: 'L’échéance {seq} de la commande n°{number} ({amount}) était due le {date} et reste impayée. {link}',
    tr: '{number} numaralı siparişin {seq}. taksiti ({amount}) {date} tarihinde ödenmeliydi ve hâlâ ödenmedi. {link}',
  },
  subscription_reminder: {
    en: 'Hi {name}, your next {store} delivery ({items}) is scheduled for {date}. Reply PAUSE to put your recurring order on hold, and RESUME when you want it again.',
    ar: 'مرحبًا {name}، طلبك الدوري التالي من {store} ({items}) مجدول في {date}. أرسل "تأجيل" لإيقاف الطلب الدوري مؤقتًا، و"استئناف" عندما تريده من جديد.',
    fr: 'Bonjour {name}, votre prochaine livraison {store} ({items}) est prévue le {date}. Répondez PAUSE pour suspendre votre commande récurrente, et REPRENDRE quand vous la voulez de nouveau.',
    tr: 'Merhaba {name}, bir sonraki {store} teslimatınız ({items}) {date} tarihinde. Düzenli siparişinizi duraklatmak için DURDUR, yeniden başlatmak için DEVAM yazın.',
  },
  subscription_paused: {
    en: 'Done — your recurring order is paused. Reply RESUME any time to restart it.',
    ar: 'تم — أوقفنا طلبك الدوري. أرسل "استئناف" في أي وقت لإعادة تشغيله.',
    fr: 'C’est fait — votre commande récurrente est en pause. Répondez REPRENDRE pour la relancer.',
    tr: 'Tamam — düzenli siparişiniz durduruldu. Yeniden başlatmak için DEVAM yazın.',
  },
  subscription_resumed: {
    en: 'Your recurring order is active again. Next delivery: {date}.',
    ar: 'تم تفعيل طلبك الدوري من جديد. موعد التوصيل التالي: {date}.',
    fr: 'Votre commande récurrente est de nouveau active. Prochaine livraison : {date}.',
    tr: 'Düzenli siparişiniz yeniden aktif. Sonraki teslimat: {date}.',
  },
  product_card: {
    en: '*{name}*\n{price}\n{description}',
    ar: '*{name}*\n{price}\n{description}',
    fr: '*{name}*\n{price}\n{description}',
    tr: '*{name}*\n{price}\n{description}',
  },
  out_of_stock_hint: {
    en: 'Currently out of stock. Reply "NOTIFY {code}" and we will message you when it is back.',
    ar: 'غير متوفر حاليًا. أرسل "NOTIFY {code}" وسنراسلك فور توفره.',
    fr: 'Actuellement en rupture. Répondez « NOTIFY {code} » et nous vous préviendrons dès son retour.',
    tr: 'Şu anda stokta yok. "NOTIFY {code}" yazın, tekrar geldiğinde size haber verelim.',
  },
  price_alert_hint: {
    en: 'Reply "PRICE {code}" to get a message if the price drops.',
    ar: 'أرسل "PRICE {code}" لنراسلك إذا انخفض السعر.',
    fr: 'Répondez « PRICE {code} » pour être prévenu d’une baisse de prix.',
    tr: 'Fiyat düşerse haber almak için "PRICE {code}" yazın.',
  },
  alert_saved_stock: {
    en: 'Done! We will message you as soon as {product} is back in stock.',
    ar: 'تم! سنراسلك فور توفر {product} من جديد.',
    fr: 'C’est noté ! Nous vous écrirons dès que {product} sera de retour.',
    tr: 'Tamam! {product} tekrar stoğa girdiğinde size yazacağız.',
  },
  alert_saved_price: {
    en: 'Done! We will message you if the price of {product} drops.',
    ar: 'تم! سنراسلك إذا انخفض سعر {product}.',
    fr: 'C’est noté ! Nous vous écrirons si le prix de {product} baisse.',
    tr: 'Tamam! {product} fiyatı düşerse size yazacağız.',
  },
  back_in_stock: {
    en: 'Good news! {product} is back in stock: {price}. Reply to order it.',
    ar: 'خبر سار! {product} متوفر من جديد بسعر {price}. رد على هذه الرسالة لطلبه.',
    fr: 'Bonne nouvelle ! {product} est de retour : {price}. Répondez pour le commander.',
    tr: 'Müjde! {product} tekrar stokta: {price}. Sipariş vermek için yanıtlayın.',
  },
  price_dropped: {
    en: 'Price drop! {product} is now {price} (was {old_price}). Reply to order it.',
    ar: 'انخفض السعر! {product} أصبح بسعر {price} بدلًا من {old_price}. رد على هذه الرسالة لطلبه.',
    fr: 'Baisse de prix ! {product} est maintenant à {price} (au lieu de {old_price}). Répondez pour le commander.',
    tr: 'Fiyat düştü! {product} artık {price} ({old_price} yerine). Sipariş vermek için yanıtlayın.',
  },
  unknown_product: {
    en: 'We could not find a product with code {code}.',
    ar: 'لم نجد منتجًا بالرمز {code}.',
    fr: 'Aucun produit trouvé avec le code {code}.',
    tr: '{code} koduyla bir ürün bulamadık.',
  },
}

/** Summary line labels (order summary messages). */
export const SUMMARY_LABELS: Record<string, Texts> = {
  subtotal: { en: 'Subtotal', ar: 'المجموع الفرعي', fr: 'Sous-total', tr: 'Ara toplam' },
  discount: { en: 'Discount', ar: 'الخصم', fr: 'Remise', tr: 'İndirim' },
  vat: { en: 'VAT', ar: 'ضريبة القيمة المضافة', fr: 'TVA', tr: 'KDV' },
  vat_included: { en: 'incl. VAT', ar: 'شاملة الضريبة', fr: 'TVA incluse', tr: 'KDV dahil' },
  delivery: { en: 'Delivery', ar: 'التوصيل', fr: 'Livraison', tr: 'Teslimat' },
  total: { en: 'Total', ar: 'الإجمالي', fr: 'Total', tr: 'Toplam' },
  tracking: { en: 'Tracking: {value}', ar: 'رقم التتبع: {value}', fr: 'Suivi : {value}', tr: 'Takip: {value}' },
}

export function normLang(v: unknown): CommerceLang {
  const s = String(v || '').slice(0, 2).toLowerCase()
  return s === 'ar' || s === 'fr' || s === 'tr' ? s : 'en'
}

/** Best guess of a customer's language from what they wrote (Arabic script → ar, Turkish letters → tr). */
export function detectLang(text: unknown, fallback: CommerceLang = 'ar'): CommerceLang {
  const s = String(text || '')
  if (/[؀-ۿ]/.test(s)) return 'ar'
  if (/[ğĞışŞİ]/.test(s)) return 'tr'
  if (/[éèêàçùœ]/i.test(s)) return 'fr'
  if (/[a-z]/i.test(s)) return 'en'
  return fallback
}

/** Replaces {var} placeholders; unknown ones become empty. Collapses doubled spaces left behind. */
export function renderText(template: string, vars: Record<string, string | number | null | undefined>): string {
  return String(template || '')
    .replace(/\{(\w+)\}/g, (_, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])))
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +\n/g, '\n')
    .trim()
}

export interface StatusNotificationSetting { enabled?: boolean; meta_template?: string | null; text?: Partial<Texts> }

/** Text for a status message in `lang`: the account's own text, else the default. */
export function statusText(status: Exclude<OrderStatus, 'new'>, lang: CommerceLang, setting?: StatusNotificationSetting | null): string {
  const own = setting?.text?.[lang]
  if (typeof own === 'string' && own.trim()) return own
  return DEFAULT_STATUS_TEXTS[status][lang] || DEFAULT_STATUS_TEXTS[status].en
}

/** Whether a status message is on (default: on for every notify status). */
export const statusNotifyEnabled = (setting?: StatusNotificationSetting | null) => setting?.enabled !== false

export const messageText = (key: keyof typeof MESSAGE_TEXTS, lang: CommerceLang) => MESSAGE_TEXTS[key][lang] || MESSAGE_TEXTS[key].en
export const summaryLabel = (key: keyof typeof SUMMARY_LABELS, lang: CommerceLang) => SUMMARY_LABELS[key][lang] || SUMMARY_LABELS[key].en
