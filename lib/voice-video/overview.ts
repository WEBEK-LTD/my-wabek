// Dashboard overview shared by the AI phone bot and AI videos pages.
import { listCrmMembers } from '@/lib/crm/deals'
import { capsOf, listCredentials, loadSettings, ratesOf, usageThisMonth, check, type Ctx } from './server'
import { estimateVoice, estimateVideos, DEFAULT_RATES } from './costs'
import { voiceServiceConfig } from './service-auth'
import { isMissingDbObject } from '@/lib/db-compat'
import { getAllowedInstances } from '@/lib/inbox-access'

export const isManager = (c: Ctx) => !c.user.actualUserId || c.user.memberRole === 'admin'

export async function buildOverview(c: Ctx) {
  const { db, userId, access } = c
  try {
    const [settings, usage, credentials] = await Promise.all([loadSettings(db, userId), usageThisMonth(db, userId), listCredentials(db, userId)])
    const caps = capsOf(access, settings)
    const rates = ratesOf(settings)
    const estMinutes = caps.minutes > 0 ? caps.minutes : 300
    const [allowed, numbers, instances, services, members] = await Promise.all([
      getAllowedInstances(db, c.actorId, userId),
      db.from('voice_numbers').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      db.from('whatsapp_instances').select('id, display_name, phone_number, instance_type, status').eq('user_id', userId).order('created_at'),
      db.from('appointment_services').select('id, name').eq('user_id', userId).eq('is_active', true).order('sort_order'),
      listCrmMembers(userId).catch(() => []),
    ])
    check(numbers as { data: unknown; error: unknown })
    return {
      access, migrated: true, can_manage: isManager(c),
      settings: {
        voice_enabled: settings.voice_enabled, voice_enabled_at: settings.voice_enabled_at, voice_minutes_cap: settings.voice_minutes_cap,
        video_enabled: settings.video_enabled, video_enabled_at: settings.video_enabled_at, videos_cap: settings.videos_cap,
        alert_pct: settings.alert_pct, rates, default_rates: DEFAULT_RATES,
      },
      usage: {
        minutes: { used: usage.voice_minutes.quantity, cap: caps.minutes, cost: usage.voice_minutes.cost },
        videos: { used: usage.videos.quantity, cap: caps.videos, cost: usage.videos.cost },
      },
      estimates: {
        minutes: estMinutes,
        voice: estimateVoice(rates, { minutes: estMinutes, elevenlabs: false, recording: false }),
        voice_full: estimateVoice(rates, { minutes: estMinutes, elevenlabs: true, recording: true }),
        video_count: caps.videos > 0 ? caps.videos : 100,
        video: {
          render: estimateVideos(rates, 'render', caps.videos > 0 ? caps.videos : 100, 30),
          heygen: estimateVideos(rates, 'heygen', caps.videos > 0 ? caps.videos : 100, 30),
          did: estimateVideos(rates, 'did', caps.videos > 0 ? caps.videos : 100, 30),
          synthesia: estimateVideos(rates, 'synthesia', caps.videos > 0 ? caps.videos : 100, 30),
        },
      },
      credentials,
      service: { configured: !!(await voiceServiceConfig()) },
      numbers: numbers.count || 0,
      instances: (instances.data || []).map(i => (allowed && !allowed.includes(i.id) ? { ...i, no_access: true } : i)),
      services: services.error ? [] : services.data || [],
      members: (members as { id: string; name?: string | null; email?: string | null }[]).map(m => ({ id: m.id, name: m.name || m.email || '' })),
    }
  } catch (e) {
    if (isMissingDbObject(e) || (e as Error)?.message === 'not_migrated') return { access, migrated: false, can_manage: isManager(c) }
    throw e
  }
}
