import { Platform } from 'react-native'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { api } from './api'
import { getItem, setItem, removeItem, KEYS } from './storage'
import { inboxPushRoute } from './inbox/logic'
import { registerReplyButton } from './link'

export type PushPrefs = { messages: boolean; numbers: boolean; campaigns: boolean }

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  })
}

/** The notification switches of this phone, as last set in Account. */
export async function savedPushPrefs(): Promise<Partial<PushPrefs>> {
  try {
    const v = JSON.parse((await getItem(KEYS.pushPrefs)) || '{}') as Record<string, unknown>
    return Object.fromEntries((['messages', 'numbers', 'campaigns'] as const).filter(k => typeof v?.[k] === 'boolean').map(k => [k, v[k]]))
  } catch {
    return {}
  }
}

async function currentLang(): Promise<'en' | 'ar'> {
  return (await getItem(KEYS.lang)) === 'ar' ? 'ar' : 'en'
}

/** Ask for permission (once), get this device's APNs / FCM token and register it with WABEK. */
export async function registerPush(): Promise<'granted' | 'denied' | 'unavailable'> {
  if (Platform.OS === 'web' || !Device.isDevice) return 'unavailable'
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: '#12B5BE',
      })
      await Notifications.setNotificationChannelAsync('alerts', {
        name: 'Alerts',
        importance: Notifications.AndroidImportance.HIGH,
        lightColor: '#DC3B2B',
      })
    }
    let { status } = await Notifications.getPermissionsAsync()
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status
    if (status !== 'granted') return 'denied'
    // Native device token: APNs on iPhone, FCM on Android. WABEK's server sends to Apple / Google directly.
    const lang = await currentLang()
    const reply = await registerReplyButton(lang)
    const { type, data } = await Notifications.getDevicePushTokenAsync()
    const token = String(data)
    await api('/api/mobile/push-token', {
      method: 'POST',
      body: { token, provider: type === 'ios' ? 'apns' : 'fcm', platform: Platform.OS, locale: lang, prefs: { ...await savedPushPrefs(), reply } },
    })
    await setItem(KEYS.pushToken, token)
    return 'granted'
  } catch {
    return 'unavailable'
  }
}

/** No more notifications on this phone. Needs no session: the app also signs itself out after its session has ended. */
export async function unregisterPush(): Promise<void> {
  const token = await getItem(KEYS.pushToken)
  if (!token) return
  try {
    await api('/api/mobile/push-token', { method: 'DELETE', body: { token }, auth: false })
    await removeItem(KEYS.pushToken)
  } catch {
    /* no network: the stored token is tried again while signed out (AuthProvider) */
  }
}

/** Language or notification switches changed. */
export async function updatePush(patch: { locale?: 'en' | 'ar'; prefs?: Partial<PushPrefs> }): Promise<boolean> {
  const token = await getItem(KEYS.pushToken)
  if (!token) return false
  await api('/api/mobile/push-token', { method: 'PUT', body: { token, ...patch } })
  return true
}

export async function pushPermission(): Promise<'granted' | 'denied' | 'undetermined' | 'unavailable'> {
  if (Platform.OS === 'web') return 'unavailable'
  try {
    const { status } = await Notifications.getPermissionsAsync()
    return status as 'granted' | 'denied' | 'undetermined'
  } catch {
    return 'unavailable'
  }
}

/** Where a tapped notification should open (see lib/mobile-push.ts on the server). */
export function routeForNotification(data: Record<string, unknown> | undefined): string | null {
  const route = typeof data?.route === 'string' ? data.route : ''
  const ticket = typeof data?.ticket_id === 'string' ? data.ticket_id : ''
  const contact = typeof data?.contact_id === 'string' ? data.contact_id : ''
  // Inbox, CRM AI, team chat and kinds whose screen lives elsewhere (lib/inbox/logic.ts).
  const inbox = inboxPushRoute(data)
  if (inbox) return inbox
  const crm = crmRoute(data)
  if (crm) return crm
  switch (route) {
    case 'tasks': return '/tasks'
    case 'contact': return contact ? `/contact/${contact}` : '/tasks'
    case 'inbox': return '/inbox'
    case 'numbers': return '/numbers'
    case 'analytics': return '/analytics'
    case 'support': return ticket ? `/support/${ticket}` : '/support'
    case 'admin_support': return ticket ? `/admin/ticket/${ticket}` : '/admin'
    case 'admin_users': return '/admin'
    case 'challenges': return '/challenges'
    case 'delivery_job': return '/courier'
    // A route this build has no screen for (a newer server): the CRM hub, never a dead end.
    default: return route ? '/crm' : null
  }
}

// CRM parity (mobile): the server may send these as `route` or as `kind`.
const ID_RE = /^[0-9a-f-]{8,64}$/i
const idOf = (data: Record<string, unknown> | undefined, key: string) => {
  const v = data?.[key]
  return typeof v === 'string' && ID_RE.test(v) ? v : ''
}

/** Routes for the CRM kinds: crm_ticket, commerce_order, cod_order, appointment, delivery_job. */
export function crmRoute(data: Record<string, unknown> | undefined): string | null {
  const route = typeof data?.route === 'string' ? data.route : ''
  const kind = typeof data?.kind === 'string' ? data.kind : ''
  const key = ['crm_ticket', 'commerce_order', 'cod_order', 'appointment', 'delivery_job', 'delivery_failed'].includes(route) ? route : kind
  switch (key) {
    case 'crm_ticket': { const id = idOf(data, 'ticket_id'); return id ? `/tickets/${id}` : '/tickets' }
    case 'commerce_order': { const id = idOf(data, 'order_id'); return id ? `/orders/${id}` : '/orders' }
    case 'cod_order': return '/cod'
    case 'appointment': return '/appointments'
    case 'delivery_job':
    case 'delivery_assigned': { const id = idOf(data, 'job_id'); return id ? `/courier/${id}` : '/courier' }
    // A failed delivery (owner / delivery team): the CRM hub; the board itself is on the web.
    case 'delivery_failed': return '/crm'
    default: return null
  }
}
