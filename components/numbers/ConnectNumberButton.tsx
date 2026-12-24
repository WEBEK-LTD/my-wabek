import type { ElementType, ReactNode } from 'react'
import { Button } from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'

/** Leads to the numbers page; nothing for a team member who may not connect numbers. */
export function ConnectNumberButton({ children, icon, variant = 'primary' }: { children: ReactNode; icon?: ElementType; variant?: 'primary' | 'secondary' }) {
  const { can } = usePermissions()
  return can('numbers', 'edit') ? <Button size="sm" variant={variant} icon={icon} href="/dashboard/instances">{children}</Button> : null
}
