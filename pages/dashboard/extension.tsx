// Settings → Chrome extension (#112): pair / sign out browsers, install steps.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ClipboardDocumentIcon, ComputerDesktopIcon, EyeSlashIcon, KeyIcon, LinkIcon, PuzzlePieceIcon, ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, PageHeader, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { NotReadyGate, UpgradeGate } from '@/components/portal/Gate'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/extension-portal/extension'
import common from '@/locales/dashboard/extension-portal/common'
import { Notice } from '@/components/settings/Shared'

interface Session {
  id: string; label: string | null; actor_name: string | null; mine: boolean; created_at: string; last_used_at: string | null; expires_at: string; token_hint: string | null
}
interface PairingData { access: { allowed: boolean; maxDevices: number }; migrated: boolean; manage_all: boolean; client_workspace?: boolean; sessions: Session[] }

function useCountdown(until: string | null) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!until) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [until])
  return until ? Math.max(0, Math.floor((Date.parse(until) - now) / 1000)) : 0
}

function PairCard({ data }: { data: PairingData }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [label, setLabel] = useState('')
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null)
  const left = useCountdown(code?.expires_at || null)
  const used = data.sessions.length
  const limit = data.access.maxDevices
  const full = limit >= 0 && used >= limit && data.manage_all
  const create = useMutation(() => axios.post('/api/extension/pairing', { label: label.trim() || undefined }).then(r => r.data as { code: string; expires_at: string }), {
    onSuccess: d => { setCode(d); qc.invalidateQueries('extension-pairing') },
    onError: (e: unknown) => {
      const code = (e as { response?: { data?: { code?: string } } }).response?.data?.code
      toast.error(code === 'device_limit' ? t('device_limit', { n: limit }) : apiError(e, t('load_failed')))
    },
  })
  const mmss = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={KeyIcon} title={t('pair_title')}
        action={<Badge tone={full ? 'warning' : 'neutral'} size="sm">{limit < 0 ? t('plan_devices_unlimited', { used }) : t('plan_devices', { used, limit })}</Badge>} />
      <div className="flex flex-col gap-4 px-5 pb-6 pt-3 sm:px-6">
        <p className="text-sm leading-relaxed text-muted">{t('pair_desc')}</p>
        {code && left > 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-line-soft bg-surface-2 px-4 py-6 text-center">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t('code_label')}</span>
            <span dir="ltr" className="select-all font-mono text-4xl font-bold tracking-[0.18em] text-ink sm:text-5xl" aria-live="polite">{code.code}</span>
            <span className="text-sm text-muted" aria-live="off">{t('code_expires', { time: mmss })}</span>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="secondary" size="sm" icon={ClipboardDocumentIcon} onClick={() => navigator.clipboard?.writeText(code.code).then(() => toast.success(tc('copied')))}>{tc('copy')}</Button>
              <Button variant="ghost" size="sm" onClick={() => create.mutate()} loading={create.isLoading}>{t('pair_again')}</Button>
            </div>
          </div>
        ) : (
          <>
            {code && left === 0 && <p role="status" className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('code_expired')}</p>}
            {full && <p role="status" className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('device_limit', { n: limit })}</p>}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <Field label={t('device_label')} className="flex-1">
                <Input value={label} maxLength={80} placeholder={t('device_ph')} onChange={e => setLabel(e.target.value)} dir="auto" />
              </Field>
              <Button icon={LinkIcon} onClick={() => create.mutate()} loading={create.isLoading} disabled={full}>{t('pair_button')}</Button>
            </div>
          </>
        )}
      </div>
    </Card>
  )
}

function InstallCard() {
  const { t } = useT(messages)
  const steps = [t('step_download'), t('step_dev'), t('step_load'), t('step_open'), t('step_code')]
  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={PuzzlePieceIcon} title={t('install_title')} />
      <div className="flex flex-col gap-4 px-5 pb-6 pt-3 sm:px-6">
        <p className="text-sm leading-relaxed text-muted">{t('install_desc')}</p>
        <ol className="flex flex-col gap-3">
          {steps.map((s, i) => (
            <li key={i} className="flex items-start gap-3 text-sm text-body">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-bold text-brand-ink">{i + 1}</span>
              <span className="pt-0.5">{s}</span>
            </li>
          ))}
        </ol>
        <div>
          <Button href="/downloads/wabek-chrome-extension.zip" external variant="secondary" icon={ArrowDownTrayIcon} download>{t('download')}</Button>
        </div>
      </div>
    </Card>
  )
}

function DevicesCard({ data }: { data: PairingData }) {
  const { t, fmtRelative, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [revoke, setRevoke] = useState<Session | null>(null)
  const del = useMutation((id: string) => axios.delete(`/api/extension/sessions/${id}`), {
    onSuccess: () => { qc.invalidateQueries('extension-pairing'); toast.success(t('revoked')); setRevoke(null) },
    onError: (e: unknown) => void toast.error(apiError(e, tc('save_failed'))),
  })
  const when = (iso: string | null) => (iso ? fmtRelative(iso) : tc('never'))
  const day = (iso: string) => fmtDate(iso)
  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={ComputerDesktopIcon} title={t('devices_title')} />
      <p className="px-5 pt-3 text-sm leading-relaxed text-muted sm:px-6">{data.manage_all ? t('devices_desc_all') : t('devices_desc_mine')}</p>
      {data.sessions.length === 0 ? (
        <EmptyState size="sm" icon={ComputerDesktopIcon} title={t('devices_empty')} description={t('devices_empty_desc')} />
      ) : (
        <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
          {data.sessions.map(s => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-4 sm:px-6">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><ComputerDesktopIcon className="h-5 w-5" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-ink" dir="auto">{s.label || '—'}</p>
                <p className="text-xs text-muted">
                  {t('last_used', { when: when(s.last_used_at) })} · {t('paired_on', { when: day(s.created_at) })}
                  {data.manage_all && <> · {s.mine ? t('you') : t('by', { name: s.actor_name || '—' })}</>}
                </p>
              </div>
              <Button variant="danger-soft" size="sm" onClick={() => setRevoke(s)}>{t('sign_out')}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className="h-2" />
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} onConfirm={() => { if (revoke) del.mutate(revoke.id) }} destructive loading={del.isLoading}
        title={t('revoke_title')} description={t('revoke_desc', { name: revoke?.label || '—' })} confirmLabel={t('sign_out')} />
    </Card>
  )
}

function PrivacyCard() {
  const { t } = useT(messages)
  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={ShieldCheckIcon} title={t('privacy_title')} />
      <ul className="flex flex-col gap-3 px-5 pb-6 pt-4 sm:px-6">
        {[t('privacy_1'), t('privacy_2'), t('privacy_3'), t('privacy_4')].map((s, i) => (
          <li key={i} className="flex items-start gap-3 text-sm text-body">
            {i === 1 ? <EyeSlashIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" /> : <ShieldCheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />}
            <span>{s}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

export default function ExtensionPage() {
  const { t } = useT(messages)
  const q = useQuery<PairingData>('extension-pairing', () => axios.get('/api/extension/pairing').then(r => r.data), { retry: 1 })
  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
        {q.isLoading ? (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]" aria-busy="true">
            <div className="flex flex-col gap-6"><Card><Skeleton lines={4} /></Card><Card><Skeleton lines={5} /></Card></div>
            <Card><Skeleton lines={6} /></Card>
          </div>
        ) : q.isError || !q.data ? (
          <Card><LoadError onRetry={() => q.refetch()} /></Card>
        ) : !q.data.access.allowed ? (
          <UpgradeGate feature="extension" />
        ) : !q.data.migrated ? (
          <NotReadyGate />
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-6">
              {q.data.client_workspace ? <Notice tone="info" title={t('workspace_title')}>{t('workspace_desc')}</Notice> : <PairCard data={q.data} />}
              <DevicesCard data={q.data} />
            </div>
            <div className="flex min-w-0 flex-col gap-6">
              <InstallCard />
              <PrivacyCard />
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
