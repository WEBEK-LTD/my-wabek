// What a campaign may do while its number is down, greetings without a name,
// callers who hide their number, and the reasons shown for a hand-over.
import test from 'node:test'
import assert from 'node:assert/strict'
import { campaignActions, GIVE_UP_MS, nextTry, sendFailure } from '@/lib/voice-video/video/sending'
import { fillVars, HEADLINE_MAX, personName, renderedOverlay, sanitizeOverlay, SUBLINE_MAX, usesName, videoCaption } from '@/lib/voice-video/video/text'
import { callerNumber, disclosureProblem, handoffCode, spokenNumber } from '@/lib/voice-video/voice/rules'
import { systemPrompt } from '@/lib/voice-video/voice/prompt'

test('buttons of a campaign: a paused one is resumed before anything is sent', () => {
  assert.deepEqual(campaignActions('generating', 0), ['pause', 'cancel'])
  assert.deepEqual(campaignActions('generating', 3), ['send_all', 'pause', 'cancel'])
  assert.deepEqual(campaignActions('paused', 3), ['resume', 'cancel'])
  assert.deepEqual(campaignActions('completed', 3), ['send_all'])
  assert.deepEqual(campaignActions('completed', 0), [])
  assert.deepEqual(campaignActions('cancelled', 3), [])
})

test('a number that is down waits, a refused customer does not', () => {
  assert.deepEqual(sendFailure('instance_not_connected'), { reason: 'disconnected', wait: true })
  assert.deepEqual(sendFailure('no_instance'), { reason: 'no_instance', wait: true })
  assert.equal(sendFailure('outside_window').wait, false)
  assert.equal(sendFailure('opted_out').wait, false)
  assert.deepEqual(sendFailure(null, 'Something new'), { reason: 'Something new', wait: false })
})

test('pauses grow from two minutes to an hour, and end after a day', () => {
  assert.equal(nextTry(0), 120_000)
  assert.equal(nextTry(10 * 60_000), 600_000)
  assert.equal(nextTry(5 * 3600_000), 3600_000)
  assert.equal(nextTry(GIVE_UP_MS), null)
})

test('no name: the greeting closes up, numbers and dots are not names', () => {
  assert.equal(fillVars('Hi {{name}}!', { name: '' }), 'Hi!')
  assert.equal(fillVars('{{name}}, look at this', { name: '' }), 'look at this')
  assert.equal(fillVars('أهلاً يا {{first_name}}، عندنا عرض', { name: null }), 'أهلاً يا، عندنا عرض')
  assert.equal(personName('+20 100 123 4567'), '')
  assert.equal(personName(' . '), '')
  assert.equal(personName(' أحمد '), 'أحمد')
  assert.equal(usesName('Hi {{ first_name }}'), true)
  assert.equal(usesName('{{offer}}', null), false)
  // The WhatsApp text has a polite word instead.
  assert.match(videoCaption('en', { template: 'Hi {{name}}', vars: { name: '' }, link: 'L', aiGenerated: false }), /^Hi there/)
})

test('a filled-in overlay text is not cut at the length of the form', () => {
  const o = sanitizeOverlay({ headline: `{{name}} ${'a'.repeat(200)}`, subline: 'b'.repeat(200), color: 'abc' })
  assert.deepEqual([o.headline.length, o.subline.length, o.color], [HEADLINE_MAX, SUBLINE_MAX, '#AABBCC'])
  assert.equal(renderedOverlay(o, { name: 'Abdelrahman Abdelfattah' }).headline.length, HEADLINE_MAX - '{{name}}'.length + 'Abdelrahman Abdelfattah'.length)
})

test('hidden callers are nobody, whatever the provider calls them', () => {
  for (const x of ['anonymous', 'Restricted', '+266696687', '+7378742833', '', null, undefined, 'unknown']) assert.equal(callerNumber(x), null, String(x))
  assert.equal(callerNumber('+20 100 123 4567'), '+201001234567')
})

test('a number inside a spoken answer', () => {
  assert.equal(spokenNumber('it is 010 1234 5678 thanks'), '01012345678')
  assert.equal(spokenNumber('رقمي ٠١٠١٢٣٤٥٦٧٨'), '01012345678')
  assert.equal(spokenNumber('call me at 5'), '')
})

test('reasons of a hand-over', () => {
  assert.equal(handoffCode('caller_request'), 'caller_request')
  assert.equal(handoffCode('ai_error'), 'ai_trouble')
  assert.equal(handoffCode('forward_busy'), 'no_answer')
  assert.equal(handoffCode('Wants a refund for order 12'), null)
  assert.equal(handoffCode('air conditioning is broken'), null)
})

test('disclosure: "to" in Arabic is not "automatic"', () => {
  assert.equal(disclosureProblem('أهلاً بك في متجرنا، نحولك إلى الموظف', false), 'ai')
  assert.equal(disclosureProblem('معك المساعد الآلي', false), null)
  assert.equal(disclosureProblem('معك المساعد الآلي', true), 'recording')
  assert.equal(disclosureProblem('معك المساعد الآلي والمكالمة مسجلة', true), null)
  assert.equal(disclosureProblem('Merhaba, yapay zekayla konuşuyorsunuz', false), null)
})

test('the bot only promises people when callers may be passed on', () => {
  const base = { lang: 'en-US', timezone: 'UTC', business: 'Acme', instructions: null, transcript: [], utterance: 'hi', tools: [], done: [] }
  const on = systemPrompt({ ...base, phoneKnown: true, canHandOff: true } as never, '')
  const off = systemPrompt({ ...base, phoneKnown: true, canHandOff: false } as never, '')
  assert.match(on, /transfer_to_human/)
  assert.doesNotMatch(off, /transfer_to_human/)
})
