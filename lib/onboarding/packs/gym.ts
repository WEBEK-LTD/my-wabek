// Industry template pack: gyms and fitness studios.
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'gym',
  version: 1,
  icon: 'bolt',
  accent: '#EA580C',
  name: { en: 'Gym & fitness', ar: 'النوادي الرياضية', fr: 'Salle de sport', tr: 'Spor salonu' },
  description: {
    en: 'Turn trial visitors into members, book classes and personal training sessions, and win back members who stopped coming.',
    ar: 'حوّل زوار التجربة إلى مشتركين، واحجز الحصص الجماعية وجلسات التدريب الشخصي، واستعد المشتركين المنقطعين.',
    fr: 'Transformez les visiteurs à l’essai en adhérents, réservez cours et séances de coaching, et faites revenir les membres qui ont décroché.',
    tr: 'Deneme ziyaretçilerini üyeye dönüştürün, grup dersleri ve kişisel antrenmanları planlayın, gelmeyi bırakan üyeleri geri kazanın.',
  },
  pipelines: [
    {
      key: 'memberships',
      name: { en: 'Memberships', ar: 'الاشتراكات', fr: 'Abonnements', tr: 'Üyelikler' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Trial booked', ar: 'تجربة محجوزة', fr: 'Essai planifié', tr: 'Deneme planlandı' }, color: '#0EA5E9', probability: 30 },
        { name: { en: 'Trial attended', ar: 'حضر التجربة', fr: 'Essai effectué', tr: 'Denemeye katıldı' }, color: '#6366F1', probability: 55 },
        { name: { en: 'Plan proposed', ar: 'تم اقتراح الباقة', fr: 'Formule proposée', tr: 'Paket önerildi' }, color: '#F59E0B', probability: 75 },
        { name: { en: 'Member', ar: 'مشترك', fr: 'Adhérent', tr: 'Üye oldu' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    {
      key: 'fitness_goal', type: 'select',
      label: { en: 'Fitness goal', ar: 'الهدف الرياضي', fr: 'Objectif', tr: 'Hedef' },
      options: {
        en: ['Weight loss', 'Muscle gain', 'General fitness', 'Endurance'],
        ar: ['خسارة الوزن', 'بناء العضلات', 'لياقة عامة', 'تحمّل'],
        fr: ['Perte de poids', 'Prise de muscle', 'Forme générale', 'Endurance'],
        tr: ['Kilo verme', 'Kas kazanımı', 'Genel form', 'Dayanıklılık'],
      },
    },
    {
      key: 'membership_plan', type: 'select',
      label: { en: 'Membership plan', ar: 'نوع الاشتراك', fr: 'Formule', tr: 'Üyelik paketi' },
      options: {
        en: ['Monthly', 'Quarterly', 'Yearly', 'Class pack'],
        ar: ['شهري', 'ربع سنوي', 'سنوي', 'باقة حصص'],
        fr: ['Mensuel', 'Trimestriel', 'Annuel', 'Carnet de cours'],
        tr: ['Aylık', '3 aylık', 'Yıllık', 'Ders paketi'],
      },
    },
    { key: 'membership_end', type: 'date', label: { en: 'Membership end date', ar: 'تاريخ انتهاء الاشتراك', fr: 'Fin d’abonnement', tr: 'Üyelik bitiş tarihi' } },
    { key: 'preferred_time', type: 'text', label: { en: 'Preferred training time', ar: 'وقت التمرين المفضل', fr: 'Horaire préféré', tr: 'Tercih edilen antrenman saati' } },
  ],
  lifecycle: {
    lead: { en: 'Prospect', ar: 'مهتم', fr: 'Prospect', tr: 'Aday' },
    qualified: { en: 'Trial visitor', ar: 'زائر تجريبي', fr: 'Visiteur à l’essai', tr: 'Deneme ziyaretçisi' },
    customer: { en: 'Member', ar: 'مشترك', fr: 'Adhérent', tr: 'Üye' },
    at_risk: { en: 'Inactive member', ar: 'مشترك منقطع', fr: 'Adhérent inactif', tr: 'Pasif üye' },
  },
  tags: [
    { key: 'free_trial', name: { en: 'free-trial', ar: 'تجربة-مجانية', fr: 'essai-gratuit', tr: 'ucretsiz-deneme' } },
    { key: 'personal_training', name: { en: 'personal-training', ar: 'تدريب-شخصي', fr: 'coaching-perso', tr: 'kisisel-antrenman' } },
    { key: 'renewal_due', name: { en: 'renewal-due', ar: 'تجديد-مستحق', fr: 'renouvellement', tr: 'yenileme-zamani' } },
    { key: 'classes', name: { en: 'group-classes', ar: 'حصص-جماعية', fr: 'cours-collectifs', tr: 'grup-dersleri' } },
  ],
  quickReplies: [
    {
      key: 'qualify', shortcut: 'goal',
      title: { en: 'Ask about goals', ar: 'السؤال عن الهدف', fr: 'Demander l’objectif', tr: 'Hedefi sor' },
      message: {
        en: 'Thanks for reaching out! What is your main goal, how often would you like to train, and which times of day suit you best?',
        ar: 'شكرًا لتواصلك! ما هدفك الأساسي؟ وكم مرة تود التمرن أسبوعيًا؟ وما الأوقات الأنسب لك خلال اليوم؟',
        fr: 'Merci pour votre message ! Quel est votre objectif principal, à quelle fréquence souhaitez-vous vous entraîner et quels horaires vous conviennent le mieux ?',
        tr: 'Bize ulaştığınız için teşekkürler! Ana hedefiniz nedir, haftada kaç kez antrenman yapmak istersiniz ve günün hangi saatleri size daha uygun?',
      },
    },
    {
      key: 'trial', shortcut: 'trial',
      title: { en: 'Offer a free trial', ar: 'اقتراح تجربة مجانية', fr: 'Proposer un essai gratuit', tr: 'Ücretsiz deneme öner' },
      message: {
        en: 'Come and try us first! You can book a free trial session to see the facilities and meet our coaches. Which day and time suit you?',
        ar: 'جرّبنا أولًا! يمكنك حجز جلسة تجريبية مجانية للتعرف على المرافق ومقابلة مدربينا. ما اليوم والوقت المناسبان لك؟',
        fr: 'Venez d’abord nous essayer ! Réservez une séance d’essai gratuite pour découvrir les installations et rencontrer nos coachs. Quel jour et quelle heure vous conviennent ?',
        tr: 'Önce bizi deneyin! Tesisleri görmek ve antrenörlerimizle tanışmak için ücretsiz bir deneme seansı ayırtabilirsiniz. Hangi gün ve saat size uygun?',
      },
    },
    {
      key: 'bring', shortcut: 'bring',
      title: { en: 'What to bring', ar: 'ماذا تحضر معك', fr: 'Que faut-il apporter', tr: 'Yanınızda getirin' },
      message: {
        en: 'For your session, please bring comfortable sportswear, clean indoor trainers, a towel and a water bottle. Arrive a few minutes early so we can show you around.',
        ar: 'لجلستك، يرجى إحضار ملابس رياضية مريحة وحذاء رياضي نظيف للصالة ومنشفة وزجاجة ماء. احضر قبل الموعد ببضع دقائق لنعرّفك على المكان.',
        fr: 'Pour votre séance, apportez une tenue de sport confortable, des baskets propres pour l’intérieur, une serviette et une gourde. Arrivez quelques minutes en avance pour la visite.',
        tr: 'Seansınız için rahat spor kıyafetleri, temiz salon ayakkabısı, havlu ve su şişesi getirin. Size salonu gezdirebilmemiz için birkaç dakika erken gelin.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'trial_reminder', name: 'gym_trial_session_reminder', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, a reminder of your trial session on {{2}}. Bring sportswear and a towel, and reply here if you need to change the time.',
        ar: 'مرحبًا {{1}}، نذكّرك بجلستك التجريبية بتاريخ {{2}}. أحضر ملابس رياضية ومنشفة، ورُد هنا إذا أردت تغيير الموعد.',
        fr: 'Bonjour {{1}}, rappel de votre séance d’essai le {{2}}. Prévoyez une tenue de sport et une serviette, et répondez ici pour changer l’horaire.',
        tr: 'Merhaba {{1}}, {{2}} tarihindeki deneme seansınızı hatırlatırız. Spor kıyafeti ve havlu getirin, saati değiştirmek için buradan yanıtlayın.',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'renewal_offer', name: 'gym_membership_renewal_offer', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, your membership ends on {{2}}. Renew this week and enjoy {{3}}. Reply to this message to renew.',
        ar: 'مرحبًا {{1}}، ينتهي اشتراكك بتاريخ {{2}}. جدّد هذا الأسبوع واستفد من {{3}}. رُد على هذه الرسالة للتجديد.',
        fr: 'Bonjour {{1}}, votre abonnement se termine le {{2}}. Renouvelez cette semaine et profitez de {{3}}. Répondez à ce message pour renouveler.',
        tr: 'Merhaba {{1}}, üyeliğiniz {{2}} tarihinde sona eriyor. Bu hafta yenileyin ve {{3}} fırsatından yararlanın. Yenilemek için bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Member name', ar: 'اسم المشترك', fr: 'Nom de l’adhérent', tr: 'Üye adı' },
        { en: 'End date', ar: 'تاريخ الانتهاء', fr: 'Date de fin', tr: 'Bitiş tarihi' },
        { en: 'Renewal offer', ar: 'عرض التجديد', fr: 'Offre de renouvellement', tr: 'Yenileme fırsatı' },
      ],
    },
  ],
  automations: [
    {
      key: 'trial_request', tag: 'free_trial',
      name: { en: 'Free trial request', ar: 'طلب تجربة مجانية', fr: 'Demande d’essai gratuit', tr: 'Ücretsiz deneme talebi' },
      keywords: { en: 'trial, free trial, try, visit', ar: 'تجربة, تجربة مجانية, زيارة, اجرب', fr: 'essai, séance gratuite, essayer', tr: 'deneme, ücretsiz deneme, denemek' },
      reply: {
        en: 'Great to hear from you! Tell us your goal and two times that suit you, and our team will confirm your free trial session here.',
        ar: 'سعدنا بتواصلك! أخبرنا بهدفك وموعدين يناسبانك، وسيؤكد فريقنا جلستك التجريبية المجانية هنا.',
        fr: 'Ravis de vous lire ! Indiquez votre objectif et deux créneaux possibles : notre équipe confirmera votre séance d’essai gratuite ici.',
        tr: 'Mesajınız için teşekkürler! Hedefinizi ve size uyan iki saati yazın; ekibimiz ücretsiz deneme seansınızı buradan onaylasın.',
      },
    },
    {
      key: 'membership_prices',
      name: { en: 'Membership question', ar: 'سؤال عن الاشتراك', fr: 'Question sur l’abonnement', tr: 'Üyelik sorusu' },
      keywords: { en: 'membership, price, prices, subscription', ar: 'اشتراك, اشتراكات, سعر, أسعار, اسعار', fr: 'abonnement, tarif, prix, adhésion', tr: 'üyelik, fiyat, ücret, abonelik' },
      reply: {
        en: 'Thanks for asking! We offer several membership plans. Tell us how often you plan to train and whether you are interested in group classes or personal training, and we will send the options that fit you.',
        ar: 'شكرًا لسؤالك! لدينا عدة باقات اشتراك. أخبرنا كم مرة تنوي التمرن وهل تهتم بالحصص الجماعية أم بالتدريب الشخصي، وسنرسل لك الخيارات المناسبة.',
        fr: 'Merci pour votre question ! Nous proposons plusieurs formules. Dites-nous à quelle fréquence vous comptez venir et si les cours collectifs ou le coaching vous intéressent : nous vous enverrons les options adaptées.',
        tr: 'Sorunuz için teşekkürler! Farklı üyelik paketlerimiz var. Ne sıklıkla antrenman yapmayı planladığınızı ve grup derslerine mi kişisel antrenmana mı ilgi duyduğunuzu yazın; size uygun seçenekleri gönderelim.',
      },
    },
  ],
  services: [
    {
      key: 'trial_session',
      name: { en: 'Free trial session', ar: 'جلسة تجريبية مجانية', fr: 'Séance d’essai gratuite', tr: 'Ücretsiz deneme seansı' },
      description: {
        en: 'Visit the gym, try the equipment and meet a coach.',
        ar: 'زر النادي وجرّب الأجهزة وتعرّف على أحد المدربين.',
        fr: 'Visitez la salle, testez les équipements et rencontrez un coach.',
        tr: 'Salonu gezin, ekipmanları deneyin ve bir antrenörle tanışın.',
      },
      duration_min: 60, price: 0,
    },
    {
      key: 'personal_training',
      name: { en: 'Personal training', ar: 'تدريب شخصي', fr: 'Coaching personnel', tr: 'Kişisel antrenman' },
      description: {
        en: 'A one-to-one session with a personal trainer.',
        ar: 'جلسة فردية مع مدرب شخصي.',
        fr: 'Une séance individuelle avec un coach.',
        tr: 'Kişisel antrenörle birebir seans.',
      },
      duration_min: 60, price: 0,
    },
  ],
  articles: [
    {
      key: 'getting_started',
      title: { en: 'Getting started at our gym', ar: 'بدايتك في نادينا', fr: 'Bien démarrer dans notre salle', tr: 'Salonumuzda ilk adımlar' },
      body: {
        en: '1. Book a free trial session on WhatsApp; our team confirms the time here.\n2. Bring comfortable sportswear, clean indoor trainers, a towel and water.\n3. A coach shows you around and talks with you about your goals.\n4. Choose the membership plan that fits your schedule and start training.',
        ar: '1. احجز جلسة تجريبية مجانية عبر واتساب، وسيؤكد فريقنا الموعد هنا.\n2. أحضر ملابس رياضية مريحة وحذاءً نظيفًا للصالة ومنشفة وماء.\n3. يعرّفك أحد المدربين على النادي ويتحدث معك عن أهدافك.\n4. اختر باقة الاشتراك التي تناسب جدولك وابدأ التمرين.',
        fr: '1. Réservez une séance d’essai gratuite sur WhatsApp ; notre équipe confirme l’horaire ici.\n2. Apportez une tenue confortable, des baskets propres, une serviette et de l’eau.\n3. Un coach vous fait visiter la salle et échange avec vous sur vos objectifs.\n4. Choisissez la formule adaptée à votre emploi du temps et commencez à vous entraîner.',
        tr: '1. WhatsApp üzerinden ücretsiz deneme seansı ayırtın; ekibimiz saati buradan onaylar.\n2. Rahat spor kıyafeti, temiz salon ayakkabısı, havlu ve su getirin.\n3. Bir antrenör size salonu gezdirir ve hedeflerinizi konuşur.\n4. Programınıza uyan üyelik paketini seçin ve antrenmana başlayın.',
      },
    },
    {
      key: 'class_booking',
      title: { en: 'Booking classes and sessions', ar: 'حجز الحصص والجلسات', fr: 'Réserver cours et séances', tr: 'Ders ve seans rezervasyonu' },
      body: {
        en: 'Send us the class or personal training session you want and the time that suits you; our team confirms your spot on WhatsApp. Places in group classes are limited, so book ahead. If you cannot come, reply to the confirmation so your spot can go to another member.',
        ar: 'أرسل لنا الحصة أو جلسة التدريب الشخصي التي تريدها والوقت المناسب لك، وسيؤكد فريقنا مكانك عبر واتساب. الأماكن في الحصص الجماعية محدودة، لذا احجز مبكرًا. وإذا تعذّر حضورك فرُد على رسالة التأكيد ليُتاح مكانك لمشترك آخر.',
        fr: 'Envoyez-nous le cours ou la séance de coaching souhaités et l’horaire qui vous convient ; notre équipe confirme votre place sur WhatsApp. Les places en cours collectifs sont limitées, pensez à réserver à l’avance. Si vous ne pouvez pas venir, répondez à la confirmation pour libérer votre place.',
        tr: 'İstediğiniz dersi veya kişisel antrenman seansını ve size uyan saati gönderin; ekibimiz yerinizi WhatsApp üzerinden onaylar. Grup derslerinde kontenjan sınırlıdır, önceden rezervasyon yapın. Gelemeyecekseniz yerinizin başka bir üyeye açılması için onay mesajını yanıtlayın.',
      },
    },
  ],
}

export default pack
