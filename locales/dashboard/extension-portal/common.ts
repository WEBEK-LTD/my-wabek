// Shared texts of the Chrome extension + customer portal dashboard pages.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    upgrade_title: '{feature} is not in your plan', upgrade_desc: 'Upgrade to Pro or Business to use it.', upgrade_cta: 'See plans',
    setup_title: 'Not set up yet', setup_desc: 'This feature is being set up on the server. Try again in a little while.',
    feature_extension: 'The Chrome extension', feature_portal: 'The customer portal',
    copied: 'Copied', copy: 'Copy', never: 'Never', save_failed: 'Could not save. Try again.',
  },
  ar: {
    upgrade_title: '{feature} غير متاحة في باقتك', upgrade_desc: 'رقِّ باقتك إلى Pro أو Business لاستخدامها.', upgrade_cta: 'عرض الباقات',
    setup_title: 'لم تُجهَّز بعد', setup_desc: 'يجري تجهيز هذه الميزة على الخادم. حاول بعد قليل.',
    feature_extension: 'إضافة Chrome', feature_portal: 'بوابة العملاء',
    copied: 'تم النسخ', copy: 'نسخ', never: 'أبدًا', save_failed: 'تعذّر الحفظ. حاول مرة أخرى.',
  },
  fr: {
    upgrade_title: '{feature} n’est pas inclus dans votre offre', upgrade_desc: 'Passez à Pro ou Business pour l’utiliser.', upgrade_cta: 'Voir les offres',
    setup_title: 'Pas encore prêt', setup_desc: 'Cette fonction est en cours d’installation sur le serveur. Réessayez dans un moment.',
    feature_extension: 'L’extension Chrome', feature_portal: 'Le portail client',
    copied: 'Copié', copy: 'Copier', never: 'Jamais', save_failed: 'Enregistrement impossible. Réessayez.',
  },
  tr: {
    upgrade_title: '{feature} paketinizde yok', upgrade_desc: 'Kullanmak için Pro veya Business’a yükseltin.', upgrade_cta: 'Paketleri gör',
    setup_title: 'Henüz hazır değil', setup_desc: 'Bu özellik sunucuda kuruluyor. Biraz sonra tekrar deneyin.',
    feature_extension: 'Chrome uzantısı', feature_portal: 'Müşteri portalı',
    copied: 'Kopyalandı', copy: 'Kopyala', never: 'Hiç', save_failed: 'Kaydedilemedi. Tekrar deneyin.',
  },
})
