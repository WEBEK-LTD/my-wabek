// Import a CSV file into an endpoint that takes { csv } (companies, custom object records).
import React, { useEffect, useState } from 'react'
import { useMutation } from 'react-query'
import axios from 'axios'
import { ArrowUpTrayIcon, CheckCircleIcon } from '@heroicons/react/24/outline'
import { Button, Modal } from '@/components/ui'
import { parseCsv } from '@/lib/crm-companies/core'

export interface ImportCsvLabels { title: string; desc: string; pick: string; rows: (n: number) => string; run: string; done: (r: { created: number; updated: number; skipped: number }) => string; cancel: string; error: string }

export function ImportCsvModal({ open, onClose, endpoint, labels, onDone }: { open: boolean; onClose: () => void; endpoint: string; labels: ImportCsvLabels; onDone: () => void }) {
  const [csv, setCsv] = useState('')
  const [rows, setRows] = useState(0)
  const [result, setResult] = useState<{ created: number; updated: number; skipped: Array<{ row: number; error: string }> } | null>(null)
  useEffect(() => { if (open) { setCsv(''); setRows(0); setResult(null) } }, [open])
  const run = useMutation(() => axios.post(endpoint, { csv }).then(r => r.data), { onSuccess: d => { setResult(d); onDone() } })
  const onFile = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    setCsv(text); setRows(parseCsv(text).length); setResult(null)
  }
  return (
    <Modal open={open} onClose={onClose} title={labels.title} description={labels.desc} icon={ArrowUpTrayIcon} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{labels.cancel}</Button>{!result && <Button loading={run.isLoading} disabled={!rows} onClick={() => run.mutate()}>{labels.run}</Button>}</>}>
      <div className="space-y-4">
        <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-line bg-surface-2 px-4 py-8 text-center hover:border-line-strong">
          <ArrowUpTrayIcon className="h-6 w-6 text-muted" aria-hidden="true" />
          <span className="text-sm font-medium text-ink">{labels.pick}</span>
          {rows > 0 && <span className="text-xs text-muted">{labels.rows(rows)}</span>}
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={e => onFile(e.target.files?.[0])} />
        </label>
        {run.isError && <p role="alert" className="text-sm text-danger">{labels.error}</p>}
        {result && (
          <div className="flex items-start gap-2 rounded-xl bg-success-bg px-3.5 py-3 text-sm text-success" role="status">
            <CheckCircleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{labels.done({ created: result.created, updated: result.updated, skipped: result.skipped.length })}</span>
          </div>
        )}
      </div>
    </Modal>
  )
}
