// Default WhatsApp texts sent to customers by the growth features, per
// language. The account can override most of them in each feature's settings
// (the dashboard shows these as the starting text). Placeholders are filled by
// renderTemplate (lib/growth/core/text.ts).

export const GROWTH_LANGS = ['en', 'ar', 'fr', 'tr'] as const
export type GrowthLang = (typeof GROWTH_LANGS)[number]
export type LangText = Record<GrowthLang, string>

export function isGrowthLang(v: unknown): v is GrowthLang {
  return typeof v === 'string' && (GROWTH_LANGS as readonly string[]).includes(v)
}

export const DEFAULT_TEXTS = {
  quote_send: {
    en: 'Hello {{name}},\n\nHere is your quote {{number}} from {{company}} — total {{total}}.\nView, download and accept it here: {{link}}\n\nValid until {{valid_until}}.',
    ar: 'مرحبًا {{name}}،\n\nإليك عرض السعر {{number}} من {{company}} بإجمالي {{total}}.\nيمكنك الاطلاع عليه وتنزيله وقبوله من هنا: {{link}}\n\nالعرض صالح حتى {{valid_until}}.',
    fr: 'Bonjour {{name}},\n\nVoici votre devis {{number}} de {{company}} — total {{total}}.\nConsultez-le, téléchargez-le et acceptez-le ici : {{link}}\n\nValable jusqu’au {{valid_until}}.',
    tr: 'Merhaba {{name}},\n\n{{company}} tarafından hazırlanan {{number}} numaralı teklifiniz — toplam {{total}}.\nGörüntülemek, indirmek ve onaylamak için: {{link}}\n\n{{valid_until}} tarihine kadar geçerlidir.',
  },
  quote_accepted_owner: {
    en: 'Quote {{number}} was accepted by {{name}} ({{total}}).',
    ar: 'قَبِل {{name}} عرض السعر {{number}} ({{total}}).',
    fr: 'Le devis {{number}} a été accepté par {{name}} ({{total}}).',
    tr: '{{number}} numaralı teklif {{name}} tarafından onaylandı ({{total}}).',
  },
  quote_accept_failed_owner: {
    en: 'The order could not be created or the deal updated automatically. Open the quote in WABEK to finish it.',
    ar: 'تعذّر إنشاء الطلب أو تحديث الصفقة تلقائيًا. افتح عرض السعر في WABEK لإكمال ذلك.',
    fr: 'La création de la commande ou la mise à jour de l’affaire a échoué. Ouvrez le devis dans WABEK pour terminer.',
    tr: 'Sipariş oluşturulamadı veya fırsat güncellenemedi. Tamamlamak için teklifi WABEK’te açın.',
  },
  loyalty_balance: {
    en: 'Hello {{name}}, you have {{points}} points.\nReply REWARDS to see what you can get with them.',
    ar: 'مرحبًا {{name}}، رصيدك {{points}} نقطة.\nأرسل «مكافآت» لعرض ما يمكنك الحصول عليه بنقاطك.',
    fr: 'Bonjour {{name}}, vous avez {{points}} points.\nRépondez RÉCOMPENSES pour voir ce que vous pouvez obtenir.',
    tr: 'Merhaba {{name}}, {{points}} puanınız var.\nPuanlarınızla neler alabileceğinizi görmek için ÖDÜLLER yazın.',
  },
  loyalty_none: {
    en: 'You have no points yet. Every purchase earns you points — see you soon!',
    ar: 'لا توجد لديك نقاط حتى الآن. كل عملية شراء تمنحك نقاطًا، نراك قريبًا!',
    fr: 'Vous n’avez pas encore de points. Chaque achat vous en rapporte — à bientôt !',
    tr: 'Henüz puanınız yok. Her alışveriş size puan kazandırır — görüşmek üzere!',
  },
  loyalty_rewards: {
    en: 'Rewards ({{points}} points available):\n{{list}}\n\nReply REDEEM and the number, e.g. REDEEM 1.',
    ar: 'المكافآت (رصيدك {{points}} نقطة):\n{{list}}\n\nأرسل «استبدال» ثم رقم المكافأة، مثل: استبدال 1',
    fr: 'Récompenses ({{points}} points disponibles) :\n{{list}}\n\nRépondez ÉCHANGER suivi du numéro, ex. ÉCHANGER 1.',
    tr: 'Ödüller ({{points}} puan mevcut):\n{{list}}\n\nKULLAN ve numarayı yazın, örn. KULLAN 1.',
  },
  loyalty_reward_line: {
    en: '{{n}}. {{reward}} — {{cost}} points',
    ar: '{{n}}. {{reward}} — {{cost}} نقطة',
    fr: '{{n}}. {{reward}} — {{cost}} points',
    tr: '{{n}}. {{reward}} — {{cost}} puan',
  },
  loyalty_no_rewards: {
    en: 'There are no rewards available right now. Keep collecting points!',
    ar: 'لا توجد مكافآت متاحة حاليًا. واصل جمع النقاط!',
    fr: 'Aucune récompense disponible pour le moment. Continuez à cumuler des points !',
    tr: 'Şu anda kullanılabilir ödül yok. Puan toplamaya devam edin!',
  },
  loyalty_redeemed: {
    en: 'Done! Your code {{code}} gives you {{reward}}. Use it before {{expires}}.\nPoints left: {{points}}.',
    ar: 'تم! رمزك {{code}} يمنحك {{reward}}. استخدمه قبل {{expires}}.\nرصيدك المتبقي: {{points}} نقطة.',
    fr: 'C’est fait ! Votre code {{code}} vous donne {{reward}}. À utiliser avant le {{expires}}.\nPoints restants : {{points}}.',
    tr: 'Tamam! {{code}} kodunuz size {{reward}} sağlar. {{expires}} tarihinden önce kullanın.\nKalan puan: {{points}}.',
  },
  loyalty_not_enough: {
    en: '{{reward}} needs {{cost}} points — you have {{points}}. Only {{missing}} more to go!',
    ar: 'تحتاج {{reward}} إلى {{cost}} نقطة ورصيدك {{points}}. تبقّى لك {{missing}} نقطة فقط!',
    fr: '{{reward}} nécessite {{cost}} points — vous en avez {{points}}. Plus que {{missing}} !',
    tr: '{{reward}} için {{cost}} puan gerekiyor — {{points}} puanınız var. Sadece {{missing}} puan kaldı!',
  },
  loyalty_redeem_failed: {
    en: 'We couldn’t create your code just now. Your points are still there — please try again in a few minutes.',
    ar: 'تعذّر إنشاء رمزك الآن. نقاطك كما هي، حاول مرة أخرى بعد دقائق.',
    fr: 'Impossible de créer votre code pour le moment. Vos points sont conservés — réessayez dans quelques minutes.',
    tr: 'Kodunuz şu anda oluşturulamadı. Puanlarınız duruyor — lütfen birkaç dakika sonra tekrar deneyin.',
  },
  loyalty_bad_choice: {
    en: 'Please send a reward number from the list. Reply REWARDS to see it again.',
    ar: 'يُرجى إرسال رقم مكافأة من القائمة. أرسل «مكافآت» لعرضها مرة أخرى.',
    fr: 'Envoyez un numéro de la liste. Répondez RÉCOMPENSES pour la revoir.',
    tr: 'Lütfen listeden bir ödül numarası gönderin. Listeyi tekrar görmek için ÖDÜLLER yazın.',
  },
  loyalty_earned: {
    en: 'Thank you for your order, {{name}}! You earned {{earned}} points. Your balance: {{points}} points.',
    ar: 'شكرًا لطلبك يا {{name}}! حصلت على {{earned}} نقطة، ورصيدك الآن {{points}} نقطة.',
    fr: 'Merci pour votre commande, {{name}} ! Vous avez gagné {{earned}} points. Solde : {{points}} points.',
    tr: 'Siparişiniz için teşekkürler {{name}}! {{earned}} puan kazandınız. Bakiyeniz: {{points}} puan.',
  },
  reward_percent: { en: '{{value}}% off', ar: 'خصم {{value}}٪', fr: '{{value}} % de remise', tr: '%{{value}} indirim' },
  reward_fixed: { en: '{{value}} off', ar: 'خصم {{value}}', fr: '{{value}} de remise', tr: '{{value}} indirim' },
  referral_link: {
    en: 'Invite your friends to {{company}}: {{link}}\nYour code: {{code}}. You get {{points}} points for every friend who {{when}}.',
    ar: 'ادعُ أصدقاءك إلى {{company}}: {{link}}\nرمزك: {{code}}. تحصل على {{points}} نقطة عن كل صديق {{when}}.',
    fr: 'Invitez vos amis chez {{company}} : {{link}}\nVotre code : {{code}}. Vous gagnez {{points}} points pour chaque ami qui {{when}}.',
    tr: 'Arkadaşlarınızı {{company}}’e davet edin: {{link}}\nKodunuz: {{code}}. {{when}} her arkadaş için {{points}} puan kazanırsınız.',
  },
  referral_when_signup: { en: 'joins', ar: 'ينضم', fr: 'nous rejoint', tr: 'katılan' },
  referral_when_purchase: { en: 'makes a first purchase', ar: 'يُتمّ أول عملية شراء', fr: 'fait un premier achat', tr: 'ilk alışverişini yapan' },
  referral_friend_message: {
    en: 'Hi {{company}}! My friend invited me (code {{code}}).',
    ar: 'مرحبًا {{company}}! دعاني صديقي (الرمز {{code}}).',
    fr: 'Bonjour {{company}} ! Un ami m’a invité (code {{code}}).',
    tr: 'Merhaba {{company}}! Bir arkadaşım beni davet etti (kod {{code}}).',
  },
  referral_friend_welcome: {
    en: 'Welcome to {{company}}, {{name}}! {{referrer}} invited you.{{bonus}}',
    ar: 'أهلًا بك في {{company}} يا {{name}}! لقد دعاك {{referrer}}.{{bonus}}',
    fr: 'Bienvenue chez {{company}}, {{name}} ! {{referrer}} vous a invité.{{bonus}}',
    tr: '{{company}}’e hoş geldiniz {{name}}! Sizi {{referrer}} davet etti.{{bonus}}',
  },
  /** In place of the name of somebody without one. */
  referral_a_friend: { en: 'A friend', ar: 'صديقك', fr: 'Un ami', tr: 'bir arkadaşınız' },
  referral_friend_bonus: {
    en: ' You received {{points}} welcome points.',
    ar: ' حصلت على {{points}} نقطة ترحيبية.',
    fr: ' Vous recevez {{points}} points de bienvenue.',
    tr: ' {{points}} hoş geldin puanı kazandınız.',
  },
  referral_rewarded: {
    en: 'Great news, {{name}}! Your friend {{friend}} {{when}}. You earned {{points}} points — balance {{balance}}.',
    ar: 'خبر سار يا {{name}}! صديقك {{friend}} {{when}}، وحصلت على {{points}} نقطة. رصيدك الآن {{balance}}.',
    fr: 'Bonne nouvelle, {{name}} ! Votre ami {{friend}} {{when}}. Vous gagnez {{points}} points — solde {{balance}}.',
    tr: 'Harika haber {{name}}! Arkadaşınız {{friend}} {{when}}. {{points}} puan kazandınız — bakiye {{balance}}.',
  },
  referral_did_signup: { en: 'joined', ar: 'انضم إلينا', fr: 'nous a rejoints', tr: 'aramıza katıldı' },
  referral_did_purchase: { en: 'made a first purchase', ar: 'أتمّ أول عملية شراء', fr: 'a fait un premier achat', tr: 'ilk alışverişini yaptı' },
  review_request: {
    en: 'Hello {{name}}, thank you for choosing {{company}}!\nHow was your experience? It takes 10 seconds: {{link}}',
    ar: 'مرحبًا {{name}}، شكرًا لاختيارك {{company}}!\nكيف كانت تجربتك؟ لن يستغرق الأمر أكثر من 10 ثوانٍ: {{link}}',
    fr: 'Bonjour {{name}}, merci d’avoir choisi {{company}} !\nComment s’est passée votre expérience ? 10 secondes suffisent : {{link}}',
    tr: 'Merhaba {{name}}, {{company}}’i tercih ettiğiniz için teşekkürler!\nDeneyiminiz nasıldı? Sadece 10 saniye sürer: {{link}}',
  },
  cart_1: {
    en: 'Hi {{name}}, you left something in your cart at {{company}}:\n{{items}}\n\nTotal {{total}}. Complete your order here: {{link}}',
    ar: 'مرحبًا {{name}}، تركت بعض المنتجات في سلتك لدى {{company}}:\n{{items}}\n\nالإجمالي {{total}}. أكمل طلبك من هنا: {{link}}',
    fr: 'Bonjour {{name}}, vous avez laissé des articles dans votre panier chez {{company}} :\n{{items}}\n\nTotal {{total}}. Finalisez votre commande ici : {{link}}',
    tr: 'Merhaba {{name}}, {{company}} sepetinizde ürünler kaldı:\n{{items}}\n\nToplam {{total}}. Siparişinizi buradan tamamlayın: {{link}}',
  },
  cart_2: {
    en: 'Your cart is still waiting, {{name}}. Items sell out fast — finish your order: {{link}}',
    ar: 'سلتك ما زالت بانتظارك يا {{name}}. المنتجات تنفد بسرعة، أكمل طلبك الآن: {{link}}',
    fr: 'Votre panier vous attend toujours, {{name}}. Les articles partent vite — finalisez votre commande : {{link}}',
    tr: 'Sepetiniz hâlâ sizi bekliyor {{name}}. Ürünler hızla tükeniyor — siparişinizi tamamlayın: {{link}}',
  },
  cart_3: {
    en: 'Last reminder, {{name}}: your cart at {{company}} ({{total}}) will be cleared soon. {{link}}',
    ar: 'تذكير أخير يا {{name}}: سيتم إفراغ سلتك لدى {{company}} ({{total}}) قريبًا. {{link}}',
    fr: 'Dernier rappel, {{name}} : votre panier chez {{company}} ({{total}}) sera bientôt vidé. {{link}}',
    tr: 'Son hatırlatma {{name}}: {{company}} sepetiniz ({{total}}) yakında boşaltılacak. {{link}}',
  },
  birthday: {
    en: 'Happy birthday, {{name}}! Everyone at {{company}} wishes you a wonderful day.{{coupon_line}}',
    ar: 'عيد ميلاد سعيد يا {{name}}! يتمنى لك فريق {{company}} يومًا رائعًا.{{coupon_line}}',
    fr: 'Joyeux anniversaire, {{name}} ! Toute l’équipe de {{company}} vous souhaite une excellente journée.{{coupon_line}}',
    tr: 'Doğum gününüz kutlu olsun {{name}}! {{company}} ekibi olarak harika bir gün dileriz.{{coupon_line}}',
  },
  renewal: {
    en: 'Hello {{name}}, a reminder from {{company}}: your subscription renews on {{date}} ({{days}} days left).',
    ar: 'مرحبًا {{name}}، تذكير من {{company}}: يتجدد اشتراكك في {{date}} (متبقٍ {{days}} يوم).',
    fr: 'Bonjour {{name}}, rappel de {{company}} : votre abonnement est renouvelé le {{date}} (dans {{days}} jours).',
    tr: 'Merhaba {{name}}, {{company}} hatırlatması: aboneliğiniz {{date}} tarihinde yenileniyor ({{days}} gün kaldı).',
  },
  winback: {
    en: 'We miss you, {{name}}! It has been a while since your last visit to {{company}}.{{coupon_line}}',
    ar: 'اشتقنا إليك يا {{name}}! مرّ وقت منذ زيارتك الأخيرة إلى {{company}}.{{coupon_line}}',
    fr: 'Vous nous manquez, {{name}} ! Cela fait un moment depuis votre dernière visite chez {{company}}.{{coupon_line}}',
    tr: 'Sizi özledik {{name}}! {{company}}’i son ziyaretinizin üzerinden epey zaman geçti.{{coupon_line}}',
  },
  coupon_line: {
    en: '\nYour gift: use code {{code}} for {{reward}}.',
    ar: '\nهديتك: استخدم الرمز {{code}} لتحصل على {{reward}}.',
    fr: '\nVotre cadeau : utilisez le code {{code}} pour {{reward}}.',
    tr: '\nHediyeniz: {{reward}} için {{code}} kodunu kullanın.',
  },
} satisfies Record<string, LangText>

export type TextKey = keyof typeof DEFAULT_TEXTS

/** The account's text (when set for that language) or the default. */
export function textFor(key: TextKey, lang: GrowthLang, override?: Partial<LangText> | null): string {
  const custom = override?.[lang]
  if (typeof custom === 'string' && custom.trim()) return custom
  return DEFAULT_TEXTS[key][lang] || DEFAULT_TEXTS[key].en
}
