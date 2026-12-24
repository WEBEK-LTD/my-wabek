import React, { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, BuildingStorefrontIcon, ChartBarIcon, ChatBubbleLeftRightIcon, ClipboardDocumentIcon, CursorArrowRaysIcon,
  EllipsisHorizontalIcon, LinkIcon, MegaphoneIcon, NewspaperIcon, PauseCircleIcon, PencilSquareIcon, PlayCircleIcon, PlusIcon,
  PrinterIcon, QrCodeIcon, ShoppingCartIcon, TagIcon, TrashIcon, UserIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  AreaChart, Avatar, Badge, Button, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Select,
  Skeleton, Spinner, StatCard, Card, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useQrSrc } from '@/components/numbers/QrDialog'
import { LockedCard, NotReadyCard, PlanUsage, copyText, errorCode, errorText, useOrigin } from '@/components/crm-qw/Shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-quick-wins/links'
import common from '@/locales/dashboard/crm-quick-wins/common'
import { prefilledWithTag } from '@/lib/crm-qw/logic'
import { ShareCardEditor, type ShareValue } from '@/components/crm-qw/ShareCardEditor'

type M = typeof messages.en
const CHANNELS = ['ad', 'post', 'branch', 'salesperson', 'print', 'other'] as const
type Channel = typeof CHANNELS[number]
const CH_ICON: Record<Channel, React.ElementType> = { ad: MegaphoneIcon, post: NewspaperIcon, branch: BuildingStorefrontIcon, salesperson: UserIcon, print: PrinterIcon, other: TagIcon }

interface WaLink {
  id: string; name: string; channel: Channel; source_label: string | null; prefilled_text: string | null; code: string; phone: string
  instance_id: string | null; is_active: boolean; clicks: number; leads: number; messages: number; conversions: number; created_at: string
  share_title?: string | null; share_description?: string | null; share_image_url?: string | null; share_image_width?: number | null; share_image_height?: number | null
}
interface Num { id: string; name?: string | null; display_name?: string | null; phone_number?: string | null; status?: string; is_default?: boolean; channel?: string }
interface ShareDefaults { business_name: string | null; logo_url: string | null }
interface ListResponse { links: WaLink[]; numbers: Num[]; share_defaults?: ShareDefaults; plan: { allowed: boolean; limit: number; used: number } }

const numLabel = (n: Num, t: (k: keyof M) => string) => {
  const name = n.display_name || n.name || ''
  const phone = n.phone_number ? `+${String(n.phone_number).replace(/\D/g, '')}` : ''
  const via = n.channel === 'cloud_api' ? t('num_cloud') : ''
  const off = n.status && n.status !== 'connected' ? t('num_offline') : ''
  return [name && name !== phone ? name : '', phone, via, off].filter(Boolean).join(' · ')
}

const shareOf = (l: WaLink | null): ShareValue => ({
  share_title: l?.share_title || '', share_description: l?.share_description || '', share_image_url: l?.share_image_url || '',
  share_image_width: l?.share_image_width ?? null, share_image_height: l?.share_image_height ?? null,
})

/* ── Create / edit ────────────────────────────────────────────────────────── */

function LinkForm({ open, link, numbers, defaults, onClose }: { open: boolean; link: WaLink | null; numbers: Num[]; defaults?: ShareDefaults; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const origin = useOrigin()
  const qc = useQueryClient()
  const blank = { name: '', channel: 'ad' as Channel, source_label: '', prefilled_text: '', instance_id: numbers.find(n => n.is_default)?.id || numbers[0]?.id || '', ...shareOf(null) }
  const [f, setF] = useState(blank)
  useEffect(() => {
    if (!open) return
    setF(link ? { name: link.name, channel: link.channel, source_label: link.source_label || '', prefilled_text: link.prefilled_text || '', instance_id: link.instance_id || '', ...shareOf(link) } : blank)
  }, [open, link?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const share = { share_title: f.share_title, share_description: f.share_description, share_image_url: f.share_image_url || null, share_image_width: f.share_image_width, share_image_height: f.share_image_height }
  const save = useMutation(() => link
    ? axios.patch(`/api/crm/wa-links/${link.id}`, {
      name: f.name, channel: f.channel, source_label: f.source_label, prefilled_text: f.prefilled_text, ...share,
      ...(f.instance_id && f.instance_id !== link.instance_id ? { instance_id: f.instance_id } : {}),
    })
    : axios.post('/api/crm/wa-links', { ...f, ...share }), {
    onSuccess: () => { qc.invalidateQueries('crm-wa-links'); toast.success(link ? t('updated') : t('created')); onClose() },
    onError: (e: unknown) => void toast.error(errorText(e, { invalid_number: t('err_number'), plan_limit: t('err_limit'), invalid_link: t('err_invalid') }, tc('action_failed'))),
  })
  const code = link?.code || 'AB3XK9'
  const shortUrl = `${origin}/w/${code}`
  const chosen = numbers.find(n => n.id === f.instance_id)
  // Same fallbacks as /w/<code> serves to crawlers: business name → number name → link name.
  const fallbackTitle = defaults?.business_name || chosen?.display_name || f.name.trim() || t('f_name_ph')
  // Numbers list: the link's current number stays visible even when it is no longer usable.
  const options = numbers.map(n => ({ value: n.id, label: numLabel(n, t) }))
  if (link && link.instance_id && !numbers.some(n => n.id === link.instance_id)) options.unshift({ value: link.instance_id, label: `+${link.phone} · ${t('num_unavailable')}` })
  return (
    <Modal open={open} onClose={onClose} size="xl" icon={LinkIcon} title={link ? t('form_edit') : t('form_new')} description={t('form_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="crm-link-form" loading={save.isLoading} disabled={!f.name.trim() || (!link && !f.instance_id)}>{link ? t('save') : t('create')}</Button></>}>
      <form id="crm-link-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <div className="sm:col-span-2"><Field label={t('f_name')} required><Input value={f.name} maxLength={120} placeholder={t('f_name_ph')} onChange={e => setF(s => ({ ...s, name: e.target.value }))} /></Field></div>
        <Field label={t('f_channel')}><Select value={f.channel} onChange={e => setF(s => ({ ...s, channel: e.target.value as Channel }))} options={CHANNELS.map(c => ({ value: c, label: t(`ch_${c}` as keyof M) }))} /></Field>
        <Field label={t('f_label')}><Input value={f.source_label} maxLength={120} placeholder={t('f_label_ph')} onChange={e => setF(s => ({ ...s, source_label: e.target.value }))} /></Field>
        <div className="sm:col-span-2">
          <Field label={t('f_number')} error={!numbers.length ? t('f_no_numbers') : undefined} hint={numbers.length ? (link ? t('f_number_hint_edit') : t('f_number_hint')) : undefined}>
            <Select value={f.instance_id} disabled={!options.length} onChange={e => setF(s => ({ ...s, instance_id: e.target.value }))} options={options} />
          </Field>
        </div>
        <div className="sm:col-span-2"><Field label={t('f_text')}><Textarea rows={3} maxLength={500} showCount value={f.prefilled_text} placeholder={t('f_text_ph')} onChange={e => setF(s => ({ ...s, prefilled_text: e.target.value }))} /></Field></div>
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-xs font-medium text-muted">{t('preview')}</p>
          <div className="rounded-card bg-[#E5DDD5] p-3 dark:bg-[#0B141A]">
            <div className="ms-auto w-fit max-w-[85%] whitespace-pre-line rounded-xl rounded-se-sm bg-[#D9FDD3] px-3 py-2 text-sm text-[#111B21] shadow-sm dark:bg-[#005C4B] dark:text-[#E9EDEF]">{prefilledWithTag(f.prefilled_text || t('f_text_ph'), code)}</div>
          </div>
          <p className="mt-2 text-xs text-muted">{t('preview_note', { code, url: shortUrl.replace(/^https?:\/\//, '') })}</p>
        </div>
        <section className="border-t border-line pt-4 sm:col-span-2" aria-labelledby="crm-link-share">
          <h3 id="crm-link-share" className="text-sm font-semibold text-ink">{t('share_heading')}</h3>
          <p className="mb-3 mt-0.5 text-xs text-muted">{t('share_desc_intro')}</p>
          <ShareCardEditor value={f} onChange={patch => setF(s => ({ ...s, ...patch }))} url={shortUrl} fallbackTitle={fallbackTitle}
            textSample={`${f.name} ${f.prefilled_text}`} logoUrl={defaults?.logo_url} />
        </section>
      </form>
    </Modal>
  )
}

/* ── QR ───────────────────────────────────────────────────────────────────── */

function QrModal({ link, onClose }: { link: WaLink | null; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const origin = useOrigin()
  const url = link ? `${origin}/w/${link.code}` : null
  const src = useQrSrc(url)
  return (
    <Modal open={!!link} onClose={onClose} icon={QrCodeIcon} title={link?.name || t('qr_title')} description={t('qr_desc')}
      footer={<>
        <Button variant="secondary" icon={ClipboardDocumentIcon} onClick={() => url && copyText(url, tc('copied'), tc('action_failed'))}>{t('copy_link')}</Button>
        {src && <Button icon={ArrowDownTrayIcon} href={src} download={`whatsapp-${link?.code}.png`}>{t('qr_download')}</Button>}
      </>}>
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-[280px] w-[280px] items-center justify-center rounded-card border border-line bg-white p-3">
          {src
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={src} alt={t('qr_title')} className="h-full w-full" />
            : <span className="flex flex-col items-center gap-2 text-sm text-[#4A6668]"><Spinner className="h-6 w-6" />{t('qr_loading')}</span>}
        </div>
        <code dir="ltr" className="rounded-lg bg-surface-2 px-3 py-1.5 font-mono text-sm text-link">{url?.replace(/^https?:\/\//, '')}</code>
      </div>
    </Modal>
  )
}

/* ── Stats ────────────────────────────────────────────────────────────────── */

function StatsModal({ link, onClose }: { link: WaLink | null; onClose: () => void }) {
  const { t, fmtNumber, fmtRelative, locale } = useT(messages)
  const { t: tc } = useT(common)
  const { data, isLoading, isError, refetch } = useQuery<{ daily: { date: string; clicks: number; leads: number }[]; devices: Record<string, number>; leads: { id?: string; name?: string | null; phone?: string; first_touch: boolean; created_at: string }[] }>(
    ['crm-wa-link', link?.id], () => axios.get(`/api/crm/wa-links/${link!.id}`).then(r => r.data), { enabled: !!link })
  const labels = (data?.daily || []).map(d => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${d.date}T12:00:00`)))
  const devices = Object.entries(data?.devices || {}).sort((a, b) => b[1] - a[1])
  const totalDev = devices.reduce((s, [, n]) => s + n, 0)
  return (
    <Modal open={!!link} onClose={onClose} size="lg" icon={ChartBarIcon} title={link?.name || t('stats_title')} description={link ? <span dir="ltr" className="font-mono text-xs">/w/{link.code}</span> : undefined}
      footer={<Button variant="secondary" onClick={onClose}>{tc('close')}</Button>}>
      {isError ? <LoadError size="sm" onRetry={() => refetch()} /> : (
        <div className="flex flex-col gap-5">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink">{t('stats_daily')}</h3>
            {isLoading ? <Skeleton className="h-40 w-full" /> : (
              <AreaChart height={170} labels={labels} ariaLabel={t('stats_aria')} series={[
                { name: t('stats_clicks'), data: (data?.daily || []).map(d => d.clicks) },
                { name: t('stats_leads'), data: (data?.daily || []).map(d => d.leads), color: '#8BE07A', fill: false },
              ]} />
            )}
          </div>
          <div className="grid gap-5 sm:grid-cols-[1fr_1.4fr]">
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('stats_devices')}</h3>
              {isLoading ? <Skeleton lines={3} /> : !devices.length ? <p className="text-sm text-muted">—</p> : (
                <ul className="flex flex-col gap-2">
                  {devices.map(([d, n]) => (
                    <li key={d} className="flex items-center gap-3 text-sm">
                      <span className="w-20 shrink-0 text-body">{t(`dev_${d}` as keyof M)}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-track"><span className="block h-full rounded-full bg-brand-gradient-x" style={{ width: `${Math.round((n / Math.max(1, totalDev)) * 100)}%` }} /></span>
                      <span className="tabular w-10 text-end text-muted">{fmtNumber(n)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('stats_recent')}</h3>
              {isLoading ? <Skeleton lines={4} /> : !data?.leads.length ? (
                <EmptyState size="sm" icon={ChatBubbleLeftRightIcon} title={t('stats_none')} description={t('stats_none_desc')} />
              ) : (
                <ul className="divide-y divide-line-soft rounded-card border border-line">
                  {data.leads.slice(0, 8).map((l, i) => (
                    <li key={`${l.id}-${i}`} className="flex items-center gap-3 px-3 py-2">
                      <Avatar name={l.name || l.phone || '?'} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-ink">{l.name ? <bdi>{l.name}</bdi> : <span dir="ltr">+{l.phone}</span>}</p>
                        <p className="text-xs text-muted">{l.first_touch ? t('first_touch') : t('repeat_touch')} · {fmtRelative(l.created_at)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function WaLinksPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const origin = useOrigin()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('ads', 'edit')
  const [search, setSearch] = useState('')
  const [form, setForm] = useState<{ open: boolean; link: WaLink | null }>({ open: false, link: null })
  const [qrFor, setQrFor] = useState<WaLink | null>(null)
  const [statsFor, setStatsFor] = useState<WaLink | null>(null)
  const [toDelete, setToDelete] = useState<WaLink | null>(null)
  const { data, isLoading, isError, refetch, error } = useQuery<ListResponse>('crm-wa-links', () => axios.get('/api/crm/wa-links').then(r => r.data), { retry: false })
  const links = data?.links || []
  const numbers = data?.numbers || []
  const numberById = new Map(numbers.map(n => [n.id, n]))
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? links.filter(l => [l.name, l.source_label, l.code, l.prefilled_text].some(v => String(v || '').toLowerCase().includes(q))) : links
  }, [links, search])
  const totals = links.reduce((s, l) => ({ clicks: s.clicks + (l.clicks || 0), leads: s.leads + l.leads, conv: s.conv + l.conversions }), { clicks: 0, leads: 0, conv: 0 })
  const urlOf = (l: WaLink) => `${origin}/w/${l.code}`
  const toggle = useMutation((l: WaLink) => axios.patch(`/api/crm/wa-links/${l.id}`, { is_active: !l.is_active }), {
    onSuccess: () => { qc.invalidateQueries('crm-wa-links'); toast.success(t('updated')) },
    onError: (e: unknown) => void toast.error(errorText(e, {}, tc('action_failed'))),
  })
  const del = useMutation((id: string) => axios.delete(`/api/crm/wa-links/${id}`), {
    onSuccess: () => { qc.invalidateQueries('crm-wa-links'); setToDelete(null); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(errorText(e, {}, tc('action_failed'))),
  })
  const atLimit = !!data && data.plan.limit >= 0 && data.plan.used >= data.plan.limit
  const notReady = errorCode(error) === 'not_migrated'
  const newBtn = canEdit && data?.plan.allowed ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setForm({ open: true, link: null })}>{t('new_link')}</Button> : undefined

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} actions={newBtn} />
        {notReady ? <NotReadyCard /> : data && !data.plan.allowed ? <LockedCard /> : isError ? <Card><LoadError onRetry={() => refetch()} /></Card> : (
          <>
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <Card className="flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between"><span className="text-[13px] text-muted">{t('kpi_links')}</span><span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><LinkIcon className="h-4 w-4" aria-hidden="true" /></span></div>
                <span className="tabular text-[30px] font-bold leading-tight text-ink">{isLoading ? '…' : fmtNumber(links.length)}</span>
                {data && <PlanUsage used={data.plan.used} limit={data.plan.limit} />}
              </Card>
              <StatCard loading={isLoading} icon={CursorArrowRaysIcon} label={t('kpi_clicks')} value={fmtNumber(totals.clicks)} />
              <StatCard loading={isLoading} icon={ChatBubbleLeftRightIcon} label={t('kpi_leads')} value={fmtNumber(totals.leads)} sub={totals.clicks ? t('kpi_leads_sub', { n: fmtNumber(Math.round((totals.leads / totals.clicks) * 100)) }) : undefined} />
              <StatCard loading={isLoading} icon={ShoppingCartIcon} label={t('kpi_conversions')} value={fmtNumber(totals.conv)} subTone="success" />
            </div>

            <Card padding="none">
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                <h2 className="text-base font-semibold text-ink">{t('title')}</h2>
                <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full sm:w-72" aria-label={t('search_aria')} />
              </div>
              <DataTable<WaLink> rows={filtered} loading={isLoading} rowKey={l => l.id} minWidth={820} caption={t('title')} onRowClick={l => setStatsFor(l)}
                empty={search ? <EmptyState size="sm" icon={LinkIcon} title={t('empty_search')} /> : <EmptyState icon={QrCodeIcon} title={t('empty_title')} description={t('empty_desc')} action={newBtn} />}
                columns={[
                  { key: 'name', header: t('col_link'), cell: l => {
                    const Icon = CH_ICON[l.channel] || TagIcon
                    return (
                      <div className="flex min-w-0 items-center gap-3">
                        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', l.is_active ? 'bg-chip text-brand-ink' : 'bg-surface-3 text-muted')}><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                        <div className="min-w-0">
                          <p className="flex items-center gap-2 truncate font-medium text-ink">{l.name}{!l.is_active && <Badge size="sm" tone="neutral">{t('inactive')}</Badge>}</p>
                          <p className="flex items-center gap-1.5 text-xs text-muted"><span>{t(`ch_${l.channel}` as keyof M)}</span>{l.source_label && <><span aria-hidden="true">·</span><span className="max-w-[180px] truncate">{l.source_label}</span></>}</p>
                        </div>
                      </div>
                    )
                  } },
                  { key: 'url', header: <span className="sr-only">URL</span>, cell: l => (
                    <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                      <code dir="ltr" className="rounded-lg bg-surface-2 px-2 py-1 font-mono text-xs text-link">/w/{l.code}</code>
                      <Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={t('copy_link')} onClick={() => copyText(urlOf(l), tc('copied'), tc('action_failed'))} />
                      <Button size="icon-sm" variant="ghost" icon={QrCodeIcon} aria-label={t('show_qr')} onClick={() => setQrFor(l)} />
                    </div>
                  ) },
                  { key: 'num', header: t('col_number'), hideBelow: 'lg', cell: l => <span className="tabular text-[13px] text-muted" dir="ltr">+{l.phone}{l.instance_id && numberById.get(l.instance_id)?.display_name ? '' : ''}</span> },
                  { key: 'clicks', header: t('col_clicks'), align: 'end', cell: l => <span className="tabular text-ink">{fmtNumber(l.clicks || 0)}</span> },
                  { key: 'leads', header: t('col_leads'), align: 'end', cell: l => <span className="tabular font-semibold text-ink">{fmtNumber(l.leads)}</span> },
                  { key: 'conv', header: t('col_conversions'), align: 'end', hideBelow: 'sm', cell: l => <span className="tabular text-success">{fmtNumber(l.conversions)}</span> },
                  { key: 'actions', header: <span className="sr-only">{t('col_actions')}</span>, align: 'end', cell: l => (
                    <div onClick={e => e.stopPropagation()}>
                      <Dropdown label={t('menu')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                        items={[
                          { label: t('show_qr'), icon: QrCodeIcon, onClick: () => setQrFor(l) },
                          { label: t('copy_link'), icon: ClipboardDocumentIcon, onClick: () => copyText(urlOf(l), tc('copied'), tc('action_failed')) },
                          { label: t('stats'), icon: ChartBarIcon, onClick: () => setStatsFor(l) },
                          ...(canEdit ? [
                            { label: t('edit'), icon: PencilSquareIcon, onClick: () => setForm({ open: true, link: l }) },
                            { label: l.is_active ? t('pause') : t('resume'), icon: l.is_active ? PauseCircleIcon : PlayCircleIcon, onClick: () => toggle.mutate(l) },
                            { label: tc('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setToDelete(l) },
                          ] : []),
                        ]} />
                    </div>
                  ) },
                ]} />
            </Card>
          </>
        )}
      </div>
      <LinkForm open={form.open} link={form.link} numbers={numbers} defaults={data?.share_defaults} onClose={() => setForm({ open: false, link: null })} />
      <QrModal link={qrFor} onClose={() => setQrFor(null)} />
      <StatsModal link={statsFor} onClose={() => setStatsFor(null)} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate(toDelete.id) }}
        title={t('delete_title')} description={t('delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
    </DashboardLayout>
  )
}
