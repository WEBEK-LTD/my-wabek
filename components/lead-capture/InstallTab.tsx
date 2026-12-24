// Lead capture → Install: the one-line snippet, site key, number, allowed domains, form codes.
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowDownTrayIcon, ArrowPathIcon, BookOpenIcon, CodeBracketIcon, PhoneIcon, PlusIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, Field, Input, Select, Textarea } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/install'
import common from '@/locales/dashboard/lead-capture/common'
import { FORMS_KEY } from './FormsTab'
import { CodeBlock, OVERVIEW_KEY, SaveBar, ViewOnlyNotice, formCode, snippetFor, useErrText, useNumberLabel, type LeadForm, type Overview, SectionTitle } from './shared'
import type { EmbedSettings } from './shared'
import { wrongDomains } from '@/lib/lead-capture/core'

export default function InstallTab({ overview, embed, canEdit }: { overview: Overview; embed: EmbedSettings; canEdit: boolean }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useErrText()
  const numberLabel = useNumberLabel()
  const qc = useQueryClient()
  const instances = overview.instances || []
  const formsAllowed = overview.plan.features.allow_lead_forms
  const forms = useQuery<{ forms: LeadForm[] }>(FORMS_KEY, () => axios.get('/api/lead-capture/forms').then(r => r.data), { retry: 1, enabled: formsAllowed })
  const scriptUrl = overview.script_url || ''
  const snippet = snippetFor(scriptUrl, embed.public_key)

  const initial = useMemo(() => ({ instance_id: embed.instance_id || '', wa_phone: embed.wa_phone ? `+${embed.wa_phone}` : '', domains: embed.allowed_domains.join('\n') }), [embed])
  const [draft, setDraft] = useState(initial)
  useEffect(() => setDraft(initial), [initial])
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const [rotating, setRotating] = useState(false)
  const wrong = wrongDomains(draft.domains.split(/[\n,]+/))
  const [showWrong, setShowWrong] = useState(false)

  const save = useMutation(() => axios.put('/api/lead-capture/embed', {
    instance_id: draft.instance_id || null,
    wa_phone: draft.wa_phone.trim() || null,
    allowed_domains: draft.domains.split(/[\n,]+/).map(s => s.trim()).filter(Boolean),
  }).then(r => r.data), {
    onSuccess: () => { qc.invalidateQueries(OVERVIEW_KEY); toast.success(tc('saved')) },
    onError: (e: unknown) => void toast.error(errText(e, tc('save_failed'))),
  })
  const rotate = useMutation(() => axios.put('/api/lead-capture/embed', { rotate_key: true }).then(r => r.data), {
    onSuccess: () => { qc.invalidateQueries(OVERVIEW_KEY); setRotating(false); toast.success(t('rotated')) },
    onError: (e: unknown) => void toast.error(errText(e, tc('save_failed'))),
  })
  // Choosing a number fills the visitor-facing number from it.
  const pickInstance = (id: string) => {
    const inst = instances.find(i => i.id === id)
    setDraft(d => ({ ...d, instance_id: id, wa_phone: inst?.phone_number ? `+${inst.phone_number.replace(/\D/g, '')}` : d.wa_phone }))
  }
  const ro = !canEdit
  const activeForms = (forms.data?.forms || []).filter(f => f.is_active)

  return (
    <div className="flex flex-col gap-5">
      {ro && <ViewOnlyNotice />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <SectionTitle icon={CodeBracketIcon} title={t('snippet_title')} subtitle={t('snippet_desc')} />
          <div className="mt-5 flex flex-col gap-4">
            <CodeBlock code={snippet} copiedMessage={t('snippet_copied')} />
            <p className="text-[13px] text-muted">{t('snippet_hint')}</p>
            <div className="flex flex-col gap-3 rounded-field border border-line-soft bg-surface-2/60 p-3.5 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('key')}</p>
                <p dir="ltr" className="mt-0.5 truncate text-start font-mono text-sm text-ink">{embed.public_key}</p>
                <p className="mt-1 text-xs text-muted">{t('key_hint')}</p>
              </div>
              {canEdit && <Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={() => setRotating(true)}>{t('rotate')}</Button>}
            </div>
          </div>
        </Card>
        <Card>
          <SectionTitle title={t('status_title')} as="h3" />
          <ul className="mt-4 flex flex-col gap-3 text-sm">
            <li className="flex items-center justify-between gap-3"><span className="text-muted">{t('status_button')}</span>
              <Badge tone={embed.button_enabled ? 'success' : 'neutral'} dot>{embed.button_enabled ? tc('on') : tc('off')}</Badge></li>
            <li className="flex items-center justify-between gap-3"><span className="text-muted">{t('status_chat')}</span>
              <Badge tone={embed.chat_enabled ? 'success' : 'neutral'} dot>{embed.chat_enabled ? tc('on') : tc('off')}</Badge></li>
            {formsAllowed && <li className="flex items-center justify-between gap-3"><span className="text-muted">{t('status_forms')}</span>
              <span className="font-semibold text-ink">{fmtNumber(overview.forms_active ?? 0)}</span></li>}
          </ul>
          <Button href="/docs/guides/lead-capture" variant="ghost" size="sm" icon={BookOpenIcon} className="mt-5 w-full">{t('docs')}</Button>
        </Card>
      </div>

      <Card>
        <SectionTitle icon={PhoneIcon} title={t('site_title')} subtitle={t('site_desc')} />
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-5">
            {instances.length ? (
              <Field label={t('instance')}>
                <Select value={draft.instance_id} onChange={e => pickInstance(e.target.value)} disabled={ro} placeholder={t('instance_none')}
                  options={instances.map(i => ({ value: i.id, label: numberLabel(i) }))} />
              </Field>
            ) : (
              <div className="flex flex-col items-start gap-2 rounded-field border border-dashed border-line-strong p-4">
                <p className="text-sm text-muted">{t('no_numbers')}</p>
                {canEdit && <Button size="sm" variant="secondary" icon={PlusIcon} href="/dashboard/instances">{t('connect_number')}</Button>}
              </div>
            )}
            <Field label={t('wa_phone')} hint={t('wa_phone_hint')}>
              <Input dir="ltr" inputMode="tel" value={draft.wa_phone} maxLength={24} onChange={e => setDraft(d => ({ ...d, wa_phone: e.target.value }))} placeholder={t('wa_phone_ph')} disabled={ro} />
            </Field>
          </div>
          <Field label={t('domains')} hint={t('domains_hint')} error={showWrong && wrong.length ? t('domains_wrong', { list: wrong.slice(0, 3).join(', ') }) : undefined}>
            <Textarea rows={5} dir="ltr" className="font-mono text-[13px]" value={draft.domains} onChange={e => setDraft(d => ({ ...d, domains: e.target.value }))} placeholder={t('domains_ph')} disabled={ro} />
          </Field>
        </div>
        {canEdit && <SaveBar dirty={dirty} saving={save.isLoading} onSave={() => { if (wrong.length) setShowWrong(true); else save.mutate() }} onDiscard={() => setDraft(initial)} />}
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        {formsAllowed && (
          <Card>
            <SectionTitle title={t('forms_title')} subtitle={t('forms_desc')} as="h3" />
            <div className="mt-4 flex flex-col gap-3">
              {forms.isLoading ? <div className="h-16 animate-pulse rounded-field bg-surface-2" />
                : !activeForms.length ? (
                  <div className="flex flex-col items-start gap-2">
                    <p className="text-sm text-muted">{t('no_forms')}</p>
                    {canEdit && <Button size="sm" variant="secondary" icon={PlusIcon} href="/dashboard/lead-capture/forms/new">{t('create_form')}</Button>}
                  </div>
                ) : activeForms.map(f => (
                  <div key={f.id} className="flex flex-col gap-1.5">
                    <span className="text-[13px] font-semibold text-ink">{f.name}</span>
                    <CodeBlock code={formCode(f.public_id)} />
                  </div>
                ))}
            </div>
          </Card>
        )}
        <Card>
          <SectionTitle title={t('wp_title')} subtitle={t('wp_desc')} as="h3" />
          <div className="mt-4 flex flex-col gap-3">
            <span className="text-[13px] font-semibold text-ink">{t('wp_shortcode')}</span>
            <CodeBlock code={`[wabek_form id="${activeForms[0]?.public_id || 'FORM_ID'}"]`} />
            <Button href="/downloads/wabek-wordpress-plugin.zip" variant="secondary" size="sm" icon={ArrowDownTrayIcon} className="self-start">{t('wp_download')}</Button>
          </div>
        </Card>
      </div>

      <ConfirmDialog destructive open={rotating} onClose={() => setRotating(false)} onConfirm={() => rotate.mutate()} loading={rotate.isLoading}
        title={t('rotate_title')} description={t('rotate_desc')} confirmLabel={t('rotate_confirm')} />
    </div>
  )
}
