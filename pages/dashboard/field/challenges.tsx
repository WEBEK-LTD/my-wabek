// Field team → Team challenges and rewards (roadmap #121).
import { symbolOrder } from '@/lib/symbol-order'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BanknotesIcon, BoltIcon, CheckBadgeIcon, CheckIcon, ClipboardDocumentCheckIcon, FaceSmileIcon, FlagIcon, GiftIcon, MapPinIcon, PlusIcon, StopCircleIcon, TrashIcon,
  TrophyIcon, TrashIcon as RemoveIcon, UserGroupIcon, XMarkIcon, BriefcaseIcon, StarIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Skeleton, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { FieldGate, useFieldErrorText, type Person } from '@/components/field-team/FieldGate'
import { CurrencyField } from '@/components/CurrencyField'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/field-team/challenges'
import common from '@/locales/dashboard/field-team/common'

type Metric = 'deals_won' | 'revenue' | 'response_time' | 'csat' | 'visits' | 'tasks_done'
const METRICS: Metric[] = ['deals_won', 'revenue', 'response_time', 'csat', 'visits', 'tasks_done']
const METRIC_ICON: Record<Metric, React.ElementType> = { deals_won: BriefcaseIcon, revenue: BanknotesIcon, response_time: BoltIcon, csat: FaceSmileIcon, visits: MapPinIcon, tasks_done: ClipboardDocumentCheckIcon }
type Phase = 'upcoming' | 'live' | 'ended'
interface Team { name: string; members: string[] }
interface Prize { rank: number; text: string }
interface Challenge {
  id: string; name: string; description: string | null; metric: Metric; mode: 'individual' | 'team'; starts_at: string; ends_at: string; target: number | null; currency: string | null
  participants: string[]; teams: Team[]; prizes: Prize[]; status: 'active' | 'ended' | 'cancelled' | 'draft'; notify: boolean; phase: Phase
}
interface Reward { id: string; challenge_id?: string; member_id: string | null; team_name: string | null; rank: number; score: number | null; prize: string; status: 'pending' | 'approved' | 'rejected' }
interface Badge { member_id: string; badge: 'champion' | 'podium' | 'target_hit' | 'team_winner'; challenge_id: string }
interface ListData { challenges: Challenge[]; people: Person[]; badges: Badge[]; rewards: Reward[]; me: string; is_manager: boolean; plan: { limit: number; active: number } }
interface Row { key: string; member_id: string | null; team: string | null; members: string[]; score: number | null; samples: number; qualified: boolean; rank: number | null; target_hit: boolean; progress: number | null; name: string; avatar_url: string | null }
interface Detail { challenge: Challenge; leaderboard: { phase: Phase; rows: Row[]; computed_at: string; me: string | null }; rewards: Reward[]; people: Person[]; is_manager: boolean }
const BADGE_ICON = { champion: TrophyIcon, podium: StarIcon, target_hit: FlagIcon, team_winner: UserGroupIcon }
const MEDAL = ['#F5C26B', '#C0C7CF', '#D49A6A']

const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)

function useScore() {
  const { t, fmtNumber, locale } = useT(messages)
  return (metric: Metric, v: number | null, currency?: string | null) => {
    if (v === null) return '—'
    if (metric === 'revenue') { try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 0 }).format(v)) } catch { return fmtNumber(v) } }
    if (metric === 'response_time') return t('unit_minutes', { v: fmtNumber(Math.round(v * 10) / 10) })
    if (metric === 'csat') return t('unit_score', { v: fmtNumber(Math.round(v * 100) / 100) })
    return fmtNumber(v)
  }
}

function ChallengeModal({ open, onClose, people, onSaved }: { open: boolean; onClose: () => void; people: Person[]; onSaved: (id: string) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const init = () => {
    const s = new Date(); s.setMinutes(0, 0, 0); s.setHours(s.getHours() + 1)
    const e = new Date(s.getTime() + 7 * 86400_000)
    return { name: '', description: '', metric: 'deals_won' as Metric, mode: 'individual' as 'individual' | 'team', starts: localInput(s), ends: localInput(e), target: '', currency: 'USD', participants: [] as string[], teams: [{ name: '', members: [] }, { name: '', members: [] }] as Team[], prizes: ['', '', ''], notify: true }
  }
  const [f, setF] = useState(init)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null)
  useEffect(() => { if (open) { setF(init()); setErr(null) } }, [open])
  const save = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await axios.post('/api/field/challenges', {
        name: f.name, description: f.description, metric: f.metric, mode: f.mode, starts_at: new Date(f.starts).toISOString(), ends_at: new Date(f.ends).toISOString(),
        target: f.target === '' ? null : Number(f.target), currency: f.metric === 'revenue' ? f.currency : null, participants: f.participants,
        teams: f.mode === 'team' ? f.teams.map((tm, i) => ({ name: tm.name.trim() || t('team_name', { n: i + 1 }), members: tm.members })) : [],
        prizes: f.prizes.map((text, i) => ({ rank: i + 1, text })).filter(p => p.text.trim()), notify: f.notify,
      })
      onSaved(r.data.challenge.id)
    } catch (e) {
      const d = (e as { response?: { data?: { code?: string; field?: string } } })?.response?.data
      const text = d?.code && `err_${d.code}` in messages.en ? t(`err_${d.code}` as 'err_invalid_dates') : errText(e)
      setErr({ field: d?.field, text })
      toast.error(text)
    } finally { setBusy(false) }
  }
  const inTeam = (id: string) => f.teams.findIndex(tm => tm.members.includes(id))
  const setTeam = (i: number, tm: Team) => setF(p => ({ ...p, teams: p.teams.map((x, j) => (j === i ? tm : x)) }))
  return (
    <Modal open={open} onClose={onClose} title={t('new')} icon={TrophyIcon} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={save} loading={busy} disabled={!f.name.trim() || !f.starts || !f.ends}>{tc('create')}</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_name')} required><Input value={f.name} maxLength={120} placeholder={t('f_name_ph')} onChange={e => setF({ ...f, name: e.target.value })} autoFocus /></Field>
          <Field label={t('f_mode')}>
            <Tabs variant="segmented" size="sm" fullWidth idPrefix="ch-mode" aria-label={t('f_mode')} value={f.mode} onChange={v => setF({ ...f, mode: v as 'individual' | 'team' })}
              tabs={[{ id: 'individual', label: t('mode_individual') }, { id: 'team', label: t('mode_team') }]} />
          </Field>
          <Field label={t('f_desc')} className="sm:col-span-2"><Textarea rows={2} maxLength={1000} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-ink">{t('f_metric')}</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label={t('f_metric')}>
            {METRICS.map(m => {
              const Icon = METRIC_ICON[m]
              return (
                <button key={m} type="button" role="radio" aria-checked={f.metric === m} onClick={() => setF({ ...f, metric: m })}
                  className={cn('flex items-start gap-3 rounded-xl border p-3 text-start transition', f.metric === m ? 'border-brand bg-chip/50' : 'border-line hover:bg-surface-2')}>
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
                  <span><span className="block text-sm font-medium text-ink">{t(`metric_${m}`)}</span><span className="block text-xs text-muted">{t(`metric_${m}_desc`)}</span></span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label={t('f_start')} required><Input type="datetime-local" value={f.starts} onChange={e => setF({ ...f, starts: e.target.value })} /></Field>
          <Field label={t('f_end')} required error={err?.field === 'ends_at' ? err.text : undefined}><Input type="datetime-local" value={f.ends} onChange={e => setF({ ...f, ends: e.target.value })} /></Field>
          <Field label={t('f_target')} hint={t('f_target_hint')}><Input type="number" inputMode="decimal" min={0} value={f.target} onChange={e => setF({ ...f, target: e.target.value })} /></Field>
          {f.metric === 'revenue' && <CurrencyField label={t('f_currency')} value={f.currency} onChange={currency => setF({ ...f, currency })} />}
        </div>
        {f.mode === 'individual' ? (
          <div>
            <p className="text-sm font-medium text-ink">{t('f_participants')}</p>
            <p className="mb-2 text-xs text-muted">{t('f_participants_hint')}</p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {people.map(p => (
                <label key={p.id} className="flex items-center gap-2 rounded-lg border border-line-soft px-3 py-2">
                  <Checkbox checked={f.participants.includes(p.id)} onChange={e => setF({ ...f, participants: e.target.checked ? [...f.participants, p.id] : f.participants.filter(x => x !== p.id) })} aria-label={p.name} />
                  <Avatar size="xs" name={p.name} src={p.avatar_url} /><span className="truncate text-sm" dir="auto">{p.name}</span>
                </label>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm font-medium text-ink">{t('f_teams')}</p>
            {err?.field === 'teams' && <p role="alert" className="text-sm text-danger">{err.text}</p>}
            <div className="grid gap-3 lg:grid-cols-2">
              {f.teams.map((tm, i) => (
                <div key={i} className="rounded-card border border-line p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <Input size="sm" value={tm.name} maxLength={60} placeholder={t('team_name', { n: i + 1 })} onChange={e => setTeam(i, { ...tm, name: e.target.value })} aria-label={t('team_name', { n: i + 1 })} />
                    {f.teams.length > 2 && <Button size="icon" variant="ghost" icon={RemoveIcon} aria-label={tc('delete')} onClick={() => setF(p => ({ ...p, teams: p.teams.filter((_, j) => j !== i) }))} />}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {people.map(p => {
                      const other = inTeam(p.id)
                      return (
                        <label key={p.id} className={cn('flex items-center gap-2 text-sm', other >= 0 && other !== i && 'opacity-40')}>
                          <Checkbox disabled={other >= 0 && other !== i} checked={tm.members.includes(p.id)} aria-label={p.name}
                            onChange={e => setTeam(i, { ...tm, members: e.target.checked ? [...tm.members, p.id] : tm.members.filter(x => x !== p.id) })} />
                          <span className="truncate" dir="auto">{p.name}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
            {f.teams.length < 8 && <Button size="sm" variant="ghost" icon={PlusIcon} className="self-start" onClick={() => setF(p => ({ ...p, teams: [...p.teams, { name: '', members: [] }] }))}>{t('add_team')}</Button>}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          {f.prizes.map((p, i) => (
            <Field key={i} label={t('f_prize_rank', { n: i + 1 })}><Input value={p} maxLength={200} onChange={e => setF({ ...f, prizes: f.prizes.map((x, j) => (j === i ? e.target.value : x)) })} dir="auto" /></Field>
          ))}
        </div>
        <Switch checked={f.notify} onChange={v => setF({ ...f, notify: v })} label={t('f_notify')} />
      </div>
    </Modal>
  )
}

function DetailModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, fmtDateTime, fmtRelative, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const score = useScore()
  const qc = useQueryClient()
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | null>(null)
  const q = useQuery<Detail>(['field-challenge', id], () => axios.get(`/api/field/challenges/${id}`).then(r => r.data), { enabled: !!id, refetchInterval: 30_000 })
  const decide = useMutation((p: { reward_id: string; approve: boolean }) => axios.post('/api/field/challenges/rewards', p), {
    onSuccess: () => { toast.success(t('decided')); qc.invalidateQueries(['field-challenge', id]); qc.invalidateQueries('field-challenges') },
    onError: e => { const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code; toast.error(code === 'already_decided' ? t('err_already_decided') : errText(e)) },
  })
  const act = useMutation((kind: 'cancel' | 'delete') => (kind === 'delete' ? axios.delete(`/api/field/challenges/${id}`) : axios.patch(`/api/field/challenges/${id}`, { status: 'cancelled' })), {
    onSuccess: (_, kind) => { qc.invalidateQueries('field-challenges'); if (kind === 'delete') onClose(); else qc.invalidateQueries(['field-challenge', id]) },
    onError: e => { toast.error(errText(e)) },
  })
  const d = q.data
  const c = d?.challenge
  const gone = (q.error as { response?: { status?: number } } | null)?.response?.status === 404
  const rows = d?.leaderboard.rows || []
  const top = rows.filter(r => r.rank !== null && r.rank <= 3 && r.samples > 0).slice(0, 3)
  return (
    <Modal open={!!id} onClose={onClose} size="xl" icon={TrophyIcon} title={gone ? t('title') : c?.name || ''}
      description={c ? `${t(`metric_${c.metric}`)} · ${t('period', { from: fmtDateTime(c.starts_at), to: fmtDateTime(c.ends_at) })}` : undefined}
      footer={<>
        {d?.is_manager && c?.status === 'active' && <Button variant="ghost" icon={StopCircleIcon} className="me-auto text-danger" onClick={() => setConfirm('cancel')}>{t('cancel_challenge')}</Button>}
        {d?.is_manager && c?.status !== 'active' && <Button variant="ghost" icon={TrashIcon} className="me-auto text-danger" onClick={() => setConfirm('delete')}>{tc('delete')}</Button>}
        <Button variant="secondary" onClick={onClose}>{tc('close')}</Button>
      </>}>
      {q.isLoading ? <Skeleton lines={8} /> : gone ? <EmptyState icon={TrophyIcon} title={t('gone_title')} description={t('gone_desc')} /> : q.isError || !d || !c ? <LoadError onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-6">
          {c.description && <p className="text-sm text-body" dir="auto">{c.description}</p>}
          {top.length > 0 && (
            <div className="grid grid-cols-3 items-end gap-3">
              {[1, 0, 2].map(i => top[i] ? (
                <div key={i} className={cn('flex flex-col items-center gap-2 rounded-card border border-line bg-surface-2 p-3 text-center', i === 0 ? 'pb-6' : 'pb-3')}>
                  <span className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-[#04282C]" style={{ background: MEDAL[(top[i].rank || 1) - 1] || MEDAL[2] }}>{fmtNumber(top[i].rank)}</span>
                  {top[i].member_id ? <Avatar size={i === 0 ? 'xl' : 'lg'} name={top[i].name} src={top[i].avatar_url} /> : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-chip"><UserGroupIcon className="h-6 w-6 text-brand-ink" aria-hidden="true" /></span>}
                  <p className="w-full truncate text-sm font-semibold text-ink" dir="auto">{top[i].name}</p>
                  <p className="text-xs font-medium text-muted">{score(c.metric, top[i].score, c.currency)}</p>
                </div>
              ) : <div key={i} />)}
            </div>
          )}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t('leaderboard')}</h3>
              <span className="text-xs text-muted">{t('updated', { when: fmtRelative(d.leaderboard.computed_at) })}</span>
            </div>
            <ol className="divide-y divide-line-soft rounded-card border border-line">
              {rows.map(r => {
                const mine = r.member_id === d.leaderboard.me || (r.team && r.members.includes(d.leaderboard.me || ''))
                return (
                  <li key={r.key} className={cn('flex items-center gap-3 px-3 py-2.5', mine && 'bg-chip/40')}>
                    <span className="w-7 shrink-0 text-center text-sm font-bold tabular-nums text-muted">{r.rank === null ? '–' : fmtNumber(r.rank)}</span>
                    {r.member_id ? <Avatar size="sm" name={r.name} src={r.avatar_url} /> : <UserGroupIcon className="h-6 w-6 shrink-0 text-muted" aria-hidden="true" />}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink" dir="auto">{r.name}{mine && r.member_id ? ` · ${t('you')}` : ''}</p>
                      {c.target !== null && r.progress !== null && <ProgressBar value={Math.round(r.progress * 100)} max={100} size="sm" className="mt-1" />}
                      {!r.qualified && <p className="text-xs text-muted">{t('not_ranked')}</p>}
                    </div>
                    {r.target_hit && <CheckBadgeIcon className="h-5 w-5 shrink-0 text-success" aria-label={t('target_hit')} />}
                    <div className="shrink-0 text-end">
                      <p className="text-sm font-semibold tabular-nums text-ink">{score(c.metric, r.score, c.currency)}</p>
                      {(c.metric === 'csat' || c.metric === 'response_time') && <p className="text-[11px] text-muted">{t('samples', { n: fmtNumber(r.samples) })}</p>}
                    </div>
                  </li>
                )
              })}
            </ol>
            {c.target !== null && <p className="mt-2 text-xs text-muted">{t('target', { value: score(c.metric, c.target, c.currency) })}</p>}
          </div>
          {c.prizes.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('prizes')}</h3>
              <ul className="flex flex-wrap gap-2">{c.prizes.map(p => <li key={p.rank}><Badge tone="warning" icon={GiftIcon}>#{fmtNumber(p.rank)} · {p.text}</Badge></li>)}</ul>
            </div>
          )}
          {d.rewards.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-semibold text-ink">{t('tab_rewards')}</h3>
              <ul className="divide-y divide-line-soft rounded-card border border-line">
                {d.rewards.map(r => (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <span className="text-sm font-bold text-muted">#{fmtNumber(r.rank)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{r.team_name || d.people.find(p => p.id === r.member_id)?.name || '—'} · {r.prize}</span>
                    {r.status === 'pending' && d.is_manager ? (
                      <div className="flex gap-2">
                        <Button size="xs" icon={CheckIcon} loading={decide.isLoading} onClick={() => decide.mutate({ reward_id: r.id, approve: true })}>{t('approve')}</Button>
                        <Button size="xs" variant="secondary" icon={XMarkIcon} onClick={() => decide.mutate({ reward_id: r.id, approve: false })}>{t('reject')}</Button>
                      </div>
                    ) : <Badge size="sm" tone={r.status === 'approved' ? 'success' : r.status === 'rejected' ? 'danger' : 'warning'}>{t(r.status === 'pending' ? 'pending' : r.status)}</Badge>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} destructive title={confirm === 'delete' ? tc('delete') : t('cancel_challenge')}
        description={c ? (confirm === 'delete' ? t('delete_confirm', { name: c.name }) : t('cancel_confirm', { name: c.name })) : ''}
        confirmLabel={confirm === 'delete' ? tc('delete') : t('cancel_challenge')} onConfirm={() => { if (confirm) act.mutate(confirm); setConfirm(null) }} />
    </Modal>
  )
}

function ChallengesScreen() {
  const { t, fmtNumber, fmtRelative, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const qc = useQueryClient()
  const [creating, setCreating] = useState(false)
  const q = useQuery<ListData>('field-challenges', () => axios.get('/api/field/challenges').then(r => r.data), { refetchInterval: 60_000 })
  const tab = (['live', 'upcoming', 'ended', 'rewards'] as const).find(x => x === router.query.tab) || 'live'
  const openId = typeof router.query.id === 'string' ? router.query.id : null
  const setQuery = (patch: Record<string, string | undefined>) => {
    const next = { ...router.query, ...patch }
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
    router.replace({ query: next }, undefined, { shallow: true })
  }
  const data = q.data
  const lists = useMemo(() => {
    const all = data?.challenges || []
    return { live: all.filter(c => c.phase === 'live'), upcoming: all.filter(c => c.phase === 'upcoming'), ended: all.filter(c => c.phase === 'ended') }
  }, [data])
  const pending = (data?.rewards || []).filter(r => r.status === 'pending').length
  const myBadges = (data?.badges || []).filter(b => b.member_id === data?.me)
  const atLimit = !!data && data.plan.limit >= 0 && data.plan.active >= data.plan.limit
  const people = data?.people || []
  const nameOf = (r: Reward) => r.team_name || people.find(p => p.id === r.member_id)?.name || '—'

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
        actions={data?.is_manager ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setCreating(true)}>{t('new')}</Button> : null}>
        <Tabs idPrefix="ch-tabs" aria-label={t('title')} value={tab} onChange={id => setQuery({ tab: id })}
          tabs={[
            { id: 'live', label: t('tab_live'), count: lists.live.length || undefined }, { id: 'upcoming', label: t('tab_upcoming'), count: lists.upcoming.length || undefined },
            { id: 'ended', label: t('tab_ended') }, { id: 'rewards', label: t('tab_rewards'), count: pending || undefined },
          ]} />
      </PageHeader>
      {q.isLoading ? <div className="grid gap-4 md:grid-cols-2">{[0, 1].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div> : q.isError || !data ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : (
        <>
          {myBadges.length > 0 && (
            <Card className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-semibold text-ink">{t('my_badges')}</span>
              {(['champion', 'podium', 'target_hit', 'team_winner'] as const).map(b => {
                const n = myBadges.filter(x => x.badge === b).length
                const Icon = BADGE_ICON[b]
                return n ? <Badge key={b} tone="brand" icon={Icon}>{t(`badge_${b}`)} × {fmtNumber(n)}</Badge> : null
              })}
            </Card>
          )}
          {tab === 'rewards' ? (
            !data.rewards.length ? <Card padding="lg"><EmptyState icon={GiftIcon} title={t('empty_rewards')} /></Card> : (
              <Card padding="none">
                <ul className="divide-y divide-line-soft">
                  {data.rewards.map(r => {
                    const c = data.challenges.find(x => x.id === r.challenge_id)
                    return (
                      <li key={r.id}>
                        <button type="button" onClick={() => r.challenge_id && setQuery({ id: r.challenge_id })} className="flex w-full flex-wrap items-center gap-3 px-5 py-3 text-start hover:bg-surface-2">
                          <span className="text-sm font-bold text-muted">#{fmtNumber(r.rank)}</span>
                          <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink" dir="auto">{nameOf(r)} · {r.prize}</span><span className="block truncate text-xs text-muted" dir="auto">{c?.name}</span></span>
                          <Badge size="sm" tone={r.status === 'approved' ? 'success' : r.status === 'rejected' ? 'danger' : 'warning'}>{t(r.status === 'pending' ? 'pending' : r.status)}</Badge>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </Card>
            )
          ) : !lists[tab].length ? (
            <Card padding="lg"><EmptyState icon={TrophyIcon} title={t(`empty_${tab}`)} description={data.is_manager ? t('empty_desc') : undefined}
              action={data.is_manager && tab !== 'ended' ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setCreating(true)}>{t('new')}</Button> : undefined} /></Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {lists[tab].map(c => {
                const Icon = METRIC_ICON[c.metric]
                const n = c.mode === 'team' ? c.teams.length : c.participants.length || people.length
                return (
                  <Card key={c.id} interactive className="flex cursor-pointer flex-col gap-3" onClick={() => setQuery({ id: c.id })} role="button" tabIndex={0}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setQuery({ id: c.id }) } }}>
                    <div className="flex items-start gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-gradient text-[#04282C]"><Icon className="h-6 w-6" aria-hidden="true" /></span>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-base font-semibold text-ink" dir="auto">{c.name}</h3>
                        <p className="truncate text-sm text-muted">{t(`metric_${c.metric}`)} · {t(`mode_${c.mode}`)}</p>
                      </div>
                      <Badge tone={c.status === 'cancelled' ? 'danger' : c.phase === 'live' ? 'success' : c.phase === 'upcoming' ? 'brand' : 'neutral'} dot pulse={c.phase === 'live'}>
                        {c.status === 'cancelled' ? t('cancelled') : c.phase === 'upcoming' ? t('phase_upcoming', { when: fmtRelative(c.starts_at) }) : t(`phase_${c.phase}`)}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                      <span>{c.phase === 'live' ? t('ends_in', { when: fmtRelative(c.ends_at) }) : t('period', { from: fmtDate(c.starts_at), to: fmtDate(c.ends_at) })}</span>
                      <span className="flex items-center gap-1"><UserGroupIcon className="h-3.5 w-3.5" aria-hidden="true" />{fmtNumber(n)}</span>
                    </div>
                    {c.prizes[0] && <p className="truncate text-sm text-body" dir="auto"><GiftIcon className="me-1 inline h-4 w-4 text-warning" aria-hidden="true" />{t('prize_1', { text: c.prizes[0].text })}</p>}
                  </Card>
                )
              })}
            </div>
          )}
          <ChallengeModal open={creating} onClose={() => setCreating(false)} people={people} onSaved={id => { setCreating(false); qc.invalidateQueries('field-challenges'); setQuery({ id }) }} />
        </>
      )}
      <DetailModal id={openId} onClose={() => setQuery({ id: undefined })} />
    </div>
  )
}

export default function ChallengesPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('page_title')}>
      <FieldGate feature="challenges">{() => <ChallengesScreen />}</FieldGate>
    </DashboardLayout>
  )
}
