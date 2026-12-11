// components/insights/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Customer insights & B2B',
    allow_churn_forecast: 'Churn & revenue forecast', allow_churn_forecast_desc: 'Churn risk per customer, next-month forecast, win-back',
    allow_rfm: 'RFM segments & CLV', allow_rfm_desc: 'Champions, loyal, at risk… usable as campaign audiences',
    allow_photo_reco: 'Product match from a photo', allow_photo_reco_desc: 'A vision model reads customer pictures and suggests catalog products',
    allow_companies: 'Companies (B2B)', allow_companies_desc: 'Companies with contacts, deals and roll-ups',
    allow_branches: 'Branches & regions', allow_branches_desc: 'Branches, branch teams and branch filters',
    allow_custom_objects: 'Custom objects', allow_custom_objects_desc: 'Account-defined records (Property, Car, Course…)',
    max_photo_reco_month: 'Photos read per month', max_companies: 'Companies', max_branches: 'Branches', max_custom_objects: 'Custom object types',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'تحليلات العملاء والشركات',
    allow_churn_forecast: 'توقّع الفقد والإيرادات', allow_churn_forecast_desc: 'خطر فقد كل عميل وتوقّع الشهر القادم واسترجاع العملاء',
    allow_rfm: 'شرائح RFM وقيمة العميل', allow_rfm_desc: 'الأبطال والأوفياء والمعرّضون للفقد… كجماهير للحملات',
    allow_photo_reco: 'اقتراح المنتجات من الصور', allow_photo_reco_desc: 'نموذج رؤية يقرأ صور العملاء ويقترح منتجات من الكتالوج',
    allow_companies: 'الشركات (B2B)', allow_companies_desc: 'الشركات مع جهات الاتصال والصفقات والملخّصات',
    allow_branches: 'الفروع والمناطق', allow_branches_desc: 'الفروع وفرق الفروع وتصفية البيانات حسب الفرع',
    allow_custom_objects: 'الكائنات المخصّصة', allow_custom_objects_desc: 'سجلات يحدّدها الحساب (عقار، سيارة، دورة…)',
    max_photo_reco_month: 'الصور المقروءة شهريًا', max_companies: 'الشركات', max_branches: 'الفروع', max_custom_objects: 'أنواع الكائنات المخصّصة',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Analyses clients et B2B',
    allow_churn_forecast: 'Attrition et prévisions', allow_churn_forecast_desc: 'Risque d’attrition par client, prévision du mois prochain, reconquête',
    allow_rfm: 'Segments RFM et valeur client', allow_rfm_desc: 'Champions, fidèles, à risque… utilisables comme audiences',
    allow_photo_reco: 'Produits à partir d’une photo', allow_photo_reco_desc: 'Un modèle de vision lit les photos des clients et suggère des produits',
    allow_companies: 'Entreprises (B2B)', allow_companies_desc: 'Entreprises avec contacts, affaires et synthèses',
    allow_branches: 'Agences et régions', allow_branches_desc: 'Agences, équipes d’agence et filtres par agence',
    allow_custom_objects: 'Objets personnalisés', allow_custom_objects_desc: 'Fiches définies par le compte (bien, voiture, cours…)',
    max_photo_reco_month: 'Photos lues par mois', max_companies: 'Entreprises', max_branches: 'Agences', max_custom_objects: 'Types d’objets',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Müşteri analizleri ve B2B',
    allow_churn_forecast: 'Kayıp ve gelir tahmini', allow_churn_forecast_desc: 'Müşteri başına kayıp riski, gelecek ay tahmini, geri kazanma',
    allow_rfm: 'RFM segmentleri ve CLV', allow_rfm_desc: 'Şampiyonlar, sadıklar, risk altındakiler… kampanya kitlesi olarak',
    allow_photo_reco: 'Fotoğraftan ürün önerisi', allow_photo_reco_desc: 'Görüntü modeli müşteri fotoğraflarını okuyup katalogdan ürün önerir',
    allow_companies: 'Şirketler (B2B)', allow_companies_desc: 'Kişiler, fırsatlar ve özetlerle şirketler',
    allow_branches: 'Şubeler ve bölgeler', allow_branches_desc: 'Şubeler, şube ekipleri ve şube filtreleri',
    allow_custom_objects: 'Özel nesneler', allow_custom_objects_desc: 'Hesabın tanımladığı kayıtlar (Mülk, Araç, Kurs…)',
    max_photo_reco_month: 'Aylık okunan fotoğraf', max_companies: 'Şirketler', max_branches: 'Şubeler', max_custom_objects: 'Özel nesne türleri',
    unlimited: 'Sınırsız',
  },
})
