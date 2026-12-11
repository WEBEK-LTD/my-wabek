import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, BeakerIcon, BuildingOffice2Icon, ChartBarIcon, CodeBracketIcon, Cog6ToothIcon, DocumentDuplicateIcon,
  ArrowUpTrayIcon, DocumentTextIcon, GlobeAltIcon, MapIcon, PaperAirplaneIcon, PhotoIcon, ShieldCheckIcon, TagIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { CheckCircleIcon, XCircleIcon } from '@heroicons/react/20/solid'
import { Badge, Button, Field, Input, Select, Switch, Textarea, cn } from '@/components/ui'
import { useAdminT, useApiError } from '../../i18n'
import { CopyButton, JsonViewer, Notice } from '../../shared'
import { PUBLIC_PAGES, SCHEMA_TEMPLATES } from '../data'
import type { SeoState } from '../useSeoAdmin'
import { CharCount, LangPills, ListRow, SeoCard, SerpPreview, usePageLabel } from '../ui'
import {
  BROKEN_OG_IMAGES, DEFAULT_OG_IMAGE, SEO_LANGS, analyticsId, defaultRobotsTxt, langUrl, normalizeSeoConfig, parseCustomHead, verificationToken,
  type PageOverride, type SeoLang,
} from '@/lib/seo/config'
import { SITE_DEFAULTS } from '@/lib/seo/site-defaults'
import { PAGE_META } from '@/lib/seo/page-meta'
import { buildPageHead } from '@/lib/seo/head'
import messages from '@/locales/admin/seo/onpage'

const SaveBar = ({ s, label, onSave }: { s: SeoState; label: string; onSave?: () => void }) => (
  <div className="flex justify-end"><Button loading={s.saving} disabled={!s.formLoaded} onClick={() => (onSave ? onSave() : s.save())}>{label}</Button></div>
)
const str = (s: SeoState, k: string) => String((s.form as Record<string, unknown>)[k] ?? '')
const i18nOf = (s: SeoState) => (s.form.i18n || {}) as Record<string, { title?: string; description?: string }>
/** The public-site config the current (unsaved) form would produce. */
const previewConfig = (s: SeoState) => ({ ...normalizeSeoConfig({ seo: s.form, webmaster: s.webmaster, pages: s.pages }, s.siteUrl), pageDefaults: PAGE_META })

/* ── Meta tags (global defaults per language) ── */
export function MetaTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const [lang, setLang] = useState<SeoLang>('ar')
  const set = (k: string, v: string) => s.setForm(f => ({ ...f, [k]: v }))
  const i18n = i18nOf(s)
  const cur = i18n[lang] || {}
  const setLangField = (k: 'title' | 'description', v: string) =>
    s.setForm(f => ({ ...f, i18n: { ...(f.i18n || {}), [lang]: { ...((f.i18n || {})[lang] || {}), [k]: v } } }))
  const custom = parseCustomHead(str(s, 'custom_head'))
  const rawTags = (str(s, 'custom_head').match(/<[a-z]/gi) || []).length
  const title = cur.title || SITE_DEFAULTS[lang].title
  const description = cur.description || SITE_DEFAULTS[lang].description
  const setTemplate = (v: string) => s.setForm(f => ({ ...f, i18n: { ...(f.i18n || {}), [lang]: { ...((f.i18n || {})[lang] || {}), template: v } } }))
  const tplLang = String((cur as { template?: string }).template || '')
  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <div className="space-y-5 xl:col-span-3">
        <SeoCard icon={TagIcon} title={t('defaultsPerLanguage')} subtitle={t('defaultsPerLanguageHint')}>
          <LangPills value={lang} onChange={setLang} langs={SEO_LANGS} label={t('language')} filled={l => !!(i18n[l]?.title || i18n[l]?.description)} />
          <Field label={t('defaultTitle')} hint={t('codeDefaultHint')} labelAction={<CharCount n={(cur.title || '').length} max={60} />}>
            <Input dir="auto" lang={lang} value={cur.title || ''} onChange={e => setLangField('title', e.target.value)} placeholder={SITE_DEFAULTS[lang].title} />
          </Field>
          <Field label={t('metaDescription')} hint={t('googleSnippetText150')} labelAction={<CharCount n={(cur.description || '').length} max={160} />}>
            <Textarea rows={3} dir="auto" lang={lang} value={cur.description || ''} onChange={e => setLangField('description', e.target.value)} placeholder={SITE_DEFAULTS[lang].description} />
          </Field>
          <Field label={t('titleTemplateLang')} hint={t('titleTemplateLangHint')} error={tplLang && !tplLang.includes('%page%') ? t('templateNeedsPage') : undefined}>
            <Input dir="ltr" value={tplLang} onChange={e => setTemplate(e.target.value)} placeholder={str(s, 'title_template') || '%page% | %site%'} />
          </Field>
          <SaveBar s={s} label={t('save')} />
        </SeoCard>
        <SeoCard icon={Cog6ToothIcon} title={t('globalMetaTags')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('siteName')} hint={t('siteNameHint')}>
              <Input value={str(s, 'site_name')} onChange={e => set('site_name', e.target.value)} placeholder="WABEK" />
            </Field>
            <Field label={t('titleTemplate')} hint={t('innerPagesUsePage')} error={str(s, 'title_template') && !str(s, 'title_template').includes('%page%') ? t('templateNeedsPage') : undefined}>
              <Input dir="ltr" value={str(s, 'title_template')} onChange={e => set('title_template', e.target.value)} placeholder="%page% | %site%" />
            </Field>
          </div>
          <Field label={t('fallbackTitle')} hint={t('fallbackTitleHint')} labelAction={<CharCount n={str(s, 'site_title').length} max={60} />}>
            <Input value={str(s, 'site_title')} onChange={e => set('site_title', e.target.value)} placeholder={t('siteTitlePlaceholder')} />
          </Field>
          <Field label={t('fallbackDescription')} hint={t('fallbackTitleHint')} labelAction={<CharCount n={str(s, 'site_description').length} max={160} />}>
            <Textarea rows={2} value={str(s, 'site_description')} onChange={e => set('site_description', e.target.value)} placeholder={t('describePlatform')} />
          </Field>
          <Field label={t('canonicalDomain')} hint={t('usedCanonicalLinkTags')}>
            <Input dir="ltr" value={str(s, 'canonical')} onChange={e => set('canonical', e.target.value)} placeholder="https://waabek.com" />
          </Field>
          <Field label={t('focusKeywords')} hint={t('primaryKeywordsCommaSeparated')}>
            <Textarea rows={2} value={str(s, 'focus_kw')} onChange={e => set('focus_kw', e.target.value)} placeholder={t('focusKwPlaceholder')} />
          </Field>
          <SaveBar s={s} label={t('saveMetaSettings')} />
        </SeoCard>
      </div>
      <div className="space-y-5 xl:col-span-2">
        <SeoCard title={t('googlePreview')} subtitle={t('previewFallbackOnly')}>
          <SerpPreview title={title || t('siteTitlePlaceholder')} url={langUrl(s.siteUrl, '/', lang).replace(/^https?:\/\//, '')} description={description} />
        </SeoCard>
        <SeoCard icon={CodeBracketIcon} title={t('customHeadTags')} subtitle={t('customHeadHint')}>
          <Textarea rows={6} dir="ltr" className="font-mono text-xs" value={str(s, 'custom_head')} onChange={e => set('custom_head', e.target.value)}
            placeholder={'<meta name="facebook-domain-verification" content="…" />\n<link rel="preconnect" href="https://example.com" />'} aria-label={t('customHeadTags')} />
          <p className={cn('text-xs', rawTags > custom.length ? 'text-warning' : 'text-muted')}>
            {t('customHeadApplied', { n: custom.length, total: rawTags })}
          </p>
          <SaveBar s={s} label={t('save')} />
        </SeoCard>
      </div>
    </div>
  )
}

/* ── Per-page overrides ── */
export function OverridesTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const pageLabel = usePageLabel()
  const [path, setPath] = useState('/')
  const [lang, setLang] = useState<SeoLang>('ar')
  const o: PageOverride = s.pages[path] || {}
  const update = (patch: Partial<PageOverride>) => s.setPages(prev => ({ ...prev, [path]: { ...(prev[path] || {}), ...patch } }))
  const setText = (k: 'title' | 'description', v: string) => update({ [k]: { ...(o[k] || {}), [lang]: v } })
  const config = useMemo(() => previewConfig(s), [s.form, s.webmaster, s.pages, s.siteUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  const head = buildPageHead({ config, path, urlLang: lang === 'ar' ? null : lang, lang, title: pageLabel(PUBLIC_PAGES.find(p => p.path === path) || { path, label: path }) })
  const customized = (p: string) => !!s.pages[p] && Object.keys(s.pages[p]).length > 0
  const reset = () => s.setPages(prev => { const next = { ...prev }; delete next[path]; return next })
  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <SeoCard className="xl:col-span-2" icon={DocumentDuplicateIcon} title={t('pages')} subtitle={t('perPageHint')}>
        <ul className="max-h-[640px] space-y-1 overflow-y-auto pe-1">
          {PUBLIC_PAGES.map(p => (
            <li key={p.path}>
              <button type="button" onClick={() => setPath(p.path)} aria-current={path === p.path ? 'true' : undefined}
                className={cn('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm transition-colors',
                  path === p.path ? 'bg-chip text-chip-ink' : 'text-body hover:bg-surface-2')}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{pageLabel(p)}</span>
                  <span dir="ltr" className="block truncate text-start font-mono text-2xs text-muted">{p.path}</span>
                </span>
                {s.pages[p.path]?.noindex && <Badge size="sm" tone="danger">noindex</Badge>}
                {customized(p.path) && <Badge size="sm" tone="brand">{t('customized')}</Badge>}
              </button>
            </li>
          ))}
        </ul>
      </SeoCard>
      <div className="space-y-5 xl:col-span-3">
        <SeoCard icon={TagIcon} title={pageLabel(PUBLIC_PAGES.find(p => p.path === path) || { path, label: path })} subtitle={<span dir="ltr" className="font-mono">{path}</span>}
          action={<Button size="xs" variant="secondary" href={langUrl(s.siteUrl, path, lang)} external iconEnd={ArrowTopRightOnSquareIcon}>{t('view')}</Button>}>
          <LangPills value={lang} onChange={setLang} langs={SEO_LANGS} label={t('language')} filled={l => !!(o.title?.[l] || o.description?.[l])} />
          <Field label={t('titleOverride')} hint={t('titleOverrideHint')} labelAction={<CharCount n={(o.title?.[lang] || '').length} max={60} />}>
            <Input dir="auto" lang={lang} value={o.title?.[lang] || ''} onChange={e => setText('title', e.target.value)} placeholder={t('keepPageTitle')} />
          </Field>
          <Field label={t('descriptionOverride')} labelAction={<CharCount n={(o.description?.[lang] || '').length} max={160} />}>
            <Textarea rows={3} dir="auto" lang={lang} value={o.description?.[lang] || ''} onChange={e => setText('description', e.target.value)} placeholder={t('keepPageDescription')} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('ogImageOverride')} hint="1200×630">
              <Input dir="ltr" value={o.og_image || ''} onChange={e => update({ og_image: e.target.value })} placeholder="https://…/share.png" />
            </Field>
            <Field label={t('canonicalOverride')} hint={t('canonicalOverrideHint')}>
              <Input dir="ltr" value={o.canonical || ''} onChange={e => update({ canonical: e.target.value })} placeholder={langUrl(s.siteUrl, path, null)} />
            </Field>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-xl bg-surface-2 px-3.5 py-3"><Switch checked={!!o.noindex} onChange={v => update({ noindex: v })} label={t('noindexPage')} description={t('noindexPageHint')} /></div>
            <div className="rounded-xl bg-surface-2 px-3.5 py-3"><Switch checked={!!o.exclude_sitemap} onChange={v => update({ exclude_sitemap: v })} label={t('excludeSitemap')} description={t('excludeSitemapHint')} /></div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {customized(path) && <Button variant="ghost" icon={TrashIcon} onClick={reset}>{t('resetPage')}</Button>}
            <Button loading={s.saving} disabled={!s.formLoaded} onClick={() => s.savePages()}>{t('savePageSeo')}</Button>
          </div>
        </SeoCard>
        <SeoCard title={t('googlePreview')} subtitle={t('previewWithOverrides')}>
          <SerpPreview title={o.title?.[lang] || head.title} url={head.canonical.replace(/^https?:\/\//, '')} description={o.description?.[lang] || head.description} />
        </SeoCard>
        <SeoCard icon={CodeBracketIcon} title={t('generatedHead')} subtitle={t('generatedHeadHint')}>
          <pre dir="ltr" className="max-h-72 overflow-auto rounded-xl bg-surface-2 p-3 text-start font-mono text-2xs leading-relaxed text-body">
            {[
              `<title>${o.title?.[lang] || t('pageOwnTitle')}</title>`,
              `<meta name="robots" content="${head.robots}">`,
              `<link rel="canonical" href="${head.canonical}">`,
              ...head.alternates.map(a => `<link rel="alternate" hreflang="${a.hrefLang}" href="${a.href}">`),
              ...head.meta.filter(m => !/title|description/.test(m.key)).map(m => `<meta ${m.property ? 'property' : 'name'}="${m.property || m.name}" content="${m.content}">`),
            ].join('\n')}
          </pre>
        </SeoCard>
      </div>
    </div>
  )
}

/* ── Open Graph ── */
export function OgTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const apiError = useApiError()
  const [lang, setLang] = useState<SeoLang>('ar')
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const raw = str(s, 'og_image')
  const og = BROKEN_OG_IMAGES.includes(raw) ? '' : raw
  const shown = og || DEFAULT_OG_IMAGE[lang]
  const host = s.siteUrl.replace(/^https?:\/\//, '')
  const i18n = i18nOf(s)
  const title = i18n[lang]?.title || SITE_DEFAULTS[lang].title
  const desc = i18n[lang]?.description || SITE_DEFAULTS[lang].description
  const handle = str(s, 'twitter_handle')
  const handleOk = !handle || /^@?[A-Za-z0-9_]{1,15}$/.test(handle)
  const ratioOff = !!size && (size.w < 600 || size.h < 315 || size.w / size.h < 1.6 || size.w / size.h > 2.2)
  useEffect(() => setSize(null), [shown])
  const upload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const reader = new FileReader()
    reader.onload = async ev => {
      setUploading(true)
      try {
        const { data } = await axios.post('/api/admin/upload-logo', { imageBase64: ev.target?.result, field: 'og_image' })
        s.setForm(f => ({ ...f, og_image: data.url }))
        toast.success(t('ogUploaded'))
      } catch (err) { toast.error(apiError(err, t('ogUploadFailed'))) }
      setUploading(false)
    }
    reader.readAsDataURL(file)
  }
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <SeoCard icon={PhotoIcon} title={t('openGraphSocialCards')} subtitle={t('howPagesLookWhen')}>
        <Field label={t('globalOgImageUrl')} hint={t('defaultImageAllPages')}>
          <Input dir="ltr" value={raw} onChange={e => s.setForm(f => ({ ...f, og_image: e.target.value }))} placeholder={s.siteUrl + DEFAULT_OG_IMAGE.ar} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={upload} aria-label={t('uploadOgImage')} />
          <Button size="sm" variant="secondary" icon={ArrowUpTrayIcon} loading={uploading} onClick={() => fileRef.current?.click()}>{t('uploadOgImage')}</Button>
          {raw && <Button size="sm" variant="ghost" icon={ArrowPathIcon} onClick={() => s.setForm(f => ({ ...f, og_image: '' }))}>{t('useBuiltInOg')}</Button>}
        </div>
        {!og && <Notice tone="success">{t('ogBuiltInNote')}</Notice>}
        {ratioOff && size && <Notice tone="warning">{t('ogSizeWarning', { w: size.w, h: size.h })}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('xTwitterHandle')} error={handleOk ? undefined : t('invalidHandle')}>
            <Input dir="ltr" value={handle} onChange={e => s.setForm(f => ({ ...f, twitter_handle: e.target.value }))} placeholder="@waabek" />
          </Field>
          <Field label={t('twitterCardType')}>
            <Select value={str(s, 'twitter_card') || 'summary_large_image'} onChange={e => s.setForm(f => ({ ...f, twitter_card: e.target.value }))}
              options={[{ value: 'summary_large_image', label: t('cardLarge') }, { value: 'summary', label: t('cardSmall') }]} />
          </Field>
        </div>
        <Notice tone="info">{t('ogAutoNote')}</Notice>
        <SaveBar s={s} label={t('saveOgSettings')} />
      </SeoCard>
      <SeoCard title={t('whatsappFacebookPreview')}>
        <LangPills value={lang} onChange={setLang} langs={SEO_LANGS} label={t('language')} />
        <div className="max-w-sm overflow-hidden rounded-xl border border-line bg-white" dir="ltr">
          <div className="aspect-[1200/630] bg-[#f0f2f5]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shown} alt="" width={1200} height={630} className="h-full w-full object-cover"
              onLoad={e => { const im = e.target as HTMLImageElement; setSize({ w: im.naturalWidth, h: im.naturalHeight }) }}
              onError={e => { (e.target as HTMLImageElement).style.visibility = 'hidden' }} />
          </div>
          <div className="border-t border-[#e4e6eb] p-3 text-start">
            <p className="text-2xs uppercase text-[#65676b]">{host}</p>
            <p dir="auto" className="mt-0.5 text-sm font-semibold text-[#050505]">{title}</p>
            <p dir="auto" className="mt-0.5 line-clamp-2 text-xs text-[#65676b]">{desc}</p>
          </div>
        </div>
      </SeoCard>
    </div>
  )
}

/* ── Structured data ── */
export function SchemaTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const saved = (k: string) => !!(s.form as Record<string, unknown>)['schema_' + k.toLowerCase()]
  const set = (k: string, v: string) => s.setForm(f => ({ ...f, [k]: v }))
  const sameAs = Array.isArray(s.form.org_same_as) ? (s.form.org_same_as as string[]).join('\n') : str(s, 'org_same_as')
  const auto = [
    { page: t('homepage'), schemas: ['Organization', 'WebSite', 'SoftwareApplication + Offer', 'FAQPage'] },
    { page: t('mobileAppSchema'), schemas: ['MobileApplication (iOS, Android)'] },
    { page: t('pricingPricing'), schemas: ['SoftwareApplication + Offer', 'FAQPage', 'BreadcrumbList'] },
    { page: t('blogPosts'), schemas: ['BlogPosting', 'BreadcrumbList'] },
    { page: t('docsPages'), schemas: ['TechArticle', 'BreadcrumbList'] },
    { page: t('supportSupport'), schemas: ['FAQPage', 'BreadcrumbList'] },
    { page: t('otherPages'), schemas: ['BreadcrumbList'] },
  ]
  const config = useMemo(() => previewConfig(s), [s.form, s.webmaster, s.pages, s.siteUrl]) // eslint-disable-line react-hooks/exhaustive-deps
  const homeLd = buildPageHead({ config, path: '/', urlLang: null, lang: 'ar', home: true, absoluteTitle: 'WABEK' }).jsonLd
  return (
    <div className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-5">
        <SeoCard className="xl:col-span-3" icon={BuildingOffice2Icon} title={t('organizationDetails')} subtitle={t('organizationHint')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('orgName')}><Input value={str(s, 'org_name')} onChange={e => set('org_name', e.target.value)} placeholder="WABEK" /></Field>
            <Field label={t('orgLegalName')}><Input value={str(s, 'org_legal_name')} onChange={e => set('org_legal_name', e.target.value)} placeholder="WEBEK LTD" /></Field>
            <Field label={t('orgLogo')}><Input dir="ltr" value={str(s, 'org_logo')} onChange={e => set('org_logo', e.target.value)} placeholder="/brand/logo-mark-512.png" /></Field>
            <Field label={t('orgEmail')}><Input dir="ltr" type="email" value={str(s, 'org_email')} onChange={e => set('org_email', e.target.value)} placeholder="support@waabek.com" /></Field>
            <Field label={t('orgPhone')}><Input dir="ltr" value={str(s, 'org_phone')} onChange={e => set('org_phone', e.target.value)} placeholder="+44 …" /></Field>
          </div>
          <Field label={t('orgSameAs')} hint={t('orgSameAsHint')}>
            <Textarea rows={3} dir="ltr" className="font-mono text-xs" value={sameAs} onChange={e => set('org_same_as', e.target.value)} placeholder={'https://x.com/waabek\nhttps://www.linkedin.com/company/…'} />
          </Field>
          <SaveBar s={s} label={t('save')} />
        </SeoCard>
        <SeoCard className="xl:col-span-2" icon={ShieldCheckIcon} title={t('automaticSchemas')} subtitle={t('automaticSchemasHint')}>
          <div className="space-y-2">
            {auto.map(r => (
              <ListRow key={r.page} end={<Badge size="sm" tone="success">{t('auto')}</Badge>}>
                <p className="text-sm text-ink">{r.page}</p>
                <div className="mt-1 flex flex-wrap gap-1">{r.schemas.map(x => <Badge key={x} size="sm" tone="neutral">{x}</Badge>)}</div>
              </ListRow>
            ))}
          </div>
        </SeoCard>
      </div>
      <div className="grid gap-5 xl:grid-cols-5">
        <SeoCard className="xl:col-span-3" icon={CodeBracketIcon} title={t('jsonLdStructuredData')} subtitle={t('customSchemaHint')}>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('schemaType')}>
            {Object.keys(SCHEMA_TEMPLATES).map(k => (
              <button key={k} type="button" role="radio" aria-checked={s.selectedSchema === k}
                onClick={() => { s.setSelectedSchema(k); s.setSchemaCode(str(s, 'schema_' + k.toLowerCase()) || SCHEMA_TEMPLATES[k]) }}
                className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                  s.selectedSchema === k ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-muted hover:text-ink')}>
                {saved(k) && <CheckCircleIcon className="h-3.5 w-3.5 text-success" aria-hidden="true" />}{k}
              </button>
            ))}
          </div>
          <Textarea rows={14} dir="ltr" className="font-mono text-xs" value={s.schemaCode} onChange={e => s.setSchemaCode(e.target.value)} aria-label="JSON-LD" />
          <div className="flex flex-wrap gap-2">
            <Button loading={s.saving} onClick={() => s.saveSchema(s.selectedSchema, s.schemaCode)}>{t('saveInjectSite')}</Button>
            {saved(s.selectedSchema) && <Button variant="danger-soft" icon={TrashIcon} onClick={() => { s.removeSchema(s.selectedSchema); s.setSchemaCode(SCHEMA_TEMPLATES[s.selectedSchema]) }}>{t('removeCustom')}</Button>}
            <CopyButton size="sm" text={s.schemaCode} label={t('copyJsonLd')} />
            <Button variant="secondary" size="sm" icon={BeakerIcon} href={'https://search.google.com/test/rich-results?url=' + encodeURIComponent(s.siteUrl + '/')} external>{t('testGoogle')}</Button>
          </div>
          <p className="text-xs text-muted">{t('afterSavingSchemaInjected')}</p>
        </SeoCard>
        <SeoCard className="xl:col-span-2" title={t('homepageJsonLdPreview')} subtitle={t('homepageJsonLdPreviewHint')}>
          <JsonViewer value={homeLd} maxHeight={420} />
        </SeoCard>
      </div>
    </div>
  )
}

/* ── Sitemap & robots ── */
export function SitemapTab({ s }: { s: SeoState }) {
  const { t, fmtDate, fmtNumber } = useAdminT(messages)
  const pageLabel = usePageLabel()
  const sitemapUrl = s.siteUrl + '/sitemap.xml'
  const included = PUBLIC_PAGES.filter(p => { const o = s.pages[p.path]; return !(o?.noindex || o?.exclude_sitemap || o?.canonical) })
  const indexOff = s.form.index_site === false
  const connected = !!s.gscStatus?.connected
  const robots = str(s, 'robots_txt')
  const robotsDefault = defaultRobotsTxt(s.siteUrl)
  const robotsWarnings = [
    /^\s*disallow:\s*\/\s*$/im.test(robots) ? t('robotsBlocksAll') : '',
    robots && !/^\s*sitemap\s*:/im.test(robots) ? t('robotsNoSitemap') : '',
    robots && !/disallow:\s*\/(dashboard|admin)/i.test(robots) ? t('robotsPrivateMissing') : '',
  ].filter(Boolean)
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <SeoCard icon={MapIcon} title={t('xmlSitemap')}
        subtitle={indexOff ? t('sitemapEmptyNoindex') : t('sitemapCount', { pages: fmtNumber(included.length), urls: fmtNumber(included.reduce((n, p) => n + (p.langs && p.langs.length ? p.langs.length : SEO_LANGS.length), 0)) })}
        action={<div className="flex gap-1.5"><Button size="xs" variant="secondary" href="/sitemap.xml" external iconEnd={ArrowTopRightOnSquareIcon}>{t('view')}</Button><CopyButton size="xs" text={sitemapUrl} label={t('copyUrl')} /></div>}>
        <ul className="max-h-[360px] space-y-1.5 overflow-y-auto pe-1">
          {PUBLIC_PAGES.map(p => {
            const inSitemap = included.includes(p)
            return (
              <li key={p.path} className={cn('flex items-center gap-3 rounded-lg bg-surface-2 px-3 py-2 text-xs', !inSitemap && 'opacity-60')}>
                {inSitemap ? <CheckCircleIcon className="h-4 w-4 shrink-0 text-success" aria-label={t('included')} /> : <XCircleIcon className="h-4 w-4 shrink-0 text-muted" aria-label={t('excluded')} />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{pageLabel(p)}</span>
                  <span dir="ltr" className="block truncate text-start font-mono text-2xs text-muted">{p.path}</span>
                </span>
                {p.lastmod && <span className="text-2xs text-muted">{fmtDate(p.lastmod)}</span>}
                <span className="tabular text-brand-ink" dir="ltr">{p.priority}</span>
              </li>
            )
          })}
        </ul>
        <p className="text-xs text-muted">{t('sitemapIncludes')}</p>
        {connected ? (
          <div className="space-y-2 rounded-xl border border-line-soft p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink">Google Search Console</p>
              <Button size="sm" icon={PaperAirplaneIcon} loading={s.gscSubmitting} onClick={s.submitSitemap}>{t('submitToGoogle')}</Button>
            </div>
            {(s.gscSitemaps || []).length === 0 ? <p className="text-xs text-muted">{t('noSitemapsSubmitted')}</p> : (
              <ul className="space-y-1">
                {(s.gscSitemaps || []).map(m => (
                  <li key={m.path} dir="ltr" className="flex flex-wrap items-center gap-2 text-2xs">
                    <span className="min-w-0 flex-1 truncate font-mono text-body">{m.path}</span>
                    <Badge size="sm" tone={m.errors ? 'danger' : m.warnings ? 'warning' : 'success'}>{m.isPending ? t('pending') : `${fmtNumber(m.submitted)} URLs`}</Badge>
                    {m.lastDownloaded && <span className="text-muted">{fmtDate(m.lastDownloaded)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <Notice tone="success" title={t('submitGoogleSearchConsole')}>
            <ol className="mt-1 list-decimal space-y-0.5 ps-4 text-xs">
              <li><button type="button" className="underline" onClick={() => s.setTab('gsc')}>{t('connectSearchConsoleHere')}</button></li>
              <li>{t('sitemapsAddSitemapSitemap')}</li>
            </ol>
          </Notice>
        )}
      </SeoCard>
      <SeoCard icon={DocumentTextIcon} title="robots.txt" subtitle={t('robotsHint')} action={<Button size="xs" variant="secondary" href="/robots.txt" external iconEnd={ArrowTopRightOnSquareIcon}>{t('viewLive')}</Button>}>
        <Textarea rows={13} dir="ltr" className="font-mono text-xs" value={robots} placeholder={robotsDefault} onChange={e => s.setForm(f => ({ ...f, robots_txt: e.target.value }))} aria-label="robots.txt" />
        {robotsWarnings.map(w => <p key={w} className="text-xs text-warning">{w}</p>)}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" icon={ArrowPathIcon} onClick={() => s.setForm(f => ({ ...f, robots_txt: '' }))}>{t('useDefault')}</Button>
          <Button loading={s.saving} disabled={!s.formLoaded} onClick={() => s.save()}>{t('saveRobotsTxt')}</Button>
        </div>
      </SeoCard>
    </div>
  )
}

/** Live check of a public URL from the browser (status + content type). */
function useLiveCheck(url: string) {
  const [state, setState] = useState<{ ok: boolean; status: number; type: string } | null>(null)
  const run = () => {
    setState(null)
    fetch(url, { cache: 'no-store' })
      .then(r => setState({ ok: r.ok, status: r.status, type: r.headers.get('content-type') || '' }))
      .catch(() => setState({ ok: false, status: 0, type: '' }))
  }
  useEffect(run, [url]) // eslint-disable-line react-hooks/exhaustive-deps
  return { state, run }
}

/* ── Technical ── */
export function TechnicalTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const f = s.form as Record<string, unknown>
  const robots = useLiveCheck('/robots.txt')
  const sitemap = useLiveCheck('/sitemap.xml')
  const host = s.siteUrl.replace(/^https?:\/\//, '')
  const switches = [
    { key: 'index_site', label: t('indexSite'), desc: t('allowGoogleIndexPublic'), def: true },
    { key: 'redirect_www', label: t('redirectWwwNonWww'), desc: t('redirectWwwHint', { host }), def: true },
    { key: 'force_https', label: t('forceHttps'), desc: t('redirectAllHttpTraffic'), def: true },
  ]
  const checks = [
    { label: 'robots.txt', st: robots.state, run: robots.run, href: '/robots.txt' },
    { label: 'sitemap.xml', st: sitemap.state, run: sitemap.run, href: '/sitemap.xml' },
  ]
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <SeoCard icon={Cog6ToothIcon} title={t('technicalSettings')}>
        <div className="space-y-2">
          {switches.map(x => (
            <div key={x.key} className="rounded-xl bg-surface-2 px-3.5 py-3">
              <Switch checked={f[x.key] === undefined ? x.def : !!f[x.key]} onChange={v => s.setForm(p => ({ ...p, [x.key]: v }))} label={x.label} description={x.desc} />
            </div>
          ))}
        </div>
        {f.index_site === false && <Notice tone="danger">{t('indexOffWarning')}</Notice>}
        <SaveBar s={s} label={t('saveTechnicalSettings')} />
      </SeoCard>
      <SeoCard icon={GlobeAltIcon} title={t('liveChecks')} subtitle={t('liveChecksHint')}>
        <ul className="space-y-2">
          {checks.map(c => (
            <li key={c.label}>
              <ListRow end={<div className="flex items-center gap-1.5">
                {c.st ? <Badge size="sm" tone={c.st.ok ? 'success' : 'danger'}><span dir="ltr">{c.st.status || t('offline')}</span></Badge> : <Badge size="sm" tone="neutral">…</Badge>}
                <Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} aria-label={t('recheck')} onClick={c.run} />
                <Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} aria-label={t('view')} href={c.href} external />
              </div>}>
                <p dir="ltr" className="text-start font-mono text-sm text-ink">/{c.label}</p>
                {c.st?.type && <p dir="ltr" className="text-start font-mono text-2xs text-muted">{c.st.type}</p>}
              </ListRow>
            </li>
          ))}
          <li>
            <ListRow end={<Badge size="sm" tone="success">{t('active')}</Badge>}>
              <p className="text-sm text-ink">{t('hreflangUrls')}</p>
              <p dir="ltr" className="text-start font-mono text-2xs text-muted">{langUrl(s.siteUrl, '/pricing', 'fr')}</p>
            </ListRow>
          </li>
        </ul>
        <Notice tone="info">{t('hreflangExplain')}</Notice>
      </SeoCard>
    </div>
  )
}

/* ── Analytics & verification ── */
export function AnalyticsTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  type Kind = Parameters<typeof analyticsId>[0]
  const fields: { label: string; key: string; kind: Kind; ph: string; desc: string; link: string; linkLabel: string }[] = [
    { label: t('ga4MeasurementId'), key: 'ga_id', kind: 'ga4', ph: 'G-XXXXXXXXXX', desc: t('trackVisitorsSessionsConversions'), link: 'https://analytics.google.com', linkLabel: t('createGa4Property') },
    { label: t('gtmContainerId'), key: 'gtm_id', kind: 'gtm', ph: 'GTM-XXXXXXX', desc: t('gtmHint'), link: 'https://tagmanager.google.com', linkLabel: t('openTagManager') },
    { label: t('facebookPixelId'), key: 'fb_pixel', kind: 'metaPixel', ph: '123456789012345', desc: t('trackFacebookAdConversions'), link: 'https://business.facebook.com/events_manager', linkLabel: t('createPixel') },
    { label: t('hotjarSiteId'), key: 'hotjar_id', kind: 'hotjar', ph: '1234567', desc: t('heatmapsSessionRecordings'), link: 'https://hotjar.com', linkLabel: t('getHotjarId') },
    { label: t('clarityId'), key: 'clarity_id', kind: 'clarity', ph: 'abcd1234ef', desc: t('clarityHint'), link: 'https://clarity.microsoft.com', linkLabel: t('openClarity') },
  ]
  const verify = [
    { label: 'Google Search Console', key: 'google_site_verification', link: 'https://search.google.com/search-console', meta: 'google-site-verification' },
    { label: 'Bing Webmaster Tools', key: 'bing_site_verification', link: 'https://www.bing.com/webmasters', meta: 'msvalidate.01' },
    { label: 'Yandex Webmaster', key: 'yandex_verification', link: 'https://webmaster.yandex.com', meta: 'yandex-verification' },
    { label: 'Pinterest', key: 'pinterest_verification', link: 'https://www.pinterest.com/settings/claim', meta: 'p:domain_verify' },
    { label: 'Baidu', key: 'baidu_verification', link: 'https://ziyuan.baidu.com', meta: 'baidu-site-verification' },
  ]
  // The Google token used to live in seo_settings.gsc_verify: show it until it is saved here.
  const web = (k: string) => s.webmaster[k] ?? (k === 'google_site_verification' ? str(s, 'gsc_verify') : '')
  const invalid = fields.filter(f => str(s, f.key) && !analyticsId(f.kind, str(s, f.key)))
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <SeoCard icon={ChartBarIcon} title={t('analyticsTracking')} subtitle={t('analyticsPublicOnly')}>
        {fields.map(f => {
          const v = str(s, f.key)
          const ok = v ? !!analyticsId(f.kind, v) : null
          return (
            <Field key={f.key} label={f.label} hint={f.desc} error={ok === false ? t('invalidId', { example: f.ph }) : undefined}
              labelAction={<a href={f.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:text-link-hover">{f.linkLabel}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" /></a>}>
              <Input dir="ltr" className="font-mono" value={v} onChange={e => s.setForm(p => ({ ...p, [f.key]: e.target.value.trim() }))} placeholder={f.ph} invalid={ok === false} />
            </Field>
          )
        })}
        <div className="rounded-xl bg-surface-2 px-3.5 py-3">
          <Switch checked={str(s, 'consent_mode') === 'banner'} onChange={v => s.setForm(p => ({ ...p, consent_mode: v ? 'banner' : 'none' }))}
            label={t('consentBanner')} description={t('consentBannerHint')} />
        </div>
        <SaveBar s={s} label={t('saveAnalytics')} onSave={() => { if (invalid.length) { toast.error(t('invalidIdsNotSaved')); return } s.save() }} />
      </SeoCard>
      <SeoCard icon={ShieldCheckIcon} title={t('siteVerification')} subtitle={t('siteVerificationHint')}>
        {verify.map(v => {
          const value = web(v.key)
          const token = verificationToken(value)
          return (
            <Field key={v.key} label={v.label} hint={token ? <span dir="ltr" className="font-mono">{`<meta name="${v.meta}" content="${token}">`}</span> : t('pasteTokenOrTag')}
              error={value && !token ? t('invalidToken') : undefined}
              labelAction={<a href={v.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:text-link-hover">{t('open')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" /></a>}>
              <Input dir="ltr" className="font-mono text-xs" value={value} onChange={e => s.setWebmaster(w => ({ ...w, [v.key]: e.target.value }))} placeholder='content="…"' />
            </Field>
          )
        })}
        <div className="flex justify-end"><Button loading={s.saving} disabled={!s.formLoaded} onClick={() => s.saveWebmaster()}>{t('saveVerification')}</Button></div>
      </SeoCard>
    </div>
  )
}
