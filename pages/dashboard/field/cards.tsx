// Field team → Digital business cards for reps (roadmap #119).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, ChatBubbleLeftRightIcon, ClipboardDocumentIcon, EllipsisHorizontalIcon, EyeIcon, IdentificationIcon,
  PencilSquareIcon, PhotoIcon, PlusIcon, QrCodeIcon, TrashIcon, UserPlusIcon, UsersIcon, InformationCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Avatar, Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { FieldGate, usageText, useFieldErrorText, type Person } from '@/components/field-team/FieldGate'
import { QrCode } from '@/components/appointments/QrCode'
import { qrSvgPath } from '@/lib/appointments/qr'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/field-team/cards'
import common from '@/locales/dashboard/field-team/common'

const SOCIALS = ['linkedin', 'instagram', 'facebook', 'x', 'tiktok', 'youtube'] as const
const SOCIAL_LABEL: Record<(typeof SOCIALS)[number], string> = { linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook', x: 'X', tiktok: 'TikTok', youtube: 'YouTube' }
interface Stats { views: number; saves: number; whatsapp: number; calls: number; emails: number; leads: number; leads_period: number; conversations: number }
interface CardRow {
  id: string; member_id: string; slug: string; full_name: string; job_title: string | null; company: string | null; branch_label: string | null; photo_url: string | null
  phone: string | null; whatsapp: string | null; email: string | null; website: string | null; address: string | null; bio: string | null; socials: Record<string, string>
  theme_color: string; is_active: boolean; url: string; wa_code: string | null; stats?: Stats
}
interface Data { cards: CardRow[]; people: Person[]; days: number; can_manage: boolean; me: string; plan: { limit: number; used: number } }
type Form = Record<'member_id' | 'full_name' | 'job_title' | 'company' | 'branch_label' | 'photo_url' | 'phone' | 'whatsapp' | 'email' | 'website' | 'address' | 'bio' | 'slug' | 'theme_color', string> & { is_active: boolean; socials: Record<string, string> }

const blank = (memberId: string, name: string): Form => ({
  member_id: memberId, full_name: name, job_title: '', company: '', branch_label: '', photo_url: '', phone: '', whatsapp: '', email: '', website: '', address: '', bio: '', slug: '', theme_color: '#12B5BE', is_active: true, socials: {},
})
const fromCard = (c: CardRow): Form => ({
  member_id: c.member_id, full_name: c.full_name, job_title: c.job_title || '', company: c.company || '', branch_label: c.branch_label || '', photo_url: c.photo_url || '',
  phone: c.phone ? `+${c.phone}` : '', whatsapp: c.whatsapp ? `+${c.whatsapp}` : '', email: c.email || '', website: c.website || '', address: c.address || '', bio: c.bio || '',
  slug: c.slug, theme_color: c.theme_color, is_active: c.is_active, socials: { ...c.socials },
})

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(file) })
}

function CardModal({ open, onClose, card, data, onSaved }: { open: boolean; onClose: () => void; card: CardRow | null; data: Data; onSaved: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const taken = useMemo(() => new Set(data.cards.map(c => c.member_id)), [data.cards])
  const choices = data.can_manage ? data.people.filter(p => !taken.has(p.id) || p.id === card?.member_id) : data.people.filter(p => p.id === data.me)
  const [f, setF] = useState<Form>(blank('', ''))
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [err, setErr] = useState<Record<string, string>>({})
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!open) return
    setErr({})
    if (card) setF(fromCard(card))
    else { const p = choices[0]; setF(blank(p?.id || '', p?.name || '')) }
  }, [open, card]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(p => ({ ...p, [k]: v }))
  const upload = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { toast.error(t('err_invalid_photo')); return }
    setUploading(true)
    try { const r = await axios.post('/api/field/cards/photo', { data: await readAsDataUrl(file) }); set('photo_url', r.data.url) } catch (e) { toast.error(errText(e)) } finally { setUploading(false) }
  }
  const save = async () => {
    setBusy(true); setErr({})
    const payload: Record<string, unknown> = { ...f, slug: f.slug.trim() || undefined }
    try {
      if (card) { delete payload.member_id; await axios.patch(`/api/field/cards/${card.id}`, payload) } else await axios.post('/api/field/cards', payload)
      toast.success(tc('saved')); onSaved()
    } catch (e) {
      const d = (e as { response?: { data?: { code?: string; field?: string } } })?.response?.data
      const msg = d?.code && `err_${d.code}` in messages.en ? t(`err_${d.code}` as 'err_slug_taken') : errText(e)
      if (d?.field) setErr({ [d.field.split('.')[0]]: msg })
      toast.error(msg)
    } finally { setBusy(false) }
  }
  const valid = f.member_id && f.full_name.trim()
  return (
    <Modal open={open} onClose={onClose} title={card ? t('edit_title') : t('new_title')} icon={IdentificationIcon} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={save} loading={busy} disabled={!valid || uploading}>{card ? tc('save') : tc('create')}</Button></>}>
      <div className="flex flex-col gap-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_profile')}</h3>
          {!card && (
            <Field label={t('f_member')} required className="sm:col-span-2">
              <Select value={f.member_id} onChange={e => { const p = data.people.find(x => x.id === e.target.value); setF(prev => ({ ...prev, member_id: e.target.value, full_name: prev.full_name && prev.full_name !== data.people.find(x => x.id === prev.member_id)?.name ? prev.full_name : p?.name || '' })) }}
                options={choices.map(p => ({ value: p.id, label: `${p.name}${p.role === 'owner' ? ` · ${tc('owner')}` : ''}` }))} />
            </Field>
          )}
          <div className="flex items-center gap-4 sm:col-span-2">
            <Avatar size="xl" name={f.full_name} src={f.photo_url || null} />
            <div className="flex flex-wrap gap-2">
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e => { upload(e.target.files?.[0]); e.target.value = '' }} />
              <Button size="sm" variant="secondary" icon={PhotoIcon} loading={uploading} onClick={() => fileRef.current?.click()}>{t('upload_photo')}</Button>
              {f.photo_url && <Button size="sm" variant="ghost" onClick={() => set('photo_url', '')}>{t('remove_photo')}</Button>}
            </div>
          </div>
          <Field label={t('f_name')} required error={err.full_name}><Input value={f.full_name} maxLength={120} onChange={e => set('full_name', e.target.value)} dir="auto" /></Field>
          <Field label={t('f_title')}><Input value={f.job_title} maxLength={120} placeholder={t('f_title_ph')} onChange={e => set('job_title', e.target.value)} dir="auto" /></Field>
          <Field label={t('f_company')}><Input value={f.company} maxLength={120} onChange={e => set('company', e.target.value)} dir="auto" /></Field>
          <Field label={t('f_branch')}><Input value={f.branch_label} maxLength={120} onChange={e => set('branch_label', e.target.value)} dir="auto" /></Field>
          <Field label={t('f_bio')} className="sm:col-span-2"><Textarea rows={2} maxLength={600} showCount value={f.bio} onChange={e => set('bio', e.target.value)} dir="auto" /></Field>
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_contact')}</h3>
          <Field label={t('f_phone')} error={err.phone}><Input type="tel" dir="ltr" inputMode="tel" placeholder="+" value={f.phone} onChange={e => set('phone', e.target.value)} /></Field>
          <Field label={t('f_whatsapp')} hint={t('f_whatsapp_hint')} error={err.whatsapp}><Input type="tel" dir="ltr" inputMode="tel" placeholder="+" value={f.whatsapp} onChange={e => set('whatsapp', e.target.value)} /></Field>
          <Field label={t('f_email')} error={err.email}><Input type="email" dir="ltr" value={f.email} onChange={e => set('email', e.target.value)} /></Field>
          <Field label={t('f_website')} error={err.website}><Input dir="ltr" placeholder="https://" value={f.website} onChange={e => set('website', e.target.value)} /></Field>
          <Field label={t('f_address')} className="sm:col-span-2"><Input value={f.address} maxLength={300} onChange={e => set('address', e.target.value)} dir="auto" /></Field>
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_social')}</h3>
          {SOCIALS.map(k => (
            <Field key={k} label={SOCIAL_LABEL[k]} error={err.socials && f.socials[k] ? err.socials : undefined}>
              <Input dir="ltr" placeholder="@" value={f.socials[k] || ''} onChange={e => set('socials', { ...f.socials, [k]: e.target.value })} />
            </Field>
          ))}
        </section>
        <section className="grid gap-4 sm:grid-cols-2">
          <h3 className="eyebrow sm:col-span-2">{t('section_page')}</h3>
          <Field label={t('f_slug')} error={err.slug}>
            <Input dir="ltr" className="font-mono" value={f.slug} placeholder="sara-sales" maxLength={60} startAdornment={<span className="text-xs text-muted">/card/</span>}
              onChange={e => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
          </Field>
          <Field label={t('f_color')} error={err.theme_color}>
            <div className="flex items-center gap-2">
              <input type="color" aria-label={t('f_color')} value={f.theme_color} onChange={e => set('theme_color', e.target.value)} className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-surface" />
              <Input dir="ltr" className="font-mono" value={f.theme_color} maxLength={7} onChange={e => set('theme_color', e.target.value)} />
            </div>
          </Field>
          <Switch className="sm:col-span-2" checked={f.is_active} onChange={v => set('is_active', v)} label={t('f_active')} />
        </section>
      </div>
    </Modal>
  )
}

function QrModal({ card, onClose }: { card: CardRow | null; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const download = () => {
    if (!card) return
    const { size, d } = qrSvgPath(card.url)
    const m = 4
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-m} ${-m} ${size + 2 * m} ${size + 2 * m}" width="1024" height="1024" shape-rendering="crispEdges"><rect x="${-m}" y="${-m}" width="${size + 2 * m}" height="${size + 2 * m}" fill="#fff"/><path d="${d}" fill="#04282C"/></svg>`
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    a.download = `card-${card.slug}.svg`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <Modal open={!!card} onClose={onClose} title={card ? t('qr_title', { name: card.full_name }) : ''} description={t('qr_hint')} icon={QrCodeIcon} size="sm"
      footer={<><Button variant="secondary" icon={ArrowDownTrayIcon} onClick={download}>{t('download_qr')}</Button><Button icon={ClipboardDocumentIcon} onClick={() => card && navigator.clipboard?.writeText(card.url).then(() => toast.success(tc('copied')), () => {})}>{t('copy_link')}</Button></>}>
      {card && (
        <div className="flex flex-col items-center gap-3">
          <div className="rounded-card bg-surface-2 p-4"><QrCode value={card.url} size={200} label={card.url} /></div>
          <p className="max-w-full truncate rounded-lg bg-surface-2 px-3 py-1.5 font-mono text-xs text-muted" dir="ltr">{card.url}</p>
        </div>
      )}
    </Modal>
  )
}

function CardTile({ c, canEdit, canDelete, onEdit, onQr, onDelete }: { c: CardRow; canEdit: boolean; canDelete: boolean; onEdit: () => void; onQr: () => void; onDelete: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const s = c.stats
  return (
    <Card padding="none" className="flex flex-col overflow-hidden">
      <div className="relative h-16" style={{ background: `linear-gradient(135deg, ${c.theme_color}, ${c.theme_color}99)` }} aria-hidden="true" />
      <div className="-mt-9 flex items-end gap-3 px-5">
        <span className="rounded-full bg-surface p-1"><Avatar size="xl" name={c.full_name} src={c.photo_url} /></span>
        <div className="mb-1 ms-auto flex gap-1.5">{!c.is_active && <Badge tone="neutral" size="sm">{t('inactive')}</Badge>}</div>
      </div>
      <div className="px-5 pt-2">
        <h3 className="truncate text-base font-semibold text-ink"><bdi>{c.full_name}</bdi></h3>
        <p className="truncate text-sm text-muted"><bdi>{[c.job_title, c.branch_label].filter(Boolean).join(' · ') || '—'}</bdi></p>
      </div>
      {!c.wa_code && !c.whatsapp && (
        <p className="mx-5 mt-3 rounded-lg bg-warning-bg px-3 py-2 text-xs text-warning">{t('no_number')} <a href="/dashboard/numbers" className="font-medium underline">{t('connect_number')}</a></p>
      )}
      <dl className="mt-4 grid grid-cols-4 gap-1 border-y border-line-soft bg-surface-2 px-3 py-3 text-center">
        {([['views', s?.views], ['tile_saves', s?.saves], ['tile_wa', s?.whatsapp], ['tile_leads', s?.leads_period]] as const).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="truncate text-[11px] text-muted" title={k === 'tile_leads' ? t('leads_hint') : undefined}>{t(k)}</dt>
            <dd className="text-base font-semibold tabular-nums text-ink">{fmtNumber(v ?? 0)}</dd>
          </div>
        ))}
      </dl>
      <div className="flex items-center gap-2 px-4 py-3">
        <Button size="sm" variant="secondary" icon={QrCodeIcon} onClick={onQr}>{t('share')}</Button>
        <Button size="sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={c.url} target="_blank" rel="noopener">{t('open')}</Button>
        {canEdit && (
          <Dropdown className="ms-auto" align="end" label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
            items={[{ label: tc('edit'), icon: PencilSquareIcon, onClick: onEdit }, ...(canDelete ? [{ label: tc('delete'), icon: TrashIcon, danger: true, onClick: onDelete }] : [])]} />
        )}
      </div>
    </Card>
  )
}

function CardsScreen() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const canEdit = usePermissions().can('field_team', 'edit')
  const qc = useQueryClient()
  const [days, setDays] = useState('30')
  const [editing, setEditing] = useState<CardRow | 'new' | null>(null)
  const [qr, setQr] = useState<CardRow | null>(null)
  const [deleting, setDeleting] = useState<CardRow | null>(null)
  const q = useQuery<Data>(['field-cards', days], () => axios.get('/api/field/cards', { params: { days } }).then(r => r.data), { keepPreviousData: true })
  const del = useMutation((id: string) => axios.delete(`/api/field/cards/${id}`), { onSuccess: () => { qc.invalidateQueries('field-cards'); toast.success(tc('deleted')) }, onError: e => { toast.error(errText(e)) } })
  const data = q.data
  const atLimit = !!data && data.plan.limit >= 0 && data.plan.used >= data.plan.limit
  const mine = data?.cards.some(c => c.member_id === data.me)
  const canAdd = canEdit && !!data && !atLimit && (data.can_manage ? data.people.some(p => !data.cards.some(c => c.member_id === p.id)) : !mine)
  const sum = (k: keyof Stats) => (data?.cards || []).reduce((n, c) => n + (c.stats?.[k] || 0), 0)

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
        actions={canAdd ? <Button icon={data?.can_manage ? PlusIcon : UserPlusIcon} onClick={() => setEditing('new')}>{data?.can_manage ? t('add') : t('my_card')}</Button> : null}>
        {data && <p className={cn('text-xs', atLimit ? 'text-warning' : 'text-muted')}>{atLimit ? `${tc('limit_reached')} · ` : ''}{usageText(tc, data.plan.used, data.plan.limit, n => fmtNumber(n))}</p>}
      </PageHeader>
      {q.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={5} /></Card>)}</div>
      ) : q.isError || !data ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : !data.cards.length ? (
        <Card padding="lg"><EmptyState icon={IdentificationIcon} title={t('empty_title')} description={t('empty_desc')} action={canAdd ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{data.can_manage ? t('add') : t('my_card')}</Button> : undefined} /></Card>
      ) : (
        <>
          <div className="flex justify-end">
            <Tabs variant="segmented" size="sm" idPrefix="cards-days" aria-label={tc('last_days', { n: days })} value={days} onChange={setDays}
              tabs={[{ id: '7', label: tc('days_7') }, { id: '30', label: tc('days_30') }, { id: '90', label: tc('days_90') }, { id: '365', label: tc('days_365') }]} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard icon={EyeIcon} label={t('views')} value={fmtNumber(sum('views'))} />
            <StatCard icon={UserPlusIcon} label={t('saves')} value={fmtNumber(sum('saves'))} />
            <StatCard icon={ChatBubbleLeftRightIcon} label={t('wa')} value={fmtNumber(sum('whatsapp'))} />
            <StatCard icon={UsersIcon} label={t('leads')} value={fmtNumber(sum('leads_period'))} sub={t('leads_hint')} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.cards.map(c => (
              <CardTile key={c.id} c={c} canEdit={canEdit && (data.can_manage || c.member_id === data.me)} canDelete={data.can_manage}
                onEdit={() => setEditing(c)} onQr={() => setQr(c)} onDelete={() => setDeleting(c)} />
            ))}
          </div>
          <p className="flex items-start gap-2 text-xs text-muted"><InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('wallet_note')}</p>
        </>
      )}
      {data && <CardModal open={!!editing} onClose={() => setEditing(null)} card={editing === 'new' ? null : editing} data={data} onSaved={() => { setEditing(null); qc.invalidateQueries('field-cards') }} />}
      <QrModal card={qr} onClose={() => setQr(null)} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} destructive title={tc('delete')} description={deleting ? t('delete_confirm', { name: deleting.full_name }) : ''}
        confirmLabel={tc('delete')} onConfirm={() => { if (deleting) del.mutate(deleting.id); setDeleting(null) }} />
    </div>
  )
}

export default function CardsPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('page_title')}>
      <FieldGate feature="cards">{() => <CardsScreen />}</FieldGate>
    </DashboardLayout>
  )
}
