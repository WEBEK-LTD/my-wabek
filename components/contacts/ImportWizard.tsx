import { useEffect, useMemo, useRef, useState } from 'react'
import Papa from 'papaparse'
import axios from 'axios'
import {
  ArrowDownTrayIcon, ArrowUpTrayIcon, CheckCircleIcon, DocumentTextIcon, ExclamationTriangleIcon, TableCellsIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Checkbox, Field, Modal, ProgressBar, Select, Table, TBody, TD, TH, THead, TR, cn } from '@/components/ui'
import { apiError, downloadCSV } from '@/components/analytics/format'
import { checkRows } from '@/lib/contacts-import'
import { decodeFile, readCsv, type FileEncoding } from '@/lib/csv-file'
import { columnKeys, fieldLabels } from '@/lib/integrations/import'
import { importParts } from '@/lib/import-parts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/import-wizard'
import common from '@/locales/dashboard/common-a'
import { EncodingChoice } from './EncodingChoice'
import { LeftOutList } from './LeftOutList'
import { useCountryCodes } from './useCountryCodes'
import { useImportInfo } from './useImportInfo'

type Key = keyof typeof messages.en

/** Columns the import endpoint (PUT /api/contacts) reads. */
type Target = 'phone' | 'name' | 'email' | 'tags'
const TARGETS: Array<{ key: Target; label: Key; required?: boolean; hint?: Key }> = [
  { key: 'phone', label: 't_phone', required: true, hint: 't_phone_hint' },
  { key: 'name', label: 't_name' },
  { key: 'email', label: 't_email' },
  { key: 'tags', label: 't_tags', hint: 't_tags_hint' },
]

// Header names recognised in the uploaded file, whatever the UI language
// (Arabic headers written as \u escapes: رقم، الهاتف، جوال، موبايل، الاسم، البريد، الوسوم…).
const GUESS: Record<Target, RegExp> = {
  phone: /^(phone|mobile|number|whatsapp|tel|msisdn|cell|téléphone|telephone|portable|telefon|numara|\u0631\u0642\u0645|\u0627\u0644\u0647\u0627\u062A\u0641|\u0647\u0627\u062A\u0641|\u062C\u0648\u0627\u0644|\u0627\u0644\u062C\u0648\u0627\u0644|\u0645\u0648\u0628\u0627\u064A\u0644)/i,
  name: /^(name|full ?name|contact|nom|isim|ad\b|ad soyad|\u0627\u0644\u0627\u0633\u0645|\u0627\u0633\u0645)/i,
  email: /^(e-?mail|courriel|e-?posta|\u0627\u0644\u0628\u0631\u064A\u062F|\u0628\u0631\u064A\u062F)/i,
  tags: /^(tags?|labels?|étiquettes?|etiketler?|\u0627\u0644\u0648\u0633\u0648\u0645|\u0648\u0633\u0648\u0645|\u0648\u0633\u0645)/i,
}

/**
 * Other columns can be imported as custom fields (contact.variables, used as
 * {key} in messages). They are sent as var_<key>; columns already named
 * var_<key> (as in a contacts export) are pre-selected.
 */
const VAR_PREFIX = 'var_'
const MAX_CUSTOM = 50

const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 20000

type Step = 'upload' | 'map' | 'result'
interface Parsed { fileName: string; headers: string[]; rows: Record<string, string>[]; /** Not UTF-8: kept to read it another way. */ guess?: { bytes: Uint8Array; encoding: FileEncoding } }
/** What the server has answered so far; `parts` is where a stopped import goes on. */
interface Sent { parts: number; rows: number; inserted: number; updated: number; limited: number; hidden: number; leftOut: Array<{ row: number; reason: string }> }

export interface ImportWizardProps {
  open: boolean
  onClose: () => void
  onImported: () => void
}

function StepPill({ n, label, active, done }: { n: number; label: string; active: boolean; done: boolean }) {
  return (
    <li className="flex items-center gap-2">
      <span className={cn('flex h-6 w-6 items-center justify-center rounded-full text-2xs font-bold',
        done ? 'bg-brand-gradient text-[#04282C]' : active ? 'bg-ink text-canvas' : 'bg-surface-3 text-muted')}>{n}</span>
      <span className={cn('text-[13px]', active || done ? 'font-medium text-ink' : 'text-muted')}>{label}</span>
    </li>
  )
}

/**
 * CSV import: upload → map columns (with a preview) → result summary.
 * The mapped rows are checked here, re-serialised as phone,name,email,tags and
 * sent in parts to PUT /api/contacts, which upserts by phone.
 */
export function ImportWizard({ open, onClose, onImported }: ImportWizardProps) {
  const { t, lang, fmtNumber, locale } = useT(messages)
  const { t: tc } = useT(common)
  const countryCodes = useCountryCodes(locale, t('cc_none'))
  const formatNumber = (n: number) => fmtNumber(Number(n) || 0)
  const fileRef = useRef<HTMLInputElement>(null)
  const [step, setStep] = useState<Step>('upload')
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [mapping, setMapping] = useState<Record<Target, string>>({ phone: '', name: '', email: '', tags: '' })
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [importing, setImporting] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  const [custom, setCustom] = useState<string[]>([])
  const { countryCode, fields } = useImportInfo(open)
  const [pickedCc, setCc] = useState<string | null>(null)
  const cc = pickedCc ?? countryCode
  const [chosen, setChosen] = useState<Record<string, string>>({})

  const reset = () => {
    setStep('upload'); setParsed(null); setError(''); setImporting(false)
    setMapping({ phone: '', name: '', email: '', tags: '' })
    setCustom([]); setChosen({}); setCc(null)
    if (fileRef.current) fileRef.current.value = ''
  }
  const close = () => { if (importing) return; onClose(); setTimeout(reset, 250) }

  const readFile = async (file: File) => {
    setError('')
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') { setError(t('err_not_csv')); return }
    if (file.size > MAX_BYTES) { setError(t('err_too_big')); return }
    try { accept(file.name, new Uint8Array(await file.arrayBuffer())) } catch { setError(t('err_read')) }
  }
  const accept = (fileName: string, bytes: Uint8Array, choice?: FileEncoding) => {
    const { text, encoding, guessed } = decodeFile(bytes, lang, choice)
    const table = readCsv(text)
    if (!table?.rows.length) { setError(t('err_empty')); return }
    const { headers, rows } = table
    const guess = { phone: '', name: '', email: '', tags: '' } as Record<Target, string>
    for (const tg of TARGETS) guess[tg.key] = headers.find(h => GUESS[tg.key].test(h)) || ''
    setMapping(guess)
    const used = new Set(Object.values(guess).filter(Boolean))
    setCustom(headers.filter(h => !used.has(h) && h.toLowerCase().startsWith(VAR_PREFIX)).slice(0, MAX_CUSTOM))
    setChosen({})
    setParsed({ fileName, headers, rows, guess: guessed ? { bytes, encoding } : undefined })
    setStep('map')
  }

  // Columns not mapped to a core field can become custom fields (unique keys).
  const { customOptions, customCols, keyOf } = useMemo(() => {
    const mappedCols = new Set(Object.values(mapping).filter(Boolean))
    const own = columnKeys(parsed?.headers || [], fields)
    const keyOf = (h: string) => chosen[h] || own[h] || ''
    const customOptions = (parsed?.headers || []).filter(h => !mappedCols.has(h) && own[h])
    const customCols: Array<{ column: string; key: string }> = []
    for (const h of customOptions) {
      const key = keyOf(h)
      if (custom.includes(h) && !customCols.some(c => c.key === key) && customCols.length < MAX_CUSTOM) customCols.push({ column: h, key })
    }
    return { customOptions, customCols, keyOf }
  }, [parsed, mapping, custom, chosen, fields])
  /** Where a ticked column can go: its own key or a field no other column fills. */
  const fieldOptions = (h: string) => {
    const own = columnKeys(parsed?.headers || [], fields)[h]
    const taken = new Set(customCols.filter(c => c.column !== h).map(c => c.key))
    return [
      ...(fields.some(f => f.key === own) ? [] : [{ value: own, label: t('new_field', { key: own }) }]),
      ...fields.filter(f => !taken.has(f.key)).map(f => ({ value: f.key, label: f.label })),
    ]
  }
  const toggleCustom = (h: string) => setCustom(cs => (cs.includes(h) ? cs.filter(x => x !== h) : [...cs, h]))

  const { ready, places, badEmails, leftOut, problems, repeated, over, preview } = useMemo(
    () => checkRows(parsed?.rows || [], { ...mapping, vars: customCols.map(c => c.column) }, MAX_ROWS, cc),
    [parsed, mapping, customCols, cc])
  const noNumber = problems.missing_phone + problems.invalid_phone
  const skipped = noNumber + problems.excel_phone + problems.local_phone + repeated + over
  // Another file or other columns: nothing of it has been sent yet.
  useEffect(() => { setSent(null) }, [ready])

  const runImport = async () => {
    if (!ready.length) return
    const parts = importParts(ready.map(r => [r.phone, r.name, r.email, r.tags, ...r.vars]), 1000)
    let sum: Sent = sent || { parts: 0, rows: 0, inserted: 0, updated: 0, limited: 0, hidden: 0, leftOut: [] }
    setSent(sum); setImporting(true); setError('')
    try {
      while (sum.parts < parts.length) {
        const data = parts[sum.parts]
        const csv_data = Papa.unparse({ fields: ['phone', 'name', 'email', 'tags', ...customCols.map(c => VAR_PREFIX + c.key)], data })
        const { data: r } = await axios.put('/api/contacts', {
          csv_data, up_to_limit: true, field_labels: sum.parts ? undefined : fieldLabels(customCols.map(c => ({ header: c.column, key: c.key })), fields),
        })
        sum = { parts: sum.parts + 1, rows: sum.rows + data.length, inserted: sum.inserted + r.inserted, updated: sum.updated + r.updated, limited: sum.limited + r.limited, hidden: sum.hidden + (r.skipped || 0),
          leftOut: [...sum.leftOut, ...((r.left_out || []) as Sent['leftOut']).map(x => ({ row: places[sum.rows + x.row - 1], reason: x.reason }))] }
        setSent(sum)
      }
      setStep('result')
    } catch (e) {
      const stopped = sum.parts ? t('err_stopped', { done: formatNumber(sum.rows), total: formatNumber(ready.length) }) : ''
      setError([apiError(e, t('err_import')), stopped].filter(Boolean).join('\n'))
    } finally {
      setImporting(false)
      if (sum.parts) onImported()
    }
  }

  const template = () => downloadCSV('wabek-contacts-template.csv', [['phone', 'name', 'email', 'tags', 'var_city'], ['+905551234567', 'Ahmed Ali', 'ahmed@example.com', 'vip;customer', 'Istanbul']])

  const footer = step === 'upload' ? (
    <>
      <Button variant="ghost" icon={ArrowDownTrayIcon} onClick={template} className="me-auto">{t('download_template')}</Button>
      <Button variant="secondary" onClick={close}>{tc('cancel')}</Button>
    </>
  ) : step === 'map' ? (
    <>
      <Button variant="ghost" onClick={reset} className="me-auto" disabled={importing}>{t('other_file')}</Button>
      <Button variant="secondary" onClick={close} disabled={importing}>{tc('cancel')}</Button>
      <Button icon={ArrowUpTrayIcon} loading={importing} disabled={!mapping.phone || !ready.length} onClick={runImport}>
        {sent?.parts && !importing ? t('continue_import') : t('import_n', { n: formatNumber(ready.length) })}
      </Button>
    </>
  ) : (
    <>
      <Button variant="secondary" onClick={reset}>{t('import_another')}</Button>
      <Button onClick={close}>{t('done')}</Button>
    </>
  )

  const warnings = [
    noNumber > 0 && t('skipped_n', { n: formatNumber(noNumber) }),
    problems.local_phone > 0 && t('w_local', { n: formatNumber(problems.local_phone) }),
    problems.excel_phone > 0 && t('w_excel', { n: formatNumber(problems.excel_phone) }),
    badEmails > 0 && t('w_bad_email', { n: formatNumber(badEmails) }),
    repeated > 0 && t('w_repeated', { n: formatNumber(repeated) }),
    over > 0 && t('limit_n', { n: formatNumber(MAX_ROWS) }),
  ].filter(Boolean) as string[]
  // Line numbers as a spreadsheet shows them: the first line holds the column names.
  const groups = ([
    ['x_missing', ['missing_phone', 'invalid_phone']], ['x_local', ['local_phone']], ['x_excel', ['excel_phone']], ['x_repeated', ['repeated']], ['x_over', ['over']], ['x_limited', ['limited']], ['x_hidden', ['hidden']],
  ] as Array<[Key, string[]]>).map(([k, reasons]) => ({
    text: t(k, { max: formatNumber(MAX_ROWS) }),
    rows: [...leftOut, ...(sent?.leftOut || [])].filter(x => reasons.includes(x.reason)).map(x => x.row + 1),
    ...(k === 'x_limited' ? { n: sent?.limited || 0 } : k === 'x_hidden' ? { n: sent?.hidden || 0 } : {}),
  }))

  return (
    <Modal open={open} onClose={close} size="xl" icon={TableCellsIcon} title={t('title')}
      description={t('description')}
      footer={footer}>
      <ol className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-2" aria-label={t('steps_aria')}>
        <StepPill n={1} label={t('step_upload')} active={step === 'upload'} done={step !== 'upload'} />
        <StepPill n={2} label={t('step_map')} active={step === 'map'} done={step === 'result'} />
        <StepPill n={3} label={t('step_result')} active={step === 'result'} done={false} />
      </ol>

      {error && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-card bg-danger-bg p-3 text-sm text-danger">
          <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" /><span className="whitespace-pre-line">{error}</span>
        </div>
      )}

      {step === 'upload' && (
        <div>
          <label
            onDragOver={e => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={e => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) readFile(f) }}
            className={cn('flex cursor-pointer flex-col items-center justify-center gap-3 rounded-panel border-2 border-dashed px-6 py-12 text-center transition',
              dragging ? 'border-brand-teal bg-chip/60' : 'border-line-strong bg-surface-2 hover:border-brand-teal/60')}
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
              <ArrowUpTrayIcon className="h-7 w-7" aria-hidden="true" />
            </span>
            <span className="text-base font-semibold text-ink">{t('drop')}</span>
            <span className="text-sm text-muted">{t('drop_hint', { n: formatNumber(MAX_ROWS) })}</span>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readFile(f) }} />
          </label>
        </div>
      )}

      {step === 'map' && parsed && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <DocumentTextIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />
            <span className="font-medium text-ink" dir="auto">{parsed.fileName}</span>
            <Badge tone="neutral">{t('rows_n', { n: formatNumber(parsed.rows.length) })}</Badge>
            <Badge tone="neutral">{t('cols_n', { n: formatNumber(parsed.headers.length) })}</Badge>
          </div>

          {importing && sent ? (
            <ProgressBar label={t('importing')} value={sent.rows} max={ready.length} valueText={`${formatNumber(sent.rows)} / ${formatNumber(ready.length)}`} />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {TARGETS.map(tg => (
                  <Field key={tg.key} label={t(tg.label)} required={tg.required} hint={tg.hint ? t(tg.hint) : undefined}>
                    <Select value={mapping[tg.key]} onChange={e => setMapping(m => ({ ...m, [tg.key]: e.target.value }))}
                      options={[{ value: '', label: tg.required ? t('choose_column') : t('ignore') }, ...parsed.headers.map(h => ({ value: h, label: h }))]} />
                  </Field>
                ))}
                <Field label={t('cc')} hint={t('cc_hint')} className="sm:col-span-2">
                  <Select value={cc} onChange={e => setCc(e.target.value)} options={countryCodes} />
                </Field>
                {parsed.guess && <EncodingChoice value={parsed.guess.encoding} onChange={v => accept(parsed.fileName, parsed.guess!.bytes, v)} className="sm:col-span-2" />}
              </div>

              {customOptions.length > 0 && (
                <fieldset className="rounded-card border border-line-soft p-3">
                  <legend className="px-1 text-sm font-medium text-ink">{t('custom_title')}</legend>
                  <p className="mb-3 text-xs text-muted">{t('custom_hint')}</p>
                  <div className="flex flex-wrap gap-x-5 gap-y-2.5">
                    {customOptions.map(h => {
                      const on = custom.includes(h)
                      const key = keyOf(h)
                      return (
                        <Checkbox key={h} checked={on} onChange={() => toggleCustom(h)}
                          disabled={!on && customCols.length >= MAX_CUSTOM}
                          label={<span dir="auto">{h}</span>}
                          description={on ? <code dir="ltr" className="font-mono">{`{${key}}`}</code> : undefined} />
                      )
                    })}
                  </div>
                  {fields.length > 0 && customCols.length > 0 && (
                    <div className="mt-4 grid gap-3 border-t border-line-soft pt-3 sm:grid-cols-2 lg:grid-cols-3">
                      {customCols.map(c => (
                        <Field key={c.column} label={t('save_as', { col: `\u2068${c.column}\u2069` })}>
                          <Select size="sm" value={c.key} options={fieldOptions(c.column)} onChange={e => setChosen(m => ({ ...m, [c.column]: e.target.value }))} />
                        </Field>
                      ))}
                    </div>
                  )}
                </fieldset>
              )}

              <div className="flex flex-wrap gap-2">
                <Badge tone="success" icon={CheckCircleIcon}>{t('ready_n', { n: formatNumber(ready.length) })}</Badge>
                {customCols.length > 0 && <Badge tone="brand">{t('custom_n', { n: formatNumber(customCols.length) })}</Badge>}
              </div>
              {!!mapping.phone && warnings.length > 0 && (
                <ul className="flex flex-col gap-2 rounded-card bg-warning-bg p-3 text-sm text-warning">
                  {warnings.map(w => (
                    <li key={w} className="flex items-start gap-2"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{w}</span></li>
                  ))}
                </ul>
              )}

              <div>
                <p className="mb-2 text-sm font-medium text-ink">{t('preview_title')}</p>
                <div className="overflow-hidden rounded-card border border-line">
                  <Table minWidth={560} dense caption={t('preview_caption')}>
                    <THead><TR>{TARGETS.map(tg => <TH key={tg.key}>{t(tg.label)}</TH>)}</TR></THead>
                    <TBody>
                      {preview.map((r, i) => (
                        <TR key={i} className={r.problem ? 'bg-warning-bg/50' : undefined}>
                          <TD dir="ltr" className={cn('text-start font-mono text-xs', r.problem && 'text-warning')}>{r.problem ? r.phone || '—' : `+${r.phone}`}</TD>
                          <TD className="text-[13px]">{r.name || <span className="text-muted">—</span>}</TD>
                          <TD dir="ltr" className="text-start text-xs">{r.email || <span className="text-muted">—</span>}</TD>
                          <TD>
                            <div className="flex flex-wrap gap-1">
                              {r.tags ? r.tags.split(';').map(s => s.trim()).filter(Boolean).map(tg => <Badge key={tg} tone="brand" size="sm">{tg}</Badge>) : <span className="text-muted">—</span>}
                            </div>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {step === 'result' && sent && (
        <div className="flex flex-col items-center gap-4 py-6 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-brand-gradient text-[#04282C] shadow-glow">
            <CheckCircleIcon className="h-8 w-8" aria-hidden="true" />
          </span>
          <h3 className="text-xl font-bold text-ink">{t('complete')}</h3>
          <dl className="grid w-full max-w-md grid-cols-3 gap-3">
            {[
              { label: t('res_added'), value: sent.inserted, tone: 'text-success' },
              { label: t('res_updated'), value: sent.updated, tone: 'text-ink' },
              { label: t('res_skipped'), value: skipped + sent.limited + sent.hidden, tone: skipped + sent.limited + sent.hidden ? 'text-warning' : 'text-muted' },
            ].map(s => (
              <div key={s.label} className="rounded-card border border-line bg-surface-2 p-3">
                <dd className={cn('tabular text-2xl font-bold', s.tone)}>{formatNumber(s.value)}</dd>
                <dt className="mt-0.5 text-xs text-muted">{s.label}</dt>
              </div>
            ))}
          </dl>
          <LeftOutList groups={groups} className="w-full max-w-md" />
          {problems.excel_phone > 0 && <p className="w-full max-w-md rounded-card bg-warning-bg p-3 text-start text-sm text-warning">{t('w_excel', { n: formatNumber(problems.excel_phone) })}</p>}
          {sent.limited > 0 && (
            <div className="flex w-full max-w-md flex-col items-start gap-3 rounded-card bg-warning-bg p-3 text-start text-sm text-warning">
              <p>{t('limited_note', { n: formatNumber(sent.limited) })}</p>
              <Button size="sm" variant="dark" href="/dashboard/billing">{t('upgrade')}</Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

export default ImportWizard
