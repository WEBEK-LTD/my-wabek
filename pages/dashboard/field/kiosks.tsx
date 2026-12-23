// Field team → Shop tablets (kiosk mode, roadmap #117).
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ChartBarIcon, ClipboardDocumentIcon, DeviceTabletIcon, EllipsisHorizontalIcon, GiftIcon, KeyIcon, LinkIcon, PencilSquareIcon,
  PlusIcon, QueueListIcon, ShoppingBagIcon, FaceSmileIcon, TrashIcon, ArrowPathIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Switch, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { FieldGate, usageText, useFieldErrorText } from '@/components/field-team/FieldGate'
import { QrCode } from '@/components/appointments/QrCode'
import { useT } from '@/lib/i18n-local'
import { sendErrorText } from '@/lib/send-error-text'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { LANGUAGES } from '@/lib/i18n'
import messages from '@/locales/dashboard/field-team/kiosks'
import common from '@/locales/dashboard/field-team/common'

type Mode = 'checkin' | 'loyalty' | 'feedback' | 'catalog'
const MODES: Mode[] = ['checkin', 'loyalty', 'feedback', 'catalog']
const MODE_ICON: Record<Mode, React.ElementType> = { checkin: QueueListIcon, loyalty: GiftIcon, feedback: FaceSmileIcon, catalog: ShoppingBagIcon }

interface Settings { brand_color: string; logo_url: string | null; welcome: string | null; idle_seconds: number; consent_text: string | null; signup_points: number; catalog_category: string | null; language: string; country_code: string | null }
interface Device {
  id: string; name: string; branch_label: string | null; modes: Mode[]; queue_line_id: string | null; instance_id: string | null; settings: Settings
  has_exit_pin: boolean; pair_code: string | null; pair_expires_at: string | null; paired: boolean; last_seen_at: string | null; online: boolean; is_active: boolean
}
interface ListResponse {
  devices: Device[]; lines: { id: string; name: string; is_open: boolean }[]; numbers: { id: string; name?: string; display_name?: string; phone_number: string }[]
  categories: string[]; plan: { limit: number; used: number }
}
interface Stats { totals: Record<'checkin' | 'loyalty' | 'feedback' | 'catalog' | 'offline_synced', number>; avg_score: number | null; recent: { id: string; mode: Mode; name: string | null; phone: string | null; score: number | null; result: Record<string, unknown>; created_at: string; product?: { name?: string } | null }[] }

interface Form {
  name: string; branch_label: string; modes: Mode[]; queue_line_id: string; instance_id: string; exit_pin: string; remove_pin: boolean
  welcome: string; consent_text: string; signup_points: string; catalog_category: string; idle_seconds: string; language: string; country_code: string; brand_color: string; logo_url: string
}
const EMPTY: Form = { name: '', branch_label: '', modes: ['checkin', 'loyalty', 'feedback', 'catalog'], queue_line_id: '', instance_id: '', exit_pin: '', remove_pin: false, welcome: '', consent_text: '', signup_points: '0', catalog_category: '', idle_seconds: '60', language: 'auto', country_code: '', brand_color: '#12B5BE', logo_url: '' }
const toForm = (d: Device): Form => ({
  name: d.name, branch_label: d.branch_label || '', modes: d.modes, queue_line_id: d.queue_line_id || '', instance_id: d.instance_id || '', exit_pin: '', remove_pin: false,
  welcome: d.settings.welcome || '', consent_text: d.settings.consent_text || '', signup_points: String(d.settings.signup_points || 0), catalog_category: d.settings.catalog_category || '',
  idle_seconds: String(d.settings.idle_seconds || 60), language: d.settings.language || 'auto', country_code: d.settings.country_code || '', brand_color: d.settings.brand_color || '#12B5BE', logo_url: d.settings.logo_url || '',
})
const kioskUrl = () => (typeof window !== 'undefined' ? `${window.location.origin}/kiosk` : '/kiosk')

function DeviceModal({ open, onClose, device, data, onSaved }: { open: boolean; onClose: () => void; device: Device | null; data: ListResponse; onSaved: (d: Device, created: boolean) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const [f, setF] = useState<Form>(EMPTY)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<Record<string, string>>({})
  useEffect(() => { if (open) { setF(device ? toForm(device) : EMPTY); setErr({}) } }, [open, device])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(p => ({ ...p, [k]: v }))
  const pinOk = !f.exit_pin || /^\d{4,8}$/.test(f.exit_pin)
  const valid = f.name.trim() && f.modes.length && pinOk
  const save = async () => {
    setBusy(true); setErr({})
    const payload = {
      name: f.name.trim(), branch_label: f.branch_label.trim() || null, modes: f.modes, queue_line_id: f.queue_line_id || null, instance_id: f.instance_id || null,
      ...(f.exit_pin ? { exit_pin: f.exit_pin } : f.remove_pin ? { exit_pin: null } : {}),
      settings: {
        welcome: f.welcome, consent_text: f.consent_text, signup_points: f.signup_points || '0', catalog_category: f.catalog_category || null,
        idle_seconds: f.idle_seconds || '60', language: f.language, country_code: f.country_code, brand_color: f.brand_color, logo_url: f.logo_url,
      },
    }
    try {
      const r = device ? await axios.patch(`/api/field/kiosks/${device.id}`, payload) : await axios.post('/api/field/kiosks', payload)
      onSaved(r.data.device, !device)
    } catch (e) {
      const d = (e as { response?: { data?: { code?: string; field?: string } } })?.response?.data
      const msg = d?.code && `err_${d.code}` in messages.en ? t(`err_${d.code}` as 'err_invalid_pin') : errText(e)
      if (d?.field) setErr({ [d.field.replace('settings.', '')]: msg })
      toast.error(msg)
    } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={device ? t('edit_title') : t('new_title')} icon={DeviceTabletIcon} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={save} loading={busy} disabled={!valid}>{device ? tc('save') : tc('create')}</Button></>}>
      <div className="flex flex-col gap-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_basics')}</h3>
          <Field label={t('f_name')} required><Input value={f.name} maxLength={80} placeholder={t('f_name_ph')} onChange={e => set('name', e.target.value)} autoFocus /></Field>
          <Field label={t('f_branch')}><Input value={f.branch_label} maxLength={80} placeholder={t('f_branch_ph')} onChange={e => set('branch_label', e.target.value)} /></Field>
          <div className="sm:col-span-2">
            <p className="mb-2 text-sm font-medium text-ink">{t('f_modes')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {MODES.map(m => {
                const Icon = MODE_ICON[m]
                const on = f.modes.includes(m)
                return (
                  <div key={m} className={cn('flex items-center gap-3 rounded-xl border px-3.5 py-3', on ? 'border-brand/40 bg-chip/40' : 'border-line-soft bg-surface-2')}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                    <Switch className="flex-1" size="sm" checked={on} label={t(`mode_${m}`)} description={t(`mode_${m}_desc`)}
                      onChange={v => set('modes', v ? MODES.filter(x => x === m || f.modes.includes(x)) : f.modes.filter(x => x !== m))} />
                  </div>
                )
              })}
            </div>
          </div>
          {f.modes.includes('checkin') && (
            <Field label={t('f_line')} hint={t('f_line_hint')}>
              <Select value={f.queue_line_id} onChange={e => set('queue_line_id', e.target.value)}
                options={[{ value: '', label: t('f_line_none') }, ...data.lines.map(l => ({ value: l.id, label: l.name }))]} />
            </Field>
          )}
          <Field label={t('f_number')}>
            <Select value={f.instance_id} onChange={e => set('instance_id', e.target.value)}
              options={[{ value: '', label: t('f_number_auto') }, ...data.numbers.map(n => ({ value: n.id, label: `${n.display_name || n.name || ''} ${n.phone_number}`.trim() }))]} />
          </Field>
          {f.modes.includes('loyalty') && (
            <Field label={t('f_points')} hint={t('f_points_hint')} error={err.signup_points}><Input type="number" inputMode="numeric" min={0} max={100000} value={f.signup_points} onChange={e => set('signup_points', e.target.value)} /></Field>
          )}
          {f.modes.includes('catalog') && (
            <Field label={t('f_category')}>
              <Select value={f.catalog_category} onChange={e => set('catalog_category', e.target.value)}
                options={[{ value: '', label: t('f_category_all') }, ...data.categories.map(c => ({ value: c, label: c }))]} />
            </Field>
          )}
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_look')}</h3>
          <Field label={t('f_welcome')} className="sm:col-span-2"><Input value={f.welcome} maxLength={200} placeholder={t('f_welcome_ph')} onChange={e => set('welcome', e.target.value)} dir="auto" /></Field>
          <Field label={t('f_consent')} hint={t('f_consent_hint')} className="sm:col-span-2"><Textarea rows={2} maxLength={600} showCount value={f.consent_text} onChange={e => set('consent_text', e.target.value)} dir="auto" /></Field>
          <Field label={t('f_language')}>
            <Select value={f.language} onChange={e => set('language', e.target.value)}
              options={[{ value: 'auto', label: t('f_language_auto') }, ...LANGUAGES.map(l => ({ value: l.code, label: l.name }))]} />
          </Field>
          <Field label={t('f_idle')} error={err.idle_seconds}><Input type="number" inputMode="numeric" min={15} max={600} value={f.idle_seconds} onChange={e => set('idle_seconds', e.target.value)} /></Field>
          <Field label={t('f_cc')} hint={t('f_cc_hint')} error={err.country_code}><Input dir="ltr" inputMode="numeric" maxLength={4} value={f.country_code} placeholder="966" onChange={e => set('country_code', e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label={t('f_color')} error={err.brand_color}>
            <div className="flex items-center gap-2">
              <input type="color" aria-label={t('f_color')} value={f.brand_color} onChange={e => set('brand_color', e.target.value)} className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-surface" />
              <Input dir="ltr" value={f.brand_color} maxLength={7} onChange={e => set('brand_color', e.target.value)} className="font-mono" />
            </div>
          </Field>
          <Field label={t('f_logo')} error={err.logo_url} className="sm:col-span-2"><Input dir="ltr" type="url" value={f.logo_url} placeholder="https://" onChange={e => set('logo_url', e.target.value)} /></Field>
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_lock')}</h3>
          <Field label={t('f_pin')} hint={!device?.has_exit_pin || f.exit_pin ? t('f_pin_hint') : f.remove_pin ? t('f_pin_removed') : t('f_pin_set')} error={!pinOk ? t('err_invalid_pin') : undefined}
            labelAction={device?.has_exit_pin && !f.exit_pin ? <button type="button" className="text-xs font-medium text-link hover:text-link-hover" onClick={() => set('remove_pin', !f.remove_pin)}>{f.remove_pin ? t('f_pin_keep') : t('f_pin_remove')}</button> : undefined}>
            <Input dir="ltr" inputMode="numeric" type="password" autoComplete="new-password" maxLength={8} value={f.exit_pin} onChange={e => set('exit_pin', e.target.value.replace(/\D/g, ''))} />
          </Field>
        </section>
      </div>
    </Modal>
  )
}

function PairModal({ device, onClose, onNewCode, busy }: { device: Device | null; onClose: () => void; onNewCode: () => void; busy: boolean }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(i) }, [])
  const left = device?.pair_expires_at ? Math.max(0, Math.ceil((Date.parse(device.pair_expires_at) - now) / 60_000)) : 0
  const url = kioskUrl()
  const live = !!device?.pair_code && left > 0
  return (
    <Modal open={!!device} onClose={onClose} title={device ? t('pair_title', { name: device.name }) : ''} icon={KeyIcon} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('close')}</Button><Button variant="secondary" icon={ArrowPathIcon} loading={busy} onClick={onNewCode}>{t('new_code')}</Button></>}>
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-sm text-muted">{t('pair_steps')}</p>
        <div className="flex w-full items-center justify-between gap-2 rounded-card bg-surface-2 px-3 py-2">
          <span className="truncate font-mono text-sm text-ink" dir="ltr">{url}</span>
          <Button size="xs" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => navigator.clipboard?.writeText(url).then(() => toast.success(tc('copied')), () => {})}>{tc('copy')}</Button>
        </div>
        {live ? (
          <>
            <p className="font-mono text-5xl font-bold tracking-[0.25em] text-ink" dir="ltr" aria-live="polite">{device!.pair_code!.slice(0, 3)} {device!.pair_code!.slice(3)}</p>
            <p className="text-xs text-muted">{t('pair_expires', { min: fmtNumber(left) })}</p>
          </>
        ) : <p className="rounded-card bg-warning-bg px-3 py-2 text-sm text-warning">{t('pair_expired')}</p>}
        <div className="rounded-card bg-surface-2 p-3"><QrCode value={url} size={140} label={url} /></div>
      </div>
    </Modal>
  )
}

function ActivityModal({ device, onClose }: { device: Device | null; onClose: () => void }) {
  const { t, lang, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const q = useQuery<{ stats: Stats }>(['kiosk-stats', device?.id], () => axios.get(`/api/field/kiosks/${device!.id}`).then(r => r.data), { enabled: !!device })
  const s = q.data?.stats
  return (
    <Modal open={!!device} onClose={onClose} title={device ? `${t('activity')} · ${device.name}` : ''} description={tc('last_days', { n: 30 })} icon={ChartBarIcon} size="lg"
      footer={<Button variant="secondary" onClick={onClose}>{tc('close')}</Button>}>
      {q.isLoading ? <Skeleton lines={6} /> : q.isError || !s ? <LoadError onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label={t('stat_checkins')} value={fmtNumber(s.totals.checkin)} />
            <StatCard label={t('stat_signups')} value={fmtNumber(s.totals.loyalty)} />
            <StatCard label={t('stat_feedback')} value={s.avg_score === null ? '—' : `${fmtNumber(s.avg_score)} / 5`} sub={fmtNumber(s.totals.feedback)} />
            <StatCard label={t('stat_catalog')} value={fmtNumber(s.totals.catalog)} />
          </div>
          {s.totals.offline_synced > 0 && <p className="text-xs text-muted">{t('stat_offline')}: {fmtNumber(s.totals.offline_synced)}</p>}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-ink">{t('recent')}</h3>
            {!s.recent.length ? <p className="rounded-card bg-surface-2 px-3 py-6 text-center text-sm text-muted">{t('recent_empty')}</p> : (
              <ul className="divide-y divide-line-soft rounded-card border border-line">
                {s.recent.map(r => {
                  const Icon = MODE_ICON[r.mode]
                  const detail = r.mode === 'feedback' ? `${'★'.repeat(r.score || 0)}` : r.mode === 'checkin' && r.result?.ticket ? t('ticket', { n: String(r.result.ticket) }) : r.mode === 'catalog' ? r.product?.name || '' : ''
                  return (
                    <li key={r.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                      <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate text-ink" dir="auto">{r.name || (r.phone ? `+${r.phone}` : t('anonymous'))}</span>
                      {r.result?.message_sent === false && <Badge size="sm" tone="warning" title={r.result.message_error === 'stale' ? t('sent_late') : sendErrorText(r.result.message_error, lang)}>{r.result.message_error === 'stale' ? t('sent_late') : t('not_sent')}</Badge>}
                      {detail && <span className="shrink-0 text-xs text-muted" dir="auto">{detail}</span>}
                      <span className="shrink-0 text-xs text-muted">{fmtRelative(r.created_at)}</span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}

function DeviceCard({ d, lines, canEdit, onPair, onEdit, onActivity, onUnpair, onDelete }: {
  d: Device; lines: ListResponse['lines']; canEdit: boolean; onPair: () => void; onEdit: () => void; onActivity: () => void; onUnpair: () => void; onDelete: () => void
}) {
  const { t, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const status = !d.is_active ? 'disabled' : !d.paired ? (d.pair_code ? 'code' : 'unpaired') : d.online ? 'online' : 'offline'
  const tone = { online: 'success', offline: 'neutral', unpaired: 'warning', code: 'brand', disabled: 'danger' }[status] as 'success'
  const line = lines.find(l => l.id === d.queue_line_id)
  return (
    <Card padding="none" className="flex flex-col overflow-hidden">
      <div className="h-1.5" style={{ background: d.settings.brand_color }} aria-hidden="true" />
      <div className="flex items-start gap-3 p-5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><DeviceTabletIcon className="h-6 w-6" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold text-ink" dir="auto">{d.name}</h3>
          <p className="truncate text-sm text-muted" dir="auto">{d.branch_label || '—'}</p>
        </div>
        <Badge tone={tone} dot pulse={status === 'online'}>{t(`status_${status}`)}</Badge>
      </div>
      <div className="flex flex-wrap gap-1.5 px-5">
        {d.modes.map(m => { const Icon = MODE_ICON[m]; return <Badge key={m} size="sm" tone="neutral" icon={Icon}>{t(`mode_${m}`)}</Badge> })}
      </div>
      <p className="px-5 pt-3 text-xs text-muted">
        {d.last_seen_at ? t('last_seen', { when: fmtRelative(d.last_seen_at) }) : t('never_seen')}{line ? ` · ${line.name}` : ''}
      </p>
      <div className="mt-auto flex items-center gap-2 border-t border-line-soft px-4 py-3">
        {canEdit && !d.paired && <Button size="sm" icon={KeyIcon} onClick={onPair}>{t('pair')}</Button>}
        <Button size="sm" variant="secondary" icon={ChartBarIcon} onClick={onActivity}>{t('activity')}</Button>
        {canEdit && (
          <Dropdown className="ms-auto" align="end" label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
            items={[
              { label: tc('edit'), icon: PencilSquareIcon, onClick: onEdit },
              ...(d.paired ? [{ label: t('unpair'), icon: LinkIcon, onClick: onUnpair }, { label: t('new_code'), icon: KeyIcon, onClick: onPair }] : []),
              { label: tc('delete'), icon: TrashIcon, danger: true, onClick: onDelete },
            ]} />
        )}
      </div>
    </Card>
  )
}

function KiosksScreen() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const canEdit = usePermissions().can('field_team', 'edit')
  const qc = useQueryClient()
  const q = useQuery<ListResponse>('field-kiosks', () => axios.get('/api/field/kiosks').then(r => r.data), { refetchInterval: 60_000 })
  const [editing, setEditing] = useState<Device | 'new' | null>(null)
  const [pairing, setPairing] = useState<Device | null>(null)
  const [activity, setActivity] = useState<Device | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'delete' | 'unpair'; d: Device } | null>(null)
  const patch = useMutation((p: { id: string; body: Record<string, unknown> }) => axios.patch(`/api/field/kiosks/${p.id}`, p.body).then(r => r.data.device as Device), {
    onSuccess: d => { qc.invalidateQueries('field-kiosks'); if (pairing && pairing.id === d.id) setPairing(d) },
    onError: e => { toast.error(errText(e)) },
  })
  const del = useMutation((id: string) => axios.delete(`/api/field/kiosks/${id}`), { onSuccess: () => { qc.invalidateQueries('field-kiosks'); toast.success(tc('deleted')) }, onError: e => { toast.error(errText(e)) } })
  const data = q.data
  const atLimit = !!data && data.plan.limit >= 0 && data.plan.used >= data.plan.limit
  const steps = useMemo(() => [t('step1'), t('step2', { url: kioskUrl().replace(/^https?:\/\//, '') }), t('step3')], [t])

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
        actions={canEdit ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setEditing('new')}>{t('add')}</Button> : null}>
        {data && <p className={cn('text-xs', atLimit ? 'text-warning' : 'text-muted')}>{atLimit ? tc('limit_reached') + ' · ' : ''}{usageText(tc, data.plan.used, data.plan.limit, n => fmtNumber(n))}</p>}
      </PageHeader>
      {q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div>
      ) : q.isError || !data ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : !data.devices.length ? (
        <Card padding="lg">
          <EmptyState icon={DeviceTabletIcon} title={t('empty_title')} description={t('empty_desc')}
            action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('add')}</Button> : undefined} />
          <ol className="mx-auto mt-6 grid max-w-3xl gap-3 sm:grid-cols-3">
            {steps.map((s, i) => (
              <li key={i} className="flex gap-3 rounded-card bg-surface-2 p-4 text-sm text-body">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-gradient text-xs font-bold text-[#04282C]">{fmtNumber(i + 1)}</span>
                <span>{s}</span>
              </li>
            ))}
          </ol>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.devices.map(d => (
            <DeviceCard key={d.id} d={d} lines={data.lines} canEdit={canEdit}
              onPair={() => (d.pair_code && d.pair_expires_at && Date.parse(d.pair_expires_at) > Date.now() ? setPairing(d) : patch.mutate({ id: d.id, body: { new_code: true } }, { onSuccess: nd => setPairing(nd) }))}
              onEdit={() => setEditing(d)} onActivity={() => setActivity(d)}
              onUnpair={() => setConfirm({ kind: 'unpair', d })} onDelete={() => setConfirm({ kind: 'delete', d })} />
          ))}
        </div>
      )}
      {data && (
        <DeviceModal open={!!editing} onClose={() => setEditing(null)} device={editing === 'new' ? null : editing} data={data}
          onSaved={(d, created) => { setEditing(null); qc.invalidateQueries('field-kiosks'); toast.success(tc('saved')); if (created) setPairing(d) }} />
      )}
      {!!data?.devices.length && <OfficialTemplates area="kiosk" />}
      <PairModal device={pairing} onClose={() => setPairing(null)} busy={patch.isLoading} onNewCode={() => pairing && patch.mutate({ id: pairing.id, body: { new_code: true } })} />
      <ActivityModal device={activity} onClose={() => setActivity(null)} />
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} destructive
        title={confirm?.kind === 'delete' ? tc('delete') : t('unpair')}
        description={confirm ? (confirm.kind === 'delete' ? t('delete_confirm', { name: confirm.d.name }) : t('unpair_confirm')) : ''}
        confirmLabel={confirm?.kind === 'delete' ? tc('delete') : t('unpair')}
        onConfirm={() => {
          if (!confirm) return
          if (confirm.kind === 'delete') del.mutate(confirm.d.id)
          else patch.mutate({ id: confirm.d.id, body: { unpair: true } }, { onSuccess: () => { toast.success(t("unpaired")) } })
          setConfirm(null)
        }} />
    </div>
  )
}

export default function KiosksPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('page_title')}>
      <FieldGate feature="kiosk">{() => <KiosksScreen />}</FieldGate>
    </DashboardLayout>
  )
}
