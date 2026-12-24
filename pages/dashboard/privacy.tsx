// Governance → Privacy & consent (#100): consent log, data subject requests, settings.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, CheckBadgeIcon, DocumentMagnifyingGlassIcon, ExclamationTriangleIcon, EyeSlashIcon, HandRaisedIcon, InboxStackIcon,
  LockClosedIcon, MagnifyingGlassIcon, NoSymbolIcon, PlusIcon, ScaleIcon, TrashIcon, UserIcon, Cog6ToothIcon, ClipboardDocumentCheckIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Avatar, Badge, Button, Card, Checkbox, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Select, Skeleton, StatCard, Tabs, Textarea, Tooltip,
} from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { Pager, useGovError, SectionHead } from '@/components/governance/shared'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/privacy'
import common from '@/locales/dashboard/governance/common'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'
import { eraseConfirmation, eraseConfirmationOk, type EraseArea } from '@/lib/governance/privacy-logic'
import { useCsvExport } from '@/components/governance/useCsvExport'
import { toLatinDigits } from '@/lib/bot-text'

const CHANNELS = ['whatsapp', 'sms', 'email', 'web', 'in_person', 'phone_call', 'import', 'api'] as const
const PURPOSES = ['marketing', 'service', 'transactional', 'profiling', 'all'] as const
const LAWS = ['sa_pdpl', 'tr_kvkk', 'eg_pdpl', 'gdpr', 'other'] as const
// Where a consent came from, as the system writes it. Anything else was typed by a person.
const SOURCES: Record<string, keyof typeof messages.en> = {
  'WhatsApp keyword': 'src_wa_keyword', 'SMS keyword': 'src_sms_keyword', API: 'ch_api', Dashboard: 'src_dashboard', 'Customer portal': 'src_portal', Kiosk: 'src_kiosk',
  'Phone call: recording notice': 'src_call_recording', 'Phone call: AI assistant disclosure': 'src_call_ai',
}
type Tab = 'consent' | 'requests' | 'settings'

interface Overview { settings: { privacy_laws: string[]; consent_text: string | null; dsr_contact_email: string | null }; stats: { granted_30d: number; withdrawn_30d: number; requests_30d: number }; can_export: boolean; can_manage: boolean }
interface ConsentRecord { id: string; phone: string | null; status: 'granted' | 'withdrawn'; channel: string; purpose: string; source: string | null; text_shown: string | null; law: string | null; created_at: string; contact: { id: string; name: string | null; phone: string } | null }

export default function PrivacyPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const tab: Tab = router.query.tab === 'requests' || router.query.tab === 'settings' ? router.query.tab : 'consent'
  const setTab = (id: string) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  const ov = useQuery<Overview>('gov-privacy', () => axios.get('/api/governance/privacy').then(r => r.data), { retry: false })
  const [recording, setRecording] = useState(false)
  const canEdit = usePermissions().can('governance', 'edit')

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={tab === 'consent' && ov.data && canEdit ? <Button icon={PlusIcon} onClick={() => setRecording(true)}>{t('record_consent')}</Button> : undefined}>
          <Tabs idPrefix="privacy" value={tab} onChange={setTab} aria-label={t('title')}
            tabs={[
              { id: 'consent', label: t('tab_consent'), icon: CheckBadgeIcon },
              { id: 'requests', label: t('tab_requests'), icon: DocumentMagnifyingGlassIcon },
              { id: 'settings', label: t('tab_settings'), icon: Cog6ToothIcon },
            ]} />
        </PageHeader>
        {ov.isError ? (
          <Card><CrmErrorState error={ov.error} onRetry={() => ov.refetch()} /></Card>
        ) : (
          <>
            {tab !== 'settings' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <StatCard label={t('stat_granted')} value={fmtNumber(ov.data?.stats.granted_30d ?? 0)} icon={CheckBadgeIcon} loading={ov.isLoading} />
                <StatCard label={t('stat_withdrawn')} value={fmtNumber(ov.data?.stats.withdrawn_30d ?? 0)} icon={NoSymbolIcon} loading={ov.isLoading} />
                <StatCard label={t('stat_requests')} value={fmtNumber(ov.data?.stats.requests_30d ?? 0)} icon={InboxStackIcon} loading={ov.isLoading} />
              </div>
            )}
            {tab === 'consent' && <ConsentTab canExport={!!ov.data?.can_export} />}
            {tab === 'requests' && <RequestsTab canManage={!!ov.data?.can_manage} />}
            {tab === 'settings' && (ov.isLoading || !ov.data ? <Card><Skeleton lines={6} /></Card> : <SettingsTab data={ov.data} />)}
          </>
        )}
      </div>
      {recording && <RecordConsentModal onClose={() => setRecording(false)} />}
    </DashboardLayout>
  )
}

function ConsentTab({ canExport }: { canExport: boolean }) {
  const { t, fmtDateTime, fmtRelative } = useT(messages)
  const [status, setStatus] = useState('')
  const [channel, setChannel] = useState('')
  const [phone, setPhone] = useState('')
  const [page, setPage] = useState(1)
  const params = Object.fromEntries(Object.entries({ status, channel, phone, page: String(page) }).filter(([, v]) => v))
  const q = useQuery<{ records: ConsentRecord[]; total: number; limit: number }>(['gov-consent', params], () => axios.get('/api/governance/privacy/consent', { params }).then(r => r.data), { retry: false, keepPreviousData: true })
  const filtered = !!(status || channel || phone)
  const { exporting, exportCsv } = useCsvExport()
  // Fewer digits are not searched: say so instead of showing everything as the result.
  const digits = toLatinDigits(phone).replace(/\D/g, '').length
  const tooShort = !!phone.trim() && digits < 4
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  return (
    <Card padding="none">
      <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center">
        <div className="-mx-1 overflow-x-auto px-1">
          <Tabs variant="segmented" size="sm" idPrefix="consent-st" value={status || 'all'} onChange={id => { setStatus(id === 'all' ? '' : id); setPage(1) }} aria-label={t('col_status')}
            tabs={[{ id: 'all', label: t('filter_all') }, { id: 'granted', label: t('filter_granted') }, { id: 'withdrawn', label: t('filter_withdrawn') }]} />
        </div>
        <Select size="sm" aria-label={t('all_channels')} value={channel} onChange={e => { setChannel(e.target.value); setPage(1) }} className="lg:w-48">
          <option value="">{t('all_channels')}</option>
          {CHANNELS.map(c => <option key={c} value={c}>{t(`ch_${c}`)}</option>)}
        </Select>
        <SearchInput size="sm" value={phone} onChange={v => { setPhone(toLatinDigits(v)); setPage(1) }} placeholder={t('phone_ph')} aria-label={t('phone_aria')} wrapperClassName="lg:w-64" />
        <div className="lg:ms-auto">
          {canExport
            ? <Button size="sm" variant="secondary" icon={ArrowDownTrayIcon} loading={exporting}
                onClick={() => exportCsv('/api/governance/privacy/consent/export', Object.fromEntries(Object.entries({ status, channel, phone: tooShort ? '' : phone }).filter(([, v]) => v)), 'consent-log')}>{t('export_csv')}</Button>
            : <Tooltip content={t('export_locked')}><span><Button size="sm" variant="secondary" icon={LockClosedIcon} disabled>{t('export_csv')}</Button></span></Tooltip>}
        </div>
      </div>
      {tooShort ? <p className="border-t border-line-soft px-5 py-6 text-sm text-muted sm:px-6">{t('phone_short')}</p>
        : q.isLoading ? <div className="border-t border-line-soft p-6"><Skeleton lines={6} /></div>
        : !q.data?.records.length ? (filtered
          ? <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('no_results')} />
          : <EmptyState size="sm" icon={ClipboardDocumentCheckIcon} title={t('empty_title')} description={t('empty_desc')} />)
        : (
          <>
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {q.data.records.map(r => (
                <li key={r.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-4 sm:px-6">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <Avatar name={r.contact?.name || r.phone || '?'} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{r.contact?.name || <bdi dir="ltr">{phoneText(r.phone) || '—'}</bdi>}</p>
                      <p className="text-xs text-muted">{r.contact?.name && r.phone && <><bdi dir="ltr">{phoneText(r.phone)}</bdi>{r.source ? ' · ' : ''}</>}{r.source && (SOURCES[r.source] ? t(SOURCES[r.source]) : <bdi>{r.source}</bdi>)}</p>
                      {r.text_shown && <p className="mt-1 line-clamp-2 text-xs text-body"><span className="text-muted">{t('text_shown')}: </span>“{r.text_shown}”</p>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    <Badge size="sm" dot tone={r.status === 'granted' ? 'success' : 'danger'}>{t(`status_${r.status}`)}</Badge>
                    <Badge size="sm">{t(`ch_${r.channel}` as 'ch_whatsapp')}</Badge>
                    <Badge size="sm">{t(`p_${r.purpose}` as 'p_marketing')}</Badge>
                    {r.law && <Badge size="sm" tone="info" icon={ScaleIcon}>{t(`law_${r.law}` as 'law_other')}</Badge>}
                    <time className="w-full text-xs text-muted sm:w-auto sm:ps-2" dateTime={r.created_at} title={fmtDateTime(r.created_at)}>{fmtRelative(r.created_at)}</time>
                  </div>
                </li>
              ))}
            </ul>
            <Pager page={page} total={q.data.total} limit={q.data.limit} onPage={setPage} />
          </>
        )}
    </Card>
  )
}

function RecordConsentModal({ onClose }: { onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const [f, setF] = useState({ phone: '', status: 'granted', channel: 'in_person', purpose: 'marketing', source: '', text_shown: '', law: '' })
  const save = useMutation(() => axios.post<{ id: string; opted_out: boolean }>('/api/governance/privacy/consent', { ...f, law: f.law || null, source: f.source || null, text_shown: f.text_shown || null }), {
    onSuccess: r => {
      const about = f.purpose === 'marketing' || f.purpose === 'all'
      if (about && f.status === 'withdrawn') toast.success(t('m_saved_out'))
      else if (about && r.data.opted_out) toast(t('m_saved_still_out'), { duration: 9000 })
      else toast.success(t('m_saved')); qc.invalidateQueries('gov-consent'); qc.invalidateQueries('gov-privacy'); onClose()
    },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(p => ({ ...p, [k]: e.target.value }))
  return (
    <Modal open onClose={onClose} title={t('m_title')} description={t('m_desc')} icon={HandRaisedIcon} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} disabled={f.phone.replace(/\D/g, '').length < 6} onClick={() => save.mutate()}>{tc('save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('m_phone')}><Input dir="ltr" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder={t('m_phone_ph')} /></Field>
        <Field label={t('m_status')}>
          <Select value={f.status} onChange={set('status')} options={[{ value: 'granted', label: t('status_granted') }, { value: 'withdrawn', label: t('status_withdrawn') }]} />
        </Field>
        <Field label={t('m_channel')}><Select value={f.channel} onChange={set('channel')} options={CHANNELS.map(c => ({ value: c, label: t(`ch_${c}`) }))} /></Field>
        <Field label={t('m_purpose')}><Select value={f.purpose} onChange={set('purpose')} options={PURPOSES.map(p => ({ value: p, label: t(`p_${p}`) }))} /></Field>
        <Field label={t('m_source')}><Input value={f.source} maxLength={200} onChange={set('source')} placeholder={t('m_source_ph')} /></Field>
        <Field label={t('m_law')}>
          <Select value={f.law} onChange={set('law')}><option value="">—</option>{LAWS.map(l => <option key={l} value={l}>{t(`law_${l}`)}</option>)}</Select>
        </Field>
        {(f.purpose === 'marketing' || f.purpose === 'all') && <p className="text-[13px] text-muted sm:col-span-2">{t(f.status === 'withdrawn' ? 'm_effect_out' : 'm_effect_in')}</p>}
        <Field label={t('m_text')} className="sm:col-span-2"><Textarea rows={3} maxLength={2000} value={f.text_shown} onChange={set('text_shown')} /></Field>
      </div>
    </Modal>
  )
}

interface ContactHit { id: string; name: string | null; phone: string; opted_out: boolean }
type EraseMode = 'erase' | 'anonymise'
interface DataRequest { id: string; contact_label: string | null; kind: string; status: string; details: { areas?: EraseArea[] } | null; requested_by: string | null; created_at: string }
interface ContactSummary { contact: ContactHit & { email: string | null }; counts: Record<string, number>; consent: Record<string, { status: string; at: string }>; history: { id: string; status: string; channel: string; purpose: string; created_at: string }[] }

function RequestsTab({ canManage }: { canManage: boolean }) {
  const canEdit = usePermissions().can('governance', 'edit')
  const { exporting, download } = useCsvExport()
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const [term, setTerm] = useState('')
  const [debounced, setDebounced] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<EraseMode | null>(null)
  const [typed, setTyped] = useState('')
  const [result, setResult] = useState<{ mode: EraseMode; areas: EraseArea[]; failed: boolean } | null>(null)
  useEffect(() => { const h = setTimeout(() => setDebounced(term.trim()), 300); return () => clearTimeout(h) }, [term])
  const search = useQuery<{ contacts: ContactHit[] }>(['gov-dsr-search', debounced], () => axios.get('/api/governance/privacy/contacts', { params: { q: debounced } }).then(r => r.data), { enabled: debounced.length >= 2, retry: false })
  const summary = useQuery<ContactSummary>(['gov-dsr-contact', picked], () => axios.get(`/api/governance/privacy/contacts/${picked}`).then(r => r.data), { enabled: !!picked, retry: false })
  const log = useQuery<{ requests: DataRequest[]; people: { id: string; name: string }[] }>('gov-dsr-log', () => axios.get('/api/governance/privacy/requests').then(r => r.data), { retry: false })
  const erase = useMutation((mode: EraseMode) => axios.post<{ areas: EraseArea[] }>(`/api/governance/privacy/contacts/${picked}/erase`, { mode, confirm: typed }).then(r => r.data), {
    onSuccess: (r, mode) => {
      setResult({ mode, areas: r.areas, failed: false })
      setConfirm(null); setTyped('')
      if (mode === 'erase') setPicked(null)
    },
    onError: (e: unknown, mode) => {
      const d = axios.isAxiosError(e) ? e.response?.data as { code?: string; areas?: EraseArea[] } | undefined : undefined
      if (d?.code !== 'erase_incomplete' || !d.areas) return void toast.error(govError(e))
      setResult({ mode, areas: d.areas, failed: true })
      setConfirm(null)
    },
    onSettled: () => { for (const k of ['gov-dsr-log', 'gov-dsr-contact', 'gov-privacy', 'gov-dsr-search']) qc.invalidateQueries(k) },
  })
  const people = new Map((log.data?.people || []).map(p => [p.id, p.name]))
  const s = summary.data
  const held = Object.entries(s?.counts || {}).filter(([, n]) => n > 0)
  const asked = eraseConfirmation(s?.contact.phone, s?.contact.name)
  const areaName = (k: string) => t(`data_${k}` as 'data_messages')

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <SectionHead title={t('r_find')} icon={MagnifyingGlassIcon} />
        <div className="mt-4">
          <SearchInput value={term} onChange={v => setTerm(v)} placeholder={t('r_find_ph')} aria-label={t('r_find')} />
          <p className="mt-2 text-xs text-muted">{t('r_find_hint')}</p>
        </div>
        {debounced.length >= 2 && (
          search.isLoading ? <div className="mt-4"><Skeleton lines={3} /></div>
            : !search.data?.contacts.length ? <p className="mt-4 text-sm text-muted">{t('r_none')}</p>
            : (
              <ul className="mt-4 divide-y divide-line-soft rounded-xl border border-line-soft">
                {search.data.contacts.map(c => (
                  <li key={c.id}>
                    <button type="button" onClick={() => setPicked(c.id)} aria-pressed={picked === c.id}
                      className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-start hover:bg-surface-2 ${picked === c.id ? 'bg-chip' : ''}`}>
                      <Avatar name={contactLabel(c)} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{c.name || <bdi dir="ltr">{phoneText(c.phone) || '—'}</bdi>}</span>
                        <span className="block text-xs text-muted" dir="ltr">{phoneText(c.phone)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )
        )}
        {picked && (
          <div className="mt-6 border-t border-line-soft pt-5">
            {summary.isError ? <CrmErrorState size="sm" error={summary.error} onRetry={() => summary.refetch()} />
              : summary.isLoading || !s ? <Skeleton lines={5} />
              : (
                <>
                  <div className="flex items-center gap-3">
                    <Avatar name={contactLabel(s.contact)} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{s.contact.name || <bdi dir="ltr">{phoneText(s.contact.phone) || '—'}</bdi>}</p>
                      <p className="text-sm text-muted" dir="ltr">{phoneText(s.contact.phone)}{s.contact.email ? ` · ${s.contact.email}` : ''}</p>
                    </div>
                  </div>
                  <h3 className="mt-5 text-sm font-semibold text-ink">{t('r_data')}</h3>
                  {held.length === 0 ? <p className="mt-2 text-sm text-muted">{t('r_data_none')}</p> : (
                    <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {held.map(([k, n]) => (
                        <div key={k} className="rounded-xl bg-surface-2 px-3 py-2">
                          <dt className="text-xs text-muted">{areaName(k)}</dt>
                          <dd className="tabular text-sm font-semibold text-ink">{fmtNumber(n)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <h3 className="mt-5 text-sm font-semibold text-ink">{t('r_consent_now')}</h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.keys(s.consent).length === 0 ? <span className="text-sm text-muted">{t('r_no_consent')}</span>
                      : Object.entries(s.consent).filter(([p]) => p !== 'all').map(([p, v]) => (
                        <Badge key={p} size="sm" dot tone={v.status === 'granted' ? 'success' : 'danger'}>{t(`p_${p}` as 'p_marketing')}: {t(`status_${v.status}` as 'status_granted')}</Badge>
                      ))}
                  </div>
                  <div className="mt-6 flex flex-col gap-3">
                    <ActionRow icon={ArrowDownTrayIcon} title={t('r_export')} desc={t('r_export_d')}
                      action={<Button size="sm" variant="secondary" icon={ArrowDownTrayIcon} disabled={!canEdit} loading={exporting}
                        onClick={() => download(`/api/governance/privacy/contacts/${s.contact.id}/export`, `contact-data-${s.contact.id.slice(0, 8)}.zip`).then(() => qc.invalidateQueries('gov-dsr-log'))}>{t('r_export')}</Button>} />
                    <ActionRow icon={EyeSlashIcon} title={t('r_anonymise')} desc={t('r_anonymise_d')}
                      action={<Button size="sm" variant="secondary" disabled={!canManage} onClick={() => setConfirm('anonymise')}>{t('r_anonymise')}</Button>} />
                    <ActionRow icon={TrashIcon} title={t('r_erase')} desc={t('r_erase_d')} danger
                      action={<Button size="sm" variant="danger" disabled={!canManage} onClick={() => setConfirm('erase')}>{t('r_erase')}</Button>} />
                    {!canManage && <p className="text-xs text-muted">{!canEdit && `${t('r_export_no')} `}{t('r_admin_only')}</p>}
                  </div>
                </>
              )}
          </div>
        )}
      </Card>
      <Card padding="none">
        <SectionHead className="px-5 pt-5 sm:px-6" title={t('r_log')} icon={InboxStackIcon} />
        {log.isError ? <CrmErrorState size="sm" error={log.error} onRetry={() => log.refetch()} />
          : log.isLoading ? <div className="p-6"><Skeleton lines={5} /></div>
          : !log.data?.requests.length ? <EmptyState size="sm" icon={InboxStackIcon} title={t('r_log_empty')} />
          : (
            <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
              {log.data.requests.map(r => (
                <li key={r.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink">
                    {r.kind === 'export' ? <ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" /> : r.kind === 'erase' ? <TrashIcon className="h-4 w-4" aria-hidden="true" /> : <EyeSlashIcon className="h-4 w-4" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink">{t(`kind_${r.kind}` as 'kind_export')} · <bdi dir="ltr" className="text-body">{r.contact_label || '—'}</bdi></p>
                    <p className="text-xs text-muted">{(r.requested_by && people.get(r.requested_by)) || tc('unknown_person')} · {fmtDateTime(r.created_at)}</p>
                    {r.status === 'failed' && r.details?.areas && <p className="mt-0.5 text-xs text-danger">{t('r_left')}: {r.details.areas.filter(a => a.failed).map(a => areaName(a.key)).join(t('list_sep'))}</p>}
                  </div>
                  <Badge size="sm" tone={r.status === 'completed' ? 'success' : 'danger'}>{t(`st_${r.status}` as 'st_completed')}</Badge>
                </li>
              ))}
            </ul>
          )}
      </Card>
      <Modal open={!!confirm} onClose={() => { setConfirm(null); setTyped('') }} icon={confirm === 'erase' ? TrashIcon : EyeSlashIcon}
        title={confirm === 'erase' ? t('r_confirm_title_erase') : t('r_confirm_title_anonymise')} description={t('r_confirm_desc')}
        footer={<><Button variant="secondary" onClick={() => { setConfirm(null); setTyped('') }}>{tc('cancel')}</Button>
          <Button variant="danger" loading={erase.isLoading} disabled={!eraseConfirmationOk(s?.contact.phone, typed, s?.contact.name)} onClick={() => confirm && erase.mutate(confirm)}>{confirm === 'erase' ? t('r_erase') : t('r_anonymise')}</Button></>}>
        <div className="flex flex-col gap-4 text-sm text-body">
          <p>{t('r_open')}</p>
          <div>
            <p className="font-medium text-ink">{t('r_stays')}</p>
            <ul className="mt-1 list-disc space-y-1 ps-5">
              <li>{t('r_stays_amounts')}</li>
              <li>{t('r_stays_blocks')}</li>
              <li>{t('r_stays_copies')}</li>
            </ul>
          </div>
          <Field label={asked.kind === 'phone' ? t('r_confirm_label') : asked.kind === 'name' ? t('r_confirm_name', { name: asked.value }) : t('r_confirm_word')}>
            {asked.kind === 'phone'
              ? <Input dir="ltr" inputMode="numeric" maxLength={4} value={typed} onChange={e => setTyped(e.target.value.replace(/\D/g, ''))} autoFocus />
              : <Input dir={asked.kind === 'word' ? 'ltr' : 'auto'} autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} autoFocus />}
          </Field>
        </div>
      </Modal>
      <Modal open={!!result} onClose={() => { setResult(null); setTyped('') }} icon={result?.failed ? ExclamationTriangleIcon : CheckBadgeIcon}
        title={result?.failed ? t('r_failed_title') : result?.mode === 'erase' ? t('r_done_erase') : t('r_done_anonymise')} description={result?.failed ? t('r_failed_desc') : undefined}
        footer={<><Button variant="secondary" onClick={() => { setResult(null); setTyped('') }}>{tc('close')}</Button>
          {result?.failed && <Button loading={erase.isLoading} onClick={() => erase.mutate(result.mode)}>{t('r_continue')}</Button>}</>}>
        <ul className="divide-y divide-line-soft rounded-xl border border-line-soft">
          {[...(result?.areas || [])].sort((a, b) => Number(!!b.failed) - Number(!!a.failed)).map(a => (
            <li key={a.key} className="flex items-center justify-between gap-3 px-3.5 py-2 text-sm">
              <span className="text-ink">{areaName(a.key)}</span>
              <span className="tabular text-end text-xs text-muted">
                {a.deleted > 0 && <span className="block">{t('r_n_deleted', { n: fmtNumber(a.deleted) })}</span>}
                {a.cleaned > 0 && <span className="block">{t('r_n_cleaned', { n: fmtNumber(a.cleaned) })}</span>}
                {a.failed && <span className="block font-medium text-danger">{t('r_left')}</span>}
              </span>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  )
}

function ActionRow({ icon: Icon, title, desc, action, danger }: { icon: React.ElementType; title: string; desc: string; action: React.ReactNode; danger?: boolean }) {
  return (
    <div className={`flex flex-col gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center ${danger ? 'border-danger/25 bg-danger-bg/40' : 'border-line-soft'}`}>
      <Icon className={`h-5 w-5 shrink-0 ${danger ? 'text-danger' : 'text-muted'}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="text-xs text-muted">{desc}</p>
      </div>
      {action}
    </div>
  )
}

function SettingsTab({ data }: { data: Overview }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const [laws, setLaws] = useState<string[]>(data.settings.privacy_laws || [])
  const [text, setText] = useState(data.settings.consent_text || '')
  const [email, setEmail] = useState(data.settings.dsr_contact_email || '')
  const save = useMutation(() => axios.put('/api/governance/privacy', { privacy_laws: laws, consent_text: text, dsr_contact_email: email }), {
    onSuccess: () => { toast.success(t('s_saved')); qc.invalidateQueries('gov-privacy') },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const disabled = !data.can_manage
  return (
    <Card>
      <div className="flex flex-col gap-6">
        <fieldset disabled={disabled}>
          <legend className="text-sm font-semibold text-ink">{t('s_laws')}</legend>
          <p className="mt-1 text-sm text-muted">{t('s_laws_d')}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {LAWS.map(l => (
              <Checkbox key={l} label={t(`law_${l}`)} checked={laws.includes(l)}
                onChange={e => setLaws(prev => e.target.checked ? [...prev, l] : prev.filter(x => x !== l))} />
            ))}
          </div>
        </fieldset>
        <Field label={t('s_text')} hint={t('s_text_d')}>
          <Textarea rows={3} maxLength={2000} value={text} disabled={disabled} placeholder={t('s_text_ph')} onChange={e => setText(e.target.value)} />
        </Field>
        <Field label={t('s_email')} hint={t('s_email_d')}>
          <Input type="email" dir="ltr" icon={UserIcon} value={email} disabled={disabled} onChange={e => setEmail(e.target.value)} />
        </Field>
        <div className="flex items-center justify-between gap-3 border-t border-line-soft pt-5">
          <p className="text-xs text-muted">{disabled ? t('s_admin_only') : ''}</p>
          <Button loading={save.isLoading} disabled={disabled} onClick={() => save.mutate()}>{tc('save')}</Button>
        </div>
      </div>
    </Card>
  )
}
