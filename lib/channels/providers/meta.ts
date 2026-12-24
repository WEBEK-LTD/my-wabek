// Facebook Pages (Messenger) + Instagram professional accounts through the
// platform's Meta app (Facebook Login for Business). Server-side only.
//
// Flow: /api/channels/meta/connect → Facebook OAuth dialog (scopes below) →
// /api/channels/meta/callback: code → user token → long-lived user token →
// GET /me/accounts (Pages + their page tokens and linked Instagram account) →
// the person picks Pages / Instagram accounts → POST /{page-id}/subscribed_apps.
// Inbound: the app's webhook for the `page` and `instagram` objects →
// /api/channels/webhooks/meta. Outbound: POST /{page-id}/messages with the page
// token (Messenger PSID or Instagram IGSID as recipient).
//
// Platform keys (lib/platform-keys: /admin/platform-keys, else env): META_APP_ID, META_APP_SECRET (same app as WhatsApp Embedded
// Signup, or META_CHANNELS_APP_ID / META_CHANNELS_APP_SECRET for a separate
// app), META_CHANNELS_VERIFY_TOKEN (webhook verify token; falls back to
// WHATSAPP_WEBHOOK_VERIFY_TOKEN). App review: pages_messaging,
// pages_manage_metadata, pages_show_list, instagram_basic,
// instagram_manage_messages, business_management (+ Human Agent feature for
// replies 24 h – 7 days after the customer's last message).
import axios from 'axios'
import { WA_API_VERSION } from '@/lib/whatsapp'
import { appBaseUrl } from '@/lib/email'
import { metaSendBody } from '../core'
import { platformKeys } from '@/lib/platform-keys'
import { wellFormedBody } from '@/lib/well-formed'

export const META_SCOPES = [
  'pages_show_list', 'pages_messaging', 'pages_manage_metadata', 'instagram_basic', 'instagram_manage_messages', 'business_management',
]
const GRAPH = () => `https://graph.facebook.com/${process.env.META_CHANNELS_API_VERSION || WA_API_VERSION}`

export async function metaAppConfig(): Promise<{ appId: string; appSecret: string } | null> {
  const k = await platformKeys(['META_CHANNELS_APP_ID', 'META_APP_ID', 'META_CHANNELS_APP_SECRET', 'META_APP_SECRET'] as const)
  const appId = k.META_CHANNELS_APP_ID || k.META_APP_ID
  const appSecret = k.META_CHANNELS_APP_SECRET || k.META_APP_SECRET
  return appId && appSecret ? { appId, appSecret } : null
}
export const metaRedirectUri = () => `${appBaseUrl()}/api/channels/meta/callback`

export async function metaAuthUrl(state: string): Promise<string | null> {
  const cfg = await metaAppConfig()
  if (!cfg) return null
  const q = new URLSearchParams({ client_id: cfg.appId, redirect_uri: metaRedirectUri(), state, scope: META_SCOPES.join(','), response_type: 'code' })
  return `https://www.facebook.com/${process.env.META_CHANNELS_API_VERSION || WA_API_VERSION}/dialog/oauth?${q.toString()}`
}

/** Authorization code → long-lived user access token. */
export async function exchangeMetaCode(code: string): Promise<string> {
  const cfg = await metaAppConfig()
  if (!cfg) throw new Error('meta_not_configured')
  const { data: short } = await axios.get(`${GRAPH()}/oauth/access_token`, {
    params: { client_id: cfg.appId, client_secret: cfg.appSecret, redirect_uri: metaRedirectUri(), code }, timeout: 15000,
  })
  if (!short?.access_token) throw new Error('no_access_token')
  const { data: long } = await axios.get(`${GRAPH()}/oauth/access_token`, {
    params: { grant_type: 'fb_exchange_token', client_id: cfg.appId, client_secret: cfg.appSecret, fb_exchange_token: short.access_token }, timeout: 15000,
  })
  return long?.access_token || short.access_token
}

export interface MetaPage {
  id: string; name: string; access_token: string; picture: string | null
  instagram: { id: string; username: string | null; picture: string | null } | null
}

/** Pages the person manages, with their (long-lived) page tokens and linked Instagram account. */
export async function listMetaPages(userToken: string): Promise<MetaPage[]> {
  const out: MetaPage[] = []
  let url: string | null = `${GRAPH()}/me/accounts`
  let params: Record<string, string> | undefined = {
    access_token: userToken, limit: '50',
    fields: 'id,name,access_token,picture{url},instagram_business_account{id,username,profile_picture_url}',
  }
  for (let i = 0; url && i < 5; i++) {
    const res: { data: { data?: any[]; paging?: { next?: string } } } = await axios.get(url, { params, timeout: 15000 })
    for (const p of res.data?.data || []) {
      if (!p?.id || !p?.access_token) continue
      const ig = p.instagram_business_account
      out.push({
        id: String(p.id), name: String(p.name || ''), access_token: String(p.access_token),
        picture: p.picture?.data?.url || null,
        instagram: ig?.id ? { id: String(ig.id), username: ig.username || null, picture: ig.profile_picture_url || null } : null,
      })
    }
    url = res.data?.paging?.next || null
    params = undefined
  }
  return out
}

/** Subscribe the app to the Page's messaging webhooks (also covers its Instagram account). */
export async function subscribeMetaPage(pageId: string, pageToken: string): Promise<void> {
  await axios.post(`${GRAPH()}/${encodeURIComponent(pageId)}/subscribed_apps`, null, {
    params: { subscribed_fields: 'messages,messaging_postbacks,message_deliveries,message_reads,message_echoes', access_token: pageToken },
    timeout: 15000,
  })
}

export async function unsubscribeMetaPage(pageId: string, pageToken: string): Promise<void> {
  await axios.delete(`${GRAPH()}/${encodeURIComponent(pageId)}/subscribed_apps`, { params: { access_token: pageToken }, timeout: 15000 })
}

/** Messenger / Instagram send. Returns the message id (mid). */
export async function metaSend(pageId: string, pageToken: string, recipientId: string,
  msg: { text?: string; attachment?: { type: 'image' | 'video' | 'audio' | 'file'; url: string } }, mode: 'standard' | 'human_agent'): Promise<string | null> {
  const { data } = await axios.post(`${GRAPH()}/${encodeURIComponent(pageId)}/messages`, metaSendBody(recipientId, msg, mode), {
    params: { access_token: pageToken }, transformRequest: wellFormedBody, timeout: 15000,
  })
  return data?.message_id ? String(data.message_id) : null
}

/** Name / username of a customer (best effort; needs the matching permissions). */
export async function metaProfile(channel: 'messenger' | 'instagram', userId: string, pageToken: string): Promise<{ name: string | null; username: string | null; picture: string | null }> {
  try {
    // verify: Instagram user profile fields (name, username, profile_pic) for an IGSID
    const fields = channel === 'instagram' ? 'name,username,profile_pic' : 'first_name,last_name,profile_pic'
    const { data } = await axios.get(`${GRAPH()}/${encodeURIComponent(userId)}`, { params: { fields, access_token: pageToken }, timeout: 8000 })
    const name = channel === 'instagram' ? (data?.name || null) : ([data?.first_name, data?.last_name].filter(Boolean).join(' ') || null)
    return { name, username: data?.username || null, picture: data?.profile_pic || null }
  } catch {
    return { name: null, username: null, picture: null }
  }
}

/** Meta's error text, for the account's status line (never the token). */
export function metaErrorText(e: unknown): string {
  const d = (e as { response?: { data?: { error?: { message?: string; code?: number } } } })?.response?.data?.error
  return (d?.message ? `${d.message}${d.code ? ` (#${d.code})` : ''}` : (e as Error)?.message || 'error').slice(0, 300)
}
