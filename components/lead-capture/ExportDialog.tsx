// Lead capture → Forms → "Export CSV": pick forms and a date range, download
// the submissions (GET /api/lead-capture/export). crm/gaps #6.
import { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowDownTrayIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/forms'
import { useErrText, type LeadForm } from './shared'

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

export default function ExportDialog({ open, onClose, forms }: { open: boolean; onClose: () => void; forms: LeadForm[] }) {
  const { t } = useT(messages)
  const errText = useErrText()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [from, setFrom] = useState(day(-30))
  const [to, setTo] = useState(day(0))
  const [busy, setBusy] = useState(false)
  const all = picked.size === 0
  const badRange = !!from && !!to && from > to

  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const download = async () => {
    setBusy(true)
    try {
      const r = await axios.get('/api/lead-capture/export', {
        params: { forms: all ? undefined : Array.from(picked).join(','), from: from || undefined, to: to || undefined },
        responseType: 'blob',
      })
      const name = /filename="([^"]+)"/.exec(String(r.headers['content-disposition'] || ''))?.[1] || 'lead-submissions.csv'
      const url = URL.createObjectURL(r.data as Blob)
      const a = document.createElement('a')
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      const rows = Number(r.headers['x-export-rows'] || 0)
      if (r.headers['x-export-truncated'] === '1') toast(t('export_truncated', { n: rows }))
      else toast.success(t('export_done', { n: rows }))
      onClose()
    } catch (e) {
      // A blob error body: read it for the message.
      let err: unknown = e
      const data = (e as { response?: { data?: unknown } })?.response?.data
      if (data instanceof Blob) { try { err = { response: { data: JSON.parse(await data.text()) } } } catch { /* keep e */ } }
      toast.error(errText(err, t('export_failed')))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} icon={ArrowDownTrayIcon} title={t('export_title')} description={t('export_desc')} size="md"
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('export_cancel')}</Button>
        <Button icon={ArrowDownTrayIcon} loading={busy} disabled={badRange} onClick={download}>{t('export_download')}</Button>
      </>}>
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('export_from')}><Input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} /></Field>
          <Field label={t('export_to')} error={badRange ? t('export_bad_range') : undefined}><Input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} /></Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-ink">{t('export_forms')}</legend>
          <Checkbox label={t('export_all_forms')} checked={all} onChange={() => setPicked(new Set())} />
          <div className="flex max-h-60 flex-col gap-2 overflow-y-auto ps-1">
            {forms.map(f => <Checkbox key={f.id} label={f.name} checked={picked.has(f.id)} onChange={() => toggle(f.id)} />)}
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}
