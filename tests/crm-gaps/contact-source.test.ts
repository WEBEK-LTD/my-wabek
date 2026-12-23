// Where a contact came from: written once, by the first message, and shown in words.
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { sourceDetailText } from '../../lib/crm/source-detail'
import { isPreviewCrawler } from '../../lib/crm-qw/share-card'

const label = (kind: string, code: string) => (['booking', 'chat_widget'].includes(code) ? `<${kind}:${code}>` : null)

test('source details are words, not keys', () => {
  assert.equal(sourceDetailText({ form: 'booking' }, label), '<form:booking>')
  assert.equal(sourceDetailText({ form: 'Summer offer', landing_page_id: 'x', slug: 'summer', utm: {} }, label), 'Summer offer')
  assert.equal(sourceDetailText({ form: 'Contact us', form_id: 'x', channel: 'lead_form', utm_source: 'google' }, label), 'Contact us · google')
  assert.equal(sourceDetailText({ store: 'woocommerce', order: '1001' }, label), 'WooCommerce · #1001')
  assert.equal(sourceDetailText({ instance_id: 'x' }, label), null)
  assert.equal(sourceDetailText({ our_event: 'Fair' }, label), 'our event: Fair')
  assert.equal(sourceDetailText(null, label), null)
})

test('the Pinterest app is a person, its bot is not', () => {
  assert.equal(isPreviewCrawler('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 [Pinterest/iOS]'), false)
  assert.equal(isPreviewCrawler('Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)'), true)
  assert.equal(isPreviewCrawler('Pinterest/0.2 (+http://www.pinterest.com/)'), true)
})

describe('recordInboundSource', () => {
  const tables: Record<string, Row[]> = {}
  let db: FakeDb, record: (p: Row) => Promise<void>
  const U = '11111111-1111-4111-8111-111111111111', I = '22222222-2222-4222-8222-222222222222'
  before(async () => {
    db = await startFakeDb(tables)
    process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
    const client = createClient(db.url, 'service-role-test')
    const { recordInboundSource } = await import('../../lib/crm-qw/attribution')
    record = p => recordInboundSource(client as never, { userId: U, instanceId: I, waMessageId: null, text: null, ...p } as never)
  })
  after(() => db.close())
  const contact = (id: string, source: string | null = null) => { Object.assign(tables, { contacts: [{ id, user_id: U, source, source_detail: null }], crm_ads: [], crm_attributions: [], crm_wa_links: [] }) }

  test('a new contact from a message', async () => {
    contact('c1')
    await record({ contactId: 'c1', created: true, text: 'hello' })
    assert.equal(tables.contacts[0].source, 'whatsapp')
  })
  test('a contact that was there before keeps its source', async () => {
    contact('c2', 'import')
    await record({ contactId: 'c2', created: false, text: 'hello' })
    assert.equal(tables.contacts[0].source, 'import')
  })
})
