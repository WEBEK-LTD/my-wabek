import { ArrowUpTrayIcon, BookOpenIcon, BriefcaseIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card } from '@/components/ui'
import { Section } from '@/components/marketing/MarketingPage'
import { ForwardArrowIcon } from '@/components/campaigns/icons'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/public'
import { CATEGORIES, CATEGORY_FEATURE, CATEGORY_MIN_PLAN, PROVIDERS } from '@/lib/integrations/registry'
import { ProviderTile } from './ProviderTile'

type Key = keyof typeof messages.en

/**
 * Public /integrations page: the CRM connectors (stores, carriers, accounting, CRM) and contact import.
 * `planText(column)`: the live plans that include a plan column (pages/integrations.tsx); without it
 * the chip falls back to the lowest plan in the registry. Each provider links to its guide section.
 */
export function PublicConnectorsSection({ planText }: { planText?: (column: string) => string | null } = {}) {
  const { t } = useT(messages)
  return (
    <Section eyebrow={t('eyebrow')} title={t('title')} subtitle={t('subtitle')} className="pt-0">
      <ul className="grid gap-5 lg:grid-cols-2">
        {CATEGORIES.map(cat => (
          <li key={cat} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-6 shadow-card sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl font-semibold text-ink">{t(`cat_${cat}` as Key)}</h3>
              <span className="rounded-full bg-chip px-2.5 py-0.5 text-xs font-semibold text-chip-ink">{planText?.(CATEGORY_FEATURE[cat]) || t(CATEGORY_MIN_PLAN[cat] === 'business' ? 'plan_business' : 'plan_pro')}</span>
            </div>
            <p className="text-[15px] leading-[1.85] text-body">{t(`cat_${cat}_desc` as Key)}</p>
            <ul className="mt-auto flex flex-wrap gap-2.5 border-t border-line-soft pt-5">
              {PROVIDERS.filter(p => p.category === cat).map(p => (
                <li key={p.id} dir="ltr">
                  <a href={p.docs} className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pe-3 ps-1.5 text-sm font-medium text-ink transition-colors hover:border-brand-ink/40 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-ink">
                    <ProviderTile provider={p} size="sm" className="!h-7 !w-7 !rounded-lg !p-1" />
                    {p.name}
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <div className="mt-5 flex flex-col gap-4 rounded-card border border-line bg-surface-2 p-6 sm:flex-row sm:items-center">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-chip text-chip-ink"><ArrowUpTrayIcon className="h-6 w-6" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-ink">{t('import_title')}</h3>
          <p className="text-sm text-body">{t('import_desc')}</p>
        </div>
        <Button variant="secondary" size="sm" icon={BookOpenIcon} href="/docs/integrations/connectors">{t('guide')}</Button>
      </div>
    </Section>
  )
}

/** Dashboard → Integrations hub: a card pointing to CRM → Connectors. */
export function HubConnectorsCard() {
  const { t } = useT(messages)
  const featured = PROVIDERS.filter(p => ['salla', 'zid', 'shopify', 'aramex', 'daftra', 'odoo'].includes(p.id))
  return (
    <Card className="flex flex-col gap-4 lg:flex-row lg:items-center">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-violet-bg text-violet shadow-card"><BriefcaseIcon className="h-6 w-6" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1">
        <h3 className="flex flex-wrap items-center gap-2 font-semibold text-ink">{t('hub_title')}<Badge size="sm" tone="brand">CRM</Badge></h3>
        <p className="text-sm text-muted">{t('hub_sub')}</p>
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-hidden="true">
          {featured.map(p => <li key={p.id}><ProviderTile provider={p} size="sm" className="!h-8 !w-8 !rounded-lg !p-1.5" /></li>)}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="dark" href="/dashboard/crm/connectors" iconEnd={ForwardArrowIcon}>{t('hub_open')}</Button>
        <Button size="sm" variant="secondary" href="/dashboard/crm/import">{t('hub_import')}</Button>
      </div>
    </Card>
  )
}
