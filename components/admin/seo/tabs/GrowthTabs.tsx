import React, { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, ArrowUturnRightIcon, CameraIcon, ExclamationTriangleIcon, KeyIcon, LightBulbIcon, LinkIcon, MagnifyingGlassIcon, PlusIcon, SignalIcon, TrashIcon, TrophyIcon,
} from '@heroicons/react/24/outline'
import { CheckCircleIcon } from '@heroicons/react/20/solid'
import { Badge, Button, Input, Select, StatCard, Switch, Table, TBody, TD, TH, THead, TR, cn } from '@/components/ui'
import { useAdminT } from '../../i18n'
import { CopyButton, Notice } from '../../shared'
import { KEYWORD_MAP } from '@/lib/seo/keywords'
import { SEO_LANGS, type SeoLang } from '@/lib/seo/config'
import type { Competitor, Redirect, SeoState } from '../useSeoAdmin'
import { matchRedirect, normalizeRedirect, redirectIssues } from '@/lib/seo/redirects'
import { LangPills, ListRow, SeoCard, usePageLabel } from '../ui'
import messages from '@/locales/admin/seo/growth'

const rankTone = (r: number | null) => (r == null ? 'text-muted' : r <= 10 ? 'text-success' : r <= 20 ? 'text-warning' : 'text-danger')

/* ── Keywords (the site's keyword map, real GSC data when connected) ── */
export function KeywordsTab({ s }: { s: SeoState }) {
  const { t, fmtNumber } = useAdminT(messages)
  const pageLabel = usePageLabel()
  const [lang, setLang] = useState<SeoLang>('ar')
  const gsc = (kw: string) => {
    if (!s.gscData) return null
    const k = kw.toLowerCase().trim()
    return s.gscData.find((r: { query?: string }) => String(r.query).toLowerCase() === k) as { impressions?: number; position?: number } | undefined || null
  }
  const rows = Object.entries(KEYWORD_MAP).map(([path, byLang]) => ({ path, kws: byLang[lang] || [] })).filter(r => r.kws.length)
  const trackAll = () => {
    for (const r of rows) r.kws.forEach(kw => s.trackKeyword(kw, r.path, lang))
    toast.success(t('addedRankTracker'))
  }
  return (
    <SeoCard padding="none" headerClassName="px-5 pt-5 sm:px-6" icon={KeyIcon} title={t('kwMapTitle')} subtitle={t('kwMapHint')}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 sm:px-6">
        <LangPills value={lang} onChange={setLang} langs={SEO_LANGS} label={t('language')} />
        <Button size="sm" variant="secondary" icon={PlusIcon} onClick={trackAll}>{t('trackAllMap')}</Button>
      </div>
      <Table minWidth={640} dense caption={t('kwMapTitle')}>
        <THead><TR><TH>{t('page')}</TH><TH>{t('keywords')}</TH><TH align="end">{t('impressions')}</TH><TH align="end">{t('position')}</TH></TR></THead>
        <TBody>
          {rows.map(r => {
            const focus = gsc(r.kws[0])
            return (
              <TR key={r.path}>
                <TD><p className="text-sm text-ink">{pageLabel({ path: r.path, label: r.path })}</p><p dir="ltr" className="text-start font-mono text-2xs text-muted">{r.path}</p></TD>
                <TD>
                  <div className="flex flex-wrap gap-1.5" lang={lang}>
                    {r.kws.map((kw, i) => (
                      <button key={kw} type="button" onClick={() => { s.trackKeyword(kw, r.path, lang); toast.success(t('addedRankTracker')) }}
                        disabled={s.trackingKws.some(k => k.kw === kw && (k.lang || lang) === lang)}
                        className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors disabled:cursor-default',
                          i === 0 ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-body hover:text-ink')}>
                        <span dir="auto">{kw}</span>{i === 0 && <span className="text-2xs opacity-70">· {t('focus')}</span>}
                      </button>
                    ))}
                  </div>
                </TD>
                <TD align="end"><span className="tabular font-mono text-xs text-body">{focus?.impressions != null ? fmtNumber(focus.impressions) : '—'}</span></TD>
                <TD align="end"><span className={cn('tabular font-mono text-xs', rankTone(focus?.position != null ? Math.round(focus.position) : null))}>{focus?.position != null ? '#' + Math.round(focus.position) : '—'}</span></TD>
              </TR>
            )
          })}
        </TBody>
      </Table>
      <p className="px-5 pb-5 text-xs text-muted sm:px-6">{s.gscData ? t('realPositionsSearchConsole') : t('connectSearchConsoleLoad')}</p>
    </SeoCard>
  )
}

/* ── Rank tracker ── */
export function RankTab({ s }: { s: SeoState }) {
  const { t, fmtNumber } = useAdminT(messages)
  const connected = !!s.gscStatus?.connected
  const ranks = s.trackingKws.map(k => s.gscRank(k.kw))
  const known = ranks.filter((r): r is number => r != null)
  const dist = [
    { label: t('top3'), n: known.filter(r => r <= 3).length, tone: 'success' as const },
    { label: t('top10'), n: known.filter(r => r <= 10).length, tone: 'brand' as const },
    { label: t('top20'), n: known.filter(r => r <= 20).length, tone: 'warning' as const },
    { label: '20+', n: known.filter(r => r > 20).length, tone: 'danger' as const },
  ]
  const dates = Object.keys(s.rankHistory).sort().slice(-7)

  return (
    <div className="space-y-5">
      {!connected && (
        <Notice tone="warning" icon={ExclamationTriangleIcon} title={t('positionsComeGoogleSearch')}>
          <span>{t('connectSearchConsoleLoad')}</span>{' '}
          <button type="button" className="font-semibold underline" onClick={() => s.setTab('gsc')}>{t('connectGsc')}</button>
        </Notice>
      )}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        {dist.map(d => <StatCard key={d.label} label={d.label} value={s.gscData ? fmtNumber(d.n) : '—'} sub={s.gscData ? t('data', { knownCount: known.length }) : t('loadGscData')} />)}
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <SeoCard icon={SignalIcon} title={t('keywordRankTracker')} subtitle={connected ? t('realPositionsSearchConsole') : undefined}>
          <ul className="space-y-2">
            {s.trackingKws.map((k, i) => {
              const r = ranks[i]
              return (
                <li key={k.kw + (k.lang || '') + i}>
                  <ListRow end={
                    <div className="flex items-center gap-3">
                      {r ? <span className={cn('tabular text-lg font-bold', rankTone(r))} dir="ltr">#{r}</span> : <span className="text-xs text-muted">{s.gscData ? t('notRanking') : '—'}</span>}
                      <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove', { kw: k.kw })} onClick={() => s.setTrackingKws(prev => prev.filter((_, j) => j !== i))} />
                    </div>
                  }>
                    <p dir="auto" lang={k.lang} className="text-start text-sm text-ink">{k.kw}</p>
                    <p dir="ltr" className="text-start font-mono text-2xs text-muted">{k.target}{k.lang ? ` · ${k.lang}` : ''}</p>
                  </ListRow>
                </li>
              )
            })}
          </ul>
          <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (s.newKw.trim()) { s.trackKeyword(s.newKw.trim()); s.setNewKw('') } }}>
            <Input dir="ltr" wrapperClassName="flex-1" value={s.newKw} onChange={e => s.setNewKw(e.target.value)} placeholder={t('addKeywordTrack')} aria-label={t('newKeyword')} />
            <Button type="submit" icon={PlusIcon} disabled={!s.newKw.trim()}>{t('add')}</Button>
          </form>
        </SeoCard>

        <SeoCard icon={CameraIcon} title={t('rankHistory')} subtitle={t('snapshotsRealSearchConsole')}
          action={<Button size="sm" variant="secondary" icon={CameraIcon} disabled={!s.gscData} onClick={s.saveRankSnapshot}>{t('saveTodaySSnapshot')}</Button>}>
          {dates.length === 0 ? (
            <p className="rounded-xl bg-surface-2 px-4 py-8 text-center text-sm text-muted">{t('noHistoryYetLoad')}</p>
          ) : (
            <>
              <Table minWidth={420} dense caption={t('rankHistory')}>
                <THead><TR><TH>{t('keyword')}</TH>{dates.map(d => <TH key={d} align="end"><span dir="ltr">{d.slice(5)}</span></TH>)}<TH align="end">{t('trend')}</TH></TR></THead>
                <TBody>
                  {s.trackingKws.slice(0, 8).map(k => {
                    const rs = dates.map(d => s.rankHistory[d]?.[k.kw] || null)
                    const first = rs.find(r => r !== null)
                    const last = [...rs].reverse().find(r => r !== null)
                    const trend = first && last ? first - last : 0
                    return (
                      <TR key={k.kw + (k.lang || '')}>
                        <TD><span dir="auto" lang={k.lang} className="block max-w-[160px] truncate text-xs text-ink">{k.kw}</span></TD>
                        {rs.map((r, i) => <TD key={i} align="end"><span className={cn('tabular font-mono text-xs', rankTone(r))} dir="ltr">{r ? '#' + r : '—'}</span></TD>)}
                        <TD align="end"><span className={cn('tabular font-mono text-xs', trend > 0 ? 'text-success' : trend < 0 ? 'text-danger' : 'text-muted')} dir="ltr">{trend === 0 ? '—' : (trend > 0 ? '▲' : '▼') + Math.abs(trend)}</span></TD>
                      </TR>
                    )
                  })}
                </TBody>
              </Table>
              <p className="text-2xs text-muted">{t('last7SnapshotsImprovement')}</p>
            </>
          )}
        </SeoCard>
      </div>
    </div>
  )
}

/* ── Competitors (internal; every figure typed in by an admin) ── */
export function CompetitorsTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const host = s.siteUrl.replace(/^https?:\/\//, '')
  const add = () => {
    const d = s.newCompetitor.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    if (!d || s.competitors.some(c => c.domain === d)) return
    s.setCompetitors(prev => [...prev, { domain: d, name: d.split('.')[0], da: 0, traffic: 0, keywords: 0, backlinks: 0, source: '', noted: new Date().toISOString().slice(0, 10) }])
    s.setNewCompetitor('')
    toast.success(t('competitorAdded'))
  }
  const update = (i: number, patch: Partial<Competitor>) => s.setCompetitors(prev => prev.map((c, j) => (j === i ? { ...c, ...patch } : c)))
  const num = (v: string) => Math.max(0, Math.min(1e10, Math.round(Number(v) || 0)))
  return (
    <div className="space-y-5">
      <Notice tone="warning" icon={ExclamationTriangleIcon} title={t('manualFigures')}>{t('competitorManualNote')}</Notice>
      <SeoCard padding="none" headerClassName="px-5 pt-5 sm:px-6" icon={TrophyIcon} title={t('competitorAnalysis')}>
        {s.competitors.length === 0 ? <p className="px-5 text-sm text-muted sm:px-6">{t('noCompetitors')}</p> : (
          <Table minWidth={880} dense caption={t('competitors')}>
            <THead><TR><TH>{t('domain')}</TH><TH align="end">DA</TH><TH align="end">{t('trafficEst')}</TH><TH align="end">{t('keywords')}</TH><TH align="end">{t('backlinks2')}</TH><TH>{t('source')}</TH><TH>{t('noted')}</TH><TH><span className="sr-only">{t('actions')}</span></TH></TR></THead>
            <TBody>
              {s.competitors.map((c, i) => (
                <TR key={c.domain + i}>
                  <TD><p className="text-ink">{c.name}</p><p dir="ltr" className="text-start text-2xs text-muted">{c.domain}</p></TD>
                  {(['da', 'traffic', 'keywords', 'backlinks'] as const).map(k => (
                    <TD key={k} align="end"><Input size="sm" type="number" min={0} dir="ltr" className="w-24 text-end font-mono" value={c[k] ? String(c[k]) : ''} placeholder="—" onChange={e => update(i, { [k]: num(e.target.value) })} aria-label={`${c.domain} ${k}`} /></TD>
                  ))}
                  <TD><Input size="sm" className="w-36" value={c.source || ''} placeholder={t('sourcePlaceholder')} onChange={e => update(i, { source: e.target.value.slice(0, 80) })} aria-label={t('source')} /></TD>
                  <TD><Input size="sm" type="date" dir="ltr" className="w-36" value={c.noted || ''} onChange={e => update(i, { noted: e.target.value })} aria-label={t('noted')} /></TD>
                  <TD align="end"><Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove2', { domain: c.domain })} onClick={() => s.setCompetitors(prev => prev.filter((_, j) => j !== i))} /></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
        <form className="flex flex-wrap gap-2 px-5 pb-5 sm:px-6" onSubmit={e => { e.preventDefault(); add() }}>
          <Input dir="ltr" wrapperClassName="min-w-[180px] flex-1" value={s.newCompetitor} onChange={e => s.setNewCompetitor(e.target.value)} placeholder="domain.com" aria-label={t('competitorDomain')} />
          <Button type="submit" icon={PlusIcon} disabled={!s.newCompetitor.trim() || s.newCompetitor.trim() === host}>{t('addCompetitor')}</Button>
        </form>
      </SeoCard>
    </div>
  )
}

/* ── Backlinks ── */
export function BacklinksTab() {
  const { t } = useAdminT(messages)
  const groups = [
    { cat: t('directories'), items: [
      { name: 'Product Hunt', url: 'https://producthunt.com', desc: t('submitAsWhatsappAutomation') },
      { name: 'G2', url: 'https://g2.com', desc: t('companyProfileWhatsappMarketing') },
      { name: 'Capterra', url: 'https://capterra.com', desc: t('chatbotSoftwareWhatsappMarketing') },
      { name: 'AlternativeTo', url: 'https://alternativeto.net', desc: t('addAsAlternativeTwilio') },
      { name: 'BetaList', url: 'https://betalist.com', desc: t('startupLaunchCoverage') },
    ] },
    { cat: t('guestPostsPr'), items: [
      { name: 'WHMCS Marketplace Blog', url: 'https://marketplace.whmcs.com', desc: t('tutorialHowAddWhatsapp') },
      { name: 'Wix Blog', url: 'https://support.wix.com', desc: t('pitchArticleWhatsappWix') },
      { name: 'WordPress.org', url: 'https://wordpress.org', desc: t('publishPluginDetailedDocs') },
      { name: 'DEV', url: 'https://dev.to', desc: t('whatsappApiTutorialsCode') },
    ] },
    { cat: t('community'), items: [
      { name: 'Reddit r/Entrepreneur', url: 'https://reddit.com/r/Entrepreneur', desc: t('shareCaseStudies') },
      { name: 'Indie Hackers', url: 'https://indiehackers.com', desc: t('postGrowthMilestones') },
      { name: 'WHMCS Forums', url: 'https://whmcs.community', desc: t('helpUsersIncludeTool') },
    ] },
  ]
  const ideas = [
    t('freeWhatsappMessageTemplate'),
    t('whatsappBusinessRoiCalculator'),
    t('whatsappVsEmailVs'),
    t('stateWhatsappBusiness2026'),
    t('freeChatbotFlowTemplate'),
    t('whatsappApiCostCalculator'),
  ]
  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <SeoCard className="xl:col-span-3" icon={LinkIcon} title={t('backlinkStrategy')}>
        <Notice tone="info">{t('linkIdeasNote')}</Notice>
        {groups.map(g => (
          <div key={g.cat} className="space-y-2">
            <p className="eyebrow">{g.cat}</p>
            {g.items.map(it => (
              <ListRow key={it.name} end={<Button size="xs" variant="ghost" href={it.url} external iconEnd={ArrowTopRightOnSquareIcon}>{t('visit')}</Button>}>
                <p className="text-sm font-medium text-ink">{it.name}</p>
                <p className="text-xs text-muted">{it.desc}</p>
              </ListRow>
            ))}
          </div>
        ))}
      </SeoCard>
      <SeoCard className="xl:col-span-2" icon={LightBulbIcon} title={t('linkBaitContentIdeas')}>
        <ol className="space-y-2">{ideas.map((x, i) => <li key={i}><ListRow><div className="flex gap-2.5"><span className="tabular font-bold text-brand-ink">{i + 1}.</span><p className="text-sm text-ink">{x}</p></div></ListRow></li>)}</ol>
      </SeoCard>
    </div>
  )
}

/* ── Redirects (applied live by middleware.ts) ── */
export function RedirectsTab({ s }: { s: SeoState }) {
  const { t } = useAdminT(messages)
  const [test, setTest] = useState('')
  const issues = useMemo(() => {
    const { chains, loops } = redirectIssues(s.redirects)
    const seen = new Set<string>()
    const dupes = s.redirects.filter(r => { const d = seen.has(r.from); seen.add(r.from); return d }).map(r => r.from)
    return { chains, loops, dupes: Array.from(new Set(dupes)) }
  }, [s.redirects])
  const candidate = normalizeRedirect({ ...s.newRedirect, active: true })
  const invalidNew = !!(s.newRedirect.from || s.newRedirect.to) && !candidate
  const add = () => {
    if (!candidate) return
    s.setRedirects(prev => [...prev.filter(r => r.from !== candidate.from), candidate])
    s.setNewRedirect({ from: '', to: '', status: 301 })
  }
  const update = (i: number, patch: Partial<Redirect>) => s.setRedirects(prev => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const testPath = test.trim() ? (() => { try { return new URL(test.trim(), s.siteUrl) } catch { return null } })() : null
  const hit = testPath ? matchRedirect(s.redirects, testPath.pathname, testPath.search) : null
  const statusOptions = [301, 302, 307, 308].map(n => ({ value: String(n), label: String(n) }))
  return (
    <div className="grid gap-5 xl:grid-cols-5">
      <SeoCard className="xl:col-span-3" icon={ArrowUturnRightIcon} title={t('redirectManager')} subtitle={t('redirectsLiveHint')}
        action={<Button size="sm" loading={s.savingRedirects} disabled={!s.redirectsDirty || !s.formLoaded} onClick={() => s.saveRedirects()}>{t('saveRedirects')}</Button>}>
        {s.redirectsDirty && <Notice tone="warning">{t('unsavedRedirects')}</Notice>}
        <ul className="space-y-2">
          {s.redirects.map((r, i) => (
            <li key={r.from + i} dir="ltr" className={cn('flex flex-wrap items-center gap-2.5 rounded-xl bg-surface-2 px-3 py-2.5', !r.active && 'opacity-60')}>
              <Switch size="sm" checked={r.active} onChange={v => update(i, { active: v })} aria-label={t('activeRedirect', { from: r.from })} />
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-link">{r.from}</code>
              <span className="text-xs text-muted">→</span>
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-success">{r.to}</code>
              <Select size="sm" className="w-20" value={String(r.status)} onChange={e => update(i, { status: Number(e.target.value) as Redirect['status'] })} options={statusOptions} aria-label={t('type')} />
              <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete', { from: r.from })} onClick={() => s.setRedirects(prev => prev.filter((_, j) => j !== i))} />
            </li>
          ))}
          {!s.redirects.length && <li className="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-muted">{t('noRedirects')}</li>}
        </ul>
        <form className="grid gap-2 sm:grid-cols-[1fr_1fr_96px_auto]" onSubmit={e => { e.preventDefault(); add() }}>
          <Input dir="ltr" className="font-mono" value={s.newRedirect.from} onChange={e => s.setNewRedirect(r => ({ ...r, from: e.target.value }))} placeholder="/old-page" aria-label={t('from')} invalid={invalidNew} />
          <Input dir="ltr" className="font-mono" value={s.newRedirect.to} onChange={e => s.setNewRedirect(r => ({ ...r, to: e.target.value }))} placeholder="/new-page" aria-label={t('to')} invalid={invalidNew} />
          <Select value={String(s.newRedirect.status)} onChange={e => s.setNewRedirect(r => ({ ...r, status: Number(e.target.value) as Redirect['status'] }))} options={statusOptions} aria-label={t('type')} />
          <Button type="submit" icon={PlusIcon} disabled={!candidate}>{t('add')}</Button>
        </form>
        <p className={cn('text-xs', invalidNew ? 'text-danger' : 'text-muted')}>{invalidNew ? t('invalidRedirect') : t('redirectSyntaxHint')}</p>
      </SeoCard>
      <div className="space-y-5 xl:col-span-2">
        <SeoCard icon={MagnifyingGlassIcon} title={t('testUrl')} subtitle={t('testUrlHint')}>
          <Input dir="ltr" className="font-mono" value={test} onChange={e => setTest(e.target.value)} placeholder="/old/page?utm_source=x" aria-label={t('testUrl')} />
          {test.trim() && (
            hit
              ? <p dir="ltr" className="text-start font-mono text-xs text-success">{hit.status} → {hit.to}</p>
              : <p className="text-xs text-muted">{t('noRuleMatches')}</p>
          )}
        </SeoCard>
        <SeoCard icon={ExclamationTriangleIcon} title={t('redirectIssues')} subtitle={t('computedCurrentList')}>
          {[
            { k: t('chains'), items: issues.chains, fix: t('pointFirstUrlStraight') },
            { k: t('loops'), items: issues.loops, fix: t('removeOneRedirectBreak') },
            { k: t('duplicateSources'), items: issues.dupes, fix: t('keepSingleRedirectPer') },
          ].map(row => (
            <div key={row.k} className="rounded-xl bg-surface-2 p-3.5">
              <div className="flex items-center gap-2">
                {row.items.length ? <ExclamationTriangleIcon className="h-4 w-4 text-warning" aria-hidden="true" /> : <CheckCircleIcon className="h-4 w-4 text-success" aria-hidden="true" />}
                <p className="text-sm font-medium text-ink">{row.k}</p>
                <span className="ms-auto text-xs text-muted">{row.items.length ? row.items.length : t('none')}</span>
              </div>
              {row.items.length > 0 && <><ul dir="ltr" className="mt-2 space-y-0.5 text-start font-mono text-2xs text-body">{row.items.map(x => <li key={x}>{x}</li>)}</ul><p className="mt-1.5 text-xs text-warning">{row.fix}</p></>}
            </div>
          ))}
        </SeoCard>
      </div>
    </div>
  )
}
