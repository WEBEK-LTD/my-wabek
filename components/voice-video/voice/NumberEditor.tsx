// Create / edit one phone number of the AI phone bot.
import React, { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { PhoneIcon, SpeakerWaveIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Field, Input, Modal, NumberInput, Select, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/voice'
import common from '@/locales/dashboard/voice-video/common'
import { CALL_LANGUAGES, TWILIO_VOICES, spokenLang, type CallLanguage } from '@/lib/voice-video/voice/languages'
import { openingLine } from '@/lib/voice-video/voice/rules'
import { zoneOptions } from '@/lib/timezones'
import { CopyField, errorCode, errorField, OVERVIEW_KEY, SectionTitle, useVvErrorText, type VvOverview } from '../shared'
import { HoursEditor, type Hours } from './HoursEditor'

type M = typeof messages.en
export interface VoiceNumber {
  id: string; provider: 'twilio' | 'vonage'; phone_number: string; label: string | null; mode: 'gather' | 'stream'; is_active: boolean
  webhook_configured_at: string | null; language: CallLanguage; voice: string | null; tts_provider: 'provider' | 'elevenlabs'; elevenlabs_voice_id: string | null
  business_name: string | null; greeting: string | null; disclosure_text: string | null; instructions: string | null; timezone: string
  business_hours: Hours; after_hours_action: 'ai' | 'voicemail' | 'forward'; forward_number: string | null; handoff_keywords: string[]
  handoff_on_request: boolean; max_call_minutes: number; record_calls: boolean; can_answer_kb: boolean; can_book: boolean; can_take_orders: boolean
  can_capture_leads: boolean; booking_service_id: string | null; followup_enabled: boolean; followup_instance_id: string | null
  followup_template_name: string | null; followup_template_lang: string | null; callback_assignee_id: string | null
  webhooks: { voice_url?: string; status_url?: string; answer_url?: string; event_url?: string }
  month?: { calls: number; minutes: number }
}

const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }

const blank = (): Partial<VoiceNumber> => ({
  provider: 'twilio', phone_number: '', label: '', mode: 'gather', language: 'ar-EG', voice: null, tts_provider: 'provider', elevenlabs_voice_id: '',
  business_name: '', greeting: '', disclosure_text: '', instructions: '', timezone: browserTz(), business_hours: {}, after_hours_action: 'ai',
  forward_number: '', handoff_keywords: [], handoff_on_request: true, max_call_minutes: 10, record_calls: false, can_answer_kb: true, can_book: false,
  can_take_orders: false, can_capture_leads: true, booking_service_id: null, followup_enabled: true, followup_instance_id: null,
  followup_template_name: '', followup_template_lang: 'ar', callback_assignee_id: null, is_active: false,
})

type Section = 'basics' | 'voice' | 'handoff' | 'skills' | 'followup'
/** Where a refused field is (all others: the first section). */
const SECTION_OF: Record<string, Section> = {
  greeting: 'voice', disclosure_text: 'voice', instructions: 'voice', record_calls: 'voice', max_call_minutes: 'voice',
  business_hours: 'handoff', after_hours_action: 'handoff', forward_number: 'handoff', handoff_keywords: 'handoff', callback_assignee_id: 'handoff',
  booking_service_id: 'skills', followup_instance_id: 'followup', followup_template_name: 'followup', followup_template_lang: 'followup',
}

export function NumberEditor({ open, onClose, number, o, onSaved }: { open: boolean; onClose: () => void; number: VoiceNumber | null; o: VvOverview; onSaved?: (n: VoiceNumber) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [f, setF] = useState<Partial<VoiceNumber>>(blank())
  const [keywords, setKeywords] = useState('')
  const [section, setSection] = useState<Section>('basics')
  const [bad, setBad] = useState<{ field: string; code: string | null } | null>(null)
  useEffect(() => {
    if (!open) return
    const base = number ? { ...number } : blank()
    setF(base)
    setKeywords((base.handoff_keywords || []).join(', '))
    setSection('basics'); setBad(null)
  }, [open, number])
  const set = <K extends keyof VoiceNumber>(k: K, v: VoiceNumber[K]) => { setF(p => ({ ...p, [k]: v })); setBad(b => (b?.field === k ? null : b)) }
  const err = useVvErrorText()

  const save = useMutation(async () => {
    const body: Record<string, unknown> = {
      ...f, handoff_keywords: keywords.split(/[,\u060C\n]/).map(s => s.trim()).filter(Boolean),
      forward_number: f.forward_number || null, followup_template_name: f.followup_template_name || null,
      elevenlabs_voice_id: f.elevenlabs_voice_id || null, disclosure_text: f.disclosure_text || null,
    }
    delete body.id; delete body.webhooks; delete body.month; delete body.webhook_configured_at
    if (number) { delete body.provider; return (await axios.put(`/api/voice/numbers/${number.id}`, body)).data.number as VoiceNumber }
    return (await axios.post('/api/voice/numbers', body)).data.number as VoiceNumber
  }, {
    onSuccess: n => {
      qc.invalidateQueries('voice-numbers'); qc.invalidateQueries(OVERVIEW_KEY)
      // Another phone number: the provider does not send its calls to WABEK yet. Stay open on the addresses to enter there.
      const moved = !!number && number.phone_number !== n.phone_number
      toast.success(!number ? t('created') : moved ? t('updated_reconnect') : t('updated'))
      if (moved) setSection('basics')
      onSaved?.(n)
      if (number && !moved) onClose()
    },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { code?: string; missing?: string } } })?.response?.data
      const field = d?.code === 'duplicate' ? 'phone_number' : errorField(e)
      if (field) { setBad({ field, code: errorCode(e) }); setSection(SECTION_OF[field] || 'basics') }
      if (d?.code === 'setup_incomplete' && d.missing) { toast.error(t(`miss_${d.missing}` as keyof M)); return }
      toast.error(err(e, tc('save_failed')))
    },
  })

  const lang = (f.language || 'en-US') as CallLanguage
  const voices = TWILIO_VOICES[lang] || []
  const preview = useMemo(() => openingLine(spokenLang(lang), {
    business: (f.business_name || '').trim() || f.label || '…', disclosure: f.disclosure_text, greeting: f.greeting, recording: !!f.record_calls,
  }), [lang, f.business_name, f.label, f.disclosure_text, f.greeting, f.record_calls])
  const zones = useMemo(() => zoneOptions(f.timezone || 'UTC'), [f.timezone])
  const errFor = (k: string) => {
    if (bad?.field !== k) return undefined
    return bad.code === 'disclosure_ai' ? tc('err_disclosure_ai') : bad.code === 'disclosure_recording' ? tc('err_disclosure_recording') : bad.code === 'duplicate' ? tc('err_duplicate') : tc('err_invalid_field')
  }

  const sections: { id: Section; label: string }[] = [
    { id: 'basics', label: t('sec_number') }, { id: 'voice', label: t('sec_greeting') }, { id: 'handoff', label: t('sec_handoff') },
    { id: 'skills', label: t('sec_skills') }, { id: 'followup', label: t('sec_followup') },
  ]

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={PhoneIcon} title={number ? t('edit_title') : t('new_title')} description={number ? `${number.label || ''} ${number.phone_number}`.trim() : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} onClick={() => save.mutate()}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="-mx-1 overflow-x-auto px-1">
          <Tabs variant="segmented" size="sm" idPrefix="vn" value={section} onChange={id => setSection(id as Section)} tabs={sections} aria-label={t('edit_title')} />
        </div>

        {section === 'basics' && (
          <div className="flex flex-col gap-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('f_provider')}>
                <Select value={f.provider} disabled={!!number} onChange={e => set('provider', e.target.value as VoiceNumber['provider'])}
                  options={[{ value: 'twilio', label: 'Twilio' }, { value: 'vonage', label: 'Vonage' }]} />
              </Field>
              <Field label={t('f_phone')} hint={t('f_phone_hint')} error={errFor('phone_number')} required>
                <Input dir="ltr" inputMode="tel" value={f.phone_number || ''} onChange={e => set('phone_number', e.target.value)} placeholder="+971 4 123 4567" />
              </Field>
              <Field label={t('f_label')}><Input value={f.label || ''} onChange={e => set('label', e.target.value)} placeholder={t('f_label_ph')} /></Field>
              <Field label={t('f_business')}><Input value={f.business_name || ''} onChange={e => set('business_name', e.target.value)} /></Field>
            </div>
            <div className="flex flex-col gap-2">
              <SectionTitle>{t('f_mode')}</SectionTitle>
              <div className="grid gap-2 sm:grid-cols-2">
                {(['gather', 'stream'] as const).map(m => (
                  <button key={m} type="button" onClick={() => set('mode', m)} aria-pressed={f.mode === m}
                    className={cn('rounded-xl border p-3 text-start transition-colors', f.mode === m ? 'border-brand-teal bg-chip/50 shadow-ring' : 'border-line hover:border-line-strong')}>
                    <span className="flex items-center gap-2 text-sm font-semibold text-ink">{t(m === 'gather' ? 'mode_gather' : 'mode_stream')}{m === 'stream' && !o.service?.configured && <Badge size="sm" tone="warning">{tc('service_title')}</Badge>}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted">{t(m === 'gather' ? 'mode_gather_desc' : 'mode_stream_desc')}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('f_language')}>
                <Select value={lang} onChange={e => { set('language', e.target.value as CallLanguage); set('voice', null) }}
                  options={CALL_LANGUAGES.map(l => ({ value: l, label: t(`lang_${l.replace('-', '_')}` as keyof M) }))} />
              </Field>
              <Field label={t('f_tts')}>
                <Select value={f.tts_provider} onChange={e => set('tts_provider', e.target.value as VoiceNumber['tts_provider'])}
                  options={[{ value: 'provider', label: t('tts_provider') }, { value: 'elevenlabs', label: t('tts_elevenlabs') }]} />
              </Field>
              {f.tts_provider === 'elevenlabs' || f.mode === 'stream' ? (
                <Field label={t('f_el_voice')} hint={t('f_el_voice_hint')} error={errFor('elevenlabs_voice_id')}>
                  <Input dir="ltr" className="font-mono" value={f.elevenlabs_voice_id || ''} onChange={e => set('elevenlabs_voice_id', e.target.value)} />
                </Field>
              ) : f.provider === 'vonage' ? (
                <Field label={t('f_voice')}><p className="py-2 text-sm text-muted">{t('voice_vonage')}</p></Field>
              ) : (
                <Field label={t('f_voice')} error={errFor('voice')}>
                  <Select value={f.voice || voices[0]?.id || ''} onChange={e => set('voice', e.target.value)}
                    options={voices.map(v => ({ value: v.id, label: `${v.id.replace(/^(Polly|Google)\./, '')} · ${t(v.gender === 'f' ? 'voice_f' : 'voice_m')} · ${t(v.neural ? 'voice_natural' : 'voice_standard')}` }))} />
                </Field>
              )}
              <Field label={t('f_timezone')} error={errFor('timezone')}>
                <Select value={f.timezone} onChange={e => set('timezone', e.target.value)} options={zones} />
              </Field>
            </div>
            {number && !number.webhook_configured_at && <p className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{number.provider === 'twilio' ? t('reconnect_twilio') : t('reconnect_vonage')}</p>}
            {number && (
              <div className="flex flex-col gap-3 rounded-xl border border-line-soft bg-surface-2 p-4">
                <SectionTitle desc={number.provider === 'twilio' ? t('webhook_twilio_hint') : t('webhook_vonage_hint')}>{t('sec_webhooks')}</SectionTitle>
                {number.provider === 'twilio' ? (
                  <>
                    <CopyField label={t('webhook_voice')} value={number.webhooks.voice_url || ''} />
                    <CopyField label={t('webhook_status')} value={number.webhooks.status_url || ''} />
                  </>
                ) : (
                  <>
                    <CopyField label={t('webhook_answer')} value={number.webhooks.answer_url || ''} />
                    <CopyField label={t('webhook_event')} value={number.webhooks.event_url || ''} />
                  </>
                )}
              </div>
            )}
            {number && <Switch checked={!!f.is_active} onChange={v => set('is_active', v)} label={t('f_active')} description={t('f_active_desc')} />}
          </div>
        )}

        {section === 'voice' && (
          <div className="flex flex-col gap-4">
            <Field label={t('f_greeting')}><Input value={f.greeting || ''} onChange={e => set('greeting', e.target.value)} placeholder={t('f_greeting_ph')} maxLength={500} dir="auto" /></Field>
            <Field label={t('f_disclosure')} hint={t('f_disclosure_hint')} error={errFor('disclosure_text')}>
              <Textarea rows={2} value={f.disclosure_text || ''} onChange={e => set('disclosure_text', e.target.value)} maxLength={400} dir="auto" />
            </Field>
            <div className="flex gap-3 rounded-xl border border-line-soft bg-surface-2 p-4">
              <SpeakerWaveIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted">{t('preview')}</p>
                <p className="mt-1 text-sm text-ink" dir="auto">“{preview}”</p>
              </div>
            </div>
            <Field label={t('f_instructions')}>
              <Textarea rows={4} value={f.instructions || ''} onChange={e => set('instructions', e.target.value)} placeholder={t('f_instructions_ph')} maxLength={4000} showCount dir="auto" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Switch checked={!!f.record_calls} onChange={v => set('record_calls', v)} label={t('f_record')} description={t('f_record_desc')} />
              <Field label={t('f_max')} error={errFor('max_call_minutes')}>
                <NumberInput min={1} max={60} value={f.max_call_minutes ?? 10} onChange={n => set('max_call_minutes', Math.round(n))} />
              </Field>
            </div>
          </div>
        )}

        {section === 'handoff' && (
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <SectionTitle>{t('sec_hours')}</SectionTitle>
              {errFor('business_hours') && <p className="text-sm text-danger">{errFor('business_hours')}</p>}
              <HoursEditor value={(f.business_hours || {}) as Hours} onChange={h => set('business_hours', h)} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('f_after_hours')}>
                <Select value={f.after_hours_action} onChange={e => set('after_hours_action', e.target.value as VoiceNumber['after_hours_action'])}
                  options={[{ value: 'ai', label: t('ah_ai') }, { value: 'voicemail', label: t('ah_voicemail') }, { value: 'forward', label: t('ah_forward') }]} />
              </Field>
              <Field label={t('f_forward')} hint={t('f_forward_hint')} error={errFor('forward_number')}>
                <Input dir="ltr" inputMode="tel" value={f.forward_number || ''} onChange={e => set('forward_number', e.target.value)} placeholder="+971 50 123 4567" />
              </Field>
            </div>
            <Switch checked={!!f.handoff_on_request} onChange={v => set('handoff_on_request', v)} label={t('f_handoff_on')} />
            {f.handoff_on_request && (
              <Field label={t('f_keywords')} hint={t('f_keywords_hint')}><Input value={keywords} onChange={e => setKeywords(e.target.value)} dir="auto" /></Field>
            )}
            <Field label={t('f_assignee')} error={errFor('callback_assignee_id')}>
              <Select value={f.callback_assignee_id || ''} onChange={e => set('callback_assignee_id', e.target.value || null)}
                options={[{ value: '', label: t('assignee_none') }, ...(o.members || []).map(m => ({ value: m.id, label: m.name }))]} />
            </Field>
          </div>
        )}

        {section === 'skills' && (
          <div className="flex flex-col gap-3">
            {([['can_answer_kb', 'skill_kb'], ['can_book', 'skill_book'], ['can_take_orders', 'skill_orders'], ['can_capture_leads', 'skill_leads']] as const).map(([k, l]) => (
              <div key={k} className="rounded-xl border border-line-soft px-4 py-3">
                <Switch checked={!!f[k]} onChange={v => set(k, v)} label={t(l)} description={t(`${l}_desc` as keyof M)} />
                {k === 'can_book' && f.can_book && (
                  <div className="mt-3"><Field label={t('f_service')} error={errFor('booking_service_id')}>
                    <Select value={f.booking_service_id || ''} onChange={e => set('booking_service_id', e.target.value || null)}
                      options={[{ value: '', label: t('service_any') }, ...(o.services || []).map(s => ({ value: s.id, label: s.name }))]} />
                  </Field></div>
                )}
              </div>
            ))}
          </div>
        )}

        {section === 'followup' && (
          <div className="flex flex-col gap-4">
            <Switch checked={!!f.followup_enabled} onChange={v => set('followup_enabled', v)} label={t('f_followup')} description={t('f_followup_desc')} />
            {f.followup_enabled && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('f_instance')} error={errFor('followup_instance_id')}>
                  <Select value={f.followup_instance_id || ''} onChange={e => set('followup_instance_id', e.target.value || null)}
                    options={[{ value: '', label: t('instance_auto') }, ...(o.instances || []).map(i => ({ value: i.id, label: i.display_name || i.phone_number || i.id.slice(0, 8) }))]} />
                </Field>
                <div />
                <Field label={t('f_tpl')} hint={t('f_tpl_hint')} error={errFor('followup_template_name')}>
                  <Input dir="ltr" className="font-mono" value={f.followup_template_name || ''} onChange={e => set('followup_template_name', e.target.value.toLowerCase())} placeholder="call_followup" />
                </Field>
                <Field label={t('f_tpl_lang')} error={errFor('followup_template_lang')}>
                  <Input dir="ltr" value={f.followup_template_lang || ''} onChange={e => set('followup_template_lang', e.target.value)} placeholder="ar" />
                </Field>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
