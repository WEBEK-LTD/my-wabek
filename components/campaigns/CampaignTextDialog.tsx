// Fill in the blanks of a campaign that is not being sent: its own text, or the
// values of its template (PUT /api/campaigns/[id]).
import { useEffect, useState } from 'react'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { PencilSquareIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Textarea } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/campaign-detail'
import componentMessages from '@/locales/dashboard/campaign-components'
import common from '@/locales/dashboard/common-a'
import { friendlyError, placeholderList } from './shared'

interface EditableCampaign {
  id: string
  message?: string | null
  template_name?: string | null
  template_variables?: string[] | null
  meta?: Record<string, any> | null
}

/** The values a template campaign fills in per contact, in the order they are shown. */
interface TemplateValues { variables: string[]; header: string[]; buttons: Array<{ index: number; text: string }> }

const valuesOf = (c: EditableCampaign): TemplateValues => ({
  variables: c.template_variables || [], header: c.meta?.template_header_params || [], buttons: c.meta?.template_button_params || [],
})

export function CampaignTextDialog({ campaign, blanks, open, onClose, onSaved }: {
  campaign: EditableCampaign
  blanks: string[]
  open: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tcomp } = useT(componentMessages)
  const [text, setText] = useState('')
  const [values, setValues] = useState<TemplateValues>(valuesOf(campaign))
  useEffect(() => {
    if (!open) return
    setText(campaign.message || '')
    setValues(valuesOf(campaign))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const names: string[] = campaign.meta?.template_param_names || []
  // The stored text of a template campaign (report, inbox) follows its values.
  const filledText = () => values.variables.reduce((out, v, i) => {
    const before = valuesOf(campaign).variables[i]
    return v.trim() ? out.replace(before?.trim() ? before : `{{${names[i] || i + 1}}}`, () => v) : out
  }, campaign.message || '')

  const save = useMutation(() => axios.put(`/api/campaigns/${campaign.id}`, campaign.template_name ? {
    message: filledText() || undefined,
    ...(values.variables.length ? { template_variables: values.variables } : {}),
    ...(values.header.length ? { template_header_params: values.header } : {}),
    ...(values.buttons.length ? { template_button_params: values.buttons } : {}),
  } : { message: text }), {
    onSuccess: () => { toast.success(t('text_saved')); onClose(); onSaved() },
    onError: e => { toast.error(friendlyError(e, t('text_save_failed'))) },
  })

  const replaceAt = <T,>(list: T[], i: number, v: T) => list.map((x, k) => (k === i ? v : x))
  return (
    <Modal open={open} onClose={onClose} icon={PencilSquareIcon} title={t('edit_text')} description={tcomp('blanks_body', { list: placeholderList(blanks) })}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button loading={save.isLoading} disabled={!campaign.template_name && !text.trim()} onClick={() => save.mutate()}>{tc('save')}</Button>
      </>}>
      {campaign.template_name ? (
        <div className="space-y-3">
          {values.header.map((v, i) => (
            <Field key={`h${i}`} label={t('field_header')}>
              <Input dir="auto" value={v} maxLength={60} onChange={e => setValues(s => ({ ...s, header: replaceAt(s.header, i, e.target.value) }))} />
            </Field>
          ))}
          {values.variables.map((v, i) => (
            <Field key={`v${i}`} label={<span dir="ltr" className="font-mono text-[13px]">{`{{${names[i] || i + 1}}}`}</span>}>
              <Input dir="auto" value={v} onChange={e => setValues(s => ({ ...s, variables: replaceAt(s.variables, i, e.target.value) }))} />
            </Field>
          ))}
          {values.buttons.map((b, i) => (
            <Field key={`b${b.index}`} label={t('field_button', { n: b.index + 1 })}>
              <Input dir="ltr" value={b.text} onChange={e => setValues(s => ({ ...s, buttons: replaceAt(s.buttons, i, { ...b, text: e.target.value }) }))} />
            </Field>
          ))}
        </div>
      ) : (
        <Textarea rows={9} dir="auto" value={text} onChange={e => setText(e.target.value)} aria-label={t('message_title')} />
      )}
    </Modal>
  )
}
