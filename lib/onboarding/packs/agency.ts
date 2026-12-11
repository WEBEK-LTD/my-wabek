// Industry template pack: marketing, digital and creative agencies.
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'agency',
  version: 1,
  icon: 'megaphone',
  accent: '#4F46E5',
  name: { en: 'Agency', ar: 'الوكالات التسويقية', fr: 'Agence', tr: 'Ajans' },
  description: {
    en: 'Move prospects from first brief to signed proposal, book discovery calls and keep every client conversation in one place.',
    ar: 'انقل العملاء المحتملين من أول طلب حتى توقيع العرض، واحجز مكالمات التعارف واجمع كل محادثات العملاء في مكان واحد.',
    fr: 'Faites passer vos prospects du premier brief à la proposition signée, planifiez les appels découverte et centralisez les échanges clients.',
    tr: 'Adayları ilk brief’ten imzalı teklife taşıyın, tanışma görüşmeleri planlayın ve tüm müşteri yazışmalarını tek yerde tutun.',
  },
  pipelines: [
    {
      key: 'proposals',
      name: { en: 'Proposals', ar: 'العروض', fr: 'Propositions', tr: 'Teklifler' },
      stages: [
        { name: { en: 'New lead', ar: 'عميل محتمل جديد', fr: 'Nouveau prospect', tr: 'Yeni aday' }, color: '#64748B', probability: 10 },
        { name: { en: 'Discovery call', ar: 'مكالمة تعارف', fr: 'Appel découverte', tr: 'Tanışma görüşmesi' }, color: '#0EA5E9', probability: 25 },
        { name: { en: 'Brief received', ar: 'تم استلام الموجز', fr: 'Brief reçu', tr: 'Brief alındı' }, color: '#6366F1', probability: 40 },
        { name: { en: 'Proposal sent', ar: 'تم إرسال العرض', fr: 'Proposition envoyée', tr: 'Teklif gönderildi' }, color: '#F59E0B', probability: 60 },
        { name: { en: 'Negotiation', ar: 'تفاوض', fr: 'Négociation', tr: 'Pazarlık' }, color: '#F97316', probability: 80 },
        { name: { en: 'Signed', ar: 'تم التوقيع', fr: 'Signé', tr: 'İmzalandı' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    { key: 'company_name', type: 'text', label: { en: 'Company', ar: 'الشركة', fr: 'Entreprise', tr: 'Şirket' } },
    {
      key: 'service_needed', type: 'select',
      label: { en: 'Service needed', ar: 'الخدمة المطلوبة', fr: 'Service souhaité', tr: 'İstenen hizmet' },
      options: {
        en: ['Social media', 'Advertising', 'Branding', 'Website', 'Content', 'SEO'],
        ar: ['وسائل التواصل الاجتماعي', 'الإعلانات', 'الهوية البصرية', 'موقع إلكتروني', 'المحتوى', 'تحسين محركات البحث'],
        fr: ['Réseaux sociaux', 'Publicité', 'Image de marque', 'Site web', 'Contenu', 'Référencement'],
        tr: ['Sosyal medya', 'Reklam', 'Marka kimliği', 'Web sitesi', 'İçerik', 'SEO'],
      },
    },
    { key: 'monthly_budget', type: 'number', label: { en: 'Monthly budget', ar: 'الميزانية الشهرية', fr: 'Budget mensuel', tr: 'Aylık bütçe' } },
    { key: 'decision_date', type: 'date', label: { en: 'Expected decision date', ar: 'موعد القرار المتوقع', fr: 'Date de décision prévue', tr: 'Beklenen karar tarihi' } },
    { key: 'website', type: 'text', label: { en: 'Website', ar: 'الموقع الإلكتروني', fr: 'Site web', tr: 'Web sitesi' } },
  ],
  lifecycle: {
    lead: { en: 'Prospect', ar: 'عميل محتمل', fr: 'Prospect', tr: 'Aday' },
    qualified: { en: 'Qualified prospect', ar: 'عميل محتمل مؤهل', fr: 'Prospect qualifié', tr: 'Nitelikli aday' },
    customer: { en: 'Client', ar: 'عميل', fr: 'Client', tr: 'Müşteri' },
    repeat: { en: 'Retainer client', ar: 'عميل بعقد مستمر', fr: 'Client récurrent', tr: 'Sözleşmeli müşteri' },
  },
  tags: [
    { key: 'discovery_call', name: { en: 'discovery-call', ar: 'مكالمة-تعارف', fr: 'appel-decouverte', tr: 'tanisma-gorusmesi' } },
    { key: 'proposal', name: { en: 'proposal', ar: 'عرض', fr: 'proposition', tr: 'teklif' } },
    { key: 'retainer', name: { en: 'retainer', ar: 'عقد-شهري', fr: 'contrat-mensuel', tr: 'aylik-sozlesme' } },
    { key: 'pricing_request', name: { en: 'pricing-request', ar: 'طلب-أسعار', fr: 'demande-tarifs', tr: 'fiyat-talebi' } },
  ],
  quickReplies: [
    {
      key: 'qualify', shortcut: 'brief',
      title: { en: 'Ask for a brief', ar: 'طلب موجز المشروع', fr: 'Demander un brief', tr: 'Brief iste' },
      message: {
        en: 'Thanks for reaching out! To understand your project: what does your company do, which service are you looking for, what are your goals and what budget range do you have in mind?',
        ar: 'شكرًا لتواصلك! حتى نفهم مشروعك: ما نشاط شركتك؟ وما الخدمة التي تبحث عنها؟ وما أهدافك؟ وما نطاق الميزانية الذي تفكر فيه؟',
        fr: 'Merci pour votre message ! Pour bien comprendre votre projet : quelle est votre activité, quel service recherchez-vous, quels sont vos objectifs et quelle fourchette de budget envisagez-vous ?',
        tr: 'Bize ulaştığınız için teşekkürler! Projenizi anlamak için: şirketiniz ne iş yapıyor, hangi hizmeti arıyorsunuz, hedefleriniz neler ve düşündüğünüz bütçe aralığı nedir?',
      },
    },
    {
      key: 'call', shortcut: 'call',
      title: { en: 'Offer a discovery call', ar: 'اقتراح مكالمة تعارف', fr: 'Proposer un appel découverte', tr: 'Tanışma görüşmesi öner' },
      message: {
        en: 'The easiest next step is a short discovery call to talk through your goals. Which day and time work for you this week?',
        ar: 'أسهل خطوة تالية هي مكالمة تعارف قصيرة نناقش فيها أهدافك. ما اليوم والوقت المناسبان لك هذا الأسبوع؟',
        fr: 'La prochaine étape la plus simple est un court appel découverte pour parler de vos objectifs. Quel jour et quelle heure vous conviennent cette semaine ?',
        tr: 'En kolay sonraki adım, hedeflerinizi konuşacağımız kısa bir tanışma görüşmesi. Bu hafta hangi gün ve saat size uygun?',
      },
    },
    {
      key: 'followup', shortcut: 'followup',
      title: { en: 'Follow up on a proposal', ar: 'متابعة العرض', fr: 'Relancer une proposition', tr: 'Teklifi takip et' },
      message: {
        en: 'Just checking in on the proposal we sent. Do you have any questions, or would it help to go through it together on a quick call?',
        ar: 'أردنا الاطمئنان بخصوص العرض الذي أرسلناه. هل لديك أي أسئلة، أم تفضل أن نراجعه معًا في مكالمة قصيرة؟',
        fr: 'Je reviens vers vous au sujet de la proposition envoyée. Avez-vous des questions, ou préférez-vous que nous la parcourions ensemble lors d’un court appel ?',
        tr: 'Gönderdiğimiz teklifle ilgili durumu sormak istedik. Sorularınız var mı, yoksa kısa bir görüşmede birlikte üzerinden geçelim mi?',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'call_reminder', name: 'agency_discovery_call_reminder', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, a reminder of our discovery call on {{2}}. You will receive the meeting link from {{3}}. Reply here if you need to change the time.',
        ar: 'مرحبًا {{1}}، نذكّرك بمكالمة التعارف بتاريخ {{2}}. سيصلك رابط الاجتماع من {{3}}. رُد هنا إذا أردت تغيير الموعد.',
        fr: 'Bonjour {{1}}, rappel de notre appel découverte le {{2}}. Vous recevrez le lien de la réunion de la part de {{3}}. Répondez ici pour changer l’horaire.',
        tr: 'Merhaba {{1}}, {{2}} tarihindeki tanışma görüşmemizi hatırlatırız. Toplantı bağlantısı size {{3}} tarafından iletilecek. Saati değiştirmek için buradan yanıtlayın.',
      },
      variables: [
        { en: 'Contact name', ar: 'اسم جهة الاتصال', fr: 'Nom du contact', tr: 'Kişi adı' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
        { en: 'Account manager', ar: 'مدير الحساب', fr: 'Chef de projet', tr: 'Müşteri temsilcisi' },
      ],
    },
    {
      key: 'proposal_followup', name: 'agency_proposal_followup', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, following up on the proposal we sent for {{2}}. Would you like to go through it together on a short call this week?',
        ar: 'مرحبًا {{1}}، نتابع معك بخصوص العرض الذي أرسلناه لمشروع {{2}}. هل تود أن نراجعه معًا في مكالمة قصيرة هذا الأسبوع؟',
        fr: 'Bonjour {{1}}, nous revenons vers vous au sujet de la proposition envoyée pour {{2}}. Souhaitez-vous la parcourir ensemble lors d’un court appel cette semaine ?',
        tr: 'Merhaba {{1}}, {{2}} için gönderdiğimiz teklifle ilgili size ulaşıyoruz. Bu hafta kısa bir görüşmede birlikte üzerinden geçmek ister misiniz?',
      },
      variables: [
        { en: 'Contact name', ar: 'اسم جهة الاتصال', fr: 'Nom du contact', tr: 'Kişi adı' },
        { en: 'Project name', ar: 'اسم المشروع', fr: 'Nom du projet', tr: 'Proje adı' },
      ],
    },
  ],
  automations: [
    {
      key: 'pricing_request', tag: 'pricing_request',
      name: { en: 'Pricing request', ar: 'طلب الأسعار', fr: 'Demande de tarifs', tr: 'Fiyat talebi' },
      keywords: { en: 'price, pricing, quote, cost', ar: 'سعر, أسعار, اسعار, عرض سعر, تكلفة', fr: 'tarif, prix, devis, coût', tr: 'fiyat, teklif, ücret, maliyet' },
      reply: {
        en: 'Thanks for your interest! Our pricing depends on the scope of work. Tell us which service you need, your goals and your timeline, and we will prepare a tailored proposal.',
        ar: 'شكرًا لاهتمامك! تعتمد أسعارنا على نطاق العمل. أخبرنا بالخدمة التي تحتاجها وأهدافك والمدة الزمنية، وسنجهز لك عرضًا مخصصًا.',
        fr: 'Merci pour votre intérêt ! Nos tarifs dépendent du périmètre du projet. Indiquez le service souhaité, vos objectifs et vos délais : nous préparerons une proposition sur mesure.',
        tr: 'İlginiz için teşekkürler! Fiyatlarımız işin kapsamına göre belirlenir. İhtiyacınız olan hizmeti, hedeflerinizi ve zaman planınızı yazın; size özel bir teklif hazırlayalım.',
      },
    },
    {
      key: 'meeting_request', tag: 'discovery_call',
      name: { en: 'Meeting request', ar: 'طلب اجتماع', fr: 'Demande de rendez-vous', tr: 'Toplantı talebi' },
      keywords: { en: 'meeting, call, consultation', ar: 'اجتماع, مكالمة, استشارة, موعد', fr: 'rendez-vous, appel, réunion', tr: 'toplantı, görüşme, randevu' },
      reply: {
        en: 'Happy to talk! Send us two times that suit you and a short description of your project, and our team will confirm a discovery call here.',
        ar: 'يسعدنا التحدث معك! أرسل لنا موعدين يناسبانك ووصفًا مختصرًا لمشروعك، وسيؤكد فريقنا مكالمة التعارف هنا.',
        fr: 'Avec plaisir ! Envoyez-nous deux créneaux possibles et une courte description de votre projet : notre équipe confirmera un appel découverte ici.',
        tr: 'Konuşmaktan memnuniyet duyarız! Size uyan iki saati ve projenizin kısa bir açıklamasını gönderin; ekibimiz tanışma görüşmesini buradan onaylasın.',
      },
    },
  ],
  services: [
    {
      key: 'discovery_call',
      name: { en: 'Discovery call', ar: 'مكالمة تعارف', fr: 'Appel découverte', tr: 'Tanışma görüşmesi' },
      description: {
        en: 'A short call to understand your goals and how we can help.',
        ar: 'مكالمة قصيرة لفهم أهدافك وكيف يمكننا مساعدتك.',
        fr: 'Un court appel pour comprendre vos objectifs et voir comment vous aider.',
        tr: 'Hedeflerinizi ve size nasıl yardımcı olabileceğimizi anlamak için kısa bir görüşme.',
      },
      duration_min: 30, price: 0,
    },
  ],
  articles: [
    {
      key: 'working_with_us',
      title: { en: 'How working with us works', ar: 'كيف نعمل معك', fr: 'Comment nous travaillons ensemble', tr: 'Bizimle çalışma süreci' },
      body: {
        en: '1. Book a short discovery call to tell us about your business and goals.\n2. Send us a brief with the scope, timeline and budget range.\n3. We prepare a proposal with the plan, deliverables and pricing.\n4. Once you approve it, we kick off the project and keep you updated on WhatsApp.',
        ar: '1. احجز مكالمة تعارف قصيرة لتخبرنا عن نشاطك وأهدافك.\n2. أرسل لنا موجزًا يتضمن نطاق العمل والمدة ونطاق الميزانية.\n3. نجهّز عرضًا يتضمن الخطة والمخرجات والأسعار.\n4. بعد موافقتك نبدأ المشروع ونطلعك على المستجدات عبر واتساب.',
        fr: '1. Réservez un court appel découverte pour nous présenter votre activité et vos objectifs.\n2. Envoyez-nous un brief avec le périmètre, les délais et la fourchette de budget.\n3. Nous préparons une proposition avec le plan d’action, les livrables et les tarifs.\n4. Après validation, nous lançons le projet et vous tenons informé sur WhatsApp.',
        tr: '1. İşinizi ve hedeflerinizi anlatmak için kısa bir tanışma görüşmesi ayarlayın.\n2. Kapsam, zaman planı ve bütçe aralığını içeren bir brief gönderin.\n3. Plan, teslimatlar ve fiyatları içeren bir teklif hazırlarız.\n4. Onayınızın ardından projeye başlar, sizi WhatsApp üzerinden bilgilendiririz.',
      },
    },
    {
      key: 'good_brief',
      title: { en: 'What to include in your brief', ar: 'ماذا تتضمن في موجز مشروعك', fr: 'Que mettre dans votre brief', tr: 'Brief’inizde neler olmalı' },
      body: {
        en: '1. A short description of your business and your audience.\n2. The goal of the project and how you will measure success.\n3. The services you need and any examples you like.\n4. Your timeline and budget range, so we can propose a realistic plan.',
        ar: '1. وصف مختصر لنشاطك وجمهورك.\n2. هدف المشروع وكيف ستقيس نجاحه.\n3. الخدمات التي تحتاجها وأي أمثلة تعجبك.\n4. المدة الزمنية ونطاق الميزانية، حتى نقترح خطة واقعية.',
        fr: '1. Une courte présentation de votre activité et de votre public.\n2. L’objectif du projet et la façon de mesurer sa réussite.\n3. Les services souhaités et des exemples qui vous plaisent.\n4. Vos délais et votre fourchette de budget, pour une proposition réaliste.',
        tr: '1. İşinizin ve hedef kitlenizin kısa bir tanımı.\n2. Projenin amacı ve başarıyı nasıl ölçeceğiniz.\n3. İhtiyaç duyduğunuz hizmetler ve beğendiğiniz örnekler.\n4. Gerçekçi bir plan önerebilmemiz için zaman planınız ve bütçe aralığınız.',
      },
    },
  ],
}

export default pack
