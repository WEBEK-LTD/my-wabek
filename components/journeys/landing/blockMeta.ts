// Icons of the landing-page blocks (editor list and "add block" menu).
import {
  CalendarDaysIcon, ChatBubbleLeftRightIcon, ClipboardDocumentListIcon, GlobeAltIcon, LinkIcon, PhotoIcon, RectangleGroupIcon,
  ShoppingBagIcon, SparklesIcon, StarIcon, UserCircleIcon, Bars3BottomLeftIcon,
} from '@heroicons/react/24/outline'
import type { BlockType } from '@/lib/journeys/landing-blocks'

export const BLOCK_ICON: Record<BlockType, React.ElementType> = {
  profile: UserCircleIcon, hero: SparklesIcon, text: Bars3BottomLeftIcon, image: PhotoIcon, products: ShoppingBagIcon, booking: CalendarDaysIcon,
  form: ClipboardDocumentListIcon, whatsapp: ChatBubbleLeftRightIcon, testimonials: StarIcon, links: LinkIcon, social: GlobeAltIcon,
}
export const RectangleIcon = RectangleGroupIcon
