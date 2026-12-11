// components/appointments/AdminPlanFields.tsx (admin plan editor)
import { defineMessages } from '@/lib/i18n-local'

export default defineMessages({
  en: {
    section: 'Scheduling',
    allow_appointments: 'Appointments', allow_appointments_desc: 'Calendar, booking page, WhatsApp booking, reminders, waitlist',
    allow_booking_deposits: 'Deposits & paid tickets', allow_booking_deposits_desc: 'Payment links on the account’s own Stripe',
    allow_queue: 'Queue & QR tickets', allow_queue_desc: 'Take-a-number with WhatsApp updates',
    allow_events: 'Events', allow_events_desc: 'Registration, QR tickets and check-in',
    allow_google_calendar_sync: 'Google Calendar sync', allow_google_calendar_sync_desc: 'Two-way sync per staff member',
    max_booking_staff: 'Bookable staff', max_queue_lines: 'Queues', max_events_month: 'Events per month',
    unlimited: 'Unlimited',
  },
  ar: {
    section: 'المواعيد',
    allow_appointments: 'المواعيد', allow_appointments_desc: 'التقويم وصفحة الحجز والحجز عبر واتساب والتذكيرات وقائمة الانتظار',
    allow_booking_deposits: 'العربون والتذاكر المدفوعة', allow_booking_deposits_desc: 'روابط دفع عبر حساب Stripe الخاص بالعميل',
    allow_queue: 'الطابور وتذاكر QR', allow_queue_desc: 'سحب رقم مع تحديثات عبر واتساب',
    allow_events: 'الفعاليات', allow_events_desc: 'التسجيل وتذاكر QR وتسجيل الحضور',
    allow_google_calendar_sync: 'مزامنة تقويم Google', allow_google_calendar_sync_desc: 'مزامنة في الاتجاهين لكل موظف',
    max_booking_staff: 'الموظفون القابلون للحجز', max_queue_lines: 'الطوابير', max_events_month: 'الفعاليات شهريًا',
    unlimited: 'غير محدود',
  },
  fr: {
    section: 'Rendez-vous',
    allow_appointments: 'Rendez-vous', allow_appointments_desc: 'Agenda, page de réservation, réservation WhatsApp, rappels, liste d’attente',
    allow_booking_deposits: 'Acomptes et billets payants', allow_booking_deposits_desc: 'Liens de paiement sur le Stripe du compte',
    allow_queue: 'File d’attente et tickets QR', allow_queue_desc: 'Prise de numéro avec suivi WhatsApp',
    allow_events: 'Événements', allow_events_desc: 'Inscriptions, billets QR et contrôle d’entrée',
    allow_google_calendar_sync: 'Synchro Google Agenda', allow_google_calendar_sync_desc: 'Synchro bidirectionnelle par collaborateur',
    max_booking_staff: 'Collaborateurs réservables', max_queue_lines: 'Files d’attente', max_events_month: 'Événements par mois',
    unlimited: 'Illimité',
  },
  tr: {
    section: 'Randevular',
    allow_appointments: 'Randevular', allow_appointments_desc: 'Takvim, rezervasyon sayfası, WhatsApp randevu, hatırlatma, bekleme listesi',
    allow_booking_deposits: 'Kapora ve ücretli biletler', allow_booking_deposits_desc: 'Hesabın kendi Stripe’ı ile ödeme bağlantıları',
    allow_queue: 'Sıra ve QR biletler', allow_queue_desc: 'WhatsApp bildirimli sıra numarası',
    allow_events: 'Etkinlikler', allow_events_desc: 'Kayıt, QR bilet ve giriş kontrolü',
    allow_google_calendar_sync: 'Google Takvim senkronu', allow_google_calendar_sync_desc: 'Personel başına çift yönlü senkron',
    max_booking_staff: 'Randevu alan personel', max_queue_lines: 'Sıralar', max_events_month: 'Aylık etkinlik',
    unlimited: 'Sınırsız',
  },
})
