// CRM → Website lead capture (#26) and chat widget hand-off (#111).
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import {
  ChatBubbleLeftRightIcon, CodeBracketIcon, CursorArrowRaysIcon, DocumentTextIcon, InboxArrowDownIcon, PaperAirplaneIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { ConfirmDialog, PageHeader, StatCard, Tabs } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/lead-capture/common'
import { LeadCaptureGate, LockedPanel, UnsavedContext } from '@/components/lead-capture/shared'
import FormsTab from '@/components/lead-capture/FormsTab'
import ButtonTab from '@/components/lead-capture/ButtonTab'
import ChatTab from '@/components/lead-capture/ChatTab'
import InstallTab from '@/components/lead-capture/InstallTab'
import { WaGlyph } from '@/components/lead-capture/shared'

type Tab = 'forms' | 'button' | 'chat' | 'install'
const TABS: Tab[] = ['forms', 'button', 'chat', 'install']
const WaIcon = ({ className }: { className?: string }) => <WaGlyph className={className} />

export default function LeadCapturePage() {
  const { t, fmtNumber } = useT(common)
  const router = useRouter()
  const canEdit = usePermissions().can('lead_capture', 'edit')
  const tab: Tab = TABS.includes(router.query.tab as Tab) ? (router.query.tab as Tab) : 'forms'
  const goTab = (id: string) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  const dirty = useRef(false)
  const setDirty = useCallback((v: boolean) => { dirty.current = v }, [])
  const [leaveTo, setLeaveTo] = useState<string | null>(null)
  const setTab = (id: string) => { if (dirty.current && id !== tab) setLeaveTo(id); else goTab(id) }
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  return (
    <DashboardLayout title={t('page_title')}>
      <UnsavedContext.Provider value={setDirty}><LeadCaptureGate>
        {o => {
          const f = o.plan.features
          return (
            <div className="flex flex-col gap-6">
              <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}>
                <Tabs idPrefix="lead-capture" value={tab} onChange={setTab} aria-label={t('title')}
                  tabs={[
                    { id: 'forms', label: t('tab_forms'), icon: DocumentTextIcon, locked: !f.allow_lead_forms },
                    { id: 'button', label: t('tab_button'), icon: WaIcon, locked: !f.allow_wa_button },
                    { id: 'chat', label: t('tab_chat'), icon: ChatBubbleLeftRightIcon, locked: !f.allow_chat_widget },
                    { id: 'install', label: t('tab_install'), icon: CodeBracketIcon },
                  ]} />
              </PageHeader>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatCard label={t('stat_submissions')} value={fmtNumber(o.stats?.submissions ?? 0)} sub={t('stat_period')} icon={InboxArrowDownIcon} />
                <StatCard label={t('stat_clicks')} value={fmtNumber(o.stats?.button_clicks ?? 0)} sub={t('stat_period')} icon={CursorArrowRaysIcon} />
                <StatCard label={t('stat_opens')} value={fmtNumber(o.stats?.chat_opens ?? 0)} sub={t('stat_period')} icon={ChatBubbleLeftRightIcon} />
                <StatCard label={t('stat_handoffs')} value={fmtNumber(o.stats?.handoffs ?? 0)} sub={t('stat_period')} icon={PaperAirplaneIcon} />
              </div>

              {tab === 'forms' && (f.allow_lead_forms ? <FormsTab overview={o} canEdit={canEdit} /> : <LockedPanel title={t('locked_forms')} />)}
              {tab === 'button' && (f.allow_wa_button ? <ButtonTab embed={o.embed} canEdit={canEdit} onGoInstall={() => setTab('install')} /> : <LockedPanel title={t('locked_button')} />)}
              {tab === 'chat' && (f.allow_chat_widget
                ? <ChatTab embed={o.embed} canEdit={canEdit} kbAllowed={!!o.kb_allowed} onGoInstall={() => setTab('install')} />
                : <LockedPanel title={t('locked_chat')} />)}
              {tab === 'install' && <InstallTab overview={o} embed={o.embed} canEdit={canEdit} />}
            </div>
          )
        }}
      </LeadCaptureGate></UnsavedContext.Provider>
      <ConfirmDialog destructive open={!!leaveTo} onClose={() => setLeaveTo(null)} onConfirm={() => { if (leaveTo) goTab(leaveTo); setLeaveTo(null) }}
        title={t('leave_title')} description={t('leave_desc')} confirmLabel={t('leave_confirm')} cancelLabel={t('leave_stay')} />
    </DashboardLayout>
  )
}
