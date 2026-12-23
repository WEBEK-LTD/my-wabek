// Lead capture → website chat widget (#111): settings, live preview, recent conversations.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowTopRightOnSquareIcon, ChatBubbleLeftRightIcon, PaperAirplaneIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, Card, EmptyState, Field, Input, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { translate, useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/widgets'
import common from '@/locales/dashboard/lead-capture/common'
import visitor from '@/locales/dashboard/lead-capture/visitor'
import { embedLang, type ChatConfig, type EmbedLang } from '@/lib/lead-capture/core'
import {
  BrowserFrame, ColorField, NoNumberNotice, OVERVIEW_KEY, PageSkeleton, SaveBar, ViewOnlyNotice, WaGlyph, readableOn, useErrText, type EmbedSettings, SectionTitle,
} from './shared'

const COLORS = ['#12B5BE', '#25D366', '#0B1F24', '#6B9BF2', '#B59CF5', '#F28B9B']
const LANGS: EmbedLang[] = ['auto', 'en', 'ar', 'fr', 'tr']

interface Session {
  id: string; name: string | null; phone: string | null; email: string | null; question: string | null; status: 'open' | 'handed_off' | 'closed'
  handoff_code: string | null; page_url: string | null; utm: Record<string, string>; transcript: { role: string; text: string }[]
  contact_id: string | null; created_at: string; handed_off_at: string | null; contact: { id: string; name: string | null; phone: string } | null
}

export default function ChatTab({ embed, canEdit, kbAllowed, onGoInstall }: { embed: EmbedSettings; canEdit: boolean; kbAllowed: boolean; onGoInstall: () => void }) {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useErrText()
  const qc = useQueryClient()
  const initial = useMemo(() => ({ enabled: embed.chat_enabled, cfg: embed.chat_config }), [embed])
  const [enabled, setEnabled] = useState(initial.enabled)
  const [cfg, setCfg] = useState<ChatConfig>(initial.cfg)
  useEffect(() => { setEnabled(initial.enabled); setCfg(initial.cfg) }, [initial])
  const set = <K extends keyof ChatConfig>(k: K, v: ChatConfig[K]) => setCfg(c => ({ ...c, [k]: v }))
  const dirty = enabled !== initial.enabled || JSON.stringify(cfg) !== JSON.stringify(initial.cfg)
  const save = useMutation(() => axios.put('/api/lead-capture/embed', { chat_enabled: enabled, chat_config: cfg }).then(r => r.data), {
    onSuccess: () => { qc.invalidateQueries(OVERVIEW_KEY); toast.success(tc('saved')) },
    onError: (e: unknown) => void toast.error(errText(e, tc('save_failed'))),
  })
  const ro = !canEdit
  const previewLang = embedLang(cfg.language, lang)

  return (
    <div className="flex flex-col gap-4">
      {!embed.wa_phone && <NoNumberNotice onGo={onGoInstall} />}
      {ro && <ViewOnlyNotice />}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <SectionTitle title={t('chat_title')} subtitle={t('chat_desc')} />
            <div className="mt-4">
              <Switch checked={enabled} onChange={setEnabled} disabled={ro || (!embed.wa_phone && !enabled)} label={t('chat_enabled')} />
            </div>
          </Card>
          <Card>
            <SectionTitle title={t('appearance')} as="h3" />
            <div className="mt-4 grid gap-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label={t('title')}><Input dir="auto" value={cfg.title} maxLength={60} onChange={e => set('title', e.target.value)} placeholder={t('title_ph')} disabled={ro} /></Field>
                <Field label={t('language')}>
                  <Select value={cfg.language} onChange={e => set('language', e.target.value as EmbedLang)} disabled={ro}
                    options={LANGS.map(l => ({ value: l, label: tc(`lang_${l}` as 'lang_auto') }))} />
                </Field>
              </div>
              <Field label={t('welcome')}>
                <Textarea dir="auto" rows={2} value={cfg.greeting} maxLength={300} onChange={e => set('greeting', e.target.value)} placeholder={t('welcome_ph')} disabled={ro} />
              </Field>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label={t('color')}><ColorField value={cfg.color} onChange={c => set('color', c)} label={t('color')} swatches={COLORS} disabled={ro} /></Field>
                <Field label={tc('position')}>
                  <Tabs variant="segmented" size="sm" idPrefix="chat-pos" className="self-start" value={cfg.position} onChange={v => !ro && set('position', v as ChatConfig['position'])}
                    tabs={[{ id: 'left', label: tc('position_left') }, { id: 'right', label: tc('position_right') }]} aria-label={tc('position')} />
                </Field>
              </div>
            </div>
          </Card>
          <Card>
            <SectionTitle title={t('behaviour')} as="h3" />
            <div className="mt-4 grid gap-5">
              <Switch checked={kbAllowed && cfg.kb_answers} onChange={v => set('kb_answers', v)} disabled={ro || !kbAllowed} label={t('kb')}
                description={kbAllowed ? t('kb_hint') : t('kb_locked')} />
              <Field label={t('offline')} hint={t('offline_hint')}>
                <Textarea dir="auto" rows={2} value={cfg.offline_text} maxLength={300} onChange={e => set('offline_text', e.target.value)} placeholder={t('offline_ph')} disabled={ro} />
              </Field>
              <Switch checked={cfg.ask_email} onChange={v => set('ask_email', v)} disabled={ro} label={t('ask_email')} />
            </div>
          </Card>
          {canEdit && <SaveBar dirty={dirty} saving={save.isLoading} onSave={() => save.mutate()} onDiscard={() => { setEnabled(initial.enabled); setCfg(initial.cfg) }} />}
        </div>
        <aside className="lg:sticky lg:top-20 lg:self-start" aria-label={tc('preview')}>
          <h3 className="text-sm font-semibold text-ink">{tc('preview')}</h3>
          <p className="mb-3 text-xs text-muted">{tc('preview_hint')}</p>
          <ChatPreview cfg={cfg} lang={previewLang} pageLabel={t('preview_page')} />
        </aside>
      </div>
      <Conversations />
    </div>
  )
}

function ChatPreview({ cfg, lang, pageLabel }: { cfg: ChatConfig; lang: string; pageLabel: string }) {
  const v = (k: keyof typeof visitor.en) => translate(visitor, lang, k)
  const ink = readableOn(cfg.color)
  const rtl = lang === 'ar'
  return (
    <BrowserFrame label={pageLabel}>
      <div className="relative h-[520px]">
        <PageSkeleton />
        <div className={cn('absolute bottom-[76px] flex w-[300px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-[18px] bg-white text-[#0b1f24] shadow-dropdown', cfg.position === 'left' ? 'left-3' : 'right-3')}
          dir={rtl ? 'rtl' : 'ltr'} lang={lang}>
          <div className="flex items-center gap-2 px-4 py-3" style={{ background: cfg.color, color: ink }}>
            <span className="flex-1 truncate text-[15px] font-bold" dir="auto">{cfg.title || v('chat_title')}</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/20"><XMarkIcon className="h-4 w-4" aria-hidden="true" /></span>
          </div>
          <div className="flex h-[250px] flex-col gap-2 bg-[#f5f8f9] p-3 text-[13px]">
            <div dir="auto" className="max-w-[85%] self-start whitespace-pre-wrap rounded-2xl rounded-ss-md border border-[#e3eaec] bg-white px-3 py-2">{cfg.greeting || v('greeting')}</div>
            {cfg.offline_text && <div dir="auto" className="max-w-[85%] self-start whitespace-pre-wrap rounded-2xl rounded-ss-md border border-[#e3eaec] bg-white px-3 py-2">{cfg.offline_text}</div>}
            <div className="mt-auto flex h-10 items-center justify-center gap-2 rounded-xl bg-[#25D366] font-bold text-white"><WaGlyph className="h-5 w-5" />{v('continue_wa')}</div>
          </div>
          <div className="flex gap-2 border-t border-[#e3eaec] bg-white p-2.5">
            <span className="flex h-9 flex-1 items-center rounded-xl border border-[#cfdadd] px-3 text-[13px] text-[#5b6b70]">{v('placeholder')}</span>
            <span className="flex h-9 items-center rounded-xl px-3 text-[13px] font-semibold" style={{ background: cfg.color, color: ink }}>
              <PaperAirplaneIcon className={cn('h-4 w-4', rtl && '-scale-x-100')} aria-hidden="true" /><span className="sr-only">{v('send')}</span>
            </span>
          </div>
        </div>
        <span className={cn('absolute bottom-3 flex h-12 w-12 items-center justify-center rounded-full shadow-dropdown', cfg.position === 'left' ? 'left-3' : 'right-3')} style={{ background: cfg.color, color: ink }}>
          <XMarkIcon className="h-6 w-6" aria-hidden="true" />
        </span>
      </div>
    </BrowserFrame>
  )
}

function Conversations() {
  const { t, fmtRelative, fmtNumber } = useT(messages)
  const [filter, setFilter] = useState<'all' | 'handed_off' | 'open'>('all')
  const q = useQuery<{ sessions: Session[] }>(['lead-capture-chats', filter], () => axios.get('/api/lead-capture/chats', { params: { status: filter === 'all' ? undefined : filter } }).then(r => r.data), { retry: 1, keepPreviousData: true })
  const rows = q.data?.sessions || []
  return (
    <Card padding="none">
      <div className="flex flex-col gap-3 px-5 pt-5 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div>
          <h3 className="text-base font-semibold text-ink">{t('conv_title')}</h3>
          <p className="mt-0.5 text-[13px] text-muted">{t('conv_desc')}</p>
        </div>
        <div className="-mx-1 overflow-x-auto px-1">
          <Tabs variant="segmented" size="sm" idPrefix="chat-filter" value={filter} onChange={v => setFilter(v as typeof filter)} aria-label={t('conv_title')}
            tabs={[{ id: 'all', label: t('filter_all') }, { id: 'handed_off', label: t('filter_handed') }, { id: 'open', label: t('filter_open') }]} />
        </div>
      </div>
      <div className="mt-4 border-t border-line-soft">
        {q.isLoading ? <div className="p-5"><Skeleton lines={5} /></div>
          : q.isError ? <LoadError size="sm" onRetry={() => q.refetch()} />
          : !rows.length ? <EmptyState size="sm" icon={ChatBubbleLeftRightIcon} title={t('conv_empty_title')} description={t('conv_empty_desc')} />
          : (
            <ul className="divide-y divide-line-soft">
              {rows.map(s => {
                const name = s.contact?.name || s.name || t('anonymous')
                const answers = (s.transcript || []).filter(x => x.role === 'bot').length
                let page = ''
                try { page = s.page_url ? new URL(s.page_url).pathname : '' } catch { page = '' }
                return (
                  <li key={s.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:gap-4 sm:px-6">
                    <div className="flex min-w-0 flex-1 gap-3">
                      <Avatar name={name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="truncate text-sm font-semibold text-ink" dir="auto">{name}</span>
                          {s.phone && <span dir="ltr" className="text-[13px] text-muted">+{s.phone}</span>}
                          <Badge size="sm" tone={s.status === 'handed_off' ? 'success' : 'neutral'}>{t(`status_${s.status}` as 'status_open')}</Badge>
                          {s.handoff_code && <Badge size="sm" tone="info"><span dir="ltr">{t('ref', { code: s.handoff_code })}</span></Badge>}
                        </div>
                        <p dir="auto" className="mt-1 line-clamp-2 text-[13.5px] text-ink/90">{s.question || t('no_question')}</p>
                        <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted">
                          <span>{fmtRelative(s.handed_off_at || s.created_at)}</span>
                          {page && <span dir="ltr" className="truncate">{t('from_page', { page })}</span>}
                          {s.utm?.utm_source && <span dir="ltr">utm_source={s.utm.utm_source}</span>}
                          {answers > 0 && <span>{t('answered', { n: fmtNumber(answers) })}</span>}
                        </p>
                      </div>
                    </div>
                    {s.contact_id && (
                      <Link href={`/dashboard/contacts/${s.contact_id}`} className="inline-flex shrink-0 items-center gap-1 self-start text-[13px] font-semibold text-brand-teal hover:underline sm:ms-auto">
                        {t('open_contact')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
      </div>
    </Card>
  )
}
