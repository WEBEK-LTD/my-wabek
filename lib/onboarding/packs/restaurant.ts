// Industry template pack: restaurants and cafés (reservations, catering, events).
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'restaurant',
  version: 1,
  icon: 'cake',
  accent: '#DC2626',
  name: { en: 'Restaurant & café', ar: 'المطاعم والمقاهي', fr: 'Restaurant et café', tr: 'Restoran ve kafe' },
  description: {
    en: 'Take table reservations, follow up catering and event orders, and answer menu and opening-hours questions in seconds.',
    ar: 'استقبل حجوزات الطاولات، وتابع طلبات التموين والمناسبات، وأجب عن أسئلة القائمة وأوقات العمل في ثوانٍ.',
    fr: 'Prenez les réservations de tables, suivez les commandes traiteur et événements, et répondez en quelques secondes aux questions sur la carte et les horaires.',
    tr: 'Masa rezervasyonlarını alın, catering ve etkinlik siparişlerini takip edin, menü ve çalışma saatleri sorularını saniyeler içinde yanıtlayın.',
  },
  pipelines: [
    {
      key: 'catering',
      name: { en: 'Catering & events', ar: 'التموين والمناسبات', fr: 'Traiteur et événements', tr: 'Catering ve etkinlikler' },
      stages: [
        { name: { en: 'New request', ar: 'طلب جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Details collected', ar: 'تم جمع التفاصيل', fr: 'Détails recueillis', tr: 'Detaylar alındı' }, color: '#0EA5E9', probability: 30 },
        { name: { en: 'Quote sent', ar: 'تم إرسال عرض السعر', fr: 'Devis envoyé', tr: 'Teklif gönderildi' }, color: '#6366F1', probability: 50 },
        { name: { en: 'Menu confirmed', ar: 'تم تأكيد القائمة', fr: 'Menu validé', tr: 'Menü onaylandı' }, color: '#F59E0B', probability: 75 },
        { name: { en: 'Deposit paid', ar: 'تم دفع العربون', fr: 'Acompte versé', tr: 'Kapora ödendi' }, color: '#F97316', probability: 90 },
        { name: { en: 'Event delivered', ar: 'تم تنفيذ المناسبة', fr: 'Événement réalisé', tr: 'Etkinlik gerçekleşti' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    {
      key: 'event_type', type: 'select',
      label: { en: 'Event type', ar: 'نوع المناسبة', fr: 'Type d’événement', tr: 'Etkinlik türü' },
      options: {
        en: ['Birthday', 'Corporate', 'Wedding', 'Family gathering', 'Other'],
        ar: ['عيد ميلاد', 'مناسبة شركة', 'زفاف', 'تجمع عائلي', 'أخرى'],
        fr: ['Anniversaire', 'Entreprise', 'Mariage', 'Réunion de famille', 'Autre'],
        tr: ['Doğum günü', 'Kurumsal', 'Düğün', 'Aile toplantısı', 'Diğer'],
      },
    },
    { key: 'guest_count', type: 'number', label: { en: 'Number of guests', ar: 'عدد الضيوف', fr: 'Nombre d’invités', tr: 'Kişi sayısı' } },
    { key: 'event_date', type: 'date', label: { en: 'Event date', ar: 'تاريخ المناسبة', fr: 'Date de l’événement', tr: 'Etkinlik tarihi' } },
    { key: 'dietary_notes', type: 'text', label: { en: 'Dietary requirements', ar: 'متطلبات غذائية', fr: 'Régimes alimentaires', tr: 'Beslenme tercihleri' } },
  ],
  lifecycle: {
    lead: { en: 'Inquiry', ar: 'استفسار', fr: 'Demande', tr: 'Talep' },
    customer: { en: 'Guest', ar: 'ضيف', fr: 'Client', tr: 'Misafir' },
    repeat: { en: 'Regular', ar: 'زبون دائم', fr: 'Habitué', tr: 'Müdavim' },
    vip: { en: 'VIP guest', ar: 'ضيف مميز', fr: 'Client VIP', tr: 'VIP misafir' },
  },
  tags: [
    { key: 'reservation', name: { en: 'reservation', ar: 'حجز', fr: 'reservation', tr: 'rezervasyon' } },
    { key: 'catering', name: { en: 'catering', ar: 'تموين', fr: 'traiteur', tr: 'catering' } },
    { key: 'large_group', name: { en: 'large-group', ar: 'مجموعة-كبيرة', fr: 'grand-groupe', tr: 'kalabalik-grup' } },
    { key: 'menu_question', name: { en: 'menu-question', ar: 'سؤال-القائمة', fr: 'question-carte', tr: 'menu-sorusu' } },
  ],
  quickReplies: [
    {
      key: 'reserve', shortcut: 'reserve',
      title: { en: 'Take a reservation', ar: 'أخذ حجز', fr: 'Prendre une réservation', tr: 'Rezervasyon al' },
      message: {
        en: 'We would love to have you! Please send the date, time, number of guests and a name for the reservation.',
        ar: 'يسعدنا استقبالك! أرسل لنا التاريخ والوقت وعدد الأشخاص والاسم الذي سيُسجَّل عليه الحجز.',
        fr: 'Avec plaisir ! Envoyez-nous la date, l’heure, le nombre de personnes et le nom pour la réservation.',
        tr: 'Sizi ağırlamaktan memnuniyet duyarız! Lütfen tarih, saat, kişi sayısı ve rezervasyon için bir isim gönderin.',
      },
    },
    {
      key: 'menu', shortcut: 'menu',
      title: { en: 'Send the menu', ar: 'إرسال القائمة', fr: 'Envoyer la carte', tr: 'Menüyü gönder' },
      message: {
        en: 'Here is our current menu. Let us know if you have any allergies or dietary requirements and we will be happy to advise you.',
        ar: 'إليك قائمتنا الحالية. أخبرنا إن كانت لديك أي حساسية أو متطلبات غذائية وسنسعد بمساعدتك في الاختيار.',
        fr: 'Voici notre carte actuelle. Signalez-nous toute allergie ou régime particulier, nous vous conseillerons avec plaisir.',
        tr: 'Güncel menümüz ekte. Alerjiniz veya özel beslenme tercihiniz varsa bize bildirin, size memnuniyetle yardımcı olalım.',
      },
    },
    {
      key: 'event', shortcut: 'event',
      title: { en: 'Event details', ar: 'تفاصيل المناسبة', fr: 'Détails de l’événement', tr: 'Etkinlik detayları' },
      message: {
        en: 'Thanks for thinking of us for your event! Please share the date, number of guests, type of event and any dietary requirements, and we will prepare a proposal.',
        ar: 'شكرًا لاختيارك لنا لمناسبتك! شاركنا التاريخ وعدد الضيوف ونوع المناسبة وأي متطلبات غذائية، وسنجهز لك عرضًا.',
        fr: 'Merci d’avoir pensé à nous pour votre événement ! Indiquez la date, le nombre d’invités, le type d’événement et les régimes particuliers : nous préparons une proposition.',
        tr: 'Etkinliğiniz için bizi düşündüğünüz için teşekkürler! Tarihi, kişi sayısını, etkinlik türünü ve beslenme tercihlerini paylaşın; size bir teklif hazırlayalım.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'reservation_confirmation', name: 'restaurant_reservation_confirmation', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, your table for {{2}} guests is confirmed for {{3}}. Reply to this message if your plans change.',
        ar: 'مرحبًا {{1}}، تم تأكيد حجز طاولتك لعدد {{2}} أشخاص بتاريخ {{3}}. رُد على هذه الرسالة إذا تغيّرت خططك.',
        fr: 'Bonjour {{1}}, votre table pour {{2}} personnes est confirmée pour le {{3}}. Répondez à ce message en cas de changement.',
        tr: 'Merhaba {{1}}, {{2}} kişilik masanız {{3}} için onaylandı. Planınız değişirse bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Guest name', ar: 'اسم الضيف', fr: 'Nom du client', tr: 'Misafir adı' },
        { en: 'Number of guests', ar: 'عدد الأشخاص', fr: 'Nombre de personnes', tr: 'Kişi sayısı' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'special_offer', name: 'restaurant_special_offer', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, something new is on the table this week: {{2}}. Would you like to book a table to try it?',
        ar: 'مرحبًا {{1}}، لدينا جديد هذا الأسبوع: {{2}}. هل تود حجز طاولة لتجربته؟',
        fr: 'Bonjour {{1}}, une nouveauté vous attend cette semaine : {{2}}. Souhaitez-vous réserver une table pour la découvrir ?',
        tr: 'Merhaba {{1}}, bu hafta sizi yeni bir lezzet bekliyor: {{2}}. Denemek için masa ayırtmak ister misiniz?',
      },
      variables: [
        { en: 'Guest name', ar: 'اسم الضيف', fr: 'Nom du client', tr: 'Misafir adı' },
        { en: 'Dish or offer', ar: 'الطبق أو العرض', fr: 'Plat ou offre', tr: 'Yemek veya kampanya' },
      ],
    },
  ],
  automations: [
    {
      key: 'reservation_request', tag: 'reservation',
      name: { en: 'Reservation request', ar: 'طلب حجز طاولة', fr: 'Demande de réservation', tr: 'Rezervasyon talebi' },
      keywords: { en: 'reservation, reserve, book a table, table', ar: 'حجز, طاولة, احجز, حجز طاولة', fr: 'réservation, réserver, table', tr: 'rezervasyon, masa, yer ayırt' },
      reply: {
        en: 'Thanks for choosing us! Send the date, time, number of guests and a name, and our team will confirm your table here.',
        ar: 'شكرًا لاختيارك لنا! أرسل التاريخ والوقت وعدد الأشخاص والاسم، وسيؤكد فريقنا حجز طاولتك هنا.',
        fr: 'Merci de nous avoir choisis ! Envoyez la date, l’heure, le nombre de personnes et un nom : notre équipe confirmera votre table ici.',
        tr: 'Bizi tercih ettiğiniz için teşekkürler! Tarih, saat, kişi sayısı ve bir isim gönderin; ekibimiz masanızı buradan onaylasın.',
      },
    },
    {
      key: 'catering_request', tag: 'catering',
      name: { en: 'Catering request', ar: 'طلب تموين', fr: 'Demande traiteur', tr: 'Catering talebi' },
      keywords: { en: 'catering, event, party, private dining', ar: 'تموين, بوفيه, مناسبة, حفلة, عزومة', fr: 'traiteur, événement, fête, privatisation', tr: 'catering, organizasyon, davet, etkinlik' },
      reply: {
        en: 'We would be glad to cater your event! Please share the date, number of guests, type of event and any dietary requirements, and we will send you a proposal.',
        ar: 'يسعدنا تموين مناسبتك! شاركنا التاريخ وعدد الضيوف ونوع المناسبة وأي متطلبات غذائية، وسنرسل لك عرضًا مناسبًا.',
        fr: 'Nous serions ravis de nous occuper de votre événement ! Indiquez la date, le nombre d’invités, le type d’événement et les régimes particuliers : nous vous enverrons une proposition.',
        tr: 'Etkinliğinizde hizmet vermekten memnuniyet duyarız! Tarihi, kişi sayısını, etkinlik türünü ve beslenme tercihlerini paylaşın; size bir teklif gönderelim.',
      },
    },
  ],
  services: [
    {
      key: 'table_small',
      name: { en: 'Table for 2–4', ar: 'طاولة لشخصين إلى 4 أشخاص', fr: 'Table pour 2 à 4', tr: '2–4 kişilik masa' },
      description: {
        en: 'A standard table reservation.',
        ar: 'حجز طاولة عادية.',
        fr: 'Une réservation de table standard.',
        tr: 'Standart masa rezervasyonu.',
      },
      duration_min: 90, price: 0,
    },
    {
      key: 'table_large',
      name: { en: 'Group table (5+)', ar: 'طاولة مجموعة (5 أشخاص فأكثر)', fr: 'Table de groupe (5 et plus)', tr: 'Grup masası (5+ kişi)' },
      duration_min: 120, price: 0,
    },
  ],
  articles: [
    {
      key: 'reservations',
      title: { en: 'Reserving a table', ar: 'حجز طاولة', fr: 'Réserver une table', tr: 'Masa ayırtmak' },
      body: {
        en: '1. Send us the date, time, number of guests and a name.\n2. Mention any special occasion, allergies or seating preference.\n3. Our team confirms your table on WhatsApp.\n4. If your plans change, simply reply to the confirmation message so we can free the table.',
        ar: '1. أرسل لنا التاريخ والوقت وعدد الأشخاص والاسم.\n2. اذكر أي مناسبة خاصة أو حساسية غذائية أو تفضيل للجلوس.\n3. يؤكد فريقنا حجز طاولتك عبر واتساب.\n4. إذا تغيّرت خططك، رُد ببساطة على رسالة التأكيد حتى نتمكن من إتاحة الطاولة.',
        fr: '1. Envoyez-nous la date, l’heure, le nombre de personnes et un nom.\n2. Précisez une occasion spéciale, des allergies ou une préférence de placement.\n3. Notre équipe confirme votre table sur WhatsApp.\n4. En cas de changement, répondez simplement au message de confirmation pour que nous libérions la table.',
        tr: '1. Tarihi, saati, kişi sayısını ve bir isim gönderin.\n2. Özel bir gün, alerji veya oturma tercihi varsa belirtin.\n3. Ekibimiz masanızı WhatsApp üzerinden onaylar.\n4. Planınız değişirse masayı başkasına açabilmemiz için onay mesajını yanıtlamanız yeterli.',
      },
    },
    {
      key: 'catering_faq',
      title: { en: 'Catering and private events', ar: 'التموين والمناسبات الخاصة', fr: 'Traiteur et événements privés', tr: 'Catering ve özel etkinlikler' },
      body: {
        en: '1. Tell us the date, number of guests and type of event.\n2. Share any dietary requirements or allergies.\n3. We send you a menu proposal and a quote.\n4. Once you confirm the menu and the deposit, your date is reserved.',
        ar: '1. أخبرنا بالتاريخ وعدد الضيوف ونوع المناسبة.\n2. شاركنا أي متطلبات غذائية أو حساسية.\n3. نرسل لك مقترح قائمة وعرض سعر.\n4. بعد تأكيد القائمة ودفع العربون يُحجز موعدك.',
        fr: '1. Indiquez la date, le nombre d’invités et le type d’événement.\n2. Précisez les régimes particuliers ou allergies.\n3. Nous vous envoyons une proposition de menu et un devis.\n4. Une fois le menu validé et l’acompte versé, votre date est réservée.',
        tr: '1. Tarihi, kişi sayısını ve etkinlik türünü bize iletin.\n2. Beslenme tercihlerini veya alerjileri paylaşın.\n3. Size bir menü önerisi ve fiyat teklifi gönderelim.\n4. Menüyü ve kaporayı onayladığınızda tarihiniz ayrılır.',
      },
    },
  ],
}

export default pack
