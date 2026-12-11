// "Show in customer portal" for the customer file library (crm/extension-portal).
// Used by components/crm-support/files/ContactFilesPanel.tsx. Renders nothing
// (available = false) when the portal is not in the plan or not migrated, or
// when the person has no access to the portal section.
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { GlobeAltIcon } from '@heroicons/react/24/outline'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/extension-portal/file-share'

export function usePortalFileShare(contactId: string) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const perms = usePermissions()
  const canView = perms.can('portal', 'view')
  const canEdit = perms.can('portal', 'edit')
  const key = ['portal-file-share', contactId]
  const q = useQuery<{ available: boolean; shared: string[] }>(key, () => axios.get('/api/portal/files', { params: { contact_id: contactId } }).then(r => r.data),
    { enabled: canView && !!contactId, retry: false, staleTime: 30_000 })
  const shared = new Set(q.data?.shared || [])
  const m = useMutation((v: { id: string; shared: boolean }) => axios.patch(`/api/portal/files/${v.id}`, { shared: v.shared }), {
    onSuccess: (_d, v) => { qc.invalidateQueries(key); toast.success(v.shared ? t('shared_on') : t('shared_off')) },
    onError: () => void toast.error(t('failed')),
  })
  const available = canView && !!q.data?.available
  return {
    available,
    isShared: (id: string) => shared.has(id),
    badgeLabel: t('badge'),
    /** Dropdown item for a file (empty array when not available). */
    menuItems: (id: string) => (available && canEdit ? [{
      label: shared.has(id) ? t('hide') : t('show'), icon: GlobeAltIcon, onClick: () => m.mutate({ id, shared: !shared.has(id) }),
    }] : []),
  }
}
