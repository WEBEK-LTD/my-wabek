import { test } from 'node:test'
import assert from 'node:assert/strict'
import { constants, createCipheriv, createDecipheriv, publicEncrypt, randomBytes } from 'crypto'
import { decryptFlowRequest, encryptFlowResponse, FlowDecryptError, flipIv, generateFlowKeyPair, isFlowToken, newFlowToken } from '../../lib/wa-flows/crypto'
import { encryptSecret, decryptSecret } from '../../lib/secret-box'

// What the WhatsApp client does: AES-128-GCM payload, key wrapped with RSA-OAEP-SHA256.
function clientEncrypt(payload: unknown, publicKey: string) {
  const aesKey = randomBytes(16)
  const iv = randomBytes(16)
  const c = createCipheriv('aes-128-gcm', aesKey, iv)
  const ct = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final(), c.getAuthTag()])
  return {
    aesKey, iv,
    body: {
      encrypted_flow_data: ct.toString('base64'),
      encrypted_aes_key: publicEncrypt({ key: publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey).toString('base64'),
      initial_vector: iv.toString('base64'),
    },
  }
}
function clientDecrypt(b64: string, aesKey: Buffer, iv: Buffer) {
  const buf = Buffer.from(b64, 'base64')
  const d = createDecipheriv('aes-128-gcm', aesKey, flipIv(iv))
  d.setAuthTag(buf.subarray(buf.length - 16))
  return JSON.parse(Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8'))
}

const pair = generateFlowKeyPair()

test('request decrypt + response encrypt round trip (flipped IV)', () => {
  const req = { version: '3.0', action: 'data_exchange', screen: 'SERVICE', data: { service: 's1', date: '2026-12-15' }, flow_token: 'wf_abcdefghijklmnop' }
  const { body, aesKey, iv } = clientEncrypt(req, pair.publicKey)
  const out = decryptFlowRequest(body, pair.privateKey)
  assert.deepEqual(out.payload, req)
  assert.ok(out.aesKey.equals(aesKey))
  const reply = { screen: 'TIME', data: { slots: [{ id: 'a', title: '09:00' }] } }
  assert.deepEqual(clientDecrypt(encryptFlowResponse(reply, out.aesKey, out.iv), aesKey, iv), reply)
  assert.ok(!flipIv(iv).equals(iv))
  assert.ok(flipIv(flipIv(iv)).equals(iv))
})

test('wrong key or tampered payload → FlowDecryptError (HTTP 421)', () => {
  const { body } = clientEncrypt({ action: 'ping' }, pair.publicKey)
  const other = generateFlowKeyPair()
  assert.throws(() => decryptFlowRequest(body, other.privateKey), FlowDecryptError)
  const data = Buffer.from(body.encrypted_flow_data, 'base64'); data[0] ^= 1
  assert.throws(() => decryptFlowRequest({ ...body, encrypted_flow_data: data.toString('base64') }, pair.privateKey), FlowDecryptError)
})

test('private key at rest: secret-box round trip bound to the number', () => {
  const key = Buffer.alloc(32, 7)
  const stored = encryptSecret(pair.privateKey, 'wa_flows:inst-1:endpoint_private_key', key)
  assert.ok(!stored.includes('PRIVATE KEY'))
  assert.equal(decryptSecret(stored, 'wa_flows:inst-1:endpoint_private_key', key), pair.privateKey)
  assert.equal(decryptSecret(stored, 'wa_flows:inst-2:endpoint_private_key', key), null)
})

test('flow tokens are unique and match the column check', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 500; i++) {
    const t = newFlowToken()
    assert.match(t, /^[A-Za-z0-9_-]{16,80}$/)
    assert.ok(isFlowToken(t))
    seen.add(t)
  }
  assert.equal(seen.size, 500)
  assert.equal(isFlowToken('short'), false)
  assert.equal(isFlowToken('has space in it ......'), false)
})
