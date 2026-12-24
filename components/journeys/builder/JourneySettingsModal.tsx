// Journey settings: re-entry and enrolment limits for this journey, plus the
// account-wide rules every journey follows (frequency caps, quiet hours,
// budget, number, webhook signing secret).
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, ClipboardDocumentIcon, Cog6ToothIcon } from '@heroicons/react/24/outline'
import { Button, ConfirmDialog, Field, Input, Modal, Select, Skeleton, Switch, Tabs } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { DEFAULT_JOURNEY_SETTINGS, type JourneyAccountSettings, type JourneySettings } from '@/lib/journeys/types'
import messages from '@/locales/dashboard/journeys/builder'
import { useJourneyError } from '../Gate'

export function JourneySettingsModal({ open, onClose, journeyId, settings, canEdit, accountOnly = false }: { open: boolean; onClose: () => void; journeyId: string; settings: Record<string, unknown>; canEdit: boolean; accountOnly?: boolean }) {
  const { t } = useT(messages)
  const errText = useJourneyError()
  const qc = useQueryClient()
  const [tab, setTab] = useState<'journey' | 'account'>(accountOnly ? 'account' : 'journey')
  const [js, setJs] = useState<JourneySettings>({ ...DEFAULT_JOURNEY_SETTINGS, ...(settings as Partial<JourneySettings>) })
  useEffect(() => { if (open) setJs({ ...DEFAULT_JOURNEY_SETTINGS, ...(settings as Partial<JourneySettings>) }) }, [open, settings])
  const acc = useQuery<{ settings: JourneyAccountSettings & { webhook_secret: string | null } }>('journey-settings', () => axios.get('/api/journeys/settings').then(r => r.data), { enabled: open, retry: false })
  const inst = useQuery<{ instances: Array<{ id: string; display_name?: string; phone_number?: string; status?: string }> }>('instances', () => axios.get('/api/whatsapp/instances').then(r => r.data), { enabled: open && tab === 'account', retry: false })
  const [as, setAs] = useState<JourneyAccountSettings | null>(null)
  useEffect(() => { if (acc.data) setAs(acc.data.settings) }, [acc.data])

  const saveJourney = useMutation(() => axios.put(`/api/journeys/${journeyId}`, { settings: js }), {
    onSuccess: () => { toast.success(t('settings_saved')); qc.invalidateQueries(['journey', journeyId]); onClose() },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const saveAccount = useMutation((body: Record<string, unknown>) => axios.put('/api/journeys/settings', body).then(r => r.data), {
    onSuccess: d => { qc.setQueryData('journey-settings', d); toast.success(t('settings_saved')) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const [askSecret, setAskSecret] = useState(false)
  const num = (v: string, lo: number, hi: number) => Math.max(lo, Math.min(hi, parseInt(v) || 0))
  const dis = !canEdit

  return (
    <Modal open={open} onClose={onClose} icon={Cog6ToothIcon} size="lg" title={accountOnly ? t('account_settings') : t('settings')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('close')}</Button>
        {canEdit && (tab === 'journey'
          ? <Button loading={saveJourney.isLoading} onClick={() => saveJourney.mutate()}>{t('save')}</Button>
          : <Button loading={saveAccount.isLoading} disabled={!as} onClick={() => as && saveAccount.mutate({ ...as })}>{t('save')}</Button>)}</>}>
      {!accountOnly && <Tabs value={tab} onChange={v => setTab(v as typeof tab)} idPrefix="jset" aria-label={t('settings')} variant="segmented" size="sm" fullWidth
        tabs={[{ id: 'journey', label: t('tab_this_journey') }, { id: 'account', label: t('tab_all_journeys') }]} className="mb-4" />}
      {tab === 'journey' ? (
        <div className="space-y-4">
          <Field label={t('reentry')} hint={t(`reentry_${js.reentry}_hint`)}>
            <Select value={js.reentry} disabled={dis} onChange={e => setJs({ ...js, reentry: e.target.value as JourneySettings['reentry'] })}
              options={[{ value: 'never', label: t('reentry_never') }, { value: 'after_finish', label: t('reentry_after_finish') }, { value: 'always', label: t('reentry_always') }]} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('cooldown_days')} hint={t('zero_none')}><Input type="number" dir="ltr" min={0} max={365} disabled={dis} value={js.reentry_cooldown_days} onChange={e => setJs({ ...js, reentry_cooldown_days: num(e.target.value, 0, 365) })} /></Field>
            <Field label={t('journey_day_cap')} hint={t('zero_account')}><Input type="number" dir="ltr" min={0} max={50} disabled={dis} value={js.max_sends_contact_day} onChange={e => setJs({ ...js, max_sends_contact_day: num(e.target.value, 0, 50) })} /></Field>
            <Field label={t('max_enrolments')} hint={t('zero_none')}><Input type="number" dir="ltr" min={0} disabled={dis} value={js.max_enrolments} onChange={e => setJs({ ...js, max_enrolments: num(e.target.value, 0, 10_000_000) })} /></Field>
            <Field label={t('max_active')} hint={t('zero_none')}><Input type="number" dir="ltr" min={0} disabled={dis} value={js.max_active} onChange={e => setJs({ ...js, max_active: num(e.target.value, 0, 10_000_000) })} /></Field>
          </div>
          <Switch checked={js.skip_opted_out} disabled={dis} onChange={v => setJs({ ...js, skip_opted_out: v })} label={t('skip_opted_out')} description={t('skip_opted_out_hint')} />
        </div>
      ) : acc.isLoading || !as ? <Skeleton lines={6} /> : (
        <div className="space-y-4">
          <p className="rounded-xl bg-surface-2 p-3 text-xs text-body">{t('account_rules_hint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('cap_day')} hint={t('zero_none')}><Input type="number" dir="ltr" min={0} max={50} disabled={dis} value={as.max_sends_contact_day} onChange={e => setAs({ ...as, max_sends_contact_day: num(e.target.value, 0, 50) })} /></Field>
            <Field label={t('cap_week')} hint={t('zero_none')}><Input type="number" dir="ltr" min={0} max={200} disabled={dis} value={as.max_sends_contact_week} onChange={e => setAs({ ...as, max_sends_contact_week: num(e.target.value, 0, 200) })} /></Field>
          </div>
          <Switch checked={as.respect_quiet_hours} disabled={dis} onChange={v => setAs({ ...as, respect_quiet_hours: v })} label={t('quiet_hours')} description={t('quiet_hours_hint')} />
          <Switch checked={as.respect_budget} disabled={dis} onChange={v => setAs({ ...as, respect_budget: v })} label={t('budget')} description={t('budget_hint')} />
          <Field label={t('send_from')}>
            <Select value={as.instance_id || ''} disabled={dis} onChange={e => setAs({ ...as, instance_id: e.target.value || null })}
              options={[{ value: '', label: t('default_number') }, ...(inst.data?.instances || []).map(i => ({ value: i.id, label: i.display_name || i.phone_number || i.id }))]} />
          </Field>
          {acc.data?.settings.webhook_secret && (
            <Field label={t('webhook_secret')} hint={t('webhook_secret_hint')}>
              <div className="flex gap-2">
                <Input readOnly value={acc.data.settings.webhook_secret} dir="ltr" className="font-mono text-xs" onFocus={e => e.currentTarget.select()} />
                <Button size="icon" variant="secondary" icon={ClipboardDocumentIcon} aria-label={t('copy')} onClick={() => { navigator.clipboard?.writeText(acc.data!.settings.webhook_secret!); toast.success(t('copied')) }} />
                {canEdit && <Button size="icon" variant="secondary" icon={ArrowPathIcon} aria-label={t('rotate_secret')} onClick={() => setAskSecret(true)} />}
              </div>
            </Field>
          )}
          <ConfirmDialog open={askSecret} onClose={() => setAskSecret(false)} destructive loading={saveAccount.isLoading} title={t('rotate_title')} description={t('rotate_desc')}
            confirmLabel={t('rotate_secret')} cancelLabel={t('cancel')} onConfirm={() => saveAccount.mutate({ rotate_secret: true }, { onSettled: () => setAskSecret(false) })} />
        </div>
      )}
    </Modal>
  )
}
