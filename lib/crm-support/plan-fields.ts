// Plan columns of the CRM support & documents features (migration 166) — no
// imports, shared by the admin plan API and the admin plan editor.
export const SUPPORT_FEATURES = [
  'allow_helpdesk', 'allow_csat', 'allow_knowledge_base', 'allow_esign', 'allow_contact_files', 'allow_warranties',
] as const
export const SUPPORT_LIMITS = ['max_kb_articles', 'max_file_storage_mb'] as const
export type SupportFeature = (typeof SUPPORT_FEATURES)[number]
export type SupportLimit = (typeof SUPPORT_LIMITS)[number]
export const SUPPORT_PLAN_FIELDS = [...SUPPORT_FEATURES, ...SUPPORT_LIMITS] as const
