// components/portal/usePortalFileShare.ts (customer file library)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: { show: 'Show in customer portal', hide: 'Hide from customer portal', badge: 'In portal', shared_on: 'The customer can now see this file in their portal', shared_off: 'Hidden from the customer portal', failed: 'Could not update the file' },
  ar: { show: 'إظهار في بوابة العميل', hide: 'إخفاء من بوابة العميل', badge: 'في البوابة', shared_on: 'يستطيع العميل الآن رؤية هذا الملف في بوابته', shared_off: 'أُخفي من بوابة العميل', failed: 'تعذّر تحديث الملف' },
  fr: { show: 'Afficher dans le portail client', hide: 'Masquer du portail client', badge: 'Dans le portail', shared_on: 'Le client voit maintenant ce fichier', shared_off: 'Masqué du portail client', failed: 'Mise à jour impossible' },
  tr: { show: 'Müşteri portalında göster', hide: 'Müşteri portalından gizle', badge: 'Portalda', shared_on: 'Müşteri artık bu dosyayı portalında görebilir', shared_off: 'Müşteri portalından gizlendi', failed: 'Dosya güncellenemedi' },
})
