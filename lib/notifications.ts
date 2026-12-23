import { supabaseAdmin } from './supabase'
import { sendMobilePush } from './mobile-push'
import { NO_NUMBER, teamAudience } from './team-recipients'
import { insertCodedNotification, type NotificationCode } from './notification-codes'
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
    const audience = await teamAudience(ownerId, group, instanceId, undefined, 'view', about)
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
  await notifyAccount(userId, 'inbox', instanceId || NO_NUMBER, {
    type: 'message',
    title: `New message from ${from}`,
    body: preview.slice(0, 100),
    link: '/dashboard/chat',
  }, about)
  await sendMobilePush(userId, 'message', { from, preview: preview.slice(0, 160) }, instanceId ? { instance_id: instanceId } : {}, { instanceId: instanceId || NO_NUMBER, about })
}

/** Notice about one number to the owner and the members who use it, in each reader's language. */
async function notifyNumber(ownerId: string, instanceId: string | null | undefined, n: { type: NotifType; code: NotificationCode; phone: string; title: string; body: string; link: string }) {
  const send = (userId: string) => insertCodedNotification({ userId, type: n.type, code: n.code, params: { phone: n.phone }, title: n.title, body: n.body, link: n.link })
  await send(ownerId)
  try {
    const audience = await teamAudience(ownerId, 'numbers', instanceId)
    await Promise.all(Array.from(audience?.allowed || []).map(send))
  } catch (e) {
    console.error('Team notification error:', e)
  }
}

export async function notifyInstanceConnected(userId: string, phoneNumber: string, instanceId?: string | null) {
  await notifyNumber(userId, instanceId, {
    type: 'success', code: 'number_connected', phone: phoneNumber,
    title: 'WhatsApp Connected',
    body: `${phoneNumber} is now connected`,
    link: '/dashboard/instances',
  })
  await sendMobilePush(userId, 'number_connected', { phone: phoneNumber }, {}, { instanceId })
}

/** `instanceId` also makes the notice open the reconnect dialog of that number. */
export async function notifyInstanceDisconnected(userId: string, phoneNumber: string, instanceId?: string | null) {
  await notifyNumber(userId, instanceId, {
    type: 'warning', code: 'number_disconnected', phone: phoneNumber,
    title: 'WhatsApp Disconnected',
    body: `${phoneNumber} disconnected. Reconnect to continue sending messages.`,
    link: instanceId ? `/dashboard/instances?reconnect=${instanceId}` : '/dashboard/instances',
  })
  await sendMobilePush(userId, 'number_disconnected', { phone: phoneNumber }, {}, { instanceId })
}

/** Meta does not have this Cloud API number registered (lib/cloud-number.ts). */
export async function notifyNumberNotActive(userId: string, phoneNumber: string, instanceId: string) {
  await notifyNumber(userId, instanceId, {
    type: 'warning', code: 'number_not_active', phone: phoneNumber,
    title: 'WhatsApp number not active',
    body: `Meta reports ${phoneNumber} as not registered, so it cannot send or receive messages. Open this notice to finish the registration.`,
    link: `/dashboard/instances?reconnect=${instanceId}`,
  })
  await sendMobilePush(userId, 'number_disconnected', { phone: phoneNumber }, {}, { instanceId })
}

/** A number that was deleted before is connected again and has its history back (lib/number-removal.ts). */
export async function notifyNumberRestored(userId: string, phoneNumber: string, instanceId: string) {
  await notifyNumber(userId, instanceId, {
    type: 'success', code: 'number_restored', phone: phoneNumber,
    title: `${phoneNumber} is back with its history`,
    body: 'Its chats, campaigns and automations belong to it again. Campaigns are paused, and automations and AI replies are off: turn on the ones you need.',
    link: '/dashboard/instances',
  })
  await sendMobilePush(userId, 'number_connected', { phone: phoneNumber }, {}, { instanceId })
}
