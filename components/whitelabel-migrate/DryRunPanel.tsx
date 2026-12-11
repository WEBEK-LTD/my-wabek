// Result of an import dry run (#130): what would be created / updated / skipped, nothing written.
import { BeakerIcon } from '@heroicons/react/24/outline'
import { Badge } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/whitelabel-migrate/importers'

export interface DryRunResult {
  created: number; updated: number; skipped: number; invalid: number; limited: number
  changes?: { row: number; phone: string; name: string; fields: string[] }[]
}
type Key = keyof typeof messages.en

export function DryRunPanel({ result }: { result: DryRunResult }) {
  const { t, fmtNumber } = useT(messages)
  const tiles: [Key, number][] = [['dry_create', result.created], ['dry_update', result.updated], ['dry_skip', result.skipped + result.limited], ['dry_invalid', result.invalid]]
  return (
    <section aria-labelledby="dry-run-title" className="space-y-4" role="status">
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-bg text-violet" aria-hidden="true"><BeakerIcon className="h-5 w-5" /></span>
        <div><h3 id="dry-run-title" className="font-semibold text-ink">{t('dry_run_title')}</h3><p className="text-sm text-muted">{t('dry_run_desc')}</p></div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map(([k, n]) => (
          <div key={k} className="rounded-card bg-surface-2 p-3"><p className="text-xl font-bold text-ink tabular">{fmtNumber(n)}</p><p className="text-xs text-muted">{t(k)}</p></div>
        ))}
      </div>
      {result.limited > 0 && <p className="rounded-card bg-warning-bg p-3 text-sm text-warning">{t('dry_limited', { n: fmtNumber(result.limited) })}</p>}
      <div>
        <p className="mb-2 text-sm font-medium text-ink">{t('dry_changes')}</p>
        {!result.changes?.length ? <p className="text-sm text-muted">{t('dry_no_changes')}</p> : (
          <ul className="divide-y divide-line-soft rounded-card border border-line-soft">
            {result.changes.map(c => (
              <li key={c.row} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate"><span className="font-medium text-ink" dir="auto">{c.name || '—'}</span> <span className="text-muted" dir="ltr">+{c.phone}</span></span>
                <span className="flex flex-wrap gap-1">{c.fields.map(f => <Badge key={f} size="sm" tone="brand">{`f_${f}` in messages.en ? t(`f_${f}` as Key) : f}</Badge>)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
