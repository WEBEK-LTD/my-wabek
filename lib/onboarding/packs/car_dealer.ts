// Industry template pack: car dealers (new and used vehicles).
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'car_dealer',
  version: 1,
  icon: 'truck',
  accent: '#0369A1',
  name: { en: 'Car dealer', ar: 'معارض السيارات', fr: 'Concession automobile', tr: 'Otomobil bayisi' },
  description: {
    en: 'Follow car buyers from first question to delivery, book test drives and handle financing and trade-in requests in one place.',
    ar: 'تابع مشتري السيارات من أول سؤال حتى التسليم، واحجز تجارب القيادة وأدِر طلبات التمويل والاستبدال في مكان واحد.',
    fr: 'Suivez vos acheteurs de la première question à la livraison, planifiez les essais et gérez financements et reprises au même endroit.',
    tr: 'Araç alıcılarını ilk sorudan teslimata kadar takip edin, test sürüşleri planlayın, finansman ve takas taleplerini tek yerden yönetin.',
  },
  pipelines: [
    {
      key: 'vehicle_sales',
      name: { en: 'Vehicle sales', ar: 'مبيعات السيارات', fr: 'Ventes de véhicules', tr: 'Araç satışları' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Needs identified', ar: 'تم تحديد الاحتياج', fr: 'Besoin identifié', tr: 'İhtiyaç belirlendi' }, color: '#0EA5E9', probability: 25 },
        { name: { en: 'Test drive booked', ar: 'تجربة قيادة محجوزة', fr: 'Essai planifié', tr: 'Test sürüşü planlandı' }, color: '#6366F1', probability: 45 },
        { name: { en: 'Offer & financing', ar: 'العرض والتمويل', fr: 'Offre et financement', tr: 'Teklif ve finansman' }, color: '#F59E0B', probability: 65 },
        { name: { en: 'Deposit paid', ar: 'تم دفع العربون', fr: 'Acompte versé', tr: 'Kapora ödendi' }, color: '#F97316', probability: 85 },
        { name: { en: 'Car delivered', ar: 'تم تسليم السيارة', fr: 'Véhicule livré', tr: 'Araç teslim edildi' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    { key: 'model_interest', type: 'text', label: { en: 'Model of interest', ar: 'الطراز المطلوب', fr: 'Modèle recherché', tr: 'İlgilenilen model' } },
    {
      key: 'condition', type: 'select',
      label: { en: 'New or used', ar: 'جديدة أو مستعملة', fr: 'Neuf ou occasion', tr: 'Sıfır veya ikinci el' },
      options: { en: ['New', 'Used'], ar: ['جديدة', 'مستعملة'], fr: ['Neuf', 'Occasion'], tr: ['Sıfır', 'İkinci el'] },
    },
    {
      key: 'payment_method', type: 'select',
      label: { en: 'Payment method', ar: 'طريقة الدفع', fr: 'Mode de paiement', tr: 'Ödeme şekli' },
      options: {
        en: ['Cash', 'Financing', 'Leasing'],
        ar: ['نقدًا', 'تمويل', 'تأجير'],
        fr: ['Comptant', 'Crédit', 'Location (LOA)'],
        tr: ['Peşin', 'Kredi', 'Leasing'],
      },
    },
    { key: 'budget', type: 'number', label: { en: 'Budget', ar: 'الميزانية', fr: 'Budget', tr: 'Bütçe' } },
    { key: 'trade_in_vehicle', type: 'text', label: { en: 'Trade-in vehicle', ar: 'السيارة المراد استبدالها', fr: 'Véhicule à reprendre', tr: 'Takas aracı' } },
  ],
  lifecycle: {
    lead: { en: 'Inquiry', ar: 'استفسار', fr: 'Demande', tr: 'Talep' },
    qualified: { en: 'Active buyer', ar: 'مشترٍ جاد', fr: 'Acheteur actif', tr: 'Aktif alıcı' },
    customer: { en: 'Owner', ar: 'مالك سيارة', fr: 'Propriétaire', tr: 'Araç sahibi' },
    repeat: { en: 'Returning customer', ar: 'عميل عائد', fr: 'Client fidèle', tr: 'Tekrar gelen müşteri' },
  },
  tags: [
    { key: 'test_drive', name: { en: 'test-drive', ar: 'تجربة-قيادة', fr: 'essai-routier', tr: 'test-surusu' } },
    { key: 'financing', name: { en: 'financing', ar: 'تمويل', fr: 'financement', tr: 'finansman' } },
    { key: 'trade_in', name: { en: 'trade-in', ar: 'استبدال', fr: 'reprise', tr: 'takas' } },
    { key: 'service', name: { en: 'service', ar: 'صيانة', fr: 'entretien', tr: 'servis' } },
  ],
  quickReplies: [
    {
      key: 'qualify', shortcut: 'qualify',
      title: { en: 'Qualify a buyer', ar: 'تأهيل مشترٍ', fr: 'Qualifier un acheteur', tr: 'Alıcıyı nitelendir' },
      message: {
        en: 'Thanks for your interest! To help you find the right car: which model or type are you looking for, new or used, what budget, and will you pay cash or need financing?',
        ar: 'شكرًا لاهتمامك! حتى نساعدك في إيجاد السيارة المناسبة: ما الطراز أو الفئة التي تبحث عنها؟ جديدة أم مستعملة؟ وما الميزانية؟ وهل ستدفع نقدًا أم تحتاج إلى تمويل؟',
        fr: 'Merci pour votre intérêt ! Pour trouver le bon véhicule : quel modèle ou type recherchez-vous, neuf ou d’occasion, quel budget, et paiement comptant ou financement ?',
        tr: 'İlginiz için teşekkürler! Doğru aracı bulmak için: hangi model veya tipi arıyorsunuz, sıfır mı ikinci el mi, bütçeniz nedir ve peşin mi ödeyeceksiniz yoksa krediye mi ihtiyacınız var?',
      },
    },
    {
      key: 'test_drive', shortcut: 'drive',
      title: { en: 'Offer a test drive', ar: 'اقتراح تجربة قيادة', fr: 'Proposer un essai', tr: 'Test sürüşü öner' },
      message: {
        en: 'The best way to decide is behind the wheel. Would you like to book a test drive? Tell me the day and time that suit you, and please bring your driving licence.',
        ar: 'أفضل طريقة لاتخاذ القرار هي التجربة بنفسك. هل تود حجز تجربة قيادة؟ أخبرني باليوم والوقت المناسبين، ولا تنسَ إحضار رخصة القيادة.',
        fr: 'Le mieux pour décider, c’est de l’essayer. Souhaitez-vous réserver un essai ? Indiquez-moi le jour et l’heure qui vous conviennent, et pensez à apporter votre permis.',
        tr: 'Karar vermenin en iyi yolu direksiyona geçmek. Test sürüşü ayarlayalım mı? Size uygun gün ve saati yazın, ehliyetinizi getirmeyi unutmayın.',
      },
    },
    {
      key: 'trade_in', shortcut: 'tradein',
      title: { en: 'Trade-in details', ar: 'تفاصيل الاستبدال', fr: 'Infos reprise', tr: 'Takas bilgileri' },
      message: {
        en: 'For a trade-in estimate, please send the make, model, year, mileage and a few photos of your current car. Our team will review them and get back to you.',
        ar: 'لتقدير قيمة سيارتك للاستبدال، أرسل الماركة والطراز وسنة الصنع وعدد الكيلومترات وبعض الصور. سيراجعها فريقنا ويعود إليك.',
        fr: 'Pour une estimation de reprise, envoyez la marque, le modèle, l’année, le kilométrage et quelques photos de votre véhicule. Notre équipe les étudie et revient vers vous.',
        tr: 'Takas değerlendirmesi için mevcut aracınızın marka, model, yıl ve kilometre bilgisini birkaç fotoğrafla birlikte gönderin. Ekibimiz inceleyip size dönüş yapsın.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'test_drive_reminder', name: 'car_test_drive_reminder', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, a reminder of your test drive of the {{2}} on {{3}}. Please bring your driving licence and reply here if you need to change the time.',
        ar: 'مرحبًا {{1}}، نذكّرك بموعد تجربة قيادة {{2}} بتاريخ {{3}}. يرجى إحضار رخصة القيادة والرد هنا إذا أردت تغيير الموعد.',
        fr: 'Bonjour {{1}}, rappel de votre essai du véhicule {{2}} le {{3}}. Pensez à votre permis et répondez ici pour changer l’horaire.',
        tr: 'Merhaba {{1}}, {{3}} tarihindeki {{2}} test sürüşünüzü hatırlatırız. Lütfen ehliyetinizi getirin, saati değiştirmek için buradan yanıtlayın.',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Car model', ar: 'طراز السيارة', fr: 'Modèle du véhicule', tr: 'Araç modeli' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'new_arrival', name: 'car_dealer_new_arrival', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, a car matching your search has just arrived in our showroom: {{2}}. Would you like the details or a test drive?',
        ar: 'مرحبًا {{1}}، وصلت للتو إلى معرضنا سيارة تطابق بحثك: {{2}}. هل ترغب في التفاصيل أو في تجربة قيادة؟',
        fr: 'Bonjour {{1}}, un véhicule correspondant à votre recherche vient d’arriver chez nous : {{2}}. Souhaitez-vous les détails ou un essai ?',
        tr: 'Merhaba {{1}}, aradığınıza uygun bir araç showroomumuza yeni geldi: {{2}}. Detayları veya bir test sürüşü ister misiniz?',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Car model and year', ar: 'طراز السيارة وسنة الصنع', fr: 'Modèle et année', tr: 'Araç modeli ve yılı' },
      ],
    },
  ],
  automations: [
    {
      key: 'test_drive_request', tag: 'test_drive',
      name: { en: 'Test drive request', ar: 'طلب تجربة قيادة', fr: 'Demande d’essai', tr: 'Test sürüşü talebi' },
      keywords: { en: 'test drive, try the car, drive', ar: 'تجربة قيادة, تجربة, تست درايف', fr: 'essai, essayer, essai routier', tr: 'test sürüşü, test, deneme sürüşü' },
      reply: {
        en: 'Happy to arrange a test drive! Tell us the model you are interested in and two times that suit you, and our team will confirm here. Please bring your driving licence.',
        ar: 'يسعدنا ترتيب تجربة قيادة لك! أخبرنا بالطراز الذي يهمك وموعدين يناسبانك، وسيؤكد فريقنا الموعد هنا. يرجى إحضار رخصة القيادة.',
        fr: 'Avec plaisir pour un essai ! Indiquez le modèle qui vous intéresse et deux créneaux possibles : notre équipe confirmera ici. Pensez à votre permis de conduire.',
        tr: 'Test sürüşü ayarlamaktan memnuniyet duyarız! İlgilendiğiniz modeli ve size uyan iki saati yazın, ekibimiz buradan onaylasın. Lütfen ehliyetinizi getirin.',
      },
    },
    {
      key: 'financing_request', tag: 'financing',
      name: { en: 'Financing question', ar: 'سؤال عن التمويل', fr: 'Question de financement', tr: 'Finansman sorusu' },
      keywords: { en: 'financing, finance, installments, loan', ar: 'تمويل, تقسيط, أقساط, اقساط', fr: 'financement, crédit, mensualités', tr: 'kredi, taksit, finansman' },
      reply: {
        en: 'We can help you with financing options. Send us the car you are interested in, the down payment you have in mind and the term you prefer, and our team will get back to you with options.',
        ar: 'يمكننا مساعدتك في خيارات التمويل. أرسل لنا السيارة التي تهمك والدفعة الأولى التي تفكر بها والمدة المفضلة، وسيعود إليك فريقنا بالخيارات المتاحة.',
        fr: 'Nous pouvons vous accompagner pour le financement. Indiquez le véhicule qui vous intéresse, l’apport envisagé et la durée souhaitée : notre équipe vous proposera des solutions.',
        tr: 'Finansman seçeneklerinde size yardımcı olabiliriz. İlgilendiğiniz aracı, düşündüğünüz peşinatı ve tercih ettiğiniz vadeyi yazın; ekibimiz size seçeneklerle dönsün.',
      },
    },
  ],
  services: [
    {
      key: 'test_drive',
      name: { en: 'Test drive', ar: 'تجربة قيادة', fr: 'Essai routier', tr: 'Test sürüşü' },
      description: {
        en: 'Drive the car you are interested in with one of our advisors.',
        ar: 'قُد السيارة التي تهمك برفقة أحد مستشارينا.',
        fr: 'Essayez le véhicule qui vous intéresse avec l’un de nos conseillers.',
        tr: 'İlgilendiğiniz aracı danışmanlarımızdan biriyle sürün.',
      },
      duration_min: 30, price: 0,
    },
    {
      key: 'service_appointment',
      name: { en: 'Service appointment', ar: 'موعد صيانة', fr: 'Rendez-vous atelier', tr: 'Servis randevusu' },
      description: {
        en: 'Maintenance or inspection at our workshop.',
        ar: 'صيانة أو فحص في ورشتنا.',
        fr: 'Entretien ou contrôle dans notre atelier.',
        tr: 'Servisimizde bakım veya kontrol.',
      },
      duration_min: 120, price: 0,
    },
  ],
  articles: [
    {
      key: 'buying_process',
      title: { en: 'How buying a car with us works', ar: 'كيف تشتري سيارتك معنا', fr: 'Comment acheter un véhicule chez nous', tr: 'Bizden araç almak nasıl işler' },
      body: {
        en: '1. Tell us the model, budget and whether you prefer new or used.\n2. We send you matching cars and book a test drive.\n3. Choose how to pay: cash, financing or leasing. We can include a trade-in of your current car.\n4. Pay the deposit, complete the paperwork and pick up your car.',
        ar: '1. أخبرنا بالطراز والميزانية وهل تفضل سيارة جديدة أم مستعملة.\n2. نرسل لك السيارات المناسبة ونحجز تجربة قيادة.\n3. اختر طريقة الدفع: نقدًا أو تمويل أو تأجير، ويمكن احتساب سيارتك الحالية ضمن الاستبدال.\n4. ادفع العربون وأكمل الأوراق واستلم سيارتك.',
        fr: '1. Indiquez le modèle, le budget et si vous préférez du neuf ou de l’occasion.\n2. Nous vous envoyons des véhicules adaptés et planifions un essai.\n3. Choisissez votre mode de paiement : comptant, crédit ou location. Nous pouvons intégrer la reprise de votre véhicule actuel.\n4. Versez l’acompte, finalisez les papiers et récupérez votre voiture.',
        tr: '1. Modeli, bütçenizi ve sıfır mı ikinci el mi tercih ettiğinizi bize iletin.\n2. Size uygun araçları gönderir ve test sürüşü planlarız.\n3. Ödeme şeklini seçin: peşin, kredi veya leasing. Mevcut aracınızı takasa dahil edebiliriz.\n4. Kaporayı ödeyin, evrakları tamamlayın ve aracınızı teslim alın.',
      },
    },
    {
      key: 'trade_in_faq',
      title: { en: 'Trading in your car', ar: 'استبدال سيارتك', fr: 'Faire reprendre votre véhicule', tr: 'Aracınızı takasa vermek' },
      body: {
        en: 'Send us the make, model, year and mileage of your car with a few clear photos. Our team gives you a first estimate on WhatsApp, then confirms the final value after inspecting the car. The trade-in value can go towards your next car.',
        ar: 'أرسل لنا ماركة سيارتك وطرازها وسنة صنعها وعدد الكيلومترات مع بعض الصور الواضحة. يقدم لك فريقنا تقديرًا أوليًا عبر واتساب، ثم يؤكد القيمة النهائية بعد فحص السيارة. ويمكن خصم قيمة الاستبدال من سعر سيارتك الجديدة.',
        fr: 'Envoyez-nous la marque, le modèle, l’année et le kilométrage de votre véhicule avec quelques photos nettes. Notre équipe vous donne une première estimation sur WhatsApp, puis confirme la valeur après inspection. La reprise peut être déduite de votre prochain achat.',
        tr: 'Aracınızın marka, model, yıl ve kilometre bilgisini birkaç net fotoğrafla gönderin. Ekibimiz WhatsApp üzerinden ilk tahmini verir, aracı inceledikten sonra kesin değeri onaylar. Takas değeri yeni aracınızın bedelinden düşülebilir.',
      },
    },
  ],
}

export default pack
