import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { readRawBody } from '@/lib/raw-body'
import { verifyMetaSignature } from '@/lib/whatsapp'
import { hasOnboardingFeature } from '@/lib/onboarding/plan'
import { decryptFlowRequest, encryptFlowResponse, FlowDecryptError, isEncryptedFlowRequest, isFlowToken } from '@/lib/wa-flows/crypto'
import { endpointReply } from '@/lib/wa-flows/endpoint'
import { bookingContext, endpointPrivateKey, type FlowRow } from '@/lib/wa-flows/server'
import { isUuid } from '@/lib/wa-flows/types'

// Flow data endpoint of a booking flow (Meta → us, encrypted). Public: the
// request is authenticated by the encryption itself (only Meta has our public
// key) and, when Meta signs it, X-Hub-Signature-256 with the app secret.
//   421 = could not decrypt (the client re-downloads the public key)
//   427 = flow token no longer valid      432 = bad signature   // verify: codes
export const config = { api: { bodyParser: false } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).end()
  let raw: Buffer
  try { raw = await readRawBody(req, 256 * 1024) } catch { return res.status(413).end() }

  const sig = req.headers['x-hub-signature-256']
  if (sig && (await verifyMetaSignature(raw, sig)) === 'invalid') {
    if (process.env.META_SIGNATURE_MODE === 'enforce') return res.status(432).end()
    console.warn(`[wa-flows endpoint] signature mismatch (log-only) flow=${id}`)
  }

  let body: unknown
  try { body = JSON.parse(raw.toString('utf8') || '{}') } catch { return res.status(400).end() }
  if (!isEncryptedFlowRequest(body)) return res.status(400).end()

  const db = supabaseAdmin()
  const { data } = await db.from('wa_flows').select('*').eq('id', id).maybeSingle()
  const flow = data as FlowRow | null
  if (!flow || flow.kind !== 'booking') return res.status(404).end()
  const key = endpointPrivateKey(flow)
  if (!key) return res.status(421).end()

  let decrypted
  try { decrypted = decryptFlowRequest(body, key) } catch (e) {
    if (e instanceof FlowDecryptError) return res.status(421).end()
    throw e
  }
  const { payload, aesKey, iv } = decrypted
  const reply = (obj: unknown) => {
    res.setHeader('Content-Type', 'text/plain')
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).send(encryptFlowResponse(obj, aesKey, iv))
  }

  try {
    if (payload.action === 'ping') return reply({ data: { status: 'active' } })
    const token = payload.flow_token
    if (!isFlowToken(token)) return res.status(427).end()
    const { data: send } = await db.from('wa_flow_sends').select('id, status, user_id').eq('flow_token', token).eq('flow_id', flow.id).maybeSingle()
    const s = send as { id: string; status: string; user_id: string } | null
    if (!s || s.user_id !== flow.user_id || s.status === 'responded' || flow.status !== 'published') return res.status(427).end()
    if (!(await hasOnboardingFeature(flow.user_id, 'allow_wa_flows'))) return res.status(427).end()

    const ctx = await bookingContext(db, flow)
    return reply(await endpointReply(payload, ctx, ctx.appt.timezone))
  } catch (e) {
    console.error('[wa-flows endpoint] failed:', (e as Error)?.message)
    return res.status(500).end()
  }
}
