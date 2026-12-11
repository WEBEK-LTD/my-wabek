// Phone previews of a branded app (#124): launch screen, home-screen icon and
// the app header in the brand colours. Pure presentation — no real data.
import { ChatBubbleLeftRightIcon, PhotoIcon } from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'

export interface MockBrand { name: string; shortName: string; primary: string; accent: string; background: string; icon: string | null; splash: string | null }
export interface MockLabels { launch: string; home: string; app: string; inbox: string; sampleName: string; sampleMsg: string; noIcon: string }

function Frame({ label, children, className, rtl }: { label: string; children: React.ReactNode; className?: string; rtl?: boolean }) {
  return (
    <figure className="flex flex-col items-center gap-2" aria-label={label}>
      <div className={cn('relative h-[400px] w-[200px] overflow-hidden rounded-[32px] border-[6px] border-[#0b1516] shadow-card dark:border-[#2a3a3c] [zoom:1]', className)}>
        <span className="absolute left-1/2 top-2 z-10 h-4 w-16 -translate-x-1/2 rounded-full bg-[#0b1516]" aria-hidden="true" />
        <div dir={rtl ? 'rtl' : 'ltr'} className="h-full w-full origin-top-left scale-[1.3333] [width:75%] [height:75%]">{children}</div>
      </div>
    </figure>
  )
}

export type MockView = 'launch' | 'home' | 'app'

function Icon({ src, size, label }: { src: string | null; size: number; label: string }) {
  return src
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={src} alt="" width={size} height={size} className="rounded-[22%] object-cover shadow-sm" style={{ width: size, height: size }} />
    : <span className="flex items-center justify-center rounded-[22%] bg-white/30 text-white" style={{ width: size, height: size }} aria-label={label}><PhotoIcon className="h-1/2 w-1/2" aria-hidden="true" /></span>
}

/** One phone showing `view` (the page switches views with a segmented control). */
export function PhoneMock({ brand, labels, view, rtl }: { brand: MockBrand; labels: MockLabels; view: MockView; rtl?: boolean }) {
  return (
    <div className="flex justify-center" dir="ltr">
      {view === 'launch' && <Frame label={labels.launch} rtl={rtl}>
        <div className="flex h-full w-full items-center justify-center" style={{ backgroundColor: brand.background }}>
          {brand.splash
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={brand.splash} alt="" className="h-14 w-14 object-contain" />
            : <PhotoIcon className="h-10 w-10 text-white/40" aria-hidden="true" />}
        </div>
      </Frame>}
      {view === 'home' && <Frame label={labels.home} rtl={rtl}>
        <div className="grid h-full w-full grid-cols-3 content-start gap-x-2 gap-y-3 bg-gradient-to-b from-[#3c4f7a] to-[#1f2a44] px-3 pt-9">
          {Array.from({ length: 9 }).map((_, i) => i === 4 ? (
            <div key={i} className="flex flex-col items-center gap-1">
              <Icon src={brand.icon} size={34} label={labels.noIcon} />
              <span className="w-full truncate text-center text-[8px] leading-tight text-white">{brand.shortName || brand.name}</span>
            </div>
          ) : (
            <div key={i} className="flex flex-col items-center gap-1" aria-hidden="true">
              <span className="h-[34px] w-[34px] rounded-[22%] bg-white/15" />
              <span className="h-1.5 w-6 rounded bg-white/15" />
            </div>
          ))}
        </div>
      </Frame>}
      {view === 'app' && <Frame label={labels.app} rtl={rtl} className="bg-[#F2F6F5]">
        <div className="px-2.5 pb-2 pt-7" style={{ backgroundColor: brand.background }}>
          <div className="flex items-center gap-1.5">
            <Icon src={brand.icon} size={16} label={labels.noIcon} />
            <span className="truncate text-[10px] font-semibold text-white">{brand.name}</span>
          </div>
          <p className="mt-2 text-[11px] font-bold text-white">{labels.inbox}</p>
        </div>
        <div className="space-y-1.5 p-2">
          {[0, 1, 2].map(i => (
            <div key={i} className="flex items-center gap-1.5 rounded-lg bg-white p-1.5 shadow-sm">
              <span className="h-5 w-5 shrink-0 rounded-full" style={{ backgroundColor: i === 0 ? brand.primary : brand.accent, opacity: i === 0 ? 1 : 0.6 }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[8px] font-semibold text-[#062326]">{labels.sampleName}</span>
                <span className="block truncate text-[7px] text-[#4F6B6E]">{labels.sampleMsg}</span>
              </span>
              {i === 0 && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: brand.accent }} />}
            </div>
          ))}
        </div>
        <span className="absolute bottom-3 end-3 flex h-8 w-8 items-center justify-center rounded-full text-white shadow" style={{ backgroundColor: brand.primary }} aria-hidden="true">
          <ChatBubbleLeftRightIcon className="h-4 w-4" />
        </span>
      </Frame>}
    </div>
  )
}
