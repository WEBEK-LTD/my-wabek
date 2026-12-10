import React from 'react'
import { BriefcaseIcon, CalculatorIcon, ShoppingBagIcon, TruckIcon } from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'
import type { ProviderDef } from '@/lib/integrations/registry'

const CATEGORY_ICON = { store: ShoppingBagIcon, shipping: TruckIcon, accounting: CalculatorIcon, crm: BriefcaseIcon }

/** Readable foreground (dark / white) for a brand colour. */
function onColor(hex: string): string {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 0.6 ? '#04282C' : '#FFFFFF'
}

const SIZES = { sm: 'h-10 w-10 rounded-xl p-2', md: 'h-12 w-12 rounded-2xl p-2.5', lg: 'h-14 w-14 rounded-2xl p-3' } as const

/**
 * The provider's official logo (public/brand/integrations, from simple-icons)
 * on a white tile; providers without a published logo get their category icon
 * on a tile in the brand colour.
 */
export function ProviderTile({ provider, size = 'md', className }: { provider: ProviderDef; size?: keyof typeof SIZES; className?: string }) {
  if (provider.logo) {
    return (
      <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center bg-white shadow-card ring-1 ring-black/5', SIZES[size], className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/brand/integrations/${provider.logo}.svg`} alt="" width={32} height={32} loading="lazy" decoding="async" className="h-full w-full object-contain" />
      </span>
    )
  }
  const Icon = CATEGORY_ICON[provider.category]
  return (
    <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center shadow-card ring-1 ring-black/5', SIZES[size], className)}
      style={{ backgroundColor: provider.color, color: onColor(provider.color) }}>
      <Icon className="h-full w-full" />
    </span>
  )
}
