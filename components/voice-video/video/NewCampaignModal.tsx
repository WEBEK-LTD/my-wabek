// New AI video campaign: template, audience, offer, delivery — with an
// audience / quota / cost check before anything is created.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ExclamationTriangleIcon, FilmIcon, UsersIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Select, Switch, Tabs } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/video'
import common from '@/locales/dashboard/voice-video/common'
import { errorField, OVERVIEW_KEY, useUsd, useVvErrorText, type VvOverview } from '../shared'
import type { VideoTemplate } from './types'
import { splitTags } from '@/lib/tags'

type Aud = 'all' | 'tags' | 'segment'
interface Preview { audience: number; audience_more: boolean; no_name: number; quota_left: number; will_create: number; estimate: { perVideo: number; total: number }; enabled: boolean }

export function NewCampaignModal({ open, onClose, templates, o, initialTemplate }: { open: boolean; onClose: () => void; templates: VideoTemplate[]; o: VvOverview; initialTemplate?: string | null }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const usd = useUsd()
  const qc = useQueryClient()
  const err = useVvErrorText()
  const usable = useMemo(() => templates.filter(x => !x.is_archived && (x.kind === 'avatar' || x.base_video_path)), [templates])
  const [name, setName] = useState('')
  const [templateId, setTemplateId] = useState('')
  const [aud, setAud] = useState<Aud>('all')
  const [tags, setTags] = useState('')
  const [segmentId, setSegmentId] = useState('')
  const [offer, setOffer] = useState('')
  const [delivery, setDelivery] = useState<'video' | 'link'>('video')
  const [sendWhenReady, setSendWhenReady] = useState(true)
  const [instanceId, setInstanceId] = useState('')
  const [tpl, setTpl] = useState('')
  const [tplLang, setTplLang] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [skipUnnamed, setSkipUnnamed] = useState(false)
  const [bad, setBad] = useState<string | null>(null)
  const segments = useQuery<{ segments: { id: string; name: string }[] }>('segments-list', () => axios.get('/api/segments').then(r => r.data), { enabled: open && aud === 'segment', retry: false })

  useEffect(() => {
    if (!open) return
    setName(''); setAud('all'); setTags(''); setSegmentId(''); setDelivery('video'); setSendWhenReady(true); setInstanceId(''); setTpl(''); setPreview(null); setSkipUnnamed(false); setBad(null)
    const first = usable.find(x => x.id === initialTemplate) || usable[0]
    setTemplateId(first?.id || ''); setOffer(first?.default_offer || ''); setTplLang(first?.language || 'en')
  }, [open, usable, initialTemplate])
  useEffect(() => { setPreview(null); setSkipUnnamed(false) }, [templateId, aud, tags, segmentId])
  useEffect(() => { setBad(null) }, [name, templateId, aud, tags, segmentId, instanceId, tpl, tplLang])

  const audience = () => aud === 'tags' ? { tags: splitTags(tags) } : aud === 'segment' ? { segment_id: segmentId } : { all: true }
  const body = () => ({
    name: name.trim(), template_id: templateId, audience: audience(), offer: offer.trim() || null, delivery, send_when_ready: sendWhenReady,
    instance_id: instanceId || null, wa_template_name: tpl.trim() || null, wa_template_lang: tplLang || 'en',
  })
  const failed = (e: unknown) => { setBad(errorField(e)); toast.error(err(e)) }
  const errFor = (k: string) => (bad === k ? tc('err_invalid_field') : undefined)
  const check = useMutation((skip: boolean) => axios.post('/api/ai-videos/campaigns', { ...body(), skip_unnamed: skip, name: name.trim() || '-', preview: true }).then(r => r.data as Preview), {
    onSuccess: setPreview, onError: failed,
  })
  const create = useMutation(() => axios.post('/api/ai-videos/campaigns', { ...body(), skip_unnamed: skipUnnamed }).then(r => r.data as { created: number }), {
    onSuccess: r => { toast.success(t('created', { n: fmtNumber(r.created) })); qc.invalidateQueries('ai-campaigns'); qc.invalidateQueries('ai-videos'); qc.invalidateQueries(OVERVIEW_KEY); onClose() },
    onError: failed,
  })
  const audienceOk = aud === 'all' || (aud === 'tags' && splitTags(tags).length > 0) || (aud === 'segment' && segmentId)
  const canCheck = !!templateId && !!audienceOk
  const canCreate = canCheck && !!name.trim() && !!preview && preview.will_create > 0

  return (
    <Modal open={open} onClose={onClose} size="lg" icon={FilmIcon} title={t('nc_title')} description={t('nc_desc')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        {!preview
          ? <Button disabled={!canCheck} loading={check.isLoading} onClick={() => check.mutate(false)}>{t('preview_btn')}</Button>
          : <Button disabled={!canCreate || check.isLoading} loading={create.isLoading} onClick={() => create.mutate()}>{t('create', { n: fmtNumber(preview.will_create) })}</Button>}
      </>}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_name')} error={errFor('name')} required><Input value={name} onChange={e => setName(e.target.value)} placeholder={t('f_name_ph')} maxLength={120} /></Field>
          <Field label={t('f_template')} error={errFor('template_id')}>
            <Select value={templateId} onChange={e => { setTemplateId(e.target.value); const x = usable.find(u => u.id === e.target.value); if (x) { setOffer(x.default_offer || ''); setTplLang(x.language) } }}
              options={usable.map(x => ({ value: x.id, label: `${x.name} · ${x.kind === 'avatar' ? t('kind_avatar') : t('kind_overlay')}` }))} />
          </Field>
        </div>
        <div className="flex flex-col gap-3">
          <span className="text-sm font-medium text-ink">{t('f_audience')}</span>
          <div className="-mx-1 overflow-x-auto px-1">
            <Tabs variant="segmented" size="sm" idPrefix="aud" value={aud} onChange={id => setAud(id as Aud)} aria-label={t('f_audience')}
              tabs={[{ id: 'all', label: t('aud_all') }, { id: 'tags', label: t('aud_tags') }, { id: 'segment', label: t('aud_segment') }]} />
          </div>
          {aud === 'tags' && <Field label={t('f_tags')} hint={t('f_tags_hint')} error={errFor('audience')}><Input value={tags} onChange={e => setTags(e.target.value)} dir="auto" /></Field>}
          {aud === 'segment' && (
            <Field label={t('f_segment')} error={errFor('audience')}>
              <Select value={segmentId} onChange={e => setSegmentId(e.target.value)} placeholder={segments.data?.segments?.length ? '—' : t('segment_none')}
                options={(segments.data?.segments || []).map(s => ({ value: s.id, label: s.name }))} />
            </Field>
          )}
        </div>
        <Field label={t('f_offer')}><Input value={offer} onChange={e => setOffer(e.target.value)} placeholder={t('f_offer_ph')} maxLength={120} dir="auto" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_delivery')}>
            <Select value={delivery} onChange={e => setDelivery(e.target.value as 'video' | 'link')} options={[{ value: 'video', label: t('del_video') }, { value: 'link', label: t('del_link') }]} />
          </Field>
          <Field label={t('f_instance')} error={errFor('instance_id')}>
            <Select value={instanceId} onChange={e => setInstanceId(e.target.value)}
              options={[{ value: '', label: t('instance_auto') }, ...(o.instances || []).filter(i => !i.no_access).map(i => ({ value: i.id, label: i.display_name || i.phone_number || i.id.slice(0, 8) }))]} />
          </Field>
          <Field label={t('f_wa_tpl')} hint={t('f_wa_tpl_hint')} error={errFor('wa_template_name') && t('bad_wa_tpl')}><Input dir="ltr" className="font-mono" value={tpl} onChange={e => setTpl(e.target.value.toLowerCase())} placeholder="video_offer" /></Field>
          <Field label={t('f_wa_tpl_lang')} error={errFor('wa_template_lang') && t('bad_wa_tpl_lang')}><Input dir="ltr" value={tplLang} onChange={e => setTplLang(e.target.value)} placeholder="ar" /></Field>
        </div>
        <Switch checked={sendWhenReady} onChange={setSendWhenReady} label={t('f_send_when_ready')} description={t('f_send_when_ready_desc')} />

        {preview && (
          <div className="flex flex-col gap-2 rounded-xl border border-line-soft bg-surface-2 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-ink"><UsersIcon className="h-4 w-4 text-brand-ink" aria-hidden="true" />{t('pv_audience', { n: fmtNumber(preview.audience) })}</p>
            {preview.audience_more && <p className="text-warning">{t('pv_more', { n: fmtNumber(preview.audience) })}</p>}
            <p className="text-muted">{preview.quota_left < 0 ? t('pv_quota_unlimited') : t('pv_quota', { n: fmtNumber(preview.quota_left) })}</p>
            <p className="text-muted">{t('pv_cost', { amount: usd(preview.estimate.total) })}</p>
            {preview.audience === 0 && <p className="flex items-center gap-1.5 text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('pv_none')}</p>}
            {preview.audience > preview.will_create && preview.will_create > 0 && <p className="flex items-center gap-1.5 text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('pv_over', { n: fmtNumber(preview.will_create) })}</p>}
            {preview.no_name > 0 && (
              <div className="mt-1 border-t border-line-soft pt-3">
                <Switch checked={skipUnnamed} disabled={check.isLoading} onChange={on => { setSkipUnnamed(on); check.mutate(on) }} label={t('pv_no_name', { n: fmtNumber(preview.no_name) })} description={t('pv_no_name_desc')} />
              </div>
            )}
            {!preview.enabled && <p className="flex items-center gap-1.5 text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{tc('err_video_disabled')}</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}
