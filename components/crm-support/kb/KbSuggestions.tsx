// Inbox composer strip: knowledge base answers for the customer's latest
// message(s). Clicking one puts its text in the composer (nothing is sent).
import { useMemo, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { BookOpenIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Button, Tooltip } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'

interface Suggestion { id: string; title: string; snippet: string; text: string; url: string | null }
interface ThreadMessage { direction?: string; content?: string | null; type?: string | null }

const MEDIA = /^\[[a-z_]+\]$/i

/** Text of the customer's trailing inbound messages (they spoke last), or ''. */
export function trailingInboundText(thread: ThreadMessage[]): string {
  const out: string[] = []
  for (let i = thread.length - 1; i >= 0 && out.length < 3; i--) {
    const m = thread[i]
    if (m.direction !== 'inbound') break
    const c = String(m.content || '').trim()
    if (c && !MEDIA.test(c)) out.unshift(c)
  }
  return out.join('\n').slice(0, 1000)
}

export function KbSuggestions({ thread, onInsert }: { thread: ThreadMessage[]; onInsert: (text: string) => void }) {
  const { t } = useT(messages)
  const q = useMemo(() => trailingInboundText(thread), [thread])
  const [hiddenFor, setHiddenFor] = useState<string | null>(null)
  const { data } = useQuery<{ suggestions: Suggestion[] }>(['crm-kb-suggest', q],
    () => axios.get('/api/crm/kb/suggest', { params: { q } }).then(r => r.data),
    { enabled: !!q && q.length >= 3, staleTime: 120_000, retry: false })
  const items = data?.suggestions || []
  if (!q || hiddenFor === q || !items.length) return null

  return (
    <div className="mb-2 rounded-2xl border border-line bg-surface-2 px-3 py-2" aria-label={t('sugg_title')}>
      <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold text-chip-ink">
        <BookOpenIcon className="h-4 w-4" aria-hidden="true" />
        <span className="flex-1">{t('sugg_title')}</span>
        <Tooltip content={t('sugg_dismiss')}>
          <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('sugg_dismiss')} className="h-6 w-6" onClick={() => setHiddenFor(q)} />
        </Tooltip>
      </div>
      <ul className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
        {items.map(s => (
          <li key={s.id} className="shrink-0">
            <button type="button" onClick={() => onInsert(s.text)} aria-label={t('sugg_insert_x', { name: s.title })}
              className="flex w-[220px] flex-col gap-0.5 rounded-xl border border-line bg-surface px-3 py-2 text-start transition hover:border-brand-teal hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal">
              <span className="line-clamp-1 text-[13px] font-semibold text-ink" dir="auto">{s.title}</span>
              <span className="line-clamp-2 text-xs leading-snug text-muted" dir="auto">{s.snippet}</span>
              <span className="mt-0.5 text-[11px] font-semibold text-link">{t('sugg_use')}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default KbSuggestions
