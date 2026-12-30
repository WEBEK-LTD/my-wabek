// Push notifications to the WABEK mobile app — sent straight to Apple (APNs)
// and Google (FCM v1), no third-party push service.
//
// Tokens live in public.mobile_push_tokens (migration 036). Sending never
// throws and never blocks a webhook for long (short timeouts); tokens that
// Apple / Google report as gone are removed.
//
// Netlify environment variables:
//   APNS_KEY_ID, APNS_TEAM_ID, APNS_KEY (the .p8 file contents),
//   APNS_BUNDLE_ID (default com.webek.wabek), APNS_SANDBOX=1 for development builds
//   FCM_SERVICE_ACCOUNT (the Firebase service-account JSON)
// A provider without its variables is skipped (logged once).
import http2 from 'node:http2'
import { SignJWT, importPKCS8 } from 'jose'
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { isAccountSuspended } from './account-state'
import { forgetPushTokens } from './push-tokens'
import { teamAudience } from './team-recipients'
import { wellFormedFetch, wellFormedJson } from './well-formed'
import type { PermGroup } from './team-permissions'
import type { RecordAccess } from './governance/scope'

export type MobilePushKind = 'message' | 'number_disconnected' | 'number_connected' | 'campaign_done'
  // admins only (sendAdminPush)
  | 'support_ticket' | 'support_reply' | 'deletion_request' | 'backup_stalled' | 'backup_offsite_stalled'
  // the customer: support answered their ticket
  | 'support_answered'
  // CRM (one person: the assignee / the mentioned member — opts.onlyUserId)
  | 'task_reminder' | 'task_assigned' | 'crm_mention'
  // number health / budget alerts (lib/number-health/server/alerts.ts) — text in vars per locale
  | 'number_health'
  // CRM reports (lib/reports/runner.ts): one person (opts.onlyUserId)
  | 'morning_brief' | 'weekly_report'
  // CRM automation (one person — opts.onlyUserId): no-reply alerts, auto-assigned conversations,
  // "notify" rule actions (text in vars per locale), team chat mentions / direct messages
  | 'no_reply' | 'lead_assigned' | 'automation_notify' | 'team_chat'
  // own delivery: new stops for a courier (onlyUserId) / a failed delivery for the team
  | 'delivery_assigned' | 'delivery_failed'
  // field team challenges (lib/field-team/challenges.ts) — text in vars per locale
  | 'challenge'
  // inbox track (mobile parity): CRM AI hand-off / reply waiting for review, Google reviews,
  // a customer's reply on a ticket from the customer portal
  | 'ai_handoff' | 'ai_review_pending' | 'google_review_new' | 'google_review_negative' | 'portal_ticket_reply'

type Vars = Record<string, string | number>

export type PushLocale = 'en' | 'ar' | 'fr' | 'tr'
export const PUSH_LOCALES: readonly PushLocale[] = ['en', 'ar', 'fr', 'tr']

const TEXT: Record<PushLocale, Record<MobilePushKind, { title: string; body: string }>> = {
  en: {
    message: { title: '{from}', body: '{preview}' },
    number_disconnected: { title: 'WhatsApp number disconnected', body: '{phone} is offline. Tap to reconnect.' },
    number_connected: { title: 'WhatsApp number connected', body: '{phone} is ready to send.' },
    campaign_done: { title: 'Campaign finished', body: '"{name}": {sent} sent, {failed} failed.' },
    support_ticket: { title: 'New support ticket #{number}', body: '{from}: {subject}' },
    support_reply: { title: 'Customer replied on #{number}', body: '{from}: {preview}' },
    deletion_request: { title: 'Account deletion requested', body: '{email} asked to delete their account.' },
    backup_stalled: { title: 'The database backup is not running', body: 'No successful backup on the database server for {hours} hours.' },
    backup_offsite_stalled: { title: 'The outside database copy is not running', body: 'No successful copy outside the database server for {hours} hours.' },
    support_answered: { title: 'Support replied to #{number}', body: '{preview}' },
    task_reminder: { title: 'Reminder: {title}', body: '{detail}' },
    task_assigned: { title: '{by} assigned you a task', body: '{title}' },
    crm_mention: { title: '{by} mentioned you', body: '{preview}' },
    number_health: { title: '{title_en}', body: '{body_en}' },
    morning_brief: { title: "Your day: {tasks} tasks, {appointments} appointments", body: "{overdue} overdue · {hot} hot leads · {unanswered} waiting" },
    weekly_report: { title: "Weekly report: {period}", body: "{leads} new leads · {won} won · {revenue}" },
    no_reply: { title: '{contact} is waiting for a reply', body: 'No answer for {minutes} min.' },
    lead_assigned: { title: 'New conversation assigned to you', body: '{contact}' },
    automation_notify: { title: '{title_en}', body: '{body}' },
    team_chat: { title: '{by}', body: '{preview}' },
    delivery_assigned: { title: 'New delivery stops', body: '{count} stop(s) were added to your route.' },
    delivery_failed: { title: 'Delivery #{number} failed', body: '{courier} could not deliver it.' },
    challenge: { title: '{title_en}', body: '{body_en}' },
    ai_handoff: { title: 'AI handed {name} to your team', body: '{preview}' },
    ai_review_pending: { title: 'AI reply waiting for review', body: '{name}: {preview}' },
    google_review_new: { title: 'New {stars}★ Google review', body: '{name}: {preview}' },
    google_review_negative: { title: 'Negative Google review ({stars}★)', body: '{name}: {preview}' },
    portal_ticket_reply: { title: 'Customer replied on ticket #{number}', body: '{preview}' },
  },
  ar: {
    message: { title: '{from}', body: '{preview}' },
    number_disconnected: { title: 'رقم واتساب فصل', body: '{phone} غير متصل. اضغط لإعادة الربط.' },
    number_connected: { title: 'تم ربط رقم واتساب', body: '{phone} جاهز للإرسال.' },
    campaign_done: { title: 'الحملة خلصت', body: '«{name}»: اتبعت {sent}، وفشل {failed}.' },
    support_ticket: { title: 'تذكرة دعم جديدة #{number}', body: '{from}: {subject}' },
    support_reply: { title: 'رد العميل على #{number}', body: '{from}: {preview}' },
    deletion_request: { title: 'طلب حذف حساب', body: '{email} طلب حذف حسابه.' },
    backup_stalled: { title: 'النسخ الاحتياطي لقاعدة البيانات متوقف', body: 'لم تنجح أي نسخة احتياطية على سيرفر القاعدة منذ {hours} ساعة.' },
    backup_offsite_stalled: { title: 'النسخة الاحتياطية خارج السيرفر متوقفة', body: 'لم تنجح أي نسخة خارج سيرفر القاعدة منذ {hours} ساعة.' },
    support_answered: { title: 'الدعم رد على #{number}', body: '{preview}' },
    task_reminder: { title: 'تذكير: {title}', body: '{detail}' },
    task_assigned: { title: 'أسند إليك {by} مهمة', body: '{title}' },
    crm_mention: { title: 'أشار إليك {by}', body: '{preview}' },
    number_health: { title: '{title_ar}', body: '{body_ar}' },
    morning_brief: { title: "يومك: {tasks} مهام و{appointments} مواعيد", body: "{overdue} متأخرة · {hot} مهتمون جدًا · {unanswered} بانتظار الرد" },
    weekly_report: { title: "التقرير الأسبوعي: {period}", body: "{leads} عملاء محتملون · {won} صفقات مربوحة · {revenue}" },
    no_reply: { title: '{contact} ينتظر الرد', body: 'لا رد منذ {minutes} دقيقة.' },
    lead_assigned: { title: 'أُسندت إليك محادثة جديدة', body: '{contact}' },
    automation_notify: { title: '{title_ar}', body: '{body}' },
    team_chat: { title: '{by}', body: '{preview}' },
    delivery_assigned: { title: 'توصيلات جديدة', body: 'أُضيف {count} توصيل إلى مسارك.' },
    delivery_failed: { title: 'فشل توصيل الطلب رقم {number}', body: 'لم يتمكن {courier} من التوصيل.' },
    challenge: { title: '{title_ar}', body: '{body_ar}' },
    ai_handoff: { title: 'حوّل الذكاء الاصطناعي {name} إلى فريقك', body: '{preview}' },
    ai_review_pending: { title: 'رد ذكاء اصطناعي بانتظار المراجعة', body: '{name}: {preview}' },
    google_review_new: { title: 'تقييم جديد على جوجل {stars}★', body: '{name}: {preview}' },
    google_review_negative: { title: 'تقييم سلبي على جوجل ({stars}★)', body: '{name}: {preview}' },
    portal_ticket_reply: { title: 'رد العميل على التذكرة رقم {number}', body: '{preview}' },
  },
  fr: {
    message: { title: '{from}', body: '{preview}' },
    number_disconnected: { title: 'Numéro WhatsApp déconnecté', body: '{phone} est hors ligne. Touchez pour le reconnecter.' },
    number_connected: { title: 'Numéro WhatsApp connecté', body: '{phone} est prêt à envoyer.' },
    campaign_done: { title: 'Campagne terminée', body: '« {name} » : {sent} envoyés, {failed} en échec.' },
    support_ticket: { title: 'Nouveau ticket de support #{number}', body: '{from} : {subject}' },
    support_reply: { title: 'Réponse du client sur #{number}', body: '{from} : {preview}' },
    deletion_request: { title: 'Suppression de compte demandée', body: '{email} a demandé la suppression de son compte.' },
    backup_stalled: { title: 'La sauvegarde de la base ne tourne plus', body: 'Aucune sauvegarde réussie sur le serveur de base de données depuis {hours} heures.' },
    backup_offsite_stalled: { title: 'La copie externe de la base ne tourne plus', body: 'Aucune copie réussie hors du serveur de base de données depuis {hours} heures.' },
    support_answered: { title: 'Le support a répondu à #{number}', body: '{preview}' },
    task_reminder: { title: 'Rappel : {title}', body: '{detail}' },
    task_assigned: { title: '{by} vous a attribué une tâche', body: '{title}' },
    crm_mention: { title: '{by} vous a mentionné', body: '{preview}' },
    number_health: { title: '{title_fr}', body: '{body_fr}' },
    morning_brief: { title: "Votre journée : {tasks} tâches, {appointments} rendez-vous", body: "{overdue} en retard · {hot} prospects chauds · {unanswered} en attente" },
    weekly_report: { title: "Rapport hebdomadaire : {period}", body: "{leads} prospects · {won} gagnées · {revenue}" },
    no_reply: { title: '{contact} attend une réponse', body: 'Sans réponse depuis {minutes} min.' },
    lead_assigned: { title: 'Nouvelle conversation attribuée', body: '{contact}' },
    automation_notify: { title: '{title_fr}', body: '{body}' },
    team_chat: { title: '{by}', body: '{preview}' },
    delivery_assigned: { title: 'Nouvelles livraisons', body: '{count} arrêt(s) ajouté(s) à votre tournée.' },
    delivery_failed: { title: 'Échec de la livraison n°{number}', body: '{courier} n’a pas pu livrer.' },
    challenge: { title: '{title_fr}', body: '{body_fr}' },
    ai_handoff: { title: 'L’IA a transféré {name} à votre équipe', body: '{preview}' },
    ai_review_pending: { title: 'Réponse IA à valider', body: '{name} : {preview}' },
    google_review_new: { title: 'Nouvel avis Google {stars}★', body: '{name} : {preview}' },
    google_review_negative: { title: 'Avis Google négatif ({stars}★)', body: '{name} : {preview}' },
    portal_ticket_reply: { title: 'Réponse du client sur le ticket n°{number}', body: '{preview}' },
  },
  tr: {
    message: { title: '{from}', body: '{preview}' },
    number_disconnected: { title: 'WhatsApp numarasının bağlantısı kesildi', body: '{phone} çevrimdışı. Yeniden bağlamak için dokunun.' },
    number_connected: { title: 'WhatsApp numarası bağlandı', body: '{phone} göndermeye hazır.' },
    campaign_done: { title: 'Kampanya tamamlandı', body: '“{name}”: {sent} gönderildi, {failed} başarısız.' },
    support_ticket: { title: 'Yeni destek talebi #{number}', body: '{from}: {subject}' },
    support_reply: { title: 'Müşteri #{number} talebine yanıt verdi', body: '{from}: {preview}' },
    deletion_request: { title: 'Hesap silme talebi', body: '{email} hesabının silinmesini istedi.' },
    backup_stalled: { title: 'Veritabanı yedeği çalışmıyor', body: 'Veritabanı sunucusunda {hours} saattir başarılı yedek yok.' },
    backup_offsite_stalled: { title: 'Sunucu dışı veritabanı kopyası çalışmıyor', body: 'Veritabanı sunucusu dışında {hours} saattir başarılı kopya yok.' },
    support_answered: { title: 'Destek #{number} talebine yanıt verdi', body: '{preview}' },
    task_reminder: { title: 'Hatırlatma: {title}', body: '{detail}' },
    task_assigned: { title: '{by} size bir görev atadı', body: '{title}' },
    crm_mention: { title: '{by} sizden bahsetti', body: '{preview}' },
    number_health: { title: '{title_tr}', body: '{body_tr}' },
    morning_brief: { title: "Gününüz: {tasks} görev, {appointments} randevu", body: "{overdue} gecikmiş · {hot} sıcak aday · {unanswered} bekliyor" },
    weekly_report: { title: "Haftalık rapor: {period}", body: "{leads} yeni aday · {won} kazanılan · {revenue}" },
    no_reply: { title: '{contact} yanıt bekliyor', body: '{minutes} dakikadır yanıt yok.' },
    lead_assigned: { title: 'Size yeni bir sohbet atandı', body: '{contact}' },
    automation_notify: { title: '{title_tr}', body: '{body}' },
    team_chat: { title: '{by}', body: '{preview}' },
    delivery_assigned: { title: 'Yeni teslimatlar', body: 'Rotanıza {count} teslimat eklendi.' },
    delivery_failed: { title: '#{number} teslimatı başarısız', body: '{courier} teslim edemedi.' },
    challenge: { title: '{title_tr}', body: '{body_tr}' },
    ai_handoff: { title: 'Yapay zeka {name} sohbetini ekibinize devretti', body: '{preview}' },
    ai_review_pending: { title: 'Onay bekleyen yapay zeka yanıtı', body: '{name}: {preview}' },
    google_review_new: { title: 'Yeni {stars}★ Google yorumu', body: '{name}: {preview}' },
    google_review_negative: { title: 'Olumsuz Google yorumu ({stars}★)', body: '{name}: {preview}' },
    portal_ticket_reply: { title: 'Müşteri #{number} numaralı talebe yanıt verdi', body: '{preview}' },
  },
}

/** Dashboard section a team member needs (view) to get each kind; null = any active member. */
const MEMBER_GROUP: Record<MobilePushKind, PermGroup | null | 'never'> = {
  message: 'inbox',
  number_disconnected: 'numbers',
  number_connected: 'numbers',
  campaign_done: 'campaigns',
  support_answered: null,
  number_health: 'send_quality',
  // Platform-admin alerts never go to team members' phones.
  support_ticket: 'never',
  support_reply: 'never',
  deletion_request: 'never',
  backup_stalled: 'never',
  backup_offsite_stalled: 'never',
  task_reminder: 'crm',
  task_assigned: 'crm',
  crm_mention: 'crm',
  // Personal (sent with onlyUserId to the subscriber).
  morning_brief: null,
  weekly_report: null,
  no_reply: 'inbox',
  lead_assigned: 'inbox',
  automation_notify: null,
  team_chat: null,
  // The courier may have no dashboard sections at all (onlyUserId targets them).
  delivery_assigned: null,
  delivery_failed: 'delivery',
  challenge: 'field_team',
  ai_handoff: 'inbox',
  ai_review_pending: 'ai_agent',
  google_review_new: 'channels',
  google_review_negative: 'channels',
  portal_ticket_reply: 'support',
}

/** Screen the app opens when the notification is tapped. */
const ROUTE: Record<MobilePushKind, string> = {
  message: 'inbox',
  number_disconnected: 'numbers',
  number_connected: 'numbers',
  campaign_done: 'analytics',
  support_ticket: 'admin_support',
  support_reply: 'admin_support',
  deletion_request: 'admin_users',
  backup_stalled: 'admin_users',
  backup_offsite_stalled: 'admin_users',
  support_answered: 'support',
  task_reminder: 'tasks',
  task_assigned: 'tasks',
  crm_mention: 'contact',
  number_health: 'numbers',
  morning_brief: 'tasks',
  weekly_report: 'analytics',
  no_reply: 'inbox',
  lead_assigned: 'inbox',
  automation_notify: 'tasks',
  team_chat: 'inbox',
  delivery_assigned: 'delivery_job',
  delivery_failed: 'delivery_failed',
  challenge: 'challenges',
  // App builds before these kinds route by `route` only: the inbox / the CRM ticket screen.
  ai_handoff: 'inbox',
  ai_review_pending: 'ai_review',
  google_review_new: 'google_reviews',
  google_review_negative: 'google_reviews',
  portal_ticket_reply: 'crm_ticket',
}

const PREF: Record<MobilePushKind, string> = {
  message: 'messages',
  number_disconnected: 'numbers',
  number_connected: 'numbers',
  campaign_done: 'campaigns',
  support_ticket: 'admin',
  support_reply: 'admin',
  deletion_request: 'admin',
  backup_stalled: 'admin',
  backup_offsite_stalled: 'admin',
  support_answered: 'messages',
  task_reminder: 'tasks',
  task_assigned: 'tasks',
  crm_mention: 'tasks',
  number_health: 'numbers',
  morning_brief: 'tasks',
  weekly_report: 'tasks',
  no_reply: 'messages',
  lead_assigned: 'messages',
  automation_notify: 'tasks',
  team_chat: 'messages',
  delivery_assigned: 'tasks',
  delivery_failed: 'tasks',
  challenge: 'tasks',
  ai_handoff: 'messages',
  ai_review_pending: 'messages',
  google_review_new: 'tasks',
  google_review_negative: 'tasks',
  portal_ticket_reply: 'messages',
}

const fill = (s: string, vars: Vars) => s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])))

/** APNs device tokens are hex; FCM registration tokens are long URL-safe strings. */
export function isDevicePushToken(t: unknown, provider: unknown): t is string {
  if (typeof t !== 'string') return false
  if (provider === 'apns') return /^[0-9a-fA-F]{64,200}$/.test(t)
  if (provider === 'fcm') return /^[A-Za-z0-9:_\-.]{100,4096}$/.test(t)
  return false
}

interface TokenRow { token: string; provider: string | null; locale: string | null; prefs: Record<string, unknown> | null; actual_user_id?: string | null; session_id?: string | null }
interface Msg {
  title: string; body: string; channel: string; data: Record<string, string>
  /** The buttons the app has registered under this name (mobile/src/lib/push.ts); only builds that know them. */
  category?: string
  /** Notifications of one chat are stacked. */
  group?: string
}

// ── Apple (APNs, token-based auth with the .p8 key) ─────────────────────────

let apnsJwt: { token: string; at: number } | null = null
async function apnsAuth(): Promise<string | null> {
  const keyId = process.env.APNS_KEY_ID, teamId = process.env.APNS_TEAM_ID, key = process.env.APNS_KEY
  if (!keyId || !teamId || !key) { warnMissingOnce('APNS_KEY_ID / APNS_TEAM_ID / APNS_KEY (iPhone push)'); return null }
  // Apple accepts a provider token for up to an hour; refresh after 50 minutes.
  if (apnsJwt && Date.now() - apnsJwt.at < 50 * 60 * 1000) return apnsJwt.token
  const pk = await importPKCS8(key.replace(/\\n/g, '\n'), 'ES256')
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: keyId }).setIssuer(teamId).setIssuedAt().sign(pk)
  apnsJwt = { token, at: Date.now() }
  return token
}

/** Tokens the service no longer knows, and how many phones it took the notification for. */
interface Delivered { dead: string[]; sent: number }

async function sendApns(tokens: { token: string; msg: Msg }[]): Promise<Delivered> {
  const out: Delivered = { dead: [], sent: 0 }
  if (!tokens.length) return out
  const auth = await apnsAuth()
  if (!auth) return out
  const host = process.env.APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com'
  const topic = process.env.APNS_BUNDLE_ID || 'com.webek.wabek'
  const client = http2.connect(host)
  client.on('error', e => console.error('[mobile-push] APNs connection:', e.message))
  try {
    await Promise.all(tokens.map(({ token, msg }) => new Promise<void>(resolve => {
      const payload = wellFormedJson(JSON.stringify({
        aps: { alert: { title: msg.title, body: msg.body }, sound: 'default', 'thread-id': msg.group || msg.channel, ...(msg.category ? { category: msg.category } : {}) },
        ...msg.data,
        body: msg.data, // read by expo-notifications as the notification's data
      }))
      const req = client.request({
        ':method': 'POST', ':path': `/3/device/${token}`,
        authorization: `bearer ${auth}`, 'apns-topic': topic, 'apns-push-type': 'alert', 'apns-priority': '10',
        'content-type': 'application/json',
      })
      const timer = setTimeout(() => { req.close(); resolve() }, 4000)
      let status = 0
      let body = ''
      req.on('response', h => { status = Number(h[':status']) || 0 })
      req.on('data', c => { body += c })
      req.on('end', () => {
        clearTimeout(timer)
        if (status === 410 || (status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(body))) out.dead.push(token)
        else if (status >= 400) console.error('[mobile-push] APNs', status, body.slice(0, 200))
        else if (status) out.sent++
        resolve()
      })
      req.on('error', () => { clearTimeout(timer); resolve() })
      req.end(payload)
    })))
  } finally {
    client.close()
  }
  return out
}

// ── Google (FCM HTTP v1, OAuth with the service account) ────────────────────

let fcmAuth: { token: string; exp: number; project: string } | null = null
async function fcmAccess(): Promise<{ token: string; project: string } | null> {
  const raw = process.env.FCM_SERVICE_ACCOUNT
  if (!raw) { warnMissingOnce('FCM_SERVICE_ACCOUNT (Android push)'); return null }
  if (fcmAuth && Date.now() < fcmAuth.exp - 60_000) return fcmAuth
  let sa: { client_email?: string; private_key?: string; project_id?: string }
  try { sa = JSON.parse(raw) } catch { console.error('[mobile-push] FCM_SERVICE_ACCOUNT is not valid JSON'); return null }
  if (!sa.client_email || !sa.private_key || !sa.project_id) return null
  const pk = await importPKCS8(sa.private_key.replace(/\\n/g, '\n'), 'RS256')
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email).setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt().setExpirationTime('1h').sign(pk)
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(4000),
  })
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number }
  if (!r.ok || !j.access_token) { console.error('[mobile-push] FCM auth failed', r.status); return null }
  fcmAuth = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, project: sa.project_id }
  return fcmAuth
}

async function sendFcm(tokens: { token: string; msg: Msg }[]): Promise<Delivered> {
  const out: Delivered = { dead: [], sent: 0 }
  if (!tokens.length) return out
  const auth = await fcmAccess()
  if (!auth) return out
  await Promise.all(tokens.map(async ({ token, msg }) => {
    try {
      const r = await wellFormedFetch(`https://fcm.googleapis.com/v1/projects/${auth.project}/messages:send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token,
            // Google's own notification cannot have a reply button: with one, the app draws it from the data.
            ...(msg.category ? {
              data: { ...msg.data, title: msg.title, message: msg.body, channelId: msg.channel, categoryId: msg.category, ...(msg.group ? { threadIdentifier: msg.group } : {}), body: JSON.stringify(msg.data) },
              android: { priority: 'HIGH' },
            } : {
              notification: { title: msg.title, body: msg.body },
              data: { ...msg.data, body: JSON.stringify(msg.data) },
              android: { priority: 'HIGH', notification: { channel_id: msg.channel, sound: 'default' } },
            }),
          },
        }),
        signal: AbortSignal.timeout(4000),
      })
      if (r.status === 404 || r.status === 400) {
        const t = await r.text()
        if (/UNREGISTERED|registration-token-not-registered|INVALID_ARGUMENT.*token/i.test(t)) out.dead.push(token)
        else console.error('[mobile-push] FCM', r.status, t.slice(0, 200))
      } else if (!r.ok) {
        console.error('[mobile-push] FCM', r.status)
      } else out.sent++
    } catch { /* timeout / network: skip this one */ }
  }))
  return out
}

/**
 * Send one notification kind to the app installs of an account. Never throws.
 *
 * Installs signed in by the owner always get it. Installs signed in by a team
 * member (actual_user_id) only while the membership is active, the member may
 * view the section (e.g. inbox for messages) and, with `opts.instanceId`, may
 * use that number; `opts.about` leaves out members whose record access does not
 * include what it is about. Tokens of members who left / were suspended, and of phones
 * whose session was ended, are removed. A suspended account gets nothing.
 * Returns the phones it was for and how many of them Apple / Google took it for.
 */
export async function sendMobilePush(
  userId: string, kind: MobilePushKind, vars: Vars, extra: Record<string, string> = {},
  opts: { instanceId?: string | null; onlyUserId?: string | null; about?: (access: RecordAccess) => Promise<boolean> } = {},
): Promise<{ devices: number; sent: number }> {
  const none = { devices: 0, sent: 0 }
  try {
    const db = supabaseAdmin()
    // select('*'): session_id only exists from migration 400.
    const { data, error } = await db.from('mobile_push_tokens').select('*').eq('user_id', userId).limit(100)
    if (error) {
      if (isMissingDbObject(error)) warnMissingOnce('mobile_push_tokens (mobile app push)', error)
      return none
    }
    let rows = ((data || []) as TokenRow[]).filter(r => isDevicePushToken(r.token, r.provider) && r.prefs?.[PREF[kind]] !== false)
    // One person only (e.g. a task's assignee): the owner's installs have no actual_user_id.
    if (opts.onlyUserId) rows = rows.filter(r => (r.actual_user_id || userId) === opts.onlyUserId)
    if (!rows.length || await isAccountSuspended(userId)) return none

    const sids = rows.map(r => r.session_id).filter((x): x is string => !!x)
    if (sids.length) {
      const { data: ended } = await db.from('auth_sessions').select('id').in('id', sids).not('revoked_at', 'is', null)
      const gone = new Set((ended || []).map(s => s.id as string))
      if (gone.size) {
        await forgetPushTokens({ sessionIds: Array.from(gone) })
        rows = rows.filter(r => !r.session_id || !gone.has(r.session_id))
        if (!rows.length) return none
      }
    }

    const memberIds = Array.from(new Set(rows.map(r => r.actual_user_id).filter((x): x is string => !!x && x !== userId)))
    if (memberIds.length) {
      const group = MEMBER_GROUP[kind]
      const audience = await teamAudience(userId, group === 'never' ? null : group, opts.instanceId, memberIds, 'view', opts.about)
      const stale = audience ? rows.filter(r => r.actual_user_id && r.actual_user_id !== userId && !audience.active.has(r.actual_user_id)).map(r => r.token) : []
      if (stale.length) await db.from('mobile_push_tokens').delete().in('token', stale)
      rows = rows.filter(r => !r.actual_user_id || r.actual_user_id === userId || (group !== 'never' && !!audience?.allowed.has(r.actual_user_id)))
      if (!rows.length) return none
    }

    const build = (r: TokenRow) => {
      const lang: PushLocale = (PUSH_LOCALES as readonly string[]).includes(String(r.locale)) ? (r.locale as PushLocale) : 'en'
      const t = TEXT[lang][kind]
      const msg: Msg = {
        title: fill(t.title, vars).slice(0, 120),
        body: fill(t.body, vars).slice(0, 240),
        channel: kind === 'message' ? 'messages' : 'alerts',
        data: { route: ROUTE[kind], kind, ...extra },
        ...(kind === 'message' && extra.contact_id ? { group: `chat.${extra.contact_id}`, ...(r.prefs?.reply === true ? { category: 'message' } : {}) } : {}),
      }
      return { token: r.token, msg }
    }
    const [a, f] = await Promise.all([
      sendApns(rows.filter(r => r.provider === 'apns').map(build)),
      sendFcm(rows.filter(r => r.provider === 'fcm').map(build)),
    ])
    const dead = [...a.dead, ...f.dead]
    if (dead.length) await db.from('mobile_push_tokens').delete().in('token', dead)
    return { devices: rows.length - dead.length, sent: a.sent + f.sent }
  } catch (e) {
    console.error('[mobile-push] send failed:', e instanceof Error ? e.message : e)
    return none
  }
}

/** Admin alerts (support tickets, deletion requests, missed backups) to every admin's app. Never throws. */
export async function sendAdminPush(kind: Extract<MobilePushKind, 'support_ticket' | 'support_reply' | 'deletion_request' | 'backup_stalled' | 'backup_offsite_stalled'>, vars: Vars, extra: Record<string, string> = {}): Promise<void> {
  try {
    const { data } = await supabaseAdmin().from('users').select('id').eq('role', 'admin').eq('is_active', true).limit(20)
    await Promise.all((data || []).map(a => sendMobilePush(a.id as string, kind, vars, extra)))
  } catch (e) {
    console.error('[mobile-push] admin push failed:', e instanceof Error ? e.message : e)
  }
}
