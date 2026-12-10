// Create / edit a contract template with {{variables}} and a live preview.
import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { DocumentTextIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { templateVariables } from '@/lib/crm-support/template'
import messages from '@/locales/dashboard/crm-support/contracts'
import common from '@/locales/dashboard/common-a'
import { BUILTIN_VARS, LANGS, type ContractTemplate } from './shared'

/** Contract text with {{variables}} shown as chips. */
export function TemplatePreview({ body, values, dir }: { body: string; values?: Record<string, string>; dir: 'ltr' | 'rtl' }) {
  const parts = body.split(/(\{\{\s*[\p{L}\p{N}_.-]{1,60}\s*\}\})/u)
  return (
    <div dir={dir} className="max-h-[420px] overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-line bg-surface p-4 text-[13.5px] leading-7 text-body">
      {parts.map((p, i) => {
        const m = p.match(/^\{\{\s*([\p{L}\p{N}_.-]{1,60})\s*\}\}$/u)
        if (!m) return <span key={i}>{p}</span>
        const v = values?.[m[1]]
        return v
          ? <mark key={i} className="rounded bg-success-bg px-1 text-success">{v}</mark>
          : <mark key={i} className="rounded bg-chip px-1 font-mono text-[12px] text-chip-ink" dir="ltr">{m[1]}</mark>
      })}
    </div>
  )
}

export default function TemplateEditorModal({ open, template, onClose, onSaved }: {
  open: boolean; template: ContractTemplate | null; onClose: () => void; onSaved: (t: ContractTemplate) => void
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  const [language, setLanguage] = useState('en')
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    if (!open) return
    setName(template?.name || '')
    setBody(template?.body || '')
    setLanguage(template?.language || (typeof document !== 'undefined' && document.documentElement.lang === 'ar' ? 'ar' : 'en'))
  }, [open, template])

  const vars = useMemo(() => templateVariables(body), [body])
  const dir = language === 'ar' ? 'rtl' : 'ltr'

  const insert = (v: string) => {
    const el = ref.current
    const token = `{{${v}}}`
    if (!el) { setBody(b => b + token); return }
    const start = el.selectionStart ?? body.length, end = el.selectionEnd ?? body.length
    const next = body.slice(0, start) + token + body.slice(end)
    setBody(next)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + token.length, start + token.length) })
  }

  const save = async () => {
    setSaving(true)
    try {
      const payload = { name: name.trim(), body, language }
      const r = template ? await axios.put(`/api/crm/contracts/templates/${template.id}`, payload) : await axios.post('/api/crm/contracts/templates', payload)
      toast.success(t('tpl_saved'))
      onSaved(r.data.template)
    } catch (e) {
      toast.error(apiError(e, t('save_failed')))
    } finally { setSaving(false) }
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={DocumentTextIcon} title={template ? t('tpl_edit') : t('new_template')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button loading={saving} disabled={!name.trim() || !body.trim()} onClick={save}>{tc('save')}</Button>
      </>}>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]">
            <Field label={t('tpl_name')} required>
              <Input value={name} maxLength={120} placeholder={t('tpl_name_ph')} onChange={e => setName(e.target.value)} autoFocus />
            </Field>
            <Field label={t('tpl_language')}>
              <Select value={language} onChange={e => setLanguage(e.target.value)} options={LANGS.map(l => ({ value: l, label: t(`lang_${l}` as 'lang_en') }))} />
            </Field>
          </div>
          <Field label={t('tpl_body')} hint={t('tpl_body_hint')} required>
            <Textarea ref={ref} dir={dir} rows={14} maxLength={50000} value={body} onChange={e => setBody(e.target.value)} className="font-[inherit] leading-7" />
          </Field>
          <div>
            <p className="mb-2 text-xs font-medium text-muted">{t('tpl_insert')}</p>
            <div className="flex flex-wrap gap-1.5">
              {[...BUILTIN_VARS, ...vars.filter(v => !(BUILTIN_VARS as readonly string[]).includes(v))].map(v => (
                <button key={v} type="button" onClick={() => insert(v)} dir="ltr"
                  className="rounded-lg border border-line bg-surface-2 px-2 py-1 font-mono text-[11.5px] text-body transition hover:border-brand-teal hover:text-ink">
                  {`{{${v}}}`}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-ink">{t('preview')}</p>
            <span className="text-xs text-muted">{t('tpl_variables', { n: vars.length })}</span>
          </div>
          {body.trim()
            ? <TemplatePreview body={body} dir={dir} />
            : <div className="flex min-h-[200px] items-center justify-center rounded-card border border-dashed border-line-strong p-6 text-center text-sm text-muted">{t('tpl_empty_desc')}</div>}
        </div>
      </div>
    </Modal>
  )
}
