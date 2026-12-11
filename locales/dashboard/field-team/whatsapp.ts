// WhatsApp texts sent to customers by the field-team features (server side).
// {business}, {name}, {points}, {product}, {rep} are filled in by lib/field-team.
export type FieldWaKey = 'loyalty_welcome' | 'loyalty_welcome_points' | 'catalog_intro' | 'kiosk_consent_default'
export type FieldWaLang = 'en' | 'ar' | 'fr' | 'tr'

export const FIELD_WA_TEXT: Record<FieldWaLang, Record<FieldWaKey, string>> = {
  en: {
    loyalty_welcome: 'Welcome to {business} rewards, {name}! 🎉\nYou are now a member. Send *points* at any time to see your balance.',
    loyalty_welcome_points: 'Welcome to {business} rewards, {name}! 🎉\nWe added {points} welcome points to your account. Send *points* at any time to see your balance.',
    catalog_intro: 'Here is the product you asked for at {business}:',
    kiosk_consent_default: 'I agree that {business} may contact me on WhatsApp about my visit, offers and rewards. I can reply STOP at any time.',
  },
  ar: {
    loyalty_welcome: 'أهلًا بك في برنامج مكافآت {business} يا {name}! 🎉\nأصبحت عضوًا الآن. أرسل *نقاط* في أي وقت لمعرفة رصيدك.',
    loyalty_welcome_points: 'أهلًا بك في برنامج مكافآت {business} يا {name}! 🎉\nأضفنا {points} نقطة ترحيبية إلى حسابك. أرسل *نقاط* في أي وقت لمعرفة رصيدك.',
    catalog_intro: 'هذا هو المنتج الذي طلبته في {business}:',
    kiosk_consent_default: 'أوافق على أن يتواصل معي {business} عبر واتساب بخصوص زيارتي والعروض والمكافآت، ويمكنني إرسال «إيقاف» في أي وقت.',
  },
  fr: {
    loyalty_welcome: 'Bienvenue dans le programme de fidélité de {business}, {name} ! 🎉\nVous êtes maintenant membre. Envoyez *points* à tout moment pour voir votre solde.',
    loyalty_welcome_points: 'Bienvenue dans le programme de fidélité de {business}, {name} ! 🎉\nNous avons ajouté {points} points de bienvenue à votre compte. Envoyez *points* à tout moment pour voir votre solde.',
    catalog_intro: 'Voici le produit que vous avez demandé chez {business} :',
    kiosk_consent_default: 'J’accepte que {business} me contacte sur WhatsApp au sujet de ma visite, des offres et des récompenses. Je peux répondre STOP à tout moment.',
  },
  tr: {
    loyalty_welcome: '{business} ödül programına hoş geldiniz, {name}! 🎉\nArtık üyesiniz. Bakiyenizi görmek için istediğiniz zaman *puan* yazın.',
    loyalty_welcome_points: '{business} ödül programına hoş geldiniz, {name}! 🎉\nHesabınıza {points} hoş geldin puanı ekledik. Bakiyenizi görmek için istediğiniz zaman *puan* yazın.',
    catalog_intro: '{business} mağazasında istediğiniz ürün:',
    kiosk_consent_default: '{business} işletmesinin ziyaretim, kampanyalar ve ödüller hakkında benimle WhatsApp üzerinden iletişime geçmesini kabul ediyorum. İstediğim zaman STOP yazabilirim.',
  },
}

export function fieldWaText(lang: string, key: FieldWaKey, vars: Record<string, string | number | null | undefined> = {}): string {
  const l = (['en', 'ar', 'fr', 'tr'].includes(lang) ? lang : 'en') as FieldWaLang
  return FIELD_WA_TEXT[l][key].replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? '' : String(vars[k])))
}
