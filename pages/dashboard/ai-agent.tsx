import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { BoltIcon, ChatBubbleBottomCenterTextIcon, InboxIcon, ListBulletIcon, MicrophoneIcon, Squares2X2Icon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Card, PageHeader, Skeleton, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { FeaturesTab } from '@/components/ai-crm/FeaturesTab'
import { AgentTab } from '@/components/ai-crm/AgentTab'
import { ActivityTab, ReviewTab } from '@/components/ai-crm/ActionsTabs'
import { ToneTab, VoiceTab } from '@/components/ai-crm/VoiceToneTabs'
import { useAiSettings } from '@/components/ai-crm/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/ai-crm/agent'
import common from '@/locales/dashboard/ai-crm/common'

const TABS = ['overview', 'agent', 'review', 'activity', 'voice', 'tone'] as const
type Tab = (typeof TABS)[number]

export default function AiAgentPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const canEdit = usePermissions().can('ai_agent', 'edit')
  const q = useAiSettings()
  const waiting = useQuery<{ pending_reviews: number }>('ai-review-count', () => axios.get('/api/ai-crm/actions', { params: { count_only: 1 } }).then(r => r.data),
    { enabled: !!q.data?.access.features.agent, retry: false, refetchInterval: 30_000 })
  const fromQuery = typeof router.query.tab === 'string' && (TABS as readonly string[]).includes(router.query.tab) ? router.query.tab as Tab : 'overview'
  const [tab, setTab] = useState<Tab>(fromQuery)
  useEffect(() => { setTab(fromQuery) }, [fromQuery])
  const open = useCallback((id: string) => {
    const next = (TABS as readonly string[]).includes(id) ? id as Tab : 'overview'
    setTab(next)
    router.replace({ pathname: router.pathname, query: next === 'overview' ? {} : { tab: next } }, undefined, { shallow: true })
  }, [router])

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />
        <Tabs idPrefix="ai" value={tab} onChange={open} aria-label={t('title')}
          tabs={[
            { id: 'overview', label: t('tab_overview'), icon: Squares2X2Icon },
            { id: 'agent', label: t('tab_agent'), icon: BoltIcon },
            { id: 'review', label: t('tab_review'), icon: InboxIcon, count: waiting.data?.pending_reviews || undefined },
            { id: 'activity', label: t('tab_activity'), icon: ListBulletIcon },
            { id: 'voice', label: t('tab_voice'), icon: MicrophoneIcon },
            { id: 'tone', label: t('tab_tone'), icon: ChatBubbleBottomCenterTextIcon },
          ]} />
        {q.isError ? <Card><LoadError title={t('load_failed')} onRetry={() => q.refetch()} /></Card>
          : q.isLoading || !q.data ? <div className="grid gap-4 md:grid-cols-2"><Card><Skeleton lines={5} /></Card><Card><Skeleton lines={5} /></Card></div>
          : (
            <div role="tabpanel" id={`ai-panel-${tab}`} aria-labelledby={`ai-tab-${tab}`}>
              {tab === 'overview' && <FeaturesTab data={q.data} canEdit={canEdit} onOpenTab={open} />}
              {tab === 'agent' && <AgentTab canEdit={canEdit} />}
              {tab === 'review' && <ReviewTab canEdit={canEdit} />}
              {tab === 'activity' && <ActivityTab />}
              {tab === 'voice' && <VoiceTab settings={q.data} />}
              {tab === 'tone' && <ToneTab settings={q.data} canEdit={canEdit} />}
            </div>
          )}
      </div>
    </DashboardLayout>
  )
}
