// The approved template for each automatic message of one area, for its
// settings page: <OfficialTemplates area="delivery" />
// Shows nothing while the account has no official (Cloud API) number. It has
// its own save button, and unsaved choices survive a reload of the page's data.
import { useEffect, useId, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios, { type AxiosError } from 'axios'
import toast from 'react-hot-toast'
import { CheckCircleIcon, ChevronDownIcon, ClockIcon, ExclamationTriangleIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Button, Card, Field, Input, Select, cn } from '@/components/ui'
import { translate, useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/official-templates'
import { MESSAGE_KINDS, templateProblem, type Area, type AreaTemplates, type MessageKind, type TemplateOption } from '@/lib/wa-message-kinds'

type Key = keyof typeof messages.en
interface Choice { template_name: string; language: string; variables: string[] | null }

const LANGUAGE = /^[a-z]{2,3}(_[A-Za-z]{2,4})?$/
/** Keeps names and phone numbers in one piece inside right-to-left text. */
const ltr = (s: string) => `\u2066${s}\u2069`

function MessageText({ label, children }: { label: string; children: string }) {
  return (
    <div className="self-stretch">
      <p className="mb-1.5 text-xs font-semibold text-muted">{label}</p>
      <p dir="auto" className="whitespace-pre-wrap break-words rounded-2xl border border-line bg-surface-2/60 p-3.5 text-[13px] leading-relaxed text-body">{children}</p>
    </div>
  )
}

function KindRow({ kind, choice, data, disabled, onChange }: {
  kind: MessageKind; choice: Choice; data: AreaTemplates; disabled: boolean; onChange: (c: Choice) => void
}) {
  const { t, lang } = useT(messages)
  const id = useId()
  const [open, setOpen] = useState(false)
  const { params, min = 0, category } = MESSAGE_KINDS[kind]
  const { template_name: name, language } = choice

  const find = (n: string, l: string) => data.templates.find(o => o.name === n && o.language === l)
  const pick = (n: string, l: string) => onChange(n ? { template_name: n, language: l, variables: find(n, l)?.variables ?? null } : { template_name: '', language: '', variables: null })
  const reason = (o: TemplateOption) => {
    const problem = templateProblem(kind, o)
    return problem && t(`reason_${problem}`, { n: o.variableCount, min, max: params.length })
  }
  const chosen = find(name, language)
  const misfit = chosen && reason(chosen)
  const warning = !name ? t('none_chosen') : misfit ? t('misfit', { reason: misfit }) : !chosen && !data.partial ? t('gone') : null
  const badLanguage = !!name && !LANGUAGE.test(language)

  const label = (o: { name: string; language: string }) => ltr(`${o.name} · ${o.language}`)
  const fitting = data.templates.filter(o => !reason(o))
  const options = [
    { value: '', label: t('no_template') },
    ...(name && !chosen ? [{ value: `${name}|${language}`, label: label({ name, language }) }] : []),
    ...fitting.map(o => ({ value: `${o.name}|${o.language}`, label: label(o) })),
    ...data.templates.filter(o => reason(o)).map(o => ({ value: `${o.name}|${o.language}`, label: `${label(o)} (${reason(o)})`, disabled: true })),
  ]
  // Without a template of the list: every value of the message, as {{1}}, {{2}} …
  const variables = chosen && !misfit ? chosen.variables : params.map((_, i) => String(i + 1))
  const example = (o: TemplateOption) => o.body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, v) => translate(messages, o.language.slice(0, 2), `x_${params[variables.indexOf(v)]}` as Key))
  const suggestion = t(`t_${kind}`)

  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}
        className="flex w-full items-start gap-3 rounded-xl px-4 py-3.5 text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal">
        {warning
          ? <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          : <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-ink">{t(`k_${kind}`)}</span>
          {name && <span className="block break-all text-xs text-muted"><bdi dir="ltr">{name} · {language}</bdi></span>}
          {warning && <span className="block text-xs text-warning">{warning}</span>}
        </span>
        <ChevronDownIcon className={cn('mt-0.5 h-5 w-5 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>

      {open && (
        <div id={id} className="flex flex-col gap-4 px-4 pb-5 sm:ps-12">
          {(data.templates.length > 0 || !data.error) && (
            <Field label={t('template')} hint={!fitting.length && !data.partial ? t('no_fit') : undefined}>
              <Select disabled={disabled} value={name ? `${name}|${language}` : ''} options={options}
                onChange={e => { const [n, l = ''] = e.target.value.split('|'); pick(n, l) }} />
            </Field>
          )}
          {data.error && (
            <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
              <Field label={t('name_label')} hint={t('name_hint')}>
                <Input dir="ltr" disabled={disabled} value={name} maxLength={512} spellCheck={false} autoCapitalize="none"
                  onChange={e => pick(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'), language || lang)} />
              </Field>
              <Field label={t('lang_label')} hint={badLanguage ? undefined : t('lang_hint')} error={badLanguage ? t('lang_hint') : undefined}>
                <Input dir="ltr" disabled={disabled || !name} value={language} maxLength={10} spellCheck={false} autoCapitalize="none"
                  onChange={e => pick(name, e.target.value.trim())} />
              </Field>
            </div>
          )}
          {chosen?.only_on && <p className="text-sm text-warning">{t('only_on', { numbers: chosen.only_on.map(ltr).join(', ') })}</p>}

          {variables.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted">{t('vars_title')}</p>
              <ul className="grid gap-x-4 gap-y-1 text-sm text-ink sm:grid-cols-2">
                {variables.map((v, i) => (
                  <li key={v} className="flex gap-2"><code dir="ltr" className="shrink-0 text-muted">{`{{${v}}}`}</code><span>{t(`p_${params[i]}` as Key)}</span></li>
                ))}
              </ul>
            </div>
          )}

          {chosen && !misfit && <MessageText label={t('preview')}>{example(chosen)}</MessageText>}
          {!name && (category === 'authentication' ? <p className="text-sm text-muted">{suggestion}</p> : (
            <div className="flex flex-col items-start gap-3">
              <MessageText label={t('suggested')}>{suggestion}</MessageText>
              <p className="text-sm text-muted">{t('suggest')}</p>
              {/* A new tab: choices that are not saved yet stay on this page. */}
              <Button size="sm" variant="secondary" icon={SparklesIcon} external
                href={`/dashboard/template-assistant?${new URLSearchParams({ name: kind, category: category === 'marketing' ? 'MARKETING' : 'UTILITY', language: lang, body: suggestion })}`}>
                {t('create')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </li>
  )
}

export function OfficialTemplates({ area }: { area: Area }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const { data, error, isFetching, refetch } = useQuery<AreaTemplates, AxiosError>(['official-templates', area],
    () => axios.get('/api/whatsapp/message-templates', { params: { area } }).then(r => r.data), { staleTime: 5 * 60_000 })
  const [edits, setEdits] = useState<Partial<Record<MessageKind, Choice>>>({})
  const dirty = Object.keys(edits).length > 0

  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const save = useMutation(
    () => axios.put('/api/whatsapp/message-templates', { kinds: Object.entries(edits).map(([kind, c]) => ({ kind, ...c })) }, { params: { area } }).then(r => r.data as Pick<AreaTemplates, 'kinds'>), {
      onSuccess: ({ kinds }) => {
        qc.setQueryData<AreaTemplates | undefined>(['official-templates', area], d => d && { ...d, kinds })
        setEdits({})
        toast.success(t('saved'))
      },
      onError: () => { toast.error(t('save_failed')) },
    })

  // 403: the plan or the team role does not include this page; the page says so itself.
  if (error && !data && error.response?.status !== 403) {
    return (
      <Card as="section" className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-[15px] font-semibold text-ink">{t('title')}</h2><p className="text-sm text-muted">{t('load_error')}</p></div>
        <Button size="sm" variant="secondary" loading={isFetching} onClick={() => refetch()}>{t('retry')}</Button>
      </Card>
    )
  }
  if (!data?.needed) return null
  const change = (saved: AreaTemplates['kinds'][number], c: Choice) => setEdits(e => {
    const next = { ...e, [saved.kind]: c }
    if (c.template_name === (saved.template_name || '') && c.language === (saved.language || '')) delete next[saved.kind]
    return next
  })
  const invalid = Object.values(edits).some(c => c.template_name && !LANGUAGE.test(c.language))

  return (
    <Card as="section" className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><ClockIcon className="h-5 w-5" aria-hidden="true" /></span>
        <div><h2 className="text-[15px] font-semibold text-ink">{t('title')}</h2><p className="text-sm text-muted">{t('desc')}</p></div>
      </div>
      {data.error && (
        <p className="break-words rounded-xl border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
          {data.error === 'no_waba_id' ? t('no_waba') : data.error === 'too_many' ? t('too_many') : t('load_failed', { error: ltr(data.error) })}
        </p>
      )}
      <ul className="flex flex-col divide-y divide-line-soft rounded-xl border border-line">
        {data.kinds.map(k => (
          <KindRow key={k.kind} kind={k.kind} data={data} disabled={!data.can_edit || save.isLoading} onChange={c => change(k, c)}
            choice={edits[k.kind] || { template_name: k.template_name || '', language: k.language || '', variables: null }} />
        ))}
      </ul>
      {data.can_edit && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {dirty && <span className="text-sm text-muted">{t('unsaved')}</span>}
          <Button disabled={!dirty || invalid} loading={save.isLoading} onClick={() => save.mutate()}>{t('save')}</Button>
        </div>
      )}
    </Card>
  )
}
