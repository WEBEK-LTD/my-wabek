// WhatsApp Business chat export → a contact's timeline notes (#130).
// The file is parsed in the browser; the server builds one note per chat day.
import { useMemo, useState } from 'react'
import axios from 'axios'
import { ChatBubbleLeftRightIcon, CheckCircleIcon, UserIcon } from '@heroicons/react/24/outline'
import { Button, Card, Field, Input, Select, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/whitelabel-migrate/importers'
import { phoneFromParticipant, chatToNotes, newestNotes, type ParsedChat } from '@/lib/integrations/importers/whatsapp-chat'
import { SectionHead } from '@/components/whitelabel-migrate/SectionHead'

const OFFSETS = Array.from({ length: 27 }, (_, i) => (i - 12) * 60).concat([210, 270, 330, 345, 570]).sort((a, b) => a - b)
const fmtOffset = (m: number) => `UTC${m < 0 ? '−' : '+'}${String(Math.floor(Math.abs(m) / 60)).padStart(2, '0')}:${String(Math.abs(m) % 60).padStart(2, '0')}`

interface Summary { contact: 'new' | 'existing'; contact_name: string | null; notes: number; replaced: number; unchanged: number; contact_id?: string }

export function WhatsAppChatImport({ chat, fileName, projectId, onDone, onError }: {
  chat: ParsedChat; fileName: string; projectId?: string | null
  onDone: () => void
  onError: (msg: string | null, e?: unknown) => void
}) {
  const { t, lang, fmtNumber, fmtDate } = useT(messages)
  const [customer, setCustomer] = useState(chat.participants.find(p => phoneFromParticipant(p.name))?.name || chat.messages[0]?.author || chat.participants[0]?.name || '')
  const [phone, setPhone] = useState(() => phoneFromParticipant(customer) ? `+${phoneFromParticipant(customer)}` : '')
  const [name, setName] = useState(() => (phoneFromParticipant(customer) ? '' : customer))
  const [tag, setTag] = useState('WhatsApp')
  const [offset, setOffset] = useState(() => -new Date().getTimezoneOffset())
  const [busy, setBusy] = useState<'check' | 'import' | null>(null)
  const [dry, setDry] = useState<Summary | null>(null)
  const [done, setDone] = useState<Summary | null>(null)

  const first = chat.messages[0]?.at || ''
  const last = chat.messages[chat.messages.length - 1]?.at || ''
  const days = useMemo(() => new Set(chat.messages.map(m => m.at.slice(0, 10))).size, [chat])
  // The notes are made here: a year of messages is too large for one request, its notes are not.
  const notes = useMemo(() => newestNotes(chatToNotes(chat.messages, { offsetMin: offset, heading: d => t('chat_note_heading', { date: d }) })), [chat, offset, lang]) // eslint-disable-line react-hooks/exhaustive-deps
  const keptFrom = notes[0]?.body.split('\n', 1)[0].match(/\d{4}-\d{2}-\d{2}/)?.[0] || ''
  const shortened = (!!keptFrom && keptFrom > first.slice(0, 10)) || chat.shortened

  const pick = (p: string) => {
    setCustomer(p); setDry(null)
    const ph = phoneFromParticipant(p)
    if (ph) { setPhone(`+${ph}`); setName('') } else setName(p)
  }

  const send = async (dryRun: boolean) => {
    setBusy(dryRun ? 'check' : 'import'); onError(null)
    try {
      const r = await axios.post('/api/integrations/import/whatsapp-chat', {
        notes, messages: chat.messages.length, customer, phone, name, tag, lang, file_name: fileName, dry_run: dryRun, project_id: projectId || undefined,
      })
      if (dryRun) setDry(r.data)
      else { setDone(r.data); onDone() }
    } catch (e) { onError(null, e) }
    finally { setBusy(null) }
  }

  if (done) {
    return (
      <Card className="text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-success-bg text-success"><CheckCircleIcon className="h-8 w-8" aria-hidden="true" /></span>
        <h2 className="mt-4 text-xl font-bold text-ink">{done.notes ? t('chat_done', { n: fmtNumber(done.notes) }) : t('chat_nothing_new', { name: done.contact_name || phone })}</h2>
        {done.contact_id && <div className="mt-6"><Button variant="dark" icon={UserIcon} href={`/dashboard/crm/contacts/${done.contact_id}`}>{t('view_contact')}</Button></div>}
      </Card>
    )
  }

  return (
    <Card>
      <SectionHead icon={ChatBubbleLeftRightIcon} title={t('chat_title')} description={<span>{t('chat_desc', { file: '\u2068' + fileName + '\u2069', messages: fmtNumber(chat.messages.length), days: fmtNumber(days), from: fmtDate(first), to: fmtDate(last) })}</span>} />
      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('chat_participants')}</legend>
          <div className="space-y-2" role="radiogroup">
            {chat.participants.slice(0, 8).map(p => (
              <button key={p.name} type="button" role="radio" aria-checked={customer === p.name} onClick={() => pick(p.name)}
                className={cn('flex w-full items-center justify-between gap-3 rounded-card border p-3 text-start transition',
                  customer === p.name ? 'border-brand-teal bg-chip' : 'border-line hover:border-line-strong hover:bg-surface-2')}>
                <span className="truncate font-medium text-ink" dir="auto">{p.name}</span>
                <span className="shrink-0 text-xs text-muted">{t('chat_participant_n', { n: fmtNumber(p.count) })}</span>
              </button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('chat_phone')} hint={t('chat_phone_hint')} required className="sm:col-span-2">
            <Input dir="ltr" inputMode="tel" value={phone} onChange={e => { setPhone(e.target.value); setDry(null) }} placeholder="+966 5…" />
          </Field>
          <Field label={t('chat_name')}><Input dir="auto" value={name} maxLength={120} onChange={e => setName(e.target.value)} /></Field>
          <Field label={t('chat_tag')}><Input dir="auto" value={tag} maxLength={50} onChange={e => setTag(e.target.value)} /></Field>
          <Field label={t('chat_tz')} hint={t('chat_tz_hint')} className="sm:col-span-2">
            <Select value={String(offset)} onChange={e => { setOffset(Number(e.target.value)); setDry(null) }}
              options={Array.from(new Set([...OFFSETS, offset])).sort((a, b) => a - b).map(m => ({ value: String(m), label: fmtOffset(m) }))} />
          </Field>
        </div>
      </div>
      {shortened && <p className="mt-5 rounded-card bg-warning-bg p-3 text-sm text-warning">{t('chat_kept', { from: fmtDate(keptFrom), to: fmtDate(last.slice(0, 10)) })}</p>}
      {dry && (
        <div role="status" className="mt-5 space-y-1 rounded-card bg-chip p-3 text-sm text-chip-ink">
          {dry.contact === 'new' ? <p>{t('chat_dry_new', { n: fmtNumber(dry.notes) })}</p>
            : dry.notes === 0 ? <p>{t('chat_nothing_new', { name: dry.contact_name || phone })}</p>
              : <p>{t('chat_dry_existing', { n: fmtNumber(dry.notes), name: dry.contact_name || phone })}</p>}
          {dry.replaced > 0 && <p>{t('chat_dry_replaced', { n: fmtNumber(dry.replaced) })}</p>}
          {dry.notes > 0 && dry.unchanged > 0 && <p>{t('chat_dry_unchanged', { n: fmtNumber(dry.unchanged) })}</p>}
        </div>
      )}
      <div className="mt-5 flex flex-col-reverse gap-3 border-t border-line-soft pt-5 sm:flex-row sm:justify-end">
        <Button variant="secondary" loading={busy === 'check'} disabled={!!busy || !phone.trim() || !customer} onClick={() => send(true)}>{t('chat_check')}</Button>
        <Button loading={busy === 'import'} disabled={!!busy || !phone.trim() || !customer || dry?.notes === 0} onClick={() => send(false)}>{dry ? t('chat_import', { n: fmtNumber(dry.notes) }) : t('chat_import_plain')}</Button>
      </div>
    </Card>
  )
}
