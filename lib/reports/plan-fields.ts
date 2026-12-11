// Plan columns of CRM reports (migration 203) — no imports, shared by the
// admin plan API, the admin plan editor and lib/reports/plan.ts.
export const REPORT_PLAN_FEATURES = [
  'allow_sales_reports', 'allow_advanced_reports', 'allow_weekly_report', 'allow_morning_brief',
  'allow_custom_dashboards', 'allow_sales_goals', 'allow_bi_connectors',
] as const
export const REPORT_PLAN_LIMITS = ['max_dashboards'] as const
export type ReportPlanFeature = (typeof REPORT_PLAN_FEATURES)[number]
export type ReportPlanLimit = (typeof REPORT_PLAN_LIMITS)[number]
export const REPORT_PLAN_FIELDS = [...REPORT_PLAN_FEATURES, ...REPORT_PLAN_LIMITS] as const

/** Values before migration 203 runs / with no plan (all locked). */
export const REPORT_NO_PLAN: Record<ReportPlanFeature | ReportPlanLimit, boolean | number> = {
  allow_sales_reports: false, allow_advanced_reports: false, allow_weekly_report: false, allow_morning_brief: false,
  allow_custom_dashboards: false, allow_sales_goals: false, allow_bi_connectors: false, max_dashboards: 0,
}
