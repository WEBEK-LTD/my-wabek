// Image setting of a landing block: upload (POST /api/landing-pages/upload,
// public landing-assets bucket) or an https link. crm/gaps #7.
import React, { useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUpTrayIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/landing'

const MAX_BYTES = 2 * 1024 * 1024
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

const readDataUrl = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result || ''))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(f)
})

export function ImageField({ label, value, onChange, disabled, hint, error }: { label: string; value: string; onChange: (url: string) => void; disabled?: boolean; hint?: string; error?: string }) {
  const { t } = useT(messages)
  const input = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)

  const upload = async (f: File | undefined) => {
    if (!f) return
    if (!TYPES.includes(f.type)) { toast.error(t('img_bad_type')); return }
    if (f.size > MAX_BYTES) { toast.error(t('img_too_large')); return }
    setBusy(true)
    try {
      const r = await axios.post('/api/landing-pages/upload', { image: await readDataUrl(f) })
      onChange(String(r.data.url || ''))
    } catch (e) {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      toast.error(code === 'too_large' ? t('img_too_large') : code === 'unsupported_type' ? t('img_bad_type') : t('img_failed'))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <Field label={label} hint={hint || t('img_upload_hint')} error={error}>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          {value
            ? <img src={value} alt="" className="h-14 w-14 shrink-0 rounded-xl border border-line object-cover" />
            : <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-dashed border-line bg-surface-2 text-muted"><ArrowUpTrayIcon className="h-5 w-5" /></span>}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={ArrowUpTrayIcon} loading={busy} disabled={disabled} onClick={() => input.current?.click()}>
              {busy ? t('img_uploading') : value ? t('img_replace') : t('img_upload')}
            </Button>
            {value && !disabled && <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={() => onChange('')}>{t('img_remove')}</Button>}
          </div>
          <input ref={input} type="file" accept={TYPES.join(',')} className="hidden" disabled={disabled} onChange={e => upload(e.target.files?.[0])} />
        </div>
        <Input value={value} invalid={!!error} disabled={disabled} dir="ltr" placeholder={`https://  (${t('img_or_url')})`} maxLength={2000} aria-label={label} onChange={e => onChange(e.target.value)} />
      </div>
    </Field>
  )
}
