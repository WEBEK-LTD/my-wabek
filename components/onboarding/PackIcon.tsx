// Icon of an industry template pack (lib/onboarding/packs/*.ts `icon`).
import {
  AcademicCapIcon, BoltIcon, CakeIcon, HeartIcon, HomeModernIcon, MegaphoneIcon, ScissorsIcon, ShoppingBagIcon,
  Squares2X2Icon, TruckIcon,
} from '@heroicons/react/24/outline'

const ICONS: Record<string, React.ElementType> = {
  'home-modern': HomeModernIcon, heart: HeartIcon, 'academic-cap': AcademicCapIcon, cake: CakeIcon, truck: TruckIcon,
  bolt: BoltIcon, 'shopping-bag': ShoppingBagIcon, megaphone: MegaphoneIcon, scissors: ScissorsIcon,
}

export function PackIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] || Squares2X2Icon
  return <Icon className={className} aria-hidden="true" />
}
