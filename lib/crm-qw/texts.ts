// Customer-facing WhatsApp texts of the COD bot and the receipt reader, in the
// four app languages. Accounts can override the main messages in settings;
// placeholders: {{name}} {{order_number}} {{total}} {{items}} {{store}} {{date}}.
import type { Lang } from './server'

type T = Record<Lang, string>

export const COD_TEXTS: Record<
  'confirm_request' | 'reminder_prefix' | 'options_numbered' | 'options_numbered_no_reschedule'
  | 'btn_confirm' | 'btn_cancel' | 'btn_reschedule'
  | 'ack_confirmed' | 'ack_cancelled' | 'ask_date' | 'ack_rescheduled' | 'late_answer', T> = {
  confirm_request: {
    en: 'Hi {{name}}, thank you for your order #{{order_number}} from {{store}}.\n\n{{items}}Total to pay on delivery: {{total}}\n\nPlease confirm your order so we can ship it.',
    ar: 'مرحبًا {{name}}، شكرًا لطلبك رقم #{{order_number}} من {{store}}.\n\n{{items}}المبلغ المطلوب عند الاستلام: {{total}}\n\nيرجى تأكيد طلبك حتى نتمكن من شحنه.',
    fr: 'Bonjour {{name}}, merci pour votre commande n°{{order_number}} chez {{store}}.\n\n{{items}}Montant à payer à la livraison : {{total}}\n\nMerci de confirmer votre commande pour que nous puissions l’expédier.',
    tr: 'Merhaba {{name}}, {{store}} mağazasından verdiğiniz #{{order_number}} numaralı sipariş için teşekkürler.\n\n{{items}}Kapıda ödenecek tutar: {{total}}\n\nSiparişinizi gönderebilmemiz için lütfen onaylayın.',
  },
  reminder_prefix: {
    en: 'Reminder: we are still waiting for your answer.',
    ar: 'تذكير: ما زلنا بانتظار ردك.',
    fr: 'Rappel : nous attendons toujours votre réponse.',
    tr: 'Hatırlatma: yanıtınızı hâlâ bekliyoruz.',
  },
  options_numbered: {
    en: 'Reply with:\n1 — Confirm the order\n2 — Cancel the order\n3 — Choose another delivery date',
    ar: 'أرسل:\n1 — لتأكيد الطلب\n2 — لإلغاء الطلب\n3 — لاختيار موعد توصيل آخر',
    fr: 'Répondez :\n1 — Confirmer la commande\n2 — Annuler la commande\n3 — Choisir une autre date de livraison',
    tr: 'Yanıtlayın:\n1 — Siparişi onayla\n2 — Siparişi iptal et\n3 — Başka bir teslimat günü seç',
  },
  options_numbered_no_reschedule: {
    en: 'Reply with:\n1 — Confirm the order\n2 — Cancel the order',
    ar: 'أرسل:\n1 — لتأكيد الطلب\n2 — لإلغاء الطلب',
    fr: 'Répondez :\n1 — Confirmer la commande\n2 — Annuler la commande',
    tr: 'Yanıtlayın:\n1 — Siparişi onayla\n2 — Siparişi iptal et',
  },
  // Button titles: at most 20 characters (WhatsApp limit).
  btn_confirm: { en: 'Confirm order', ar: 'تأكيد الطلب', fr: 'Confirmer', tr: 'Siparişi onayla' },
  btn_cancel: { en: 'Cancel order', ar: 'إلغاء الطلب', fr: 'Annuler', tr: 'İptal et' },
  btn_reschedule: { en: 'Another date', ar: 'موعد آخر', fr: 'Autre date', tr: 'Başka gün' },
  ack_confirmed: {
    en: 'Thank you! Order #{{order_number}} is confirmed and will be prepared for shipping.',
    ar: 'شكرًا لك! تم تأكيد الطلب رقم #{{order_number}} وسيتم تجهيزه للشحن.',
    fr: 'Merci ! La commande n°{{order_number}} est confirmée et va être préparée pour l’expédition.',
    tr: 'Teşekkürler! #{{order_number}} numaralı sipariş onaylandı ve gönderim için hazırlanacak.',
  },
  ack_cancelled: {
    en: 'Order #{{order_number}} has been cancelled. We hope to serve you another time.',
    ar: 'تم إلغاء الطلب رقم #{{order_number}}. نتمنى خدمتك في وقت آخر.',
    fr: 'La commande n°{{order_number}} a été annulée. Au plaisir de vous servir une prochaine fois.',
    tr: '#{{order_number}} numaralı sipariş iptal edildi. Size başka bir zaman hizmet etmeyi umuyoruz.',
  },
  ask_date: {
    en: 'No problem. Which day and time suit you for delivery? Reply with your preferred date.',
    ar: 'لا مشكلة. ما اليوم والوقت المناسبان لك للتوصيل؟ أرسل الموعد الذي تفضّله.',
    fr: 'Pas de souci. Quel jour et quelle heure vous conviennent pour la livraison ? Répondez avec la date souhaitée.',
    tr: 'Sorun değil. Teslimat için hangi gün ve saat size uygun? Tercih ettiğiniz tarihi yazın.',
  },
  ack_rescheduled: {
    en: 'Thank you! We noted your delivery date: {{date}}. Order #{{order_number}} is confirmed.',
    ar: 'شكرًا لك! سجّلنا موعد التوصيل: {{date}}. تم تأكيد الطلب رقم #{{order_number}}.',
    fr: 'Merci ! Nous avons noté votre date de livraison : {{date}}. La commande n°{{order_number}} est confirmée.',
    tr: 'Teşekkürler! Teslimat tarihinizi not ettik: {{date}}. #{{order_number}} numaralı sipariş onaylandı.',
  },
  late_answer: {
    en: 'Order #{{order_number}} was already closed when your answer arrived. We passed it on to our team and they will get back to you.',
    ar: 'كان الطلب رقم #{{order_number}} قد أُغلق عندما وصل ردك. أبلغنا فريقنا به وسيتواصل معك.',
    fr: 'La commande n°{{order_number}} était déjà clôturée à la réception de votre réponse. Nous l’avons transmise à notre équipe, qui vous recontactera.',
    tr: 'Yanıtınız geldiğinde #{{order_number}} numaralı sipariş kapatılmıştı. Yanıtınızı ekibimize ilettik, size dönüş yapacaklar.',
  },
}

export const RECEIPT_TEXTS: Record<'matched' | 'review', T> = {
  matched: {
    en: 'Thank you {{name}}! We received your payment of {{total}} for order #{{order_number}}.',
    ar: 'شكرًا لك {{name}}! استلمنا دفعتك بقيمة {{total}} للطلب رقم #{{order_number}}.',
    fr: 'Merci {{name}} ! Nous avons bien reçu votre paiement de {{total}} pour la commande n°{{order_number}}.',
    tr: 'Teşekkürler {{name}}! #{{order_number}} numaralı sipariş için {{total}} tutarındaki ödemenizi aldık.',
  },
  review: {
    en: 'Thank you! We received your payment receipt and our team is checking it now.',
    ar: 'شكرًا لك! استلمنا إيصال الدفع وفريقنا يراجعه الآن.',
    fr: 'Merci ! Nous avons reçu votre reçu de paiement et notre équipe le vérifie.',
    tr: 'Teşekkürler! Ödeme dekontunuzu aldık, ekibimiz şimdi kontrol ediyor.',
  },
}

/** Store-side order notes (written in English: they are for the merchant's back office). */
export const STORE_NOTES = {
  confirmed: 'WABEK: the customer confirmed this cash-on-delivery order on WhatsApp.',
  rescheduled: 'WABEK: the customer confirmed on WhatsApp and asked for delivery on: {{date}}.',
  cancelled: 'WABEK: the customer cancelled this order on WhatsApp.',
  no_answer: 'WABEK: no answer on WhatsApp to the order confirmation within {{hours}} hours.',
  paid: 'WABEK: payment receipt received on WhatsApp ({{total}}, ref {{reference}}).',
}
