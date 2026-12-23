// An account with official numbers on an in-memory database, and a stand-in
// for Meta's Graph API that answers in pages like the real one.
import axios from 'axios'
import type { MemberRoleName, PermGroup, PermLevel } from '../../lib/team-permissions'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

export const OWNER = '11111111-1111-4111-8111-111111111111'
export const OTHER = '11111111-1111-4111-8111-111111111112'
export const MEMBER = '11111111-1111-4111-8111-111111111113'
export const NUMBER = '22222222-2222-4222-8222-222222222221'
export const PHONE = '201000000000'

export const number = (p: Row = {}): Row => ({
  id: NUMBER, user_id: OWNER, instance_type: 'cloud_api', status: 'connected', display_name: 'Shop', phone_number: '201111111111',
  phone_number_id: 'pn1', waba_id: 'waba1', access_token: 'token1', created_at: '2026-01-01', ...p,
})
const account = (id: string): Row => ({ id, email: 'owner@example.com', role: 'user', is_active: true, sub_account_of: null, token_version: 0, plan_id: 'pro', plan_expires_at: '2999-01-01T00:00:00Z' })

export const tables: Record<string, Row[]> = {
  users: [account(OWNER), account(OTHER), { ...account(MEMBER), sub_account_of: OWNER }],
  plans: [{ id: 'pro', name: 'Pro', allow_delivery: true, max_couriers: -1, allow_warranties: true, allow_kiosk: true, max_kiosks: -1, allow_appointments: true, allow_queue: true, allow_events: false }],
  whatsapp_instances: [], wa_message_templates: [], contacts: [], messages: [], team_members: [], team_member_instances: [], system_settings: [],
}

export const template = (name: string, body: string, p: Row = {}): Row => ({ name, language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: body }], ...p })

export const meta = {
  /** Templates per WhatsApp Business Account. */
  templates: {} as Record<string, Row[]>,
  /** Accounts whose template list Meta refuses. */
  broken: new Set<string>(),
  asked: [] as Row[],
  sent: [] as Row[],
}

export async function start(): Promise<FakeDb> {
  const db = await startFakeDb(tables)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'official-templates-test-secret-0123456789'
  axios.defaults.adapter = async config => {
    const answer = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config }) as never
    const waba = String(config.url).match(/^\/(\w+)\/message_templates$/)?.[1]
    if (!waba) {
      meta.sent.push(JSON.parse(String(config.data)))
      return answer({ messages: [{ id: `wamid.${Math.random()}` }] })
    }
    if (meta.broken.has(waba)) throw Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: { message: 'Error validating access token', code: 190 } } } })
    const { limit = 25, name, after = 0 } = (config.params || {}) as { limit?: number; name?: string; after?: string }
    meta.asked.push({ waba, limit, name, after })
    const all = (meta.templates[waba] || []).filter(t => !name || String(t.name).includes(name))
    const end = Number(after) + limit
    return answer({ data: all.slice(Number(after), end), paging: { cursors: { after: String(end) }, ...(end < all.length ? { next: 'https://graph.example.com/next?access_token=token1' } : {}) } })
  }
  return db
}

/** The customer's last message to a number, `hours` ago. */
export function wrote(hours: number, instance_id = NUMBER) {
  tables.contacts = [{ id: 'c1', user_id: OWNER, phone: PHONE }]
  tables.messages = [{ id: 'm1', user_id: OWNER, contact_id: 'c1', instance_id, direction: 'inbound', wa_from: PHONE, created_at: new Date(Date.now() - hours * 3600_000).toISOString() }]
}

/** Gives the owner's team member these rights (sections that are not named: none). */
export function member(areas: Partial<Record<PermGroup, PermLevel>>, role: MemberRoleName = 'agent'): string {
  tables.team_members = [{ id: 'tm', owner_id: OWNER, user_id: MEMBER, status: 'active', role, permissions: { preset: 'custom', areas } }]
  return MEMBER
}

export interface Answer { status: number; body: any }

/** Calls an API route as this person. */
export async function call(handler: (req: never, res: never) => unknown, p: { as?: string; method?: string; query?: Row; body?: unknown }): Promise<Answer> {
  const { signToken } = await import('../../lib/auth')
  const user = tables.users.find(u => u.id === (p.as || OWNER))!
  const token = await signToken({ userId: String(user.id), email: String(user.email), role: 'user', tv: 0 })
  const out: Answer = { status: 200, body: null }
  const res = {
    status(s: number) { out.status = s; return this }, json(b: unknown) { out.body = b; return this }, end() { return this },
    setHeader() { return this }, getHeader() { return undefined }, on() { return this }, headersSent: false,
  }
  await handler({ method: p.method || 'GET', url: '/api/test', headers: { authorization: `Bearer ${token}` }, cookies: {}, socket: {}, query: p.query || {}, body: p.body } as never, res as never)
  return out
}
