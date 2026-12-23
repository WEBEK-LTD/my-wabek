import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  PaperAirplaneIcon, PaperClipIcon, FaceSmileIcon, BoltIcon, XMarkIcon, SparklesIcon, PencilSquareIcon,
  ChatBubbleBottomCenterTextIcon, DocumentDuplicateIcon, ClockIcon, MusicalNoteIcon, DocumentIcon,
} from '@heroicons/react/24/outline'
import { Button, Spinner, Tooltip } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/inbox'
import type { MessageKey as InboxCopyKey } from '@/locales/dashboard/inbox'
import type { Attachment } from './drafts'
import type { WindowState } from './utils'
import { formatBytes } from './utils'
import mediaMessages from '@/locales/dashboard/media-upload'
import { acceptTypes } from '@/lib/media-types'

const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '✅', '💯', '🎉']

export interface ComposerProps {
  mode: 'reply' | 'note'
  onMode: (m: 'reply' | 'note') => void
  text: string
  onText: (v: string | ((prev: string) => string)) => void
  onSend: () => void
  onAddNote: () => void
  sending: boolean
  savingNote?: boolean
  textareaRef: React.RefObject<HTMLTextAreaElement>
  // Quick replies
  /** null: they could not be loaded. */
  quickReplies: { id: string; title: string; message: string; shortcut?: string | null }[] | null
  onReloadQuickReplies: () => void
  showQuickReplies: boolean
  onShowQuickReplies: (v: boolean | ((p: boolean) => boolean)) => void
  showEmoji: boolean
  onShowEmoji: (v: boolean | ((p: boolean) => boolean)) => void
  // Attachments
  attachment: Attachment | null
  onAttachmentCaption: (v: string) => void
  /** Line under the caption (the channel sends it as a message of its own). */
  captionNote?: string | null
  fileInputRef: React.RefObject<HTMLInputElement>
  onPickAttachment: (e: React.ChangeEvent<HTMLInputElement>) => void
  onCancelAttachment: () => void
  onSendAttachment: () => void
  uploadingAttachment: boolean
  /** Of the upload, in percent. */
  uploadProgress: number
  // Window & templates
  windowState: WindowState
  onOpenTemplates: () => void
  // AI
  aiAvailable: boolean
  aiSuggestion: string | null
  aiLoading: boolean
  onSuggest: () => void
  onUseSuggestion: () => void
  onDismissSuggestion: () => void
  /** Optional strip above the AI suggestion (knowledge base answers). */
  kbSuggestions?: React.ReactNode
  /** Notice above the input: rules of the channel (lib/channels), or the number the reply goes out from. */
  channelNote?: React.ReactNode
  /** Line under the input (characters left, SMS parts). */
  channelCounter?: React.ReactNode
  /** Over the channel's text limit / reply not allowed / no number to send from: send is disabled. */
  sendBlocked?: boolean
  /** The same for a file: the text limit does not count. */
  attachBlocked?: boolean
  /** The channel takes no attachments (SMS). */
  noAttachments?: boolean
}

export function Composer(p: ComposerProps) {
  const { t } = useT(messages)
  const { t: tm } = useT(mediaMessages)
  const [hi, setHi] = useState(0)

  // "/" at the start opens quick replies filtered by what follows; the button opens all of them.
  // Escape closes the list and leaves the text, e.g. for a message that really starts with "/".
  const [slashClosed, setSlashClosed] = useState(false)
  const startsWithSlash = p.mode === 'reply' && p.text.startsWith('/')
  useEffect(() => { if (!startsWithSlash) setSlashClosed(false) }, [startsWithSlash])
  const slash = startsWithSlash && !slashClosed
  const query = slash ? p.text.slice(1).trim().toLowerCase() : ''
  const qrOpen = p.mode === 'reply' && (slash || p.showQuickReplies)
  const qrItems = useMemo(() => (p.quickReplies || []).filter(r =>
    !query || r.shortcut?.replace(/^\//, '').toLowerCase().includes(query) || r.title?.toLowerCase().includes(query) || r.message?.toLowerCase().includes(query))
    // An exact shortcut match ("/hi") comes first.
    .sort((a, b) => Number((b.shortcut || '').replace(/^\//, '').toLowerCase() === query) - Number((a.shortcut || '').replace(/^\//, '').toLowerCase() === query)), [p.quickReplies, query])
  useEffect(() => { setHi(0) }, [query, qrOpen])

  // The box is as high as its text, also when that comes from a draft or a reply that was not sent.
  useEffect(() => {
    const el = p.textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 140) + 'px'
  }, [p.text]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Puts text where the cursor is (instead of the selected text), with a space after a word. */
  const insertAtCursor = (text: string, spaced: boolean) => {
    const el = p.textareaRef.current
    const from = el?.selectionStart ?? p.text.length, to = el?.selectionEnd ?? from
    const before = p.text.slice(0, from)
    const piece = (spaced && before && !/\s$/.test(before) ? ' ' : '') + text
    p.onText(before + piece + p.text.slice(to))
    el?.focus()
    requestAnimationFrame(() => el?.setSelectionRange(from + piece.length, from + piece.length))
  }

  const pickReply = (r: { id?: string; message: string }) => {
    // Usage counter (sorts the most used replies first); never blocks the composer.
    if (r.id) fetch(`/api/quick-replies/${encodeURIComponent(r.id)}`, {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'use' }),
    }).catch(() => {})
    if (slash) { p.onText(r.message); p.textareaRef.current?.focus() } else insertAtCursor(r.message, true)
    p.onShowQuickReplies(false)
  }

  const closed = p.mode === 'reply' && p.windowState.kind === 'closed'
  const isNote = p.mode === 'note'

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (qrOpen && qrItems.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setHi(i => (i + 1) % qrItems.length); return }
      if (e.key === 'ArrowUp') { e.preventDefault(); setHi(i => (i - 1 + qrItems.length) % qrItems.length); return }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pickReply(qrItems[hi] || qrItems[0]); return }
    }
    if (e.key === 'Escape' && qrOpen) { e.preventDefault(); p.onShowQuickReplies(false); setSlashClosed(startsWithSlash); return }
    // A shortcut that does not exist is never sent to the customer by Enter.
    if (e.key === 'Enter' && !e.shiftKey && slash) { e.preventDefault(); return }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (isNote) p.onAddNote(); else p.onSend()
    }
  }

  const typeKey = (`t_${p.attachment?.type}`) as InboxCopyKey

  return (
    <div className="border-t border-line-soft bg-surface px-3 pb-3 pt-2 sm:px-4">
      {/* 24h window closed */}
      {closed && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-warning/25 bg-warning-bg px-3.5 py-2.5 text-[13px] text-warning" role="status">
          <ClockIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-[200px] flex-1 leading-relaxed">{t('window_closed_d')}</p>
          <Button size="xs" variant="secondary" icon={DocumentDuplicateIcon} onClick={p.onOpenTemplates}>{t('templates')}</Button>
        </div>
      )}

      {/* Channel rules (Instagram / Messenger window, SMS, email) or the number to reply from */}
      {p.mode === 'reply' && p.channelNote}

      {/* Knowledge base answers */}
      {p.mode === 'reply' && p.kbSuggestions}

      {/* AI suggestion */}
      {p.mode === 'reply' && (p.aiSuggestion || p.aiLoading) && (
        <div className="mb-2 rounded-2xl border border-violet/20 bg-violet-bg px-3.5 py-2.5" aria-live="polite">
          <p className="mb-1 flex items-center gap-1.5 text-[11.5px] font-semibold text-violet">
            <SparklesIcon className="h-4 w-4" aria-hidden="true" />{t('ai_suggestion')}
          </p>
          {p.aiLoading ? (
            <p className="flex items-center gap-2 text-sm text-violet"><Spinner />{t('ai_thinking')}</p>
          ) : (
            <>
              <p className="line-clamp-4 whitespace-pre-wrap text-sm text-ink" dir="auto">{p.aiSuggestion}</p>
              <div className="mt-2 flex gap-2">
                <Button size="xs" onClick={p.onUseSuggestion}>{t('ai_use')}</Button>
                <Button size="xs" variant="ghost" onClick={p.onDismissSuggestion}>{t('ai_dismiss')}</Button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Quick replies */}
      {qrOpen && (
        <div className="mb-2 max-h-56 overflow-y-auto rounded-2xl border border-line bg-surface shadow-dropdown" role="listbox" aria-label={t('quick_replies')}>
          {!p.quickReplies ? (
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-muted" role="alert">
              <span>{t('qr_failed')}</span>
              <Button size="xs" variant="secondary" onClick={p.onReloadQuickReplies}>{t('qr_retry')}</Button>
            </div>
          ) : qrItems.length === 0 ? (
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-muted">
              <span>{t(p.quickReplies.length ? 'qr_no_match' : 'no_quick_replies')}</span>
              <Link href="/dashboard/quick-replies" className="text-[13px] font-medium text-link hover:text-link-hover">{t('manage_quick_replies')}</Link>
            </div>
          ) : qrItems.map((r, i) => (
            <button
              key={r.id}
              type="button"
              role="option"
              aria-selected={i === hi}
              onMouseEnter={() => setHi(i)}
              onClick={() => pickReply(r)}
              className={cn('flex w-full flex-col gap-0.5 border-b border-line-soft px-4 py-2.5 text-start last:border-0', i === hi ? 'bg-chip/60' : 'hover:bg-surface-2')}
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold text-ink"><BoltIcon className="h-3.5 w-3.5 text-brand-ink" aria-hidden="true" />{r.title}</span>
              <span className="truncate text-xs text-muted" dir="auto">{r.message}</span>
            </button>
          ))}
        </div>
      )}

      {/* Emoji */}
      {p.showEmoji && (
        <div className="mb-2 flex flex-wrap gap-1 rounded-2xl border border-line bg-surface p-2 shadow-dropdown">
          {EMOJIS.map(e => (
            <button key={e} type="button" onClick={() => { insertAtCursor(e, false); p.onShowEmoji(false) }}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-xl transition hover:scale-110 hover:bg-surface-3" aria-label={e}>
              {e}
            </button>
          ))}
        </div>
      )}

      {/* Attachment preview */}
      {p.attachment && (
        <div className="mb-2 rounded-2xl border border-line bg-surface-2 p-3">
          <div className="flex items-start gap-3">
            {p.attachment.previewUrl && p.attachment.type === 'image' && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={p.attachment.previewUrl} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />
            )}
            {p.attachment.previewUrl && p.attachment.type === 'video' && (
              <video src={p.attachment.previewUrl} className="h-16 w-16 shrink-0 rounded-xl object-cover" />
            )}
            {!p.attachment.previewUrl && (
              <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink">
                {p.attachment.type === 'audio' || p.attachment.type === 'ptt'
                  ? <MusicalNoteIcon className="h-7 w-7" aria-hidden="true" />
                  : <DocumentIcon className="h-7 w-7" aria-hidden="true" />}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink" dir="auto">{p.attachment.file.name}</p>
              <p className="tabular text-xs text-muted">{formatBytes(p.attachment.file.size)}</p>
              {/* WhatsApp has no text with a voice message or a sound file. */}
              {p.attachment.type !== 'audio' && p.attachment.type !== 'ptt' && (
                <input
                  value={p.attachment.caption}
                  onChange={e => p.onAttachmentCaption(e.target.value)}
                  placeholder={t('caption_ph')}
                  aria-label={t('caption_ph')}
                  dir="auto"
                  className="mt-1.5 h-9 w-full rounded-lg border border-line-strong bg-surface px-2.5 text-xs text-ink outline-none focus:border-brand-teal focus:shadow-ring"
                />
              )}
              {p.captionNote && <p className="mt-1 text-[11.5px] text-muted">{p.captionNote}</p>}
            </div>
            <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove_attachment')} onClick={p.onCancelAttachment} />
          </div>
          <Button size="sm" fullWidth className="mt-2.5" loading={p.uploadingAttachment} disabled={p.attachBlocked} icon={PaperAirplaneIcon} onClick={p.onSendAttachment}>
            {p.uploadingAttachment ? (p.uploadProgress < 100 ? t('uploading_pct', { pct: p.uploadProgress }) : t('sending')) : t('send_attachment', { type: t(typeKey) || p.attachment.type })}
          </Button>
        </div>
      )}

      {/* Mode switch */}
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex gap-1" role="tablist" aria-label={t('mode_reply')}>
          {([['reply', 'mode_reply', ChatBubbleBottomCenterTextIcon], ['note', 'mode_note', PencilSquareIcon]] as const).map(([m, label, Icon]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={p.mode === m}
              onClick={() => p.onMode(m)}
              className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition',
                p.mode === m ? (m === 'note' ? 'bg-warning-bg text-warning' : 'bg-chip text-chip-ink') : 'text-muted hover:bg-surface-3 hover:text-ink')}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />{t(label)}
            </button>
          ))}
        </div>
        {p.mode === 'reply' && p.aiAvailable && !p.aiSuggestion && !p.aiLoading && (
          <button type="button" onClick={p.onSuggest}
            className="inline-flex items-center gap-1.5 rounded-full border border-violet/25 bg-violet-bg px-3 py-1 text-xs font-medium text-violet transition hover:brightness-95">
            <SparklesIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('ai_suggest')}
          </button>
        )}
      </div>

      {/* Input row */}
      <div className={cn('flex items-end gap-1.5 rounded-[20px] border p-1.5 transition-[border-color,box-shadow] focus-within:border-brand-teal focus-within:shadow-ring',
        isNote ? 'border-warning/30 bg-warning-bg/60' : 'border-line-strong bg-surface')}>
        {!isNote && (
          <>
            <input ref={p.fileInputRef} type="file" className="hidden" onChange={p.onPickAttachment} tabIndex={-1}
              accept={acceptTypes()} />
            {!p.noAttachments && (
              <Tooltip content={`${t('attach')} · ${tm('limits')}`}>
                <Button size="icon-sm" variant="ghost" icon={PaperClipIcon} aria-label={t('attach')} onClick={() => p.fileInputRef.current?.click()} />
              </Tooltip>
            )}
            <Tooltip content={t('emoji')}>
              <Button size="icon-sm" variant="ghost" icon={FaceSmileIcon} aria-label={t('emoji')} aria-pressed={p.showEmoji}
                onClick={() => { p.onShowEmoji(v => !v); p.onShowQuickReplies(false) }} />
            </Tooltip>
            <Tooltip content={t('quick_replies')}>
              <Button size="icon-sm" variant="ghost" icon={BoltIcon} aria-label={t('quick_replies')} aria-pressed={p.showQuickReplies}
                onClick={() => {
                  p.onShowQuickReplies(v => !v); p.onShowEmoji(false)
                  // Arrows and Enter work in the list; a phone would open its keyboard over it.
                  if (window.matchMedia('(pointer: fine)').matches) p.textareaRef.current?.focus()
                }} />
            </Tooltip>
          </>
        )}
        <textarea
          ref={p.textareaRef}
          value={p.text}
          onChange={e => { p.onText(e.target.value); if (p.showQuickReplies) p.onShowQuickReplies(false) }}
          onKeyDown={onKeyDown}
          placeholder={isNote ? t('note_ph') : t('reply_ph')}
          aria-label={isNote ? t('mode_note') : t('mode_reply')}
          rows={1}
          dir="auto"
          style={{ resize: 'none', maxHeight: '140px' }}
          className="min-h-[36px] flex-1 bg-transparent px-2 py-2 text-sm text-ink outline-none placeholder:text-muted/80"
        />
        {isNote ? (
          <Button size="sm" variant="dark" loading={p.savingNote} disabled={!p.text.trim()} onClick={p.onAddNote} className="h-9 shrink-0">
            {t('add_note')}
          </Button>
        ) : (
          <Button size="icon" icon={PaperAirplaneIcon} aria-label={t('send')} disabled={!p.text.trim() || p.sending || !!p.sendBlocked} onClick={p.onSend}
            className="h-9 w-9 shrink-0 rounded-full rtl:[&_svg]:-scale-x-100" />
        )}
      </div>
      {p.mode === 'reply' && p.channelCounter ? (
        <div className="mt-1 flex items-center justify-between gap-2 px-2 text-[11px] text-muted">
          <span className="hidden sm:inline">{t('enter_hint')}</span>
          {p.channelCounter}
        </div>
      ) : (
        <p className="mt-1 hidden px-2 text-[11px] text-muted sm:block">{t('enter_hint')}</p>
      )}
    </div>
  )
}
