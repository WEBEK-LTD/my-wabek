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

/** Text, or a photo / document / video / audio by URL (Telegram downloads it). Returns message_id. */
export async function tgSend(token: string, chatId: string, msg: { text?: string; media?: { type: 'image' | 'video' | 'audio' | 'document'; url: string; caption?: string } }): Promise<string | null> {
  let method = 'sendMessage'
  let body: Record<string, unknown> = { chat_id: chatId, text: msg.text || '' }
  if (msg.media) {
    const m = msg.media
    method = m.type === 'image' ? 'sendPhoto' : m.type === 'video' ? 'sendVideo' : m.type === 'audio' ? 'sendAudio' : 'sendDocument'
    const field = m.type === 'image' ? 'photo' : m.type
    body = { chat_id: chatId, [field]: m.url, ...(m.caption ? { caption: m.caption.slice(0, 1024) } : {}) }
  }
  const { data } = await axios.post(`${API(token)}/${method}`, body, { timeout: 20000 })
  if (!data?.ok) throw new Error(data?.description || `${method} failed`)
  return data.result?.message_id ? String(data.result.message_id) : null
}

/** file_id → downloadable bytes (files up to 20 MB through the Bot API). */
export async function tgDownload(token: string, fileId: string): Promise<{ buffer: Buffer; path: string } | null> {
  const { data } = await axios.get(`${API(token)}/getFile`, { params: { file_id: fileId }, timeout: 10000 })
  const path = data?.result?.file_path
  if (!data?.ok || !path) return null
  const r = await axios.get(`https://api.telegram.org/file/bot${token}/${path}`, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: 20 * 1024 * 1024 })
  return { buffer: Buffer.from(r.data), path: String(path) }
}

export function tgErrorText(e: unknown): string {
  const d = (e as { response?: { data?: { description?: string } } })?.response?.data?.description
  return String(d || (e as Error)?.message || 'error').replace(/bot\d+:[\w-]+/g, 'bot***').slice(0, 300)
}
