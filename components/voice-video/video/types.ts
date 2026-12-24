// AI videos — client-side shapes of the dashboard API.
import type { Tone } from '@/components/ui'
import type { Overlay } from '@/lib/voice-video/video/text'
import type { CampaignAction } from '@/lib/voice-video/video/sending'

export interface VideoTemplate {
  id: string; name: string; kind: 'overlay' | 'avatar'; provider: 'render' | 'heygen' | 'did' | 'synthesia'
  base_video_path: string | null; base_video_bytes: number | null; base_video_seconds: number | null; overlay: Overlay
  avatar_id: string | null; voice_id: string | null; script: string | null; aspect: '9:16' | '16:9' | '1:1'; background: string | null
  language: 'en' | 'ar' | 'fr' | 'tr'; default_offer: string | null; caption: string | null; cta_label: string | null; cta_url: string | null
  is_archived: boolean; seconds?: number; stats?: { videos: number; sent: number; viewed: number }; created_at: string
}

export interface CampaignCounts { total: number; queued: number; rendering: number; ready: number; /** ready, and nobody asked for sending yet */ unsent: number; sent: number; failed: number; viewed: number }
export interface VideoCampaign {
  id: string; name: string; template_id: string | null; status: 'generating' | 'paused' | 'completed' | 'cancelled'; total: number; skipped_quota: number
  /** what can be done with it now */ actions: CampaignAction[]; pause_reason: string | null; send_blocked_since: string | null
  delivery: 'video' | 'link'; send_when_ready: boolean; created_at: string; cost_estimate: number
  template: { id: string; name: string; kind: string; provider: string } | null; counts: CampaignCounts
}

export interface VideoItem {
  id: string; campaign_id: string | null; template_id: string | null; contact_id: string | null; phone: string | null; customer_name: string | null
  provider: string; ai_generated: boolean; status: 'queued' | 'rendering' | 'ready' | 'sending' | 'sent' | 'failed' | 'cancelled'; error: string | null
  views: number; plays: number; cta_clicks: number; first_viewed_at: string | null; sent_at: string | null; created_at: string; view_token: string
}

export function videoTone(s: string): Tone {
  switch (s) {
    case 'sent': return 'success'
    case 'ready': return 'info'
    case 'rendering': case 'sending': return 'brand'
    case 'failed': return 'danger'
    case 'queued': return 'warning'
    default: return 'neutral'
  }
}

export function campaignTone(s: string): Tone {
  return s === 'completed' ? 'success' : s === 'generating' ? 'brand' : s === 'paused' ? 'warning' : 'neutral'
}
