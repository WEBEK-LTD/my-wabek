// Notifications of this browser (admin announcements). The question is only
// asked on a click (Settings → Notifications): Safari and Firefox refuse it
// otherwise. A browser that already said yes is subscribed again silently when
// its subscription was lost or the platform's keys changed.
import axios from 'axios'

export type PushState = 'unsupported' | 'unavailable' | 'denied' | 'on' | 'off'
/** Set when the person turned them off here: the silent part then stays away. */
const OFF = 'wabek_push_off'

const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const turnedOff = () => { try { return localStorage.getItem(OFF) === '1' } catch { return false } }
const remember = (off: boolean) => { try { if (off) localStorage.setItem(OFF, '1'); else localStorage.removeItem(OFF) } catch { /* private window */ } }

/** The platform's public key; '' while push is off or not set up. */
async function serverKey(): Promise<string> {
  const r = await axios.get('/api/seo/public')
  return typeof r.data?.push?.vapid_public === 'string' ? r.data.push.vapid_public : ''
}

function bytes(base64Url: string): Uint8Array {
  const raw = atob((base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, c => c.charCodeAt(0))
}
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => {
  if (!a) return true // the browser does not say
  const x = new Uint8Array(a)
  return x.length === b.length && x.every((v, i) => v === b[i])
}

async function subscribe(key: string): Promise<void> {
  await navigator.serviceWorker.register('/sw.js')
  const registration = await navigator.serviceWorker.ready
  const wanted = bytes(key)
  let sub = await registration.pushManager.getSubscription()
  if (sub && !sameKey(sub.options?.applicationServerKey, wanted)) { await sub.unsubscribe(); sub = null }
  sub = sub || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted.buffer as ArrayBuffer })
  await axios.post('/api/push/subscribe', { subscription: sub.toJSON() })
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return 'unsupported'
  const key = await serverKey()
  if (!key) return 'unavailable'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted' || turnedOff()) return 'off'
  // Allowed is not yet subscribed: "on" means that the server has this browser.
  return subscribe(key).then(() => 'on' as const, () => 'off' as const)
}

/** Call from a click. Throws when the browser or the server could not save it. */
export async function enablePush(): Promise<PushState> {
  if (!supported()) return 'unsupported'
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const key = await serverKey()
  if (!key) return 'unavailable'
  await subscribe(key)
  remember(false)
  return 'on'
}

export async function disablePush(): Promise<PushState> {
  remember(true)
  const registration = await navigator.serviceWorker.getRegistration()
  const sub = await registration?.pushManager.getSubscription()
  if (sub) {
    await axios.delete('/api/push/subscribe', { data: { endpoint: sub.endpoint } })
    await sub.unsubscribe()
  }
  return 'off'
}

/** On every visit of a browser that allowed them: keeps its subscription alive. Never asks, never throws. */
export async function keepPushAlive(): Promise<void> {
  try {
    if (!supported() || Notification.permission !== 'granted' || turnedOff()) return
    const key = await serverKey()
    if (key) await subscribe(key)
  } catch (e) { console.warn('Push subscription not renewed:', e) }
}
