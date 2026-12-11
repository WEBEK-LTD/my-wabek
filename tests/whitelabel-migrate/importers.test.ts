import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseVcards } from '../../lib/integrations/importers/vcard'
import { parseWhatsAppChat, chatToNotes, phoneFromParticipant, localToUtc, NOTE_MAX_CHARS } from '../../lib/integrations/importers/whatsapp-chat'
import { fetchRestPage } from '../../lib/integrations/importers/rest'
import { bitrixWebhookBase, kommoOrigin, salesforceOrigin, zohoApiOrigin } from '../../lib/integrations/importers/hosts'
import { guessMapping, toCandidates } from '../../lib/integrations/import'
import type { HttpClient, HttpRequest } from '../../lib/integrations/types'

// ── vCard ────────────────────────────────────────────────────────────────────
test('vcard: 3.0 and 4.0 cards, folding, escapes, mobile first, categories', () => {
  const vcf = [
    'BEGIN:VCARD', 'VERSION:3.0', 'N:Haddad;Lina;;;', 'FN:Lina Haddad', 'ORG:Acme\\, Inc.;Sales',
    'TEL;TYPE=WORK:+966 11 000 0000', 'TEL;TYPE=CELL:+966 50 123 4567', 'EMAIL;TYPE=INTERNET:Lina@Example.com',
    'CATEGORIES:VIP,myContacts', 'END:VCARD',
    'BEGIN:VCARD', 'VERSION:4.0', 'FN:Omar', 'TEL;VALUE=uri;TYPE=cell:tel:+20-100-200-3000', 'NOTE:long line that is', ' folded', 'END:VCARD',
  ].join('\r\n')
  const { rows, truncated } = parseVcards(vcf)
  assert.equal(truncated, false)
  assert.equal(rows.length, 2)
  assert.equal(rows[0]['First name'], 'Lina')
  assert.equal(rows[0]['Last name'], 'Haddad')
  assert.equal(rows[0].Phone, '+966 50 123 4567')
  assert.equal(rows[0]['Phone 2'], '+966 11 000 0000')
  assert.equal(rows[0].Email, 'lina@example.com')
  assert.equal(rows[0].Company, 'Acme, Inc.')
  assert.equal(rows[0].Tags, 'VIP')
  assert.equal(rows[1]['Full name'], 'Omar')
  assert.equal(rows[1].Phone, '+20-100-200-3000')
})

test('vcard: 2.1 quoted-printable UTF-8 (Arabic names from old phones)', () => {
  const vcf = 'BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:;=D8=B3=D8=A7=D8=B1=D8=A9;;;\nTEL;CELL:0501234567\nEND:VCARD\n'
  const { rows } = parseVcards(vcf)
  assert.equal(rows[0]['First name'], 'سارة')
  // Local number + default country code → normalized by the wizard
  const c = toCandidates(rows, guessMapping(Object.keys(rows[0])), { defaultCc: '966' })
  assert.equal(c[0].phone, '966501234567')
  assert.equal(c[0].name, 'سارة')
})

// ── Header guessing for other CRMs' exports ───────────────────────────────────
test('guessMapping: Google Contacts CSV skips label columns', () => {
  const m = guessMapping(['First Name', 'Last Name', 'Phone 1 - Label', 'Phone 1 - Value', 'E-mail 1 - Label', 'E-mail 1 - Value', 'Organization Name', 'Labels'])
  assert.equal(m['Phone 1 - Label'], 'ignore')
  assert.equal(m['Phone 1 - Value'], 'phone')
  assert.equal(m['E-mail 1 - Label'], 'ignore')
  assert.equal(m['E-mail 1 - Value'], 'email')
  assert.equal(m['Organization Name'], 'company')
  assert.equal(m.Labels, 'tags')
})
test('guessMapping: Pipedrive, Salesforce and Kommo exports', () => {
  const p = guessMapping(['Person - Name', 'Person - Phone', 'Person - Email', 'Person - Organization'])
  assert.deepEqual(p, { 'Person - Name': 'name', 'Person - Phone': 'phone', 'Person - Email': 'email', 'Person - Organization': 'company' })
  const s = guessMapping(['First Name', 'Last Name', 'Mobile Phone', 'Email', 'Account Name'])
  assert.equal(s['Mobile Phone'], 'phone')
  assert.equal(s['Account Name'], 'company')
  const k = guessMapping(['Name', 'Work phone', 'Work email'])
  assert.equal(k['Work phone'], 'phone')
  assert.equal(k['Work email'], 'email')
})

// ── WhatsApp chat export ─────────────────────────────────────────────────────
const ANDROID = [
  '12/03/2024, 09:15 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them.',
  '12/03/2024, 09:15 - Lina Haddad: Hello, is the blue model available?',
  '12/03/2024, 09:17 - My Shop: Yes, in size M and L.',
  'Do you want delivery?',
  '13/03/2024, 18:02 - Lina Haddad: <Media omitted>',
  '25/03/2024, 7:05 pm - Lina Haddad: Thanks!',
].join('\n')

test('whatsapp: Android export, continuation lines, system lines, 12h clock', () => {
  const c = parseWhatsAppChat(ANDROID)
  assert.equal(c.order, 'dmy')
  assert.equal(c.messages.length, 4)
  assert.equal(c.skipped, 1)
  assert.equal(c.messages[1].text, 'Yes, in size M and L.\nDo you want delivery?')
  assert.equal(c.messages[0].at, '2024-03-12T09:15:00')
  assert.equal(c.messages[3].at, '2024-03-25T19:05:00')
  assert.deepEqual(c.participants.map(p => p.name), ['Lina Haddad', 'My Shop'])
})

test('whatsapp: iPhone export with direction marks and seconds; US date order', () => {
  const ios = '‎[3/14/24, 9:05:33 AM] +1 (415) 555-0100: Hi\n[3/14/24, 12:00:01 PM] Store: Hello\n[3/15/24, 12:30:00 AM] +1 (415) 555-0100: ‎image omitted'
  const c = parseWhatsAppChat(ios)
  assert.equal(c.order, 'mdy')
  assert.equal(c.messages[0].at, '2024-03-14T09:05:33')
  assert.equal(c.messages[1].at, '2024-03-14T12:00:01')
  assert.equal(c.messages[2].at, '2024-03-15T00:30:00')
  assert.equal(phoneFromParticipant('+1 (415) 555-0100'), '14155550100')
  assert.equal(phoneFromParticipant('Store'), '')
})

test('whatsapp: Arabic export (Arabic-Indic digits, ص / م)', () => {
  const ar = '١٢/٠٣/٢٠٢٤، ٩:١٥ م - سارة: مرحبا\n١٢/٠٣/٢٠٢٤، ١١:٠٠ ص - المتجر: أهلاً'
  const c = parseWhatsAppChat(ar.replace(/،/g, ','))
  assert.equal(c.messages.length, 2)
  assert.equal(c.messages[0].at, '2024-03-12T21:15:00')
  assert.equal(c.messages[1].at, '2024-03-12T11:00:00')
})

test('whatsapp: notes per day, UTC conversion, long days split', () => {
  const c = parseWhatsAppChat(ANDROID)
  const notes = chatToNotes(c.messages, { offsetMin: 180, heading: d => `Chat ${d}` })
  assert.equal(notes.length, 3)
  assert.ok(notes[0].body.startsWith('Chat 2024-03-12\n[09:15] Lina Haddad: Hello'))
  assert.equal(notes[0].at, '2024-03-12T06:15:00.000Z')
  assert.equal(localToUtc('2024-03-12T01:00:00', 180), '2024-03-11T22:00:00.000Z')
  const many = Array.from({ length: 200 }, (_, i) => ({ at: `2024-05-01T10:${String(i % 60).padStart(2, '0')}:00`, author: 'A', text: 'x'.repeat(100) }))
  const split = chatToNotes(many, { offsetMin: 0, heading: d => d })
  assert.ok(split.length > 1)
  assert.ok(split.every(n => n.body.length <= NOTE_MAX_CHARS))
})

// ── Hosts (SSRF guard) ───────────────────────────────────────────────────────
test('hosts: only the vendors’ own domains', () => {
  assert.equal(salesforceOrigin('https://acme.my.salesforce.com/'), 'https://acme.my.salesforce.com')
  assert.throws(() => salesforceOrigin('https://evil.com'))
  assert.throws(() => salesforceOrigin('http://acme.my.salesforce.com'))
  assert.throws(() => salesforceOrigin('https://user:pw@acme.my.salesforce.com'))
  assert.equal(bitrixWebhookBase('https://acme.bitrix24.com/rest/1/abc123/profile.json'), 'https://acme.bitrix24.com/rest/1/abc123/')
  assert.throws(() => bitrixWebhookBase('https://169.254.169.254/rest/1/x/'))
  assert.equal(kommoOrigin('acme'), 'https://acme.kommo.com')
  assert.equal(kommoOrigin('acme.amocrm.ru'), 'https://acme.amocrm.ru')
  assert.throws(() => kommoOrigin('acme.kommo.com.evil.io'))
  assert.equal(zohoApiOrigin('eu'), 'https://www.zohoapis.eu')
  assert.throws(() => zohoApiOrigin('xx'))
})

// ── REST sources (mocked HTTP) ───────────────────────────────────────────────
function mockHttp(handler: (r: HttpRequest) => { status?: number; data: unknown }): { http: HttpClient; calls: HttpRequest[] } {
  const calls: HttpRequest[] = []
  const http = (async (r: HttpRequest) => {
    calls.push(r)
    const { status = 200, data } = handler(r)
    return { status, ok: status >= 200 && status < 300, headers: {}, data, text: JSON.stringify(data ?? '') }
  }) as HttpClient
  return { http, calls }
}

test('pipedrive: persons, primary phone first, pagination cursor', async () => {
  const { http, calls } = mockHttp(() => ({
    data: {
      data: [{ name: 'Lina Haddad', first_name: 'Lina', last_name: 'Haddad', phone: [{ value: '011', primary: false }, { value: '+966501234567', primary: true }], email: [{ value: 'L@x.com', primary: true }], org_name: 'Acme' }],
      additional_data: { pagination: { more_items_in_collection: true, next_start: 500 } },
    },
  }))
  const page = await fetchRestPage('pipedrive', http, { token: 't0k' }, null)
  assert.equal(page.rows[0].Phone, '+966501234567')
  assert.equal(page.rows[0]['Phone 2'], '011')
  assert.equal(page.rows[0].Email, 'l@x.com')
  assert.equal(page.rows[0].Company, 'Acme')
  assert.equal(page.next, '500')
  assert.equal(calls[0].headers?.['x-api-token'], 't0k')
  assert.equal(calls[0].query?.start, 0)
  await assert.rejects(fetchRestPage('pipedrive', http, {}, null), /token required/)
})

test('salesforce: SOQL then nextRecordsUrl on the same instance only', async () => {
  const { http, calls } = mockHttp(r => r.url.includes('/query/01g')
    ? { data: { totalSize: 3, done: true, records: [{ FirstName: 'B', LastName: 'C', MobilePhone: '+2010', Account: { Name: 'Org' } }] } }
    : { data: { totalSize: 3, done: false, nextRecordsUrl: '/services/data/v60.0/query/01gXX-2000', records: [{ Name: 'Only Name', Phone: '+971500000000', Email: 'a@b.co' }] } })
  const p1 = await fetchRestPage('salesforce', http, { token: 'x', instance_url: 'https://acme.my.salesforce.com' }, null)
  assert.equal(p1.rows[0]['Full name'], 'Only Name')
  assert.equal(p1.next, '/services/data/v60.0/query/01gXX-2000')
  assert.equal(p1.total, 3)
  assert.equal(calls[0].headers?.Authorization, 'Bearer x')
  assert.match(String(calls[0].query?.q), /FROM Contact/)
  const p2 = await fetchRestPage('salesforce', http, { token: 'x', instance_url: 'https://acme.my.salesforce.com' }, p1.next)
  assert.equal(calls[1].url, 'https://acme.my.salesforce.com/services/data/v60.0/query/01gXX-2000')
  assert.equal(p2.rows[0].Company, 'Org')
  assert.equal(p2.next, null)
  // A cursor pointing elsewhere is ignored (starts over with the SOQL query).
  await fetchRestPage('salesforce', http, { token: 'x', instance_url: 'https://acme.my.salesforce.com' }, 'https://evil.com/x')
  assert.ok(calls[2].url.endsWith('/services/data/v60.0/query'))
})

test('bitrix24: crm.contact.list with start offset; auth errors', async () => {
  let n = 0
  const { http, calls } = mockHttp(() => (++n === 1 ? { data: { result: [{ NAME: 'Ali', LAST_NAME: 'K', PHONE: [{ VALUE: '+905321112233' }], EMAIL: [{ VALUE: 'ali@k.tr' }] }], next: 50, total: 51 } } : { data: { result: [{ NAME: 'Zed' }], total: 51 } }))
  const page = await fetchRestPage('bitrix24', http, { webhook_url: 'https://acme.bitrix24.com/rest/7/secret/' }, null)
  assert.equal(page.rows.length, 2)
  assert.equal(page.rows[0].Phone, '+905321112233')
  assert.equal(page.next, null)
  assert.equal(calls[0].url, 'https://acme.bitrix24.com/rest/7/secret/crm.contact.list.json')
  assert.equal((calls[1].json as { start: number }).start, 50)
  const bad = mockHttp(() => ({ status: 401, data: { error: 'INVALID_CREDENTIALS' } }))
  await assert.rejects(fetchRestPage('bitrix24', bad.http, { webhook_url: 'https://acme.bitrix24.com/rest/7/secret/' }, null), /rejected/)
})

test('kommo: custom fields, tags, 204 = no more pages', async () => {
  let n = 0
  const { http } = mockHttp(() => (++n === 1
    ? { data: { _embedded: { contacts: [{ name: 'Mia', custom_fields_values: [{ field_code: 'PHONE', values: [{ value: '+79001234567' }] }, { field_code: 'EMAIL', values: [{ value: 'mia@x.ru' }] }], _embedded: { tags: [{ name: 'lead' }] } }] }, _links: { next: { href: 'x' } } } }
    : { status: 204, data: null }))
  const page = await fetchRestPage('kommo', http, { token: 't', account: 'acme.amocrm.ru' }, null)
  assert.equal(page.rows.length, 1)
  assert.equal(page.rows[0].Phone, '+79001234567')
  assert.equal(page.rows[0].Tags, 'lead')
  assert.equal(page.next, null)
})

test('zoho bigin: data centre host, Zoho-oauthtoken header, more_records', async () => {
  const { http, calls } = mockHttp(() => ({ data: { data: [{ First_Name: 'Sam', Last_Name: 'R', Mobile: '+971500000001', Account_Name: { name: 'Co', id: '1' }, Tag: [{ name: 'vip' }] }], info: { more_records: false } } }))
  const page = await fetchRestPage('zoho_bigin', http, { token: 'z', dc: 'sa' }, null)
  assert.ok(calls[0].url.startsWith('https://www.zohoapis.sa/bigin/v2/Contacts'))
  assert.equal(calls[0].headers?.Authorization, 'Zoho-oauthtoken z')
  assert.equal(page.rows[0].Company, 'Co')
  assert.equal(page.rows[0].Tags, 'vip')
  assert.equal(page.next, null)
})
