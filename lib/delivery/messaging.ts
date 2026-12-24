// Own delivery — WhatsApp texts to customers and couriers (4 languages) and
// the senders. Sending reuses lib/commerce/messaging.ts (number choice, WA Web
// vs Cloud API, 24-hour window, inbox record). Server-side only.
import { sendText, type SendResult } from '@/lib/commerce/messaging'
import { renderText, normLang } from '@/lib/commerce/status'
import type { KindMessage } from '@/lib/wa-message-kinds'
import type { CommerceLang } from '@/lib/commerce/constants'
import type { FailureReason } from './core'

export type Lang = CommerceLang
export const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
export const langOf = (v: unknown): Lang => normLang(v)

export type TextKey = 'on_the_way' | 'otp' | 'failed' | 'courier_link' | 'courier_assigned' | 'courier_cancelled' | 'courier_changed'
export const EDITABLE_TEXTS: TextKey[] = ['on_the_way', 'otp', 'failed']

// Variables: {name} {number} {courier} {eta} {link} {code} {reason} {store} {count}
export const DEFAULT_TEXTS: Record<TextKey, Record<Lang, string>> = {
  on_the_way: {
    en: 'Hi {name}, your order #{number} is on the way with {courier}. Estimated arrival: {eta}. Follow it live: {link}',
    ar: 'مرحبًا {name}، طلبك رقم {number} في الطريق إليك مع {courier}. الوصول المتوقع: {eta}. تابعه مباشرة: {link}',
    fr: 'Bonjour {name}, votre commande n°{number} est en route avec {courier}. Arrivée estimée : {eta}. Suivez-la en direct : {link}',
    tr: 'Merhaba {name}, {number} numaralı siparişiniz {courier} ile yolda. Tahmini varış: {eta}. Canlı takip: {link}',
  },
  otp: {
    en: 'Your delivery code for order #{number} is {code}. Give it to the courier only when you have received your order.',
    ar: 'رمز استلام طلبك رقم {number} هو {code}. أعطه للمندوب فقط بعد استلام طلبك.',
    fr: 'Votre code de livraison pour la commande n°{number} est {code}. Donnez-le au livreur seulement à la réception de votre commande.',
    tr: '{number} numaralı siparişinizin teslimat kodu {code}. Bu kodu kuryeye yalnızca siparişinizi teslim aldığınızda verin.',
  },
  failed: {
    en: 'Hi {name}, we could not deliver order #{number} today ({reason}). Reply to this message to arrange a new time.',
    ar: 'مرحبًا {name}، لم نتمكن من توصيل طلبك رقم {number} اليوم ({reason}). رد على هذه الرسالة لنحدد موعدًا جديدًا.',
    fr: 'Bonjour {name}, nous n’avons pas pu livrer la commande n°{number} aujourd’hui ({reason}). Répondez à ce message pour convenir d’un nouveau créneau.',
    tr: 'Merhaba {name}, {number} numaralı siparişinizi bugün teslim edemedik ({reason}). Yeni bir zaman belirlemek için bu mesajı yanıtlayın.',
  },
  courier_link: {
    en: 'Hi {name}, this is your delivery route link for {store}. Open it on your phone to see today’s stops: {link}',
    ar: 'مرحبًا {name}، هذا رابط مسار التوصيل الخاص بك لدى {store}. افتحه من هاتفك لترى طلبات اليوم: {link}',
    fr: 'Bonjour {name}, voici votre lien de tournée pour {store}. Ouvrez-le sur votre téléphone pour voir les arrêts du jour : {link}',
    tr: 'Merhaba {name}, {store} teslimat rotası bağlantınız: {link} — bugünkü durakları görmek için telefonunuzda açın.',
  },
  courier_assigned: {
    en: '{count} new delivery stop(s) were added to your route: {link}',
    ar: 'أُضيف {count} توصيل جديد إلى مسارك: {link}',
    fr: '{count} nouvel(s) arrêt(s) ajouté(s) à votre tournée : {link}',
    tr: 'Rotanıza {count} yeni teslimat eklendi: {link}',
  },
  // crm/gaps: the order behind an open delivery was cancelled.
  courier_cancelled: {
    en: 'Delivery {number} ({customer}) was cancelled because the order was cancelled. Do not deliver it; it is off your route.',
    ar: 'أُلغي التوصيل {number} ({customer}) لأن الطلب أُلغي. لا تقم بتوصيله، فقد أُزيل من مسارك.',
    fr: 'La livraison {number} ({customer}) est annulée car la commande a été annulée. Ne la livrez pas : elle est retirée de votre tournée.',
    tr: '{number} numaralı teslimat ({customer}) sipariş iptal edildiği için iptal edildi. Teslim etmeyin; rotanızdan kaldırıldı.',
  },
  courier_changed: {
    en: 'Delivery {number} ({customer}) changed. Address: {address}. Cash to collect: {amount}.',
    ar: 'تغيّر التوصيل {number} ({customer}). العنوان: {address}. المبلغ المطلوب تحصيله: {amount}.',
    fr: 'La livraison {number} ({customer}) a changé. Adresse : {address}. Montant à encaisser : {amount}.',
    tr: '{number} numaralı teslimat ({customer}) değişti. Adres: {address}. Tahsil edilecek tutar: {amount}.',
  },
}

export const REASON_TEXT: Record<FailureReason, Record<Lang, string>> = {
  no_answer: { en: 'no answer', ar: 'لم يتم الرد', fr: 'pas de réponse', tr: 'yanıt yok' },
  not_home: { en: 'nobody at the address', ar: 'لا يوجد أحد في العنوان', fr: 'personne à l’adresse', tr: 'adreste kimse yok' },
  wrong_address: { en: 'address not found', ar: 'العنوان غير صحيح', fr: 'adresse introuvable', tr: 'adres bulunamadı' },
  refused: { en: 'order refused', ar: 'تم رفض الطلب', fr: 'commande refusée', tr: 'sipariş reddedildi' },
  rescheduled: { en: 'rescheduled at your request', ar: 'تم التأجيل بطلبك', fr: 'reportée à votre demande', tr: 'isteğiniz üzerine ertelendi' },
  no_cash: { en: 'payment not ready', ar: 'المبلغ غير جاهز', fr: 'paiement non prêt', tr: 'ödeme hazır değil' },
  damaged: { en: 'item damaged', ar: 'تلف في المنتج', fr: 'article endommagé', tr: 'ürün hasarlı' },
  other: { en: 'delivery issue', ar: 'مشكلة في التوصيل', fr: 'problème de livraison', tr: 'teslimat sorunu' },
}

/** Per-account overrides: settings.messages = { on_the_way: { ar: '…' }, … } */
export function textFor(key: TextKey, lang: Lang, overrides?: Record<string, unknown> | null): string {
  const o = overrides && typeof overrides === 'object' ? (overrides as Record<string, Record<string, unknown>>)[key] : null
  const custom = o && typeof o[lang] === 'string' ? String(o[lang]).trim() : ''
  return custom || DEFAULT_TEXTS[key][lang] || DEFAULT_TEXTS[key].en
}

export const render = (key: TextKey, lang: Lang, vars: Record<string, string | number | null | undefined>, overrides?: Record<string, unknown> | null) =>
  renderText(textFor(key, lang, overrides), vars)

/** ETA as a local clock time in the customer's language. */
export function fmtEta(at: Date | string | number, lang: Lang, tz: string): string {
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang
  try { return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(at)) } catch { return new Date(at).toISOString().slice(11, 16) }
}

export function sendWhatsApp(p: { userId: string; phone: string; text: string; instanceId?: string | null; contactId?: string | null; sentBy?: string; messageKind?: KindMessage }): Promise<SendResult> {
  return sendText({ userId: p.userId, phone: p.phone, text: p.text.slice(0, 1500), instanceId: p.instanceId, contactId: p.contactId, sentBy: p.sentBy, messageKind: p.messageKind })
}
