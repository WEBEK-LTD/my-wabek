// Public landing pages and link-in-bio (/p/<slug>, /bio/<slug>) — the page's own language is used.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    order_wa: 'Order on WhatsApp', order_text: 'Hello! I would like to order: {name}', view: 'View', book: 'Book now', chat: 'Chat on WhatsApp',
    send: 'Send', sending: 'Sending…', thanks: 'Thank you! We will contact you on WhatsApp shortly.', required: 'Required',
    invalid_phone: 'Enter your WhatsApp number with the country code.', invalid_email: 'Enter a valid email.', invalid_value: 'Check this field.',
    error_generic: 'Something went wrong. Please try again.', too_many: 'Too many attempts. Please wait a minute.', select: 'Choose…',
    booking_missing: 'Set up your booking page in Appointments → Settings to show this button.', no_reviews: 'Pick reviews from your customers to show them here.',
    no_products: 'Pick products from your catalog to show them here.', no_links: 'Add your links.', powered: 'Made with WABEK',
    not_found: 'This page is not available', not_found_desc: 'The link may be wrong, or the page is no longer published.', rating: '{n} out of 5', website: 'Website',
  },
  ar: {
    order_wa: 'اطلب عبر واتساب', order_text: 'مرحبًا! أرغب في طلب: {name}', view: 'عرض', book: 'احجز الآن', chat: 'تواصل عبر واتساب',
    send: 'إرسال', sending: 'جارٍ الإرسال…', thanks: 'شكرًا لك! سنتواصل معك عبر واتساب قريبًا.', required: 'مطلوب',
    invalid_phone: 'أدخل رقم واتساب مع رمز الدولة.', invalid_email: 'أدخل بريدًا إلكترونيًا صحيحًا.', invalid_value: 'تحقق من هذا الحقل.',
    error_generic: 'حدث خطأ ما. يرجى المحاولة مرة أخرى.', too_many: 'محاولات كثيرة. يرجى الانتظار دقيقة.', select: 'اختر…',
    booking_missing: 'أعدّ صفحة الحجز من المواعيد ← الإعدادات لإظهار هذا الزر.', no_reviews: 'اختر تقييمات من عملائك لعرضها هنا.',
    no_products: 'اختر منتجات من كتالوجك لعرضها هنا.', no_links: 'أضف روابطك.', powered: 'صُنعت باستخدام WABEK',
    not_found: 'هذه الصفحة غير متاحة', not_found_desc: 'قد يكون الرابط خاطئًا أو أن الصفحة لم تعد منشورة.', rating: '{n} من 5', website: 'الموقع',
  },
  fr: {
    order_wa: 'Commander sur WhatsApp', order_text: 'Bonjour ! Je voudrais commander : {name}', view: 'Voir', book: 'Réserver', chat: 'Discuter sur WhatsApp',
    send: 'Envoyer', sending: 'Envoi…', thanks: 'Merci ! Nous vous contactons très vite sur WhatsApp.', required: 'Obligatoire',
    invalid_phone: 'Saisissez votre numéro WhatsApp avec l’indicatif.', invalid_email: 'Saisissez un e-mail valide.', invalid_value: 'Vérifiez ce champ.',
    error_generic: 'Une erreur est survenue. Réessayez.', too_many: 'Trop d’essais. Patientez une minute.', select: 'Choisir…',
    booking_missing: 'Configurez votre page de réservation dans Rendez-vous → Paramètres pour afficher ce bouton.', no_reviews: 'Choisissez des avis de vos clients à afficher ici.',
    no_products: 'Choisissez des produits de votre catalogue.', no_links: 'Ajoutez vos liens.', powered: 'Créé avec WABEK',
    not_found: 'Cette page n’est pas disponible', not_found_desc: 'Le lien est peut-être erroné ou la page n’est plus publiée.', rating: '{n} sur 5', website: 'Site web',
  },
  tr: {
    order_wa: 'WhatsApp’tan sipariş ver', order_text: 'Merhaba! Şunu sipariş etmek istiyorum: {name}', view: 'Görüntüle', book: 'Randevu al', chat: 'WhatsApp’tan yazın',
    send: 'Gönder', sending: 'Gönderiliyor…', thanks: 'Teşekkürler! Kısa süre içinde WhatsApp’tan size ulaşacağız.', required: 'Zorunlu',
    invalid_phone: 'WhatsApp numaranızı ülke koduyla girin.', invalid_email: 'Geçerli bir e-posta girin.', invalid_value: 'Bu alanı kontrol edin.',
    error_generic: 'Bir şeyler ters gitti. Lütfen tekrar deneyin.', too_many: 'Çok fazla deneme. Lütfen bir dakika bekleyin.', select: 'Seçin…',
    booking_missing: 'Bu düğmeyi göstermek için Randevular → Ayarlar’dan rezervasyon sayfanızı kurun.', no_reviews: 'Burada göstermek için müşteri yorumlarınızı seçin.',
    no_products: 'Kataloğunuzdan ürün seçin.', no_links: 'Bağlantılarınızı ekleyin.', powered: 'WABEK ile yapıldı',
    not_found: 'Bu sayfa kullanılamıyor', not_found_desc: 'Bağlantı yanlış olabilir veya sayfa artık yayında değil.', rating: '5 üzerinden {n}', website: 'Web sitesi',
  },
})
