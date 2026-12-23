// Kinds of automatic messages, their texts, template variables and send errors:
//   node scripts/run-ts-tests.mjs tests/official-templates
import test from 'node:test'
import assert from 'node:assert/strict'
import { AREAS, MESSAGE_KINDS, kindsOf, templateOption, templateProblem, type MessageKind } from '../../lib/wa-message-kinds'
import { cleanTemplateText } from '../../lib/whatsapp'
import { lintTemplate, templateVariables } from '../../lib/number-health/template-lint'
import { FAILURE_REASONS } from '../../lib/message-logs/reasons'
import { sendErrorText } from '../../lib/send-error-text'
import card from '../../locales/dashboard/official-templates'
import errors from '../../locales/dashboard/send-errors'

const LANGS = ['en', 'ar', 'fr', 'tr'] as const
const KINDS = Object.keys(MESSAGE_KINDS) as MessageKind[]
const AR = /[؀-ۿ]/

test('every kind belongs to one area, has its own name and no variable twice', () => {
  assert.deepEqual(AREAS.flatMap(a => kindsOf(a)).sort(), [...KINDS].sort())
  for (const a of AREAS) assert.ok(kindsOf(a).length > 0, a)
  for (const k of KINDS) {
    const { area, params, min = 0 } = MESSAGE_KINDS[k]
    assert.ok(k.startsWith(`${area}_`), k)
    assert.equal(new Set(params).size, params.length, k)
    assert.ok(params.length > 0 && min <= params.length, k)
  }
})

test('card: the same texts in four languages, for every kind and variable', () => {
  const need = [...KINDS.flatMap(k => [`k_${k}`, `t_${k}`]), ...new Set(KINDS.flatMap(k => MESSAGE_KINDS[k].params).flatMap(p => [`p_${p}`, `x_${p}`]))]
  for (const lang of LANGS) {
    const d = card[lang] as Record<string, string>
    assert.deepEqual(Object.keys(d).sort(), Object.keys(card.en).sort(), lang)
    for (const key of need) assert.ok(d[key], `${lang}.${key}`)
    for (const [key, v] of Object.entries(d)) {
      // Example amounts, links and numbers have no letters of the language.
      if (lang === 'ar' && !/^x_/.test(key)) assert.ok(AR.test(v), `ar.${key}`)
      if (lang !== 'ar') assert.ok(!AR.test(v), `${lang}.${key}`)
      assert.deepEqual((v.match(/(?<!\{)\{\w+\}/g) || []).sort(), ((card.en as Record<string, string>)[key].match(/(?<!\{)\{\w+\}/g) || []).sort(), `${lang}.${key}`)
    }
  }
})

test('the suggested texts use every variable and pass the template check', () => {
  for (const lang of LANGS) {
    const d = card[lang] as Record<string, string>
    for (const k of KINDS) {
      const { params, category } = MESSAGE_KINDS[k]
      if (category === 'authentication') continue // WhatsApp writes these texts itself
      const body = d[`t_${k}`]
      assert.deepEqual([...templateVariables(body)].sort(), params.map((_, i) => String(i + 1)), `${lang}.${k}`)
      const samples = Object.fromEntries(params.map((p, i) => [String(i + 1), d[`x_${p}`]]))
      assert.deepEqual(lintTemplate({ name: k, language: lang, category: category === 'marketing' ? 'MARKETING' : 'UTILITY', body, samples }), [], `${lang}.${k}`)
    }
  }
})

test('template values: no line breaks, tabs, long gaps or empty values', () => {
  assert.equal(cleanTemplateText('Hello Sara,\nyour order is ready\n\n- pick it up today\nThank you!\nWABEK'), 'Hello Sara, your order is ready - pick it up today - Thank you! WABEK')
  assert.equal(cleanTemplateText('a\r\nb\tc     d    e'), 'a - b c d    e')
  assert.equal(cleanTemplateText('أهلًا،\nطلبك جاهز؟\nنعم'), 'أهلًا، طلبك جاهز؟ نعم')
  assert.equal(cleanTemplateText('https://example.com/a-b_c?x=1&y=2'), 'https://example.com/a-b_c?x=1&y=2')
  for (const empty of ['', '  \n\t', null, undefined]) assert.equal(cleanTemplateText(empty), '-')
  assert.equal(cleanTemplateText(0), '0')
})

test('template values: cut to the limit at a word, never inside a link or an emoji', () => {
  const long = `${'word '.repeat(300)}https://example.com/pay/123`
  const cut = cleanTemplateText(long)
  assert.ok(cut.length <= 1024 && cut.endsWith('word…'), cut.slice(-20))
  const link = cleanTemplateText(`${'x'.repeat(40)} https://example.com/pay/123`, 60)
  assert.equal(link, `${'x'.repeat(40)}…`)
  assert.equal(cleanTemplateText('😀'.repeat(40), 60), `${'😀'.repeat(29)}…`)
  assert.equal(cleanTemplateText('x'.repeat(1024)).length, 1024)
})

const list = (body: string, more: Record<string, unknown>[] = [], category = 'UTILITY') => templateOption({ name: 'n', language: 'en', category, components: [{ type: 'BODY', text: body }, ...more] })

test('approved templates: which one fits which message', () => {
  const kind: MessageKind = 'appointments_rescheduled' // 4 values, at least 3
  const three = list('Hi {{1}}, {{2}} moved to {{3}}.')
  assert.deepEqual(three, { name: 'n', language: 'en', category: 'UTILITY', body: 'Hi {{1}}, {{2}} moved to {{3}}.', variables: ['1', '2', '3'], variableCount: 3, usable: true })
  assert.equal(templateProblem(kind, three), null)
  assert.equal(templateProblem(kind, list('Hi {{1}}, {{2}} moved.')), 'few')
  assert.equal(templateProblem(kind, list('{{1}} {{2}} {{3}} {{4}} {{5}}')), 'many')
  assert.deepEqual(list('Hi {{3}}, {{1}} and {{2}}, {{ 1 }}').variables, ['1', '2', '3'])
  assert.deepEqual(list('Hi {{customer_name}}: {{service}} on {{when}}').variables, ['customer_name', 'service', 'when'])
})

test('approved templates: parts an automatic message has no value for', () => {
  const kind: MessageKind = 'events_ticket'
  const body = 'Hi {{1}}, {{2}} on {{3}}: {{4}}'
  const fits = (more: Record<string, unknown>[]) => templateProblem(kind, list(body, more))
  assert.equal(fits([{ type: 'HEADER', format: 'TEXT', text: 'Your ticket' }, { type: 'FOOTER', text: 'Bye' }]), null)
  assert.equal(fits([{ type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY' }, { type: 'URL', url: 'https://example.com' }, { type: 'PHONE_NUMBER' }] }]), null)
  assert.equal(fits([{ type: 'HEADER', format: 'IMAGE' }]), 'parts')
  assert.equal(fits([{ type: 'HEADER', format: 'TEXT', text: 'For {{1}}' }]), 'parts')
  assert.equal(fits([{ type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://example.com/{{1}}' }] }]), 'parts')
  assert.equal(fits([{ type: 'BUTTONS', buttons: [{ type: 'COPY_CODE' }] }]), 'parts')
  assert.equal(fits([{ type: 'CAROUSEL', cards: [] }]), 'parts')
})

test('approved templates: a code only goes with a code template', () => {
  const code = list('{{1}} is your code.', [{ type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://www.whatsapp.com/otp/code/?code=otp{{1}}' }] }], 'AUTHENTICATION')
  assert.equal(templateProblem('delivery_code', code), null)
  assert.equal(templateProblem('delivery_code', list('Your code is {{1}}.')), 'not_code')
  assert.equal(templateProblem('delivery_failed', code), 'code_only')
})

test('send errors: every reason in four languages, with what to do', () => {
  for (const lang of LANGS) assert.deepEqual(Object.keys(errors[lang] as object).sort(), [...FAILURE_REASONS, 'stale'].sort(), lang)
  for (const v of Object.values(errors.ar)) assert.ok(AR.test(v), v)
})

test('send errors: codes and texts of every sender find their sentence', () => {
  const cases: [unknown, keyof typeof errors.en][] = [
    ['outside_window', 'outside_window'], ['no_template', 'outside_window'], ['131047', 'outside_window'],
    ['no_instance', 'no_instance'], ['no_connected_number', 'no_instance'], ['No connected WhatsApp number', 'no_instance'],
    ['invalid_phone', 'invalid_recipient'], ['no_phone', 'invalid_recipient'], ['Invalid phone number', 'invalid_recipient'],
    ['instance_not_configured', 'disconnected'], ['wa_web_disconnected', 'disconnected'], ['wa_web_unreachable', 'wa_web_unreachable'],
    ['wa_web_rate_limit', 'rate_limit'], ['wa_web_not_on_whatsapp', 'not_on_whatsapp'], ['not_cloud_api', 'unsupported_type'],
    ['opted_out', 'opted_out'], ['Recipient has opted out', 'opted_out'], ['blocked', 'blocked_contact'], ['Recipient is blocked', 'blocked_contact'],
    ['budget_cap', 'budget_cap'], ['Monthly messaging budget reached', 'budget_cap'], ['plan_limit', 'plan_limit'],
    ['Monthly message limit reached for your plan', 'plan_limit'], ['stale', 'stale'],
    ['(#132001) Template name does not exist in the translation', 'template_missing'],
  ]
  for (const [error, key] of cases) for (const lang of LANGS) assert.equal(sendErrorText(error, lang), (errors[lang] as Record<string, string>)[key], `${lang}: ${error}`)
  assert.equal(sendErrorText('something_new', 'en'), `${errors.en.unknown} (something_new)`)
  assert.equal(sendErrorText('Send failed', 'fr'), `${(errors.fr as Record<string, string>).unknown} (Send failed)`)
  assert.equal(sendErrorText(null, 'tr'), (errors.tr as Record<string, string>).unknown)
})
