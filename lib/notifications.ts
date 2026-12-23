import { supabaseAdmin } from './supabase'
import { sendMobilePush } from './mobile-push'
import { teamAudience } from './team-recipients'
import type { PermGroup } from './team-permissions'
import { inInbox, type RecordAccess } from './governance/scope'

type NotifType = 'info' | 'success' | 'warning' | 'error' | 'message' | 'campaign' | 'system'

export async function createNotification(params: {
  userId: string
  type: NotifType
  title: string
  body?: string
  link?: string
}) {
  try {
    const db = supabaseAdmin()
    await db.from('notifications').insert({
      user_id: params.userId,
      type: params.type,
      title: params.title,
      body: params.body || null,
      link: params.link || null,
      is_read: false,
    })
  } catch (e) {
    console.error('Notification error:', e)
  }
}

/**
 * The account owner's notification plus one for every active team member who
 * may view `group` (and use `instanceId`, when the notification is about one
 * number). Team members read only their own rows (/api/notifications), so
 * without this they never saw new-message / number / campaign alerts.
 */
async function notifyAccount(ownerId: string, group: PermGroup, instanceId: string | null | undefined, params: {
  type: NotifType; title: string; body?: string; link?: string
}, about?: (access: RecordAccess) => Promise<boolean>) {
  await createNotification({ userId: ownerId, ...params })
  try {
    const audience = await teamAudience(ownerId, group, instanceId, undefined, about)
    const ids = audience ? Array.from(audience.allowed) : []
    if (!ids.length) return
    await supabaseAdmin().from('notifications').insert(ids.map(id => ({
      user_id: id, type: params.type, title: params.title, body: params.body || null, link: params.link || null, is_read: false,
    })))
  } catch (e) {
    console.error('Team notification error:', e)
  }
}

export async function notifyCampaignComplete(userId: string, campaignName: string, sent: number, failed: number) {
  await notifyAccount(userId, 'campaigns', null, {
    type: failed > 0 ? 'warning' : 'success',
    title: `Campaign "${campaignName}" completed`,
    body: `${sent} sent, ${failed} failed`,
    link: '/dashboard/campaigns',
  })
  await sendMobilePush(userId, 'campaign_done', { name: campaignName, sent, failed })
}

/** `instanceId`: the number the message arrived on, `contactId` (and `channelAccountId`): its conversation. They limit which team members are told. */
export async function notifyNewMessage(userId: string, from: string, preview: string, instanceId: string | null, contactId: string | null, channelAccountId?: string) {
  const about = contactId ? inInbox(userId, contactId, { instance_id: instanceId, channel_account_id: channelAccountId }) : undefined
  await notifyAccount(userId, 'inbox', instanceId, {
    type: 'message',
    title: `New message from ${from}`,
    body: preview.slice(0, 100),
    link: '/dashboard/chat',
  }, about)
  await sendMobilePush(userId, 'message', { from, preview: preview.slice(0, 160) }, instanceId ? { instance_id: instanceId } : {}, { instanceId, about })
}

export async function notifyInstanceConnected(userId: string, phoneNumber: string, instanceId?: string | null) {
  await notifyAccount(userId, 'numbers', instanceId, {
    type: 'success',
    title: 'WhatsApp Connected',
    body: `${phoneNumber} is now connected`,
    link: '/dashboard/instances',
  })
  await sendMobilePush(userId, 'number_connected', { phone: phoneNumber }, {}, { instanceId })
}

export async function notifyInstanceDisconnected(userId: string, phoneNumber: string, instanceId?: string | null) {
  await notifyAccount(userId, 'numbers', instanceId, {
    type: 'warning',
    title: 'WhatsApp Disconnected',
    body: `${phoneNumber} disconnected. Reconnect to continue sending messages.`,
    link: '/dashboard/instances',
  })
  await sendMobilePush(userId, 'number_disconnected', { phone: phoneNumber }, {}, { instanceId })
}
