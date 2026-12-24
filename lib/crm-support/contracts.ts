// Contracts & e-signature (roadmap #78) — server side.
//
// Flow: a contract (rendered from a template) is frozen and sent as a
// signing link on WhatsApp (only the SHA-256 of the link token is stored).
// The signer opens /sign/<token>, gets a one-time code on the SAME WhatsApp
// number, verifies it, draws or types a signature and signs. A PDF with the
// contract, the signature and the audit trail (timestamps, IP, device,
// document hash) is stored in the private crm-files bucket and on the
// contact's file library.
import fs from 'fs'
import path from 'path'
import { randomInt } from 'crypto'
import type { NextApiRequest } from 'next'
import { supabaseAdmin } from '../supabase'
import { isAccountSuspended } from '../account-state'
import { checkPlanLimit, getClientIp, hitRateLimit } from '../middleware'
import { insertCodedNotification } from '../notification-codes'
import { hashOtpCode, otpCodeMatches } from '../otp'
import { otpTemplateName, sendOtpTemplate } from '../otp-template'
import { sendTemplateMessage, sendTextMessage } from '../whatsapp'
import { templateForKind } from '../wa-message-templates'
import { isInWindow, phoneVariants, smartSendWAWeb } from '../wa-smart-send'
import { appBaseUrl, businessName } from './server'
import { newToken, sha256Hex } from './hash'
import { pickInstance, providerOf, sendCrmText } from './messaging'
import { newContactFields, recordVisible, type RecordAccess } from '../governance/scope'
import { readCrmFile, uploadCrmFile } from './crm-storage'
import { buildContractPdf, type PdfAuditEvent } from './contract-pdf'
import {
  DEFAULT_EXPIRY_DAYS, OTP_TTL_MS, OTP_TEXT, SEND_TEXT, SIGNED_TEXT, checkOtp, contractDate, effectiveStatus,
  isLanguage, isOpenForSigning, maskPhone, normalizePhone, otpStillValid, type ContractLanguage,
} from './contracts-core'
import { missingVariables, renderTemplate } from './template'
import { newContact } from '../outgoing-webhooks'
import { isMissingDbObject } from '../db-compat'

export type ContractRow = Record<string, any> & {
  id: string; user_id: string; status: string; title: string; body: string; language: string; signer_phone: string
}

const db = () => supabaseAdmin()
export const lang = (c: { language?: string | null }): ContractLanguage => (isLanguage(c.language) ? c.language : 'en')

/** Request metadata kept in the audit trail. */
export function requestMeta(req: NextApiRequest | null | undefined): { ip: string | null; user_agent: string | null } {
  if (!req) return { ip: null, user_agent: null }
  const ua = req.headers['user-agent']
  return { ip: getClientIp(req).slice(0, 64), user_agent: typeof ua === 'string' ? ua.slice(0, 400) : null }
}

export async function logContractEvent(c: { id: string; user_id: string }, type: string, meta: { ip?: string | null; user_agent?: string | null } = {}, data?: Record<string, unknown>) {
  const { error } = await db().from('contract_events').insert({
    contract_id: c.id, user_id: c.user_id, type, ip: meta.ip || null, user_agent: meta.user_agent || null, data: data || null,
  })
  if (error) console.error('[contracts] event insert failed:', error.message)
}

/** Values for the built-in {{variables}}. */
export async function autoVariables(ownerId: string, contact: { name?: string | null; phone?: string | null; email?: string | null } | null, language: ContractLanguage) {
  const { data: owner } = await db().from('users').select('timezone').eq('id', ownerId).maybeSingle()
  return {
    contact_name: contact?.name || '',
    contact_phone: contact?.phone ? `+${String(contact.phone).replace(/[^\d]/g, '')}` : '',
    contact_email: contact?.email || '',
    company_name: await businessName(ownerId),
    date: contractDate(language, (owner as { timezone?: string | null } | null)?.timezone),
  }
}

/** The link token → contract (null when unknown). */
export async function findByToken(token: unknown): Promise<ContractRow | null> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null
  const { data } = await db().from('contracts').select('*').eq('token_hash', sha256Hex(token)).maybeSingle()
  return (data as ContractRow) || null
}

const clampDays = (v: unknown) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) && n > 0 ? Math.min(n, 90) : null }
const pageOf = (c: { id: string }) => `/dashboard/contracts?open=${c.id}`

/**
 * (Re)send the signing link: a new token replaces the old one (old links stop
 * working). Returns the link so the dashboard can copy it when WhatsApp
 * delivery is not possible (e.g. a Cloud API number outside the 24h window).
 * Without `days` / `message` the ones chosen when the contract was made are used.
 */
export async function sendContractLink(c: ContractRow, opts: { actorId?: string; days?: number; message?: string | null; meta?: { ip?: string | null; user_agent?: string | null } } = {}) {
  const token = newToken(24)
  const link = `${appBaseUrl()}/sign/${token}`
  const days = clampDays(opts.days || c.send_days) || DEFAULT_EXPIRY_DAYS
  const message = opts.message || c.send_message || null
  const now = new Date()
  const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString()
  const { data: updated, error } = await db().from('contracts').update({
    token_hash: sha256Hex(token), status: c.status === 'viewed' ? 'viewed' : 'sent', sent_at: now.toISOString(), expires_at: expiresAt,
    otp_hash: null, otp_expires_at: null, otp_attempts: 0, otp_verified_at: null, updated_at: now.toISOString(),
  }).eq('id', c.id).eq('user_id', c.user_id).select('*').single()
  if (error) throw error
  const business = await businessName(c.user_id)
  const text = (message && message.includes('{link}') ? message.replace('{link}', link) : null)
    || (message ? `${message}\n\n${link}` : SEND_TEXT[lang(c)]({ business, title: c.title, link, days }))
  const sent = await sendCrmText({ ownerId: c.user_id, to: c.signer_phone, text, instanceId: c.instance_id, contactId: c.contact_id, sentBy: opts.actorId, typed: !!message,
    messageKind: { kind: 'contracts_link', params: [c.signer_name || '', c.title, link, business] } })
  await logContractEvent(c, 'sent', opts.meta, { delivered: sent.ok, error: sent.error || null, channel: sent.channel || null, expires_at: expiresAt })
  return { contract: updated as ContractRow, link, delivered: sent.ok, error: sent.error || null, code: sent.ok ? null : sent.code || sent.error || null }
}

/** Public view of a contract for the signing page (nothing internal). */
export async function publicView(c: ContractRow) {
  return {
    title: c.title,
    body: c.body,
    language: lang(c),
    status: effectiveStatus(c),
    business: await businessName(c.user_id),
    signer_name: c.signer_name || null,
    phone_masked: maskPhone(c.signer_phone),
    expires_at: c.expires_at || null,
    signed_at: c.signed_at || null,
    otp_verified: otpStillValid(c.otp_verified_at),
    otp_pending: !!c.otp_hash && !!c.otp_expires_at && Date.parse(c.otp_expires_at) > Date.now(),
    body_hash: c.body_hash || null,
  }
}

/** Mark a contract viewed (first open) and log every open. */
export async function markViewed(c: ContractRow, meta: { ip: string | null; user_agent: string | null }) {
  if (!isOpenForSigning(effectiveStatus(c))) return c
  const now = new Date().toISOString()
  if (c.status === 'sent') {
    const { data } = await db().from('contracts').update({ status: 'viewed', viewed_at: now, updated_at: now }).eq('id', c.id).eq('status', 'sent').select('*').maybeSingle()
    if (data) c = data as ContractRow
    await logContractEvent(c, 'viewed', meta)
    await insertCodedNotification({ userId: c.user_id, type: 'info', code: 'contract_opened', params: { title: c.title, who: maskPhone(c.signer_phone) }, title: `Contract "${c.title}" was opened`, body: maskPhone(c.signer_phone), link: pageOf(c) })
  }
  return c
}

// ── One-time code ─────────────────────────────────────────────────────────────

/**
 * Deliver the signing code from the account's own number. WhatsApp Web: a
 * plain message (not stored in the inbox). Cloud API: inside the 24h window a
 * plain message, outside it the account's approved Authentication template
 * (Contracts → approved templates, else the platform's name for code templates).
 */
async function deliverCode(c: ContractRow, code: string, business: string): Promise<{ ok: boolean; error?: string }> {
  const inst = await pickInstance(c.user_id, c.instance_id)
  if (!inst) return { ok: false, error: 'no_instance' }
  const phone = c.signer_phone
  const text = OTP_TEXT[lang(c)]({ business, code })
  // Sent past the message limits and an opt-out, but not for a suspended account.
  if (await isAccountSuspended(c.user_id)) return { ok: false, error: 'account_suspended' }
  try {
    if (providerOf(inst) === 'wa_web') {
      const r = await smartSendWAWeb({ userId: c.user_id, instanceId: inst.id, to: phone, text, source: 'notification', bypassLimits: true, persist: false })
      return r.error && !r.messageId ? { ok: false, error: 'send_failed' } : { ok: true }
    }
    if (!inst.phone_number_id || !inst.access_token) return { ok: false, error: 'instance_not_configured' }
    if (await isInWindow(c.user_id, phone, inst.id)) {
      await sendTextMessage({ phoneNumberId: inst.phone_number_id, accessToken: inst.access_token, to: phone, text })
      return { ok: true }
    }
    const chosen = await templateForKind(c.user_id, { kind: 'contracts_code', params: [code] })
    if (chosen) {
      await sendTemplateMessage({ phoneNumberId: inst.phone_number_id, accessToken: inst.access_token, to: phone, templateName: chosen.name, languageCode: chosen.language, components: chosen.components as never })
      return { ok: true }
    }
    const r = await sendOtpTemplate({ phoneNumberId: inst.phone_number_id, accessToken: inst.access_token, to: phone, templateName: await otpTemplateName(), code })
    return r.sent ? { ok: true } : { ok: false, error: 'template_failed' }
  } catch (e) {
    console.error('[contracts] code delivery failed:', e instanceof Error ? e.message : e)
    return { ok: false, error: 'send_failed' }
  }
}

export type PublicError = { status: number; code: string }

/** Send a new 6-digit code (rate-limited per link and per IP). */
export async function requestCode(c: ContractRow, meta: { ip: string | null; user_agent: string | null }): Promise<{ ok: true } | PublicError> {
  if (!isOpenForSigning(effectiveStatus(c))) return { status: 409, code: 'not_signable' }
  const okToken = await hitRateLimit(`contract-otp:${c.id}`, 5, 3600)
  const okIp = await hitRateLimit(`contract-otp-ip:${meta.ip || 'unknown'}`, 15, 3600)
  if (!okToken || !okIp) return { status: 429, code: 'rate_limited' }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const business = await businessName(c.user_id)
  const sent = await deliverCode(c, code, business)
  if (!sent.ok) {
    await logContractEvent(c, 'otp_failed', meta, { reason: `delivery:${sent.error}` })
    return { status: 502, code: 'otp_not_delivered' }
  }
  await db().from('contracts').update({
    otp_hash: hashOtpCode(code), otp_expires_at: new Date(Date.now() + OTP_TTL_MS).toISOString(), otp_attempts: 0, otp_verified_at: null, updated_at: new Date().toISOString(),
  }).eq('id', c.id)
  await logContractEvent(c, 'otp_sent', meta, { to: maskPhone(c.signer_phone) })
  return { ok: true }
}

/** Check a code; 5 wrong tries burn it. */
export async function verifyCode(c: ContractRow, code: unknown, meta: { ip: string | null; user_agent: string | null }): Promise<{ ok: true } | PublicError> {
  if (!isOpenForSigning(effectiveStatus(c))) return { status: 409, code: 'not_signable' }
  if (!(await hitRateLimit(`contract-verify-ip:${meta.ip || 'unknown'}`, 30, 3600))) return { status: 429, code: 'rate_limited' }
  const value = typeof code === 'string' ? code.replace(/\D/g, '') : ''
  const result = checkOtp({ otp_hash: c.otp_hash, otp_expires_at: c.otp_expires_at, otp_attempts: c.otp_attempts }, /^\d{6}$/.test(value) && otpCodeMatches(value, c.otp_hash))
  if (result === 'ok') {
    const now = new Date().toISOString()
    await db().from('contracts').update({ otp_verified_at: now, otp_hash: null, otp_expires_at: null, updated_at: now }).eq('id', c.id)
    await logContractEvent(c, 'otp_verified', meta)
    return { ok: true }
  }
  if (result === 'wrong') {
    await db().from('contracts').update({ otp_attempts: (c.otp_attempts || 0) + 1 }).eq('id', c.id)
    await logContractEvent(c, 'otp_failed', meta, { reason: 'wrong_code' })
  }
  return { status: result === 'wrong' ? 400 : 410, code: `otp_${result}` }
}

// ── Signing ──────────────────────────────────────────────────────────────────
let fontCache: { regular: Uint8Array; bold: Uint8Array } | null = null

/** DejaVu Sans (Latin + Arabic + Turkish): from the deploy bundle, else from the site's /fonts. */
export async function loadPdfFonts(): Promise<{ regular: Uint8Array; bold: Uint8Array }> {
  if (fontCache) return fontCache
  const read = async (file: string) => {
    for (const dir of [path.join(process.cwd(), 'public', 'fonts'), path.join(__dirname, '..', '..', 'public', 'fonts')]) {
      try { return new Uint8Array(fs.readFileSync(path.join(dir, file))) } catch { /* next */ }
    }
    const r = await fetch(`${appBaseUrl()}/fonts/${file}`)
    if (!r.ok) throw new Error(`font ${file} unavailable (${r.status})`)
    return new Uint8Array(await r.arrayBuffer())
  }
  fontCache = { regular: await read('DejaVuSans.ttf'), bold: await read('DejaVuSans-Bold.ttf') }
  return fontCache
}

export async function signContract(c: ContractRow, input: {
  name: string; method: 'draw' | 'type'; png?: Uint8Array | null; typed?: string | null
}, meta: { ip: string | null; user_agent: string | null }): Promise<{ ok: true } | PublicError> {
  if (!isOpenForSigning(effectiveStatus(c))) return { status: 409, code: 'not_signable' }
  if (!otpStillValid(c.otp_verified_at)) return { status: 403, code: 'otp_required' }
  const now = new Date()
  const signedAt = now.toISOString()
  // Claim the contract first so a double submit cannot sign twice.
  const { data: claimed } = await db().from('contracts').update({
    status: 'signed', signed_at: signedAt, signer_name: input.name, signature_method: input.method,
    typed_signature: input.method === 'type' ? input.typed : null, signer_ip: meta.ip, signer_user_agent: meta.user_agent,
    token_hash: c.token_hash, updated_at: signedAt,
  }).eq('id', c.id).in('status', ['sent', 'viewed']).select('*').maybeSingle()
  if (!claimed) return { status: 409, code: 'not_signable' }
  const signed = claimed as ContractRow
  await logContractEvent(signed, 'signed', meta, { method: input.method, name: input.name })

  // PDF + storage are best-effort after the signature is recorded: a failure
  // is logged and the PDF can be regenerated from the stored data.
  if (input.method === 'draw' && input.png) {
    await uploadCrmFile(`${signed.user_id}/contracts/${signed.id}-signature.png`, Buffer.from(input.png), 'image/png', { upsert: true })
  }
  try {
    await generateSignedPdf(signed, input.method === 'draw' && input.png ? { method: 'draw', png: input.png } : { method: 'type', text: input.typed || input.name })
  } catch (e) {
    console.error('[contracts] signed PDF failed:', e instanceof Error ? e.message : e)
  }
  const business = await businessName(signed.user_id)
  await sendCrmText({ ownerId: signed.user_id, to: signed.signer_phone, text: SIGNED_TEXT[lang(signed)]({ business, title: signed.title }), instanceId: signed.instance_id, contactId: signed.contact_id,
    messageKind: { kind: 'contracts_signed', params: [input.name, signed.title, business] } })
  await insertCodedNotification({ userId: signed.user_id, type: 'success', code: 'contract_signed', params: { title: signed.title, who: `${input.name} · ${maskPhone(signed.signer_phone)}` }, title: `Contract "${signed.title}" was signed`, body: `${input.name} · ${maskPhone(signed.signer_phone)}`, link: pageOf(signed) })
  if (signed.created_by && signed.created_by !== signed.user_id) {
    await insertCodedNotification({ userId: signed.created_by, type: 'success', code: 'contract_signed', params: { title: signed.title, who: input.name }, title: `Contract "${signed.title}" was signed`, body: input.name, link: pageOf(signed) })
  }
  return { ok: true }
}

/** Build, store and attach the signed PDF (also used to regenerate one). */
export async function generateSignedPdf(c: ContractRow, signature: { method: 'draw'; png: Uint8Array } | { method: 'type'; text: string }) {
  const { data: evs } = await db().from('contract_events').select('type, ip, user_agent, data, created_at').eq('contract_id', c.id).order('created_at')
  const events: PdfAuditEvent[] = (evs || []).filter(e => e.type !== 'downloaded').map(e => ({
    type: e.type, at: e.created_at, ip: e.ip, user_agent: e.user_agent,
    detail: e.type === 'otp_sent' ? (e.data?.to ? String(e.data.to) : null) : e.type === 'otp_failed' ? String(e.data?.reason || '') : null,
  }))
  const pdf = await buildContractPdf({
    contractId: c.id, title: c.title, body: c.body, language: lang(c), businessName: await businessName(c.user_id),
    signerName: c.signer_name || '', signerPhoneMasked: maskPhone(c.signer_phone), signedAt: c.signed_at || new Date().toISOString(),
    signature, bodyHash: c.body_hash || sha256Hex(c.body), events, fonts: await loadPdfFonts(),
  })
  const hash = sha256Hex(pdf)
  const objectPath = `${c.user_id}/contracts/${c.id}.pdf`
  const ok = await uploadCrmFile(objectPath, Buffer.from(pdf), 'application/pdf', { upsert: true })
  if (!ok) throw new Error('upload failed')
  await db().from('contracts').update({ signed_pdf_path: objectPath, signed_pdf_hash: hash, updated_at: new Date().toISOString() }).eq('id', c.id)
  if (c.contact_id) {
    const name = `${c.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 180) || 'contract'}.pdf`
    const { data: existing } = await db().from('contact_files').select('id').eq('contract_id', c.id).limit(1)
    if (!existing?.length) {
      const { error } = await db().from('contact_files').insert({
        user_id: c.user_id, contact_id: c.contact_id, name, mime_type: 'application/pdf', size_bytes: pdf.length,
        category: 'contract', source: 'contract', storage_path: objectPath, contract_id: c.id, note: `SHA-256 ${hash}`,
      })
      if (error) console.error('[contracts] contact file insert failed:', error.message)
    }
  }
  return { path: objectPath, hash, size: pdf.length }
}

/** Rebuild a missing signed PDF (the drawn signature is kept next to it). */
export async function regenerateSignedPdf(c: ContractRow) {
  if (c.status !== 'signed') return null
  if (c.signature_method === 'draw') {
    const png = await readCrmFile(`${c.user_id}/contracts/${c.id}-signature.png`)
    if (!png) return null
    return generateSignedPdf(c, { method: 'draw', png: new Uint8Array(png) })
  }
  return generateSignedPdf(c, { method: 'type', text: c.typed_signature || c.signer_name || '' })
}

export async function declineContract(c: ContractRow, reason: string | null, meta: { ip: string | null; user_agent: string | null }): Promise<{ ok: true } | PublicError> {
  if (!isOpenForSigning(effectiveStatus(c))) return { status: 409, code: 'not_signable' }
  const now = new Date().toISOString()
  const { data } = await db().from('contracts').update({ status: 'declined', declined_reason: reason, updated_at: now })
    .eq('id', c.id).in('status', ['sent', 'viewed']).select('*').maybeSingle()
  if (!data) return { status: 409, code: 'not_signable' }
  await logContractEvent(c, 'declined', meta, reason ? { reason } : undefined)
  await insertCodedNotification({ userId: c.user_id, type: 'warning', code: 'contract_declined', params: { title: c.title, who: reason || maskPhone(c.signer_phone) }, title: `Contract "${c.title}" was declined`, body: reason || maskPhone(c.signer_phone), link: pageOf(c) })
  return { ok: true }
}

/** Cron: sent / viewed contracts whose link expired. */
export async function expireContracts(now: Date): Promise<number> {
  const at = now.toISOString()
  const failed = (error: { message: string }) => { if (!isMissingDbObject(error)) console.error('[contracts] expire failed:', error.message) }
  const { data: due, error } = await db().from('contracts').select('id').in('status', ['sent', 'viewed']).lt('expires_at', at).order('expires_at').limit(200)
  if (error) { failed(error); return 0 }
  if (!due?.length) return 0
  // Again with the conditions: one may have been signed or sent again meanwhile.
  const { data, error: updError } = await db().from('contracts').update({ status: 'expired', updated_at: at })
    .in('id', due.map(c => c.id)).in('status', ['sent', 'viewed']).lt('expires_at', at).select('id, user_id')
  if (updError) { failed(updError); return 0 }
  if (data?.length) {
    const { error: evError } = await db().from('contract_events').insert(data.map(c => ({ contract_id: c.id, user_id: c.user_id, type: 'expired' })))
    if (evError) failed(evError)
  }
  return data?.length || 0
}

// ── Creating contracts (dashboard + public API) ──────────────────────────────
export interface CreateContractInput {
  template_id?: unknown
  title?: unknown
  body?: unknown
  contact_id?: unknown
  phone?: unknown
  signer_name?: unknown
  language?: unknown
  variables?: unknown
  instance_id?: unknown
  /** Kept for the send (now or later from the draft). */
  expires_days?: unknown
  message?: unknown
}

export type CreateResult = { ok: true; contract: ContractRow } | { ok: false; status: number; error: string; code: string; missing?: string[] }

const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

/** Contact of the account by id, or by phone (created when missing, best-effort). One that is not open to the caller is not used. */
async function resolveContact(ownerId: string, contactId: unknown, phone: string | null, name: string | null, access: RecordAccess): Promise<{ id: string | null; name: string | null; phone: string | null; email: string | null } | null> {
  if (typeof contactId === 'string' && uuidRe.test(contactId)) {
    const { data } = await db().from('contacts').select('id, name, phone, email').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
    return data && await recordVisible(access, 'contact', data.id) ? data : null
  }
  if (!phone) return null
  const { data: found } = await db().from('contacts').select('id, name, phone, email').eq('user_id', ownerId).in('phone', phoneVariants(phone)).limit(1)
  if (found?.[0]) return await recordVisible(access, 'contact', found[0].id) ? found[0] : { id: null, name, phone, email: null }
  // Respect the plan's contact limit: over it, the contract goes out without a saved contact.
  const room = await checkPlanLimit(ownerId, 'contacts')
  if (!room.allowed) return { id: null, name, phone, email: null }
  const { data: created, error } = await db().from('contacts').insert({ user_id: ownerId, phone, name: name || null, ...newContactFields(access), source: 'manual', source_detail: { form: 'contract' } }).select('id, name, phone, email').maybeSingle()
  if (error) console.warn('[contracts] contact create skipped:', error.message)
  if (created) await newContact(ownerId, created, 'contract')
  return created || { id: null, name, phone, email: null }
}

export async function createContract(ownerId: string, actorId: string | null, input: CreateContractInput, opts: { access: RecordAccess; allowMissing?: boolean }): Promise<CreateResult> {
  let template: { id: string; name: string; body: string; language: string } | null = null
  if (input.template_id !== undefined && input.template_id !== null && input.template_id !== '') {
    if (typeof input.template_id !== 'string' || !uuidRe.test(input.template_id)) return { ok: false, status: 400, error: 'Invalid template_id', code: 'invalid_template' }
    const { data } = await db().from('contract_templates').select('id, name, body, language').eq('id', input.template_id).eq('user_id', ownerId).maybeSingle()
    if (!data) return { ok: false, status: 404, error: 'Template not found', code: 'template_not_found' }
    template = data
  }
  const rawBody = text(input.body, 50_000) ?? template?.body ?? null
  if (!rawBody) return { ok: false, status: 400, error: 'body or template_id is required', code: 'body_required' }
  const title = text(input.title, 200) ?? template?.name ?? null
  if (!title) return { ok: false, status: 400, error: 'title is required', code: 'title_required' }
  const language: ContractLanguage = isLanguage(input.language) ? input.language : isLanguage(template?.language) ? (template!.language as ContractLanguage) : 'en'

  const signerName = text(input.signer_name, 120)
  const phoneIn = normalizePhone(input.phone)
  const contact = await resolveContact(ownerId, input.contact_id, phoneIn, signerName, opts.access)
  if (input.contact_id && !contact) return { ok: false, status: 404, error: 'Contact not found', code: 'contact_not_found' }
  const phone = phoneIn || normalizePhone(contact?.phone)
  if (!phone) return { ok: false, status: 400, error: 'A valid WhatsApp phone number with the country code is required', code: 'phone_required' }

  const vars: Record<string, string> = { ...(await autoVariables(ownerId, contact ? { ...contact, phone } : { phone }, language)) }
  if (input.variables && typeof input.variables === 'object' && !Array.isArray(input.variables)) {
    for (const [k, v] of Object.entries(input.variables as Record<string, unknown>).slice(0, 100)) {
      if (typeof v === 'string' || typeof v === 'number') vars[k.slice(0, 60)] = String(v).slice(0, 2000)
    }
  }
  if (signerName && !vars.contact_name) vars.contact_name = signerName
  const missing = missingVariables(rawBody, vars)
  if (missing.length && !opts.allowMissing) return { ok: false, status: 400, error: `Missing values for: ${missing.join(', ')}`, code: 'missing_variables', missing }
  const body = renderTemplate(rawBody, vars)

  let instanceId: string | null = null
  if (typeof input.instance_id === 'string' && uuidRe.test(input.instance_id)) {
    const { data: inst } = await db().from('whatsapp_instances').select('id').eq('id', input.instance_id).eq('user_id', ownerId).maybeSingle()
    instanceId = inst?.id || null
  }

  const { data, error } = await db().from('contracts').insert({
    user_id: ownerId, template_id: template?.id || null, contact_id: contact?.id || null, instance_id: instanceId,
    title, body, variables: vars, language, status: 'draft', signer_name: signerName || contact?.name || null, signer_phone: phone,
    body_hash: sha256Hex(body), created_by: actorId, send_days: clampDays(input.expires_days), send_message: text(input.message, 1500),
  }).select('*').single()
  if (error) throw error
  await logContractEvent(data as ContractRow, 'created', {}, { by: actorId, template: template?.name || null })
  return { ok: true, contract: data as ContractRow }
}

/** Row for lists / API responses (no secrets). */
export function contractSummary(c: ContractRow) {
  return {
    id: c.id, title: c.title, status: effectiveStatus(c), language: c.language, contact_id: c.contact_id, template_id: c.template_id,
    signer_name: c.signer_name, signer_phone: c.signer_phone, sent_at: c.sent_at, viewed_at: c.viewed_at, signed_at: c.signed_at,
    expires_at: c.expires_at, declined_reason: c.declined_reason, has_pdf: !!c.signed_pdf_path, signed_pdf_hash: c.signed_pdf_hash,
    send_days: c.send_days || null, send_message: c.send_message || null,
    body_hash: c.body_hash, signature_method: c.signature_method, created_at: c.created_at, updated_at: c.updated_at,
  }
}

