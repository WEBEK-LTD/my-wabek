// Customer search of the support pickers (tickets, warranties): works for people
// with the support section only, and says when a search failed.
import { useEffect, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-support/common'
import { errorCode } from './StateViews'

export interface CustomerHit { id: string; name: string | null; phone: string }

export function useCustomerSearch(text: string, minLength: number) {
  const { t } = useT(common)
  const [term, setTerm] = useState('')
  useEffect(() => { const h = setTimeout(() => setTerm(text.trim()), 250); return () => clearTimeout(h) }, [text])
  const active = term.length >= minLength
  const { data, isFetching, error } = useQuery(['crm-contact-search', 'support', term],
    () => axios.get('/api/crm/contact-search', { params: { area: 'support', q: term } }).then(r => r.data as { contacts: CustomerHit[] }),
    { enabled: active, keepPreviousData: true, retry: false })
  return {
    active, isFetching,
    hits: active && !error ? data?.contacts || [] : [],
    problem: active && error ? t(errorCode(error) === 'member_forbidden' ? 'contacts_no_access' : 'contacts_failed') : null,
  }
}
