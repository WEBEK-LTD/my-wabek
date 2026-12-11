// Lead forms — dashboard input (create / update) checked against the account.
import { z } from 'zod'
import { isUuid, safeRedirectUrl, sanitizeFields, sanitizeStyle, sanitizeTags, type FieldsError } from './core'
import { check, ownsInstance, type DB } from './server'

const nullableText = (max: number) => z.string().max(max * 2).nullable().optional()

export const formSchema = z.object({
  name: z.string().trim().min(1).max(120),
  fields: z.array(z.unknown()).max(25),
  create_deal: z.boolean().optional(),
  pipeline_id: z.string().nullable().optional(),
  stage_id: z.string().nullable().optional(),
  deal_title: nullableText(200),
  tags: z.array(z.string()).max(20).optional(),
  welcome_enabled: z.boolean().optional(),
  welcome_text: nullableText(1000),
  instance_id: z.string().nullable().optional(),
  consent_text: nullableText(500),
  submit_label: nullableText(60),
  success_message: nullableText(500),
  redirect_url: nullableText(1000),
  style: z.record(z.unknown()).optional(),
  is_active: z.boolean().optional(),
})

export type FormInputError =
  | { code: 'invalid'; details?: unknown }
  | { code: `fields_${FieldsError}`; index?: number }
  | { code: 'invalid_pipeline' | 'invalid_stage' | 'invalid_instance' | 'welcome_incomplete' | 'invalid_redirect' | 'unknown_crm_field'; field?: string }

const txt = (v: string | null | undefined, max: number) => (v && v.trim() ? v.trim().slice(0, max) : null)

/** Validate a posted form against the account (pipelines, numbers, CRM fields). */
export async function parseFormInput(db: DB, userId: string, body: unknown): Promise<{ ok: true; row: Record<string, unknown> } | { ok: false; error: FormInputError }> {
  const p = formSchema.safeParse(body || {})
  if (!p.success) return { ok: false, error: { code: 'invalid', details: p.error.errors.slice(0, 5) } }
  const b = p.data
  const f = sanitizeFields(b.fields)
  if (!f.ok) return { ok: false, error: { code: `fields_${f.error}`, index: f.index } }

  // CRM custom fields must exist.
  const crmKeys = f.fields.filter(x => x.map.startsWith('field:')).map(x => x.map.slice(6))
  if (crmKeys.length) {
    const { data } = await db.from('crm_field_definitions').select('key').eq('user_id', userId).in('key', crmKeys)
    const known = new Set((data || []).map((d: { key: string }) => d.key))
    const missing = crmKeys.find(k => !known.has(k))
    if (missing) return { ok: false, error: { code: 'unknown_crm_field', field: missing } }
  }

  // Pipeline / stage of this account.
  const createDeal = b.create_deal !== false
  let pipelineId: string | null = null
  let stageId: string | null = null
  if (b.pipeline_id) {
    if (!isUuid(b.pipeline_id)) return { ok: false, error: { code: 'invalid_pipeline' } }
    const pl = check(await db.from('crm_pipelines').select('id').eq('id', b.pipeline_id).eq('user_id', userId).maybeSingle())
    if (!pl) return { ok: false, error: { code: 'invalid_pipeline' } }
    pipelineId = b.pipeline_id
    if (b.stage_id) {
      if (!isUuid(b.stage_id)) return { ok: false, error: { code: 'invalid_stage' } }
      const st = check(await db.from('crm_stages').select('id').eq('id', b.stage_id).eq('pipeline_id', pipelineId).eq('user_id', userId).maybeSingle())
      if (!st) return { ok: false, error: { code: 'invalid_stage' } }
      stageId = b.stage_id
    }
  }

  // Welcome message: a number of this account and a text.
  let instanceId: string | null = null
  if (b.instance_id) {
    if (!isUuid(b.instance_id) || !(await ownsInstance(db, userId, b.instance_id))) return { ok: false, error: { code: 'invalid_instance' } }
    instanceId = b.instance_id
  }
  const welcomeText = txt(b.welcome_text, 1000)
  const welcomeEnabled = !!b.welcome_enabled
  if (welcomeEnabled && (!instanceId || !welcomeText)) return { ok: false, error: { code: 'welcome_incomplete' } }

  const redirect = b.redirect_url && b.redirect_url.trim() ? safeRedirectUrl(b.redirect_url) : null
  if (b.redirect_url && b.redirect_url.trim() && !redirect) return { ok: false, error: { code: 'invalid_redirect' } }

  return {
    ok: true,
    row: {
      name: b.name.trim(), fields: f.fields, create_deal: createDeal, pipeline_id: pipelineId, stage_id: stageId,
      deal_title: txt(b.deal_title, 200), tags: sanitizeTags(b.tags), welcome_enabled: welcomeEnabled, welcome_text: welcomeText,
      instance_id: instanceId, consent_text: txt(b.consent_text, 500), submit_label: txt(b.submit_label, 60),
      success_message: txt(b.success_message, 500), redirect_url: redirect, style: sanitizeStyle(b.style),
      ...(b.is_active !== undefined ? { is_active: b.is_active } : {}),
    },
  }
}

export function formInputErrorBody(e: FormInputError) {
  return { error: 'Invalid form', ...e }
}
