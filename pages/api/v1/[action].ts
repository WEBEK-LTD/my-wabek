import { smartSend, smartSendWAWeb, resolveProvider, isInWindow, checkSendAllowed, contactIdByPhone, phoneVariants, CODE_TEXT } from '@/lib/wa-smart-send'
import { noCodeTemplate, type OtpTemplateAttempt } from '@/lib/otp-template'
import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { handleCors, rateLimitAsync, rateLimitByKey, checkPlanLimit, contactLimitError } from '@/lib/middleware'
import {
  authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, ApiKeyPermission,
  PLAN_NO_API_ERROR, permissionDeniedError, apiAuthMemberCan, MEMBER_FORBIDDEN_ERROR,
} from '@/lib/api-key-auth'
import type { MemberArea } from '@/lib/auth'
import { insertMessage } from '@/lib/message-insert'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { recordContactSource } from '@/lib/crm/source'
import { apiSendContext, withApiSendLog } from '@/lib/message-logs/record'
import { getAllowedInstances } from '@/lib/inbox-access'
import { apiRecordAccess, applyAccess, CUSTOMER_NOT_OPEN, newContactFields, recipientOutOfScope, rowInAccess } from '@/lib/governance/scope'
import { isApiPhone, phoneDigits } from '@/lib/api-params'

// Per-IP ceiling before authentication (slows key guessing), then the
// per-API-key limit. Both are shared across serverless instances and answer
// 429 with a Retry-After header.
const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const KEY_LIMIT = { maxRequests: 100, windowMs: 60 * 1000 }
/** Longest value of one template variable. */
const MAX_TEMPLATE_VALUE = 1024

// Permission each action needs on an API key (api_keys.permissions).
function requiredPermission(method: string | undefined, action: string): ApiKeyPermission | null {
  switch (action) {
    case 'send': case 'message-status': case 'instances': case 'whmcs-webhook': return 'send'
    case 'contacts': return method === 'GET' ? 'contacts:read' : 'contacts:write'
    case 'contacts-opt-out': case 'opt-out': return 'contacts:write'
    case 'otp': case 'otp-verify': return 'otp'
    default: return null
  }
}

// Dashboard section a team member needs for each action when calling with
// their session (JWT): sending and codes are campaigns work, contacts are
// contacts, numbers are numbers.
function memberArea(action: string): MemberArea | null {
  switch (action) {
    case 'send': case 'message-status': case 'otp': case 'otp-verify': case 'whmcs-webhook': return 'campaigns'
    case 'contacts': case 'contacts-opt-out': case 'opt-out': return 'contacts'
    case 'instances': return 'instances'
    default: return null
  }
}

// Auth: `X-API-Key: <key>` or `Authorization: Bearer <key|session JWT>`.
// `?api_key=` still works for existing installs (deprecated, logged) unless
// ALLOW_QUERY_API_KEY=0.

/**
 * The verification code of an OTP send: the `code` field (4-8 digits), or
 * the code found in `message` when the caller says `type: "otp"`. Null for
 * every other message.
 */
function otpCode(body: Record<string, any>): string | null {
  const explicit = typeof body.code === 'string' || typeof body.code === 'number' ? String(body.code).trim() : ''
  if (/^\d{4,8}$/.test(explicit)) return explicit
  if (body.type === 'otp' && typeof body.message === 'string') {
    const match = body.message.match(/\b(\d{4,8})\b/)
    if (match) return match[1]
  }
  return null
}

type IdemClaim = { state: 'claimed' | 'busy' | 'off' } | { state: 'done'; response: unknown }

/**
 * Takes an Idempotency-Key for this request. A key is kept for 24 hours; an
 * older entry is taken over in one step, so that two equal requests can never
 * both get it.
 */
async function claimIdempotencyKey(db: ReturnType<typeof supabaseAdmin>, userId: string, key: string): Promise<IdemClaim> {
  const off = (what: string, e: { message: string; code?: string }): IdemClaim => {
    if (isMissingDbObject(e)) warnMissingOnce('api_idempotency_keys', e)
    else console.error(`[v1/send] idempotency ${what} failed (sending without it):`, e.message)
    return { state: 'off' }
  }
  const { error } = await db.from('api_idempotency_keys').insert({ user_id: userId, key })
  if (!error) return { state: 'claimed' }
  // Only a unique violation means the key was used before.
  if (error.code !== '23505') return off('claim', error)
  const dayAgo = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const { data: taken, error: takeErr } = await db.from('api_idempotency_keys')
    .update({ response: null, created_at: new Date().toISOString() })
    .eq('user_id', userId).eq('key', key).lt('created_at', dayAgo).select('key')
  if (takeErr) return off('takeover', takeErr)
  if (taken?.length) return { state: 'claimed' }
  const { data: prior, error: priorErr } = await db.from('api_idempotency_keys').select('response').eq('user_id', userId).eq('key', key).maybeSingle()
  if (priorErr) return off('lookup', priorErr)
  return prior?.response ? { state: 'done', response: prior.response } : { state: 'busy' }
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (!(await ipLimiter(req, res))) return

  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key' })
  // Message logs: failed send / otp requests are recorded with this key (withApiSendLog below).
  const logCtx = apiSendContext(req)
  logCtx.userId = auth.userId
  logCtx.apiKeyId = auth.keyId || null
  if (req.query.action === 'otp') logCtx.content = '' // never log the code request body

  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, KEY_LIMIT))) return

  const { action } = req.query
  const db = supabaseAdmin()

  if (!(await apiPlanAllowed(auth))) { logCtx.errorCode = 'plan_no_api'; return res.status(403).json(PLAN_NO_API_ERROR) }

  const needed = requiredPermission(req.method, String(action || ''))
  if (needed && !apiKeyHasPermission(auth, needed)) { logCtx.errorCode = 'permission_denied'; return res.status(403).json(permissionDeniedError(needed)) }
  // Team members using their dashboard session: same limits as in the dashboard.
  const area = memberArea(String(action || ''))
  if (area && !(await apiAuthMemberCan(auth, area, String(req.method || 'GET')))) {
    return res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' })
  }

  // ── Robust body parsing ─────────────────────────────────────────────
  // Some HTTP clients (e.g. PHP cURL with the wrong Content-Type, or
  // form-encoded posts) result in `req.body` being a raw string, or the
  // values being nested under `fields` / sent with different casing.
  // Normalize everything into a single plain object so handlers below
  // can rely on `req.body.<field>` always working.
  let body: Record<string, any> = req.body
  if (typeof body === 'string') {
    try { body = JSON.parse(body) } catch { body = {} }
  }
  if (!body || typeof body !== 'object') body = {}
  // Also fall back to query-string params (?phone=..., ?to=..., etc.)
  const { api_key: _k, key: _k2, ...queryParams } = req.query
  body = { ...queryParams, ...body }
  delete body.api_key
  req.body = body

  // Accept "phone" and "to" interchangeably across all actions in this file
  if (!body.phone && body.to) body.phone = body.to
  if (!body.to && body.phone) body.to = body.phone

  // POST /api/v1/send - Send a message
  if (req.method === 'POST' && action === 'send') {
    const { to, message, instance_id } = req.body
    // A key that cannot be used is refused: ignored, a retry would send the message twice.
    const idemHeader = Array.isArray(req.headers['idempotency-key']) ? req.headers['idempotency-key'][0] : req.headers['idempotency-key']
    if (idemHeader !== undefined && !/^[A-Za-z0-9._:-]{8,100}$/.test(idemHeader)) {
      logCtx.errorCode = 'validation'
      return res.status(400).json({ error: 'Idempotency-Key must have 8-100 characters: letters, digits, ". _ : -"', code: 'invalid_idempotency_key' })
    }
    if (!to || !message || typeof to !== 'string' || typeof message !== 'string') { logCtx.errorCode = 'validation'; return res.status(400).json({ error: 'to and message required' }) }

    // Get instance — specific or first available (any status)
    let instanceQuery = db.from('whatsapp_instances').select('*')
      .eq('user_id', auth.userId)
    if (instance_id) {
      instanceQuery = instanceQuery.eq('id', instance_id)
    }
    // Dashboard session of a team member: only the numbers they may use.
    const ownNumbers = auth.actualUserId ? await getAllowedInstances(db, auth.actualUserId, auth.userId) : null
    if (ownNumbers) instanceQuery = instanceQuery.in('id', ownNumbers)
    const { data: instances } = await instanceQuery.order('created_at', { ascending: true }).limit(instance_id ? 1 : 50)
    // Prefer the account's default connected number, then any connected, then any
    const instance = instances?.find(i => i.is_default && i.status === 'connected')
      || instances?.find(i => i.status === 'connected')
      || instances?.[0] || null

    if (!instance) {
      logCtx.errorCode = 'no_instance'
      return res.status(404).json({ error: 'No connected WhatsApp instance' })
    }
    logCtx.instanceId = instance.id
    if (await recipientOutOfScope(await apiRecordAccess(auth), { phone: to, instance_id: instance.id })) { logCtx.errorCode = 'customer_not_open'; return res.status(400).json(CUSTOMER_NOT_OPEN) }

    // Plan limit + opt-out, checked once here because some paths below send
    // templates directly (the inner smartSend calls are told it is done).
    const guard = await checkSendAllowed(auth.userId, to)
    if (!guard.allowed) return res.status(403).json({ error: guard.error, code: guard.code })

    // Optional Idempotency-Key: a retried request with the same key returns
    // the first result instead of sending the message twice.
    let idemKey = idemHeader || null
    if (idemKey) {
      // Best effort: if api_idempotency_keys (migration 031) is missing or
      // unreachable, the send goes ahead without idempotency (old behaviour)
      // instead of failing with 409.
      const claim = await claimIdempotencyKey(db, auth.userId, idemKey)
      if (claim.state === 'done') return res.status(200).json({ ...(claim.response as object), idempotent_replay: true })
      if (claim.state === 'busy') return res.status(409).json({ error: 'A request with this Idempotency-Key is still in progress', code: 'idempotency_in_progress' })
      if (claim.state === 'off') idemKey = null
    }
    const releaseIdem = async () => {
      if (idemKey) await db.from('api_idempotency_keys').delete().eq('user_id', auth.userId).eq('key', idemKey).is('response', null)
    }
    const respondSent = async (payload: Record<string, unknown>) => {
      if (idemKey) await db.from('api_idempotency_keys').update({ response: payload }).eq('user_id', auth.userId).eq('key', idemKey)
      return res.status(200).json(payload)
    }

    const { unreachableLately } = await import('@/lib/otp-delivery')
    const unreachable = unreachableLately(db, auth.userId, to) // read now, before this message is the last one
    try {
      let result: { messageId?: string | null; error?: string; errorCode?: string } | undefined
      // true when smartSend / smartSendWAWeb already stored the message row
      let saved = false
      // A verification code is never kept in the chat or the logs.
      let stored = otpCode(body) ? CODE_TEXT : message
      if (resolveProvider(instance) === 'wa_web') {
        result = await smartSendWAWeb({ userId: auth.userId, instanceId: instance.id, to, text: stored, recipientText: message, source: 'api', apiKeyId: auth.keyId, bypassLimits: true /* checked above */ })
        saved = true
      } else if (otpCode(body)) {
        // A sign-in code (`type: "otp"` or a `code` field): always through the
        // approved Authentication template, which WhatsApp delivers inside or
        // outside the 24h window. Plain text is only a fallback inside the
        // window, when no Authentication template works on this account.
        const code = otpCode(body) as string
        const { otpTemplateName, sendOtpTemplate } = await import('@/lib/otp-template')
        const otpResult = await sendOtpTemplate({
          phoneNumberId: instance.phone_number_id,
          accessToken:   instance.access_token,
          to,
          templateName:  await otpTemplateName(),
          code,
        })
        if (otpResult.sent) {
          result = { messageId: otpResult.messageId }
        } else {
          const inWindow = await isInWindow((instance as any)?.user_id || (instance as any)?.userId || '', to, (instance as any)?.id || '')
          if (!inWindow) {
            logCtx.errorCode = lastCode(otpResult.attempts) || 'template_failed'
            await releaseIdem(); return res.status(422).json({
              error: 'Failed to deliver the verification code',
              detail: codeNotSentText(otpResult.attempts),
              code: 'template_failed', ...(noCodeTemplate(otpResult.attempts) ? { reason: 'otp_template_missing' } : {}),
              attempts: otpResult.attempts,
            })
          }
          console.error('[v1/send] OTP template failed, sending text inside the 24h window:', JSON.stringify(otpResult.attempts))
          result = await smartSend({ userId: auth.userId, instanceId: instance.id, phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to: to, text: stored, recipientText: message, source: 'api', apiKeyId: auth.keyId, bypassLimits: true /* checked above */ })
          saved = true
        }
      } else {
        // Outside the 24h customer-service window, WhatsApp requires an
        // approved TEMPLATE message — plain text cannot be delivered.
        // Sending a generic "broadcast_notification" template here would
        // deliver the WRONG message to the recipient (not the intended
        // text), so we reject with clear guidance instead.
        const inWindow = await isInWindow((instance as any)?.user_id || (instance as any)?.userId || '', to, (instance as any)?.id || '')
        if (!inWindow) {
          // OTP/verification messages are designed to bypass the 24h window
          // entirely via an Authentication template. If the message text
          // contains a numeric code, send it through the OTP template
          // automatically instead of rejecting or sending an unrelated
          // broadcast template.
          // Legacy heuristic, kept ONLY for old integrations that send codes as
          // plain text without `type`. Any caller that declares a `type` (e.g.
          // "notification") or names a `template` never goes down this path —
          // otherwise order numbers/totals would be sent as fake OTP codes.
          const legacyUntyped = !body.type && !body.template
          const codeMatch = legacyUntyped && message.length <= 300 && /code|otp|verif|رمز|كود|تحقق/i.test(message)
            ? message.match(/\b(\d{4,8})\b/)
            : null
          if (codeMatch) {
            const { otpTemplateName, sendOtpTemplate } = await import('@/lib/otp-template')
            const otpResult = await sendOtpTemplate({
              phoneNumberId: instance.phone_number_id,
              accessToken:   instance.access_token,
              to,
              templateName:  await otpTemplateName(),
              code:          codeMatch[1],
            })

            if (otpResult.sent) {
              result = { messageId: otpResult.messageId }
              stored = CODE_TEXT
            } else {
              logCtx.errorCode = lastCode(otpResult.attempts) || 'outside_window'
              await releaseIdem(); return res.status(422).json({
                error: 'Failed to deliver message outside the 24h window',
                code: 'outside_window',
                detail: codeNotSentText(otpResult.attempts),
                ...(noCodeTemplate(otpResult.attempts) ? { reason: 'otp_template_missing' } : {}),
                attempts: otpResult.attempts,
              })
            }
          } else {
            // Not an OTP code. Outside the window we still need an approved
            // TEMPLATE to deliver anything. Use either:
            //  - an explicit `template` + `template_params` provided by the caller, or
            //  - the platform's marketing template, but only in the form that carries
            //    the caller's whole text ({{customer_name}} + {{offer_details}}).
            // Never a template that says something else than the caller wrote.
            // The account's monthly budget for templates (Messaging costs); codes are never held back.
            const { budgetBlocks } = await import('@/lib/number-health/server/costs')
            if (await budgetBlocks(auth.userId, to, 'marketing')) {
              logCtx.errorCode = 'budget_cap'
              await releaseIdem(); return res.status(403).json({ error: 'Monthly messaging budget reached', code: 'budget_cap' })
            }
            const { sendTemplateMessage } = await import('@/lib/whatsapp')
            const { getTemplateName } = await import('@/lib/wa-smart-send')

            const explicitTemplate: string | undefined = body.template
            const customerName: string = body.template_params?.customer_name || body.customer_name || 'Customer'
            // Sanitize for use as a Meta template parameter (no newlines/tabs/4+ spaces)
            const offerDetails: string = message.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim()
            if (!explicitTemplate && offerDetails.length > MAX_TEMPLATE_VALUE) {
              logCtx.errorCode = 'outside_window'
              await releaseIdem(); return res.status(422).json({
                error: 'Recipient is outside the 24-hour messaging window', code: 'outside_window',
                detail: `Plain text cannot be delivered outside the 24h window, and the text is too long for a template (max ${MAX_TEMPLATE_VALUE} characters). Pass an approved "template" with "template_params".`,
              })
            }

            const templateName = explicitTemplate || await getTemplateName('MARKETING')

            // Build component variants to try -- different Marketing templates may
            // use a NAMED parameter (e.g. {{customer_name}}) or a POSITIONAL one
            // ({{1}}). Also try "en" and "en_US" since approved language can vary.
            let variantList: { label: string; components: any[] }[]
            if (explicitTemplate && Array.isArray(body.template_params)) {
              // Positional parameters: ["Ahmed", "#4821"] → {{1}}, {{2}}
              const params = (body.template_params as unknown[]).slice(0, 20).map(v => ({ type: 'text', text: String(v).slice(0, 1024) }))
              variantList = [
                { label: 'positional params (explicit)', components: [{ type: 'body', parameters: params }] },
              ]
            } else if (explicitTemplate && body.template_params && typeof body.template_params === 'object') {
              const params = Object.entries(body.template_params).slice(0, 20).map(([k, v]) => ({
                type: 'text', parameter_name: k, text: String(v).slice(0, 1024),
              }))
              variantList = [
                { label: 'named params (explicit)', components: [{ type: 'body', parameters: params }] },
              ]
            } else {
              variantList = [
                // A template named without parameters: most likely it has none.
                ...(explicitTemplate ? [{ label: 'no params', components: [] }] : []),
                { label: '2 named params: customer_name + offer_details', components: [{ type: 'body', parameters: [
                  { type: 'text', parameter_name: 'customer_name', text: customerName },
                  { type: 'text', parameter_name: 'offer_details', text: offerDetails.slice(0, MAX_TEMPLATE_VALUE) },
                ] }] },
                // Only for a template the caller chose: these leave the text out.
                ...(explicitTemplate ? [
                  { label: 'named param: customer_name', components: [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'customer_name', text: customerName }] }] },
                  { label: 'positional {{1}}',           components: [{ type: 'body', parameters: [{ type: 'text', text: customerName }] }] },
                ] : []),
              ]
            }

            // Caller may name the template's approved language (e.g. "ar");
            // otherwise try the common defaults.
            const requestedLang = typeof body.template_language === 'string' && /^[a-z]{2,3}(_[A-Z]{2,4})?$/.test(body.template_language)
              ? body.template_language
              : null
            const { templateLanguageOrder } = await import('@/lib/wa-smart-send')
            const { withCustomerWord } = await import('@/lib/campaign-text')
            // The given language first, then 'ar' -> 'en' -> 'en_US'
            const tmplLanguages = templateLanguageOrder(requestedLang)
            const tmplAttempts: { language: string; components: string; ok: boolean; status?: number; error?: string }[] = []
            let sent = false
            let paramsNeeded: number | null = null // what Meta says the template takes

            for (const language of tmplLanguages) {
              for (const variant of variantList) {
                try {
                  const tmplResult: any = await sendTemplateMessage({
                    phoneNumberId: instance.phone_number_id,
                    accessToken:   instance.access_token,
                    to,
                    templateName,
                    languageCode: language,
                    components: explicitTemplate ? variant.components : withCustomerWord(variant.components, language),
                  })
                  result = { messageId: tmplResult?.messages?.[0]?.id }
                  tmplAttempts.push({ language, components: variant.label, ok: true })
                  sent = true
                  break
                } catch (tmplErr: any) {
                  const status = tmplErr?.response?.status
                  const errMsg = tmplErr?.response?.data?.error?.message || tmplErr?.message || 'Unknown error'
                  tmplAttempts.push({ language, components: variant.label, ok: false, status, error: errMsg })
                  const wanted = /expected number of params \((\d+)\)/i.exec(String(tmplErr?.response?.data?.error?.error_data?.details || errMsg))
                  if (wanted && tmplErr?.response?.data?.error?.code === 132000) paramsNeeded = Number(wanted[1])
                  // 132001: no template in this language - other shapes cannot help
                  if (tmplErr?.response?.data?.error?.code === 132001) break
                }
              }
              if (sent) break
            }

            if (!sent) {
              const lastAttempt = tmplAttempts[tmplAttempts.length - 1]
              if (explicitTemplate && paramsNeeded !== null) {
                logCtx.errorCode = 'template_params'
                await releaseIdem(); return res.status(422).json({
                  error: `The template "${templateName}" needs ${paramsNeeded} value(s) in "template_params"`,
                  code: 'template_params', params_needed: paramsNeeded, attempts: tmplAttempts,
                })
              }
              logCtx.errorCode = 'outside_window'
              await releaseIdem(); return res.status(422).json({
                error: 'Recipient is outside the 24-hour messaging window',
                code: 'outside_window',
                detail: explicitTemplate
                  ? `Plain text cannot be delivered outside the 24h window. The template "${templateName}" could not be sent. Last error: ${lastAttempt?.error || 'Unknown error'}. Check that it is Approved on Meta Business Manager and that "template_params" fits its variables.`
                  : `Plain text cannot be delivered outside the 24h window. Pass an approved "template" with "template_params" in the request. Last error: ${lastAttempt?.error || 'Unknown error'}.`,
                attempts: tmplAttempts,
              })
            }
          }
        } else {
          result = await smartSend({ userId: auth.userId, instanceId: instance.id, phoneNumberId: instance.phone_number_id, accessToken: instance.access_token, to: to, text: message, source: 'api', apiKeyId: auth.keyId, bypassLimits: true /* checked above */ })
          saved = true
        }
      }
      if (result?.error) { logCtx.errorCode = result.errorCode || null; await releaseIdem(); return res.status(502).json({ error: 'Failed to send message', detail: result.error }) }
      // Template paths above send directly — store their row once here
      if (!saved) {
        const contactId = await contactIdByPhone(auth.userId, to)
        const row = await insertMessage({ user_id: auth.userId, instance_id: instance.id, contact_id: contactId, direction: 'outbound', type: 'text', content: stored, wa_message_id: result?.messageId || null, status: 'sent', to_phone: String(to).replace(/[^0-9]/g, '') || null, meta: { source: 'api', ...(auth.keyId ? { api_key_id: auth.keyId } : {}) } })
        if (!row.error && stored !== CODE_TEXT) {
          await emitWebhookEvent(auth.userId, 'message_sent', {
            message_id: result?.messageId || null, id: row.id, to: String(to).replace(/[^0-9]/g, ''), instance_id: instance.id,
            contact_id: contactId, type: 'text', message: stored, source: 'api', method: 'template', campaign_id: null,
          })
        }
      }
      return respondSent({ success: true, message_id: result?.messageId, ...((await unreachable) ? { warning: 'recipient_unreachable' } : {}) })
    } catch (err: unknown) {
      const e = err as { message?: string; response?: { data?: unknown } }
      console.error('[v1/send] error:', e?.message, e?.response?.data)
      await releaseIdem(); return res.status(500).json({ error: 'Failed to send message' })
    }
  }

  // GET /api/v1/contacts - List contacts
  //   ?limit=1..500 (default 100)  and either ?page=1.. or ?cursor=<next_cursor>
  //   (cursor = keyset pagination on created_at,id — stable while contacts are added).
  if (req.method === 'GET' && action === 'contacts') {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit ?? ''), 10) || 100, 1), 500)
    const cursorRaw = typeof req.query.cursor === 'string' ? req.query.cursor : ''
    let q = applyAccess(db.from('contacts').select('*').eq('user_id', auth.userId), await apiRecordAccess(auth), 'contact')
      .order('created_at', { ascending: true }).order('id', { ascending: true })
    if (cursorRaw) {
      let cur: { t?: string; id?: string } | null = null
      try { cur = JSON.parse(Buffer.from(cursorRaw, 'base64url').toString('utf8')) } catch { cur = null }
      if (!cur?.t || !cur?.id || !CURSOR_TIME.test(cur.t) || isNaN(Date.parse(cur.t)) || !/^[0-9a-f-]{36}$/i.test(cur.id)) {
        return res.status(400).json({ error: 'Invalid cursor' })
      }
      // As the database wrote it: a JavaScript date drops the microseconds, and the page starts over.
      q = q.or(`created_at.gt.${cur.t},and(created_at.eq.${cur.t},id.gt.${cur.id})`)
      const { data, error } = await q.limit(limit + 1)
      if (error) return res.status(500).json({ error: 'Failed to load contacts' })
      return res.status(200).json(contactsPage(data || [], limit, null))
    }
    const page = Math.max(parseInt(String(req.query.page ?? ''), 10) || 1, 1)
    const from = (page - 1) * limit
    const { data, error } = await q.range(from, from + limit) // one extra row → has_more
    if (error) return res.status(500).json({ error: 'Failed to load contacts' })
    return res.status(200).json(contactsPage(data || [], limit, page))
  }

  // POST /api/v1/contacts - Create contact
  if (req.method === 'POST' && action === 'contacts') {
    const { phone, name, email, tags } = req.body
    if (!phone || typeof phone !== 'string') return res.status(400).json({ error: 'phone required' })
    // Digits only, as WhatsApp itself reports numbers: "+966 50..." must be the person who writes from 96650...
    const digits = phoneDigits(phone)
    if (!isApiPhone(phone)) return res.status(400).json({ error: 'phone must be an international number (7-15 digits)', code: 'invalid_phone' })
    const row: Record<string, unknown> = {}
    if (typeof name === 'string') row.name = name.slice(0, 200)
    if (typeof email === 'string') row.email = email.slice(0, 200)
    if (Array.isArray(tags)) row.tags = tags.filter(t => typeof t === 'string').slice(0, 50)
    const access = await apiRecordAccess(auth)
    const find = () => db.from('contacts').select('*').eq('user_id', auth.userId).in('phone', phoneVariants(digits)).order('created_at', { ascending: true }).limit(1)
    const { data: before, error: findErr } = await find()
    if (findErr) return res.status(500).json({ error: 'Failed to save contact' })
    let existing = before?.[0] || null
    let isNew = false
    let data = existing
    if (!existing) {
      const lim = await checkPlanLimit(auth.userId, 'contacts')
      if (!lim.allowed) return res.status(403).json(contactLimitError(lim.limit))
      const ins = await db.from('contacts').insert({ ...row, user_id: auth.userId, phone: digits, ...newContactFields(access) }).select().single()
      if (ins.error?.code === '23505') existing = (await find()).data?.[0] || null // another request was faster
      if (ins.error && !existing) return res.status(500).json({ error: 'Failed to save contact' })
      if (!ins.error) { data = ins.data; isNew = true }
    }
    if (existing) {
      if (!rowInAccess(access, 'contact', existing)) return res.status(400).json(CUSTOMER_NOT_OPEN)
      const up = Object.keys(row).length ? await db.from('contacts').update(row).eq('id', existing.id).eq('user_id', auth.userId).select().single() : { data: existing, error: null }
      if (up.error) return res.status(500).json({ error: 'Failed to save contact' })
      data = up.data
    }
    if (isNew) {
      await emitWebhookEvent(auth.userId, 'contact_created', {
        contact_id: data.id, phone: data.phone, name: data.name || null, email: data.email || null,
        tags: data.tags || [], source: 'api',
      })
      await recordContactSource(db, auth.userId, [data.id], 'api')
    }
    return res.status(200).json({ contact: data, created: isNew })
  }

  // POST /api/v1/contacts-opt-out - {phone, opted_out: boolean}
  // Records the recipient's choice so every send path on the platform honours it.
  if (req.method === 'POST' && (action === 'contacts-opt-out' || action === 'opt-out')) {
    const { phone, opted_out } = req.body
    if (!phone || typeof phone !== 'string') return res.status(400).json({ error: 'phone required' })
    const optedOut = opted_out === undefined ? true : (opted_out === true || opted_out === 'true' || opted_out === 1 || opted_out === '1')
    if (!isApiPhone(phone)) return res.status(400).json({ error: 'phone must be an international number (7-15 digits)', code: 'invalid_phone' })
    const variants = phoneVariants(phoneDigits(phone))
    const { data: existing } = await db.from('contacts').select('id, opted_out').eq('user_id', auth.userId).in('phone', variants)
    let contactId: string | null = null
    let changed = false
    if (existing && existing.length) {
      const { error } = await db.from('contacts').update({ opted_out: optedOut }).eq('user_id', auth.userId).in('id', existing.map(r => r.id))
      if (error) return res.status(500).json({ error: 'Failed to update contact' })
      contactId = existing[0].id
      changed = existing.some(r => (r.opted_out === true) !== optedOut)
    } else {
      const lim = await checkPlanLimit(auth.userId, 'contacts')
      if (!lim.allowed) return res.status(403).json(contactLimitError(lim.limit))
      const { data: created, error } = await db.from('contacts').insert({ user_id: auth.userId, phone: phoneDigits(phone), opted_out: optedOut }).select('id, phone').maybeSingle()
      if (error) return res.status(500).json({ error: 'Failed to save contact' })
      contactId = created?.id || null
      changed = true
      if (created) await emitWebhookEvent(auth.userId, 'contact_created', { contact_id: created.id, phone: created.phone, name: null, source: 'api' })
      if (created) await recordContactSource(db, auth.userId, [created.id], 'api')
    }
    // Opt-out / opt-in recorded by a plugin (e.g. a checkout checkbox):
    // opt_out / opt_in webhook, and `opt_in` automations on (re)subscribe.
    if (changed) {
      const { onSubscriptionChanged } = await import('@/lib/opt-out')
      await onSubscriptionChanged({ userId: auth.userId, phone, contactId, optedOut, source: 'api' })
    }
    return res.status(200).json({ success: true, opted_out: optedOut })
  }

  // GET /api/v1/message-status?id=<message_id> - delivery status of a message sent by this account
  if (req.method === 'GET' && action === 'message-status') {
    const id = typeof req.query.id === 'string' ? req.query.id : ''
    if (!id || id.length > 200) return res.status(400).json({ error: 'id required' })
    const { data } = await db.from('messages')
      .select('status, created_at, meta')
      .eq('user_id', auth.userId)
      .eq('wa_message_id', id)
      .eq('direction', 'outbound')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!data) {
      // A one-time code of /api/v1/otp has no message row.
      const { data: sentCode } = await db.from('otp_codes').select('delivery_status, delivery_error').eq('user_id', auth.userId).eq('wa_message_id', id).limit(1).maybeSingle()
      if (!sentCode) return res.status(404).json({ error: 'Message not found' })
      const why = sentCode.delivery_error as { message?: string } | null
      return res.status(200).json({ id, status: sentCode.delivery_status || 'sent', error: sentCode.delivery_status === 'failed' ? why?.message || null : null })
    }
    const meta = (data.meta || {}) as Record<string, unknown>
    return res.status(200).json({ id, status: data.status, error: data.status === 'failed' ? (meta.error_msg || meta.error_title || meta.error || null) : null })
  }

  // GET /api/v1/instances - List this account's WhatsApp numbers (safe fields only)
  if (req.method === 'GET' && action === 'instances') {
    const ownNumbers = auth.actualUserId ? await getAllowedInstances(db, auth.actualUserId, auth.userId) : null
    const list = db.from('whatsapp_instances')
      .select('id, display_name, phone_number, status, instance_type, is_default, created_at')
      .eq('user_id', auth.userId)
      .order('created_at', { ascending: true })
    const { data, error } = await (ownNumbers ? list.in('id', ownNumbers) : list)
    if (error) return res.status(500).json({ error: 'Failed to load instances' })
    return res.status(200).json({ instances: data || [] })
  }

  // POST /api/v1/otp - Send OTP from the account's own number
  if (req.method === 'POST' && action === 'otp') {
    const { phone, purpose, instance_id, brand_name } = req.body
    if (!phone || typeof phone !== 'string') return res.status(400).json({ error: 'phone required' })
    const allowedPurposes = ['verification', 'login', 'transaction'] as const
    const safePurpose = (allowedPurposes as readonly string[]).includes(purpose) ? purpose : 'verification'
    const digits = phone.replace(/[^0-9]/g, '')
    if (digits.length < 7 || digits.length > 15) return res.status(400).json({ success: false, error: 'Invalid phone number', code: 'invalid_phone' })
    // Abuse limits (shared store, 429 + Retry-After): one code per number per
    // minute and 5 per hour, and an hourly cap per API key / account.
    const keyCap = Math.max(1, parseInt(process.env.OTP_HOURLY_CAP_PER_KEY || '', 10) || 300)
    if (!(await rateLimitByKey(res, `otp:phone:${auth.userId}:${digits}:1m`, { maxRequests: 1, windowMs: 60 * 1000 }))) return
    if (!(await rateLimitByKey(res, `otp:phone:${auth.userId}:${digits}:1h`, { maxRequests: 5, windowMs: 60 * 60 * 1000 }))) return
    if (!(await rateLimitByKey(res, `otp:key:${auth.keyId || auth.userId}:1h`, { maxRequests: keyCap, windowMs: 60 * 60 * 1000 }))) return
    // Recipients who opted out / are blocked get no codes, and OTP codes count
    // toward the plan's monthly message limit (enforced with
    // MESSAGE_LIMIT_MODE=enforce, like every other send).
    const guard = await checkSendAllowed(auth.userId, phone)
    if (!guard.allowed) {
      return res.status(403).json({ success: false, error: guard.error, code: guard.code })
    }
    const { sendOTP, OtpSendError } = await import('@/lib/otp')
    const { unreachableLately } = await import('@/lib/otp-delivery')
    const unreachable = await unreachableLately(db, auth.userId, phone)
    try {
      const result = await sendOTP({
        userId: auth.userId,
        phone,
        purpose: safePurpose as typeof allowedPurposes[number],
        instanceId: typeof instance_id === 'string' ? instance_id : undefined,
        brandName: typeof brand_name === 'string' ? brand_name : undefined,
      })
      return res.status(200).json({ ...result, ...(unreachable ? { warning: 'recipient_unreachable' } : {}) })
    } catch (e: unknown) {
      if (e instanceof OtpSendError) {
        const status = e.code === 'no_instance' ? 409 : e.code === 'internal' ? 500 : 502
        console.error('[v1/otp]', e.code, e.message)
        logCtx.errorCode = e.detail.errorCode || e.code
        return res.status(status).json({
          success: false, error: e.detail.noTemplate ? NO_CODE_TEMPLATE : 'Failed to send verification code', code: e.code,
          ...(e.detail.noTemplate ? { reason: 'otp_template_missing' } : {}), ...(e.detail.templates ? { templates: e.detail.templates } : {}),
        })
      }
      console.error('[v1/otp] unexpected:', (e as Error)?.message)
      return res.status(500).json({ success: false, error: 'Failed to send verification code', code: 'internal' })
    }
  }

  // POST /api/v1/otp-verify - Verify OTP  { otp_id | otpId, otp | code }
  if (req.method === 'POST' && action === 'otp-verify') {
    const otp_id = req.body.otp_id ?? req.body.otpId
    const otp = req.body.otp ?? req.body.code
    if (!otp_id || !otp || (typeof otp_id !== 'string' && typeof otp_id !== 'number') || (typeof otp !== 'string' && typeof otp !== 'number')) {
      return res.status(400).json({ error: 'otp_id and otp required' })
    }
    // Only OTPs issued for this API key's account can be verified with it
    const { data: owned } = await db.from('otp_codes').select('id').eq('id', String(otp_id)).eq('user_id', auth.userId).maybeSingle()
    if (!owned) return res.status(200).json({ valid: false, reason: 'OTP not found' })
    const { verifyOTP } = await import('@/lib/otp')
    const result = await verifyOTP({ otpId: String(otp_id), otp: String(otp), userId: auth.userId })
    return res.status(200).json(result)
  }

  // POST /api/v1/whmcs-webhook - WHMCS webhook receiver
  if (req.method === 'POST' && action === 'whmcs-webhook') {
    const { processWHMCSWebhook } = await import('@/lib/whmcs')
    try {
      const r = await processWHMCSWebhook(auth.userId, req.body)
      if (!r.sent) {
        if (r.reason === 'ignored') return res.status(200).json({ success: true, sent: false, reason: r.detail || 'ignored' })
        const status = r.blocked ? 403 : r.reason === 'outside_window' ? 422 : 502
        return res.status(status).json({ success: false, sent: false, error: r.error || 'Failed to send notification', code: r.blocked || r.reason })
      }
      return res.status(200).json({ success: true, sent: true, message_id: r.messageId || null })
    } catch (e: any) {
      console.error('[v1/whmcs-webhook] error:', e?.message)
      return res.status(502).json({ success: false, error: 'Failed to process webhook' })
    }
  }

  return res.status(404).json({ error: 'Unknown action' })
}

const NO_CODE_TEMPLATE = 'This WhatsApp number has no approved authentication template. Create one in WhatsApp Manager (or with the template assistant in WABEK), wait until Meta approves it, then try again.'

const lastCode = (attempts: OtpTemplateAttempt[]) => attempts[attempts.length - 1]?.code

/** Why a code could not be sent, never with the code itself. */
function codeNotSentText(attempts: OtpTemplateAttempt[]): string {
  if (noCodeTemplate(attempts)) return NO_CODE_TEMPLATE
  return `No authentication template could be sent. Last error: ${attempts[attempts.length - 1]?.error || 'Unknown error'}. Check in WhatsApp Manager that the template is approved.`
}

const CURSOR_TIME = /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(\.\d{1,6})?(Z|[+-]\d\d(:?\d\d)?)$/

/** One page of contacts: `limit` rows, has_more, and the cursor for the next page. */
function contactsPage(rows: Record<string, any>[], limit: number, page: number | null) {
  const hasMore = rows.length > limit
  const contacts = rows.slice(0, limit)
  const last = contacts[contacts.length - 1]
  const nextCursor = hasMore && last
    ? Buffer.from(JSON.stringify({ t: last.created_at, id: last.id })).toString('base64url')
    : null
  return {
    contacts,
    pagination: { limit, ...(page ? { page } : {}), has_more: hasMore, next_cursor: nextCursor },
  }
}

// Message logs (Dashboard → Logs): failed send / otp requests of an authenticated caller.
export default withApiSendLog(req => `/api/v1/${String(req.query.action || '')}`, handler, req => req.method === 'POST' && ['send', 'otp'].includes(String(req.query.action || '')))
