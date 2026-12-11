// Industry template pack: education (courses, training centres, tutoring).
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'education',
  version: 1,
  icon: 'academic-cap',
  accent: '#7C3AED',
  name: { en: 'Education', ar: 'التعليم والتدريب', fr: 'Formation', tr: 'Eğitim' },
  description: {
    en: 'Turn course inquiries into enrolled students, book trial classes and answer questions about schedules and levels fast.',
    ar: 'حوّل الاستفسارات عن الدورات إلى طلاب مسجلين، واحجز الحصص التجريبية وأجب بسرعة عن أسئلة المواعيد والمستويات.',
    fr: 'Transformez les demandes en inscriptions, planifiez les cours d’essai et répondez vite aux questions sur les horaires et les niveaux.',
    tr: 'Kurs taleplerini kayıtlı öğrenciye dönüştürün, deneme dersleri planlayın ve program ile seviye sorularını hızla yanıtlayın.',
  },
  pipelines: [
    {
      key: 'enrollment',
      name: { en: 'Enrollments', ar: 'التسجيلات', fr: 'Inscriptions', tr: 'Kayıtlar' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Course info sent', ar: 'تم إرسال تفاصيل الدورة', fr: 'Infos envoyées', tr: 'Kurs bilgisi gönderildi' }, color: '#0EA5E9', probability: 25 },
        { name: { en: 'Trial class booked', ar: 'حصة تجريبية محجوزة', fr: 'Cours d’essai planifié', tr: 'Deneme dersi planlandı' }, color: '#6366F1', probability: 45 },
        { name: { en: 'Trial attended', ar: 'حضر الحصة التجريبية', fr: 'Cours d’essai suivi', tr: 'Deneme dersine katıldı' }, color: '#F59E0B', probability: 65 },
        { name: { en: 'Awaiting payment', ar: 'بانتظار الدفع', fr: 'En attente de paiement', tr: 'Ödeme bekleniyor' }, color: '#F97316', probability: 85 },
        { name: { en: 'Enrolled', ar: 'تم التسجيل', fr: 'Inscrit', tr: 'Kayıt oldu' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    { key: 'course_interest', type: 'text', label: { en: 'Course of interest', ar: 'الدورة المطلوبة', fr: 'Formation souhaitée', tr: 'İlgilenilen kurs' } },
    {
      key: 'level', type: 'select',
      label: { en: 'Level', ar: 'المستوى', fr: 'Niveau', tr: 'Seviye' },
      options: {
        en: ['Beginner', 'Intermediate', 'Advanced'],
        ar: ['مبتدئ', 'متوسط', 'متقدم'],
        fr: ['Débutant', 'Intermédiaire', 'Avancé'],
        tr: ['Başlangıç', 'Orta', 'İleri'],
      },
    },
    {
      key: 'learning_format', type: 'select',
      label: { en: 'Format', ar: 'طريقة الدراسة', fr: 'Format', tr: 'Ders biçimi' },
      options: {
        en: ['In person', 'Online', 'Private lessons'],
        ar: ['حضوري', 'عن بُعد', 'دروس خصوصية'],
        fr: ['En présentiel', 'En ligne', 'Cours particuliers'],
        tr: ['Yüz yüze', 'Online', 'Özel ders'],
      },
    },
    { key: 'student_age', type: 'number', label: { en: 'Student age', ar: 'عمر الطالب', fr: 'Âge de l’élève', tr: 'Öğrenci yaşı' } },
    { key: 'start_date', type: 'date', label: { en: 'Preferred start date', ar: 'تاريخ البدء المفضل', fr: 'Date de début souhaitée', tr: 'Tercih edilen başlangıç tarihi' } },
  ],
  lifecycle: {
    lead: { en: 'Prospect', ar: 'مهتم', fr: 'Prospect', tr: 'Aday' },
    qualified: { en: 'Trial student', ar: 'طالب تجريبي', fr: 'Élève à l’essai', tr: 'Deneme öğrencisi' },
    customer: { en: 'Student', ar: 'طالب', fr: 'Élève', tr: 'Öğrenci' },
    repeat: { en: 'Returning student', ar: 'طالب عائد', fr: 'Élève fidèle', tr: 'Devam eden öğrenci' },
  },
  tags: [
    { key: 'trial_class', name: { en: 'trial-class', ar: 'حصة-تجريبية', fr: 'cours-essai', tr: 'deneme-dersi' } },
    { key: 'parent', name: { en: 'parent', ar: 'ولي-أمر', fr: 'parent', tr: 'veli' } },
    { key: 'online', name: { en: 'online', ar: 'عن-بعد', fr: 'en-ligne', tr: 'online' } },
    { key: 'course_info', name: { en: 'course-info', ar: 'تفاصيل-الدورة', fr: 'infos-formation', tr: 'kurs-bilgisi' } },
  ],
  quickReplies: [
    {
      key: 'qualify', shortcut: 'qualify',
      title: { en: 'Qualify a new inquiry', ar: 'تأهيل استفسار جديد', fr: 'Qualifier une demande', tr: 'Yeni talebi nitelendir' },
      message: {
        en: 'Thanks for your interest! To suggest the right course: which subject are you interested in, what is the current level, and do you prefer in-person or online classes?',
        ar: 'شكرًا لاهتمامك! حتى نقترح الدورة المناسبة: ما المادة التي تهمك؟ وما المستوى الحالي؟ وهل تفضل الدراسة حضوريًا أم عن بُعد؟',
        fr: 'Merci pour votre intérêt ! Pour vous proposer la bonne formation : quelle matière vous intéresse, quel est le niveau actuel et préférez-vous des cours en présentiel ou en ligne ?',
        tr: 'İlginiz için teşekkürler! Doğru kursu önerebilmemiz için: hangi alanla ilgileniyorsunuz, mevcut seviye nedir ve yüz yüze mi online mı ders tercih edersiniz?',
      },
    },
    {
      key: 'trial', shortcut: 'trial',
      title: { en: 'Offer a trial class', ar: 'اقتراح حصة تجريبية', fr: 'Proposer un cours d’essai', tr: 'Deneme dersi öner' },
      message: {
        en: 'Would you like to join a trial class first? It is a good way to meet the teacher and check the level. Which day and time suit you?',
        ar: 'هل تود حضور حصة تجريبية أولًا؟ إنها فرصة جيدة للتعرف على المدرّس وتحديد المستوى. ما اليوم والوقت المناسبان لك؟',
        fr: 'Souhaitez-vous d’abord assister à un cours d’essai ? C’est l’occasion de rencontrer l’enseignant et de vérifier le niveau. Quel jour et quelle heure vous conviennent ?',
        tr: 'Önce bir deneme dersine katılmak ister misiniz? Öğretmenle tanışmak ve seviyeyi belirlemek için iyi bir fırsat. Hangi gün ve saat size uygun?',
      },
    },
    {
      key: 'enroll', shortcut: 'enroll',
      title: { en: 'How to enroll', ar: 'طريقة التسجيل', fr: 'Comment s’inscrire', tr: 'Nasıl kayıt olunur' },
      message: {
        en: 'To complete your enrollment, please send the student’s full name, age and the course and group you have chosen. We will then confirm your place and the payment details.',
        ar: 'لإتمام التسجيل، يرجى إرسال اسم الطالب الكامل وعمره والدورة والمجموعة التي اخترتها. بعد ذلك نؤكد لك المقعد وتفاصيل الدفع.',
        fr: 'Pour finaliser l’inscription, envoyez le nom complet de l’élève, son âge ainsi que la formation et le groupe choisis. Nous confirmerons ensuite la place et les modalités de paiement.',
        tr: 'Kaydı tamamlamak için öğrencinin adını soyadını, yaşını ve seçtiğiniz kurs ile grubu gönderin. Ardından yerinizi ve ödeme bilgilerini onaylayacağız.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'trial_reminder', name: 'education_trial_class_reminder', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, a reminder of your trial class for {{2}} on {{3}}. Reply to this message if you need to change the time.',
        ar: 'مرحبًا {{1}}، نذكّرك بالحصة التجريبية لدورة {{2}} بتاريخ {{3}}. رُد على هذه الرسالة إذا أردت تغيير الموعد.',
        fr: 'Bonjour {{1}}, rappel de votre cours d’essai de {{2}} le {{3}}. Répondez à ce message pour changer l’horaire.',
        tr: 'Merhaba {{1}}, {{3}} tarihindeki {{2}} deneme dersinizi hatırlatırız. Saati değiştirmek için bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Student name', ar: 'اسم الطالب', fr: 'Nom de l’élève', tr: 'Öğrenci adı' },
        { en: 'Course name', ar: 'اسم الدورة', fr: 'Nom de la formation', tr: 'Kurs adı' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'new_course', name: 'education_new_course_announcement', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, registration is now open for our new course: {{2}}. Would you like the schedule and enrollment details?',
        ar: 'مرحبًا {{1}}، فُتح الآن باب التسجيل في دورتنا الجديدة: {{2}}. هل ترغب في معرفة المواعيد وتفاصيل التسجيل؟',
        fr: 'Bonjour {{1}}, les inscriptions sont ouvertes pour notre nouvelle formation : {{2}}. Souhaitez-vous le planning et les modalités d’inscription ?',
        tr: 'Merhaba {{1}}, yeni kursumuz için kayıtlar başladı: {{2}}. Ders programını ve kayıt bilgilerini ister misiniz?',
      },
      variables: [
        { en: 'Student name', ar: 'اسم الطالب', fr: 'Nom de l’élève', tr: 'Öğrenci adı' },
        { en: 'Course name', ar: 'اسم الدورة', fr: 'Nom de la formation', tr: 'Kurs adı' },
      ],
    },
  ],
  automations: [
    {
      key: 'course_info', tag: 'course_info',
      name: { en: 'Course information request', ar: 'طلب تفاصيل الدورات', fr: 'Demande d’informations', tr: 'Kurs bilgisi talebi' },
      keywords: { en: 'course, courses, schedule, fees', ar: 'دورة, دورات, كورس, مواعيد, رسوم', fr: 'formation, cours, horaires, tarifs', tr: 'kurs, ders, program, ücret' },
      reply: {
        en: 'Thanks for your interest in our courses! Tell us the subject, the student’s level and whether you prefer in-person or online classes, and we will send you the matching options.',
        ar: 'شكرًا لاهتمامك بدوراتنا! أخبرنا بالمادة ومستوى الطالب وهل تفضل الدراسة حضوريًا أم عن بُعد، وسنرسل لك الخيارات المناسبة.',
        fr: 'Merci pour votre intérêt pour nos formations ! Indiquez la matière, le niveau de l’élève et si vous préférez le présentiel ou le distanciel : nous vous enverrons les options adaptées.',
        tr: 'Kurslarımıza gösterdiğiniz ilgi için teşekkürler! Konuyu, öğrencinin seviyesini ve yüz yüze mi online mı tercih ettiğinizi yazın; size uygun seçenekleri gönderelim.',
      },
    },
    {
      key: 'trial_request', tag: 'trial_class',
      name: { en: 'Trial class request', ar: 'طلب حصة تجريبية', fr: 'Demande de cours d’essai', tr: 'Deneme dersi talebi' },
      keywords: { en: 'trial, free class, demo class', ar: 'تجريبية, حصة تجريبية, تجربة', fr: 'essai, cours d’essai, séance découverte', tr: 'deneme, deneme dersi, tanışma dersi' },
      reply: {
        en: 'Great choice! Send us the course you are interested in and two times that suit you, and our team will confirm your trial class here.',
        ar: 'اختيار موفق! أرسل لنا الدورة التي تهمك وموعدين يناسبانك، وسيؤكد فريقنا حصتك التجريبية هنا.',
        fr: 'Excellent choix ! Envoyez-nous la formation qui vous intéresse et deux créneaux possibles : notre équipe confirmera votre cours d’essai ici.',
        tr: 'Harika bir seçim! İlgilendiğiniz kursu ve size uyan iki saati gönderin; ekibimiz deneme dersinizi buradan onaylasın.',
      },
    },
  ],
  services: [
    {
      key: 'trial_class',
      name: { en: 'Trial class', ar: 'حصة تجريبية', fr: 'Cours d’essai', tr: 'Deneme dersi' },
      description: {
        en: 'Meet the teacher and try a class before enrolling.',
        ar: 'تعرّف على المدرّس وجرّب حصة قبل التسجيل.',
        fr: 'Rencontrez l’enseignant et testez un cours avant de vous inscrire.',
        tr: 'Kayıt olmadan önce öğretmenle tanışın ve bir dersi deneyin.',
      },
      duration_min: 60, price: 0,
    },
    {
      key: 'placement_test',
      name: { en: 'Level assessment', ar: 'تحديد المستوى', fr: 'Test de niveau', tr: 'Seviye tespit' },
      duration_min: 30, price: 0,
    },
  ],
  articles: [
    {
      key: 'enrollment_steps',
      title: { en: 'How enrollment works', ar: 'كيف يتم التسجيل', fr: 'Comment se déroule l’inscription', tr: 'Kayıt süreci nasıl işler' },
      body: {
        en: '1. Tell us the subject, the student’s level and your preferred format.\n2. We send you the matching courses and their schedules.\n3. Join a trial class or a level assessment if you wish.\n4. Choose your group, send the student’s details and complete the payment to confirm your place.',
        ar: '1. أخبرنا بالمادة ومستوى الطالب وطريقة الدراسة المفضلة.\n2. نرسل لك الدورات المناسبة ومواعيدها.\n3. احضر حصة تجريبية أو اختبار تحديد المستوى إن رغبت.\n4. اختر مجموعتك وأرسل بيانات الطالب وأكمل الدفع لتأكيد مقعدك.',
        fr: '1. Indiquez la matière, le niveau de l’élève et le format souhaité.\n2. Nous vous envoyons les formations adaptées et leurs horaires.\n3. Suivez un cours d’essai ou un test de niveau si vous le souhaitez.\n4. Choisissez votre groupe, envoyez les informations de l’élève et réglez le paiement pour confirmer la place.',
        tr: '1. Konuyu, öğrencinin seviyesini ve tercih ettiğiniz ders biçimini bize iletin.\n2. Size uygun kursları ve programlarını gönderelim.\n3. Dilerseniz bir deneme dersine veya seviye tespitine katılın.\n4. Grubunuzu seçin, öğrenci bilgilerini gönderin ve yerinizi onaylatmak için ödemeyi tamamlayın.',
      },
    },
    {
      key: 'missed_class',
      title: { en: 'Missing a class', ar: 'التغيب عن حصة', fr: 'En cas d’absence', tr: 'Derse katılamazsanız' },
      body: {
        en: 'If you cannot attend a class, let us know on WhatsApp as early as possible. Our team will tell you how to catch up, for example by joining another group or receiving the class materials. Regular attendance helps students keep pace with their group.',
        ar: 'إذا تعذّر عليك حضور حصة، أبلغنا عبر واتساب في أقرب وقت. سيخبرك فريقنا بطريقة التعويض، مثل الانضمام إلى مجموعة أخرى أو استلام مواد الحصة. الحضور المنتظم يساعد الطالب على مواكبة مجموعته.',
        fr: 'Si vous ne pouvez pas assister à un cours, prévenez-nous sur WhatsApp le plus tôt possible. Notre équipe vous indiquera comment rattraper, par exemple en rejoignant un autre groupe ou en recevant les supports du cours. Une présence régulière aide l’élève à suivre le rythme du groupe.',
        tr: 'Bir derse katılamayacaksanız WhatsApp üzerinden en kısa sürede bize haber verin. Ekibimiz, örneğin başka bir gruba katılarak veya ders materyallerini alarak nasıl telafi edebileceğinizi söyler. Düzenli katılım, öğrencinin grubuna ayak uydurmasına yardımcı olur.',
      },
    },
  ],
}

export default pack
