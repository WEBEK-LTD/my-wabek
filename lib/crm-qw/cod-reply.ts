// What a customer means with a typed reply to the COD confirmation, in the
// languages the confirmation is sent in (Arabic with its dialects, English,
// French, Turkish). Pure; tests: tests/crm-gaps/cod-reply.test.ts.
import { asciiDigits, type CodAction } from './logic'

/**
 * A reply in one spelling: lower case, no accents, Arabic vowel signs, hamza
 * or stretched letters ("تمااام" → "تمام", "Siparişi" → "siparisi", "don't" → "dont").
 */
function foldReply(text: string): string {
  return asciiDigits(text).toLowerCase().replace(/['’‘`´]/g, '').normalize('NFKD').replace(/[\p{M}ـ]/gu, '')
    .replace(/[ىی]/g, 'ي').replace(/ة/g, 'ه').replace(/ک/g, 'ك').replace(/ı/g, 'i')
    .replace(/(\p{L})\1{2,}/gu, '$1').replace(/ا{2,}/g, 'ا')
}

const words = (list: string) => list.split(',').map(w => foldReply(w).trim()).sort((a, b) => b.length - a.length)
const has = (text: string, list: string[]) => list.some(w => ` ${text} `.includes(` ${w} `))
function without(text: string, ...lists: string[][]): string {
  let t = ` ${text} `
  for (const w of lists.flat()) while (t.includes(` ${w} `)) t = t.replace(` ${w} `, ' ')
  return t.trim()
}

/** Say nothing about the order. */
const POLITE = words(`please, pls, plz, thanks, thank you, thank u, thx, sorry, hi, hello, dear, sir, madam, bro, number, option,
  من فضلك, من فضلكم, لو سمحت, لو سمحتي, لو سمحتم, رجاء, شكرا, شكرا لك, شكرا لكم, شكرا جزيلا, متشكر, مشكور, مشكورين, تسلم, يعطيك العافية, السلام عليكم, السلام عليكم ورحمة الله, السلام عليكم ورحمة الله وبركاته, سلام عليكم, وعليكم السلام, أهلا, مرحبا, صباح الخير, مساء الخير, يا فندم, فندم, حضرتك, أخي, يا أخي, أختي, عزيزي, حبيبي, يا غالي, إن شاء الله, بإذن الله, عذرا, آسف, آسفة, معلش, والله, رقم, خيار, الخيار,
  s'il vous plaît, s'il te plaît, svp, stp, merci, merci beaucoup, bonjour, bonsoir, désolé, désolée, numéro, choix,
  lütfen, teşekkürler, teşekkür ederim, teşekkür ederiz, sağ ol, sağ olun, merhaba, selam, üzgünüm, kusura bakmayın, inşallah, seçenek`)
/** "No problem": friendly words that begin like a refusal. */
const NEUTRAL = words(`no problem, no problems, not a problem, no prob, no worries, no worry, no issue, no issues, no rush,
  لا مشكلة, لا مشاكل, لا يوجد مشكلة, ما في مشكلة, مافي مشكلة, ما فيه مشكلة, مافيه مشكلة, ما فيش مشكلة, مافيش مشكلة, مفيش مشكلة, مفيش مشاكل, ماكو مشكلة, ما عندي مشكلة, ماعندي مشكلة, معنديش مشكلة, مش مشكلة, مو مشكلة, بدون مشاكل, لا مانع, لا مانع لدي, لا مانع عندي, لا يوجد مانع, ما في مانع, مافي مانع, مفيش مانع, ما عندي مانع, ماعندي مانع, معنديش مانع, لا بأس, لا يهم, لا عليك, ولا يهمك,
  pas de problème, pas de problèmes, pas de souci, pas de soucis, aucun problème, aucun souci, sans problème, sans souci, pas grave,
  sorun yok, sorun değil, problem yok, problem değil, sıkıntı yok, önemli değil`)
const OBJECT = words(`the, my, this, that, it, order, delivery, deliver, shipment,
  الطلب, طلب, طلبي, الطلبية, طلبية, طلبيتي, الأوردر, أوردر, أوردري, توصيل, التوصيل, هذا, هذه, هاد, ده, دي,
  la, le, ma, cette, commande, livraison, bu, sipariş, siparişi, siparişim, siparişimi, siparişimizi, teslimat`)
const REQUEST = words(`i, am, im, we, you, u, would, like, want, need, to, can, could, just, choose,
  أنا, نحن, إحنا, أريد, عايز, عايزة, عاوز, عاوزة, أبغى, أبي, بدي, حابب, حابة, أرغب, ممكن, اختيار, لاختيار, في, على, يا ريت, طيب, خلاص,
  je, veux, voudrais, souhaite, vous, pouvez, peux, tu, de, choisir,
  et, edin, ediniz, ediyorum, ediyoruz, etmek, istiyorum, istiyoruz, eder, misiniz, misin, olsun, seç`)
const CONFIRM = words(`yes, yep, yeah, yup, confirm, confirmed, ok, okay, okey, sure, correct,
  نعم, أيوه, أيوا, اه, أكيد, تأكيد, التأكيد, لتأكيد, أؤكد, أكد, أكدوا, مؤكد, موافق, موافقة, تمام, ماشي, أوكي, أوك,
  oui, ouais, confirmer, confirmez, confirme, confirmé, confirmée, d'accord, c'est bon,
  evet, onay, onayla, onaylıyorum, onaylıyoruz, onaylandı, tamam`)
const CANCEL = words(`cancel, cancelled, canceled, cancellation,
  إلغاء, الإلغاء, لإلغاء, بالإلغاء, ألغ, ألغي, ألغيه, ألغيها, ألغوا, ألغوه, ألغوها, تلغي, تلغيه, تلغوا, تلغوه, ملغي, ملغية, كنسل, كنسلوا, كنسله, كنسلوه, كنسلها,
  annuler, annulez, annule, annulé, annulée, j'annule, annulation, l'annulation, l'annuler, iptal`)
const REFUSE = words(`i dont want, dont want, i do not want, do not want, i dont want anymore, not interested, im not interested, i changed my mind, changed my mind,
  لا أريد, لا أريده, لا أريدها, لا أرغب, لم أعد أريد, لم أعد أريده, ما أريد, ما أريده, ماريد, ما أبي, ما أبيه, ما أبيها, مابي, مابيه, ما أبغى, ما أبغاه, ما أبغاها, مابغى, مابغاه, ما بدي, ما بدي ياه, ما بدي ياها, مابدي, مش عايز, مش عايزة, مش عايزه, مش عايزها, مش عاوز, مش عاوزة, مش عاوزها, مش عايزين, مش محتاج, مش محتاجه, ما بغيتش, مابغيتش, ما نحبش, غير مهتم, غيرت رأيي,
  je ne veux pas, je ne veux plus, je veux pas, je veux plus, je nen veux pas, je nen veux plus, pas intéressé, pas intéressée, plus intéressé, plus intéressée, j'ai changé d'avis,
  istemiyorum, istemiyoruz, artık istemiyorum, almak istemiyorum, vazgeçtim, vazgeçtik`)
const RESCHEDULE = words(`reschedule, postpone, later, another day, another date, another time, new date, different day, different date, change the date,
  تأجيل, التأجيل, أجلوا, أجلوه, موعد آخر, موعد ثاني, موعد تاني, موعد جديد, ميعاد آخر, ميعاد تاني, يوم آخر, يوم ثاني, يوم تاني, وقت آخر, وقت ثاني, وقت تاني, تاريخ آخر, تاريخ تاني, تغيير الموعد, تغيير موعد, تغيير الميعاد, غير الموعد, غيروا الموعد, أغير الموعد, لاحقا, بعدين,
  reporter, reportez, plus tard, autre jour, un autre jour, autre date, une autre date, nouvelle date, changer la date, changer de date,
  ertele, erteleyin, ertelemek, başka gün, başka bir gün, başka bir teslimat günü, başka tarih, başka bir tarih, başka zaman, yeni tarih, tarih değiştir, tarihi değiştir, sonra, daha sonra`).map(w => without(w, OBJECT))
const NO = words('no, nope, nah, لا, لاء, كلا, non, hayır, yok')
/** One letter or an everyday word: an answer only when nothing else is said. */
const ALONE: Record<string, CodAction | 'no'> = { y: 'confirm', اي: 'confirm', تم: 'confirm', n: 'no' }
/** Words that name the decision itself: they count also when the question was not the last message of the chat. */
const NAMED: Record<CodAction, string[]> = {
  confirm: words(`confirm, confirmed, تأكيد, التأكيد, لتأكيد, أؤكد, أكد, أكدوا, مؤكد, confirmer, confirmez, confirme, confirmé, confirmée, onay, onayla, onaylıyorum, onaylıyoruz, onaylandı`),
  cancel: CANCEL,
  reschedule: RESCHEDULE.filter(w => !words('later, لاحقا, بعدين, plus tard, sonra, daha sonra').includes(w)),
}
const BUT = words('but, only, except, بس, لكن, ولكن, فقط, إلا, mais, sauf, seulement, ama, fakat, ancak, sadece')
const DIGIT: Record<string, CodAction> = { 1: 'confirm', 2: 'cancel', 3: 'reschedule' }

/** The statements of a reply. A reason ("… because …") is one of its own; so is what follows "non" / "hayır", which never negate a verb. */
function statements(text: string): { said: string; question: boolean }[] {
  const t = foldReply(text)
    .replace(/(^|\s)(because|bcz|cuz|لان|لاني|لانه|لانها|عشان|علشان|بسبب|car|parce que|cunku)(?=\s|$)/g, '$1,')
    .replace(/^\s*(non|hayir|nope|nah|كلا)(?=\s)/, '$1,').replace(/\r?\n/g, ' , ').replace(/\s+/g, ' ')
  return Array.from(t.matchAll(/([\p{L}\p{N} ]+)([^\p{L}\p{N} ]*)/gu)).map(m => ({ said: without(m[1].trim(), POLITE), question: /[?؟]/.test(m[2]) }))
}

type Meaning = CodAction | 'no' | 'unclear' | 'other'

function meaningOf(said: string, question: boolean): Meaning {
  const text = without(said, OBJECT)
  if (REFUSE.includes(text.replace(/^(no|لا) /, '')) || REFUSE.includes(text)) return question ? 'unclear' : 'cancel'
  if (!without(said, NO)) return question ? 'unclear' : 'no'
  // Cancelling is final: every word of the statement has to be understood.
  if (has(text, CANCEL)) return question || without(text, CANCEL, REQUEST, CONFIRM) ? 'unclear' : 'cancel'
  if (RESCHEDULE.some(w => ` ${text} `.startsWith(` ${w} `)) || (has(text, RESCHEDULE) && !without(text, RESCHEDULE, REQUEST, CONFIRM, NO, BUT))) return 'reschedule'
  if (has(text, REFUSE) || has(text, BUT)) return 'unclear'
  const yes = CONFIRM.find(w => ` ${text} `.startsWith(` ${w} `))
  if (yes) {
    const rest = text.slice(yes.length).trim()
    return rest ? (without(rest, NO, ['pas', 'degil']) ? 'confirm' : 'unclear') : question ? 'unclear' : 'confirm'
  }
  return has(text, CONFIRM) && !question && !without(text, CONFIRM, REQUEST) ? 'confirm' : 'other'
}

/**
 * What a customer's reply to a confirmation means. Numbered replies (WhatsApp
 * Web has no buttons): 1 = confirm, 2 = cancel, 3 = new date. Only short,
 * unambiguous replies are read; anything else is null and stays with the team.
 * `explicit`: a number or a bare "no" does not count (a date is awaited).
 * `named`: only words that name the decision count, not "ok" or "1" either (something else was said in the chat since).
 */
export function parseCodReply(text: unknown, opts: { allowReschedule?: boolean; explicit?: boolean; named?: boolean } = {}): CodAction | null {
  if (typeof text !== 'string' || text.length > 300) return null
  const digits = new Set<CodAction>()
  const found = new Set<Meaning>()
  let length = 0, friendly = false
  for (const s of statements(text)) {
    let said = without(s.said, NEUTRAL)
    if (said !== s.said) friendly = true
    const digit = said.match(/^([123])(?: |$)/)
    if (digit) { digits.add(DIGIT[digit[1]]); said = said.slice(1).trim() }
    if (!said) continue
    length += said.length + 1
    const alone = ALONE[said]
    found.add(alone ? (s.question ? 'unclear' : alone) : meaningOf(said, s.question))
  }
  if (length > 41) return null

  let action: CodAction | null = null
  if (found.has('unclear')) return null
  if (found.has('reschedule')) action = found.has('cancel') ? null : 'reschedule'
  else if (found.has('cancel')) action = 'cancel'
  else if (found.has('confirm')) action = found.has('no') ? null : 'confirm'
  else if (found.has('no')) action = found.size === 1 && !friendly && !opts.explicit && !opts.named ? 'cancel' : null

  if (digits.size && !opts.explicit && !opts.named) {
    const [picked, second] = Array.from(digits)
    if (second || (found.size && action !== picked)) return null
    action = picked
  }
  if (action && opts.named && !statements(text).some(s => has(s.said, NAMED[action!]))) return null
  return action === 'reschedule' && opts.allowReschedule === false ? null : action
}

const plain = (text: string) => ` ${foldReply(text).replace(/[^\p{L}\p{N}/.:-]+/gu, ' ').replace(/(\p{L})[-.:/]+/gu, '$1 ').trim()} `
/** Days, months and spans that name a date on their own. */
const DAYS = words(`today, tonight, tomorrow, tmrw, tmr, monday, tuesday, wednesday, thursday, friday, saturday, sunday, tue, tues, wed, thu, thur, thurs, fri, sat, sun, weekend, week end, next week, this week, end of the week, end of the month, next month,
  january, february, march, april, june, july, august, september, october, november, december, jan, feb, apr, jun, jul, aug, sep, sept, oct, nov, dec,
  النهارده, انهارده, الليلة, بكرة, بكرا, بكره, بكير, غدا, باكر, بعد غد, يومين, أسبوعين, نهاية الأسبوع, آخر الأسبوع, أول الأسبوع, الأسبوع الجاي, الأسبوع القادم, الأسبوع المقبل, آخر الشهر, نهاية الشهر, أول الشهر, الشهر الجاي, الشهر القادم,
  يناير, فبراير, مارس, أبريل, إبريل, مايو, يونيو, يونيه, يوليو, يوليه, أغسطس, سبتمبر, أكتوبر, نوفمبر, ديسمبر, كانون الأول, كانون الثاني, شباط, آذار, نيسان, أيار, حزيران, تموز, آب, أيلول, تشرين الأول, تشرين الثاني, محرم, رجب, شعبان, رمضان, شوال,
  aujourd'hui, ce soir, demain, lundi, mardi, mercredi, jeudi, vendredi, samedi, dimanche, semaine prochaine, cette semaine, fin de semaine, fin du mois, janvier, fevrier, mars, avril, mai, juin, juillet, août, septembre, octobre, novembre, décembre,
  bugün, bu akşam, yarın, öbür gün, ertesi gün, pazartesi, salı, çarşamba, perşembe, cuma, cumartesi, pazar, haftaya, gelecek hafta, önümüzdeki hafta, bu hafta, hafta sonu, ay sonu, ocak, şubat, mart, nisan, mayıs, haziran, temmuz, ağustos, eylül, ekim, kasım, aralık`)
/** Turkish days with an ending: "cumaya", "pazartesiye". */
const TURKISH_DAY = /^(pazartesi|sali|carsamba|persembe|cuma|cumartesi|pazar|yarin|bugun)(y?[ae]|si|den|dan)$/
/** Arabic days, with "the" and what is written together with it: "للخميس", "والأحد". "احد" alone means "anybody". */
const ARABIC_DAY = new RegExp(`(?: يوم|^ ?| )(?:و|ف|ب|ل|ع)?(?:ال|لل| )(?:${words('سبت, أحد, حد, اثنين, اتنين, إثنين, ثلاثاء, ثلاثا, تلات, أربعاء, أربعا, أربع, خميس, جمعة, يوم, غد').join('|')})(?= )`, 'u')
const ASKS = words(`how, what, whats, why, when, where, who, price, cost, كم, بكم, كام, بكام, متى, امتى, إمتى, ليش, ليه, لماذا, وين, فين, أين, كيف, إزاي, شو, إيش, السعر, سعر,
  combien, quand, pourquoi, comment, prix, kaç, ne kadar, ne zaman, neden, nasıl, nerede, fiyat, fiyatı`)
const NOT = words('not, cant, cannot, dont, wont, except, مش, مو, غير, إلا, لن, ماينفع, pas, sauf, değil, olmaz, hariç')
const NUMBER = '(?:\\d{1,2}|one|two|three|a|une?|deux|trois|bir|iki|uc|يوم|كام|ثلاث|ثلاثه|تلات|اربع|خمس)'
const SPAN = new RegExp(` ${NUMBER} (?:days?|weeks?|ايام|يوم|اسبوع|اسابيع|jours?|semaines?|gun|hafta)(?= )`, 'u')

/** Whether a reply to "which day suits you?" names a day or a date. A question ("how much is delivery?") does not, nor does "not on Friday". */
export function namesDate(text: string): boolean {
  if (statements(text).every(s => !without(s.said, NEUTRAL, RESCHEDULE, OBJECT, REQUEST, CONFIRM, NO))) return false
  const t = ` ${without(plain(text), NEUTRAL)} `
  if (has(t.trim(), ASKS) || has(t.trim(), NOT)) return false
  const tokens = t.trim().split(' ')
  return has(t.trim(), DAYS) || tokens.some(w => TURKISH_DAY.test(w)) || ARABIC_DAY.test(t) || SPAN.test(t)
    || / (?:\d{4}-\d{1,2}-\d{1,2}|[0-3]?\d[/-][01]?\d(?:[/-]\d{2,4})?|[0-3]?\d\.(?:[01]\d|[01]?\d\.\d{2,4})) /.test(t)
    // "the 15th", "15", "يوم 15", "may 5"
    || /^(?:(?:on|the|le|el|day|يوم|ليوم|تاريخ|بتاريخ|may|ayin) )*(?:[12]?\d|3[01])(?:st|nd|rd|th|er|i)?(?: (?:of )?(?:may|الشهر|gunu))?$/.test(without(t.trim(), REQUEST, OBJECT))
}
