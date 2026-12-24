import { useEffect, useRef, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowUturnLeftIcon, ClipboardDocumentIcon, DocumentDuplicateIcon, ExclamationTriangleIcon, PaperAirplaneIcon, PaperClipIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, EmptyState, Field, Input, Modal, Skeleton } from '@/components/ui'
import { fileRefusal, uploadErrorText, uploadMedia } from './uploadMedia'
import { mimeOfFile } from '@/lib/media-types'
import type { templateExtras } from '@/lib/campaign-templates'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/inbox'
import { MediaBubbleContent } from './MessageBubble'
import { apiErrorText } from './utils'

export interface InboxTemplate extends Partial<ReturnType<typeof templateExtras>> {
  name: string
  status: string
  category?: string
  language?: string
  body?: string
  variableCount?: number
  parameterFormat?: 'NAMED' | 'POSITIONAL'
  paramNames?: string[]
  hasButtons?: boolean
}

/** Positional values → array ({{1}}, {{2}} …); named → object ({{name}} …). */
type TextParams = string[] | Record<string, string>

/** File types Meta takes in the header of a template. */
const HEADER_FILES = { image: 'image/jpeg,image/png', video: 'video/mp4,video/3gpp', document: 'application/pdf' }
type HeaderFile = keyof typeof HEADER_FILES

/** What the agent filled in, as /api/whatsapp/chat-send takes it. */
export interface TemplateParams {
  params: TextParams
  header_params?: TextParams
  header_media?: { type: HeaderFile; url: string; filename?: string; mime_type?: string }
  button_params?: { index: number; text: string }[]
}

// Values besides the body variables; "#" cannot be part of a variable's name.
const HEADER = '#header'
const linkKey = (index: number) => `#link${index}`
const fillLink = (url: string, value?: string) => url.replace(/\{\{\s*1\s*\}\}/, m => value?.trim() || m)
const isFileUrl = (v: string) => /^https:\/\/[^\s/]+\/\S+$/i.test(v)

/** Variable keys of a template, in body order. */
function templateVars(tpl: InboxTemplate): string[] {
  if (tpl.parameterFormat === 'NAMED' && tpl.paramNames?.length) return tpl.paramNames
  return Array.from({ length: tpl.variableCount || 0 }, (_, i) => String(i + 1))
}

function renderPreview(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k: string) => (values[k] ? values[k] : m))
}

/**
 * Approved Meta templates of the conversation's number. The agent picks one,
 * fills in its variables, checks the preview and sends it (Cloud API numbers;
 * the only way to reach a customer outside the 24-hour window).
 */
export function TemplatesModal({ open, onClose, instanceId, onSend, defaults }: {
  open: boolean
  onClose: () => void
  instanceId?: string | null
  /** Sends the template; resolve on success (the modal closes), reject to stay open. */
  onSend?: (tpl: InboxTemplate, params: TemplateParams) => Promise<void>
  /** Suggested value for the first variable (e.g. the contact's name). */
  defaults?: { first?: string }
}) {
  const { t, lang } = useT(messages)
  const { data, isLoading, isError } = useQuery(['inbox-templates', instanceId],
    () => axios.get('/api/whatsapp/templates', { params: { instance_id: instanceId } }).then(r => r.data),
    { enabled: open && !!instanceId, staleTime: 5 * 60000, retry: false })

  const templates: InboxTemplate[] = (data?.templates || []).filter((tpl: InboxTemplate) => tpl.status === 'APPROVED')

  const [selected, setSelected] = useState<InboxTemplate | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [media, setMedia] = useState<{ url: string; filename?: string; mime_type?: string }>({ url: '' })
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const round = useRef(0) // an upload belongs to the template it was started for

  useEffect(() => { if (!open) { setSelected(null); setValues({}) } }, [open])

  const pick = (tpl: InboxTemplate) => {
    const vars = templateVars(tpl)
    round.current++
    setValues(vars.length && defaults?.first ? { [vars[0]]: defaults.first } : {})
    setMedia({ url: '' })
    setSelected(tpl)
  }

  const vars = selected ? templateVars(selected) : []
  const links = selected?.urlButtons || []
  const file = (Object.keys(HEADER_FILES) as HeaderFile[]).find(k => k === selected?.headerFormat?.toLowerCase())
  const fields: { key: string; label: React.ReactNode; max: number; hint?: React.ReactNode }[] = selected ? [
    ...(selected.headerVariableCount ? [{ key: HEADER, label: t('tpl_header_var'), max: 60 }] : []),
    ...vars.map((k, i) => ({ key: k, label: selected.parameterFormat === 'NAMED' ? <span dir="ltr">{`{{${k}}}`}</span> : t('tpl_var', { n: i + 1 }), max: 1024 })),
    ...links.map(b => ({
      key: linkKey(b.index), label: t('tpl_button_link', { label: b.text }), max: 2000,
      hint: <span dir="ltr" className="break-all font-mono">{fillLink(b.url, values[linkKey(b.index)])}</span>,
    })),
  ] : []
  const missing = fields.some(f => !values[f.key]?.trim()) || (!!file && !isFileUrl(media.url))

  const upload = async (chosen?: File) => {
    if (fileRef.current) fileRef.current.value = '' // the same file can be chosen again
    if (!chosen || !file) return
    if (!HEADER_FILES[file].split(',').includes(mimeOfFile(chosen.name, chosen.type) || '')) { toast.error(t('err_file_type')); return }
    const refusal = file === 'image' && chosen.size > 5 * 1024 * 1024 ? t('tpl_image_5mb') : fileRefusal(chosen, lang)
    if (refusal) { toast.error(refusal, { duration: 8000 }); return }
    const started = round.current
    setUploading(true)
    try {
      const up = await uploadMedia(chosen)
      if (started === round.current) setMedia({ url: up.url, filename: up.filename, mime_type: up.mimeType })
    } catch (e) { toast.error(uploadErrorText(e, lang), { duration: 8000 }) } finally { setUploading(false) }
  }

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success(t('copied')) } catch {}
  }

  const send = async () => {
    if (!selected || !onSend || sending) return
    if (missing) { toast.error(t('tpl_fill_all')); return }
    const text = (k: string) => values[k].trim()
    setSending(true)
    try {
      await onSend(selected, {
        params: selected.parameterFormat === 'NAMED' ? Object.fromEntries(vars.map(k => [k, text(k)])) : vars.map(text),
        ...(selected.headerVariableCount ? { header_params: selected.headerParamName ? { [selected.headerParamName]: text(HEADER) } : [text(HEADER)] } : {}),
        ...(file ? { header_media: { ...media, type: file } } : {}),
        ...(links.length ? { button_params: links.map(b => ({ index: b.index, text: text(linkKey(b.index)) })) } : {}),
      })
      onClose()
    } catch { /* the caller shows the error */ }
    finally { setSending(false) }
  }

  const footer = selected ? (
    <>
      <Button variant="secondary" icon={ArrowUturnLeftIcon} onClick={() => setSelected(null)} disabled={sending}>{t('tpl_back')}</Button>
      {onSend && <Button variant="dark" icon={PaperAirplaneIcon} loading={sending} disabled={missing || uploading} onClick={send}>{t('tpl_send')}</Button>}
    </>
  ) : (
    <Button variant="secondary" onClick={onClose}>{t('close')}</Button>
  )

  return (
    <Modal open={open} onClose={onClose} title={t('tpl_title')} description={t('tpl_d')} icon={DocumentDuplicateIcon} size="lg" footer={footer}>
      {selected ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[13px] font-semibold text-ink" dir="ltr">{selected.name}</span>
            {selected.language && <Badge size="sm" tone="neutral">{selected.language}</Badge>}
            {selected.category && <Badge size="sm" tone="brand">{selected.category}</Badge>}
          </div>
          {file && (
            <Field label={t(`tpl_header_${file}`)} hint={t('tpl_media_hint')} error={media.url && !isFileUrl(media.url) ? t('tpl_https_only') : undefined} required>
              {media.filename ? (
                <span className="inline-flex max-w-full items-center gap-2 self-start rounded-full border border-line bg-surface-2 py-1 pe-1 ps-3 text-sm text-body">
                  <PaperClipIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate" dir="auto">{media.filename}</span>
                  <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove_attachment')} disabled={sending} onClick={() => setMedia({ url: '' })} />
                </span>
              ) : (
                <div className="flex gap-2">
                  <Input dir="ltr" className="min-w-0 flex-1" value={media.url} maxLength={2048} placeholder="https://"
                    onChange={e => setMedia({ url: e.target.value.trim() })} />
                  <Button variant="secondary" icon={PaperClipIcon} loading={uploading} onClick={() => fileRef.current?.click()}>{t('tpl_choose_file')}</Button>
                </div>
              )}
              <input ref={fileRef} type="file" className="hidden" accept={HEADER_FILES[file]} onChange={e => upload(e.target.files?.[0])} />
            </Field>
          )}
          {fields.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map(f => (
                <Field key={f.key} label={f.label} hint={f.hint} required>
                  <Input dir={f.hint ? 'ltr' : 'auto'} value={values[f.key] || ''} maxLength={f.max}
                    onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} />
                </Field>
              ))}
            </div>
          )}
          {(selected.body || selected.headerText || file) && (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted">{t('tpl_preview')}</p>
              <div className="rounded-2xl border border-line bg-surface-2/60 p-3.5 text-[13px] leading-relaxed text-body">
                {file && isFileUrl(media.url) && <MediaBubbleContent msg={{ type: file, media_url: media.url, media_filename: media.filename }} />}
                {selected.headerText && (
                  <p className="mb-1 font-semibold text-ink" dir="auto">{renderPreview(selected.headerText, { [selected.headerParamName || '1']: values[HEADER] })}</p>
                )}
                {selected.body && <p className="whitespace-pre-wrap" dir="auto">{renderPreview(selected.body, values)}</p>}
              </div>
            </div>
          )}
          {selected.hasButtons && <p className="text-xs text-muted">{t('tpl_buttons_note')}</p>}
        </div>
      ) : isLoading ? (
        <div className="flex flex-col gap-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-20 w-full rounded-2xl" />)}</div>
      ) : isError ? (
        <EmptyState size="sm" icon={ExclamationTriangleIcon} title={t('tpl_error')} />
      ) : templates.length === 0 ? (
        <EmptyState size="sm" icon={DocumentDuplicateIcon} title={t('tpl_empty')} description={data?.note ? t('tpl_wa_web') : data?.error ? apiErrorText(data, t, lang, 'tpl_error') : undefined} />
      ) : (
        <ul className="flex max-h-[50vh] flex-col gap-2.5 overflow-y-auto">
          {templates.map(tpl => (
            <li key={`${tpl.name}-${tpl.language}`} className="rounded-2xl border border-line bg-surface-2/60 p-3.5">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-[13px] font-semibold text-ink" dir="ltr">{tpl.name}</span>
                {tpl.language && <Badge size="sm" tone="neutral">{tpl.language}</Badge>}
                {tpl.category && <Badge size="sm" tone="brand">{tpl.category}</Badge>}
                {!!tpl.variableCount && <Badge size="sm" tone="violet">{t('tpl_vars', { n: tpl.variableCount })}</Badge>}
              </div>
              {tpl.body && <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-body" dir="auto">{tpl.body}</p>}
              {tpl.blocked && <p className="mt-2 text-xs font-medium text-warning">{t(`tpl_no_${tpl.blocked}`)}</p>}
              <div className="mt-2 flex flex-wrap gap-1.5">
                {onSend && <Button size="xs" variant="dark" icon={PaperAirplaneIcon} disabled={!!tpl.blocked} onClick={() => pick(tpl)}>{t('tpl_pick')}</Button>}
                {tpl.body && <Button size="xs" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => copy(tpl.body || '')}>{t('tpl_copy')}</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
