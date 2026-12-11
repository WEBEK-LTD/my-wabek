// components/whitelabel-migrate/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Branded app & migration',
    allow_branded_app: 'Branded mobile app', allow_branded_app_desc: 'Resellers request an iOS / Android app under their own brand',
    allow_migration_service: 'Migration service', allow_migration_service_desc: 'The WABEK team moves the account’s data from another CRM',
    max_branded_apps: 'Branded apps', max_migration_projects: 'Open migration projects', unlimited: 'Unlimited',
  },
  ar: {
    section: 'التطبيق باسم العلامة ونقل البيانات',
    allow_branded_app: 'تطبيق جوال باسم العلامة', allow_branded_app_desc: 'يطلب الموزّع تطبيق iOS / Android باسم علامته التجارية',
    allow_migration_service: 'خدمة نقل البيانات', allow_migration_service_desc: 'فريق WABEK ينقل بيانات الحساب من نظام CRM آخر',
    max_branded_apps: 'التطبيقات باسم العلامة', max_migration_projects: 'مشاريع النقل المفتوحة', unlimited: 'غير محدود',
  },
  fr: {
    section: 'Application de marque et migration',
    allow_branded_app: 'Application mobile de marque', allow_branded_app_desc: 'Les revendeurs demandent une app iOS / Android à leur marque',
    allow_migration_service: 'Service de migration', allow_migration_service_desc: 'L’équipe WABEK transfère les données depuis un autre CRM',
    max_branded_apps: 'Applications de marque', max_migration_projects: 'Projets de migration ouverts', unlimited: 'Illimité',
  },
  tr: {
    section: 'Markalı uygulama ve taşıma',
    allow_branded_app: 'Markalı mobil uygulama', allow_branded_app_desc: 'Bayiler kendi markalarıyla iOS / Android uygulaması ister',
    allow_migration_service: 'Taşıma hizmeti', allow_migration_service_desc: 'WABEK ekibi hesabın verilerini başka bir CRM’den taşır',
    max_branded_apps: 'Markalı uygulamalar', max_migration_projects: 'Açık taşıma projeleri', unlimited: 'Sınırsız',
  },
})
