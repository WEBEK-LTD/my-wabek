import { useRouter } from 'next/router'
import { CalendarDaysIcon, Cog6ToothIcon, QueueListIcon, Squares2X2Icon, UserGroupIcon } from '@heroicons/react/24/outline'
import { Tabs } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/calendar'

const TABS = [
  { id: 'calendar', href: '/dashboard/appointments', icon: CalendarDaysIcon },
  { id: 'services', href: '/dashboard/appointments/services', icon: Squares2X2Icon },
  { id: 'staff', href: '/dashboard/appointments/staff', icon: UserGroupIcon },
  { id: 'waitlist', href: '/dashboard/appointments/waitlist', icon: QueueListIcon },
  { id: 'settings', href: '/dashboard/appointments/settings', icon: Cog6ToothIcon },
] as const

/** Section tabs of Appointments (calendar · services · staff · waitlist · settings). */
export function AppointmentsTabs({ counts }: { counts?: Partial<Record<(typeof TABS)[number]['id'], number>> }) {
  const { t } = useT(messages)
  const router = useRouter()
  const active = [...TABS].reverse().find(x => router.pathname === x.href || router.pathname.startsWith(x.href + '/'))?.id || 'calendar'
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Tabs
        idPrefix="appt"
        variant="underline"
        value={active}
        tabs={TABS.map(x => ({ id: x.id, label: t(`tab_${x.id}` as 'tab_calendar'), href: x.href, icon: x.icon, count: counts?.[x.id] || undefined }))}
        aria-label={t('title')}
      />
    </div>
  )
}
