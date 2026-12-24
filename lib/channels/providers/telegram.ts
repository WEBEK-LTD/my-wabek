// Telegram Bot API (one bot per channel account, the account's own token from
// @BotFather). Server-side only. https://core.telegram.org/bots/api
import axios from 'axios'

const API = (token: string) => `https://api.telegram.org/bot${token}`

export interface TgBot { id: string; username: string | null; name: string }

export async function tgGetMe(token: string): Promise<TgBot> {
  const { data } = await axios.get(`${API(token)}/getMe`, { timeout: 10000 })
  if (!data?.ok || !data.result?.id) throw new Error(data?.description || 'getMe failed')
  return { id: String(data.result.id), username: data.result.username || null, name: data.result.first_name || '' }
}

/** Point the bot at our webhook; Telegram sends `secret` back in X-Telegram-Bot-Api-Secret-Token. */
export async function tgSetWebhook(token: string, url: string, secret: string): Promise<void> {
  const { data } = await axios.post(`${API(token)}/setWebhook`, {
    url, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: false, max_connections: 20,
  }, { timeout: 10000 })
  if (!data?.ok) throw new Error(data?.description || 'setWebhook failed')
}

export async function tgDeleteWebhook(token: string): Promise<void> {
  await axios.post(`${API(token)}/deleteWebhook`, { drop_pending_updates: false }, { timeout: 10000 }).catch(() => {})
}

/** Largest file a bot can receive. */
export const TELEGRAM_MAX_BYTES = 20 * 1024 * 1024

export interface TgFile { filename: string; contentType: string; content: Buffer }

/** How Telegram takes a file: each method accepts a few formats only, sendDocument takes any (as a file to download). */
export function tgMethod(f: { contentType: string; content: { length: number } }): [method: string, field: string] {
  const mime = f.contentType.toLowerCase()
  if (mime === 'image/gif') return ['sendAnimation', 'animation']
  if (/^image\/(jpeg|png|webp)$/.test(mime) && f.content.length <= 10 * 1024 * 1024) return ['sendPhoto', 'photo']
  if (mime === 'video/mp4') return ['sendVideo', 'video']
  if (mime === 'audio/ogg') return ['sendVoice', 'voice']
  if (/^audio\/(mpeg|mp4)$/.test(mime)) return ['sendAudio', 'audio']
  return ['sendDocument', 'document']
}

/**
 * Text, or a file with its caption. Returns message_id. The file is uploaded: given a link, Telegram
 * takes only PDF, ZIP and GIF documents and photos up to 5 MB, and shows our storage's name of the file.
 */
export async function tgSend(token: string, chatId: string, msg: { text?: string; file?: TgFile }): Promise<string | null> {
  const post = async (method: string, body: unknown, timeout: number) => {
    const { data } = await axios.post(`${API(token)}/${method}`, body, { timeout, maxBodyLength: 60 * 1024 * 1024 })
    if (!data?.ok) throw new Error(data?.description || `${method} failed`)
    return data.result?.message_id ? String(data.result.message_id) : null
  }
  const f = msg.file
  if (!f) return post('sendMessage', { chat_id: chatId, text: msg.text || '' }, 15000)
  const upload = (method: string, field: string) => {
    const form = new FormData()
    form.append('chat_id', chatId)
    if (msg.text) form.append('caption', msg.text)
    form.append(field, new Blob([new Uint8Array(f.content)], { type: f.contentType }), f.filename)
    return post(method, form, 20000)
  }
  const [method, field] = tgMethod(f)
  try {
    return await upload(method, field)
  } catch (e) {
    // A picture Telegram does not show as a photo (very long or thin) still goes as a file.
    if (method !== 'sendPhoto' || (e as { response?: { status?: number } })?.response?.status !== 400 || !/photo|image|dimension/i.test(tgErrorText(e))) throw e
    return upload('sendDocument', 'document')
  }
}

/** file_id → its bytes (throws when Telegram refuses, or the file is over the limit). */
export async function tgDownload(token: string, fileId: string, timeoutMs = 20000): Promise<{ buffer: Buffer; path: string }> {
  const { data } = await axios.get(`${API(token)}/getFile`, { params: { file_id: fileId }, timeout: timeoutMs })
  const path = data?.result?.file_path
  if (!data?.ok || !path) throw new Error(data?.description || 'getFile failed')
  const r = await axios.get(`https://api.telegram.org/file/bot${token}/${path}`, { responseType: 'arraybuffer', timeout: timeoutMs, maxContentLength: TELEGRAM_MAX_BYTES })
  return { buffer: Buffer.from(r.data), path: String(path) }
}

export function tgErrorText(e: unknown): string {
  const d = (e as { response?: { data?: { description?: string } } })?.response?.data?.description
  return String(d || (e as Error)?.message || 'error').replace(/bot\d+:[\w-]+/g, 'bot***').slice(0, 300)
}
