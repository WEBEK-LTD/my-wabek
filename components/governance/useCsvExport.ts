// Downloads of the governance pages, through a request, so a failure is shown on the page.
import { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { downloadBlob } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/governance/common'
import { useGovError } from './shared'

/** An error answer of a file request, as if JSON had been asked for. */
async function readError(e: unknown): Promise<unknown> {
  const res = (e as { response?: { data?: unknown } })?.response
  if (res?.data instanceof Blob) {
    try { res.data = JSON.parse(await res.data.text()) } catch { res.data = undefined }
  }
  return e
}

export function useCsvExport() {
  const { t, fmtNumber } = useT(common)
  const govError = useGovError()
  const [exporting, setExporting] = useState(false)
  const run = async (what: () => Promise<void>, id: string) => {
    setExporting(true)
    try { await what() } catch (e) { toast.error(govError(await readError(e)), { id }) } finally { setExporting(false) }
  }

  /** A list as CSV: long ones come in parts (lib/governance/csv-export.ts), joined here. */
  const exportCsv = (url: string, params: Record<string, string>, name: string) => run(async () => {
    const parts: Blob[] = []
    let cursor = '', done = 0, cut = false
    do {
      const res = await axios.get<Blob>(url, { params: { ...params, ...(cursor ? { cursor, done } : {}) }, responseType: 'blob' })
      parts.push(res.data)
      done += Number(res.headers['x-export-rows']) || 0
      cut = res.headers['x-export-truncated'] === '1'
      cursor = String(res.headers['x-export-next'] || '')
      if (cursor) toast.loading(t('export_progress', { n: fmtNumber(done) }), { id: url })
    } while (cursor)
    downloadBlob(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, new Blob(parts, { type: 'text/csv;charset=utf-8' }))
    toast.success(t(cut ? 'export_cut' : 'export_done', { n: fmtNumber(done) }), { id: url, duration: cut ? 9000 : 4000 })
  }, url)

  const download = (url: string, name: string) => run(async () => {
    downloadBlob(name, (await axios.get<Blob>(url, { responseType: 'blob' })).data)
  }, url)

  return { exporting, exportCsv, download }
}
