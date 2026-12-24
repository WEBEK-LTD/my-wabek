import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BanknotesIcon, BuildingStorefrontIcon, ChatBubbleBottomCenterTextIcon, CheckBadgeIcon, ClipboardDocumentIcon,
  CodeBracketIcon, CreditCardIcon, CurrencyDollarIcon, LinkIcon, MapPinIcon, PuzzlePieceIcon, ReceiptPercentIcon, ShieldCheckIcon,
  CubeIcon, BellAlertIcon, ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, CardHeader, ConfirmDialog, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, apiErr, fieldErr } from '@/components/commerce/shared'
import { useT } from '@/lib/i18n-local'
import { CURRENCY_CODES, LANGS, MANUAL_METHODS, PAYMENT_PROVIDERS } from '@/lib/commerce/constants'
import { DEFAULT_STATUS_TEXTS } from '@/lib/commerce/status'
import messages from '@/locales/dashboard/commerce/settings'
import common from '@/locales/dashboard/commerce/common'

type S = Record<string, any>
interface ProviderInfo { id: string; methods: string[]; currencies: string[]; secretFields: string[]; configFields: string[]; verified: boolean }
interface Account { provider: string; is_active: boolean; test_mode: boolean; config: Record<string, any>; secrets_set: Record<string, string | null>; webhook_url: string; verified_at: string | null; last_event_at: string | null; verified: boolean }

const TABS = ['store', 'currency', 'payments', 'messages', 'connect'] as const

export default function CommerceSettingsPage() {
  const { t, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const qc = useQueryClient()
  const [tab, setTab] = useState<string>('store')
  useEffect(() => { const q = String(router.query.tab || ''); if ((TABS as readonly string[]).includes(q)) setTab(q) }, [router.query.tab])
  const { data, isLoading, isError, refetch } = useQuery<{ settings: S; template_kinds: string[] }>('commerce-settings', () => axios.get('/api/commerce/settings').then(r => r.data))
  const [draft, setDraft] = useState<S | null>(null)
  const [wrong, setWrong] = useState<string>()
  // A save or fetched rates bring the settings again: what is typed in the other cards stays.
  const seen = useRef<S>({})
  const settled = useRef<string[]>([])
  useEffect(() => {
    if (!data?.settings) return
    const next: S = JSON.parse(JSON.stringify(data.settings))
    const before = seen.current
    const done = settled.current
    seen.current = next
    settled.current = []
    setDraft(d => {
      if (!d) return next
      const typed = Object.keys(d).filter(k => !done.includes(k) && JSON.stringify(d[k] ?? null) !== JSON.stringify(before[k] ?? null))
      return JSON.parse(JSON.stringify({ ...next, ...Object.fromEntries(typed.map(k => [k, d[k]])) }))
    })
  }, [data?.settings])
  const set = (k: string, v: unknown) => setDraft(d => ({ ...(d || {}), [k]: v }))

  const save = useMutation((body: S) => axios.put('/api/commerce/settings', body).then(r => r.data), {
    onSuccess: (d, body) => {
      setWrong(undefined)
      settled.current = [...Object.keys(body), ...(d.fx ? ['fx_rates'] : [])]
      qc.setQueryData('commerce-settings', d)
      toast.success(d.fx ? t(d.fx === 'converted' ? 'fx_converted' : 'fx_cleared', { base: d.settings.base_currency }) : tc('saved'), d.fx ? { duration: 8000 } : undefined)
      if (d.fx === 'cleared') setTab('currency')
    },
    onError: (e) => { setWrong((e as { response?: { data?: { field?: string } } }).response?.data?.field); toast.error(apiErr(e, tc('error_generic'))) },
  })
  const fetchFx = useMutation(() => axios.post('/api/commerce/fx').then(r => r.data), {
    onSuccess: (d) => { settled.current = ['fx_rates']; qc.setQueryData('commerce-settings', (old: any) => ({ ...(old || {}), settings: d.settings })); toast.success(t('fx_fetched')) },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })

  const base = data?.settings.base_currency // the rates belong to the saved base, not to one that is only selected
  const pick = (keys: string[]) => Object.fromEntries(keys.map(k => [k, draft?.[k]]))
  const dirty = (keys: string[]) => !!data && !!draft && keys.some(k => JSON.stringify(draft[k] ?? null) !== JSON.stringify(data.settings[k] ?? null))
  const SaveBar = ({ keys }: { keys: string[] }) => (
    <div className="flex justify-end"><Button loading={save.isLoading} disabled={!dirty(keys)} onClick={() => save.mutate(pick(keys))}>{tc('save')}</Button></div>
  )

  return (
    <DashboardLayout>
      <CommerceGate>
        {(info) => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />
            {!info.is_manager && <p className="flex items-center gap-2 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning"><ShieldCheckIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('owner_only')}</p>}
            <div className="-mx-1 overflow-x-auto scrollbar-none">
              <Tabs idPrefix="cset" value={tab} onChange={v => { setTab(v); router.replace({ query: { ...router.query, tab: v } }, undefined, { shallow: true }) }}
                tabs={[
                  { id: 'store', label: t('tab_store'), icon: BuildingStorefrontIcon }, { id: 'currency', label: t('tab_currency'), icon: CurrencyDollarIcon },
                  { id: 'payments', label: t('tab_payments'), icon: CreditCardIcon }, { id: 'messages', label: t('tab_messages'), icon: ChatBubbleBottomCenterTextIcon },
                  { id: 'connect', label: t('tab_connect'), icon: PuzzlePieceIcon },
                ]} />
            </div>
            {isLoading || (!draft && !isError) ? <div className="grid gap-5 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div> : isError || !draft ? <Card><LoadError onRetry={() => refetch()} /></Card> : (
              <fieldset disabled={!info.is_manager} className="min-w-0">
                {tab === 'store' && (
                  <div className="flex flex-col gap-5">
                    <div className="grid items-start gap-5 lg:grid-cols-2">
                      <Card>
                        <CardHeader title={t('store_card')} icon={BuildingStorefrontIcon} />
                        <div className="mt-4 grid gap-4">
                          <Field label={t('store_name')} hint={t('store_name_hint')}><Input value={draft.store_name || ''} onChange={e => set('store_name', e.target.value)} maxLength={120} /></Field>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label={t('base_currency')} hint={t('base_currency_hint')}><Select value={draft.base_currency} onChange={e => set('base_currency', e.target.value)} options={CURRENCY_CODES.map(c => ({ value: c, label: c }))} /></Field>
                            <Field label={t('default_language')} hint={t('default_language_hint')}><Select value={draft.default_language} onChange={e => set('default_language', e.target.value)} options={LANGS.map(l => ({ value: l, label: tc(`lang_${l}` as 'lang_en') }))} /></Field>
                          </div>
                        </div>
                      </Card>
                      <Card>
                        <CardHeader title={t('tax_card')} icon={ReceiptPercentIcon} />
                        <div className="mt-4 grid gap-4">
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label={t('vat_rate')}><Input type="number" min={0} max={100} step="any" value={draft.vat_rate ?? 0} onChange={e => set('vat_rate', e.target.value === '' ? 0 : Number(e.target.value))} endAdornment="%" /></Field>
                            <Field label={t('vat_number')}><Input dir="ltr" value={draft.vat_number || ''} onChange={e => set('vat_number', e.target.value)} maxLength={40} /></Field>
                          </div>
                          <Switch checked={draft.prices_include_vat !== false} onChange={v => set('prices_include_vat', v)} label={t('prices_include_vat')} description={t('prices_include_vat_desc')} />
                        </div>
                      </Card>
                      <Card>
                        <CardHeader title={t('location_card')} subtitle={t('location_desc')} icon={MapPinIcon} />
                        <div className="mt-4 grid gap-4">
                          <Field label={t('store_address')}><Input value={draft.store_address || ''} onChange={e => set('store_address', e.target.value)} maxLength={300} /></Field>
                          <div className="grid grid-cols-2 gap-4">
                            <Field label={t('lat')} error={wrong === 'store_lat' ? fieldErr(wrong) : undefined}><Input dir="ltr" inputMode="decimal" value={draft.store_lat ?? ''} onChange={e => set('store_lat', e.target.value)} /></Field>
                            <Field label={t('lng')} error={wrong === 'store_lng' ? fieldErr(wrong) : undefined}><Input dir="ltr" inputMode="decimal" value={draft.store_lng ?? ''} onChange={e => set('store_lng', e.target.value)} /></Field>
                          </div>
                          <Button variant="ghost" size="sm" icon={MapPinIcon} className="self-start" onClick={() => navigator.geolocation?.getCurrentPosition(p => { set('store_lat', p.coords.latitude.toFixed(6)); set('store_lng', p.coords.longitude.toFixed(6)) }, () => toast.error(t('geo_denied')), { enableHighAccuracy: true, timeout: 10000 })}>{t('use_my_location')}</Button>
                        </div>
                      </Card>
                      <Card>
                        <CardHeader title={t('stock_card')} icon={CubeIcon} />
                        <div className="mt-4 grid gap-4">
                          <Field label={t('low_stock')} hint={t('low_stock_hint')}><Input type="number" min={0} dir="ltr" value={draft.low_stock_threshold ?? 5} onChange={e => set('low_stock_threshold', Number(e.target.value) || 0)} /></Field>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label={t('inst_days')}><Input type="number" min={0} max={30} dir="ltr" value={draft.installment_reminder_days ?? 2} onChange={e => set('installment_reminder_days', Number(e.target.value) || 0)} /></Field>
                            <Field label={t('overdue_every')}><Input type="number" min={1} max={30} dir="ltr" value={draft.overdue_reminder_every_days ?? 3} onChange={e => set('overdue_reminder_every_days', Number(e.target.value) || 1)} /></Field>
                          </div>
                        </div>
                      </Card>
                      <Card className="lg:col-span-2">
                        <CardHeader title={t('approval_card')} icon={ShieldCheckIcon} action={!info.access.priceLists ? <Badge tone="violet">{t('approval_business')}</Badge> : undefined} />
                        <div className="mt-4 max-w-sm">
                          <Field label={t('approval_pct')} hint={t('approval_pct_hint')}><Input type="number" min={0} max={100} disabled={!info.access.priceLists} value={draft.discount_approval_pct ?? 0} onChange={e => set('discount_approval_pct', Number(e.target.value) || 0)} endAdornment="%" /></Field>
                        </div>
                      </Card>
                    </div>
                    <SaveBar keys={['store_name', 'base_currency', 'default_language', 'vat_rate', 'vat_number', 'prices_include_vat', 'store_address', 'store_lat', 'store_lng', 'low_stock_threshold', 'installment_reminder_days', 'overdue_reminder_every_days', ...(info.access.priceLists ? ['discount_approval_pct'] : [])]} />
                  </div>
                )}

                {tab === 'currency' && (
                  <Card>
                    <CardHeader title={t('fx_card')} subtitle={t('fx_desc', { base })} icon={CurrencyDollarIcon}
                      action={<Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={fetchFx.isLoading} onClick={() => fetchFx.mutate()}>{t('fx_fetch')}</Button>} />
                    <p className="mt-2 text-xs text-muted">{draft.fx_updated_at ? t('fx_updated', { date: fmtDateTime(draft.fx_updated_at) }) : t('fx_never')}</p>
                    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {CURRENCY_CODES.filter(c => c !== base).map(c => (
                        <Field key={c} label={<span className="tabular">{t('fx_per', { base })} <b>{c}</b></span>}>
                          <Input type="number" min={0} step="any" value={draft.fx_rates?.[c] ?? ''} onChange={e => set('fx_rates', { ...(draft.fx_rates || {}), [c]: e.target.value === '' ? '' : e.target.value })} endAdornment={c} />
                        </Field>
                      ))}
                    </div>
                    <div className="mt-5"><SaveBar keys={['fx_rates']} /></div>
                  </Card>
                )}

                {tab === 'payments' && <PaymentsTab draft={draft} set={set} onSaveManual={() => save.mutate(pick(['manual_methods']))} saving={save.isLoading} manualDirty={dirty(['manual_methods'])} />}

                {tab === 'messages' && (
                  <div className="flex flex-col gap-5">
                    <Card>
                      <CardHeader title={t('messages_card')} subtitle={t('messages_desc')} icon={ChatBubbleBottomCenterTextIcon} />
                      <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 font-mono text-xs leading-relaxed text-muted" dir="auto">{t('variables')}</p>
                    </Card>
                    {(data?.template_kinds || []).map(kind => <MessageCard key={kind} kind={kind} value={draft.status_notifications?.[kind] || {}} onChange={v => set('status_notifications', { ...(draft.status_notifications || {}), [kind]: v })} />)}
                    <SaveBar keys={['status_notifications']} />
                  </div>
                )}

                {tab === 'connect' && (
                  <div className="grid items-start gap-5 lg:grid-cols-2">
                    <Card>
                      <CardHeader title={t('woo_card')} subtitle={t('woo_desc')} icon={LinkIcon} />
                      <div className="mt-4 grid gap-4">
                        <Field label={t('woo_url')}><Input type="url" dir="ltr" placeholder="https://shop.example.com" value={draft.woo_store_url || ''} onChange={e => set('woo_store_url', e.target.value)} /></Field>
                        <Field label={t('woo_key')}><Input dir="ltr" placeholder="ck_…" value={draft.woo_consumer_key || ''} onChange={e => set('woo_consumer_key', e.target.value)} /></Field>
                        <Field label={t('woo_secret')} hint={draft.woo_consumer_secret_set ? t('woo_secret_set') : undefined}><Input type="password" dir="ltr" autoComplete="off" placeholder={draft.woo_consumer_secret_set ? '••••••••' : 'cs_…'} value={draft.woo_consumer_secret || ''} onChange={e => set('woo_consumer_secret', e.target.value)} /></Field>
                        <SaveBar keys={['woo_store_url', 'woo_consumer_key', 'woo_consumer_secret']} />
                      </div>
                    </Card>
                    <Card>
                      <CardHeader title={t('catalog_card')} subtitle={t('catalog_desc')} icon={CubeIcon} />
                      <div className="mt-4 grid gap-4">
                        <Field label={t('catalog_id')} hint={t('catalog_hint')}><Input dir="ltr" inputMode="numeric" value={draft.meta_catalog_id || ''} onChange={e => set('meta_catalog_id', e.target.value)} /></Field>
                        <SaveBar keys={['meta_catalog_id']} />
                      </div>
                    </Card>
                    <Card>
                      <CardHeader title={t('wix_card')} subtitle={t('wix_desc')} icon={BuildingStorefrontIcon} />
                      <Button className="mt-4" variant="secondary" size="sm" href="/dashboard/wix">{t('wix_link')}</Button>
                    </Card>
                    <Card>
                      <CardHeader title={t('keywords_card')} icon={BellAlertIcon} />
                      <p className="mt-3 text-sm leading-relaxed text-body">{t('keywords_desc')}</p>
                    </Card>
                    <Card className="lg:col-span-2">
                      <CardHeader title={t('api_card')} subtitle={t('api_desc')} icon={CodeBracketIcon} action={<Button size="sm" variant="secondary" href="/docs/api/commerce" external>{t('api_docs')}</Button>} />
                    </Card>
                  </div>
                )}
              </fieldset>
            )}
          </div>
        )}
      </CommerceGate>
    </DashboardLayout>
  )
}

function MessageCard({ kind, value, onChange }: { kind: string; value: S; onChange: (v: S) => void }) {
  const { t } = useT(messages)
  const { t: tc, lang } = useT(common)
  const [open, setOpen] = useState(false)
  const defaults = (DEFAULT_STATUS_TEXTS as Record<string, Record<string, string>>)[kind]
  return (
    <Card padding="none">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">{t(`kind_${kind}` as 'kind_paid')}</p>
          {defaults && <p className="mt-0.5 line-clamp-1 text-xs text-muted">{value.text?.[lang] || defaults[lang] || defaults.en}</p>}
        </div>
        {value.meta_template && <Badge size="sm" tone="brand" icon={CheckBadgeIcon}><span dir="ltr">{value.meta_template}</span></Badge>}
        {/* Whether a payment link is sent is chosen when it is created. */}
        {kind !== 'payment_link' && <Switch size="sm" checked={value.enabled !== false} onChange={v => onChange({ ...value, enabled: v })} aria-label={t('msg_enabled')} />}
        <Button size="sm" variant="ghost" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? tc('close') : tc('edit')}</Button>
      </div>
      {open && (
        <div className="grid gap-4 border-t border-line-soft px-5 py-4">
          <Field label={t('meta_template')} hint={`${t('meta_template_hint')} ${t(kind === 'payment_link' ? 'vars_link' : kind.startsWith('installment_') ? 'vars_installment' : kind === 'subscription_reminder' ? 'vars_subscription' : 'vars_status')}`}><Input dir="ltr" placeholder="order_update" value={value.meta_template || ''} onChange={e => onChange({ ...value, meta_template: e.target.value.trim() })} /></Field>
          {defaults && (
            <div className="grid gap-4 md:grid-cols-2">
              {LANGS.map(l => (
                <Field key={l} label={t('text_in', { lang: tc(`lang_${l}` as 'lang_en') })}>
                  <Textarea rows={3} dir={l === 'ar' ? 'rtl' : 'ltr'} value={value.text?.[l] || ''} placeholder={defaults[l]} onChange={e => onChange({ ...value, text: { ...(value.text || {}), [l]: e.target.value } })} />
                </Field>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

function PaymentsTab({ draft, set, onSaveManual, saving, manualDirty }: { draft: S; set: (k: string, v: unknown) => void; onSaveManual: () => void; saving: boolean; manualDirty: boolean }) {
  const { t, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery<{ accounts: Account[]; providers: Record<string, ProviderInfo> }>('commerce-pay-accounts', () => axios.get('/api/commerce/payment-accounts').then(r => r.data))
  const [editing, setEditing] = useState<string | null>(null)
  const [toRemove, setToRemove] = useState<string | null>(null)
  const remove = useMutation((p: string) => axios.delete('/api/commerce/payment-accounts', { params: { provider: p } }), {
    onSuccess: () => { qc.invalidateQueries('commerce-pay-accounts'); qc.invalidateQueries('commerce-pay-methods'); setToRemove(null); setEditing(null); toast.success(tc('deleted')) },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const byProvider = useMemo(() => new Map((data?.accounts || []).map(a => [a.provider, a])), [data])
  const manual = draft.manual_methods || {}
  return (
    <div className="flex flex-col gap-5">
      <Card padding="none">
        <div className="px-5 pt-5"><CardHeader title={t('providers_card')} subtitle={t('providers_desc')} icon={CreditCardIcon} /></div>
        {isError ? <LoadError onRetry={() => refetch()} /> : (
          <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
            {PAYMENT_PROVIDERS.map(p => {
              const acc = byProvider.get(p)
              const info = data?.providers?.[p]
              return (
                <li key={p} className="flex flex-wrap items-center gap-3 px-5 py-4">
                  <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', acc ? 'bg-brand-gradient text-[#04282C]' : 'bg-surface-3 text-muted')}><BanknotesIcon className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">{tc(`prov_${p}` as 'prov_stripe')}
                      {info && !info.verified && <Badge size="sm" tone="warning" icon={ExclamationTriangleIcon} title={tc('unverified_hint')}>{tc('unverified')}</Badge>}
                      {acc?.test_mode && <Badge size="sm" tone="violet">{t('test_mode')}</Badge>}
                    </p>
                    <p className="text-xs text-muted">{t(`desc_${p}` as 'desc_stripe')}</p>
                    {acc?.last_event_at && <p className="mt-0.5 text-xs text-muted">{t('last_event', { date: fmtDateTime(acc.last_event_at) })}</p>}
                  </div>
                  {isLoading ? <Skeleton className="h-8 w-24" /> : acc ? (
                    <><Badge tone={acc.is_active ? 'success' : 'neutral'} dot>{acc.is_active ? t('connected') : t('switched_off')}</Badge><Button size="sm" variant="secondary" onClick={() => setEditing(p)}>{t('manage')}</Button></>
                  ) : <Button size="sm" onClick={() => setEditing(p)}>{t('connect')}</Button>}
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title={t('manual_card')} subtitle={t('manual_desc')} icon={BanknotesIcon} />
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {MANUAL_METHODS.map(m => (
            <div key={m} className="rounded-card border border-line-soft bg-surface-2 p-4">
              <Switch checked={!!manual[m]?.enabled} onChange={v => set('manual_methods', { ...manual, [m]: { ...(manual[m] || {}), enabled: v } })} label={tc(`pay_${m}` as 'pay_instapay')} />
              {manual[m]?.enabled && (
                <Field className="mt-3" label={t('manual_instructions')}>
                  <Textarea rows={2} value={manual[m]?.instructions || ''} placeholder={t(`manual_ph_${m}` as 'manual_ph_bank')} onChange={e => set('manual_methods', { ...manual, [m]: { ...(manual[m] || {}), instructions: e.target.value } })} maxLength={600} />
                </Field>
              )}
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-end"><Button loading={saving} disabled={!manualDirty} onClick={onSaveManual}>{tc('save')}</Button></div>
      </Card>

      {editing && data?.providers?.[editing] && (
        <ProviderModal provider={editing} info={data.providers[editing]} account={byProvider.get(editing) || null} onClose={() => setEditing(null)} onRemove={() => setToRemove(editing)} />
      )}
      <ConfirmDialog destructive open={!!toRemove} onClose={() => setToRemove(null)} onConfirm={() => { if (toRemove) remove.mutate(toRemove) }}
        title={t('disconnect_title', { provider: toRemove ? tc(`prov_${toRemove}` as 'prov_stripe') : '' })} description={t('disconnect_desc')} confirmLabel={t('disconnect')} cancelLabel={tc('cancel')} loading={remove.isLoading} />
    </div>
  )
}

function ProviderModal({ provider, info, account, onClose, onRemove }: { provider: string; info: ProviderInfo; account: Account | null; onClose: () => void; onRemove: () => void }) {
  const { t, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [config, setConfig] = useState<Record<string, string>>(() => ({ region: 'egypt', ...(account?.config || {}) }))
  const [testMode, setTestMode] = useState(account?.test_mode ?? false)
  const [active, setActive] = useState(account?.is_active ?? true)
  const save = useMutation(() => axios.put('/api/commerce/payment-accounts', { provider, secrets, config, test_mode: testMode, is_active: active }), {
    onSuccess: () => { qc.invalidateQueries('commerce-pay-accounts'); qc.invalidateQueries('commerce-pay-methods'); qc.invalidateQueries('commerce-access'); toast.success(t('provider_saved', { provider: tc(`prov_${provider}` as 'prov_stripe') })); onClose() },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const configFields = [...info.configFields, ...(provider === 'tabby' ? ['webhook_header_value'] : [])]
  return (
    <Modal open onClose={onClose} size="lg" icon={CreditCardIcon} title={tc(`prov_${provider}` as 'prov_stripe')} description={t(`desc_${provider}` as 'desc_stripe')}
      footer={<>
        {account && <Button variant="danger-soft" className="me-auto" onClick={onRemove}>{t('disconnect')}</Button>}
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button loading={save.isLoading} onClick={() => save.mutate()}>{tc('save')}</Button>
      </>}>
      <div className="flex flex-col gap-4">
        {!info.verified && <p className="flex gap-2 rounded-xl border border-warning/30 bg-warning-bg px-3 py-2 text-xs text-warning"><ExclamationTriangleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{tc('unverified_hint')}</p>}
        <p className="text-xs text-muted">{t('methods_for', { methods: info.methods.map(m => tc(`pay_${m}` as 'pay_card')).join(' · ') })} — {t('currencies_for', { currencies: info.currencies.length ? info.currencies.join(', ') : t('any_currency') })}</p>
        {provider === 'stripe' && account?.config?.account_name && <p className="flex items-center gap-1.5 text-sm text-success"><CheckBadgeIcon className="h-4 w-4" aria-hidden="true" />{t('stripe_account', { name: account.config.account_name })}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          {info.secretFields.map(f => (
            <Field key={f} label={t(`fld_${f}` as 'fld_secret_key')} hint={account?.secrets_set?.[f] ? t('key_set', { mask: account.secrets_set[f] }) : undefined}>
              <Input type="password" dir="ltr" autoComplete="off" value={secrets[f] || ''} placeholder={account?.secrets_set?.[f] || ''} onChange={e => setSecrets(s => ({ ...s, [f]: e.target.value }))} />
            </Field>
          ))}
          {configFields.map(f => f === 'region' ? (
            <Field key={f} label={t('fld_region')}><Select value={config.region || 'egypt'} onChange={e => setConfig(c => ({ ...c, region: e.target.value }))} options={['egypt', 'ksa', 'uae', 'oman'].map(r => ({ value: r, label: t(`region_${r}` as 'region_egypt') }))} /></Field>
          ) : (
            <Field key={f} label={t(`fld_${f}` as 'fld_public_key')}><Input dir="ltr" value={config[f] || ''} onChange={e => setConfig(c => ({ ...c, [f]: e.target.value }))} /></Field>
          ))}
        </div>
        {account && (
          <Field label={t('webhook_url')} hint={t('webhook_hint')}>
            <div className="flex items-center gap-2 rounded-field border border-line-strong bg-surface-2 px-3 py-2">
              <code dir="ltr" className="min-w-0 flex-1 truncate font-mono text-xs text-ink">{account.webhook_url}</code>
              <Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={tc('copy')} onClick={() => { navigator.clipboard?.writeText(account.webhook_url); toast.success(tc('copied')) }} />
            </div>
          </Field>
        )}
        {account?.verified_at && <p className="text-xs text-success">{t('verified_key')} · {fmtDateTime(account.verified_at)}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {provider !== 'stripe' && provider !== 'tabby' && provider !== 'moyasar' && <Switch checked={testMode} onChange={setTestMode} label={t('test_mode')} description={t('test_mode_desc')} />}
          <Switch checked={active} onChange={setActive} label={t('active')} />
        </div>
      </div>
    </Modal>
  )
}
