import React, { useEffect } from 'react'
import Link from 'next/link'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { LegalLayout } from '@/components/marketing/LegalLayout'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'
import { legalContent } from '@/lib/legal-content'
import type { LegalBlock, LegalContent, LegalContentId } from '@/lib/legal-content'
import { LEGAL_UPDATED, legalUpdatedLabel } from '@/lib/legal-i18n'

// Inline markup used in lib/legal-content*.ts: **bold**, [label](url) and bare e-mail addresses.
const TOKEN = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g

function inline(text: string): React.ReactNode[] {
  return text.split(TOKEN).filter(Boolean).map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{inline(part.slice(2, -2))}</strong>
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part)
    if (link) {
      const [, label, href] = link
      return href.startsWith('/')
        ? <Link key={i} href={href}>{label}</Link>
        : <a key={i} href={href} target="_blank" rel="noopener noreferrer">{label}</a>
    }
    if (/^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(part)) return <a key={i} href={`mailto:${part}`} dir="ltr">{part}</a>
    return <React.Fragment key={i}>{part}</React.Fragment>
  })
}

function Block({ block }: { block: LegalBlock }) {
  if ('p' in block) return <p>{inline(block.p)}</p>
  if ('h3' in block) return <h3>{inline(block.h3)}</h3>
  if ('ul' in block) return <ul>{block.ul.map((li, i) => <li key={i}>{inline(li)}</li>)}</ul>
  if ('note' in block) {
    return (
      <div className="icard">
        <div className="icard-i" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" /></svg>
        </div>
        <p>{inline(block.note)}</p>
      </div>
    )
  }
  return (
    <div className="ftable">
      <table>
        <thead><tr>{block.table.head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
        <tbody>
          {block.table.rows.map((row, r) => (
            <tr key={r}>{row.map((cell, c) => <td key={c}>{c === 0 ? <strong>{inline(cell)}</strong> : inline(cell)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Section labels for LegalLayout's navigation (headings without their numbers). */
export function legalToc(doc: LegalContent): string[] {
  return doc.sections.map(s => s.h)
}

/** Renders a document from lib/legal-content.ts inside LegalLayout. */
export function LegalDocument({ doc, footer }: { doc: LegalContent; footer: React.ReactNode }) {
  return (
    <>
      {doc.sections.map((section, i) => (
        <div className="sec" key={i}>
          <h2 className="st">{i + 1}. {section.h}</h2>
          {section.blocks.map((block, j) => <Block key={j} block={block} />)}
        </div>
      ))}
      <div className="lfooter">
        <p className="text-xs text-muted">{footer}</p>
      </div>
    </>
  )
}

/** "© 2026 WEBEK LTD — WABEK. All rights reserved." */
export function legalCopyright(rights: string, brand = 'WABEK'): string {
  return `© ${new Date().getFullYear()} WEBEK LTD — ${brand}. ${rights}`
}

/** A whole /legal/privacy, /legal/terms or /legal/refund page. */
export function LegalDocumentPage({ id }: { id: LegalContentId }) {
  const { brandName } = useWhiteLabel()
  const name = brandName || 'WABEK'
  const { lang, dir } = useT(messages)
  const doc = legalContent(id, lang)
  const active = `/legal/${id}`
  useActiveLegalChipIntoView(active, lang)

  return (
    <LegalLayout
      lang={lang}
      dir={dir}
      toc={legalToc(doc)}
      active={active}
      headTitle={`${doc.title} | ${name}`}
      eyebrow={doc.eyebrow}
      title={doc.title}
      description={doc.intro}
      updated={<time dateTime={LEGAL_UPDATED}>{legalUpdatedLabel(lang)}</time>}
      meta={<span className="rounded-full bg-chip px-3 py-1 text-xs font-medium text-chip-ink" dir="ltr">WEBEK LTD</span>}
    >
      <LegalDocument doc={doc} footer={legalCopyright(doc.rights)} />
    </LegalLayout>
  )
}

/**
 * On narrow screens the row of document chips at the top of a legal page
 * scrolls sideways; bring the current document's chip into view.
 */
export function useActiveLegalChipIntoView(active: string, lang: string) {
  useEffect(() => {
    // After layout: the chips change width when the language (and direction) changes.
    const frame = requestAnimationFrame(() => {
      const chip = document.querySelector<HTMLElement>(`header nav a[aria-current="page"][href="${active}"]`)
      const row = chip?.parentElement
      if (!chip || !row || row.scrollWidth <= row.clientWidth) return
      // Horizontal only (scrollIntoView could also scroll the page); works for LTR and RTL.
      const r = row.getBoundingClientRect()
      const c = chip.getBoundingClientRect()
      row.scrollLeft += (c.left + c.width / 2) - (r.left + r.width / 2)
    })
    return () => cancelAnimationFrame(frame)
  }, [active, lang])
}
