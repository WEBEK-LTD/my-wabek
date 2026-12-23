import { useState } from 'react'
import { BuildingStorefrontIcon, DocumentTextIcon, PaperAirplaneIcon, PhotoIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, Field, Input, PageHeader, Select, Skeleton, Switch, Textarea } from '@/components/ui'
import { GrowthLoadState, NumberInput, SectionHeader, LangTextEditor, LANGS, ViewOnlyNote, useGrowthSettings, useSettingsForm, type GrowthSettingsResponse } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/settings'
import common from '@/locales/dashboard/growth/common'
import type { GrowthSettings } from '@/lib/growth/settings'
import { formatQuoteNumber } from '@/lib/growth/core/quote-math'
import { CURRENCY_CODES } from '@/lib/commerce/constants'

export default function GrowthSettingsPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('growth', 'edit')
  const { data, error, refetch } = useGrowthSettings()
  return (
    <DashboardLayout title={t('page_title')}>
      {data && !error ? <SettingsForm data={data} canEdit={canEdit} /> : (
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />
          {error ? <GrowthLoadState error={error} feature="allow_quotes" onRetry={() => refetch()} /> : (
            <div className="grid gap-6 lg:grid-cols-2"><Skeleton className="h-96 w-full" /><Skeleton className="h-96 w-full" /></div>
          )}
        </div>
      )}
    </DashboardLayout>
  )
}

function SettingsForm({ data, canEdit }: { data: GrowthSettingsResponse; canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { form, set, dirty, save, saving, error } = useSettingsForm(data.settings, ['brand', 'quotes', 'messaging'])
  const [logoBroken, setLogoBroken] = useState(false)
  const logo = form.brand.logo_url || data.logo_url || ''
  // The counter goes on while this page is open: it is only sent when it was changed here.
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const { next_number, ...quotes } = form.quotes
    save({ ...form, quotes: (next_number === data.settings.quotes.next_number ? quotes : form.quotes) as GrowthSettings['quotes'] })
  }

  return (
      <form onSubmit={submit} className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit ? <Button type="submit" loading={saving} disabled={!dirty}>{tc('save')}</Button> : undefined} />
        <ViewOnlyNote show={!canEdit} />
          <fieldset disabled={!canEdit} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {/* Brand */}
            <Card padding="none">
              <SectionHeader title={t('brand_title')} subtitle={t('brand_desc')} icon={BuildingStorefrontIcon} />
              <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                <Field label={t('f_company')} hint={t('f_company_hint')} className="sm:col-span-2">
                  <Input value={form.brand.company_name} maxLength={120} placeholder={data.company} onChange={e => set('brand', { company_name: e.target.value })} />
                </Field>
                <Field label={t('f_logo')} hint={logoBroken ? undefined : t('f_logo_hint')} error={error('brand.logo_url') || (logoBroken ? t('logo_error') : undefined)} className="sm:col-span-2">
                  <Input inputMode="url" dir="ltr" value={form.brand.logo_url} placeholder="https://…/logo.png" onChange={e => { setLogoBroken(false); set('brand', { logo_url: e.target.value }) }} />
                </Field>
                <Field label={t('f_color')} error={error('brand.color')}>
                  <div className="flex items-center gap-2">
                    <input type="color" aria-label={t('f_color')} value={/^#[0-9a-f]{6}$/i.test(form.brand.color) ? form.brand.color : '#0B8A92'} onChange={e => set('brand', { color: e.target.value.toUpperCase() })}
                      className="h-11 w-14 cursor-pointer rounded-field border border-line-strong bg-surface p-1" />
                    <Input dir="ltr" value={form.brand.color} maxLength={7} onChange={e => set('brand', { color: e.target.value })} />
                  </div>
                </Field>
                <Field label={t('f_tax_id')}><Input dir="ltr" value={form.brand.tax_id} maxLength={60} onChange={e => set('brand', { tax_id: e.target.value })} /></Field>
                <Field label={t('f_phone')}><Input dir="ltr" value={form.brand.phone} maxLength={40} onChange={e => set('brand', { phone: e.target.value })} /></Field>
                <Field label={t('f_email')}><Input type="email" dir="ltr" value={form.brand.email} maxLength={160} onChange={e => set('brand', { email: e.target.value })} /></Field>
                <Field label={t('f_website')} error={error('brand.website')} className="sm:col-span-2"><Input inputMode="url" dir="ltr" value={form.brand.website} placeholder="https://" onChange={e => set('brand', { website: e.target.value })} /></Field>
                <Field label={t('f_address')} className="sm:col-span-2"><Textarea rows={2} value={form.brand.address} maxLength={400} onChange={e => set('brand', { address: e.target.value })} /></Field>
                <Field label={t('f_footer')} className="sm:col-span-2"><Input value={form.brand.footer} maxLength={500} placeholder={t('f_footer_ph')} onChange={e => set('brand', { footer: e.target.value })} /></Field>
                {/* Live preview of the document header */}
                <div className="sm:col-span-2">
                  <p className="mb-2 text-xs font-medium text-muted">{t('preview')}</p>
                  <div className="overflow-hidden rounded-card border border-line bg-white text-[#062326]">
                    <div className="h-1.5" style={{ background: form.brand.color }} />
                    <div className="flex items-start justify-between gap-4 p-4">
                      <div className="min-w-0">
                        {logo && !logoBroken ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={logo} alt="" className="mb-2 h-9 max-w-[140px] object-contain" onError={() => setLogoBroken(true)} />
                        ) : <span className="mb-2 flex h-9 w-9 items-center justify-center rounded-lg bg-[#EEF3F2] text-[#4A6668]"><PhotoIcon className="h-5 w-5" aria-hidden="true" /></span>}
                        <p className="truncate text-sm font-bold" dir="auto">{form.brand.company_name || data.company}</p>
                        <p className="truncate text-xs text-[#4A6668]">{[form.brand.phone, form.brand.email].filter(Boolean).join(' · ')}</p>
                      </div>
                      <p className="text-lg font-bold" style={{ color: form.brand.color }}>{formatQuoteNumber(form.quotes.prefix, form.quotes.next_number)}</p>
                    </div>
                  </div>
                </div>
              </div>
            </Card>

            <div className="flex flex-col gap-6">
              {/* Quote defaults */}
              <Card padding="none">
                <SectionHeader title={t('quotes_title')} subtitle={t('quotes_desc')} icon={DocumentTextIcon} tone="violet" />
                <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                  <Field label={t('f_prefix')}><Input dir="ltr" value={form.quotes.prefix} maxLength={12} onChange={e => set('quotes', { prefix: e.target.value })} /></Field>
                  <Field label={t('f_next')} error={error('quotes.next_number')} hint={t('f_next_hint', { example: formatQuoteNumber(form.quotes.prefix, form.quotes.next_number) })}>
                    <NumberInput min={1} max={1e9} value={form.quotes.next_number} onChange={next_number => set('quotes', { next_number })} />
                  </Field>
                  <Field label={t('f_currency')}>
                    <Select value={form.quotes.currency} onChange={e => set('quotes', { currency: e.target.value })}
                      options={Array.from(new Set([form.quotes.currency, ...CURRENCY_CODES])).map(c => ({ value: c, label: c }))} />
                  </Field>
                  <Field label={t('f_tax')}><Input type="number" dir="ltr" min={0} max={100} step="0.01" value={form.quotes.tax_pct} onChange={e => set('quotes', { tax_pct: Number(e.target.value) || 0 })} /></Field>
                  <Field label={t('f_valid')}><NumberInput min={1} max={365} value={form.quotes.valid_days} onChange={valid_days => set('quotes', { valid_days })} /></Field>
                  <Field label={t('f_accept')}>
                    <Select value={form.quotes.accept_action} onChange={e => set('quotes', { accept_action: e.target.value as GrowthSettings['quotes']['accept_action'] })}
                      options={[{ value: 'none', label: t('accept_none') }, { value: 'create_order', label: t('accept_order') }, { value: 'win_deal', label: t('accept_deal') }]} />
                  </Field>
                  <div className="sm:col-span-2">
                    <Switch checked={form.quotes.notify_owner} onChange={v => set('quotes', { notify_owner: v })} label={t('f_notify')} description={t('f_notify_hint')} />
                  </div>
                  <div className="sm:col-span-2">
                    <LangTextEditor label={t('f_terms')} rows={3} value={form.quotes.terms} onChange={v => set('quotes', { terms: v })} defaults={{}} placeholders={[]} hint="" disabled={!canEdit} />
                  </div>
                  <div className="sm:col-span-2">
                    <LangTextEditor label={t('f_quote_msg')} value={form.quotes.message} onChange={v => set('quotes', { message: v })} defaults={data.defaults.quote_send}
                      placeholders={['name', 'number', 'company', 'total', 'link', 'valid_until']} disabled={!canEdit} />
                  </div>
                </div>
              </Card>

              {/* Sending */}
              <Card padding="none">
                <SectionHeader title={t('sending_title')} subtitle={t('sending_desc')} icon={PaperAirplaneIcon} tone="success" />
                <div className="grid gap-4 p-5 sm:grid-cols-2 sm:p-6">
                  <Field label={t('f_number')}>
                    <Select value={form.messaging.instance_id} onChange={e => set('messaging', { instance_id: e.target.value })}
                      options={[{ value: '', label: t('number_default') }, ...data.instances.map(i => ({
                        value: i.id, label: `${i.name || (i.phone ? `+${i.phone}` : i.id.slice(0, 8))}${i.connected ? '' : ` (${t('disconnected')})`}`,
                      }))]} />
                  </Field>
                  <Field label={t('f_lang')} hint={t('f_lang_hint')}>
                    <Select value={form.messaging.default_language} onChange={e => set('messaging', { default_language: e.target.value as GrowthSettings['messaging']['default_language'] })}
                      options={LANGS.map(l => ({ value: l, label: tc(`lang_${l}` as 'lang_en') }))} />
                  </Field>
                  <Field label={t('f_template')} hint={t('f_template_hint')} error={error('messaging.template_name')} className="sm:col-span-2">
                    <Input dir="ltr" value={form.messaging.template_name} placeholder="crm_update" onChange={e => set('messaging', { template_name: e.target.value })} />
                  </Field>
                  <Field label={t('f_template_lang')}>
                    <Input dir="ltr" value={form.messaging.template_language} placeholder={t('f_template_lang_ph')} onChange={e => set('messaging', { template_language: e.target.value })} />
                  </Field>
                </div>
              </Card>
            </div>
          </fieldset>
        {canEdit && dirty && (
          <div className="sticky bottom-4 z-10 flex justify-end">
            <Button type="submit" loading={saving} disabled={!dirty} className="shadow-card-hover">{tc('save')}</Button>
          </div>
        )}
      </form>
  )
}
