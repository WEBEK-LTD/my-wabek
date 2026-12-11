// Owner or team admin: who may open owner/admin-only governance screens (backups, recycle bin, agency).
import { useAuth } from '../auth'

export function useManager(): { isOwner: boolean; isManager: boolean } {
  const { me } = useAuth()
  const m = me as unknown as { sub_account_of?: string | null; member_role?: string | null } | null
  const isOwner = !!m && !m.sub_account_of
  return { isOwner, isManager: isOwner || m?.member_role === 'admin' }
}
