// Texts sent to the business's CUSTOMERS on WhatsApp (ticket status updates,
// surveys). Chosen by the account's language (users.language); each account
// can override them in its helpdesk settings. Placeholders: {{number}},
// {{subject}}, {{name}}.
export type CustomerLang = 'en' | 'ar' | 'fr' | 'tr'

export const customerLang = (v: unknown): CustomerLang => (v === 'ar' || v === 'fr' || v === 'tr' ? v : 'en')

const TEXT: Record<CustomerLang, Record<string, string>> = {
  en: {
    state_open: 'received', state_pending: 'waiting for your reply', state_on_hold: 'on hold', state_resolved: 'resolved', state_closed: 'closed',
    status_open: 'We received your request #{{number}} ({{subject}}). Our team will get back to you shortly.',
    status_pending: 'Your request #{{number}} is waiting for your reply. Please send us the details we asked for.',
    status_on_hold: 'Your request #{{number}} is on hold for now. We will update you as soon as it moves forward.',
    status_resolved: 'Your request #{{number}} ({{subject}}) has been resolved. Reply to this message if you need anything else.',
    status_closed: 'Your request #{{number}} is now closed. Thank you for contacting us.',
    csat_question: 'How satisfied are you with the help you received?',
    nps_question: 'How likely are you to recommend us to a friend or colleague?',
    survey_button: 'Rate us',
    csat_reply_hint: 'Reply with a number from 1 to 5.',
    nps_reply_hint: 'Reply with a number from 0 to 10.',
    nps_zero_hint: 'If your answer is 0, reply with 0.',
    nps_low: 'not likely',
    nps_high: 'very likely',
    csat_5: 'Excellent', csat_4: 'Good', csat_3: 'Okay', csat_2: 'Poor', csat_1: 'Very poor',
    survey_thanks: 'Thank you for your feedback! 🙏',
  },
  ar: {
    state_open: 'تم الاستلام', state_pending: 'بانتظار ردك', state_on_hold: 'معلّق', state_resolved: 'تم الحل', state_closed: 'مغلق',
    status_open: 'استلمنا طلبك رقم #{{number}} ({{subject}}). سيتواصل معك فريقنا قريبًا.',
    status_pending: 'طلبك رقم #{{number}} بانتظار ردك. أرسل لنا التفاصيل التي طلبناها من فضلك.',
    status_on_hold: 'طلبك رقم #{{number}} معلّق حاليًا، وسنخبرك فور حدوث أي تقدّم.',
    status_resolved: 'تم حل طلبك رقم #{{number}} ({{subject}}). رُدّ على هذه الرسالة إن احتجت أي شيء آخر.',
    status_closed: 'أُغلق طلبك رقم #{{number}}. شكرًا لتواصلك معنا.',
    csat_question: 'ما مدى رضاك عن المساعدة التي تلقيتها؟',
    nps_question: 'ما مدى احتمال أن توصي بنا لصديق أو زميل؟',
    survey_button: 'قيّمنا',
    csat_reply_hint: 'أرسل رقمًا من 1 إلى 5.',
    nps_reply_hint: 'أرسل رقمًا من 0 إلى 10.',
    nps_zero_hint: 'إذا كانت إجابتك 0 فأرسل الرقم 0.',
    nps_low: 'غير محتمل',
    nps_high: 'محتمل جدًا',
    csat_5: 'ممتاز', csat_4: 'جيد', csat_3: 'مقبول', csat_2: 'ضعيف', csat_1: 'سيئ جدًا',
    survey_thanks: 'شكرًا لتقييمك! 🙏',
  },
  fr: {
    state_open: 'reçue', state_pending: 'en attente de votre réponse', state_on_hold: 'en attente', state_resolved: 'résolue', state_closed: 'clôturée',
    status_open: 'Nous avons bien reçu votre demande n°{{number}} ({{subject}}). Notre équipe vous répondra rapidement.',
    status_pending: 'Votre demande n°{{number}} attend votre réponse. Merci de nous envoyer les informations demandées.',
    status_on_hold: 'Votre demande n°{{number}} est en attente pour le moment. Nous vous tiendrons informé dès qu’elle avance.',
    status_resolved: 'Votre demande n°{{number}} ({{subject}}) est résolue. Répondez à ce message si vous avez besoin d’autre chose.',
    status_closed: 'Votre demande n°{{number}} est clôturée. Merci de nous avoir contactés.',
    csat_question: 'Êtes-vous satisfait de l’aide reçue ?',
    nps_question: 'Quelle est la probabilité que vous nous recommandiez à un ami ou un collègue ?',
    survey_button: 'Nous noter',
    csat_reply_hint: 'Répondez avec un chiffre de 1 à 5.',
    nps_reply_hint: 'Répondez avec un chiffre de 0 à 10.',
    nps_zero_hint: 'Si votre réponse est 0, répondez 0.',
    nps_low: 'peu probable',
    nps_high: 'très probable',
    csat_5: 'Excellent', csat_4: 'Bien', csat_3: 'Correct', csat_2: 'Mauvais', csat_1: 'Très mauvais',
    survey_thanks: 'Merci pour votre avis ! 🙏',
  },
  tr: {
    state_open: 'alındı', state_pending: 'yanıtınızı bekliyor', state_on_hold: 'beklemede', state_resolved: 'çözüldü', state_closed: 'kapatıldı',
    status_open: '#{{number}} numaralı talebinizi ({{subject}}) aldık. Ekibimiz kısa süre içinde size dönecek.',
    status_pending: '#{{number}} numaralı talebiniz yanıtınızı bekliyor. Lütfen istediğimiz bilgileri bize gönderin.',
    status_on_hold: '#{{number}} numaralı talebiniz şu an beklemede. İlerleme olduğunda sizi bilgilendireceğiz.',
    status_resolved: '#{{number}} numaralı talebiniz ({{subject}}) çözüldü. Başka bir konuda yardım gerekirse bu mesajı yanıtlayın.',
    status_closed: '#{{number}} numaralı talebiniz kapatıldı. Bizimle iletişime geçtiğiniz için teşekkürler.',
    csat_question: 'Aldığınız destekten ne kadar memnunsunuz?',
    nps_question: 'Bizi bir arkadaşınıza veya meslektaşınıza önerme olasılığınız nedir?',
    survey_button: 'Değerlendir',
    csat_reply_hint: '1 ile 5 arasında bir sayı ile yanıtlayın.',
    nps_reply_hint: '0 ile 10 arasında bir sayı ile yanıtlayın.',
    nps_zero_hint: 'Yanıtınız 0 ise 0 yazın.',
    nps_low: 'hiç olası değil',
    nps_high: 'çok olası',
    csat_5: 'Mükemmel', csat_4: 'İyi', csat_3: 'Orta', csat_2: 'Kötü', csat_1: 'Çok kötü',
    survey_thanks: 'Geri bildiriminiz için teşekkürler! 🙏',
  },
}

export function customerText(lang: CustomerLang, key: string, vars: Record<string, string | number> = {}, override?: string | null): string {
  const base = (override && override.trim()) || TEXT[lang][key] || TEXT.en[key] || ''
  return base.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (vars[k] === undefined ? m : String(vars[k])))
}
