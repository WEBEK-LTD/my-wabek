import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  CheckCircleIcon, ExclamationCircleIcon, ExclamationTriangleIcon, LinkIcon, PaperAirplaneIcon, PlusIcon, SparklesIcon,
  ArrowUturnLeftIcon, XMarkIcon, BookOpenIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, ProgressBar, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { PlanLock, errCode, type NhAccess } from '@/components/number-health/shared'
import { translate, useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/assistant'
import common from '@/locales/dashboard/number-health/common'
import { DEFAULT_AUTH, approvalScore, lintTemplate, numberVariables, templateVariables, type TemplateButton, type TemplateCategory, type TemplateDraft, type LintIssue } from '@/lib/number-health/template-lint'

interface Overview {
  access: NhAccess; used: number; limit: number; not_migrated?: boolean
  numbers: Array<{ id: string; name: string | null; phone_number: string | null }>
  runs: Array<{ id: string; action: 'write' | 'improve' | 'submit'; category: string | null; language: string | null; name: string | null; created_at: string }>
}

const LANG_CODES = ['ar', 'en', 'en_US', 'fr', 'tr', 'es', 'de', 'pt_BR', 'id', 'ur']
/** Template languages, each named in its own language (Intl). */
const LANGS = LANG_CODES.map(code => {
  const tag = code.replace('_', '-')
  let label = code
  try { label = new Intl.DisplayNames([tag], { type: 'language' }).of(tag) || code } catch { /* code */ }
  return { value: code, label: label.charAt(0).toUpperCase() + label.slice(1) }
})
const RTL_SCRIPT = new RegExp('[\\u0590-\\u08FF]')
const CATS: TemplateCategory[] = ['MARKETING', 'UTILITY', 'AUTHENTICATION']

const emptyDraft = (lang: string): TemplateDraft => ({ name: '', category: 'MARKETING', language: lang, header: '', body: '', footer: '', buttons: [], samples: {} })

/** What Meta sends for an authentication template, in the language of the template (in English for the languages we do not have). */
function authText(d: TemplateDraft): TemplateDraft {
  const own = (key: keyof typeof messages.en, vars?: Record<string, string | number>) => translate(messages, d.language.slice(0, 2), key, vars)
  const a = d.auth || DEFAULT_AUTH
  return {
    ...d, header: '', samples: {}, body: own('meta_code') + (a.security ? ` ${own('meta_security')}` : ''),
    footer: a.expires ? own('meta_expires', { n: a.expires }) : '', buttons: [{ type: 'QUICK_REPLY', text: own('meta_copy') }],
  }
}

/** WhatsApp-style bubble with samples filled in. */
function Preview({ d, empty }: { d: TemplateDraft; empty: string }) {
  const fill = (s: string) => s.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (_m, v) => d.samples?.[v] || `{{${v}}}`)
  if (!d.body.trim() && !d.header) return <p className="py-10 text-center text-sm text-muted">{empty}</p>
  const rtl = RTL_SCRIPT.test(d.body)
  return (
    <div className="rounded-card bg-[#E9E2D7] p-4 dark:bg-[#0B1F1A]" style={{ backgroundImage: 'radial-gradient(rgba(0,0,0,.04) 1px, transparent 1px)', backgroundSize: '14px 14px' }}>
      <div className="max-w-[92%] rounded-2xl rounded-ss-md bg-white p-3 shadow-sm dark:bg-[#1F2C34]" dir={rtl ? 'rtl' : 'ltr'}>
        {d.header && <p className="mb-1 font-bold text-[#111B21] dark:text-[#E9EDEF]">{fill(d.header)}</p>}
        <p className="whitespace-pre-wrap text-sm text-[#111B21] dark:text-[#E9EDEF]">{fill(d.body)}</p>
        {d.footer && <p className="mt-1.5 text-xs text-[#667781] dark:text-[#8696A0]">{d.footer}</p>}
        <p className="mt-1 text-end text-[10px] text-[#667781] dark:text-[#8696A0]">12:00</p>
      </div>
      {(d.buttons || []).length > 0 && (
        <div className="mt-1 flex max-w-[92%] flex-col gap-1">
          {(d.buttons || []).map((b, i) => (
            <div key={i} className="flex items-center justify-center gap-1.5 rounded-xl bg-white py-2 text-sm font-medium text-[#00A5F4] shadow-sm dark:bg-[#1F2C34] dark:text-[#53BDEB]">
              {b.type === 'URL' ? <LinkIcon className="h-4 w-4" aria-hidden="true" /> : <ArrowUturnLeftIcon className="h-4 w-4" aria-hidden="true" />}{b.text || '…'}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function TemplateAssistantPage() {
  const router = useRouter()
  const { t, fmtNumber, fmtRelative, lang } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('send_quality', 'edit')
  const { data, isLoading, isError, refetch } = useQuery<Overview>('template-assistant', () => axios.get('/api/template-assistant').then(r => r.data))
  const [d, setD] = useState<TemplateDraft>(() => emptyDraft('ar'))
  const [brief, setBrief] = useState('')
  const [explanation, setExplanation] = useState('')
  const [numberId, setNumberId] = useState('')

  // Prefill from the seasonal calendar (?body=&category=&language=&name=).
  useEffect(() => {
    if (!router.isReady) return
    const q = router.query
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    setD(cur => ({
      ...cur,
      language: str(q.language) || (lang === 'ar' || lang === 'fr' || lang === 'tr' ? lang : 'en'),
      category: CATS.includes(str(q.category) as TemplateCategory) ? (str(q.category) as TemplateCategory) : cur.category,
      body: str(q.body).slice(0, 1024) || cur.body,
      name: str(q.name).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 60) || cur.name,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady])
  useEffect(() => { if (data?.numbers?.length && !numberId) setNumberId(data.numbers[0].id) }, [data, numberId])

  const auth = d.category === 'AUTHENTICATION'
  const issues = useMemo(() => (d.body || d.name || d.category === 'AUTHENTICATION' ? lintTemplate(d) : []), [d])
  const score = approvalScore(issues)
  const errors = issues.filter(i => i.severity === 'error')
  const vars = useMemo(() => Array.from(new Set(templateVariables(`${d.header || ''} ${d.body}`))), [d.header, d.body])
  const unlimited = (data?.limit ?? 0) < 0
  const quotaLeft = unlimited || (data ? data.used < data.limit : false)

  const errMsg = (e: unknown) => {
    const c = errCode(e)
    const detail = (e as { response?: { data?: { error?: string } } })?.response?.data?.error || ''
    if (c === 'meta_error') return t('e_meta_error', { detail })
    return c && (`e_${c}` in messages.en) ? t(`e_${c}` as never) : t('e_generic')
  }
  const ai = useMutation((mode: 'write' | 'improve') => axios.post('/api/template-assistant/generate', {
    mode, category: d.category, language: d.language, brief, ui_lang: lang,
    draft: mode === 'improve' ? { name: d.name, header: d.header || null, body: d.body, footer: d.footer || null, buttons: d.buttons, samples: d.samples } : undefined,
  }).then(r => r.data), {
    onSuccess: (r: { draft: TemplateDraft; explanation: string }) => { setD(cur => ({ ...r.draft, auth: cur.auth, header: r.draft.header || '', footer: r.draft.footer || '' })); setExplanation(r.explanation || ''); refetch() },
    onError: (e: unknown) => { toast.error(errMsg(e)) },
  })
  const submit = useMutation(() => axios.post('/api/template-assistant/submit', {
    instance_id: numberId, draft: auth ? { name: d.name, category: d.category, language: d.language, auth: d.auth || DEFAULT_AUTH } : { ...d, header: d.header || null, footer: d.footer || null },
  }).then(r => r.data), {
    onSuccess: (r: { status: string }) => { toast.success(t('submitted', { status: r.status })); refetch() },
    onError: (e: unknown) => { toast.error(errMsg(e)) },
  })

  const set = (p: Partial<TemplateDraft>) => setD(cur => ({ ...cur, ...p }))
  const setAuth = (p: Partial<typeof DEFAULT_AUTH>) => setD(cur => ({ ...cur, auth: { ...(cur.auth || DEFAULT_AUTH), ...p } }))
  const setButton = (i: number, p: Partial<TemplateButton>) => set({ buttons: (d.buttons || []).map((b, j) => (j === i ? { ...b, ...p } : b)) })
  const issueText = (i: LintIssue) => t(`lint_${i.code}` as never, i.detail ? { v: i.detail } : undefined)
  const locked = data && !data.access.features.allow_template_assistant

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={data && !locked ? <Badge tone="violet" icon={SparklesIcon}>{unlimited ? t('usage_unlimited', { used: fmtNumber(data.used) }) : t('usage', { used: fmtNumber(data.used), limit: fmtNumber(data.limit) })}</Badge> : undefined} />

        {isError ? <Card><LoadError onRetry={() => refetch()} /></Card>
          : isLoading || !data ? <div className="grid gap-4 lg:grid-cols-2"><Card><Skeleton lines={8} /></Card><Card><Skeleton lines={8} /></Card></div>
          : locked ? <PlanLock feature="allow_template_assistant" />
          : (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
              {/* Editor */}
              <div className="flex min-w-0 flex-col gap-4">
                <Card>
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="min-w-0">
                        <p className="mb-2 text-sm font-medium text-ink">{t('category')}</p>
                        <Tabs variant="segmented" size="sm" value={d.category} onChange={v => set({ category: v as TemplateCategory })}
                          tabs={CATS.map(c => ({ id: c, label: t(`cat_${c}` as never) }))} />
                      </div>
                      <Field label={t('language')} className="w-48"><Select size="sm" value={d.language} onChange={e => set({ language: e.target.value })} options={LANGS} /></Field>
                    </div>
                    <p className="text-sm text-muted">{t(`cat_help_${d.category}` as never)}</p>
                    {!auth && <>
                    <Field label={t('brief')}>
                      <Textarea rows={3} maxLength={1500} value={brief} placeholder={t('brief_ph')} onChange={e => setBrief(e.target.value)} disabled={!canEdit} />
                    </Field>
                    {canEdit && (
                      <div className="flex flex-wrap gap-2">
                        <Button icon={SparklesIcon} loading={ai.isLoading && ai.variables === 'write'} disabled={!brief.trim() || !quotaLeft || ai.isLoading} onClick={() => ai.mutate('write')}>{t('write')}</Button>
                        <Button variant="secondary" icon={SparklesIcon} loading={ai.isLoading && ai.variables === 'improve'} disabled={!d.body.trim() || !quotaLeft || ai.isLoading} onClick={() => ai.mutate('improve')}>{t('improve')}</Button>
                        {!quotaLeft && <p className="self-center text-xs text-warning">{t('e_quota')}</p>}
                      </div>
                    )}
                    </>}
                  </div>
                </Card>

                <Card>
                  <div className="flex flex-col gap-4">
                    <Field label={t('name')} hint={t('name_hint')}><Input dir="ltr" value={d.name} maxLength={512} onChange={e => set({ name: e.target.value.toLowerCase() })} disabled={!canEdit} /></Field>
                    {auth && (
                      <>
                        <p className="rounded-xl bg-surface-2 px-3 py-2.5 text-sm text-body">{t('auth_note')}</p>
                        <Switch checked={(d.auth || DEFAULT_AUTH).security} disabled={!canEdit} onChange={v => setAuth({ security: v })} label={t('auth_security')} description={t('auth_security_desc')} />
                        <Switch checked={(d.auth || DEFAULT_AUTH).expires !== null} disabled={!canEdit} onChange={v => setAuth({ expires: v ? DEFAULT_AUTH.expires : null })} label={t('auth_expires')} description={t('auth_expires_desc')} />
                        {(d.auth || DEFAULT_AUTH).expires !== null && (
                          <Field label={t('auth_minutes')} error={errors.some(i => i.code === 'auth_expiry') ? t('lint_auth_expiry') : undefined}>
                            <Input type="number" min={1} max={90} dir="ltr" className="max-w-[140px]" disabled={!canEdit} value={(d.auth || DEFAULT_AUTH).expires ?? ''} onChange={e => setAuth({ expires: e.target.value.trim() ? Number(e.target.value) : 0 })} />
                          </Field>
                        )}
                      </>
                    )}
                    {!auth && <>
                    <Field label={t('header')}><Input value={d.header || ''} maxLength={120} onChange={e => set({ header: e.target.value })} disabled={!canEdit} dir="auto" /></Field>
                    <Field label={t('body')} hint={t('body_hint')}>
                      <Textarea rows={6} maxLength={2000} showCount value={d.body} placeholder={t('body_ph')} onChange={e => set({ body: e.target.value })} disabled={!canEdit} dir="auto" />
                    </Field>
                    <Field label={t('footer')}><Input value={d.footer || ''} maxLength={120} onChange={e => set({ footer: e.target.value })} disabled={!canEdit} dir="auto" /></Field>

                    <div>
                      <p className="text-sm font-medium text-ink">{t('buttons')}</p>
                      <div className="mt-2 flex flex-col gap-2">
                        {(d.buttons || []).map((b, i) => (
                          <div key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2">
                            <Badge tone="neutral" size="sm">{b.type === 'URL' ? t('add_url') : t('add_quick')}</Badge>
                            <Input size="sm" wrapperClassName="min-w-[8rem] flex-1" aria-label={t('button_text')} placeholder={t('button_text')} maxLength={40} value={b.text} onChange={e => setButton(i, { text: e.target.value })} disabled={!canEdit} />
                            {b.type === 'URL' && <Input size="sm" dir="ltr" wrapperClassName="min-w-[10rem] flex-[2]" aria-label="URL" placeholder="https://…" value={b.url || ''} onChange={e => setButton(i, { url: e.target.value })} disabled={!canEdit} />}
                            {canEdit && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove')} onClick={() => set({ buttons: (d.buttons || []).filter((_, j) => j !== i) })} />}
                          </div>
                        ))}
                        {canEdit && (d.buttons || []).length < 3 && (
                          <div className="flex gap-2">
                            <Button size="sm" variant="ghost" icon={PlusIcon} onClick={() => set({ buttons: [...(d.buttons || []), { type: 'QUICK_REPLY', text: '' }] })}>{t('add_quick')}</Button>
                            <Button size="sm" variant="ghost" icon={PlusIcon} onClick={() => set({ buttons: [...(d.buttons || []), { type: 'URL', text: '', url: 'https://' }] })}>{t('add_url')}</Button>
                          </div>
                        )}
                      </div>
                    </div>

                    {vars.length > 0 && (
                      <div className="rounded-card bg-surface-2 p-4">
                        <p className="text-sm font-medium text-ink">{t('samples')}</p>
                        <p className="text-xs text-muted">{t('samples_hint')}</p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          {vars.map(v => (
                            <Field key={v} label={t('sample_for', { v })}>
                              <Input size="sm" dir="auto" value={d.samples?.[v] || ''} maxLength={200} onChange={e => set({ samples: { ...(d.samples || {}), [v]: e.target.value } })} disabled={!canEdit} />
                            </Field>
                          ))}
                        </div>
                      </div>
                    )}
                    </>}
                  </div>
                </Card>
              </div>

              {/* Preview, checks, submit */}
              <div className="flex min-w-0 flex-col gap-4">
                <Card>
                  <CardHeader title={t('preview')} />
                  <div className="mt-4"><Preview d={auth ? authText(d) : d} empty={t('preview_empty')} /></div>
                  {auth && <p className="mt-2 text-xs text-muted">{t('auth_preview_note')}</p>}
                </Card>

                <Card>
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-semibold text-ink">{t('score')}</h2>
                    <span className={cn('tabular text-2xl font-bold', score >= 80 ? 'text-success' : score >= 50 ? 'text-warning' : 'text-danger')}>{fmtNumber(score)}</span>
                  </div>
                  <ProgressBar className="mt-2" size="sm" value={score} tone={score >= 80 ? 'success' : score >= 50 ? 'warning' : 'danger'} aria-label={t('score')} />
                  <p className="mt-2 text-sm text-muted">{score >= 80 ? t('score_good') : score >= 50 ? t('score_ok') : t('score_bad')}</p>
                  {issues.length === 0 ? (
                    <p className="mt-3 flex items-center gap-2 text-sm text-success"><CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{t('issues_none')}</p>
                  ) : (
                    <ul className="mt-3 flex flex-col gap-2">
                      {issues.map((i, k) => (
                        <li key={k} className={cn('flex items-start gap-2 rounded-xl px-3 py-2 text-sm', i.severity === 'error' ? 'bg-danger-bg text-danger' : 'bg-warning-bg text-warning')}>
                          {i.severity === 'error' ? <ExclamationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-label={t('error')} /> : <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-label={t('warning')} />}
                          <span className="min-w-0 flex-1">{issueText(i)}
                            {i.code === 'named_vars' && canEdit && <button type="button" className="mt-1 block font-semibold underline underline-offset-2" onClick={() => setD(cur => numberVariables(cur))}>{t('number_vars')}</button>}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {explanation && (
                    <div className="mt-4 rounded-xl bg-violet-bg px-3 py-2.5 text-sm text-violet">
                      <p className="font-semibold">{t('ai_says')}</p>
                      <p className="mt-0.5" dir="auto">{explanation}</p>
                    </div>
                  )}
                </Card>

                <Card>
                  <h2 className="font-semibold text-ink">{t('submit_title')}</h2>
                  <p className="mt-0.5 text-sm text-muted">{t('submit_desc')}</p>
                  {data.numbers.length === 0 ? (
                    <div className="mt-4 flex flex-wrap items-center gap-3">
                      <p className="text-sm text-body">{t('no_cloud')}</p>
                      <Button size="sm" variant="secondary" href="/dashboard/instances">{t('connect')}</Button>
                    </div>
                  ) : (
                    <div className="mt-4 flex flex-col gap-3">
                      <Field label={t('submit_number')}>
                        <Select value={numberId} onChange={e => setNumberId(e.target.value)} options={data.numbers.map(n => ({ value: n.id, label: [n.name, n.phone_number].filter(Boolean).join(' · ') || n.id }))} />
                      </Field>
                      {errors.length > 0 && <p className="text-xs text-danger">{t('submit_fix')}</p>}
                      {canEdit && <Button icon={PaperAirplaneIcon} loading={submit.isLoading} disabled={(!auth && !d.body.trim()) || errors.length > 0 || !numberId} onClick={() => submit.mutate()}>{t('submit')}</Button>}
                    </div>
                  )}
                </Card>

                <Card variant="muted">
                  <h2 className="flex items-center gap-2 font-semibold text-ink"><BookOpenIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{t('rules_title')}</h2>
                  <ul className="mt-3 flex list-disc flex-col gap-2 ps-5 text-sm text-body">
                    <li>{t('rule_1')}</li><li>{t('rule_2')}</li><li>{t('rule_3')}</li><li>{t('rule_4')}</li>
                  </ul>
                </Card>

                <Card>
                  <h2 className="font-semibold text-ink">{t('recent')}</h2>
                  {data.runs.length === 0 ? <p className="mt-2 text-sm text-muted">{t('recent_empty')}</p> : (
                    <ul className="mt-2 divide-y divide-line-soft">
                      {data.runs.map(r => (
                        <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <span className="flex min-w-0 items-center gap-2">
                            <Badge size="sm" tone={r.action === 'submit' ? 'success' : 'violet'}>{t(`run_${r.action}` as never)}</Badge>
                            <span dir="ltr" className="truncate font-mono text-xs text-body">{r.name || '—'}</span>
                          </span>
                          <time className="shrink-0 text-xs text-muted" dateTime={r.created_at}>{fmtRelative(r.created_at)}</time>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          )}
      </div>
    </DashboardLayout>
  )
}
