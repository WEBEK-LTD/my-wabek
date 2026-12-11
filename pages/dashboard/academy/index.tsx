import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AcademicCapIcon, ArrowDownTrayIcon, BookOpenIcon, CheckBadgeIcon, CheckCircleIcon, ClipboardDocumentIcon, ClockIcon,
  PlayCircleIcon, RocketLaunchIcon, ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import { CheckCircleIcon as CheckSolid } from '@heroicons/react/20/solid'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Skeleton, StatCard, cn } from '@/components/ui'
import { PgLoadState, SectionHeader, copyText, pgError } from '@/components/platform-growth/shared'
import { academyCodes, textDir, textIn, type Catalog, type CatalogCourse, type PublicCertificate } from '@/components/platform-growth/academy/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/academy'

export default function AcademyPage() {
  const { t, lang, fmtNumber } = useT(messages)
  const { data, isLoading, error, refetch } = useQuery<Catalog>('academy-catalog', () => axios.get('/api/platform-growth/academy').then(r => r.data))
  const courses = data?.courses || []
  const completed = courses.filter(c => c.progress_pct >= 100).length
  const inProgress = courses.filter(c => c.started && c.progress_pct < 100).length
  const minutes = courses.reduce((s, c) => s + c.duration_min, 0)
  const showCert = !!data && (data.certificate || data.certification.is_reseller || data.certification.required.length > 0)

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
        {error ? <PgLoadState error={error} feature="allow_academy" onRetry={() => refetch()} codes={academyCodes(lang)} /> : (
          <>
            <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
              <StatCard loading={isLoading} icon={BookOpenIcon} label={t('stat_courses')} value={fmtNumber(courses.length)} />
              <StatCard loading={isLoading} icon={CheckBadgeIcon} label={t('stat_completed')} value={fmtNumber(completed)} />
              <StatCard loading={isLoading} icon={PlayCircleIcon} label={t('stat_in_progress')} value={fmtNumber(inProgress)} />
              <StatCard loading={isLoading} icon={ClockIcon} label={t('stat_minutes')} value={fmtNumber(minutes)} />
            </div>
            <div className={cn('grid items-start gap-6', showCert && 'xl:grid-cols-[minmax(0,1fr)_360px]')}>
              {isLoading ? (
                <div className="grid gap-4 md:grid-cols-2">{[0, 1].map(i => <Skeleton key={i} className="h-72 w-full rounded-panel" />)}</div>
              ) : courses.length === 0 ? (
                <Card><EmptyState icon={AcademicCapIcon} title={t('empty_title')} description={t('empty_desc')} /></Card>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">{courses.map(c => <CourseCard key={c.id} c={c} />)}</div>
              )}
              {showCert && data && <CertificationCard data={data} />}
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

function CourseCard({ c }: { c: CatalogCourse }) {
  const { t, lang } = useT(messages)
  const done = c.progress_pct >= 100
  const cta = done ? t('review') : c.started ? t('continue') : t('start')
  const title = textIn(c.title, lang)
  return (
    <Card padding="none" className="group flex flex-col overflow-hidden">
      <div className="relative h-32 overflow-hidden bg-brand-gradient">
        {c.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={c.cover_url} alt="" className="absolute inset-0 h-full w-full object-cover" loading="lazy" />
        ) : (
          <>
            <div aria-hidden="true" className="absolute -end-6 -top-10 h-40 w-40 rounded-full bg-white/15" />
            <div aria-hidden="true" className="absolute -bottom-12 start-10 h-32 w-32 rounded-full bg-white/10" />
            <AcademicCapIcon aria-hidden="true" className="absolute bottom-4 start-5 h-12 w-12 text-[#04282C]/80" />
          </>
        )}
        <div className="absolute end-3 top-3 flex flex-wrap justify-end gap-1.5">
          {c.is_certification && <Badge tone="violet" icon={ShieldCheckIcon} className="shadow-sm">{t('certification')}</Badge>}
          {c.audience === 'resellers' && <Badge tone="neutral" className="shadow-sm">{t('resellers_only')}</Badge>}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Badge tone="brand" size="sm">{t(`level_${c.level}`)}</Badge>
          <span className="inline-flex items-center gap-1"><BookOpenIcon className="h-3.5 w-3.5" aria-hidden="true" />{c.lessons === 1 ? t('lesson_1') : t('lessons_n', { n: c.lessons })}</span>
          <span className="inline-flex items-center gap-1"><ClockIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('minutes_n', { n: c.duration_min })}</span>
        </div>
        <div className="min-w-0">
          <h2 dir={textDir(c.title, lang)} className="text-[17px] font-semibold leading-snug text-ink">{title}</h2>
          <p dir={textDir(c.summary, lang)} className="mt-1.5 line-clamp-3 text-sm leading-relaxed text-muted">{textIn(c.summary, lang)}</p>
        </div>
        <div className="mt-auto flex flex-col gap-3 pt-1">
          <ProgressBar value={c.progress_pct} size="sm" tone={done ? 'success' : 'gradient'} label={done ? t('course_done') : t('progress', { n: c.progress_pct })} aria-label={t('progress', { n: c.progress_pct })} />
          <div className="flex items-center justify-between gap-3">
            {c.passed_at ? <Badge tone="success" icon={CheckCircleIcon}>{t('passed')} · {c.best_score_pct}%</Badge>
              : c.best_score_pct > 0 ? <span className="text-xs text-muted">{t('best_score', { n: c.best_score_pct })}</span> : <span />}
            <Button size="sm" variant={done ? 'secondary' : 'primary'} href={`/dashboard/academy/${c.slug}`} aria-label={`${cta}: ${title}`}>{cta}</Button>
          </div>
        </div>
      </div>
    </Card>
  )
}

function CertificationCard({ data }: { data: Catalog }) {
  const { t, lang } = useT(messages)
  const qc = useQueryClient()
  const cert = data.certification
  const done = cert.required.filter(r => r.passed).length
  const claim = useMutation(() => axios.post('/api/platform-growth/academy/certificate').then(r => r.data as { certificate: PublicCertificate }), {
    onSuccess: () => { toast.success(t('cert_claimed')); qc.invalidateQueries('academy-catalog') },
    onError: (e: unknown) => void toast.error(pgError(e, academyCodes(lang))),
  })

  if (data.certificate) return <CertificateCard cert={data.certificate} />

  return (
    <Card padding="none">
      <SectionHeader title={t('cert_title')} subtitle={t('cert_desc')} icon={ShieldCheckIcon} tone="violet" />
      <div className="flex flex-col gap-4 p-5">
        {!cert.is_reseller ? (
          <p className="rounded-xl bg-surface-2 p-3 text-sm text-body">{t('cert_not_reseller')}</p>
        ) : cert.required.length === 0 ? (
          <p className="rounded-xl bg-surface-2 p-3 text-sm text-body">{t('cert_no_courses')}</p>
        ) : (
          <>
            <ProgressBar value={done} max={cert.required.length} size="sm" tone="gradient" label={t('cert_path')} valueText={t('cert_path_progress', { done, total: cert.required.length })} showValue />
            <ul className="flex flex-col gap-2">
              {cert.required.map(r => (
                <li key={r.id}>
                  <Link href={`/dashboard/academy/${r.slug}`} className="flex items-center gap-3 rounded-xl border border-line-soft px-3 py-2.5 text-sm transition-colors hover:border-line hover:bg-surface-2">
                    {r.passed ? <CheckSolid className="h-5 w-5 shrink-0 text-success" aria-hidden="true" /> : <span aria-hidden="true" className="h-5 w-5 shrink-0 rounded-full border-2 border-line" />}
                    <span dir={textDir(r.title, lang)} className={cn('min-w-0 flex-1 truncate', r.passed ? 'text-muted' : 'font-medium text-ink')}>{textIn(r.title, lang)}</span>
                    <span className="sr-only">{r.passed ? t('passed') : ''}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {cert.eligible && <Button icon={CheckBadgeIcon} loading={claim.isLoading} onClick={() => claim.mutate()}>{t('cert_claim')}</Button>}
          </>
        )}
      </div>
    </Card>
  )
}

function CertificateCard({ cert }: { cert: PublicCertificate }) {
  const { t, lang, fmtDate } = useT(messages)
  const download = useMutation(async () => {
    const r = await axios.get('/api/platform-growth/academy/certificate', { params: { lang }, responseType: 'blob' })
    const url = URL.createObjectURL(r.data as Blob)
    const a = document.createElement('a')
    a.href = url; a.download = `wabek-certificate-${cert.serial}.pdf`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, { onError: () => void toast.error(t('cert_download_failed')) })
  return (
    <Card variant="deep" padding="none" className="relative overflow-hidden">
      <div aria-hidden="true" className="absolute -end-16 -top-16 h-48 w-48 rounded-full bg-brand-gradient opacity-25 blur-2xl" />
      <div className="relative flex flex-col gap-5 p-6">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><RocketLaunchIcon className="h-6 w-6" aria-hidden="true" /></span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#8FD9DD]">{t('cert_title')}</p>
            <p className="text-xl font-bold text-[#EAF7F5]">{t('cert_issued')}</p>
          </div>
        </div>
        <div>
          <p className="text-lg font-semibold text-[#EAF7F5]">{cert.holder_name}</p>
          {cert.company && <p className="text-sm text-[#A9CFCF]">{cert.company}</p>}
          <p className="mt-1 text-sm text-[#A9CFCF]">{t('cert_issued_on', { date: fmtDate(cert.issued_at) })}</p>
        </div>
        <div className="rounded-xl border border-[rgba(234,247,245,0.14)] bg-[rgba(234,247,245,0.06)] px-4 py-3">
          <p className="text-xs text-[#A9CFCF]">{t('cert_serial')}</p>
          <p dir="ltr" className="font-mono text-base font-semibold tracking-wide text-[#EAF7F5]">{cert.serial}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="on-deep" icon={ArrowDownTrayIcon} loading={download.isLoading} onClick={() => download.mutate()}>{t('cert_download')}</Button>
          <Button variant="on-deep-ghost" icon={ClipboardDocumentIcon} onClick={() => copyText(cert.verify_url, t('link_copied'))}>{t('copy_link')}</Button>
        </div>
      </div>
    </Card>
  )
}
