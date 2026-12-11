import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeBotSettings, aiModeOf, routeChannelInbound, isAutomatedEmail, quotePlain, quoteHeader, splitForChannel,
  DEFAULT_CHANNEL_BOT_SETTINGS, type RoutingInput,
} from '../../lib/channels/bot-routing'
import { channelInstance, channelTargetOf, messageScopeColumn, CHANNEL_AGENT_ACTIONS } from '../../lib/channels/bot-target'
import { parseInboundEmail, postmarkFiles } from '../../lib/channels/core'

const NUM = '11111111-2222-4333-8444-555555555555'
const on = (patch: Record<string, unknown>) => normalizeBotSettings({ config_instance_id: NUM, ...patch })
const input = (p: Partial<RoutingInput> = {}): RoutingInput => ({
  channel: 'instagram', settings: on({ chatbot: true, ai_reply: true }), omnichannel: true, echo: false, optKeyword: null,
  contactOptedOut: false, automatedEmail: false, metaStandardWindow: true, ...p,
})

test('settings: default off, only exact true, uuid checked', () => {
  assert.deepEqual(normalizeBotSettings(null), DEFAULT_CHANNEL_BOT_SETTINGS)
  assert.deepEqual(normalizeBotSettings('x'), DEFAULT_CHANNEL_BOT_SETTINGS)
  const s = normalizeBotSettings({ chatbot: 'true', ai_reply: true, ai_agent: 1, config_instance_id: 'nope', extra: true })
  assert.equal(s.chatbot, false); assert.equal(s.ai_reply, true); assert.equal(s.ai_agent, false); assert.equal(s.config_instance_id, null)
  assert.equal((s as unknown as Record<string, unknown>).extra, undefined)
  assert.equal(normalizeBotSettings({ config_instance_id: NUM.toUpperCase() }).config_instance_id, NUM)
})

test('ai mode needs a WhatsApp number and maps reply / agent toggles', () => {
  assert.equal(aiModeOf({ ai_reply: true, ai_agent: true, config_instance_id: null }), 'off')
  assert.equal(aiModeOf({ ai_reply: true, ai_agent: true, config_instance_id: NUM }), 'default')
  assert.equal(aiModeOf({ ai_reply: false, ai_agent: true, config_instance_id: NUM }), 'only')
  assert.equal(aiModeOf({ ai_reply: true, ai_agent: false, config_instance_id: NUM }), 'skip')
  assert.equal(aiModeOf({ ai_reply: false, ai_agent: false, config_instance_id: NUM }), 'off')
})

test('routing: default settings change nothing', () => {
  const d = routeChannelInbound(input({ settings: normalizeBotSettings({}) }))
  assert.deepEqual(d, { optKeyword: false, automation: false, aiInsights: false, chatbot: false, ai: 'off', skipped: 'off' })
})

test('routing: echo and plan stop everything, observers included', () => {
  assert.equal(routeChannelInbound(input({ echo: true, settings: on({ automation: true, chatbot: true }) })).automation, false)
  const p = routeChannelInbound(input({ omnichannel: false, settings: on({ automation: true, chatbot: true }) }))
  assert.equal(p.skipped, 'plan'); assert.equal(p.automation, false); assert.equal(p.chatbot, false)
})

test('routing: full pipeline order on an open thread', () => {
  const d = routeChannelInbound(input({ settings: on({ automation: true, ai_insights: true, chatbot: true, ai_reply: true, ai_agent: true }) }))
  assert.deepEqual(d, { optKeyword: false, automation: true, aiInsights: true, chatbot: true, ai: 'default', skipped: null })
})

test('routing: observers only — no reply bot, but automation runs', () => {
  const d = routeChannelInbound(input({ settings: on({ automation: true }) }))
  assert.equal(d.skipped, 'off'); assert.equal(d.automation, true); assert.equal(d.chatbot, false)
})

test('routing: opt-out keyword first', () => {
  // A reply bot runs on this channel → the keyword is handled, nothing answers.
  const d = routeChannelInbound(input({ optKeyword: 'opt_out', settings: on({ chatbot: true, automation: true }) }))
  assert.equal(d.optKeyword, true); assert.equal(d.skipped, 'opt_keyword'); assert.equal(d.chatbot, false); assert.equal(d.automation, true)
  // No reply bot on Instagram → STOP is just a message (existing behaviour).
  assert.equal(routeChannelInbound(input({ optKeyword: 'opt_out', settings: on({ automation: true }) })).optKeyword, false)
  // SMS: keyword handled by SMS compliance; bots stay quiet.
  const sms = routeChannelInbound(input({ channel: 'sms', optKeyword: 'opt_in', settings: on({ chatbot: true }) }))
  assert.equal(sms.skipped, 'opt_keyword'); assert.equal(sms.chatbot, false)
})

test('routing: opted-out contacts, automated email and the Meta window', () => {
  assert.equal(routeChannelInbound(input({ contactOptedOut: true })).skipped, 'opted_out')
  assert.equal(routeChannelInbound(input({ channel: 'email', automatedEmail: true })).skipped, 'automated_email')
  assert.equal(routeChannelInbound(input({ channel: 'email', automatedEmail: false })).skipped, null)
  assert.equal(routeChannelInbound(input({ channel: 'messenger', metaStandardWindow: false })).skipped, 'window')
  // Telegram / SMS have no window.
  assert.equal(routeChannelInbound(input({ channel: 'telegram', metaStandardWindow: false })).skipped, null)
})

test('routing: AI without a number is off but the chatbot still runs', () => {
  const d = routeChannelInbound(input({ settings: normalizeBotSettings({ chatbot: true, ai_reply: true }) }))
  assert.equal(d.chatbot, true); assert.equal(d.ai, 'off'); assert.equal(d.skipped, null)
  const only = routeChannelInbound(input({ settings: normalizeBotSettings({ ai_agent: true }) }))
  assert.equal(only.skipped, 'off')
})

test('automated email detection (RFC 3834 + no-reply senders)', () => {
  assert.equal(isAutomatedEmail({ sender: 'sara@x.com' }), false)
  assert.equal(isAutomatedEmail({ sender: 'sara@x.com', autoSubmitted: 'no' }), false)
  assert.equal(isAutomatedEmail({ sender: 'sara@x.com', autoSubmitted: 'auto-replied' }), true)
  assert.equal(isAutomatedEmail({ sender: 'sara@x.com', precedence: 'bulk' }), true)
  assert.equal(isAutomatedEmail({ sender: 'sara@x.com', listId: '<news.x.com>' }), true)
  assert.equal(isAutomatedEmail({ sender: 'no-reply@x.com' }), true)
  assert.equal(isAutomatedEmail({ sender: 'noreply+abc@x.com' }), true)
  assert.equal(isAutomatedEmail({ sender: 'MAILER-DAEMON@x.com' }), true)
  assert.equal(isAutomatedEmail({ sender: 'noreplyfan@x.com' }), false)
})

test('inbound email parser flags auto-replies from each provider', () => {
  const pm = parseInboundEmail('postmark', { FromFull: { Email: 'a@b.co' }, To: 'in@shop.co', Subject: 'Out of office', TextBody: 'Away', Headers: [{ Name: 'Auto-Submitted', Value: 'auto-replied' }] })
  assert.equal(pm?.automated, true)
  const sg = parseInboundEmail('sendgrid', { from: 'a@b.co', to: 'in@shop.co', subject: 'Hi', text: 'Hello', headers: 'Message-ID: <1@b.co>\r\nPrecedence: bulk\r\n' })
  assert.equal(sg?.automated, true)
  const mg = parseInboundEmail('mailgun', { from: 'a@b.co', recipient: 'in@shop.co', subject: 'Hi', 'stripped-text': 'Hello', 'message-headers': JSON.stringify([['X-Autoreply', 'yes']]) })
  assert.equal(mg?.automated, true)
  const human = parseInboundEmail('mailgun', { from: 'a@b.co', recipient: 'in@shop.co', subject: 'Hi', 'stripped-text': 'Hello' })
  assert.equal(human?.automated, false)
})

test('postmark attachments are decoded within the size cap', () => {
  const files = postmarkFiles({ Attachments: [
    { Name: 'a.pdf', ContentType: 'application/pdf', Content: Buffer.from('%PDF-1.4 x').toString('base64') },
    { Name: 'big.pdf', ContentType: 'application/pdf', Content: 'A'.repeat(200), ContentLength: 150 },
    { Name: 'logo.png', ContentType: 'image/png', Content: 'iVBO', ContentID: 'logo@x' },
  ] }, 100)
  assert.equal(files.length, 3)
  assert.equal(files[0].data.toString(), '%PDF-1.4 x'); assert.equal(files[0].size, 10)
  assert.equal(files[1].data.length, 0); assert.equal(files[1].size, 150)
  assert.equal(files[2].inline, true)
})

test('email quote', () => {
  assert.equal(quotePlain('Hello\n\nThanks', 'On X, Y wrote:'), 'On X, Y wrote:\n> Hello\n>\n> Thanks')
  assert.equal(quotePlain('  ', 'h'), '')
  assert.equal(quoteHeader({ at: '2026-12-11T10:42:00Z', name: 'Sara "S"', email: 'sara@x.com' }), 'On 2026-12-11 10:42 UTC, Sara S <sara@x.com> wrote:')
  assert.equal(quoteHeader({ at: null }), 'On an earlier date, you wrote:')
})

test('split for channel limits', () => {
  assert.deepEqual(splitForChannel('short', 1000), ['short'])
  assert.deepEqual(splitForChannel('', 1000), [])
  const para = `${'a'.repeat(600)}\n\n${'b'.repeat(600)}`
  assert.deepEqual(splitForChannel(para, 1000), ['a'.repeat(600), 'b'.repeat(600)])
  const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ')
  const parts = splitForChannel(words, 500)
  assert.ok(parts.length <= 3)
  assert.ok(parts.every(p => p.length <= 500))
  assert.ok(parts[parts.length - 1].endsWith('…'))
  // One part only (email): cut with an ellipsis.
  const one = splitForChannel('x'.repeat(30), 10, 1)
  assert.deepEqual(one, ['x'.repeat(9) + '…'])
})

test('channel instance round trip and message scope', () => {
  const target = { channel: 'telegram' as const, accountId: 'acc', conversationId: 'conv', configInstanceId: NUM }
  const inst = channelInstance('owner', target)
  assert.equal(inst.id, 'acc'); assert.equal(inst.user_id, 'owner')
  assert.deepEqual(channelTargetOf(inst), target)
  assert.equal(channelTargetOf({ id: 'x', instance_type: 'cloud_api' }), null)
  assert.equal(channelTargetOf(null), null)
  assert.equal(messageScopeColumn(inst), 'channel_account_id')
  assert.equal(messageScopeColumn({ instance_type: 'wa_web' }), 'instance_id')
  assert.deepEqual([...CHANNEL_AGENT_ACTIONS].sort(), ['advance_deal', 'create_deal', 'set_field'])
})
