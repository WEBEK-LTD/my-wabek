// WhatsApp-style rendering of the message bubble and the Flow screens, built
// from the real Flow JSON (what is published), in the flow's own language.
import React from 'react'
import { CalendarDaysIcon, ChevronDownIcon, ArrowTopRightOnSquareIcon, XMarkIcon, BoltIcon } from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'

type Comp = Record<string, any> & { type: string }
interface Screen { id: string; title: string; terminal?: boolean; layout?: { children?: Comp[] } }

const dirOf = (lang: string) => (lang === 'ar' ? 'rtl' : 'ltr')

/** The message that carries the flow button. */
export function MessageBubble({ header, body, cta, lang }: { header?: string | null; body?: string | null; cta?: string | null; lang: string }) {
  return (
    <div className="rounded-card bg-[#E9E2D7] p-4 dark:bg-[#0B141A]" style={{ backgroundImage: 'radial-gradient(rgba(0,0,0,.05) 1px, transparent 1px)', backgroundSize: '14px 14px' }} dir={dirOf(lang)}>
      <div className="max-w-[300px] overflow-hidden rounded-2xl rounded-ss-md bg-white shadow-sm dark:bg-[#1F2C34]">
        <div className="p-3">
          {header && <p className="mb-1 font-bold text-[#111B21] dark:text-[#E9EDEF]" dir="auto">{header}</p>}
          <p className="whitespace-pre-wrap text-sm text-[#111B21] dark:text-[#E9EDEF]" dir="auto">{body || '…'}</p>
          <p className="mt-1 text-end text-[10px] text-[#667781] dark:text-[#8696A0]">12:00</p>
        </div>
        <div className="flex items-center justify-center gap-1.5 border-t border-black/5 py-2.5 text-sm font-medium text-[#00A5F4] dark:border-white/10 dark:text-[#53BDEB]">
          <ArrowTopRightOnSquareIcon className="h-4 w-4" aria-hidden="true" />
          <span dir="auto">{cta || '…'}</span>
        </div>
      </div>
    </div>
  )
}

function fill(text: unknown, sample: Record<string, string>): string {
  return String(text ?? '').replace(/\$\{data\.([a-zA-Z0-9_]+)\}/g, (_m, k) => sample[k] ?? '')
}

function FieldBox({ label, children, icon: Icon = ChevronDownIcon, tall }: { label: string; children?: React.ReactNode; icon?: React.ElementType | null; tall?: boolean }) {
  return (
    <div className={cn('relative rounded-lg border border-[#D1D7DB] px-3 pb-2 pt-3.5 dark:border-[#3B4A54]', tall && 'min-h-[64px]')}>
      <span className="absolute -top-2 start-2 bg-white px-1 text-[10px] font-medium text-[#667781] dark:bg-[#111B21] dark:text-[#8696A0]" dir="auto">
        {label}
      </span>
      <div className="flex items-center justify-between gap-2 text-[13px] text-[#8696A0]">
        <span className="truncate" dir="auto">{children}</span>
        {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
      </div>
    </div>
  )
}

function Component({ c, sample, optionalLabel }: { c: Comp; sample: Record<string, string>; optionalLabel: string }) {
  const label = String(c.label ?? '')
  const lbl = c.required === false && c.type !== 'Footer' ? `${label} (${optionalLabel})` : label
  switch (c.type) {
    case 'TextHeading': return <p className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF]" dir="auto">{fill(c.text, sample)}</p>
    case 'TextSubheading': return <p className="text-[15px] font-semibold text-[#111B21] dark:text-[#E9EDEF]" dir="auto">{fill(c.text, sample)}</p>
    case 'TextBody': case 'TextCaption': return <p className="text-sm text-[#3B4A54] dark:text-[#D1D7DB]" dir="auto">{fill(c.text, sample)}</p>
    case 'Dropdown': {
      const src = Array.isArray(c['data-source']) ? c['data-source'] as { title: string }[] : null
      const first = src?.[0]?.title ?? sample[`__${c.name}`] ?? ''
      return <FieldBox label={lbl}>{first}</FieldBox>
    }
    case 'DatePicker': return <FieldBox label={lbl} icon={CalendarDaysIcon}>{sample.__date ?? ''}</FieldBox>
    case 'TextInput': return <FieldBox label={lbl} icon={null}>{''}</FieldBox>
    case 'TextArea': return <FieldBox label={lbl} icon={null} tall>{''}</FieldBox>
    default: return null
  }
}

/** One phone-sized card per screen. `sample` fills ${data.x} references. */
export function FlowScreens({ json, lang, sample, optionalLabel, screenLabel, liveLabel }: {
  json: { screens?: Screen[]; data_api_version?: string } | null
  lang: string
  sample: Record<string, string>
  optionalLabel: string
  screenLabel: (n: number) => string
  liveLabel: string
}) {
  const screens = json?.screens || []
  return (
    <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
      {screens.map((s, i) => {
        const children = s.layout?.children || []
        const footer = children.find(c => c.type === 'Footer')
        const live = footer?.['on-click-action']?.name === 'data_exchange'
        return (
          <div key={s.id} className="w-[250px] shrink-0 snap-start">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
              <span className="tabular">{screenLabel(i + 1)}</span>
              {live && <span className="inline-flex items-center gap-1 rounded-full bg-chip px-2 py-0.5 text-[10px] text-brand-ink"><BoltIcon className="h-3 w-3" aria-hidden="true" />{liveLabel}</span>}
            </p>
            <div className="flex h-[440px] flex-col overflow-hidden rounded-[26px] border-[6px] border-[#1B2B33] bg-white shadow-card dark:border-[#2A3942] dark:bg-[#111B21]" dir={dirOf(lang)}>
              <div className="flex items-center gap-2 border-b border-[#E9EDEF] px-3 py-2.5 dark:border-[#2A3942]">
                <XMarkIcon className="h-4 w-4 text-[#54656F] dark:text-[#AEBAC1]" aria-hidden="true" />
                <p className="truncate text-sm font-semibold text-[#111B21] dark:text-[#E9EDEF]" dir="auto">{s.title}</p>
              </div>
              <div className="flex flex-1 flex-col gap-3.5 overflow-hidden px-3.5 py-4">
                {children.filter(c => c.type !== 'Footer').map((c, j) => <Component key={j} c={c} sample={sample} optionalLabel={optionalLabel} />)}
              </div>
              {footer && (
                <div className="border-t border-[#E9EDEF] p-3 dark:border-[#2A3942]">
                  <div className="rounded-full bg-[#00A884] py-2 text-center text-sm font-semibold text-white dark:text-[#111B21]" dir="auto">{String(footer.label ?? '')}</div>
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
