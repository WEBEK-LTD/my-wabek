// CRM → Test sandbox (#125): run a journey, automation flow or chatbot against a simulated contact.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { BeakerIcon, ChatBubbleLeftRightIcon, CpuChipIcon, MapIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Card, EmptyState, Field, PageHeader, Select, Skeleton, Tabs } from '@/components/ui'
import { GateFor, errorCode } from '@/components/journeys/Gate'
import { SandboxRunner, type SandboxTarget } from '@/components/journeys/sandbox/SandboxRunner'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/sandbox'
import common from '@/locales/dashboard/journeys/common'

interface Item { id: string; name: string; status?: string; is_active?: boolean }
interface Targets { journeys: Item[]; automation: Item[]; chatbots: Item[]; my_phone: string | null; test_sends: { used: number; limit: number } }
type Kind = SandboxTarget['type']

export default function SandboxPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const canEdit = usePermissions().can('journeys', 'edit')
  const q = useQuery<Targets>('sandbox-targets', () => axios.get('/api/sandbox/targets').then(r => r.data), { retry: false })
  const segs = useQuery<{ segments: Array<{ id: string; name: string }> }>('journey-options', () => axios.get('/api/journeys/options').then(r => r.data), { retry: false, enabled: q.isSuccess, staleTime: 60_000 })
  const [kind, setKind] = useState<Kind>('journey')
  const [id, setId] = useState('')
  // Deep link: /dashboard/sandbox?type=chatbot&id=…
  useEffect(() => {
    if (!router.isReady) return
    const qt = String(router.query.type || '')
    if (['journey', 'automation', 'chatbot'].includes(qt)) setKind(qt as Kind)
    if (typeof router.query.id === 'string') setId(router.query.id)
  }, [router.isReady]) // eslint-disable-line react-hooks/exhaustive-deps
  const list: Item[] = q.data ? (kind === 'journey' ? q.data.journeys : kind === 'automation' ? q.data.automation : q.data.chatbots) : []
  useEffect(() => { if (q.data && list.length && !list.some(x => x.id === id)) setId('') }, [kind, q.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const gated = q.isError && ['plan_feature', 'not_migrated'].includes(errorCode(q.error) || '')
  const total = q.data ? q.data.journeys.length + q.data.automation.length + q.data.chatbots.length : 0

  return (
    <DashboardLayout title={t('page_title')}>
      {gated ? <GateFor error={q.error} feature="sandbox" /> : (
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />
          {q.isLoading ? <Card><Skeleton lines={6} /></Card> : q.isError ? <GateFor error={q.error} feature="sandbox" onRetry={() => q.refetch()} /> : !total ? (
            <EmptyState variant="card" icon={BeakerIcon} title={t('no_targets')} description={t('no_targets_desc')} />
          ) : (
            <>
              <Card>
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
                  <div className="min-w-0 flex-1">
                    <p className="mb-2 text-sm font-semibold text-ink">{t('pick_target')}</p>
                    <Tabs variant="segmented" size="sm" value={kind} onChange={v => { setKind(v as Kind); setId('') }} idPrefix="sbx-kind" aria-label={t('pick_target')}
                      tabs={[
                        { id: 'journey', label: t('target_journey'), icon: MapIcon, count: fmtNumber(q.data!.journeys.length) },
                        { id: 'automation', label: t('target_automation'), icon: CpuChipIcon, count: fmtNumber(q.data!.automation.length) },
                        { id: 'chatbot', label: t('target_chatbot'), icon: ChatBubbleLeftRightIcon, count: fmtNumber(q.data!.chatbots.length) },
                      ]} className="overflow-x-auto" />
                  </div>
                  <Field label={t(`target_${kind}` as 'target_journey')} className="w-full lg:w-80">
                    <Select value={id} onChange={e => setId(e.target.value)} placeholder={t('pick')} options={list.map(x => ({ value: x.id, label: x.name }))} />
                  </Field>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                  {kind === 'journey' && <span>{t('draft_note')}</span>}
                  <span className="inline-flex items-center gap-1"><PaperAirplaneIcon className="h-3.5 w-3.5" aria-hidden="true" />
                    {!q.data!.my_phone ? t('no_phone') : q.data!.test_sends.limit >= 0 ? t('sends_left', { used: fmtNumber(q.data!.test_sends.used), limit: fmtNumber(q.data!.test_sends.limit) }) : t('sends_unlimited', { used: fmtNumber(q.data!.test_sends.used) })}
                  </span>
                </div>
              </Card>
              {id ? (
                <Card><SandboxRunner key={`${kind}:${id}`} target={{ type: kind, id }} layout="wide" canSave={canEdit} segments={segs.data?.segments || []} /></Card>
              ) : (
                <EmptyState variant="card" icon={BeakerIcon} title={t('pick_first')} description={t('pick_first_desc')} />
              )}
            </>
          )}
        </div>
      )}
    </DashboardLayout>
  )
}
