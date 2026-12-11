// components/delivery/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Own delivery',
    allow_delivery: 'Delivery management', allow_delivery_desc: 'Couriers, routes, proof of delivery, live ETA and COD cash reconciliation',
    max_couriers: 'Active couriers',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'التوصيل الذاتي',
    allow_delivery: 'إدارة التوصيل', allow_delivery_desc: 'المندوبون والمسارات وإثبات التسليم ووقت الوصول المباشر وتسوية التحصيل النقدي',
    max_couriers: 'المندوبون النشطون',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Livraison interne',
    allow_delivery: 'Gestion des livraisons', allow_delivery_desc: 'Livreurs, tournées, preuve de livraison, heure d’arrivée en direct et rapprochement des espèces',
    max_couriers: 'Livreurs actifs',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Kendi teslimatınız',
    allow_delivery: 'Teslimat yönetimi', allow_delivery_desc: 'Kuryeler, rotalar, teslimat kanıtı, canlı varış saati ve kapıda ödeme nakit mutabakatı',
    max_couriers: 'Aktif kuryeler',
    unlimited: 'Sınırsız',
  },
})
