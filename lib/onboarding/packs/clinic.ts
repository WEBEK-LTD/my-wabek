// Industry template pack: clinics (medical and dental practices).
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'clinic',
  version: 1,
  icon: 'heart',
  accent: '#0D9488',
  name: { en: 'Clinic', ar: 'العيادات', fr: 'Cabinet médical', tr: 'Klinik' },
  description: {
    en: 'Guide patients from first message to completed treatment, book appointments and send reminders that reduce no-shows.',
    ar: 'رافق المرضى من أول رسالة حتى إتمام العلاج، واحجز المواعيد وأرسل تذكيرات تقلل حالات التغيب.',
    fr: 'Accompagnez vos patients du premier message à la fin du traitement, planifiez les rendez-vous et envoyez des rappels qui limitent les absences.',
    tr: 'Hastaları ilk mesajdan tedavinin tamamlanmasına kadar takip edin, randevu oluşturun ve gelmeme oranını azaltan hatırlatmalar gönderin.',
  },
  pipelines: [
    {
      key: 'patients',
      name: { en: 'Patient journey', ar: 'رحلة المريض', fr: 'Parcours patient', tr: 'Hasta yolculuğu' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Appointment requested', ar: 'طلب موعد', fr: 'Rendez-vous demandé', tr: 'Randevu istendi' }, color: '#0EA5E9', probability: 25 },
        { name: { en: 'Appointment booked', ar: 'موعد محجوز', fr: 'Rendez-vous fixé', tr: 'Randevu verildi' }, color: '#6366F1', probability: 50 },
        { name: { en: 'Consultation done', ar: 'تمت الاستشارة', fr: 'Consultation effectuée', tr: 'Muayene yapıldı' }, color: '#F59E0B', probability: 70 },
        { name: { en: 'Treatment plan accepted', ar: 'خطة العلاج مقبولة', fr: 'Plan de traitement accepté', tr: 'Tedavi planı onaylandı' }, color: '#F97316', probability: 85 },
        { name: { en: 'Treatment completed', ar: 'اكتمل العلاج', fr: 'Traitement terminé', tr: 'Tedavi tamamlandı' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    {
      key: 'visit_type', type: 'select',
      label: { en: 'Visit type', ar: 'نوع الزيارة', fr: 'Type de visite', tr: 'Ziyaret türü' },
      options: {
        en: ['First visit', 'Follow-up', 'Routine check-up'],
        ar: ['زيارة أولى', 'متابعة', 'فحص دوري'],
        fr: ['Première visite', 'Suivi', 'Contrôle de routine'],
        tr: ['İlk ziyaret', 'Kontrol', 'Rutin muayene'],
      },
    },
    { key: 'preferred_doctor', type: 'text', label: { en: 'Preferred doctor', ar: 'الطبيب المفضل', fr: 'Médecin souhaité', tr: 'Tercih edilen doktor' } },
    { key: 'insurance_provider', type: 'text', label: { en: 'Insurance provider', ar: 'شركة التأمين', fr: 'Assurance / mutuelle', tr: 'Sigorta şirketi' } },
    { key: 'date_of_birth', type: 'date', label: { en: 'Date of birth', ar: 'تاريخ الميلاد', fr: 'Date de naissance', tr: 'Doğum tarihi' } },
    { key: 'last_visit', type: 'date', label: { en: 'Last visit', ar: 'آخر زيارة', fr: 'Dernière visite', tr: 'Son ziyaret' } },
  ],
  lifecycle: {
    lead: { en: 'Inquiry', ar: 'استفسار', fr: 'Demande', tr: 'Talep' },
    customer: { en: 'Patient', ar: 'مريض', fr: 'Patient', tr: 'Hasta' },
    repeat: { en: 'Returning patient', ar: 'مريض دائم', fr: 'Patient régulier', tr: 'Düzenli hasta' },
    at_risk: { en: 'Overdue for check-up', ar: 'متأخر عن الفحص', fr: 'Contrôle en retard', tr: 'Kontrolü gecikmiş' },
  },
  tags: [
    { key: 'new_patient', name: { en: 'new-patient', ar: 'مريض-جديد', fr: 'nouveau-patient', tr: 'yeni-hasta' } },
    { key: 'follow_up', name: { en: 'follow-up', ar: 'متابعة', fr: 'suivi', tr: 'kontrol' } },
    { key: 'insurance', name: { en: 'insurance', ar: 'تأمين', fr: 'assurance', tr: 'sigorta' } },
    { key: 'appointment_request', name: { en: 'appointment-request', ar: 'طلب-موعد', fr: 'demande-rdv', tr: 'randevu-talebi' } },
  ],
  quickReplies: [
    {
      key: 'book', shortcut: 'book',
      title: { en: 'Book an appointment', ar: 'حجز موعد', fr: 'Prendre rendez-vous', tr: 'Randevu oluştur' },
      message: {
        en: 'We would be happy to book you in. Please send your full name, the reason for your visit and two days and times that suit you.',
        ar: 'يسعدنا حجز موعد لك. أرسل لنا اسمك الكامل وسبب الزيارة ويومين ووقتين يناسبانك.',
        fr: 'Avec plaisir. Envoyez-nous votre nom complet, le motif de la consultation et deux jours et horaires qui vous conviennent.',
        tr: 'Size memnuniyetle randevu oluşturalım. Lütfen adınızı soyadınızı, ziyaret nedeninizi ve size uyan iki gün ve saati gönderin.',
      },
    },
    {
      key: 'prepare', shortcut: 'prep',
      title: { en: 'Before your visit', ar: 'قبل موعدك', fr: 'Avant votre visite', tr: 'Ziyaretinizden önce' },
      message: {
        en: 'Please arrive about 10 minutes early and bring your ID, your insurance card if you have one, and any previous reports or prescriptions.',
        ar: 'يرجى الحضور قبل الموعد بنحو 10 دقائق، مع إحضار الهوية وبطاقة التأمين إن وجدت وأي تقارير أو وصفات سابقة.',
        fr: 'Merci d’arriver environ 10 minutes en avance avec votre pièce d’identité, votre carte d’assurance si vous en avez une et vos comptes rendus ou ordonnances précédents.',
        tr: 'Lütfen yaklaşık 10 dakika erken gelin; kimliğinizi, varsa sigorta kartınızı ve önceki rapor veya reçetelerinizi getirin.',
      },
    },
    {
      key: 'insurance', shortcut: 'insurance',
      title: { en: 'Insurance question', ar: 'سؤال عن التأمين', fr: 'Question sur l’assurance', tr: 'Sigorta sorusu' },
      message: {
        en: 'Please send us the name of your insurance provider and a photo of your card, and our team will check your coverage and get back to you.',
        ar: 'أرسل لنا اسم شركة التأمين وصورة من بطاقتك، وسيتحقق فريقنا من التغطية ويعود إليك.',
        fr: 'Envoyez-nous le nom de votre assurance et une photo de votre carte : notre équipe vérifie votre prise en charge et revient vers vous.',
        tr: 'Lütfen sigorta şirketinizin adını ve kartınızın fotoğrafını gönderin; ekibimiz kapsamınızı kontrol edip size dönüş yapsın.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'appointment_reminder', name: 'clinic_appointment_reminder', category: 'UTILITY',
      body: {
        en: 'Hello {{1}}, this is a reminder of your appointment with {{2}} on {{3}}. Please reply to this message if you need to reschedule.',
        ar: 'مرحبًا {{1}}، نذكّرك بموعدك مع {{2}} بتاريخ {{3}}. يرجى الرد على هذه الرسالة إذا احتجت إلى تغيير الموعد.',
        fr: 'Bonjour {{1}}, nous vous rappelons votre rendez-vous avec {{2}} le {{3}}. Répondez à ce message si vous devez le déplacer.',
        tr: 'Merhaba {{1}}, {{3}} tarihinde {{2}} ile olan randevunuzu hatırlatırız. Değiştirmeniz gerekirse lütfen bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Patient name', ar: 'اسم المريض', fr: 'Nom du patient', tr: 'Hasta adı' },
        { en: 'Doctor name', ar: 'اسم الطبيب', fr: 'Nom du médecin', tr: 'Doktor adı' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'checkup_recall', name: 'clinic_checkup_recall', category: 'MARKETING',
      body: {
        en: 'Hello {{1}}, it has been a while since your last visit to {{2}}. Would you like us to book your next routine check-up?',
        ar: 'مرحبًا {{1}}، مضى بعض الوقت على زيارتك الأخيرة إلى {{2}}. هل تود أن نحجز لك موعد الفحص الدوري القادم؟',
        fr: 'Bonjour {{1}}, votre dernière visite chez {{2}} remonte à un moment. Souhaitez-vous que nous planifiions votre prochain contrôle ?',
        tr: 'Merhaba {{1}}, {{2}} kliniğine son ziyaretinizin üzerinden bir süre geçti. Bir sonraki rutin kontrolünüz için randevu oluşturalım mı?',
      },
      variables: [
        { en: 'Patient name', ar: 'اسم المريض', fr: 'Nom du patient', tr: 'Hasta adı' },
        { en: 'Clinic name', ar: 'اسم العيادة', fr: 'Nom du cabinet', tr: 'Klinik adı' },
      ],
    },
  ],
  automations: [
    {
      key: 'booking_request', tag: 'appointment_request',
      name: { en: 'Appointment request', ar: 'طلب موعد', fr: 'Demande de rendez-vous', tr: 'Randevu talebi' },
      keywords: { en: 'appointment, book, booking, visit', ar: 'موعد, حجز, احجز, كشف', fr: 'rendez-vous, rdv, réserver, consultation', tr: 'randevu, muayene, rezervasyon' },
      reply: {
        en: 'Thank you for contacting us! Please send your full name, the reason for your visit and your preferred days and times, and our team will confirm your appointment here.',
        ar: 'شكرًا لتواصلك معنا! أرسل اسمك الكامل وسبب الزيارة والأيام والأوقات المناسبة لك، وسيؤكد فريقنا موعدك هنا.',
        fr: 'Merci de nous avoir contactés ! Envoyez votre nom complet, le motif de la consultation et vos disponibilités : notre équipe confirmera votre rendez-vous ici.',
        tr: 'Bize ulaştığınız için teşekkürler! Adınızı soyadınızı, ziyaret nedeninizi ve uygun gün ve saatlerinizi gönderin; ekibimiz randevunuzu buradan onaylasın.',
      },
    },
    {
      key: 'insurance_question', tag: 'insurance',
      name: { en: 'Insurance question', ar: 'سؤال عن التأمين', fr: 'Question d’assurance', tr: 'Sigorta sorusu' },
      keywords: { en: 'insurance, coverage, covered', ar: 'تأمين, التأمين, تغطية', fr: 'assurance, mutuelle, remboursement', tr: 'sigorta, sigortalı, kapsam' },
      reply: {
        en: 'Please send the name of your insurance provider and a photo of your insurance card. Our team will check your coverage and reply as soon as possible.',
        ar: 'يرجى إرسال اسم شركة التأمين وصورة من بطاقة التأمين. سيتحقق فريقنا من التغطية ويرد عليك في أقرب وقت.',
        fr: 'Envoyez le nom de votre assurance et une photo de votre carte. Notre équipe vérifie votre prise en charge et vous répond au plus vite.',
        tr: 'Lütfen sigorta şirketinizin adını ve sigorta kartınızın fotoğrafını gönderin. Ekibimiz kapsamınızı kontrol edip en kısa sürede yanıt verecek.',
      },
    },
  ],
  services: [
    {
      key: 'consultation',
      name: { en: 'Consultation', ar: 'استشارة', fr: 'Consultation', tr: 'Muayene' },
      description: {
        en: 'A visit with one of our doctors.',
        ar: 'زيارة لدى أحد أطبائنا.',
        fr: 'Une consultation avec l’un de nos médecins.',
        tr: 'Doktorlarımızdan biriyle görüşme.',
      },
      duration_min: 30, price: 0,
    },
    {
      key: 'follow_up',
      name: { en: 'Follow-up visit', ar: 'زيارة متابعة', fr: 'Visite de suivi', tr: 'Kontrol ziyareti' },
      duration_min: 20, price: 0,
    },
    {
      key: 'checkup',
      name: { en: 'Routine check-up', ar: 'فحص دوري', fr: 'Contrôle de routine', tr: 'Rutin kontrol' },
      duration_min: 45, price: 0,
    },
  ],
  articles: [
    {
      key: 'first_visit',
      title: { en: 'Preparing for your first visit', ar: 'الاستعداد لزيارتك الأولى', fr: 'Préparer votre première visite', tr: 'İlk ziyaretinize hazırlık' },
      body: {
        en: '1. Book your appointment on WhatsApp; our team confirms the time here.\n2. Arrive about 10 minutes early to complete your registration.\n3. Bring your ID, your insurance card if you have one, and any previous reports, test results or prescriptions.\n4. Write down your questions beforehand so you can discuss them with the doctor.',
        ar: '1. احجز موعدك عبر واتساب، وسيؤكد فريقنا الوقت هنا.\n2. احضر قبل الموعد بنحو 10 دقائق لإتمام التسجيل.\n3. أحضر الهوية وبطاقة التأمين إن وجدت وأي تقارير أو نتائج فحوص أو وصفات سابقة.\n4. دوّن أسئلتك مسبقًا لتناقشها مع الطبيب.',
        fr: '1. Prenez rendez-vous sur WhatsApp ; notre équipe confirme l’horaire ici.\n2. Arrivez environ 10 minutes en avance pour finaliser votre inscription.\n3. Apportez votre pièce d’identité, votre carte d’assurance si vous en avez une et vos comptes rendus, résultats d’analyses ou ordonnances.\n4. Notez vos questions à l’avance pour en parler avec le médecin.',
        tr: '1. Randevunuzu WhatsApp üzerinden alın; ekibimiz saati buradan onaylar.\n2. Kaydınızı tamamlamak için yaklaşık 10 dakika erken gelin.\n3. Kimliğinizi, varsa sigorta kartınızı ve önceki rapor, tahlil sonucu veya reçetelerinizi getirin.\n4. Doktorunuzla konuşmak için sorularınızı önceden not edin.',
      },
    },
    {
      key: 'reschedule',
      title: { en: 'Changing or cancelling an appointment', ar: 'تغيير الموعد أو إلغاؤه', fr: 'Modifier ou annuler un rendez-vous', tr: 'Randevu değiştirme veya iptal' },
      body: {
        en: 'If you cannot make it, reply to your confirmation or reminder message as early as possible. Tell us two other times that suit you and our team will offer the nearest available slot. Letting us know early frees the time for another patient.',
        ar: 'إذا تعذّر عليك الحضور، رُد على رسالة التأكيد أو التذكير في أقرب وقت ممكن. اقترح علينا وقتين آخرين يناسبانك، وسيعرض عليك فريقنا أقرب موعد متاح. إبلاغنا مبكرًا يتيح الموعد لمريض آخر.',
        fr: 'Si vous ne pouvez pas venir, répondez dès que possible au message de confirmation ou de rappel. Indiquez-nous deux autres créneaux possibles et notre équipe vous proposera la disponibilité la plus proche. Prévenir tôt permet de libérer la place pour un autre patient.',
        tr: 'Gelemeyecekseniz onay veya hatırlatma mesajını mümkün olan en kısa sürede yanıtlayın. Size uyan iki farklı saat yazın, ekibimiz en yakın uygun randevuyu önersin. Erken haber vermeniz bu saati başka bir hastaya açar.',
      },
    },
  ],
}

export default pack
