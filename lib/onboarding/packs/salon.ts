// Industry template pack: beauty salons and barbershops.
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'salon',
  version: 1,
  icon: 'scissors',
  accent: '#E11D48',
  name: { en: 'Salon & barbershop', ar: 'صالونات التجميل والحلاقة', fr: 'Salon de beauté et barbier', tr: 'Güzellik salonu ve berber' },
  description: {
    en: 'Take bookings on WhatsApp, send reminders that cut no-shows, sell packages and bring regular clients back.',
    ar: 'استقبل الحجوزات عبر واتساب، وأرسل تذكيرات تقلل حالات التغيب، وبِع الباقات وأعِد العملاء الدائمين.',
    fr: 'Prenez les rendez-vous sur WhatsApp, envoyez des rappels qui limitent les absences, vendez des forfaits et faites revenir vos habitués.',
    tr: 'WhatsApp üzerinden randevu alın, gelmeme oranını düşüren hatırlatmalar gönderin, paket satın ve düzenli müşterilerinizi geri getirin.',
  },
  pipelines: [
    {
      key: 'packages',
      name: { en: 'Packages & events', ar: 'الباقات والمناسبات', fr: 'Forfaits et événements', tr: 'Paketler ve özel günler' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Consultation booked', ar: 'استشارة محجوزة', fr: 'Consultation planifiée', tr: 'Ön görüşme planlandı' }, color: '#0EA5E9', probability: 30 },
        { name: { en: 'Package offered', ar: 'تم عرض الباقة', fr: 'Forfait proposé', tr: 'Paket önerildi' }, color: '#6366F1', probability: 50 },
        { name: { en: 'Deposit paid', ar: 'تم دفع العربون', fr: 'Acompte versé', tr: 'Kapora ödendi' }, color: '#F59E0B', probability: 80 },
        { name: { en: 'Package completed', ar: 'اكتملت الباقة', fr: 'Forfait réalisé', tr: 'Paket tamamlandı' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    { key: 'preferred_stylist', type: 'text', label: { en: 'Preferred stylist', ar: 'المختص المفضل', fr: 'Coiffeur ou esthéticienne préféré', tr: 'Tercih edilen uzman' } },
    {
      key: 'hair_type', type: 'select',
      label: { en: 'Hair type', ar: 'نوع الشعر', fr: 'Type de cheveux', tr: 'Saç tipi' },
      options: {
        en: ['Straight', 'Wavy', 'Curly', 'Coily'],
        ar: ['ناعم', 'مموج', 'مجعد', 'كثيف التجعيد'],
        fr: ['Raides', 'Ondulés', 'Bouclés', 'Crépus'],
        tr: ['Düz', 'Dalgalı', 'Kıvırcık', 'Çok kıvırcık'],
      },
    },
    { key: 'allergies', type: 'text', label: { en: 'Allergies or sensitivities', ar: 'الحساسية', fr: 'Allergies ou sensibilités', tr: 'Alerji veya hassasiyet' } },
    { key: 'last_visit', type: 'date', label: { en: 'Last visit', ar: 'آخر زيارة', fr: 'Dernière visite', tr: 'Son ziyaret' } },
  ],
  lifecycle: {
    lead: { en: 'Inquiry', ar: 'استفسار', fr: 'Demande', tr: 'Talep' },
    customer: { en: 'Client', ar: 'عميل', fr: 'Client', tr: 'Müşteri' },
    repeat: { en: 'Regular', ar: 'عميل دائم', fr: 'Habitué', tr: 'Düzenli müşteri' },
    at_risk: { en: 'Not seen lately', ar: 'لم يزرنا مؤخرًا', fr: 'Pas venu récemment', tr: 'Son zamanlarda gelmeyen' },
  },
  tags: [
    { key: 'booking_request', name: { en: 'booking-request', ar: 'طلب-حجز', fr: 'demande-rdv', tr: 'randevu-talebi' } },
    { key: 'bridal', name: { en: 'bridal', ar: 'عروس', fr: 'mariee', tr: 'gelin' } },
    { key: 'package', name: { en: 'package', ar: 'باقة', fr: 'forfait', tr: 'paket' } },
    { key: 'colour_client', name: { en: 'colour-client', ar: 'صبغة', fr: 'coloration', tr: 'boya-musterisi' } },
  ],
  quickReplies: [
    {
      key: 'book', shortcut: 'book',
      title: { en: 'Take a booking', ar: 'أخذ حجز', fr: 'Prendre un rendez-vous', tr: 'Randevu al' },
      message: {
        en: 'We would love to see you! Which service would you like, do you have a preferred stylist, and which day and time suit you?',
        ar: 'يسعدنا استقبالك! ما الخدمة التي تريدها؟ وهل لديك مختص مفضل؟ وما اليوم والوقت المناسبان لك؟',
        fr: 'Avec plaisir ! Quelle prestation souhaitez-vous, avez-vous une personne préférée dans l’équipe, et quel jour et quelle heure vous conviennent ?',
        tr: 'Sizi görmekten mutluluk duyarız! Hangi hizmeti istersiniz, tercih ettiğiniz bir uzman var mı ve hangi gün ve saat size uygun?',
      },
    },
    {
      key: 'packages', shortcut: 'packages',
      title: { en: 'Share packages', ar: 'إرسال الباقات', fr: 'Présenter les forfaits', tr: 'Paketleri paylaş' },
      message: {
        en: 'We offer packages for brides, special occasions and regular care. Tell us the occasion, the date and the number of people, and we will send you the options.',
        ar: 'لدينا باقات للعرائس والمناسبات الخاصة والعناية المنتظمة. أخبرنا بالمناسبة والتاريخ وعدد الأشخاص، وسنرسل لك الخيارات المتاحة.',
        fr: 'Nous proposons des forfaits pour les mariées, les occasions spéciales et l’entretien régulier. Indiquez l’occasion, la date et le nombre de personnes : nous vous enverrons les options.',
        tr: 'Gelinler, özel günler ve düzenli bakım için paketlerimiz var. Etkinliği, tarihi ve kişi sayısını yazın; size seçenekleri gönderelim.',
      },
    },
    {
      key: 'running_late', shortcut: 'late',
      title: { en: 'Running late or rescheduling', ar: 'التأخير أو تغيير الموعد', fr: 'Retard ou report', tr: 'Gecikme veya erteleme' },
      message: {
        en: 'Thanks for letting us know! We will do our best to keep your slot. If you would prefer another time, tell me which day and time suit you and I will check availability.',
        ar: 'شكرًا لإبلاغنا! سنبذل جهدنا للحفاظ على موعدك. وإذا كنت تفضل وقتًا آخر، أخبرني باليوم والوقت المناسبين وسأتحقق من التوفر.',
        fr: 'Merci de nous prévenir ! Nous ferons de notre mieux pour garder votre créneau. Si vous préférez un autre moment, indiquez-moi le jour et l’heure et je vérifie les disponibilités.',
        tr: 'Haber verdiğiniz için teşekkürler! Randevunuzu korumak için elimizden geleni yapacağız. Başka bir saat tercih ederseniz uygun gün ve saati yazın, müsaitliği kontrol edeyim.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'appointment_reminder', name: 'salon_appointment_reminder', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, a reminder of your {{2}} appointment on {{3}}. Reply to this message if you need to change the time.',
        ar: 'مرحبًا {{1}}، نذكّرك بموعد {{2}} بتاريخ {{3}}. رُد على هذه الرسالة إذا أردت تغيير الموعد.',
        fr: 'Bonjour {{1}}, rappel de votre rendez-vous {{2}} le {{3}}. Répondez à ce message pour changer l’horaire.',
        tr: 'Merhaba {{1}}, {{3}} tarihindeki {{2}} randevunuzu hatırlatırız. Saati değiştirmek için bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Client name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Service', ar: 'الخدمة', fr: 'Prestation', tr: 'Hizmet' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'seasonal_offer', name: 'salon_seasonal_offer', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, we have a new offer for you this month: {{2}}. Would you like us to book your next visit?',
        ar: 'مرحبًا {{1}}، لدينا عرض جديد لك هذا الشهر: {{2}}. هل تود أن نحجز لك زيارتك القادمة؟',
        fr: 'Bonjour {{1}}, une nouvelle offre vous attend ce mois-ci : {{2}}. Souhaitez-vous que nous réservions votre prochaine visite ?',
        tr: 'Merhaba {{1}}, bu ay sizin için yeni bir fırsatımız var: {{2}}. Bir sonraki ziyaretiniz için randevu oluşturalım mı?',
      },
      variables: [
        { en: 'Client name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Offer description', ar: 'وصف العرض', fr: 'Description de l’offre', tr: 'Fırsat açıklaması' },
      ],
    },
  ],
  automations: [
    {
      key: 'booking_request', tag: 'booking_request',
      name: { en: 'Booking request', ar: 'طلب حجز', fr: 'Demande de rendez-vous', tr: 'Randevu talebi' },
      keywords: { en: 'book, booking, appointment, slot', ar: 'حجز, موعد, احجز, حجزلي', fr: 'rendez-vous, rdv, réserver, créneau', tr: 'randevu, rezervasyon, müsait' },
      reply: {
        en: 'Thanks for your message! Tell us the service you would like, your preferred stylist if any, and two times that suit you, and our team will confirm your booking here.',
        ar: 'شكرًا لرسالتك! أخبرنا بالخدمة التي تريدها والمختص المفضل إن وجد وموعدين يناسبانك، وسيؤكد فريقنا حجزك هنا.',
        fr: 'Merci pour votre message ! Indiquez la prestation souhaitée, la personne de votre choix le cas échéant et deux créneaux possibles : notre équipe confirmera votre rendez-vous ici.',
        tr: 'Mesajınız için teşekkürler! İstediğiniz hizmeti, varsa tercih ettiğiniz uzmanı ve size uyan iki saati yazın; ekibimiz randevunuzu buradan onaylasın.',
      },
    },
    {
      key: 'bridal_inquiry', tag: 'bridal',
      name: { en: 'Bridal inquiry', ar: 'استفسار عن باقة العروس', fr: 'Demande mariage', tr: 'Gelin paketi talebi' },
      keywords: { en: 'bridal, wedding, bride', ar: 'عروس, عرس, زفاف, زواج', fr: 'mariée, mariage, coiffure mariage', tr: 'gelin, düğün, nişan' },
      reply: {
        en: 'Congratulations! Tell us the date of the big day, the services you are interested in and how many people will be getting ready with you, and we will send you our bridal options.',
        ar: 'ألف مبروك! أخبرينا بتاريخ المناسبة والخدمات التي تهمك وعدد الأشخاص الذين سيتجهزون معك، وسنرسل لك خيارات باقات العروس.',
        fr: 'Félicitations ! Indiquez la date du grand jour, les prestations souhaitées et le nombre de personnes qui se préparent avec vous : nous vous enverrons nos formules mariée.',
        tr: 'Tebrikler! Büyük günün tarihini, ilgilendiğiniz hizmetleri ve sizinle birlikte hazırlanacak kişi sayısını yazın; size gelin paketlerimizi gönderelim.',
      },
    },
  ],
  services: [
    {
      key: 'haircut',
      name: { en: 'Haircut', ar: 'قص الشعر', fr: 'Coupe', tr: 'Saç kesimi' },
      description: {
        en: 'Wash, cut and finish.',
        ar: 'غسيل وقص وتصفيف.',
        fr: 'Shampooing, coupe et coiffage.',
        tr: 'Yıkama, kesim ve şekillendirme.',
      },
      duration_min: 45, price: 0,
    },
    {
      key: 'colouring',
      name: { en: 'Hair colouring', ar: 'صبغ الشعر', fr: 'Coloration', tr: 'Saç boyama' },
      duration_min: 120, price: 0,
    },
    {
      key: 'blow_dry',
      name: { en: 'Blow-dry', ar: 'تسشوار', fr: 'Brushing', tr: 'Fön' },
      duration_min: 30, price: 0,
    },
    {
      key: 'beard_trim',
      name: { en: 'Beard trim', ar: 'تهذيب اللحية', fr: 'Taille de barbe', tr: 'Sakal düzeltme' },
      duration_min: 20, price: 0,
    },
    {
      key: 'manicure',
      name: { en: 'Manicure', ar: 'مانيكير', fr: 'Manucure', tr: 'Manikür' },
      duration_min: 45, price: 0,
    },
    {
      key: 'pedicure',
      name: { en: 'Pedicure', ar: 'باديكير', fr: 'Pédicure', tr: 'Pedikür' },
      duration_min: 60, price: 0,
    },
  ],
  articles: [
    {
      key: 'booking_guide',
      title: { en: 'Booking an appointment', ar: 'حجز موعد', fr: 'Prendre rendez-vous', tr: 'Randevu almak' },
      body: {
        en: '1. Send us the service you want and your preferred stylist, if any.\n2. Suggest two days and times that suit you.\n3. Our team confirms your booking on WhatsApp and sends a reminder before your visit.\n4. If you need to change or cancel, reply to the reminder as early as you can so we can offer the slot to someone else.',
        ar: '1. أرسل لنا الخدمة التي تريدها والمختص المفضل إن وجد.\n2. اقترح يومين ووقتين يناسبانك.\n3. يؤكد فريقنا حجزك عبر واتساب ويرسل لك تذكيرًا قبل الموعد.\n4. إذا أردت التغيير أو الإلغاء، رُد على رسالة التذكير في أقرب وقت حتى نتيح الموعد لعميل آخر.',
        fr: '1. Indiquez la prestation souhaitée et, si vous le voulez, la personne de votre choix.\n2. Proposez deux jours et horaires qui vous conviennent.\n3. Notre équipe confirme votre rendez-vous sur WhatsApp et vous envoie un rappel avant la visite.\n4. Pour modifier ou annuler, répondez au rappel le plus tôt possible afin que nous puissions proposer le créneau à quelqu’un d’autre.',
        tr: '1. İstediğiniz hizmeti ve varsa tercih ettiğiniz uzmanı bize yazın.\n2. Size uyan iki gün ve saat önerin.\n3. Ekibimiz randevunuzu WhatsApp üzerinden onaylar ve ziyaretinizden önce hatırlatma gönderir.\n4. Değiştirmek veya iptal etmek isterseniz, saati başka bir müşteriye açabilmemiz için hatırlatmayı mümkün olan en kısa sürede yanıtlayın.',
      },
    },
    {
      key: 'colour_prep',
      title: { en: 'Before a colour appointment', ar: 'قبل موعد الصبغة', fr: 'Avant une coloration', tr: 'Boya randevusundan önce' },
      body: {
        en: '1. Tell us about any allergies or skin sensitivities when you book.\n2. Let us know if your hair has been coloured or treated recently.\n3. Send a photo of the result you would like, so your stylist can advise you.\n4. Colour services take longer, so plan enough time for your visit.',
        ar: '1. أخبرنا عند الحجز بأي حساسية أو تهيج في البشرة.\n2. أبلغنا إذا كان شعرك قد صُبغ أو عولج مؤخرًا.\n3. أرسل صورة للنتيجة التي ترغب بها ليقدم لك المختص النصيحة.\n4. تستغرق خدمات الصبغة وقتًا أطول، لذا خصص وقتًا كافيًا لزيارتك.',
        fr: '1. Signalez-nous toute allergie ou sensibilité de la peau lors de la réservation.\n2. Précisez si vos cheveux ont été colorés ou traités récemment.\n3. Envoyez une photo du résultat souhaité pour que l’équipe puisse vous conseiller.\n4. Une coloration prend plus de temps : prévoyez suffisamment de temps pour votre visite.',
        tr: '1. Randevu alırken alerjinizi veya cilt hassasiyetinizi bize bildirin.\n2. Saçınız yakın zamanda boyandıysa veya işlem gördüyse haber verin.\n3. Uzmanınızın size yol gösterebilmesi için istediğiniz sonucun bir fotoğrafını gönderin.\n4. Boya işlemleri daha uzun sürer, ziyaretiniz için yeterli zaman ayırın.',
      },
    },
  ],
}

export default pack
