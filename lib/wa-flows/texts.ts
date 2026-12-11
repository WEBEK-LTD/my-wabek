// Texts that go INTO the Flow (screen titles, labels, buttons) and the
// WhatsApp messages sent around it, in the flow's own language — not the
// dashboard language. Keep labels ≤ 20 characters (Meta's TextInput /
// Dropdown label limit) and button labels ≤ 30. // verify: current limits
import type { FlowLang } from './types'

const en = {
  // Booking
  b_service_title: 'Book an appointment',
  b_service_intro: 'Choose a service and a day',
  b_service_label: 'Service',
  b_date_label: 'Day',
  b_continue: 'See free times',
  b_time_title: 'Pick a time',
  b_time_label: 'Time',
  b_book: 'Book',
  b_minutes: '{n} min',
  b_no_slots: 'No free times on that day. Please choose another day.',
  b_bad_request: 'Something went wrong. Please try again.',
  // Quote
  q_details_title: 'Request a quote',
  q_details_intro: 'Tell us what you need',
  q_product_label: 'Product or service',
  q_quantity_label: 'Quantity',
  q_budget_label: 'Budget',
  q_deadline_label: 'Needed by',
  q_notes_label: 'Details',
  q_continue: 'Continue',
  q_contact_title: 'Your details',
  q_contact_intro: 'How can we reach you?',
  q_send: 'Send request',
  // Contact fields
  c_name_label: 'Your name',
  c_email_label: 'Email',
  c_notes_label: 'Notes',
  // Message defaults
  m_booking_header: 'Book online',
  m_booking_body: 'Pick a service and a free time right here in WhatsApp.',
  m_booking_cta: 'Book now',
  m_quote_header: 'Get a quote',
  m_quote_body: 'Tell us what you need and we will send you a quote.',
  m_quote_cta: 'Request a quote',
  // Replies after the answer
  r_quote_received: 'Thank you{name}! We received your quote request and will get back to you soon.',
  r_slot_taken: 'Sorry, {time} is no longer free.',
  r_alternatives: 'Free times: {list}. Tap the button above again to choose one.',
  r_no_alternatives: 'There are no free times that day. Tap the button above again to choose another day.',
  r_booking_failed: 'Sorry, we could not book this appointment. Please contact us to book.',
  r_quote_failed: 'Thank you! We received your request.',
}
export type FlowTextKey = keyof typeof en

const ar: Record<FlowTextKey, string> = {
  b_service_title: 'احجز موعدًا',
  b_service_intro: 'اختر الخدمة واليوم',
  b_service_label: 'الخدمة',
  b_date_label: 'اليوم',
  b_continue: 'عرض الأوقات المتاحة',
  b_time_title: 'اختر الوقت',
  b_time_label: 'الوقت',
  b_book: 'احجز',
  b_minutes: '{n} دقيقة',
  b_no_slots: 'لا توجد أوقات متاحة في هذا اليوم. يرجى اختيار يوم آخر.',
  b_bad_request: 'حدث خطأ ما. يرجى المحاولة مرة أخرى.',
  q_details_title: 'اطلب عرض سعر',
  q_details_intro: 'أخبرنا بما تحتاجه',
  q_product_label: 'المنتج أو الخدمة',
  q_quantity_label: 'الكمية',
  q_budget_label: 'الميزانية',
  q_deadline_label: 'مطلوب قبل',
  q_notes_label: 'التفاصيل',
  q_continue: 'متابعة',
  q_contact_title: 'بياناتك',
  q_contact_intro: 'كيف نتواصل معك؟',
  q_send: 'إرسال الطلب',
  c_name_label: 'اسمك',
  c_email_label: 'البريد الإلكتروني',
  c_notes_label: 'ملاحظات',
  m_booking_header: 'احجز عبر الإنترنت',
  m_booking_body: 'اختر الخدمة والوقت المتاح هنا في واتساب.',
  m_booking_cta: 'احجز الآن',
  m_quote_header: 'احصل على عرض سعر',
  m_quote_body: 'أخبرنا بما تحتاجه وسنرسل لك عرض سعر.',
  m_quote_cta: 'اطلب عرض سعر',
  r_quote_received: 'شكرًا لك{name}! استلمنا طلب عرض السعر وسنعود إليك قريبًا.',
  r_slot_taken: 'عذرًا، الموعد {time} لم يعد متاحًا.',
  r_alternatives: 'الأوقات المتاحة: {list}. اضغط الزر أعلاه مرة أخرى لاختيار أحدها.',
  r_no_alternatives: 'لا توجد أوقات متاحة في ذلك اليوم. اضغط الزر أعلاه مرة أخرى لاختيار يوم آخر.',
  r_booking_failed: 'عذرًا، تعذّر حجز هذا الموعد. يرجى التواصل معنا للحجز.',
  r_quote_failed: 'شكرًا لك! استلمنا طلبك.',
}

const fr: Record<FlowTextKey, string> = {
  b_service_title: 'Prendre rendez-vous',
  b_service_intro: 'Choisissez un service et un jour',
  b_service_label: 'Service',
  b_date_label: 'Jour',
  b_continue: 'Voir les créneaux',
  b_time_title: 'Choisissez une heure',
  b_time_label: 'Heure',
  b_book: 'Réserver',
  b_minutes: '{n} min',
  b_no_slots: 'Aucun créneau libre ce jour-là. Choisissez un autre jour.',
  b_bad_request: 'Une erreur est survenue. Veuillez réessayer.',
  q_details_title: 'Demander un devis',
  q_details_intro: 'Dites-nous ce dont vous avez besoin',
  q_product_label: 'Produit ou service',
  q_quantity_label: 'Quantité',
  q_budget_label: 'Budget',
  q_deadline_label: 'Pour le',
  q_notes_label: 'Détails',
  q_continue: 'Continuer',
  q_contact_title: 'Vos coordonnées',
  q_contact_intro: 'Comment vous joindre ?',
  q_send: 'Envoyer la demande',
  c_name_label: 'Votre nom',
  c_email_label: 'E-mail',
  c_notes_label: 'Remarques',
  m_booking_header: 'Réservez en ligne',
  m_booking_body: 'Choisissez un service et un créneau libre directement dans WhatsApp.',
  m_booking_cta: 'Réserver',
  m_quote_header: 'Obtenir un devis',
  m_quote_body: 'Dites-nous ce dont vous avez besoin et nous vous enverrons un devis.',
  m_quote_cta: 'Demander un devis',
  r_quote_received: 'Merci{name} ! Nous avons bien reçu votre demande de devis et revenons vers vous rapidement.',
  r_slot_taken: 'Désolé, {time} n’est plus disponible.',
  r_alternatives: 'Créneaux libres : {list}. Touchez à nouveau le bouton ci-dessus pour en choisir un.',
  r_no_alternatives: 'Aucun créneau libre ce jour-là. Touchez à nouveau le bouton ci-dessus pour choisir un autre jour.',
  r_booking_failed: 'Désolé, nous n’avons pas pu réserver ce rendez-vous. Contactez-nous pour réserver.',
  r_quote_failed: 'Merci ! Nous avons bien reçu votre demande.',
}

const tr: Record<FlowTextKey, string> = {
  b_service_title: 'Randevu al',
  b_service_intro: 'Bir hizmet ve gün seçin',
  b_service_label: 'Hizmet',
  b_date_label: 'Gün',
  b_continue: 'Boş saatleri gör',
  b_time_title: 'Saat seçin',
  b_time_label: 'Saat',
  b_book: 'Randevu al',
  b_minutes: '{n} dk',
  b_no_slots: 'O gün boş saat yok. Lütfen başka bir gün seçin.',
  b_bad_request: 'Bir sorun oluştu. Lütfen tekrar deneyin.',
  q_details_title: 'Teklif isteyin',
  q_details_intro: 'Neye ihtiyacınız olduğunu yazın',
  q_product_label: 'Ürün veya hizmet',
  q_quantity_label: 'Adet',
  q_budget_label: 'Bütçe',
  q_deadline_label: 'Son tarih',
  q_notes_label: 'Ayrıntılar',
  q_continue: 'Devam',
  q_contact_title: 'Bilgileriniz',
  q_contact_intro: 'Size nasıl ulaşalım?',
  q_send: 'Talebi gönder',
  c_name_label: 'Adınız',
  c_email_label: 'E-posta',
  c_notes_label: 'Notlar',
  m_booking_header: 'Online randevu',
  m_booking_body: 'Hizmetinizi ve boş bir saati doğrudan WhatsApp’ta seçin.',
  m_booking_cta: 'Randevu al',
  m_quote_header: 'Teklif alın',
  m_quote_body: 'İhtiyacınızı yazın, size bir teklif gönderelim.',
  m_quote_cta: 'Teklif iste',
  r_quote_received: 'Teşekkürler{name}! Teklif talebinizi aldık, en kısa sürede dönüş yapacağız.',
  r_slot_taken: 'Üzgünüz, {time} artık müsait değil.',
  r_alternatives: 'Boş saatler: {list}. Birini seçmek için yukarıdaki düğmeye tekrar dokunun.',
  r_no_alternatives: 'O gün boş saat yok. Başka bir gün seçmek için yukarıdaki düğmeye tekrar dokunun.',
  r_booking_failed: 'Üzgünüz, bu randevuyu oluşturamadık. Randevu için lütfen bizimle iletişime geçin.',
  r_quote_failed: 'Teşekkürler! Talebinizi aldık.',
}

export const FLOW_TEXTS: Record<FlowLang, Record<FlowTextKey, string>> = { en, ar, fr, tr }

export function flowText(lang: FlowLang, key: FlowTextKey, vars: Record<string, string | number | null | undefined> = {}): string {
  const s = (FLOW_TEXTS[lang] || en)[key] ?? en[key]
  return s.replace(/\{(\w+)\}/g, (_m, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])))
}

/** Default header / body / button of the message that carries the flow. */
export function defaultMessage(kind: 'booking' | 'quote', lang: FlowLang) {
  const p = kind === 'booking' ? 'm_booking' : 'm_quote'
  return {
    header_text: flowText(lang, `${p}_header` as FlowTextKey),
    body_text: flowText(lang, `${p}_body` as FlowTextKey),
    cta_text: flowText(lang, `${p}_cta` as FlowTextKey),
  }
}

/** Language names in their own language (the flow language, not the UI one). */
export const FLOW_LANG_NAMES: Record<string, string> = { en: 'English', ar: 'العربية', fr: 'Français', tr: 'Türkçe' }
