// Who receives a campaign: all contacts, a segment, tags, lifecycle stages or
// RFM groups — with a live count of the people it reaches now.
import { useEffect, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { CheckIcon, UsersIcon } from '@heroicons/react/24/outline'
import { Field, SearchInput, Select, Skeleton, Tabs, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-editor'
import listMessages from '@/locales/dashboard/channels/email-marketing'
import { audienceComplete, type AudienceSpec, type AudienceType } from '@/lib/email-marketing/core'

type Key = keyof typeof messages.en
type LKey = keyof typeof listMessages.en

export interface AudienceOptions {
  segments: { id: string; name: string; contact_count: number }[]
  tags: { tag: string; count: number }[]
  stages: string[]
  rfm: Record<string, number>
  with_email: number
}

export const useAudienceOptions = () =>
  useQuery<AudienceOptions>('email-mkt-audience', () => axios.get('/api/email-marketing/audience').then(r => r.data), { staleTime: 60000 })

/** More than this many: the others by search. */
const SHOWN_TAGS = 40
const TYPES: AudienceType[] = ['all', 'segment', 'tags', 'lifecycle', 'rfm']

function Chip({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick}
      className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium transition',
        on ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line bg-surface text-body hover:border-line-strong',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal disabled:opacity-60')}>
      {on && <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />}{children}
    </button>
  )
}

export function AudiencePicker({ value, onChange, disabled, onCount }: { value: AudienceSpec; onChange: (a: AudienceSpec) => void; disabled?: boolean; onCount?: (n: number | null) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tl } = useT(listMessages)
  const opts = useAudienceOptions()
  const [count, setCount] = useState<{ n: number; sample: { name: string | null; email: string }[] } | null>(null)
  const [counting, setCounting] = useState(false)
  const key = JSON.stringify(value)

  useEffect(() => {
    if (!audienceComplete(value)) { setCount(null); onCount?.(null); return }
    let live = true
    setCounting(true)
    const timer = setTimeout(() => {
      axios.post('/api/email-marketing/audience', { audience: value })
        .then(r => { if (live) { setCount({ n: r.data.count, sample: r.data.sample || [] }); onCount?.(r.data.count) } })
        .catch(() => { if (live) { setCount(null); onCount?.(null) } })
        .finally(() => { if (live) setCounting(false) })
    }, 400)
    return () => { live = false; clearTimeout(timer) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (list: string[] | undefined, v: string) => (list || []).includes(v) ? (list || []).filter(x => x !== v) : [...(list || []), v]
  const o = opts.data
  // The tags that are chosen first, whatever their place in the list; the rest by search.
  const [find, setFind] = useState('')
  const chosen = value.tags || []
  const others = (o?.tags || []).filter(x => !chosen.includes(x.tag))
  const found = others.filter(x => x.tag.toLowerCase().includes(find.trim().toLowerCase()))
  const tags = [...chosen.map(tag => ({ tag, count: o?.tags.find(x => x.tag === tag)?.count ?? null })), ...found.slice(0, SHOWN_TAGS)]
  const segmentGone = value.type === 'segment' && !!value.segment_id && !!o && !o.segments.some(s => s.id === value.segment_id)

  return (
    <div className="flex flex-col gap-4">
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        <Tabs size="sm" variant="segmented" value={value.type} aria-label={t('aud_title')}
          onChange={id => !disabled && onChange({ type: id as AudienceType })}
          tabs={TYPES.map(id => ({ id, label: t(`aud_${id}` as Key), disabled }))} />
      </div>

      {opts.isLoading && value.type !== 'all' ? <Skeleton lines={2} /> : (
        <>
          {value.type === 'segment' && (o?.segments.length ? (
            <Field label={t('aud_segment')} error={segmentGone ? t('aud_segment_gone') : undefined}>
              <Select value={segmentGone ? '' : value.segment_id || ''} disabled={disabled} placeholder={t('aud_pick_segment')}
                onChange={e => onChange({ type: 'segment', segment_id: e.target.value || undefined })}
                options={o.segments.map(s => ({ value: s.id, label: s.name }))} />
            </Field>
          ) : <p className="text-sm text-muted">{t('aud_no_segments')}</p>)}

          {value.type === 'tags' && (o?.tags.length || chosen.length ? (
            <div className="flex flex-col gap-3">
              <Tabs size="sm" variant="segmented" value={value.tag_operator || 'any'} aria-label={t('aud_tags')}
                onChange={v => !disabled && onChange({ ...value, tag_operator: v === 'all' ? 'all' : 'any' })}
                tabs={[{ id: 'any', label: t('aud_tag_any') }, { id: 'all', label: t('aud_tag_all') }]} />
              {others.length > SHOWN_TAGS && <SearchInput value={find} onChange={setFind} placeholder={t('aud_tag_search')} aria-label={t('aud_tag_search')} className="sm:max-w-xs" />}
              <div className="flex flex-wrap gap-2">
                {tags.map(x => (
                  <Chip key={x.tag} disabled={disabled} on={(value.tags || []).includes(x.tag)} onClick={() => onChange({ ...value, tags: toggle(value.tags, x.tag) })}>
                    <bdi>{x.tag}</bdi>{x.count !== null && <span className="text-xs text-muted">{fmtNumber(x.count)}</span>}
                  </Chip>
                ))}
              </div>
              {found.length > SHOWN_TAGS && <p className="text-xs text-muted">{t('aud_tag_more', { n: fmtNumber(found.length - SHOWN_TAGS) })}</p>}
              {find.trim() && !found.length && <p className="text-xs text-muted">{t('aud_tag_none')}</p>}
            </div>
          ) : <p className="text-sm text-muted">{t('aud_no_tags')}</p>)}

          {value.type === 'lifecycle' && (
            <div className="flex flex-wrap gap-2">
              {(o?.stages || []).map(s => (
                <Chip key={s} disabled={disabled} on={(value.stages || []).includes(s)} onClick={() => onChange({ ...value, stages: toggle(value.stages, s) })}>
                  {t(`stage_${s}` as Key)}
                </Chip>
              ))}
            </div>
          )}

          {value.type === 'rfm' && (
            Object.values(o?.rfm || {}).some(n => n > 0) ? (
              <div className="flex flex-wrap gap-2">
                {Object.entries(o?.rfm || {}).map(([b, n]) => (
                  <Chip key={b} disabled={disabled || n === 0} on={(value.rfm || []).includes(b)} onClick={() => onChange({ ...value, rfm: toggle(value.rfm, b) })}>
                    {tl(`rfm_${b}` as LKey)}<span className="text-xs text-muted">{fmtNumber(n)}</span>
                  </Chip>
                ))}
              </div>
            ) : <p className="text-sm text-muted">{tl('aud_no_orders')}</p>
          )}
        </>
      )}

      <div className="flex items-start gap-3 rounded-xl border border-line-soft bg-surface-2 px-4 py-3" aria-live="polite">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-chip text-brand-ink"><UsersIcon className="h-4 w-4" aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">
            {!audienceComplete(value) ? t('aud_incomplete') : counting && !count ? t('aud_counting') : count ? (count.n ? t('aud_count', { n: fmtNumber(count.n) }) : t('aud_count_none')) : '—'}
          </p>
          {count && count.sample.length > 0 && (
            <p className="mt-0.5 truncate text-xs text-muted">{t('aud_sample', { list: count.sample.map(s => `\u2068${s.name || s.email}\u2069`).join(', ') })}</p>
          )}
        </div>
      </div>
    </div>
  )
}
