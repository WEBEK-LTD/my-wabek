// Create / edit an AI video template: overlay (own video + name) or avatar.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUpTrayIcon, FilmIcon, SparklesIcon, VideoCameraIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Field, Input, Modal, NumberInput, ProgressBar, Select, Switch, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/video'
import common from '@/locales/dashboard/voice-video/common'
import { DEFAULT_OVERLAY, fillVars, HEADLINE_MAX, SUBLINE_MAX, type Overlay } from '@/lib/voice-video/video/text'
import { hexColor } from '@/lib/hex-color'
import { scriptSeconds } from '@/lib/voice-video/costs'
import { errorField, OVERVIEW_KEY, useVvErrorText, type VvOverview } from '../shared'
import type { VideoTemplate } from './types'

type M = typeof messages.en
type Draft = Partial<VideoTemplate> & { overlay: Overlay }

const blank = (lang: string): Draft => ({
  name: '', kind: 'overlay', provider: 'render', overlay: { ...DEFAULT_OVERLAY }, avatar_id: '', voice_id: '', script: '', aspect: '9:16', background: '',
  language: (['en', 'ar', 'fr', 'tr'].includes(lang) ? lang : 'en') as VideoTemplate['language'], default_offer: '', caption: '', cta_label: '', cta_url: '',
})

/** Live overlay preview over the uploaded base video (or an empty frame), in the video's own shape and with the text in its real proportion. */
function OverlayPreview({ url, overlay, name, offer }: { url: string | null; overlay: Overlay; name: string; offer: string }) {
  const [shape, setShape] = useState<{ w: number; h: number } | null>(null)
  const [width, setWidth] = useState(0)
  const frame = useRef<HTMLDivElement>(null)
  useEffect(() => { setShape(null) }, [url])
  useEffect(() => {
    const el = frame.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const o = new ResizeObserver(() => setWidth(el.clientWidth))
    o.observe(el)
    return () => o.disconnect()
  }, [])
  const vars = { name: name || '{{name}}', offer: offer || '{{offer}}' }
  const head = fillVars(overlay.headline, vars)
  const sub = fillVars(overlay.subline, vars)
  const pos = overlay.position === 'top' ? 'top-[8%]' : overlay.position === 'center' ? 'top-1/2 -translate-y-1/2' : 'bottom-[14%]'
  // The size is meant for a video 1080 pixels wide.
  const size = (overlay.size * (width || 220)) / 1080
  const box = overlay.box ? 'bg-black/45' : '[text-shadow:0_1px_2px_rgba(0,0,0,.7)]'
  const line = (px: number): React.CSSProperties => ({ fontSize: px, lineHeight: 1.36, padding: overlay.box ? size * 0.35 : 0 })
  const ratio = shape ? shape.w / shape.h : 9 / 16
  return (
    <div ref={frame} style={{ aspectRatio: String(ratio), maxWidth: ratio > 1 ? 320 : 220 }} className="relative mx-auto w-full overflow-hidden rounded-xl border border-line bg-deep-hero">
      {url ? <video src={url} className="absolute inset-0 h-full w-full object-cover" muted playsInline loop autoPlay preload="metadata"
        onLoadedMetadata={e => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setShape({ w: v.videoWidth, h: v.videoHeight }) }} /> :
        <div className="absolute inset-0 flex items-center justify-center text-deep-muted"><VideoCameraIcon className="h-10 w-10 opacity-40" aria-hidden="true" /></div>}
      <div className={cn('absolute inset-x-[4%] flex flex-col items-center text-center font-bold', pos)} style={{ color: hexColor(overlay.color) || '#FFFFFF', gap: overlay.box ? 1 : size * 0.4 }}>
        {head && <span dir="auto" className={cn('max-w-full break-words', box)} style={line(size)}>{head}</span>}
        {sub && <span dir="auto" className={cn('max-w-full break-words', box)} style={line(size * 0.6)}>{sub}</span>}
      </div>
    </div>
  )
}

function useUpload(templateId: string | null, onDone: () => void) {
  const { t } = useT(messages)
  const err = useVvErrorText()
  const [pct, setPct] = useState<number | null>(null)
  const run = async (file: File) => {
    if (!templateId) return
    try {
      setPct(0)
      const seconds = await new Promise<number>(resolve => {
        const v = document.createElement('video')
        v.preload = 'metadata'
        v.onloadedmetadata = () => { resolve(Number.isFinite(v.duration) ? v.duration : 0); URL.revokeObjectURL(v.src) }
        v.onerror = () => resolve(0)
        v.src = URL.createObjectURL(file)
      })
      const start = (await axios.post(`/api/ai-videos/templates/${templateId}/upload`, { action: 'start', size: file.size, type: file.type || 'video/mp4' })).data as { upload_url: string; path: string }
      await new Promise<void>((resolve, reject) => {
        // Direct to private storage (Supabase signed upload URL), like storage-js uploadToSignedUrl.
        const xhr = new XMLHttpRequest()
        xhr.open('PUT', start.upload_url)
        xhr.setRequestHeader('x-upsert', 'true')
        xhr.upload.onprogress = e => { if (e.lengthComputable) setPct(Math.round((e.loaded / e.total) * 100)) }
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(String(xhr.status))))
        xhr.onerror = () => reject(new Error('network'))
        const form = new FormData()
        form.append('cacheControl', '3600')
        form.append('', file)
        xhr.send(form)
      })
      await axios.post(`/api/ai-videos/templates/${templateId}/upload`, { action: 'finish', path: start.path, seconds })
      toast.success(t('upload_done'))
      onDone()
    } catch (e) {
      toast.error(axios.isAxiosError(e) ? err(e, t('upload_failed')) : t('upload_failed'))
    } finally {
      setPct(null)
    }
  }
  return { pct, run }
}

export function TemplateEditor({ open, onClose, template, o }: { open: boolean; onClose: () => void; template: VideoTemplate | null; o: VvOverview }) {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const err = useVvErrorText()
  const [d, setD] = useState<Draft>(blank(lang))
  const [savedId, setSavedId] = useState<string | null>(null)
  const [previewName, setPreviewName] = useState('')
  const [bad, setBad] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const id = template?.id || savedId
  const detail = useQuery<{ template: VideoTemplate; base_video_url: string | null }>(['ai-template', id], () => axios.get(`/api/ai-videos/templates/${id}`).then(r => r.data), { enabled: open && !!id, retry: false })

  useEffect(() => {
    if (!open) return
    setSavedId(null); setBad(null); setPreviewName('')
    setD(template ? { ...template, overlay: { ...DEFAULT_OVERLAY, ...(template.overlay || {}) } } : blank(lang))
  }, [open, template, lang])

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(p => ({ ...p, [k]: v }))
  const setO = <K extends keyof Overlay>(k: K, v: Overlay[K]) => setD(p => ({ ...p, overlay: { ...p.overlay, [k]: v } }))
  const refresh = () => { qc.invalidateQueries('ai-templates'); qc.invalidateQueries(['ai-template', id]); qc.invalidateQueries(OVERVIEW_KEY) }
  const upload = useUpload(id, refresh)

  const save = useMutation(async () => {
    const body: Record<string, unknown> = {
      name: d.name, language: d.language, default_offer: d.default_offer || null, caption: d.caption || null, cta_label: d.cta_label || null, cta_url: d.cta_url || null,
    }
    if (d.kind === 'overlay') body.overlay = { ...d.overlay, color: hexColor(d.overlay.color) || '#FFFFFF' }
    else Object.assign(body, { avatar_id: d.avatar_id, voice_id: d.voice_id || null, script: d.script, aspect: d.aspect, background: d.background || null })
    if (id) return (await axios.put(`/api/ai-videos/templates/${id}`, body)).data.template as VideoTemplate
    return (await axios.post('/api/ai-videos/templates', { ...body, kind: d.kind, provider: d.kind === 'overlay' ? 'render' : d.provider })).data.template as VideoTemplate
  }, {
    onSuccess: row => {
      toast.success(t('saved_tpl')); refresh()
      if (!id && row.kind === 'overlay') { setSavedId(row.id); return } // stay open to upload the video
      onClose()
    },
    onError: (e: unknown) => {
      const f = errorField(e)
      if (f) setBad(f)
      toast.error(err(e, tc('save_failed')))
    },
  })

  const creds = new Set((o.credentials || []).map(c => c.provider))
  const providerMissing = d.kind === 'avatar' && d.provider && d.provider !== 'render' && !creds.has(d.provider)
  const serviceMissing = d.kind === 'overlay' && !o.service?.configured
  const colorOk = !!hexColor(d.overlay.color)
  const errFor = (k: string) => (bad === k ? tc('err_invalid_field') : undefined)
  const baseUrl = detail.data?.base_video_url || null
  const secs = useMemo(() => scriptSeconds(d.script || ''), [d.script])

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={FilmIcon} title={id ? t('te_edit') : t('te_new')}
      footer={<><Button variant="secondary" onClick={onClose}>{savedId ? tc('close') : tc('cancel')}</Button><Button loading={save.isLoading} disabled={!d.name?.trim() || (d.kind === 'overlay' && !colorOk)} onClick={() => save.mutate()}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-5">
        {!id && (
          <div className="grid gap-2 sm:grid-cols-2">
            {(['overlay', 'avatar'] as const).map(k => (
              <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => setD(p => ({ ...p, kind: k, provider: k === 'overlay' ? 'render' : 'heygen' }))}
                className={cn('flex gap-3 rounded-xl border p-3 text-start transition-colors', d.kind === k ? 'border-brand-teal bg-chip/50 shadow-ring' : 'border-line hover:border-line-strong')}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink">{k === 'overlay' ? <VideoCameraIcon className="h-5 w-5" aria-hidden="true" /> : <SparklesIcon className="h-5 w-5" aria-hidden="true" />}</span>
                <span><span className="block text-sm font-semibold text-ink">{t(k === 'overlay' ? 'kind_overlay' : 'kind_avatar')}</span><span className="mt-0.5 block text-xs leading-relaxed text-muted">{t(k === 'overlay' ? 'kind_overlay_desc' : 'kind_avatar_desc')}</span></span>
              </button>
            ))}
          </div>
        )}
        {serviceMissing && <p className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('service_missing')}</p>}
        {providerMissing && <p className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('key_missing', { provider: tc(`p_${d.provider}` as keyof typeof common.en) })}</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_tname')} required error={errFor('name')}><Input value={d.name || ''} onChange={e => set('name', e.target.value)} placeholder={t('f_tname_ph')} maxLength={120} /></Field>
          <Field label={t('f_language')}>
            <Select value={d.language} onChange={e => set('language', e.target.value as VideoTemplate['language'])} options={(['ar', 'en', 'fr', 'tr'] as const).map(l => ({ value: l, label: t(`lang_${l}` as keyof M) }))} />
          </Field>
          {d.kind === 'avatar' && (
            <Field label={t('f_provider')}>
              <Select value={d.provider} disabled={!!id} onChange={e => set('provider', e.target.value as VideoTemplate['provider'])}
                options={[{ value: 'heygen', label: 'HeyGen' }, { value: 'did', label: 'D-ID' }, { value: 'synthesia', label: 'Synthesia' }]} />
            </Field>
          )}
          <Field label={t('f_offer')} error={errFor('default_offer')}><Input value={d.default_offer || ''} onChange={e => set('default_offer', e.target.value)} placeholder={t('f_offer_ph')} maxLength={120} dir="auto" /></Field>
        </div>

        {d.kind === 'overlay' ? (
          <div className="grid gap-5 lg:grid-cols-[1fr_240px]">
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2 rounded-xl border border-line-soft bg-surface-2 p-4">
                <span className="text-sm font-medium text-ink">{t('f_base')}</span>
                {!id ? <p className="text-xs text-muted">{t('base_hint')}</p> : (
                  <>
                    <p className="text-xs text-muted">{detail.data?.template.base_video_path ? `${((detail.data.template.base_video_bytes || 0) / 1048576).toFixed(1)} MB${detail.data.template.base_video_seconds ? ` · ${t('secs', { n: Math.round(detail.data.template.base_video_seconds) })}` : ''}` : t('base_missing')}</p>
                    {upload.pct !== null ? <ProgressBar value={upload.pct} max={100} size="sm" label={t('uploading', { pct: upload.pct })} showValue={false} /> : (
                      <Button size="sm" variant="secondary" icon={ArrowUpTrayIcon} className="self-start" onClick={() => fileRef.current?.click()}>{detail.data?.template.base_video_path ? t('replace') : t('upload')}</Button>
                    )}
                    <input ref={fileRef} type="file" accept="video/mp4" className="sr-only" aria-label={t('upload')} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload.run(f) }} />
                  </>
                )}
              </div>
              <p className="text-xs text-muted">{t('placeholders')}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('f_headline')}><Input value={d.overlay.headline} onChange={e => setO('headline', e.target.value)} maxLength={HEADLINE_MAX} dir="auto" /></Field>
                <Field label={t('f_subline')}><Input value={d.overlay.subline} onChange={e => setO('subline', e.target.value)} maxLength={SUBLINE_MAX} dir="auto" /></Field>
                <Field label={t('f_position')}>
                  <Select value={d.overlay.position} onChange={e => setO('position', e.target.value as Overlay['position'])}
                    options={[{ value: 'top', label: t('pos_top') }, { value: 'center', label: t('pos_center') }, { value: 'bottom', label: t('pos_bottom') }]} />
                </Field>
                <Field label={t('f_color')} error={colorOk ? undefined : t('bad_color')}>
                  <div className="flex items-center gap-2">
                    <input type="color" aria-label={t('f_color')} value={hexColor(d.overlay.color) || '#ffffff'} onChange={e => setO('color', e.target.value.toUpperCase())} className="h-10 w-12 cursor-pointer rounded-field border border-line-strong bg-surface" />
                    <Input dir="ltr" value={d.overlay.color} onChange={e => setO('color', e.target.value)} size="sm" wrapperClassName="flex-1" />
                  </div>
                </Field>
                <Field label={t('f_size')} hint={t('f_size_hint')}><NumberInput min={24} max={140} value={d.overlay.size} onChange={n => setO('size', Math.round(n))} /></Field>
                <div className="flex items-end pb-2"><Switch checked={d.overlay.box} onChange={v => setO('box', v)} label={t('f_box')} /></div>
                <Field label={t('f_start')}><NumberInput min={0} max={600} step="0.5" value={d.overlay.start} onChange={n => setO('start', n)} /></Field>
                <Field label={t('f_end')} error={d.overlay.end > 0 && d.overlay.end <= d.overlay.start ? t('bad_end') : undefined}><NumberInput min={0} max={600} step="0.5" value={d.overlay.end} onChange={n => setO('end', n)} /></Field>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <span className="text-sm font-medium text-ink">{t('preview_title')}</span>
              <OverlayPreview url={baseUrl} overlay={d.overlay} name={previewName} offer={d.default_offer || ''} />
              <p className="text-xs text-muted">{t('preview_note')}</p>
              <Field label={t('preview_as')}><Input size="sm" value={previewName} onChange={e => setPreviewName(e.target.value)} placeholder="{{name}}" dir="auto" /></Field>
            </div>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_avatar_id')} hint={t(`hint_avatar_${d.provider === 'did' ? 'did' : d.provider === 'synthesia' ? 'synthesia' : 'heygen'}` as keyof M)} error={errFor('avatar_id')} required>
              <Input dir="ltr" className="font-mono" value={d.avatar_id || ''} onChange={e => set('avatar_id', e.target.value)} />
            </Field>
            <Field label={t('f_voice_id')} hint={t('f_voice_hint')} error={errFor('voice_id')}><Input dir="ltr" className="font-mono" value={d.voice_id || ''} onChange={e => set('voice_id', e.target.value)} /></Field>
            <div className="sm:col-span-2">
              <Field label={t('f_script')} hint={t('f_script_hint', { n: secs })} error={errFor('script')} required>
                <Textarea rows={4} value={d.script || ''} onChange={e => set('script', e.target.value)} maxLength={1500} showCount dir="auto" />
              </Field>
            </div>
            <Field label={t('f_aspect')}>
              <Select value={d.aspect} onChange={e => set('aspect', e.target.value as VideoTemplate['aspect'])}
                options={[{ value: '9:16', label: t('aspect_9_16') }, { value: '16:9', label: t('aspect_16_9') }, { value: '1:1', label: t('aspect_1_1') }]} />
            </Field>
            <Field label={t('f_background')} error={errFor('background')}><Input dir="ltr" value={d.background || ''} onChange={e => set('background', e.target.value)} placeholder="#0E6C72" /></Field>
            <div className="flex items-center gap-2 sm:col-span-2"><Badge tone="violet" size="sm">{t('ai_label')}</Badge><span className="text-xs text-muted">{t('kind_avatar_desc')}</span></div>
          </div>
        )}

        <Field label={t('f_caption')} hint={t('f_caption_hint')}><Textarea rows={3} value={d.caption || ''} onChange={e => set('caption', e.target.value)} maxLength={900} dir="auto" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_cta_label')}><Input value={d.cta_label || ''} onChange={e => set('cta_label', e.target.value)} placeholder={t('f_cta_label_ph')} maxLength={40} dir="auto" /></Field>
          <Field label={t('f_cta_url')} error={errFor('cta_url')}><Input dir="ltr" value={d.cta_url || ''} onChange={e => set('cta_url', e.target.value)} placeholder="https://" /></Field>
        </div>
      </div>
    </Modal>
  )
}
