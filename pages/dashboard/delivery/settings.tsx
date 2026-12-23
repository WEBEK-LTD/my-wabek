import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ChatBubbleLeftRightIcon, ClockIcon, ShieldCheckIcon, TruckIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button, Card, Field, Input, PageHeader, Select, Switch, Tabs, Textarea } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/delivery/manage'
import common from '@/locales/dashboard/delivery/common'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { DeliveryGate, DeliveryTabs, useDeliveryError, type DeliverySettings, type SettingsResponse } from '@/components/delivery/shared'

const TZS = ['UTC', 'Africa/Cairo', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain', 'Asia/Amman', 'Asia/Baghdad', 'Asia/Beirut',
  'Africa/Casablanca', 'Africa/Algiers', 'Africa/Tunis', 'Africa/Tripoli', 'Europe/Istanbul', 'Europe/Paris', 'Europe/London', 'America/New_York']
const VARS: Record<string, string> = { on_the_way: '{name} {number} {courier} {eta} {link}', otp: '{number} {code}', failed: '{name} {number} {reason}' }
const LANGS = ['ar', 'en', 'fr', 'tr'] as const

function Section({ icon: Icon, title, desc, children }: { icon: React.ElementType; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
        <div><h2 className="text-[15px] font-semibold text-ink">{title}</h2>{desc && <p className="text-sm text-muted">{desc}</p>}</div>
      </div>
      {children}
    </Card>
  )
}

function SettingsView({ s }: { s: SettingsResponse }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useDeliveryError()
  const qc = useQueryClient()
  const [f, setF] = useState<DeliverySettings>(s.settings)
  const [lang, setLang] = useState<(typeof LANGS)[number]>('ar')
  useEffect(() => { setF(s.settings) }, [s.settings])
  const ro = !s.can_manage
  const set = <K extends keyof DeliverySettings>(k: K, v: DeliverySettings[K]) => setF(p => ({ ...p, [k]: v }))
  const setMsg = (key: string, v: string) => setF(p => ({ ...p, messages: { ...p.messages, [key]: { ...(p.messages[key] || {}), [lang]: v } } }))
  const save = useMutation(() => axios.put('/api/delivery/settings', f).then(r => r.data), {
    onSuccess: (d) => { qc.setQueryData('delivery-settings', d); toast.success(tc('saved')) }, onError: (e) => { toast.error(errText(e)) },
  })
  const tzs = TZS.includes(f.timezone) ? TZS : [f.timezone, ...TZS]

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('s_title')} description={t('s_desc')}
        actions={!ro ? <Button loading={save.isLoading} onClick={() => save.mutate()}>{tc('save')}</Button> : undefined} />
      <DeliveryTabs />
      {ro && <p className="rounded-card border border-line-soft bg-surface-2 px-4 py-3 text-sm text-muted">{t('s_manager_only')}</p>}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="flex flex-col gap-5">
          <Section icon={ShieldCheckIcon} title={t('s_proof')} desc={t('s_proof_desc')}>
            <Switch disabled={ro} checked={f.require_photo} onChange={v => set('require_photo', v)} label={t('s_photo')} />
            <Switch disabled={ro} checked={f.require_signature} onChange={v => set('require_signature', v)} label={t('s_signature')} />
            <Switch disabled={ro} checked={f.require_otp} onChange={v => set('require_otp', v)} label={t('s_otp')} description={t('s_otp_desc')} />
          </Section>
          <Section icon={TruckIcon} title={t('s_flow')}>
            <Switch disabled={ro} checked={f.auto_assign_by_zone} onChange={v => set('auto_assign_by_zone', v)} label={t('s_auto')} description={t('s_auto_desc')} />
            <Switch disabled={ro} checked={f.sync_commerce_status} onChange={v => set('sync_commerce_status', v)} label={t('s_sync')} description={t('s_sync_desc')} />
          </Section>
          <Section icon={ClockIcon} title={t('s_eta')} desc={t('s_eta_desc')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('s_per_stop')}><Input disabled={ro} type="number" dir="ltr" min={1} max={240} value={f.minutes_per_stop} onChange={e => set('minutes_per_stop', Number(e.target.value) || 1)} /></Field>
              <Field label={t('s_speed')}><Input disabled={ro} type="number" dir="ltr" min={5} max={120} value={f.avg_speed_kmh} onChange={e => set('avg_speed_kmh', Number(e.target.value) || 5)} /></Field>
            </div>
            <Field label={t('s_tz')}><Select disabled={ro} dir="ltr" value={f.timezone} onChange={e => set('timezone', e.target.value)} options={tzs.map(z => ({ value: z, label: z }))} /></Field>
          </Section>
        </div>
        <Section icon={ChatBubbleLeftRightIcon} title={t('s_messages')}>
          <Switch disabled={ro} checked={f.notify_on_the_way} onChange={v => set('notify_on_the_way', v)} label={t('s_on_the_way')} description={t('s_on_the_way_desc')} />
          <Switch disabled={ro} checked={f.notify_failed} onChange={v => set('notify_failed', v)} label={t('s_failed')} description={t('s_failed_desc')} />
          <Field label={t('s_number')}>
            <Select disabled={ro} value={f.instance_id || ''} onChange={e => set('instance_id', e.target.value || null)}
              options={[{ value: '', label: t('s_number_default') }, ...s.instances.map(i => ({ value: i.id, label: [i.name, i.phone_number].filter(Boolean).join(' · ') || i.id.slice(0, 8) }))]} />
          </Field>
          <div className="flex flex-col gap-3 border-t border-line-soft pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink">{t('s_custom')}</p>
              <Tabs variant="segmented" size="sm" value={lang} onChange={v => setLang(v as typeof lang)} aria-label={t('s_lang')} tabs={LANGS.map(l => ({ id: l, label: l.toUpperCase() }))} />
            </div>
            {(['on_the_way', 'otp', 'failed'] as const).map(k => (
              <Field key={k} label={k === 'on_the_way' ? t('s_on_the_way') : k === 'otp' ? t('s_otp') : t('s_failed')} hint={t('s_custom_desc', { vars: VARS[k] })}>
                <Textarea disabled={ro} rows={3} maxLength={1000} dir={lang === 'ar' ? 'rtl' : 'ltr'} value={f.messages[k]?.[lang] || ''}
                  placeholder={s.defaults[k]?.[lang] || ''} onChange={e => setMsg(k, e.target.value)} />
              </Field>
            ))}
          </div>
        </Section>
      </div>
      <OfficialTemplates area="delivery" />
    </div>
  )
}

export default function DeliverySettingsPage() {
  return <DashboardLayout><DeliveryGate>{s => <SettingsView s={s} />}</DeliveryGate></DashboardLayout>
}
