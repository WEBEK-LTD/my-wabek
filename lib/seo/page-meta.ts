/**
 * Default <title> and meta description of every public marketing page, in
 * the four site languages, written for the current product (a WhatsApp-first
 * CRM). Rules (checked by tests/seo/page-meta.test.ts):
 *   - titles are full titles (brand included), at most 60 characters;
 *   - descriptions 140–160 characters;
 *   - unique per language; describe only real features (no numbers, no
 *     ratings, no competitor names).
 *
 * Precedence on a page (lib/seo/head.ts): admin override in `seo_pages` →
 * these defaults → the title/description the page passes → site defaults.
 */
import type { SeoLang } from './config'
import { HOME_META, type PageMeta, type PageMetaText } from './site-defaults'

export { SITE_DEFAULTS, DEFAULT_TITLE_TEMPLATE, type PageMeta, type PageMetaText } from './site-defaults'

export const TITLE_MAX = 60
export const DESC_MIN = 140
export const DESC_MAX = 160

export const PAGE_META: Record<string, PageMeta> = {
  '/': HOME_META,
  '/features': {
    en: {
      title: 'Features: WhatsApp Inbox, CRM, Chatbot and AI | WABEK',
      description: 'All WABEK features: WhatsApp inbox for teams, campaigns, chatbot builder, deals, orders with COD confirmation, helpdesk, bookings, journeys, AI and reports.',
    },
    ar: {
      title: 'مزايا WABEK: صندوق وارد واتساب وCRM وشات بوت',
      description: 'كل مزايا WABEK: صندوق وارد واتساب للفريق، حملات، منشئ شات بوت، صفقات، طلبات مع تأكيد الدفع عند الاستلام، مكتب دعم، حجوزات، رحلات عملاء، ذكاء اصطناعي وتقارير.',
    },
    fr: {
      title: 'Fonctionnalités : boîte WhatsApp, CRM, chatbot et IA | WABEK',
      description: 'Toutes les fonctions WABEK : boîte WhatsApp d’équipe, campagnes, chatbot, affaires, commandes avec confirmation COD, helpdesk, rendez-vous, parcours et IA.',
    },
    tr: {
      title: 'Özellikler: WhatsApp gelen kutusu, CRM, chatbot | WABEK',
      description: 'Tüm WABEK özellikleri: ekipler için WhatsApp gelen kutusu, kampanyalar, chatbot, fırsatlar, kapıda ödeme onaylı siparişler, destek, randevular ve yapay zekâ.',
    },
  },
  '/pricing': {
    en: {
      title: 'WhatsApp CRM Pricing: Plans for Every Team | WABEK',
      description: 'WhatsApp CRM pricing for every stage: compare WABEK plans with inbox, campaigns, CRM, commerce and support desk. Start free, pay monthly or yearly.',
    },
    ar: {
      title: 'أسعار WABEK: باقات CRM واتساب لكل فريق',
      description: 'قارن باقات CRM واتساب من WABEK: صندوق الوارد، الحملات، إدارة العملاء، التجارة ومكتب الدعم. ابدأ مجانًا وادفع شهريًا أو سنويًا، ويمكنك الإلغاء في أي وقت.',
    },
    fr: {
      title: 'Tarifs : offres CRM WhatsApp pour chaque équipe | WABEK',
      description: 'Comparez les offres CRM WhatsApp de WABEK : boîte d’équipe, campagnes, ventes, commerce et support. Démarrez gratuitement, payez au mois ou à l’année.',
    },
    tr: {
      title: 'Fiyatlar: Her ekip için WhatsApp CRM paketleri | WABEK',
      description: 'WABEK WhatsApp CRM paketlerini karşılaştırın: gelen kutusu, kampanyalar, satış, e-ticaret ve destek masası. Ücretsiz başlayın, dilediğinizde iptal edin.',
    },
  },
  '/integrations': {
    en: {
      title: 'WhatsApp Integrations for Your Store and Tools | WABEK',
      description: 'WhatsApp integrations for your store, payments, carriers, accounting and no-code tools, plus the official Meta Cloud API, a REST API, webhooks and setup guides.',
    },
    ar: {
      title: 'تكاملات واتساب: اربط متجرك وأدواتك | WABEK',
      description: 'تكاملات واتساب لمتجرك الإلكتروني ووسائل الدفع وشركات الشحن والمحاسبة وأدوات بدون كود، مع واجهة Meta السحابية الرسمية وREST API وWebhooks وأدلة إعداد مفصّلة.',
    },
    fr: {
      title: 'Intégrations WhatsApp pour votre boutique | WABEK',
      description: 'Intégrations WhatsApp pour votre boutique, vos paiements, transporteurs, outils comptables et no-code, avec l’API Cloud de Meta, une API REST et des webhooks.',
    },
    tr: {
      title: 'WhatsApp entegrasyonları: Mağaza ve araçlar | WABEK',
      description: 'Mağazanız, ödeme, kargo, muhasebe ve kodsuz araçlar için WhatsApp entegrasyonları; resmî Meta Cloud API, REST API, webhook’lar ve adım adım kurulum rehberleri.',
    },
  },
  '/migrate': {
    en: {
      title: 'Migrate Your CRM to WABEK: Our Team Moves Your Data',
      description: 'Switching to a WhatsApp CRM? Migrate your CRM data to WABEK: send us your contacts, deals and notes from your old tool and our team moves them in for you.',
    },
    ar: {
      title: 'انقل بيانات CRM إلى WABEK بمساعدة فريقنا',
      description: 'تنتقل إلى نظام CRM واتساب؟ انقل بيانات CRM إلى WABEK بسهولة: أرسل جهات الاتصال والصفقات والملاحظات من أداتك القديمة، وسينقلها فريقنا خطوة بخطوة.',
    },
    fr: {
      title: 'Migrez votre CRM vers WABEK avec notre équipe',
      description: 'Vous passez à un CRM WhatsApp ? Migrez votre CRM vers WABEK : envoyez vos contacts, affaires et notes de votre ancien outil, notre équipe les transfère.',
    },
    tr: {
      title: 'CRM taşıma: Verilerinizi WABEK’e ekibimiz taşısın',
      description: 'WhatsApp CRM’e mi geçiyorsunuz? CRM taşıma işini bize bırakın: eski aracınızdaki kişileri, fırsatları ve notları gönderin, ekibimiz WABEK’e taşısın.',
    },
  },
  '/about': {
    en: {
      title: 'About WABEK: the WhatsApp-First CRM by WEBEK LTD',
      description: 'WABEK is built by WEBEK LTD, a UK-registered technology company. Learn who we are and why we built a WhatsApp-first CRM for sales, commerce and support.',
    },
    ar: {
      title: 'من نحن: WABEK من شركة WEBEK LTD',
      description: 'تطوّر WABEK شركة WEBEK LTD، وهي شركة تقنية مسجلة في المملكة المتحدة. تعرّف إلينا ولماذا بنينا نظام CRM يبدأ من واتساب للمبيعات والتجارة وخدمة العملاء.',
    },
    fr: {
      title: 'À propos de WABEK, le CRM WhatsApp de WEBEK LTD',
      description: 'WABEK est développé par WEBEK LTD, société technologique immatriculée au Royaume-Uni. Découvrez pourquoi nous avons créé un CRM WhatsApp pour vendre et servir.',
    },
    tr: {
      title: 'Hakkımızda: WEBEK LTD’nin WhatsApp CRM’i WABEK',
      description: 'WABEK, Birleşik Krallık’ta kayıtlı teknoloji şirketi WEBEK LTD tarafından geliştirilir. Satış ve destek için neden bir WhatsApp CRM’i kurduğumuzu öğrenin.',
    },
  },
  '/support': {
    en: {
      title: 'WABEK Support: Help, FAQs and Contact',
      description: 'WABEK support: answers to common questions about WhatsApp connection, plans and billing, the documentation, and a contact form to reach our support team.',
    },
    ar: {
      title: 'دعم WABEK: المساعدة والأسئلة الشائعة والتواصل',
      description: 'دعم WABEK: إجابات عن الأسئلة الشائعة حول ربط واتساب والباقات والفوترة، والوصول إلى التوثيق، ونموذج تواصل مع فريق الدعم لدينا للرد على استفساراتك بسرعة.',
    },
    fr: {
      title: 'Support WABEK : aide, FAQ et contact',
      description: 'Support WABEK : réponses aux questions sur la connexion WhatsApp, les offres et la facturation, accès à la documentation et formulaire de contact de l’équipe.',
    },
    tr: {
      title: 'WABEK Destek: Yardım, SSS ve iletişim',
      description: 'WABEK destek: WhatsApp bağlantısı, paketler ve faturalama ile ilgili sık sorulan sorular, dokümantasyon ve destek ekibimize ulaşmak için bir iletişim formu.',
    },
  },
  '/affiliates': {
    en: {
      title: 'WABEK Affiliate Program: Earn by Recommending Us',
      description: 'Join the WABEK affiliate program. Share your link with businesses that sell and support customers on WhatsApp and earn a commission on their paid plans.',
    },
    ar: {
      title: 'برنامج شركاء WABEK: اربح عند ترشيحنا',
      description: 'انضم إلى برنامج شركاء WABEK. شارك رابطك مع الأنشطة التي تبيع وتخدم عملاءها عبر واتساب، واحصل على عمولة عند اشتراكهم في باقة مدفوعة على المنصة.',
    },
    fr: {
      title: 'Programme d’affiliation WABEK : recommandez et gagnez',
      description: 'Rejoignez le programme d’affiliation WABEK. Partagez votre lien avec les entreprises qui vendent sur WhatsApp et touchez une commission sur leurs abonnements.',
    },
    tr: {
      title: 'WABEK Ortaklık Programı: Önerin, kazanın',
      description: 'WABEK ortaklık programına katılın. Bağlantınızı WhatsApp üzerinden satış ve destek yapan işletmelerle paylaşın, ücretli paketlerinden komisyon kazanın.',
    },
  },
  '/academy': {
    en: {
      title: 'WABEK Academy: WhatsApp CRM Courses and Certificates',
      description: 'WhatsApp CRM courses inside your dashboard: learn WABEK with short lessons, videos and quizzes. Approved resellers earn a certificate anyone can verify here.',
    },
    ar: {
      title: 'أكاديمية WABEK: دورات وشهادات CRM واتساب',
      description: 'أكاديمية WABEK: تعلّم المنصة بدورات قصيرة وفيديوهات واختبارات داخل لوحة التحكم. يحصل الموزّعون المعتمدون على شهادة، ويمكن لأي شخص التحقق منها هنا.',
    },
    fr: {
      title: 'Académie WABEK : cours CRM WhatsApp et certificats',
      description: 'Des cours CRM WhatsApp dans votre tableau de bord : leçons courtes, vidéos et quiz pour maîtriser WABEK. Les revendeurs approuvés obtiennent un certificat.',
    },
    tr: {
      title: 'WABEK Akademi: WhatsApp CRM kursları ve sertifikalar',
      description: 'Panelinizde WhatsApp CRM kursları: WABEK’i kısa dersler, videolar ve sınavlarla öğrenin. Onaylı bayiler sertifika alır; herkes burada doğrulayabilir.',
    },
  },
  '/blog': {
    en: {
      title: 'WABEK Blog: WhatsApp Marketing and CRM Guides',
      description: 'Practical guides on WhatsApp marketing, the WhatsApp Business API, chatbots, order confirmation and customer support, from the team that builds WABEK.',
    },
    ar: {
      title: 'مدونة WABEK: أدلة التسويق عبر واتساب وCRM',
      description: 'أدلة عملية عن التسويق عبر واتساب وواجهة واتساب للأعمال API والشات بوت وتأكيد الطلبات وخدمة العملاء، يكتبها الفريق الذي يطوّر منصة WABEK لأعمالك.',
    },
    fr: {
      title: 'Blog WABEK : guides marketing WhatsApp et CRM',
      description: 'Guides pratiques sur le marketing WhatsApp, l’API WhatsApp Business, les chatbots, la confirmation de commande et le support client, par l’équipe de WABEK.',
    },
    tr: {
      title: 'WABEK Blog: WhatsApp pazarlama ve CRM rehberleri',
      description: 'WhatsApp pazarlama, WhatsApp Business API, chatbot, sipariş onayı ve müşteri desteği üzerine pratik rehberler; WABEK’i geliştiren ekipten, işletmeniz için.',
    },
  },
  '/status': {
    en: {
      title: 'WABEK System Status: API, WhatsApp and Campaigns',
      description: 'Live system status of WABEK services: dashboard, API, WhatsApp message delivery, campaigns and chatbots, with reported incidents and email notifications.',
    },
    ar: {
      title: 'حالة أنظمة WABEK: الواجهة وواتساب والحملات',
      description: 'حالة أنظمة WABEK مباشرةً: لوحة التحكم، واجهة API، توصيل رسائل واتساب، الحملات والشات بوت، مع الحوادث المسجلة وإمكانية الاشتراك في إشعارات البريد.',
    },
    fr: {
      title: 'Statut des services WABEK : API, WhatsApp, campagnes',
      description: 'Statut des services WABEK en direct : tableau de bord, API, envoi des messages WhatsApp, campagnes et chatbots, avec les incidents signalés et alertes e-mail.',
    },
    tr: {
      title: 'WABEK Sistem Durumu: API, WhatsApp ve kampanyalar',
      description: 'WABEK sistem durumu canlı: panel, API, WhatsApp mesaj iletimi, kampanyalar ve chatbot’lar; bildirilen olaylar ve isteğe bağlı e-posta bildirimleriyle birlikte.',
    },
  },
  '/legal': {
    en: {
      title: 'Legal Center: Terms, Privacy and Policies | WABEK',
      description: 'All WABEK legal documents in one place: terms of service, privacy policy, refund policy, license and accessibility statement, with the date of each update.',
    },
    ar: {
      title: 'المركز القانوني: الشروط والخصوصية والسياسات | WABEK',
      description: 'كل وثائق WABEK القانونية في مكان واحد: شروط الخدمة، سياسة الخصوصية، سياسة الاسترداد، الترخيص وبيان إمكانية الوصول، مع تاريخ آخر تحديث لكل وثيقة منها.',
    },
    fr: {
      title: 'Centre juridique : conditions et confidentialité | WABEK',
      description: 'Tous les documents juridiques WABEK : conditions d’utilisation, confidentialité, remboursement, licence et déclaration d’accessibilité, avec leur date.',
    },
    tr: {
      title: 'Hukuk Merkezi: Koşullar, gizlilik, politikalar | WABEK',
      description: 'Tüm WABEK hukuki belgeleri tek yerde: hizmet koşulları, gizlilik politikası, iade politikası, lisans ve erişilebilirlik beyanı, güncelleme tarihleriyle.',
    },
  },
  '/legal/privacy': {
    en: {
      title: 'Privacy Policy: How WABEK Protects Your Data',
      description: 'How WABEK collects, uses, stores and protects personal data, including WhatsApp messages and contacts you manage in the platform, and your rights.',
    },
    ar: {
      title: 'سياسة الخصوصية: كيف نحمي بياناتك | WABEK',
      description: 'كيف تجمع WABEK البيانات الشخصية وتستخدمها وتخزّنها وتحميها، بما فيها رسائل واتساب وجهات الاتصال التي تديرها في المنصة، وكيف تمارس حقوقك المتعلقة بها.',
    },
    fr: {
      title: 'Politique de confidentialité | WABEK',
      description: 'Comment WABEK collecte, utilise, conserve et protège les données personnelles, dont les messages WhatsApp et contacts gérés sur la plateforme, et vos droits.',
    },
    tr: {
      title: 'Gizlilik Politikası: Verileriniz nasıl korunur | WABEK',
      description: 'WABEK’in kişisel verileri, platformda yönettiğiniz WhatsApp mesajları ve kişiler dahil, nasıl topladığı, kullandığı, sakladığı, koruduğu ve haklarınız.',
    },
  },
  '/legal/terms': {
    en: {
      title: 'Terms of Service: Accounts, Billing, Use | WABEK',
      description: 'The terms that apply when you use WABEK: accounts, plans and billing, acceptable use of WhatsApp messaging, your data, service availability and liability.',
    },
    ar: {
      title: 'شروط الخدمة واستخدام المنصة | WABEK',
      description: 'الشروط التي تنطبق عند استخدامك WABEK: الحسابات، الباقات والفوترة، الاستخدام المقبول لرسائل واتساب، بياناتك، توفّر الخدمة وحدود المسؤولية بين الطرفين.',
    },
    fr: {
      title: 'Conditions d’utilisation | WABEK',
      description: 'Les conditions applicables à l’utilisation de WABEK : comptes, offres et facturation, usage acceptable de la messagerie WhatsApp, vos données et responsabilité.',
    },
    tr: {
      title: 'Hizmet Koşulları: Hesap ve kullanım | WABEK',
      description: 'WABEK’i kullanırken geçerli koşullar: hesaplar, paketler ve faturalama, WhatsApp mesajlaşmasının kabul edilebilir kullanımı, verileriniz, hizmet ve sorumluluk.',
    },
  },
  '/legal/refund': {
    en: {
      title: 'Refund Policy: Cancellations and Refunds | WABEK',
      description: 'When and how you can get a refund for a WABEK subscription, how cancellations and plan changes are billed, and how to contact our billing team for help.',
    },
    ar: {
      title: 'سياسة الاسترداد وإلغاء الاشتراك | WABEK',
      description: 'متى وكيف يمكنك استرداد مبلغ اشتراك WABEK، وكيف تُحتسب الفواتير عند الإلغاء أو تغيير الباقة، وكيف تتواصل مع فريق الفوترة لدينا للحصول على المساعدة.',
    },
    fr: {
      title: 'Politique de remboursement | WABEK',
      description: 'Quand et comment obtenir un remboursement d’un abonnement WABEK, comment sont facturés résiliations et changements d’offre, et comment joindre la facturation.',
    },
    tr: {
      title: 'İade Politikası: İptal ve geri ödeme | WABEK',
      description: 'WABEK aboneliği için ne zaman ve nasıl iade alabileceğiniz, iptal ve paket değişikliklerinin nasıl faturalandığı ve faturalama ekibimize nasıl ulaşacağınız.',
    },
  },
  '/legal/license': {
    en: {
      title: 'License and Third-Party Notices | WABEK',
      description: 'The license terms for WABEK software, apps and content, the trademarks we use, and the open-source components included in the platform with their licenses.',
    },
    ar: {
      title: 'الترخيص وإشعارات الأطراف الثالثة | WABEK',
      description: 'شروط ترخيص برمجيات WABEK وتطبيقاتها ومحتواها، والعلامات التجارية المستخدمة، ومكوّنات المصدر المفتوح المضمّنة في المنصة مع تراخيص كل منها بالتفصيل.',
    },
    fr: {
      title: 'Licence et mentions de tiers | WABEK',
      description: 'Les conditions de licence des logiciels, applications et contenus WABEK, les marques utilisées et les composants open source inclus dans la plateforme.',
    },
    tr: {
      title: 'Lisans ve üçüncü taraf bildirimleri | WABEK',
      description: 'WABEK yazılımı, uygulamaları ve içeriği için lisans koşulları, kullanılan ticari markalar ve platformdaki açık kaynak bileşenler ile bunların lisansları.',
    },
  },
  '/legal/accessibility': {
    en: {
      title: 'Accessibility Statement | WABEK',
      description: 'How we make the WABEK website, dashboard and mobile app usable for everyone, the standards we follow, known limits, and how to report an accessibility problem.',
    },
    ar: {
      title: 'بيان إمكانية الوصول | WABEK',
      description: 'كيف نجعل موقع WABEK ولوحة التحكم وتطبيق الجوال سهلة الاستخدام للجميع، والمعايير التي نتبعها، والقيود المعروفة، وكيف تبلغنا عن مشكلة في إمكانية الوصول.',
    },
    fr: {
      title: 'Déclaration d’accessibilité | WABEK',
      description: 'Comment nous rendons le site, le tableau de bord et l’app mobile WABEK utilisables par tous, les normes suivies, les limites connues et comment nous alerter.',
    },
    tr: {
      title: 'Erişilebilirlik Beyanı | WABEK',
      description: 'WABEK web sitesini, panelini ve mobil uygulamasını herkes için nasıl kullanılabilir kıldığımız, izlediğimiz standartlar, bilinen sınırlar ve sorun bildirme.',
    },
  },
}

export function pageMeta(path: string, lang: SeoLang): PageMetaText | null {
  return PAGE_META[path]?.[lang] || null
}
