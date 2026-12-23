// Upload of a file that is sent in a chat, to groups or in a WhatsApp Channel.
import axios from 'axios'
import { translate } from '@/lib/i18n-local'
import { apiError } from '@/components/settings/Shared'
import dict from '@/locales/dashboard/media-upload'
import { fileProblem, maxBytesForMime, mediaKind, mimeOfFile, type MediaKind } from '@/lib/media-types'

export interface UploadedMedia { url: string; mimeType: string; filename: string; type: MediaKind }
type Code = Exclude<keyof typeof dict.en, 'limits'>

const pageLang = () => (typeof document !== 'undefined' ? document.documentElement.lang : 'en') || 'en'

/** Text for a file that cannot be sent, '' for one that can. */
export function fileRefusal(file: File, lang = pageLang()): string {
  const code = fileProblem(file)
  return code ? translate(dict, lang, code, { max: Math.round(maxBytesForMime(mimeOfFile(file.name, file.type) || '') / 1024 / 1024) }) : ''
}

/** Text for a failed upload. */
export function uploadErrorText(e: unknown, lang = pageLang()): string {
  const r = (e as { response?: { status?: number; data?: { code?: string; max_mb?: number } } })?.response
  const code = r?.data?.code || ''
  if (r?.status === 403) return apiError(e)
  return translate(dict, lang, (code in dict.en ? code : 'upload_failed') as Code, { max: r?.data?.max_mb || 50 })
}

/**
 * Sends the file straight to storage; the server then checks it and gives its address.
 * `onProgress` returning false stops the upload. Check `fileRefusal` before.
 */
export async function uploadMedia(file: File, onProgress?: (pct: number) => boolean | void): Promise<UploadedMedia> {
  const mime = mimeOfFile(file.name, file.type) || file.type
  const { data: start } = await axios.post<{ upload_id: string; upload_url: string }>('/api/whatsapp/media-upload', { action: 'start', mime_type: mime, size: file.size })
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', start.upload_url)
    xhr.upload.onprogress = e => { if (e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100)) === false) xhr.abort() }
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(String(xhr.status))))
    xhr.onerror = () => reject(new Error('Network Error'))
    xhr.onabort = () => reject(new Error('stopped'))
    const form = new FormData()
    form.append('cacheControl', '31536000')
    form.append('', new Blob([file], { type: mime }))
    xhr.send(form)
  })
  const { data } = await axios.post('/api/whatsapp/media-upload', { action: 'finish', upload_id: start.upload_id, filename: file.name })
  return { url: data.url, mimeType: data.mimeType, filename: data.filename, type: mediaKind(data.mimeType) }
}
