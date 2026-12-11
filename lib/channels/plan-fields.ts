// Plan columns of the channels wave (migration 259) — no imports, shared by
// the server (lib/channels/plan.ts, admin plan API) and the admin plan editor.
//
//   allow_omnichannel      Instagram / Messenger / Telegram / SMS / email in the inbox (#107)
//   max_channel_accounts   connected non-WhatsApp channel accounts
//   allow_email_marketing  email campaigns from the account's own provider (#108)
//   max_email_sends_month  marketing emails per calendar month
//   allow_wa_groups        WhatsApp Web groups: list, send, group inbox, export (#109)
//   allow_wa_newsletters   WhatsApp Channels (newsletters) posting (#109)
//   allow_google_reviews   Google Business Profile reviews monitoring (#110)
//   allow_zapier_make      Zapier / Make REST hooks + actions (#103)
//   allow_google_sheets    scheduled Google Sheets export (#103)
//   max_sheets_syncs       Google Sheets sync jobs
export const CH_PLAN_FEATURES = [
  'allow_omnichannel', 'allow_email_marketing', 'allow_wa_groups', 'allow_wa_newsletters',
  'allow_google_reviews', 'allow_zapier_make', 'allow_google_sheets',
] as const
export const CH_PLAN_LIMITS = ['max_channel_accounts', 'max_email_sends_month', 'max_sheets_syncs'] as const
export type ChPlanFeature = (typeof CH_PLAN_FEATURES)[number]
export type ChPlanLimit = (typeof CH_PLAN_LIMITS)[number]
export const CH_PLAN_FIELDS = [...CH_PLAN_FEATURES, ...CH_PLAN_LIMITS] as const

/** Tier defaults written by migration 259 on its first run (also used by tests). */
export const CH_PLAN_DEFAULTS: Record<'free' | 'starter' | 'pro' | 'business', Record<ChPlanFeature, boolean> & Record<ChPlanLimit, number>> = {
  free: {
    allow_omnichannel: false, allow_email_marketing: false, allow_wa_groups: false, allow_wa_newsletters: false,
    allow_google_reviews: false, allow_zapier_make: false, allow_google_sheets: false,
    max_channel_accounts: 0, max_email_sends_month: 0, max_sheets_syncs: 0,
  },
  starter: {
    allow_omnichannel: false, allow_email_marketing: false, allow_wa_groups: true, allow_wa_newsletters: true,
    allow_google_reviews: false, allow_zapier_make: false, allow_google_sheets: false,
    max_channel_accounts: 0, max_email_sends_month: 0, max_sheets_syncs: 0,
  },
  pro: {
    allow_omnichannel: true, allow_email_marketing: true, allow_wa_groups: true, allow_wa_newsletters: true,
    allow_google_reviews: true, allow_zapier_make: true, allow_google_sheets: true,
    max_channel_accounts: 5, max_email_sends_month: 10000, max_sheets_syncs: 5,
  },
  business: {
    allow_omnichannel: true, allow_email_marketing: true, allow_wa_groups: true, allow_wa_newsletters: true,
    allow_google_reviews: true, allow_zapier_make: true, allow_google_sheets: true,
    max_channel_accounts: -1, max_email_sends_month: 100000, max_sheets_syncs: -1,
  },
}
