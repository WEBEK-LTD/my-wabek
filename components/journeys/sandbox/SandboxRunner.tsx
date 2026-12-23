// Sandbox runner (#125): a phone-like chat simulator for a journey, automation
// flow or chatbot. Nothing is sent: the server simulates the run from the script
// (replies, events, fast-forwards). Step through the run, inspect variables,
// add checks and save everything as a test case.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BoltIcon, CheckCircleIcon, ChevronLeftIcon, ChevronRightIcon, ForwardIcon, PaperAirplaneIcon, PlayIcon, PlusIcon,
  TrashIcon, XCircleIcon, BookmarkIcon, UserCircleIcon, ListBulletIcon, VariableIcon, ClipboardDocumentCheckIcon, InformationCircleIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, buttonClasses, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, ParsedInput, Select, Skeleton, Spinner, Switch, Tabs, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { ASSERTION_TYPES, DEFAULT_SIM_CONTACT, MAX_MESSAGES_CHECK, formatFields, formatTags, parseFields, parseTags, type Assertion, type ScriptStep, type SimContact, type SimMessage, type SimResult, type SimStep } from '@/lib/journeys/sandbox-types'
import messages from '@/locales/dashboard/journeys/sandbox'
import nodeMsgs from '@/locales/dashboard/journeys/nodes'
import { typeLabel } from '../nodeMeta'
import { useJourneyError } from '../Gate'

export interface SandboxTarget { type: 'journey' | 'automation' | 'chatbot'; id: string; name?: string }
interface RunResponse { result: SimResult; checks: Array<{ assertion: Assertion; passed: boolean; actual?: string }>; passed: boolean; nodes: Array<{ id: string; type: string; label: string }> }
interface TestCase { id: string; name: string; contact: SimContact; script: ScriptStep[]; assertions: Assertion[]; last_run_at: string | null; last_passed: boolean | null; use_rules: boolean | null; start_at: string | null }

const isCount = (a: Assertion): a is Extract<Assertion, { type: 'messages_at_least' | 'messages_at_most' }> => a.type === 'messages_at_least' || a.type === 'messages_at_most'
/** The server refuses a count outside this range, and with it the whole run. */
const usable = (a: Assertion) => !isCount(a) || (Number.isInteger(a.value) && a.value >= 0 && a.value <= MAX_MESSAGES_CHECK)

/** A check as it starts after its kind was chosen. */
const freshCheck = (type: string): Assertion => ({
  type, ...(type === 'field_equals' ? { key: '' } : {}), value: type.startsWith('messages_') ? 1 : type === 'status' ? 'waiting' : '',
} as Assertion)

export function SandboxRunner({ target, layout = 'wide', canSave = true, savedTests = true, revision, onFocusNode, segments = [] }: {
  target: SandboxTarget
  layout?: 'wide' | 'narrow'
  canSave?: boolean
  /** The plan has the sandbox: runs can be saved as tests. */
  savedTests?: boolean
  /** Builder: when the draft was saved last; the test runs again after a change. */
  revision?: string
  /** Builder: highlight the node of the selected trace step on the canvas. */
  onFocusNode?: (id: string | null) => void
  segments?: Array<{ id: string; name: string }>
}) {
  const { t, fmtDateTime, fmtTime, dir } = useT(messages)
  const { t: tn, lang } = useT(nodeMsgs)
  const errText = useJourneyError()
  const qc = useQueryClient()
  const [contact, setContact] = useState<SimContact>({ ...DEFAULT_SIM_CONTACT, name: t('demo_name'), phone: '966500000000' })
  const [script, setScript] = useState<ScriptStep[]>([])
  const [assertions, setAssertions] = useState<Assertion[]>([])
  const [useRules, setUseRules] = useState(true)
  const [cursor, setCursor] = useState<number | null>(null)
  const [reply, setReply] = useState('')
  const [tab, setTab] = useState<'trace' | 'vars' | 'checks' | 'contact' | 'tests'>('trace')
  const [eventPrompt, setEventPrompt] = useState<null | 'tag_added' | 'api_event'>(null)
  const [eventValue, setEventValue] = useState('')
  const [saveOpen, setSaveOpen] = useState(false)
  const [testName, setTestName] = useState('')
  const [testSendStep, setTestSendStep] = useState<string | null>(null)
  const [startAt, setStartAt] = useState(() => Date.now())
  const [toDelete, setToDelete] = useState<TestCase | null>(null)
  const chatEnd = useRef<HTMLDivElement>(null)

  useEffect(() => { setScript([]); setAssertions([]); setCursor(null); setStartAt(Date.now()) }, [target.type, target.id])

  const checks = assertions.filter(usable)

  const run = useQuery<RunResponse>(['sandbox-run', target.type, target.id, revision, contact, script, checks, useRules, startAt], () =>
    axios.post('/api/sandbox/run', { target_type: target.type, target_id: target.id, contact, script, assertions: checks, use_rules: useRules, start_at: startAt }).then(r => r.data),
  { keepPreviousData: true, retry: false, refetchOnWindowFocus: false })

  const tests = useQuery<{ tests: TestCase[] }>(['sandbox-tests', target.type, target.id], () => axios.get('/api/sandbox/tests', { params: { target_type: target.type, target_id: target.id } }).then(r => r.data), { retry: false, enabled: savedTests })
  const saveTest = useMutation(() => axios.post('/api/sandbox/tests', { target_type: target.type, target_id: target.id, name: testName, contact, script, assertions: checks, use_rules: useRules, start_at: startAt }), {
    onSuccess: () => { toast.success(t('test_saved')); setSaveOpen(false); setTestName(''); qc.invalidateQueries(['sandbox-tests', target.type, target.id]) },
    onError: (e: unknown) => { toast.error(errText(e, t('save_failed'))) },
  })
  const runTest = useMutation((id: string) => axios.post(`/api/sandbox/tests/${id}`).then(r => r.data as { passed: boolean }), {
    onSuccess: d => { toast[d.passed ? 'success' : 'error'](d.passed ? t('test_passed') : t('test_failed')); qc.invalidateQueries(['sandbox-tests', target.type, target.id]) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const deleteTest = useMutation((id: string) => axios.delete(`/api/sandbox/tests/${id}`), {
    onSuccess: () => { toast.success(t('test_deleted')); setToDelete(null); qc.invalidateQueries(['sandbox-tests', target.type, target.id]) },
    onError: (e: unknown) => { toast.error(errText(e)); setToDelete(null) },
  })
  const testSend = useMutation((nodeId: string) => axios.post('/api/sandbox/test-send', { target_type: target.type, target_id: target.id, node_id: nodeId, contact }).then(r => r.data as { to: string; used: number; limit: number }), {
    onSuccess: d => { toast.success(t('test_sent', { phone: `+${d.to}` })); setTestSendStep(null) },
    onError: (e: unknown) => { toast.error(errText(e)); setTestSendStep(null) },
  })

  const data = run.data
  const steps = data?.result.steps || []
  const at = cursor === null ? steps.length - 1 : Math.min(cursor, steps.length - 1)
  const current: SimStep | undefined = steps[at]
  const nodeName = (id: string | null | undefined) => {
    if (!id) return ''
    const n = data?.nodes.find(x => x.id === id)
    if (!n) return id
    if (target.type === 'journey') return n.label || typeLabel(n.type, tn, lang)
    return n.label ? `${n.type} · ${n.label}` : n.type
  }
  const visible: SimMessage[] = useMemo(() => {
    if (!data || !current) return []
    return data.result.transcript.filter(m => (m.step ?? 0) <= current.index)
  }, [data, current])
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'end' }) }, [visible.length])

  const push = (s: ScriptStep) => { setScript(x => [...x, s]); setCursor(null) }
  const sendReply = () => { const v = reply.trim(); if (!v) return; push({ kind: 'reply', text: v }); setReply('') }
  const waiting = current?.status === 'waiting' && current.waitUntil
  const outCount = visible.filter(m => m.dir === 'out').length
  const passed = data?.checks.filter(c => c.passed).length || 0

  const inputLabel = (s: SimStep['input']) => {
    if (s.kind === 'start') return t('in_start')
    if (s.kind === 'reply') return t('in_reply', { text: s.text })
    if (s.kind === 'wait') return t('in_wait', { n: s.minutes >= 1440 ? `${Math.round(s.minutes / 1440)} ${t('u_days')}` : s.minutes >= 60 ? `${Math.round(s.minutes / 60)} ${t('u_hours')}` : `${s.minutes} ${t('u_minutes')}` })
    if (s.kind === 'skip_wait') return t('in_skip')
    return t('in_event', { event: t(`ev_${s.event}` as 'ev_order_paid') + (s.name || s.tag ? ` · ${s.name || s.tag}` : '') })
  }
  const reasonText = (r: string) => { const rk = `reason_${r}` as 'reason_quiet_hours'; return rk in messages.en ? t(rk) : r }
  const traceLabel = (k: string, d?: Record<string, unknown>) => {
    const key = `tr_${k}` as 'tr_enter'
    const base = key in messages.en ? t(key) : k
    if (k === 'branch' && d?.output) return `${base}: ${String(d.output)}`
    if ((k === 'skipped' || k === 'failed' || k === 'deferred') && d?.reason) return `${base}: ${reasonText(String(d.reason))}`
    if (k === 'wait' && d?.until) return `${base} ${fmtDateTime(String(d.until))}`
    return base
  }

  const phone = (
    <div className="mx-auto flex w-full max-w-[380px] flex-col overflow-hidden rounded-[28px] border-[6px] border-[#0B2B2E] bg-[#0B2B2E] shadow-card dark:border-[#1D3E42]">
      <div className="flex items-center gap-2.5 bg-[#075E54] px-3.5 py-2.5 text-white dark:bg-[#0E3A35]">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15"><UserCircleIcon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold" dir="auto">{contact.name || `+${contact.phone}`}</p>
          <p className="truncate text-2xs text-white/75">{waiting ? t('waiting_until', { at: fmtDateTime(current!.waitUntil!) }) : t(`st_${current?.status || 'waiting'}` as 'st_waiting')}</p>
        </div>
        <Badge tone="neutral" size="sm" className="!bg-white/15 !text-white">{t('simulated')}</Badge>
      </div>
      <div dir={dir} className="h-[420px] space-y-2 overflow-y-auto bg-[#ECE5DD] p-3 dark:bg-[#0B1F21]" aria-live="polite">
        {run.isLoading && <div className="flex h-full items-center justify-center"><Spinner className="h-6 w-6 text-brand-teal" /></div>}
        {!run.isLoading && !visible.length && <p className="mx-auto mt-24 max-w-[240px] text-center text-xs text-[#54656F] dark:text-[#8FA6A8]">{data?.result.note ? t(`note_${data.result.note}` as 'note_no_trigger') : t('chat_empty')}</p>}
        {visible.map((m, i) => (
          m.dir === 'system' ? (
            <div key={i} className="flex justify-center">
              <span className="max-w-[90%] rounded-lg bg-[#FFF5C4] px-2.5 py-1 text-center text-2xs text-[#54656F] shadow-sm dark:bg-[#2A3A1E] dark:text-[#D9E8B8]" dir="auto">
                {`sys_${m.code}` in messages.en ? t(`sys_${m.code}` as 'sys_task', { v: m.code === 'deferred' || m.code === 'skipped' || m.code === 'failed' ? reasonText(m.text) : m.text }) : m.text}
              </span>
            </div>
          ) : (
            <div key={i} className={cn('flex', m.dir === 'in' ? 'justify-start' : 'justify-end')}>
              <div className={cn('max-w-[82%] rounded-xl px-3 py-1.5 text-[13px] leading-5 shadow-sm',
                m.dir === 'in' ? 'rounded-ss-sm bg-white text-[#111B21] dark:bg-[#1F2C33] dark:text-[#E9EDEF]' : 'rounded-se-sm bg-[#D9FDD3] text-[#111B21] dark:bg-[#005C4B] dark:text-[#E9EDEF]')}>
                {m.channel && m.channel !== 'whatsapp' && <p className="mb-0.5 text-2xs font-semibold uppercase tracking-wide opacity-70">{t(`ch_${m.channel}` as 'ch_email')}</p>}
                <p className="whitespace-pre-wrap break-words" dir="auto">{m.text}</p>
                <p className="mt-0.5 text-end text-[10px] opacity-60" dir="ltr">{fmtTime(m.at)}</p>
              </div>
            </div>
          )
        ))}
        <div ref={chatEnd} />
      </div>
      <form className="flex items-center gap-2 bg-[#F0F2F5] p-2 dark:bg-[#1F2C33]" onSubmit={e => { e.preventDefault(); sendReply() }}>
        <input value={reply} onChange={e => setReply(e.target.value)} placeholder={t('reply_ph')} aria-label={t('reply_ph')} dir="auto"
          className="h-10 min-w-0 flex-1 rounded-full border-0 bg-white px-4 text-[13px] text-[#111B21] placeholder:text-[#667781] focus:outline-none focus:ring-2 focus:ring-brand-teal dark:bg-[#2A3942] dark:text-[#E9EDEF]" />
        <button type="submit" aria-label={t('send_reply')} disabled={!reply.trim()} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884] text-white transition disabled:opacity-50">
          <PaperAirplaneIcon className="h-5 w-5 rtl:-scale-x-100" aria-hidden="true" />
        </button>
      </form>
    </div>
  )

  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <Dropdown align="start" label={t('fast_forward')} trigger={<><ForwardIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('fast_forward')}</>} triggerClassName={buttonClasses({ size: 'sm', variant: 'secondary' })}
        items={[
          { label: t('ff_next'), icon: ForwardIcon, onClick: () => push({ kind: 'skip_wait' }), disabled: !waiting },
          { label: t('ff_hour'), onClick: () => push({ kind: 'wait', minutes: 60 }) },
          { label: t('ff_day'), onClick: () => push({ kind: 'wait', minutes: 1440 }) },
          { label: t('ff_week'), onClick: () => push({ kind: 'wait', minutes: 10080 }) },
        ]} />
      <Dropdown align="start" label={t('events')} trigger={<><BoltIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('events')}</>} triggerClassName={buttonClasses({ size: 'sm', variant: 'secondary' })}
        items={[
          { label: t('ev_order_paid'), onClick: () => push({ kind: 'event', event: 'order_paid' }) },
          { label: t('ev_deal_won'), onClick: () => push({ kind: 'event', event: 'deal_won' }) },
          { label: t('ev_form_submitted'), onClick: () => push({ kind: 'event', event: 'form_submitted' }) },
          { label: t('ev_tag_added'), onClick: () => { setEventValue(''); setEventPrompt('tag_added') } },
          { label: t('ev_api_event'), onClick: () => { setEventValue(''); setEventPrompt('api_event') } },
        ]} />
      <Button size="sm" variant="ghost" icon={ArrowPathIcon} onClick={() => { setScript([]); setCursor(null) }} disabled={!script.length}>{t('reset')}</Button>
      {canSave && savedTests && <Button size="sm" variant="ghost" icon={BookmarkIcon} disabled={checks.length !== assertions.length} onClick={() => setSaveOpen(true)}>{t('save_test')}</Button>}
      {target.type === 'journey' && <Switch size="sm" checked={useRules} onChange={setUseRules} label={t('use_rules')} className="ms-auto" />}
    </div>
  )

  const stepper = steps.length > 1 && (
    <div className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 px-2 py-1.5">
      <Button size="icon-sm" variant="ghost" icon={dir === 'rtl' ? ChevronRightIcon : ChevronLeftIcon} aria-label={t('step_prev')} disabled={at <= 0} onClick={() => setCursor(Math.max(0, at - 1))} />
      <input type="range" min={0} max={steps.length - 1} value={at} onChange={e => setCursor(Number(e.target.value))} aria-label={t('step_of', { n: at + 1, total: steps.length })} className="min-w-0 flex-1 accent-[#12B5BE]" />
      <Button size="icon-sm" variant="ghost" icon={dir === 'rtl' ? ChevronLeftIcon : ChevronRightIcon} aria-label={t('step_next')} disabled={at >= steps.length - 1} onClick={() => setCursor(at + 1 >= steps.length - 1 ? null : at + 1)} />
      <span className="shrink-0 text-xs tabular-nums text-muted">{t('step_of', { n: at + 1, total: steps.length })}</span>
    </div>
  )

  const traceView = (
    <ol className="space-y-2">
      {steps.map((s, i) => (
        <li key={i}>
          <button type="button" onClick={() => setCursor(i === steps.length - 1 ? null : i)}
            className={cn('w-full rounded-xl border p-3 text-start transition', i === at ? 'border-brand-teal bg-chip/50' : 'border-line hover:bg-surface-2', i > at && 'opacity-55')}>
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-3 text-2xs font-semibold tabular-nums text-ink">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink" dir="auto">{inputLabel(s.input)}</span>
              <span className="shrink-0 text-2xs text-muted" dir="ltr">{fmtTime(s.at)}</span>
            </div>
            {s.trace.length > 0 && (
              <ul className="mt-2 space-y-1 border-s-2 border-line ps-3">
                {s.trace.map((e, j) => (
                  <li key={j} className="flex items-center gap-1.5 text-xs text-body" onMouseEnter={() => onFocusNode?.(e.nodeId)} onMouseLeave={() => onFocusNode?.(null)}>
                    <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', e.kind === 'failed' || e.kind === 'error' ? 'bg-danger-solid' : e.kind === 'skipped' || e.kind === 'deferred' ? 'bg-warning' : e.kind === 'goal' ? 'bg-[#E5486A]' : 'bg-brand-teal')} aria-hidden="true" />
                    <span className="min-w-0 truncate" dir="auto">{traceLabel(e.kind, e.detail)}{e.nodeId ? ` · ${nodeName(e.nodeId)}` : ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </button>
        </li>
      ))}
    </ol>
  )

  const kv = (o: Record<string, unknown>) => {
    const rows = Object.entries(o).filter(([k]) => !k.startsWith('_'))
    if (!rows.length) return <p className="text-xs text-muted">{t('vars_empty')}</p>
    return (
      <dl className="divide-y divide-line-soft rounded-xl border border-line text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 px-3 py-2">
            <dt className="truncate font-mono text-muted" dir="ltr">{k}</dt>
            <dd className="break-words text-ink" dir="auto">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
          </div>
        ))}
      </dl>
    )
  }
  const varsView = current && (
    <div className="space-y-4">
      <section><h4 className="mb-1.5 text-xs font-semibold text-ink">{t('vars_journey')}</h4>{kv(current.vars)}</section>
      <section><h4 className="mb-1.5 text-xs font-semibold text-ink">{t('vars_contact')}</h4>{kv({ name: current.contact.name, tags: current.contact.tags.join(', '), lifecycle_stage: current.contact.lifecycle_stage, ...current.contact.fields })}</section>
    </div>
  )

  const checksView = (
    <div className="space-y-3">
      {!assertions.length && <p className="text-xs text-muted">{t('checks_empty')}</p>}
      <ul className="space-y-2">
        {assertions.map((a, i) => {
          const res = usable(a) ? data?.checks[assertions.slice(0, i).filter(usable).length] : undefined
          return (
            <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2">
              {res ? (res.passed ? <CheckCircleIcon className="h-5 w-5 shrink-0 text-success" aria-label={t('pass')} /> : <XCircleIcon className="h-5 w-5 shrink-0 text-danger" aria-label={t('fail')} />) : <span className="h-5 w-5" />}
              <Select size="sm" value={a.type} aria-label={t('check_type')} className="min-w-0 flex-1"
                onChange={e => setAssertions(x => x.map((y, j) => (j === i ? freshCheck(e.target.value) : y)))}
                options={ASSERTION_TYPES.map(k => ({ value: k, label: t(`as_${k}` as 'as_status') }))} />
              {a.type === 'field_equals' && <Input size="sm" dir="ltr" value={a.key} aria-label={t('check_key')} placeholder={t('check_key')} className="w-28" onChange={e => setAssertions(x => x.map((y, j) => (j === i ? { ...(y as Extract<Assertion, { type: 'field_equals' }>), key: e.target.value } : y)))} />}
              {a.type === 'status' ? (
                <Select size="sm" value={String(a.value)} aria-label={t('check_value')} onChange={e => setAssertions(x => x.map((y, j) => (j === i ? { ...y, value: e.target.value } as Assertion : y)))}
                  options={['waiting', 'completed', 'converted', 'exited', 'failed'].map(s => ({ value: s, label: t(`st_${s}` as 'st_waiting') }))} />
              ) : (a.type === 'reached_node' || a.type === 'not_reached_node') ? (
                <Select size="sm" value={String(a.value)} aria-label={t('check_value')} placeholder={t('pick_step')} onChange={e => setAssertions(x => x.map((y, j) => (j === i ? { ...y, value: e.target.value } as Assertion : y)))}
                  options={(data?.nodes || []).map(n => ({ value: n.id, label: nodeName(n.id) }))} />
              ) : (
                <Input size="sm" value={String(a.value)} type={isCount(a) ? 'number' : 'text'} min={isCount(a) ? 0 : undefined} max={isCount(a) ? MAX_MESSAGES_CHECK : undefined} invalid={!usable(a)} dir="auto" aria-label={t('check_value')} className="min-w-0 flex-1"
                  onChange={e => setAssertions(x => x.map((y, j) => (j === i ? { ...y, value: isCount(y) ? (e.target.value === '' ? NaN : Number(e.target.value)) : e.target.value } as Assertion : y)))} />
              )}
              <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove_check')} onClick={() => setAssertions(x => x.filter((_, j) => j !== i))} />
              {!usable(a) && <span role="alert" className="w-full text-2xs text-danger">{t('check_range', { max: MAX_MESSAGES_CHECK })}</span>}
              {res && !res.passed && res.actual !== undefined && <span className="w-full text-2xs text-muted" dir="auto">{t('actual', { v: res.actual || '—' })}</span>}
            </li>
          )
        })}
      </ul>
      <Button size="sm" variant="secondary" icon={PlusIcon} onClick={() => setAssertions(x => [...x, { type: 'message_contains', value: '' }])} disabled={assertions.length >= 30}>{t('add_check')}</Button>
    </div>
  )

  const contactView = (
    <div className="space-y-3">
      <p className="flex gap-2 rounded-xl bg-surface-2 p-3 text-xs text-body"><InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />{t('contact_hint')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('c_name')}><Input value={contact.name} dir="auto" onChange={e => setContact({ ...contact, name: e.target.value })} /></Field>
        <Field label={t('c_phone')} hint={t('c_phone_hint')}><Input value={contact.phone} dir="ltr" inputMode="tel" onChange={e => setContact({ ...contact, phone: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
        <Field label={t('c_email')}><Input value={contact.email} dir="ltr" type="email" onChange={e => setContact({ ...contact, email: e.target.value })} /></Field>
        <Field label={t('c_lifecycle')}><Select value={contact.lifecycle_stage} onChange={e => setContact({ ...contact, lifecycle_stage: e.target.value })}
          options={['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'].map(s => ({ value: s, label: tn(`lc_${s}` as 'lc_lead') }))} /></Field>
      </div>
      <Field label={t('c_tags')} hint={t('c_tags_hint')}><ParsedInput value={contact.tags} format={formatTags} parse={parseTags} dir="auto" onChange={tags => setContact({ ...contact, tags })} /></Field>
      <Field label={t('c_fields')} hint={t('c_fields_hint')}>
        <ParsedInput value={contact.fields} format={formatFields} parse={parseFields} dir="ltr" onChange={fields => setContact({ ...contact, fields })} />
      </Field>
      {segments.length > 0 && (
        <Field label={t('c_segments')}>
          <div className="flex flex-wrap gap-1.5">
            {segments.map(s => {
              const on = contact.segments.includes(s.id)
              return <button key={s.id} type="button" aria-pressed={on} onClick={() => setContact({ ...contact, segments: on ? contact.segments.filter(x => x !== s.id) : [...contact.segments, s.id] })}
                className={cn('rounded-full border px-2.5 py-1 text-xs', on ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-body hover:bg-surface-2')}>{s.name}</button>
            })}
          </div>
        </Field>
      )}
      <Switch size="sm" checked={contact.opted_out} onChange={v => setContact({ ...contact, opted_out: v })} label={t('c_opted_out')} />
    </div>
  )

  const testsView = tests.isLoading ? <Skeleton lines={3} /> : !(tests.data?.tests || []).length ? (
    <EmptyState size="sm" icon={ClipboardDocumentCheckIcon} title={t('tests_empty')} description={t('tests_empty_desc')} />
  ) : (
    <ul className="space-y-2">
      {tests.data!.tests.map(tc => (
        <li key={tc.id} className="flex items-center gap-2 rounded-xl border border-line p-2.5">
          {tc.last_passed === null ? <span className="h-5 w-5 shrink-0 rounded-full border-2 border-dashed border-line" aria-hidden="true" /> : tc.last_passed
            ? <CheckCircleIcon className="h-5 w-5 shrink-0 text-success" aria-label={t('pass')} /> : <XCircleIcon className="h-5 w-5 shrink-0 text-danger" aria-label={t('fail')} />}
          <button type="button" className="min-w-0 flex-1 text-start" onClick={() => { setContact(tc.contact); setScript(tc.script); setAssertions(tc.assertions); setUseRules(tc.use_rules === true); setStartAt(tc.start_at ? Date.parse(tc.start_at) : Date.now()); setCursor(null); setTab('checks') }}>
            <p className="truncate text-[13px] font-medium text-ink" dir="auto">{tc.name}</p>
            <p className="text-2xs text-muted">{tc.last_run_at ? t('last_run', { at: fmtDateTime(tc.last_run_at) }) : t('never_run')} · {t('n_checks', { n: tc.assertions.length })}</p>
          </button>
          {canSave && <Button size="icon-sm" variant="ghost" icon={PlayIcon} aria-label={t('run_test')} loading={runTest.isLoading && runTest.variables === tc.id} onClick={() => runTest.mutate(tc.id)} />}
          {canSave && <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete_test')} onClick={() => setToDelete(tc)} />}
        </li>
      ))}
    </ul>
  )

  const sendable = (data?.nodes || []).filter(n => (target.type === 'journey' ? n.type === 'act.wa_text' : target.type === 'automation' ? n.type === 'send_message' : ['message', 'question', 'buttons', 'end'].includes(n.type)))

  const panel = (
    <div className="min-w-0 space-y-3">
      <Tabs variant="segmented" size="sm" value={tab} onChange={v => setTab(v as typeof tab)} idPrefix={`sbx-${layout}`} aria-label={t('panels')}
        tabs={[
          { id: 'trace', label: t('tab_trace'), icon: ListBulletIcon },
          { id: 'vars', label: t('tab_vars'), icon: VariableIcon },
          { id: 'checks', label: t('tab_checks'), icon: ClipboardDocumentCheckIcon, count: assertions.length ? `${passed}/${assertions.length}` : undefined },
          { id: 'contact', label: t('tab_contact'), icon: UserCircleIcon },
          ...(savedTests ? [{ id: 'tests', label: t('tab_tests'), icon: BookmarkIcon, count: tests.data?.tests.length || undefined }] : []),
        ]} fullWidth className="overflow-x-auto" />
      {run.isError && <p role="alert" className="rounded-xl bg-danger-bg p-3 text-xs text-danger">{errText(run.error)}</p>}
      <div className={cn(layout === 'wide' && 'max-h-[560px] overflow-y-auto pe-1')}>
          {tab === 'trace' && (run.isLoading ? <Skeleton lines={4} /> : traceView)}
          {tab === 'vars' && (varsView || (run.isLoading && <Skeleton lines={3} />))}
          {tab === 'checks' && checksView}
          {tab === 'contact' && contactView}
          {tab === 'tests' && testsView}
        </div>
    </div>
  )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <Badge tone="info" size="sm">{t('nothing_sent')}</Badge>
        <span>{t('sent_count', { n: outCount })}</span>
        {run.isFetching && <Spinner className="h-3.5 w-3.5" />}
        {sendable.length > 0 && canSave && (
          <Dropdown align="end" label={t('test_send')} trigger={<><PaperAirplaneIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('test_send')}</>} triggerClassName={buttonClasses({ size: 'xs', variant: 'ghost' })}
            items={sendable.map(n => ({ label: nodeName(n.id), onClick: () => setTestSendStep(n.id) }))} className="ms-auto" />
        )}
      </div>
      {controls}
      {stepper}
      <div className={cn(layout === 'wide' ? 'grid gap-5 lg:grid-cols-[380px_minmax(0,1fr)]' : 'space-y-4')}>
        {phone}
        {panel}
      </div>

      <Modal open={!!eventPrompt} onClose={() => setEventPrompt(null)} size="sm" title={eventPrompt === 'tag_added' ? t('ev_tag_added') : t('ev_api_event')}
        footer={<><Button variant="secondary" onClick={() => setEventPrompt(null)}>{t('cancel')}</Button>
          <Button disabled={!eventValue.trim()} onClick={() => { push(eventPrompt === 'tag_added' ? { kind: 'event', event: 'tag_added', tag: eventValue.trim() } : { kind: 'event', event: 'api_event', name: eventValue.trim() }); setEventPrompt(null) }}>{t('add_event')}</Button></>}>
        <Field label={eventPrompt === 'tag_added' ? t('event_tag') : t('event_name')}><Input autoFocus value={eventValue} dir="ltr" onChange={e => setEventValue(e.target.value)} /></Field>
      </Modal>
      <Modal open={saveOpen} onClose={() => setSaveOpen(false)} size="sm" title={t('save_test')} description={t('save_test_desc', { n: script.length, c: assertions.length })}
        footer={<><Button variant="secondary" onClick={() => setSaveOpen(false)}>{t('cancel')}</Button><Button loading={saveTest.isLoading} disabled={!testName.trim()} onClick={() => saveTest.mutate()}>{t('save')}</Button></>}>
        <Field label={t('test_name')}><Input autoFocus value={testName} dir="auto" maxLength={120} onChange={e => setTestName(e.target.value)} /></Field>
      </Modal>
      <ConfirmDialog open={!!toDelete} onClose={() => setToDelete(null)} destructive loading={deleteTest.isLoading} title={t('delete_test_title')} description={t('delete_test_desc', { name: toDelete?.name || '' })}
        confirmLabel={t('delete_test')} cancelLabel={t('cancel')} onConfirm={() => { if (toDelete) deleteTest.mutate(toDelete.id) }} />
      <Modal open={!!testSendStep} onClose={() => setTestSendStep(null)} size="sm" icon={PaperAirplaneIcon} title={t('test_send_title')} description={t('test_send_desc')}
        footer={<><Button variant="secondary" onClick={() => setTestSendStep(null)}>{t('cancel')}</Button><Button icon={PaperAirplaneIcon} loading={testSend.isLoading} onClick={() => testSendStep && testSend.mutate(testSendStep)}>{t('test_send_confirm')}</Button></>}>
        <p className="text-sm text-body" dir="auto">{nodeName(testSendStep)}</p>
      </Modal>
    </div>
  )
}
