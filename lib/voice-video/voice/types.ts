// Row shapes of migration 311 (server-side).
import type { CallLanguage } from './languages'
import type { TranscriptEntry } from './rules'
import type { Effects } from './tools'

export interface NumberRow {
  id: string; user_id: string; provider: 'twilio' | 'vonage'; phone_number: string; label: string | null
  provider_number_id: string | null; webhook_token: string; mode: 'gather' | 'stream'; is_active: boolean
  webhook_configured_at: string | null
  language: CallLanguage; voice: string | null; tts_provider: 'provider' | 'elevenlabs'; elevenlabs_voice_id: string | null
  business_name: string | null; greeting: string | null; disclosure_text: string | null; instructions: string | null
  timezone: string; business_hours: Record<string, unknown>; after_hours_action: 'ai' | 'voicemail' | 'forward'
  forward_number: string | null; handoff_keywords: string[]; handoff_on_request: boolean; max_call_minutes: number
  record_calls: boolean; can_answer_kb: boolean; can_book: boolean; can_take_orders: boolean; can_capture_leads: boolean
  booking_service_id: string | null; followup_enabled: boolean; followup_instance_id: string | null
  followup_template_name: string | null; followup_template_lang: string | null; callback_assignee_id: string | null
  created_at: string; updated_at: string
}

export type CallOutcome = 'answered' | 'booked' | 'order' | 'lead' | 'forwarded' | 'callback' | 'voicemail' | 'cap_reached' | 'disabled' | 'abandoned'

export interface CallState extends Partial<Effects> { minutes_left_at_start?: number | null; recording_started?: boolean; disclosure?: string; leg_uuid?: string; /** The bot asked for a number to call back on. */ asked_number?: boolean }

export interface CallRow {
  id: string; user_id: string; number_id: string | null; provider: 'twilio' | 'vonage'; provider_call_id: string
  direction: string; from_number: string | null; to_number: string | null; contact_id: string | null
  status: 'in_progress' | 'completed' | 'failed'; outcome: CallOutcome | null; language: string | null; mode: 'gather' | 'stream'
  started_at: string; ended_at: string | null; duration_seconds: number | null; billable_minutes: number
  turns: number; empty_turns: number; transcript: TranscriptEntry[]; state: CallState
  summary: string | null; agreed: string | null; handoff_reason: string | null; forwarded_to: string | null
  callback_task_id: string | null; appointment_id: string | null; order_id: string | null; deal_id: string | null; note_id: string | null
  recording_sid: string | null; recording_url: string | null; recording_path: string | null; recording_seconds: number | null
  voicemail: boolean; followup_status: 'pending' | 'sent' | 'skipped' | 'failed'; followup_error: string | null; followup_message_id: string | null
  cost_estimate: number; processed_at: string | null; process_attempts: number; error: string | null
  created_at: string; updated_at: string
}

/** Precedence when several things happened on one call (the most useful one is shown). */
const RANK: Record<CallOutcome, number> = { booked: 9, order: 9, lead: 7, forwarded: 6, callback: 6, voicemail: 5, answered: 3, cap_reached: 2, disabled: 2, abandoned: 1 }
export function betterOutcome(cur: CallOutcome | null | undefined, next: CallOutcome): CallOutcome {
  return !cur || RANK[next] >= RANK[cur] ? next : cur
}
