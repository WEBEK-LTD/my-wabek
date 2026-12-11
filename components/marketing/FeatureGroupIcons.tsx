import React from 'react'
import {
  ArrowTrendingUpIcon, ArrowsRightLeftIcon, BoltIcon, BuildingOffice2Icon, CalendarDaysIcon, ChartBarIcon, ChatBubbleLeftRightIcon,
  ClipboardDocumentCheckIcon, DevicePhoneMobileIcon, LifebuoyIcon, MapPinIcon, PuzzlePieceIcon, ShieldCheckIcon,
  ShoppingBagIcon, SignalIcon, SparklesIcon, Squares2X2Icon, UserGroupIcon, WindowIcon,
} from '@heroicons/react/24/outline'

type Tone = 'brand' | 'violet' | 'warning' | 'success'

/** Icon and tile colour of each /features group (ids from lib/marketing/pillars.ts). */
export const GROUP_STYLE: Record<string, { icon: React.ElementType; tone: Tone }> = {
  messaging: { icon: ChatBubbleLeftRightIcon, tone: 'brand' },
  number_health: { icon: SignalIcon, tone: 'success' },
  crm: { icon: UserGroupIcon, tone: 'violet' },
  commerce: { icon: ShoppingBagIcon, tone: 'warning' },
  support: { icon: LifebuoyIcon, tone: 'brand' },
  appointments: { icon: CalendarDaysIcon, tone: 'success' },
  growth: { icon: ArrowTrendingUpIcon, tone: 'warning' },
  channels: { icon: Squares2X2Icon, tone: 'violet' },
  automation: { icon: BoltIcon, tone: 'warning' },
  journeys: { icon: ArrowsRightLeftIcon, tone: 'brand' },
  ai: { icon: SparklesIcon, tone: 'violet' },
  reports: { icon: ChartBarIcon, tone: 'success' },
  b2b: { icon: BuildingOffice2Icon, tone: 'brand' },
  onboarding: { icon: ClipboardDocumentCheckIcon, tone: 'warning' },
  governance: { icon: ShieldCheckIcon, tone: 'success' },
  field: { icon: MapPinIcon, tone: 'violet' },
  portal: { icon: WindowIcon, tone: 'brand' },
  platform: { icon: PuzzlePieceIcon, tone: 'violet' },
  mobile: { icon: DevicePhoneMobileIcon, tone: 'success' },
}
