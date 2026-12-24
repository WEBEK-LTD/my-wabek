// Admin course editor: details, lessons and quiz in the four languages, saved in one request.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownIcon, ArrowLeftIcon, ArrowUpIcon, BookOpenIcon, ChevronDownIcon, ClipboardDocumentCheckIcon, Cog6ToothIcon,
  PlusIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Checkbox, ConfirmDialog, Field, Input, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { SectionHeader, pgError } from '@/components/platform-growth/shared'
import { useT, translate } from '@/lib/i18n-local'
import messages from '@/locales/admin/platform-growth-academy'
import common from '@/locales/dashboard/platform-growth/common'
import { ACADEMY_LANGS, slugify, type AcademyLang, type LangText } from '@/lib/platform-growth/academy/core'

interface LessonForm { key: string; id?: string; title: LangText; body: LangText; video_url: string; images: string; duration_min: number }
interface QuestionForm { key: string; id?: string; prompt: LangText; explanation: LangText; options: { id: string; text: LangText }[]; correct: string[] }
interface Form {
  slug: string; title: LangText; summary: LangText; cover_url: string; level: string; audience: string; pass_pct: number; sort_order: number
  is_published: boolean; is_certification: boolean; lessons: LessonForm[]; questions: QuestionForm[]
}
interface ApiCourse {
  course: { slug: string; title: LangText; summary: LangText; cover_url: string | null; level: string; audience: string; pass_pct: number; sort_order: number; is_published: boolean; is_certification: boolean }
  lessons: { id: string; title: LangText; body: LangText; video_url: string | null; image_urls: string[]; duration_min: number }[]
  questions: { id: string; prompt: LangText; explanation: LangText; options: { id: string; text: LangText }[]; correct: string[] }[]
}

let seq = 0
const k = () => `k${++seq}`
const EMPTY: Form = { slug: '', title: {}, summary: {}, cover_url: '', level: 'beginner', audience: 'all', pass_pct: 80, sort_order: 0, is_published: false, is_certification: false, lessons: [], questions: [] }
const newLesson = (): LessonForm => ({ key: k(), title: {}, body: {}, video_url: '', images: '', duration_min: 5 })
const newQuestion = (): QuestionForm => ({ key: k(), prompt: {}, explanation: {}, options: [{ id: 'a', text: {} }, { id: 'b', text: {} }], correct: [] })
const nextOptionId = (opts: { id: string }[]) => 'abcdefgh'.split('').find(c => !opts.some(o => o.id === c)) || `o${opts.length + 1}`

function toForm(d: ApiCourse): Form {
  return {
    slug: d.course.slug, title: d.course.title || {}, summary: d.course.summary || {}, cover_url: d.course.cover_url || '', level: d.course.level,
    audience: d.course.audience, pass_pct: d.course.pass_pct, sort_order: d.course.sort_order, is_published: d.course.is_published, is_certification: d.course.is_certification,
    lessons: d.lessons.map(l => ({ key: k(), id: l.id, title: l.title || {}, body: l.body || {}, video_url: l.video_url || '', images: (l.image_urls || []).join('\n'), duration_min: l.duration_min })),
    questions: d.questions.map(q => ({ key: k(), id: q.id, prompt: q.prompt || {}, explanation: q.explanation || {}, options: q.options || [], correct: q.correct || [] })),
  }
}

function toBody(f: Form) {
  return {
    slug: f.slug, title: f.title, summary: f.summary, cover_url: f.cover_url, level: f.level, audience: f.audience, pass_pct: f.pass_pct, sort_order: f.sort_order,
    is_published: f.is_published, is_certification: f.is_certification,
    lessons: f.lessons.map(l => ({ id: l.id, title: l.title, body: l.body, video_url: l.video_url, image_urls: l.images.split(/\s+/).filter(Boolean), duration_min: l.duration_min })),
    questions: f.questions.map(q => ({ id: q.id, prompt: q.prompt, explanation: q.explanation, options: q.options, correct: q.correct })),
  }
}

function move<T>(arr: T[], i: number, d: -1 | 1): T[] {
  const j = i + d
  if (j < 0 || j >= arr.length) return arr
  const next = arr.slice(); [next[i], next[j]] = [next[j], next[i]]
  return next
}

export function AdminCourseEditor({ courseId, onClose, onSaved }: { courseId: string | null; onClose: () => void; onSaved: (id: string) => void }) {
  const { t, lang: uiLang, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const { data, isLoading, error } = useQuery<ApiCourse>(['admin-academy-course', courseId], () => axios.get(`/api/admin/academy/courses/${courseId}`).then(r => r.data), { enabled: !!courseId })
  const [f, setF] = useState<Form>(EMPTY)
  const [orig, setOrig] = useState<string>(JSON.stringify(toBody(EMPTY)))
  const [lang, setLang] = useState<AcademyLang>('en')
  const [openLesson, setOpenLesson] = useState<string | null>(null)
  const [openQuestion, setOpenQuestion] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [slugTouched, setSlugTouched] = useState(false)

  // The form is filled once, when the course is opened. Later answers of the server
  // (after a save, or when the window gets the focus back) do not replace what is typed.
  const filledFor = useRef<string | null>(null)
  useEffect(() => {
    if (!courseId || !data || filledFor.current === courseId) return
    filledFor.current = courseId
    const form = toForm(data); setF(form); setOrig(JSON.stringify(toBody(form))); setSlugTouched(true)
  }, [courseId, data])

  const codes = useMemo(() => {
    const m: Record<string, string> = {}
    for (const c of ['title_required', 'invalid_slug', 'slug_taken', 'invalid_cover', 'lesson_title_required', 'invalid_video', 'question_prompt_required', 'question_options', 'question_correct', 'course_not_found'] as const) {
      m[c] = translate(messages, uiLang, `err_${c}`)
    }
    return m
  }, [uiLang])

  const dirty = JSON.stringify(toBody(f)) !== orig
  const save = useMutation(async (sent: Form) => {
    const r = await (courseId ? axios.put(`/api/admin/academy/courses/${courseId}`, toBody(sent)) : axios.post('/api/admin/academy/courses', toBody(sent)))
    const id = (r.data as { id: string }).id
    const fresh = await axios.get(`/api/admin/academy/courses/${id}`).then(x => x.data as ApiCourse).catch(() => null)
    return { id, sent, fresh }
  }, {
    onSuccess: ({ id, sent, fresh }) => {
      toast.success(courseId ? t('saved') : t('created'))
      if (fresh) {
        // New lessons and questions got their ids, in the order they were sent. Everything else stays as it is on the screen.
        const ids = new Map<string, string>()
        sent.lessons.forEach((l, i) => { if (fresh.lessons[i]) ids.set(l.key, fresh.lessons[i].id) })
        sent.questions.forEach((q, i) => { if (fresh.questions[i]) ids.set(q.key, fresh.questions[i].id) })
        const withIds = (form: Form): Form => ({ ...form, lessons: form.lessons.map(l => ({ ...l, id: ids.get(l.key) || l.id })), questions: form.questions.map(q => ({ ...q, id: ids.get(q.key) || q.id })) })
        filledFor.current = id
        setSlugTouched(true)
        setF(withIds)
        setOrig(JSON.stringify(toBody(withIds(sent))))
        qc.setQueryData(['admin-academy-course', id], fresh)
      } else {
        filledFor.current = null
        qc.invalidateQueries(['admin-academy-course', id])
      }
      qc.invalidateQueries('admin-academy-courses')
      onSaved(id)
    },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  const del = useMutation(() => axios.delete(`/api/admin/academy/courses/${courseId}`), {
    onSuccess: () => { toast.success(t('deleted')); qc.invalidateQueries('admin-academy-courses'); onClose() },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })

  const setLangText = (cur: LangText, v: string): LangText => ({ ...cur, [lang]: v })
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const updLesson = (key: string, patch: Partial<LessonForm>) => setF(p => ({ ...p, lessons: p.lessons.map(l => (l.key === key ? { ...l, ...patch } : l)) }))
  const updQuestion = (key: string, patch: Partial<QuestionForm>) => setF(p => ({ ...p, questions: p.questions.map(q => (q.key === key ? { ...q, ...patch } : q)) }))
  const langTabs = ACADEMY_LANGS.map(l => ({
    id: l,
    label: <span className="inline-flex items-center gap-1.5">{translate(common, uiLang, `lang_${l}`)}{f.title[l] ? <span className="h-1.5 w-1.5 rounded-full bg-brand-teal" aria-hidden="true" /> : null}</span>,
  }))
  const missing = lang !== 'en' && !f.title[lang]

  if (courseId && isLoading) return <Card><Skeleton lines={8} /></Card>
  if (courseId && error) return <Card><p className="text-sm text-danger">{pgError(error, codes)}</p><Button className="mt-3" variant="secondary" onClick={onClose}>{t('back')}</Button></Card>

  return (
    <div className="flex flex-col gap-5 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" icon={ArrowLeftIcon} className="rtl:[&_svg]:rotate-180" onClick={onClose}>{t('back')}</Button>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">{t('editing_lang')}</span>
          <Tabs size="sm" variant="segmented" value={lang} onChange={id => setLang(id as AcademyLang)} tabs={langTabs} />
        </div>
      </div>
      {missing && <p className="rounded-card border border-warning/30 bg-warning-bg px-4 py-2.5 text-sm text-warning">{t('lang_missing')}</p>}

      <Card padding="none">
        <SectionHeader title={t('details')} icon={Cog6ToothIcon} />
        <div className="grid gap-4 p-5 sm:p-6 lg:grid-cols-2">
          <Field label={`${t('f_title')} · ${translate(common, uiLang, `lang_${lang}`)}`} required={lang === 'en'}>
            <Input dir={dir} lang={lang} maxLength={200} value={f.title[lang] || ''} placeholder={lang !== 'en' ? f.title.en || '' : ''}
              onChange={e => {
                const title = setLangText(f.title, e.target.value)
                setF(p => ({ ...p, title, ...(lang === 'en' && !slugTouched ? { slug: slugify(e.target.value) } : {}) }))
              }} />
          </Field>
          <Field label={t('f_slug')} hint={t('f_slug_hint', { slug: f.slug || '…' })} required>
            <Input dir="ltr" value={f.slug} maxLength={60} onChange={e => { setSlugTouched(true); setF(p => ({ ...p, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })) }} />
          </Field>
          <Field label={`${t('f_summary')} · ${translate(common, uiLang, `lang_${lang}`)}`} className="lg:col-span-2">
            <Textarea dir={dir} lang={lang} rows={3} maxLength={600} value={f.summary[lang] || ''} placeholder={lang !== 'en' ? f.summary.en || '' : ''} onChange={e => setF(p => ({ ...p, summary: setLangText(p.summary, e.target.value) }))} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label={t('f_level')}>
              <Select value={f.level} onChange={e => setF(p => ({ ...p, level: e.target.value }))} options={(['beginner', 'intermediate', 'advanced'] as const).map(v => ({ value: v, label: t(`level_${v}`) }))} />
            </Field>
            <Field label={t('f_audience')}>
              <Select value={f.audience} onChange={e => setF(p => ({ ...p, audience: e.target.value }))} options={[{ value: 'all', label: t('audience_all') }, { value: 'resellers', label: t('audience_resellers') }]} />
            </Field>
            <Field label={t('f_pass')}>
              <Input type="number" dir="ltr" min={1} max={100} value={f.pass_pct} onChange={e => setF(p => ({ ...p, pass_pct: Math.min(100, Math.max(1, parseInt(e.target.value) || 1)) }))} />
            </Field>
            <Field label={t('f_order')}>
              <Input type="number" dir="ltr" min={0} value={f.sort_order} onChange={e => setF(p => ({ ...p, sort_order: Math.max(0, parseInt(e.target.value) || 0) }))} />
            </Field>
          </div>
          <div className="flex flex-col gap-3">
            <Field label={t('f_cover')} hint={t('f_cover_hint')}>
              <Input dir="ltr" type="url" inputMode="url" placeholder="https://" value={f.cover_url} onChange={e => setF(p => ({ ...p, cover_url: e.target.value }))} />
            </Field>
            <div className="rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3"><Switch checked={f.is_published} onChange={v => setF(p => ({ ...p, is_published: v }))} label={t('f_published')} description={t('f_published_desc')} /></div>
            <div className="rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3"><Switch checked={f.is_certification} onChange={v => setF(p => ({ ...p, is_certification: v }))} label={t('f_certification')} description={t('f_certification_desc')} /></div>
          </div>
        </div>
      </Card>

      <Card padding="none">
        <SectionHeader title={t('lessons')} subtitle={t('lessons_desc')} icon={BookOpenIcon} tone="violet"
          action={<Button size="sm" variant="secondary" icon={PlusIcon} onClick={() => { const l = newLesson(); setF(p => ({ ...p, lessons: [...p.lessons, l] })); setOpenLesson(l.key) }}>{t('add_lesson')}</Button>} />
        {f.lessons.length === 0 ? <p className="px-6 py-6 text-sm text-muted">{t('no_lessons')}</p> : (
          <ol className="divide-y divide-line-soft">
            {f.lessons.map((l, i) => {
              const open = openLesson === l.key
              return (
                <li key={l.key}>
                  <div className="flex items-center gap-2 px-4 py-3 sm:px-6">
                    <button type="button" onClick={() => setOpenLesson(open ? null : l.key)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-start">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-bold text-ink">{i + 1}</span>
                      <span className="min-w-0 flex-1">
                        <span dir="auto" className="block truncate font-medium text-ink">{l.title[lang] || l.title.en || t('untitled')}</span>
                        <span className="block text-xs text-muted">{t('lesson_n', { n: i + 1 })} · {t('f_duration')}: {fmtNumber(l.duration_min)}{l.video_url ? ' · ▶' : ''}</span>
                      </span>
                      <ChevronDownIcon className={cn('h-4 w-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden="true" />
                    </button>
                    <Button size="icon-sm" variant="ghost" icon={ArrowUpIcon} aria-label={t('move_up')} disabled={i === 0} onClick={() => setF(p => ({ ...p, lessons: move(p.lessons, i, -1) }))} />
                    <Button size="icon-sm" variant="ghost" icon={ArrowDownIcon} aria-label={t('move_down')} disabled={i === f.lessons.length - 1} onClick={() => setF(p => ({ ...p, lessons: move(p.lessons, i, 1) }))} />
                    <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove')} onClick={() => setF(p => ({ ...p, lessons: p.lessons.filter(x => x.key !== l.key) }))} />
                  </div>
                  {open && (
                    <div className="grid gap-4 bg-surface-2/50 px-4 pb-5 pt-1 sm:px-6 lg:grid-cols-[minmax(0,1fr)_280px]">
                      <div className="flex flex-col gap-4">
                        <Field label={`${t('f_lesson_title')} · ${translate(common, uiLang, `lang_${lang}`)}`} required={lang === 'en'}>
                          <Input dir={dir} lang={lang} maxLength={200} value={l.title[lang] || ''} placeholder={lang !== 'en' ? l.title.en || '' : ''} onChange={e => updLesson(l.key, { title: setLangText(l.title, e.target.value) })} />
                        </Field>
                        <Field label={`${t('f_body')} · ${translate(common, uiLang, `lang_${lang}`)}`} hint={t('f_body_hint')}>
                          <Textarea dir={dir} lang={lang} rows={10} maxLength={20000} value={l.body[lang] || ''} placeholder={lang !== 'en' ? l.body.en || '' : ''} onChange={e => updLesson(l.key, { body: setLangText(l.body, e.target.value) })} />
                        </Field>
                      </div>
                      <div className="flex flex-col gap-4">
                        <Field label={t('f_video')} hint={t('f_video_hint')}><Input dir="ltr" type="url" placeholder="https://" value={l.video_url} onChange={e => updLesson(l.key, { video_url: e.target.value })} /></Field>
                        <Field label={t('f_images')} hint={t('f_images_hint')}><Textarea dir="ltr" rows={3} value={l.images} onChange={e => updLesson(l.key, { images: e.target.value })} /></Field>
                        <Field label={t('f_duration')}><Input type="number" dir="ltr" min={0} max={600} value={l.duration_min} onChange={e => updLesson(l.key, { duration_min: Math.min(600, Math.max(0, parseInt(e.target.value) || 0)) })} /></Field>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </Card>

      <Card padding="none">
        <SectionHeader title={t('quiz')} subtitle={t('quiz_desc')} icon={ClipboardDocumentCheckIcon} tone="success"
          action={<Button size="sm" variant="secondary" icon={PlusIcon} onClick={() => { const q = newQuestion(); setF(p => ({ ...p, questions: [...p.questions, q] })); setOpenQuestion(q.key) }}>{t('add_question')}</Button>} />
        {f.questions.length === 0 ? <p className="px-6 py-6 text-sm text-muted">{t('no_questions')}</p> : (
          <ol className="divide-y divide-line-soft">
            {f.questions.map((q, i) => {
              const open = openQuestion === q.key
              return (
                <li key={q.key}>
                  <div className="flex items-center gap-2 px-4 py-3 sm:px-6">
                    <button type="button" onClick={() => setOpenQuestion(open ? null : q.key)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 text-start">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success-bg text-xs font-bold text-success">{i + 1}</span>
                      <span dir="auto" className="min-w-0 flex-1 truncate font-medium text-ink">{q.prompt[lang] || q.prompt.en || t('question_n', { n: i + 1 })}</span>
                      <Badge size="sm" className="hidden sm:inline-flex" tone={q.correct.length ? 'neutral' : 'warning'}>{q.options.length} · ✓{q.correct.length}</Badge>
                      <ChevronDownIcon className={cn('h-4 w-4 shrink-0 text-muted transition-transform', open && 'rotate-180')} aria-hidden="true" />
                    </button>
                    <Button size="icon-sm" variant="ghost" icon={ArrowUpIcon} aria-label={t('move_up')} disabled={i === 0} onClick={() => setF(p => ({ ...p, questions: move(p.questions, i, -1) }))} />
                    <Button size="icon-sm" variant="ghost" icon={ArrowDownIcon} aria-label={t('move_down')} disabled={i === f.questions.length - 1} onClick={() => setF(p => ({ ...p, questions: move(p.questions, i, 1) }))} />
                    <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove')} onClick={() => setF(p => ({ ...p, questions: p.questions.filter(x => x.key !== q.key) }))} />
                  </div>
                  {open && (
                    <div className="flex flex-col gap-4 bg-surface-2/50 px-4 pb-5 pt-1 sm:px-6">
                      <Field label={`${t('f_prompt')} · ${translate(common, uiLang, `lang_${lang}`)}`} required={lang === 'en'}>
                        <Input dir={dir} lang={lang} maxLength={500} value={q.prompt[lang] || ''} placeholder={lang !== 'en' ? q.prompt.en || '' : ''} onChange={e => updQuestion(q.key, { prompt: setLangText(q.prompt, e.target.value) })} />
                      </Field>
                      <fieldset className="flex flex-col gap-2">
                        <legend className="mb-1 text-sm font-medium text-ink">{t('f_options')}</legend>
                        {q.options.map((o, j) => (
                          <div key={o.id} className="flex items-center gap-2">
                            <Checkbox checked={q.correct.includes(o.id)} aria-label={`${t('correct')} — ${t('f_option', { n: j + 1 })}`}
                              onChange={e => updQuestion(q.key, { correct: e.target.checked ? [...q.correct, o.id] : q.correct.filter(x => x !== o.id) })} />
                            <Input className="flex-1" dir={dir} lang={lang} maxLength={300} aria-label={t('f_option', { n: j + 1 })} value={o.text[lang] || ''} placeholder={lang !== 'en' ? o.text.en || t('f_option', { n: j + 1 }) : t('f_option', { n: j + 1 })}
                              onChange={e => updQuestion(q.key, { options: q.options.map(x => (x.id === o.id ? { ...x, text: setLangText(x.text, e.target.value) } : x)) })} />
                            <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove')} disabled={q.options.length <= 2}
                              onClick={() => updQuestion(q.key, { options: q.options.filter(x => x.id !== o.id), correct: q.correct.filter(x => x !== o.id) })} />
                          </div>
                        ))}
                        <p className="text-xs text-muted">☑ = {t('correct')}</p>
                        {q.options.length < 8 && <Button size="sm" variant="ghost" icon={PlusIcon} className="self-start" onClick={() => updQuestion(q.key, { options: [...q.options, { id: nextOptionId(q.options), text: {} }] })}>{t('add_option')}</Button>}
                      </fieldset>
                      <Field label={`${t('f_explanation')} · ${translate(common, uiLang, `lang_${lang}`)}`}>
                        <Textarea dir={dir} lang={lang} rows={2} maxLength={1000} value={q.explanation[lang] || ''} placeholder={lang !== 'en' ? q.explanation.en || '' : ''} onChange={e => updQuestion(q.key, { explanation: setLangText(q.explanation, e.target.value) })} />
                      </Field>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </Card>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface/95 px-4 py-3 shadow-card backdrop-blur">
        <div className="flex items-center gap-2">
          {courseId && <Button variant="danger-soft" icon={TrashIcon} onClick={() => setConfirmDelete(true)}>{t('delete')}</Button>}
          {dirty && <span className="text-sm text-warning">{t('unsaved')}</span>}
        </div>
        <Button loading={save.isLoading} disabled={!dirty || !f.title.en} onClick={() => save.mutate(f)}>{courseId ? t('save') : t('create')}</Button>
      </div>

      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={() => del.mutateAsync().then(() => setConfirmDelete(false))}
        title={t('delete_title')} description={t('delete_desc')} confirmLabel={t('delete')} destructive loading={del.isLoading} />
    </div>
  )
}
