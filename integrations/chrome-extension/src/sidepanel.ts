// Side panel UI (plain DOM, no framework). Shows the WABEK customer of the
// chat open in WhatsApp Web, and lets the person work on deals, tasks and
// notes and insert quick replies — nothing is ever sent automatically.
import { api, ApiError, DEFAULT_SERVER, ensureHostPermission, loadStored, serverOrigin } from './api'
import { errorKey } from './errors'
import { DICTS, LANGS, locale, setLang, t, type Key } from './i18n'
import { CHAT_KEY, type Msg } from './messages'
import type { OpenChat } from './wa-selectors'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
interface Me { person: { name: string | null; email: string; role: string }; account: { name: string | null } }
interface Panel {
  contact: Row | null; phone: string; crm_enabled: boolean
  can: { crm_view: boolean; crm_edit: boolean; contacts_edit: boolean; commerce: boolean; support: boolean; appointments: boolean }
  deals: Row[]; pipelines: { id: string; name: string; currency: string | null; stages: { id: string; name: string }[] }[]
  tasks: Row[]; notes: Row[]; orders: { count: number; recent: Row[] } | null; tickets: { open: number; recent: Row[] } | null; appointments: { upcoming: Row[] } | null
}
/** Text typed for one customer and not saved yet: it belongs to them and comes back with their chat. */
interface Draft { note: string; task: string; due: string; deal: null | { title: string; value: string; pipeline_id: string; stage_id: string } }
interface Reply { id: string; kind: 'quick_reply' | 'template'; title: string; text: string; language?: string | null }

const S = {
  paired: false, me: null as Me | null, server: DEFAULT_SERVER,
  tabId: null as number | null, onWa: false, chat: null as OpenChat | null, manualPhone: '', phoneDraft: '',
  panel: null as Panel | null, panelPhone: null as string | null, loading: false, error: null as string | null,
  tab: 'overview' as 'overview' | 'activity' | 'replies',
  replies: null as Reply[] | null, repliesLoading: false, repliesError: null as string | null, replyQuery: '',
  drafts: new Map<string, Draft>(),
  pair: { code: '', device: '', server: null as string | null, open: false },
  pairError: null as string | null, busy: false, toast: null as string | null,
}

// ── tiny DOM helper ──────────────────────────────────────────────────────────
type Child = Node | string | null | undefined | false
function h(tag: string, props: Record<string, unknown> = {}, ...children: (Child | Child[])[]): HTMLElement {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener)
    else if (k === 'class') el.className = String(v)
    else if (k === 'value') (el as HTMLInputElement).value = String(v)
    else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c as Node | string)
  return el
}
const icon = (d: string) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'ic')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.6'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round')
  svg.append(p)
  return svg
}
const I = {
  link: 'M13.2 10.8a3 3 0 0 0-4.2 0l-3 3a3 3 0 0 0 4.2 4.2l1.1-1.1M10.8 13.2a3 3 0 0 0 4.2 0l3-3a3 3 0 0 0-4.2-4.2l-1.1 1.1',
  chat: 'M7.5 8.25h9m-9 3h5.25M3 12c0 1.6.42 3.1 1.16 4.4L3 21l4.6-1.16A9 9 0 1 0 3 12Z',
  user: 'M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.5 20.1a7.5 7.5 0 0 1 15 0',
  plus: 'M12 4.5v15m7.5-7.5h-15', check: 'm4.5 12.75 6 6 9-13.5', group: 'M18 18.7a9 9 0 0 0-12 0M15 9a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  out: 'M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6A2.25 2.25 0 0 0 5.25 5.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9',
  ext: 'M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25',
  search: 'm21 21-5.2-5.2m0 0A7.5 7.5 0 1 0 5.2 5.2a7.5 7.5 0 0 0 10.6 10.6Z', warn: 'M12 9v3.75m0 3.75h.01M10.3 3.86 1.82 18a2 2 0 0 0 1.7 3h16.96a2 2 0 0 0 1.7-3L13.7 3.86a2 2 0 0 0-3.4 0Z',
}

const fmtDate = (iso: string | null | undefined, withTime = false) => {
  if (!iso) return ''
  try { return new Intl.DateTimeFormat(locale(), withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(new Date(iso)) } catch { return iso }
}
const fmtMoney = (v: unknown, cur: unknown) => {
  try { return new Intl.NumberFormat(locale(), { style: 'currency', currency: String(cur || 'USD'), maximumFractionDigits: 2 }).format(Number(v) || 0) } catch { return `${v} ${cur || ''}` }
}
const errText = (e: unknown): string => {
  return t(e instanceof ApiError ? errorKey(e.status, e.code) : 'err_network')
}
/** A status in words; one this version does not know is shown without underscores. */
const statusText = (kind: 'order' | 'ticket' | 'appt', status: unknown) => {
  const k = `${kind}_${status}`
  return k in DICTS.en ? t(k as Key) : String(status ?? '').replace(/_/g, ' ')
}

function toast(msg: string) {
  S.toast = msg
  render()
  window.setTimeout(() => { if (S.toast === msg) { S.toast = null; render() } }, 2600)
}

// ── data ─────────────────────────────────────────────────────────────────────
async function onUnauthorized(e: unknown): Promise<boolean> {
  if (e instanceof ApiError && e.status === 401) {
    await chrome.storage.local.remove('token')
    S.paired = false; S.me = null; S.pairError = t('unpaired'); render()
    return true
  }
  return false
}

const draftOf = (contactId: string): Draft => {
  let d = S.drafts.get(contactId)
  if (!d) S.drafts.set(contactId, d = { note: '', task: '', due: '', deal: null })
  return d
}

const currentPhone = () => S.chat?.phone || (S.manualPhone.replace(/[^\d]/g, '').length >= 8 ? S.manualPhone.replace(/[^\d]/g, '') : null)

let loadTurn = 0
async function loadPanel() {
  const phone = currentPhone()
  const turn = ++loadTurn
  // Never the customer of another chat, not even while the next one loads.
  if (phone !== S.panelPhone) { S.panel = null; S.panelPhone = phone }
  S.error = null
  S.loading = S.paired && !!phone
  if (!S.loading) { S.panel = null; render(); return }
  render()
  try {
    const panel = await api<Panel>(`/api/extension/contact?phone=${encodeURIComponent(phone!)}`)
    if (turn !== loadTurn) return
    S.panel = panel
  } catch (e) {
    if (await onUnauthorized(e) || turn !== loadTurn) return
    S.error = errText(e)
  } finally {
    if (turn === loadTurn) { S.loading = false; render() }
  }
}

async function loadReplies() {
  if (S.repliesLoading) return
  S.repliesLoading = true; S.repliesError = null
  try { S.replies = (await api<{ replies: Reply[] }>('/api/extension/replies')).replies } catch (e) {
    if (await onUnauthorized(e)) return
    S.repliesError = errText(e)
  } finally { S.repliesLoading = false }
  render()
}

async function act(fn: () => Promise<unknown>, reload = true) {
  S.busy = true; render()
  try { await fn(); if (reload) await loadPanel() } catch (e) {
    if (!(await onUnauthorized(e))) toast(errText(e))
  } finally { S.busy = false; render() }
}

let readTurn = 0
async function readActiveTab() {
  const turn = ++readTurn
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const tabId = tab?.id ?? null
  const onWa = !!tab?.url?.startsWith('https://web.whatsapp.com/')
  let chat: OpenChat | null = null
  if (onWa && tabId !== null) {
    const stored = await chrome.storage.session.get(CHAT_KEY(tabId))
    chat = (stored[CHAT_KEY(tabId)] as OpenChat | null) || null
    if (!chat) chat = await chrome.tabs.sendMessage(tabId, { type: 'get_chat' } satisfies Msg).catch(() => null)
  }
  if (turn !== readTurn) return // the tab or chat changed again meanwhile
  const moved = tabId !== S.tabId || onWa !== S.onWa
  S.tabId = tabId; S.onWa = onWa
  const changed = JSON.stringify(chat) !== JSON.stringify(S.chat)
  S.chat = chat
  if (changed) { S.manualPhone = ''; S.phoneDraft = ''; S.tab = S.tab === 'replies' ? 'replies' : 'overview'; await loadPanel() } else if (moved) render()
}

// ── views ────────────────────────────────────────────────────────────────────
function empty(ic: string, title: string, desc: string, extra?: Child) {
  return h('div', { class: 'empty' }, h('span', { class: 'empty-ic' }, icon(ic)), h('h2', {}, title), h('p', {}, desc), extra)
}

function pairView() {
  const p = S.pair
  const keep = (k: 'code' | 'device' | 'server') => (e: Event) => { p[k] = (e.target as HTMLInputElement).value }
  const code = h('input', { id: 'code', value: p.code, onInput: keep('code'), class: 'input mono', autocomplete: 'one-time-code', maxlength: '9', placeholder: 'XXXX-XXXX', dir: 'ltr', 'aria-label': t('pair_code') }) as HTMLInputElement
  const device = h('input', { id: 'device', value: p.device, onInput: keep('device'), class: 'input', maxlength: '80', 'aria-label': t('pair_device') }) as HTMLInputElement
  const server = h('input', { id: 'server', class: 'input', dir: 'ltr', value: p.server ?? S.server, onInput: keep('server'), 'aria-label': t('pair_server') }) as HTMLInputElement
  const submit = async (ev: Event) => {
    ev.preventDefault()
    const typed = { code: code.value, label: device.value || undefined }
    const origin = serverOrigin(server.value || DEFAULT_SERVER)
    if (!origin) { S.pairError = t('err_server'); render(); return }
    if (!(await ensureHostPermission(origin))) { S.pairError = t('err_permission'); render(); return }
    await chrome.storage.local.set({ server: origin })
    S.server = origin; S.busy = true; S.pairError = null; render()
    try {
      const r = await api<{ token: string }>('/api/extension/pair', { method: 'POST', body: typed })
      await chrome.storage.local.set({ token: r.token })
      S.paired = true; S.pair = { code: '', device: '', server: null, open: false }
      await loadMe(); await readActiveTab()
    } catch (e) { S.pairError = errText(e) } finally { S.busy = false; render() }
  }
  return h('form', { class: 'pair', onSubmit: submit, novalidate: true },
    h('span', { class: 'empty-ic brand' }, icon(I.link)),
    h('h1', {}, t('pair_title')),
    h('p', { class: 'muted' }, t('pair_steps')),
    h('label', { class: 'field' }, h('span', {}, t('pair_code')), code),
    h('label', { class: 'field' }, h('span', {}, t('pair_device')), device),
    h('details', { open: p.open, onToggle: (e: Event) => { p.open = (e.target as HTMLDetailsElement).open } }, h('summary', {}, t('pair_server')), h('label', { class: 'field' }, server, h('small', { class: 'muted' }, t('pair_server_hint')))),
    S.pairError ? h('p', { class: 'alert', role: 'alert' }, S.pairError) : null,
    h('button', { class: 'btn primary block', type: 'submit', disabled: S.busy }, S.busy ? t('loading') : t('pair_button')),
    h('p', { class: 'fine' }, t('pair_never_password')),
  )
}

function header() {
  return h('header', { class: 'top' },
    h('img', { src: 'icons/icon-32.png', alt: '', width: '22', height: '22' }),
    h('div', { class: 'grow' }, h('strong', {}, S.me?.account.name || t('title')), S.me ? h('small', { class: 'muted' }, t('signed_in_as', { name: S.me.person.name || S.me.person.email })) : null),
    h('select', { class: 'lang', 'aria-label': t('language'), onChange: async (e: Event) => { const v = (e.target as HTMLSelectElement).value; await chrome.storage.local.set({ lang: v }); setLang(v); render() } },
      LANGS.map(l => { const o = h('option', { value: l.code }, l.name) as HTMLOptionElement; o.selected = document.documentElement.lang === l.code; return o })),
    S.paired ? h('button', { class: 'icon-btn', title: t('sign_out'), 'aria-label': t('sign_out'), onClick: async () => {
      try { await api('/api/extension/me', { method: 'DELETE' }) } catch { /* already gone */ }
      await chrome.storage.local.remove('token'); S.paired = false; S.me = null; S.panel = null; S.replies = null; S.repliesError = null; S.manualPhone = ''; S.phoneDraft = ''; S.drafts.clear(); render()
    } }, icon(I.out)) : null,
  )
}

function contactHeader(p: Panel) {
  const c = p.contact!
  const stages = ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk']
  const stageSel = h('select', { class: 'select', disabled: !p.can.crm_edit || S.busy, 'aria-label': t('stage'),
    onChange: (e: Event) => act(() => api('/api/extension/contact', { method: 'PATCH', body: { contact_id: c.id, lifecycle_stage: (e.target as HTMLSelectElement).value } })) },
  stages.map(s => { const o = h('option', { value: s }, t(`stage_${s}` as Key)) as HTMLOptionElement; o.selected = (c.lifecycle_stage || 'lead') === s; return o }))
  const score = Number(c.lead_score ?? 0)
  return h('section', { class: 'card contact' },
    h('div', { class: 'row' },
      h('span', { class: 'avatar' }, String(c.name || '#').trim().charAt(0).toUpperCase() || '#'),
      h('div', { class: 'grow' }, h('h2', { dir: 'auto' }, c.name || `+${c.phone}`), h('span', { class: 'muted mono', dir: 'ltr' }, `+${String(c.phone).replace(/^\+/, '')}`)),
      h('a', { class: 'icon-btn', href: `${S.server}/dashboard/crm/contacts/${c.id}`, target: '_blank', rel: 'noopener', title: t('open_in_wabek'), 'aria-label': t('open_in_wabek') }, icon(I.ext))),
    h('div', { class: 'grid2' },
      h('label', { class: 'field' }, h('span', {}, t('stage')), stageSel),
      h('div', { class: 'field' }, h('span', {}, t('score')), h('div', { class: 'score' }, h('div', { class: 'bar' }, h('i', { style: `width:${Math.max(0, Math.min(100, score))}%` })), h('b', {}, String(score))))),
    h('div', { class: 'tags' }, (c.tags || []).length ? (c.tags as string[]).map(tag => h('span', { class: 'chip', dir: 'auto' }, tag)) : h('span', { class: 'muted' }, t('no_tags'))),
    c.opted_out ? h('p', { class: 'warn' }, icon(I.warn), t('opted_out')) : null,
  )
}

function dealsCard(p: Panel) {
  const c = p.contact!
  const draft = draftOf(c.id), nd = draft.deal
  const pipes = p.pipelines
  const form = nd ? (() => {
    const pipe = pipes.find(x => x.id === nd.pipeline_id) || pipes[0]
    return h('form', { class: 'stack', onSubmit: (e: Event) => { e.preventDefault(); if (!nd.title.trim()) return
      act(async () => { await api('/api/extension/deals', { method: 'POST', body: { contact_id: c.id, title: nd.title.trim(), value: nd.value ? Number(nd.value) : undefined, pipeline_id: pipe?.id, stage_id: nd.stage_id || pipe?.stages[0]?.id } }); draft.deal = null }) } },
      h('input', { class: 'input', placeholder: t('deal_title'), 'aria-label': t('deal_title'), value: nd.title, maxlength: '200', dir: 'auto', onInput: (e: Event) => { nd.title = (e.target as HTMLInputElement).value } }),
      h('div', { class: 'grid2' },
        h('input', { class: 'input', type: 'number', min: '0', step: 'any', placeholder: t('deal_value'), 'aria-label': t('deal_value'), value: nd.value, dir: 'ltr', onInput: (e: Event) => { nd.value = (e.target as HTMLInputElement).value } }),
        h('select', { class: 'select', 'aria-label': t('pipeline'), onChange: (e: Event) => { nd.pipeline_id = (e.target as HTMLSelectElement).value; nd.stage_id = ''; render() } },
          pipes.map(x => { const o = h('option', { value: x.id }, x.name) as HTMLOptionElement; o.selected = x.id === pipe?.id; return o }))),
      h('select', { class: 'select', 'aria-label': t('move_to'), onChange: (e: Event) => { nd.stage_id = (e.target as HTMLSelectElement).value } },
        (pipe?.stages || []).map(s => { const o = h('option', { value: s.id }, s.name) as HTMLOptionElement; o.selected = s.id === nd.stage_id; return o })),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn ghost', onClick: () => { draft.deal = null; render() } }, t('cancel')), h('button', { type: 'submit', class: 'btn primary', disabled: S.busy }, t('create'))))
  })() : null
  return h('section', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', {}, t('deals')), p.can.crm_edit && !nd && pipes.length ? h('button', { class: 'btn sm', onClick: () => { draft.deal = { title: '', value: '', pipeline_id: pipes[0]?.id || '', stage_id: '' }; render() } }, icon(I.plus), t('new_deal')) : null),
    form,
    p.deals.length ? h('ul', { class: 'list' }, p.deals.map(d => {
      // Only the stages of the deal's own pipeline. An older server does not name it: then by stage.
      const pipe = d.pipeline_id ? pipes.find(x => x.id === d.pipeline_id) : pipes.find(x => x.stages.some(s => s.name === d.stage))
      return h('li', {},
        h('div', { class: 'grow' }, h('b', { dir: 'auto' }, d.title), h('small', { class: 'muted' }, [d.value !== null ? fmtMoney(d.value, d.currency) : '', d.status !== 'open' ? ` · ${t(d.status as Key)}` : ''].join(''))),
        p.can.crm_edit && d.status === 'open' && pipe ? h('select', { class: 'select sm', 'aria-label': t('move_to'), disabled: S.busy,
          onChange: (e: Event) => { const v = (e.target as HTMLSelectElement).value
            act(() => api(`/api/extension/deals?id=${d.id}`, { method: 'PATCH', body: v === '__won' || v === '__lost' ? { status: v.slice(2) } : { stage_id: v, pipeline_id: pipe.id } })) } },
        pipe.stages.map(s => { const o = h('option', { value: s.id }, s.name) as HTMLOptionElement; o.selected = d.stage_id ? s.id === d.stage_id : s.name === d.stage; return o }),
        h('option', { value: '__won' }, `✓ ${t('won')}`), h('option', { value: '__lost' }, `✕ ${t('lost')}`)) : h('span', { class: `pill ${d.status}` }, d.stage || t(d.status as Key)))
    })) : nd ? null : h('p', { class: 'muted pad' }, t('no_deals')),
  )
}

function tasksCard(p: Panel) {
  const c = p.contact!
  const draft = draftOf(c.id)
  const title = h('input', { class: 'input', placeholder: t('task_ph'), 'aria-label': t('task_ph'), maxlength: '200', dir: 'auto', value: draft.task, onInput: () => { draft.task = title.value } }) as HTMLInputElement
  const due = h('input', { class: 'input', type: 'datetime-local', 'aria-label': t('due'), dir: 'ltr', value: draft.due, onInput: () => { draft.due = due.value } }) as HTMLInputElement
  const now = Date.now()
  return h('section', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', {}, t('tasks'))),
    p.tasks.length ? h('ul', { class: 'list' }, p.tasks.map(tk => h('li', {},
      h('button', { class: 'check', 'aria-label': `${t('save')}: ${tk.title}`, disabled: S.busy, onClick: () => act(() => api(`/api/extension/tasks?id=${tk.id}`, { method: 'PATCH', body: { status: 'done' } })) }, icon(I.check)),
      h('div', { class: 'grow' }, h('span', { dir: 'auto' }, tk.title), tk.due_at ? h('small', { class: Date.parse(tk.due_at) < now ? 'late' : 'muted' }, `${Date.parse(tk.due_at) < now ? `${t('overdue')} · ` : ''}${fmtDate(tk.due_at, true)}`) : null)))) : h('p', { class: 'muted pad' }, t('no_tasks')),
    p.can.crm_edit ? h('form', { class: 'stack', onSubmit: (e: Event) => { e.preventDefault(); if (!title.value.trim()) return
      act(async () => { await api('/api/extension/tasks', { method: 'POST', body: { contact_id: c.id, title: title.value.trim(), due_at: due.value ? new Date(due.value).toISOString() : null } }); draft.task = ''; draft.due = '' }) } },
    title, h('div', { class: 'row' }, due, h('button', { class: 'btn', type: 'submit', disabled: S.busy }, t('add')))) : null,
  )
}

function notesCard(p: Panel) {
  const c = p.contact!
  const draft = draftOf(c.id)
  const body = h('textarea', { class: 'input', rows: '2', placeholder: t('note_ph'), 'aria-label': t('note_ph'), maxlength: '5000', dir: 'auto', onInput: () => { draft.note = body.value } }) as HTMLTextAreaElement
  body.value = draft.note
  return h('section', { class: 'card' },
    h('div', { class: 'card-h' }, h('h3', {}, t('notes'))),
    p.can.crm_edit ? h('form', { class: 'stack', onSubmit: (e: Event) => { e.preventDefault(); if (!body.value.trim()) return
      act(async () => { await api('/api/extension/notes', { method: 'POST', body: { contact_id: c.id, body: body.value.trim() } }); draft.note = '' }) } },
    body, h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'submit', disabled: S.busy }, t('save')))) : null,
    p.notes.length ? h('ul', { class: 'notes' }, p.notes.map(n => h('li', {}, h('p', { dir: 'auto' }, n.body), h('small', { class: 'muted' }, fmtDate(n.created_at, true))))) : h('p', { class: 'muted pad' }, t('no_notes')),
  )
}

function activityTab(p: Panel) {
  const block = (title: string, allowed: boolean, content: Child) => h('section', { class: 'card' }, h('div', { class: 'card-h' }, h('h3', {}, title)), allowed ? content : h('p', { class: 'muted pad' }, t('no_access')))
  return [
    block(t('orders'), p.can.commerce, p.orders && p.orders.count ? h('div', {}, h('p', { class: 'muted pad' }, t('orders_count', { n: p.orders.count })), h('ul', { class: 'list' }, p.orders.recent.map(o =>
      h('li', {}, h('div', { class: 'grow' }, h('b', {}, `#${o.number ?? ''}`), h('small', { class: 'muted' }, fmtDate(o.created_at))), h('span', { class: 'num' }, fmtMoney(o.total, o.currency)), h('span', { class: `pill ${o.payment_status}` }, statusText('order', o.status)))))) : h('p', { class: 'muted pad' }, t('no_orders'))),
    block(t('tickets'), p.can.support, p.tickets && p.tickets.recent.length ? h('div', {}, h('p', { class: 'muted pad' }, t('tickets_open', { n: p.tickets.open })), h('ul', { class: 'list' }, p.tickets.recent.map(tk =>
      h('li', {}, h('div', { class: 'grow' }, h('b', { dir: 'auto' }, tk.subject), h('small', { class: 'muted' }, `#${tk.number ?? ''} · ${fmtDate(tk.created_at)}`)), h('span', { class: `pill ${tk.status}` }, statusText('ticket', tk.status)))))) : h('p', { class: 'muted pad' }, t('no_tickets'))),
    block(t('appointments'), p.can.appointments, p.appointments && p.appointments.upcoming.length ? h('ul', { class: 'list' }, p.appointments.upcoming.map(a =>
      h('li', {}, h('div', { class: 'grow' }, h('b', {}, fmtDate(a.starts_at, true))), h('span', { class: `pill ${a.status}` }, statusText('appt', a.status))))) : h('p', { class: 'muted pad' }, t('no_appointments'))),
  ]
}

function repliesTab() {
  if (S.repliesError) return [h('div', { class: 'empty' }, h('p', { class: 'alert' }, S.repliesError), h('button', { class: 'btn', onClick: () => { S.repliesError = null; render() } }, t('retry')))]
  if (S.replies === null) { void loadReplies(); return [h('p', { class: 'muted pad' }, t('loading'))] }
  const q = S.replyQuery.trim().toLowerCase()
  const shown = S.replies.filter(r => !q || r.title.toLowerCase().includes(q) || r.text.toLowerCase().includes(q))
  const search = h('input', { class: 'input', type: 'search', placeholder: t('search_replies'), 'aria-label': t('search_replies'), value: S.replyQuery, dir: 'auto',
    onInput: (e: Event) => { S.replyQuery = (e.target as HTMLInputElement).value; render() } })
  const insert = async (r: Reply) => {
    const ok = S.tabId !== null && S.onWa ? await chrome.tabs.sendMessage(S.tabId, { type: 'insert', text: r.text } satisfies Msg).then((x: { ok?: boolean }) => !!x?.ok).catch(() => false) : false
    if (ok) toast(t('inserted'))
    else { await navigator.clipboard.writeText(r.text); toast(t('copied')) }
  }
  return [
    h('div', { class: 'search' }, icon(I.search), search),
    S.replies.length === 0 ? h('p', { class: 'muted pad' }, t('no_replies')) : h('ul', { class: 'replies' }, shown.map(r => h('li', { class: 'card' },
      h('div', { class: 'row' }, h('b', { class: 'grow', dir: 'auto' }, r.title), h('span', { class: 'chip' }, r.kind === 'template' ? t('template') : t('quick_reply'))),
      h('p', { dir: 'auto', class: 'reply-text' }, r.text),
      h('div', { class: 'row end' }, h('button', { class: 'btn ghost sm', onClick: async () => { await navigator.clipboard.writeText(r.text); toast(t('copied')) } }, t('copy')), h('button', { class: 'btn sm primary', onClick: () => insert(r) }, t('insert')))))),
  ]
}

function body(): Child | Child[] {
  if (!S.paired) return pairView()
  if (!S.onWa) return empty(I.chat, t('open_wa'), t('open_wa_desc'), h('a', { class: 'btn primary', href: 'https://web.whatsapp.com/', target: '_blank', rel: 'noopener' }, t('open_wa')))
  if (!S.chat) return empty(I.chat, t('no_chat'), t('no_chat_desc'))
  if (S.chat.isGroup) return empty(I.group, t('group_chat'), t('group_chat_desc'))
  const tabs = h('nav', { class: 'tabs', role: 'tablist' }, (['overview', 'activity', 'replies'] as const).map(id =>
    h('button', { role: 'tab', 'aria-selected': String(S.tab === id), class: S.tab === id ? 'on' : '', onClick: () => { S.tab = id; render() } }, t(`tab_${id}` as Key))))
  if (S.tab === 'replies') return [tabs, ...repliesTab()]
  if (!S.chat.phone && !currentPhone()) {
    const input = h('input', { class: 'input', type: 'tel', dir: 'ltr', placeholder: t('phone_ph'), 'aria-label': t('phone_ph'), value: S.phoneDraft, onInput: (e: Event) => { S.phoneDraft = (e.target as HTMLInputElement).value } }) as HTMLInputElement
    return [tabs, h('form', { class: 'empty', onSubmit: (e: Event) => { e.preventDefault(); S.manualPhone = S.phoneDraft = input.value; if (currentPhone()) void loadPanel(); else toast(t('err_phone')) } },
      h('span', { class: 'empty-ic' }, icon(I.user)), h('h2', { dir: 'auto' }, S.chat.name || t('no_phone')), h('p', {}, t('no_phone_desc')), h('div', { class: 'row' }, input, h('button', { class: 'btn primary', type: 'submit' }, t('look_up'))))]
  }
  // WhatsApp hides this number and it was typed by hand: a typing error can be corrected.
  const typed = !S.chat.phone ? h('p', { class: 'row typed' }, h('span', { class: 'grow muted' }, t('typed_number', { phone: `\u2066${S.manualPhone.trim()}\u2069` })),
    h('button', { class: 'btn ghost sm', onClick: () => { S.phoneDraft = S.manualPhone; S.manualPhone = ''; S.panel = null; void loadPanel() } }, t('change_number'))) : null
  if (S.loading && !S.panel) return [tabs, typed, h('div', { class: 'skeleton' }, h('i', {}), h('i', {}), h('i', {}))]
  if (S.error && !S.panel) return [tabs, typed, h('div', { class: 'empty' }, h('p', { class: 'alert' }, S.error), h('button', { class: 'btn', onClick: () => loadPanel() }, t('retry')))]
  const p = S.panel
  if (!p) return [tabs, typed]
  if (!p.contact) {
    return [tabs, typed, empty(I.user, t('not_found'), t('not_found_desc'), p.can.contacts_edit ? h('button', { class: 'btn primary', disabled: S.busy,
      onClick: () => act(() => api('/api/extension/contact', { method: 'POST', body: { phone: p.phone, name: S.chat?.name && !/^\+?[\d\s-]+$/.test(S.chat.name) ? S.chat.name : undefined } })) }, icon(I.plus), t('add_contact')) : null)]
  }
  if (S.tab === 'activity') return [tabs, typed, contactHeader(p), ...activityTab(p)]
  return [tabs, typed, contactHeader(p), !p.crm_enabled ? h('p', { class: 'muted pad' }, t('crm_off')) : !p.can.crm_view ? h('p', { class: 'muted pad' }, t('no_access')) : null, ...(p.crm_enabled && p.can.crm_view ? [dealsCard(p), tasksCard(p), notesCard(p)] : [])]
}

let drawnFor = ''
function render() {
  const app = document.getElementById('app')!
  // Drawn anew each time: the field the person is typing in keeps the cursor.
  const field = document.activeElement as HTMLInputElement | null
  const label = field?.matches('input, textarea, select') ? field.getAttribute('aria-label') : null
  let caret: number | null = null
  try { caret = label ? field!.selectionStart : null } catch { /* number and date fields have none */ }
  const contactId = S.panel?.contact?.id || ''
  app.replaceChildren(header(), h('main', { class: S.busy ? 'busy' : '' }, ...([body()].flat() as Child[])), S.toast ? h('div', { class: 'toast', role: 'status' }, S.toast) : '')
  if (label && contactId === drawnFor) {
    const again = Array.from(app.querySelectorAll<HTMLInputElement>('[aria-label]')).find(el => el.getAttribute('aria-label') === label)
    again?.focus()
    if (caret !== null) try { again?.setSelectionRange(caret, caret) } catch { /* as above */ }
  }
  drawnFor = contactId
}

async function loadMe() {
  try { S.me = await api<Me>('/api/extension/me') } catch (e) { if (!(await onUnauthorized(e))) S.error = errText(e) }
}

async function start() {
  const st = await loadStored()
  setLang(st.lang)
  S.server = st.server
  S.paired = !!st.token
  render()
  if (S.paired) await loadMe()
  await readActiveTab()
  chrome.tabs.onActivated.addListener(() => void readActiveTab())
  chrome.tabs.onUpdated.addListener((id, info) => { if (id === S.tabId && (info.url || info.status === 'complete')) void readActiveTab() })
  chrome.storage.session.onChanged.addListener(changes => { if (S.tabId !== null && changes[CHAT_KEY(S.tabId)]) void readActiveTab() })
}

void start()
