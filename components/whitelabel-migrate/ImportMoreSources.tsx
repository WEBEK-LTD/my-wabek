// More import sources on /dashboard/crm/import (#130): Pipedrive, Salesforce,
// Bitrix24, Kommo / amoCRM, Zoho Bigin (REST with the account's own token, never
// stored), Google Contacts / vCard files and WhatsApp Business chat exports.
import { useRef, useState } from 'react'
import axios from 'axios'
import {
  ChatBubbleLeftRightIcon, CloudArrowDownIcon, DevicePhoneMobileIcon, DocumentArrowUpIcon, LockClosedIcon,
} from '@heroicons/react/24/outline'
import { Button, Card, Field, Input, Select, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/whitelabel-migrate/importers'
import { IMPORT_HEADERS, type ImportRow, type ImportSource, type RestSource } from '@/lib/integrations/importers'
import { parseVcards } from '@/lib/integrations/importers/vcard'
import { parseWhatsAppChat, type ParsedChat } from '@/lib/integrations/importers/whatsapp-chat'
import { ZOHO_DCS } from '@/lib/integrations/importers/hosts'
import { MAX_IMPORT_ROWS } from '@/lib/integrations/import'

type Key = keyof typeof messages.en
export interface LoadedRows { source: ImportSource; name: string; headers: string[]; rows: Record<string, string>[]; truncated?: boolean }

interface FieldDef { key: 'token' | 'instance_url' | 'webhook_url' | 'account' | 'dc'; label: Key; hint?: Key; secret?: boolean; placeholder?: string }
const REST: { id: RestSource; name: string; desc: Key; fields: FieldDef[] }[] = [
  { id: 'pipedrive', name: 'Pipedrive', desc: 'src_pipedrive_desc', fields: [{ key: 'token', label: 'pipedrive_token', hint: 'pipedrive_token_hint', secret: true }] },
  {
    id: 'salesforce', name: 'Salesforce', desc: 'src_salesforce_desc', fields: [
      { key: 'instance_url', label: 'sf_instance', hint: 'sf_instance_hint', placeholder: 'https://…my.salesforce.com' },
      { key: 'token', label: 'sf_token', hint: 'sf_token_hint', secret: true },
    ],
  },
  { id: 'bitrix24', name: 'Bitrix24', desc: 'src_bitrix_desc', fields: [{ key: 'webhook_url', label: 'bitrix_webhook', hint: 'bitrix_webhook_hint', secret: true, placeholder: 'https://….bitrix24.com/rest/1/…/' }] },
  {
    id: 'kommo', name: 'Kommo / amoCRM', desc: 'src_kommo_desc', fields: [
      { key: 'account', label: 'kommo_account', hint: 'kommo_account_hint', placeholder: 'mycompany' },
      { key: 'token', label: 'kommo_token', hint: 'kommo_token_hint', secret: true },
    ],
  },
  {
    id: 'zoho_bigin', name: 'Zoho Bigin', desc: 'src_bigin_desc', fields: [
      { key: 'dc', label: 'bigin_dc' },
      { key: 'token', label: 'bigin_token', hint: 'bigin_token_hint', secret: true },
    ],
  },
]

async function readChatFile(file: File): Promise<string | null> {
  if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(await file.arrayBuffer())
    const entry = Object.values(zip.files).find(f => !f.dir && /\.txt$/i.test(f.name) && !/__MACOSX/.test(f.name))
    return entry ? entry.async('string') : null
  }
  return file.text()
}

export function ImportMoreSources({ disabled, onRows, onChat, onError }: {
  disabled?: boolean
  onRows: (l: LoadedRows) => void
  onChat: (chat: ParsedChat, fileName: string) => void
  onError: (msg: string | null, e?: unknown) => void
}) {
  const { t, fmtNumber } = useT(messages)
  const [values, setValues] = useState<Record<string, Record<string, string>>>({ zoho_bigin: { dc: 'com' } })
  const [busy, setBusy] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const vcfRef = useRef<HTMLInputElement>(null)
  const chatRef = useRef<HTMLInputElement>(null)

  const set = (src: string, key: string, v: string) => setValues(p => ({ ...p, [src]: { ...p[src], [key]: v } }))
  const ready = (s: (typeof REST)[number]) => s.fields.every(f => (values[s.id]?.[f.key] || '').trim())

  const fetchRest = async (s: (typeof REST)[number]) => {
    setBusy(s.id); setProgress(0); onError(null)
    try {
      const rows: Record<string, string>[] = []
      let cursor: string | null = null
      do {
        const r: { data: { headers: string[]; rows: ImportRow[]; next: string | null } } = await axios.post('/api/integrations/import/source', { source: s.id, ...values[s.id], cursor })
        rows.push(...r.data.rows)
        cursor = r.data.next
        setProgress(rows.length)
      } while (cursor && rows.length < MAX_IMPORT_ROWS)
      onRows({ source: s.id, name: s.name, headers: [...IMPORT_HEADERS], rows: rows.slice(0, MAX_IMPORT_ROWS), truncated: !!cursor })
    } catch (e) { onError(null, e) }
    finally { setBusy(null) }
  }

  const readVcf = async (file: File) => {
    onError(null)
    if (file.size > 5 * 1024 * 1024) { onError(t('err_vcf_empty')); return }
    if (/\.vcf$/i.test(file.name) || /vcard/i.test(file.type)) {
      const { rows, truncated } = parseVcards(await file.text())
      if (!rows.length) { onError(t('err_vcf_empty')); return }
      onRows({ source: 'vcard', name: file.name, headers: [...IMPORT_HEADERS], rows, truncated })
      return
    }
    // A Google Contacts CSV: the regular CSV path (headers are recognised by guessMapping).
    const Papa = (await import('papaparse')).default
    Papa.parse<Record<string, string>>(file, {
      header: true, skipEmptyLines: true, transformHeader: h => h.trim(),
      complete: res => {
        const headers = (res.meta.fields || []).filter(Boolean)
        if (!headers.length || !res.data.length) { onError(t('err_vcf_empty')); return }
        onRows({ source: 'google_contacts', name: file.name, headers, rows: res.data.slice(0, MAX_IMPORT_ROWS), truncated: res.data.length > MAX_IMPORT_ROWS })
      },
      error: () => onError(t('err_vcf_empty')),
    })
  }

  const readChat = async (file: File) => {
    onError(null)
    if (!/\.(txt|zip)$/i.test(file.name) || file.size > 20 * 1024 * 1024) { onError(t('err_chat_type')); return }
    setBusy('chat')
    try {
      const text = await readChatFile(file)
      if (text === null) { onError(t('err_chat_zip')); return }
      const chat = parseWhatsAppChat(text)
      if (!chat.messages.length) { onError(t('err_chat_empty')); return }
      onChat(chat, file.name)
    } catch { onError(t('err_chat_type')) }
    finally { setBusy(null); if (chatRef.current) chatRef.current.value = '' }
  }

  return (
    <section className="space-y-4" aria-labelledby="more-sources">
      <div>
        <h2 id="more-sources" className="text-lg font-semibold text-ink">{t('more_sources')}</h2>
        <p className="text-sm text-muted">{t('more_sources_desc')}</p>
      </div>
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {REST.map(s => (
          <Card key={s.id} className="flex flex-col">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink" aria-hidden="true"><CloudArrowDownIcon className="h-5 w-5" /></span>
              <div className="min-w-0"><h3 className="font-semibold text-ink" dir="ltr">{s.name}</h3><p className="text-sm text-muted">{t(s.desc)}</p></div>
            </div>
            <div className="mt-4 flex flex-1 flex-col gap-3">
              {s.fields.map(f => (
                <Field key={f.key} label={t(f.label)} hint={f.hint ? t(f.hint) : undefined}>
                  {f.key === 'dc' ? (
                    <Select value={values[s.id]?.dc || 'com'} onChange={e => set(s.id, 'dc', e.target.value)}
                      options={Object.keys(ZOHO_DCS).map(dc => ({ value: dc, label: `${t(`dc_${dc}` as Key)} (zoho.${dc})` }))} />
                  ) : (
                    <Input dir="ltr" type={f.secret ? 'password' : 'text'} autoComplete="off" value={values[s.id]?.[f.key] || ''} placeholder={f.placeholder}
                      onChange={e => set(s.id, f.key, e.target.value)} />
                  )}
                </Field>
              ))}
              <p className="flex items-center gap-1.5 text-xs text-muted"><LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('token_never_stored')}</p>
              <div className="mt-auto">
                <Button fullWidth variant="dark" loading={busy === s.id} disabled={disabled || !!busy || !ready(s)} onClick={() => fetchRest(s)}>
                  {busy === s.id && progress ? t('fetching_n', { n: fmtNumber(progress) }) : t('fetch')}
                </Button>
              </div>
            </div>
          </Card>
        ))}

        <FileCard icon={DevicePhoneMobileIcon} title={t('s_google_contacts')} desc={t('src_google_desc')} drop={t('google_drop')} accept=".vcf,.csv,text/vcard,text/x-vcard,text/csv"
          inputRef={vcfRef} disabled={disabled || !!busy} onFile={readVcf} />
        <FileCard icon={ChatBubbleLeftRightIcon} title={t('s_whatsapp_chat')} desc={t('src_chat_desc')} drop={busy === 'chat' ? '…' : t('chat_drop')} note={t('chat_how')}
          accept=".txt,.zip,text/plain,application/zip" inputRef={chatRef} disabled={disabled || !!busy} onFile={readChat} />
      </div>
    </section>
  )
}

function FileCard({ icon: Icon, title, desc, drop, note, accept, inputRef, disabled, onFile }: {
  icon: React.ElementType; title: string; desc: string; drop: string; note?: string; accept: string
  inputRef: React.RefObject<HTMLInputElement>; disabled?: boolean; onFile: (f: File) => void
}) {
  const [over, setOver] = useState(false)
  return (
    <Card className="flex flex-col">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink" aria-hidden="true"><Icon className="h-5 w-5" /></span>
        <div className="min-w-0"><h3 className="font-semibold text-ink">{title}</h3><p className="text-sm text-muted">{desc}</p></div>
      </div>
      <label onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f && !disabled) onFile(f) }}
        className={cn('mt-4 flex flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed p-5 text-center transition',
          over ? 'border-brand-teal bg-chip' : 'border-line-strong hover:border-brand-teal hover:bg-surface-2', disabled && 'pointer-events-none opacity-60')}>
        <DocumentArrowUpIcon className="h-8 w-8 text-brand-ink" aria-hidden="true" />
        <span className="text-sm font-medium text-ink">{drop}</span>
        {note && <span className="text-xs text-muted">{note}</span>}
        <input ref={inputRef} type="file" accept={accept} className="sr-only" disabled={disabled} onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f) }} />
      </label>
    </Card>
  )
}
