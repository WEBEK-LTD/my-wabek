// Maintenance mode: the page customers see instead of the dashboard. The text of
// the API answer is in lib/maintenance.ts.
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    title: 'We are doing maintenance',
    text: 'The dashboard is closed for a short time. Your messages, orders and automations keep running, and nothing is lost.',
    auto: 'This page opens by itself when we are done.',
    status: 'Service status', retry: 'Try again', sign_out: 'Sign out',
  },
  ar: {
    title: 'نُجري صيانة حاليًا',
    text: 'لوحة التحكم مغلقة لفترة قصيرة. رسائلك وطلباتك وأتمتتك مستمرة في العمل، ولن يضيع شيء.',
    auto: 'ستفتح هذه الصفحة تلقائيًا عند الانتهاء.',
    status: 'حالة الخدمة', retry: 'إعادة المحاولة', sign_out: 'تسجيل الخروج',
  },
  fr: {
    title: 'Maintenance en cours',
    text: 'Le tableau de bord est fermé pour un court moment. Vos messages, commandes et automatisations continuent, et rien n’est perdu.',
    auto: 'Cette page s’ouvrira toute seule une fois la maintenance terminée.',
    status: 'État du service', retry: 'Réessayer', sign_out: 'Se déconnecter',
  },
  tr: {
    title: 'Bakım yapıyoruz',
    text: 'Panel kısa bir süre için kapalı. Mesajlarınız, siparişleriniz ve otomasyonlarınız çalışmaya devam eder, hiçbir şey kaybolmaz.',
    auto: 'Bakım bitince bu sayfa kendiliğinden açılır.',
    status: 'Hizmet durumu', retry: 'Tekrar dene', sign_out: 'Çıkış yap',
  },
})
