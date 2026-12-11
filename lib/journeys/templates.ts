// Starter journeys (pure). Each template is a ready graph with message copy in
// the account's language; the owner edits everything before publishing.
import { getNodeType } from './registry'
import type { JGraph, JNode } from './types'

export const JOURNEY_TEMPLATES = ['welcome', 'lead_nurture', 'post_purchase', 'birthday', 'win_back'] as const
export type JourneyTemplate = (typeof JOURNEY_TEMPLATES)[number]
type Lang = 'en' | 'ar' | 'fr' | 'tr'

const COPY: Record<Lang, Record<string, string>> = {
  en: {
    welcome1: 'Hi {{name}}, welcome! 👋 Reply YES if you would like our best offers on WhatsApp.',
    welcome2: 'Great, you are in! Here is 10% off your first order: WELCOME10',
    welcome3: 'No problem — we are here whenever you need us.',
    welcome_nudge: 'Hi {{name}}, just checking in. Anything we can help you with?',
    lead1: 'Thanks for your interest, {{name}}! One of our team will contact you shortly.',
    lead_task: 'Call new lead {{name}}',
    lead2: 'Hi {{name}}, did you get a chance to look at our offer? Reply here with any question.',
    pp1: 'Thank you for your order, {{name}}! 🎉 We will keep you posted on the delivery.',
    pp2: 'Hi {{name}}, how are you finding your purchase? Reply with a number from 1 to 5.',
    pp3: 'Thank you so much! It would mean a lot if you shared your experience with others.',
    pp4: 'Sorry to hear that. Someone from our team will contact you today.',
    pp_task: 'Unhappy customer {{name}} — call back',
    bd1: 'Happy birthday, {{name}}! 🎂 Enjoy 15% off this week with code BDAY15.',
    wb1: 'We miss you, {{name}}! Here is a little something to welcome you back: 10% off with BACK10.',
    wb2: 'Last reminder: your BACK10 code expires soon.',
  },
  ar: {
    welcome1: 'أهلاً {{name}}، مرحبًا بك! 👋 أرسل "نعم" إذا كنت ترغب في تلقي أفضل عروضنا على واتساب.',
    welcome2: 'رائع، تم تسجيلك! إليك خصم 10% على أول طلب: WELCOME10',
    welcome3: 'لا مشكلة — نحن هنا متى احتجت إلينا.',
    welcome_nudge: 'أهلاً {{name}}، نطمئن عليك. هل يمكننا مساعدتك في شيء؟',
    lead1: 'شكرًا لاهتمامك يا {{name}}! سيتواصل معك أحد أعضاء فريقنا قريبًا.',
    lead_task: 'الاتصال بالعميل المحتمل {{name}}',
    lead2: 'أهلاً {{name}}، هل اطلعت على عرضنا؟ اكتب لنا هنا أي سؤال.',
    pp1: 'شكرًا لطلبك يا {{name}}! 🎉 سنبقيك على اطلاع بموعد التوصيل.',
    pp2: 'أهلاً {{name}}، ما رأيك في مشترياتك؟ أرسل رقمًا من 1 إلى 5.',
    pp3: 'شكرًا جزيلًا! يسعدنا كثيرًا أن تشارك تجربتك مع الآخرين.',
    pp4: 'نأسف لذلك. سيتواصل معك أحد أعضاء فريقنا اليوم.',
    pp_task: 'عميل غير راضٍ {{name}} — معاودة الاتصال',
    bd1: 'عيد ميلاد سعيد يا {{name}}! 🎂 استمتع بخصم 15% هذا الأسبوع بالرمز BDAY15.',
    wb1: 'اشتقنا إليك يا {{name}}! إليك هدية ترحيب: خصم 10% بالرمز BACK10.',
    wb2: 'تذكير أخير: رمز BACK10 ينتهي قريبًا.',
  },
  fr: {
    welcome1: 'Bonjour {{name}}, bienvenue ! 👋 Répondez OUI pour recevoir nos meilleures offres sur WhatsApp.',
    welcome2: 'Parfait, c’est noté ! Voici 10 % sur votre première commande : WELCOME10',
    welcome3: 'Pas de souci — nous sommes là quand vous voulez.',
    welcome_nudge: 'Bonjour {{name}}, pouvons-nous vous aider en quoi que ce soit ?',
    lead1: 'Merci pour votre intérêt, {{name}} ! Un membre de notre équipe vous contacte très vite.',
    lead_task: 'Appeler le prospect {{name}}',
    lead2: 'Bonjour {{name}}, avez-vous pu consulter notre offre ? Répondez ici pour toute question.',
    pp1: 'Merci pour votre commande, {{name}} ! 🎉 Nous vous tenons informé de la livraison.',
    pp2: 'Bonjour {{name}}, que pensez-vous de votre achat ? Répondez par une note de 1 à 5.',
    pp3: 'Merci beaucoup ! Ce serait formidable de partager votre expérience.',
    pp4: 'Nous en sommes désolés. Quelqu’un de l’équipe vous contacte aujourd’hui.',
    pp_task: 'Client mécontent {{name}} — rappeler',
    bd1: 'Joyeux anniversaire, {{name}} ! 🎂 Profitez de 15 % cette semaine avec le code BDAY15.',
    wb1: 'Vous nous manquez, {{name}} ! Voici 10 % pour votre retour avec BACK10.',
    wb2: 'Dernier rappel : votre code BACK10 expire bientôt.',
  },
  tr: {
    welcome1: 'Merhaba {{name}}, hoş geldiniz! 👋 En iyi fırsatlarımızı WhatsApp’tan almak için EVET yazın.',
    welcome2: 'Harika, kaydınız alındı! İlk siparişinize %10 indirim: WELCOME10',
    welcome3: 'Sorun değil — ihtiyacınız olduğunda buradayız.',
    welcome_nudge: 'Merhaba {{name}}, size yardımcı olabileceğimiz bir şey var mı?',
    lead1: 'İlginiz için teşekkürler {{name}}! Ekibimiz kısa süre içinde sizinle iletişime geçecek.',
    lead_task: 'Yeni aday {{name}} ile görüş',
    lead2: 'Merhaba {{name}}, teklifimize göz atabildiniz mi? Sorularınızı buradan yazabilirsiniz.',
    pp1: 'Siparişiniz için teşekkürler {{name}}! 🎉 Teslimat hakkında sizi bilgilendireceğiz.',
    pp2: 'Merhaba {{name}}, ürününüzü nasıl buldunuz? 1 ile 5 arasında bir puan yazın.',
    pp3: 'Çok teşekkürler! Deneyiminizi başkalarıyla paylaşırsanız çok seviniriz.',
    pp4: 'Bunu duyduğumuza üzüldük. Ekibimiz bugün sizinle iletişime geçecek.',
    pp_task: 'Memnun olmayan müşteri {{name}} — geri ara',
    bd1: 'Doğum gününüz kutlu olsun {{name}}! 🎂 Bu hafta BDAY15 koduyla %15 indirim.',
    wb1: 'Sizi özledik {{name}}! Dönüşünüz için BACK10 koduyla %10 indirim.',
    wb2: 'Son hatırlatma: BACK10 kodunuzun süresi yakında doluyor.',
  },
}

const KEYWORDS: Record<Lang, string> = { en: 'yes, ok', ar: 'نعم, اي, ايوه, yes', fr: 'oui, ok, yes', tr: 'evet, tamam, yes' }

let seq = 0
function node(type: string, x: number, y: number, config: Record<string, unknown> = {}): JNode {
  const def = getNodeType(type)
  return { id: `n${++seq}`, type, position: { x, y }, config: { ...(def ? def.defaults() : {}), ...config } }
}
const link = (a: JNode, b: JNode, h: string | null = null) => ({ id: `e_${a.id}_${b.id}_${h || 'n'}`, source: a.id, target: b.id, sourceHandle: h })

export function templateGraph(t: JourneyTemplate | 'blank', lang: string): JGraph {
  seq = 0
  const L: Lang = (['en', 'ar', 'fr', 'tr'] as const).includes(lang as Lang) ? (lang as Lang) : 'en'
  const c = COPY[L]
  const X = 320, dy = 220
  if (t === 'welcome') {
    const tr = node('trigger.tag_added', X, 0, { tag: 'new-subscriber' })
    const m1 = node('act.wa_text', X, dy, { text: c.welcome1 })
    const w = node('wait.event', X, dy * 2, { event: 'reply', timeout_amount: 2, timeout_unit: 'days' })
    const cond = node('cond.reply', X, dy * 3, { op: 'any_keyword', value: KEYWORDS[L] })
    const yes = node('act.wa_text', 0, dy * 4, { text: c.welcome2 })
    const tag = node('act.add_tag', 0, dy * 5, { tag: 'subscribed' })
    const no = node('act.wa_text', X, dy * 4, { text: c.welcome3 })
    const nudge = node('act.wa_text', X * 2, dy * 3, { text: c.welcome_nudge })
    return { nodes: [tr, m1, w, cond, yes, tag, no, nudge], edges: [link(tr, m1), link(m1, w), link(w, cond, 'event'), link(w, nudge, 'timeout'), link(cond, yes, 'yes'), link(yes, tag), link(cond, no, 'no')] }
  }
  if (t === 'lead_nurture') {
    const tr = node('trigger.form_submitted', X, 0)
    const m1 = node('act.wa_text', X, dy, { text: c.lead1 })
    const deal = node('act.create_deal', X, dy * 2, { title: '{{name}}' })
    const task = node('act.create_task', X, dy * 3, { title: c.lead_task, due_in_hours: 4, priority: 'high' })
    const w = node('wait.duration', X, dy * 4, { amount: 2, unit: 'days' })
    const win = node('wait.window', X, dy * 5, { days: [0, 1, 2, 3, 4, 6], start: '10:00', end: '19:00' })
    const m2 = node('act.wa_text', X, dy * 6, { text: c.lead2 })
    const goal = node('goal', X * 2, dy * 2, { goal: 'deal_won', exit: true })
    return { nodes: [tr, m1, deal, task, w, win, m2, goal], edges: [link(tr, m1), link(m1, deal), link(deal, task), link(task, w), link(w, win), link(win, m2)] }
  }
  if (t === 'post_purchase') {
    const tr = node('trigger.order_paid', X, 0)
    const m1 = node('act.wa_text', X, dy, { text: c.pp1 })
    const w = node('wait.duration', X, dy * 2, { amount: 5, unit: 'days' })
    const m2 = node('act.wa_text', X, dy * 3, { text: c.pp2 })
    const wr = node('wait.event', X, dy * 4, { event: 'reply', timeout_amount: 3, timeout_unit: 'days' })
    const cond = node('cond.reply', X, dy * 5, { op: 'any_keyword', value: '4, 5, ٤, ٥' })
    const happy = node('act.wa_text', 0, dy * 6, { text: c.pp3 })
    const sad = node('act.create_task', X * 2, dy * 6, { title: c.pp_task, due_in_hours: 4, priority: 'urgent' })
    const sadMsg = node('act.wa_text', X * 2, dy * 7, { text: c.pp4 })
    return { nodes: [tr, m1, w, m2, wr, cond, happy, sad, sadMsg], edges: [link(tr, m1), link(m1, w), link(w, m2), link(m2, wr), link(wr, cond, 'event'), link(cond, happy, 'yes'), link(cond, sad, 'no'), link(sad, sadMsg)] }
  }
  if (t === 'birthday') {
    const tr = node('trigger.date_field', X, 0, { field: 'birthday', offset_days: 0, time: '09:00', yearly: true })
    const m1 = node('act.wa_text', X, dy, { text: c.bd1 })
    const goal = node('goal', X * 2, dy, { goal: 'order_paid', exit: true })
    return { nodes: [tr, m1, goal], edges: [link(tr, m1)] }
  }
  if (t === 'win_back') {
    const tr = node('trigger.segment_entered', X, 0)
    const ab = node('cond.ab_split', X, dy, { variants: [{ key: 'a', weight: 50 }, { key: 'b', weight: 50 }] })
    const a = node('act.wa_text', 0, dy * 2, { text: c.wb1 })
    const b = node('wait.window', X * 2, dy * 2, { days: [4, 5, 6], start: '18:00', end: '21:00' })
    const b2 = node('act.wa_text', X * 2, dy * 3, { text: c.wb1 })
    const w = node('wait.duration', X, dy * 4, { amount: 3, unit: 'days' })
    const m2 = node('act.wa_text', X, dy * 5, { text: c.wb2 })
    const goal = node('goal', X * 3, dy, { goal: 'order_paid', exit: true })
    return { nodes: [tr, ab, a, b, b2, w, m2, goal], edges: [link(tr, ab), link(ab, a, 'a'), link(ab, b, 'b'), link(b, b2), link(a, w), link(b2, w), link(w, m2)] }
  }
  const tr = node('trigger.manual', X, 0)
  return { nodes: [tr], edges: [] }
}
