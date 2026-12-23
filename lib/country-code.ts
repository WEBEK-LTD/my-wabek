// The country a phone number belongs to when somebody typed it without the
// country code: the account's default for orders, else the country of its
// WhatsApp number. '' = unknown.
import type { supabaseAdmin } from '@/lib/supabase'
import { loadSettings } from '@/lib/crm-qw/server'
import { countryOfPhone } from '@/lib/number-health/countries'
import { normalizePhone, phoneProblem } from '@/lib/integrations/util'

type DB = ReturnType<typeof supabaseAdmin>

export async function accountCountryCode(db: DB, userId: string): Promise<string> {
  const cod = (await loadSettings(db, userId).catch(() => null))?.cod.default_country_code
  if (cod) return cod
  const { data } = await db.from('whatsapp_instances').select('phone_number, is_default, status').eq('user_id', userId).not('phone_number', 'is', null).order('created_at', { ascending: true }).limit(20)
  const own = (data || []).find(i => i.is_default) || (data || []).find(i => i.status === 'connected') || (data || [])[0]
  return countryOfPhone(own?.phone_number)?.code || ''
}

/** A number somebody typed → digits with the country code; null when it cannot be one or the country is unknown. */
export async function typedPhone(db: DB, userId: string, raw: unknown): Promise<string | null> {
  const cc = await accountCountryCode(db, userId)
  return phoneProblem(raw, cc) ? null : normalizePhone(raw, cc)
}
