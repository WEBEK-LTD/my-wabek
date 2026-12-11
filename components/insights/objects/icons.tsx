import {
  AcademicCapIcon, BriefcaseIcon, CalendarDaysIcon, CubeIcon, DocumentTextIcon, HeartIcon, HomeModernIcon, KeyIcon, MapIcon,
  ShoppingBagIcon, TagIcon, TruckIcon, WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import type { ObjectIcon } from '@/lib/crm-objects/core'

const CarIcon = TruckIcon
export const OBJECT_ICON_COMPONENTS: Record<ObjectIcon, React.ElementType> = {
  cube: CubeIcon, home: HomeModernIcon, car: CarIcon, academic: AcademicCapIcon, calendar: CalendarDaysIcon, key: KeyIcon, briefcase: BriefcaseIcon,
  truck: TruckIcon, wrench: WrenchScrewdriverIcon, heart: HeartIcon, shopping: ShoppingBagIcon, document: DocumentTextIcon, map: MapIcon, tag: TagIcon,
}
export const iconFor = (k: string | null | undefined) => OBJECT_ICON_COMPONENTS[(k || 'cube') as ObjectIcon] || CubeIcon
