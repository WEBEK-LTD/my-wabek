// components/journeys/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Journeys & landing pages',
    allow_journeys: 'Customer journeys', allow_journeys_desc: 'Visual journey builder with waits, branches, goals and versions',
    allow_flow_sandbox: 'Test sandbox', allow_flow_sandbox_desc: 'Simulate journeys, flows and chatbots; saved test cases',
    allow_landing_pages: 'Landing pages & link-in-bio', allow_landing_pages_desc: 'Block page builder on /p and /bio with lead forms',
    max_journeys: 'Active journeys', max_journey_enrolments_month: 'Journey enrolments per month',
    max_test_sends_day: 'Test sends per day', max_landing_pages: 'Landing pages',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'رحلات العملاء وصفحات الهبوط',
    allow_journeys: 'رحلات العملاء', allow_journeys_desc: 'منشئ رحلات مرئي مع الانتظار والتفرعات والأهداف والإصدارات',
    allow_flow_sandbox: 'بيئة الاختبار', allow_flow_sandbox_desc: 'محاكاة الرحلات والتدفقات والشات بوت مع حالات اختبار محفوظة',
    allow_landing_pages: 'صفحات الهبوط ورابط البايو', allow_landing_pages_desc: 'منشئ صفحات بالكتل على ‎/p و‎/bio مع نماذج جمع العملاء',
    max_journeys: 'الرحلات النشطة', max_journey_enrolments_month: 'التسجيلات في الرحلات شهريًا',
    max_test_sends_day: 'رسائل الاختبار يوميًا', max_landing_pages: 'صفحات الهبوط',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Parcours et pages d’atterrissage',
    allow_journeys: 'Parcours clients', allow_journeys_desc: 'Éditeur visuel avec attentes, branches, objectifs et versions',
    allow_flow_sandbox: 'Bac à sable de test', allow_flow_sandbox_desc: 'Simuler parcours, flux et chatbots ; cas de test enregistrés',
    allow_landing_pages: 'Pages d’atterrissage et lien en bio', allow_landing_pages_desc: 'Éditeur par blocs sur /p et /bio avec formulaires',
    max_journeys: 'Parcours actifs', max_journey_enrolments_month: 'Inscriptions aux parcours par mois',
    max_test_sends_day: 'Envois de test par jour', max_landing_pages: 'Pages d’atterrissage',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Yolculuklar ve açılış sayfaları',
    allow_journeys: 'Müşteri yolculukları', allow_journeys_desc: 'Beklemeler, dallar, hedefler ve sürümlerle görsel oluşturucu',
    allow_flow_sandbox: 'Test alanı', allow_flow_sandbox_desc: 'Yolculuk, akış ve sohbet botlarını simüle edin; kayıtlı test senaryoları',
    allow_landing_pages: 'Açılış sayfaları ve bio bağlantısı', allow_landing_pages_desc: '/p ve /bio üzerinde form içeren blok sayfa oluşturucu',
    max_journeys: 'Aktif yolculuklar', max_journey_enrolments_month: 'Aylık yolculuk kaydı',
    max_test_sends_day: 'Günlük test gönderimi', max_landing_pages: 'Açılış sayfaları',
    unlimited: 'Sınırsız',
  },
})
