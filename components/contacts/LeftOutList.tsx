import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/insights/import-csv'

const SHOWN_ROWS = 8
/** `rows`: places in the file (the first few are named); `n`: how many, when not all places are known. */
export interface LeftOutGroup { text: string; rows?: number[]; n?: number }

/** What an import did not save: one line per reason, with the first rows it applies to. */
export function LeftOutList({ groups, className }: { groups: LeftOutGroup[]; className?: string }) {
  const { t, fmtNumber } = useT(dict)
  const shown = groups.map(g => ({ text: g.text, rows: g.rows || [], n: g.n ?? g.rows?.length ?? 0 })).filter(g => g.n > 0).sort((a, b) => b.n - a.n)
  if (!shown.length) return null
  return (
    <div className={className}>
      <p className="mb-2 text-start text-sm font-medium text-ink">{t('left_out')}</p>
      <ul className="divide-y divide-line-soft rounded-card border border-line text-start text-sm">
        {shown.map(g => (
          <li key={g.text} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block text-body">{g.text}</span>
              {g.rows.length > 0 && (
                <span className="block text-xs text-muted">
                  {t(g.n > SHOWN_ROWS ? 'rows_more' : 'rows', { list: [...g.rows].sort((a, b) => a - b).slice(0, SHOWN_ROWS).join(', '), n: fmtNumber(g.n - SHOWN_ROWS) })}
                </span>
              )}
            </span>
            <span className="font-medium tabular text-ink">{fmtNumber(g.n)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
