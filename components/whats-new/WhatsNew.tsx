// "What's new" (lib/whats-new/release.ts): a small card in the corner of the
// dashboard that opens the full list. Closing either one hides it for good, on
// every device of that person. The account menu opens the list again.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import axios from 'axios'
import { useQuery, useQueryClient } from 'react-query'
import { Dialog, Transition } from '@headlessui/react'
import { ArrowLeftIcon, ArrowRightIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'
import { useDialogLayer } from '@/hooks/useDialogLayer'
import { useTranslation } from '@/hooks/useTranslation'
import { useT } from '@/lib/i18n-local'
import { RELEASE, type ReleaseItem } from '@/lib/whats-new/release'
import messages from '@/locales/dashboard/whats-new'

const OPEN_EVENT = 'wabek:whats-new'
const ART = '/brand/whats-new'
export const openWhatsNew = () => window.dispatchEvent(new CustomEvent(OPEN_EVENT))

const deep = 'bg-[radial-gradient(90%_120%_at_85%_0%,#0E6C72_0%,rgba(14,108,114,0)_70%),linear-gradient(150deg,#06363B,#021A1D)]'

function Hero({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`${ART}/hero.png`} alt="" width={560} height={236} className={cn('mx-auto block h-auto max-w-full', className)} />
}

function CloseButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className="absolute end-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/80 backdrop-blur transition hover:bg-white/20 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-green">
      <XMarkIcon className="h-5 w-5" aria-hidden="true" />
    </button>
  )
}

const Badge = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-semibold text-[#CFF3E9]">
    <span className="h-1.5 w-1.5 rounded-full bg-brand-green" aria-hidden="true" />{children}
  </span>
)

/** `quiet`: the page needs its corner (inbox and other full-height pages); the card waits for the next page. */
export function WhatsNew({ brand, canOpen, quiet }: { brand: string; canOpen: (href: string) => boolean; quiet?: boolean }) {
  const { t } = useT(messages)
  const { dir } = useTranslation()
  const qc = useQueryClient()
  const { data } = useQuery<{ show: boolean }>('whats-new', () => axios.get('/api/whats-new').then(r => r.data), {
    retry: false, staleTime: Infinity, refetchOnWindowFocus: false,
  })
  const [open, setOpen] = useState(false)
  const layer = useDialogLayer(open)
  const doneRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener(OPEN_EVENT, show)
    return () => window.removeEventListener(OPEN_EVENT, show)
  }, [])

  const close = () => {
    setOpen(false)
    if (!data?.show) return
    qc.setQueryData('whats-new', { show: false })
    axios.post('/api/whats-new').catch(() => {})
  }

  const Arrow = dir === 'rtl' ? ArrowLeftIcon : ArrowRightIcon
  const title = t('title', { brand })
  const [first, ...rest] = RELEASE.items
  const item = (it: ReleaseItem, large = false) => (
    <li key={it.key} className={cn('flex gap-4 rounded-2xl border border-line bg-surface p-4', large && 'sm:col-span-2')}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`${ART}/${it.key}.png`} alt="" width={44} height={44} className="h-11 w-11 shrink-0" />
      <div className="min-w-0">
        <h3 className={cn('font-semibold text-ink', large ? 'text-base sm:text-lg' : 'text-[15px]')}>{t(`${it.key}_t`)}</h3>
        <p className="mt-1 text-sm leading-relaxed text-muted">{t(`${it.key}_d`)}</p>
        {canOpen(it.href) && (
          <Link href={it.href} onClick={close} className="mt-2.5 inline-flex items-center gap-1.5 text-sm font-semibold text-link hover:text-link-hover">
            {t('open')}<Arrow className="h-4 w-4" aria-hidden="true" />
          </Link>
        )}
      </div>
    </li>
  )

  return (
    <>
      <Transition
        appear show={!!data?.show && !open && !quiet} as="section" role="region" aria-label={t('menu')} dir={dir}
        enter="transition duration-500 ease-out delay-500" enterFrom="translate-y-6 opacity-0" enterTo="translate-y-0 opacity-100"
        leave="transition duration-200 ease-in" leaveFrom="opacity-100" leaveTo="translate-y-3 opacity-0"
        className={cn('fixed inset-x-3 bottom-3 z-sidebar overflow-hidden rounded-[22px] text-white shadow-[0_24px_70px_rgba(2,26,29,0.45)] ring-1 ring-white/10 sm:inset-x-auto sm:bottom-6 sm:end-6 sm:w-[372px]', deep)}
      >
        <CloseButton onClick={close} label={t('close')} />
        <Hero className="hidden w-[92%] pt-3 sm:block" />
        <div className="p-5 pe-14 sm:pe-5 sm:pt-3">
          <Badge>{t('badge')}</Badge>
          <h2 className="mt-3 text-xl font-bold leading-snug text-white">{title}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#B9D6D4]">{t('sub')}</p>
          <div className="mt-4 flex items-center gap-2">
            <button type="button" onClick={() => setOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-btn bg-brand-gradient px-5 text-sm font-bold text-[#04282C] transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-green">
              {t('see')}<Arrow className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={close} className="h-11 rounded-btn px-4 text-sm font-medium text-[#B9D6D4] transition hover:bg-white/10 hover:text-white">{t('later')}</button>
          </div>
        </div>
      </Transition>

      <Transition appear show={open} as="div">
        <Dialog as="div" {...layer} className="relative z-modal" onClose={close} initialFocus={doneRef} dir={dir}>
          <Transition.Child as="div" aria-hidden="true" className="fixed inset-0 bg-overlay/60 backdrop-blur-[4px]"
            enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0" />
          <div className="fixed inset-0 flex items-end justify-center sm:items-center sm:p-4">
            <Transition.Child as="div" className="w-full sm:max-w-3xl"
              enter="ease-out duration-300" enterFrom="opacity-0 translate-y-6 sm:scale-[0.97]" enterTo="opacity-100 translate-y-0 sm:scale-100"
              leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0 translate-y-4">
              <Dialog.Panel className="relative flex max-h-[92dvh] flex-col overflow-hidden rounded-t-[26px] bg-surface-2 shadow-dropdown sm:max-h-[94vh] sm:rounded-[26px]">
                <CloseButton onClick={close} label={t('close')} />
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <div className={cn('grid items-center px-6 pt-7 text-white sm:grid-cols-[1fr_1.05fr] sm:gap-4 sm:px-8 sm:py-4', deep)}>
                    <div>
                      <Badge>{t('badge')}</Badge>
                      <Dialog.Title className="mt-4 text-2xl font-bold leading-tight text-white sm:text-[30px]">{title}</Dialog.Title>
                      <p className="mt-2.5 text-[15px] leading-relaxed text-[#B9D6D4]">{t('sub')}</p>
                    </div>
                    <Hero className="mt-3 sm:mt-0" />
                  </div>
                  <div className="h-1 bg-brand-gradient-x" aria-hidden="true" />
                  <ul className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                    {item(first, true)}
                    {rest.map(it => item(it))}
                  </ul>
                </div>
                <div className="flex flex-col gap-3 border-t border-line bg-surface px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  <p className="text-sm text-muted">{t('more')}</p>
                  <button ref={doneRef} type="button" onClick={close}
                    className="h-11 shrink-0 rounded-btn bg-brand-gradient px-8 text-sm font-bold text-[#04282C] transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal">
                    {t('done')}
                  </button>
                </div>
              </Dialog.Panel>
            </Transition.Child>
          </div>
        </Dialog>
      </Transition>
    </>
  )
}
