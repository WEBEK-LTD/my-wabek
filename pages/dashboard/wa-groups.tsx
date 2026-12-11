// WhatsApp groups & Channels (CRM channels, #109): group inbox, groups,
// paced sends to several groups, consented member export, Channels posting.
import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery, useQueryClient } from 'react-query'
import {
  ArrowPathIcon, ChatBubbleLeftRightIcon, ExclamationTriangleIcon, InboxIcon, MegaphoneIcon, PaperAirplaneIcon, QrCodeIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import UpgradeWall from '@/components/UpgradeWall'
import { LoadError } from '@/components/analytics/LoadError'
import { ViewOnlyNote } from '@/components/growth/shared'
import { Button, EmptyState, PageHeader, Select, StatCard, Tabs } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { GroupInbox } from '@/components/wa-groups/GroupInbox'
import { GroupsTable } from '@/components/wa-groups/GroupsTable'
import { SendModal } from '@/components/wa-groups/SendModal'
import { ExportModal } from '@/components/wa-groups/ExportModal'
import { SendsList } from '@/components/wa-groups/SendsList'
import { ChannelsPanel } from '@/components/wa-groups/ChannelsPanel'
import { groupsError, isPlanError, type Group, type Overview } from '@/components/wa-groups/shared'

type Tab = 'inbox' | 'groups' | 'sends' | 'channels'

export default function WaGroupsPage() {
  const { t, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const canEdit = usePermissions().can('channels', 'edit')
  const [instanceId, setInstanceId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('inbox')
  const [sendFor, setSendFor] = useState<string[] | null>(null)
  const [exportGroup, setExportGroup] = useState<Group | null>(null)
  const [syncing, setSyncing] = useState(false)

  const { data, isLoading, error, refetch } = useQuery<Overview>(['wa-groups', instanceId],
    () => axios.get('/api/wa-groups', { params: instanceId ? { instance_id: instanceId } : {} }).then(r => r.data),
    { refetchInterval: 15000, keepPreviousData: true })
  useEffect(() => { if (data?.instance_id && !instanceId) setInstanceId(data.instance_id) }, [data?.instance_id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (data && !data.features.groups && data.features.channels) setTab('channels') }, [data?.features.groups, data?.features.channels]) // eslint-disable-line react-hooks/exhaustive-deps

  const inst = data?.instances.find(i => i.id === data.instance_id) || null
  const connected = inst?.status === 'connected' && !!data?.server_configured
  const groups = data?.groups || []
  const remaining = Math.max(0, (data?.stats.daily_cap || 0) - (data?.stats.used_today || 0))

  const sync = async () => {
    if (!inst) return
    setSyncing(true)
    try { const r = await axios.post('/api/wa-groups/sync', { instance_id: inst.id }); toast.success(t('synced', { n: fmtNumber(r.data.synced) })); refetch() }
    catch (e) { toast.error(groupsError(e)) } finally { setSyncing(false) }
  }
  const toggleInbox = async (g: Group, on: boolean) => {
    try { await axios.patch(`/api/wa-groups/${g.id}`, { inbox_enabled: on }); refetch() } catch (e) { toast.error(groupsError(e)) }
  }

  const header = (
    <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
      actions={data && inst && data.features.groups ? (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {data.instances.length > 1 && (
            <Select size="sm" aria-label={t('number')} value={inst.id} className="min-w-[180px] flex-1 sm:flex-none"
              onChange={e => { setInstanceId(e.target.value); setTab(tab === 'channels' ? 'channels' : 'inbox') }}
              options={data.instances.map(i => ({ value: i.id, label: i.display_name ? `${i.display_name} · +${i.phone_number || ''}` : `+${i.phone_number || i.id.slice(0, 8)}` }))} />
          )}
          {canEdit && <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={syncing} disabled={!connected} onClick={sync}>{t('sync')}</Button>}
          {canEdit && <Button size="sm" icon={PaperAirplaneIcon} disabled={!connected || !groups.length} onClick={() => setSendFor([])} className="rtl:[&_svg]:-scale-x-100">{t('send_to_groups')}</Button>}
        </div>
      ) : undefined} />
  )

  let body: React.ReactNode
  if (error && isPlanError(error)) body = <UpgradeWall feature="allow_wa_groups" requiredPlan="Starter" />
  else if (error && !data) body = <LoadError description={groupsError(error, t('load_failed'))} onRetry={() => refetch()} />
  else if (!isLoading && data && data.instances.length === 0) {
    body = <EmptyState variant="card" icon={QrCodeIcon} title={t('no_numbers_title')} description={t('no_numbers_desc')}
      action={<Button href="/dashboard/instances" icon={QrCodeIcon}>{t('no_numbers_action')}</Button>} />
  } else {
    const tabs = [
      ...(data?.features.groups !== false ? [
        { id: 'inbox', label: t('tab_inbox'), icon: InboxIcon, count: data?.stats.unread || undefined },
        { id: 'groups', label: t('tab_groups'), icon: UserGroupIcon, count: data?.stats.groups ?? undefined },
        { id: 'sends', label: t('tab_sends'), icon: PaperAirplaneIcon },
      ] : []),
      { id: 'channels', label: t('tab_channels'), icon: MegaphoneIcon },
    ]
    body = (
      <>
        <ViewOnlyNote show={!canEdit} />
        {data && !data.server_configured ? (
          <Banner text={t('server_missing')} />
        ) : inst && inst.status !== 'connected' ? (
          <Banner text={t('disconnected')} action={<Button size="sm" variant="secondary" href="/dashboard/instances">{t('reconnect')}</Button>} />
        ) : null}
        {data?.features.groups !== false && (
          <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
            <StatCard loading={isLoading} icon={UserGroupIcon} label={t('stat_groups')} value={fmtNumber(data?.stats.groups || 0)} />
            <StatCard loading={isLoading} icon={ChatBubbleLeftRightIcon} label={t('stat_unread')} value={fmtNumber(data?.stats.unread || 0)} />
            <StatCard loading={isLoading} icon={PaperAirplaneIcon} label={t('stat_today')} value={fmtNumber(data?.stats.used_today || 0)}
              sub={t('stat_today_sub', { left: fmtNumber(remaining), cap: fmtNumber(data?.stats.daily_cap || 0) })}
              subTone={remaining === 0 ? 'warning' : 'muted'} progress={data?.stats.used_today || 0} progressMax={Math.max(1, data?.stats.daily_cap || 1)} />
          </div>
        )}
        <Tabs aria-label={t('page_title')} value={tab} onChange={id => setTab(id as Tab)} tabs={tabs} />
        {tab === 'inbox' && data?.features.groups !== false && (
          <GroupInbox groups={groups} loading={isLoading} canEdit={canEdit && connected} onSync={canEdit && connected ? sync : undefined} syncing={syncing} />
        )}
        {tab === 'groups' && data?.features.groups !== false && (
          <GroupsTable groups={groups} loading={isLoading} canEdit={canEdit && connected} onToggleInbox={toggleInbox}
            onSend={g => setSendFor([g.id])} onMembers={g => setExportGroup(g)} onSync={canEdit && connected ? sync : undefined} syncing={syncing} />
        )}
        {tab === 'sends' && inst && <SendsList instanceId={inst.id} canEdit={canEdit} onNew={connected && groups.length ? () => setSendFor([]) : undefined} />}
        {tab === 'channels' && inst && (data?.features.channels
          ? <ChannelsPanel instanceId={inst.id} canEdit={canEdit} connected={connected} />
          : <UpgradeWall feature="allow_wa_newsletters" requiredPlan="Starter" />)}
      </>
    )
  }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        {header}
        {body}
      </div>
      {inst && (
        <SendModal open={sendFor !== null} onClose={() => setSendFor(null)} instanceId={inst.id} groups={groups} initial={sendFor || []}
          remaining={remaining} cap={data?.stats.daily_cap || 0}
          onSent={() => { qc.invalidateQueries('wa-group-sends'); refetch(); setTab(cur => (cur === 'inbox' ? cur : 'sends')) }} />
      )}
      <ExportModal group={exportGroup} onClose={() => setExportGroup(null)} onDone={() => refetch()} />
    </DashboardLayout>
  )
}

function Banner({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning" role="status">
      <span className="flex items-center gap-2"><ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{text}</span>
      {action}
    </div>
  )
}
