// components/field-team/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Field team',
    allow_business_cards: 'Business cards', allow_business_cards_desc: 'Public card per rep, vCard, QR, WhatsApp leads per rep',
    allow_kiosk: 'Shop tablet (kiosk)', allow_kiosk_desc: 'Check-in, loyalty sign-up, feedback and catalog on a paired tablet',
    allow_warranty_labels: 'Warranty QR labels', allow_warranty_labels_desc: 'Printable serial labels, fake / duplicate checks, scan analytics',
    allow_field_map: 'Customer map & visits', allow_field_map_desc: 'Map, route planning, GPS check-in, offline mobile visits',
    allow_team_challenges: 'Team challenges', allow_team_challenges_desc: 'Contests with live leaderboard, badges and approved rewards',
    max_business_cards: 'Business cards', max_kiosk_devices: 'Paired tablets', max_warranty_serials_month: 'Label serials per month',
    max_geocodes_month: 'Address look-ups per month', max_active_challenges: 'Running challenges',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'الفريق الميداني',
    allow_business_cards: 'بطاقات العمل', allow_business_cards_desc: 'بطاقة عامة لكل مندوب وملف vCard ورمز QR وعملاء واتساب لكل مندوب',
    allow_kiosk: 'جهاز المتجر (الكشك)', allow_kiosk_desc: 'تسجيل الحضور والانضمام للولاء والتقييم والكتالوج على جهاز مقترن',
    allow_warranty_labels: 'ملصقات ضمان QR', allow_warranty_labels_desc: 'ملصقات أرقام تسلسلية للطباعة وكشف المكرر والمزيف وتحليلات المسح',
    allow_field_map: 'خريطة العملاء والزيارات', allow_field_map_desc: 'خريطة وتخطيط المسار وتسجيل حضور بالموقع وزيارات بدون إنترنت',
    allow_team_challenges: 'تحديات الفريق', allow_team_challenges_desc: 'منافسات بلوحة متصدرين مباشرة وشارات ومكافآت بموافقة المدير',
    max_business_cards: 'بطاقات العمل', max_kiosk_devices: 'الأجهزة المقترنة', max_warranty_serials_month: 'أرقام الملصقات شهريًا',
    max_geocodes_month: 'عمليات البحث عن العناوين شهريًا', max_active_challenges: 'التحديات الجارية',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Équipe terrain',
    allow_business_cards: 'Cartes de visite', allow_business_cards_desc: 'Carte publique par commercial, vCard, QR, prospects WhatsApp par commercial',
    allow_kiosk: 'Tablette boutique (kiosque)', allow_kiosk_desc: 'Accueil, inscription fidélité, avis et catalogue sur une tablette appairée',
    allow_warranty_labels: 'Étiquettes de garantie QR', allow_warranty_labels_desc: 'Étiquettes de numéros de série, contrôle des doublons et contrefaçons, statistiques de scan',
    allow_field_map: 'Carte clients et visites', allow_field_map_desc: 'Carte, tournée optimisée, pointage GPS, visites hors ligne sur mobile',
    allow_team_challenges: 'Challenges d’équipe', allow_team_challenges_desc: 'Concours avec classement en direct, badges et récompenses validées',
    max_business_cards: 'Cartes de visite', max_kiosk_devices: 'Tablettes appairées', max_warranty_serials_month: 'Numéros d’étiquettes par mois',
    max_geocodes_month: 'Recherches d’adresses par mois', max_active_challenges: 'Challenges en cours',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Saha ekibi',
    allow_business_cards: 'Kartvizitler', allow_business_cards_desc: 'Temsilci başına herkese açık kart, vCard, QR, temsilci başına WhatsApp müşterileri',
    allow_kiosk: 'Mağaza tableti (kiosk)', allow_kiosk_desc: 'Eşleştirilmiş tablette giriş, sadakat kaydı, geri bildirim ve katalog',
    allow_warranty_labels: 'Garanti QR etiketleri', allow_warranty_labels_desc: 'Yazdırılabilir seri etiketleri, sahte / mükerrer kontrolü, tarama analizi',
    allow_field_map: 'Müşteri haritası ve ziyaretler', allow_field_map_desc: 'Harita, rota planlama, GPS ile giriş, çevrimdışı mobil ziyaretler',
    allow_team_challenges: 'Ekip yarışmaları', allow_team_challenges_desc: 'Canlı sıralama, rozetler ve onaylı ödüllerle yarışmalar',
    max_business_cards: 'Kartvizitler', max_kiosk_devices: 'Eşleştirilmiş tabletler', max_warranty_serials_month: 'Aylık etiket seri numarası',
    max_geocodes_month: 'Aylık adres sorgusu', max_active_challenges: 'Devam eden yarışmalar',
    unlimited: 'Sınırsız',
  },
})
