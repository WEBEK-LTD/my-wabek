import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AdminLayout from '@/components/layout/AdminLayout'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowUturnLeftIcon, ComputerDesktopIcon, DevicePhoneMobileIcon, DocumentTextIcon, EnvelopeIcon,
  PaperAirplaneIcon, VariableIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, ConfirmDialog, Field, Input, PageHeader, SearchInput, Skeleton, Tabs, Textarea, Tooltip, cn } from '@/components/ui'
import { useApiError, useAdminT, type AdminT } from '@/components/admin/i18n'
import { ErrorState } from '@/components/admin/shared'
import messages from '@/locales/admin/email-templates'

type Lang = 'en' | 'ar' | 'fr' | 'tr'
type FieldKey = 'subject' | 'heading' | 'body' | 'button_label'
type Content = Record<FieldKey, string>
type Group = 'account' | 'security' | 'team' | 'support' | 'status' | 'system'
type Audience = 'customer' | 'admin' | 'subscriber'

interface TemplateInfo {
  key: string
  group: Group
  audience: Audience
  button: boolean
  vars: { name: string; kind: string }[]
  defaults: Record<Lang, Partial<Content>>
}
interface ApiData {
  templates: TemplateInfo[]
  overrides: Record<string, Partial<Record<Lang, Partial<Content>>>>
  limits: Record<FieldKey, number>
  adminEmail: string
}
interface Rendered { subject: string; html: string; text: string }

const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
const FIELDS: FieldKey[] = ['subject', 'heading', 'body', 'button_label']
const GROUP_ORDER: Group[] = ['security', 'account', 'team', 'support', 'status', 'system']
const QUERY_KEY = 'admin-email-templates'
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

type T = AdminT<typeof messages.en>
const tplName = (t: T, key: string) => t(`tpl_${key}` as keyof typeof messages.en)
const tplDesc = (t: T, key: string) => t(`tplDesc_${key}` as keyof typeof messages.en)
const varLabel = (t: T, name: string) => t(`var_${name}` as keyof typeof messages.en)

/** What the editor starts from: stored override per field, else the default. */
function savedContent(tpl: TemplateInfo, overrides: ApiData['overrides'], lang: Lang): Content {
  const o = overrides[tpl.key]?.[lang] || {}
  const d = tpl.defaults[lang] || {}
  const out = {} as Content
  for (const f of FIELDS) out[f] = (o[f] ?? d[f] ?? '') as string
  return out
}

const same = (a: Content, b: Content) => FIELDS.every(f => (a[f] || '') === (b[f] || ''))

export default function EmailTemplatesPage() {
  const { t } = useAdminT(messages)
  const apiError = useApiError()
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery<ApiData>(QUERY_KEY, () => axios.get('/api/admin/email-templates').then(r => r.data))

  const [selected, setSelected] = useState('password_reset')
  const [lang, setLang] = useState<Lang>('en')
  const [drafts, setDrafts] = useState<Record<string, Content>>({})
  const [q, setQ] = useState('')
  const [testTo, setTestTo] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)
  const [view, setView] = useState<'desktop' | 'mobile' | 'text'>('desktop')
  const [preview, setPreview] = useState<Rendered | null>(null)
  const [previewState, setPreviewState] = useState<'idle' | 'loading' | 'error'>('idle')
  const editorRef = useRef<HTMLDivElement>(null)

  useEffect(() => { if (data?.adminEmail && !testTo) setTestTo(data.adminEmail) }, [data?.adminEmail]) // eslint-disable-line react-hooks/exhaustive-deps

  const templates = useMemo(() => data?.templates || [], [data])
  const overrides = useMemo(() => data?.overrides || {}, [data])
  const tpl = templates.find(x => x.key === selected)
  const draftKey = `${selected}:${lang}`
  const saved = useMemo(() => (tpl ? savedContent(tpl, overrides, lang) : null), [tpl, overrides, lang])
  const content = drafts[draftKey] || saved
  const dirty = !!(content && saved && drafts[draftKey] && !same(content, saved))
  const isDirty = useCallback((key: string, l: Lang) => {
    const d = drafts[`${key}:${l}`]
    const tp = templates.find(x => x.key === key)
    return !!(d && tp && !same(d, savedContent(tp, overrides, l)))
  }, [drafts, templates, overrides])

  /* ── Live preview (debounced, latest request wins) ── */
  const reqId = useRef(0)
  useEffect(() => {
    if (!content || !tpl) return
    const id = ++reqId.current
    setPreviewState('loading')
    const timer = setTimeout(() => {
      axios.post('/api/admin/email-templates', { action: 'preview', key: tpl.key, lang, content })
        .then(r => { if (id === reqId.current) { setPreview(r.data); setPreviewState('idle') } })
        .catch(() => { if (id === reqId.current) setPreviewState('error') })
    }, 350)
    return () => clearTimeout(timer)
  }, [tpl, lang, content])

  /* ── Editing ── */
  const fieldRefs = useRef<Partial<Record<FieldKey, HTMLInputElement | HTMLTextAreaElement | null>>>({})
  const lastField = useRef<FieldKey>('body')

  const setField = (f: FieldKey, v: string) => {
    if (!content) return
    setDrafts(d => ({ ...d, [draftKey]: { ...content, [f]: v } }))
  }

  const insertVar = (name: string) => {
    if (!content) return
    const f = lastField.current === 'button_label' && !tpl?.button ? 'body' : lastField.current
    const el = fieldRefs.current[f]
    const token = `{{${name}}}`
    const value = content[f] || ''
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    const next = value.slice(0, start) + token + value.slice(end)
    setField(f, next)
    requestAnimationFrame(() => {
      const e = fieldRefs.current[f]
      if (!e) return
      e.focus()
      const pos = start + token.length
      e.setSelectionRange(pos, pos)
    })
  }

  const discard = () => setDrafts(d => { const n = { ...d }; delete n[draftKey]; return n })

  const putMut = useMutation(
    (body: { key: string; lang: Lang; content: Content | null }) => axios.put('/api/admin/email-templates', body).then(r => r.data as { overrides: ApiData['overrides'] }),
    {
      onSuccess: (res, vars) => {
        qc.setQueryData<ApiData | undefined>(QUERY_KEY, old => (old ? { ...old, overrides: res.overrides } : old))
        setDrafts(d => { const n = { ...d }; delete n[`${vars.key}:${vars.lang}`]; return n })
        toast.success(vars.content ? t('templateSaved') : t('resetDone'))
      },
      onError: e => { toast.error(apiError(e, t('failedSave'))) },
    },
  )

  const save = () => {
    if (!content || !tpl) return
    if (!content.subject.trim() || !content.body.trim()) { toast.error(t('subjectBodyRequired')); return }
    putMut.mutate({ key: tpl.key, lang, content })
  }

  const reset = async () => {
    if (!tpl) return
    await putMut.mutateAsync({ key: tpl.key, lang, content: null }).catch(() => {})
    setConfirmReset(false)
  }

  const testMut = useMutation(
    () => axios.post('/api/admin/email-templates', { action: 'test', key: selected, lang, content, to: testTo.trim() }),
    {
      onSuccess: () => { toast.success(t('testSent', { email: testTo.trim() })) },
      onError: e => { toast.error(apiError(e, t('testFailed'))) },
    },
  )
  const sendTest = () => {
    if (!EMAIL_RE.test(testTo.trim())) { toast.error(t('invalidTestEmail')); return }
    testMut.mutate()
  }

  /* ── List ── */
  const filtered = templates.filter(x => {
    if (!q.trim()) return true
    const s = q.toLowerCase()
    return [x.key, tplName(t, x.key), tplDesc(t, x.key)].some(v => v.toLowerCase().includes(s))
  })
  const customCount = templates.filter(x => Object.keys(overrides[x.key] || {}).length).length

  const choose = (key: string) => {
    setSelected(key)
    // On narrow screens the editor is below the list.
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      requestAnimationFrame(() => editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
  }

  const rtlField = lang === 'ar'
  const langLabel = (l: Lang) => t(`lang_${l}` as keyof typeof messages.en)
  const customizedLangs = (key: string) => LANGS.filter(l => overrides[key]?.[l] && Object.keys(overrides[key]?.[l] || {}).length)

  return (
    <AdminLayout title={t('emailTemplates')}>
      <PageHeader className="mb-6"
        eyebrow={t('email')}
        title={t('emailTemplates')}
        description={t('pageDescription')}
      />

      {isError ? <ErrorState title={t('loadFailed')} onRetry={() => refetch()} /> : (
        <div className="grid gap-5 xl:grid-cols-[320px_minmax(0,1fr)]">
          {/* ── Template list ── */}
          <Card padding="none" className="xl:sticky xl:top-[72px] xl:max-h-[calc(100vh-96px)] xl:self-start xl:overflow-y-auto">
            <div className="space-y-3 border-b border-line-soft p-4">
              <p className="text-xs text-muted">{t('templatesCount', { n: templates.length, custom: customCount })}</p>
              <SearchInput size="sm" value={q} onChange={setQ} placeholder={t('searchTemplates')} />
            </div>
            {isLoading ? (
              <div className="space-y-2 p-4">{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-14" />)}</div>
            ) : (
              <nav aria-label={t('emailTemplates')} className="p-2">
                {GROUP_ORDER.map(g => {
                  const items = filtered.filter(x => x.group === g)
                  if (!items.length) return null
                  return (
                    <div key={g} className="mb-2">
                      <p className="px-3 pb-1 pt-3 text-2xs font-semibold uppercase tracking-wide text-muted">{t(`group_${g}` as keyof typeof messages.en)}</p>
                      <ul>
                        {items.map(x => {
                          const active = x.key === selected
                          const langs = customizedLangs(x.key)
                          const unsaved = LANGS.some(l => isDirty(x.key, l))
                          return (
                            <li key={x.key}>
                              <button type="button" onClick={() => choose(x.key)} aria-current={active ? 'true' : undefined}
                                className={cn('w-full rounded-xl px-3 py-2.5 text-start transition-colors', active ? 'bg-chip text-chip-ink' : 'hover:bg-surface-2')}>
                                <span className="flex items-center gap-2">
                                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">{tplName(t, x.key)}</span>
                                  {unsaved && <span className="h-2 w-2 shrink-0 rounded-full bg-warning" aria-label={t('unsaved')} />}
                                </span>
                                <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{tplDesc(t, x.key)}</span>
                                {langs.length > 0 && (
                                  <span className="mt-1.5 flex flex-wrap gap-1">
                                    {langs.map(l => <span key={l} dir="ltr" className="rounded-md bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] uppercase text-body">{l}</span>)}
                                  </span>
                                )}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  )
                })}
                {!filtered.length && <p className="p-6 text-center text-sm text-muted">{t('noMatches')}</p>}
              </nav>
            )}
          </Card>

          {/* ── Editor + preview ── */}
          <div ref={editorRef} className="min-w-0 scroll-mt-20 space-y-5">
            {isLoading || !tpl || !content ? (
              <Card><div className="space-y-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-24" />)}</div></Card>
            ) : (
              <>
                <Card padding="none">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft p-4 sm:px-5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="section-title">{tplName(t, tpl.key)}</h2>
                        <Badge size="sm" tone={tpl.audience === 'customer' ? 'brand' : tpl.audience === 'admin' ? 'violet' : 'info'}>{t(`audience_${tpl.audience}` as keyof typeof messages.en)}</Badge>
                        {customizedLangs(tpl.key).includes(lang) && <Badge size="sm" tone="success">{t('customized')}</Badge>}
                        {dirty && <Badge size="sm" tone="warning">{t('unsaved')}</Badge>}
                      </div>
                      <p className="mt-1 text-sm text-muted">{tplDesc(t, tpl.key)}</p>
                    </div>
                    <code dir="ltr" className="rounded-md bg-surface-3 px-2 py-0.5 font-mono text-xs text-muted">{tpl.key}</code>
                  </div>

                  <div className="px-4 pt-3 sm:px-5">
                    <Tabs variant="pills" size="sm" value={lang} onChange={id => setLang(id as Lang)} idPrefix="email-lang" aria-label={t('emailTemplates')}
                      tabs={LANGS.map(l => ({
                        id: l,
                        label: <span className="inline-flex items-center gap-1.5">{langLabel(l)}{isDirty(tpl.key, l) && <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden="true" />}</span>,
                      }))} />
                  </div>

                  <div className="grid gap-5 p-4 sm:p-5 2xl:grid-cols-[minmax(0,1fr)_240px]">
                    <div className="space-y-4" role="tabpanel" id={`email-lang-panel-${lang}`} aria-labelledby={`email-lang-tab-${lang}`}>
                      <Field label={t('fieldSubject')} required>
                        <Input dir={rtlField ? 'rtl' : 'ltr'} value={content.subject} maxLength={data?.limits.subject}
                          ref={el => { fieldRefs.current.subject = el }} onFocus={() => { lastField.current = 'subject' }}
                          placeholder={tpl.defaults[lang]?.subject} onChange={e => setField('subject', e.target.value)} />
                      </Field>
                      <Field label={t('fieldHeading')}>
                        <Input dir={rtlField ? 'rtl' : 'ltr'} value={content.heading} maxLength={data?.limits.heading}
                          ref={el => { fieldRefs.current.heading = el }} onFocus={() => { lastField.current = 'heading' }}
                          placeholder={tpl.defaults[lang]?.heading} onChange={e => setField('heading', e.target.value)} />
                      </Field>
                      <Field label={t('fieldBody')} required
                        hint={<>{t('bodyHint')}{tpl.vars.some(v => v.kind === 'code' || v.kind === 'quote') && <> {t('codeHint', { token: tpl.vars.filter(v => v.kind === 'code' || v.kind === 'quote').map(v => `{{${v.name}}}`).join(' / ') })}</>}</>}>
                        <Textarea dir={rtlField ? 'rtl' : 'ltr'} rows={14} value={content.body} maxLength={data?.limits.body}
                          ref={el => { fieldRefs.current.body = el }} onFocus={() => { lastField.current = 'body' }}
                          className="font-[inherit] leading-relaxed" onChange={e => setField('body', e.target.value)} />
                      </Field>
                      {tpl.button && (
                        <Field label={t('fieldButton')} hint={t('buttonHint', { token: '{{url}}' })}>
                          <Input dir={rtlField ? 'rtl' : 'ltr'} value={content.button_label} maxLength={data?.limits.button_label}
                            ref={el => { fieldRefs.current.button_label = el }} onFocus={() => { lastField.current = 'button_label' }}
                            placeholder={tpl.defaults[lang]?.button_label} onChange={e => setField('button_label', e.target.value)} />
                        </Field>
                      )}
                      <p className="text-xs text-muted">{t('usesDefault')}</p>
                    </div>

                    <div className="space-y-2">
                      <p className="flex items-center gap-1.5 text-sm font-semibold text-ink"><VariableIcon className="h-4 w-4 text-muted" aria-hidden="true" />{t('variables')}</p>
                      <p className="text-xs text-muted">{t('variablesHint')}</p>
                      <div className="flex flex-wrap gap-1.5 2xl:flex-col 2xl:items-stretch">
                        {tpl.vars.map(v => (
                          <Tooltip key={v.name} content={varLabel(t, v.name)}>
                            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => insertVar(v.name)}
                              className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2 py-1 text-start transition-colors hover:border-brand-teal hover:bg-chip/40">
                              <span dir="ltr" className="font-mono text-xs text-ink">{`{{${v.name}}}`}</span>
                              <span className="hidden truncate text-2xs text-muted 2xl:inline">{varLabel(t, v.name)}</span>
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft p-4 sm:px-5">
                    <Button size="sm" variant="ghost" icon={ArrowUturnLeftIcon} className="rtl:[&_svg]:-scale-x-100"
                      disabled={!customizedLangs(tpl.key).includes(lang) || putMut.isLoading} onClick={() => setConfirmReset(true)}>
                      {t('resetDefault')}
                    </Button>
                    <div className="flex flex-wrap items-center gap-2">
                      {dirty && <Button size="sm" variant="secondary" onClick={discard}>{t('discardChanges')}</Button>}
                      <Button size="sm" loading={putMut.isLoading} disabled={!dirty} onClick={save}>{t('saveLanguage', { lang: langLabel(lang) })}</Button>
                    </div>
                  </div>
                </Card>

                <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_300px]">
                  <Card padding="none">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft p-4 sm:px-5">
                      <CardHeader icon={EnvelopeIcon} title={t('preview')} subtitle={t('previewSample')} />
                      <Tabs variant="segmented" size="sm" value={view} onChange={id => setView(id as typeof view)} idPrefix="email-view" aria-label={t('preview')}
                        tabs={[
                          { id: 'desktop', label: t('previewDesktop'), icon: ComputerDesktopIcon },
                          { id: 'mobile', label: t('previewMobile'), icon: DevicePhoneMobileIcon },
                          { id: 'text', label: t('previewText'), icon: DocumentTextIcon },
                        ]} />
                    </div>
                    <div className="space-y-3 p-4 sm:p-5">
                      <div className="flex items-baseline gap-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                        <span className="shrink-0 text-muted">{t('previewSubject')}:</span>
                        <span dir="auto" className="min-w-0 truncate font-medium text-ink">{preview?.subject || '…'}</span>
                      </div>
                      <div className={cn('relative overflow-hidden rounded-2xl border border-line bg-[#EDF3F3]', previewState === 'loading' && 'opacity-80')}>
                        {previewState === 'error' && !preview ? (
                          <p className="p-10 text-center text-sm text-muted">{t('previewFailed')}</p>
                        ) : !preview ? (
                          <p className="p-10 text-center text-sm text-muted">{t('previewLoading')}</p>
                        ) : view === 'text' ? (
                          <pre dir="auto" className="max-h-[720px] overflow-auto whitespace-pre-wrap bg-surface p-5 font-mono text-xs leading-relaxed text-body">{preview.text}</pre>
                        ) : (
                          <iframe title={t('preview')} srcDoc={preview.html} sandbox=""
                            className={cn('mx-auto block h-[720px] border-0 bg-[#EDF3F3] [color-scheme:light]', view === 'mobile' ? 'w-[380px] max-w-full' : 'w-full')} />
                        )}
                      </div>
                    </div>
                  </Card>

                  <Card className="space-y-3 2xl:self-start">
                    <CardHeader icon={PaperAirplaneIcon} title={t('sendTest')} />
                    <Field label={t('testRecipient')} hint={t('testHint')}>
                      <Input type="email" dir="ltr" value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@example.com" autoComplete="email" />
                    </Field>
                    <Button fullWidth variant="secondary" icon={PaperAirplaneIcon} className="rtl:[&_svg]:-scale-x-100" loading={testMut.isLoading} onClick={sendTest}>
                      {t('sendTest')}
                    </Button>
                  </Card>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog destructive open={confirmReset} onClose={() => setConfirmReset(false)} onConfirm={reset} loading={putMut.isLoading}
        title={t('resetTitle')}
        description={tpl ? t('resetDescription', { lang: langLabel(lang), name: tplName(t, tpl.key) }) : undefined}
        confirmLabel={t('resetDefault')} cancelLabel={t('cancel')} />
    </AdminLayout>
  )
}
