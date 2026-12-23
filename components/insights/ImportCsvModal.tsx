// Import a CSV file into an endpoint that takes { rows } (companies, custom object records).
import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { ArrowUpTrayIcon, CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { Button, Modal, ProgressBar, cn } from '@/components/ui'
import { COMPANY_SIZES, parseCsv } from '@/lib/crm-companies/core'
import { importParts } from '@/lib/import-parts'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/insights/import-csv'
import { insErrorText, useInsT } from './shared'

export interface ImportCsvLabels { title: string; desc: string; pick: string; rows: (n: number) => string; run: string; done: (r: { created: number; updated: number; skipped: number }) => string; cancel: string }

type Row = Record<string, unknown>
interface CsvFile { name: string; key: string; rows: Row[]; total: number; lines: number[] }
/** What the server has answered so far; `parts` is where a stopped import goes on. */
interface Sent { parts: number; rows: number; created: number; updated: number; skipped: Array<{ row: number; error: string; field?: string }> }

const MAX_ROWS = 20000
const SHOWN_ROWS = 8
/** The server keeps at most 10,000 characters of a cell; a file with an open quote is one endless cell. */
const MAX_CELL = 10001
/** Empty where the browser has no crypto.subtle (a page without https). */
const sha256 = async (text: string) => (crypto.subtle ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), b => b.toString(16).padStart(2, '0')).join('') : '')

/** `toRow` turns a row of the file into what the endpoint takes (default: the columns as they are). */
export function ImportCsvModal({ open, onClose, endpoint, labels, onDone, toRow }: { open: boolean; onClose: () => void; endpoint: string; labels: ImportCsvLabels; onDone: () => void; toRow?: (row: Record<string, string>) => Row }) {
  const { t, fmtNumber } = useT(dict)
  const { t: ti } = useInsT()
  const [file, setFile] = useState<CsvFile | null>(null)
  const [sent, setSent] = useState<Sent | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (open) { setFile(null); setSent(null); setError('') } }, [open])

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setFile(null); setSent(null); setError('')
    const text = await f.text().catch(() => '')
    const lines: number[] = []
    const all = parseCsv(text, Infinity, lines)
    if (!all.length || text.includes('\u0000')) return setError(t('err_empty')) // zero bytes: an Excel file, not text
    const rows = all.slice(0, MAX_ROWS).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.slice(0, MAX_CELL)])))
    setFile({ name: f.name, key: await sha256(text), rows: toRow ? rows.map(toRow) : rows, total: all.length, lines })
  }

  const run = async () => {
    if (!file) return
    const parts = importParts(file.rows)
    let sum: Sent = sent || { parts: 0, rows: 0, created: 0, updated: 0, skipped: [] }
    setSent(sum); setRunning(true); setError('')
    try {
      while (sum.parts < parts.length) {
        const rows = parts[sum.parts]
        const { data: r } = await axios.post(endpoint, { rows, first_row: sum.rows + 1, import_key: file.key })
        sum = { parts: sum.parts + 1, rows: sum.rows + rows.length, created: sum.created + r.created, updated: sum.updated + r.updated, skipped: [...sum.skipped, ...r.skipped] }
        setSent(sum)
      }
    } catch (e) {
      const stopped = sum.parts ? t('err_stopped', { done: fmtNumber(sum.rows), total: fmtNumber(file.rows.length) }) : ''
      setError([insErrorText(e, ti), stopped].filter(Boolean).join('\n'))
    } finally {
      setRunning(false)
      if (sum.parts) onDone()
    }
  }

  const over = file ? file.total - file.rows.length : 0
  const finished = !!file && !running && !error && sent?.rows === file.rows.length
  const reasons = useMemo(() => {
    const groups = new Map<string, { text: string; rows: number[] }>()
    for (const s of sent?.skipped || []) {
      const key = `x_${s.error}` as keyof typeof dict.en
      const text = t(key in dict.en ? key : 'x_other', { field: s.field || '', sizes: COMPANY_SIZES.map(x => `\u2066${x}\u2069`).join(', ') })
      const g = groups.get(text) || { text, rows: [] }
      g.rows.push(file?.lines[s.row - 1] || s.row)
      groups.set(text, g)
    }
    return Array.from(groups.values()).sort((a, b) => b.rows.length - a.rows.length)
  }, [sent, file, t])
  const saved = !!sent && sent.created + sent.updated > 0
  const planLimit = !!sent?.skipped.some(s => s.error === 'plan_limit')

  return (
    <Modal open={open} onClose={() => { if (!running) onClose() }} title={labels.title} description={labels.desc} icon={ArrowUpTrayIcon} size="md"
      footer={finished ? <Button onClick={onClose}>{t('done')}</Button> : (
        <>
          <Button variant="secondary" onClick={onClose} disabled={running}>{labels.cancel}</Button>
          <Button loading={running} disabled={!file} onClick={run}>{sent?.parts && !running ? t('continue_import') : labels.run}</Button>
        </>
      )}>
      <div className="space-y-4">
        {!finished && (
          <label className={cn('flex flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-line bg-surface-2 px-4 py-8 text-center', running ? 'opacity-60' : 'cursor-pointer hover:border-line-strong')}>
            <ArrowUpTrayIcon className="h-6 w-6 text-muted" aria-hidden="true" />
            <span className="max-w-full break-words text-sm font-medium text-ink" dir="auto">{file?.name || labels.pick}</span>
            {file && <span className="text-xs text-muted">{labels.rows(file.rows.length)}</span>}
            <input type="file" accept=".csv,text/csv" className="sr-only" disabled={running} onChange={e => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        )}
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger-bg px-3.5 py-3 text-sm text-danger">
            <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" /><span className="whitespace-pre-line">{error}</span>
          </div>
        )}
        {!finished && over > 0 && file && <p className="rounded-xl bg-warning-bg px-3.5 py-3 text-sm text-warning">{t('over', { total: fmtNumber(file.total), max: fmtNumber(MAX_ROWS), n: fmtNumber(over) })}</p>}
        {running && sent && file && (
          <ProgressBar label={t('importing')} value={sent.rows} max={file.rows.length} valueText={`${fmtNumber(sent.rows)} / ${fmtNumber(file.rows.length)}`} showValue />
        )}
        {finished && sent && (
          <div className={cn('flex items-start gap-2 rounded-xl px-3.5 py-3 text-sm', saved ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning')} role="status">
            {saved ? <CheckCircleIcon className="h-5 w-5 shrink-0" aria-hidden="true" /> : <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />}
            <span>{labels.done({ created: sent.created, updated: sent.updated, skipped: sent.skipped.length + over })}</span>
          </div>
        )}
        {finished && (reasons.length > 0 || over > 0) && (
          <div>
            <p className="mb-2 text-sm font-medium text-ink">{t('left_out')}</p>
            <ul className="divide-y divide-line-soft rounded-card border border-line text-sm">
              {reasons.map(r => (
                <li key={r.text} className="flex items-start justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-body">{r.text}</span>
                    <span className="block text-xs text-muted">
                      {t(r.rows.length > SHOWN_ROWS ? 'rows_more' : 'rows', { list: r.rows.slice(0, SHOWN_ROWS).join(', '), n: fmtNumber(r.rows.length - SHOWN_ROWS) })}
                    </span>
                  </span>
                  <span className="font-medium tabular text-ink">{fmtNumber(r.rows.length)}</span>
                </li>
              ))}
              {over > 0 && (
                <li className="flex items-start justify-between gap-3 px-3 py-2">
                  <span className="text-body">{t('x_over', { max: fmtNumber(MAX_ROWS) })}</span><span className="font-medium tabular text-ink">{fmtNumber(over)}</span>
                </li>
              )}
            </ul>
          </div>
        )}
        {finished && planLimit && (
          <div className="flex flex-col items-start gap-3 rounded-card bg-warning-bg p-3 text-sm text-warning">
            <p>{t('limit_note')}</p>
            <Button size="sm" variant="dark" href="/dashboard/billing">{t('upgrade')}</Button>
          </div>
        )}
      </div>
    </Modal>
  )
}
