// Section levels (none / view / edit) of the signed-in person, for hiding
// write controls from view-only team members. The server enforces the same
// rules (lib/auth.ts memberCan); this only keeps the UI honest.
import { useQuery } from 'react-query'
import axios from 'axios'
import { useAuthStore } from '@/lib/store'
import { userCan, type PermGroup } from '@/lib/team-permissions'

export function usePermissions() {
  const { user } = useAuthStore()
  // Same query as DashboardLayout ('me'), so this never adds a request.
  const { data } = useQuery('me', () => axios.get('/api/auth/me').then(r => r.data), { staleTime: 300000, retry: false })
  const me = (data?.user || user) as Parameters<typeof userCan>[0]
  return {
    me,
    isOwner: !me?.sub_account_of,
    /** Runs the platform (Admin panel), not a customer. */
    isPlatformAdmin: (me as { role?: string } | null | undefined)?.role === 'admin',
    can: (group: PermGroup, need: 'view' | 'edit' = 'edit') => userCan(me, group, need),
  }
}
