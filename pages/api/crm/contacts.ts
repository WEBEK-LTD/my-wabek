import { withCrm } from '@/lib/crm/api'
import { supabaseAdmin } from '@/lib/supabase'
import { searchClause } from '@/lib/contacts-query'
import { applyAccess, recordAccess } from '@/lib/governance/scope'

// GET ?search=&limit= → { contacts: [{ id, name, phone, email }] }
// Contact picker for deals: needs only the CRM section (not Contacts), and
// returns the fields a deal shows — nothing else about the contact.
export default withCrm(['GET'], async (req, res, { user, ownerId }) => {
  const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : ''
  const limit = Math.min(Math.max(parseInt(String(req.query.limit || '20'), 10) || 20, 1), 50)
  let q = applyAccess(supabaseAdmin().from('contacts').select('id, name, phone, email').eq('user_id', ownerId), await recordAccess(user), 'contact')
  const clause = search.trim() ? searchClause(search) : null
  if (clause) q = q.or(clause)
  const { data, error } = await q.order('updated_at', { ascending: false }).limit(limit)
  if (error) return res.status(500).json({ error: 'Failed to load contacts' })
  return res.status(200).json({ contacts: data || [] })
})
