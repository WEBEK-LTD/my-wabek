import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import toast from 'react-hot-toast'
import {
  BookOpenIcon, BriefcaseIcon, CalculatorIcon, ExclamationTriangleIcon, LockClosedIcon, ShoppingBagIcon, SparklesIcon,
  Squares2X2Icon, TruckIcon, ArrowPathIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Skeleton, TabPanel, Tabs, cn } from '@/components/ui'
import { ForwardArrowIcon } from '@/components/campaigns/icons'
import { ProviderTile } from '@/components/crm-integrations/ProviderTile'
import { ConnectModal } from '@/components/crm-integrations/ConnectModal'
import { ShipmentsPanel } from '@/components/crm-integrations/ShipmentsPanel'
import { useConnections, errorKey, type PublicConnection, type Gate } from '@/components/crm-integrations/shared'
import { useT } from '@/lib/i18n-local'
import { usePermissions } from '@/components/layout/usePermissions'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import { CATEGORIES, CATEGORY_FEATURE, CATEGORY_MIN_PLAN, PROVIDERS, type ProviderDef } from '@/lib/integrations/registry'
import type { ConnectorCategory } from '@/lib/integrations/types'
import { TurnOnSync } from '@/components/crm-integrations/TurnOnSync'

type Key = keyof typeof messages.en
const TABS = ['all', 'store', 'shipping', 'accounting', 'crm', 'shipments'] as const
const CAT_ICON = { store: ShoppingBagIcon, shipping: TruckIcon, accounting: CalculatorIcon, crm: BriefcaseIcon }
const CARD_CAPS = 4

export default function ConnectorsPage() {
  const { t, fmtNumber } = useT(messages)
  const router = useRouter()
  const { data, isLoading, error, refetch } = useConnections()
  const [tab, setTab] = useState<string>('all')
  const [connecting, setConnecting] = useState<ProviderDef | null>(null)
  const perms = usePermissions()
  const canEdit = perms.can('connectors', 'edit')

  useEffect(() => {
    const q = String(router.query.tab || '')
    if ((TABS as readonly string[]).includes(q)) setTab(q)
    const oauthErr = router.query.oauth_error
    if (oauthErr) {
      const key = errorKey(String(oauthErr))
      toast.error(t('oauth_error_toast', { error: key ? t(key as Key) : String(oauthErr) }))
      router.replace({ pathname: router.pathname, query: {} }, undefined, { shallow: true })
    }
  }, [router.query.tab, router.query.oauth_error]) // eslint-disable-line react-hooks/exhaustive-deps

  const openTab = (id: string) => {
    setTab(id)
    router.replace({ pathname: router.pathname, query: id === 'all' ? {} : { tab: id } }, undefined, { shallow: true })
  }

  const byProvider = useMemo(() => {
    const m = new Map<string, PublicConnection[]>()
    for (const c of data?.connections || []) m.set(c.provider, [...(m.get(c.provider) || []), c])
    return m
  }, [data])
  const gate = data?.gate
  const carriers = (data?.connections || []).filter(c => c.category === 'shipping' && c.status !== 'disconnected')

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={<Button variant="secondary" icon={BookOpenIcon} href="/docs/integrations/connectors">{t('docs')}</Button>}>
          <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
            <Tabs idPrefix="conn" value={tab} onChange={openTab} aria-label={t('tabs_aria')}
              tabs={[
                { id: 'all', label: t('tab_all'), icon: Squares2X2Icon },
                { id: 'store', label: t('tab_store'), icon: ShoppingBagIcon },
                { id: 'shipping', label: t('tab_shipping'), icon: TruckIcon },
                { id: 'accounting', label: t('tab_accounting'), icon: CalculatorIcon },
                { id: 'crm', label: t('tab_crm'), icon: BriefcaseIcon },
                { id: 'shipments', label: t('tab_shipments'), icon: ArrowPathIcon, count: undefined },
              ]} />
          </div>
        </PageHeader>

        {error ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('load_error')}
            description={errorKey((error as { response?: { data?: { code?: string } } })?.response?.data?.code) === 'err_not_migrated' ? t('err_not_migrated') : undefined}
            action={<Button variant="secondary" onClick={() => refetch()}>{t('retry')}</Button>} />
        ) : (
          <>
            {tab !== 'shipments' && <UsageStrip gate={gate} loading={isLoading} t={t} fmtNumber={fmtNumber} />}

            {tab !== 'shipments' && CATEGORIES.filter(c => tab === 'all' || tab === c).map(cat => (
              <CategorySection key={cat} category={cat} gate={gate} loading={isLoading} byProvider={byProvider}
                oauthReady={data?.oauth_ready || {}} canEdit={canEdit} onConnect={setConnecting} onChanged={() => refetch()} />
            ))}

            <TabPanel idPrefix="conn" id="shipments" active={tab}>
              <ShipmentsPanel carriers={carriers} locked={!!gate && !gate.features.allow_shipping_connectors} loadingCarriers={isLoading} canEdit={canEdit} />
            </TabPanel>
          </>
        )}
      </div>

      <ConnectModal provider={connecting} oauthReady={!!(connecting && data?.oauth_ready?.[connecting.id])}
        onClose={() => setConnecting(null)} onConnected={() => { setConnecting(null); refetch() }} />
    </DashboardLayout>
  )
}

function UsageStrip({ gate, loading, t, fmtNumber }: { gate?: Gate; loading: boolean; t: (k: Key, v?: Record<string, string | number>) => string; fmtNumber: (n: number) => string }) {
  if (loading || !gate) return <Skeleton className="h-16 w-full rounded-card" />
  const unlimited = gate.maxConnections < 0
  const anyAllowed = gate.features.allow_store_connectors || gate.features.allow_shipping_connectors || gate.features.allow_accounting_connectors || gate.features.allow_crm_connectors
  return (
    <Card variant="muted" padding="sm" className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">
          {unlimited ? t('usage_unlimited', { used: fmtNumber(gate.usedConnections) }) : t('usage', { used: fmtNumber(gate.usedConnections), max: fmtNumber(Math.max(0, gate.maxConnections)) })}
        </p>
        {!unlimited && gate.maxConnections > 0 && (
          <ProgressBar className="mt-2" size="xs" value={gate.usedConnections} max={gate.maxConnections} aria-label={t('usage_aria')} />
        )}
        {!anyAllowed && <p className="mt-1 text-xs text-muted">{t('usage_none')}</p>}
      </div>
      {(!anyAllowed || !gate.features.allow_accounting_connectors) && (
        <Button size="sm" variant="secondary" icon={SparklesIcon} href="/dashboard/billing">{t('compare_plans')}</Button>
      )}
    </Card>
  )
}

function CategorySection({ category, gate, loading, byProvider, oauthReady, canEdit, onConnect, onChanged }: {
  category: ConnectorCategory
  gate?: Gate
  loading: boolean
  byProvider: Map<string, PublicConnection[]>
  oauthReady: Record<string, boolean>
  canEdit: boolean
  onConnect: (p: ProviderDef) => void
  onChanged: () => void
}) {
  const { t } = useT(messages)
  const Icon = CAT_ICON[category]
  const allowed = !!gate?.features[CATEGORY_FEATURE[category]]
  const plan = CATEGORY_MIN_PLAN[category]
  const providers = PROVIDERS.filter(p => p.category === category)
  const full = !!gate && gate.maxConnections >= 0 && gate.usedConnections >= gate.maxConnections
  return (
    <section aria-labelledby={`cat-${category}`} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0">
            <h2 id={`cat-${category}`} className="flex flex-wrap items-center gap-2 text-base font-semibold text-ink">
              {t(`cat_${category}_title` as Key)}
              <Badge size="sm" tone={plan === 'business' ? 'violet' : 'brand'}>{t('plan_badge', { plan: t(plan === 'business' ? 'plan_business' : 'plan_pro') })}</Badge>
            </h2>
            <p className="text-sm text-muted">{t(`cat_${category}_desc` as Key)}</p>
          </div>
        </div>
        {!loading && !allowed && (
          <Button size="sm" variant="dark" icon={LockClosedIcon} href="/dashboard/billing">{t('locked_cta', { plan: t(plan === 'business' ? 'plan_business' : 'plan_pro') })}</Button>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {providers.map(p => (
          <li key={p.id}>
            {loading ? <Skeleton className="h-[188px] w-full rounded-card" /> : (
              <ProviderCard provider={p} connections={byProvider.get(p.id) || []} allowed={allowed} full={full}
                oauthReady={oauthReady[p.id] !== false} canEdit={canEdit} onConnect={() => onConnect(p)} onChanged={onChanged} />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function ProviderCard({ provider, connections, allowed, full, oauthReady, canEdit, onConnect, onChanged }: {
  provider: ProviderDef
  connections: PublicConnection[]
  allowed: boolean
  full: boolean
  oauthReady: boolean
  canEdit: boolean
  onConnect: () => void
  onChanged: () => void
}) {
  const { t } = useT(messages)
  const live = connections.filter(c => c.status !== 'disconnected')
  const main = live[0]
  const caps = provider.capabilities.filter(c => c !== 'oauth' && c !== 'api_key').slice(0, CARD_CAPS)
  const statusTone = main?.status === 'connected' ? 'success' : main?.status === 'error' ? 'danger' : 'warning'
  return (
    <Card interactive className={cn('flex h-full flex-col', !allowed && 'opacity-90')}>
      <div className="flex items-start gap-3">
        <ProviderTile provider={provider} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-ink" dir="ltr">{provider.name}</h3>
            {main && <Badge size="sm" tone={statusTone} dot>{t(`status_${main.status}` as Key)}</Badge>}
            {main?.import_only && <Badge size="sm" tone="neutral">{t('import_only_short')}</Badge>}
          </div>
          <p className="mt-0.5 text-xs text-muted">
            {main ? t('connected_as', { name: main.display_name || provider.name }) : provider.regions.length ? <span dir="ltr">{provider.regions.join(' · ')}</span> : t('global')}
          </p>
        </div>
      </div>
      <ul className="mt-4 flex flex-wrap gap-1.5" aria-label={t('features_aria')}>
        {caps.map(c => <li key={c}><Badge size="sm" tone="neutral">{t(`cap_${c}` as Key)}</Badge></li>)}
        {provider.einvoice?.length ? <li><Badge size="sm" tone="violet">{t('cap_einvoice')}</Badge></li> : null}
      </ul>
      <div className="mt-auto flex flex-wrap items-center gap-2 pt-5">
        {main ? (
          <Button size="sm" variant="dark" href={`/dashboard/crm/connectors/${main.id}`} iconEnd={ForwardArrowIcon}>{t('manage')}</Button>
        ) : allowed ? (
          <Button size="sm" variant="dark" onClick={onConnect} disabled={!canEdit || full || (provider.auth === 'oauth' && !oauthReady)}>{t('connect')}</Button>
        ) : (
          <Badge tone="neutral" icon={LockClosedIcon}>{t('locked_short')}</Badge>
        )}
        {main?.import_only && allowed && canEdit && <TurnOnSync id={main.id} onDone={onChanged} />}
        {!main && allowed && full && <span className="text-xs text-muted">{t('limit_reached')}</span>}
        {!main && allowed && !full && provider.auth === 'oauth' && !oauthReady && <span className="text-xs text-muted">{t('coming_soon')}</span>}
        {main?.last_error && main.status === 'error' && <span className="flex items-center gap-1 text-xs text-danger"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('needs_attention_hint')}</span>}
      </div>
    </Card>
  )
}
