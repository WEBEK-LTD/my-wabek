import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowsRightLeftIcon, BookOpenIcon, Cog6ToothIcon, DocumentDuplicateIcon, EnvelopeIcon, EyeIcon, KeyIcon, SunIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, CardHeader, Checkbox, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tabs } from '@/components/ui'
import { ErrorCard, LockedCard, errorCode } from '@/components/reports/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reports/settings'
import common from '@/locales/dashboard/reports/common'

type Kind = 'weekly' | 'brief'
interface Sub { kind: Kind; enabled: boolean; channels: string[]; day_of_week: number; hour: number; timezone: string | null; language: string | null; phone: string | null; last_sent_at: string | null; last_error: string | null }
interface SubsResp { weekly: Sub; brief: Sub; access: { weekly: boolean; brief: boolean }; plan: { weekly: boolean; brief: boolean }; profile: { phone: string | null; language: string | null; timezone: string | null; email: string | null }; role: string }
interface SettingsResp {
  settings: { report_currency: string | null; instance_id: string | null; weekly_template_name: string | null; weekly_template_lang: string | null; brief_template_name: string | null; brief_template_lang: string | null; unanswered_after_min: number; hot_lead_score: number }
  can_edit: boolean; instances: { id: string; name: string; phone: string | null; cloud: boolean; status: string }[]
  commerce: { base_currency: string | null; currencies: string[] }; access: { bi: boolean; weekly: boolean; brief: boolean }
}

const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return 'UTC' } }

function SubCard({ kind, sub, profile, onSaved }: { kind: Kind; sub: Sub; profile: SubsResp['profile']; onSaved: () => void }) {
  const { t, fmtDateTime } = useT(messages)
  const [f, setF] = useState(sub)
  useEffect(() => { setF({ ...sub, phone: sub.phone || profile.phone }) }, [sub, profile.phone])
  const tz = f.timezone || browserTz()
  const save = useMutation(() => axios.put('/api/reports/subscriptions', { ...f, kind, timezone: tz }), {
    onSuccess: () => { toast.success(t('saved')); onSaved() },
    onError: (e: unknown) => void toast.error(errorCode(e) === 'invalid_phone' ? t('err_phone') : t('err_other')),
  })
  const channels = kind === 'weekly' ? ['in_app', 'email', 'whatsapp', 'push'] : ['in_app', 'push', 'whatsapp']
  const toggle = (c: string, on: boolean) => setF(s => ({ ...s, channels: on ? Array.from(new Set([...s.channels, c])) : s.channels.filter(x => x !== c) }))
  const errText = (e: string) => {
    const code = e.split(':').pop() || ''
    return code === 'no_template' ? t('err_no_template') : code === 'no_instance' ? t('err_no_instance') : code === 'no_phone' ? t('err_no_phone') : code === 'not_allowed' ? t('err_not_allowed') : t('err_other')
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
      <Switch checked={f.enabled} onChange={v => setF(s => ({ ...s, enabled: v }))} label={t('enabled')} />
      <fieldset disabled={!f.enabled} className="flex flex-col gap-4 disabled:opacity-60">
        <div className="grid grid-cols-2 gap-3">
          {kind === 'weekly' && (
            <Field label={t('day')}><Select value={String(f.day_of_week)} onChange={e => setF(s => ({ ...s, day_of_week: Number(e.target.value) }))} options={[1, 2, 3, 4, 5, 6, 0].map(d => ({ value: String(d), label: t(`days_${d}` as 'days_0') }))} /></Field>
          )}
          <Field label={t('hour')}><Select value={String(f.hour)} onChange={e => setF(s => ({ ...s, hour: Number(e.target.value) }))} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: t('hour_value', { h: String(h).padStart(2, '0') }) }))} /></Field>
          <Field label={t('language')} className={kind === 'brief' ? '' : 'col-span-2 sm:col-span-1'}>
            <Select value={f.language || ''} onChange={e => setF(s => ({ ...s, language: e.target.value || null }))}
              options={[{ value: '', label: t('lang_auto') }, { value: 'en', label: 'English' }, { value: 'ar', label: 'العربية' }, { value: 'fr', label: 'Français' }, { value: 'tr', label: 'Türkçe' }]} />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted">{t('tz_note', { tz })}</p>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('channels')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {channels.map(c => <Checkbox key={c} label={t(`ch_${c}` as 'ch_push')} checked={f.channels.includes(c)} onChange={e => toggle(c, e.target.checked)} />)}
          </div>
        </fieldset>
        {f.channels.includes('whatsapp') && (
          <Field label={t('phone')} hint={t('phone_hint')}><Input dir="ltr" inputMode="tel" startAdornment="+" value={f.phone || ''} maxLength={15} onChange={e => setF(s => ({ ...s, phone: e.target.value.replace(/[^0-9]/g, '') }))} /></Field>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
        <div className="text-xs text-muted">
          {sub.last_sent_at && <p>{t('last_sent', { when: fmtDateTime(sub.last_sent_at) })}</p>}
          {sub.last_error && <p className="text-warning">{t('last_error', { error: errText(sub.last_error) })}</p>}
        </div>
        <Button type="submit" size="sm" loading={save.isLoading}>{t('save')}</Button>
      </div>
    </form>
  )
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const { t } = useT(messages)
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted">{label}</p>
      <div className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2">
        <code className="min-w-0 flex-1 truncate text-xs text-ink" dir="ltr">{value}</code>
        <Button size="sm" variant="ghost" icon={DocumentDuplicateIcon} aria-label={t('copy')}
          onClick={() => navigator.clipboard?.writeText(value).then(() => toast.success(t('copied')), () => toast.error(t('copy_failed')))} />
      </div>
    </div>
  )
}

export default function ReportSettingsPage() {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const subs = useQuery<SubsResp>('report-subscriptions', () => axios.get('/api/reports/subscriptions').then(r => r.data))
  const acc = useQuery<SettingsResp>('report-settings', () => axios.get('/api/reports/settings').then(r => r.data), { retry: false })
  const [s, setS] = useState<SettingsResp['settings'] | null>(null)
  useEffect(() => { if (acc.data) setS(acc.data.settings) }, [acc.data])
  const saveAcc = useMutation(() => axios.put('/api/reports/settings', s), {
    onSuccess: r => { qc.setQueryData('report-settings', r.data); toast.success(t('saved')) },
    onError: () => void toast.error(tc('save_failed')),
  })
  const [preview, setPreview] = useState(false)
  const [pvTab, setPvTab] = useState('email')
  const pv = useQuery<{ email: { subject: string; html: string }; whatsapp: string }>(['report-weekly-preview', lang], () => axios.get('/api/reports/weekly-preview', { params: { lang } }).then(r => r.data), { enabled: preview })
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const base = acc.data?.commerce.base_currency || 'USD'
  const canAcc = !!acc.data?.can_edit

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={subs.data?.access.weekly ? <Button variant="secondary" icon={EyeIcon} onClick={() => setPreview(true)}>{t('preview')}</Button> : undefined} />
        {subs.isError ? <ErrorCard error={subs.error} onRetry={() => subs.refetch()} /> : (
          <>
            <section aria-labelledby="mine-h" className="flex flex-col gap-3">
              <h2 id="mine-h" className="eyebrow">{t('mine_title')}</h2>
              <div className="grid items-start gap-5 lg:grid-cols-2">
                <Card id="weekly">
                  <CardHeader className="!px-0 !pt-0" title={t('weekly_title')} icon={EnvelopeIcon} />
                  <p className="-mt-1 text-sm text-muted">{t('weekly_desc')}</p>
                  <div className="mt-3">
                    {!subs.data ? <Skeleton className="h-56" /> : !subs.data.plan.weekly ? <p className="text-sm text-muted">{t('weekly_locked')}</p>
                      : !subs.data.access.weekly ? <p className="text-sm text-muted">{t('weekly_no_access')}</p>
                        : <SubCard kind="weekly" sub={subs.data.weekly} profile={subs.data.profile} onSaved={() => qc.invalidateQueries('report-subscriptions')} />}
                  </div>
                </Card>
                <Card id="brief">
                  <CardHeader className="!px-0 !pt-0" title={t('brief_title')} icon={SunIcon} />
                  <p className="-mt-1 text-sm text-muted">{t('brief_desc')}</p>
                  <div className="mt-3">
                    {!subs.data ? <Skeleton className="h-56" /> : !subs.data.plan.brief ? <p className="text-sm text-muted">{t('brief_locked')}</p>
                      : <SubCard kind="brief" sub={subs.data.brief} profile={subs.data.profile} onSaved={() => qc.invalidateQueries('report-subscriptions')} />}
                  </div>
                </Card>
              </div>
            </section>

            {acc.data && s && (
              <section aria-labelledby="acc-h" className="flex flex-col gap-3">
                <h2 id="acc-h" className="eyebrow">{t('account_title')}</h2>
                <Card>
                  <p className="mb-4 text-sm text-muted">{t('account_desc')}</p>
                  <form className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); saveAcc.mutate() }}>
                    <fieldset disabled={!canAcc} className="grid gap-4 sm:grid-cols-2">
                      <Field label={t('currency')} hint={t('currency_hint', { base })}>
                        <Input dir="ltr" maxLength={3} placeholder={base} value={s.report_currency || ''} onChange={e => setS(x => x && ({ ...x, report_currency: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') || null }))} />
                      </Field>
                      <div className="text-xs text-muted sm:pt-7">{acc.data.commerce.currencies.length ? t('currency_rates', { list: acc.data.commerce.currencies.join(', ') }) : t('currency_no_rates')}</div>
                      <Field label={t('instance')}>
                        <Select value={s.instance_id || ''} onChange={e => setS(x => x && ({ ...x, instance_id: e.target.value || null }))}
                          options={[{ value: '', label: t('instance_auto') }, ...acc.data.instances.map(i => ({ value: i.id, label: `${i.name}${i.phone && i.phone !== i.name ? ` · +${i.phone}` : ''}` }))]} />
                      </Field>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label={t('unanswered')}><Input type="number" dir="ltr" min={5} max={10080} value={s.unanswered_after_min} onChange={e => setS(x => x && ({ ...x, unanswered_after_min: Number(e.target.value) }))} /></Field>
                        <Field label={t('hot')}><Input type="number" dir="ltr" min={1} max={100} value={s.hot_lead_score} onChange={e => setS(x => x && ({ ...x, hot_lead_score: Number(e.target.value) }))} /></Field>
                      </div>
                    </fieldset>
                    <fieldset disabled={!canAcc} className="flex flex-col gap-3 border-t border-line-soft pt-4">
                      <legend className="sr-only">{t('templates_title')}</legend>
                      <div>
                        <h3 className="text-sm font-semibold text-ink">{t('templates_title')}</h3>
                        <p className="mt-0.5 text-xs text-muted">{t('templates_desc')}</p>
                      </div>
                      {(['weekly', 'brief'] as const).map(k => (
                        <div key={k} className="rounded-xl border border-line-soft bg-surface-2 p-3.5">
                          <p className="mb-2 text-sm font-medium text-ink">{t(k === 'weekly' ? 'weekly_tpl' : 'brief_tpl')}</p>
                          <div className="grid grid-cols-[1fr_110px] gap-3">
                            <Field label={t('tpl_name')}><Input dir="ltr" placeholder={k === 'weekly' ? 'weekly_sales_report' : 'morning_brief'} value={(k === 'weekly' ? s.weekly_template_name : s.brief_template_name) || ''}
                              onChange={e => { const v = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') || null; setS(x => x && ({ ...x, [`${k}_template_name`]: v })) }} /></Field>
                            <Field label={t('tpl_lang')}><Input dir="ltr" placeholder="en" maxLength={15} value={(k === 'weekly' ? s.weekly_template_lang : s.brief_template_lang) || ''}
                              onChange={e => { const v = e.target.value.replace(/[^A-Za-z_]/g, '') || null; setS(x => x && ({ ...x, [`${k}_template_lang`]: v })) }} /></Field>
                          </div>
                          <p className="mt-2 text-xs text-muted" dir="auto">{t('tpl_vars', { list: t(k === 'weekly' ? 'weekly_vars' : 'brief_vars') })}</p>
                        </div>
                      ))}
                      <a href="/dashboard/template-assistant" className="self-start text-sm font-medium text-link">{t('template_assistant')}</a>
                    </fieldset>
                    {canAcc && <div className="flex justify-end border-t border-line-soft pt-3"><Button type="submit" loading={saveAcc.isLoading} icon={Cog6ToothIcon}>{t('save')}</Button></div>}
                  </form>
                </Card>
              </section>
            )}
            {acc.isError && <ErrorCard error={acc.error} onRetry={() => acc.refetch()} />}

            {acc.data && (
              acc.data.access.bi ? (
                <Card>
                  <CardHeader className="!px-0 !pt-0" title={t('bi_title')} subtitle={t('bi_desc')} icon={ArrowsRightLeftIcon} action={<Badge tone="brand">Business</Badge>} />
                  <div className="mt-3 grid gap-4 lg:grid-cols-2">
                    <CopyLine label={t('bi_json')} value={`${origin}/api/v1/reports`} />
                    <CopyLine label={t('bi_odata')} value={`${origin}/api/v1/reports/odata`} />
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" icon={KeyIcon} href="/dashboard/api-keys">{t('bi_keys')}</Button>
                    <Button size="sm" variant="ghost" icon={BookOpenIcon} href="/docs/api/reports">{t('bi_docs')}</Button>
                  </div>
                </Card>
              ) : <LockedCard title={t('bi_title')} description={t('bi_locked')} />
            )}
          </>
        )}
      </div>

      <Modal open={preview} onClose={() => setPreview(false)} size="lg" icon={EyeIcon} title={t('preview_title')} description={t('preview_desc')}
        footer={<Button variant="secondary" onClick={() => setPreview(false)}>{tc('close')}</Button>}>
        <Tabs variant="segmented" size="sm" value={pvTab} onChange={setPvTab} aria-label={t('preview_title')} tabs={[{ id: 'email', label: t('preview_email') }, { id: 'whatsapp', label: t('preview_whatsapp') }]} />
        <div className="mt-4">
          {pv.isLoading ? <Skeleton className="h-80" /> : pv.isError ? <ErrorCard error={pv.error} onRetry={() => pv.refetch()} /> : pv.data && (
            pvTab === 'email' ? (
              <div className="overflow-hidden rounded-xl border border-line">
                <p className="border-b border-line bg-surface-2 px-3 py-2 text-sm font-medium text-ink">{pv.data.email.subject}</p>
                <iframe title={t('preview_email')} sandbox="" srcDoc={pv.data.email.html} className="h-[480px] w-full bg-white" />
              </div>
            ) : (
              <div className="rounded-xl bg-[#E8DED3] p-4 dark:bg-[#0B141A]">
                <div className="ms-auto max-w-md whitespace-pre-wrap rounded-xl rounded-tr-sm bg-[#D9FDD3] px-3.5 py-2.5 text-sm text-[#111B21] shadow-sm dark:bg-[#005C4B] dark:text-[#E9EDEF]" dir="auto">{pv.data.whatsapp}</div>
              </div>
            )
          )}
        </div>
      </Modal>
    </DashboardLayout>
  )
}
