// Live preview of a campaign: the same renderer the sender uses, in an
// isolated iframe, at desktop or phone width, in light or dark.
import { useMemo, useState } from 'react'
import { ComputerDesktopIcon, DevicePhoneMobileIcon, MoonIcon, SunIcon } from '@heroicons/react/24/outline'
import { Tabs, cn } from '@/components/ui'
import { useT, translate } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-editor'
import footerMessages from '@/locales/dashboard/channels/email-footer'
import { applyMerge, cleanBlocks, renderEmail, type Block } from '@/lib/email-marketing/blocks'
import type { Lang } from './shared'

const SAMPLE = { name: 'Sara Ahmed', email: 'sara@example.com' }

export function EmailPreview({ blocks, subject, preheader, lang, fromName, company, address, brandColor }: {
  blocks: Block[]; subject: string; preheader: string | null; lang: Lang; fromName: string; company: string; address: string; brandColor: string
}) {
  const { t } = useT(messages)
  const [view, setView] = useState<'desktop' | 'mobile'>('desktop')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const html = useMemo(() => renderEmail(cleanBlocks(blocks), {
    subject, preheader, lang, brandColor, company, address,
    footer: { reason: translate(footerMessages, lang, 'reason', { company: company || '—' }), unsubscribe: translate(footerMessages, lang, 'unsubscribe') },
    unsubscribeUrl: '#', merge: SAMPLE, forceDark: theme === 'dark',
  }).html, [blocks, subject, preheader, lang, brandColor, company, address, theme])
  // Links inside the preview must not navigate the dashboard.
  const srcDoc = html.replace('<head>', '<head><base target="_blank"><style>a{pointer-events:none}</style>')

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs size="sm" variant="segmented" value={view} onChange={v => setView(v as 'desktop' | 'mobile')} aria-label={t('preview_title')}
          tabs={[{ id: 'desktop', label: t('view_desktop'), icon: ComputerDesktopIcon }, { id: 'mobile', label: t('view_mobile'), icon: DevicePhoneMobileIcon }]} />
        <Tabs size="sm" variant="segmented" value={theme} onChange={v => setTheme(v as 'light' | 'dark')} aria-label={t('preview_title')}
          tabs={[{ id: 'light', label: t('theme_light'), icon: SunIcon }, { id: 'dark', label: t('theme_dark'), icon: MoonIcon }]} />
      </div>
      <div className="overflow-hidden rounded-xl border border-line bg-surface-2">
        <div className="flex flex-col gap-0.5 border-b border-line-soft bg-surface px-4 py-3">
          <p className="truncate text-sm font-semibold text-ink" dir="auto">{applyMerge(subject, SAMPLE) || '—'}</p>
          <p className="truncate text-xs text-muted" dir="auto"><span className="font-medium">{t('inbox_from')}:</span> {fromName || company || '—'}{preheader ? <> · {applyMerge(preheader, SAMPLE)}</> : null}</p>
        </div>
        <div className={cn('mx-auto transition-[width] duration-200', view === 'mobile' ? 'w-[375px] max-w-full' : 'w-full')}>
          <iframe title={t('preview_frame')} srcDoc={srcDoc} sandbox="" className="block h-[640px] w-full border-0 bg-transparent" />
        </div>
      </div>
    </div>
  )
}
