import { test } from 'node:test'
import assert from 'node:assert/strict'
import { namesDate, parseCodReply } from '../../lib/crm-qw/cod-reply'
import { COD_TEXTS } from '../../lib/crm-qw/texts'

/** What customers type → what it means ('none' = not clear: asked once more, then the team). */
const REPLIES: Record<string, string[]> = {
  confirm: [
    'yes', 'Yes!', 'Yes please', 'ok thanks 👍', 'Confirm my order', 'Confirm order', 'I confirm', 'i want to confirm', '1', '1️⃣', '١',
    '1- تأكيد الطلب', '1 — Confirm the order', '1 — لتأكيد الطلب', '1 — Confirmer la commande', '1 — Siparişi onayla', 'رقم 1', 'نعم', 'أيوه',
    'ايوااا', 'اه تمام', 'تمام', 'تمااام يا فندم', 'أكيد إن شاء الله', 'موافق', 'انا موافق', 'اي', '✅ تأكيد الطلب', 'أؤكد الطلب', 'لا مانع تمام',
    'لا مشكلة، أكدوا الطلب', 'no problem, confirm', '1, no problem', 'ماشي', 'اوكي', 'oui', 'Oui, merci', 'je confirme', 'd’accord',
    'pas de problème, je confirme', 'Confirmer', 'evet', 'Evet, onaylıyorum', 'tamam', 'ONAYLIYORUM', 'sorun yok, tamam', 'Siparişi onayla',
    'نعم لا تتأخروا', 'Yes, when will it arrive?', 'نعم متى يوصل؟', 'السلام عليكم ورحمة الله وبركاته نعم أؤكد الطلب شكرا', 'yes I want it',
    'ok i am waiting for it', 'تمام مستني الأوردر',
  ],
  cancel: [
    'no', 'No.', 'nooo', 'no thanks', 'no, cancel', 'NO, CANCEL', 'cancel', 'Cancel order', 'cancelled', 'please cancel my order', 'I want to cancel',
    'yes cancel', 'ok cancel it', 'cancel it because I am travelling', '2', '٢', '2 — Cancel the order', '2 — لإلغاء الطلب',
    '2 — Annuler la commande', '2 — Siparişi iptal et', 'لا', 'لأ', 'لا لا', 'لا شكرا', 'لا، الغي الطلب', 'إلغاء', 'الغاء الطلب', 'إلغاء الطلب',
    'ألغوا الطلب', 'الغي الاوردر لو سمحت', 'أريد إلغاء الطلب', 'أرغب في الإلغاء', 'ممكن تلغي الطلب', 'خلاص الغوا الاوردر', 'كنسل الطلب',
    'مش عايز الاوردر', 'مش عايزة الطلب', 'ما أبي الطلب', 'ما بدي ياه', 'لا أريد الطلب', 'لا اريد', 'لا ما أبيه', 'لا مش عايز', 'no i dont want it',
    'الغي الطلب لأني مسافر', 'غيرت رأيي', "I don't want it", "i dont want the order", 'non', 'Non merci', 'Annuler', 'annuler la commande',
    "j'annule", 'non annulez', 'je ne veux plus la commande', 'je voudrais annuler ma commande svp', 'hayır', 'Hayır iptal edin', 'HAYIR', 'iptal',
    'İptal et', 'siparişi iptal etmek istiyorum', 'vazgeçtim', 'istemiyorum',
  ],
  reschedule: [
    'another day', 'Another date', 'change the delivery date', 'later please', 'i want it later', '3', '٣', '3 — Choose another delivery date',
    '3 — لاختيار موعد توصيل آخر', '3 — Choisir une autre date de livraison', '3 — Başka bir teslimat günü seç', 'change my delivery date',
    'another delivery date', 'ممكن موعد توصيل آخر', 'no, another day', 'yes but another day', 'Can I change the delivery date?', 'تأجيل',
    'تأجيل الطلب', 'موعد آخر', 'تغيير الموعد', 'ممكن يوم تاني؟', 'نعم بس يوم ثاني', 'غيروا الموعد', 'لاحقًا', 'Autre date',
    'une autre date de livraison', 'plus tard', 'changer la date', 'Başka gün', 'başka bir gün olsun', 'ertele', 'daha sonra',
  ],
  none: [
    'No problem', 'no problem at all', 'no rush', 'No worries', 'لا مشكلة', 'لا مانع', 'مفيش مشكلة', 'ما في مشكلة', 'لا تتأخروا', 'لا تتاخروا علي',
    'لا تلغي الطلب', 'لا تلغوا الطلب', 'ما تلغوا الطلب', 'متلغيش الاوردر', "don't cancel", 'do not cancel my order', 'no cancel', 'no idea',
    'no one is home', 'لا أعرف', 'لا نعم', 'مابي ألغي', 'الطلب', 'la', 'paid', 'تم الدفع', 'لا لازم أسأل', 'لا أحد في البيت', 'لا أوافق على السعر',
    'pas de problème', 'pas de souci', 'aucun problème', 'ne pas annuler', "n'annulez pas", 'non je ne sais pas', 'iptal etmeyin', 'iptal etme',
    'siparişi iptal etmek istemiyorum', 'sorun değil', 'sorun yok', 'yok sorun', 'not ok', 'not sure', 'مش موافق', 'غير موافق', "pas d'accord",
    'tamam değil', 'ok no', 'can I cancel?', 'هل يمكن الإلغاء؟', 'هل تم تأكيد الطلب', 'yes but change the address', 'تمام بس غيروا العنوان',
    'cancel the blue one', 'الغي قطعة واحدة', 'cancel or another day', 'see you later', 'hello', 'نعم؟', 'y a un problème', "I don't want to wait",
    'نعم لا أريد الطلب', '2 days', 'where is my order? I paid yesterday and still waiting for it', '', '👍', '1 2',
  ],
}

test('replies to a COD confirmation mean what the customer wrote', () => {
  for (const [want, replies] of Object.entries(REPLIES)) {
    for (const reply of replies) assert.equal(parseCodReply(reply) ?? 'none', want, reply)
  }
  assert.equal(parseCodReply(undefined), null)
  assert.equal(parseCodReply('3', { allowReschedule: false }), null)
})

test('the button titles and numbered options we send are understood when typed back', () => {
  for (const lang of ['ar', 'en', 'fr', 'tr'] as const) {
    assert.equal(parseCodReply(COD_TEXTS.btn_confirm[lang]), 'confirm', lang)
    assert.equal(parseCodReply(COD_TEXTS.btn_cancel[lang]), 'cancel', lang)
    assert.equal(parseCodReply(COD_TEXTS.btn_reschedule[lang]), 'reschedule', lang)
    const options = COD_TEXTS.options_numbered[lang].split('\n').filter(l => /^[1-3١-٣]/.test(l.trim()))
    assert.deepEqual(options.map(l => parseCodReply(l)), ['confirm', 'cancel', 'reschedule'], lang)
  }
})

test('while a date is awaited, only words that name the decision cancel', () => {
  for (const t of ['cancel the order', 'إلغاء الطلب', 'annuler', 'iptal', 'I don\'t want it']) assert.equal(parseCodReply(t, { explicit: true }), 'cancel', t)
  for (const t of ['2', '٢', 'no', 'لا', 'hayır', '2 January']) assert.equal(parseCodReply(t, { explicit: true }), null, t)
})

test('namesDate: a day or a date in the four languages', () => {
  for (const t of ['Sunday', 'بكرة العصر', 'تمام الأحد', 'pazar günü', 'dimanche', '12/5', 'tomorrow please', 'اجلوه ليوم الخميس', 'أي يوم بعد الأحد', 'للخميس', 'السبت ان شاء الله', 'cumaya', 'yarın öğleden sonra',
    '15', 'the 15th', 'يوم 15', '15 يناير', '5 may', '2026-12-30', '30.12', 'in 3 days', 'بعد ٣ أيام', 'بعد يومين', 'après-demain', 'semaine prochaine', 'haftaya', 'الأسبوع الجاي', 'Friday after 5', 'Sunday?', 'لا مشكلة، الأحد', 'اليوم']) assert.equal(namesDate(t), true, t)
  for (const t of ['ok', 'شكرا', 'تمام', 'another day', 'يوم تاني', 'لا مشكلة', 'later', 'no', '👍', '',
    'How much is delivery?', 'how much is delivery on Sunday', 'بكام التوصيل', 'where is my order', 'I want 2 more pieces', 'ما في أحد بالبيت', 'not on Friday', 'مش الجمعة', '12.50', 'call me', 'كلموني', 'mon adresse a changé', 'may I ask something', 'Sokak 12 daire 3', 'عايز اغير العنوان']) assert.equal(namesDate(t), false, t)
})

test('after other messages only words that name the decision count', () => {
  for (const [t, a] of [['confirm', 'confirm'], ['تأكيد الطلب', 'confirm'], ['cancel the order', 'cancel'], ['إلغاء', 'cancel'], ['siparişi onayla', 'confirm'], ['another date', 'reschedule'], ['annuler', 'cancel']]) assert.equal(parseCodReply(t, { named: true }), a, t)
  for (const t of ['1', '2', 'ok', 'yes', 'لا', 'no', 'تمام', 'نعم', 'مش عايز', 'later', 'بعدين', 'evet', 'oui', "I don't want it"]) assert.equal(parseCodReply(t, { named: true }), null, t)
})
