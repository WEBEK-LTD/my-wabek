// CRM hub cards for: Inbox: channels, AI, team chat (track M1).
// Only this track edits this file. Give every card `feature` (plan flag) and `perm` (team group).
import type { HubItem } from '../hub'

const sumUnread = (d: Record<string, unknown>) => (Array.isArray(d.channels) ? (d.channels as { unread?: number }[]).reduce((n, c) => n + (Number(c.unread) || 0), 0) : 0)

export const INBOX_HUB: HubItem[] = [
  {
    key: 'team_chat', feature: 'allow_team_chat', perm: 'inbox', route: '/team-chat', icon: 'users', title: 'hub_team_chat', subtitle: 'hub_team_chat_sub', tone: 'blue',
    count: { path: '/api/team-chat/channels', pick: sumUnread, label: 'hub_n_unread' },
  },
  {
    key: 'ai_review', feature: 'allow_ai_agent', perm: 'ai_agent', route: '/ai-review', icon: 'sparkle', title: 'hub_ai_review', subtitle: 'hub_ai_review_sub', tone: 'violet',
    count: { path: '/api/ai-crm/actions', query: () => ({ status: 'pending_review', limit: '1', count_only: '1' }), pick: d => Number(d.pending_reviews) || 0, label: 'hub_n_waiting' },
  },
  {
    key: 'wa_groups', feature: ['allow_wa_groups', 'allow_wa_newsletters'], perm: 'channels', route: '/groups', icon: 'globe', title: 'hub_wa_groups', subtitle: 'hub_wa_groups_sub', tone: 'success',
  },
]
