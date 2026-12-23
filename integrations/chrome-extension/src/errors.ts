// What the panel says when WABEK refuses a request. Every code the routes under
// /api/extension return is listed (tests/extension-portal/panel-errors.test.ts);
// anything else gets the general text, never a raw code or an English sentence.
import type { Key } from './texts'

const TEXT: Record<string, Key> = {
  member_forbidden: 'err_forbidden', plan_feature: 'err_plan_feature', device_limit: 'err_device_limit', rate_limited: 'err_rate_limited',
  invalid_code: 'err_invalid_code', invalid_phone: 'err_phone', contact_limit: 'err_contact_limit',
  invalid: 'err_invalid', invalid_task: 'err_invalid', invalid_body: 'err_invalid', invalid_stage: 'err_gone', not_found: 'err_gone',
  plan_limit_open_deals: 'err_deal_limit', conflict: 'err_no_pipeline', crm_disabled: 'crm_off',
  not_migrated: 'err_unavailable', unavailable: 'err_unavailable',
}

export function errorKey(status: number, code: string | null): Key {
  if (status === 401) return 'unpaired'
  if (code && Object.prototype.hasOwnProperty.call(TEXT, code)) return TEXT[code]
  if (status === 404) return 'err_gone'
  if (status === 429) return 'err_rate_limited'
  return status >= 502 ? 'err_unavailable' : 'err_generic'
}
