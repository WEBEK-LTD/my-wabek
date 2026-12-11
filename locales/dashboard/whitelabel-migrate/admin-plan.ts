// components/whitelabel-migrate/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Migration service',
    allow_migration_service: 'Migration service', allow_migration_service_desc: 'The WABEK team moves the account’s data from another CRM',
    max_migration_projects: 'Open migration projects', unlimited: 'Unlimited',
  },
  ar: {
    section: 'خدمة نقل البيانات',
    allow_migration_service: 'خدمة نقل البيانات', allow_migration_service_desc: 'فريق WABEK ينقل بيانات الحساب من نظام CRM آخر',
    max_migration_projects: 'مشاريع النقل المفتوحة', unlimited: 'غير محدود',
  },
  fr: {
    section: 'Service de migration',
    allow_migration_service: 'Service de migration', allow_migration_service_desc: 'L’équipe WABEK transfère les données depuis un autre CRM',
    max_migration_projects: 'Projets de migration ouverts', unlimited: 'Illimité',
  },
  tr: {
    section: 'Taşıma hizmeti',
    allow_migration_service: 'Taşıma hizmeti', allow_migration_service_desc: 'WABEK ekibi hesabın verilerini başka bir CRM’den taşır',
    max_migration_projects: 'Açık taşıma projeleri', unlimited: 'Sınırsız',
  },
})
