// Flow endpoint encryption (Meta "Implementing your Flow Endpoint"):
//
//   request  { encrypted_flow_data, encrypted_aes_key, initial_vector } (base64)
//            encrypted_aes_key: RSA-OAEP (SHA-256) with the business public key
//            encrypted_flow_data: AES-GCM(aes key, iv), the last 16 bytes are the tag
//   response AES-GCM with the same key and the IV with every bit flipped,
//            body = base64(ciphertext ‖ tag), Content-Type text/plain
//
// One RSA key pair per phone number (the public key is uploaded with
// POST /{phone-number-id}/whatsapp_business_encryption); the private key is
// stored encrypted with lib/secret-box.ts (see lib/wa-flows/server.ts).
import { createCipheriv, createDecipheriv, generateKeyPairSync, privateDecrypt, constants, randomBytes } from 'crypto'

export interface EncryptedFlowRequest { encrypted_flow_data: string; encrypted_aes_key: string; initial_vector: string }

export class FlowDecryptError extends Error {}

export function generateFlowKeyPair(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  return { publicKey, privateKey }
}

export function isEncryptedFlowRequest(b: unknown): b is EncryptedFlowRequest {
  const r = b as Record<string, unknown> | null
  return !!r && typeof r.encrypted_flow_data === 'string' && typeof r.encrypted_aes_key === 'string' && typeof r.initial_vector === 'string'
}

const gcm = (len: number) => (len === 16 ? 'aes-128-gcm' : len === 24 ? 'aes-192-gcm' : len === 32 ? 'aes-256-gcm' : null)

export function decryptFlowRequest(body: EncryptedFlowRequest, privateKeyPem: string): { payload: Record<string, unknown>; aesKey: Buffer; iv: Buffer } {
  let aesKey: Buffer
  try {
    aesKey = privateDecrypt({ key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(body.encrypted_aes_key, 'base64'))
  } catch {
    throw new FlowDecryptError('aes key')
  }
  const algo = gcm(aesKey.length)
  if (!algo) throw new FlowDecryptError('aes key length')
  const iv = Buffer.from(body.initial_vector, 'base64')
  const data = Buffer.from(body.encrypted_flow_data, 'base64')
  if (data.length < 17 || !iv.length) throw new FlowDecryptError('payload')
  try {
    const d = createDecipheriv(algo, aesKey, iv)
    d.setAuthTag(data.subarray(data.length - 16))
    const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]).toString('utf8')
    const payload = JSON.parse(plain)
    if (!payload || typeof payload !== 'object') throw new Error('not an object')
    return { payload, aesKey, iv }
  } catch {
    throw new FlowDecryptError('payload')
  }
}

export const flipIv = (iv: Buffer) => Buffer.from(iv.map(b => ~b & 0xff))

export function encryptFlowResponse(response: unknown, aesKey: Buffer, iv: Buffer): string {
  const algo = gcm(aesKey.length)
  if (!algo) throw new Error('bad key')
  const c = createCipheriv(algo, aesKey, flipIv(iv))
  const ct = Buffer.concat([c.update(JSON.stringify(response), 'utf8'), c.final()])
  return Buffer.concat([ct, c.getAuthTag()]).toString('base64')
}

/** Unique flow_token for one sent message (matches wa_flow_sends.flow_token). */
export function newFlowToken(): string {
  return `wf_${randomBytes(24).toString('base64url')}`
}
export const isFlowToken = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(v)
