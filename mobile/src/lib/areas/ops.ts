// CRM hub cards for: Operations, security, voice & video, setup (track M4).
// Only this track edits this file. Give every card `feature` (plan flag) and `perm` (team group).
// Titles live in i18n/ops.ts (`m4_hub_*`), which registers them with the main dictionary.
import type { Key } from '@/i18n'
import { registerOpsHubStrings } from '@/i18n/ops'
import { registerLogsHubStrings } from '@/i18n/logs'
import type { HubItem } from '../hub'

registerOpsHubStrings()
registerLogsHubStrings()
const k = (s: string) => s as Key

export const OPS_HUB: HubItem[] = [
  {
    key: 'calls', feature: 'allow_voice_bot', perm: 'voice_video', route: '/calls', icon: 'call', title: k('m4_hub_calls'), subtitle: k('m4_hub_calls_sub'), tone: 'blue',
    count: { path: '/api/voice/calls', query: () => ({ limit: '1' }), pick: d => Number((d.stats as { calls?: number } | null)?.calls) || 0, label: k('m4_hub_n_month') },
  },
  {
    key: 'videos', feature: 'allow_ai_videos', perm: 'voice_video', route: '/videos', icon: 'video', title: k('m4_hub_videos'), subtitle: k('m4_hub_videos_sub'), tone: 'violet',
    count: { path: '/api/ai-videos/campaigns', pick: d => (Array.isArray(d.campaigns) ? (d.campaigns as { status: string }[]).filter(c => c.status === 'generating').length : 0), label: k('m4_hub_n_running') },
  },
  {
    key: 'number-health', feature: 'allow_number_health', perm: 'send_quality', route: '/number-health', icon: 'pulse', title: k('m4_hub_health'), subtitle: k('m4_hub_health_sub'), tone: 'success',
    count: { path: '/api/number-health', pick: d => (Array.isArray(d.alerts) ? (d.alerts as { read_at: string | null }[]).filter(a => !a.read_at).length : 0), label: k('m4_hub_n_alerts') },
  },
  { key: 'csat', feature: 'allow_csat', perm: 'support', route: '/support-desk/csat', icon: 'smile', title: k('m4_hub_csat'), subtitle: k('m4_hub_csat_sub'), tone: 'pink' },
  { key: 'card', feature: 'allow_business_cards', perm: 'field_team', route: '/card', icon: 'card', title: k('m4_hub_card'), subtitle: k('m4_hub_card_sub'), tone: 'teal' },
  { key: 'warranty', feature: 'allow_warranty_labels', perm: 'field_team', route: '/warranty', icon: 'scan', title: k('m4_hub_warranty'), subtitle: k('m4_hub_warranty_sub'), tone: 'warning' },
  {
    key: 'kiosk', feature: 'allow_kiosk', perm: 'field_team', route: '/kiosk', icon: 'tablet', title: k('m4_hub_kiosk'), subtitle: k('m4_hub_kiosk_sub'), tone: 'blue',
    count: { path: '/api/field/kiosks', pick: d => (Array.isArray(d.devices) ? (d.devices as { online: boolean }[]).filter(x => x.online).length : 0), label: k('m4_hub_n_online') },
  },
  // Message logs (logs/message-logs): API vs system sends, failures and reasons.
  { key: 'message-logs', feature: 'allow_message_logs', perm: 'message_logs', route: '/logs', icon: 'list', title: k('logs_hub'), subtitle: k('logs_hub_sub'), tone: 'blue' },
  { key: 'audit', feature: 'allow_audit_log', perm: 'governance', route: '/audit', icon: 'list', title: k('m4_hub_audit'), subtitle: k('m4_hub_audit_sub'), tone: 'violet' },
  { key: 'privacy', feature: 'allow_privacy_center', perm: 'governance', route: '/privacy', icon: 'shield', title: k('m4_hub_privacy'), subtitle: k('m4_hub_privacy_sub'), tone: 'success' },
]
