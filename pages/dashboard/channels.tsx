import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, CheckIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, InformationCircleIcon,
  PauseIcon, PlayIcon, SignalIcon, TrashIcon, PlusIcon, CpuChipIcon, PencilSquareIcon, ArrowPathIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, PageHeader, Skeleton, Tooltip } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import UpgradeWall from '@/components/UpgradeWall'
import { LoadError } from '@/components/analytics/LoadError'
import { ViewOnlyNote, isPlanError } from '@/components/growth/shared'
import { ChannelTile } from '@/components/channels/ChannelBadge'
import { ConnectModal, MetaPickModal, channelError } from '@/components/channels/ConnectModals'
import { BotSettingsModal } from '@/components/channels/BotSettingsModal'
import botMessages from '@/locales/dashboard/channels/bots'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/channels'
import type { ExtraChannel } from '@/lib/channels/types'

interface Account {
  id: string; channel: ExtraChannel; provider: string; name: string; external_id: string
  status: 'active' | 'error' | 'disabled'; last_error: string | null; last_inbound_at: string | null; created_at: string
  config: Record<string, any>; webhook_url: string | null
}
interface Data { accounts: Account[]; usage: { used: number; max: number }; platform: { meta: boolean } }

/** Instagram and Messenger connect together through Facebook Login. */
const ADDABLE = ['meta', 'telegram', 'sms', 'email'] as const
const STATUS_TONE = { active: 'success', error: 'warning', disabled: 'neutral' } as const

export default function ChannelsPage() {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const canEdit = usePermissions().can('channels', 'edit')
  const router = useRouter()
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<Data>('channel-accounts', () => axios.get('/api/channels/accounts').then(r => r.data), { retry: false })
  const [connect, setConnect] = useState<'telegram' | 'sms' | 'email' | null>(null)
  const [editing, setEditing] = useState<Account | null>(null)
  const [metaKey, setMetaKey] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Account | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [testEmail, setTestEmail] = useState<Account | null>(null)
  const [bots, setBots] = useState<Account | null>(null)
  const { t: tb } = useT(botMessages)

  // Back from the Facebook login: ?meta=<key> (pick Pages) or ?meta_error=<code>.
  useEffect(() => {
    if (!router.isReady) return
    const { meta, meta_error } = router.query
    if (typeof meta === 'string' && /^[a-f0-9]{32}$/.test(meta)) setMetaKey(meta)
    if (typeof meta_error === 'string') {
      const k = `meta_err_${meta_error}` as keyof typeof messages.en
      toast.error(k in messages.en ? t(k) : t('err_generic'))
    }
    if (meta || meta_error) router.replace('/dashboard/channels', undefined, { shallow: true })
  }, [router.isReady]) // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { qc.invalidateQueries('channel-accounts'); qc.invalidateQueries('channels-inbox') }
  const accounts = data?.accounts || []
  const max = data?.usage.max ?? 0
  const full = max >= 0 && (data?.usage.used ?? 0) >= max

  const act = async (a: Account, fn: () => Promise<unknown>, done?: string) => {
    setBusy(a.id)
    try { await fn(); if (done) toast.success(done); refresh() } catch (e) { toast.error(channelError(e, t)) } finally { setBusy(null) }
  }
  const metaLogin = () => window.location.assign('/api/channels/meta/connect')
  const runTest = (a: Account, to?: string) => act(a, async () => {
    const { data: r } = await axios.post(`/api/channels/accounts/${a.id}`, { action: 'test', ...(to ? { to } : {}) })
    if (r.ok) toast.success(t('test_ok')); else toast.error(t('test_failed', { detail: r.detail || '—' }))
  })

  if (error && isPlanError(error)) {
    return <DashboardLayout title={t('page_title')}><UpgradeWall feature="allow_omnichannel" requiredPlan="Pro" /></DashboardLayout>
  }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={<Button variant="secondary" icon={ArrowTopRightOnSquareIcon} href="/dashboard/chat">{t('open_inbox')}</Button>}>
          {data && (
            <p className="tabular text-sm text-muted">
              {max < 0 ? t('usage_unlimited', { used: fmtNumber(data.usage.used) }) : t('usage', { used: fmtNumber(data.usage.used), max: fmtNumber(max) })}
            </p>
          )}
        </PageHeader>

        {error ? <LoadError onRetry={() => refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />

            {/* Add a channel */}
            <section aria-labelledby="add-title" className="flex flex-col gap-3">
              <h2 id="add-title" className="text-[17px] font-semibold text-ink">{t('add_title')}</h2>
              <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
                {ADDABLE.map(ch => {
                  const meta = ch === 'meta'
                  const unavailable = meta && data && !data.platform.meta
                  // A full plan still lets a connected Page be connected again (a new login).
                  const noPlace = full && !(meta && accounts.some(a => a.provider === 'meta'))
                  return (
                    <Card key={ch} padding="none" className="flex flex-col">
                      <div className="flex flex-1 flex-col gap-3 p-5">
                        <div className="flex items-center gap-3">
                          {meta ? (
                            <span className="flex -space-x-2 rtl:space-x-reverse">
                              <span className="rounded-2xl bg-surface ring-2 ring-surface"><ChannelTile channel="instagram" size="lg" /></span>
                              <span className="rounded-2xl bg-surface ring-2 ring-surface"><ChannelTile channel="messenger" size="lg" /></span>
                            </span>
                          ) : <ChannelTile channel={ch} size="lg" />}
                          <h3 className="text-base font-semibold text-ink">{t(`ch_${ch}`)}</h3>
                        </div>
                        <p className="text-[13px] leading-relaxed text-muted">{t(`d_${ch}`)}</p>
                        {unavailable && <p className="flex items-start gap-1.5 text-xs text-warning"><InformationCircleIcon className="mt-px h-4 w-4 shrink-0" aria-hidden="true" />{t('meta_unconfigured')}</p>}
                      </div>
                      <div className="border-t border-line-soft px-5 py-3">
                        {isLoading ? <Skeleton className="h-9 w-full rounded-xl" /> : (
                          <Tooltip content={noPlace ? t('limit_reached') : ''} disabled={!noPlace}>
                            <Button fullWidth size="sm" variant={meta ? 'primary' : 'secondary'} icon={PlusIcon}
                              disabled={!canEdit || noPlace || !!unavailable}
                              onClick={() => { if (meta) metaLogin(); else setConnect(ch as 'telegram') }}>
                              {meta ? t('connect_meta') : t('connect')}
                            </Button>
                          </Tooltip>
                        )}
                      </div>
                    </Card>
                  )
                })}
              </div>
            </section>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
              {/* Connected accounts */}
              <Card padding="none">
                <div className="border-b border-line-soft px-5 py-4 sm:px-6">
                  <h2 className="text-[17px] font-semibold text-ink">{t('connected_title')}</h2>
                  <p className="mt-0.5 text-[13px] text-muted">{t('connected_sub')}</p>
                </div>
                {isLoading ? (
                  <div className="flex flex-col gap-4 p-5 sm:p-6">{[0, 1].map(i => <div key={i} className="flex gap-3"><Skeleton className="h-10 w-10 rounded-xl" /><div className="flex-1"><Skeleton lines={2} /></div></div>)}</div>
                ) : accounts.length === 0 ? (
                  <EmptyState icon={SignalIcon} title={t('empty_title')} description={t('empty_desc')} className="py-12" />
                ) : (
                  <ul className="divide-y divide-line-soft">
                    {accounts.map(a => (
                      <li key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:px-6">
                        <div className="flex flex-wrap items-start gap-3">
                          <ChannelTile channel={a.channel} />
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-2">
                              <span className="truncate text-sm font-semibold text-ink" dir="auto">{a.name}</span>
                              <Badge size="sm" tone={STATUS_TONE[a.status]} dot>{t(`st_${a.status}`)}</Badge>
                            </p>
                            <p className="mt-0.5 truncate text-xs text-muted">
                              {t(`ch_${a.channel}`)}
                              {a.provider !== 'meta' && a.channel === 'sms' ? <> · {t(a.provider as 'twilio')}</> : null}
                              {a.channel === 'instagram' && a.config.page_name ? <> · <bdi>{a.config.page_name}</bdi></> : null}
                              {a.channel === 'telegram' && a.config.username ? <> · <bdi dir="ltr">@{a.config.username}</bdi></> : null}
                              {' · '}{a.last_inbound_at ? t('last_message', { when: fmtRelative(a.last_inbound_at) }) : t('no_message_yet')}
                            </p>
                            {a.status === 'error' && a.last_error && (
                              <p className="mt-1.5 flex items-start gap-1.5 text-xs text-warning"><ExclamationTriangleIcon className="mt-px h-4 w-4 shrink-0" aria-hidden="true" /><span className="break-words">{a.last_error}</span></p>
                            )}
                          </div>
                          {(
                            <div className="flex w-full flex-wrap gap-2 sm:ps-[52px] 2xl:w-auto 2xl:ps-0">
                              <Button size="xs" variant="secondary" icon={CpuChipIcon} onClick={() => setBots(a)}>{tb('open')}</Button>
                              {canEdit && <>
                              {a.provider !== 'meta' ? <Button size="xs" variant="secondary" icon={PencilSquareIcon} onClick={() => setEditing(a)}>{t('edit')}</Button>
                                : data?.platform.meta && <Button size="xs" variant={a.status === 'error' ? 'primary' : 'secondary'} icon={ArrowPathIcon} onClick={metaLogin}>{t('reconnect')}</Button>}
                              <Button size="xs" variant="secondary" icon={SignalIcon} loading={busy === a.id} onClick={() => (a.channel === 'email' ? setTestEmail(a) : runTest(a))}>{t('test')}</Button>
                              {a.status === 'disabled' ? (
                                <Button size="xs" variant="secondary" icon={PlayIcon} onClick={() => act(a, () => axios.put(`/api/channels/accounts/${a.id}`, { status: 'active' }), t('resumed'))}>{t('resume')}</Button>
                              ) : (
                                <Button size="xs" variant="ghost" icon={PauseIcon} onClick={() => act(a, () => axios.put(`/api/channels/accounts/${a.id}`, { status: 'disabled' }), t('paused'))}>{t('pause')}</Button>
                              )}
                              <Button size="xs" variant="ghost" icon={TrashIcon} className="text-danger" onClick={() => setRemoving(a)}>{t('remove')}</Button>
                              </>}
                            </div>
                          )}
                        </div>
                        {a.webhook_url && <WebhookUrl account={a} />}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              {/* Rules */}
              <Card padding="none" className="xl:sticky xl:top-20">
                <div className="border-b border-line-soft px-5 py-4"><h2 className="text-[15px] font-semibold text-ink">{t('rules_title')}</h2></div>
                <ul className="flex flex-col gap-3 p-5 text-[13px] leading-relaxed text-body">
                  {(['meta', 'telegram', 'sms', 'email'] as const).map(r => (
                    <li key={r} className="flex items-start gap-2.5">
                      <ChannelTile channel={r === 'meta' ? 'instagram' : r} className="!h-7 !w-7 !rounded-lg [&_svg]:!h-4 [&_svg]:!w-4" />
                      <span>{t(`rule_${r}`)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </>
        )}
      </div>

      <ConnectModal channel={connect} onClose={() => setConnect(null)} onSaved={() => { setConnect(null); toast.success(t('saved')); refresh() }} />
      <ConnectModal channel={null} account={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); toast.success(t('changes_saved')); refresh() }} />
      <MetaPickModal pendingKey={metaKey} onClose={() => setMetaKey(null)} onSaved={failed => {
        setMetaKey(null); refresh()
        if (!failed.length) { toast.success(t('saved')); return }
        for (const [reason, key] of [['plan_limit', 'meta_failed_plan'], ['connected_elsewhere', 'meta_failed_elsewhere'], [null, 'meta_partial']] as const) {
          const list = Array.from(new Set(failed.filter(x => x.reason === reason).map(x => x.name))).join(', ')
          if (list) toast.error(t(key, { list }))
        }
      }} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} destructive loading={!!removing && busy === removing.id}
        title={removing ? t('remove_title', { name: removing.name }) : ''} description={t('remove_desc')} confirmLabel={t('remove')} cancelLabel={t('cancel')}
        onConfirm={async () => { if (removing) { await act(removing, () => axios.delete(`/api/channels/accounts/${removing.id}`), t('removed')); setRemoving(null) } }} />
      <BotSettingsModal account={bots} canEdit={canEdit} onClose={() => setBots(null)} />
      <TestEmailModal account={testEmail} onClose={() => setTestEmail(null)} onSend={to => { const a = testEmail!; setTestEmail(null); runTest(a, to) }} />
    </DashboardLayout>
  )
}

function WebhookUrl({ account }: { account: Account }) {
  const { t } = useT(messages)
  const [copied, setCopied] = useState(false)
  const provider = account.channel === 'email' ? String(account.config.inbound_provider || 'mailgun') : account.provider
  const hint = `webhook_hint_${provider}` as keyof typeof messages.en
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-line-soft bg-surface-2 p-3 sm:ms-[52px]">
      <span className="text-xs font-medium text-ink">{t('webhook_url')}</span>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-surface px-2.5 py-1.5 text-xs text-body" dir="ltr">{account.webhook_url}</code>
        <Button size="xs" variant="secondary" icon={copied ? CheckIcon : ClipboardDocumentIcon} onClick={() => {
          navigator.clipboard?.writeText(account.webhook_url || '').then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})
        }}>{copied ? t('copied') : t('copy')}</Button>
      </div>
      {hint in messages.en && <p className={cn('text-xs leading-relaxed text-muted')}>{t(hint)}</p>}
    </div>
  )
}

function TestEmailModal({ account, onClose, onSend }: { account: Account | null; onClose: () => void; onSend: (to: string) => void }) {
  const { t } = useT(messages)
  const [to, setTo] = useState('')
  return (
    <Modal open={!!account} onClose={onClose} size="sm" title={t('test')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button disabled={!/^\S+@\S+\.\S+$/.test(to)} onClick={() => onSend(to.trim())}>{t('send_test')}</Button></>}>
      <label className="flex flex-col gap-1.5 text-sm text-ink">{t('test_email_to')}
        <Input type="email" dir="ltr" value={to} onChange={e => setTo(e.target.value)} placeholder="you@example.com" />
      </label>
    </Modal>
  )
}
