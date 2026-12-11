// Screenshot mocks for the Channels page and the unified inbox (page.route only).
// Every value is obviously sample data; nothing here is used by the app.
const ago = min => new Date(Date.now() - min * 60000).toISOString()
const ACC = {
  ig: { id: '0a000000-0000-4000-8000-000000000001', channel: 'instagram', provider: 'meta', name: '@sample.store', external_id: '17841400000000001', status: 'active', last_error: null, last_inbound_at: ago(12), created_at: ago(60 * 24 * 20), config: { page_id: '100000000000001', page_name: 'Sample Store', username: 'sample.store' }, webhook_url: null },
  fb: { id: '0a000000-0000-4000-8000-000000000002', channel: 'messenger', provider: 'meta', name: 'Sample Store', external_id: '100000000000001', status: 'active', last_error: null, last_inbound_at: ago(95), created_at: ago(60 * 24 * 20), config: { page_id: '100000000000001', page_name: 'Sample Store' }, webhook_url: null },
  tg: { id: '0a000000-0000-4000-8000-000000000003', channel: 'telegram', provider: 'telegram', name: 'Sample Support', external_id: '7000000001', status: 'active', last_error: null, last_inbound_at: ago(240), created_at: ago(60 * 24 * 9), config: { username: 'sample_support_bot' }, webhook_url: null },
  sms: { id: '0a000000-0000-4000-8000-000000000004', channel: 'sms', provider: 'twilio', name: '+1 202 555 0143', external_id: '12025550143', status: 'error', last_error: 'Authenticate (401)', last_inbound_at: ago(60 * 30), created_at: ago(60 * 24 * 5), config: { account_sid: 'AC00000000000000000000000000000000', from: '+12025550143' }, webhook_url: 'https://waabek.com/api/channels/webhooks/sms/0000000000000000000000000000000000000000sample00' },
  em: { id: '0a000000-0000-4000-8000-000000000005', channel: 'email', provider: 'email', name: 'support@example.com', external_id: 'support@example.com', status: 'active', last_error: null, last_inbound_at: ago(33), created_at: ago(60 * 24 * 3), config: { inbound_provider: 'mailgun', sending: { provider: 'smtp', from_email: 'support@example.com' } }, webhook_url: 'https://waabek.com/api/channels/webhooks/email/0000000000000000000000000000000000000000sample00' },
}
const brief = a => ({ id: a.id, channel: a.channel, name: a.name, status: a.status })

const contact = (id, name, phone, extra = {}) => ({ id, name, phone, tags: [], ...extra })
const C = {
  lina: contact('0c000000-0000-4000-8000-000000000001', 'Lina K.', 'x-ig-bhcdefg-abcd', { email: 'lina@example.com' }),
  omar: contact('0c000000-0000-4000-8000-000000000002', 'Omar S.', '966500000000'),
  deniz: contact('0c000000-0000-4000-8000-000000000003', 'Deniz Y.', 'x-tg-hjabc-bcde'),
  claire: contact('0c000000-0000-4000-8000-000000000004', 'Claire M.', 'x-em-z-cdef', { email: 'claire@example.com' }),
  sms: contact('0c000000-0000-4000-8000-000000000005', null, '12025550188'),
  yusuf: contact('0c000000-0000-4000-8000-000000000006', 'Yusuf A.', 'x-fb-bcdj-defg'),
}
const conv = (n, c, channel, acc, last, extra = {}) => ({
  id: `0d000000-0000-4000-8000-00000000000${n}`, owner_id: 'u', contact_id: c.id, instance_id: channel === 'whatsapp' ? '0e000000-0000-4000-8000-000000000001' : null,
  channel, channel_account_id: acc ? acc.id : null, status: 'open', priority: 'normal', tags: [], notes: null, assigned_to: null,
  last_message_at: last.created_at, contacts: c, assigned_user: null, last_message: last,
  whatsapp_instances: channel === 'whatsapp' ? { id: '0e000000-0000-4000-8000-000000000001', phone_number: '15550100000', display_name: 'Sample Store', instance_type: 'cloud_api' } : null,
  ...(acc ? { channel_account: brief(acc) } : {}), ...extra,
})
const m = (content, direction, min, extra = {}) => ({ content, direction, created_at: ago(min), type: 'text', ...extra })

const CONVS = [
  conv(1, C.lina, 'instagram', ACC.ig, m('Do you ship to Riyadh? 📦', 'inbound', 12), { unread: 2, channel_identity: { display_name: 'Lina K.', username: 'lina.k', external_id: '6100000000000001' } }),
  conv(2, C.omar, 'whatsapp', null, m('Thanks, received!', 'inbound', 25), { unread: 1 }),
  conv(3, C.claire, 'email', ACC.em, m('Re: Invoice #1042 — could you resend it as PDF?', 'inbound', 33), { status: 'pending', channel_identity: { display_name: 'Claire M.', username: null, external_id: 'claire@example.com' } }),
  conv(4, C.yusuf, 'messenger', ACC.fb, m('Is the blue one still in stock?', 'inbound', 95), { channel_identity: { display_name: 'Yusuf A.', username: null, external_id: '7100000000000001' } }),
  conv(5, C.deniz, 'telegram', ACC.tg, m('Siparişim ne zaman gelir?', 'inbound', 240), { channel_identity: { display_name: 'Deniz Y.', username: 'deniz_y', external_id: '500000001' } }),
  conv(6, C.sms, 'sms', ACC.sms, m('Your order has shipped. Tracking: SAMPLE123', 'outbound', 60 * 30), { channel_identity: { display_name: null, username: null, external_id: '12025550188' } }),
]

const THREAD = [
  m('Hi! I saw the linen shirt in your story 😍', 'inbound', 70, { id: 'm1', status: 'delivered' }),
  m('Hello Lina! Yes, it comes in white, sand and olive. Which size do you wear?', 'outbound', 64, { id: 'm2', status: 'read', meta: { source: 'live_chat' } }),
  m('Medium in sand please', 'inbound', 30, { id: 'm3', status: 'delivered' }),
  m('Do you ship to Riyadh? 📦', 'inbound', 12, { id: 'm4', status: 'delivered' }),
].map(x => ({ ...x, contact_id: C.lina.id, instance_id: null, channel: 'instagram', channel_account_id: ACC.ig.id }))

export const channelsMocks = {
  '/api/channels/accounts': { accounts: Object.values(ACC), usage: { used: 5, max: -1 }, platform: { meta: true, meta_webhook_url: 'https://waabek.com/api/channels/webhooks/meta', meta_redirect_uri: 'https://waabek.com/api/channels/meta/callback' } },
}
export const channelsEmptyMocks = {
  '/api/channels/accounts': { accounts: [], usage: { used: 0, max: 5 }, platform: { meta: true } },
}
export const chatMocks = {
  '/api/inbox': { conversations: CONVS, total: CONVS.length, page: 1, has_more: false },
  '/api/inbox/inboxes': { inboxes: [{ id: '0e000000-0000-4000-8000-000000000001', name: 'Sample Store', phone_number: '15550100000', instance_type: 'cloud_api', unread: 1 }], can_see_all: true, last_inbox_id: null, total_unread: 3 },
  '/api/inbox/updates': { messages: [], cursor: new Date().toISOString(), statuses: [] },
  '/api/channels/inbox': { enabled: true, accounts: Object.values(ACC).map(brief) },
  '/api/whatsapp/messages': { messages: THREAD, total: THREAD.length, page: 1, has_more: false },
  [`/api/contacts/${C.lina.id}`]: { contact: { ...C.lina, created_at: ago(60 * 24 * 40), opted_out: false, is_blocked: false } },
  '/api/channels/identities': {
    identities: [
      { channel: 'instagram', channel_account_id: ACC.ig.id, account_name: '@sample.store', external_id: '6100000000000001', display_name: 'Lina K.', username: 'lina.k', last_seen_at: ago(12) },
      { channel: 'email', channel_account_id: ACC.em.id, account_name: 'support@example.com', external_id: 'lina@example.com', display_name: 'Lina K.', username: null, last_seen_at: ago(60 * 24 * 6) },
    ],
    can_start: [],
  },
  '/api/team': { members: [], owner: { id: 'u', name: 'Sample Owner' } },
  '/api/quick-replies': { replies: [] },
}
