// components/portal/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Chrome extension & customer portal',
    allow_chrome_extension: 'Chrome extension', allow_chrome_extension_desc: 'CRM side panel next to chats on WhatsApp Web',
    allow_customer_portal: 'Customer portal', allow_customer_portal_desc: 'Branded portal where customers sign in with a WhatsApp code',
    max_extension_devices: 'Paired browsers',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'إضافة Chrome وبوابة العملاء',
    allow_chrome_extension: 'إضافة Chrome', allow_chrome_extension_desc: 'لوحة CRM جانبية بجوار المحادثات في واتساب ويب',
    allow_customer_portal: 'بوابة العملاء', allow_customer_portal_desc: 'بوابة بعلامتك يدخلها العملاء برمز يصلهم على واتساب',
    max_extension_devices: 'المتصفحات المرتبطة',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Extension Chrome et portail client',
    allow_chrome_extension: 'Extension Chrome', allow_chrome_extension_desc: 'Panneau CRM à côté des discussions sur WhatsApp Web',
    allow_customer_portal: 'Portail client', allow_customer_portal_desc: 'Portail à vos couleurs, connexion par code WhatsApp',
    max_extension_devices: 'Navigateurs associés',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Chrome uzantısı ve müşteri portalı',
    allow_chrome_extension: 'Chrome uzantısı', allow_chrome_extension_desc: 'WhatsApp Web’de sohbetlerin yanında CRM paneli',
    allow_customer_portal: 'Müşteri portalı', allow_customer_portal_desc: 'Müşterilerin WhatsApp koduyla girdiği markalı portal',
    max_extension_devices: 'Eşleşmiş tarayıcılar',
    unlimited: 'Sınırsız',
  },
})
