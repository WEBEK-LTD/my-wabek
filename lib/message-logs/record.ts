// Message logs — recording sends that failed before a messages row existed
// (migration 375, public.message_send_failures). Server-side only.
//
//   await logSendFailure({ userId, source: 'chatbot', to, errorCode, errorMessage })
//
// Never throws; a missing table (migration not applied yet) turns recording off
// for the rest of the process.
//
// API endpoints wrap their handler with `withApiSendLog()`: every answer with
// HTTP status >= 400 to an authenticated caller is recorded with the endpoint,
// API key, recipient and the error code/message the endpoint answered with.
import type { NextApiHandler, NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject, warnMissingOnce } from '../db-compat'
import { classifySource, maskCodes, preview } from './sources'
import { normaliseCode } from './reasons'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOrNull = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null)
const clip = (v: unknown, n: number) => (v === null || v === undefined || v === '' ? null : String(v).slice(0, n))

export interface SendFailure {
  userId: string
  /** Raw meta.source value of the sender (api, campaign, live_chat …) — stored as a log source. */
  source: string
  /** Extra meta of the send (journey_id, sequence_id, growth …) used to refine the source. */
  sourceMeta?: Record<string, unknown> | null
  to?: string | null
  channel?: string | null
  instanceId?: string | null
  apiKeyId?: string | null
  endpoint?: string | null
  httpStatus?: number | null
  errorCode?: string | number | null
  errorMessage?: string | null
  messageId?: string | null
  campaignId?: string | null
  content?: string | null
  meta?: Record<string, unknown> | null
}

let disabled = false


export async function logSendFailure(f: SendFailure): Promise<void> {
  if (disabled || !f.userId || !UUID.test(f.userId)) return
  try {
    const source = classifySource({ ...(f.sourceMeta || {}), source: f.source }, f.campaignId)
    const { error } = await supabaseAdmin().from('message_send_failures').insert({
      user_id: f.userId,
      source: source === 'untagged' ? 'other' : source,
      api_key_id: uuidOrNull(f.apiKeyId),
      endpoint: clip(f.endpoint, 120),
      instance_id: uuidOrNull(f.instanceId),
      channel: clip(f.channel, 30) || 'whatsapp',
      to_phone: clip(f.to, 80),
      http_status: Number.isFinite(f.httpStatus) ? f.httpStatus : null,
      error_code: clip(normaliseCode(f.errorCode), 60),
      error_message: clip(f.errorMessage, 500),
      message_id: uuidOrNull(f.messageId),
      campaign_id: uuidOrNull(f.campaignId),
      content_preview: f.content ? maskCodes(preview(f.content, 160)) : null,
      meta: f.meta && typeof f.meta === 'object' ? f.meta : {},
    })
    if (error) {
      if (isMissingDbObject(error)) { disabled = true; warnMissingOnce('message_send_failures (message logs)', error) }
      else console.error('[message-logs] could not record failure:', error.message)
    }
  } catch (e) {
    console.error('[message-logs] could not record failure:', (e as Error)?.message)
  }
}

// ── API request wrapper ──────────────────────────────────────────────────────

export interface ApiSendContext {
  userId?: string | null
  apiKeyId?: string | null
  instanceId?: string | null
  to?: string | null
  channel?: string | null
  content?: string | null
  /** Provider code of the failure (Meta code, wa_web_*), when the endpoint knows it. */
  errorCode?: string | number | null
  /** false = do not record this request (e.g. a read-only action of a shared handler). */
  record?: boolean
}

const contexts = new WeakMap<NextApiRequest, ApiSendContext>()

/** The mutable log context of an API request (set the user once authenticated). */
export function apiSendContext(req: NextApiRequest): ApiSendContext {
  let c = contexts.get(req)
  if (!c) { c = {}; contexts.set(req, c) }
  return c
}

/** Pulls a human message and a code out of a JSON error answer. */
export function errorFromBody(body: unknown): { code: string | null; message: string | null } {
  if (!body || typeof body !== 'object') return { code: null, message: typeof body === 'string' ? body.slice(0, 500) : null }
  const b = body as Record<string, unknown>
  const err = b.error
  const nested = err && typeof err === 'object' ? (err as Record<string, unknown>) : null
  const code = b.code ?? nested?.code ?? null
  const message = (typeof err === 'string' ? err : null) || (typeof nested?.message === 'string' ? nested.message : null) || (typeof b.message === 'string' ? b.message : null)
  const detail = typeof b.detail === 'string' ? b.detail : null
  return { code: code === null || code === undefined ? null : String(code), message: [message, detail].filter(Boolean).join(' — ') || null }
}

/**
 * Wraps an API send endpoint. `endpoint` names it in the log; `shouldLog`
 * limits recording to the send actions of a shared handler.
 */
export function withApiSendLog(endpoint: string | ((req: NextApiRequest) => string), handler: NextApiHandler, shouldLog?: (req: NextApiRequest) => boolean): NextApiHandler {
  return async (req: NextApiRequest, res: NextApiResponse) => {
    let body: unknown
    const origJson = res.json.bind(res)
    res.json = ((b: unknown) => { body = b; return origJson(b) }) as typeof res.json
    try {
      await handler(req, res)
    } finally {
      try {
        const ctx = contexts.get(req)
        const status = res.statusCode
        if (ctx?.userId && ctx.record !== false && status >= 400 && req.method !== 'OPTIONS' && (!shouldLog || shouldLog(req))) {
          const e = errorFromBody(body)
          const src = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
          const q = req.query as Record<string, unknown>
          const pick = (...keys: string[]) => { for (const k of keys) { const v = src[k] ?? q[k]; if (typeof v === 'string' && v) return v } return null }
          await logSendFailure({
            userId: ctx.userId,
            source: 'api',
            apiKeyId: ctx.apiKeyId,
            endpoint: typeof endpoint === 'function' ? endpoint(req) : endpoint,
            httpStatus: status,
            to: ctx.to ?? pick('to', 'phone', 'mobile'),
            channel: ctx.channel ?? 'whatsapp',
            instanceId: ctx.instanceId ?? uuidOrNull(pick('instance_id', 'sender_id', 'sender')),
            errorCode: ctx.errorCode ?? e.code ?? (status === 429 ? 'rate_limited' : null),
            errorMessage: e.message,
            content: ctx.content ?? pick('message', 'text', 'msg', 'caption'),
          })
        }
      } catch (err) {
        console.error('[message-logs] api log failed:', (err as Error)?.message)
      }
    }
  }
}

/** Retention (migration 375): deletes rejected-send rows older than `keepDays`. */
export async function purgeSendFailures(keepDays = 90): Promise<{ deleted: number }> {
  const { data, error } = await supabaseAdmin().rpc('purge_message_send_failures', { keep_days: keepDays })
  if (error) {
    if (isMissingDbObject(error)) return { deleted: 0 }
    throw error
  }
  return { deleted: Number(data) || 0 }
}
