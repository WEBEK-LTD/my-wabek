// Industry template pack: real estate agencies (sales and rentals).
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'real_estate',
  version: 1,
  icon: 'home-modern',
  accent: '#2563EB',
  name: { en: 'Real estate', ar: 'العقارات', fr: 'Immobilier', tr: 'Emlak' },
  description: {
    en: 'Track buyers and tenants from first inquiry to signed contract, book viewings and answer listing questions fast.',
    ar: 'تابع المشترين والمستأجرين من أول استفسار حتى توقيع العقد، واحجز المعاينات وأجب عن أسئلة العقارات بسرعة.',
    fr: 'Suivez acheteurs et locataires de la première demande à la signature, planifiez les visites et répondez vite aux questions sur les biens.',
    tr: 'Alıcı ve kiracıları ilk talepten imzaya kadar takip edin, gösterim planlayın ve ilan sorularını hızla yanıtlayın.',
  },
  pipelines: [
    {
      key: 'sales',
      name: { en: 'Property deals', ar: 'صفقات العقارات', fr: 'Affaires immobilières', tr: 'Emlak fırsatları' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Qualified', ar: 'مؤهل', fr: 'Qualifié', tr: 'Nitelikli' }, color: '#0EA5E9', probability: 25 },
        { name: { en: 'Viewing booked', ar: 'معاينة محجوزة', fr: 'Visite planifiée', tr: 'Gösterim planlandı' }, color: '#6366F1', probability: 40 },
        { name: { en: 'Offer made', ar: 'تم تقديم عرض', fr: 'Offre faite', tr: 'Teklif verildi' }, color: '#F59E0B', probability: 65 },
        { name: { en: 'Negotiation', ar: 'تفاوض', fr: 'Négociation', tr: 'Pazarlık' }, color: '#F97316', probability: 80 },
        { name: { en: 'Contract signed', ar: 'تم توقيع العقد', fr: 'Contrat signé', tr: 'Sözleşme imzalandı' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    {
      key: 'deal_type', type: 'select',
      label: { en: 'Buy or rent', ar: 'شراء أو إيجار', fr: 'Achat ou location', tr: 'Satın alma veya kiralama' },
      options: { en: ['Buy', 'Rent'], ar: ['شراء', 'إيجار'], fr: ['Achat', 'Location'], tr: ['Satın alma', 'Kiralama'] },
    },
    {
      key: 'property_type', type: 'select',
      label: { en: 'Property type', ar: 'نوع العقار', fr: 'Type de bien', tr: 'Mülk tipi' },
      options: {
        en: ['Apartment', 'Villa', 'Office', 'Land', 'Shop'],
        ar: ['شقة', 'فيلا', 'مكتب', 'أرض', 'محل'],
        fr: ['Appartement', 'Villa', 'Bureau', 'Terrain', 'Commerce'],
        tr: ['Daire', 'Villa', 'Ofis', 'Arsa', 'Dükkan'],
      },
    },
    { key: 'budget', type: 'number', label: { en: 'Budget', ar: 'الميزانية', fr: 'Budget', tr: 'Bütçe' } },
    { key: 'preferred_area', type: 'text', label: { en: 'Preferred area', ar: 'المنطقة المفضلة', fr: 'Quartier souhaité', tr: 'Tercih edilen bölge' } },
    { key: 'bedrooms', type: 'number', label: { en: 'Bedrooms', ar: 'عدد الغرف', fr: 'Chambres', tr: 'Yatak odası' } },
  ],
  lifecycle: {
    lead: { en: 'Inquiry', ar: 'استفسار', fr: 'Demande', tr: 'Talep' },
    qualified: { en: 'Active searcher', ar: 'باحث جاد', fr: 'En recherche active', tr: 'Aktif arayan' },
    customer: { en: 'Buyer / tenant', ar: 'مشترٍ / مستأجر', fr: 'Acheteur / locataire', tr: 'Alıcı / kiracı' },
    repeat: { en: 'Returning client', ar: 'عميل عائد', fr: 'Client fidèle', tr: 'Tekrar gelen müşteri' },
  },
  tags: [
    { key: 'buyer', name: { en: 'buyer', ar: 'مشتري', fr: 'acheteur', tr: 'alıcı' } },
    { key: 'tenant', name: { en: 'tenant', ar: 'مستأجر', fr: 'locataire', tr: 'kiracı' } },
    { key: 'investor', name: { en: 'investor', ar: 'مستثمر', fr: 'investisseur', tr: 'yatırımcı' } },
    { key: 'viewing', name: { en: 'viewing-requested', ar: 'طلب-معاينة', fr: 'visite-demandee', tr: 'gosterim-talebi' } },
  ],
  quickReplies: [
    {
      key: 'qualify', shortcut: 'qualify',
      title: { en: 'Qualify a new inquiry', ar: 'تأهيل استفسار جديد', fr: 'Qualifier une demande', tr: 'Yeni talebi nitelendir' },
      message: {
        en: 'Thanks for reaching out! To find the right place for you: are you looking to buy or rent, which area, how many bedrooms and what budget?',
        ar: 'شكرًا لتواصلك! حتى نجد لك العقار المناسب: هل تبحث عن شراء أم إيجار؟ وفي أي منطقة؟ وكم عدد الغرف؟ وما الميزانية؟',
        fr: 'Merci pour votre message ! Pour vous proposer le bon bien : achat ou location, quel quartier, combien de chambres et quel budget ?',
        tr: 'Bize ulaştığınız için teşekkürler! Size uygun mülkü bulmak için: satın almak mı kiralamak mı istiyorsunuz, hangi bölge, kaç oda ve bütçeniz nedir?',
      },
    },
    {
      key: 'viewing', shortcut: 'viewing',
      title: { en: 'Offer a viewing', ar: 'اقتراح موعد معاينة', fr: 'Proposer une visite', tr: 'Gösterim öner' },
      message: {
        en: 'Would you like to see it in person? I can arrange a viewing — which day and time suit you best?',
        ar: 'هل تود معاينة العقار بنفسك؟ يمكنني ترتيب موعد — ما اليوم والوقت الأنسب لك؟',
        fr: 'Souhaitez-vous le visiter ? Je peux organiser une visite — quel jour et quelle heure vous conviennent ?',
        tr: 'Mülkü yerinde görmek ister misiniz? Bir gösterim ayarlayabilirim — hangi gün ve saat size uygun?',
      },
    },
    {
      key: 'documents', shortcut: 'docs',
      title: { en: 'Documents needed', ar: 'المستندات المطلوبة', fr: 'Documents nécessaires', tr: 'Gerekli belgeler' },
      message: {
        en: 'To move forward we will need a copy of your ID and, for rentals, proof of income. You can send them here as photos or PDF.',
        ar: 'للمتابعة نحتاج إلى نسخة من الهوية، وفي حالة الإيجار إثبات دخل. يمكنك إرسالها هنا كصور أو ملف PDF.',
        fr: 'Pour avancer, il nous faut une copie de votre pièce d’identité et, pour une location, un justificatif de revenus. Envoyez-les ici en photo ou en PDF.',
        tr: 'Devam etmek için kimliğinizin bir kopyasına ve kiralama için gelir belgesine ihtiyacımız var. Bunları buradan fotoğraf veya PDF olarak gönderebilirsiniz.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'viewing_reminder', name: 'viewing_reminder', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, a reminder of your property viewing at {{2}} on {{3}}. Reply to this message if you need to change the time.',
        ar: 'مرحبًا {{1}}، نذكّرك بموعد معاينة العقار في {{2}} بتاريخ {{3}}. رُد على هذه الرسالة إذا أردت تغيير الموعد.',
        fr: 'Bonjour {{1}}, rappel de votre visite du bien situé {{2}} le {{3}}. Répondez à ce message pour changer l’horaire.',
        tr: 'Merhaba {{1}}, {{3}} tarihindeki {{2}} adresli mülk gösteriminizi hatırlatırız. Saati değiştirmek için bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Property address', ar: 'عنوان العقار', fr: 'Adresse du bien', tr: 'Mülk adresi' },
        { en: 'Date and time', ar: 'التاريخ والوقت', fr: 'Date et heure', tr: 'Tarih ve saat' },
      ],
    },
    {
      key: 'new_listing', name: 'new_listing_match', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, a new property matching your search just came in: {{2}}. Would you like the details and photos?',
        ar: 'مرحبًا {{1}}، وصلنا للتو عقار جديد يطابق بحثك: {{2}}. هل ترغب في التفاصيل والصور؟',
        fr: 'Bonjour {{1}}, un nouveau bien correspondant à votre recherche vient d’arriver : {{2}}. Voulez-vous les détails et les photos ?',
        tr: 'Merhaba {{1}}, aramanıza uygun yeni bir mülk geldi: {{2}}. Detayları ve fotoğrafları ister misiniz?',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Short listing description', ar: 'وصف مختصر للعقار', fr: 'Description courte du bien', tr: 'Kısa ilan açıklaması' },
      ],
    },
  ],
  automations: [
    {
      key: 'rent_inquiry', tag: 'tenant',
      name: { en: 'Rental inquiry', ar: 'استفسار عن إيجار', fr: 'Demande de location', tr: 'Kiralama talebi' },
      keywords: { en: 'rent, rental, lease', ar: 'إيجار, ايجار, استئجار', fr: 'louer, location, bail', tr: 'kira, kiralık, kiralama' },
      reply: {
        en: 'Thanks for your interest in renting! Tell us the area, number of bedrooms, budget and move-in date, and an agent will send you matching homes.',
        ar: 'شكرًا لاهتمامك بالإيجار! أخبرنا بالمنطقة وعدد الغرف والميزانية وموعد الانتقال، وسيرسل لك أحد وكلائنا عقارات مناسبة.',
        fr: 'Merci pour votre intérêt pour une location ! Indiquez le quartier, le nombre de chambres, le budget et la date d’entrée : un agent vous enverra des biens adaptés.',
        tr: 'Kiralama ilginiz için teşekkürler! Bölge, oda sayısı, bütçe ve taşınma tarihini yazın; bir danışmanımız size uygun evleri göndersin.',
      },
    },
    {
      key: 'buy_inquiry', tag: 'buyer',
      name: { en: 'Purchase inquiry', ar: 'استفسار عن شراء', fr: 'Demande d’achat', tr: 'Satın alma talebi' },
      keywords: { en: 'buy, purchase, for sale', ar: 'شراء, للبيع, تمليك', fr: 'acheter, achat, à vendre', tr: 'satılık, satın, almak' },
      reply: {
        en: 'Great — we have properties for sale in several areas. Share your preferred area, property type and budget and we will send a shortlist.',
        ar: 'رائع — لدينا عقارات للبيع في عدة مناطق. شاركنا المنطقة المفضلة ونوع العقار والميزانية وسنرسل لك قائمة مختارة.',
        fr: 'Parfait — nous avons des biens à vendre dans plusieurs quartiers. Indiquez le secteur, le type de bien et votre budget : nous vous enverrons une sélection.',
        tr: 'Harika — birçok bölgede satılık mülklerimiz var. Tercih ettiğiniz bölge, mülk tipi ve bütçenizi paylaşın, size bir liste gönderelim.',
      },
    },
  ],
  services: [
    {
      key: 'viewing',
      name: { en: 'Property viewing', ar: 'معاينة عقار', fr: 'Visite de bien', tr: 'Mülk gösterimi' },
      description: {
        en: 'Visit a property with one of our agents.',
        ar: 'زيارة عقار مع أحد وكلائنا.',
        fr: 'Visite d’un bien avec l’un de nos agents.',
        tr: 'Danışmanlarımızdan biriyle mülk ziyareti.',
      },
      duration_min: 45, price: 0,
    },
    {
      key: 'valuation',
      name: { en: 'Free property valuation', ar: 'تقييم مجاني للعقار', fr: 'Estimation gratuite', tr: 'Ücretsiz değerleme' },
      duration_min: 60, price: 0,
    },
  ],
  articles: [
    {
      key: 'renting_process',
      title: { en: 'How renting with us works', ar: 'كيف يتم الإيجار معنا', fr: 'Comment se passe une location avec nous', tr: 'Bizimle kiralama nasıl işler' },
      body: {
        en: '1. Tell us the area, budget, number of bedrooms and move-in date.\n2. We send you matching homes and book viewings.\n3. Once you choose, we prepare the lease. You will need a copy of your ID and proof of income.\n4. Sign the lease, pay the deposit and first rent, and collect the keys.',
        ar: '1. أخبرنا بالمنطقة والميزانية وعدد الغرف وموعد الانتقال.\n2. نرسل لك العقارات المناسبة ونحجز مواعيد المعاينة.\n3. بعد اختيارك نجهّز عقد الإيجار. ستحتاج إلى نسخة من الهوية وإثبات دخل.\n4. وقّع العقد وادفع التأمين وإيجار الشهر الأول واستلم المفاتيح.',
        fr: '1. Indiquez le quartier, le budget, le nombre de chambres et la date d’entrée.\n2. Nous vous envoyons des biens adaptés et organisons les visites.\n3. Une fois votre choix fait, nous préparons le bail. Il vous faut une pièce d’identité et un justificatif de revenus.\n4. Signez le bail, réglez le dépôt de garantie et le premier loyer, puis récupérez les clés.',
        tr: '1. Bölgeyi, bütçeyi, oda sayısını ve taşınma tarihini bize iletin.\n2. Size uygun evleri gönderir ve gösterimleri planlarız.\n3. Seçiminizi yaptığınızda sözleşmeyi hazırlarız. Kimlik fotokopisi ve gelir belgesi gerekir.\n4. Sözleşmeyi imzalayın, depozito ve ilk kirayı ödeyin, anahtarları teslim alın.',
      },
    },
    {
      key: 'viewings_faq',
      title: { en: 'Booking a viewing', ar: 'حجز موعد معاينة', fr: 'Réserver une visite', tr: 'Gösterim randevusu almak' },
      body: {
        en: 'Viewings are free. Send us the listing you are interested in and two times that suit you; an agent confirms on WhatsApp. If you are running late or need to cancel, just reply to the confirmation message.',
        ar: 'المعاينات مجانية. أرسل لنا العقار الذي يهمك وموعدين يناسبانك، وسيؤكد أحد الوكلاء عبر واتساب. إذا تأخرت أو أردت الإلغاء فقط رُد على رسالة التأكيد.',
        fr: 'Les visites sont gratuites. Envoyez-nous l’annonce qui vous intéresse et deux créneaux possibles ; un agent confirme sur WhatsApp. En cas de retard ou d’annulation, répondez simplement au message de confirmation.',
        tr: 'Gösterimler ücretsizdir. İlgilendiğiniz ilanı ve size uyan iki saati gönderin; bir danışman WhatsApp üzerinden onaylar. Gecikecekseniz veya iptal etmek isterseniz onay mesajını yanıtlamanız yeterli.',
      },
    },
  ],
}

export default pack
