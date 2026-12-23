// Internal notes: composer with @mention autocomplete, note body with mention
// chips, and per-note actions (pin · edit · delete).
import React, { useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { useQueryClient } from 'react-query'
import toast from 'react-hot-toast'
import { AtSymbolIcon, EllipsisHorizontalIcon, LockClosedIcon, PencilIcon, TrashIcon } from '@heroicons/react/24/outline'
import { BookmarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Button, ConfirmDialog, Dropdown, Textarea, cn, Floating } from '@/components/ui'
import { splitMentions } from '@/lib/crm/core'
import { crmErrorText, useCrmT, type Person } from './shared'

/** Text with @[Name](id) tokens shown as chips. */
export function NoteBody({ body, me }: { body: string; me?: string }) {
  const parts = useMemo(() => splitMentions(body), [body])
  return (
    <p className="whitespace-pre-wrap break-words text-sm text-ink" dir="auto">
      {parts.map((p, i) => p.kind === 'text'
        ? <React.Fragment key={i}>{p.text}</React.Fragment>
        : <span key={i} className={cn('rounded-md px-1 py-px font-medium', p.id === me ? 'bg-warning-bg text-warning' : 'bg-chip text-chip-ink')}>@{p.name}</span>)}
    </p>
  )
}

/** Textarea that offers team members after "@" and stores @[Name](id). */
export function NoteComposer({ people, me, onSubmit, initial = '', submitLabel, onCancel, autoFocus }: {
  people: Person[]
  me: string
  onSubmit: (body: string) => Promise<boolean>
  initial?: string
  submitLabel?: string
  onCancel?: () => void
  autoFocus?: boolean
}) {
  const { t } = useCrmT()
  const ref = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [text, setText] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState<{ start: number; q: string } | null>(null)
  const [active, setActive] = useState(0)

  const matches = useMemo(() => {
    if (!query) return []
    const q = query.q.toLowerCase()
    return people.filter(p => p.id !== me && (p.name.toLowerCase().includes(q) || p.email.toLowerCase().includes(q))).slice(0, 6)
  }, [query, people, me])

  const detect = (value: string, caret: number) => {
    const before = value.slice(0, caret)
    const m = /(^|\s)@([^\s@[\]()]{0,30})$/.exec(before)
    if (m) { setQuery({ start: caret - m[2].length - 1, q: m[2] }); setActive(0) } else setQuery(null)
  }

  const insert = (p: Person) => {
    if (!query) return
    const caret = ref.current?.selectionStart ?? text.length
    const token = `@[${p.name.replace(/[[\]()]/g, '')}](${p.id}) `
    const next = text.slice(0, query.start) + token + text.slice(caret)
    setText(next)
    setQuery(null)
    requestAnimationFrame(() => {
      const pos = query.start + token.length
      ref.current?.focus()
      ref.current?.setSelectionRange(pos, pos)
    })
  }

  const submit = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    const ok = await onSubmit(text.trim())
    setBusy(false)
    if (ok) { setText(''); setQuery(null) }
  }

  return (
    <div className="relative">
      <div ref={box}>
      <Textarea ref={ref} rows={3} value={text} placeholder={t('note_ph')} aria-label={t('notes')} autoFocus={autoFocus}
        className="w-full resize-y" maxLength={5000} dir="auto"
        onChange={e => { setText(e.target.value); detect(e.target.value, e.target.selectionStart) }}
        onKeyDown={e => {
          if (query && matches.length) {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => (a + 1) % matches.length); return }
            if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => (a - 1 + matches.length) % matches.length); return }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); insert(matches[active]); return }
          }
          if (e.key === 'Escape') setQuery(null)
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit() }
        }} />
      </div>
      {query && (
        <Floating open anchor={box} matchWidth gap={4} role="listbox" aria-label={t('mention_list')} className="overflow-hidden rounded-card border border-line bg-surface shadow-dropdown">
          {matches.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-muted">{t('mention_none')}</p>
          ) : matches.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={i === active} onMouseDown={e => { e.preventDefault(); insert(p) }}
              className={cn('flex w-full items-center gap-2.5 px-3 py-2 text-start text-sm', i === active ? 'bg-surface-2' : 'hover:bg-surface-2')}>
              <Avatar name={p.name} src={p.avatar_url} size="xs" />
              <span className="min-w-0 flex-1 truncate text-ink" dir="auto">{p.name}</span>
              <span className="truncate text-xs text-muted" dir="ltr">{p.email}</span>
            </button>
          ))}
        </Floating>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs text-muted"><LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('note_internal')}</span>
        <span className="flex-1" />
        <Button size="xs" variant="ghost" icon={AtSymbolIcon} aria-label={t('mention_list')}
          onClick={() => { const pos = ref.current?.selectionStart ?? text.length; const next = `${text.slice(0, pos)}${pos && !/\s$/.test(text.slice(0, pos)) ? ' ' : ''}@${text.slice(pos)}`; setText(next); requestAnimationFrame(() => { ref.current?.focus(); const c = next.length - text.slice(pos).length; ref.current?.setSelectionRange(c, c); detect(next, c) }) }} />
        {onCancel && <Button size="sm" variant="secondary" onClick={onCancel}>{t('cancel')}</Button>}
        <Button size="sm" loading={busy} disabled={!text.trim()} onClick={submit}>{submitLabel || t('note_add')}</Button>
      </div>
    </div>
  )
}

export interface NoteData { id: string; body: string; pinned: boolean; author_id: string | null; author?: string | null; edited?: boolean; created_at?: string }

/** A note card used in the timeline. */
export function NoteCard({ note, people, me, canEdit, isManager, onChanged }: {
  note: NoteData
  people: Person[]
  me: string
  canEdit: boolean
  isManager: boolean
  onChanged: () => void
}) {
  const { t } = useCrmT()
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const author = people.find(p => p.id === note.author_id)
  const mine = note.author_id === me
  const call = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try { await fn(); toast.success(ok); onChanged(); return true } catch (e) { toast.error(crmErrorText(e, t)); return false } finally { setBusy(false) }
  }
  return (
    <div className={cn('rounded-card border px-3.5 py-3', note.pinned ? 'border-warning/40 bg-warning-bg/40' : 'border-line-soft bg-surface')}>
      <div className="mb-1.5 flex items-center gap-2 text-xs text-muted">
        <Avatar name={author?.name || note.author || '—'} src={author?.avatar_url} size="xs" />
        <span className="font-medium text-body" dir="auto">{author?.name || note.author || '—'}</span>
        {note.pinned && <span className="inline-flex items-center gap-0.5 text-warning"><BookmarkIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('note_pinned')}</span>}
        {note.edited && <span>· {t('note_edited')}</span>}
        <span className="flex-1" />
        {canEdit && (
          <Dropdown label={t('edit')} align="end"
            trigger={<span className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-ink"><EllipsisHorizontalIcon className="h-4 w-4" aria-hidden="true" /></span>}
            items={[
              { label: note.pinned ? t('note_unpin') : t('note_pin'), icon: BookmarkIcon, onClick: () => call(() => axios.patch(`/api/crm/notes/${note.id}`, { pinned: !note.pinned }), t('note_saved')) },
              ...(mine || isManager ? [
                { label: t('note_edit'), icon: PencilIcon, onClick: () => setEditing(true) },
                { label: t('note_delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setConfirm(true) },
              ] : []),
            ]} />
        )}
      </div>
      {editing ? (
        <NoteComposer people={people} me={me} initial={note.body} submitLabel={t('save')} autoFocus onCancel={() => setEditing(false)}
          onSubmit={async body => { const ok = await call(() => axios.patch(`/api/crm/notes/${note.id}`, { body }), t('note_saved')); if (ok) setEditing(false); return ok }} />
      ) : <NoteBody body={note.body} me={me} />}
      <ConfirmDialog destructive open={confirm} onClose={() => setConfirm(false)} loading={busy}
        onConfirm={async () => { if (await call(() => axios.delete(`/api/crm/notes/${note.id}`), t('note_deleted'))) setConfirm(false) }}
        title={t('note_delete_title')} description={t('note_delete_desc')} confirmLabel={t('delete')} cancelLabel={t('cancel')} />
    </div>
  )
}

const PINNED_SHOWN = 3

/** The pinned notes of a contact, above its history on both contact pages. Shows nothing when there are none. */
export function PinnedNotes({ contactId, notes, people, me, canEdit, isManager }: {
  contactId: string; notes: NoteData[]; people: Person[]; me: string; canEdit: boolean; isManager: boolean
}) {
  const { t, fmtNumber } = useCrmT()
  const qc = useQueryClient()
  const [all, setAll] = useState(false)
  if (!notes.length) return null
  return (
    <section className="space-y-2" aria-label={t('notes_pinned')}>
      {(all ? notes : notes.slice(0, PINNED_SHOWN)).map(n => (
        <NoteCard key={n.id} note={n} people={people} me={me} canEdit={canEdit} isManager={isManager} onChanged={() => notesChanged(qc, contactId)} />
      ))}
      {notes.length > PINNED_SHOWN && !all && <Button size="sm" variant="ghost" onClick={() => setAll(true)}>{t('notes_pinned_all', { n: fmtNumber(notes.length) })}</Button>}
    </section>
  )
}

/** After a note was added, changed, pinned or deleted: both contact pages and the timeline show it. */
export function notesChanged(qc: ReturnType<typeof useQueryClient>, contactId: string) {
  qc.invalidateQueries(['crm-contact', contactId])
  qc.invalidateQueries(['contact', contactId])
  qc.invalidateQueries(['crm-timeline', contactId])
}
