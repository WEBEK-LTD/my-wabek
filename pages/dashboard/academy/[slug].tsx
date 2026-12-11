import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AcademicCapIcon, ArrowLeftIcon, ArrowRightIcon, BookOpenIcon, CheckCircleIcon, ClipboardDocumentCheckIcon, ClockIcon,
  LockClosedIcon, ShieldCheckIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import { CheckCircleIcon as CheckSolid } from '@heroicons/react/20/solid'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Skeleton, cn } from '@/components/ui'
import { PgLoadState, errStatus, pgError } from '@/components/platform-growth/shared'
import { RichText } from '@/components/platform-growth/academy/RichText'
import { academyCodes, textDir, textIn, type LangText, type PublicCertificate } from '@/components/platform-growth/academy/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/academy'

interface Lesson { id: string; title: LangText; body: LangText; video_embed: string | null; image_urls: string[]; duration_min: number }
interface Question { id: string; prompt: LangText; options: { id: string; text: LangText }[]; multiple: boolean }
interface Detail {
  course: { id: string; slug: string; title: LangText; summary: LangText; level: 'beginner' | 'intermediate' | 'advanced'; audience: string; is_certification: boolean; pass_pct: number }
  lessons: Lesson[]
  quiz: Question[]
  progress: { completed_lessons: string[]; best_score_pct: number; attempts: number; passed_at: string | null; progress_pct: number }
}
interface QuizResult {
  score_pct: number; passed: boolean; pass_pct: number; correct_count: number; total: number
  questions: { id: string; correct: boolean; explanation: LangText }[]
  certificate: PublicCertificate | null
}

const QUIZ = 'quiz'

export default function AcademyCoursePage() {
  const router = useRouter()
  const slug = String(router.query.slug || '')
  const { t, lang } = useT(messages)
  const qc = useQueryClient()
  const key = ['academy-course', slug]
  const { data, isLoading, error, refetch } = useQuery<Detail>(key, () => axios.get(`/api/platform-growth/academy/courses/${encodeURIComponent(slug)}`).then(r => r.data), { enabled: !!slug, retry: (n, e) => errStatus(e) !== 404 && n < 2 })
  const [active, setActive] = useState<string | null>(null)

  // Open the first lesson not completed yet (or the quiz when every lesson is done).
  useEffect(() => {
    if (!data || active) return
    const next = data.lessons.find(l => !data.progress.completed_lessons.includes(l.id))
    setActive(next?.id || (data.quiz.length ? QUIZ : data.lessons[0]?.id || null))
  }, [data, active])

  const done = useMemo(() => new Set(data?.progress.completed_lessons || []), [data])
  const allDone = !!data && data.lessons.every(l => done.has(l.id))

  const toggle = useMutation((p: { lessonId: string; done: boolean }) => axios.post(`/api/platform-growth/academy/courses/${encodeURIComponent(slug)}/lessons/${p.lessonId}`, { done: p.done }).then(r => r.data as { completed_lessons: string[] }), {
    onSuccess: r => {
      qc.setQueryData<Detail | undefined>(key, d => d && { ...d, progress: { ...d.progress, completed_lessons: r.completed_lessons } })
      qc.invalidateQueries('academy-catalog')
    },
    onError: (e: unknown) => void toast.error(pgError(e, academyCodes(lang))),
  })

  const select = (id: string) => {
    setActive(id)
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  if (error && errStatus(error) === 404) {
    return (
      <DashboardLayout title={t('not_found')}>
        <Card><EmptyState icon={AcademicCapIcon} title={t('not_found')} description={t('not_found_desc')} action={<Button variant="secondary" href="/dashboard/academy">{t('back')}</Button>} /></Card>
      </DashboardLayout>
    )
  }

  const title = data ? textIn(data.course.title, lang) : ''
  const idx = data ? data.lessons.findIndex(l => l.id === active) : -1
  const lesson = idx >= 0 ? data!.lessons[idx] : null
  const completedCount = data ? data.lessons.filter(l => done.has(l.id)).length : 0
  const pct = data ? Math.round((data.lessons.length ? completedCount / data.lessons.length : 1) * (data.quiz.length ? 80 : 100) + (data.quiz.length && data.progress.passed_at ? 20 : 0)) : 0

  return (
    <DashboardLayout title={title || t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader back={{ href: '/dashboard/academy', label: t('back') }} eyebrow={data?.course.is_certification ? t('certification') : t('eyebrow')}
          title={isLoading ? <Skeleton className="h-8 w-64" /> : <span dir={data ? textDir(data.course.title, lang) : undefined}>{title}</span>}
          description={data ? <span dir={textDir(data.course.summary, lang)}>{textIn(data.course.summary, lang)}</span> : undefined} />
        {error ? <PgLoadState error={error} feature="allow_academy" onRetry={() => refetch()} codes={academyCodes(lang)} /> : (
          <div className="grid items-start gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
            <aside className="order-2 flex flex-col gap-4 lg:sticky lg:top-24 lg:order-1">
              <Card padding="none">
                <div className="border-b border-line-soft p-4">
                  {data ? <ProgressBar value={pct} size="sm" tone={pct >= 100 ? 'success' : 'gradient'} label={t('progress', { n: pct })} /> : <Skeleton lines={1} />}
                </div>
                <nav aria-label={t('course_lessons')}>
                  {isLoading || !data ? <div className="p-4"><Skeleton lines={5} /></div> : (
                    <ol className="flex flex-col p-2">
                      {data.lessons.map((l, i) => {
                        const isActive = l.id === active
                        return (
                          <li key={l.id}>
                            <button type="button" onClick={() => select(l.id)} aria-current={isActive ? 'step' : undefined}
                              className={cn('flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-start text-sm transition-colors', isActive ? 'bg-chip/60 text-ink' : 'text-body hover:bg-surface-2')}>
                              {done.has(l.id)
                                ? <CheckSolid className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-label={t('marked_done')} />
                                : <span aria-hidden="true" className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold', isActive ? 'border-brand-teal text-brand-ink' : 'border-line text-muted')}>{i + 1}</span>}
                              <span className="min-w-0 flex-1">
                                <span dir={textDir(l.title, lang)} className={cn('block leading-snug', isActive && 'font-semibold')}>{textIn(l.title, lang)}</span>
                                <span className="mt-0.5 block text-xs text-muted">{t('minutes_n', { n: l.duration_min })}</span>
                              </span>
                            </button>
                          </li>
                        )
                      })}
                      {data.quiz.length > 0 && (
                        <li className="mt-1 border-t border-line-soft pt-1">
                          <button type="button" onClick={() => select(QUIZ)} aria-current={active === QUIZ ? 'step' : undefined}
                            className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start text-sm transition-colors', active === QUIZ ? 'bg-chip/60 text-ink' : 'text-body hover:bg-surface-2')}>
                            {data.progress.passed_at ? <CheckSolid className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
                              : allDone ? <ClipboardDocumentCheckIcon className="h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
                                : <LockClosedIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />}
                            <span className={cn('flex-1', active === QUIZ && 'font-semibold')}>{t('quiz')}</span>
                            {data.progress.passed_at && <Badge tone="success" size="sm">{data.progress.best_score_pct}%</Badge>}
                          </button>
                        </li>
                      )}
                    </ol>
                  )}
                </nav>
              </Card>
            </aside>

            <div className="order-1 min-w-0 lg:order-2">
              {isLoading || !data ? <Card><Skeleton className="mb-4 aspect-video w-full" /><Skeleton lines={6} /></Card>
                : active === QUIZ ? <QuizPanel data={data} locked={!allDone} slug={slug} onBack={() => data.lessons.length && select(data.lessons[data.lessons.length - 1].id)} />
                : lesson ? (
                  <Card padding="none" as="article">
                    <div className="flex flex-col gap-1 border-b border-line-soft px-5 py-4 sm:px-7">
                      <p className="flex items-center gap-2 text-xs font-medium text-muted">
                        <BookOpenIcon className="h-4 w-4" aria-hidden="true" />{t('lesson_of', { n: idx + 1, total: data.lessons.length })}
                        <span aria-hidden="true">·</span><ClockIcon className="h-4 w-4" aria-hidden="true" />{t('minutes_n', { n: lesson.duration_min })}
                      </p>
                      <h2 dir={textDir(lesson.title, lang)} className="text-xl font-bold leading-snug text-ink sm:text-2xl">{textIn(lesson.title, lang)}</h2>
                    </div>
                    <div className="flex flex-col gap-6 px-5 py-6 sm:px-7">
                      {lesson.video_embed && (
                        <div className="relative aspect-video w-full overflow-hidden rounded-card border border-line bg-[#04282C]">
                          <iframe src={lesson.video_embed} title={`${t('video_title')}: ${textIn(lesson.title, lang)}`} loading="lazy"
                            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" allow="fullscreen; picture-in-picture; encrypted-media"
                            referrerPolicy="strict-origin-when-cross-origin" allowFullScreen className="absolute inset-0 h-full w-full" />
                        </div>
                      )}
                      <div className="max-w-[72ch]"><RichText source={textIn(lesson.body, lang)} dir={textDir(lesson.body, lang)} /></div>
                      {lesson.image_urls.length > 0 && (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {lesson.image_urls.map((src, i) => (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img key={src} src={src} alt={t('image_alt', { n: i + 1 })} loading="lazy" className="w-full rounded-card border border-line object-cover" />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col-reverse gap-3 border-t border-line-soft px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
                      <Button variant="ghost" icon={ArrowLeftIcon} className="rtl:[&_svg]:rotate-180" disabled={idx === 0} onClick={() => idx > 0 && select(data.lessons[idx - 1].id)}>{t('prev_lesson')}</Button>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        {done.has(lesson.id) ? (
                          <Button variant="secondary" icon={CheckCircleIcon} loading={toggle.isLoading} onClick={() => toggle.mutate({ lessonId: lesson.id, done: false })} aria-label={t('undo_done')} title={t('undo_done')}>{t('marked_done')}</Button>
                        ) : (
                          <Button variant="secondary" icon={CheckCircleIcon} loading={toggle.isLoading} onClick={() => toggle.mutate({ lessonId: lesson.id, done: true })}>{t('mark_done')}</Button>
                        )}
                        {idx < data.lessons.length - 1 ? (
                          <Button iconEnd={ArrowRightIcon} className="rtl:[&_svg]:rotate-180" onClick={() => {
                            if (!done.has(lesson.id)) toggle.mutate({ lessonId: lesson.id, done: true })
                            select(data.lessons[idx + 1].id)
                          }}>{t('next_lesson')}</Button>
                        ) : data.quiz.length > 0 ? (
                          <Button icon={ClipboardDocumentCheckIcon} onClick={() => {
                            if (!done.has(lesson.id)) toggle.mutate({ lessonId: lesson.id, done: true })
                            select(QUIZ)
                          }}>{t('go_quiz')}</Button>
                        ) : null}
                      </div>
                    </div>
                  </Card>
                ) : <Card><EmptyState icon={BookOpenIcon} title={t('no_quiz')} /></Card>}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}

function QuizPanel({ data, locked, slug, onBack }: { data: Detail; locked: boolean; slug: string; onBack: () => void }) {
  const { t, lang } = useT(messages)
  const qc = useQueryClient()
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  const [result, setResult] = useState<QuizResult | null>(null)
  const submit = useMutation(() => axios.post(`/api/platform-growth/academy/courses/${encodeURIComponent(slug)}/quiz`, { answers }).then(r => r.data as QuizResult), {
    onSuccess: r => {
      setResult(r)
      qc.invalidateQueries(['academy-course', slug]); qc.invalidateQueries('academy-catalog')
      if (r.certificate) toast.success(t('cert_claimed'))
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' })
    },
    onError: (e: unknown) => void toast.error(pgError(e, academyCodes(lang))),
  })
  const complete = data.quiz.every(q => (answers[q.id] || []).length > 0)
  const pick = (q: Question, id: string) => setAnswers(a => {
    const cur = a[q.id] || []
    if (!q.multiple) return { ...a, [q.id]: [id] }
    return { ...a, [q.id]: cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id] }
  })
  const verdict = (qid: string) => result?.questions.find(x => x.id === qid)

  if (locked) {
    return (
      <Card><EmptyState icon={LockClosedIcon} title={t('quiz')} description={t('quiz_locked')} action={<Button variant="secondary" onClick={onBack}>{t('course_lessons')}</Button>} /></Card>
    )
  }
  return (
    <div className="flex flex-col gap-4">
      {result ? (
        <Card variant={result.passed ? 'default' : 'muted'} className={cn('relative overflow-hidden', result.passed && 'border-success/30')}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <span className={cn('flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-2xl font-bold tabular', result.passed ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning')}>{result.score_pct}%</span>
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold text-ink">{result.passed ? t('result_pass', { n: result.score_pct }) : t('result_fail', { n: result.score_pct, pct: result.pass_pct })}</p>
              <p className="text-sm text-muted">{t('result_detail', { c: result.correct_count, t: result.total })}</p>
              {result.certificate && <p className="mt-1 flex items-center gap-1.5 text-sm font-medium text-violet"><ShieldCheckIcon className="h-4 w-4" aria-hidden="true" />{t('cert_claimed')}</p>}
            </div>
            <div className="flex gap-2">
              {result.certificate && <Button variant="secondary" href="/dashboard/academy">{t('back')}</Button>}
              <Button variant={result.passed ? 'secondary' : 'primary'} onClick={() => { setResult(null); setAnswers({}) }}>{t('retry')}</Button>
            </div>
          </div>
        </Card>
      ) : (
        <Card>
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><ClipboardDocumentCheckIcon className="h-5 w-5" aria-hidden="true" /></span>
            <div>
              <h2 className="text-lg font-semibold text-ink">{t('quiz')}</h2>
              <p className="text-sm text-muted">{t('quiz_desc', { n: data.quiz.length, pct: data.course.pass_pct })}</p>
              {data.progress.passed_at && <Badge tone="success" icon={CheckCircleIcon} className="mt-2">{t('passed')} · {t('best_score', { n: data.progress.best_score_pct })}</Badge>}
            </div>
          </div>
        </Card>
      )}

      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (complete && !result) submit.mutate() }}>
        {data.quiz.map((q, i) => {
          const v = verdict(q.id)
          const picked = answers[q.id] || []
          return (
            <Card key={q.id} as="section" className={cn(v && (v.correct ? 'border-success/40' : 'border-danger/40'))}>
              <fieldset disabled={!!result} className="flex flex-col gap-3">
                <legend className="mb-3 flex w-full items-start gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-bold text-ink">{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span dir={textDir(q.prompt, lang)} className="block font-semibold leading-snug text-ink">{textIn(q.prompt, lang)}</span>
                    <span className="mt-0.5 block text-xs text-muted">{q.multiple ? t('quiz_multi') : t('quiz_single')}</span>
                  </span>
                  {v && <Badge tone={v.correct ? 'success' : 'danger'} icon={v.correct ? CheckCircleIcon : XCircleIcon}>{v.correct ? t('correct') : t('incorrect')}</Badge>}
                </legend>
                {q.options.map(o => {
                  const on = picked.includes(o.id)
                  return (
                    <label key={o.id} className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors', on ? 'border-brand-teal bg-chip/40' : 'border-line hover:border-line-strong', result && 'cursor-default')}>
                      <input type={q.multiple ? 'checkbox' : 'radio'} name={`q-${q.id}`} checked={on} onChange={() => pick(q, o.id)} className="mt-0.5 h-4 w-4 accent-[#12B5BE]" />
                      <span dir={textDir(o.text, lang)} className="text-body">{textIn(o.text, lang)}</span>
                    </label>
                  )
                })}
                {v && textIn(v.explanation, lang) && <p dir={textDir(v.explanation, lang)} className="rounded-xl bg-surface-2 p-3 text-sm leading-relaxed text-body">{textIn(v.explanation, lang)}</p>}
              </fieldset>
            </Card>
          )
        })}
        {!result && (
          <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:justify-end">
            {!complete && <p className="text-sm text-muted">{t('answer_all')}</p>}
            <Button type="submit" icon={ClipboardDocumentCheckIcon} loading={submit.isLoading} disabled={!complete}>{t('submit')}</Button>
          </div>
        )}
      </form>
    </div>
  )
}
