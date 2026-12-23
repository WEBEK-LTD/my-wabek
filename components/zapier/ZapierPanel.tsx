// Zapier / Make: how to connect, active REST-hook subscriptions, trigger / action catalog.
import { useState } from 'react'
import Link from 'next/link'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useMutation, useQueryClient } from 'react-query'
import {
  BoltIcon, CheckIcon, ClipboardDocumentIcon, KeyIcon, LinkIcon, PauseIcon, PlayIcon, PuzzlePieceIcon, TrashIcon, ArrowRightIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Tabs, Tooltip, cn } from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/zapier'
import { errKey, apiCode, trKey, trDescKey, type Key, type Overview, type RestHook } from './shared'

const SOURCE_TONE: Record<RestHook['source'], 'warning' | 'violet' | 'neutral'> = { zapier: 'warning', make: 'violet', rest_hook: 'neutral' }

export function ZapierPanel({ data, canEdit }: { data: Overview; canEdit: boolean }) {
  const { t, fmtRelative, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const [copied, setCopied] = useState(false)
  const [removing, setRemoving] = useState<RestHook | null>(null)
  const [tab, setTab] = useState('triggers')

  const copy = async () => {
    try { await navigator.clipboard.writeText(data.base_url); setCopied(true); setTimeout(() => setCopied(false), 1800) } catch { /* clipboard blocked */ }
  }
  const toggle = useMutation((h: RestHook) => axios.put('/api/zapier/hooks', { id: h.id, is_active: !h.is_active }), {
    onSuccess: () => { qc.invalidateQueries('zapier-overview'); toast.success(t('updated')) },
    onError: e => { toast.error(t(errKey(apiCode(e).code))) },
  })
  const remove = useMutation((h: RestHook) => axios.delete('/api/zapier/hooks', { params: { id: h.id } }), {
    onSuccess: () => { qc.invalidateQueries('zapier-overview'); toast.success(t('removed')); setRemoving(null) },
    onError: e => { toast.error(t(errKey(apiCode(e).code))) },
  })

  const status = (h: RestHook) => {
    if (!h.is_active) return (
      <span className="inline-flex flex-col items-start gap-1">
        <Badge tone="neutral" dot>{t('st_paused')}</Badge>
        {!!h.waiting && <span className="text-xs text-muted">{t('waiting_n', { n: fmtNumber(h.waiting) })}</span>}
      </span>
    )
    if (h.failure_count > 0) return <Badge tone="danger" dot>{t('st_failing', { n: fmtNumber(h.failure_count) })}</Badge>
    if (!h.last_triggered_at) return <Badge tone="info" dot>{t('st_never')}</Badge>
    return <Badge tone="success" dot pulse>{t('st_ok')}</Badge>
  }

  const steps = [
    { n: 1, title: t('step1_t'), body: <>{t('step1_d')} <Link href="/dashboard/api-keys" className="inline-flex items-center gap-1 font-medium text-link hover:text-link-hover">{t('step1_cta')}<ArrowRightIcon className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" /></Link></> },
    { n: 2, title: t('step2_t'), body: (
      <>
        <span>{t('step2_d')}</span>
        <span className="mt-2 flex min-w-0 items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pe-1.5 ps-3">
          <code dir="ltr" className="min-w-0 flex-1 truncate text-[13px] text-ink">{data.base_url}</code>
          <Button size="xs" variant="secondary" icon={copied ? CheckIcon : ClipboardDocumentIcon} onClick={copy}>{copied ? t('copied') : t('copy')}</Button>
        </span>
      </>
    ) },
    { n: 3, title: t('step3_t'), body: t('step3_d') },
  ]

  return (
    <div className="flex flex-col gap-6">
      <Card padding="none">
        <SectionHeader title={t('connect_title')} subtitle={t('connect_sub')} icon={BoltIcon} tone="warning" />
        <ol className="grid gap-px bg-line-soft md:grid-cols-3">
          {steps.map(s => (
            <li key={s.n} className="flex min-w-0 gap-3 bg-surface px-5 py-5 sm:px-6">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-chip text-[13px] font-semibold text-chip-ink" aria-hidden="true">{s.n}</span>
              <div className="flex min-w-0 flex-col text-sm leading-relaxed text-body">
                <span className="mb-0.5 font-semibold text-ink">{s.title}</span>
                {s.body}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Card padding="none">
        <SectionHeader title={t('subs_title')} subtitle={t('subs_sub')} icon={LinkIcon} />
        <DataTable<RestHook> rows={data.hooks} rowKey={h => h.id} minWidth={640} caption={t('subs_title')}
          empty={<EmptyState icon={PuzzlePieceIcon} title={t('subs_empty_t')} description={t('subs_empty_d')} />}
          columns={[
            { key: 'app', header: t('col_app'), cell: h => <Badge tone={SOURCE_TONE[h.source]}>{t(`src_${h.source}` as Key)}</Badge> },
            { key: 'trigger', header: t('col_trigger'), cell: h => <span className="font-medium text-ink">{(messages.en as Record<string, string>)[trKey(h.event)] ? t(trKey(h.event)) : h.event}</span> },
            { key: 'host', header: t('col_endpoint'), hideBelow: 'lg', cell: h => <bdi dir="ltr" className="text-[13px] text-muted">{h.target_host || '—'}</bdi> },
            { key: 'last', header: t('col_last'), hideBelow: 'md', cell: h => (
              <span className="text-[13px] text-muted" title={h.last_error || undefined}>{fmtRelative(h.last_triggered_at)}</span>
            ) },
            { key: 'status', header: t('col_status'), cell: status },
            { key: 'actions', header: <span className="sr-only">{t('col_actions')}</span>, align: 'end', cell: h => canEdit ? (
              <span className="inline-flex items-center gap-1">
                <Tooltip content={h.is_active ? t('pause') : t('resume')}>
                  <Button size="icon-sm" variant="ghost" icon={h.is_active ? PauseIcon : PlayIcon} aria-label={h.is_active ? t('pause') : t('resume')}
                    loading={toggle.isLoading && toggle.variables?.id === h.id} onClick={() => toggle.mutate(h)} />
                </Tooltip>
                <Tooltip content={t('remove')}>
                  <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove')} onClick={() => setRemoving(h)} className="text-danger" />
                </Tooltip>
              </span>
            ) : null },
          ]} />
      </Card>

      <Card padding="none">
        <SectionHeader title={t('catalog_title')} subtitle={t('catalog_sub')} icon={PuzzlePieceIcon} tone="violet"
          action={<Tabs size="sm" variant="segmented" value={tab} onChange={setTab} tabs={[{ id: 'triggers', label: t('tab_triggers'), count: data.triggers.length }, { id: 'actions', label: t('tab_actions'), count: data.actions.length }]} />} />
        {tab === 'triggers' ? (
          <ul className="grid gap-px bg-line-soft sm:grid-cols-2 xl:grid-cols-3">
            {data.triggers.map(tr => (
              <li key={tr.key} className="flex min-w-0 flex-col gap-1 bg-surface px-5 py-4">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{t(trKey(tr.key))}</span>
                  {tr.requires && <Badge size="sm" tone="neutral">{t('needs', { f: t(`req_${tr.requires}` as Key) })}</Badge>}
                </span>
                <span className="text-[13px] leading-relaxed text-muted">{t(trDescKey(tr.key))}</span>
                <code dir="ltr" className="self-start rounded-md bg-surface-2 px-1.5 py-0.5 text-[11.5px] text-muted">{tr.key}</code>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="divide-y divide-line-soft">
            {data.actions.map(a => (
              <li key={a.key} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{t(`ac_${a.key}` as Key)}</p>
                  <p className="text-[13px] leading-relaxed text-muted">{t(`ac_${a.key}_d` as Key)}</p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <code dir="ltr" className="rounded-md bg-surface-2 px-2 py-1 text-[12px] text-ink"><span className="font-semibold text-brand-ink">{a.method}</span> {a.path}</code>
                  <Badge size="sm" tone="neutral" icon={KeyIcon}>{t('scope_label', { s: a.scope })}</Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} destructive loading={remove.isLoading}
        title={t('remove_title')} description={t('remove_desc')} confirmLabel={t('remove')} cancelLabel={t('cancel')}
        onConfirm={() => { if (removing) remove.mutate(removing) }} />
    </div>
  )
}

export function LockedNote({ text }: { text: string }) {
  const { t } = useT(messages)
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body')}>
      <span>{text}</span>
      <Link href="/dashboard/billing" className="font-medium text-link hover:text-link-hover">{t('upgrade_cta')}</Link>
    </div>
  )
}
