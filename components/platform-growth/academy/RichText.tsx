// Renders a lesson body parsed by lib/platform-growth/academy/core (no HTML is injected).
import { Fragment, useMemo } from 'react'
import { parseRichText, type Inline, type RichBlock } from '@/lib/platform-growth/academy/core'

function Inlines({ items }: { items: Inline[] }) {
  return (
    <>
      {items.map((i, k) => {
        if (i.t === 'br') return <br key={k} />
        if (i.t === 'bold') return <strong key={k} className="font-semibold text-ink">{i.v}</strong>
        if (i.t === 'link') return <a key={k} href={i.href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-brand-ink underline decoration-brand-teal/40 underline-offset-2 hover:decoration-brand-teal">{i.v}</a>
        return <Fragment key={k}>{i.v}</Fragment>
      })}
    </>
  )
}

export function RichText({ source, dir }: { source: string; dir?: 'rtl' | 'ltr' }) {
  const blocks = useMemo(() => parseRichText(source), [source])
  return (
    <div dir={dir} className="flex flex-col gap-4 text-[15px] leading-7 text-body">
      {blocks.map((b, k) => {
        if (b.type === 'h2' || b.type === 'h3') {
          return b.type === 'h2'
            ? <h2 key={k} className="mt-2 text-lg font-semibold text-ink"><Inlines items={b.inline} /></h2>
            : <h3 key={k} className="mt-1 text-base font-semibold text-ink"><Inlines items={b.inline} /></h3>
        }
        if (b.type === 'ul' || b.type === 'ol') {
          const Tag = b.type
          return (
            <Tag key={k} className={b.type === 'ul' ? 'flex flex-col gap-2 ps-1' : 'flex list-decimal flex-col gap-2 ps-6 marker:font-semibold marker:text-brand-ink'}>
              {b.items.map((it, j) => (
                <li key={j} className={b.type === 'ul' ? 'flex gap-3' : ''}>
                  {b.type === 'ul' && <span aria-hidden="true" className="mt-[11px] h-1.5 w-1.5 shrink-0 rounded-full bg-brand-teal" />}
                  <span><Inlines items={it} /></span>
                </li>
              ))}
            </Tag>
          )
        }
        return <p key={k}><Inlines items={(b as Extract<RichBlock, { type: 'p' }>).inline} /></p>
      })}
    </div>
  )
}
