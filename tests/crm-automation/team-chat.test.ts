// Read markers of the internal team chat (lib/crm-automation/team-chat.ts).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createClient } from '@supabase/supabase-js'
import { markChannelRead, postMessage, type ChannelRow } from '../../lib/crm-automation/team-chat'
import type { DB } from '../../lib/crm-automation/server'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const SHOWN = '2026-03-01T10:00:00.123456+00:00'
const marker: Row = { channel_id: 'general', member_id: 'omar', user_id: 'owner', last_read_at: SHOWN }
const tables: Record<string, Row[]> = { team_chat_channels: [{ id: 'general' }], team_chat_messages: [], team_chat_reads: [marker] }
let server: FakeDb
let db: DB

before(async () => {
  server = await startFakeDb(tables)
  db = createClient(server.url, 'service-role-test') as DB
})
after(() => server.close())

test('sending a message does not mark what a colleague wrote as read', async () => {
  await postMessage(db, { ownerId: 'owner', channel: { id: 'general', kind: 'channel', name: 'general', members: [] } as unknown as ChannelRow, author: 'omar', authorName: 'Omar', body: 'ok', refs: [], people: [] })
  assert.equal(tables.team_chat_messages.length, 1)
  assert.equal(marker.last_read_at, SHOWN)
})

test('the marker moves to the newest message shown and never back', async () => {
  const until = '2026-03-01T10:00:05.5+00:00'
  const read = (at: string) => markChannelRead(db, { ownerId: 'owner', channelId: 'general', person: 'omar', until: at })
  await read(until)
  assert.equal(marker.last_read_at, until)
  await read(SHOWN)
  assert.equal(marker.last_read_at, until)
  await markChannelRead(db, { ownerId: 'owner', channelId: 'general', person: 'sara', until })
  assert.equal(tables.team_chat_reads.length, 2)
})
