// CRM → AI phone bot (#122): calls, numbers, settings & costs.
import { useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { AdjustmentsHorizontalIcon, ExclamationTriangleIcon, PhoneArrowDownLeftIcon, PhoneIcon, PlusIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, PageHeader, Tabs } from '@/components/ui'
import { VvGate, type VvOverview } from '@/components/voice-video/shared'
import { SettingsPanel } from '@/components/voice-video/SettingsPanel'
import { CallsTab } from '@/components/voice-video/voice/CallsTab'
import { NumbersTab } from '@/components/voice-video/voice/NumbersTab'
import { NumberEditor, type VoiceNumber } from '@/components/voice-video/voice/NumberEditor'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/voice'
import common from '@/locales/dashboard/voice-video/common'

type Tab = 'calls' | 'numbers' | 'settings'

function Body({ o, tab, setTab }: { o: VvOverview; tab: Tab; setTab: (t: Tab) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('voice_video', 'edit')
  const numbers = useQuery<{ numbers: VoiceNumber[]; limit: number }>('voice-numbers', () => axios.get('/api/voice/numbers').then(r => r.data), { retry: false })
  const [editing, setEditing] = useState<VoiceNumber | null>(null)
  const [creating, setCreating] = useState(false)
  const list = numbers.data?.numbers || []
  const full = o.access.maxNumbers >= 0 && list.length >= o.access.maxNumbers
  const openNew = () => { setTab('numbers'); setCreating(true) }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
        actions={canEdit && tab !== 'settings' ? <Button icon={PlusIcon} disabled={full} onClick={openNew}>{t('add_number')}</Button> : undefined}>
        <Tabs idPrefix="voice" value={tab} onChange={id => setTab(id as Tab)} aria-label={t('title')}
          tabs={[
            { id: 'calls', label: t('tab_calls'), icon: PhoneArrowDownLeftIcon },
            { id: 'numbers', label: t('tab_numbers'), icon: PhoneIcon, count: numbers.data ? fmtNumber(list.length) : undefined },
            { id: 'settings', label: t('tab_settings'), icon: AdjustmentsHorizontalIcon },
          ]} />
      </PageHeader>

      {!o.settings?.voice_enabled && tab !== 'settings' && (
        <div className="flex flex-col gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2 text-sm font-medium text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('off_banner')}</p>
          <Button size="sm" variant="secondary" onClick={() => setTab('settings')}>{t('off_banner_action')}</Button>
        </div>
      )}

      {tab === 'calls' && <CallsTab o={o} numbers={list} onConnect={openNew} />}
      {tab === 'numbers' && <NumbersTab o={o} q={numbers} canEdit={canEdit} onNew={openNew} onEdit={n => setEditing(n)} />}
      {tab === 'settings' && <SettingsPanel feature="voice" o={o} />}

      <NumberEditor open={creating || !!editing} number={editing} o={o}
        onClose={() => { setCreating(false); setEditing(null) }}
        onSaved={n => { if (creating) { setCreating(false); setEditing(n) } else if (editing && editing.phone_number !== n.phone_number) setEditing(n) }} />
    </div>
  )
}

export default function VoiceBotPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const tab: Tab = router.query.tab === 'numbers' || router.query.tab === 'settings' ? router.query.tab : 'calls'
  const setTab = (id: Tab) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  return (
    <DashboardLayout title={t('page_title')}>
      <VvGate feature="voice" header={<PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />}>{o => <Body o={o} tab={tab} setTab={setTab} />}</VvGate>
    </DashboardLayout>
  )
}
