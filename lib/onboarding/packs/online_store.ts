// Industry template pack: online stores (e-commerce order support, returns, wholesale).
import type { IndustryPack } from './types'

const pack: IndustryPack = {
  id: 'online_store',
  version: 1,
  icon: 'shopping-bag',
  accent: '#DB2777',
  name: { en: 'Online store', ar: 'المتاجر الإلكترونية', fr: 'Boutique en ligne', tr: 'Online mağaza' },
  description: {
    en: 'Answer order and delivery questions, handle returns smoothly and turn wholesale inquiries into B2B deals.',
    ar: 'أجب عن أسئلة الطلبات والتوصيل، وعالج المرتجعات بسلاسة، وحوّل استفسارات الجملة إلى صفقات مع الشركات.',
    fr: 'Répondez aux questions sur les commandes et la livraison, gérez les retours sans friction et transformez les demandes de gros en ventes B2B.',
    tr: 'Sipariş ve teslimat sorularını yanıtlayın, iadeleri sorunsuz yönetin ve toptan taleplerini B2B satışlara dönüştürün.',
  },
  pipelines: [
    {
      key: 'wholesale',
      name: { en: 'Wholesale deals', ar: 'صفقات الجملة', fr: 'Ventes en gros', tr: 'Toptan satışlar' },
      stages: [
        { name: { en: 'New inquiry', ar: 'استفسار جديد', fr: 'Nouvelle demande', tr: 'Yeni talep' }, color: '#64748B', probability: 10 },
        { name: { en: 'Catalogue sent', ar: 'تم إرسال الكتالوج', fr: 'Catalogue envoyé', tr: 'Katalog gönderildi' }, color: '#0EA5E9', probability: 25 },
        { name: { en: 'Samples / quote', ar: 'عينات / عرض سعر', fr: 'Échantillons / devis', tr: 'Numune / teklif' }, color: '#6366F1', probability: 45 },
        { name: { en: 'Negotiation', ar: 'تفاوض', fr: 'Négociation', tr: 'Pazarlık' }, color: '#F59E0B', probability: 70 },
        { name: { en: 'Order confirmed', ar: 'تم تأكيد الطلب', fr: 'Commande confirmée', tr: 'Sipariş onaylandı' }, color: '#10B981', probability: 100 },
      ],
    },
  ],
  fields: [
    { key: 'last_order_number', type: 'text', label: { en: 'Last order number', ar: 'رقم آخر طلب', fr: 'Dernier n° de commande', tr: 'Son sipariş numarası' } },
    {
      key: 'customer_type', type: 'select',
      label: { en: 'Customer type', ar: 'نوع العميل', fr: 'Type de client', tr: 'Müşteri tipi' },
      options: {
        en: ['Retail', 'Wholesale', 'Reseller'],
        ar: ['تجزئة', 'جملة', 'موزّع'],
        fr: ['Particulier', 'Grossiste', 'Revendeur'],
        tr: ['Perakende', 'Toptan', 'Bayi'],
      },
    },
    { key: 'city', type: 'text', label: { en: 'Delivery city', ar: 'مدينة التوصيل', fr: 'Ville de livraison', tr: 'Teslimat şehri' } },
    { key: 'total_spent', type: 'currency', label: { en: 'Total spent', ar: 'إجمالي المشتريات', fr: 'Total dépensé', tr: 'Toplam harcama' } },
  ],
  lifecycle: {
    lead: { en: 'Visitor', ar: 'زائر', fr: 'Visiteur', tr: 'Ziyaretçi' },
    customer: { en: 'Buyer', ar: 'مشترٍ', fr: 'Acheteur', tr: 'Alıcı' },
    repeat: { en: 'Repeat buyer', ar: 'مشترٍ متكرر', fr: 'Client régulier', tr: 'Tekrar alan müşteri' },
    at_risk: { en: 'Lapsed buyer', ar: 'مشترٍ منقطع', fr: 'Client inactif', tr: 'Uzaklaşan müşteri' },
  },
  tags: [
    { key: 'order_support', name: { en: 'order-support', ar: 'دعم-الطلبات', fr: 'suivi-commande', tr: 'siparis-destek' } },
    { key: 'return_request', name: { en: 'return-request', ar: 'طلب-إرجاع', fr: 'demande-retour', tr: 'iade-talebi' } },
    { key: 'wholesale', name: { en: 'wholesale', ar: 'جملة', fr: 'grossiste', tr: 'toptan' } },
    { key: 'vip', name: { en: 'vip', ar: 'مميز', fr: 'vip', tr: 'vip' } },
  ],
  quickReplies: [
    {
      key: 'order_status', shortcut: 'status',
      title: { en: 'Ask for the order number', ar: 'طلب رقم الطلب', fr: 'Demander le n° de commande', tr: 'Sipariş numarasını iste' },
      message: {
        en: 'Happy to check that for you! Please send your order number or the phone number used at checkout, and I will look up the status.',
        ar: 'يسعدني التحقق من ذلك! أرسل رقم الطلب أو رقم الهاتف المستخدم عند الشراء، وسأبحث لك عن حالته.',
        fr: 'Je vérifie avec plaisir ! Envoyez-moi votre numéro de commande ou le téléphone utilisé lors de l’achat, et je regarde où elle en est.',
        tr: 'Memnuniyetle kontrol edeyim! Sipariş numaranızı veya siparişte kullandığınız telefon numarasını gönderin, durumuna bakayım.',
      },
    },
    {
      key: 'return', shortcut: 'return',
      title: { en: 'Start a return', ar: 'بدء الإرجاع', fr: 'Lancer un retour', tr: 'İade başlat' },
      message: {
        en: 'Sorry the item did not work out. Please send your order number, the item you want to return, the reason and a photo if it is damaged, and we will guide you through the next steps.',
        ar: 'نأسف لأن المنتج لم يناسبك. أرسل رقم الطلب والمنتج الذي تريد إرجاعه والسبب وصورة إن كان تالفًا، وسنرشدك إلى الخطوات التالية.',
        fr: 'Désolés que l’article ne vous convienne pas. Envoyez le numéro de commande, l’article concerné, le motif et une photo s’il est abîmé : nous vous guidons pour la suite.',
        tr: 'Ürün beklentinizi karşılamadığı için üzgünüz. Sipariş numaranızı, iade etmek istediğiniz ürünü, nedenini ve hasarlıysa bir fotoğraf gönderin; sonraki adımlarda size yardımcı olalım.',
      },
    },
    {
      key: 'wholesale', shortcut: 'b2b',
      title: { en: 'Wholesale inquiry', ar: 'استفسار جملة', fr: 'Demande de gros', tr: 'Toptan talebi' },
      message: {
        en: 'Thanks for your interest in buying wholesale! Please share your company name, the products you are interested in, the quantities and your delivery city, and we will send you our catalogue and terms.',
        ar: 'شكرًا لاهتمامك بالشراء بالجملة! شاركنا اسم شركتك والمنتجات التي تهمك والكميات ومدينة التوصيل، وسنرسل لك الكتالوج والشروط.',
        fr: 'Merci pour votre intérêt pour l’achat en gros ! Indiquez le nom de votre société, les produits souhaités, les quantités et la ville de livraison : nous vous enverrons notre catalogue et nos conditions.',
        tr: 'Toptan alım ilginiz için teşekkürler! Firma adınızı, ilgilendiğiniz ürünleri, adetleri ve teslimat şehrini paylaşın; size katalog ve koşullarımızı gönderelim.',
      },
    },
  ],
  messageTemplates: [
    {
      key: 'order_shipped', name: 'store_order_shipped', category: 'UTILITY',
      body: {
        en: 'Hi {{1}}, good news: your order {{2}} has been shipped. You can track it here: {{3}}. Reply to this message if you have any questions.',
        ar: 'مرحبًا {{1}}، خبر سار: تم شحن طلبك رقم {{2}}. يمكنك تتبعه من هنا: {{3}}. رُد على هذه الرسالة إذا كان لديك أي سؤال.',
        fr: 'Bonjour {{1}}, bonne nouvelle : votre commande {{2}} a été expédiée. Suivez-la ici : {{3}}. Répondez à ce message pour toute question.',
        tr: 'Merhaba {{1}}, güzel haber: {{2}} numaralı siparişiniz kargoya verildi. Buradan takip edebilirsiniz: {{3}}. Sorunuz olursa bu mesajı yanıtlayın.',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Order number', ar: 'رقم الطلب', fr: 'Numéro de commande', tr: 'Sipariş numarası' },
        { en: 'Tracking link', ar: 'رابط التتبع', fr: 'Lien de suivi', tr: 'Takip bağlantısı' },
      ],
    },
    {
      key: 'back_in_stock', name: 'store_back_in_stock', category: 'MARKETING',
      body: {
        en: 'Hi {{1}}, good news: {{2}} is back in stock. Would you like us to reserve one for you before it sells out again?',
        ar: 'مرحبًا {{1}}، خبر سار: عاد {{2}} إلى المخزون. هل تود أن نحجز لك قطعة قبل نفاده مجددًا؟',
        fr: 'Bonjour {{1}}, bonne nouvelle : {{2}} est de nouveau en stock. Souhaitez-vous que nous vous en réservions un avant la prochaine rupture ?',
        tr: 'Merhaba {{1}}, güzel haber: {{2}} yeniden stokta. Tekrar tükenmeden sizin için bir tane ayıralım mı?',
      },
      variables: [
        { en: 'Customer name', ar: 'اسم العميل', fr: 'Nom du client', tr: 'Müşteri adı' },
        { en: 'Product name', ar: 'اسم المنتج', fr: 'Nom du produit', tr: 'Ürün adı' },
      ],
    },
  ],
  automations: [
    {
      key: 'order_status', tag: 'order_support',
      name: { en: 'Order status question', ar: 'سؤال عن حالة الطلب', fr: 'Question sur une commande', tr: 'Sipariş durumu sorusu' },
      keywords: { en: 'order, tracking, where is my order, delivery', ar: 'طلبي, الطلب, تتبع, الشحنة, التوصيل', fr: 'commande, suivi, livraison, colis', tr: 'sipariş, kargo, takip, teslimat' },
      reply: {
        en: 'Thanks for your message! Please send your order number or the phone number used at checkout, and our team will check the status and reply here.',
        ar: 'شكرًا لرسالتك! أرسل رقم الطلب أو رقم الهاتف المستخدم عند الشراء، وسيتحقق فريقنا من حالة الطلب ويرد عليك هنا.',
        fr: 'Merci pour votre message ! Envoyez votre numéro de commande ou le téléphone utilisé lors de l’achat : notre équipe vérifie le statut et vous répond ici.',
        tr: 'Mesajınız için teşekkürler! Sipariş numaranızı veya siparişte kullandığınız telefon numarasını gönderin; ekibimiz durumu kontrol edip buradan yanıt versin.',
      },
    },
    {
      key: 'return_request', tag: 'return_request',
      name: { en: 'Return or exchange', ar: 'إرجاع أو استبدال', fr: 'Retour ou échange', tr: 'İade veya değişim' },
      keywords: { en: 'return, refund, exchange', ar: 'إرجاع, ارجاع, استرجاع, استبدال', fr: 'retour, remboursement, échange', tr: 'iade, değişim, para iadesi' },
      reply: {
        en: 'We are sorry the item did not work out. Please send your order number, the item, the reason for the return and a photo if it is damaged, and our team will guide you.',
        ar: 'نأسف لأن المنتج لم يناسبك. أرسل رقم الطلب والمنتج وسبب الإرجاع وصورة إن كان تالفًا، وسيرشدك فريقنا.',
        fr: 'Désolés que l’article ne vous convienne pas. Envoyez le numéro de commande, l’article, le motif du retour et une photo s’il est abîmé : notre équipe vous guidera.',
        tr: 'Ürün beklentinizi karşılamadığı için üzgünüz. Sipariş numaranızı, ürünü, iade nedenini ve hasarlıysa bir fotoğraf gönderin; ekibimiz size yol göstersin.',
      },
    },
  ],
  services: [],
  articles: [
    {
      key: 'returns_policy',
      title: { en: 'How returns and exchanges work', ar: 'كيف يتم الإرجاع والاستبدال', fr: 'Comment fonctionnent les retours et échanges', tr: 'İade ve değişim nasıl yapılır' },
      body: {
        en: '1. Message us on WhatsApp with your order number and the item you want to return or exchange.\n2. Tell us the reason and send a photo if the item is damaged.\n3. Our team confirms whether the item is eligible and explains how to send it back.\n4. Once we receive and check the item, we process your exchange or refund and let you know here.',
        ar: '1. راسلنا عبر واتساب برقم الطلب والمنتج الذي تريد إرجاعه أو استبداله.\n2. اذكر السبب وأرسل صورة إن كان المنتج تالفًا.\n3. يؤكد فريقنا ما إذا كان المنتج قابلًا للإرجاع ويشرح لك طريقة إعادته.\n4. بعد استلام المنتج وفحصه، ننفذ الاستبدال أو الاسترداد ونبلغك هنا.',
        fr: '1. Écrivez-nous sur WhatsApp avec votre numéro de commande et l’article à retourner ou échanger.\n2. Indiquez le motif et envoyez une photo si l’article est abîmé.\n3. Notre équipe confirme si l’article est éligible et vous explique comment le renvoyer.\n4. À réception et après vérification, nous traitons l’échange ou le remboursement et vous prévenons ici.',
        tr: '1. Sipariş numaranız ve iade ya da değişim yapmak istediğiniz ürünle bize WhatsApp’tan yazın.\n2. Nedenini belirtin, ürün hasarlıysa fotoğraf gönderin.\n3. Ekibimiz ürünün iadeye uygun olup olmadığını onaylar ve nasıl geri göndereceğinizi açıklar.\n4. Ürünü teslim alıp kontrol ettikten sonra değişim veya iadenizi işleme alır, size buradan haber veririz.',
      },
    },
    {
      key: 'order_tracking',
      title: { en: 'Tracking your order', ar: 'تتبع طلبك', fr: 'Suivre votre commande', tr: 'Siparişinizi takip etmek' },
      body: {
        en: 'When your order ships, we send you a WhatsApp message with a tracking link. If you have not received it or the delivery seems delayed, send us your order number and our team will check with the carrier. Please make sure your delivery address and phone number are correct when ordering.',
        ar: 'عند شحن طلبك نرسل لك رسالة عبر واتساب تتضمن رابط التتبع. إذا لم تصلك أو بدا أن التوصيل تأخر، أرسل لنا رقم الطلب وسيتحقق فريقنا مع شركة الشحن. يرجى التأكد من صحة عنوان التوصيل ورقم الهاتف عند الطلب.',
        fr: 'Dès l’expédition de votre commande, nous vous envoyons un message WhatsApp avec un lien de suivi. Si vous ne l’avez pas reçu ou si la livraison semble retardée, envoyez-nous votre numéro de commande : notre équipe vérifie auprès du transporteur. Vérifiez bien votre adresse et votre téléphone lors de la commande.',
        tr: 'Siparişiniz kargoya verildiğinde size takip bağlantısı içeren bir WhatsApp mesajı göndeririz. Mesaj ulaşmadıysa veya teslimat gecikmiş görünüyorsa sipariş numaranızı gönderin, ekibimiz kargo firmasıyla kontrol etsin. Sipariş verirken adres ve telefon bilgilerinizin doğru olduğundan emin olun.',
      },
    },
  ],
}

export default pack
