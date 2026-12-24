import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery, useQueryClient } from 'react-query'
import {
  ArrowPathIcon, ChatBubbleLeftRightIcon, Cog6ToothIcon, ExclamationTriangleIcon, ListBulletIcon, PowerIcon, Squares2X2Icon, TableCellsIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, ConfirmDialog, EmptyState, PageHeader, Skeleton, TabPanel, Tabs } from '@/components/ui'
import { ProviderTile } from '@/components/crm-integrations/ProviderTile'
import { OverviewTab, ActivityTab, type DetailResponse } from '@/components/crm-integrations/DetailOverview'
import { ConnectModal } from '@/components/crm-integrations/ConnectModal'
import { MessagesTab } from '@/components/crm-integrations/DetailMessages'
import { DataTab } from '@/components/crm-integrations/DetailData'
import { SettingsTab } from '@/components/crm-integrations/DetailSettings'
import { errMessage, useConnections } from '@/components/crm-integrations/shared'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import { getProvider } from '@/lib/integrations/registry'

type Key = keyof typeof messages.en
const TABS = ['overview', 'messages', 'data', 'settings', 'activity']

export default function ConnectionPage() {
  const { t } = useT(messages)
  const router = useRouter()
  const qc = useQueryClient()
  const id = String(router.query.id || '')
  const [tab, setTab] = useState('overview')
  const [confirmOff, setConfirmOff] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [reconnect, setReconnect] = useState(false)
  const perms = usePermissions()
  const canEdit = perms.can('connectors', 'edit')
  const { data, isLoading, error, refetch } = useQuery<DetailResponse>(['crm-connection', id],
    () => axios.get(`/api/integrations/connections/${id}`).then(r => r.data), { enabled: !!id, retry: 1 })
  const { data: all } = useConnections()

  useEffect(() => {
    const q = String(router.query.tab || '')
    if (TABS.includes(q)) setTab(q)
    if (router.query.connected && data?.connection) {
      toast.success(t('connected_toast', { name: data.connection.display_name || getProvider(data.connection.provider)?.name || '' }))
      router.replace({ pathname: router.pathname, query: { id } }, undefined, { shallow: true })
    }
  }, [router.query.tab, router.query.connected, data?.connection?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const openTab = (v: string) => {
    setTab(v)
    router.replace({ pathname: router.pathname, query: v === 'overview' ? { id } : { id, tab: v } }, undefined, { shallow: true })
  }
  const reload = () => { refetch(); qc.invalidateQueries('crm-connections') }

  const disconnect = async () => {
    setDisconnecting(true)
    try {
      await axios.delete(`/api/integrations/connections/${id}`)
      toast.success(t('d_disconnected'))
      qc.invalidateQueries('crm-connections')
      router.push('/dashboard/crm/connectors')
    } catch (e) { toast.error(errMessage(e, t as never)); setDisconnecting(false) }
  }

  const conn = data?.connection
  const def = conn ? getProvider(conn.provider) : undefined
  const name = conn?.display_name || def?.name || ''
  const showMessages = def?.category === 'store' || def?.category === 'shipping'

  return (
    <DashboardLayout title={name || t('page_title')}>
      <div className="space-y-6">
        {isLoading ? (
          <div className="space-y-4"><Skeleton className="h-16 w-80 max-w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full rounded-card" /></div>
        ) : error || !conn || !def ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon}
            title={(error as { response?: { status?: number } })?.response?.status === 404 ? t('d_not_found') : t('load_error')}
            action={<Button variant="secondary" href="/dashboard/crm/connectors">{t('d_back')}</Button>} />
        ) : (
          <>
            <PageHeader back={{ href: '/dashboard/crm/connectors', label: t('d_back') }}
              eyebrow={t(`cat_${def.category}_title` as Key)}
              title={<span className="flex flex-wrap items-center gap-3"><ProviderTile provider={def} size="sm" /><span dir="auto">{name}</span>
                <Badge tone={conn.status === 'connected' ? 'success' : conn.status === 'error' ? 'danger' : 'warning'} dot>{t(`status_${conn.status}` as Key)}</Badge></span>}
              description={conn.external_account_id && conn.external_account_id !== name ? <span dir="ltr">{def.name} · {conn.external_account_id}</span> : def.name}
              actions={canEdit ? <>
                <Button variant="secondary" icon={PowerIcon} onClick={() => setConfirmOff(true)}>{t('d_disconnect')}</Button>
              </> : undefined}>
              <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
                <Tabs idPrefix="cd" value={tab} onChange={openTab} aria-label={t('d_tabs_aria')}
                  tabs={[
                    { id: 'overview', label: t('d_tab_overview'), icon: Squares2X2Icon },
                    ...(showMessages ? [{ id: 'messages', label: t('d_tab_notifications'), icon: ChatBubbleLeftRightIcon }] : []),
                    ...(def.category !== 'shipping' ? [{ id: 'data', label: t('d_tab_data'), icon: TableCellsIcon }] : []),
                    { id: 'settings', label: t('d_tab_settings'), icon: Cog6ToothIcon },
                    { id: 'activity', label: t('d_tab_activity'), icon: ListBulletIcon },
                  ]} />
              </div>
            </PageHeader>

            <TabPanel idPrefix="cd" id="overview" active={tab}>
              <OverviewTab data={data!} def={def} canEdit={canEdit} onChanged={reload} onReconnect={() => setReconnect(true)} carriers={(all?.connections || []).filter(c => c.category === 'shipping')} onOpenTab={openTab} />
            </TabPanel>
            {showMessages && <TabPanel idPrefix="cd" id="messages" active={tab}><MessagesTab data={data!} def={def} canEdit={canEdit} onSaved={reload} /></TabPanel>}
            {def.category !== 'shipping' && (
              <TabPanel idPrefix="cd" id="data" active={tab}>
                <DataTab connection={conn} def={def} canEdit={canEdit} all={all?.connections || []} gate={data!.gate} />
              </TabPanel>
            )}
            <TabPanel idPrefix="cd" id="settings" active={tab}><SettingsTab data={data!} def={def} canEdit={canEdit} onSaved={reload} /></TabPanel>
            <TabPanel idPrefix="cd" id="activity" active={tab}>
              <div className="mb-3 flex justify-end"><Button size="sm" variant="ghost" icon={ArrowPathIcon} onClick={() => refetch()}>{t('refresh')}</Button></div>
              <ActivityTab events={data!.events} def={def} />
            </TabPanel>
          </>
        )}
      </div>
      <ConnectModal provider={reconnect && def ? def : null} initial={conn?.settings} oauthReady={def ? all?.oauth_ready?.[def.id] !== false : false}
        onClose={() => setReconnect(false)} onConnected={newId => { setReconnect(false); if (newId === id) reload() }} />
      <ConfirmDialog open={confirmOff} onClose={() => setConfirmOff(false)} onConfirm={disconnect} destructive loading={disconnecting}
        title={t('d_disconnect_title', { name })} description={t('d_disconnect_desc')} confirmLabel={t('d_disconnect')} cancelLabel={t('cancel')} />
    </DashboardLayout>
  )
}
