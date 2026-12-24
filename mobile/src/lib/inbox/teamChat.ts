// Team chat (crm/automation #106) — shapes of /api/team-chat/* and a small cache
// so a thread opens with its name and people while it loads.
export interface TcChannel {
  id: string
  kind: 'channel' | 'dm'
  name: string | null
  topic: string | null
  is_default: boolean
  last_message_at: string | null
  unread: number
  other_id: string | null
}

export interface TcPerson { id: string; name: string | null; avatar_url?: string | null; role?: string | null; status: 'available' | 'away' }

export interface TcRef { type: 'conversation' | 'deal' | 'contact'; id: string; label: string }

export interface TcMessage {
  id: string
  channel_id: string
  author_id: string
  body: string
  refs: TcRef[]
  mentions: string[]
  edited_at: string | null
  deleted: boolean
  created_at: string
  local?: 'sending' | 'sent' | 'failed'
  sent_at?: number
}

export interface TcOverview { me: string; channels: TcChannel[]; people: TcPerson[]; /** Left the team; their messages stay. */ former?: { id: string; name: string }[] }

let overview: TcOverview | null = null
export const rememberOverview = (o: TcOverview) => { overview = o }
export const cachedOverview = () => overview

/** Display name of a channel / DM. */
export function channelTitle(c: TcChannel, people: { id: string; name: string | null }[]): string {
  if (c.kind === 'dm') return people.find(p => p.id === c.other_id)?.name || '—'
  return c.name || '—'
}

/** Where a linked item opens in the app (team chat links a conversation by its contact id). */
export function refHref(r: TcRef): string {
  if (r.type === 'deal') return `/deals/${r.id}`
  if (r.type === 'contact') return `/contact/${r.id}`
  return `/chat/latest?contact=${r.id}`
}
