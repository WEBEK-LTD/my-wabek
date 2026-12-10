import { useEffect } from 'react'
import { useRouter } from 'next/router'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Skeleton } from '@/components/ui'

/** /dashboard/crm → the customers list. */
export default function CrmIndex() {
  const router = useRouter()
  useEffect(() => { router.replace('/dashboard/crm/contacts') }, [router])
  return <DashboardLayout><Skeleton className="h-64 rounded-panel" /></DashboardLayout>
}
