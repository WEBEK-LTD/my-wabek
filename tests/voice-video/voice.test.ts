import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { twilioSignature, validTwilioSignature } from '@/lib/voice-video/voice/twilio-signature'
import { twiml, xmlEscape } from '@/lib/voice-video/voice/twiml'
import { talk, speechInput, connectPhone, recordCall, websocketConnect } from '@/lib/voice-video/voice/ncco'
import {
  isOpen, openingDecision, wantsHuman, mustWrapUp, appendTranscript, openingLine, disclosureLine, disclosureLooksValid, fallbackSummary, toE164,
  MAX_TRANSCRIPT_ENTRIES,
} from '@/lib/voice-video/voice/rules'
import { twilioVoice, spokenLang, isCallLanguage, TWILIO_VOICES, CALL_LANGUAGES, DEEPGRAM_LANGUAGE, VONAGE_TALK, DIALECT_HINT } from '@/lib/voice-video/voice/languages'
import { parseNumberInput } from '@/lib/voice-video/voice/number-input'
import { speakable, systemPrompt, historyMessages } from '@/lib/voice-video/voice/prompt'
import { betterOutcome } from '@/lib/voice-video/voice/types'
import { outcomeTone } from '@/components/voice-video/voice/outcome'

test('Twilio signature: documented algorithm, order-independent, tamper-evident', () => {
  // Example from Twilio's webhook security docs.
  const params = { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' }
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2'
  const sig = twilioSignature('12345', url, params)
  const manual = createHmac('sha1', '12345').update(url + 'CallSidCA1234567890ABCDE' + 'Caller+12349013030' + 'Digits1234' + 'From+12349013030' + 'To+18005551212').digest('base64')
  assert.equal(sig, manual)
  assert.equal(sig, '0/KCTR6DLpKmkAf8muzZqo1nDgQ=') // value shown in Twilio's webhook-security docs for this example
  assert.equal(validTwilioSignature('12345', sig, ['https://other.example/x', url], { To: params.To, From: params.From, Digits: '1234', Caller: params.Caller, CallSid: params.CallSid }), true)
  assert.equal(validTwilioSignature('12345', sig, [url], { ...params, Digits: '9999' }), false)
  assert.equal(validTwilioSignature('wrong', sig, [url], params), false)
  assert.equal(validTwilioSignature('12345', '', [url], params), false)
})

test('TwiML: escaping, gather with speech, dial, stream parameters', () => {
  assert.equal(xmlEscape('a<b>&"\'\u0001'), 'a&lt;b&gt;&amp;&quot;&apos;')
  const x = twiml([
    { verb: 'say', speech: { text: 'مرحبا <you>', voice: 'Polly.Hala-Neural', language: 'ar-AE' } },
    { verb: 'gather', action: 'https://h/x?a=1&b=2', language: 'ar-EG', prompt: { audioUrl: 'https://s/a.mp3?t=1&u=2' } },
    { verb: 'dial', number: '+971500000000', action: 'https://h/dial', callerId: '+97140000000' },
    { verb: 'stream', url: 'wss://svc/twilio', parameters: { call_id: 'abc' } },
    { verb: 'hangup' },
  ])
  assert.match(x, /^<\?xml version="1.0" encoding="UTF-8"\?><Response>/)
  assert.match(x, /<Say voice="Polly.Hala-Neural" language="ar-AE">مرحبا &lt;you&gt;<\/Say>/)
  assert.match(x, /<Gather input="speech" action="https:\/\/h\/x\?a=1&amp;b=2" method="POST" language="ar-EG" speechTimeout="auto" timeout="6" actionOnEmptyResult="true"><Play>https:\/\/s\/a.mp3\?t=1&amp;u=2<\/Play><\/Gather>/)
  assert.match(x, /<Dial action="https:\/\/h\/dial" method="POST" callerId="\+97140000000" timeout="25"><Number>\+971500000000<\/Number><\/Dial>/)
  assert.match(x, /<Connect><Stream url="wss:\/\/svc\/twilio"><Parameter name="call_id" value="abc"\/><\/Stream><\/Connect><Hangup\/><\/Response>$/)
  assert.equal(twiml([{ verb: 'say', speech: { text: '   ', voice: 'v', language: 'en-US' } }]), '<?xml version="1.0" encoding="UTF-8"?><Response></Response>')
})

test('Vonage NCCO actions', () => {
  assert.deepEqual(talk('hi', 'ar', 0, true), { action: 'talk', text: 'hi', language: 'ar', style: 0, bargeIn: true })
  const inp = speechInput('https://h/input', 'tr-TR', { context: ['Acme'] }) as any
  assert.deepEqual(inp.type, ['speech'])
  assert.equal(inp.speech.language, 'tr-TR')
  assert.deepEqual(inp.speech.context, ['Acme'])
  const c = connectPhone('+905551112233', '+902120000000', 'https://h/dial') as any
  assert.equal(c.from, '902120000000')
  assert.equal(c.endpoint[0].number, '905551112233')
  assert.equal((recordCall('https://h/rec') as any).format, 'mp3')
  assert.equal((websocketConnect('wss://s/vonage', '+1', { call_id: 'x' }) as any).endpoint[0]['content-type'], 'audio/l16;rate=16000')
})

test('business hours and the opening decision', () => {
  // Monday 2026-12-14 10:00 in Dubai = 06:00 UTC
  const mon10 = Date.parse('2026-12-14T06:00:00Z')
  const sun = Date.parse('2026-12-13T06:00:00Z')
  const hours = { mon: [{ start: '09:00', end: '17:00' }] }
  assert.equal(isOpen({}, 'Asia/Dubai', sun), true) // no hours = always open
  assert.equal(isOpen(hours, 'Asia/Dubai', mon10), true)
  assert.equal(isOpen(hours, 'Asia/Dubai', sun), false)
  assert.equal(isOpen(hours, 'Bad/Zone', mon10), false) // invalid zone → UTC: 06:00 Monday is closed
  assert.equal(isOpen(hours, 'Bad/Zone', mon10 + 4 * 3600_000), true) // 10:00 UTC Monday
  const base = { enabled: true, numberActive: true, planAllows: true, minutesLeft: 50, open: true, afterHours: 'ai' as const, forwardNumber: '+971500000000' }
  assert.deepEqual(openingDecision(base), { kind: 'bot' })
  assert.deepEqual(openingDecision({ ...base, enabled: false }), { kind: 'unavailable', outcome: 'disabled', forward: '+971500000000' })
  assert.deepEqual(openingDecision({ ...base, minutesLeft: 0 }), { kind: 'unavailable', outcome: 'cap_reached', forward: '+971500000000' })
  assert.deepEqual(openingDecision({ ...base, open: false, afterHours: 'voicemail' }), { kind: 'voicemail' })
  assert.deepEqual(openingDecision({ ...base, open: false, afterHours: 'forward' }), { kind: 'forward', to: '+971500000000' })
  assert.deepEqual(openingDecision({ ...base, open: false, afterHours: 'forward', forwardNumber: null }), { kind: 'bot' })
  assert.deepEqual(openingDecision({ ...base, minutesLeft: Infinity }), { kind: 'bot' })
})

test('handoff words in any language, whole words only', () => {
  const kw = ['agent', 'human', 'موظف', 'خدمة العملاء', 'temsilci', 'conseiller']
  assert.equal(wantsHuman('Can I talk to a human please?', kw), true)
  assert.equal(wantsHuman('عايز أكلم موظف', kw), true)
  assert.equal(wantsHuman('ممكن خدمة العملاء؟', kw), true)
  assert.equal(wantsHuman('Bir temsilci ile görüşmek istiyorum', kw), true)
  assert.equal(wantsHuman('Je veux un conseiller', kw), true)
  assert.equal(wantsHuman('I am a travel agent manager', ['agent manager']), true)
  assert.equal(wantsHuman('humanitarian aid', kw), false)
  assert.equal(wantsHuman('anything', []), false)
})

test('call limits: max duration and monthly cap', () => {
  assert.equal(mustWrapUp({ elapsedSec: 590, maxCallMinutes: 10, minutesLeftAtStart: 100 }), null)
  assert.equal(mustWrapUp({ elapsedSec: 600, maxCallMinutes: 10, minutesLeftAtStart: 100 }), 'max_duration')
  assert.equal(mustWrapUp({ elapsedSec: 130, maxCallMinutes: 10, minutesLeftAtStart: 2 }), 'cap')
  assert.equal(mustWrapUp({ elapsedSec: 130, maxCallMinutes: 10, minutesLeftAtStart: Infinity }), null)
})

test('transcript: trimmed, bounded, empty lines dropped', () => {
  let tr = appendTranscript([], 'bot', '  Hello   there ')
  assert.deepEqual(tr.map(e => [e.role, e.text]), [['bot', 'Hello there']])
  tr = appendTranscript(tr, 'caller', '   ')
  assert.equal(tr.length, 1)
  tr = appendTranscript(tr, 'caller', 'x'.repeat(5000))
  assert.equal(tr[1].text.length, 1200)
  let many: ReturnType<typeof appendTranscript> = []
  for (let i = 0; i < MAX_TRANSCRIPT_ENTRIES + 10; i++) many = appendTranscript(many, 'caller', `l${i}`)
  assert.equal(many.length, MAX_TRANSCRIPT_ENTRIES)
  assert.equal(many[0].text, 'l10')
  assert.equal(appendTranscript('bad' as unknown, 'bot', 'a').length, 1)
})

test('AI disclosure: always said, custom wording must still say AI (+ recording)', () => {
  const ar = openingLine('ar', { business: 'متجر النور', greeting: null, recording: false })
  assert.match(ar, /متجر النور/)
  assert.match(ar, /الذكاء الاصطناعي/)
  assert.match(openingLine('en', { business: 'Acme', recording: true }), /AI assistant, and this call is recorded/)
  assert.match(openingLine('tr', { business: 'Acme', greeting: 'Nasıl yardımcı olabilirim?', recording: false }), /yapay zekâ.*Nasıl yardımcı/)
  assert.equal(disclosureLine('fr', { business: 'Acme', disclosure: 'Bienvenue chez {business}, je suis une IA.', recording: false }), 'Bienvenue chez Acme, je suis une IA.')
  assert.equal(disclosureLooksValid('Welcome! I am the AI assistant.', false), true)
  assert.equal(disclosureLooksValid('Welcome to Acme!', false), false)
  assert.equal(disclosureLooksValid('Welcome! I am the AI assistant.', true), false)
  assert.equal(disclosureLooksValid('Welcome! I am an AI assistant and calls are recorded.', true), true)
  assert.equal(disclosureLooksValid('أهلاً، معك مساعد ذكاء اصطناعي والمكالمة مسجلة', true), true)
  assert.equal(disclosureLooksValid('Merhaba, yapay zekâ asistanıyla görüşüyorsunuz, görüşme kaydediliyor', true), true)
})

test('phone numbers to E.164', () => {
  assert.equal(toE164('+20 100 123 4567'), '+201001234567')
  assert.equal(toE164('00971-50-123-4567'), '+971501234567')
  assert.equal(toE164('٠٠٩٠٥٥٥١١١٢٢٣٣'), '+905551112233')
  assert.equal(toE164('12'), null)
  assert.equal(toE164('+0123456789'), null)
})

test('languages and voices', () => {
  for (const l of CALL_LANGUAGES) {
    assert.ok(TWILIO_VOICES[l].length > 0, l)
    assert.ok(DEEPGRAM_LANGUAGE[l] && VONAGE_TALK[l] && DIALECT_HINT[l], l)
  }
  assert.equal(twilioVoice('ar-AE', 'Polly.Zayd-Neural').id, 'Polly.Zayd-Neural')
  assert.equal(twilioVoice('ar-AE', 'Polly.Joanna-Neural').id, 'Polly.Hala-Neural') // foreign voice → default
  assert.equal(spokenLang('ar-EG'), 'ar')
  assert.equal(spokenLang('tr-TR'), 'tr')
  assert.equal(isCallLanguage('de-DE'), false)
})

test('number setup validation', () => {
  const ok = parseNumberInput({ provider: 'twilio', phone_number: '+971 4 123 4567', language: 'ar-AE', business_hours: { mon: [{ start: '09:00', end: '17:00' }], xyz: 1 }, handoff_keywords: ['agent', 'a', 'agent'], max_call_minutes: 15, can_book: true }, { partial: false })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.values.phone_number, '+97141234567')
    assert.deepEqual(ok.values.business_hours, { mon: [{ start: '09:00', end: '17:00' }] })
    assert.deepEqual(ok.values.handoff_keywords, ['agent'])
  }
  assert.deepEqual(parseNumberInput({ provider: 'skype', phone_number: '+971500000000' }, { partial: false }), { ok: false, field: 'provider' })
  assert.deepEqual(parseNumberInput({ provider: 'twilio', phone_number: '123' }, { partial: false }), { ok: false, field: 'phone_number' })
  assert.deepEqual(parseNumberInput({ max_call_minutes: 61 }, { partial: true }), { ok: false, field: 'max_call_minutes' })
  assert.deepEqual(parseNumberInput({ disclosure_text: 'Hello from Acme' }, { partial: true }), { ok: false, field: 'disclosure_text', reason: 'ai' })
  assert.deepEqual(parseNumberInput({ disclosure_text: 'Hi, I am an AI.', record_calls: true }, { partial: true }), { ok: false, field: 'disclosure_text', reason: 'recording' })
  assert.equal(parseNumberInput({ disclosure_text: 'Hi, I am an AI.' }, { partial: true }).ok, true)
  assert.deepEqual(parseNumberInput({ followup_template_name: 'Bad Name' }, { partial: true }), { ok: false, field: 'followup_template_name' })
  assert.deepEqual(parseNumberInput({ timezone: 'Mars/Base' }, { partial: true }), { ok: false, field: 'timezone' })
  assert.deepEqual(parseNumberInput({ booking_service_id: 'x' }, { partial: true }), { ok: false, field: 'booking_service_id' })
})

test('speakable replies and prompt', () => {
  assert.equal(speakable('**Sure!** Visit https://x.y/z [KB1] 😀\n- First. Second. Third. Fourth.'), 'Sure! Visit First. Second.')
  assert.equal(speakable('1. Open the app\n2. Tap book.'), 'Open the app Tap book.')
  assert.equal(speakable('أهلاً! كيف أساعدك؟ عندنا عروض. وأيضاً توصيل.'), 'أهلاً! كيف أساعدك؟ عندنا عروض.')
  const p = systemPrompt({ lang: 'ar-EG', timezone: 'Africa/Cairo', business: 'Acme', instructions: 'Deliver in Cairo only.' }, 'KB text', new Date('2026-12-14T08:00:00Z'))
  assert.match(p, /Egyptian Arabic/)
  assert.match(p, /never claim or pretend to be a human/)
  assert.match(p, /Deliver in Cairo only/)
  assert.match(p, /Knowledge base:\nKB text/)
  const h = historyMessages([
    { role: 'bot', text: 'Hi', at: '' }, { role: 'system', text: 'x', at: '' }, { role: 'caller', text: 'Book please', at: '' },
  ], 'Book please')
  assert.deepEqual(h.map(m => m.role), ['assistant', 'user'])
  assert.deepEqual(historyMessages([], 'Hello').map(m => m.content), ['Hello'])
})

test('outcome precedence and tones', () => {
  assert.equal(betterOutcome(null, 'answered'), 'answered')
  assert.equal(betterOutcome('booked', 'answered'), 'booked')
  assert.equal(betterOutcome('answered', 'callback'), 'callback')
  assert.equal(betterOutcome('callback', 'order'), 'order')
  assert.equal(outcomeTone('booked'), 'success')
  assert.equal(outcomeTone('cap_reached'), 'danger')
  assert.equal(outcomeTone(null), 'neutral')
  assert.ok(fallbackSummary([{ role: 'caller', text: 'a'.repeat(500), at: '' }]).endsWith('…'))
})
