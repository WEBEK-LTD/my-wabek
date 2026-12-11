// Public business card page (/card/<slug>) — field-team #119.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    chat: 'Chat on WhatsApp', call: 'Call', email: 'Email', save: 'Save contact', website: 'Website', share: 'Share', show_qr: 'Show QR code', hide_qr: 'Hide QR code',
    qr_hint: 'Scan to open this card', language: 'Language', not_found_title: 'Card not found', not_found_body: 'This card is no longer available. Ask the sender for a new link.',
    copied: 'Link copied', at: '{title} at {company}', socials: 'Social profiles', address: 'Address',
  },
  ar: {
    chat: 'تواصل عبر واتساب', call: 'اتصال', email: 'بريد إلكتروني', save: 'حفظ جهة الاتصال', website: 'الموقع', share: 'مشاركة', show_qr: 'عرض رمز QR', hide_qr: 'إخفاء رمز QR',
    qr_hint: 'امسح لفتح هذه البطاقة', language: 'اللغة', not_found_title: 'البطاقة غير موجودة', not_found_body: 'هذه البطاقة لم تعد متاحة. اطلب رابطًا جديدًا من المُرسِل.',
    copied: 'تم نسخ الرابط', at: '{title} في {company}', socials: 'حسابات التواصل', address: 'العنوان',
  },
  fr: {
    chat: 'Discuter sur WhatsApp', call: 'Appeler', email: 'E-mail', save: 'Enregistrer le contact', website: 'Site web', share: 'Partager', show_qr: 'Afficher le QR code', hide_qr: 'Masquer le QR code',
    qr_hint: 'Scannez pour ouvrir cette carte', language: 'Langue', not_found_title: 'Carte introuvable', not_found_body: 'Cette carte n’est plus disponible. Demandez un nouveau lien à l’expéditeur.',
    copied: 'Lien copié', at: '{title} chez {company}', socials: 'Réseaux sociaux', address: 'Adresse',
  },
  tr: {
    chat: 'WhatsApp’tan yaz', call: 'Ara', email: 'E-posta', save: 'Kişiyi kaydet', website: 'Web sitesi', share: 'Paylaş', show_qr: 'QR kodunu göster', hide_qr: 'QR kodunu gizle',
    qr_hint: 'Bu kartı açmak için tarayın', language: 'Dil', not_found_title: 'Kart bulunamadı', not_found_body: 'Bu kart artık kullanılamıyor. Gönderen kişiden yeni bir bağlantı isteyin.',
    copied: 'Bağlantı kopyalandı', at: '{company} · {title}', socials: 'Sosyal profiller', address: 'Adres',
  },
})
