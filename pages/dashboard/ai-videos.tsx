// CRM → Personalised AI videos (#123): campaigns, templates, videos, settings & costs.
import { useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { AdjustmentsHorizontalIcon, ExclamationTriangleIcon, FilmIcon, MegaphoneIcon, PlayCircleIcon, PlusIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, PageHeader, Tabs } from '@/components/ui'
import { VvGate, type VvOverview } from '@/components/voice-video/shared'
import { SettingsPanel } from '@/components/voice-video/SettingsPanel'
import { CampaignsTab } from '@/components/voice-video/video/CampaignsTab'
import { NewCampaignModal } from '@/components/voice-video/video/NewCampaignModal'
import { TemplatesTab } from '@/components/voice-video/video/TemplatesTab'
import { TemplateEditor } from '@/components/voice-video/video/TemplateEditor'
import { VideosTab } from '@/components/voice-video/video/VideosTab'
import type { VideoCampaign, VideoTemplate } from '@/components/voice-video/video/types'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/video'
import common from '@/locales/dashboard/voice-video/common'

type Tab = 'campaigns' | 'templates' | 'videos' | 'settings'

function Body({ o, tab, setTab }: { o: VvOverview; tab: Tab; setTab: (t: Tab) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('voice_video', 'edit')
  const templates = useQuery<{ templates: VideoTemplate[] }>('ai-templates', () => axios.get('/api/ai-videos/templates').then(r => r.data), { retry: false })
  const campaigns = useQuery<{ campaigns: VideoCampaign[] }>('ai-campaigns', () => axios.get('/api/ai-videos/campaigns').then(r => r.data), { retry: false, refetchInterval: 20_000 })
  const [newCampaign, setNewCampaign] = useState(false)
  const [editing, setEditing] = useState<VideoTemplate | null>(null)
  const [creating, setCreating] = useState(false)
  const [campaignFilter, setCampaignFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const usable = (templates.data?.templates || []).filter(x => !x.is_archived && (x.kind === 'avatar' || x.base_video_path))
  const newTemplate = () => { setTab('templates'); setCreating(true) }

  const action = !canEdit ? undefined
    : tab === 'templates' ? <Button icon={PlusIcon} onClick={newTemplate}>{t('new_template')}</Button>
    : tab === 'campaigns' || tab === 'videos' ? <Button icon={PlusIcon} disabled={!usable.length} onClick={() => setNewCampaign(true)}>{t('new_campaign')}</Button>
    : undefined

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} actions={action}>
        <Tabs idPrefix="aiv" value={tab} onChange={id => setTab(id as Tab)} aria-label={t('title')}
          tabs={[
            { id: 'campaigns', label: t('tab_campaigns'), icon: MegaphoneIcon, count: campaigns.data ? fmtNumber(campaigns.data.campaigns.length) : undefined },
            { id: 'templates', label: t('tab_templates'), icon: FilmIcon, count: templates.data ? fmtNumber(templates.data.templates.length) : undefined },
            { id: 'videos', label: t('tab_videos'), icon: PlayCircleIcon },
            { id: 'settings', label: t('tab_settings'), icon: AdjustmentsHorizontalIcon },
          ]} />
      </PageHeader>

      {!o.settings?.video_enabled && tab !== 'settings' && (
        <div className="flex flex-col gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-sm font-medium text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('off_banner')}</p>
          <Button size="sm" variant="secondary" onClick={() => setTab('settings')}>{t('off_banner_action')}</Button>
        </div>
      )}

      {tab === 'campaigns' && <CampaignsTab o={o} q={campaigns} canEdit={canEdit} hasTemplates={usable.length > 0} onNew={() => setNewCampaign(true)} onNewTemplate={newTemplate}
        onShowVideos={id => { setCampaignFilter(id); setStatusFilter(''); setTab('videos') }} />}
      {tab === 'templates' && <TemplatesTab q={templates} canEdit={canEdit} onNew={newTemplate} onEdit={x => setEditing(x)} serviceReady={!!o.service?.configured} />}
      {tab === 'videos' && <VideosTab campaigns={campaigns.data?.campaigns || []} campaignId={campaignFilter} setCampaignId={setCampaignFilter} status={statusFilter} setStatus={setStatusFilter} canEdit={canEdit} />}
      {tab === 'settings' && <SettingsPanel feature="video" o={o} />}

      <NewCampaignModal open={newCampaign} onClose={() => setNewCampaign(false)} templates={templates.data?.templates || []} o={o} />
      <TemplateEditor open={creating || !!editing} template={editing} o={o} onClose={() => { setCreating(false); setEditing(null) }} />
    </div>
  )
}

export default function AiVideosPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const q = router.query.tab
  const tab: Tab = q === 'templates' || q === 'videos' || q === 'settings' ? q : 'campaigns'
  const setTab = (id: Tab) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  return (
    <DashboardLayout title={t('page_title')}>
      <VvGate feature="video" header={<PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />}>{o => <Body o={o} tab={tab} setTab={setTab} />}</VvGate>
    </DashboardLayout>
  )
}
