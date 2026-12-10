// Contact page: tickets, files, warranties and contracts of one customer.
import { useState } from 'react'
import { DocumentTextIcon, FolderIcon, ShieldCheckIcon, TicketIcon } from '@heroicons/react/24/outline'
import { Card, Tabs } from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-support/common'
import ContactTicketsPanel from './tickets/ContactTicketsPanel'
import ContactFilesPanel from './files/ContactFilesPanel'
import ContactWarrantiesPanel from './warranties/ContactWarrantiesPanel'
import ContactContractsPanel from './contracts/ContactContractsPanel'

export interface ContactPanelProps {
  contactId: string
  contactName?: string | null
  contactPhone?: string | null
  /** The signed-in person may change support data (support section: edit). */
  canEdit: boolean
}

type TabId = 'files' | 'tickets' | 'warranties' | 'contracts'

export default function ContactCrmSection({ contactId, contactName, contactPhone }: { contactId: string; contactName?: string | null; contactPhone?: string | null }) {
  const { t } = useT(common)
  const { can } = usePermissions()
  const [tab, setTab] = useState<TabId>('files')
  if (!can('support', 'view')) return null
  const props: ContactPanelProps = { contactId, contactName, contactPhone, canEdit: can('support', 'edit') }
  return (
    <Card padding="none">
      <div className="px-5 pt-4 sm:px-6">
        <h2 className="mb-2 text-[15px] font-semibold text-ink">{t('section_title')}</h2>
        <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
        <Tabs idPrefix="contact-crm" value={tab} onChange={id => setTab(id as TabId)} aria-label={t('section_title')} size="sm"
          tabs={[
            { id: 'files', label: t('tab_files'), icon: FolderIcon },
            { id: 'tickets', label: t('tab_tickets'), icon: TicketIcon },
            { id: 'warranties', label: t('tab_warranties'), icon: ShieldCheckIcon },
            { id: 'contracts', label: t('tab_contracts'), icon: DocumentTextIcon },
          ]} />
        </div>
      </div>
      <div id={`contact-crm-panel-${tab}`} role="tabpanel" aria-labelledby={`contact-crm-tab-${tab}`}>
        {tab === 'files' && <ContactFilesPanel {...props} />}
        {tab === 'tickets' && <ContactTicketsPanel {...props} />}
        {tab === 'warranties' && <ContactWarrantiesPanel {...props} />}
        {tab === 'contracts' && <ContactContractsPanel {...props} />}
      </div>
    </Card>
  )
}
