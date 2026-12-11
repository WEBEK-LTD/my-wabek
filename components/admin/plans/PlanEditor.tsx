import React, { useEffect, useState } from 'react'
import {
  ChatBubbleLeftRightIcon, CodeBracketIcon, CpuChipIcon, GiftIcon, ChartBarIcon, BoltIcon, BriefcaseIcon,
  PaintBrushIcon, SparklesIcon, BuildingStorefrontIcon, Squares2X2Icon,
  ShoppingBagIcon, TagIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Field, Input, Modal, Switch, Textarea } from '@/components/ui'
import { useAdminT } from '../i18n'
import messages from '@/locales/admin/plan-editor'
import { GROWTH_PLAN_FIELDS } from '@/lib/growth/plan-fields'
import { AdminPlanGrowthFields } from '@/components/growth/AdminPlanFields'
import { SUPPORT_PLAN_FIELDS } from '@/lib/crm-support/plan-fields'
import { AdminPlanSupportFields } from '@/components/crm-support/AdminPlanFields'
import { NH_PLAN_FIELDS } from '@/lib/number-health/plan-fields'
import { AdminPlanNumberHealthFields } from '@/components/number-health/AdminPlanFields'
import { APPT_PLAN_FIELDS } from '@/lib/appointments/plan-fields'
import { JOURNEY_PLAN_FIELDS } from '@/lib/journeys/plan-fields'
import { AdminPlanAppointmentsFields } from '@/components/appointments/AdminPlanFields'
import { REPORT_PLAN_FIELDS } from '@/lib/reports/plan-fields'
import { AdminPlanReportsFields } from '@/components/reports/AdminPlanFields'
import { CH_PLAN_FIELDS } from '@/lib/channels/plan-fields'
import { AdminPlanChannelsFields } from '@/components/channels/AdminPlanFields'
import { ONBOARDING_PLAN_FIELDS } from '@/lib/onboarding/plan-fields'
import { AdminPlanOnboardingFields } from '@/components/onboarding/AdminPlanFields'
import { AI_PLAN_FIELDS } from '@/lib/ai-crm/plan-fields'
import { AdminPlanAiFields } from '@/components/ai-crm/AdminPlanFields'
import { GOV_PLAN_FIELDS } from '@/lib/governance/plan-fields'
import { AdminPlanGovernanceFields } from '@/components/governance/AdminPlanFields'
import { AUTO_PLAN_FIELDS } from '@/lib/crm-automation/plan-fields'
import { AdminPlanAutomationFields } from '@/components/crm-automation/AdminPlanFields'
import { IB_PLAN_FIELDS } from '@/lib/insights/plan-fields'
import { AdminPlanInsightsFields } from '@/components/insights/AdminPlanFields'
import { DELIVERY_PLAN_FIELDS } from '@/lib/delivery/plan-fields'
import { AdminPlanDeliveryFields } from '@/components/delivery/AdminPlanFields'
import { EXT_PORTAL_PLAN_FIELDS } from '@/lib/portal/plan-fields'
import { AdminPlanExtensionPortalFields } from '@/components/portal/AdminPlanFields'
import { AdminPlanJourneysFields } from '@/components/journeys/AdminPlanFields'
import { PG_PLAN_FIELDS } from '@/lib/platform-growth/plan-fields'
import { AdminPlanPlatformGrowthFields } from '@/components/platform-growth/AdminPlanFields'
import { FIELD_PLAN_FIELDS } from '@/lib/field-team/plan-fields'
import { AdminPlanFieldTeamFields } from '@/components/field-team/AdminPlanFields'
import { VV_PLAN_FIELDS } from '@/lib/voice-video/plan-fields'
import { AdminPlanVoiceVideoFields } from '@/components/voice-video/AdminPlanFields'
import { BRAND_APP_PLAN_FIELDS } from '@/lib/brand-apps/plan-fields'
import { MIGRATION_PLAN_FIELDS } from '@/lib/migration/plan-fields'
import { AdminPlanWhitelabelMigrateFields } from '@/components/whitelabel-migrate/AdminPlanFields'

export interface Plan {
  id: string
  name: string
  description?: string | null
  price_monthly: number
  price_yearly?: number | null
  max_messages_month: number
  max_contacts: number
  max_instances: number
  max_campaigns: number
  max_team_members?: number | null
  max_chatbot_flows?: number | null
  max_quick_replies?: number | null
  max_segments?: number | null
  max_links?: number | null
  max_sub_accounts?: number | null
  max_ai_replies?: number | null
  max_pipelines?: number | null
  max_open_deals?: number | null
  allow_crm?: boolean
  allow_crm_api?: boolean
  allow_crm_customers?: boolean
  allow_crm_dedupe?: boolean
  allow_lead_scoring?: boolean
  max_crm_custom_fields?: number | null
  max_crm_saved_views?: number | null
  allow_api_access?: boolean
  allow_chatbot?: boolean
  allow_automation?: boolean
  allow_analytics?: boolean
  allow_white_label?: boolean
  allow_sub_accounts?: boolean
  allow_reseller?: boolean
  allow_gift_invites?: boolean
  allow_ai?: boolean
  allow_commerce?: boolean
  allow_price_lists?: boolean
  max_products?: number | null
  max_orders_month?: number | null
  // CRM growth (migration 186)
  allow_quotes?: boolean
  allow_loyalty?: boolean
  allow_referrals?: boolean
  allow_review_requests?: boolean
  allow_auto_campaigns?: boolean
  allow_cart_recovery?: boolean
  max_quotes_month?: number | null
  max_coupons?: number | null
  max_cart_reminders?: number | null
  // CRM support & documents (migration 166)
  allow_helpdesk?: boolean
  allow_csat?: boolean
  allow_knowledge_base?: boolean
  allow_esign?: boolean
  allow_contact_files?: boolean
  allow_warranties?: boolean
  max_kb_articles?: number | null
  max_file_storage_mb?: number | null
  invite_credits?: number | null
  features?: string[] | null
  is_active?: boolean
  sort_order?: number | null
  stripe_price_id_monthly?: string | null
  stripe_price_id_yearly?: string | null
}

type Form = Omit<Plan, 'id' | 'features'> & { features: string }

export const EMPTY_PLAN: Form = {
  name: '', description: '', price_monthly: 0, price_yearly: 0, max_messages_month: 1000, max_contacts: 500, max_instances: 1,
  max_campaigns: 5, max_team_members: 1, max_chatbot_flows: 2, max_quick_replies: 10, max_segments: 5, max_links: 10, max_sub_accounts: 0,
  max_ai_replies: 0, allow_api_access: false, allow_chatbot: true, allow_automation: true, allow_analytics: true, allow_white_label: false,
  allow_sub_accounts: false, allow_reseller: false, allow_gift_invites: false, allow_ai: false, invite_credits: 0, features: '', is_active: true, sort_order: 0,
  max_pipelines: 2, max_open_deals: 250, allow_crm: true, allow_crm_api: false,
  allow_commerce: false, allow_price_lists: false, max_products: 0, max_orders_month: 0,
  allow_crm_customers: true, allow_crm_dedupe: false, allow_lead_scoring: false, max_crm_custom_fields: 10, max_crm_saved_views: 5,
}

const NUM_KEYS = ['price_monthly', 'price_yearly', 'max_messages_month', 'max_contacts', 'max_instances', 'max_campaigns', 'max_team_members',
  'max_chatbot_flows', 'max_quick_replies', 'max_segments', 'max_links', 'max_sub_accounts', 'max_ai_replies', 'invite_credits', 'sort_order', 'max_pipelines', 'max_open_deals',
  'max_products', 'max_orders_month', 'max_crm_custom_fields', 'max_crm_saved_views'] as const
const EDITABLE = ['name', 'description', ...NUM_KEYS, 'allow_api_access', 'allow_chatbot', 'allow_automation', 'allow_analytics', 'allow_white_label',
  'allow_sub_accounts', 'allow_reseller', 'allow_gift_invites', 'allow_ai', 'is_active', 'allow_crm', 'allow_crm_api',
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...REPORT_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...CH_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...ONBOARDING_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...AI_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...GOV_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...AUTO_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...IB_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...DELIVERY_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...EXT_PORTAL_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...JOURNEY_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...PG_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...FIELD_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...VV_PLAN_FIELDS] as const
  'allow_commerce', 'allow_price_lists', ...GROWTH_PLAN_FIELDS, 'allow_crm_customers', 'allow_crm_dedupe', 'allow_lead_scoring', ...SUPPORT_PLAN_FIELDS, ...NH_PLAN_FIELDS, ...APPT_PLAN_FIELDS, ...BRAND_APP_PLAN_FIELDS, ...MIGRATION_PLAN_FIELDS] as const

const toForm = (p: Plan): Form => {
  const f = { ...EMPTY_PLAN } as Record<string, unknown>
  for (const k of EDITABLE) if ((p as unknown as Record<string, unknown>)[k] !== undefined && (p as unknown as Record<string, unknown>)[k] !== null) f[k] = (p as unknown as Record<string, unknown>)[k]
  f.features = (p.features || []).join(', ')
  return f as Form
}
const splitFeatures = (s: string) => s.split(',').map(x => x.trim()).filter(Boolean)

interface Props {
  open: boolean
  plan: Plan | null          // null = create
  onClose: () => void
  /** Create: full body. Edit: only changed fields. */
  onSave: (body: Record<string, unknown>) => void
  saving: boolean
}

export function PlanEditor({ open, plan, onClose, onSave, saving }: Props) {
  const { t, tn } = useAdminT(messages)
  const [f, setF] = useState<Form>(EMPTY_PLAN)
  useEffect(() => { if (open) setF(plan ? toForm(plan) : EMPTY_PLAN) }, [open, plan])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(p => ({ ...p, [k]: v }))

  const buildBody = (): Record<string, unknown> => {
    const full: Record<string, unknown> = { ...f, features: splitFeatures(f.features) }
    if (!plan) return full
    const orig = toForm(plan) as unknown as Record<string, unknown>
    const diff: Record<string, unknown> = {}
    for (const k of EDITABLE) if (JSON.stringify(full[k]) !== JSON.stringify(orig[k])) diff[k] = full[k]
    if (JSON.stringify(full.features) !== JSON.stringify(plan.features || [])) diff.features = full.features
    return diff
  }
  const body = open ? buildBody() : {}
  const changed = Object.keys(body).length
  const canSave = !!f.name.trim() && (plan ? changed > 0 : true)

  const num = (k: typeof NUM_KEYS[number], label: string, min = -1, hint?: string) => {
    const val = f[k] as number | null | undefined
    const unlimited = min < 0 && val === -1
    return (
      <Field key={k} label={label} hint={hint}>
        <Input
          type="number" dir="ltr" min={min} value={val ?? ''}
          step={k.startsWith('price') ? 0.01 : 1}
          onChange={e => set(k, (e.target.value === '' ? 0 : k.startsWith('price') ? parseFloat(e.target.value) || 0 : parseInt(e.target.value) || 0) as never)}
          endAdornment={min < 0 ? (
            <button type="button" onClick={() => set(k, (unlimited ? 0 : -1) as never)}
              className={unlimited ? 'rounded-md bg-chip px-1.5 text-xs font-semibold text-chip-ink' : 'rounded-md px-1.5 text-xs text-muted hover:text-ink'}
              aria-pressed={unlimited} aria-label={t('unlimited')}>∞</button>
          ) : undefined}
        />
      </Field>
    )
  }

  const toggles: { k: keyof Form; label: string; desc?: string; icon: React.ElementType }[] = [
    { k: 'allow_api_access', label: t('apiAccess'), desc: t('restApiApiKeys'), icon: CodeBracketIcon },
    { k: 'allow_chatbot', label: t('chatbotBuilder'), desc: t('dragDropFlows'), icon: CpuChipIcon },
    { k: 'allow_automation', label: t('automationFlows'), icon: BoltIcon },
    { k: 'allow_analytics', label: t('analyticsDashboard'), icon: ChartBarIcon },
    { k: 'allow_ai', label: t('aiFeatures'), desc: t('aiRepliesAssistant'), icon: SparklesIcon },
    { k: 'allow_white_label', label: t('whiteLabel'), desc: t('customBrandLogoDomain'), icon: PaintBrushIcon },
    { k: 'allow_sub_accounts', label: t('subAccounts'), desc: t('isolatedClientAccounts'), icon: Squares2X2Icon },
    { k: 'allow_reseller', label: t('resellerSystem'), desc: t('sellPlatformSubscriptions'), icon: BuildingStorefrontIcon },
    { k: 'allow_gift_invites', label: t('giftInvites'), desc: t('sendGiftCodes'), icon: GiftIcon },
    { k: 'allow_crm', label: t('crmFeature'), desc: t('crmFeatureDesc'), icon: BriefcaseIcon },
    { k: 'allow_crm_api', label: t('crmApiFeature'), desc: t('crmApiFeatureDesc'), icon: BriefcaseIcon },
    { k: 'allow_commerce', label: t('commerceFeature'), desc: t('commerceFeatureDesc'), icon: ShoppingBagIcon },
    { k: 'allow_price_lists', label: t('priceListsFeature'), desc: t('priceListsFeatureDesc'), icon: TagIcon },
    { k: 'allow_crm_customers', label: t('crmCustomersFeature'), desc: t('crmCustomersFeatureDesc'), icon: BriefcaseIcon },
    { k: 'allow_crm_dedupe', label: t('crmDedupeFeature'), icon: BriefcaseIcon },
    { k: 'allow_lead_scoring', label: t('crmScoringFeature'), icon: BriefcaseIcon },
  ]

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      title={plan ? t('editAlt', { name: plan.name }) : t('newPlan')}
      description={t('n1MeansUnlimitedChanges')}
      footer={<>
        {plan && <span className="me-auto text-xs text-muted">{changed ? tn('fieldsChanged', changed, { n: changed }) : t('noChanges')}</span>}
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button loading={saving} disabled={!canSave} onClick={() => onSave(body)}>{plan ? t('saveChanges') : t('createPlan')}</Button>
      </>}
    >
      <div className="space-y-7">
        <section className="space-y-3">
          <h3 className="eyebrow">{t('basics')}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('planName')} required className="sm:col-span-2"><Input value={f.name} onChange={e => set('name', e.target.value)} placeholder="Pro" /></Field>
            {num('sort_order', t('sortOrder'), 0, t('n0First'))}
            <Field label={t('description')} className="sm:col-span-3"><Input value={f.description || ''} onChange={e => set('description', e.target.value)} /></Field>
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="eyebrow">{t('pricingUsd')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {num('price_monthly', t('monthlyPrice'), 0)}
            {num('price_yearly', t('yearlyPrice'), 0, t('optional'))}
          </div>
          {plan && (
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge tone={plan.stripe_price_id_monthly ? 'success' : 'warning'} dot>
                {plan.stripe_price_id_monthly ? t('monthlyPriceLinkedStripe') : t('notSyncedStripe')}
              </Badge>
              {plan.stripe_price_id_yearly && <Badge tone="success" dot>{t('yearlyPriceLinked')}</Badge>}
              <span className="text-muted">{t('afterPriceChangeRun')}</span>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="eyebrow">{t('limits')}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {num('max_messages_month', t('messagesMonthAlt'))}
            {num('max_contacts', t('contacts'))}
            {num('max_instances', t('whatsappNumbers'), 1)}
            {num('max_campaigns', t('campaigns'))}
            {num('max_team_members', t('teamMembers'), 1)}
            {num('max_chatbot_flows', t('chatbotFlows'))}
            {num('max_ai_replies', t('aiRepliesMonth'))}
            {num('max_quick_replies', t('quickReplies'))}
            {num('max_segments', t('segments'))}
            {num('max_links', t('trackedLinks'))}
            {num('max_sub_accounts', t('subAccounts'), 0)}
            {num('invite_credits', t('giftCreditsMonth'), 0)}
            {num('max_pipelines', t('crmPipelines'))}
            {num('max_open_deals', t('crmOpenDeals'))}
            {num('max_products', t('maxProducts'))}
            {num('max_orders_month', t('maxOrdersMonth'))}
            {num('max_crm_custom_fields', t('crmCustomFields'))}
            {num('max_crm_saved_views', t('crmSavedViews'))}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="eyebrow">{t('includedFeatures')}</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {toggles.map(t => (
              <div key={String(t.k)} className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><t.icon className="h-4 w-4" aria-hidden="true" /></span>
                <Switch className="flex-1" checked={!!f[t.k]} onChange={v => set(t.k, v as never)} label={t.label} description={t.desc} size="sm" />
              </div>
            ))}
          </div>
        </section>

        <AdminPlanGrowthFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />

        <AdminPlanSupportFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />

        <AdminPlanNumberHealthFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />

        <AdminPlanAppointmentsFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanVoiceVideoFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />

        <AdminPlanReportsFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanChannelsFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanOnboardingFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanAiFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanGovernanceFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanAutomationFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanInsightsFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanDeliveryFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanExtensionPortalFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanJourneysFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanPlatformGrowthFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />
        <AdminPlanFieldTeamFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />

        <AdminPlanWhitelabelMigrateFields value={f as unknown as Record<string, unknown>} onChange={(k, v) => set(k as keyof Form, v as never)} />

        <section className="space-y-3">
          <h3 className="eyebrow">{t('featureBullets')}</h3>
          <Field label={t('shownBillingPage')} hint={t('commaSeparated')}>
            <Textarea rows={3} value={f.features} onChange={e => set('features', e.target.value)} placeholder={t('prioritySupportAiCampaigns')} />
          </Field>
          {splitFeatures(f.features).length > 0 && (
            <div className="flex flex-wrap gap-1.5">{splitFeatures(f.features).map(x => <Badge key={x} tone="brand" size="sm" icon={ChatBubbleLeftRightIcon}>{x}</Badge>)}</div>
          )}
        </section>

        <div className="rounded-xl border border-line p-3.5">
          <Switch checked={!!f.is_active} onChange={v => set('is_active', v)} label={t('planActive')} description={t('visibleUsersAvailableSubscribe')} />
        </div>
      </div>
    </Modal>
  )
}
