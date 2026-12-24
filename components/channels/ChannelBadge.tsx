// Channel marks for the unified inbox: a tinted icon tile / pill per channel.
// Generic glyphs (no third-party logos); colours tuned for light and dark.
import {
  CameraIcon, ChatBubbleOvalLeftEllipsisIcon, PaperAirplaneIcon, DevicePhoneMobileIcon, EnvelopeIcon, ChatBubbleLeftRightIcon,
} from '@heroicons/react/24/outline'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/inbox'
import type { Channel } from '@/lib/channels/types'

export const CHANNEL_ICON: Record<Channel, React.ElementType> = {
  whatsapp: ChatBubbleLeftRightIcon,
  instagram: CameraIcon,
  messenger: ChatBubbleOvalLeftEllipsisIcon,
  telegram: PaperAirplaneIcon,
  sms: DevicePhoneMobileIcon,
  email: EnvelopeIcon,
}

/** Tint (background + text) per channel, readable in both themes. */
export const CHANNEL_TINT: Record<Channel, string> = {
  whatsapp: 'bg-[#25D366]/10 text-[#128C4B] dark:bg-[#25D366]/20 dark:text-[#5EE29A]',
  instagram: 'bg-[#E1306C]/10 text-[#C1275B] dark:bg-[#E1306C]/20 dark:text-[#FF8FB5]',
  messenger: 'bg-[#0A7CFF]/10 text-[#0A66D6] dark:bg-[#0A7CFF]/20 dark:text-[#7DB8FF]',
  telegram: 'bg-[#229ED9]/10 text-[#1A7FB0] dark:bg-[#229ED9]/20 dark:text-[#7CCBF2]',
  sms: 'bg-[#F59E0B]/10 text-[#B45309] dark:bg-[#F59E0B]/20 dark:text-[#FBC56B]',
  email: 'bg-[#7C5CFF]/10 text-[#5B3FD6] dark:bg-[#7C5CFF]/20 dark:text-[#B5A3FF]',
}

export function channelLabelKey(c: Channel) {
  return `ch_${c}` as const
}

/** Small round icon (e.g. on an avatar corner). */
export function ChannelDot({ channel, className }: { channel: Channel; className?: string }) {
  const { t } = useT(messages)
  const Icon = CHANNEL_ICON[channel]
  return (
    <span title={t(channelLabelKey(channel))} className={cn('flex h-[18px] w-[18px] items-center justify-center rounded-full bg-surface ring-2 ring-surface', className)}>
      <span className={cn('flex h-full w-full items-center justify-center rounded-full', CHANNEL_TINT[channel])}>
        <Icon className="h-2.5 w-2.5" aria-hidden="true" />
        <span className="sr-only">{t(channelLabelKey(channel))}</span>
      </span>
    </span>
  )
}

/** Pill: icon + channel name (+ optional account name). */
export function ChannelBadge({ channel, account, size = 'sm', className }: { channel: Channel; account?: string | null; size?: 'xs' | 'sm'; className?: string }) {
  const { t } = useT(messages)
  const Icon = CHANNEL_ICON[channel]
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1 truncate rounded-full font-medium',
      size === 'xs' ? 'px-2 py-0.5 text-[10.5px]' : 'px-2.5 py-1 text-xs', CHANNEL_TINT[channel], className)}>
      <Icon className={size === 'xs' ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'} aria-hidden="true" />
      <span className="shrink-0 truncate">{t(channelLabelKey(channel))}{account ? <span className="opacity-80"> ·</span> : null}</span>
      {account ? <span className="min-w-0 truncate opacity-80" dir="auto">{account}</span> : null}
    </span>
  )
}

/** Square tile used on the Channels page cards. */
export function ChannelTile({ channel, size = 'md', className }: { channel: Channel; size?: 'md' | 'lg'; className?: string }) {
  const Icon = CHANNEL_ICON[channel]
  return (
    <span className={cn('flex shrink-0 items-center justify-center', size === 'lg' ? 'h-12 w-12 rounded-2xl' : 'h-10 w-10 rounded-xl', CHANNEL_TINT[channel], className)}>
      <Icon className={size === 'lg' ? 'h-6 w-6' : 'h-5 w-5'} aria-hidden="true" />
    </span>
  )
}
