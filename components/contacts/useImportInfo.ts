import { useQuery } from 'react-query'
import axios from 'axios'
import type { KnownField } from '@/lib/integrations/import'

const NONE: KnownField[] = [] // always the same list: forms compare it

/** The account's country code for local numbers and its custom fields; empty until loaded. */
export function useImportInfo(enabled = true): { countryCode: string; fields: KnownField[] } {
  const { data } = useQuery('contacts-import-info', () => axios.get('/api/contacts/import-info').then(r => r.data as { country_code: string; fields: KnownField[] }), { enabled })
  return { countryCode: data?.country_code || '', fields: data?.fields || NONE }
}
