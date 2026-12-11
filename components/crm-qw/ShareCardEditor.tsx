// Share card of a tracked WhatsApp link: title, description and image shown
// when /w/<code> is pasted in WhatsApp, Facebook, Telegram… plus a live
// preview of the WhatsApp chat bubble. The image is resized in the browser to
// 1200×630 JPEG under 600 KB, then stored with POST /api/crm/wa-links/upload.
import React, { useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUpTrayIcon, CheckIcon, PhotoIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-quick-wins/links'
import {
  DEFAULT_SHARE_IMAGE, JPEG_QUALITIES, SHARE_DESC_MAX, SHARE_IMAGE_MAX_BYTES, SHARE_IMAGE_TYPES, SHARE_TITLE_MAX,
  coverCrop, defaultShareDescription, outputSize,
} from '@/lib/crm-qw/share-card'

export interface ShareValue { share_title: string; share_description: string; share_image_url: string; share_image_width: number | null; share_image_height: number | null }

const SOURCE_MAX_BYTES = 15 * 1024 * 1024

const loadImage = (f: File) => new Promise<HTMLImageElement>((resolve, reject) => {
  const url = URL.createObjectURL(f)
  const img = new Image()
  img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')) }
  img.src = url
})

const blobToDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result || ''))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(b)
})

/** Centre-crops to 1.91:1, scales to at most 1200×630 and encodes JPEG under 600 KB. */
async function prepareImage(f: File): Promise<{ dataUrl: string; width: number; height: number }> {
  const img = await loadImage(f)
  const crop = coverCrop(img.naturalWidth, img.naturalHeight)
  const out = outputSize(img.naturalWidth, img.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = out.w
  canvas.height = out.h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.fillStyle = '#ffffff' // transparent PNG areas become white, not black
  ctx.fillRect(0, 0, out.w, out.h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, out.w, out.h)
  for (const q of JPEG_QUALITIES) {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', q))
    if (blob && blob.size <= SHARE_IMAGE_MAX_BYTES) return { dataUrl: await blobToDataUrl(blob), width: out.w, height: out.h }
  }
  throw new Error('too_large')
}

const hostOf = (origin: string) => origin.replace(/^https?:\/\//, '').replace(/\/.*$/, '')

/** How the card looks in a WhatsApp chat (sent message bubble with the link preview). */
export function SharePreview({ value, url, fallbackTitle, textSample, logoUrl, dir }: { value: ShareValue; url: string; fallbackTitle: string; textSample?: string; logoUrl?: string | null; dir?: 'ltr' | 'rtl' }) {
  const title = value.share_title.trim() || fallbackTitle
  const desc = value.share_description.trim() || defaultShareDescription(title, textSample)
  const image = value.share_image_url.trim()
  return (
    <div dir={dir} className="rounded-card bg-[#E5DDD5] p-3 dark:bg-[#0B141A]">
      <div className="ms-auto w-[92%] max-w-[330px] rounded-xl rounded-se-sm bg-[#D9FDD3] p-1 text-[#111B21] shadow-sm dark:bg-[#005C4B] dark:text-[#E9EDEF]">
        <div className="overflow-hidden rounded-lg bg-[#CFF0C8] dark:bg-[#025144]">
          {image
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={image} alt="" className="block aspect-[1200/630] w-full bg-black/5 object-cover" />
            : (
              <div className="flex items-center gap-2 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logoUrl || DEFAULT_SHARE_IMAGE.path} alt="" className="h-12 w-12 shrink-0 rounded-md bg-white object-contain" />
                <div className="min-w-0 flex-1">
                  <p dir="auto" className="truncate text-[13px] font-semibold">{title}</p>
                  <p dir="auto" className="line-clamp-2 text-xs opacity-75">{desc}</p>
                  <p dir="ltr" className="truncate text-start text-[11px] opacity-60">{hostOf(url)}</p>
                </div>
              </div>
            )}
          {image && (
            <div className="px-2.5 py-2">
              <p dir="auto" className="line-clamp-2 text-[13px] font-semibold leading-snug">{title}</p>
              <p dir="auto" className="mt-0.5 line-clamp-2 text-xs opacity-75">{desc}</p>
              <p dir="ltr" className="mt-0.5 truncate text-[11px] opacity-60">{hostOf(url)}</p>
            </div>
          )}
        </div>
        <p className="flex items-end justify-between gap-2 px-1.5 pb-0.5 pt-1">
          <span dir="ltr" className="break-all text-[13px] text-[#027EB5] underline dark:text-[#53BDEB]">{url.replace(/^https?:\/\//, '')}</span>
          <span className="flex shrink-0 items-center gap-0.5 text-[10px] opacity-60" aria-hidden="true">12:00<CheckIcon className="h-3 w-3" /></span>
        </p>
      </div>
    </div>
  )
}

export function ShareCardEditor({ value, onChange, url, fallbackTitle, textSample, logoUrl, disabled }: {
  value: ShareValue; onChange: (patch: Partial<ShareValue>) => void; url: string; fallbackTitle: string; textSample?: string; logoUrl?: string | null; disabled?: boolean
}) {
  const { t, dir } = useT(messages)
  const input = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [previewDir, setPreviewDir] = useState<'ltr' | 'rtl' | null>(null)
  const shownDir = previewDir || (dir === 'rtl' ? 'rtl' : 'ltr')

  const upload = async (f: File | undefined) => {
    if (!f) return
    if (!(SHARE_IMAGE_TYPES as readonly string[]).includes(f.type)) { toast.error(t('share_img_bad_type')); return }
    if (f.size > SOURCE_MAX_BYTES) { toast.error(t('share_img_too_large')); return }
    setBusy(true)
    try {
      const img = await prepareImage(f)
      const r = await axios.post('/api/crm/wa-links/upload', { image: img.dataUrl })
      onChange({ share_image_url: String(r.data.url || ''), share_image_width: r.data.width ?? img.width, share_image_height: r.data.height ?? img.height })
    } catch (e) {
      const code = (e as { response?: { data?: { code?: string } }; message?: string })?.response?.data?.code || (e as Error)?.message
      toast.error(code === 'too_large' ? t('share_img_too_large') : code === 'unsupported_type' || code === 'decode' ? t('share_img_bad_type') : t('share_img_failed'))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex min-w-0 flex-col gap-4">
        <Field label={t('share_title')} hint={t('share_title_hint')}>
          <Input value={value.share_title} maxLength={SHARE_TITLE_MAX} disabled={disabled} dir="auto" placeholder={fallbackTitle} onChange={e => onChange({ share_title: e.target.value })} />
        </Field>
        <Field label={t('share_desc')}>
          <Textarea rows={2} maxLength={SHARE_DESC_MAX} showCount disabled={disabled} dir="auto" value={value.share_description} placeholder={defaultShareDescription(value.share_title || fallbackTitle, textSample)} onChange={e => onChange({ share_description: e.target.value })} />
        </Field>
        <Field label={t('share_image')} hint={t('share_image_hint')}>
          <div className="flex flex-wrap items-center gap-3">
            {value.share_image_url
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={value.share_image_url} alt="" className="h-14 w-[107px] shrink-0 rounded-lg border border-line object-cover" />
              : <span aria-hidden="true" className="flex h-14 w-[107px] shrink-0 items-center justify-center rounded-lg border border-dashed border-line bg-surface-2 text-muted"><PhotoIcon className="h-5 w-5" /></span>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={ArrowUpTrayIcon} loading={busy} disabled={disabled} onClick={() => input.current?.click()}>
                {busy ? t('share_img_uploading') : value.share_image_url ? t('share_img_replace') : t('share_img_upload')}
              </Button>
              {value.share_image_url && !disabled && (
                <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={() => onChange({ share_image_url: '', share_image_width: null, share_image_height: null })}>{t('share_img_remove')}</Button>
              )}
            </div>
            <input ref={input} type="file" accept={SHARE_IMAGE_TYPES.join(',')} className="hidden" disabled={disabled} onChange={e => upload(e.target.files?.[0])} />
          </div>
        </Field>
      </div>
      <div className="min-w-0">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-muted">{t('share_preview')}</p>
          <div role="group" aria-label={t('share_preview_dir')} className="inline-flex rounded-lg border border-line p-0.5 text-[11px]">
            {(['ltr', 'rtl'] as const).map(d => (
              <button key={d} type="button" aria-pressed={shownDir === d} onClick={() => setPreviewDir(d)}
                className={cn('rounded-md px-2 py-0.5 font-medium', shownDir === d ? 'bg-chip text-brand-ink' : 'text-muted hover:text-ink')}>
                {d === 'ltr' ? t('share_dir_ltr') : t('share_dir_rtl')}
              </button>
            ))}
          </div>
        </div>
        <SharePreview value={value} url={url} fallbackTitle={fallbackTitle} textSample={textSample} logoUrl={logoUrl} dir={shownDir} />
        <p className="mt-2 text-xs text-muted">{t('share_preview_note')}</p>
      </div>
    </div>
  )
}
