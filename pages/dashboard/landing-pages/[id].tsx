// CRM → Landing pages → editor (#115): blocks, design, link & SEO, analytics, with a live phone preview.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, ChartBarIcon, CheckIcon, ChevronLeftIcon, ClipboardDocumentIcon, CursorArrowRaysIcon, DevicePhoneMobileIcon, EyeIcon,
  GlobeAltIcon, PaintBrushIcon, PlusIcon, RocketLaunchIcon, Squares2X2Icon, TrashIcon, UserPlusIcon, EyeSlashIcon, ArrowTrendingUpIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { AreaChart, Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, Select, Skeleton, Spinner, StatCard, Switch, Tabs, Textarea, buttonClasses, cn } from '@/components/ui'
import { GateFor, useJourneyError } from '@/components/journeys/Gate'
import { BlockEditor, type Sources } from '@/components/journeys/landing/BlockEditor'
import { BLOCK_ICON } from '@/components/journeys/landing/blockMeta'
import { WaitingLeads } from '@/components/journeys/landing/WaitingLeads'
import { PageView, type ViewPage } from '@/components/journeys/landing/PageView'
import { useT } from '@/lib/i18n-local'
import { draftSaver } from '@/lib/journeys/draft-saver'
import { BLOCK_TYPES, DEFAULT_SEO, DEFAULT_THEME, SLUG_RE, linkProblems, nameLabel, ownSeoTitle, pageLink, samePage, sanitizeBlocks, sanitizeTheme, type Block, type BlockType, type PageSeo, type PageTheme } from '@/lib/journeys/landing-blocks'
import messages from '@/locales/dashboard/journeys/landing'
import common from '@/locales/dashboard/journeys/common'

interface PageRow {
  id: string; kind: 'landing' | 'bio'; slug: string; title: string; status: 'draft' | 'published' | 'unpublished'; language: string
  theme: PageTheme; seo: PageSeo; blocks: Block[]; published_at: string | null; updated_at: string; views: number; clicks: number; leads: number
  published_blocks: Block[] | null; published_theme: PageTheme | null; published_seo: PageSeo | null
  published_title: string | null; published_kind: PageRow['kind'] | null; published_language: string | null
}
type Draft = Pick<PageRow, 'title' | 'blocks' | 'theme' | 'seo' | 'language' | 'kind'>
/** An SEO title that only repeats the page's name is none: it follows a new name. */
const loadedPage = (p: PageRow): PageRow => ({ ...p, seo: { ...DEFAULT_SEO, ...p.seo, title: ownSeoTitle(p.seo, p.title) } })
const draftOf = (p: PageRow): Draft => ({ title: p.title, blocks: p.blocks, theme: p.theme, seo: p.seo, language: p.language, kind: p.kind })
interface Analytics { days: number; totals: { views: number; clicks: number; leads: number }; conversion: number; series: Array<{ day: string; views: number; clicks: number; leads: number }>; top_blocks: Array<{ key: string; n: number }>; sources: Array<{ source: string; n: number }> }
const SWATCHES = ['#12B5BE', '#25D366', '#0F766E', '#2563EB', '#7C3AED', '#DB2777', '#EA580C', '#CA8A04', '#111827']
const NEW_BLOCK: Record<BlockType, (lang: string) => Record<string, unknown>> = {
  profile: () => ({ name: '', bio: '', avatar_url: '' }), hero: () => ({ title: '', subtitle: '', image_url: '', cta_label: '', cta_target: 'whatsapp', cta_url: '' }),
  text: () => ({ heading: '', body: '' }), image: () => ({ image_url: '', alt: '', link: '' }), products: () => ({ title: '', product_ids: [], button: 'whatsapp' }),
  booking: () => ({ title: '', label: '' }), whatsapp: () => ({ label: '', message: '', number: '' }), testimonials: () => ({ title: '', review_ids: [] }),
  links: () => ({ items: [] }), social: () => ({ items: [] }),
  form: lang => ({ title: '', fields: [{ key: 'name', label: nameLabel(lang), type: 'text', required: true }, { key: 'phone', label: 'WhatsApp', type: 'tel', required: true }], submit_label: '', success_message: '', consent_text: '', tag: 'landing-lead', create_deal: false, pipeline_id: '', stage_id: '' }),
}

export default function LandingEditorPage() {
  const { t, fmtNumber, fmtDate, dir } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useJourneyError()
  const router = useRouter()
  const qc = useQueryClient()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const canEdit = usePermissions().can('journeys', 'edit')
  const q = useQuery<{ page: PageRow }>(['landing-page', id], () => axios.get(`/api/landing-pages/${id}`).then(r => r.data), { enabled: !!id, retry: false, refetchOnWindowFocus: false })
  const src = useQuery<{ sources: Sources; base_url: string }>('landing-sources', () => axios.get('/api/landing-pages', { params: { sources: 1 } }).then(r => r.data), { retry: false, staleTime: 60_000 })
  const [draft, setDraft] = useState<PageRow | null>(null)
  const [tab, setTab] = useState<'content' | 'design' | 'seo' | 'analytics'>('content')
  const [openBlock, setOpenBlock] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [days, setDays] = useState(30)
  const [slugInput, setSlugInput] = useState('')
  const loaded = useRef(false)
  // A notice about waiting leads opens the tab that shows them.
  useEffect(() => { if (router.query.tab === 'analytics') setTab('analytics') }, [router.query.tab])
  useEffect(() => {
    if (q.data && !loaded.current) { loaded.current = true; const p = loadedPage(q.data.page); pageRef.current = p; draftSave.reset(draftOf(p)); setDraft(p); setSlugInput(q.data.page.slug); setOpenBlock(q.data.page.blocks[0]?.id || null) }
  }, [q.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const readOnly = !canEdit

  // What visitors would get; saved 1.2 s after the last change, before publishing and when leaving.
  const pageRef = useRef<PageRow | null>(null)
  const [, redraw] = useState(0)
  const send = useRef<(d: Draft | null) => Promise<void>>(async () => {})
  send.current = async d => {
    if (!d) return
    try {
      const { title, ...rest } = d
      const { page } = (await axios.put<{ page: PageRow }>(`/api/landing-pages/${id}`, { ...rest, ...(title.trim() ? { title } : {}) })).data
      qc.setQueryData(['landing-page', id], { page }); qc.invalidateQueries('landing-pages')
    } catch (e) { toast.error(errText(e, t('save_failed'))); throw e }
  }
  const saver = useRef<ReturnType<typeof draftSaver<Draft | null>>>()
  if (!saver.current) saver.current = draftSaver<Draft | null>(null, d => send.current(d))
  const draftSave = saver.current
  /** Everything up to now. False: it could not be saved. */
  const saveNow = useCallback(async () => {
    const done = draftSave.flush()
    redraw(n => n + 1)
    const ok = await done
    redraw(n => n + 1)
    return ok
  }, [draftSave])
  const saveLink = useMutation((slug: string) => axios.put(`/api/landing-pages/${id}`, { slug }).then(r => r.data as { page: PageRow }), {
    onSuccess: d => {
      if (pageRef.current) { pageRef.current = { ...pageRef.current, slug: d.page.slug }; setDraft(pageRef.current) }
      qc.setQueryData<{ page: PageRow } | undefined>(['landing-page', id], old => old && { page: { ...old.page, slug: d.page.slug } })
      qc.invalidateQueries('landing-pages'); toast.success(t('slug_saved'))
    },
    onError: (e: unknown) => { toast.error(errText(e, t('save_failed'))) },
  })
  const publish = useMutation((action: 'publish' | 'unpublish') => axios.post(`/api/landing-pages/${id}`, { action }).then(r => r.data as { page: PageRow }), {
    onSuccess: (d, a) => { qc.setQueryData(['landing-page', id], d); if (pageRef.current) { const { title: _t, kind: _k, language: _l, theme: _th, seo: _s, blocks: _b, ...rest } = d.page; pageRef.current = { ...pageRef.current, ...rest }; setDraft(pageRef.current) } qc.invalidateQueries('landing-pages'); toast.success(a === 'publish' ? t('published_ok') : t('unpublished_ok')) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const remove = useMutation(() => axios.delete(`/api/landing-pages/${id}`), {
    onSuccess: () => {
      if (pageRef.current) draftSave.reset(draftOf(pageRef.current))
      qc.invalidateQueries('landing-pages'); toast.success(t('deleted_ok')); router.replace('/dashboard/landing-pages')
    },
    onError: (e: unknown) => { setDeleting(false); toast.error(errText(e)) },
  })
  const analytics = useQuery<Analytics>(['landing-analytics', id, days], () => axios.get(`/api/landing-pages/${id}/analytics`, { params: { days } }).then(r => r.data), { enabled: tab === 'analytics' && !!id, retry: false })

  useEffect(() => {
    if (!draftSave.dirty) return
    const h = window.setTimeout(saveNow, 1200)
    return () => window.clearTimeout(h)
  }, [draft, draftSave, saveNow])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (draftSave.dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      if (!draftSave.dirty) return
      // Left for another page: saved from here, and shown at once when somebody comes back.
      const last = pageRef.current
      if (last) qc.setQueryData(['landing-page', last.id], { page: last })
      draftSave.flush()
    }
  }, [draftSave, qc])

  const update = (patch: Partial<Draft>) => {
    if (!pageRef.current || readOnly) return
    pageRef.current = { ...pageRef.current, ...patch }
    draftSave.set(draftOf(pageRef.current))
    setDraft(pageRef.current)
  }
  const setBlocks = (blocks: Block[]) => update({ blocks })
  const sources: Sources = src.data?.sources || { fields: [], products: [], reviews: [], numbers: [], booking_path: null, pipelines: [] }
  const base = src.data?.base_url || ''
  const pathOf = (kind: string) => (draft ? `${base}/${kind === 'bio' ? 'bio' : 'p'}/${draft.slug}` : '')
  const publicUrl = draft ? pathOf(draft.status === 'published' ? q.data?.page.published_kind || draft.kind : draft.kind) : ''

  const view: ViewPage | null = useMemo(() => {
    if (!draft) return null
    const products: ViewPage['products'] = {}
    for (const p of sources.products) products[p.id] = { id: p.id, name: p.name, price: Number(p.price), currency: p.currency, image_url: p.image_url, product_url: null }
    const reviews: ViewPage['reviews'] = {}
    for (const r of sources.reviews) { const parts = String(r.name || '').trim().split(/\s+/).filter(Boolean); reviews[r.id] = { id: r.id, author: parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0] || '', rating: r.rating, text: r.feedback } }
    const def = sources.numbers.find(n => n.is_default && n.connected) || sources.numbers.find(n => n.connected) || sources.numbers[0]
    return { kind: draft.kind, title: draft.title, language: draft.language, theme: sanitizeTheme({ ...DEFAULT_THEME, ...draft.theme }), blocks: sanitizeBlocks(draft.blocks) || [], products, reviews, booking_path: sources.booking_path, wa_number: def?.phone || null }
  }, [draft, sources])

  if (!id || q.isLoading || (!draft && !q.isError)) {
    return <DashboardLayout title={t('page_title')} hideSubnav><div className="flex flex-col gap-3" aria-busy="true"><Skeleton className="h-14 w-full" /><Card><Skeleton lines={10} /></Card></div></DashboardLayout>
  }
  if (q.isError || !draft || !view) return <DashboardLayout title={t('page_title')} hideSubnav><GateFor error={q.error} feature="landing" onRetry={() => q.refetch()} /></DashboardLayout>

  const published = draft.status === 'published'
  const live = q.data?.page
  const liveDiffers = published && !!live && !samePage(
    { ...draftOf(draft), title: draft.title.trim() || live.title },
    { title: live.published_title || live.title, kind: live.published_kind || live.kind, language: live.published_language || live.language, theme: live.published_theme, seo: live.published_seo, blocks: live.published_blocks || [] })
  const dirty = draftSave.dirty, saving = draftSave.saving
  const addBlock = (type: BlockType) => {
    const b = { id: `b${Math.random().toString(36).slice(2, 9)}`, type, ...NEW_BLOCK[type](draft.language) } as Block
    setBlocks([...draft.blocks, b]); setOpenBlock(b.id)
  }
  const seoImageBad = !!draft.seo.image_url?.trim() && !pageLink(draft.seo.image_url)
  const publishNow = async () => {
    const bad = draft.blocks.find(b => Object.keys(linkProblems(b)).length)
    if (bad || seoImageBad) {
      if (bad) { setTab('content'); setOpenBlock(bad.id) } else setTab('seo')
      toast.error(t('fix_links'))
      return
    }
    if (await saveNow()) publish.mutate('publish')
  }
  const move = (i: number, d: -1 | 1) => { const arr = [...draft.blocks]; const [x] = arr.splice(i, 1); arr.splice(i + d, 0, x); setBlocks(arr) }
  const saveSlug = () => {
    const sl = slugInput.trim().toLowerCase()
    if (sl === draft.slug) return
    if (!SLUG_RE.test(sl)) { toast.error(t('slug_invalid')); return }
    saveLink.mutate(sl)
  }
  const phone = (
    <div className="mx-auto w-full max-w-[360px] overflow-hidden rounded-[30px] border-[7px] border-[#0B2B2E] bg-[#0B2B2E] shadow-card">
      <div className="flex items-center gap-1.5 bg-[#0B2B2E] px-3 pb-1.5 text-2xs text-white/70" dir="ltr"><GlobeAltIcon className="h-3 w-3" aria-hidden="true" /><span className="truncate">{publicUrl.replace(/^https?:\/\//, '')}</span></div>
      <div className="h-[640px] overflow-y-auto rounded-[22px] bg-white"><PageView page={view} mode="preview" /></div>
    </div>
  )

  return (
    <DashboardLayout title={draft.title} hideSubnav>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-2 shadow-card sm:p-2.5">
          <Button href="/dashboard/landing-pages" size="icon-sm" variant="ghost" icon={ChevronLeftIcon} aria-label={t('back_to_list')} className="rtl:rotate-180" />
          <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-0">
            <input value={draft.title} disabled={readOnly} aria-label={t('page_name')} dir="auto" maxLength={120} onChange={e => update({ title: e.target.value })}
              className="w-full truncate rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-[15px] font-semibold text-ink hover:border-line focus:border-brand-teal focus:outline-none" />
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 text-2xs text-muted">
              <Badge size="sm" dot tone={published ? 'success' : 'neutral'}>{tc(`status_${published ? 'published' : draft.status === 'unpublished' ? 'unpublished' : 'draft'}`)}</Badge>
              <a href={published ? publicUrl : undefined} target="_blank" rel="noopener noreferrer" className={cn('truncate', published && 'text-link hover:underline')} dir="ltr">{publicUrl.replace(/^https?:\/\//, '')}</a>
              <span aria-live="polite" className="inline-flex items-center gap-1">{saving ? <Spinner className="h-3 w-3" /> : !dirty && <CheckIcon className="h-3 w-3" aria-hidden="true" />}{saving ? t('saving') : dirty ? t('unsaved') : t('saved')}</span>
              {liveDiffers && <span className="text-warning">{t('live_differs')}</span>}
            </div>
          </div>
          <Button size="sm" variant="secondary" icon={DevicePhoneMobileIcon} className="ms-auto sm:ms-0 xl:hidden" onClick={() => setPreviewOpen(true)}>{t('preview')}</Button>
          {published && <Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={tc('copy')} onClick={() => { navigator.clipboard?.writeText(publicUrl); toast.success(tc('copied')) }} />}
          {published && <Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} aria-label={t('open_page')} href={publicUrl} external />}
          {canEdit && published && <Button size="sm" variant="ghost" icon={EyeSlashIcon} loading={publish.isLoading && publish.variables === 'unpublish'} onClick={() => publish.mutate('unpublish')}>{t('unpublish')}</Button>}
          {canEdit && <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete_page')} onClick={() => setDeleting(true)} />}
          {canEdit && <Button size="sm" icon={RocketLaunchIcon} loading={publish.isLoading && publish.variables === 'publish'} disabled={published && !liveDiffers}
            onClick={publishNow}>
            {published ? t('update_live') : t('publish')}</Button>}
        </div>

        <Tabs value={tab} onChange={v => setTab(v as typeof tab)} idPrefix="lp" aria-label={t('page_title')} className="overflow-x-auto"
          tabs={[{ id: 'content', label: t('tab_content'), icon: Squares2X2Icon }, { id: 'design', label: t('tab_design'), icon: PaintBrushIcon }, { id: 'seo', label: t('tab_seo'), icon: GlobeAltIcon }, { id: 'analytics', label: t('tab_analytics'), icon: ChartBarIcon }]} />

        {tab === 'analytics' ? (
          <div className="flex flex-col gap-4">
            <WaitingLeads pageId={id} canEdit={canEdit} />
            <div className="flex justify-end"><Tabs variant="segmented" size="sm" value={String(days)} onChange={v => setDays(Number(v))} idPrefix="lp-days" aria-label={t('period')} tabs={[7, 30, 90].map(d => ({ id: String(d), label: t('last_days', { n: d }) }))} /></div>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label={t('views')} value={fmtNumber(analytics.data?.totals.views ?? 0)} icon={EyeIcon} loading={analytics.isLoading} />
              <StatCard label={t('clicks')} value={fmtNumber(analytics.data?.totals.clicks ?? 0)} icon={CursorArrowRaysIcon} loading={analytics.isLoading} />
              <StatCard label={t('leads')} value={fmtNumber(analytics.data?.totals.leads ?? 0)} icon={UserPlusIcon} loading={analytics.isLoading} />
              <StatCard label={t('conversion')} value={`${fmtNumber(analytics.data?.conversion ?? 0)}%`} icon={ArrowTrendingUpIcon} loading={analytics.isLoading} />
            </div>
            {analytics.isError ? <Card><GateFor error={analytics.error} feature="landing" onRetry={() => analytics.refetch()} /></Card> : (
              <Card>
                <h2 className="mb-3 text-sm font-semibold text-ink">{t('chart_title')}</h2>
                {analytics.isLoading ? <Skeleton className="h-56 w-full" /> : !(analytics.data?.totals.views || analytics.data?.totals.leads) ? (
                  <EmptyState size="sm" icon={ChartBarIcon} title={t('no_data')} description={published ? t('no_data_desc') : t('no_data_unpublished')} />
                ) : (
                  <AreaChart height={240} showLegend ariaLabel={t('chart_title')} labels={analytics.data!.series.map(s => fmtDate(s.day))}
                    series={[{ name: t('views'), data: analytics.data!.series.map(s => s.views) }, { name: t('clicks'), data: analytics.data!.series.map(s => s.clicks) }, { name: t('leads'), data: analytics.data!.series.map(s => s.leads) }]} />
                )}
              </Card>
            )}
            {!!analytics.data && (analytics.data.sources.length > 0 || analytics.data.top_blocks.length > 0) && (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card><h2 className="mb-3 text-sm font-semibold text-ink">{t('top_sources')}</h2>
                  <ul className="space-y-2">{analytics.data.sources.map(s => <li key={s.source} className="flex justify-between text-sm"><span className="truncate text-body" dir="ltr">{s.source === 'direct' ? t('direct') : s.source}</span><span className="tabular-nums text-ink">{fmtNumber(s.n)}</span></li>)}</ul>
                </Card>
                <Card><h2 className="mb-3 text-sm font-semibold text-ink">{t('top_clicks')}</h2>
                  <ul className="space-y-2">{analytics.data.top_blocks.map(b => {
                    const [bid, target] = b.key.split(':'); const blk = draft.blocks.find(x => x.id === bid)
                    const what = !target ? '' : blk?.type === 'products' ? sources.products.find(p => p.id === target)?.name || ''
                      : blk?.type === 'links' ? ((blk.items as Array<{ id: string; label: string }>) || []).find(i => i.id === target)?.label || ''
                      : blk?.type === 'social' ? t(`net_${target}` as 'net_instagram')
                      : ['whatsapp', 'booking', 'form', 'url'].includes(target) ? t(`cta_${target}` as 'cta_whatsapp') : ''
                    return <li key={b.key} className="flex justify-between gap-3 text-sm"><span className="truncate text-body" dir="auto">{blk ? t(`block_${blk.type}`) : t('removed_block')}{what ? ` · ${what}` : ''}</span><span className="tabular-nums text-ink">{fmtNumber(b.n)}</span></li>
                  })}</ul>
                </Card>
              </div>
            )}
            <p className="text-xs text-muted">{t('source_note')}</p>
          </div>
        ) : (
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
            <div className="min-w-0">
              {tab === 'content' && (
                <div className="space-y-3">
                  {!draft.blocks.length && <EmptyState variant="card" icon={Squares2X2Icon} title={t('no_blocks')} description={t('no_blocks_desc')} />}
                  <ul className="space-y-3">
                    {draft.blocks.map((b, i) => (
                      <BlockEditor key={b.id} block={b} open={openBlock === b.id} onToggle={() => setOpenBlock(o => (o === b.id ? null : b.id))} readOnly={readOnly} sources={sources} pageId={id}
                        liveFields={((live?.published_blocks || []).find(x => x.id === b.id)?.fields as Array<{ key: string }> | undefined)?.map(f => f.key)}
                        onChange={nb => setBlocks((pageRef.current || draft).blocks.map(x => (x.id === b.id ? nb : x)))} onMove={d => move(i, d)} first={i === 0} last={i === draft.blocks.length - 1}
                        onDuplicate={() => { const copy = { ...JSON.parse(JSON.stringify(b)), id: `b${Math.random().toString(36).slice(2, 9)}` }; const arr = [...draft.blocks]; arr.splice(i + 1, 0, copy); setBlocks(arr); setOpenBlock(copy.id) }}
                        onDelete={() => setBlocks(draft.blocks.filter(x => x.id !== b.id))} />
                    ))}
                  </ul>
                  {canEdit && draft.blocks.length < 40 && (
                    <Dropdown align="start" width="w-64" label={t('add_block')} trigger={<><PlusIcon className="h-4 w-4" aria-hidden="true" />{t('add_block')}</>} triggerClassName={buttonClasses({ variant: 'secondary', size: 'md' })}
                      items={BLOCK_TYPES.filter(bt => bt !== 'profile' || draft.kind === 'bio').map(bt => ({ label: t(`block_${bt}`), icon: BLOCK_ICON[bt], hint: t(`block_${bt}_hint`), onClick: () => addBlock(bt) }))} />
                  )}
                </div>
              )}
              {tab === 'design' && (
                <Card className="space-y-5">
                  <Field label={t('accent')}>
                    <div className="flex flex-wrap items-center gap-2">
                      {SWATCHES.map(c => <button key={c} type="button" disabled={readOnly} aria-label={c} aria-pressed={draft.theme.color === c} onClick={() => update({ theme: { ...draft.theme, color: c } })}
                        className={cn('h-9 w-9 rounded-full border-2 transition', draft.theme.color === c ? 'border-ink ring-2 ring-brand-teal/30' : 'border-transparent')} style={{ background: c }} />)}
                      <Input className="w-32" dir="ltr" value={draft.theme.color} disabled={readOnly} aria-label={t('accent_hex')} maxLength={7} invalid={!/^#[0-9a-fA-F]{6}$/.test(draft.theme.color)} onChange={e => update({ theme: { ...draft.theme, color: e.target.value } })} />
                    </div>
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Field label={t('background')}><Select value={draft.theme.background} disabled={readOnly} onChange={e => update({ theme: { ...draft.theme, background: e.target.value as PageTheme['background'] } })} options={['light', 'tint', 'dark'].map(v => ({ value: v, label: t(`bg_${v}` as 'bg_light') }))} /></Field>
                    <Field label={t('corners')}><Select value={draft.theme.radius} disabled={readOnly} onChange={e => update({ theme: { ...draft.theme, radius: e.target.value as PageTheme['radius'] } })} options={['soft', 'round', 'square'].map(v => ({ value: v, label: t(`radius_${v}` as 'radius_soft') }))} /></Field>
                    <Field label={t('buttons')}><Select value={draft.theme.button} disabled={readOnly} onChange={e => update({ theme: { ...draft.theme, button: e.target.value as PageTheme['button'] } })} options={['solid', 'outline'].map(v => ({ value: v, label: t(`button_${v}` as 'button_solid') }))} /></Field>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('kind')} hint={t('kind_hint')}><Select value={draft.kind} disabled={readOnly} onChange={e => update({ kind: e.target.value as PageRow['kind'] })} options={[{ value: 'landing', label: t('kind_landing') }, { value: 'bio', label: t('kind_bio') }]} /></Field>
                    <Field label={t('page_language')} hint={t('page_language_hint')}><Select value={draft.language} disabled={readOnly} onChange={e => update({ language: e.target.value })} options={['en', 'ar', 'fr', 'tr'].map(l => ({ value: l, label: t(`lang_${l}` as 'lang_en') }))} /></Field>
                  </div>
                </Card>
              )}
              {tab === 'seo' && (
                <Card className="space-y-5">
                  <Field label={t('slug')} hint={t('slug_hint')}>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input dir="ltr" value={slugInput} disabled={readOnly} maxLength={48} onChange={e => setSlugInput(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                        startAdornment={<span className="text-xs text-muted" dir="ltr">/{draft.kind === 'bio' ? 'bio' : 'p'}/</span>} />
                      {canEdit && <Button variant="secondary" onClick={saveSlug} disabled={slugInput === draft.slug} loading={saveLink.isLoading}>{t('save_slug')}</Button>}
                    </div>
                  </Field>
                  <Field label={t('seo_title')} hint={t('chars', { n: (draft.seo.title || '').length, max: 70 })}><Input value={draft.seo.title} disabled={readOnly} dir="auto" maxLength={70} onChange={e => update({ seo: { ...DEFAULT_SEO, ...draft.seo, title: e.target.value } })} placeholder={draft.title} /></Field>
                  <Field label={t('seo_description')} hint={t('chars', { n: (draft.seo.description || '').length, max: 170 })}><Textarea value={draft.seo.description} disabled={readOnly} rows={3} dir="auto" maxLength={170} onChange={e => update({ seo: { ...DEFAULT_SEO, ...draft.seo, description: e.target.value } })} /></Field>
                  <Field label={t('seo_image')} hint={t('seo_image_hint')} error={seoImageBad ? t('link_https') : undefined}><Input value={draft.seo.image_url} disabled={readOnly} dir="ltr" placeholder="https://" onChange={e => update({ seo: { ...DEFAULT_SEO, ...draft.seo, image_url: e.target.value } })} /></Field>
                  <Switch checked={draft.seo.noindex} disabled={readOnly} onChange={v => update({ seo: { ...DEFAULT_SEO, ...draft.seo, noindex: v } })} label={t('seo_noindex')} description={t('seo_noindex_hint')} />
                  <div>
                    <p className="mb-2 text-xs font-medium text-muted">{t('search_preview')}</p>
                    <div className="rounded-xl border border-line bg-surface-2 p-4" dir={draft.language === 'ar' ? 'rtl' : 'ltr'}>
                      <p className="truncate text-xs text-success" dir="ltr">{publicUrl.replace(/^https?:\/\//, '')}</p>
                      <p className="truncate text-[17px] text-link" dir="auto">{draft.seo.title || draft.title}</p>
                      <p className="line-clamp-2 text-[13px] text-body">{draft.seo.description || t('no_description')}</p>
                    </div>
                  </div>
                </Card>
              )}
            </div>
            <aside className="hidden xl:block" aria-label={t('preview')}>
              <div className="sticky top-4">{phone}<p className="mt-2 text-center text-2xs text-muted">{t('preview_note')}</p></div>
            </aside>
          </div>
        )}
      </div>
      <ConfirmDialog destructive open={deleting} onClose={() => setDeleting(false)} onConfirm={() => remove.mutate()} loading={remove.isLoading}
        title={t('delete_title', { name: draft.title })} description={t('delete_desc')} confirmLabel={t('delete_page')} cancelLabel={tc('cancel')} />
      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} size="md" title={t('preview')}><div dir={dir}>{phone}</div></Modal>
    </DashboardLayout>
  )
}
