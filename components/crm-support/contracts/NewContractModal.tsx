// Compose a contract from a template for a customer, preview it, then save a
// draft or send the signing link on WhatsApp.
import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { useQuery } from 'react-query'
import toast from 'react-hot-toast'
import { DocumentPlusIcon, PaperAirplaneIcon, PlusIcon, UserIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Button, Field, Input, Modal, Select, Spinner, Textarea, Floating } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { contractDate, isLanguage, normalizePhone } from '@/lib/crm-support/contracts-core'
import { missingVariables, templateVariables } from '@/lib/crm-support/template'
import { usePermissions } from '@/components/layout/usePermissions'
import messages from '@/locales/dashboard/crm-support/contracts'
import { TemplatePreview } from './TemplateEditorModal'
import { BUILTIN_VARS, displayPhone, type ContractTemplate, type SendResult } from './shared'

interface PickedContact { id: string; name: string | null; phone: string; email?: string | null }

export default function NewContractModal({ open, onClose, templates, presetContact, initialTemplateId, onDone, onCreateTemplate }: {
  open: boolean
  onClose: () => void
  templates: ContractTemplate[]
  presetContact?: PickedContact | null
  initialTemplateId?: string | null
  onDone: (r: SendResult & { sent: boolean }) => void
  onCreateTemplate: () => void
}) {
  const { t } = useT(messages)
  const timeZone = (usePermissions().me as { timezone?: string | null } | null | undefined)?.timezone
  const [templateId, setTemplateId] = useState('')
  const [contact, setContact] = useState<PickedContact | null>(null)
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [phone, setPhone] = useState('')
  const [signerName, setSignerName] = useState('')
  const [title, setTitle] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [days, setDays] = useState('14')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null)

  // Reset when the dialog opens (props may be new objects on every render).
  const latest = useRef({ templates, presetContact, initialTemplateId })
  const searchBox = useRef<HTMLDivElement>(null)
  latest.current = { templates, presetContact, initialTemplateId }
  useEffect(() => {
    if (!open) return
    const { templates: tl, presetContact: pc, initialTemplateId: it } = latest.current
    setTemplateId((it && tl.some(x => x.id === it) ? it : tl[0]?.id) || '')
    setContact(pc || null)
    setSearch(''); setPhone(''); setSignerName(''); setValues({}); setDays('14'); setMessage('')
  }, [open])
  // Templates may arrive after the dialog opened.
  useEffect(() => { if (open && !templateId && templates[0]) setTemplateId(templates[0].id) }, [open, templateId, templates])

  useEffect(() => { const id = setTimeout(() => setDebounced(search.trim()), 250); return () => clearTimeout(id) }, [search])

  const template = templates.find(x => x.id === templateId) || null
  useEffect(() => { setTitle(template?.name || '') }, [template?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: found, isFetching } = useQuery(['contract-contacts', debounced], () => axios.get('/api/crm/contracts/contacts', { params: { q: debounced } }).then(r => r.data.contacts as PickedContact[]), {
    enabled: open && !contact && debounced.length >= 2, keepPreviousData: true,
  })

  const custom = useMemo(() => (template ? templateVariables(template.body).filter(v => !(BUILTIN_VARS as readonly string[]).includes(v)) : []), [template])
  // Built-in values of the text that this customer does not have: typed here, for this contract only.
  const used = template ? templateVariables(template.body) : []
  const asked = [...(contact && !contact.name ? ['contact_name'] : []), ...(contact ? !contact.email : true) ? ['contact_email'] : []].filter(v => used.includes(v))
  const phoneDigits = normalizePhone(contact ? contact.phone : phone)
  const auto: Record<string, string> = {
    contact_name: contact?.name || signerName,
    contact_phone: phoneDigits ? displayPhone(phoneDigits) : '',
    contact_email: contact?.email || '',
    date: contractDate(isLanguage(template?.language) ? template!.language : 'en', timeZone),
  }
  const all = { ...auto, ...values }
  const missing = template ? missingVariables(template.body, { ...all, company_name: 'x', contact_phone: all.contact_phone || 'x' }) : []
  const phoneOk = !!phoneDigits
  const phoneError = !phoneOk && (contact || phone.trim().length >= 8) ? t('nc_phone_bad') : null
  // An official number sends the signing code outside 24 hours only as an approved code template.
  const { data: noCodeTemplate } = useQuery('contract-code-template', () => axios.get('/api/crm/contracts/templates', { params: { check: 'code' } }).then(r => r.data.code_template_missing as boolean), { enabled: open, retry: false })
  const ready = !!template && phoneOk && !!title.trim() && missing.length === 0
  const dir = template?.language === 'ar' ? 'rtl' : 'ltr'

  const name = (v: string) => (v === 'contact_name' ? t('nc_signer_name') : v === 'contact_email' ? t('nc_email') : v)

  const submit = async (send: boolean) => {
    if (!template) return
    setBusy(send ? 'send' : 'draft')
    try {
      const r = await axios.post('/api/crm/contracts', {
        template_id: template.id, title: title.trim(), contact_id: contact?.id, phone: contact ? undefined : phoneDigits,
        signer_name: contact?.name || (contact ? values.contact_name : signerName)?.trim() || undefined, variables: values, send,
        expires_days: Number(days), message: message.trim() || undefined,
      })
      if (!send) toast.success(t('nc_created'))
      onDone({ ...r.data, sent: send })
    } catch (e) {
      toast.error(apiError(e, t('save_failed')))
    } finally { setBusy(null) }
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={DocumentPlusIcon} title={t('nc_title')}
      footer={templates.length ? <>
        <Button variant="secondary" loading={busy === 'draft'} disabled={!ready || !!busy} onClick={() => submit(false)}>{t('nc_save_draft')}</Button>
        <Button icon={PaperAirplaneIcon} loading={busy === 'send'} disabled={!ready || !!busy} onClick={() => submit(true)}>{t('nc_send')}</Button>
      </> : undefined}>
      {!templates.length ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-sm text-muted">{t('nc_no_templates')}</p>
          <Button icon={PlusIcon} onClick={onCreateTemplate}>{t('new_template')}</Button>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            <Field label={t('nc_template')} required>
              <Select value={templateId} onChange={e => setTemplateId(e.target.value)} options={templates.map(x => ({ value: x.id, label: x.name }))} />
            </Field>

            <Field label={t('nc_contact')} required>
              {contact ? (
                <div className="flex items-center gap-3 rounded-card border border-line bg-surface-2 px-3 py-2.5">
                  <Avatar name={contact.name || contact.phone} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink" dir="auto">{contact.name || displayPhone(contact.phone)}</p>
                    <p className="text-xs text-muted" dir="ltr">{displayPhone(contact.phone)}</p>
                  </div>
                  {!presetContact && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('nc_contact')} onClick={() => { setContact(null); setValues(({ contact_name, contact_email, ...rest }) => rest) }} />}
                </div>
              ) : (
                <div ref={searchBox} className="relative">
                  <Input icon={UserIcon} value={search} placeholder={t('nc_contact_ph')} onChange={e => setSearch(e.target.value)} endAdornment={isFetching ? <Spinner className="h-4 w-4" /> : undefined} />
                  {debounced.length >= 2 && !!found?.length && (
                    <Floating open anchor={searchBox} matchWidth gap={4} as="ul" className="max-h-60 overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-lg">
                      {found.map(c => (
                        <li key={c.id}>
                          <button type="button" onClick={() => { setContact(c); setSearch(''); setValues(({ contact_name, contact_email, ...rest }) => rest) }} className="flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-start hover:bg-surface-2">
                            <Avatar name={c.name || c.phone} size="sm" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm text-ink" dir="auto">{c.name || displayPhone(c.phone)}</span>
                              <span className="block text-xs text-muted" dir="ltr">{displayPhone(c.phone)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </Floating>
                  )}
                </div>
              )}
            </Field>
            {!contact && (
              <div className="grid gap-3 rounded-card border border-dashed border-line-strong p-3 sm:grid-cols-2">
                <p className="text-xs font-medium text-muted sm:col-span-2">{t('nc_or_phone')}</p>
                <Input dir="ltr" inputMode="tel" value={phone} placeholder={t('nc_phone_ph')} onChange={e => setPhone(e.target.value)} aria-label={t('d_phone')} aria-invalid={!!phoneError} />
                <Input value={signerName} maxLength={120} placeholder={t('nc_signer_name')} onChange={e => setSignerName(e.target.value)} aria-label={t('nc_signer_name')} />
              </div>
            )}
            {phoneError && <p role="alert" className="-mt-2 text-xs text-danger">{phoneError}</p>}

            <Field label={t('nc_title_label')} required>
              <Input value={title} maxLength={200} onChange={e => setTitle(e.target.value)} />
            </Field>

            {asked.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {asked.map(v => (
                  <Field key={v} label={name(v)} hint={t('nc_only_here')} required>
                    <Input type={v === 'contact_email' ? 'email' : 'text'} dir={v === 'contact_email' ? 'ltr' : 'auto'} value={values[v] || ''} maxLength={v === 'contact_email' ? 254 : 120}
                      onChange={e => setValues(s => ({ ...s, [v]: e.target.value }))} />
                  </Field>
                ))}
              </div>
            )}

            {custom.length > 0 && (
              <div className="flex flex-col gap-3">
                <p className="text-sm font-medium text-ink">{t('nc_values')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {custom.map(v => (
                    <Field key={v} label={<span dir="ltr" className="font-mono text-xs">{v}</span>}>
                      <Input value={values[v] || ''} maxLength={2000} onChange={e => setValues(s => ({ ...s, [v]: e.target.value }))} />
                    </Field>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)]">
              <Field label={t('nc_expires')}>
                <Select value={days} onChange={e => setDays(e.target.value)} options={['3', '7', '14', '30'].map(n => ({ value: n, label: t('nc_days', { n }) }))} />
              </Field>
              <Field label={t('nc_message')} hint={t('nc_message_hint')}>
                <Textarea rows={2} maxLength={1500} value={message} onChange={e => setMessage(e.target.value)} />
              </Field>
            </div>
            {noCodeTemplate && <p className="rounded-card bg-warning-bg px-3 py-2 text-xs leading-relaxed text-warning">{t('nc_code_template')}</p>}
            {missing.length > 0 && <p className="text-xs text-warning">{t('nc_missing', { list: missing.map(name).join(', ') })}</p>}
          </div>

          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-medium text-ink">{t('preview')}</p>
            {template && <TemplatePreview body={template.body} values={all} dir={dir} />}
            <p className="text-xs text-muted">{t('nc_auto')}: <span dir="ltr" className="font-mono">{BUILTIN_VARS.join(' · ')}</span></p>
          </div>
        </div>
      )}
    </Modal>
  )
}
